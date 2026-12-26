# 地图 UI 与作者工具（子计划 3）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在子计划 1/2 的地点目录、导航与抽象旅行之上，完成玩家地图呈现（无布局文本出口/耗时/可见阻碍、有布局时目录同源与合法 SVG）、地图编辑器对新 TOML schema/正式校验器的复用与死布局字段清理，以及由 TOML 生成的世界概览、区域 Mermaid、地点层级文档和开发者路线诊断。

**Architecture:** UI 只通过 `map` 公共 API（`getPlace` / `listEdgesFrom` / `planRoute` / `getLayoutForPlace` / `movePlayer`）观察目录与导航，布局只贡献视觉坐标；展示逻辑拆到纯函数 `map-presentation.ts`，Vue 组件只负责装载与交互。地图编辑器把项目模型转成正式 `RawTomlMap`，直接调用 `src/plugins/map-system/compile.ts` 的 `compileMap` 与 `conditions.ts` 的 `validateNavigationCondition`，不保留第二套校验。文档生成与路线诊断位于 `scripts/map-docs/`，由 Vite SSR 加载 TS 后以 Node 运行，纯函数负责确定性渲染、Node 层只做 UTF-8 文件读写与 `--check` 比较；生成物只写 `docs/generated/map/`，不手改。

**Tech Stack:** TypeScript、Vue 3 SFC、Pinia、Vitest（happy-dom）、TOML（`@iarna/toml`）、Vite SSR loader、`@tauri-apps/plugin-fs` / `plugin-dialog`（地图编辑器）。

**Spec:** `docs/superpowers/specs/2026-12-26-map-location-navigation-design.md`（§8 UI 与作者工具）  
**Predecessors:**
- `docs/superpowers/plans/2026-12-26-location-graph-navigation.md`
- `docs/superpowers/plans/2026-12-26-abstract-movement-integration.md`

## Global Constraints

- 前置契约（子计划 1/2 已完成）：地点数据只使用 `maps/places/*.toml`、`maps/regions/*.toml`、`maps/edges/*.toml`、`maps/layout/*.toml`；`maps/locations/*.toml`、`maps/graph/*.toml`、`maps/layout/*.json` 加载必须报 error。
- `map` 公共 API 为 `getPlace` / `getRegion` / `getNode` / `getNodeChildren` / `getNodeAncestors` / `resolvePlace` / `listEdgesFrom` / `planRoute` / `listPlaces` / `getLayoutForPlace` / `movePlayer`（以及子计划 2 的旅行方法）。旧 `getReachable` / `getMapLayout` / `moveTo` 与 `mod.locations` 已删除，本子计划不得引用或复活它们。
- 位置事件只使用 `map:departed` / `map:arrived`；不重做导航算法、旅行状态机、存档恢复或消费者事件过滤。
- `parent` 只表达包含关系，不产生出口；UI 文本出口只来自 `listEdgesFrom`，出口可达性只来自 `planRoute`，不得用 `parent`/`children` 推断。
- 玩家可见 UI 绝不显示条件表达式（`condition` / `access_condition`）或无障碍条件；文本阻碍只显示 `obstacle.message` / `blocked_message` 的文本，没有消息时显示固定文案 `暂不可通行`。完整条件只允许出现在 `docs/generated/map/route-diagnostics.md` 与 `map:route` 开发者输出。
- 视觉布局只提供坐标/尺寸/背景/缩放，名称、类型、标签一律从 `map` 目录（`getPlace`）读取；布局连线不生成拓扑。旧布局字段 `clickZones`、`subMaps`、`version`、`path` 及 MapView 残缺的 `<path d="M/C">` SVG 必须删除。
- 地图编辑器必须调用正式 `compileMap` 与 `validateNavigationCondition` 校验，不复制 schema/条件规则；不手写第二套校验逻辑。编辑器导出的文件路径固定为 `maps/places/exported.toml`、`maps/regions/exported.toml`、`maps/edges/exported.toml`、`maps/layout/<fileId>.toml`。
- 生成脚本必须 Windows 可运行、幂等、逐字节确定性：所有遍历按码点比较器（`a < b ? -1 : a > b ? 1 : 0`，禁止 `localeCompare`）排序；输出 UTF-8 + LF、结尾单个换行；路径统一用 `/` 规范为逻辑路径；支持中文目录/ID/名称；`--check` 容忍 git checkout 的 CRLF 但拒绝内容差异；文件缺失或过期返回退出码 1；存在 `error` 诊断时返回退出码 1。
- `docs/generated/map/*` 是生成物，禁止手改；必须通过 `npm run gen:map-docs` 生成并用 `npm run check:map-docs` 校验后提交。
- 地图编辑器独立包在 `tools/map-editor/`，使用 `npm --prefix tools/map-editor test -- ...` 与 `npm --prefix tools/map-editor run build` 验证。根目录与编辑器包都不得出现 Tauri 不可用时的浏览器顶层 fs 访问；文件读写保持在异步 Tauri 调用中。
- 不静默失败：加载/保存/导入/校验/路线诊断失败必须带文件、路径/对象、原因与修复建议（`MapDiagnostic` 或明确错误信息）。
- 每个 Task 独立提交；提交前运行本 Task 指定的测试与类型检查，全部通过后再 `git add` 指定文件并提交。不改动本 Task Files 之外的源码与数据。

---

### Task 1: MapView 文本出口/目录同源布局与 move 指令切换

**Files:**
- Create: `src/ui/utils/map-presentation.ts`
- Create: `src/ui/utils/map-presentation.test.ts`
- Create: `src/ui/components/MapView.test.ts`
- Create: `src/ui/components/LogEntryBody.test.ts`
- Modify: `src/ui/components/MapView.vue`
- Modify: `src/plugins/map-system/index.ts`
- Create: `src/plugins/map-system/move-command.test.ts`

**Consumes / Produces:**
- Consumes: 子计划 1/2 的 `map` API：`getLayoutForPlace(placeId) → MapLayoutView | null`、`getPlace(id) → PlaceDef | null`、`listEdgesFrom(placeId) → EdgeDef[]`、`planRoute({ actorId, from, target, atMinutes }) → RoutePlan`、`movePlayer({ target, reason? }) → PlayerMoveResult`；`gameStore.location/player`、`gameContext.getContext().location/time`、`narrativeLog.write`。
- Produces:
  - `src/ui/utils/map-presentation.ts`：
    - `presentLayout(layout: MapLayoutLike, lookupPlace: (id: string) => MapPlaceSummary | null): PresentedLayout | null`
    - `buildTextMapView(input): TextMapView`
    - `toPolylinePoints(points: readonly {x:number;y:number}[]): string`
    - 类型 `MapPlaceSummary`、`MapLayoutLike`、`PresentedLayout`、`PresentedLayoutNode`、`PresentedLayoutLink`、`TextMapView`、`TextMapExit`（`status: 'open' | 'blocked' | 'detour'`）。
  - `MapView.vue`：`.visual-map`（有效 `<polyline>` SVG + 目录名称节点 + 缩放）与 `.map-view.text-mode`（出口名称、耗时、可见阻碍、关闭按钮）；节点/出口点击调用 `map.movePlayer`。
  - `src/plugins/map-system/index.ts` 的 `move` 指令：有布局 → `gameContext.enterMode('map')`；无布局 → 写入 `type: 'map'`、`interactive: true`、`payload: { locationId }` 的日志条目，不再预读旧图或写 `reachable` 列表。

**Interfaces（精确定义，供实现与测试共用）：**

```ts
// src/ui/utils/map-presentation.ts
export interface MapPlaceSummary {
  id: string
  name: string
  type: string
  tags: readonly string[]
}

export interface MapLayoutNodeLike {
  place: string
  name?: string
  x: number
  y: number
  w: number
  h: number
  zoom?: readonly [number, number]
}

export interface MapLayoutLinkLike {
  edgeId: string
  from: string
  to: string
  points: readonly { x: number; y: number }[]
  zoom?: readonly [number, number]
}

export interface MapLayoutLike {
  id: string
  background?: string
  zoomLevels: number
  nodes: readonly MapLayoutNodeLike[]
  links: readonly MapLayoutLinkLike[]
}

export interface PresentedLayoutNode {
  place: string
  name: string
  type: string
  tags: string[]
  x: number
  y: number
  w: number
  h: number
  zoom: [number, number]
}

export interface PresentedLayoutLink {
  edgeId: string
  from: string
  to: string
  points: { x: number; y: number }[]
  zoom: [number, number]
}

export interface PresentedLayout {
  id: string
  background?: string
  zoomLevels: number
  nodes: PresentedLayoutNode[]
  links: PresentedLayoutLink[]
}

export interface MapExitEdgeLike {
  id: string
  from?: string
  to: string
  timeCost: number
  blockedMessage?: string
}

export interface MapRoutePlanLike {
  ok: boolean
  destination?: string
  legs?: readonly { edgeId: string; from?: string; to?: string; timeCost: number }[]
  totalMinutes?: number
  reason?: 'invalid_origin' | 'invalid_target' | 'no_route'
  obstacles?: readonly { edgeId: string; destination: string; condition?: string; message?: string }[]
}

export interface TextMapExit {
  edgeId: string
  targetId: string
  targetName: string
  targetType: string
  status: 'open' | 'blocked' | 'detour'
  timeCost: number
  blockedReason?: string
  detourMinutes?: number
  clickable: boolean
}

export interface TextMapView {
  placeId: string
  placeName: string
  exits: TextMapExit[]
}
```

- [ ] **Step 1: 写失败测试（纯展示函数）**

创建 `src/ui/utils/map-presentation.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { buildTextMapView, presentLayout, toPolylinePoints } from './map-presentation'

const places = {
  square: { id: 'square', name: '广场', type: 'town', tags: ['public'] },
  inn: { id: 'inn', name: '酒馆', type: 'building', tags: ['rest'] },
  vault: { id: 'vault', name: '库房', type: 'room', tags: [] },
  road: { id: 'road', name: '山道', type: 'road', tags: [] },
}

describe('presentLayout', () => {
  it('节点名称/类型/标签来自目录，过滤目录缺失节点与悬空连线', () => {
    const layout = {
      id: 'town',
      background: 'assets/town.png',
      zoomLevels: 3,
      nodes: [
        { place: 'square', name: '布局里的旧名', x: 0.1, y: 0.2, w: 0.2, h: 0.1 },
        { place: 'ghost', name: '幽灵', x: 0, y: 0, w: 0.1, h: 0.1 },
      ],
      links: [
        { edgeId: 'e1', from: 'square', to: 'inn', points: [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.5 }], zoom: [1, 2] as [number, number] },
        { edgeId: 'e2', from: 'square', to: 'ghost', points: [{ x: 0, y: 0 }, { x: 0.2, y: 0.2 }] },
      ],
    }
    const view = presentLayout(layout, (id) => (places as any)[id] ?? null)
    expect(view).not.toBeNull()
    expect(view!.nodes).toEqual([
      { place: 'square', name: '广场', type: 'town', tags: ['public'], x: 0.1, y: 0.2, w: 0.2, h: 0.1, zoom: [1, 3] },
    ])
    expect(view!.links).toEqual([
      { edgeId: 'e1', from: 'square', to: 'inn', points: [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.5 }], zoom: [1, 2] },
    ])
  })

  it('目录中没有任何节点时返回 null，让 UI 回退文本模式', () => {
    const view = presentLayout({
      id: 'x', zoomLevels: 1,
      nodes: [{ place: 'ghost', x: 0, y: 0, w: 0.1, h: 0.1 }], links: [],
    }, () => null)
    expect(view).toBeNull()
  })
})

describe('buildTextMapView', () => {
  const edges = [
    { id: 'e-inn', from: 'square', to: 'inn', timeCost: 5 },
    { id: 'e-vault', from: 'square', to: 'vault', timeCost: 1, blockedMessage: '需要钥匙' },
    { id: 'e-road', from: 'square', to: 'road', timeCost: 20 },
  ]

  it('按耗时排序，显示开放出口耗时、阻碍消息与通用阻碍，不泄漏条件表达式', () => {
    const view = buildTextMapView({
      from: { id: 'square', name: '广场' },
      edges,
      places,
      plans: {
        inn: { ok: true, destination: 'inn', legs: [{ edgeId: 'e-inn', from: 'square', to: 'inn', timeCost: 5 }], totalMinutes: 5 },
        vault: { ok: false, reason: 'no_route', obstacles: [{ edgeId: 'e-vault', destination: 'vault', condition: 'traveler.talents.key == 1', message: '需要钥匙' }] },
        road: { ok: false, reason: 'no_route', obstacles: [{ edgeId: 'e-road', destination: 'road', condition: 'traveler.talents.fly == 1' }] },
      },
    })
    expect(view.placeName).toBe('广场')
    expect(view.exits).toEqual([
      { edgeId: 'e-vault', targetId: 'vault', targetName: '库房', targetType: 'room', status: 'blocked', timeCost: 1, blockedReason: '需要钥匙', clickable: false },
      { edgeId: 'e-inn', targetId: 'inn', targetName: '酒馆', targetType: 'building', status: 'open', timeCost: 5, clickable: true },
      { edgeId: 'e-road', targetId: 'road', targetName: '山道', targetType: 'road', status: 'blocked', timeCost: 20, blockedReason: '暂不可通行', clickable: false },
    ])
    expect(JSON.stringify(view)).not.toContain('traveler.talents')
    expect(JSON.stringify(view)).not.toContain('condition')
  })

  it('直线规划不是该出口时标为 detour，需多跳/绕行不可点击', () => {
    const view = buildTextMapView({
      from: { id: 'square', name: '广场' },
      edges: [{ id: 'e-road', from: 'square', to: 'road', timeCost: 20 }],
      places,
      plans: {
        road: {
          ok: true, destination: 'road', totalMinutes: 25,
          legs: [{ edgeId: 'e-inn', from: 'square', to: 'inn', timeCost: 5 }, { edgeId: 'e-other', from: 'inn', to: 'road', timeCost: 20 }],
        },
      },
    })
    expect(view.exits).toEqual([
      { edgeId: 'e-road', targetId: 'road', targetName: '山道', targetType: 'road', status: 'detour', timeCost: 20, detourMinutes: 25, clickable: false },
    ])
  })

  it('toPolylinePoints 输出合法 SVG polyline 坐标', () => {
    expect(toPolylinePoints([{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.5 }])).toBe('10,20 50,50')
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/ui/utils/map-presentation.test.ts`  
Expected: 失败，报找不到 `./map-presentation`。

- [ ] **Step 3: 实现 map-presentation.ts**

实现要点（完整逻辑）：

```ts
// src/ui/utils/map-presentation.ts
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const roundCoord = (value: number): number => Math.round(value * 1000) / 1000

function normalizeZoom(zoom: readonly [number, number] | undefined, zoomLevels: number): [number, number] {
  if (!zoom) return [1, zoomLevels]
  return [zoom[0], zoom[1]]
}

export function presentLayout(
  layout: MapLayoutLike,
  lookupPlace: (id: string) => MapPlaceSummary | null,
): PresentedLayout | null {
  const zoomLevels = Number.isInteger(layout.zoomLevels) && layout.zoomLevels >= 1 ? layout.zoomLevels : 1
  const nodes: PresentedLayoutNode[] = []
  for (const node of layout.nodes ?? []) {
    const place = lookupPlace(node.place)
    if (!place) continue
    nodes.push({
      place: node.place,
      name: place.name,
      type: place.type,
      tags: [...place.tags],
      x: node.x,
      y: node.y,
      w: node.w,
      h: node.h,
      zoom: normalizeZoom(node.zoom, zoomLevels),
    })
  }
  if (nodes.length === 0) return null
  const nodeIds = new Set(nodes.map((node) => node.place))
  const links: PresentedLayoutLink[] = []
  for (const link of layout.links ?? []) {
    if (!nodeIds.has(link.from) || !nodeIds.has(link.to)) continue
    if (!Array.isArray(link.points) || link.points.length < 2) continue
    links.push({
      edgeId: link.edgeId,
      from: link.from,
      to: link.to,
      points: link.points.map((point) => ({ x: point.x, y: point.y })),
      zoom: normalizeZoom(link.zoom, zoomLevels),
    })
  }
  return {
    id: layout.id,
    ...(layout.background ? { background: layout.background } : {}),
    zoomLevels,
    nodes,
    links,
  }
}

export function buildTextMapView(input: {
  from: { id: string; name: string }
  edges: readonly MapExitEdgeLike[]
  places: Readonly<Record<string, MapPlaceSummary | null | undefined>>
  plans: Readonly<Record<string, MapRoutePlanLike | null | undefined>>
}): TextMapView {
  const sorted = [...input.edges].sort(
    (a, b) => a.timeCost - b.timeCost || compareText(a.to, b.to) || compareText(a.id, b.id),
  )
  const exits: TextMapExit[] = []
  for (const edge of sorted) {
    const place = input.places[edge.to]
    if (!place) continue
    const plan = input.plans[edge.to]
    if (plan?.ok) {
      const legs = plan.legs ?? []
      if (legs.length === 1 && legs[0].edgeId === edge.id) {
        exits.push({
          edgeId: edge.id,
          targetId: edge.to,
          targetName: place.name,
          targetType: place.type,
          status: 'open',
          timeCost: legs[0].timeCost,
          clickable: true,
        })
      } else {
        exits.push({
          edgeId: edge.id,
          targetId: edge.to,
          targetName: place.name,
          targetType: place.type,
          status: 'detour',
          timeCost: edge.timeCost,
          detourMinutes: plan.totalMinutes ?? edge.timeCost,
          clickable: false,
        })
      }
      continue
    }
    let blockedReason = '暂不可通行'
    if (plan && !plan.ok && plan.reason === 'no_route') {
      const obstacles = plan.obstacles ?? []
      const hit = obstacles.find((item) => item.edgeId === edge.id)
        ?? obstacles.find((item) => item.destination === edge.to)
      const message = hit?.message?.trim() || edge.blockedMessage?.trim()
      if (message) blockedReason = message
    }
    exits.push({
      edgeId: edge.id,
      targetId: edge.to,
      targetName: place.name,
      targetType: place.type,
      status: 'blocked',
      timeCost: edge.timeCost,
      blockedReason,
      clickable: false,
    })
  }
  return { placeId: input.from.id, placeName: input.from.name, exits }
}

export function toPolylinePoints(points: readonly { x: number; y: number }[]): string {
  return points.map((point) => `${roundCoord(point.x * 100)},${roundCoord(point.y * 100)}`).join(' ')
}

- [ ] **Step 4: 改造 MapView.vue（文本模式 + 目录同源布局 + 合法 polyline SVG）**

`<script setup lang="ts">` 的关键实现：

```ts
import { computed, onMounted, ref, watch } from 'vue'
import { useGameStore } from '../stores/game-store'
import { narrativeLog } from '../../core/narrative-log'
import { apiSystem } from '../../core/api'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { resolveAsset } from '../utils/asset-resolver'
import {
  buildTextMapView,
  presentLayout,
  toPolylinePoints,
  type PresentedLayout,
  type PresentedLayoutNode,
  type TextMapExit,
  type TextMapView,
} from '../utils/map-presentation'

const gameStore = useGameStore()
const layout = ref<PresentedLayout | null>(null)
const textMap = ref<TextMapView | null>(null)
const error = ref('')
const currentZoom = ref(1)
let loadToken = 0

function asPlaceSummary(raw: any) {
  if (!raw || typeof raw.id !== 'string') return null
  return {
    id: raw.id,
    name: String(raw.name ?? raw.id),
    type: String(raw.type ?? ''),
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
  }
}

async function loadText(placeId: string, token: number): Promise<void> {
  const playerId = gameStore.player?.id ?? gameContext.getContext().player?.id
  if (!playerId) { error.value = '当前没有玩家角色'; return }
  const edges = await apiSystem.call('map', 'listEdgesFrom', placeId) as any[]
  if (token !== loadToken) return
  const edgeViews = (edges ?? []).map((edge) => ({
    id: String(edge.id),
    from: String(edge.from),
    to: String(edge.to),
    timeCost: Number(edge.timeCost),
    ...(typeof edge.blockedMessage === 'string' ? { blockedMessage: edge.blockedMessage } : {}),
  }))
  const targetIds = [...new Set(edgeViews.map((edge) => edge.to))]
  const atMinutes = gameTimeToTotalMinutes(gameContext.getContext().time)
  const placeEntries = await Promise.all(targetIds.map(async (id) => [id, asPlaceSummary(await apiSystem.call('map', 'getPlace', id))] as const))
  const planEntries = await Promise.all(targetIds.map(async (id) => [id, await apiSystem.call('map', 'planRoute', { actorId: playerId, from: placeId, target: id, atMinutes })] as const))
  if (token !== loadToken) return
  const fromPlace = asPlaceSummary(await apiSystem.call('map', 'getPlace', placeId)) ?? asPlaceSummary(gameStore.location)
  textMap.value = buildTextMapView({
    from: { id: placeId, name: fromPlace?.name ?? placeId },
    edges: edgeViews,
    places: Object.fromEntries(placeEntries),
    plans: Object.fromEntries(planEntries),
  })
}

async function load(): Promise<void> {
  const token = ++loadToken
  error.value = ''
  layout.value = null
  textMap.value = null
  const loc = gameStore.location
  if (!loc) { error.value = '当前位置未知'; return }
  try {
    const layoutView = await apiSystem.call('map', 'getLayoutForPlace', loc.id) as any
    if (token !== loadToken) return
    if (layoutView) {
      const nodeIds = [...new Set((layoutView.nodes ?? []).map((node: any) => node.place as string))]
      const placeEntries = await Promise.all(nodeIds.map(async (id) => [id, asPlaceSummary(await apiSystem.call('map', 'getPlace', id))] as const))
      if (token !== loadToken) return
      const lookup = new Map(placeEntries)
      const presented = presentLayout(layoutView, (id) => lookup.get(id) ?? null)
      if (presented) {
        layout.value = presented
        currentZoom.value = Math.max(1, Math.min(currentZoom.value, presented.zoomLevels))
        return
      }
    }
    await loadText(loc.id, token)
  } catch (e) {
    if (token === loadToken) error.value = `地图加载失败：${e instanceof Error ? e.message : String(e)}`
  }
}

onMounted(() => { void load() })
watch(() => gameStore.location?.id, () => { void load() })

const visibleNodes = computed(() => layout.value?.nodes.filter((node) => currentZoom.value >= node.zoom[0] && currentZoom.value <= node.zoom[1]) ?? [])
const visibleLinks = computed(() => {
  if (!layout.value) return []
  const ids = new Set(visibleNodes.value.map((node) => node.place))
  return layout.value.links.filter((link) =>
    currentZoom.value >= link.zoom[0] && currentZoom.value <= link.zoom[1] && ids.has(link.from) && ids.has(link.to),
  )
})
const backgroundSrc = computed(() => {
  const background = layout.value?.background
  if (!background) return ''
  return resolveAsset(background) ?? background
})

function getNodeStyle(node: PresentedLayoutNode) {
  return {
    left: `${node.x * 100}%`,
    top: `${node.y * 100}%`,
    width: `${node.w * 100}%`,
    height: `${node.h * 100}%`,
  }
}

async function moveTo(targetId: string): Promise<void> {
  const result = await apiSystem.call('map', 'movePlayer', { target: targetId })
  if (!result?.ok) {
    narrativeLog.write('无法到达该地点', 'system', 'map-system')
    return
  }
  await gameContext.exitMode()
}

async function handleNodeClick(node: PresentedLayoutNode) { await moveTo(node.place) }
async function handleExitClick(exit: TextMapExit) { if (exit.clickable) await moveTo(exit.targetId) }
function handleZoomIn() { if (layout.value) currentZoom.value = Math.min(currentZoom.value + 1, layout.value.zoomLevels) }
function handleZoomOut() { currentZoom.value = Math.max(currentZoom.value - 1, 1) }
```

模板必须包含三种稳定状态：
- `v-if="layout"` 的 `.visual-map`：背景图（存在时）、`<svg class="map-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">` 内用 `<polyline v-for="link in visibleLinks" :key="link.edgeId" :points="toPolylinePoints(link.points)" ... />`；节点用 `<button type="button" class="map-node" :style="getNodeStyle(node)" :title="\`${node.name} · ${node.type}\`" @click="handleNodeClick(node)">` 显示 `{{ node.name }}`；保留 `+`/`−` 缩放控件。**不得再出现**旧 `<path :d="'M ' + ... 'C' ...">`、`clickZones`、`subMaps`。
- `v-else-if="textMap"` 的 `.map-view.text-mode`：标题 `{{ textMap.placeName }}`；无出口显示 `这里没有可通行的出口`；每个出口渲染 `.map-exit` 且 class 含 `open` / `blocked` / `detour`，`data-edge-id` 为 `exit.edgeId`；`open` 显示 `{{ exit.targetName }}` 与 `{{ exit.timeCost }} 分钟` 且可点击；`blocked` 显示 `{{ exit.targetName }}` 与 `{{ exit.blockedReason }}` 且不可点击；`detour` 显示 `{{ exit.targetName }}` 与 `需绕行 {{ exit.detourMinutes }} 分钟` 且不可点击；底部有 `关闭` 按钮调用 `gameContext.exitMode()`。不要显示 `exit.edgeId` 为条件文本，也不要把 `condition` 写入模板。
- `v-else-if="error"` 的 `.map-fallback`：显示 `error`、`当前地点：{{ gameStore.location?.name }}` 与关闭按钮。

同时保留 `.map-svg` 为 pointer-events:none，节点/出口按钮有可读的焦点样式；`<img>` 使用 `backgroundSrc`。

- [ ] **Step 5: 写 MapView / LogEntryBody 真实组件测试**

创建 `src/ui/components/MapView.test.ts`：

```ts
// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import MapView from './MapView.vue'
import { apiSystem } from '../../core/api'
import { gameContext } from '../../core/game-context'
import { useGameStore } from '../stores/game-store'

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

function mountView() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useGameStore(pinia)
  store.setPlayer({ id: 'player', name: '玩家' } as any)
  store.setLocation({ id: 'square', name: '广场', parent: null, type: 'town', tags: [] })
  const container = document.createElement('div')
  document.body.appendChild(container)
  const app = createApp(MapView)
  app.use(pinia)
  app.mount(container)
  return { app, container }
}

const exits = [
  { id: 'e1', from: 'square', to: 'inn', timeCost: 5 },
  { id: 'e2', from: 'square', to: 'vault', timeCost: 1, blockedMessage: '需要钥匙' },
]
const placeById: Record<string, any> = {
  square: { id: 'square', name: '广场', type: 'town', tags: [] },
  inn: { id: 'inn', name: '酒馆', type: 'building', tags: [] },
  vault: { id: 'vault', name: '库房', type: 'room', tags: [] },
}

beforeEach(() => {
  gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
  vi.spyOn(gameContext, 'exitMode').mockResolvedValue('map')
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('MapView', () => {
  it('无布局时渲染文本出口、耗时、可见阻碍，点击开放出口调用 map.movePlayer', async () => {
    const calls: { method: string; args: any[] }[] = []
    vi.spyOn(apiSystem, 'call').mockImplementation(async (_ns: string, method: string, ...args: any[]) => {
      calls.push({ method, args })
      if (method === 'getLayoutForPlace') return null
      if (method === 'listEdgesFrom') return exits
      if (method === 'getPlace') return placeById[args[0]] ?? null
      if (method === 'planRoute') {
        const target = args[0].target
        if (target === 'inn') return { ok: true, destination: 'inn', legs: [{ edgeId: 'e1', from: 'square', to: 'inn', timeCost: 5 }], totalMinutes: 5 }
        return { ok: false, reason: 'no_route', obstacles: [{ edgeId: 'e2', destination: 'vault', condition: 'traveler.talents.key == 1', message: '需要钥匙' }] }
      }
      if (method === 'movePlayer') return { ok: true, method: 'travel', travel: null, timeCost: 5, arrived: true }
      throw new Error(`unexpected map.${method}`)
    })

    const { app, container } = mountView()
    await flush()
    expect(container.querySelector('.map-view.text-mode')).not.toBeNull()
    const rows = [...container.querySelectorAll('.map-exit')] as HTMLElement[]
    expect(rows.map((row) => row.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '库房 需要钥匙',
      '酒馆 5 分钟',
    ])
    expect(container.textContent).not.toContain('traveler.talents')
    expect(rows[0].classList.contains('clickable')).toBe(false)
    ;(container.querySelector('.map-exit.open') as HTMLButtonElement).click()
    await flush()
    expect(calls.find((call) => call.method === 'movePlayer')?.args[0]).toEqual({ target: 'inn' })
    app.unmount()
  })

  it('有布局时节点名称取自目录并渲染合法 polyline SVG，不渲染旧 path 曲线', async () => {
    vi.spyOn(apiSystem, 'call').mockImplementation(async (_ns: string, method: string, ...args: any[]) => {
      if (method === 'getLayoutForPlace') return {
        id: 'town', zoomLevels: 3, background: 'assets/town.png',
        nodes: [
          { place: 'square', name: '布局旧名', x: 0.1, y: 0.2, w: 0.2, h: 0.1 },
          { place: 'inn', name: '布局旧名2', x: 0.5, y: 0.5, w: 0.2, h: 0.1 },
        ],
        links: [{ edgeId: 'e1', from: 'square', to: 'inn', points: [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.5 }], zoom: [1, 3] }],
      }
      if (method === 'getPlace') return placeById[args[0]] ?? null
      throw new Error(`unexpected map.${method}`)
    })

    const { app, container } = mountView()
    await flush()
    expect(container.querySelector('.visual-map')).not.toBeNull()
    expect(container.querySelector('.map-view.text-mode')).toBeNull()
    expect([...container.querySelectorAll('.map-node')].map((node) => node.textContent)).toEqual(['广场', '酒馆'])
    const polyline = container.querySelector('svg polyline')
    expect(polyline?.getAttribute('points')).toBe('10,20 50,50')
    expect(container.querySelector('svg path')).toBeNull()
    expect(container.textContent).not.toContain('布局旧名')
    app.unmount()
  })
})
```

创建 `src/ui/components/LogEntryBody.test.ts`：

```ts
// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import LogEntryBody from './LogEntryBody.vue'
import { apiSystem } from '../../core/api'
import { useGameStore } from '../stores/game-store'

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('LogEntryBody map entry', () => {
  it('interactive map 条目在无布局时渲染 MapView 文本模式；readonly 条目回退文本', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useGameStore(pinia)
    store.setPlayer({ id: 'player', name: '玩家' } as any)
    store.setLocation({ id: 'square', name: '广场', parent: null, type: 'town', tags: [] })
    vi.spyOn(apiSystem, 'call').mockImplementation(async (_ns: string, method: string) => {
      if (method === 'getLayoutForPlace') return null
      if (method === 'getPlace') return { id: 'square', name: '广场', type: 'town', tags: [] }
      if (method === 'listEdgesFrom') return []
      throw new Error(`unexpected map.${method}`)
    })

    const mount = (readonly: boolean) => {
      const container = document.createElement('div')
      document.body.appendChild(container)
      const app = createApp(LogEntryBody, {
        entry: { id: 'map-1', text: '地图：广场', type: 'map', interactive: true, consumed: false },
        readonly,
      })
      app.use(pinia)
      app.mount(container)
      return { app, container }
    }

    const interactive = mount(false)
    await flush()
    expect(interactive.container.querySelector('.map-view.text-mode')).not.toBeNull()
    expect(interactive.container.textContent).toContain('这里没有可通行的出口')
    interactive.app.unmount()

    const history = mount(true)
    await flush()
    expect(history.container.querySelector('.map-view')).toBeNull()
    expect(history.container.textContent).toContain('地图：广场')
    history.app.unmount()
  })
})
```

- [ ] **Step 6: 运行组件测试确认失败**

Run: `npx vitest run src/ui/utils/map-presentation.test.ts src/ui/components/MapView.test.ts src/ui/components/LogEntryBody.test.ts`  
Expected: `map-presentation` 缺失导致前两步失败；组件仍调用旧 `getLayoutForPlace` 前的 `getMapLayout`/`moveTo` 或缺少文本模式，测试失败。

- [ ] **Step 7: 实现 MapView.vue 与 move 指令，删除旧展示路径**

在 `src/plugins/map-system/index.ts` 删除 `move` handler 中旧的 `mod.layouts.has`、`getReachable`、`reachable` payload 分支，改为：

```ts
handler: async () => {
  const loc = gameContext.getContext().location
  if (!loc) return
  const layout = apiSystem.callSync('map', 'getLayoutForPlace', loc.id)
  if (layout) {
    await gameContext.enterMode('map')
    return
  }
  narrativeLog.write(`地图：${loc.name}`, 'map', 'map-system', true, { locationId: loc.id })
},
```

`src/plugins/map-system/index.ts` 中还不得保留 `getReachable` / `findPath` / `getMapLayout` / `moveTo` 旧注册（子计划 2 Task 6 已删；本 Task 只清理 move 指令残留并确认文本分支）。

创建 `src/plugins/map-system/move-command.test.ts`：

```ts
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { commandRegistry } from '../../core/command-registry'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { getDefinition, putDefinition } from '../../core/definition-registry'
import { compileMap } from './compile'
import { validateNavigationCondition } from './conditions'

beforeAll(async () => {
  await bootTestPlugins('test-mod')
})

afterEach(() => {
  vi.restoreAllMocks()
  narrativeLog.clear()
})

describe('move command', () => {
  it('无布局时写 interactive map 日志条目并带 locationId', async () => {
    const at = gameTimeToTotalMinutes(gameContext.getContext().time)
    await apiSystem.call('map', 'teleport', { actorId: 'player', target: 'town_square', atMinutes: at, reason: 'test' })
    const enterMode = vi.spyOn(gameContext, 'enterMode').mockResolvedValue()
    narrativeLog.clear()
    const command = commandRegistry.getById('move')!
    await command.handler({} as any)
    const entry = narrativeLog.getEntries().at(-1)!
    expect(entry).toMatchObject({ type: 'map', interactive: true, payload: { locationId: 'town_square' } })
    expect(enterMode).not.toHaveBeenCalled()
  })

  it('有布局时进入 map 模式而不是写文本条目', async () => {
    const original = getDefinition('map_world')
    const map = compileMap({
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "town_square"\nname = "城镇广场"\ntype = "town"\n',
      '/mods/demo/maps/regions/a.toml': '[[regions]]\nid = "town_area"\nname = "城镇"\ndefault_entry = "town_square"\n',
      '/mods/demo/maps/layout/town.toml': '[layout]\nzoom_levels = 2\n[[layout.nodes]]\nplace = "town_square"\nx = 0.1\ny = 0.1\nw = 0.2\nh = 0.1\n',
    }, 'demo', { validateCondition: (expr) => ({ ok: validateNavigationCondition(expr).ok }) }).map
    putDefinition('map_world', map)
    try {
      const at = gameTimeToTotalMinutes(gameContext.getContext().time)
      await apiSystem.call('map', 'teleport', { actorId: 'player', target: 'town_square', atMinutes: at, reason: 'test' })
      const enterMode = vi.spyOn(gameContext, 'enterMode').mockResolvedValue()
      narrativeLog.clear()
      const command = commandRegistry.getById('move')!
      await command.handler({} as any)
      expect(enterMode).toHaveBeenCalledWith('map')
      expect(narrativeLog.getEntries()).toHaveLength(0)
    } finally {
      putDefinition('map_world', original)
    }
  })
})
```

- [ ] **Step 8: 运行测试与类型检查**

Run: `npx vitest run src/ui/utils/map-presentation.test.ts src/ui/components/MapView.test.ts src/ui/components/LogEntryBody.test.ts src/plugins/map-system/move-command.test.ts`  
Expected: 4 个测试文件全部通过（`map-presentation` 5 个用例、MapView 2 个、LogEntryBody 1 个、move command 2 个），无 failed/skipped。

Run: `npm run typecheck`  
Expected: 退出码 0，无类型错误。

- [ ] **Step 9: 提交**

```bash
git add src/ui/utils/map-presentation.ts src/ui/utils/map-presentation.test.ts \
  src/ui/components/MapView.vue src/ui/components/MapView.test.ts \
  src/ui/components/LogEntryBody.test.ts \
  src/plugins/map-system/index.ts src/plugins/map-system/move-command.test.ts
git commit -m "feat(map-ui): render text exits and catalog-backed map layouts"
```

---

### Task 2: 地图编辑器复用正式 schema 与校验（places/regions/edges）

**Files:**
- Modify: `tools/map-editor/vite.config.ts`
- Modify: `tools/map-editor/tsconfig.json`
- Modify: `tools/map-editor/src/types/node.ts`
- Modify: `tools/map-editor/src/types/edge.ts`
- Modify: `tools/map-editor/src/utils/tomlExport.ts`
- Modify: `tools/map-editor/src/utils/tomlExport.test.ts`
- Modify: `tools/map-editor/src/utils/tomlImport.ts`
- Modify: `tools/map-editor/src/utils/tomlImport.test.ts`
- Modify: `tools/map-editor/src/utils/validate.ts`
- Modify: `tools/map-editor/src/utils/validate.test.ts`
- Modify: `tools/map-editor/src/utils/roundtrip.test.ts`
- Modify: `tools/map-editor/src/stores/mapStore.ts`（`loadProject` 兼容旧 `.mapedit` 的 `kind` 归一化）
- Modify: `tools/map-editor/src/stores/mapStore.test.ts`
- Modify: `tools/map-editor/src/utils/autoLayout.test.ts`
- Modify: `tools/map-editor/src/components/NodePanel.vue`（kind / accessCondition / defaultEntry）
- Modify: `tools/map-editor/src/components/EdgePanel.vue`（blockedMessage）
- Modify: `tools/map-editor/src/components/TopologyCanvas.vue`（新建节点带 `kind: 'place'`）
- Modify: `tools/map-editor/src/components/ExportBar.vue`（写新目录、异步校验）
- Modify: `tools/map-editor/src/components/FileMenu.vue`（导入新目录与错误文案）
- Modify: `tools/map-editor/src/components/LocationNode.vue`（显示区域/地点类型标记可选，保持现有 class）
- Modify: `tools/map-editor/README.md`

**Consumes / Produces:**
- Consumes: `@engine/plugins/map-system/compile` 的 `compileMap(rawTomlMap, modName, options)`、`@engine/plugins/map-system/conditions` 的 `validateNavigationCondition(expression)`；正式字段 `places`（`id,name,type,tags,parent,access_condition`）、`regions`（`id,name,type?,tags,parent,default_entry`）、`edges`（`id,from,to,time_cost,bidirectional?,condition?,blocked_message?`）。
- Produces:
  - `MapNode` 增加 `kind: 'place' | 'region'`、`accessCondition?`、`defaultEntry?`；`MapEdge` 增加 `blockedMessage?`。
  - `exportToToml(nodes, edges): Promise<ExportResult>`，`ExportResult = { files: Record<string,string>; placeCount: number; regionCount: number; edgeCount: number }`，`files` 键为 `maps/places/exported.toml` / `maps/regions/exported.toml` / `maps/edges/exported.toml`（仅非空类别）。
  - `parseTopologyFiles(files: Record<string,string>): Promise<ImportResult>` 与 `importFromDir(mapsDir: string): Promise<ImportResult>`（读 `places/`、`regions/`、`edges/`）。
  - `validateMap(nodes, edges, layoutFiles?: Record<string,string>): Promise<ValidationResult>`，错误/警告字符串格式固定为 `` `${file} ${path}：${message}（修复：${suggestion}）` ``，`file` 为虚拟路径 `/mods/editor/maps/...`。
  - 导出路径固定为 `maps/places/exported.toml`、`maps/regions/exported.toml`、`maps/edges/exported.toml`。

**Interfaces / 关键实现数据：**

```ts
// tools/map-editor/src/types/node.ts
export type MapNodeKind = 'place' | 'region'
export interface MapNode {
  id: string
  name: string
  kind: MapNodeKind
  type: string
  parent: string | null
  tags: string[]
  accessCondition?: string
  defaultEntry?: string
  visible: boolean
  position: { x: number; y: number }
  collapsed: boolean
  attrs?: Record<string, any>
}

// tools/map-editor/src/types/edge.ts
export interface MapEdge {
  id: string
  from: string
  to: string
  timeCost: number
  direction: EdgeDirection
  condition?: string
  blockedMessage?: string
  attrs?: Record<string, any>
}
```

- [ ] **Step 1: 配置 `@engine` 别名并写失败测试**

`tools/map-editor/vite.config.ts`：

```ts
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@engine': fileURLToPath(new URL('../../src', import.meta.url)),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: true,
    fs: { allow: ['../..'] },
    watch: { ignored: ['**/src-tauri/**'] },
  },
})
```

`tools/map-editor/tsconfig.json` 的 `compilerOptions` 增加：

```json
"baseUrl": ".",
"paths": { "@engine/*": ["../../src/*"] }
```

重写 `tools/map-editor/src/utils/tomlExport.test.ts`：

```ts
import { parse } from '@iarna/toml'
import { describe, expect, it } from 'vitest'
import { exportToToml } from './tomlExport'
import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'

const place = (id: string, over: Partial<MapNode> = {}): MapNode => ({
  id, name: id, kind: 'place', type: 'room', parent: null, tags: [], visible: true,
  position: { x: 0, y: 0 }, collapsed: false, ...over,
})
const region = (id: string, over: Partial<MapNode> = {}): MapNode => ({
  id, name: id, kind: 'region', type: 'sect', parent: null, tags: [], defaultEntry: 'hall', visible: true,
  position: { x: 0, y: 0 }, collapsed: false, ...over,
})
const edge = (over: Partial<MapEdge> = {}): MapEdge => ({ id: 'e1', from: 'hall', to: 'cliff', timeCost: 5, direction: 'directed', ...over })

describe('exportToToml', () => {
  it('按新 schema 导出 places/regions/edges，不写 visible/attrs 等死字段', async () => {
    const result = await exportToToml([
      place('hall', { type: 'hall', tags: ['public'], parent: 'sect', accessCondition: 'traveler.talents.fly >= 1', attrs: { clickZones: [] } }),
      region('sect', { defaultEntry: 'hall' }),
    ], [edge({ condition: 'traveler.talents.fly >= 1', blockedMessage: '轻功不足' })])

    expect(result).toMatchObject({ placeCount: 1, regionCount: 1, edgeCount: 1 })
    expect(Object.keys(result.files).sort()).toEqual([
      'maps/edges/exported.toml', 'maps/places/exported.toml', 'maps/regions/exported.toml',
    ])
    expect(parse(result.files['maps/places/exported.toml'])).toEqual({
      places: [{ id: 'hall', name: 'hall', type: 'hall', parent: 'sect', tags: ['public'], access_condition: 'traveler.talents.fly >= 1' }],
    })
    expect(parse(result.files['maps/regions/exported.toml'])).toEqual({
      regions: [{ id: 'sect', name: 'sect', type: 'sect', tags: [], default_entry: 'hall' }],
    })
    expect(parse(result.files['maps/edges/exported.toml'])).toEqual({
      edges: [{ id: 'e1', from: 'hall', to: 'cliff', time_cost: 5, condition: 'traveler.talents.fly >= 1', blocked_message: '轻功不足' }],
    })
    expect(result.files['maps/places/exported.toml']).not.toContain('visible')
    expect(result.files['maps/places/exported.toml']).not.toContain('clickZones')
  })

  it('双向只写一条 bidirectional = true；reverse 导出时交换 from/to；按 id 稳定排序', async () => {
    const result = await exportToToml([place('hall'), place('cliff')], [
      edge({ id: 'hall-cliff', direction: 'bidirectional' }),
      edge({ id: 'back', from: 'hall', to: 'cliff', direction: 'reverse', timeCost: 9 }),
    ])
    expect(parse(result.files['maps/edges/exported.toml'])).toEqual({
      edges: [
        { id: 'back', from: 'cliff', to: 'hall', time_cost: 9 },
        { id: 'hall-cliff', from: 'hall', to: 'cliff', time_cost: 5, bidirectional: true },
      ],
    })
  })

  it('省略空类别文件', async () => {
    const result = await exportToToml([place('hall')], [])
    expect(Object.keys(result.files)).toEqual(['maps/places/exported.toml'])
  })
})
```

重写 `tools/map-editor/src/utils/tomlImport.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { parseTopologyFiles } from './tomlImport'

describe('parseTopologyFiles', () => {
  it('解析 places/regions/edges 新 TOML 为编辑器节点与边', async () => {
    const result = await parseTopologyFiles({
      'places/test.toml': '[[places]]\nid = "hall"\nname = "大殿"\ntype = "hall"\ntags = ["public"]\nparent = "sect"\n',
      'regions/test.toml': '[[regions]]\nid = "sect"\nname = "华山派"\ndefault_entry = "hall"\n',
      'edges/test.toml': '[[edges]]\nid = "hall_cliff"\nfrom = "hall"\nto = "cliff"\ntime_cost = 7\nbidirectional = true\ncondition = "traveler.talents.fly >= 1"\nblocked_message = "轻功不足"\n',
    })
    expect(result.nodes.map((node) => [node.id, node.kind, node.parent, node.defaultEntry])).toEqual([
      ['hall', 'place', 'sect', undefined],
      ['sect', 'region', null, 'hall'],
    ])
    expect(result.edges).toEqual([
      expect.objectContaining({
        id: 'hall_cliff', from: 'hall', to: 'cliff', timeCost: 7,
        direction: 'bidirectional', condition: 'traveler.talents.fly >= 1', blockedMessage: '轻功不足',
      }),
    ])
  })

  it('缺少必填 id 时抛出含文件路径与条目位置的错误', async () => {
    await expect(parseTopologyFiles({
      'places/bad.toml': '[[places]]\nname = "无ID"\ntype = "room"\n',
    })).rejects.toThrow('places/bad.toml')
  })
})
```

重写 `tools/map-editor/src/utils/validate.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { validateMap } from './validate'
import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'

const place = (id: string, over: Partial<MapNode> = {}): MapNode => ({
  id, name: id, kind: 'place', type: 'room', parent: null, tags: [], visible: true,
  position: { x: 0, y: 0 }, collapsed: false, ...over,
})
const region = (id: string, over: Partial<MapNode> = {}): MapNode => ({
  id, name: id, kind: 'region', type: 'sect', parent: null, tags: [], defaultEntry: 'hall', visible: true,
  position: { x: 0, y: 0 }, collapsed: false, ...over,
})
const edge = (over: Partial<MapEdge> = {}): MapEdge => ({ id: 'e1', from: 'hall', to: 'cliff', timeCost: 5, direction: 'directed', ...over })

describe('validateMap（正式 compileMap 校验）', () => {
  it('合法 place/region/边通过；编辑器私有 visible/attrs 不进入校验 TOML', async () => {
    const result = await validateMap([
      place('hall', { parent: 'sect', visible: false, attrs: { clickZones: [{ x: 0, y: 0, w: 1, h: 1 }] } }),
      place('cliff', { parent: 'sect' }),
      region('sect', { defaultEntry: 'hall' }),
    ], [edge()])
    expect(result).toEqual({ errors: [], warnings: [] })
  })

  it('报告正式 schema 错误并带文件、路径与修复建议', async () => {
    const result = await validateMap([
      place('hall', { type: '' }),
      region('sect', { defaultEntry: 'missing' }),
    ], [])
    expect(result.errors.length).toBeGreaterThanOrEqual(2)
    expect(result.errors.some((line) => line.includes('/mods/editor/maps/places/exported.toml') && line.includes('places[0].type') && line.includes('修复：'))).toBe(true)
    expect(result.errors.some((line) => line.includes('regions[0].default_entry'))).toBe(true)
  })

  it('使用正式导航条件校验器拒绝 location.id 等非法条件', async () => {
    const result = await validateMap([place('hall'), place('cliff')], [edge({ condition: 'location.id == "hall"' })])
    expect(result.errors.some((line) => line.includes('/mods/editor/maps/edges/exported.toml') && line.includes('edges[0].condition'))).toBe(true)
  })
})
```

重写 `tools/map-editor/src/utils/roundtrip.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { exportToToml } from './tomlExport'
import { parseTopologyFiles } from './tomlImport'
import type { MapNode } from '../types/node'

describe('new-schema TOML round-trip', () => {
  it('导出再导入保留 place/region/edge 核心字段，死字段不复活', async () => {
    const nodes: MapNode[] = [
      { id: 'hall', name: '大殿', kind: 'place', type: 'hall', parent: 'sect', tags: ['public'], accessCondition: 'traveler.talents.fly >= 1', visible: false, position: { x: 0, y: 0 }, collapsed: false },
      { id: 'sect', name: '华山派', kind: 'region', type: 'sect', parent: null, tags: [], defaultEntry: 'hall', visible: true, position: { x: 0, y: 0 }, collapsed: false },
    ]
    const exported = await exportToToml(nodes, [
      { id: 'e1', from: 'hall', to: 'hall', timeCost: 3, direction: 'directed', blockedMessage: '无路' },
    ])
    const imported = await parseTopologyFiles(exported.files)
    expect(imported.nodes.map((node) => [node.id, node.kind, node.accessCondition, node.defaultEntry])).toEqual([
      ['hall', 'place', 'traveler.talents.fly >= 1', undefined],
      ['sect', 'region', undefined, 'hall'],
    ])
    expect(imported.nodes.every((node) => node.visible === true)).toBe(true)
    expect(imported.nodes.every((node) => node.attrs === undefined)).toBe(true)
    expect(imported.edges[0]).toMatchObject({ id: 'e1', from: 'hall', to: 'hall', timeCost: 3, blockedMessage: '无路' })
  })
})
```

其余已有测试的节点工厂补充 `kind: 'place'`（先更新 `mapStore.test.ts` 的 `makeNode` 与 `autoLayout.test.ts` 的节点字面量；`pane` 中所有 `MapNode` 字面量编译错误由 Step 3 一并修正）。

- [ ] **Step 2: 运行编辑器测试确认失败**

Run: `npm --prefix tools/map-editor test -- src/utils/tomlExport.test.ts src/utils/tomlImport.test.ts src/utils/validate.test.ts src/utils/roundtrip.test.ts`  
Expected: 失败，旧导出仍写 `[[locations]]`/`[[edges]]` 无 `id`，旧导入仍读 `locations/graph`，旧 `validateMap` 同步返回且不识别新 schema。

- [ ] **Step 3: 实现新拓扑导出/导入/校验并接通 UI**

`tools/map-editor/src/utils/tomlExport.ts` 完整实现要点：

```ts
import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export interface ExportResult {
  files: Record<string, string>
  placeCount: number
  regionCount: number
  edgeCount: number
}

export async function exportToToml(nodes: MapNode[], edges: MapEdge[]): Promise<ExportResult> {
  const { default: stringify } = await import('@iarna/toml/stringify.js')
  const sortedNodes = [...nodes].sort((a, b) => compareText(a.id, b.id))
  const places = sortedNodes.filter((node) => node.kind === 'place').map((node) => ({
    id: node.id,
    name: node.name,
    type: node.type,
    ...(node.parent ? { parent: node.parent } : {}),
    tags: [...node.tags],
    ...(node.accessCondition?.trim() ? { access_condition: node.accessCondition } : {}),
  }))
  const regions = sortedNodes.filter((node) => node.kind === 'region').map((node) => ({
    id: node.id,
    name: node.name,
    ...(node.type.trim() ? { type: node.type } : {}),
    ...(node.parent ? { parent: node.parent } : {}),
    tags: [...node.tags],
    ...(node.defaultEntry?.trim() ? { default_entry: node.defaultEntry } : {}),
  }))
  const edgeEntries = [...edges].sort((a, b) => compareText(a.id, b.id)).map((edge) => {
    const reverse = edge.direction === 'reverse'
    return {
      id: edge.id,
      from: reverse ? edge.to : edge.from,
      to: reverse ? edge.from : edge.to,
      time_cost: edge.timeCost,
      ...(edge.direction === 'bidirectional' ? { bidirectional: true } : {}),
      ...(edge.condition?.trim() ? { condition: edge.condition } : {}),
      ...(edge.blockedMessage?.trim() ? { blocked_message: edge.blockedMessage } : {}),
    }
  })
  const files: Record<string, string> = {}
  if (places.length > 0) files['maps/places/exported.toml'] = stringify({ places } as any)
  if (regions.length > 0) files['maps/regions/exported.toml'] = stringify({ regions } as any)
  if (edgeEntries.length > 0) files['maps/edges/exported.toml'] = stringify({ edges: edgeEntries } as any)
  return { files, placeCount: places.length, regionCount: regions.length, edgeCount: edgeEntries.length }
}
```

`tools/map-editor/src/utils/tomlImport.ts` 完整实现要点：

```ts
import type { MapNode } from '../types/node'
import type { MapEdge, EdgeDirection } from '../types/edge'

export interface ImportResult {
  nodes: MapNode[]
  edges: MapEdge[]
}

function categoryOf(file: string): 'places' | 'regions' | 'edges' | null {
  if (/(^|\/)places\/[^/]+\.toml$/.test(file)) return 'places'
  if (/(^|\/)regions\/[^/]+\.toml$/.test(file)) return 'regions'
  if (/(^|\/)edges\/[^/]+\.toml$/.test(file)) return 'edges'
  return null
}

export async function parseTopologyFiles(files: Record<string, string>): Promise<ImportResult> {
  const { default: parse } = await import('@iarna/toml/parse-string.js')
  const nodes: MapNode[] = []
  const edges: MapEdge[] = []
  const nodeIds = new Set<string>()
  let edgeSeq = 0
  for (const file of Object.keys(files).sort()) {
    const category = categoryOf(file)
    if (!category) continue
    let data: any
    try {
      data = parse(files[file])
    } catch (error) {
      throw new Error(`${file}: TOML 解析失败：${error instanceof Error ? error.message : String(error)}`)
    }
    if (category === 'places') {
      for (const [index, entry] of (data.places ?? []).entries()) {
        if (typeof entry?.id !== 'string' || !entry.id.trim()) {
          throw new Error(`${file}: places[${index}] 缺少必填字符串字段 id`)
        }
        if (nodeIds.has(entry.id)) throw new Error(`${file}: places[${index}] id '${entry.id}' 重复`)
        nodeIds.add(entry.id)
        nodes.push({
          id: entry.id,
          name: typeof entry.name === 'string' ? entry.name : entry.id,
          kind: 'place',
          type: typeof entry.type === 'string' ? entry.type : '',
          parent: typeof entry.parent === 'string' && entry.parent ? entry.parent : null,
          tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
          ...(typeof entry.access_condition === 'string' ? { accessCondition: entry.access_condition } : {}),
          visible: true,
          position: { x: 0, y: 0 },
          collapsed: false,
        })
      }
    } else if (category === 'regions') {
      for (const [index, entry] of (data.regions ?? []).entries()) {
        if (typeof entry?.id !== 'string' || !entry.id.trim()) {
          throw new Error(`${file}: regions[${index}] 缺少必填字符串字段 id`)
        }
        if (nodeIds.has(entry.id)) throw new Error(`${file}: regions[${index}] id '${entry.id}' 重复`)
        nodeIds.add(entry.id)
        nodes.push({
          id: entry.id,
          name: typeof entry.name === 'string' ? entry.name : entry.id,
          kind: 'region',
          type: typeof entry.type === 'string' ? entry.type : '',
          parent: typeof entry.parent === 'string' && entry.parent ? entry.parent : null,
          tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
          ...(typeof entry.default_entry === 'string' ? { defaultEntry: entry.default_entry } : {}),
          visible: true,
          position: { x: 0, y: 0 },
          collapsed: false,
        })
      }
    } else {
      for (const [index, entry] of (data.edges ?? []).entries()) {
        const id = typeof entry?.id === 'string' && entry.id.trim() ? entry.id : `edge_${edgeSeq++}`
        const direction: EdgeDirection = entry?.bidirectional === true ? 'bidirectional' : 'directed'
        edges.push({
          id,
          from: String(entry?.from ?? ''),
          to: String(entry?.to ?? ''),
          timeCost: typeof entry?.time_cost === 'number' ? entry.time_cost : 10,
          direction,
          ...(typeof entry?.condition === 'string' ? { condition: entry.condition } : {}),
          ...(typeof entry?.blocked_message === 'string' ? { blockedMessage: entry.blocked_message } : {}),
        })
      }
    }
  }
  return { nodes, edges }
}

export async function importFromDir(mapsDir: string): Promise<ImportResult> {
  const { readDir, readTextFile, exists } = await import('@tauri-apps/plugin-fs')
  const files: Record<string, string> = {}
  for (const category of ['places', 'regions', 'edges'] as const) {
    const dir = `${mapsDir}/${category}`
    if (!(await exists(dir))) continue
    for (const entry of (await readDir(dir)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (entry.isFile && entry.name.endsWith('.toml')) {
        files[`${category}/${entry.name}`] = await readTextFile(`${dir}/${entry.name}`)
      }
    }
  }
  if (Object.keys(files).length === 0) return { nodes: [], edges: [] }
  return parseTopologyFiles(files)
}
```

`tools/map-editor/src/utils/validate.ts`：

```ts
import { compileMap } from '@engine/plugins/map-system/compile'
import { validateNavigationCondition } from '@engine/plugins/map-system/conditions'
import type { MapDiagnostic } from '@engine/plugins/map-system/model'
import { exportToToml } from './tomlExport'
import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'

export interface ValidationResult {
  errors: string[]
  warnings: string[]
}

function formatDiagnostic(diagnostic: MapDiagnostic): string {
  return `${diagnostic.file} ${diagnostic.path}：${diagnostic.message}（修复：${diagnostic.suggestion}）`
}

export async function validateMap(
  nodes: MapNode[],
  edges: MapEdge[],
  layoutFiles: Record<string, string> = {},
): Promise<ValidationResult> {
  const exported = await exportToToml(nodes, edges)
  const raw: Record<string, string> = {}
  for (const [relative, content] of Object.entries(exported.files)) {
    raw[`/mods/editor/${relative}`] = content
  }
  for (const [layoutId, content] of Object.entries(layoutFiles)) {
    raw[`/mods/editor/maps/layout/${layoutId}.toml`] = content
  }
  const result = compileMap(raw, 'editor', {
    validateCondition: (expression) => {
      const check = validateNavigationCondition(expression)
      return {
        ok: check.ok,
        message: check.ok ? undefined : (check.error ?? `未知条件字段：${check.unknown.join('、')}`),
        suggestion: '导航条件只使用 traveler/origin/destination/game.time/player 字段',
      }
    },
  })
  return {
    errors: result.diagnostics.filter((d) => d.severity === 'error').map(formatDiagnostic),
    warnings: result.diagnostics.filter((d) => d.severity === 'warning').map(formatDiagnostic),
  }
}
```

UI 与 store 的最小改动：
- `mapStore.loadProject` 对旧项目归一化 `nodes`：`kind: (n as any).kind ?? ((n as any).type === 'region' ? 'region' : 'place')`；不改其它字段。`mapStore.test.ts` 的 `makeNode` 默认 `kind: 'place'`，并加一条旧项目无 `kind` 时按 `type === 'region'` 推断的断言。
- `NodePanel.vue`：
  - 增加 `kind` 下拉（`place`=地点 / `region`=区域），切换调用 `update('kind', value)`；
  - `kind === 'place'` 显示必填 `type` 与可选 `access_condition` 输入（`update('accessCondition', value || undefined)`）；
  - `kind === 'region'` 显示可选 `type` 与必填 `default_entry` 输入（`update('defaultEntry', value || undefined)`），placeholder 提示必须指向归属本区域的 place id；
  - 移除仅旧格式使用的逻辑保留到 Task 3 处理（本 Task 不删除 visible/clickZones，保持现有项目状态兼容）。
- `EdgePanel.vue` 增加 `阻挡提示` 文本域：`update('blockedMessage', value || undefined)`；条件 label 改为 `条件（导航表达式）`。
- `TopologyCanvas.vue` 两处新建节点对象（`createRootNode` 与 `Tab` 新建子节点）增加 `kind: 'place'`；已有 `type` 字段保留。
- `LocationNode.vue` 在 `.node-type` 显示 `{{ node.kind === 'region' ? '区域' : '地点' }} · {{ node.type }}`（无逻辑变更）。
- `ExportBar.vue`：`handleExport` 改为 `const { errors, warnings } = await validateMap(...)`；`const result = await exportToToml(...)`；对 `Object.entries(result.files)` 逐个 `mkdir(dirname)` / 存在确认 / `writeTextFile(`${dir}/${relative}`, content)`；标题改为 `选择导出目录（将创建 maps/places/、maps/regions/、maps/edges/）`；状态文案为 `导出完成：${result.placeCount} 个地点，${result.regionCount} 个区域，${result.edgeCount} 条边 → ${dir}/maps/`。
- `FileMenu.vue` 的 `importFromDir(`${dir}/maps`)` 调用保留；错误与空数据提示改为期望 `{mod目录}/maps/places/*.toml`、`regions/*.toml`、`edges/*.toml`（不再提 `locations`/`graph`）。
- `README.md` 数据格式段落改为新目录与新 schema（places/regions/edges/layout TOML），删除 `maps/locations`、`maps/graph`、`layout/*.json` 旧路径说明。

- [ ] **Step 4: 运行编辑器测试、构建与根类型检查**

Run: `npm --prefix tools/map-editor test -- src/utils/tomlExport.test.ts src/utils/tomlImport.test.ts src/utils/validate.test.ts src/utils/roundtrip.test.ts src/stores/mapStore.test.ts src/utils/autoLayout.test.ts`  
Expected: 全部测试文件通过；`tomlExport` 3 个、`tomlImport` 2 个、`validate` 3 个、`roundtrip` 1 个用例通过。

Run: `npm --prefix tools/map-editor run build`  
Expected: `vue-tsc --noEmit` 0 error 且 `vite build` 成功退出。

Run: `npm run typecheck`  
Expected: 退出码 0。

- [ ] **Step 5: 提交**

```bash
git add tools/map-editor/vite.config.ts tools/map-editor/tsconfig.json \
  tools/map-editor/src/types/node.ts tools/map-editor/src/types/edge.ts \
  tools/map-editor/src/utils/tomlExport.ts tools/map-editor/src/utils/tomlExport.test.ts \
  tools/map-editor/src/utils/tomlImport.ts tools/map-editor/src/utils/tomlImport.test.ts \
  tools/map-editor/src/utils/validate.ts tools/map-editor/src/utils/validate.test.ts \
  tools/map-editor/src/utils/roundtrip.test.ts \
  tools/map-editor/src/stores/mapStore.ts tools/map-editor/src/stores/mapStore.test.ts \
  tools/map-editor/src/utils/autoLayout.test.ts \
  tools/map-editor/src/components/NodePanel.vue tools/map-editor/src/components/EdgePanel.vue \
  tools/map-editor/src/components/TopologyCanvas.vue tools/map-editor/src/components/ExportBar.vue \
  tools/map-editor/src/components/FileMenu.vue tools/map-editor/src/components/LocationNode.vue \
  tools/map-editor/README.md
git commit -m "feat(map-editor): reuse formal map schema and validation for topology files"
```

---

### Task 3: 地图编辑器布局 TOML 导出与死布局字段清理

**Files:**
- Modify: `tools/map-editor/src/types/layout.ts`
- Modify: `tools/map-editor/src/types/node.ts`
- Modify: `tools/map-editor/src/types/edge.ts`
- Modify: `tools/map-editor/src/utils/layoutExport.ts`
- Modify: `tools/map-editor/src/utils/layoutExport.test.ts`
- Modify: `tools/map-editor/src/utils/validate.ts`（布局文件校验）
- Modify: `tools/map-editor/src/utils/validate.test.ts`
- Modify: `tools/map-editor/src/utils/tomlExport.test.ts`（移除 visible 夹具）
- Modify: `tools/map-editor/src/utils/tomlImport.ts`（不再写 visible）
- Modify: `tools/map-editor/src/utils/tomlImport.test.ts`
- Modify: `tools/map-editor/src/utils/roundtrip.test.ts`
- Modify: `tools/map-editor/src/utils/autoLayout.test.ts`
- Modify: `tools/map-editor/src/stores/mapStore.ts`
- Modify: `tools/map-editor/src/stores/mapStore.test.ts`
- Modify: `tools/map-editor/src/components/BackgroundImage.vue`
- Modify: `tools/map-editor/src/components/NodePanel.vue`
- Modify: `tools/map-editor/src/components/EdgePanel.vue`
- Modify: `tools/map-editor/src/components/TopologyCanvas.vue`
- Modify: `tools/map-editor/src/components/LocationNode.vue`
- Modify: `tools/map-editor/src/components/ContextMenu.vue`
- Modify: `tools/map-editor/src/components/ExportBar.vue`
- Modify: `tools/map-editor/README.md`

**Consumes / Produces:**
- Consumes: Task 2 的 `exportToToml`、`parseTopologyFiles`、`validateMap(nodes, edges, layoutFiles)` 与 `@engine` 别名；正式 layout schema `[layout]`（`background?`、`zoom_levels`）、`[[layout.nodes]]`（`place,x,y,w,h,zoom?`）、`[[layout.links]]`（`edge,points,zoom?`）。
- Produces:
  - `LayoutPoint { x, y }`、`LayoutNodeDef { place,x,y,w,h,zoom? }`、`LayoutLinkDef { edge,points,zoom? }`、`LayoutTomlFile { background?, zoom_levels, nodes, links? }`（无 `version`/`subMaps`/`clickZones`/`path`）。
  - `exportLayoutToml(nodes, edges, bgWidth, bgHeight, background?): Promise<string>`。
  - `ExportBar` 的“导出全部 Layout”写入 `maps/layout/${fileId}.toml` 并先调用 `validateMap(nodes, edges, layoutFiles)`；`LayoutNode.place = node.id`；连线 `edge` 为展开后合法 edge id（双向主方向 `:forward`，reverse 使用 edge 原 id 并将 points 反转）。
  - 删除 `MapNode.visible`、`MapNode.attrs`、`MapEdge.attrs`；layout 节点缩放改为 `MapNode.zoom`，连线控制点/缩放改为 `MapEdge.points` / `MapEdge.zoom`；删除点击区域绘制（`clickZones`、`drawingZone`、`drawTargetNodeId`、`startDrawZone`、`stopDrawZone`、`draw-zone-preview` 与 BackgroundImage 的拖拽/缩放手柄）。

- [ ] **Step 1: 写失败测试（layout TOML 与死字段为 0）**

重写 `tools/map-editor/src/utils/layoutExport.test.ts`：

```ts
import { parse } from '@iarna/toml'
import { describe, expect, it } from 'vitest'
import { exportLayoutToml } from './layoutExport'
import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'

const node = (id: string, x = 192, y = 108): MapNode => ({
  id, name: id, kind: 'place', type: 'room', parent: null, tags: [],
  position: { x, y }, collapsed: false, zoom: [1, 2],
})
const edge = (over: Partial<MapEdge> = {}): MapEdge => ({
  id: 'e1', from: 'a', to: 'b', timeCost: 5, direction: 'bidirectional', ...over,
})

describe('exportLayoutToml', () => {
  it('输出正式 [layout]/[[layout.nodes]]/[[layout.links]] 结构', async () => {
    const toml = await exportLayoutToml(
      [node('a'), node('b', 960, 540)],
      [edge({ points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }], zoom: [1, 3] })],
      1920, 1080, 'assets/town.png',
    )
    expect(parse(toml)).toEqual({
      layout: {
        background: 'assets/town.png',
        zoom_levels: 3,
        nodes: [
          { place: 'a', x: 0.1, y: 0.1, w: 0.08, h: 0.06, zoom: [1, 2] },
          { place: 'b', x: 0.5, y: 0.5, w: 0.08, h: 0.06, zoom: [1, 2] },
        ],
        links: [{ edge: 'e1:forward', points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }], zoom: [1, 3] }],
      },
    })
  })

  it('reverse 边用原 edge id 且反转 points；不输出任何死布局字段', async () => {
    const toml = await exportLayoutToml(
      [node('a'), node('b')],
      [edge({ direction: 'reverse', points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }] })],
      1920, 1080,
    )
    const parsed = parse(toml) as any
    expect(parsed.layout.links[0]).toEqual({ edge: 'e1', points: [{ x: 0.9, y: 0.9 }, { x: 0.1, y: 0.1 }] })
    expect(parsed.layout.background).toBeUndefined()
    expect(toml).not.toMatch(/clickZones|click_zones|subMaps|sub_maps|version|\bpath\b/)
  })

  it('少于 2 个控制点的边不生成 links；无 links 时省略 layout.links', async () => {
    const toml = await exportLayoutToml(
      [node('a'), node('b')],
      [edge({ points: [{ x: 0.1, y: 0.1 }] })],
      1920, 1080,
    )
    expect((parse(toml) as any).layout.links).toBeUndefined()
  })
})
```

在 `tools/map-editor/src/utils/validate.test.ts` 追加布局校验用例：

```ts
it('通过正式 compileMap 校验布局文件（悬空 edge / 点数不足）', async () => {
  const badLayout = [
    '[layout]',
    'zoom_levels = 2',
    '[[layout.nodes]]',
    'place = "hall"',
    'x = 0.1',
    'y = 0.2',
    'w = 0.1',
    'h = 0.1',
    '[[layout.links]]',
    'edge = "missing"',
    'points = [{ x = 0.1, y = 0.2 }]',
  ].join('\n')
  const result = await validateMap(
    [place('hall'), place('cliff')],
    [edge({ points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }] })],
    { town: badLayout },
  )
  expect(result.errors.some((line) => line.includes('/mods/editor/maps/layout/town.toml') && line.includes('layout.links[0].edge'))).toBe(true)
  expect(result.errors.some((line) => line.includes('layout.links[0].points'))).toBe(true)
})
```

在 `tools/map-editor/src/stores/mapStore.test.ts` 追加旧项目迁移断言：

```ts
it('loadProject 兼容旧项目：归一化 kind/zoom/points，丢弃 clickZones/visible/attrs', () => {
  const store = useMapStore()
  store.loadProject({
    version: 3, name: 'old', viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [
      { id: 'a', name: 'A', type: 'region', parent: null, tags: [], visible: false, position: { x: 1, y: 2 }, collapsed: false, attrs: { zoom: [1, 2], clickZones: [{ x: 0, y: 0, w: 1, h: 1 }] } },
      { id: 'b', name: 'B', type: 'room', parent: null, tags: [], visible: true, position: { x: 3, y: 4 }, collapsed: false },
    ],
    edges: [
      { id: 'e1', from: 'a', to: 'b', timeCost: 5, direction: 'directed', attrs: { path: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }], zoom: [1, 3] } },
    ],
  } as any)
  expect(store.nodes[0]).toMatchObject({ id: 'a', kind: 'region', zoom: [1, 2] })
  expect(store.nodes[0]).not.toHaveProperty('visible')
  expect(store.nodes[0]).not.toHaveProperty('attrs')
  expect(store.edges[0]).toMatchObject({ points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }], zoom: [1, 3] })
  expect(store.edges[0]).not.toHaveProperty('attrs')
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm --prefix tools/map-editor test -- src/utils/layoutExport.test.ts src/utils/validate.test.ts src/stores/mapStore.test.ts`  
Expected: 失败，`exportLayoutToml` 不存在，旧 `exportLayout` 仍输出 JSON 形状 `version/subMaps/clickZones/path`，旧 `loadProject` 原样保留 `visible/attrs`。

- [ ] **Step 3: 实现新布局导出、校验接线并清理死字段**

`tools/map-editor/src/types/layout.ts` 替换为：

```ts
export interface LayoutPoint {
  x: number
  y: number
}

export interface LayoutNodeDef {
  place: string
  x: number
  y: number
  w: number
  h: number
  zoom?: [number, number]
}

export interface LayoutLinkDef {
  edge: string
  points: LayoutPoint[]
  zoom?: [number, number]
}

export interface LayoutTomlFile {
  background?: string
  zoom_levels: number
  nodes: LayoutNodeDef[]
  links?: LayoutLinkDef[]
}
```

`tools/map-editor/src/types/node.ts` 最终为：

```ts
export type MapNodeKind = 'place' | 'region'
export interface MapNode {
  id: string
  name: string
  kind: MapNodeKind
  type: string
  parent: string | null
  tags: string[]
  accessCondition?: string
  defaultEntry?: string
  position: { x: number; y: number }
  collapsed: boolean
  zoom?: [number, number]
}
```

`tools/map-editor/src/types/edge.ts` 最终为：

```ts
import type { LayoutPoint } from './layout'

export type EdgeDirection = 'directed' | 'reverse' | 'bidirectional'

export interface MapEdge {
  id: string
  from: string
  to: string
  timeCost: number
  direction: EdgeDirection
  condition?: string
  blockedMessage?: string
  points?: LayoutPoint[]
  zoom?: [number, number]
}
```

`tools/map-editor/src/utils/layoutExport.ts`：

```ts
import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'
import type { LayoutLinkDef, LayoutNodeDef, LayoutTomlFile } from '../types/layout'

const ZOOM_LEVELS = 3
const toProp = (px: number, max: number): number => (max > 0 ? px / max : 0)

export async function exportLayoutToml(
  nodes: MapNode[],
  edges: MapEdge[],
  bgWidth: number,
  bgHeight: number,
  background?: string,
): Promise<string> {
  const { default: stringify } = await import('@iarna/toml/stringify.js')
  const sortedNodes = [...nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const idSet = new Set(sortedNodes.map((node) => node.id))
  const layoutNodes: LayoutNodeDef[] = sortedNodes.map((node) => ({
    place: node.id,
    x: toProp(node.position.x, bgWidth),
    y: toProp(node.position.y, bgHeight),
    w: 0.08,
    h: 0.06,
    ...(node.zoom ? { zoom: [node.zoom[0], node.zoom[1]] as [number, number] } : {}),
  }))
  const layoutLinks: LayoutLinkDef[] = []
  for (const edge of [...edges].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (!idSet.has(edge.from) || !idSet.has(edge.to)) continue
    if (!edge.points || edge.points.length < 2) continue
    const reversePoints = edge.direction === 'reverse'
    const points = (reversePoints ? [...edge.points].reverse() : edge.points).map((point) => ({ x: point.x, y: point.y }))
    const edgeId = edge.direction === 'bidirectional' ? `${edge.id}:forward` : edge.id
    layoutLinks.push({
      edge: edgeId,
      points,
      ...(edge.zoom ? { zoom: [edge.zoom[0], edge.zoom[1]] as [number, number] } : {}),
    })
  }
  const layout: LayoutTomlFile = {
    ...(background ? { background } : {}),
    zoom_levels: ZOOM_LEVELS,
    nodes: layoutNodes,
    ...(layoutLinks.length > 0 ? { links: layoutLinks } : {}),
  }
  return stringify({ layout } as any)
}
```

`validate.ts` 已支持 Task 2 的 `layoutFiles` 参数（Task 2 即写入），本步只需将 `validate.ts` 的 `layout_files` 虚拟路径与正式布局字段对齐并在 `ExportBar` 接入。若 Task 2 尚未加 `layoutFiles` 参数，按 Task 2 `validate.ts` 完整代码补齐。

清理与 UI 改动（逐文件）：
- `mapStore.ts`：删除 `drawingZone`/`drawTargetNodeId`、`startDrawZone`/`stopDrawZone` 及 return 中对应项；`loadProject` 归一化：
  ```ts
  const loadedNodes = project.nodes.map((node: any) => ({
    id: node.id,
    name: node.name,
    kind: node.kind ?? (node.type === 'region' ? 'region' : 'place'),
    type: node.type,
    parent: node.parent ?? null,
    tags: Array.isArray(node.tags) ? [...node.tags] : [],
    ...(node.accessCondition ? { accessCondition: node.accessCondition } : {}),
    ...(node.defaultEntry ? { defaultEntry: node.defaultEntry } : {}),
    position: { x: node.position?.x ?? 0, y: node.position?.y ?? 0 },
    collapsed: Boolean(node.collapsed),
    ...(node.zoom ?? node.attrs?.zoom ? { zoom: (node.zoom ?? node.attrs.zoom) as [number, number] } : {}),
  }))
  const loadedEdges = project.edges.map((edge: any) => ({
    id: edge.id,
    from: edge.from,
    to: edge.to,
    timeCost: edge.timeCost,
    direction: edge.direction,
    ...(edge.condition ? { condition: edge.condition } : {}),
    ...(edge.blockedMessage ? { blockedMessage: edge.blockedMessage } : {}),
    ...(edge.points ?? edge.attrs?.path ? { points: (edge.points ?? edge.attrs.path).map((p: any) => ({ x: p.x, y: p.y })) } : {}),
    ...(edge.zoom ?? edge.attrs?.zoom ? { zoom: (edge.zoom ?? edge.attrs.zoom) as [number, number] } : {}),
  }))
  ```
  `loadProject` 使用 `loadedNodes`/`loadedEdges`；`toProject()` 仍写 `version: 3`（项目文件格式版本，不是 layout 字段）。
- `tomlImport.ts`：节点/边对象删除 `visible: true` 与 `attrs`；其余按 Task 2 代码。
- `tomlExport.test.ts`/`tomlImport.test.ts`/`roundtrip.test.ts`/`autoLayout.test.ts`/`validate.test.ts` 的节点/边夹具删除 `visible` 与 `attrs`；`roundtrip.test.ts` 断言去掉 `visible` 相关断言。
- `NodePanel.vue`：删除 `bulkVisible`、`applyBulkVisible`、可见 checkbox、`nodeAttrs`、`addClickZone`/`removeClickZone`/`updateClickZone`、点击区域模板块；`updateZoom` 改为 `mapStore.updateNode(node.value.id, { zoom })`，读取 `node.zoom ?? [1, 3]`；保留 Task 2 的 kind/type/parent/accessCondition/defaultEntry/tags；模板中 `v-if="mapStore.isModeB"` 只保留 Zoom 范围。
- `EdgePanel.vue`：`edgeAttrs` 删除；`addPathPoint`/`removePathPoint`/`updatePathPoint`/`updateZoom` 改写 `edge.value.points` / `edge.value.zoom`；模板循环 `edge.points ?? []`，label 改为“路径控制点”，保留 condition/blockedMessage/timeCost/direction。
- `TopologyCanvas.vue`：删除 `playDraw` 相关 `drawStartScreen`/`drawCurrentScreen`/`windowDrawMouseUpBound`/`onPaneMouseDown`/`onPaneMouseMove`/`onPaneMouseUp`/`getDrawStyle` 与模板 `.draw-zone-preview`、`:pan-on-drag="!mapStore.drawingZone"`（改 `:pan-on-drag="true"`）；`plainNode`/`plainEdge` 直接返回浅拷贝（`{ ...n }` / `{ ...e }`）；`syncRender` 删除 `if (!n.visible)` 样式与 `style` 字段；新建节点对象不含 `visible`；`onConnect` 仍生成 `direction: 'bidirectional'`，边对象无 `attrs`；`BackgroundImage` 保留背景图调用。
- `LocationNode.vue`：`:class="{ collapsed: node.collapsed }"`（删除 `invisible` 类与 CSS）；模板 type 行显示 `{{ node.kind === 'region' ? '区域' : '地点' }} · {{ node.type }}`。
- `ContextMenu.vue`：删除 `toggleVisible` 与模板中“切换显隐”菜单项，删除 `toggleVisible` 对 `visible` 的访问。
- `BackgroundImage.vue`：只保留背景图显示（`props.url/width/height`、`useVueFlow().viewport` 生成 `bgStyle`、`<img>`），删除所有 `ClickZone`、拖拽/缩放、`useMapStore`、`useUiStore`、模板中的 `.click-zone` 与相关 CSS。
- `ExportBar.vue` 的 `handleExportLayout`：
  1. 先算每个 `mapId` 的 `layoutToml = await exportLayoutToml(layoutNodes, layoutEdges, ctx.bgImageWidth ?? 0, ctx.bgImageHeight ?? 0, ctx.backgroundPath)`，其中 `layoutNodes`/`layoutEdges` 取法保持现有（但节点无 attrs 依赖）；
  2. `const layoutFiles: Record<string,string> = {}` 按 `fileId -> layoutToml` 收集（fileId 仍按现有主地图提示或 focus 节点 id 规则）；
  3. `const { errors, warnings } = await validateMap(mapStore.nodes, mapStore.edges, layoutFiles)`；有 errors 则 alert 阻止，warnings 确认；
  4. 检查 `${dir}/maps/layout/${fileId}.toml` 存在则确认覆盖；
  5. 只写 `.toml` 文件（`await writeTextFile(`${dir}/maps/layout/${fileId}.toml`, layoutToml)`），状态为 `Layout 导出完成：${count} 个视觉地图 → ${dir}/maps/layout/`；标题提示改为 `导出全部视觉地图 layout TOML`。
- `README.md` 数据格式/B 模式段落把 `layout/*.json` 改为 `maps/layout/*.toml`，删除点击区域/子地图 JSON 描述，注明“布局只含坐标、缩放与背景，不含拓扑；校验复用引擎 `compileMap`”。

- [ ] **Step 4: 运行编辑器测试、构建与静态扫描**

Run: `npm --prefix tools/map-editor test`  
Expected: 编辑器包全部测试通过（含 `layoutExport` 3 个、`validate` 4 个、`mapStore` 旧项目迁移用例）。

Run: `npm --prefix tools/map-editor run build`  
Expected: `vue-tsc --noEmit` 0 error，`vite build` 成功。

Run: `rg -n "clickZones|subMaps|drawingZone|drawTargetNodeId|startDrawZone|stopDrawZone|click-zone|draw-zone-preview|\\.attrs|\\.visible\\b|visible:" tools/map-editor/src tools/map-editor/README.md`  
Expected: 无输出（退出码 1；`toProject` 的 `version: 3` 与 Task 2 无关的文案词汇不得作为字段/文本残留）。

- [ ] **Step 5: 提交**

```bash
git add tools/map-editor/src/types/layout.ts tools/map-editor/src/types/node.ts tools/map-editor/src/types/edge.ts \
  tools/map-editor/src/utils/layoutExport.ts tools/map-editor/src/utils/layoutExport.test.ts \
  tools/map-editor/src/utils/validate.ts tools/map-editor/src/utils/validate.test.ts \
  tools/map-editor/src/utils/tomlExport.test.ts tools/map-editor/src/utils/tomlImport.ts tools/map-editor/src/utils/tomlImport.test.ts \
  tools/map-editor/src/utils/roundtrip.test.ts tools/map-editor/src/utils/autoLayout.test.ts \
  tools/map-editor/src/stores/mapStore.ts tools/map-editor/src/stores/mapStore.test.ts \
  tools/map-editor/src/components/BackgroundImage.vue tools/map-editor/src/components/NodePanel.vue \
  tools/map-editor/src/components/EdgePanel.vue tools/map-editor/src/components/TopologyCanvas.vue \
  tools/map-editor/src/components/LocationNode.vue tools/map-editor/src/components/ContextMenu.vue \
  tools/map-editor/src/components/ExportBar.vue tools/map-editor/README.md
git commit -m "feat(map-editor): export layout TOML through formal schema and remove dead layout fields"
```

---

### Task 4: 从 TOML 生成世界概览、区域 Mermaid、地点层级与路线诊断文档

**Files:**
- Create: `scripts/map-docs/load-maps.ts`
- Create: `scripts/map-docs/generate.ts`
- Create: `scripts/map-docs/generate.test.ts`
- Create: `scripts/map-docs/cli.ts`
- Create: `scripts/map-docs/cli.test.ts`
- Create: `scripts/gen-map-docs.mjs`
- Modify: `package.json`（增加 `gen:map-docs`、`check:map-docs`）
- Create（由命令生成，非手写）：`docs/generated/map/world-overview.md`
- Create（由命令生成，非手写）：`docs/generated/map/regions.md`
- Create（由命令生成，非手写）：`docs/generated/map/hierarchy.md`
- Create（由命令生成，非手写）：`docs/generated/map/route-diagnostics.md`
- Modify: `docs/master-todo.md`（关闭“地图层级文档自动生成”）

**Consumes / Produces:**
- Consumes: 正式 `compileMap(rawTomlMap, modName, options)`、`validateNavigationCondition`、`loadMoveConfig(rawTomlMap, modName)`、`CompiledMap` / `MapDiagnostic` / `PlaceDef` / `RegionDef`、`RawTomlMap`；`mods/<modName>/maps/**/*.toml` 与 `mods/<modName>/definitions/move.toml`。
- Produces:
  - `load-maps.ts`：`LoadedModMap { modName; rawTomlMap; result: CompileResult }`、`collectModMaps(rootDir: string): LoadedModMap[]`。
  - `generate.ts`：`renderWorldOverview`、`renderRegionMermaid`、`renderHierarchy`、`renderRouteDiagnostics`、`generateMapDocs(mods): { files: Record<string,string>; hasErrors: boolean }`；文件键为 `world-overview.md` / `regions.md` / `hierarchy.md` / `route-diagnostics.md`。
  - `cli.ts`：`runMapDocsCli(argv: string[], options: { rootDir: string; stdout?: (line: string) => void; stderr?: (line: string) => void }): number`，支持 `--check`、`--root=<dir>`。
  - `gen-map-docs.mjs`：Vite SSR 加载 `scripts/map-docs/cli.ts` 并以 `process.cwd()` 为 root 执行，透传 `--check` 等参数和退出码。
  - `package.json` scripts：`"gen:map-docs": "node scripts/gen-map-docs.mjs"`、`"check:map-docs": "node scripts/gen-map-docs.mjs --check"`。

**生成内容契约（确定性）：**
- `world-overview.md`：每个模组一行汇总（`地点/区域/有向边/布局/error/warning`）+ 每模组的区域表（区域 ID、名称、默认入口、归属地点数）、地点类型计数表、布局表（布局 ID、节点数、连线数、背景）；无布局显示 `> （无视觉布局）`。
- `regions.md`：每模组每个 region 一个 ` ```mermaid ` 的 `flowchart TD`；节点标签 = 目录 `name` + `（id）` + 默认入口/区域外标记；包含归属该 region 的地点以及从归属地点出发到区域外的目标节点；边标签 = `耗时 N 分钟 · edgeId`；含全区内无出边时的 `%% 该区域没有从归属地点出发的边`。
- `hierarchy.md`：每模组按 parent 树输出缩进 Markdown 列表；区域显示 `[区域] 名称 \`id\` · 默认入口=\`default_entry\``（可选 `type`/`tags`），地点显示 `[地点] 名称 \`id\` · type=...`（含 tags 与“有进入条件”标记）；孤立/不可达节点安全兜底，成环不会死循环。
- `route-diagnostics.md`：明确标注“开发者视图，包含完整条件表达式，玩家 UI 不显示”；每模组列出全部 `MapDiagnostic`（含文件、路径、消息、修复建议）与全部展开后有向边的表（边 ID、起点名/ID、终点名/ID、耗时、完整条件、`blocked_message`）。

- [ ] **Step 1: 写失败测试（纯渲染 + 中文路径 CLI 确定性）**

创建 `scripts/map-docs/generate.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { compileMap } from '../../src/plugins/map-system/compile'
import { validateNavigationCondition } from '../../src/plugins/map-system/conditions'
import { generateMapDocs } from './generate'
import type { LoadedModMap } from './load-maps'

function demoMod(modName: string): LoadedModMap {
  const rawTomlMap = {
    [`/mods/${modName}/maps/places/base.toml`]: [
      '[[places]]',
      'id = "sect_hall"',
      'name = "大殿"',
      'type = "hall"',
      'tags = ["public", "sword"]',
      'parent = "huashan"',
      '',
      '[[places]]',
      'id = "cliff"',
      'name = "思过崖"',
      'type = "scenic"',
      'tags = ["secluded"]',
      'parent = "sect_hall"',
      'access_condition = "traveler.talents.fly >= 1"',
      '',
      '[[places]]',
      'id = "inn"',
      'name = "山脚客栈"',
      'type = "inn"',
      'tags = ["rest"]',
    ].join('\n'),
    [`/mods/${modName}/maps/regions/base.toml`]: [
      '[[regions]]',
      'id = "huashan"',
      'name = "华山派"',
      'type = "sect"',
      'tags = ["sword"]',
      'default_entry = "sect_hall"',
    ].join('\n'),
    [`/mods/${modName}/maps/edges/base.toml`]: [
      '[[edges]]',
      'id = "hall-cliff"',
      'from = "sect_hall"',
      'to = "cliff"',
      'time_cost = 12',
      'bidirectional = true',
      'condition = "traveler.talents.fly >= 1"',
      'blocked_message = "轻功不足"',
      '',
      '[[edges]]',
      'id = "cliff-inn"',
      'from = "cliff"',
      'to = "inn"',
      'time_cost = 5',
      'bidirectional = true',
    ].join('\n'),
    [`/mods/${modName}/maps/layout/base.toml`]: [
      '[layout]',
      'background = "assets/huashan.png"',
      'zoom_levels = 2',
      '[[layout.nodes]]',
      'place = "sect_hall"',
      'x = 0.1',
      'y = 0.2',
      'w = 0.1',
      'h = 0.1',
      '[[layout.links]]',
      'edge = "hall-cliff:forward"',
      'points = [{ x = 0.1, y = 0.2 }, { x = 0.3, y = 0.4 }]',
    ].join('\n'),
  }
  const result = compileMap(rawTomlMap, modName, {
    validateCondition: (expression) => ({ ok: validateNavigationCondition(expression).ok }),
  })
  return { modName, rawTomlMap, result }
}

describe('generateMapDocs', () => {
  it('生成世界概览/区域 Mermaid/层级/路线诊断四份确定性文档', () => {
    const result = generateMapDocs([demoMod('武侠测试')])
    expect(result.hasErrors).toBe(false)
    expect(Object.keys(result.files).sort()).toEqual(['hierarchy.md', 'regions.md', 'route-diagnostics.md', 'world-overview.md'])
    const overview = result.files['world-overview.md']
    expect(overview).toContain('| 武侠测试 | 3 | 1 | 4 | 1 | 0 | 0 |')
    expect(overview).toContain('| `huashan` | 华山派 | `sect_hall` | 2 |')
    expect(overview).toContain('| `base` | 1 | 1 | assets/huashan.png |')
    const regions = result.files['regions.md']
    expect(regions).toContain('### 华山派（`huashan`）')
    expect(regions).toContain('flowchart TD')
    expect(regions).toContain('默认入口')
    expect(regions).toContain('12 分钟 · hall-cliff:forward')
    expect(regions).toContain('区域外')
    const hierarchy = result.files['hierarchy.md']
    expect(hierarchy).toContain('- [区域] 华山派 `huashan` · type=sect · 默认入口=`sect_hall` · tags=sword')
    expect(hierarchy).toContain('  - [地点] 大殿 `sect_hall` · type=hall · tags=public,sword')
    expect(hierarchy).toContain('    - [地点] 思过崖 `cliff` · type=scenic · tags=secluded · 有进入条件')
    expect(hierarchy).toContain('- [地点] 山脚客栈 `inn` · type=inn · tags=rest')
    const diagnostics = result.files['route-diagnostics.md']
    expect(diagnostics).toContain('开发者视图')
    expect(diagnostics).toContain('traveler.talents.fly >= 1')
    expect(diagnostics).toContain('轻功不足')
    expect(diagnostics).toContain('hall-cliff:reverse')
    for (const content of Object.values(result.files)) expect(content.endsWith('\n')).toBe(true)
  })

  it('输入模组顺序不影响输出；无误报 error', () => {
    const a = generateMapDocs([demoMod('乙'), demoMod('甲')])
    const b = generateMapDocs([demoMod('甲'), demoMod('乙')])
    expect(a.files).toEqual(b.files)
    expect(a.hasErrors).toBe(false)
  })
})
```

创建 `scripts/map-docs/cli.test.ts`：

```ts
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runMapDocsCli } from './cli'

const tempDirs: string[] = []
function makeTempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'map-docs-中文-'))
  tempDirs.push(dir)
  return dir
}
function write(root: string, relative: string, content: string): void {
  const full = path.join(root, ...relative.split('/'))
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content, 'utf8')
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function seed(root: string): void {
  write(root, 'mods/武侠测试/maps/places/base.toml', [
    '[[places]]', 'id = "hall"', 'name = "大殿"', 'type = "hall"', 'parent = "sect"', '',
    '[[places]]', 'id = "cliff"', 'name = "思过崖"', 'type = "scenic"', 'parent = "hall"',
  ].join('\n'))
  write(root, 'mods/武侠测试/maps/regions/base.toml', '[[regions]]\nid = "sect"\nname = "华山派"\ndefault_entry = "hall"\n')
  write(root, 'mods/武侠测试/maps/edges/base.toml', '[[edges]]\nid = "hall-cliff"\nfrom = "hall"\nto = "cliff"\ntime_cost = 10\ncondition = "traveler.talents.fly >= 1"\nblocked_message = "轻功不足"\n')
}

describe('runMapDocsCli', () => {
  it('生成到 docs/generated/map，支持中文路径、幂等，并可用 --check 识别过期/缺失', () => {
    const root = makeTempRoot()
    seed(root)
    const stdout: string[] = []
    const stderr: string[] = []
    const io = { rootDir: root, stdout: (line: string) => stdout.push(line), stderr: (line: string) => stderr.push(line) }

    expect(runMapDocsCli([], io)).toBe(0)
    expect(stderr).toEqual([])
    expect(stdout.join('\n')).toContain('[map-docs] 已生成 4 个文件 → docs/generated/map/')
    const outDir = path.join(root, 'docs', 'generated', 'map')
    const names = fs.readdirSync(outDir).sort()
    expect(names).toEqual(['hierarchy.md', 'regions.md', 'route-diagnostics.md', 'world-overview.md'])
    const before = Object.fromEntries(names.map((name) => [name, fs.readFileSync(path.join(outDir, name), 'utf8')]))
    expect(before['world-overview.md']).toContain('武侠测试')
    expect(before['world-overview.md']).toContain('华山派')
    expect(before['hierarchy.md']).toContain('思过崖')
    for (const content of Object.values(before)) expect(content.includes('\r\n')).toBe(false)

    expect(runMapDocsCli([], io)).toBe(0)
    for (const name of names) expect(fs.readFileSync(path.join(outDir, name), 'utf8')).toBe(before[name])

    // CRLF checkout 不算过期
    fs.writeFileSync(path.join(outDir, 'regions.md'), before['regions.md'].replace(/\n/g, '\r\n'), 'utf8')
    expect(runMapDocsCli(['--check'], io)).toBe(0)

    // 内容变化算过期，--check 不改文件
    const altered = before['hierarchy.md'].replace('思过崖', '被手改')
    fs.writeFileSync(path.join(outDir, 'hierarchy.md'), altered, 'utf8')
    const checkErr: string[] = []
    expect(runMapDocsCli(['--check'], { ...io, stderr: (line: string) => checkErr.push(line) })).toBe(1)
    expect(checkErr.join('\n')).toContain('docs/generated/map/hierarchy.md')
    expect(fs.readFileSync(path.join(outDir, 'hierarchy.md'), 'utf8')).toBe(altered)
  })

  it('存在编译 error 诊断时报告 file/path/message 并返回 1', () => {
    const root = makeTempRoot()
    seed(root)
    write(root, 'mods/坏模组/maps/places/bad.toml', '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\nparent = "missing"\n')
    const stderr: string[] = []
    const code = runMapDocsCli([], { rootDir: root, stdout: () => {}, stderr: (line: string) => stderr.push(line) })
    expect(code).toBe(1)
    expect(stderr.join('\n')).toContain('/mods/坏模组/maps/places/bad.toml')
    expect(stderr.join('\n')).toContain('places[0].parent')
    expect(stderr.join('\n')).toContain('parent')
    expect(fs.readFileSync(path.join(root, 'docs', 'generated', 'map', 'route-diagnostics.md'), 'utf8')).toContain('places[0].parent')
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run scripts/map-docs/generate.test.ts scripts/map-docs/cli.test.ts`  
Expected: 失败，报找不到 `./generate` / `./cli`、`./load-maps`。

- [ ] **Step 3: 实现 load-maps.ts、generate.ts、cli.ts 与 Vite SSR 启动器**

`scripts/map-docs/load-maps.ts`（完整）：

```ts
import fs from 'node:fs'
import path from 'node:path'
import type { RawTomlMap } from '../../src/core/mod-types'
import { compileMap } from '../../src/plugins/map-system/compile'
import { validateNavigationCondition } from '../../src/plugins/map-system/conditions'
import { loadMoveConfig } from '../../src/plugins/map-system/load'
import type { CompileResult } from '../../src/plugins/map-system/model'

export interface LoadedModMap {
  modName: string
  rawTomlMap: RawTomlMap
  result: CompileResult
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const DEFAULT_MOVE_PATH = '/src/plugins/map-system/data/default/move.toml'
const DEFAULT_MOVE_TOML = '[move]\nedge_default_time_cost = 10\n'

function walkTomlFiles(dir: string, prefix: string, out: Record<string, string>): void {
  if (!fs.existsSync(dir)) return
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => compareText(a.name, b.name))
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) walkTomlFiles(full, rel, out)
    else if (entry.isFile() && entry.name.endsWith('.toml')) out[rel] = fs.readFileSync(full, 'utf8')
  }
}

export function collectModMaps(rootDir: string): LoadedModMap[] {
  const modsDir = path.join(rootDir, 'mods')
  if (!fs.existsSync(modsDir)) return []
  const defaultMovePath = path.join(rootDir, 'src', 'plugins', 'map-system', 'data', 'default', 'move.toml')
  const defaultMove = fs.existsSync(defaultMovePath) ? fs.readFileSync(defaultMovePath, 'utf8') : DEFAULT_MOVE_TOML
  const result: LoadedModMap[] = []
  const modDirs = fs.readdirSync(modsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => compareText(a.name, b.name))
  for (const modEntry of modDirs) {
    const modName = modEntry.name
    const collected: Record<string, string> = {}
    walkTomlFiles(path.join(modsDir, modName, 'maps'), '', collected)
    if (Object.keys(collected).length === 0) continue
    const rawTomlMap: RawTomlMap = { [DEFAULT_MOVE_PATH]: defaultMove }
    for (const [rel, content] of Object.entries(collected).sort(([a], [b]) => compareText(a, b))) {
      rawTomlMap[`/mods/${modName}/maps/${rel}`] = content
    }
    const movePath = path.join(modsDir, modName, 'definitions', 'move.toml')
    if (fs.existsSync(movePath)) {
      rawTomlMap[`/mods/${modName}/definitions/move.toml`] = fs.readFileSync(movePath, 'utf8')
    }
    const move = loadMoveConfig(rawTomlMap, modName)
    const compiled = compileMap(rawTomlMap, modName, {
      defaultEdgeTimeCost: move.edge_default_time_cost,
      validateCondition: (expression) => {
        const check = validateNavigationCondition(expression)
        return {
          ok: check.ok,
          message: check.ok ? undefined : (check.error ?? `未知条件字段：${check.unknown.join('、')}`),
          suggestion: '使用 traveler/origin/destination/game.time/player 条件字段',
        }
      },
    })
    result.push({ modName, rawTomlMap, result: compiled })
  }
  return result
}
```

`scripts/map-docs/generate.ts`（完整渲染逻辑，按 Global Constraints 的码点比较器与固定表头）：

```ts
import type { LoadedModMap } from './load-maps'
import type { CompiledMap, MapDiagnostic, PlaceDef, RegionDef } from '../../src/plugins/map-system/model'

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const mdCell = (value: unknown): string => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
const mermaidText = (value: unknown): string => String(value ?? '')
  .replace(/&/g, '#amp;').replace(/"/g, '#quot;').replace(/\|/g, '#124;').replace(/\r?\n/g, ' ')

function header(title: string): string[] {
  return [
    `# ${title}（生成物，勿手改）`,
    '',
    '> 自动生成：`npm run gen:map-docs`（`scripts/gen-map-docs.mjs`）；**勿手改**。校验：`npm run check:map-docs`。',
    '',
  ]
}
const sortMods = (mods: readonly LoadedModMap[]): LoadedModMap[] => [...mods].sort((a, b) => compareText(a.modName, b.modName))
const placesOf = (map: CompiledMap): PlaceDef[] => [...map.catalog.placeMap.values()].sort((a, b) => compareText(a.id, b.id))
const regionsOf = (map: CompiledMap): RegionDef[] =>
  [...map.catalog.nodeMap.values()].filter((node): node is RegionDef => node.kind === 'region').sort((a, b) => compareText(a.id, b.id))
const diagnosticsOf = (mod: LoadedModMap): MapDiagnostic[] => [...mod.result.diagnostics].sort((a, b) =>
  compareText(a.file, b.file) || compareText(a.path, b.path) || compareText(a.message, b.message))
const belongsTo = (map: CompiledMap, placeId: string, regionId: string): boolean =>
  placeId === regionId || map.catalog.ancestorsOf(placeId).some((ancestor) => ancestor.id === regionId)

export function renderWorldOverview(mods: readonly LoadedModMap[]): string {
  const lines = header('地图世界概览')
  lines.push('## 汇总', '', '| 模组 | 地点 | 区域 | 有向边 | 布局 | error | warning |', '|---|---:|---:|---:|---:|---:|---:|')
  for (const mod of sortMods(mods)) {
    const map = mod.result.map
    const diagnostics = diagnosticsOf(mod)
    lines.push(`| ${mdCell(mod.modName)} | ${map.catalog.placeMap.size} | ${regionsOf(map).length} | ${map.graph.edges().length} | ${map.layouts.size} | ${diagnostics.filter((d) => d.severity === 'error').length} | ${diagnostics.filter((d) => d.severity === 'warning').length} |`)
  }
  lines.push('')
  for (const mod of sortMods(mods)) {
    const map = mod.result.map
    lines.push(`## ${mod.modName}`, '', '### 区域', '', '| 区域 ID | 名称 | 默认入口 | 归属地点数 |', '|---|---|---|---:|')
    for (const region of regionsOf(map)) {
      const count = placesOf(map).filter((place) => belongsTo(map, place.id, region.id)).length
      lines.push(`| \`${mdCell(region.id)}\` | ${mdCell(region.name)} | \`${mdCell(region.defaultEntry)}\` | ${count} |`)
    }
    lines.push('', '### 地点类型', '', '| type | 数量 |', '|---|---:|')
    const byType = new Map<string, number>()
    for (const place of placesOf(map)) byType.set(place.type, (byType.get(place.type) ?? 0) + 1)
    for (const [type, count] of [...byType].sort(([a], [b]) => compareText(a, b))) lines.push(`| ${mdCell(type)} | ${count} |`)
    lines.push('', '### 布局', '')
    const layouts = [...map.layouts.values()].sort((a, b) => compareText(a.id, b.id))
    if (layouts.length === 0) {
      lines.push('> （无视觉布局）')
    } else {
      lines.push('| 布局 ID | 节点 | 连线 | 背景 |', '|---|---:|---:|---|')
      for (const layout of layouts) lines.push(`| \`${mdCell(layout.id)}\` | ${layout.nodes.length} | ${layout.links.length} | ${mdCell(layout.background ?? '—')} |`)
    }
    lines.push('')
  }
  return lines.join('\n').replace(/\n+$/, '') + '\n'
}

export function renderRegionMermaid(mods: readonly LoadedModMap[]): string {
  const lines = header('地图区域 Mermaid')
  for (const mod of sortMods(mods)) {
    const map = mod.result.map
    lines.push(`## ${mod.modName}`, '')
    const regions = regionsOf(map)
    if (regions.length === 0) { lines.push('> （无区域）', ''); continue }
    for (const region of regions) {
      lines.push(`### ${region.name}（\`${region.id}\`）`, '', `默认入口：\`${region.defaultEntry}\``, '', '```mermaid', 'flowchart TD')
      const members = placesOf(map).filter((place) => belongsTo(map, place.id, region.id))
      const memberIds = new Set(members.map((place) => place.id))
      const edges = map.graph.edges().filter((edge) => memberIds.has(edge.from))
      const includedIds = [...new Set([...members.map((place) => place.id), ...edges.map((edge) => edge.to)])].sort(compareText)
      const alias = new Map(includedIds.map((id, index) => [id, `p${index}`]))
      for (const id of includedIds) {
        const place = map.catalog.getPlace(id)!
        const marks = [id === region.defaultEntry ? '默认入口' : '', memberIds.has(id) ? '' : '区域外'].filter(Boolean).join(' · ')
        lines.push(`  ${alias.get(id)}["${mermaidText(`${place.name}（${id}）${marks ? ` · ${marks}` : ''}`)}"]`)
      }
      for (const edge of edges) {
        lines.push(`  ${alias.get(edge.from)} -->|"${mermaidText(`${edge.timeCost} 分钟 · ${edge.id}`)}"| ${alias.get(edge.to)}`)
      }
      if (edges.length === 0) lines.push('  %% 该区域没有从归属地点出发的边')
      lines.push('```', '')
    }
  }
  return lines.join('\n').replace(/\n+$/, '') + '\n'
}

export function renderHierarchy(mods: readonly LoadedModMap[]): string {
  const lines = header('地图地点层级')
  for (const mod of sortMods(mods)) {
    const map = mod.result.map
    lines.push(`## ${mod.modName}`, '')
    const nodes = [...map.catalog.nodeMap.values()].sort((a, b) => compareText(a.id, b.id))
    if (nodes.length === 0) { lines.push('> （无地点）', ''); continue }
    const children = new Map<string | null, typeof nodes>()
    for (const node of nodes) {
      const list = children.get(node.parent) ?? []
      list.push(node)
      children.set(node.parent, list)
    }
    const seen = new Set<string>()
    const label = (node: PlaceDef | RegionDef): string => {
      if (node.kind === 'region') {
        const type = node.type ? ` · type=${node.type}` : ''
        const tags = node.tags.length ? ` · tags=${node.tags.join(',')}` : ''
        return `[区域] ${node.name} \`${node.id}\`${type} · 默认入口=\`${node.defaultEntry}\`${tags}`
      }
      const tags = node.tags.length ? ` · tags=${node.tags.join(',')}` : ''
      const condition = node.accessCondition ? ' · 有进入条件' : ''
      return `[地点] ${node.name} \`${node.id}\` · type=${node.type}${tags}${condition}`
    }
    const walk = (node: PlaceDef | RegionDef, depth: number): void => {
      if (seen.has(node.id)) return
      seen.add(node.id)
      lines.push(`${'  '.repeat(depth)}- ${label(node)}`)
      for (const child of (children.get(node.id) ?? []).sort((a, b) => compareText(a.id, b.id))) walk(child, depth + 1)
    }
    for (const root of (children.get(null) ?? []).sort((a, b) => compareText(a.id, b.id))) walk(root, 0)
    for (const node of nodes) if (!seen.has(node.id)) walk(node, 0)
    lines.push('')
  }
  return lines.join('\n').replace(/\n+$/, '') + '\n'
}

export function renderRouteDiagnostics(mods: readonly LoadedModMap[]): string {
  const lines = header('地图路线诊断（开发者视图）')
  lines.push('> 本文件包含完整条件表达式，仅供开发者调试；玩家 UI 只显示 `blocked_message` 或通用提示。', '')
  for (const mod of sortMods(mods)) {
    const map = mod.result.map
    lines.push(`## ${mod.modName}`, '', '### 校验诊断', '')
    const diagnostics = diagnosticsOf(mod)
    if (diagnostics.length === 0) {
      lines.push('- 无 error / warning。')
    } else {
      for (const d of diagnostics) lines.push(`- **${d.severity}** \`${d.file}\` \`${d.path}\`：${d.message}（修复：${d.suggestion}）`)
    }
    lines.push('', '### 边与条件', '', '| 边 ID | 起点 | 终点 | 耗时 | 条件 | 阻挡提示 |', '|---|---|---|---:|---|---|')
    const edges = map.graph.edges()
    for (const edge of edges) {
      const from = map.catalog.getPlace(edge.from)?.name ?? edge.from
      const to = map.catalog.getPlace(edge.to)?.name ?? edge.to
      lines.push(`| \`${mdCell(edge.id)}\` | ${mdCell(from)}（\`${mdCell(edge.from)}\`） | ${mdCell(to)}（\`${mdCell(edge.to)}\`） | ${edge.timeCost} | ${edge.condition ? `\`${mdCell(edge.condition)}\`` : '—'} | ${edge.blockedMessage ? mdCell(edge.blockedMessage) : '—'} |`)
    }
    if (edges.length === 0) lines.push('| — | — | — | — | — | — |')
    lines.push('')
  }
  return lines.join('\n').replace(/\n+$/, '') + '\n'
}

export interface GeneratedMapDocs {
  files: Record<string, string>
  hasErrors: boolean
}

export function generateMapDocs(mods: readonly LoadedModMap[]): GeneratedMapDocs {
  return {
    files: {
      'world-overview.md': renderWorldOverview(mods),
      'regions.md': renderRegionMermaid(mods),
      'hierarchy.md': renderHierarchy(mods),
      'route-diagnostics.md': renderRouteDiagnostics(mods),
    },
    hasErrors: mods.some((mod) => mod.result.diagnostics.some((d) => d.severity === 'error')),
  }
}
```

`scripts/map-docs/cli.ts`：

```ts
import fs from 'node:fs'
import path from 'node:path'
import { collectModMaps } from './load-maps'
import { generateMapDocs } from './generate'

export interface MapDocsCliOptions {
  rootDir: string
  stdout?: (line: string) => void
  stderr?: (line: string) => void
}

export function normalizeForCompare(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

export function runMapDocsCli(argv: string[], options: MapDocsCliOptions): number {
  const stdout = options.stdout ?? ((line: string) => console.log(line))
  const stderr = options.stderr ?? ((line: string) => console.error(line))
  let rootDir = options.rootDir
  let check = false
  for (const arg of argv) {
    if (arg === '--check') check = true
    else if (arg.startsWith('--root=')) rootDir = path.resolve(options.rootDir, arg.slice('--root='.length))
    else {
      stderr(`[map-docs] 未知参数：${arg}`)
      return 2
    }
  }
  const mods = collectModMaps(rootDir)
  const { files, hasErrors } = generateMapDocs(mods)
  const outDir = path.join(rootDir, 'docs', 'generated', 'map')
  const names = Object.keys(files).sort()
  if (check) {
    const outdated: string[] = []
    for (const name of names) {
      const full = path.join(outDir, name)
      const expected = normalizeForCompare(files[name])
      if (!fs.existsSync(full) || normalizeForCompare(fs.readFileSync(full, 'utf8')) !== expected) {
        outdated.push(`docs/generated/map/${name}`)
      }
    }
    for (const mod of mods) {
      for (const d of mod.result.diagnostics) {
        if (d.severity === 'error') stderr(`[map-docs] error ${d.file} ${d.path}：${d.message}（修复：${d.suggestion}）`)
      }
    }
    if (outdated.length > 0) {
      stderr('[map-docs] 生成文件缺失或过期：')
      for (const item of outdated) stderr(`- ${item}`)
      return 1
    }
    if (hasErrors) return 1
    stdout(`[map-docs] 校验通过：${names.length} 个生成文件为最新。`)
    return 0
  }
  fs.mkdirSync(outDir, { recursive: true })
  for (const name of names) {
    fs.writeFileSync(path.join(outDir, name), files[name].replace(/\r\n/g, '\n'), 'utf8')
  }
  for (const mod of mods) {
    for (const d of mod.result.diagnostics) {
      if (d.severity === 'error') stderr(`[map-docs] error ${d.file} ${d.path}：${d.message}（修复：${d.suggestion}）`)
    }
  }
  stdout(`[map-docs] 已生成 ${names.length} 个文件 → docs/generated/map/`)
  return hasErrors ? 1 : 0
}
```

`scripts/gen-map-docs.mjs`：

```js
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
})
try {
  const mod = await server.ssrLoadModule('/scripts/map-docs/cli.ts')
  const code = mod.runMapDocsCli(process.argv.slice(2), { rootDir: process.cwd() })
  process.exitCode = code
} finally {
  await server.close()
}
```

`package.json` scripts 增加两行（放在 `check:narrative-catalog` 之后）：

```json
"gen:map-docs": "node scripts/gen-map-docs.mjs",
"check:map-docs": "node scripts/gen-map-docs.mjs --check",
```

- [ ] **Step 4: 运行测试与 CLI 测试**

Run: `npx vitest run scripts/map-docs/generate.test.ts scripts/map-docs/cli.test.ts`  
Expected: 全部通过；`generate.test.ts` 2 个用例、`cli.test.ts` 2 个用例通过，无 failed/skipped。

- [ ] **Step 5: 生成实际文档（禁止手写）**

Run: `npm run gen:map-docs`  
Expected: 输出 `[map-docs] 已生成 4 个文件 → docs/generated/map/`，退出码 0；若当前仓库模组存在地图 error 诊断，必须先按 Task 1/2 前置修复或报告，不得手改生成物。

Run: `npm run check:map-docs`  
Expected: 输出 `[map-docs] 校验通过：4 个生成文件为最新。`，退出码 0。

Run: `git status --short docs/generated/map`  
Expected: 仅出现 4 个新增生成文件（`world-overview.md`、`regions.md`、`hierarchy.md`、`route-diagnostics.md`）。

- [ ] **Step 6: 更新 master-todo**

在 `docs/master-todo.md` 的 `## L3 推迟池（已明确设计但暂不实施）` 标题之前新增完成记录段，并删除 `### 引擎深化` 列表中的 `- 地图层级文档自动生成` 一行：

```markdown
### ~~地图层级文档自动生成~~（已完成，2026-12-26）

由 `npm run gen:map-docs` 生成 `docs/generated/map/{world-overview,regions,hierarchy,route-diagnostics}.md`；`npm run check:map-docs` 校验生成物过期/缺失/编译 error；生成逻辑在 `scripts/map-docs/`，复用 `map-system` 的 `compileMap` 与导航条件校验器。
```

- [ ] **Step 7: 提交**

```bash
git add scripts/map-docs/load-maps.ts scripts/map-docs/generate.ts scripts/map-docs/generate.test.ts \
  scripts/map-docs/cli.ts scripts/map-docs/cli.test.ts scripts/gen-map-docs.mjs package.json \
  docs/generated/map/world-overview.md docs/generated/map/regions.md \
  docs/generated/map/hierarchy.md docs/generated/map/route-diagnostics.md \
  docs/master-todo.md
git commit -m "feat(map-docs): generate world, region Mermaid, hierarchy, and diagnostics docs from TOML"
```

---

### Task 5: 开发者路线诊断 CLI 与权威文档收口

**Files:**
- Create: `scripts/map-docs/route-diagnostic.ts`
- Create: `scripts/map-docs/route-diagnostic.test.ts`
- Create: `scripts/map-docs/route-cli.ts`
- Create: `scripts/map-docs/route-cli.test.ts`
- Create: `scripts/map-route.mjs`
- Modify: `package.json`（增加 `map:route`）
- Modify: `docs/map-system.md`
- Modify: `docs/plugin-author-guide.md`
- Modify: `docs/developer-handbook.md`
- Modify: `docs/README.md`

**Consumes / Produces:**
- Consumes: 子计划 1 的 `planRoute` / `createNavigationRuntime`（仅类型 `NavigationRuntime`）/ `RoutePlan`、`CompiledMap`；`conditionEngine.evaluate`；`totalMinutesToGameTime`；Task 4 的 `collectModMaps` 与 `runMapDocsCli` 同款 Vite SSR 启动方式。
- Produces:
  - `route-diagnostic.ts`：
    - `createStaticNavigationRuntime({ actorId, atMinutes, traveler?, player? }): NavigationRuntime`（CLI/测试用静态旅行者，condition 求值走正式 `conditionEngine.evaluate`）。
    - `diagnoseRoute(map: CompiledMap, query: RouteDiagnosticQuery, runtime?: NavigationRuntime): RouteDiagnosticResult`：成功返回每段带 `fromName/toName/condition/blockedMessage` 的 `legs` 与 `totalMinutes`；失败保留 `reason` 与去重后的 `obstacles`（附 `destinationName`、完整 `condition`、可选 `message`）；无效 `atMinutes` 抛 `RangeError`。
    - `formatRouteDiagnosis(result: RouteDiagnosticResult): string`：固定多行人类可读输出（含完整条件/阻挡提示）。
  - `route-cli.ts`：`runMapRouteCli(argv, { rootDir, stdout?, stderr? }): number`；参数 `--mod <name>`、`--from <place>`、`--to <place|region>`、`--actor <id>`（默认 `player`）、`--at <minutes>`（默认 `480`）、`--traveler <json>`、`--player <json>`（`--key=value` 与 `--key value` 均支持）；缺失/JSON 非法返回 2；有编译 error 或路线失败返回 1；成功返回 0。
  - `scripts/map-route.mjs`：Vite SSR 加载 `route-cli.ts`，`rootDir: process.cwd()`，透传参数与退出码。
  - `package.json` scripts 增加 `"map:route": "node scripts/map-route.mjs"`。

- [ ] **Step 1: 写失败测试（路线诊断纯函数 + CLI 中文目录）**

创建 `scripts/map-docs/route-diagnostic.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { compileMap } from '../../src/plugins/map-system/compile'
import { validateNavigationCondition } from '../../src/plugins/map-system/conditions'
import { diagnoseRoute, formatRouteDiagnosis } from './route-diagnostic'

function buildMap() {
  return compileMap({
    '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "广场"\ntype = "town"\n',
    '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "塔"\ntype = "tower"\n',
    '/mods/demo/maps/regions/a.toml': '[[regions]]\nid = "town"\nname = "城镇"\ndefault_entry = "a"\n',
    '/mods/demo/maps/edges/a.toml': [
      '[[edges]]',
      'id = "a-b"',
      'from = "a"',
      'to = "b"',
      'time_cost = 7',
      'condition = "traveler.talents.fly >= 1"',
      'blocked_message = "需要轻功"',
      '',
      '[[edges]]',
      'id = "a-b-walk"',
      'from = "a"',
      'to = "b"',
      'time_cost = 20',
      'condition = "traveler.talents.fly >= 2"',
      'blocked_message = "仍需要轻功"',
    ].join('\n'),
  }, 'demo', { validateCondition: (expr) => ({ ok: validateNavigationCondition(expr).ok }) }).map
}

describe('diagnoseRoute', () => {
  it('成功时返回带名称/条件/阻挡文本的分段路线', () => {
    const map = buildMap()
    const result = diagnoseRoute(map, {
      actorId: 'player', from: 'a', target: 'b', atMinutes: 480,
      traveler: { id: 'player', talents: { fly: 2 } }, player: { id: 'player', talents: { fly: 0 } },
    })
    expect(result).toMatchObject({
      ok: true, from: 'a', fromName: '广场', target: 'b', targetName: '塔',
      destination: 'b', destinationName: '塔', totalMinutes: 7,
    })
    expect(result.legs).toEqual([{
      edgeId: 'a-b', from: 'a', fromName: '广场', to: 'b', toName: '塔',
      timeCost: 7, condition: 'traveler.talents.fly >= 1', blockedMessage: '需要轻功',
    }])
    const text = formatRouteDiagnosis(result)
    expect(text).toContain('路线：广场 (a) → 塔 (b)')
    expect(text).toContain('结果：可达；目的地 塔（b）；总耗时 7 分钟')
    expect(text).toContain('条件：traveler.talents.fly >= 1')
    expect(text).toContain('阻挡提示：需要轻功')
  })

  it('失败时返回原因与带完整条件的障碍列表；区域目标解析到默认入口', () => {
    const map = buildMap()
    const blocked = diagnoseRoute(map, {
      actorId: 'player', from: 'a', target: 'b', atMinutes: 480,
      traveler: { id: 'player', talents: { fly: 0 } }, player: { id: 'player', talents: { fly: 0 } },
    })
    expect(blocked.ok).toBe(false)
    expect(blocked.reason).toBe('no_route')
    expect(blocked.obstacles?.map((o) => o.edgeId)).toEqual(['a-b', 'a-b-walk'])
    expect(blocked.obstacles?.[0]).toMatchObject({
      destination: 'b', destinationName: '塔', condition: 'traveler.talents.fly >= 1', message: '需要轻功',
    })
    const text = formatRouteDiagnosis(blocked)
    expect(text).toContain('结果：不可达（no_route）')
    expect(text).toContain('条件：traveler.talents.fly >= 1')
    expect(text).toContain('提示：需要轻功')

    const viaRegion = diagnoseRoute(map, {
      actorId: 'player', from: 'b', target: 'town', atMinutes: 480,
      traveler: { id: 'player', talents: { fly: 2 } },
    })
    expect(viaRegion).toMatchObject({ ok: true, targetName: '城镇', destination: 'a', destinationName: '广场', totalMinutes: 7 })
  })

  it('无效起点/目标返回结构化 reason；非法 atMinutes 抛 RangeError', () => {
    const map = buildMap()
    expect(diagnoseRoute(map, { actorId: 'player', from: 'ghost', target: 'b', atMinutes: 0 })).toMatchObject({ ok: false, reason: 'invalid_origin' })
    expect(diagnoseRoute(map, { actorId: 'player', from: 'a', target: 'ghost', atMinutes: 0 })).toMatchObject({ ok: false, reason: 'invalid_target' })
    expect(() => diagnoseRoute(map, { actorId: 'player', from: 'a', target: 'b', atMinutes: -1 })).toThrow(RangeError)
  })
})
```

创建 `scripts/map-docs/route-cli.test.ts`：

```ts
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runMapRouteCli } from './route-cli'

const tempDirs: string[] = []
function makeRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'map-route-中文-'))
  tempDirs.push(root)
  const write = (rel: string, content: string) => {
    const full = path.join(root, ...rel.split('/'))
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, content, 'utf8')
  }
  write('mods/武侠测试/maps/places/base.toml', '[[places]]\nid = "a"\nname = "广场"\ntype = "town"\n\n[[places]]\nid = "b"\nname = "塔"\ntype = "tower"\n')
  write('mods/武侠测试/maps/regions/base.toml', '[[regions]]\nid = "town"\nname = "城镇"\ndefault_entry = "a"\n')
  write('mods/武侠测试/maps/edges/base.toml', '[[edges]]\nid = "a-b"\nfrom = "a"\nto = "b"\ntime_cost = 7\ncondition = "traveler.talents.fly >= 1"\nblocked_message = "需要轻功"\n')
  return root
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('runMapRouteCli', () => {
  it('成功输出路线并退出 0；条件不满足输出诊断/完整条件并退出 1', () => {
    const root = makeRoot()
    const out: string[] = []
    const err: string[] = []
    const okCode = runMapRouteCli(['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--traveler={"talents":{"fly":1}}'], {
      rootDir: root, stdout: (line) => out.push(line), stderr: (line) => err.push(line),
    })
    expect(okCode).toBe(0)
    expect(err).toEqual([])
    expect(out.join('\n')).toContain('结果：可达；目的地 塔（b）；总耗时 7 分钟')
    expect(out.join('\n')).toContain('[a-b] 广场 (a) → 塔 (b) · 7 分钟')

    const failOut: string[] = []
    const failCode = runMapRouteCli(['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--traveler', '{"talents":{"fly":0}}'], {
      rootDir: root, stdout: (line) => failOut.push(line), stderr: () => {},
    })
    expect(failCode).toBe(1)
    expect(failOut.join('\n')).toContain('结果：不可达（no_route）')
    expect(failOut.join('\n')).toContain('traveler.talents.fly >= 1')
    expect(failOut.join('\n')).toContain('需要轻功')
  })

  it('参数缺失或 JSON 非法返回 2；未知模组返回 1 并报告', () => {
    const root = makeRoot()
    const err: string[] = []
    expect(runMapRouteCli(['--from', 'a'], { rootDir: root, stdout: () => {}, stderr: (line) => err.push(line) })).toBe(2)
    expect(runMapRouteCli(['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--traveler', '{bad'], { rootDir: root, stdout: () => {}, stderr: (line) => err.push(line) })).toBe(2)
    expect(runMapRouteCli(['--mod', '不存在', '--from', 'a', '--to', 'b'], { rootDir: root, stdout: () => {}, stderr: (line) => err.push(line) })).toBe(1)
    expect(err.join('\n')).toContain('不存在')
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run scripts/map-docs/route-diagnostic.test.ts scripts/map-docs/route-cli.test.ts`  
Expected: 失败，报找不到 `./route-diagnostic` / `./route-cli`。

- [ ] **Step 3: 实现路线诊断、CLI 与启动器**

`scripts/map-docs/route-diagnostic.ts`：

```ts
import { conditionEngine } from '../../src/core/condition-engine'
import { totalMinutesToGameTime } from '../../src/core/game-context'
import type { GameContext } from '../../src/core/types'
import type { CompiledMap } from '../../src/plugins/map-system/model'
import { planRoute, type NavigationRuntime, type RoutePlan } from '../../src/plugins/map-system/navigation'

export interface RouteDiagnosticQuery {
  actorId: string
  from: string
  target: string
  atMinutes: number
  traveler?: Record<string, unknown> | null
  player?: Record<string, unknown> | null
  baseScopes?: Readonly<Record<string, unknown>>
}

export interface DiagnosedLeg {
  edgeId: string
  from: string
  fromName: string
  to: string
  toName: string
  timeCost: number
  condition?: string
  blockedMessage?: string
}

export interface DiagnosedObstacle {
  edgeId: string
  destination: string
  destinationName: string
  condition: string
  message?: string
}

export interface RouteDiagnosticResult {
  ok: boolean
  actorId: string
  atMinutes: number
  from: string
  fromName: string | null
  target: string
  targetName: string | null
  destination?: string
  destinationName?: string
  totalMinutes?: number
  reason?: 'invalid_origin' | 'invalid_target' | 'no_route'
  legs?: DiagnosedLeg[]
  obstacles?: DiagnosedObstacle[]
}

export function createStaticNavigationRuntime(input: {
  actorId: string
  atMinutes: number
  traveler?: Record<string, unknown> | null
  player?: Record<string, unknown> | null
  baseScopes?: Readonly<Record<string, unknown>>
}): NavigationRuntime {
  const traveler = input.traveler ?? {
    id: input.actorId,
    base: {},
    talents: {},
    abilities: {},
    current_location: null,
  }
  const base: GameContext = {
    player: (input.player ?? null) as any,
    location: null,
    time: totalMinutesToGameTime(input.atMinutes),
    getEntity: () => null,
    ...(input.baseScopes ? { scopes: input.baseScopes } : {}),
  }
  return {
    getTraveler: (actorId: string) => (actorId === input.actorId ? (traveler as any) : null),
    getBaseContext: () => base,
    evaluateCondition: (expression: string, context: GameContext) => conditionEngine.evaluate(expression, context),
  }
}

export function diagnoseRoute(
  map: CompiledMap,
  query: RouteDiagnosticQuery,
  runtime?: NavigationRuntime,
): RouteDiagnosticResult {
  if (!Number.isInteger(query.atMinutes) || query.atMinutes < 0) {
    throw new RangeError(`atMinutes 必须是非负整数，收到 ${String(query.atMinutes)}`)
  }
  const activeRuntime = runtime ?? createStaticNavigationRuntime(query)
  const fromPlace = map.catalog.getPlace(query.from)
  const targetNode = map.catalog.getNode(query.target)
  const plan: RoutePlan = planRoute(map, {
    actorId: query.actorId, from: query.from, target: query.target, atMinutes: query.atMinutes,
  }, activeRuntime)
  const base = {
    actorId: query.actorId,
    atMinutes: query.atMinutes,
    from: query.from,
    fromName: fromPlace?.name ?? null,
    target: query.target,
    targetName: targetNode?.name ?? null,
  }
  if (!plan.ok) {
    return {
      ...base,
      ok: false,
      ...(plan.destination ? { destination: plan.destination, destinationName: map.catalog.getPlace(plan.destination)?.name ?? plan.destination } : {}),
      reason: plan.reason,
      ...(plan.obstacles?.length
        ? {
            obstacles: plan.obstacles.map((obstacle) => ({
              edgeId: obstacle.edgeId,
              destination: obstacle.destination,
              destinationName: map.catalog.getPlace(obstacle.destination)?.name ?? obstacle.destination,
              condition: obstacle.condition,
              ...(obstacle.message ? { message: obstacle.message } : {}),
            })),
          }
        : {}),
    }
  }
  const legs: DiagnosedLeg[] = plan.legs.map((leg) => {
    const edge = map.graph.getEdge(leg.edgeId)
    return {
      edgeId: leg.edgeId,
      from: leg.from,
      fromName: map.catalog.getPlace(leg.from)?.name ?? leg.from,
      to: leg.to,
      toName: map.catalog.getPlace(leg.to)?.name ?? leg.to,
      timeCost: leg.timeCost,
      ...(edge?.condition ? { condition: edge.condition } : {}),
      ...(edge?.blockedMessage ? { blockedMessage: edge.blockedMessage } : {}),
    }
  })
  return {
    ...base,
    ok: true,
    destination: plan.destination,
    destinationName: map.catalog.getPlace(plan.destination)?.name ?? plan.destination,
    totalMinutes: plan.totalMinutes,
    legs,
  }
}
```

`formatRouteDiagnosis` 紧随其后：

```ts
export function formatRouteDiagnosis(result: RouteDiagnosticResult): string {
  const lines: string[] = [
    `路线：${result.fromName ?? result.from} (${result.from}) → ${result.targetName ?? result.target} (${result.target})`,
    `角色：${result.actorId}；时刻：${result.atMinutes} 分钟`,
  ]
  if (result.ok) {
    lines.push(`结果：可达；目的地 ${result.destinationName ?? result.destination}（${result.destination}）；总耗时 ${result.totalMinutes} 分钟`)
    for (const [index, leg] of (result.legs ?? []).entries()) {
      lines.push(`  ${index + 1}. [${leg.edgeId}] ${leg.fromName} (${leg.from}) → ${leg.toName} (${leg.to}) · ${leg.timeCost} 分钟`)
      lines.push(`     条件：${leg.condition ?? '（无）'}`)
      lines.push(`     阻挡提示：${leg.blockedMessage ?? '（无）'}`)
    }
    return lines.join('\n')
  }
  lines.push(`结果：不可达（${result.reason ?? 'unknown'}）`)
  for (const obstacle of result.obstacles ?? []) {
    const message = obstacle.message ? ` · 提示：${obstacle.message}` : ''
    lines.push(`  - [阻碍] 边 ${obstacle.edgeId} → ${obstacle.destinationName} (${obstacle.destination}) · 条件：${obstacle.condition}${message}`)
  }
  return lines.join('\n')
}
```

`scripts/map-docs/route-cli.ts`：

```ts
import { collectModMaps } from './load-maps'
import { diagnoseRoute, formatRouteDiagnosis, type RouteDiagnosticQuery } from './route-diagnostic'

export interface RouteCliOptions {
  rootDir: string
  stdout?: (line: string) => void
  stderr?: (line: string) => void
}

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {}
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (!arg.startsWith('--')) continue
    const eq = arg.indexOf('=')
    if (eq >= 0) {
      args[arg.slice(2, eq)] = arg.slice(eq + 1)
    } else if (index + 1 < argv.length && !argv[index + 1].startsWith('--')) {
      args[arg.slice(2)] = argv[index + 1]
      index++
    } else {
      args[arg.slice(2)] = 'true'
    }
  }
  return args
}

export function runMapRouteCli(argv: string[], options: RouteCliOptions): number {
  const stdout = options.stdout ?? ((line: string) => console.log(line))
  const stderr = options.stderr ?? ((line: string) => console.error(line))
  const args = parseArgs(argv)
  let rootDir = options.rootDir
  if (args.root) rootDir = args.root
  const missing = ['from', 'to'].filter((key) => !args[key])
  if (missing.length > 0) {
    stderr(`[map-route] 缺少参数：${missing.map((key) => `--${key}`).join('、')}`)
    stderr('用法：npm run map:route -- --mod <模组> --from <起点place> --to <目标place|region> [--actor player] [--at 480] [--traveler <json>] [--player <json>]')
    return 2
  }
  let traveler: Record<string, unknown> | null | undefined
  let player: Record<string, unknown> | null | undefined
  try {
    if (args.traveler !== undefined) traveler = JSON.parse(args.traveler)
    if (args.player !== undefined) player = JSON.parse(args.player)
  } catch (error) {
    stderr(`[map-route] JSON 参数解析失败：${error instanceof Error ? error.message : String(error)}`)
    return 2
  }
  const at = args.at === undefined ? 480 : Number(args.at)
  if (!Number.isInteger(at) || at < 0) {
    stderr(`[map-route] --at 必须是非负整数，收到 ${args.at}`)
    return 2
  }
  const mods = collectModMaps(rootDir)
  const mod = args.mod ? mods.find((item) => item.modName === args.mod) : mods[0]
  if (!mod) {
    stderr(`[map-route] 找不到模组 '${args.mod ?? ''}' 的地图数据（先检查 mods/<模组>/maps/ 是否存在）`)
    return 1
  }
  const errors = mod.result.diagnostics.filter((d) => d.severity === 'error')
  if (errors.length > 0) {
    for (const d of errors) stderr(`[map-route] error ${d.file} ${d.path}：${d.message}（修复：${d.suggestion}）`)
    return 1
  }
  const query: RouteDiagnosticQuery = {
    actorId: args.actor ?? 'player',
    from: args.from,
    target: args.to,
    atMinutes: at,
    ...(traveler !== undefined ? { traveler } : {}),
    ...(player !== undefined ? { player } : {}),
  }
  const result = diagnoseRoute(mod.result.map, query)
  stdout(formatRouteDiagnosis(result))
  return result.ok ? 0 : 1
}
```

`scripts/map-route.mjs` 与 `gen-map-docs.mjs` 同构，只是加载 `/scripts/map-docs/route-cli.ts` 并调用 `runMapRouteCli(process.argv.slice(2), { rootDir: process.cwd() })`。`package.json` scripts 增加 `"map:route": "node scripts/map-route.mjs"`。

- [ ] **Step 4: 运行路线测试与真实命令**

Run: `npx vitest run scripts/map-docs/route-diagnostic.test.ts scripts/map-docs/route-cli.test.ts`  
Expected: 全部通过；`route-diagnostic.test.ts` 3 个用例、`route-cli.test.ts` 2 个用例通过。

Run: `npm run map:route -- --mod test-mod --from town_square --to tavern`  
Expected: 退出码 0，stdout 包含 `路线：城镇广场 (town_square) → 酒馆 (tavern)`、`结果：可达；目的地 酒馆（tavern）；总耗时 5 分钟`、`[town_square_tavern:forward]`。

Run: `npm run map:route -- --mod test-mod --from town_square --to missing_place`  
Expected: 退出码 1，stdout 包含 `结果：不可达（invalid_target）`。

- [ ] **Step 5: 同步权威文档**

1. `docs/map-system.md` 增加一节“呈现、作者工具与文档生成”（放在 API/条件说明之后）：
   - MapView 两态：有 `getLayoutForPlace` 返回布局时渲染目录名称节点与合法 `<polyline>` 管线；无布局或布局为空时按 `listEdgesFrom` 渲染文本出口（目标名称、耗时、`blocked_message`/障碍 `message` 或 `暂不可通行`）。玩家 UI 不展示 `condition`/`access_condition`；节点点击/出口点击走 `map.movePlayer`，失败写 `无法到达该地点`。
   - `move` 指令：有布局进入 `map` 模式；无布局写 interactive `map` 日志条目 `{ locationId }`，由 `LogEntryBody` → `MapView` 渲染文本模式。
   - 地图编辑器：读取/导出 `maps/places|regions|edges|layout/*.toml`，校验直接调用 `compileMap` 与 `validateNavigationCondition`，不支持的旧 `locations/graph/layout.json` 不再导入；布局只含坐标/点/缩放/背景。
   - 生成命令：`npm run gen:map-docs` 写 `docs/generated/map/{world-overview,regions,hierarchy,route-diagnostics}.md`；`npm run check:map-docs` 检查缺失/过期/error；生成物禁止手改。
   - 路线诊断：`npm run map:route -- --mod <模组> --from <起点> --to <目标> [--actor player] [--at 480] [--traveler <json>] [--player <json>]`，输出含名称、分段 edgeId/耗时/条件/阻挡提示；失败输出 `reason` 与障碍完整条件；仅供开发者。
2. `docs/plugin-author-guide.md` 的 `map` API 段落：保留子计划 2 的新 API 列表；确保 `getLayoutForPlace(placeId) → MapLayoutView | null` 说明“返回只读视觉布局，不产生拓扑；UI 仅用其坐标/背景/缩放，名称从 `getPlace` 取”，并增加“呈现/生成/路线诊断见 `docs/map-system.md`”。删除/核对不存在旧 `getMapLayout`、`getReachable`、`moveTo` 示例。
3. `docs/developer-handbook.md`：在原生词条速查提示附近增加一条地图生成物说明：`npm run gen:map-docs` / `npm run check:map-docs` / `npm run map:route`，生成物位于 `docs/generated/map/`，以及地图编辑器验证命令 `npm --prefix tools/map-editor test` 与 `npm --prefix tools/map-editor run build`；插件速查表 map-system 职责更新为“地点目录/导航/抽象旅行/文本与布局地图呈现”。
4. `docs/README.md`：`generated/` 行说明改为“自动生成产物（如 `narrative-catalog.*`、`map/*.md`）”；总览与开发流程表在“地图系统”后补充一行 `| 地图生成物（概览/Mermaid/层级/路线诊断） | [generated/map/world-overview.md](generated/map/world-overview.md) |`。

核对命令：

Run: `rg -n "getMapLayout|getReachable|'map', 'moveTo'|maps/locations|maps/graph|layout/.*\\.json|clickZones|subMaps" docs/map-system.md docs/plugin-author-guide.md docs/developer-handbook.md docs/README.md`  
Expected: 无输出（退出码 1；历史迁移说明若存在必须明确写“已移除”，不得出现在 API 示例/字段表）。

- [ ] **Step 6: 提交**

```bash
git add scripts/map-docs/route-diagnostic.ts scripts/map-docs/route-diagnostic.test.ts \
  scripts/map-docs/route-cli.ts scripts/map-docs/route-cli.test.ts scripts/map-route.mjs package.json \
  docs/map-system.md docs/plugin-author-guide.md docs/developer-handbook.md docs/README.md
git commit -m "feat(map-docs): add developer route diagnostics CLI and sync authoring docs"
```

---

## Final Verification

在 Task 5 提交后、合并前运行：

```bash
npm run typecheck
npx vitest run src/ui/utils/map-presentation.test.ts src/ui/components/MapView.test.ts src/ui/components/LogEntryBody.test.ts \
  src/plugins/map-system/move-command.test.ts scripts/map-docs/generate.test.ts scripts/map-docs/cli.test.ts \
  scripts/map-docs/route-diagnostic.test.ts scripts/map-docs/route-cli.test.ts
npm --prefix tools/map-editor test
npm --prefix tools/map-editor run build
npm run gen:map-docs
npm run check:map-docs
npm run typecheck
npm run check:boundaries
npm run check:api
npm run validate
npm run lint
npm run build
rg -n "getMapLayout|getReachable|'map', 'moveTo'|mod\\.locations" src tools/map-editor/src
rg -n "clickZones|subMaps|drawingZone|drawTargetNodeId|draw-zone-preview" src/ui tools/map-editor/src
```

Expected：
- `npm run typecheck` 退出码 0；`npm run build` 成功。
- 上述定向 vitest 文件全部通过（UI 4 个测试文件 + scripts/map-docs 4 个测试文件）。
- `npm --prefix tools/map-editor test` 全部通过，`npm --prefix tools/map-editor run build` 成功（`vue-tsc --noEmit` 0 error）。
- `npm run gen:map-docs` 输出 `[map-docs] 已生成 4 个文件 → docs/generated/map/`；`npm run check:map-docs` 输出 `[map-docs] 校验通过：4 个生成文件为最新。`；`git status --short docs/generated/map` 为空。
- `npm run check:boundaries` 输出 `[check-boundaries] 通过`；`npm run check:api` 输出 `[check-api-contract] 通过`；`npm run validate` 所有模组 0 error；`npm run lint` 无错误。
- 两条 `rg` 核对命令无输出（退出码 1）：生产代码不再引用旧地图 API / `mod.locations`，UI 与编辑器不再含死布局字段/残缺 SVG 绘制逻辑。
