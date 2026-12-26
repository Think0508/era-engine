# Location Graph and Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 建立地点图与导航子计划 1 的地基：`place` / `region` / `edge` TOML schema 与校验、唯一只读地点目录与编译图、确定性 Dijkstra、`traveler` / `origin` / `destination` 条件上下文、test-mod 迁移，以及必要的文档与 ADR。

**Architecture:** `map-system` 通过 `definition-registry` 拥有 `map_world`（地点目录 + 编译图 + 布局）与 `move_config`；definition loader 保持纯解析/校验，不修改 `mod`。核心 `core` 只保留通用 TOML 管线、实体存储、作用域条件引擎与通用时间工具。`mod.locations` 仅作为同一 `Map` 引用的临时只读兼容视图，由 post-definition 阶段的 `projectLegacyLocations` 投影给本子计划未迁移的消费者；旧移动 API 作为下一子计划前的临时门面委托给新目录与规划器，不保留旧 TOML 解析或永久兼容层。

**Tech Stack:** TypeScript、Vitest、TOML（`@iarna/toml`）、`definition-registry`、`condition-engine`、`errorReporter`。

**Spec:** `docs/superpowers/specs/2026-12-26-map-location-navigation-design.md`

## Global Constraints

- 只实现子计划 1：`place` / `region` / `edge` 与布局/移动配置 schema 与校验、唯一地点目录与编译图、确定性 Dijkstra、导航条件上下文、test-mod 迁移、必要文档/ADR。
- 不实现抽象旅行状态、不迁移消费者到 `map:departed` / `map:arrived`、不改 UI、不迁移武侠全量内容。
- `parent` 只表达包含关系，不产生任何可通行边；所有移动通行都来自显式 `edge`。
- 数据只使用 TOML；目录固定为 `maps/places/*.toml`、`maps/regions/*.toml`、`maps/edges/*.toml`、`maps/layout/*.toml`。旧 `maps/locations/*.toml`、`maps/graph/*.toml`、`maps/layout/*.json` 在 Task 4 后必须报加载错误，不提供解析兼容。
- `region` 不能成为 `current_location`，不能作为边端点；`region` 必须声明一个属于该区域的 `default_entry` 地点。
- 所有边具有全局唯一、稳定的 `id`；`bidirectional = true` 的边展开为 `<id>:forward` 与 `<id>:reverse`，展开后仍冲突必须报错。
- 边的 `time_cost` 必须是 ≥ 0 的整数；省略时使用 `move_config.edge_default_time_cost`（默认 10，同样必须是非负整数）。
- 导航条件是纯查询：`condition` 按旅行者 `traveler` 求值；每次经过一条边同时检查边的 `condition` 与目标地点的 `access_condition`；条件上下文提供 `traveler.*`、`origin.*`、`destination.*`、`game.time.*`，`player.*` 始终只表示玩家。
- 算法使用确定性 Dijkstra：边权不得为负；二叉堆；以 `(cost, nodeId, pathRank)` 稳定决策，`pathRank` 按每段的 `(toPlaceId, edgeId)` 字典序比较；支持有向边、平行边、环路、零成本边。
- 生产代码不依赖测试 fixture；测试可以 import 生产模块，生产模块不得 import `mods/` 或测试辅助文件。除 `src/core` 内通用机制外，地图语义只在 `src/plugins/map-system/`。
- 不静默失败：加载校验错误必须含文件、TOML 路径/条目索引、原因、修复建议；通过 `errorReporter.report` 上报，`source: 'map-system'`。
- `mod.locations` 与旧 `map` API 中的旧移动方法只作为过渡门面：`mod.locations` 必须由 post-definition 阶段的命名投影函数指向 `CompiledMap.catalog.placeMap` 同一对象引用（`loadMapWorld` 等 definition loader 不修改 `mod`）；旧 API 必须委托新目录/规划器；下一子计划迁移消费者时删除，不得新增兼容字段。
- 每个 Task 单独提交；提交前运行该 Task 指定的 `npx vitest run ...` 与 `npm run typecheck`。

---

### Task 1: Map schema, catalog compiler, and validation diagnostics

**Files:**
- Create: `src/plugins/map-system/model.ts`
- Create: `src/plugins/map-system/catalog.ts`
- Create: `src/plugins/map-system/graph.ts`
- Create: `src/plugins/map-system/compile.ts`
- Create: `src/plugins/map-system/compile.test.ts`

**Consumes / Produces:**
- Consumes: `parseFile` from `src/core/mod-parse/shared.ts`; `RawTomlMap` type from `src/core/mod-types.ts`.
- Produces:
  - `src/plugins/map-system/model.ts`: `PlaceDef`, `RegionDef`, `MapNodeDef`, `EdgeDef`, `MapLayoutDef`, `MapDiagnostic`, `CompileMapOptions`, `CompileResult`, `CompiledMap`.
  - `src/plugins/map-system/catalog.ts`: `class MapCatalog` with `getPlace(id): PlaceDef | null`, `getRegion(id): RegionDef | null`, `getNode(id): MapNodeDef | null`, `resolvePlace(targetId): PlaceDef | null`, `childrenOf(id): MapNodeDef[]`, `ancestorsOf(id): MapNodeDef[]`, readonly `placeMap: ReadonlyMap<string, PlaceDef>`, `nodeMap: ReadonlyMap<string, MapNodeDef>`.
  - `src/plugins/map-system/graph.ts`: `class NavigationGraph` with `getEdge(id): EdgeDef | null`, `outgoing(placeId): readonly EdgeDef[]`（按 edge id 排序）, `edges(): readonly EdgeDef[]`（按 edge id 排序）。
  - `src/plugins/map-system/compile.ts`: `compileMap(rawTomlMap: RawTomlMap, modName: string, options: CompileMapOptions = {}): CompileResult`.

**Interfaces（精确定义）：**

```ts
// src/plugins/map-system/model.ts
export interface PlaceDef {
  kind: 'place'
  id: string
  name: string
  type: string
  tags: readonly string[]
  parent: string | null
  accessCondition?: string
  file: string
}

export interface RegionDef {
  kind: 'region'
  id: string
  name: string
  type?: string
  tags: readonly string[]
  parent: string | null
  defaultEntry: string
  file: string
}

export type MapNodeDef = PlaceDef | RegionDef

export interface EdgeDef {
  id: string
  from: string
  to: string
  timeCost: number
  condition?: string
  blockedMessage?: string
  file: string
}

export interface MapLayoutNodeDef {
  place: string
  x: number
  y: number
  w: number
  h: number
  zoom?: readonly [number, number]
}

export interface MapLayoutLinkDef {
  edge: string
  points: readonly { x: number; y: number }[]
  zoom?: readonly [number, number]
}

export interface MapLayoutDef {
  id: string
  background?: string
  zoomLevels: number
  nodes: readonly MapLayoutNodeDef[]
  links: readonly MapLayoutLinkDef[]
  file: string
}

export interface MapDiagnostic {
  severity: 'error' | 'warning'
  file: string
  path: string
  message: string
  suggestion: string
}

export interface CompileMapOptions {
  defaultEdgeTimeCost?: number
  validateCondition?: (expression: string) => { ok: boolean; message?: string; suggestion?: string }
}

export interface CompileResult {
  map: CompiledMap
  diagnostics: MapDiagnostic[]
}

export interface CompiledMap {
  readonly catalog: MapCatalog
  readonly graph: NavigationGraph
  readonly layouts: ReadonlyMap<string, MapLayoutDef>
}
```

- [ ] **Step 1: 写失败测试（编译/校验双路径）**

在 `src/plugins/map-system/compile.test.ts` 写下列真实测试；此步实现文件尚不存在，命令必须失败。

```ts
import { describe, expect, it } from 'vitest'
import { compileMap } from './compile'
import type { MapDiagnostic } from './model'

function demoMap(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    '/mods/demo/maps/places/base.toml': [
      '[[places]]',
      'id = "square"',
      'name = "广场"',
      'type = "town"',
      'tags = ["public"]',
      'parent = "town"',
      '',
      '[[places]]',
      'id = "inn"',
      'name = "客栈"',
      'type = "building"',
      'tags = ["rest"]',
      'parent = "square"',
      '',
      '[[places]]',
      'id = "vault"',
      'name = "密库"',
      'type = "room"',
      'tags = ["hidden"]',
      'parent = "square"',
      'access_condition = "traveler.talents.key == 1"',
    ].join('\n'),
    '/mods/demo/maps/regions/base.toml': [
      '[[regions]]',
      'id = "town"',
      'name = "城镇"',
      'type = "district"',
      'tags = ["civil"]',
      'default_entry = "square"',
    ].join('\n'),
    '/mods/demo/maps/edges/base.toml': [
      '[[edges]]',
      'id = "square-inn"',
      'from = "square"',
      'to = "inn"',
      'time_cost = 5',
      'bidirectional = true',
      '',
      '[[edges]]',
      'id = "square-vault"',
      'from = "square"',
      'to = "vault"',
      'condition = "origin.tags.public == true"',
      'blocked_message = "需要机关钥匙"',
    ].join('\n'),
    ...overrides,
  }
}

function errorsOf(diagnostics: MapDiagnostic[]): MapDiagnostic[] {
  return diagnostics.filter(d => d.severity === 'error')
}

describe('compileMap', () => {
  it('展开双向边、解析区域默认入口并保留稳定排序', () => {
    const result = compileMap(demoMap(), 'demo', {
      defaultEdgeTimeCost: 10,
      validateCondition: () => ({ ok: true }),
    })
    expect(errorsOf(result.diagnostics)).toEqual([])
    expect(result.map.catalog.getPlace('square')?.name).toBe('广场')
    expect(result.map.catalog.getRegion('town')).toMatchObject({
      defaultEntry: 'square',
      type: 'district',
      tags: ['civil'],
    })
    expect(result.map.catalog.resolvePlace('town')?.id).toBe('square')
    expect(result.map.graph.getEdge('square-vault')?.blockedMessage).toBe('需要机关钥匙')
    expect(result.map.graph.edges().map(e => e.id)).toEqual([
      'square-inn:forward',
      'square-inn:reverse',
      'square-vault',
    ])
    expect(result.map.graph.outgoing('square')).toEqual([
      expect.objectContaining({ id: 'square-inn:forward', from: 'square', to: 'inn', timeCost: 5 }),
      expect.objectContaining({ id: 'square-vault', from: 'square', to: 'vault', timeCost: 10 }),
    ])
  })

  it('报告重复 ID、未知字段、非法成本、悬空 parent、成环、无入口区域与非 place 端点', () => {
    const result = compileMap(demoMap({
      '/mods/demo/maps/places/bad.toml': [
        '[[places]]',
        'id = "square"',
        'name = "重复"',
        'type = "town"',
        'tags = []',
        '',
        '[[places]]',
        'id = "ghost"',
        'name = "幽灵"',
        'type = "room"',
        'parent = "missing"',
        'exits = []',
        '',
        '[[places]]',
        'id = "loop_a"',
        'name = "环A"',
        'type = "room"',
        'parent = "loop_b"',
        '',
        '[[places]]',
        'id = "loop_b"',
        'name = "环B"',
        'type = "room"',
        'parent = "loop_a"',
      ].join('\n'),
      '/mods/demo/maps/regions/bad.toml': [
        '[[regions]]',
        'id = "empty_region"',
        'name = "无入口区域"',
        'default_entry = "missing_place"',
        '',
        '[[regions]]',
        'id = "outside_region"',
        'name = "越界区域"',
        'default_entry = "inn"',
      ].join('\n'),
      '/mods/demo/maps/edges/bad.toml': [
        '[[edges]]',
        'id = "bad-cost"',
        'from = "square"',
        'to = "inn"',
        'time_cost = -1',
        '',
        '[[edges]]',
        'id = "to-region"',
        'from = "square"',
        'to = "town"',
        'time_cost = 1',
        '',
        '[[edges]]',
        'id = "collision"',
        'from = "square"',
        'to = "inn"',
        'time_cost = 1',
        'bidirectional = true',
        '',
        '[[edges]]',
        'id = "collision:reverse"',
        'from = "inn"',
        'to = "square"',
        'time_cost = 1',
      ].join('\n'),
    }), 'demo', { defaultEdgeTimeCost: 10, validateCondition: () => ({ ok: true }) })

    const errors = errorsOf(result.diagnostics)
    expect(errors.length).toBeGreaterThan(0)
    for (const d of errors) {
      expect(d.file.length).toBeGreaterThan(0)
      expect(d.path.length).toBeGreaterThan(0)
      expect(d.message.length).toBeGreaterThan(0)
      expect(d.suggestion.length).toBeGreaterThan(0)
    }
    expect(errors.some(d => d.file.endsWith('bad.toml') && d.message.includes('重复'))).toBe(true)
    expect(errors.some(d => d.path === 'places[1].exits')).toBe(true)
    expect(errors.some(d => d.path === 'places[1].parent')).toBe(true)
    expect(errors.some(d => d.message.includes('环'))).toBe(true)
    expect(errors.some(d => d.path === 'regions[0].default_entry')).toBe(true)
    expect(errors.some(d => d.path === 'regions[1].default_entry')).toBe(true)
    expect(errors.some(d => d.path === 'edges[0].time_cost')).toBe(true)
    expect(errors.some(d => d.path === 'edges[1].to')).toBe(true)
    expect(errors.some(d => d.message.includes('冲突'))).toBe(true)
  })

  it('布局节点/连线引用必须指向 place 与 edge，且不生成拓扑', () => {
    const result = compileMap(demoMap({
      '/mods/demo/maps/layout/town.toml': [
        '[layout]',
        'background = "assets/town.png"',
        'zoom_levels = 3',
        '',
        '[[layout.nodes]]',
        'place = "square"',
        'x = 0.1',
        'y = 0.1',
        'w = 0.2',
        'h = 0.1',
        '',
        '[[layout.links]]',
        'edge = "square-inn:forward"',
        'points = [{ x = 0.1, y = 0.1 }, { x = 0.3, y = 0.2 }]',
      ].join('\n'),
    }), 'demo', { defaultEdgeTimeCost: 10, validateCondition: () => ({ ok: true }) })
    expect(errorsOf(result.diagnostics)).toEqual([])
    expect(result.map.layouts.get('town')?.nodes[0].place).toBe('square')
    expect(result.map.graph.edges().map(e => e.id)).not.toContain('layout-only-edge')
  })

  it('region 允许 type/tags（省略 tags 为 []），parent 可为 place 或 region', () => {
    const result = compileMap({
      '/mods/demo/maps/places/base.toml': [
        '[[places]]',
        'id = "gate"',
        'name = "山门"',
        'type = "gate"',
        '',
        '[[places]]',
        'id = "hall"',
        'name = "大殿"',
        'type = "hall"',
        'parent = "sect"',
        '',
        '[[places]]',
        'id = "dorm"',
        'name = "厢房"',
        'type = "room"',
        'parent = "inner"',
      ].join('\n'),
      '/mods/demo/maps/regions/base.toml': [
        '[[regions]]',
        'id = "sect"',
        'name = "门派"',
        'type = "sect"',
        'tags = ["sword"]',
        'parent = "gate"',
        'default_entry = "hall"',
        '',
        '[[regions]]',
        'id = "inner"',
        'name = "内院"',
        'parent = "sect"',
        'default_entry = "dorm"',
      ].join('\n'),
    }, 'demo', { validateCondition: () => ({ ok: true }) })
    expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([])
    expect(result.map.catalog.getRegion('sect')).toMatchObject({
      parent: 'gate',
      type: 'sect',
      tags: ['sword'],
    })
    expect(result.map.catalog.getRegion('inner')).toMatchObject({
      parent: 'sect',
      tags: [],
    })
  })

  it('校验回调返回的未知条件字段会附带文件与路径', () => {
    const result = compileMap(demoMap({
      '/mods/demo/maps/edges/cond.toml': [
        '[[edges]]',
        'id = "cond-edge"',
        'from = "square"',
        'to = "inn"',
        'time_cost = 1',
        'condition = "location.id == \\"square\\""',
      ].join('\n'),
    }), 'demo', {
      defaultEdgeTimeCost: 10,
      validateCondition: () => ({ ok: false, message: '导航条件不允许根域 location', suggestion: '改用 origin/destination/traveler/player/game.time' }),
    })
    const err = errorsOf(result.diagnostics).find(d => d.path === 'edges[0].condition')
    expect(err?.file).toBe('/mods/demo/maps/edges/cond.toml')
    expect(err?.suggestion).toContain('origin')
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/plugins/map-system/compile.test.ts`
Expected: 失败，报找不到 `./compile` / `./model`（尚未实现）。

- [ ] **Step 3: 实现 types/catalog/graph/compile**

实现要求：
- `MapCatalog` 构造后只读；`childrenOf` 按节点 id 排序；`ancestorsOf` 从直接 parent 向上返回；`placeMap` 返回内部 `Map` 引用（供唯一的只读投影使用）。
- `NavigationGraph` 构造时按 edge id 排序；`outgoing` 按 edge id 排序；`edges` 返回同一只读数组。
- `compileMap` 读取的四类文件：`/mods/<modName>/maps/places/*.toml` 的 `[[places]]`、`.../maps/regions/*.toml` 的 `[[regions]]`、`.../maps/edges/*.toml` 的 `[[edges]]`、`.../maps/layout/*.toml` 的 `[layout]`；文件路径排序后再处理，保证诊断与编译顺序确定。
- 严格字段校验：未知顶层键、未知条目键、缺失必填字段、类型错误都产生 `MapDiagnostic`（`severity: 'error'`）；诊断 `path` 约定为条目相对路径 `places[<index>].<field>` / `regions[<index>].<field>` / `edges[<index>].<field>` / `layout.<field>` / `layout.nodes[<index>].<field>` / `layout.links[<index>].<field>`；`places` 的 `tags` 省略视为 `[]`，非字符串元素报错；`regions` 允许可选 `type`（字符串）与可选 `tags`（字符串数组，省略为 `[]`）；`exits` 等旧字段作为未知字段报错并提示改用 `[[edges]]`。
- `bidirectional = true` 展开为 `${id}:forward` 与 `${id}:reverse`；只允许 boolean；展开 ID 冲突或与旧 edge ID 冲突报错并跳过该声明；单条声明中两方向共享同一 `time_cost`、`condition` 与 `blocked_message` 文本，反向求值时由导航器交换 `origin` / `destination`。
- `blocked_message`（可选，`EdgeDef.blockedMessage`）必须是非空字符串；非法类型/空串报错并排除该边；合法的 `blockedMessage` 随双向展开复制到两条边。
- `parent`：place 的 parent 可为 place/region/null；region 的 parent 也可为 place/region/null（不限制只能为 region）；parent 不存在报错；任何节点 parent 链成环时报错，环内节点及受影响节点排除出编译目录。
- `region.default_entry`：必须存在、必须是 place、必须通过 parent 链归属该 region；不满足报错。无效 `default_entry` 的 region 仍保留在目录中但 `resolvePlace` 返回 `null`。
- 边端点必须是存在的 place（不能是 region，也不能是不存在/被排除的节点）；无效边排除。
- `time_cost` 必须是非负整数；省略时使用 `options.defaultEdgeTimeCost ?? 10`；非法值报错并排除边；`defaultEdgeTimeCost` 本身非法时使用 10 并报全局错误诊断。
- 条件：`condition` / `access_condition` 必须是非空字符串；调用 `options.validateCondition`，返回 `ok: false` 时产生 error 诊断；无效条件的边排除、无效 `access_condition` 的 place 排除。
- 布局校验：`zoom_levels` 为正整数；节点 `place` 必须是 place；连线 `edge` 必须存在；`points` 至少 2 个且 x/y 为有限数字；`zoom` 为 `[min, max]` 且 `1 <= min <= max <= zoom_levels`；布局只引用图，不改变图。
- 警告：零关联边（无入边且无出边）的 place 产生 `severity: 'warning'` 诊断，不排除该 place；`CompiledMap.layouts` 使用布局文件名去掉 `.toml` 作为 id。

实现片段（双向展开与诊断辅助的函数必须按此签名落地）：

```ts
// src/plugins/map-system/compile.ts
function pushError(diagnostics: MapDiagnostic[], file: string, path: string, message: string, suggestion: string): void {
  diagnostics.push({ severity: 'error', file, path, message, suggestion })
}

function readTimeCost(
  raw: unknown,
  file: string,
  path: string,
  fallback: number,
  diagnostics: MapDiagnostic[],
): number | null {
  if (raw === undefined) return fallback
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    pushError(diagnostics, file, path, `time_cost 必须是非负整数，收到 ${String(raw)}`, '改为 >= 0 的整数（分钟）')
    return null
  }
  return raw
}

function expandEdge(
  raw: Record<string, unknown>,
  file: string,
  index: number,
  defaultCost: number,
  diagnostics: MapDiagnostic[],
): EdgeDef[] {
  const path = `edges[${index}]`
  const id = requireString(raw.id, 'id', file, `${path}.id`, diagnostics)
  const from = requireString(raw.from, 'from', file, `${path}.from`, diagnostics)
  const to = requireString(raw.to, 'to', file, `${path}.to`, diagnostics)
  const timeCost = readTimeCost(raw.time_cost, file, `${path}.time_cost`, defaultCost, diagnostics)
  if (raw.bidirectional !== undefined && typeof raw.bidirectional !== 'boolean') {
    pushError(diagnostics, file, `${path}.bidirectional`, 'bidirectional 必须是 boolean', '改为 true 或删除该字段')
  }
  const bidirectional = raw.bidirectional === true
  const condition = typeof raw.condition === 'string' && raw.condition.trim() !== '' ? raw.condition : undefined
  if (raw.condition !== undefined && condition === undefined) {
    pushError(diagnostics, file, `${path}.condition`, 'condition 必须是非空字符串', '删除该字段或写合法条件表达式')
  }
  const blockedMessage = typeof raw.blocked_message === 'string' && raw.blocked_message.trim() !== ''
    ? raw.blocked_message
    : undefined
  if (raw.blocked_message !== undefined && blockedMessage === undefined) {
    pushError(diagnostics, file, `${path}.blocked_message`, 'blocked_message 必须是非空字符串', '删除该字段或写失败提示文本')
  }
  if (id === null || from === null || to === null || timeCost === null) return []
  if (raw.condition !== undefined && condition === undefined) return []
  if (raw.blocked_message !== undefined && blockedMessage === undefined) return []
  const extra = { ...(condition ? { condition } : {}), ...(blockedMessage ? { blockedMessage } : {}) }
  if (!bidirectional) return [{ id, from, to, timeCost, ...extra, file }]
  return [
    { id: `${id}:forward`, from, to, timeCost, ...extra, file },
    { id: `${id}:reverse`, from: to, to: from, timeCost, ...extra, file },
  ]
}
```

- [ ] **Step 4: 运行测试与类型检查**

Run: `npx vitest run src/plugins/map-system/compile.test.ts`
Expected: `compile.test.ts` 全部通过。

Run: `npm run typecheck`
Expected: 通过，无类型错误。

- [ ] **Step 5: 提交**

```bash
git add src/plugins/map-system/model.ts src/plugins/map-system/catalog.ts src/plugins/map-system/graph.ts src/plugins/map-system/compile.ts src/plugins/map-system/compile.test.ts
git commit -m "feat(map): compile validated location catalog and navigation graph"
```

---

### Task 2: Deterministic Dijkstra and traveler/origin/destination condition context

**Files:**
- Modify: `src/core/types.ts`
- Modify: `src/core/condition-engine.ts`
- Modify: `src/core/condition-engine.test.ts`
- Modify: `src/core/condition-registry.ts`
- Modify: `src/core/condition-registry.test.ts`
- Modify: `src/core/game-context.ts`
- Modify: `src/core/game-context.test.ts`
- Create: `src/plugins/map-system/conditions.ts`
- Create: `src/plugins/map-system/conditions.test.ts`
- Create: `src/plugins/map-system/navigation.ts`
- Create: `src/plugins/map-system/navigation.test.ts`

**Consumes / Produces:**
- Consumes: Task 1 的 `CompiledMap`、`MapCatalog`、`NavigationGraph`、`PlaceDef`、`EdgeDef`；`conditionEngine.evaluate`；`conditionRegistry`；`gameContext.getContext` / `gameTimeToTotalMinutes`；`entitySystem.get`。
- Produces:
  - `src/core/types.ts`：`GameContext.scopes?: Readonly<Record<string, unknown>>`（通用命名根域扩展；核心不认任何具体根域名）。
  - `src/core/condition-engine.ts`：`inspectCondition(expression: string, options?: { scopes?: readonly string[] }): { ok: boolean; error?: string; fields: string[]; premises: string[] }`；解析器与 `resolvePath` 支持 `ctx.scopes` 的任意命名根域；`player` / `selected` / `target` / `character` / `location` / `game` / `inventory` / `quest` / `event` 等内置根优先于 `scopes`，同名 scope 不得覆盖它们；AST 缓存键纳入排序后的 scope 根名。
  - `src/core/condition-registry.ts`：内置字段补充 `game.time.minute`、`game.time.year`（与既有 `hour` / `day` / `month` 一起组成 5 个时间字段）。
  - `src/core/game-context.ts`: `totalMinutesToGameTime(totalMinutes: number): GameTimeData`（`gameTimeToTotalMinutes` 的逆函数；非负整数输入）。
  - `src/plugins/map-system/conditions.ts`: `validateNavigationCondition(expression): NavigationConditionCheck`、`createNavigationConditionContext(input): NavigationEvalContext`、`evaluateNavigationCondition(expression, input): boolean`。
  - `src/plugins/map-system/navigation.ts`: `RouteQuery`、`RouteLeg`、`RouteObstacle`、`RoutePlan`、`NavigationRuntime`、`planRoute(map, query, runtime)`、`createNavigationRuntime()`。

**接口与行为（精确定义）：**

```ts
// src/core/types.ts（GameContext 增补字段）
export interface GameContext {
  // 既有字段保持不变
  /** 插件提供的通用命名根域快照（条件路径 `<scope>.<field>`）；内置根优先于同名 scope */
  scopes?: Readonly<Record<string, unknown>>
}

// src/plugins/map-system/navigation.ts
export interface RouteQuery {
  actorId: string
  from: string
  target: string
  atMinutes: number
}

export interface RouteLeg {
  edgeId: string
  from: string
  to: string
  timeCost: number
}

export interface RouteObstacle {
  edgeId: string
  destination: string
  condition: string
  message?: string
}

export type RoutePlan =
  | { ok: true; destination: string; legs: RouteLeg[]; totalMinutes: number }
  | { ok: false; reason: 'invalid_origin' | 'invalid_target' | 'no_route'; destination?: string; obstacles?: RouteObstacle[] }

export interface NavigationRuntime {
  getTraveler(actorId: string): { id: string; base?: Record<string, number>; talents?: Record<string, number>; abilities?: Record<string, unknown>; current_location?: string | null; [key: string]: unknown } | null
  getBaseContext(): import('../../core/types').GameContext
  evaluateCondition(expression: string, context: import('../../core/types').GameContext): boolean
}

export function planRoute(map: CompiledMap, query: RouteQuery, runtime: NavigationRuntime): RoutePlan
export function createNavigationRuntime(): NavigationRuntime
```

```ts
// src/plugins/map-system/conditions.ts
export interface NavigationConditionCheck {
  ok: boolean
  unknown: string[]
  premises: string[]
  error?: string
}

export interface NavigationConditionInput {
  base: import('../../core/types').GameContext
  traveler: Record<string, unknown> | null
  origin: PlaceDef
  destination: PlaceDef
  atMinutes: number
}

export type NavigationEvalContext = import('../../core/types').GameContext
```

**解析与求值改动（core，不依赖 map-system）：**
- 将 `ROOT_RE` 的静态白名单判定改为解析器接收 `extraRoots: ReadonlySet<string>`；`PathNode.isRoot` 为“内置根正则命中或首段在 extraRoots 中”；`Parser` 的裸路径判定照此工作，因此未注册的 `foo.bar` 仍抛 `no valid operator found`，而带 `scopes: { traveler, origin, destination }` 的调用可识别对应根域。
- `ConditionEngine.evaluate(expression, ctx)` 用 `Object.keys(ctx.scopes ?? {})` 作为 extraRoots；AST 缓存键由表达式与排序后的 extraRoots 组成，避免有/无 scope 的缓存串用；`count(...)` 路径同样按 extraRoots 判定。
- `resolvePath` 在 `i === 0` 时保持 `player`、`location`、`game`、`inventory`、`event`、`character`、`selected` / `target`、`quest` 与 proxy 域的既有分支优先级，再读取 `ctx.scopes[part]`（仅 `hasOwnProperty`），最后才落入既有 ctx 对象属性兼容分支；因此 `ctx.scopes.player` 等同名键不能劫持内置 `player.*`、`location.*` 等根域。
- `inspectCondition(expression, { scopes })` 只做语法与引用扫描；调用方（如 `validateNavigationCondition`）传入自身认得的 scope 根名，`core` 不硬编码地图词汇。`resolvePathValue` 自动复用 `resolvePath` 的 `ctx.scopes` 支持。
- `game.time` 根解析仍读取 `ctx.time`；`GameTimeData` 的 `minute/hour/day/month/year` 全部可读，`condition-registry` 内置字段补齐 `minute`/`year`；`validateNavigationCondition` 允许且仅允许这 5 个 `game.time.*` 字段。

- [ ] **Step 1: 写失败测试（条件引擎真正求值 + 语法扫描 + 时间注册/逆日历 + Dijkstra 决策）**

在 `src/core/condition-engine.test.ts` 现有的 `import { conditionEngine } from './condition-engine'` 中加入 `inspectCondition`，并追加（必须走真正 `conditionEngine.evaluate`，证明三个根域与 `player` 不串用）：

```ts
describe('conditionEngine.evaluate + scopes 扩展根域', () => {
  it('求值 traveler/origin/destination 与 game.time 五个字段，player 始终读真实玩家', () => {
    const scoped: GameContext = {
      ...ctx,
      player: { id: 'player', base: { hp: 50 }, talents: { fly: 0 } },
      time: { minute: 30, hour: 20, day: 2, month: 3, year: 4 },
      scopes: {
        traveler: { id: 'traveler', base: { hp: 99 }, talents: { fly: 1 } },
        origin: { id: 'origin_place', tags: ['guard'] },
        destination: { id: 'dest_place', tags: ['night'] },
        player: { id: 'impostor', base: { hp: 999 }, talents: { fly: 0 } },
      },
    }
    expect(conditionEngine.evaluate(
      'traveler.talents.fly == 1 && traveler.hp == 99 && player.talents.fly == 0 && player.hp == 50 && origin.tags.guard == true && destination.id == "dest_place" && game.time.minute == 30 && game.time.hour == 20 && game.time.day == 2 && game.time.month == 3 && game.time.year == 4',
      scoped,
    )).toBe(true)
    expect(conditionEngine.evaluate('player.talents.fly == 1', scoped)).toBe(false)
    expect(conditionEngine.evaluate('traveler.talents.fly == 0', scoped)).toBe(false)
    expect(conditionEngine.evaluate('location.id == "tavern"', scoped)).toBe(true)
    expect(() => conditionEngine.evaluate('foo.bar', scoped)).toThrow()
  })

  it('inspectCondition 的 scopes 选项只识别调用方传入的根域', () => {
    expect(inspectCondition('traveler.flag', { scopes: ['traveler'] }).ok).toBe(true)
    expect(inspectCondition('traveler.flag').ok).toBe(false)
    const ok = inspectCondition('traveler.talents.fly >= 1 && premise(HAS_KEY) && origin.tags.public == true', { scopes: ['traveler', 'origin'] })
    expect(ok.ok).toBe(true)
    expect(ok.fields).toEqual(expect.arrayContaining(['traveler.talents.fly', 'origin.tags.public']))
    expect(ok.premises).toEqual(['HAS_KEY'])
    const bad = inspectCondition('location.id ==')
    expect(bad.ok).toBe(false)
    expect(bad.error).toBeTruthy()
  })
})
```

在 `src/core/game-context.test.ts` 追加：

```ts
import { gameTimeToTotalMinutes, totalMinutesToGameTime } from './game-context'

describe('totalMinutesToGameTime', () => {
  it('与 gameTimeToTotalMinutes 互逆', () => {
    const time = { minute: 37, hour: 21, day: 13, month: 7, year: 1 }
    expect(totalMinutesToGameTime(gameTimeToTotalMinutes(time))).toEqual(time)
    expect(totalMinutesToGameTime(518880)).toEqual({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
    expect(gameTimeToTotalMinutes(totalMinutesToGameTime(518880))).toBe(518880)
  })

  it('拒绝负数或非整数分钟', () => {
    expect(() => totalMinutesToGameTime(-1)).toThrow('非负整数')
    expect(() => totalMinutesToGameTime(1.5)).toThrow('非负整数')
  })
})
```

在 `src/core/condition-registry.test.ts` 追加：

```ts
describe('game.time 五字段注册', () => {
  it('内置字段包含 minute/hour/day/month/year 并可验证表达式', () => {
    const fields = conditionRegistry.getAllFields().map(f => f.path)
    expect(fields).toEqual(expect.arrayContaining([
      'game.time.minute',
      'game.time.hour',
      'game.time.day',
      'game.time.month',
      'game.time.year',
    ]))
    expect(conditionRegistry.validateExpression('game.time.minute == 30 && game.time.year == 4').ok).toBe(true)
    expect(conditionRegistry.validateExpression('game.time.century == 1').ok).toBe(false)
  })
})
```

在 `src/plugins/map-system/conditions.test.ts` 创建：

```ts
import { describe, expect, it } from 'vitest'
import { validateNavigationCondition } from './conditions'

describe('validateNavigationCondition', () => {
  it('接受 traveler/origin/destination/game.time 五字段与 player 字段', () => {
    const check = validateNavigationCondition(
      'traveler.talents.fly >= 1 && origin.tags.public == true && destination.id == "inn" && game.time.minute >= 0 && game.time.hour >= 20 && game.time.day >= 1 && game.time.month >= 1 && game.time.year >= 1 && player.talents.fly == 1',
    )
    expect(check).toEqual({ ok: true, unknown: [], premises: [] })
  })

  it('拒绝未知根域与未知字段', () => {
    const check = validateNavigationCondition('location.id == "inn" || character.player.talents.fly == 1')
    expect(check.ok).toBe(false)
    expect(check.unknown).toEqual(expect.arrayContaining(['location.id', 'character.player.talents.fly']))
  })

  it('语法错误返回错误信息', () => {
    const check = validateNavigationCondition('traveler.talents.fly >=')
    expect(check.ok).toBe(false)
    expect(check.error).toBeTruthy()
  })
})
```

在 `src/plugins/map-system/navigation.test.ts` 创建（核心断言节选，测试文件内联编译 TOML，不引用 mods fixture）：

```ts
import { describe, expect, it } from 'vitest'
import { compileMap } from './compile'
import { validateNavigationCondition } from './conditions'
import { planRoute, type NavigationRuntime } from './navigation'
import { gameTimeToTotalMinutes } from '../../core/game-context'
import { conditionEngine } from '../../core/condition-engine'

function compiled(files: Record<string, string>) {
  return compileMap(files, 'demo', {
    defaultEdgeTimeCost: 10,
    validateCondition: (expr) => {
      const check = validateNavigationCondition(expr)
      return { ok: check.ok, message: check.error, suggestion: '使用 traveler/origin/destination/game.time/player 条件字段' }
    },
  }).map
}

function runtime(traveler: any, player: any): NavigationRuntime {
  const base: any = {
    player,
    location: null,
    time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
    getEntity: (type: string, id: string) => {
      if (type !== 'character') return null
      if (id === 'player') return player
      if (id === 'traveler') return traveler
      return null
    },
  }
  return {
    getTraveler: (actorId) => (actorId === 'traveler' ? traveler : null),
    getBaseContext: () => base,
    evaluateCondition: (expr, ctx) => conditionEngine.evaluate(expr, ctx),
  }
}

function places(extraEdges: string): Record<string, string> {
  return {
    '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\ntags = ["public"]\nparent = "area"\n',
    '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\ntags = ["night"]\n',
    '/mods/demo/maps/places/c.toml': '[[places]]\nid = "c"\nname = "丙"\ntype = "room"\ntags = []\n',
    '/mods/demo/maps/regions/area.toml': '[[regions]]\nid = "area"\nname = "区"\ndefault_entry = "a"\n',
    '/mods/demo/maps/edges/e.toml': extraEdges,
  }
}

describe('planRoute', () => {
  it('区分 traveler 与 player 权限，校验 origin/destination/game.time', () => {
    const map = compiled({
      ...places(''),
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "a-b"',
        'from = "a"',
        'to = "b"',
        'time_cost = 3',
        'condition = "traveler.talents.fly == 1 && player.talents.fly == 0 && origin.id == \\"a\\" && destination.tags.night == true && game.time.hour >= 20"',
      ].join('\n'),
    })
    const flyer = { id: 'traveler', talents: { fly: 1 }, base: {} }
    const plainPlayer = { id: 'player', talents: {}, base: {} }
    const at = gameTimeToTotalMinutes({ minute: 0, hour: 20, day: 1, month: 1, year: 1 })
    const ok = planRoute(map, { actorId: 'traveler', from: 'a', target: 'b', atMinutes: at }, runtime(flyer, plainPlayer))
    expect(ok).toEqual({ ok: true, destination: 'b', legs: [{ edgeId: 'a-b', from: 'a', to: 'b', timeCost: 3 }], totalMinutes: 3 })
    const playerWithFly = { id: 'player', talents: { fly: 1 }, base: {} }
    const denied = planRoute(map, { actorId: 'traveler', from: 'a', target: 'b', atMinutes: at }, runtime(flyer, playerWithFly))
    expect(denied).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 'b',
      obstacles: [{ edgeId: 'a-b', destination: 'b', condition: 'traveler.talents.fly == 1 && player.talents.fly == 0 && origin.id == "a" && destination.tags.night == true && game.time.hour >= 20' }],
    })
    const wrongTime = planRoute(map, { actorId: 'traveler', from: 'a', target: 'b', atMinutes: at - 720 }, runtime(flyer, plainPlayer))
    expect(wrongTime.ok).toBe(false)
    if (!wrongTime.ok) expect(wrongTime.reason).toBe('no_route')
  })

  it('相同成本选稳定边/节点顺序，支持零成本环与区域目标', () => {
    const map = compiled(places([
      '[[edges]]',
      'id = "e-z"',
      'from = "a"',
      'to = "b"',
      'time_cost = 2',
      '',
      '[[edges]]',
      'id = "e-a"',
      'from = "a"',
      'to = "b"',
      'time_cost = 2',
      '',
      '[[edges]]',
      'id = "b-c"',
      'from = "b"',
      'to = "c"',
      'time_cost = 0',
      '',
      '[[edges]]',
      'id = "c-a"',
      'from = "c"',
      'to = "a"',
      'time_cost = 0',
      '',
      '[[edges]]',
      'id = "a-c-slow"',
      'from = "a"',
      'to = "c"',
      'time_cost = 2',
    ].join('\n')))
    const rt = runtime(null, { id: 'player', base: {} })
    const at = 0
    const plan = planRoute(map, { actorId: 'traveler', from: 'a', target: 'c', atMinutes: at }, rt)
    expect(plan).toEqual({
      ok: true,
      destination: 'c',
      legs: [
        { edgeId: 'e-a', from: 'a', to: 'b', timeCost: 2 },
        { edgeId: 'b-c', from: 'b', to: 'c', timeCost: 0 },
      ],
      totalMinutes: 2,
    })
    const region = planRoute(map, { actorId: 'traveler', from: 'b', target: 'area', atMinutes: at }, rt)
    expect(region.ok).toBe(false)
    if (!region.ok) expect(region.reason).toBe('no_route')
    const startEq = planRoute(map, { actorId: 'traveler', from: 'a', target: 'a', atMinutes: at }, rt)
    expect(startEq).toEqual({ ok: true, destination: 'a', legs: [], totalMinutes: 0 })
    expect(planRoute(map, { actorId: 'traveler', from: 'area', target: 'c', atMinutes: at }, rt)).toEqual({ ok: false, reason: 'invalid_origin' })
    expect(planRoute(map, { actorId: 'traveler', from: 'a', target: 'missing', atMinutes: at }, rt)).toEqual({ ok: false, reason: 'invalid_target' })
  })

  it('失败时返回可达边界上的结构化阻碍、带上 blocked_message 并按 edgeId+condition 去重排序', () => {
    const map = compiled({
      ...places(''),
      '/mods/demo/maps/places/b.toml': [
        '[[places]]',
        'id = "b"',
        'name = "乙"',
        'type = "room"',
        'tags = ["night"]',
        'access_condition = "traveler.talents.key == 1"',
      ].join('\n'),
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "b-edge"',
        'from = "a"',
        'to = "b"',
        'time_cost = 1',
        'condition = "traveler.talents.fly == 1"',
        'blocked_message = "守卫封路"',
        '',
        '[[edges]]',
        'id = "a-b-open"',
        'from = "a"',
        'to = "b"',
        'time_cost = 1',
        'blocked_message = "密门需要钥匙"',
        '',
        '[[edges]]',
        'id = "b-c-zero"',
        'from = "b"',
        'to = "c"',
        'time_cost = 0',
        '',
        '[[edges]]',
        'id = "c-a-zero"',
        'from = "c"',
        'to = "a"',
        'time_cost = 0',
      ].join('\n'),
    })
    const rt = runtime({ id: 'traveler', talents: { fly: 0, key: 0 }, base: {} }, { id: 'player', base: {} })
    const plan = planRoute(map, { actorId: 'traveler', from: 'a', target: 'c', atMinutes: 0 }, rt)
    expect(plan).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 'c',
      obstacles: [
        { edgeId: 'a-b-open', destination: 'b', condition: 'traveler.talents.key == 1', message: '密门需要钥匙' },
        { edgeId: 'b-edge', destination: 'b', condition: 'traveler.talents.fly == 1', message: '守卫封路' },
      ],
    })
  })
})
```

`navigation.test.ts` 还必须包含：
- 固定小随机图（32 节点、约 96 条有向边、固定 LCG 种子）至少 10,000 次随机 `from/target` 查询的差分测试：与测试内 Bellman-Ford 参考实现比较 `totalMinutes`；成功的 legs 必须连续、边存在、总成本等于 `totalMinutes`；同一查询重复调用结果完全相等。测试超时保持默认，若执行超过 8 秒则在测试内把图缩为 24 节点/64 边但保持 10,000 次查询。
- 不可达时 `obstacles` 先按 `edgeId + condition` 去重（同一阻挡在零成本/平局重复松弛中只记一项），再按 `edgeId`、`condition` 字典序升序；包含边条件失败与目标 `access_condition` 失败两种来源；当触发阻挡的边声明了 `blocked_message` 时对应 obstacle 带出 `message`，未声明时省略该属性。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/condition-engine.test.ts src/core/condition-registry.test.ts src/core/game-context.test.ts src/plugins/map-system/conditions.test.ts src/plugins/map-system/navigation.test.ts`
Expected: 失败，`inspectCondition` / `scopes` 支持 / `game.time.minute|year` 注册 / `totalMinutesToGameTime` / `./conditions` / `./navigation` 尚未实现。

- [ ] **Step 3: 实现核心扫描/作用域求值/时间逆函数**

`src/core/types.ts` 增加 `scopes?: Readonly<Record<string, unknown>>`。

`src/core/condition-engine.ts`：
- 将 `ROOT_RE` 常量替换为 `BASE_ROOT_RE` + 解析器 `extraRoots`：`PathNode.isRoot = BASE_ROOT_RE.test(path) || extraRoots.has(path.split('.')[0])`；`Parser` 构造接收 `extraRoots: ReadonlySet<string> = new Set()`；`count(...)` 路径同样判定。未知裸路径（无比较/逻辑运算符且非 root）仍按既有错误抛 `no valid operator found`。
- `ConditionEngine.evaluate(expression, ctx)` 取 `scopeRoots = Object.keys(ctx.scopes ?? {})`；`parseCached(expression, scopeRoots)` 缓存键为 `expression + '\u0000' + [...scopeRoots].sort().join('\u0000')`；`parse` 将 `new Set(scopeRoots)` 传给 `Parser`；`clear()` 同时清理该缓存。
- `resolvePath` 的 `i === 0` 分支在 proxy 域与所有既有内置根（`player/location/game/inventory/event/character/selected/target/quest`）之后、对象属性回退之前增加：
  ```ts
  const scopes = ctx.scopes
  if (scopes && Object.prototype.hasOwnProperty.call(scopes, part)) {
    current = scopes[part]
    continue
  }
  ```
  内置根先命中，因此 `scopes.player` 不会替代真实 `ctx.player`；`game` 分支仍构造 `{ time: ctx.time, mode: ctx.mode }`，五个时间字段均可读取。
- 导出 `inspectCondition(expression, options: { scopes?: readonly string[] } = {})`：使用 `tokenize` 与 `new Parser(tokens, new Set(options.scopes ?? []))` 解析；失败返回 `{ ok:false, error, fields:[], premises:[] }`；成功时从 token 收集 `type === 'path'` 的 `value`、`type === 'count'` 的 `path`、`type === 'premise'` 的 `id`，去重保序返回。只做语法/引用扫描，不参与求值。

`src/core/condition-registry.ts` 在 `builtinFields` 中补充 `game.time.minute`（`Current minute (0-59)`）与 `game.time.year`（`Current year`），两者 `type:'number'`、`operators:'> < >= <= == !='`、`source:'engine'`。

`src/core/game-context.ts` 导出：

```ts
export function totalMinutesToGameTime(totalMinutes: number): GameTimeData {
  if (!Number.isInteger(totalMinutes) || totalMinutes < 0) {
    throw new Error(`totalMinutesToGameTime: 分钟必须是非负整数，收到 ${String(totalMinutes)}`)
  }
  let rest = totalMinutes
  const minute = rest % 60
  rest = Math.floor(rest / 60)
  const hour = rest % 24
  rest = Math.floor(rest / 24)
  const day = (rest % 30) + 1
  rest = Math.floor(rest / 30)
  const month = (rest % 12) + 1
  rest = Math.floor(rest / 12)
  const year = rest
  return { minute, hour, day, month, year }
}
```

- [ ] **Step 4: 实现条件上下文与导航器**

`conditions.ts` 实现要点：
- `validateNavigationCondition` 调用 `inspectCondition(expression, { scopes: ['traveler', 'origin', 'destination'] })`（仅插件传入自己的根名）；字段归一化规则严格限定：
  - `traveler.<rest>` → `character.__traveler__.<rest>` 交给 `conditionRegistry.validateField`；
  - `origin.<rest>` / `destination.<rest>` 仅允许 `id|name|type|parent|tags.<tag>`，映射为 `location.<rest>` 后校验；
  - `game.time.minute|hour|day|month|year` 允许并交给 `conditionRegistry.validateField`（其余 `game.time.*` 与 `game.mode` 等拒绝）；
  - `player.*` 交给 `conditionRegistry.validateField`；
  - 其他根域拒绝并放入 `unknown`。
- `validateNavigationCondition` 返回 `premises`（来自 `inspectCondition`），不在编译期要求前提已注册。
- `createNavigationConditionContext` 生成核心 `GameContext`：`player` 保持 `base.player`，`location` 置 `null`，`time` 为 `totalMinutesToGameTime(atMinutes)`，`scopes` 为 `{ ...(base.scopes ?? {}), traveler: input.traveler, origin: input.origin, destination: input.destination }`；不把三个根域写到 ctx 顶层，也不覆盖 `player` 等内置根。`evaluateNavigationCondition` 调用 `conditionEngine.evaluate(expression, createNavigationConditionContext(input))`。
- `createNavigationRuntime` 使用 `entitySystem.get('character', actorId)`、`gameContext.getContext()`、`conditionEngine.evaluate`。

`navigation.ts` 实现要点：
- `planRoute` 先校验 `atMinutes` 为非负整数（否则抛 `RangeError`），再验证 `from` 是 catalog 中的 `place`（否则 `{ ok:false, reason:'invalid_origin' }`），`target` 经 `catalog.resolvePlace` 解析（不存在或无效 region 返回 `{ ok:false, reason:'invalid_target' }`）。
- `from === destination` 返回 `{ ok:true, destination, legs: [], totalMinutes: 0 }`，不检查任何条件。
- 取出 `runtime.getBaseContext()`、`runtime.getTraveler(query.actorId)`；对每条边计算 `originPlace` 与 `destinationPlace`；先检查边 `condition`，再检查目标 place 的 `accessCondition`；任一失败收集 `RouteObstacle` 不松弛；失败条件的先后顺序为 edge condition 优先，只有 edge condition 通过而 access_condition 失败时 `condition` 为 access_condition 文本。`obstacles` 用 `Map<string, RouteObstacle>` 以 `${edge.id}\u0000${failedCondition}` 为键去重，阻止零成本/平局重复松弛造成重复项；若 `edge.blockedMessage` 存在则写入 `message`，否则不写该属性。
- 二叉堆顺序：`cost` 升序 → `nodeId` 字典序 → `rank` 字典序；`rank` 为每段 `[toPlaceId, edgeId]` 扁平追加的字符串数组，比较函数按下标逐项字典序并在前缀相同时短者优先。
- 允许等成本、更小 `rank` 的路径在节点展开后再次入堆；弹出条目必须与当前 `dist` 和 `bestRank` 完全一致才展开；用 `expandedSignature` 防止同一 `(nodeId, cost, rank)` 重复展开；循环直到堆空（不因首次弹出目标提前终止），保证零成本边与平局完全确定。
- 记录每个节点的前驱边；成功回溯生成 `legs`（`from` 取边自身 `from`，按路径顺序），校验 legs 连续且总成本一致；失败时将去重后的障碍值按 `edgeId` 再按 `condition` 字典序升序返回（仅非空时附带 `obstacles` 字段）。

- [ ] **Step 5: 运行全部相关测试与类型检查**

Run: `npx vitest run src/core/condition-engine.test.ts src/core/condition-registry.test.ts src/core/game-context.test.ts src/plugins/map-system/conditions.test.ts src/plugins/map-system/navigation.test.ts src/plugins/map-system/compile.test.ts`
Expected: 全部通过，含真实 `conditionEngine.evaluate('traveler...')` / `player` 不串用测试、`game.time` 五字段注册测试与 10,000 次随机差分测试。

Run: `npm run typecheck`
Expected: 通过。

- [ ] **Step 6: 提交**

```bash
git add src/core/types.ts src/core/condition-engine.ts src/core/condition-engine.test.ts src/core/condition-registry.ts src/core/condition-registry.test.ts src/core/game-context.ts src/core/game-context.test.ts src/plugins/map-system/conditions.ts src/plugins/map-system/conditions.test.ts src/plugins/map-system/navigation.ts src/plugins/map-system/navigation.test.ts
git commit -m "feat(map): add scoped condition evaluation, deterministic planner, and navigation conditions"
```

---

### Task 3: Definition loaders, map_world definition, and new public map API

**Files:**
- Modify: `src/plugins/map-system/load.ts`
- Create: `src/plugins/map-system/validate.ts`
- Create: `src/plugins/map-system/api-types.ts`
- Create: `src/plugins/map-system/api.ts`
- Modify: `src/plugins/map-system/index.ts`
- Modify: `src/plugins/map-system/load.test.ts`
- Create: `src/plugins/map-system/api.test.ts`
- Create: `src/plugins/map-system/validate.test.ts`

**Consumes / Produces:**
- Consumes: Task 1 `compileMap` / `CompiledMap` / `MapDiagnostic`；Task 2 `planRoute` / `createNavigationRuntime` / `validateNavigationCondition` / `RouteQuery` / `RoutePlan`；`registerDefinitionLoader`、`getDefinition`、`errorReporter`、`conditionEngine`、`conditionRegistry`、`apiSystem`。
- Produces:
  - definition `'map_world'`：`CompiledMap`（`getMapWorld(): CompiledMap | null`）。
  - `src/plugins/map-system/api.ts`: `createMapApi(): MapApi`，提供 `planRoute(query)`, `getPlace(id)`, `getRegion(id)`, `getNode(id)`, `getNodeChildren(id)`, `getNodeAncestors(id)`, `resolvePlace(targetId)`, `listEdgesFrom(placeId)`。
  - `src/plugins/map-system/validate.ts`: `validateMapPremises(map: CompiledMap, registeredPremiseIds: ReadonlySet<string>): MapDiagnostic[]`。
  - `src/plugins/map-system/api-types.ts`: 供其他插件 `import type` 的 `MapApi` 与重导出的路由/目录类型。

**注意：** Task 3 保留旧 core 地图解析与旧 `map` API 方法作为过渡，避免在 test-mod 数据迁移前破坏现有消费者；`definition-registry` 的 loader 契约要求 `loadMapWorld` 只解析/校验并返回 `CompiledMap`，**不得**修改 `mod`（不写 `mod.locations`）；Task 4 才在 post-definition 阶段通过显式投影函数切换唯一目录。新 loader 必须忽略缺失的新目录且不产生诊断。

- [ ] **Step 1: 写失败测试**

`src/plugins/map-system/load.test.ts` 追加（保留原有 move 配置测试直到 Task 4 替换）：

```ts
import { afterEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { createEmptyMod } from '../../core/mod-parse/meta'
import { getMapWorld, loadMapWorld } from './load'

afterEach(() => errorReporter.clear())

describe('loadMapWorld', () => {
  it('经定义回调校验条件并只保留有效边', () => {
    const raw = {
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
      '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
      '/mods/demo/maps/edges/good.toml': '[[edges]]\nid = "ab"\nfrom = "a"\nto = "b"\ntime_cost = 2\n',
      '/mods/demo/maps/edges/bad.toml': '[[edges]]\nid = "bad"\nfrom = "a"\nto = "b"\ntime_cost = 2\ncondition = "location.id == \\"a\\""\n',
    }
    const map = loadMapWorld(raw, createEmptyMod(), 'demo')
    expect(map.catalog.getPlace('a')?.name).toBe('甲')
    expect(map.graph.edges().map(e => e.id)).toEqual(['ab'])
    const errors = errorReporter.getErrorsBySource('map-system')
    expect(errors.some(e => e.severity === 'error' && e.message.includes('condition'))).toBe(true)
  })

  it('未加载定义时 getMapWorld 返回 null', () => {
    expect(getMapWorld()).toBeNull()
  })
})
```

`src/plugins/map-system/validate.test.ts` 创建：

```ts
import { describe, expect, it } from 'vitest'
import { compileMap } from './compile'
import { validateMapPremises } from './validate'

describe('validateMapPremises', () => {
  it('报告未注册前提并忽略已注册前提', () => {
    const map = compileMap({
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
      '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "ab"',
        'from = "a"',
        'to = "b"',
        'time_cost = 1',
        'condition = "premise(HAS_PASS) && premise(MISSING_PASS)"',
      ].join('\n'),
    }, 'demo', {
      validateCondition: () => ({ ok: true }),
    }).map
    const issues = validateMapPremises(map, new Set(['has_pass']))
    expect(issues).toHaveLength(1)
    expect(issues[0].file).toBe('/mods/demo/maps/edges/e.toml')
    expect(issues[0].path).toBe('edges.ab.condition')
    expect(issues[0].message).toContain('MISSING_PASS')
  })
})
```

`src/plugins/map-system/api.test.ts` 创建：

```ts
import { describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { putDefinition } from '../../core/definition-registry'
import { bootTestPlugins } from '../../utils/test-helpers'
import { compileMap } from './compile'
import { validateNavigationCondition } from './conditions'

describe('map API', () => {
  it('通过 map_world 定义查询目录并规划路线', async () => {
    await bootTestPlugins('test-mod')
    const map = compileMap({
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\nparent = "r"\n',
      '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\ntags = ["goal"]\n',
      '/mods/demo/maps/regions/r.toml': '[[regions]]\nid = "r"\nname = "区域"\ndefault_entry = "a"\n',
      '/mods/demo/maps/edges/e.toml': '[[edges]]\nid = "ab"\nfrom = "a"\nto = "b"\ntime_cost = 4\n',
    }, 'demo', {
      validateCondition: (expr) => ({ ok: validateNavigationCondition(expr).ok }),
    }).map
    putDefinition('map_world', map)
    const plan = await apiSystem.call('map', 'planRoute', { actorId: 'player', from: 'a', target: 'b', atMinutes: 480 })
    expect(plan).toEqual({
      ok: true,
      destination: 'b',
      legs: [{ edgeId: 'ab', from: 'a', to: 'b', timeCost: 4 }],
      totalMinutes: 4,
    })
    expect(await apiSystem.call('map', 'getPlace', 'a')).toMatchObject({ id: 'a', name: '甲' })
    expect(await apiSystem.call('map', 'resolvePlace', 'r')).toMatchObject({ id: 'a' })
    expect((await apiSystem.call('map', 'listEdgesFrom', 'a')).map((e: any) => e.id)).toEqual(['ab'])
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/plugins/map-system/load.test.ts src/plugins/map-system/validate.test.ts src/plugins/map-system/api.test.ts`
Expected: 失败，`loadMapWorld` / `validateMapPremises` / `api.ts` 尚不存在或 `map.planRoute` 未注册。

- [ ] **Step 3: 实现 loader、条件注册校验与 API**

`load.ts` 追加：

```ts
export const MAP_WORLD_DEFINITION = 'map_world'

export function loadMapWorld(rawTomlMap: RawTomlMap, _mod: LoadedMod, modName: string): CompiledMap {
  const moveConfig = loadMoveConfig(rawTomlMap, modName)
  const result = compileMap(rawTomlMap, modName, {
    defaultEdgeTimeCost: moveConfig.edge_default_time_cost,
    validateCondition: (expression) => {
      const check = validateNavigationCondition(expression)
      return {
        ok: check.ok,
        message: check.ok ? undefined : (check.error ?? `未知条件字段：${check.unknown.join('、')}`),
        suggestion: '导航条件仅使用 traveler/origin/destination/game.time/player 字段',
      }
    },
  })
  for (const d of result.diagnostics) {
    errorReporter.report({
      source: 'map-system',
      severity: d.severity,
      file: d.file,
      message: `${d.path}: ${d.message}`,
      suggestion: d.suggestion,
    })
  }
  return result.map
}

export function getMapWorld(): CompiledMap | null {
  return getDefinition<CompiledMap>(MAP_WORLD_DEFINITION) ?? null
}
```

`validate.ts`：

```ts
export function validateMapPremises(map: CompiledMap, registeredPremiseIds: ReadonlySet<string>): MapDiagnostic[] {
  const issues: MapDiagnostic[] = []
  const check = (expression: string | undefined, file: string, path: string): void => {
    if (!expression) return
    for (const premiseId of inspectCondition(expression, { scopes: ['traveler', 'origin', 'destination'] }).premises) {
      if (registeredPremiseIds.has(premiseId.toLowerCase())) continue
      issues.push({
        severity: 'error',
        file,
        path,
        message: `条件引用了未注册前提 '${premiseId}'`,
        suggestion: `注册前提 '${premiseId}' 或修正条件中的前提名`,
      })
    }
  }
  for (const place of map.catalog.placeMap.values()) {
    check(place.accessCondition, place.file, `places.${place.id}.access_condition`)
  }
  for (const edge of map.graph.edges()) {
    check(edge.condition, edge.file, `edges.${edge.id}.condition`)
  }
  return issues
}
```

`api-types.ts` 与 `api.ts`：按 Consumes/Produces 中签名实现全部 8 个方法；`api.ts` 使用 `getMapWorld()`、`planRoute`、`createNavigationRuntime`；`MapApi` 中每个方法返回同步结果（`apiSystem.call` 会自动包装成 Promise）。

`index.ts` 在 `onLoad` 增加 `registerDefinitionLoader({ type: MAP_WORLD_DEFINITION, owner: 'map-system', load: loadMapWorld })`（与既有 `move_config` 并存）；在 `onEnable` 的 `ctx.api.register('map', { ... })` 对象中加入 `...createMapApi()`，并加 `game:plugins_loaded` 监听：取 `getMapWorld()` 与 `new Set(conditionEngine.getRegisteredPremiseIds())`，对 `validateMapPremises` 返回的诊断逐条 `errorReporter.report({ source:'map-system', ...d, message: `${d.path}: ${d.message}` })`。

- [ ] **Step 4: 运行测试与类型检查**

Run: `npx vitest run src/plugins/map-system/load.test.ts src/plugins/map-system/validate.test.ts src/plugins/map-system/api.test.ts src/plugins/map-system/compile.test.ts src/plugins/map-system/navigation.test.ts`
Expected: 全部通过；既有 `test-mod` 启动测试也不受新 loader 影响。

Run: `npm run typecheck`
Expected: 通过。

- [ ] **Step 5: 提交**

```bash
git add src/plugins/map-system/load.ts src/plugins/map-system/validate.ts src/plugins/map-system/api-types.ts src/plugins/map-system/api.ts src/plugins/map-system/index.ts src/plugins/map-system/load.test.ts src/plugins/map-system/api.test.ts src/plugins/map-system/validate.test.ts
git commit -m "feat(map): register map world loader and route planning API"
```

---

### Task 4: Cut over unique catalog, migrate test-mod, and adapt legacy consumers

**Files:**
- Modify: `src/plugins/map-system/index.ts`
- Create: `src/plugins/map-system/legacy-api.ts`
- Create: `src/plugins/map-system/projection.ts`
- Modify: `src/plugins/map-system/load.ts`
- Modify: `src/plugins/map-system/types.ts`
- Modify: `src/plugins/map-system/compile.ts`
- Modify: `src/plugins/map-system/validate.ts`
- Modify: `src/plugins/map-system/plugin.toml`
- Modify: `src/plugins/map-system/data/default/move.toml`
- Modify: `src/plugins/map-system/load.test.ts`
- Modify: `src/plugins/map-system/compile.test.ts`
- Modify: `src/plugins/map-system/validate.test.ts`
- Create: `src/plugins/map-system/runtime.test.ts`
- Modify: `src/core/types.ts`
- Modify: `src/core/mod-types.ts`
- Modify: `src/core/mod-parse/index.ts`
- Modify: `src/core/mod-parse/meta.ts`
- Delete: `src/core/mod-parse/maps.ts`
- Delete: `src/core/mod-parse/maps.test.ts`
- Modify: `src/core/mod-validate.ts`
- Modify: `src/core/mod-loader.ts`
- Modify: `src/core/boot.ts`
- Modify: `src/core/game-context.ts`
- Modify: `src/core/mod-validate.test.ts`
- Modify: `src/core/mod-loader.test.ts`
- Modify: `src/core/save-system.test.ts`
- Modify: `src/utils/test-helpers.ts`
- Delete: `mods/test-mod/maps/locations/map.toml`
- Delete: `mods/test-mod/maps/graph/test.toml`
- Create: `mods/test-mod/maps/places/test.toml`
- Create: `mods/test-mod/maps/regions/test.toml`
- Create: `mods/test-mod/maps/edges/test.toml`
- Modify（机械替换 `gameContext.setLocation(mod.locations.values().next().value as any)` 为 `setTestLocation()`，并补/改 `test-helpers` import）：
  - `src/core/settle-fidelity.test.ts`
  - `src/plugins/chain-flow.test.ts`
  - `src/plugins/counter-system/counter-system.test.ts`
  - `src/plugins/gain-rule-system/gain-rule-system.test.ts`
  - `src/plugins/h-core/body-part-catalog.test.ts`
  - `src/plugins/h-core/favorite.test.ts`
  - `src/plugins/h-core/persona-attributes.test.ts`
  - `src/plugins/h-mark.test.ts`
  - `src/plugins/hidden-sex-realtime.test.ts`
  - `src/plugins/orgasm-release.test.ts`
  - `src/plugins/premise-instruct.test.ts`
  - `src/plugins/instruction-apologize.test.ts`
  - `src/plugins/instruction-ask-target-rest.test.ts`
  - `src/plugins/instruction-birth-control-pills.test.ts`
  - `src/plugins/instruction-chat.test.ts`
  - `src/plugins/instruction-clomid.test.ts`
  - `src/plugins/instruction-follow.test.ts`
  - `src/plugins/instruction-foreplay-a.test.ts`
  - `src/plugins/instruction-foreplay-b.test.ts`
  - `src/plugins/instruction-foreplay-c.test.ts`
  - `src/plugins/instruction-foreplay-d.test.ts`
  - `src/plugins/instruction-insert-a.test.ts`
  - `src/plugins/instruction-insert-b.test.ts`
  - `src/plugins/instruction-insert-c.test.ts`
  - `src/plugins/instruction-item.test.ts`
  - `src/plugins/instruction-kiss-h.test.ts`
  - `src/plugins/instruction-listen-complaint.test.ts`
  - `src/plugins/instruction-philter.test.ts`
  - `src/plugins/instruction-rest.test.ts`
  - `src/plugins/instruction-sex-base-a.test.ts`
  - `src/plugins/instruction-sex-base-b.test.ts`
  - `src/plugins/instruction-sleeping-pills.test.ts`
  - `src/plugins/instruction-sm.test.ts`
  - `src/plugins/instruction-stroke.test.ts`
  - `src/plugins/instruction-touch-rest.test.ts`
  - `src/plugins/instruction-touch-trio.test.ts`
  - `src/plugins/instruction-wait-upon.test.ts`
- Modify（需专门适配，见 Steps）：
  - `src/plugins/condition-smoke.test.ts`
  - `src/plugins/h-time-stop/h-time-stop.test.ts`
  - `src/plugins/phase-6-integration.test.ts`

**Consumes / Produces:**
- Consumes: Task 1–3 的 `CompiledMap` / `MapCatalog` / `NavigationGraph` / `planRoute` / `createNavigationRuntime` / `createNavigationConditionContext` / `validateMapPremises`；`modLoader`、`entitySystem`、`bootEngine`、`apiSystem`、`gameContext`、`getDefinition`、`registerPostDefinitionValidator`。
- Produces:
  - 唯一地点目录：`CompiledMap.catalog.placeMap`；`LoadedMod.locations` 为同一 `Map` 的只读投影（`ReadonlyMap<string, LocationData>`），不再有 `mod.graph` / `mod.layouts`。`loadMapWorld` 保持纯函数不改 `mod`；新增 `projectLegacyLocations(mod, map)`（`projection.ts`），仅在 post-definition 校验器阶段调用：先把 `mod.locations` 指向 `map.catalog.placeMap`，再做引用校验；随后 `modLoader.applyDefinitionLoaders` 再执行 `syncLocationEntities(mod)`。
  - `move_config` 新 schema：`MoveConfig { edge_default_time_cost: number }`，默认 10；拒绝未知键（含 `parent_time_cost` / `child_time_cost`）与非法值。
  - 注册 post-definition validator：取值 `map_world` 后先调用 `projectLegacyLocations(mod, map)`，再校验并上报 `starting_location`、角色 `home_locations`、`ai_work_type.place`、`ai_entertainment_type.place` 引用。
  - `legacy-api.ts`：临时 `createLegacyMapApi()`，实现旧 `map` 方法（`getCurrentLocation`、`getReachable`、`findPath`、`getChildren`、`getAncestors`、`getLocation`、`hasTag`、`getMapLayout`、`moveTo`）；全部委托新目录/规划器，禁止读 `mod.graph` 或保留旧算法。
  - `compile.ts` 新增旧路径诊断：旧 `maps/locations/*.toml` 错误建议迁移到 `maps/places/`（区域改放 `maps/regions/`）；旧 `maps/graph/*.toml` 建议迁移到 `maps/edges/`；旧 `maps/layout/*.json` 建议迁移到 `maps/layout/*.toml`。

**test-mod 迁移后的完整数据：**

```toml
# mods/test-mod/maps/places/test.toml
[[places]]
id = "town_square"
name = "城镇广场"
type = "town"
tags = ["public"]
parent = "town_area"

[[places]]
id = "tavern"
name = "酒馆"
parent = "town_square"
type = "building"
tags = ["has_drink", "rest", "has_bedroom", "has_indoor"]

[[places]]
id = "detention_corridor"
name = "关押区走廊"
parent = "town_square"
type = "corridor"
tags = ["detention"]

[[places]]
id = "prison_cell_1"
name = "牢1"
parent = "detention_corridor"
type = "prison"
tags = ["prison", "detention"]

[[places]]
id = "prison_cell_2"
name = "牢2"
parent = "detention_corridor"
type = "prison"
tags = ["prison", "detention"]

[[places]]
id = "humiliation_room"
name = "调教室"
parent = "detention_corridor"
type = "room"
tags = ["humiliation_room", "detention"]
```

```toml
# mods/test-mod/maps/regions/test.toml
[[regions]]
id = "town_area"
name = "城镇"
default_entry = "town_square"
```

```toml
# mods/test-mod/maps/edges/test.toml
[[edges]]
id = "town_square_tavern"
from = "town_square"
to = "tavern"
time_cost = 5
bidirectional = true

[[edges]]
id = "town_square_detention"
from = "town_square"
to = "detention_corridor"
time_cost = 30
bidirectional = true

[[edges]]
id = "detention_prison_cell_1"
from = "detention_corridor"
to = "prison_cell_1"
time_cost = 5
bidirectional = true

[[edges]]
id = "detention_prison_cell_2"
from = "detention_corridor"
to = "prison_cell_2"
time_cost = 5
bidirectional = true

[[edges]]
id = "detention_humiliation_room"
from = "detention_corridor"
to = "humiliation_room"
time_cost = 5
bidirectional = true
```

- [ ] **Step 1: 写失败测试（运行时目录/投影 + 旧 API 委托 + 引用校验 + 旧路径报错）**

`src/plugins/map-system/runtime.test.ts` 创建：

```ts
import { describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { getDefinition } from '../../core/definition-registry'
import { modLoader } from '../../core/mod-loader'
import { apiSystem } from '../../core/api'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { entitySystem } from '../../core/entity-system'
import type { CompiledMap } from './model'

describe('map runtime integration', () => {
  it('test-mod 迁移后只有一个目录/图，区域解析与旧 API 共用同一图', async () => {
    await bootTestPlugins('test-mod')
    const world = getDefinition<CompiledMap>('map_world')!
    expect(world.catalog.placeMap.size).toBe(6)
    expect(world.catalog.getRegion('town_area')?.defaultEntry).toBe('town_square')
    expect(world.catalog.resolvePlace('town_area')?.id).toBe('town_square')
    expect(modLoader.getMod()!.locations).toBe(world.catalog.placeMap)
    expect(entitySystem.get('location', 'town_square')).not.toBeNull()

    const atMinutes = gameTimeToTotalMinutes(gameContext.getContext().time)
    const plan = await apiSystem.call('map', 'planRoute', {
      actorId: 'player',
      from: 'town_square',
      target: 'town_area',
      atMinutes,
    })
    expect(plan).toEqual({ ok: true, destination: 'town_square', legs: [], totalMinutes: 0 })

    const planToTavern = await apiSystem.call('map', 'planRoute', {
      actorId: 'player',
      from: 'town_square',
      target: 'tavern',
      atMinutes,
    })
    expect(planToTavern).toEqual({
      ok: true,
      destination: 'tavern',
      legs: [{ edgeId: 'town_square_tavern:forward', from: 'town_square', to: 'tavern', timeCost: 5 }],
      totalMinutes: 5,
    })
    const reachable = await apiSystem.call('map', 'getReachable', 'town_square')
    expect(reachable).toEqual(expect.arrayContaining([
      expect.objectContaining({ target: 'tavern', name: '酒馆', time_cost: 5 }),
      expect.objectContaining({ target: 'detention_corridor', name: '关押区走廊', time_cost: 30 }),
    ]))
    const path = await apiSystem.call('map', 'findPath', 'town_square', 'prison_cell_1')
    expect(path).toEqual({ path: ['town_square', 'detention_corridor', 'prison_cell_1'], total_minutes: 35 })
  })
})
```

`src/plugins/map-system/load.test.ts` 补充 move 配置与旧路径测试，`validate.test.ts` 补充地点引用测试，`compile.test.ts` 追加旧路径错误测试（真实断言节选）：

```ts
// load.test.ts
import { projectLegacyLocations } from './projection'

it('move.toml 新 schema 仅允许 edge_default_time_cost 且拒绝旧字段', () => {
  expect(loadMoveConfig({
    '/src/plugins/map-system/data/default/move.toml': '[move]\nedge_default_time_cost = 10\n',
    '/mods/x/definitions/move.toml': '[move]\nedge_default_time_cost = 25\n',
  }, 'x')).toEqual({ edge_default_time_cost: 25 })
  expect(() => loadMoveConfig({
    '/mods/x/definitions/move.toml': '[move]\nparent_time_cost = 20\n',
  }, 'x')).toThrow('parent_time_cost')
})

it('loadMapWorld 保持纯 loader；projectLegacyLocations 指向同一目录 Map', () => {
  const mod = createEmptyMod()
  const map = loadMapWorld({
    '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
  }, mod, 'demo')
  expect(mod.locations.size).toBe(0)
  projectLegacyLocations(mod, map)
  expect(mod.locations).toBe(map.catalog.placeMap)
})

// compile.test.ts
it('旧地图路径产生迁移错误且不加载', () => {
  const result = compileMap({
    '/mods/demo/maps/locations/map.toml': '[[locations]]\nid = "a"\nname = "甲"\n',
    '/mods/demo/maps/graph/g.toml': '[[edges]]\nfrom = "a"\nto = "a"\n',
    '/mods/demo/maps/layout/town.json': '{}',
  }, 'demo', { validateCondition: () => ({ ok: true }) })
  const errors = result.diagnostics.filter(d => d.severity === 'error')
  expect(errors.map(d => d.file)).toEqual([
    '/mods/demo/maps/graph/g.toml',
    '/mods/demo/maps/layout/town.json',
    '/mods/demo/maps/locations/map.toml',
  ])
  const byFile = new Map(errors.map(d => [d.file, d]))
  expect(byFile.get('/mods/demo/maps/locations/map.toml')?.suggestion).toContain('maps/places/')
  expect(byFile.get('/mods/demo/maps/locations/map.toml')?.suggestion).toContain('maps/regions/')
  expect(byFile.get('/mods/demo/maps/graph/g.toml')?.suggestion).toContain('maps/edges/')
  expect(byFile.get('/mods/demo/maps/layout/town.json')?.suggestion).toContain('maps/layout/*.toml')
  expect(result.map.catalog.placeMap.size).toBe(0)
})

// validate.test.ts
it('validateMapPlaceReferences 报告起始、家、工作与娱乐地点悬空引用', () => {
  const mod = createEmptyMod()
  mod.startingLocation = 'missing_start'
  mod.entities.set('character', new Map([['c1', { id: 'c1', behavior: { home_locations: { missing_home: 1 } } }]]))
  putDefinition('map_world', compileMap({
    '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
  }, 'demo', { validateCondition: () => ({ ok: true }) }).map)
  putDefinition('ai_work_type', { gate: { place: 'missing_work' } })
  putDefinition('ai_entertainment_type', { drink: { place: 'missing_drink' } })
  const issues = validateMapPlaceReferences(mod, 'demo')
  expect(issues.map(i => i.path)).toEqual(expect.arrayContaining([
    'meta.starting_location',
    'character.c1.behavior.home_locations.missing_home',
    'work_types.gate.place',
    'entertainment_types.drink.place',
  ]))
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/plugins/map-system/runtime.test.ts src/plugins/map-system/load.test.ts src/plugins/map-system/validate.test.ts src/plugins/map-system/compile.test.ts`
Expected: 失败：test-mod 仍是旧 schema，新 loader 尚未切换唯一目录，`legacy-api.ts` / `validateMapPlaceReferences` 尚不存在。

- [ ] **Step 3: 迁移 test-mod 数据并删除旧文件**

按“Files”中的三个新 TOML 写入；删除 `mods/test-mod/maps/locations/map.toml` 与 `mods/test-mod/maps/graph/test.toml`。确认 `meta.toml` 的 `starting_location = "town_square"` 指向 place。

- [ ] **Step 4: 切换核心与 map-system**

关键改动与代码：

```ts
// src/core/mod-types.ts（字段替换）
export interface LoadedMod {
  // 既有字段不变
  entities: Map<string, Map<string, EntityData>>
  /** 过渡只读投影：与 CompiledMap.catalog.placeMap 为同一 Map；下一子计划移除 */
  locations: ReadonlyMap<string, LocationData>
}

// src/core/mod-parse/meta.ts createEmptyMod()
locations: new Map(),
// 同时删除 graph: []、layouts: new Map()
```

`src/core/mod-parse/index.ts` 删除 `loadMaps` 与 `validateLocations` 调用和 import；`src/core/mod-validate.ts` 删除 `validateLocations` 函数；`src/core/types.ts` 删除 `Edge`、`MapLayoutClickZone`、`MapLayoutNode`、`MapLayoutEdge`、`MapLayout`，保留 `LocationData`；`src/core/mod-types.ts` 删除对应 import/export。

`src/core/mod-loader.ts`：

```ts
// 删除 layoutModules glob 与 loadMod 中加载 layout JSON 的循环
private registerEntities(mod: LoadedMod): void {
  const characters = mod.entities.get('character')
  if (!characters) return
  for (const [id, data] of characters) {
    entitySystem.register('character', id, JSON.parse(JSON.stringify(data)))
  }
}

private syncLocationEntities(mod: LoadedMod): void {
  for (const [id, data] of mod.locations) {
    if (entitySystem.get('location', id)) entitySystem.unregister('location', id)
    entitySystem.register('location', id, JSON.parse(JSON.stringify(data)))
  }
}

applyDefinitionLoaders(): void {
  const mod = getCurrentMod()
  if (!mod || !this.rawTomlMap) return
  runDefinitionLoaders(this.rawTomlMap, mod, this.loadedModName)
  runPostDefinitionValidators(mod, this.loadedModName)
  this.syncLocationEntities(mod)
}

resetWorld(): void {
  entitySystem.clear()
  const mod = getCurrentMod()
  if (mod) {
    this.registerEntities(mod)
    this.syncLocationEntities(mod)
  }
}
```

`syncLocationEntities` 只替换 `mod.locations` 中出现的 ID，保留测试通过 `beforePlugins` 预注册的额外地点实体。

`src/core/boot.ts`：把初始地点解析移到定义加载器之后（保留玩家设置与 `beforePlugins` 顺序）：

```ts
const applyInitialLocation = (): void => {
  if (options.locationId === null) return
  const startLoc = options.locationId
    ? entitySystem.get('location', options.locationId)
    : entitySystem.get('location', mod.startingLocation ?? '')
      ?? entitySystem.getAll('location')[0]
      ?? null
  if (startLoc) gameContext.setLocation(startLoc as any)
}

await pluginManager.loadPlugins(discovery.enginePlugins, await loadModPlugins(modName), {
  afterLoad: async () => {
    modLoader.applyDefinitionLoaders()
    applyInitialLocation()
  },
})
```

`src/plugins/map-system/load.ts`：
- `MoveConfig` 改为 `{ edge_default_time_cost: number }`，`DEFAULT_MOVE_CONFIG = { edge_default_time_cost: 10 }`；
- `loadMoveConfig` 合并后校验只允许 `edge_default_time_cost` 键，值必须是非负整数，否则抛出含 `move.toml`、字段名、原因、修复建议的 `Error`；
- `loadMapWorld(rawTomlMap, _mod, modName)` 保持纯 loader：只返回 `CompiledMap` 并上报诊断，不读写 `mod.locations` 或其他 `mod` 字段。

`src/plugins/map-system/projection.ts` 创建明确命名的 post-definition 投影函数：

```ts
import type { LoadedMod } from '../../core/mod-types'
import type { LocationData } from '../../core/types'
import type { CompiledMap } from './model'

/** 过渡投影：只由 map-system 的 post-definition validator 调用；下一子计划移除。 */
export function projectLegacyLocations(mod: LoadedMod, map: CompiledMap): void {
  mod.locations = map.catalog.placeMap as unknown as ReadonlyMap<string, LocationData>
}
```

`src/plugins/map-system/compile.ts` 在读取新目录前先按排序扫描旧路径，产生 error 诊断并跳过旧文件：`maps/locations/*.toml` 给建议“迁移到 `maps/places/`（区域放 `maps/regions/`）”，`maps/graph/*.toml` 给建议“迁移到 `maps/edges/`”，`maps/layout/*.json` 给建议“迁移到 `maps/layout/*.toml`”（三类建议分别准确，不共用一条）。

`validate.ts` 增加 `validateMapPlaceReferences(mod: LoadedMod, modName: string): MapDiagnostic[]`：若 `map_world` 不存在或 `catalog.placeMap.size === 0` 直接返回 `[]`（武侠地图尚未迁移），否则检查 `starting_location`、角色 `behavior.home_locations`、`getDefinition('ai_work_type')` 的 `place`、`getDefinition('ai_entertainment_type')` 的 `place`，每项缺失给出对应文件与固定路径（`meta.starting_location`、`character.<charId>.behavior.home_locations.<placeId>`、`work_types.<workId>.place`、`entertainment_types.<entId>.place`）及建议；`index.ts` 在 `onLoad` 注册 `registerPostDefinitionValidator({ owner: 'map-system', run: (mod, modName) => { const map = getMapWorld(); if (!map) return; projectLegacyLocations(mod, map); const issues = validateMapPlaceReferences(mod, modName); for (const d of issues) errorReporter.report({ source: 'map-system', severity: d.severity, file: d.file, message: `${d.path}: ${d.message}`, suggestion: d.suggestion }) } })`。`modLoader.applyDefinitionLoaders` 保持 `runDefinitionLoaders → runPostDefinitionValidators → syncLocationEntities` 顺序，因此投影先于引用校验，引用校验先于地点实体同步。

`src/plugins/map-system/legacy-api.ts` 实现临时门面（核心节选）：

```ts
interface ReachableLocation {
  target: string
  name: string
  time_cost: number
  via: 'graph'
}

export function createLegacyMapApi(): Record<string, Function> {
  const requireWorld = (): CompiledMap => {
    const world = getMapWorld()
    if (!world) throw new Error('map-system 未加载 map_world 定义')
    return world
  }

  const getReachable = (locationId?: string): ReachableLocation[] => {
    const world = getMapWorld()
    if (!world) return []
    const fromId = locationId ?? gameContext.getContext().location?.id
    if (!fromId) return []
    const from = world.catalog.getPlace(fromId)
    if (!from) return []
    const runtime = createNavigationRuntime()
    const base = runtime.getBaseContext()
    const atMinutes = gameTimeToTotalMinutes(base.time)
    const traveler = runtime.getTraveler(base.player?.id ?? '')
    const byTarget = new Map<string, { edgeId: string; item: ReachableLocation }>()
    for (const edge of world.graph.outgoing(fromId)) {
      const to = world.catalog.getPlace(edge.to)
      if (!to) continue
      const ctx = createNavigationConditionContext({ base, traveler, origin: from, destination: to, atMinutes })
      if (edge.condition && !runtime.evaluateCondition(edge.condition, ctx)) continue
      if (to.accessCondition && !runtime.evaluateCondition(to.accessCondition, ctx)) continue
      const prev = byTarget.get(to.id)
      if (!prev || edge.timeCost < prev.item.time_cost) {
        byTarget.set(to.id, {
          edgeId: edge.id,
          item: { target: to.id, name: to.name, time_cost: edge.timeCost, via: 'graph' },
        })
      }
    }
    return [...byTarget.values()].map(v => v.item)
  }

  const findPath = (fromId: string, toId: string): { path: string[]; total_minutes: number } | null => {
    const world = getMapWorld()
    if (!world) return null
    const base = gameContext.getContext()
    const plan = planRoute(world, {
      actorId: base.player?.id ?? '',
      from: fromId,
      target: toId,
      atMinutes: gameTimeToTotalMinutes(base.time),
    }, createNavigationRuntime())
    if (!plan.ok) return null
    return { path: [fromId, ...plan.legs.map(l => l.to)], total_minutes: plan.totalMinutes }
  }

  return {
    getCurrentLocation: () => gameContext.getContext().location,
    getReachable,
    findPath,
    getChildren: (locationId: string) => requireWorld().catalog.childrenOf(locationId).map(toLegacyLocationView),
    getAncestors: (locationId: string) => requireWorld().catalog.ancestorsOf(locationId).map(toLegacyLocationView),
    getLocation: (locationId: string) => {
      const place = getMapWorld()?.catalog.getPlace(locationId)
      return place ? toLegacyLocationView(place) : null
    },
    hasTag: (locationId: string, tag: string) => getMapWorld()?.catalog.getPlace(locationId)?.tags.includes(tag) ?? false,
    getMapLayout: (locationId?: string) => getLegacyLayout(locationId),
    moveTo: legacyMoveTo,
  }
}
```

- `legacyMoveTo` 保留原时停集成、叙事与 `current_location` 同步；可达性改用 `planRoute` 且要求 `plan.ok && plan.legs.length === 1`，耗时取 `plan.legs[0].timeCost`，否则抛 `moveTo 失败：...`。
- `getLegacyLayout` 从 `world.layouts` 按当前地点及其祖先查找布局 id，将新的 `MapLayoutDef` 转为旧 `MapLayout` 视图（`nodes[].id = place`、`edges` 的 `from/to` 从 `world.graph.getEdge(link.edge)` 取、`subMaps: {}`），不产生任何拓扑。
- `toLegacyLocationView` 对 `place` 返回 `LocationData` 字段复制，对 `region` 返回 `{ id, name, parent, type: region.type ?? 'region', tags: region.tags }`；旧 API 只投影现成目录数据，不读 `mod.locations`、`mod.graph` 或 `mod.layouts`。
- `src/plugins/map-system/index.ts` 删除旧 `getReachable` / `findPath` / `getMapLayout` 本地实现；`onEnable` 注册 `{ ...createMapApi(), ...createLegacyMapApi() }`；`move` 命令的文本地图分支与 `src/plugins/map-system/plugin.toml` 描述同步更新。

- [ ] **Step 5: 适配既有测试（精确清单）**

1. `src/utils/test-helpers.ts` 增加并使用：

```ts
import type { LocationData } from '../core/types'

export const TEST_LOCATION: LocationData = {
  id: 'town_square',
  name: '城镇广场',
  parent: 'town_area',
  type: 'town',
  tags: ['public'],
}

export function setTestLocation(location: LocationData = TEST_LOCATION): void {
  gameContext.setLocation({ ...location, tags: [...(location.tags ?? [])] })
}
```

2. 将 Files 中“机械替换”列出的 37 个测试文件里的 `gameContext.setLocation(mod.locations.values().next().value as any)` 改为 `gameContext.setLocation(TEST_LOCATION)` 或 `setTestLocation()`（已在 import 列表的文件追加 `setTestLocation`；未 import 的文件追加 import）。
3. `src/plugins/h-time-stop/h-time-stop.test.ts`：在首次 `modLoader.applyDefinitionLoaders()` 之前调用 `onLoad as mapOnLoad`（从 `../map-system/index` 导入），保证 `mapOnEnable` 使用已加载的 `map_world`；初始位置用 `setTestLocation()`。保留 `entitySystem.get('location', ...)` 断言，改由 `syncLocationEntities` 注册。
4. `src/plugins/condition-smoke.test.ts`：从 `../core/definition-registry` 导入 `getDefinition`、从 `./map-system/model` 导入 `type CompiledMap`；将 `for (const e of mod.graph ?? [])` 替换为：
   ```ts
   const map = getDefinition<CompiledMap>('map_world')
   for (const e of map?.graph.edges() ?? []) {
     if (e.condition) evalCond(e.condition, `地图边 ${e.id}`, bad)
   }
   ```
5. `src/plugins/phase-6-integration.test.ts`：该文件 mock map-system 不加载真实定义；在 `beforeEach` 的 `modLoader.loadMod('test-mod')` 后显式注册 `town_square` 与 `tavern` 两个 `'location'` 实体（字段与旧数据一致：`town_square` parent `town_area` tags `["public"]`；`tavern` parent `town_square` tags `["has_drink","rest","has_bedroom","has_indoor"]`），保持 mock `getReachable` 的 `via: 'child'` 断言不变。
6. `src/core/mod-loader.test.ts`：删除 `parses locations correctly` 旧地图断言（新 schema 测试已在 `compile.test.ts` / `runtime.test.ts`）；在 `resetWorld` 等依赖地点实体的用例中于 `loader.loadMod` 前调用 `mapOnLoad({} as any)`，让 `loadMod` 自动跑定义加载器并 `syncLocationEntities`。
7. `src/core/save-system.test.ts`：`beforeEach` 在 `modLoader.loadMod('test-mod')` 前调用 `mapOnLoad({} as any)`，使 `restoreFromSave` 重新注册地点时能从 `mod.locations` 投影读取 test-mod 地点。
8. `src/core/mod-validate.test.ts`：在 `parseModData` 后调用纯 `loadMapWorld(buildRawMap(modName), mod, modName)`，用 `putDefinition('map_world', map)` 注册定义并调用 `projectLegacyLocations(mod, map)`（与 post-definition 阶段顺序一致，但测试内显式执行），再调用 `validateMapPlaceReferences(mod, modName)`；断言 `errorReporter` 中无 map-system error 且地点引用 issue 为空，保证 `npm run validate` 覆盖地图数据。
9. `src/core/game-context.ts` 中 `moveTo` 的报错建议文本把 `maps/locations/` / `exit.target` 改为 `maps/places/` 与 `planRoute` / 旧 `getReachable` 说明。

- [ ] **Step 6: 运行相关测试与类型检查**

Run: `npx vitest run src/plugins/map-system/runtime.test.ts src/plugins/map-system/load.test.ts src/plugins/map-system/validate.test.ts src/plugins/map-system/compile.test.ts src/plugins/map-system/api.test.ts src/core/mod-loader.test.ts src/core/save-system.test.ts src/core/mod-validate.test.ts src/plugins/condition-smoke.test.ts src/plugins/phase-6-integration.test.ts src/plugins/h-time-stop/h-time-stop.test.ts`
Expected: 全部通过。

Run: `npx vitest run src/plugins/instruction-chat.test.ts src/plugins/instruction-foreplay-a.test.ts src/plugins/instruction-wait-upon.test.ts src/core/settle-fidelity.test.ts src/plugins/h-core/favorite.test.ts src/plugins/orgasm-release.test.ts`
Expected: 全部通过（覆盖机械迁移的抽样文件；其余同清单文件在最终全量测试覆盖）。

Run: `npm run typecheck`
Expected: 通过。

Run: `npm run validate`
Expected: 通过，所有模组 0 error。

- [ ] **Step 7: 提交**

```bash
git add src/plugins/map-system src/core/types.ts src/core/mod-types.ts src/core/mod-parse src/core/mod-validate.ts src/core/mod-loader.ts src/core/boot.ts src/core/game-context.ts src/core/mod-validate.test.ts src/core/mod-loader.test.ts src/core/save-system.test.ts src/utils/test-helpers.ts mods/test-mod/maps
git add src/core/settle-fidelity.test.ts src/plugins/chain-flow.test.ts src/plugins/counter-system/counter-system.test.ts src/plugins/gain-rule-system/gain-rule-system.test.ts src/plugins/h-core/body-part-catalog.test.ts src/plugins/h-core/favorite.test.ts src/plugins/h-core/persona-attributes.test.ts src/plugins/h-mark.test.ts src/plugins/hidden-sex-realtime.test.ts src/plugins/orgasm-release.test.ts src/plugins/premise-instruct.test.ts src/plugins/instruction-*.test.ts src/plugins/condition-smoke.test.ts src/plugins/h-time-stop/h-time-stop.test.ts src/plugins/phase-6-integration.test.ts
git commit -m "refactor(map): migrate test-mod and cut over to unique location catalog"
```

---

### Task 5: Authoritative docs, ADR, and content validation guard

**Files:**
- Create: `src/plugins/map-system/content-validation.test.ts`
- Create: `docs/adr/0050-location-graph-navigation.md`
- Modify: `docs/adr/README.md`
- Modify: `docs/map-system.md`
- Modify: `docs/plugin-author-guide.md`
- Modify: `docs/mod-file-guide.md`
- Modify: `docs/mod-author-guide.md`
- Modify: `docs/ownership.md`
- Modify: `docs/developer-handbook.md`
- Modify: `CONTEXT.md`

**Consumes / Produces:**
- Consumes: Task 1–4 的 `compileMap`、`validateNavigationCondition`、test-mod 新数据、公开 `map` API 方法名。
- Produces: 更新的权威文档与 ADR；`content-validation.test.ts` 作为所有模组地图 TOML 的回归校验。

- [ ] **Step 1: 写内容校验测试并运行**

`src/plugins/map-system/content-validation.test.ts` 创建：

```ts
import { describe, expect, it } from 'vitest'
import { compileMap } from './compile'
import { validateNavigationCondition } from './conditions'

const tomlFiles = import.meta.glob('/mods/**/maps/**/*.toml', {
  import: 'default',
  eager: true,
}) as Record<string, string>

function filesByMod(): Map<string, Record<string, string>> {
  const byMod = new Map<string, Record<string, string>>()
  for (const path of Object.keys(tomlFiles).sort()) {
    const modName = /^\/mods\/([^/]+)\//.exec(path)?.[1]
    if (!modName) continue
    if (!byMod.has(modName)) byMod.set(modName, {})
    byMod.get(modName)![path] = tomlFiles[path]
  }
  return byMod
}

describe('mod map content validation', () => {
  it('所有模组的地图数据加载无 error 诊断', () => {
    const byMod = filesByMod()
    expect(byMod.has('test-mod')).toBe(true)
    for (const [modName, files] of byMod) {
      const result = compileMap(files, modName, {
        validateCondition: (expr) => {
          const check = validateNavigationCondition(expr)
          return { ok: check.ok, message: check.error, suggestion: '使用 traveler/origin/destination/game.time/player 条件字段' }
        },
      })
      expect(result.diagnostics.filter(d => d.severity === 'error'), `${modName} 地图存在加载 error`).toEqual([])
      expect(result.map.catalog.placeMap.size, `${modName} 至少包含一个 place`).toBeGreaterThan(0)
    }
  })

  it('test-mod 保留六个地点、城镇区域与双向通道', () => {
    const result = compileMap(filesByMod().get('test-mod')!, 'test-mod', {
      validateCondition: (expr) => ({ ok: validateNavigationCondition(expr).ok }),
    })
    expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([])
    expect([...result.map.catalog.placeMap.keys()].sort()).toEqual([
      'detention_corridor',
      'humiliation_room',
      'prison_cell_1',
      'prison_cell_2',
      'tavern',
      'town_square',
    ])
    expect(result.map.catalog.getRegion('town_area')?.defaultEntry).toBe('town_square')
    expect(result.map.graph.getEdge('town_square_tavern:reverse')).toMatchObject({
      from: 'tavern',
      to: 'town_square',
      timeCost: 5,
    })
  })
})
```

Run: `npx vitest run src/plugins/map-system/content-validation.test.ts`
Expected: 通过（若失败，先修复 Task 4 的 test-mod 数据，不改测试裁决）。

- [ ] **Step 2: 写 ADR 与更新索引**

`docs/adr/0050-location-graph-navigation.md` 记录：状态 `accepted`、日期 2026-12-26、决策（place/region/edge 分离；region 允许 `type`/`tags` 与任意 place/region parent；edge `blocked_message`；parent 只包含；显式边与双向展开 ID；`region.default_entry` 解析；单一编译目录/图归 `map-system` via definition registry，definition loader 不修改 `mod`、只读投影由 post-definition `projectLegacyLocations` 完成；确定性 Dijkstra 与平局规则；导航条件作用域通过 `GameContext.scopes` 扩展且内置根优先；obstacles 按 `edgeId+condition` 去重排序并带 `message`；布局 TOML 只做视觉引用；`game.time` 五字段；旧 core 地图解析移除；旧移动 API 仅临时门面、不保留永久兼容层）。`docs/adr/README.md` 追加 `0050` 行。

- [ ] **Step 3: 重写/同步权威文档**

`docs/map-system.md` 重写为当前实现的唯一权威手册，包含：
- 数据文件：`maps/places/*.toml`、`maps/regions/*.toml`、`maps/edges/*.toml`、`maps/layout/*.toml`、`definitions/move.toml` 完整字段表与最小示例；
- `place` / `region` / `edge` 语义、双向展开 ID 规则、`default_entry`、`access_condition`、`blocked_message` → obstacle `message`、条件作用域（`traveler` / `origin` / `destination` / `game.time` 五字段 / 显式 `player`；`GameContext.scopes` 通用根域与内置根优先）；
- 校验清单（重复 ID、字段类型/未知字段、条件字段、parent 缺失/成环、default_entry、边端点、非法成本、双向冲突、起始/家/工作地引用、布局引用、孤立地点 warning、旧路径错误）；
- `map` API 新方法表；`legacy-api.ts` 中的旧方法标注“临时门面，下一子计划移除”；
- `MapCatalog` / `NavigationGraph` 归属与 `mod.locations` post-definition `projectLegacyLocations` 临时只读投影说明；`obstacles` 按 `edgeId + condition` 去重后按 `edgeId`/`condition` 排序。

`docs/plugin-author-guide.md` 的 map API 段落改为新 API 方法表与 `RoutePlan` 返回结构（含失败 reason、按 `edgeId + condition` 去重并按 `edgeId`/`condition` 排序的 obstacles、`blocked_message` 对应的 `message` 与条件作用域）；旧方法标注临时。文档同时记录通用 `GameContext.scopes` 根域扩展（内置根优先）与 `game.time.minute/hour/day/month/year` 五字段，`docs/mod-file-guide.md` 第 15/16 节改为 `maps/places`、`maps/regions`（含可选 `type`/`tags`，`tags` 默认 `[]`，`parent` 可为 place 或 region）、`maps/edges`（含 `blocked_message` → `EdgeDef.blockedMessage`）、布局与 `move.toml` 字段表；`docs/mod-author-guide.md` 目录树与表格同步；`docs/ownership.md` 运行时状态表补充 `map_world`/`move_config` 由 `map-system` 通过 `definition-registry` 拥有且只读查询，`mod.locations` 由 post-definition 的 `projectLegacyLocations` 投影；`docs/developer-handbook.md` 插件表 map-system 描述与启动流程“地点”说明改为定义加载器与 post-definition 投影之后设置；`CONTEXT.md` 将 `Map navigation` 条目替换为 `Place`、`Region`、`Edge`、`Map navigation` 的当前术语，明确 parent 不产生通行、region 解析 default_entry、导航条件作用域与确定性 Dijkstra。

- [ ] **Step 4: 文档引用核对与回归**

Run: `rg -n "maps/locations|maps/graph|parent_time_cost|child_time_cost" docs/map-system.md docs/mod-file-guide.md docs/mod-author-guide.md docs/plugin-author-guide.md`
Expected: 仅允许出现在“已移除/迁移”说明句中，不得出现在字段表或示例里。

Run: `npx vitest run src/plugins/map-system/content-validation.test.ts`
Expected: 通过。

- [ ] **Step 5: 提交**

```bash
git add src/plugins/map-system/content-validation.test.ts docs/adr/0050-location-graph-navigation.md docs/adr/README.md docs/map-system.md docs/plugin-author-guide.md docs/mod-file-guide.md docs/mod-author-guide.md docs/ownership.md docs/developer-handbook.md CONTEXT.md
git commit -m "docs(map): document location graph schema, navigation, and ADR"
```

---

## Final Verification

在 Task 5 之后运行以下命令，全部通过后再合并：

```bash
npm run typecheck
npx vitest run src/plugins/map-system src/core/condition-engine.test.ts src/core/condition-registry.test.ts src/core/game-context.test.ts src/core/mod-loader.test.ts src/core/save-system.test.ts src/core/mod-validate.test.ts
npx vitest run src/plugins/condition-smoke.test.ts src/plugins/phase-6-integration.test.ts src/plugins/h-time-stop/h-time-stop.test.ts src/plugins/instruction-chat.test.ts src/core/settle-fidelity.test.ts
npm run check:boundaries
npm run check:api
npm run validate
```

Expected：
- `npm run typecheck` 无错误；
- 两组 `npx vitest run` 全部通过（覆盖 `map-system` 全部新测试、核心条件/时间/加载/存读档/校验测试，以及受影响消费者抽样；合并前再运行完整 `npm test` 确认全量无回归）；
- `npm run check:boundaries` 输出 `[check-boundaries] 通过`；
- `npm run check:api` 输出 `[check-api-contract] 通过`；
- `npm run validate` 对所有模组 0 error。
