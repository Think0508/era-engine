# 抽象旅行与移动消费者迁移（子计划 2）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在子计划 1 的 `CompiledMap`、`map.planRoute()` 与地图目录之上实现抽象旅行状态、统一位置事件和显式 `startTravel` / `teleport` / `cancelTravel` / `movePlayer`，并把玩家、NPC、跟随、监禁、时停、任务、口上、随机事件、互动、情境感知和 UI bridge 全部迁移到唯一位置写入点；完成存读档恢复与一次性旧档迁移；最终删除子计划 1 的临时 legacy `map` API 与 `mod.locations` 投影。

**Architecture:** `map-system` 独占 `character.current_location` 与 `character.travel` 的写入，所有位置变化先提交一致状态，再通过内部 outbox 依次派发 `character:changed`、`map:departed` / `map:arrived`。旅行记录只含 `id` / `origin` / `destination` / `route(edgeId[])` / `startedAt` / `arriveAt`，不保存 `legIndex` 或中间节点。地图条件、目录与寻路只复用子计划 1；不在本计划重写图算法，不改 NPC 日程、社交目标或长期规划。旧 `location:enter` / `location:leave` / `npc:arrived` 事件与旧 API 只作为迁移前状态存在，在对应 Task 中按消费者整批切换，Task 6 做最终清理与文档收口。

**Tech Stack:** TypeScript、Vitest、Pinia/Vue UI bridge、TOML 定义、`eventBus`、`entitySystem`、`definition-registry`、`errorReporter`。

**Spec:** `docs/superpowers/specs/2026-12-26-map-location-navigation-design.md`  
**Predecessor:** `docs/superpowers/plans/2026-12-26-location-graph-navigation.md`

## Global Constraints

- 只实现子计划 2：抽象旅行、显式 `travel` / `teleport` / `cancel`、玩家与 NPC 移动收口、存读档恢复、消费者迁移、旧 API 与投影删除、同步文档。不重做地图 schema、校验器或 Dijkstra；不实现边内坐标、途中拦截、中间节点事件；不重做 NPC 日程/社交决策。
- 运行时只有一个位置事实来源：`character.current_location: string | null` 与 `character.travel` 归 `map-system` 所有；`gameContext.location` 只是派生只读视图，非 `map-system` 插件只能通过 `map` 公共 API 写入位置。
- 旅行中 `current_location === null`，`travel` 记录严格为 `{ id, origin, destination, route, startedAt, arriveAt }`，其中 `route` 是出发时固化的 `edgeId` 数组；不保存边内进度，也不在中间节点写位置或触发到达。
- 所有物理移动先经 `map.planRoute({ actorId, from, target, atMinutes })`；`region` 目标由导航解析到 `default_entry`。`teleport` 只接受合法 `place`（拒绝 `region`）且必须提供非空 `reason`，可绕过通行条件。
- 统一事件只有 `map:departed` 与 `map:arrived`，载荷固定为 `{ actorId, from, to, method, reason, route?, occurredAt }`。`method` 取值 `'travel' | 'teleport' | 'cancel'`。`map:departed` 只在进入抽象旅行时发出；`map:arrived` 在旅行完成、取消返回起点、传送完成时发出。`reserved` 的 `reason`：旅行到达固定 `'eta'`，取消保留调用方原因，传送必须使用调用方提供的语义原因。
- 写入顺序不可交换：提交一致的 `current_location` / `travel` 状态 → `character:changed` → `map:departed` 或 `map:arrived`。事件 handler 必须观察到提交后的最终状态；同一次状态提交只发出一个 `character:changed`。
- 所有 `map:*` 事件通过地图内部 outbox 派发。事件 handler 内再次调用 `map.teleport` / `map.startTravel` / `map.cancelTravel` 时必须只提交状态并把新事件入队，绝不递归发射同一种事件；禁止出现 `eventBus` 的 "same-tick 再入" 警告。
- 到达调度只由 `game:hour_changed`（priority `-1000`）与 `game:time_advanced`（priority `-1000`）驱动，且 `settleTravel()` 幂等。到达时间 ≤ 查询时刻即抵达；逾期结算不得晚于下一次整点/时间推进让角色继续出现在起点，`occurredAt` 使用计划 ETA `arriveAt` 而非结算时刻。
- 出发不占地；ETA 前不能在任何位置查询、同地点筛选、NPC 生成或互动中出现；到达前不执行中间节点的口上、随机事件、任务、到达与观察。
- NPC 移动只在决定出发时规划一次并固化；到达后由原 NPC AI 流程继续原决策。不得以 parent/children 推导通行，不得读取 legacy `mod.graph` / `mod.locations` 构建路线。
- 位置写入白名单只有 `src/plugins/map-system/travel.ts` 内部的提交函数；`movement.ts` / `player-move.ts` 只调用它们。允许的审计入口是 `map.startTravel`、`map.teleport`、`map.cancelTravel`、`map.placeActor`、`map.leaveWorld`、`map.movePlayer`（后两者内部只转调前四者）。生产代码不允许直接赋值 `current_location` 或 `travel`。
- 读档恢复在 `restoreFromSave` 的 `game:load` 之前完成：未过 ETA 保留旅行且不占地；已过 ETA 先提交抵达；非法路线/终点按“原起点 → 合法家地点 → 模组起始地点”修复并逐条报告角色、路线、原因。恢复阶段不发出 `map:*` / 口上 / 任务事件。
- 旧档中 `ai_behavior.type === 'move'` 且带 `move_path` 的未完成移动只做一次性安全取消：回到记录起点（`move_path[0]` 合法时优先），清除 `move_path` / `move_final_target`，重置为过期 wait 让新 AI 重新规划；不把旧节点序列猜成新边，不保留兼容层。
- 子计划 1 的临时 `map` legacy 方法（`getCurrentLocation` / `getReachable` / `findPath` / `getChildren` / `getAncestors` / `getLocation` / `hasTag` / `getMapLayout` / `moveTo`）与 `LoadedMod.locations` 投影在 Task 6 全部删除；其他插件不得引用 `map-system` 内部模块或共享可变状态，只走 `apiSystem` / `eventBus`。
- 不静默失败：导航失败、非法传送、恢复失败、被拒绝的玩家移动都必须返回结构化结果或通过 `errorReporter.report` 输出角色/目标/原因/修复建议；测试断言具体结果与事件副作用。
- 每个 Task 独立提交；提交前运行本 Task 指定的 `npx vitest run ...` 与 `npm run typecheck`，输出必须通过后再提交。

---

### Task 1: Abstract travel state machine, ordered event outbox, and explicit movement APIs

**Files:**
- Create: `src/plugins/map-system/travel-types.ts`
- Create: `src/plugins/map-system/travel.ts`
- Create: `src/plugins/map-system/travel.test.ts`
- Modify: `src/plugins/map-system/api-types.ts`
- Modify: `src/plugins/map-system/api.ts`
- Modify: `src/plugins/map-system/index.ts`
- Modify: `src/core/event-types.ts`
- Modify: `src/core/types.ts`

**Consumes / Produces:**
- Consumes: 子计划 1 的 `CompiledMap` / `MapCatalog` / `NavigationGraph` / `planRoute` / `createNavigationRuntime` / `getMapWorld` / `getPlace` / `getRegion` / `listEdgesFrom`；`gameContext`、`gameTimeToTotalMinutes`、`entitySystem`、`eventBus`、`errorReporter`、`registerResettable`。
- Produces:
  - `TravelState`、`MapPresence`、`MapMoveEvent`、`TravelRequest` / `TeleportRequest` / `CancelTravelRequest` / `PlaceActorRequest` / `LeaveWorldRequest`、`StartTravelResult` / `TeleportResult` / `CancelTravelResult` / `PlaceActorResult` / `LeaveWorldResult`、`MapLayoutView`（`travel-types.ts` 定义，`api-types.ts` 重导出）。
  - `travel.ts`：`startTravel`、`teleport`、`cancelTravel`、`settleTravel`、`placeActor`、`leaveWorld`、`getTravel`、`getPresence`、`resetTravelRuntime`，以及仅模块内部使用的 `restorePresenceState`（save recovery 用，不注册为公共 API）。
  - `map` API 新增同步/异步方法：`listPlaces(filter?: { tag?: string })`、`getLayoutForPlace(placeId)`、`startTravel`、`teleport`、`cancelTravel`、`settleTravel`、`getTravel`、`getPresence`、`placeActor`、`leaveWorld`。
  - `event-types.ts` 的 `GameEventMap` 增加 `'map:departed'` 与 `'map:arrived'`（payload 均为 `MapMoveEvent` 字段形状）。
  - `CharacterEntity` 增加 `current_location?: string | null` 与 `travel?: TravelState | null`（core 只写索引字段，不 import map-system 类型；字段类型由 map-system 的公共类型约束）。

**Interfaces（精确定义）：**

```ts
// src/plugins/map-system/travel-types.ts
export interface TravelState {
  id: string              // 运行时生成：travel:${actorId}:${startedAt}:${ordinal}
  origin: string
  destination: string
  route: string[]
  startedAt: number
  arriveAt: number
}

export type MovementMethod = 'travel' | 'teleport' | 'cancel'

export interface MapMoveEvent {
  actorId: string
  from: string | null
  to: string
  method: MovementMethod
  reason: string
  route?: string[]
  occurredAt: number
}

export type MapPresence =
  | { status: 'offline'; location: null; travel: null }
  | { status: 'traveling'; location: null; travel: TravelState }
  | { status: 'present'; location: string; travel: null }
  | { status: 'unplaced'; location: null; travel: null }

export interface TravelRequest {
  actorId: string
  target: string          // place 或 region；region 由导航解析到 default_entry
  atMinutes: number
  reason: string
}

export type TravelFailureReason =
  | 'actor_not_found' | 'offline' | 'already_traveling' | 'not_present'
  | 'invalid_time' | 'missing_reason' | 'map_not_loaded'
  | 'invalid_origin' | 'invalid_target' | 'no_route'

export type StartTravelResult =
  | { ok: true; travel: TravelState | null; arrived: boolean } // 已在目标地时为 null/no-op
  | { ok: false; reason: TravelFailureReason; plan?: Extract<RoutePlan, { ok: false }> }

export interface TeleportRequest {
  actorId: string
  target: string          // 必须是 place
  atMinutes: number
  reason: string
}

export type TeleportResult =
  | { ok: true; from: string | null; to: string; changed: boolean }
  | { ok: false; reason: 'actor_not_found' | 'offline' | 'invalid_time' | 'missing_reason' | 'invalid_target' | 'map_not_loaded' }

export interface CancelTravelRequest {
  actorId: string
  atMinutes: number
  reason: string
}

export type CancelTravelResult =
  | { ok: true; from: string; to: string }
  | { ok: false; reason: 'actor_not_found' | 'not_traveling' | 'invalid_time' | 'missing_reason' | 'invalid_origin' }

export interface PlaceActorRequest { actorId: string; target: string; reason: string }
export type PlaceActorResult =
  | { ok: true; placed: string }
  | { ok: false; reason: 'actor_not_found' | 'offline' | 'already_present' | 'already_traveling' | 'invalid_target' | 'map_not_loaded' }

export interface LeaveWorldRequest { actorId: string; reason: string }
export type LeaveWorldResult =
  | { ok: true; hadPlace: boolean }
  | { ok: false; reason: 'actor_not_found' }

export interface MapLayoutViewNode {
  place: string
  name: string
  x: number
  y: number
  w: number
  h: number
  zoom?: readonly [number, number]
}

export interface MapLayoutViewLink {
  edgeId: string
  from: string
  to: string
  points: readonly { x: number; y: number }[]
  zoom?: readonly [number, number]
}

export interface MapLayoutView {
  id: string
  background?: string
  zoomLevels: number
  nodes: MapLayoutViewNode[]
  links: MapLayoutViewLink[]
}
```

- `startTravel` 的行为固定为：校验 actor 存在且非 offline、未在旅行、`atMinutes` 为非负整数、`reason` 非空、当前存在合法 `place`；`target` 经 `catalog.resolvePlace`；调用子计划 1 的 `planRoute`。`plan.destination === origin` 返回 `{ ok: true, travel: null, arrived: true }` 且无事件。其余成功结果固化 `route = plan.legs.map(l => l.edgeId)`，提交 `current_location = null` 与 `travel`，先入队 `character:changed` 再入队 `map:departed`（`occurredAt = atMinutes`），派发完成后若 `travel.arriveAt <= Math.max(atMinutes, gameTimeToTotalMinutes(gameContext.getContext().time))` 立即调用 `settleTravel(currentNow)` 并返回 `arrived: true`（返回的 `travel` 是出发时快照，角色最终状态为已抵达；该规则同时覆盖零耗时边与 NPC 追溯出发时间落在过去的追赶场景，不允许留下已过期旅行态）。
- `TravelState.id` 的生成与重置契约：`travel.ts` 维护模块级 `nextTravelOrdinal = new Map<string, number>()`；每次真正创建旅行（非 no-op）时执行 `const ordinal = (nextTravelOrdinal.get(actorId) ?? 0) + 1; nextTravelOrdinal.set(actorId, ordinal); const id = \`travel:${actorId}:${atMinutes}:${ordinal}\``。同一角色在一次运行时内单调递增，保证任意时刻活动旅行 id 唯一；不依赖随机数/时间戳；`resetTravelRuntime()` 清空 `outbox` / `draining` / `activeSettles` / `nextTravelOrdinal`，仅用于测试/新世界重置。读档恢复保留存档中的原 `id`，不重新编号；恢复后活动旅行仍占用该角色，禁止再次 `startTravel`，直到抵达或取消后才分配新序号。
- `settleTravel(atMinutes?)` 的 `atMinutes` 缺省读当前游戏总分钟数；按 `(arriveAt, actorId)` 排序处理所有 `travel.arriveAt <= atMinutes` 的角色。每个角色只提交 `current_location = destination`、`travel = null`，入队 `character:changed` 与 `map:arrived`（`method: 'travel'`, `reason: 'eta'`, `route`, `occurredAt: travel.arriveAt`）。重复调用不重复发事件。若运行时目录已不存在 `destination`，上报 `errorReporter` 并调用内部取消回起点（`method: 'cancel'`, `reason: 'destination_missing'`）。
- `teleport` 校验 `target` 为 `place`（对 `region` 返回 `invalid_target`）、`reason` 非空、actor 非 offline；若 actor 正在旅行，先清除 `travel`，并把 `from` 记为 `travel.origin`；若 `current_location === target` 且无旅行，返回 `changed: false` 且无事件。否则提交目标位置并清空旅行，入队 `character:changed` 与 `map:arrived`（`method: 'teleport'`, `reason`, `occurredAt: atMinutes`）。传送绕过条件，不检查边。
- `cancelTravel` 仅接受正在旅行的 actor；提交 `current_location = travel.origin`、`travel = null`，入队 `character:changed` 与 `map:arrived`（`from: travel.origin`, `to: travel.origin`, `method: 'cancel'`, `reason`, `occurredAt: atMinutes`）。无进行中旅行时返回 `{ ok: false, reason: 'not_traveling' }`，不修改状态。
- `placeActor` 只用于审计初始化/上线：拒绝 offline、已在场、正在旅行或非法目标；写入 `current_location = target`、`travel = null`；不发出 `map:*` 或 `character:changed`，调用方负责生命周期事件。`leaveWorld` 清除位置与旅行且不发事件；调用方在之后发出 `character:offline` / `character:changed`。
- `getPresence` 按 `sp_flag.offline` → `travel` → `current_location` → `unplaced` 派生；不读取 `gameContext.location`。
- `getLayoutForPlace(placeId)` 返回节点包含该 `place` 的布局只读派生视图（按布局 id 字典序取第一个，转换 `MapLayoutDef` + `graph.getEdge(link.edge)` 为 `MapLayoutView`），无布局返回 `null`；不改变拓扑。

- [ ] **Step 1: 写失败测试（状态、事件顺序、零成本、中间节点无事件、逾期结算、事件重入）**

在 `src/plugins/map-system/travel.test.ts` 写下列真实测试（节选即执行主体）：

```ts
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { entitySystem } from '../../core/entity-system'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { errorReporter } from '../../core/error-reporter'

const PLAYER = 'player'
const GIRL = 'test_girl'
const handlers: { event: string; fn: (p: any) => void }[] = []

function listen(event: string, fn: (p: any) => void): void {
  eventBus.on(event, fn as any)
  handlers.push({ event, fn })
}
function player(): any { return entitySystem.get('character', PLAYER) as any }
function nowMinutes(): number { return gameTimeToTotalMinutes(gameContext.getContext().time) }

beforeAll(async () => { await bootTestPlugins('test-mod') })

beforeEach(async () => {
  gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
  await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'town_square', atMinutes: nowMinutes(), reason: 'test_reset' })
  await apiSystem.call('map', 'teleport', { actorId: GIRL, target: 'town_square', atMinutes: nowMinutes(), reason: 'test_reset' })
  errorReporter.clear()
})

afterEach(() => {
  for (const { event, fn } of handlers.splice(0)) eventBus.off(event as any, fn as any)
})

describe('abstract travel', () => {
  it('出发不占地、ETA 前不出现、准点抵达，事件看到的都是提交后的状态', async () => {
    const at = nowMinutes()
    const seen: { type: string; event?: any; location: string | null; travel: any }[] = []
    listen('character:changed', (p) => {
      if (p.id === PLAYER) seen.push({ type: 'changed', location: player().current_location, travel: player().travel })
    })
    listen('map:departed', (p) => {
      if (p.actorId === PLAYER) seen.push({ type: 'departed', event: p, location: player().current_location, travel: player().travel })
    })
    listen('map:arrived', (p) => {
      if (p.actorId === PLAYER) seen.push({ type: 'arrived', event: p, location: player().current_location, travel: player().travel })
    })

    const started = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    expect(started.ok).toBe(true)
    expect(started.travel).toMatchObject({
      origin: 'town_square',
      destination: 'tavern',
      route: ['town_square_tavern:forward'],
      startedAt: at,
      arriveAt: at + 5,
    })
    expect(player().current_location).toBeNull()
    expect(player().travel).toEqual(started.travel)
    expect(seen.map(s => s.type)).toEqual(['changed', 'departed'])
    expect(seen[0]).toMatchObject({ location: null, travel: started.travel })
    expect(seen[1].event).toMatchObject({
      actorId: PLAYER, from: 'town_square', to: 'tavern', method: 'travel',
      reason: 'player_move', route: ['town_square_tavern:forward'], occurredAt: at,
    })

    await gameContext.advanceTime(4)
    expect(player().current_location).toBeNull()
    expect(seen.filter(s => s.type === 'arrived')).toHaveLength(0)

    await gameContext.advanceTime(1)
    expect(player().current_location).toBe('tavern')
    expect(player().travel).toBeNull()
    expect(seen.map(s => s.type)).toEqual(['changed', 'departed', 'changed', 'arrived'])
    expect(seen[3].event).toMatchObject({
      actorId: PLAYER, from: 'town_square', to: 'tavern', method: 'travel',
      reason: 'eta', route: ['town_square_tavern:forward'], occurredAt: at + 5,
    })
  })

  it('多段路线只有一个出发与一个到达，不在中间节点发事件或写位置', async () => {
    const at = nowMinutes()
    const arrivals: { event: any; location: string | null }[] = []
    listen('map:arrived', (p) => {
      if (p.actorId === PLAYER) arrivals.push({ event: p, location: player().current_location })
    })
    const started = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'prison_cell_2', atMinutes: at, reason: 'npc_ai',
    })
    expect(started.travel?.route).toEqual([
      'town_square_detention:forward',
      'detention_prison_cell_2:forward',
    ])
    await gameContext.advanceTime(30)
    expect(player().current_location).toBeNull()
    expect(arrivals).toHaveLength(0)
    expect(player().current_location).not.toBe('detention_corridor')
    await gameContext.advanceTime(5)
    expect(arrivals).toHaveLength(1)
    expect(arrivals[0]).toMatchObject({ location: 'prison_cell_2', event: { to: 'prison_cell_2' } })
  })

  it('跨整点推进时先按 ETA 抵达，再让整点监听者观察；不重复、不晚到', async () => {
    const at = nowMinutes()
    const arrivals: any[] = []
    listen('map:arrived', (p) => { if (p.actorId === PLAYER) arrivals.push(p) })
    listen('game:hour_changed', () => {
      if (arrivals.length === 0) expect(player().current_location).toBeNull()
    })
    await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    let observedAtHour: string | null = null
    listen('game:hour_changed', () => {
      if (observedAtHour === null) observedAtHour = player().current_location
    })
    await gameContext.advanceTime(120)
    expect(observedAtHour).toBe('tavern')
    expect(arrivals).toHaveLength(1)
    expect(arrivals[0].occurredAt).toBe(at + 5)
  })

  it('事件内重入传送只入队，不丢失、不触发同事件再入警告', async () => {
    const arrivals: string[] = []
    listen('map:arrived', (p) => { if (p.actorId === PLAYER || p.actorId === GIRL) arrivals.push(p.actorId) })
    listen('map:arrived', async (p) => {
      if (p.actorId === PLAYER) {
        await apiSystem.call('map', 'teleport', {
          actorId: GIRL, target: 'tavern', atMinutes: p.occurredAt, reason: 'follow_test',
        })
      }
    })
    const started = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: nowMinutes(), reason: 'player_move',
    })
    expect(started.ok).toBe(true)
    await gameContext.advanceTime(5)
    expect(arrivals).toEqual([PLAYER, GIRL])
    expect(errorReporter.getErrors().some(e => String(e.message).includes('再次触发'))).toBe(false)
  })

  it('追溯出发且 ETA 已到：startTravel 立即回到一致状态并返回 arrived，事件 occurredAt 为 ETA', async () => {
    const current = nowMinutes()
    const startedAt = current - 10
    const arrivals: any[] = []
    listen('map:arrived', (p) => { if (p.actorId === PLAYER) arrivals.push(p) })
    const started = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: startedAt, reason: 'npc_ai',
    })
    expect(started).toMatchObject({ ok: true, arrived: true })
    expect(started.travel).toMatchObject({ startedAt, route: ['town_square_tavern:forward'] })
    expect(player().travel).toBeNull()
    expect(player().current_location).toBe('tavern')
    expect(arrivals).toHaveLength(1)
    expect(arrivals[0]).toMatchObject({ actorId: PLAYER, to: 'tavern', occurredAt: startedAt + 5 })
  })

  it('同一角色同一时刻连续两次旅行生成不同 id；目标解析为当前地时返回 no-op 且不创建旅行', async () => {
    const at = nowMinutes()
    const first = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    expect(first.ok).toBe(true)
    expect(first.travel?.id).toMatch(/^travel:player:480:\d+$/)
    await apiSystem.call('map', 'cancelTravel', { actorId: PLAYER, atMinutes: at, reason: 'test' })
    const second = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move',
    })
    expect(second.ok).toBe(true)
    expect(second.travel?.id).not.toBe(first.travel?.id)

    await apiSystem.call('map', 'cancelTravel', { actorId: PLAYER, atMinutes: at, reason: 'test' })
    const seen: any[] = []
    listen('map:departed', (p) => { if (p.actorId === PLAYER) seen.push(p) })
    const noop = await apiSystem.call('map', 'startTravel', {
      actorId: PLAYER, target: 'town_area', atMinutes: at, reason: 'player_move',
    })
    expect(noop).toEqual({ ok: true, travel: null, arrived: true })
    expect(player().current_location).toBe('town_square')
    expect(player().travel).toBeNull()
    expect(seen).toHaveLength(0)
  })

  it('取消返回起点；传送清空旅行并拒绝 region；离线/重复旅行不改变状态', async () => {
    const at = nowMinutes()
    await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: at, reason: 'player_move' })
    const cancelled = await apiSystem.call('map', 'cancelTravel', { actorId: PLAYER, atMinutes: at + 1, reason: 'follow' })
    expect(cancelled).toEqual({ ok: true, from: 'town_square', to: 'town_square' })
    expect(player().current_location).toBe('town_square')
    expect(player().travel).toBeNull()

    const region = await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'town_area', atMinutes: at + 1, reason: 'story' })
    expect(region).toMatchObject({ ok: false, reason: 'invalid_target' })
    const noReason = await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'tavern', atMinutes: at + 1, reason: ' ' })
    expect(noReason).toMatchObject({ ok: false, reason: 'missing_reason' })

    await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: at + 1, reason: 'player_move' })
    const dup = await apiSystem.call('map', 'startTravel', { actorId: PLAYER, target: 'tavern', atMinutes: at + 2, reason: 'player_move' })
    expect(dup).toMatchObject({ ok: false, reason: 'already_traveling' })
    const vanished = await apiSystem.call('map', 'leaveWorld', { actorId: PLAYER, reason: 'offline' })
    expect(vanished).toEqual({ ok: true, hadPlace: true })
    expect(player().current_location).toBeNull()
    expect(player().travel).toBeNull()
    expect(await apiSystem.call('map', 'getPresence', PLAYER)).toEqual({ status: 'unplaced', location: null, travel: null })
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/plugins/map-system/travel.test.ts`
Expected: 失败，报找不到 `src/plugins/map-system/travel` / `travel-types`，且 `apiSystem.call('map', 'startTravel', ...)` 返回 undefined 或无方法。

- [ ] **Step 3: 实现旅行状态机与 API**

实现要点与关键代码：

`travel.ts` 的 outbox 与事件派发必须严格按以下语义实现（函数名可直接采用）：

```ts
interface OutboxItem { event: 'character:changed' | 'map:departed' | 'map:arrived'; payload: any }
let outbox: OutboxItem[] = []
let draining = false
const activeSettles = new Set<string>()
const nextTravelOrdinal = new Map<string, number>()

function allocateTravelId(actorId: string, atMinutes: number): string {
  const ordinal = (nextTravelOrdinal.get(actorId) ?? 0) + 1
  nextTravelOrdinal.set(actorId, ordinal)
  return `travel:${actorId}:${atMinutes}:${ordinal}`
}

function enqueueOutbox(event: OutboxItem['event'], payload: any): void {
  outbox.push({ event, payload })
}

async function dispatchOutbox(): Promise<void> {
  if (draining) return
  draining = true
  try {
    while (outbox.length > 0) {
      const item = outbox.shift()!
      await eventBus.emit(item.event, item.payload)
    }
  } finally {
    draining = false
  }
}

function emitStateThenMapEvent(actorId: string, event: 'map:departed' | 'map:arrived', payload: MapMoveEvent): Promise<void> {
  enqueueOutbox('character:changed', { id: actorId })
  enqueueOutbox(event, payload)
  return dispatchOutbox()
}

export function resetTravelRuntime(): void {
  outbox = []
  draining = false
  activeSettles.clear()
  nextTravelOrdinal.clear()
}
```

在 `travel.ts` 内用单一提交函数 `commitTravel` / `commitArrival` / `commitTeleport` / `commitCancel` 写 `char.current_location` 与 `char.travel`；`startTravel`、`teleport`、`cancelTravel`、`settleTravel`、`placeActor`、`leaveWorld` 都委托这些提交函数。`settleTravel` 的核心顺序：

```ts
export async function settleTravel(atMinutes?: number): Promise<void> {
  const at = atMinutes ?? gameTimeToTotalMinutes(gameContext.getContext().time)
  if (!Number.isInteger(at) || at < 0) throw new RangeError(`settleTravel: atMinutes 必须是非负整数，收到 ${String(atMinutes)}`)
  const due = entitySystem.getAll<any>('character')
    .filter((c) => c?.travel && typeof c.travel.arriveAt === 'number' && c.travel.arriveAt <= at)
    .sort((a, b) => (a.travel.arriveAt - b.travel.arriveAt) || a.id.localeCompare(b.id))
  if (due.length === 0) return
  let changed = false
  for (const char of due) {
    if (activeSettles.has(char.id)) continue
    activeSettles.add(char.id)
    try {
      const snap = char.travel as TravelState
      if (!getMapWorld()?.catalog.getPlace(snap.destination)) {
        errorReporter.report({
          source: 'map-system', severity: 'error',
          message: `角色 '${char.id}' 的旅行终点 '${snap.destination}' 在当前地图中不存在，已返回起点`,
          suggestion: '检查 map_world 是否移除了该地点；重新读档会执行同样的安全恢复',
        })
        char.current_location = snap.origin
        char.travel = null
        enqueueOutbox('character:changed', { id: char.id })
        enqueueOutbox('map:arrived', {
          actorId: char.id, from: snap.origin, to: snap.origin, method: 'cancel',
          reason: 'destination_missing', occurredAt: at,
        })
      } else {
        char.current_location = snap.destination
        char.travel = null
        enqueueOutbox('character:changed', { id: char.id })
        enqueueOutbox('map:arrived', {
          actorId: char.id, from: snap.origin, to: snap.destination, method: 'travel',
          reason: 'eta', route: [...snap.route], occurredAt: snap.arriveAt,
        })
      }
      changed = true
    } finally {
      activeSettles.delete(char.id)
    }
  }
  if (changed) await dispatchOutbox()
}
```

`startTravel` 在提交前用 `getMapWorld()` 和子计划 1 的 `planRoute(world, { actorId, from, target, atMinutes }, createNavigationRuntime())` 求计划；不得改图、不得缓存路线。`route` 取 `plan.legs.map(l => l.edgeId)`；`arriveAt = atMinutes + plan.totalMinutes`。返回给调用方的 `travel` 始终深拷贝（`{ ...travel, route: [...travel.route] }`），防止跨插件共享可变状态。`teleport` / `cancelTravel` / `settleTravel` 的 `atMinutes` 均先做非负整数校验；校验失败通过结果返回（`startTravel` 返回 `invalid_time`，其他按对应 union）。`api.ts` 注册全部新方法，`index.ts` 在 `onEnable` 注册：

```ts
ctx.events.on('game:hour_changed', async () => {
  await settleTravel(gameTimeToTotalMinutes(gameContext.getContext().time))
}, -1000)
ctx.events.on('game:time_advanced', async () => {
  await settleTravel(gameTimeToTotalMinutes(gameContext.getContext().time))
}, -1000)
```

并在 `onLoad` 用 `registerResettable({ id: 'plugin:map-system:travel', scopes: ['test'], reset: resetTravelRuntime })` 登记测试重置。`listPlaces(filter)` 直接遍历 `world.catalog.placeMap` 按 tag 过滤并返回按 id 排序的只读快照数组；`getLayoutForPlace(placeId)` 从 `world.layouts` 找出包含该 place 节点的布局（多个按 layout id 排序取首）并转换 `MapLayoutView`，链接 `from/to` 从 `world.graph.getEdge(link.edge)` 取得，找不到边时跳过该 link。

在 `src/core/event-types.ts` 中登记：

```ts
'map:departed': {
  actorId: string; from: string | null; to: string
  method: 'travel' | 'teleport' | 'cancel'; reason: string
  route?: string[]; occurredAt: number
}
'map:arrived': {
  actorId: string; from: string | null; to: string
  method: 'travel' | 'teleport' | 'cancel'; reason: string
  route?: string[]; occurredAt: number
}
```

- [ ] **Step 4: 运行测试与类型检查**

Run: `npx vitest run src/plugins/map-system/travel.test.ts`
Expected: `travel.test.ts` 中全部用例（7 个）通过，含追溯 ETA 立即抵达、id 唯一与 region no-op；无 `再次触发` 警告，无 `failed` / `skipped`。

Run: `npm run typecheck`
Expected: 退出码 0，无类型错误。

- [ ] **Step 5: 提交**

```bash
git add src/plugins/map-system/travel-types.ts src/plugins/map-system/travel.ts src/plugins/map-system/travel.test.ts \
  src/plugins/map-system/api-types.ts src/plugins/map-system/api.ts src/plugins/map-system/index.ts \
  src/core/event-types.ts src/core/types.ts
git commit -m "feat(map): add abstract travel state and ordered movement events"
```

---

### Task 2: Player move cutover, derived game location, UI and all player arrival consumers

**Files:**
- Create: `src/plugins/map-system/player-move.ts`
- Modify: `src/plugins/map-system/projection.ts`（子计划 1 已创建；保留 `projectLegacyLocations` 与旧投影函数直到 Task 6）
- Create: `src/plugins/map-system/player-move.test.ts`
- Create: `src/ui/engine-ui-bridge-travel.test.ts`
- Create: `src/plugins/npc-ai-system/spawns.test.ts`
- Modify: `src/plugins/map-system/api-types.ts`
- Modify: `src/plugins/map-system/api.ts`
- Modify: `src/plugins/map-system/index.ts`
- Modify: `src/plugins/map-system/legacy-api.ts`
- Modify: `src/core/game-context.ts`
- Modify: `src/core/game-context.test.ts`
- Modify: `src/core/event-types.ts`
- Modify: `src/core/core-resettables.ts`
- Modify: `src/utils/test-helpers.ts`
- Modify: `src/ui/components/MapView.vue`
- Modify: `src/ui/layout/MapLayout.vue`
- Modify: `src/ui/engine-ui-bridge.ts`
- Modify: `src/ui/integration.test.ts`
- Modify: `src/plugins/follow-system/index.ts`
- Modify: `src/plugins/follow-system.test.ts`
- Modify: `src/plugins/dialogue-system/index.ts`
- Modify: `src/plugins/dialogue-system/data/default/narrative/narrative-events.toml`
- Modify: `src/plugins/dialogue-system/location-greet.test.ts`
- Modify: `src/plugins/random-event-system/index.ts`
- Modify: `src/plugins/random-event-system/random-event-system.test.ts`
- Modify: `src/plugins/interaction-system/index.ts`
- Modify: `src/plugins/interaction-system/kernel.ts`
- Modify: `src/plugins/interaction-system/interaction-model.test.ts`
- Modify: `src/plugins/interaction-system/interaction-background.test.ts`
- Modify: `src/plugins/quest-system/index.ts`
- Modify: `src/plugins/quest-system/runtime.ts`
- Modify: `src/plugins/quest-system/quest-system.test.ts`
- Modify: `src/plugins/situation-awareness/index.ts`
- Modify: `src/plugins/situation-awareness/situation-awareness.test.ts`
- Modify: `src/plugins/h-time-stop/index.ts`
- Modify: `src/plugins/h-time-stop/h-time-stop.test.ts`
- Modify: `src/plugins/npc-ai-system/index.ts`
- Modify: `src/plugins/npc-ai-system/spawns.ts`
- Modify: `src/core/character-contract.test.ts`
- Modify: `src/plugins/e2e-flow.test.ts`
- Modify: `src/plugins/ntr-system/ntr-system.integration.test.ts`
- Modify: `src/plugins/new-game-flow.test.ts`
- Modify: `src/core/save-system.test.ts`

**Consumes / Produces:**
- Consumes: Task 1 的 `travel.ts` 内部提交函数与公共 API、`MapLayoutView`、`MapPresence`、`MapMoveEvent`、`map:departed` / `map:arrived`；子计划 1 的 `CompiledMap` / `planRoute` / `getMapWorld` / `apiSystem`；已有 `h-time-stop.moveStart` 可选 API。
- Produces:
  - `player-move.ts`：`movePlayer({ target, reason? })`，`PlayerMoveRequest` / `PlayerMoveResult` 类型经 `api-types.ts` 导出，并在 `map` API 注册。
  - `projection.ts`（在子计划 1 已有文件上增量修改，不得覆盖/删除 `projectLegacyLocations` 与旧 `mod.locations` 投影逻辑；旧函数继续服务未迁移消费者直到 Task 6 才删除）：新增 `toLocationData(place)`、`registerMapLocationResolver()`、`resolveContextLocation(player)`；保留 `projectLegacyLocations(mod, map)` 原导出与签名，供 `map-system/index.ts` 的 post-definition validator 与子计划 1 既有测试继续调用；新 resolver 只读取 `CompiledMap.catalog` / 角色实体，不依赖 `mod.locations`。
  - `GameContext` 的 `registerLocationResolver(resolver)` / `clearLocationResolver()`；`getContext().location` 优先使用 resolver 结果，resolver 返回 `null` 表示明确无位置（旅行/离线），返回 `undefined` 才允许在 Task 6 清理前回退旧测试缝 `location` 字段。`gameContext.moveTo` 与 `location:enter` / `location:leave` 事件从生产路径移除。
  - `map.movePlayer` 的 PlayerMoveResult：
    ```ts
    export type PlayerMoveResult =
      | { ok: true; method: 'travel'; travel: TravelState; timeCost: number; arrived: true }
      | { ok: true; method: 'teleport'; travel: null; timeCost: 0; arrived: true }
      | { ok: false; reason: 'no_player' | 'busy' | 'offline' | 'already_traveling' | 'invalid_target' | 'already_there' | 'not_adjacent' | 'no_route' | 'move_failed' }
    ```
  - 玩家移动在 EXECUTING 生命周期内按 command-executor 现行稳定语义完成：`setExecutionState('EXECUTING')` → `game:execution_start { commandId: 'move' }` → 出发（`startTravel`）→ `advanceTime(timeCost)` → 到达（由 map `game:time_advanced` 监听器或显式 `settleTravel` 完成）→ **移动结算完成 → `setExecutionState('IDLE')` → `game:execution_end { commandId: 'move', timeCost }`**。因此 `game:execution_end` 监听者观察到 `IDLE`；所有成功/失败路径都在 `finally` 先把状态恢复 `IDLE` 再发 `execution_end`（若进入 EXECUTING 后失败，`timeCost` 只报实际推进分钟数，通常为 0）。只有相邻地点（`plan.legs.length === 1`）可走；不支持一次跨多跳。
  - 时停传送分支：`movePlayer` 先调用可选 `h-time-stop.moveStart(timeCost)`；返回 `mode === 'teleport'` 时改为 `teleport(... reason: 'time_stop')`，不推进时间，`game:execution_end` 上报 `timeCost: 0`，不写第二遍费用（费用由 `moveStart` 的既有逻辑扣）。
  - 所有 player-arrival 消费者统一按下列过滤表迁到 `map:arrived`：
    | 消费者 | 接受 actor | 接受 method | 额外过滤 |
    |---|---|---|---|
    | follow | 玩家 | travel / teleport | `from !== to`；跳过死亡、冻结、离线；同日地点跟随者用 `map.teleport` |
    | dialogue | 玩家 | travel | 非时停；发送叙事事件 `map:arrived` 与 `character:greet` |
    | random-event | 玩家 | travel | 非时停；设置 `current_behavior='move'` 并触发 move 行为事件 |
    | quest | 玩家 | travel / teleport | 非取消、非时停；`reach_location` 与 auto_start |
    | interaction | 任意 | travel / teleport | 忽略 cancel；仅 `processDue()` |
    | situation-awareness | 任意 | travel / teleport | 忽略 cancel；每次到达做定点 `observeActivitiesAtLocation`，全量 `runKnowledgeDisplayPass` 按同批/同 tick 调度去重。`game:time_advanced` 只调度不直接全量扫描，保证 N 个到达只扫描一次 |
    | h-time-stop carry | 玩家 | travel / teleport | 仅 `timeStopActive` 且 `from !== to`；用 `map.teleport(reason:'time_stop_carry')` |
    | npc-ai spawns | 玩家 | travel / teleport | 非时停；调用异步 `handleNpcSpawns(to)` |
    | UI bridge | 任意 | all | 玩家到达更新 `gameStore.location`（取派生 `getContext().location`）并清选中；刷新当前地点在场角色；`syncTimeStopActive` |
    | UI MapView / MapLayout | 玩家调用 | - | `MapView` 用 `getLayoutForPlace` + `movePlayer`；`MapLayout` 删除依赖 parent 通行的 `goUp` 按钮 |

- [ ] **Step 1: 写失败测试（玩家 EXECUTING 顺序、相邻限制、派生只读位置、消费者过滤、UI bridge）**

在 `src/plugins/map-system/player-move.test.ts` 写核心顺序测试：

```ts
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { entitySystem } from '../../core/entity-system'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { errorReporter } from '../../core/error-reporter'

const PLAYER = 'player'
const handlers: { event: string; fn: (p: any) => void }[] = []
function listen(event: string, fn: (p: any) => void): void {
  eventBus.on(event, fn as any)
  handlers.push({ event, fn })
}
function player(): any { return entitySystem.get('character', PLAYER) as any }
const now = (): number => gameTimeToTotalMinutes(gameContext.getContext().time)

beforeAll(async () => { await bootTestPlugins('test-mod') })
beforeEach(async () => {
  gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
  await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'town_square', atMinutes: now(), reason: 'test_reset' })
  errorReporter.clear()
})
afterEach(() => { for (const { event, fn } of handlers.splice(0)) eventBus.off(event as any, fn as any) })

describe('player move', () => {
  it('相邻玩家移动在 EXECUTING 中完成且事件顺序与状态一致', async () => {
    const timeline: string[] = []
    listen('game:execution_start', () => timeline.push(`start:${gameContext.getExecutionState()}`))
    listen('map:departed', (p) => {
      if (p.actorId === PLAYER) timeline.push(`departed:${gameContext.getExecutionState()}:${player().current_location}`)
    })
    listen('map:arrived', (p) => {
      if (p.actorId === PLAYER) timeline.push(`arrived:${gameContext.getExecutionState()}:${player().current_location}`)
    })
    listen('game:execution_end', () => timeline.push(`end:${gameContext.getExecutionState()}`))

    const result = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
    expect(result).toMatchObject({ ok: true, method: 'travel', timeCost: 5, arrived: true })
    expect(timeline).toEqual([
      'start:EXECUTING',
      'departed:EXECUTING:null',
      'arrived:EXECUTING:tavern',
      'end:IDLE',
    ])
    expect(player().current_location).toBe('tavern')
    expect(gameContext.getContext().location?.id).toBe('tavern')
    expect(gameContext.getExecutionState()).toBe('IDLE')
  })

  it('拒绝多跳、已在目标与忙碌状态，且不推进时间/不改状态', async () => {
    const before = gameContext.getContext().time
    expect(await apiSystem.call('map', 'movePlayer', { target: 'prison_cell_2' }))
      .toMatchObject({ ok: false, reason: 'not_adjacent' })
    expect(gameContext.getContext().time).toEqual(before)
    expect(await apiSystem.call('map', 'movePlayer', { target: 'town_square' }))
      .toMatchObject({ ok: false, reason: 'already_there' })
    gameContext.setExecutionState('EXECUTING')
    expect(await apiSystem.call('map', 'movePlayer', { target: 'tavern' }))
      .toMatchObject({ ok: false, reason: 'busy' })
    expect(player().current_location).toBe('town_square')
    expect(gameContext.getExecutionState()).toBe('EXECUTING')
    gameContext.setExecutionState('IDLE')
  })

  it('已进入 EXECUTING 后推进失败：先取消旅行、恢复 IDLE，再以实际 timeCost 发 execution_end', async () => {
    const timeline: string[] = []
    listen('game:execution_end', (p) => timeline.push(`end:${gameContext.getExecutionState()}:${p.timeCost}`))
    const spy = vi.spyOn(gameContext, 'advanceTime').mockRejectedValueOnce(new Error('advance failed'))
    try {
      const result = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
      expect(result).toMatchObject({ ok: false, reason: 'move_failed' })
      expect(gameContext.getExecutionState()).toBe('IDLE')
      expect(player().current_location).toBe('town_square')
      expect(player().travel).toBeNull()
      expect(timeline).toEqual(['end:IDLE:0'])
    } finally {
      spy.mockRestore()
    }
  })
})
```

在 `src/core/game-context.test.ts` 增加/改写派生测试（不再测试旧 `location:enter`）：

```ts
it('location 由 resolver 只读派生，travel 明确返回 null', () => {
  const char: any = { id: 'p', current_location: 'a', travel: null }
  entitySystem.register('character', 'p', char)
  gameContext.setPlayer('p')
  gameContext.registerLocationResolver((player) => {
    if (!player) return undefined
    if (player.travel) return null
    return player.current_location === 'a'
      ? { id: 'a', name: '甲', parent: null, type: 'room', tags: [] }
      : null
  })
  expect(gameContext.getContext().location?.id).toBe('a')
  char.current_location = null
  char.travel = { id: 't1', origin: 'a', destination: 'b', route: ['e1'], startedAt: 0, arriveAt: 5 }
  expect(gameContext.getContext().location).toBeNull()
})
```

在 `src/ui/engine-ui-bridge-travel.test.ts` 用真实 Pinia + bridge 写：

```ts
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { EngineUIBridge } from './engine-ui-bridge'
import { bootTestPlugins } from '../utils/test-helpers'
import { apiSystem } from '../core/api'
import { entitySystem } from '../core/entity-system'
import { gameContext } from '../core/game-context'
import { useGameStore } from './stores/game-store'

describe('EngineUIBridge travel arrival', () => {
  let bridge: EngineUIBridge
  let pinia: ReturnType<typeof createPinia>

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    await bootTestPlugins('test-mod')
    bridge = new EngineUIBridge(pinia)
    bridge.start()
  })

  it('玩家到达后同步派生地点、在场角色并清空选中', async () => {
    const gameStore = useGameStore(pinia)
    const player = entitySystem.get('character', 'player') as any
    player.current_location = 'town_square'
    const moved = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
    expect(moved.ok).toBe(true)
    expect(gameStore.location?.id).toBe('tavern')
    expect(gameStore.charactersAtLocation.some((c: any) => c.id === 'player')).toBe(true)
    expect(gameContext.getContext().location?.id).toBe('tavern')
    bridge.stop()
  })
})
```

`situation-awareness.test.ts` 增加批处理断言（实际用例代码）：

```ts
it('同批 N 个到达各自定点观察，全量 knowledge display 只调度一次', async () => {
  const observed: string[] = []
  apiSystem.callSync('situation-awareness', 'registerActivitySource', {
    id: 'batch_test_source',
    listActiveAtLocation: (locationId: string) => { observed.push(locationId); return [] },
  })
  const spy = vi.spyOn(apiSystem, 'callSync')
  const fullScans = () => spy.mock.calls.filter(([ns, method]) => ns === 'event-fact' && method === 'list').length
  for (const actorId of ['batch_a', 'batch_b', 'batch_c']) {
    await eventBus.emit('map:arrived', {
      actorId, from: 'town_square', to: 'tavern', method: 'travel', reason: 'eta', occurredAt: 0,
    })
  }
  expect(observed).toEqual(['tavern', 'tavern', 'tavern'])
  expect(fullScans()).toBe(0)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(fullScans()).toBe(1)
  spy.mockRestore()
})
```

消费者测试在本步同步改为真实 `map` 事件或真实 `movePlayer`，覆盖以下断言（每个文件都作为外置验收点）：

- `follow-system.test.ts`：玩家 `travel` 到达后同地点跟随者被 `map.teleport` 带到新地点；异地/冻结/死亡不移动；mode 2 整点用传送跟随；取消到达不触发跟随；捕获 `map:arrived` 载荷带 `from`。
- `location-greet.test.ts`：玩家 `map:arrived { method: 'travel' }` 触发 `character:greet`；`method: 'teleport'`、`cancel`、NPC 到达不触发；保留无意识/版本 0 屏蔽。
- `random-event-system.test.ts`：玩家 `map:arrived { method:'travel' }` 触发 move 行为；NPC/teleport/cancel 不触发；`move` 指令 `game:execution_end` 仍不重复触发。
- `interaction-model.test.ts` / `interaction-background.test.ts`：移动 helper 改为 `map.movePlayer`；到达后 `processDue` 在提交状态之后读取同地点；旅行中 `current_location=null` 不会成为同地点观察者。
- `quest-system.test.ts`：新增 `reach_location` objective 用例：玩家 `movePlayer` 到达目标推进；`method:'teleport'` 到达推进；`cancel` 不推进；NPC 到达不推进；时停中不推进。
- `situation-awareness.test.ts`：用真实 `movePlayer`/`map.arrived` 触达；`cancel` 忽略；NPC 到达同样观察所在地活动。新增批处理用例：注册一个计数用的 activity source；对 N（至少 3）个不同 actor 连续 `await eventBus.emit('map:arrived', { actorId, from: 'town_square', to: 'tavern', method: 'travel', reason: 'eta', occurredAt })`；断言 `activitySource.listActiveAtLocation` 被调用 N 次（每个到达者一次定点观察），而 `vi.spyOn(apiSystem, 'callSync')` 统计 `('event-fact','list')` 的全量扫描调用在 timer flush 前为 0、`await new Promise(r => setTimeout(r, 0))` 之后恰好为 1 次；随后再发 M 个到达，flush 后全量扫描再恰好 +1（不是 +M）。
- `h-time-stop.test.ts`：`map.moveTo` 改为 `map.movePlayer`；时停中移动不推进时间、由 `moveStart` 扣费且 `execution_end timeCost=0`；搬运目标在玩家到达后通过 `map.teleport` 同步且发出 `reason:'time_stop_carry'` 的到达事件。
- `character-contract.test.ts` + `npc-ai-system/spawns.test.ts`：路人生成触发改为 `map:arrived` 的玩家旅行到达；`spawns.test.ts` 断言成功生成时 NPC 数据经 `map.placeActor` 落位（事件 `reason='npc_spawn'`）、失败时 `entitySystem.unregister` 回滚（角色池无新 id）、`errorReporter` 有 error 且不会把 `current_location` 直接写进模板数据。
- `e2e-flow.test.ts` / `new-game-flow.test.ts`：移除 `gameContext.moveTo`，用 `map.movePlayer` 或直接构造实体状态；`save-system.test.ts` 删除依赖已移除 core `moveTo` 的断言。
- `ntr-system.integration.test.ts`：进入地点撞见场景改用玩家 `map:arrived` 载荷（`actorId:'player', from:'town_square', to:'tavern', method:'travel', reason:'eta'`）。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/plugins/map-system/player-move.test.ts src/ui/engine-ui-bridge-travel.test.ts src/plugins/npc-ai-system/spawns.test.ts`
Expected: 失败，`movePlayer` 未注册 / `registerLocationResolver` 不存在 / `map:arrived` 无监听者 / 路人生成仍直接写 `current_location`。

- [ ] **Step 3: 实现 player move、投影 resolver 与消费者迁移**

`player-move.ts` 的实现骨架：

```ts
export async function movePlayer(input: { target: string; reason?: string }): Promise<PlayerMoveResult> {
  const playerId = gameContext.getContext().player?.id
  if (!playerId) return { ok: false, reason: 'no_player' }
  if (gameContext.getExecutionState() !== 'IDLE') return { ok: false, reason: 'busy' }
  const char = entitySystem.get('character', playerId) as any
  if (!char) return { ok: false, reason: 'no_player' }
  if (char.sp_flag?.offline) return { ok: false, reason: 'offline' }
  if (char.travel) return { ok: false, reason: 'already_traveling' }
  const world = getMapWorld()
  const from = typeof char.current_location === 'string' ? char.current_location : null
  if (!world || !from || !world.catalog.getPlace(from)) return { ok: false, reason: 'no_route' }
  if (!world.catalog.getPlace(input.target)) {
    return { ok: false, reason: world.catalog.getRegion(input.target) ? 'not_adjacent' : 'invalid_target' }
  }
  if (input.target === from) return { ok: false, reason: 'already_there' }
  const at = gameTimeToTotalMinutes(gameContext.getContext().time)
  const plan = planRoute(world, { actorId: playerId, from, target: input.target, atMinutes: at }, createNavigationRuntime())
  if (!plan.ok) return { ok: false, reason: plan.reason === 'no_route' ? 'no_route' : 'invalid_target' }
  if (plan.legs.length !== 1) return { ok: false, reason: 'not_adjacent' }
  const cost = plan.legs[0].timeCost
  const reason = input.reason?.trim() || 'player_move'

  let timeStopMode: { mode: 'teleport' | 'normal'; cost: number } | null = null
  try {
    if (apiSystem.has('h-time-stop', 'moveStart')) {
      timeStopMode = await apiSystem.call('h-time-stop', 'moveStart', cost)
    }
  } catch (error) {
    errorReporter.report({
      source: 'map-system', severity: 'warning',
      message: `时停移动检查失败，按普通移动处理：${error instanceof Error ? error.message : String(error)}`,
      suggestion: '检查 h-time-stop 插件是否正常加载；地图移动仍按普通旅行执行',
    })
  }

  let appliedTimeCost = 0
  gameContext.setExecutionState('EXECUTING')
  try {
    await eventBus.emit('game:execution_start', { commandId: 'move' })
    if (timeStopMode?.mode === 'teleport') {
      const moved = await teleport({ actorId: playerId, target: input.target, atMinutes: at, reason: 'time_stop' })
      if (!moved.ok) {
        errorReporter.report({
          source: 'map-system', severity: 'warning',
          message: `时停传送 '${playerId}' 到 '${input.target}' 失败：${moved.reason}`,
          suggestion: '检查目标地点是否为合法 place，或角色是否已被置为 offline',
        })
        return { ok: false, reason: 'move_failed' }
      }
      return { ok: true, method: 'teleport', travel: null, timeCost: 0, arrived: true }
    }
    const started = await startTravel({ actorId: playerId, target: input.target, atMinutes: at, reason })
    if (!started.ok) {
      errorReporter.report({
        source: 'map-system', severity: 'warning',
        message: `玩家 '${playerId}' 移动到 '${input.target}' 失败：${started.reason}`,
        suggestion: '检查 map_world 路线、起点与当前角色状态',
      })
      return {
        ok: false,
        reason: started.reason === 'no_route' ? 'no_route'
          : started.reason === 'invalid_target' ? 'invalid_target'
          : 'move_failed',
      }
    }
    if (!started.travel) return { ok: false, reason: 'already_there' }
    narrativeLog.write(`你前往${world.catalog.getPlace(started.travel.destination)?.name ?? input.target}...`, 'movement', 'map-system')
    if (cost > 0) {
      await gameContext.advanceTime(cost)
      appliedTimeCost = cost
    }
    await settleTravel(at + cost)
    return { ok: true, method: 'travel', travel: started.travel, timeCost: cost, arrived: true }
  } catch (error) {
    errorReporter.report({
      source: 'map-system', severity: 'error',
      message: `玩家 '${playerId}' 移动到 '${input.target}' 结算失败：${error instanceof Error ? error.message : String(error)}`,
      suggestion: '检查移动事件监听器与时间推进；已取消未完成旅行并恢复 IDLE',
    })
    if (char.travel) {
      await cancelTravel({
        actorId: playerId,
        atMinutes: gameTimeToTotalMinutes(gameContext.getContext().time),
        reason: 'move_failed',
      })
    }
    return { ok: false, reason: 'move_failed' }
  } finally {
    gameContext.setExecutionState('IDLE')
    await eventBus.emit('game:execution_end', {
      commandId: 'move',
      timeCost: appliedTimeCost,
    })
  }
}
```

注意：`finally` 统一保证任何已经进入 `EXECUTING` 的路径（成功、`startTravel` 失败、传送失败、时间推进/到达抛错）都先 `setExecutionState('IDLE')` 再 `emit('game:execution_end', ...)`，且 `timeCost` 只上报实际推进的分钟数（失败为 0）；`game:execution_end` 监听器必须观察到 `IDLE`。`catch` 中对仍在旅行的玩家调用 `cancelTravel(reason:'move_failed')` 恢复位置并产生 `method:'cancel'` 到达事件；错误不静默。`movePlayer` 内部不直接写 `current_location`/`travel`，只调用 `travel.ts` 的 `startTravel`/`teleport`/`settleTravel`/`cancelTravel`。

`projection.ts`（在子计划 1 已创建的同名文件上增量修改；保留既有 `projectLegacyLocations(mod, map)` 原函数与 `LoadedMod.locations` 投影实现不动，直到 Task 6 才删除旧函数与调用）：新增的核心：

```ts
// projection.ts 为子计划 1 已存在文件：以下为新增导出；原有
// export function projectLegacyLocations(mod: LoadedMod, map: CompiledMap): void { ... }
// 与其 Map 投影实现必须原样保留，直到 Task 6 删除 legacy 时才移除。
const projectionCache = new Map<string, LocationData>()

export function toLocationData(place: PlaceDef): LocationData {
  return { id: place.id, name: place.name, parent: place.parent, type: place.type, tags: [...place.tags] }
}

export function resolveContextLocation(player: CharacterEntity | null): LocationData | null | undefined {
  if (!player) return undefined
  if (player.sp_flag?.offline || player.travel) return null
  const id = typeof player.current_location === 'string' ? player.current_location : null
  if (!id) return null
  const place = getMapWorld()?.catalog.getPlace(id)
  if (!place) return undefined // Task 6 收紧为 null 并移除 legacy 回退
  let cached = projectionCache.get(place.id)
  if (!cached || cached.name !== place.name || cached.parent !== place.parent || cached.type !== place.type) {
    cached = toLocationData(place)
    projectionCache.set(place.id, cached)
  }
  return cached
}

export function registerMapLocationResolver(): void {
  gameContext.registerLocationResolver(resolveContextLocation)
}
```

`gameContext.ts` 增加：

```ts
type LocationResolver = (player: CharacterEntity | null) => LocationData | null | undefined
private locationResolver: LocationResolver | null = null

registerLocationResolver(resolver: LocationResolver): void { this.locationResolver = resolver }
clearLocationResolver(): void { this.locationResolver = null }

getContext(): GameContext {
  const resolved = this.locationResolver ? this.locationResolver(this.player) : undefined
  return {
    ...,
    location: resolved === undefined ? this.location : resolved,
  }
}
```

`core-resettables.ts` 登记 `game-context-location-resolver`（test 域）到 `gameContext.clearLocationResolver()`；`test-helpers.ts` 的 `setTestLocation(location = TEST_LOCATION)` 改为：若 location 实体的 id 已存在先 `unregister('location', id)` 再 `register('location', id, { ...location, tags: [...(location.tags ?? [])] })`；若当前玩家存在，同时写 `player.current_location = location.id`、`player.travel = null`；仍调用 `gameContext.setLocation(location)` 作为 Task 6 前的无地图测试兼容缝，生产代码不得再调用 `setLocation`。

消费者迁移要求（逐文件）：

- `follow-system/index.ts`：`location:enter` 监听改为 `map:arrived`，`priority -100`；payload `actorId !== playerId || (method !== 'travel' && method !== 'teleport') || from === to` 时返回；`teleportFollowers(from,to)` 把每个匹配跟随者的直接赋值改为 `await apiSystem.call('map','teleport',{ actorId:c.id, target:to, atMinutes:payload.occurredAt, reason:'follow' })`；`runFollowAi` mode 2 从 `gameContext.getContext().location` 取玩家位置（玩家旅行中为 null，跳过），用 `map.teleport` `reason:'follow_force'`，目标为合法 place；不再直接写 `current_location`。保留 `unconscious_h >= 1`、死亡、离线跳过。
- `dialogue-system/index.ts`：监听 `map:arrived`，过滤 `actorId === playerId`、`method === 'travel'`、非时停、`to` 非空；narrative emit 改为 `apiSystem.call('narrative','emit','map:arrived',{ params:{ locationId } })`；`narrative-events.toml` 中事件 id/source 同步改为 `map:arrived`；greet 循环仍读取 `current_location === locationId`（此时状态已提交）。
- `random-event-system/index.ts`：`location:enter` 监听改为 `map:arrived`，过滤 `actorId === playerId`、`method === 'travel'`、非时停；保留 `clearPendingOptions()`、`current_behavior='move'`、`character:changed`、`triggerEventFor(playerId,'move',selected)`；删掉把移动归因于 `location:enter` 的注释。
- `interaction-system/index.ts`：`location:enter` 监听改为 `map:arrived`，忽略 `payload.method === 'cancel'` 之外不设 actor 过滤，调用 `getKernel().processDue()`。`kernel.ts` 的 `charLocation` 删除玩家特判 `gameContext.location` 回退，统一读取实体 `current_location`（null 表示旅行/不在场）。
- `quest-system/index.ts`：`location:enter` 改 `map:arrived`；过滤玩家、`method !== 'cancel'`、非时停；`checkObjectives('reach_location', { target: payload.to })` 与 `checkAutoStart()`。`runtime.ts` 注释同步为 `map:arrived`。
- `situation-awareness/index.ts`：合并旧监听为单个 `map:arrived`（priority 200）：`actorId` 与 `to` 为字符串且 `method !== 'cancel'` 时同步执行该到达者的定点观察 `observeActivitiesAtLocation(actorId, to)`，然后只调用 `scheduleKnowledgeDisplayPass()`，不直接同步全量扫描。新增批次去重调度（模块级）：`let knowledgeDisplayTimer: ReturnType<typeof setTimeout> | null = null`；`function scheduleKnowledgeDisplayPass(): void { if (knowledgeDisplayTimer !== null) return; knowledgeDisplayTimer = setTimeout(() => { knowledgeDisplayTimer = null; runKnowledgeDisplayPass() }, 0) }`；既有 `game:time_advanced` 监听（priority 200）也从直接 `runKnowledgeDisplayPass()` 改为 `scheduleKnowledgeDisplayPass()`；`runKnowledgeDisplayPass` 公共 API 仍可显式立即调用。测试 reset 中清除 timer（`if (knowledgeDisplayTimer !== null) { clearTimeout(knowledgeDisplayTimer); knowledgeDisplayTimer = null }`）。`characterLocation` 删除玩家特判，统一 `current_location`。同一批 `settleTravel` / `movePlayer` 发出的 N 个到达事件各自只做一次定点观察，全量 knowledge display 在事件批次结束后只执行一次。
- `h-time-stop/index.ts`：搬运监听改 `map:arrived`；过滤 `payload.actorId === playerId && payload.from !== payload.to && timeStopActive`，查 `player.time_stop_data.carryTargetId`，若存在则 `await apiSystem.call('map','teleport',{ actorId:carryId, target:payload.to, atMinutes:payload.occurredAt, reason:'time_stop_carry' })`；删除直接 `carried.current_location = to`。
- `npc-ai-system/index.ts` / `spawns.ts`：生成监听改 `map:arrived`（玩家、travel/teleport、非时停），`handleNpcSpawns` 变 async 并在事件监听中 `await handleNpcSpawns(payload.to)`；`spawns.ts` 创建的 `npcData` 在注册前不再赋值 `current_location`，而是显式 `current_location: null`、`travel: null`，`entitySystem.register` 后用 `await apiSystem.call('map','placeActor',{ actorId:npcId, target:locationId, reason:'npc_spawn' })`；若返回非 `ok` 则立即 `entitySystem.unregister('character', npcId)` 回滚（不保留半初始化角色），并 `errorReporter.report({ source:'npc-ai-system', severity:'error', message:\`路人生成 '${npcId}' 放置到 '${locationId}' 失败：${placed?.reason ?? 'unknown'}\`, suggestion:'检查地点是否为合法 place 与 map.placeActor 状态' })`；仅成功后发 `character:changed`。模板/overrides 对象不得被写入 `current_location` 或 `travel`。
- `ui/components/MapView.vue`：布局改用 `apiSystem.call('map','getLayoutForPlace', loc.id)` 的 `MapLayoutView`（节点字段 `place`/`name`，连线 `links` 用 `points`）；节点点击调用 `apiSystem.call('map','movePlayer',{ target: nodeId })`，`result.ok === false` 时写“无法到达该地点”；成功后 `exitMode`。
- `ui/layout/MapLayout.vue`：删除 `goUp` 与“上一层”按钮（`parent` 不是通道）；仅保留返回按钮。
- `ui/engine-ui-bridge.ts`：删除 `location:enter` 监听；`map:arrived` handler 在玩家到达时用 `gameContext.getContext().location` 更新 `gameStore.setLocation(...)`、`uiStore.clearSelection()`，任意到达时若 `to === gameStore.location?.id || actorId === playerId` 刷新在场角色；`syncTimeStopActive` 注册在 `map:arrived` 与 `game:execution_end`；`game:load` 继续读取派生 `ctx.location` 并在 `refreshCharactersAtLocation` 前使用。
- `map-system/index.ts`：`onEnable` 中调用 `registerMapLocationResolver()`；`legacy-api.ts` 的 `legacyMoveTo` 不再调用已删除的 `gameContext.moveTo`，在 Task 6 删除整个文件前临时委托给 `movePlayer`（并保留旧名称供未迁移测试）：`const result = await movePlayer({ target: targetLocationId, reason: 'legacy_move' }); if (!result.ok) throw new Error('moveTo 失败：' + result.reason)`。
- `core/event-types.ts`：删除 `'location:enter'` 与 `'location:leave'` 两个键；`gameContext.ts` 删除 `moveTo` 方法及其事件发射；旧测试按上面清单改为真实 `map` 移动或事件载荷。
- 所有 `gameContext.setLocation` 的生产调用不在本 Task 清理的（`character-creation.ts`、`boot.ts`、`save-system.ts`）留待 Task 5/6；但本 Task 不得新增任何生产 `setLocation` 调用。

- [ ] **Step 4: 运行迁移后的消费者测试与类型检查**

Run: `npx vitest run src/plugins/map-system/player-move.test.ts src/plugins/map-system/travel.test.ts src/core/game-context.test.ts src/ui/engine-ui-bridge-travel.test.ts src/ui/integration.test.ts src/plugins/follow-system.test.ts src/plugins/dialogue-system/location-greet.test.ts src/plugins/random-event-system/random-event-system.test.ts src/plugins/interaction-system/interaction-model.test.ts src/plugins/interaction-system/interaction-background.test.ts src/plugins/quest-system/quest-system.test.ts src/plugins/situation-awareness/situation-awareness.test.ts src/plugins/h-time-stop/h-time-stop.test.ts src/plugins/npc-ai-system/spawns.test.ts src/core/character-contract.test.ts src/plugins/e2e-flow.test.ts src/plugins/ntr-system/ntr-system.integration.test.ts src/plugins/new-game-flow.test.ts src/core/save-system.test.ts`
Expected: 全部通过；测试输出无 `location:enter`/`location:leave` 旧事件命中，无 "same-tick 再入" 警告；`player-move.test.ts` 失败路径用例的 `execution_end` 观察到 `IDLE` 且 `timeCost=0`。

Run: `npm run typecheck`
Expected: 退出码 0。特别确认 `src/core/event-types.ts` 删除旧事件后没有生产代码或测试残留类型引用。

- [ ] **Step 5: 提交**

```bash
git add src/plugins/map-system/player-move.ts src/plugins/map-system/projection.ts src/plugins/map-system/player-move.test.ts \
  src/plugins/map-system/api-types.ts src/plugins/map-system/api.ts src/plugins/map-system/index.ts src/plugins/map-system/legacy-api.ts \
  src/core/game-context.ts src/core/game-context.test.ts src/core/event-types.ts src/core/core-resettables.ts src/utils/test-helpers.ts \
  src/ui/components/MapView.vue src/ui/layout/MapLayout.vue src/ui/engine-ui-bridge.ts src/ui/engine-ui-bridge-travel.test.ts src/ui/integration.test.ts \
  src/plugins/follow-system/index.ts src/plugins/follow-system.test.ts \
  src/plugins/dialogue-system/index.ts src/plugins/dialogue-system/data/default/narrative/narrative-events.toml src/plugins/dialogue-system/location-greet.test.ts \
  src/plugins/random-event-system/index.ts src/plugins/random-event-system/random-event-system.test.ts \
  src/plugins/interaction-system/index.ts src/plugins/interaction-system/kernel.ts src/plugins/interaction-system/interaction-model.test.ts src/plugins/interaction-system/interaction-background.test.ts \
  src/plugins/quest-system/index.ts src/plugins/quest-system/runtime.ts src/plugins/quest-system/quest-system.test.ts \
  src/plugins/situation-awareness/index.ts src/plugins/situation-awareness/situation-awareness.test.ts \
  src/plugins/h-time-stop/index.ts src/plugins/h-time-stop/h-time-stop.test.ts \
  src/plugins/npc-ai-system/index.ts src/plugins/npc-ai-system/spawns.ts src/plugins/npc-ai-system/spawns.test.ts src/core/character-contract.test.ts \
  src/plugins/e2e-flow.test.ts src/plugins/ntr-system/ntr-system.integration.test.ts src/plugins/new-game-flow.test.ts src/core/save-system.test.ts
git commit -m "feat(map): move player travel and arrival consumers to unified map events"
```

---

### Task 3: NPC AI travel integration without changing schedules or social decisions

**Files:**
- Create: `src/plugins/npc-ai-system/behavior-commit.ts`
- Create: `src/plugins/npc-ai-system/npc-travel.test.ts`
- Modify: `src/plugins/npc-ai-system/behavior-handlers.ts`
- Modify: `src/plugins/npc-ai-system/settle-pass.ts`
- Modify: `src/plugins/npc-ai-system/index.ts`
- Modify: `src/plugins/npc-ai-system/types.ts`
- Modify: `src/plugins/npc-ai-system/narrative.ts`
- Modify: `src/plugins/npc-ai-system/npc-ai-system.test.ts`
- Modify: `src/plugins/random-event-system/index.ts`（`npc:behavior_started` 的 `targetId` 使用 `fromLocation` 计算出发瞬间的同地点）
- Modify: `src/plugins/random-event-system/random-event-system.test.ts`

**Consumes / Produces:**
- Consumes: Task 1 的 `map.startTravel` / `map.settleTravel` / `map.cancelTravel` / `map.getPresence`；任务 1 的 `map.listEdgesFrom`（子计划 1 API）；`gameContext`、`apiSystem`、`entitySystem`、`eventBus`、`errorReporter`；`HandlerContext` / `BehaviorBlock` / `setBehaviorBlock` / `isBehaviorExpired` 等既有 NPC 基础设施。
- Produces:
  - `behavior-commit.ts`：统一签名 `commitBehaviorBlock(char, block): Promise<BehaviorBlock>`（不接收 `fromLocation`；出发地由调用方在提交前单独捕获用于 announce narrative/随机事件 target）统一处理 `move` block 的出发提交；`cancelActiveTravelForOverride(char, reason)` 用于 `setBehavior` 强制覆盖；规划失败返回 wait block 并沿用去重不可达报告；`startTravel` 返回 `ok:true, travel:null, arrived:true`（目标 region 的 `default_entry` 等于当前所在地等零移动）时不得视为不可达，必须生成 `stay`/no-op block（`type:'stay'`, `duration:30`, `target:block.target`, 保留 `start_time`/`params`）并写入行为块，不伪造任何 `map:*` 出发/到达事件、不报 unreachable。
  - `moveHandler` / `socializeHandler` 不再调用旧 `map.findPath`；`move` block 不再保存 `move_path`、不直接写位置。`moveHandler` 只产生意图 block（`type:'move'`, `move_final_target: target`, `start_time`），实际路线由 `apiSystem.call('map','startTravel',{ actorId, target, atMinutes: block.start_time, reason:'npc_ai' })` 在 commit 时规划一次并固化到 `travel`。
  - `settle-pass.ts` 在 `runSettlePass` 开始先 `await apiSystem.call('map','settleTravel', now)`（幂等，防止直接改时钟/特殊入口后出现过期未到）；`settleCompletion` 对 `move` 不再写 `current_location`、不再发 `npc:arrived`、不再改写位置；`nearbyLocations` 改用 `map.listEdgesFrom(loc.id)` 的结果 `to` 字段。
  - `npc-ai-system/index.ts` 的 `setBehavior` 若角色正在旅行先 `cancelTravel`（reason `'behavior_override'`），再走 `commitBehaviorBlock`；数据校验的 `mod.locations.has` 全部替换为 `apiSystem.callSync('map','getPlace', id)`。
  - `npc:behavior_started` payload 增加可选 `fromLocation`，`narrative.ts` 使用调用方传入的 `fromLocation` 判断玩家同地点（保持出发瞬间叙事）；随机事件 NPC 行为触发用 `payload.fromLocation ?? npc.current_location` 计算 `targetId`。
  - 最终不再发出 `npc:arrived`；NPC 到达由 Task 1 的 `map:arrived`（`actorId=char.id, method='travel', reason='eta'`）统一广播。

- [ ] **Step 1: 写失败测试（NPC 出发不占地、中间节点无到达、到达后原决策链继续、覆盖行为取消旅行）**

创建 `src/plugins/npc-ai-system/npc-travel.test.ts`：

```ts
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { entitySystem } from '../../core/entity-system'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { errorReporter } from '../../core/error-reporter'

const GUARD = 'guard'
const handlers: { event: string; fn: (p: any) => void }[] = []
function listen(event: string, fn: (p: any) => void): void {
  eventBus.on(event, fn as any)
  handlers.push({ event, fn })
}
function guard(): any { return entitySystem.get('character', GUARD) as any }
const now = (): number => gameTimeToTotalMinutes(gameContext.getContext().time)

beforeAll(async () => { await bootTestPlugins('test-mod') })

beforeEach(async () => {
  gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
  await apiSystem.call('map', 'teleport', { actorId: GUARD, target: 'town_square', atMinutes: now(), reason: 'test_reset' })
  guard().sp_flag = { ...(guard().sp_flag ?? {}), is_follow: 0, offline: false, imprisonment: false }
  guard().ai_behavior = { id: 'wait', type: 'wait', start_time: now(), duration: 600 }
  errorReporter.clear()
})

afterEach(() => { for (const { event, fn } of handlers.splice(0)) eventBus.off(event as any, fn as any) })

describe('npc travel', () => {
  it('move 行为出发进入旅行，ETA 前不占地，到达时由 map:arrived 广播且只发一次', async () => {
    const arrived: { payload: any; location: string | null; travel: any }[] = []
    listen('map:arrived', (p) => {
      if (p.actorId === GUARD) arrived.push({ payload: p, location: guard().current_location, travel: guard().travel })
    })
    const oldArrived: any[] = []
    listen('npc:arrived', (p: any) => oldArrived.push(p))

    await apiSystem.call('npc-ai', 'setBehavior', GUARD, 'move', { to: 'tavern' })
    expect(guard().current_location).toBeNull()
    expect(guard().travel).toMatchObject({
      origin: 'town_square', destination: 'tavern', route: ['town_square_tavern:forward'], startedAt: now(), arriveAt: now() + 5,
    })

    await gameContext.advanceTime(4)
    expect(guard().current_location).toBeNull()
    expect(arrived).toHaveLength(0)

    await gameContext.advanceTime(1)
    expect(arrived).toHaveLength(1)
    expect(arrived[0]).toMatchObject({
      payload: { actorId: GUARD, from: 'town_square', to: 'tavern', method: 'travel', reason: 'eta' },
      location: 'tavern',
      travel: null,
    })
    expect(oldArrived).toHaveLength(0)
  })

  it('旧行为块已到期但出发时间在过去时，结算后已抵达且不滞留过期旅行', async () => {
    const base = now()
    const arrived: any[] = []
    listen('map:arrived', (p) => { if (p.actorId === GUARD) arrived.push(p) })
    guard().ai_behavior = { id: 'wait', type: 'wait', start_time: base - 10, duration: 5 }
    await apiSystem.call('map', 'teleport', { actorId: GUARD, target: 'tavern', atMinutes: base, reason: 'test_place' })
    // 8:00 旧块到期后 AI 从 tavern 走回 town_square（5 分钟），随后时间推进 10 分钟
    await gameContext.advanceTime(10)
    expect(arrived.some(p => p.to === 'town_square')).toBe(true)
    expect(arrived.find(p => p.to === 'town_square')?.occurredAt).toBe(base)
    expect(guard().travel).toBeNull()
  })

  it('目标 region 的 default_entry 等于当前所在地：startTravel no-op 时生成 stay，不得报不可达/进入 wait', async () => {
    const events: any[] = []
    listen('map:departed', (p) => { if (p.actorId === GUARD) events.push(p) })
    listen('map:arrived', (p) => { if (p.actorId === GUARD) events.push(p) })
    errorReporter.clear()
    await apiSystem.call('npc-ai', 'setBehavior', GUARD, 'move', { to: 'town_area' })
    expect(guard().travel).toBeNull()
    expect(guard().current_location).toBe('town_square')
    expect(guard().ai_behavior).toMatchObject({ type: 'stay', duration: 30, target: 'town_area' })
    expect(events).toHaveLength(0)
    expect(errorReporter.getErrors().some(e => e.source === 'npc-ai-system' && String(e.message).includes('无法到达'))).toBe(false)
  })

  it('强制 setBehavior 覆盖正在旅行的角色时先取消旧旅行再开始新行为', async () => {
    await apiSystem.call('map', 'startTravel', { actorId: GUARD, target: 'tavern', atMinutes: now(), reason: 'npc_ai' })
    expect(guard().travel?.destination).toBe('tavern')
    await apiSystem.call('npc-ai', 'setBehavior', GUARD, 'wait', {})
    expect(guard().travel).toBeNull()
    expect(guard().current_location).toBe('town_square')
    expect(guard().ai_behavior.type).toBe('wait')
  })
})
```

同时在 `npc-ai-system.test.ts` 将原 `arrivedEvents` 监听改为 `map:arrived` 并按 `actorId` 收集；把“到达后继续工作”断言保留。测试还需断言 `settle-pass` 不再直接写位置：在 `guard` 的 `map:arrived` 监听中读取 `guard.current_location` 等于目标，事件结束后不依赖监听器补写。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/plugins/npc-ai-system/npc-travel.test.ts src/plugins/npc-ai-system/npc-ai-system.test.ts`
Expected: 失败，`moveHandler` 仍走 `findPath`、`setBehavior` 后没有 `travel`、`map:arrived` 未触发、`npc:arrived` 仍存在。

- [ ] **Step 3: 实现 NPC 旅行提交与到达流程**

`behavior-commit.ts` 实现：

```ts
import { apiSystem } from '../../core/api'
import { errorReporter } from '../../core/error-reporter'
import { nowMinutes, setBehaviorBlock } from './behavior-block'
import { reportUnreachable } from './behavior-handlers'
import type { BehaviorBlock } from './types'

export async function cancelActiveTravelForOverride(char: any, reason = 'behavior_override'): Promise<void> {
  if (!char?.travel) return
  const result = await apiSystem.call('map', 'cancelTravel', {
    actorId: char.id, atMinutes: nowMinutes(), reason,
  })
  if (!result?.ok) {
    errorReporter.report({
      source: 'npc-ai-system', severity: 'warning',
      message: `NPC '${char.id}' 覆盖行为取消失败的旅行时出错：${result?.reason ?? 'unknown'}`,
      suggestion: '检查 map-system 旅行状态是否一致；角色应先返回旅行起点再开始新行为',
    })
  }
}

export async function commitBehaviorBlock(char: any, block: BehaviorBlock): Promise<BehaviorBlock> {
  if (block.type !== 'move') {
    setBehaviorBlock(char, block)
    return block
  }
  const target = block.move_final_target ?? block.target
  if (!target || !char.current_location) {
    const wait = waitFallback(block.start_time, 'move_no_origin')
    setBehaviorBlock(char, wait)
    return wait
  }
  const started = await apiSystem.call('map', 'startTravel', {
    actorId: char.id, target, atMinutes: block.start_time, reason: 'npc_ai',
  })
  if (!started?.ok) {
    reportUnreachable(char.id, target, started?.reason ?? 'start_failed')
    const wait = waitFallback(block.start_time, target)
    setBehaviorBlock(char, wait)
    return wait
  }
  if (started.travel === null) {
    // 目标经 region 解析后等于当前所在地等零移动：不是缺路，不报不可达
    const stay: BehaviorBlock = {
      id: block.id,
      type: 'stay',
      start_time: block.start_time,
      duration: 30,
      target: block.target,
      ...(block.params ? { params: { ...block.params } } : {}),
    }
    setBehaviorBlock(char, stay)
    return stay
  }
  const next: BehaviorBlock = {
    ...block,
    duration: started.travel.arriveAt - block.start_time,
    target: started.travel.destination,
    move_final_target: started.travel.destination,
  }
  setBehaviorBlock(char, next)
  return next
}

function waitFallback(startTime: number, target?: string): BehaviorBlock {
  return { id: 'wait', type: 'wait', start_time: startTime, duration: 30, ...(target ? { target } : {}) }
}
```

`behavior-handlers.ts`：
- 删除 `findPath` 与 `apiSystem` 调用；`moveHandler`：

```ts
export async function moveHandler(ctx: HandlerContext): Promise<BehaviorBlock> {
  const to = ctx.params.to as string | undefined
  if (!to) { /* 保留原 wait 30 + 参数缺失报告 */ }
  if (!ctx.char.current_location) {
    return { id: ctx.spec.type, type: 'wait', start_time: ctx.start_time, duration: 30, ...(to ? { target: to } : {}) }
  }
  if (ctx.char.current_location === to) {
    return { id: ctx.spec.type, type: 'stay', start_time: ctx.start_time, duration: 30, target: to }
  }
  return { id: ctx.spec.type, type: 'move', start_time: ctx.start_time, duration: 0, target: to, move_final_target: to }
}
```

（保留 `reportUnreachable` 的导出和去重 Set；`resetBehaviorHandlers` 清空 Set。）`socializeHandler` 删除 `findPath`，目标人物 `current_location` 为 null（正在旅行）时按无位置返回 stay；否则返回 `move` block（`move_final_target: targetLoc`, `params:{to: targetCharId}`），实际路线由 commit 规划。`types.ts` 删除 `move_path` 字段；`BehaviorBlock.duration` 仍为数字，move block 在 commit 前 duration 为 0，commit 失败时设置 fallback wait 并保持 30 分钟等待。

`settle-pass.ts`：
- 开头：
```ts
const now = nowForSettle()
if (apiSystem.has('map', 'settleTravel')) {
  try { await apiSystem.call('map', 'settleTravel', now) }
  catch (error) {
    errorReporter.report({ source: 'npc-ai-system', severity: 'warning', message: `NPC 结算前旅行到达处理失败：${error instanceof Error ? error.message : String(error)}`, suggestion: '检查 map-system 的 settleTravel 与当前旅行记录' })
  }
}
```
- `decideNext` 中 handler 返回后：
```ts
const fromLocation = typeof char.current_location === 'string' ? char.current_location : null
const block = await handler(ctx)
const committed = await commitBehaviorBlock(char, block)
await announceBehavior(char, committed, fromLocation)
```
- `setBehavior`（index.ts）先 `await cancelActiveTravelForOverride(char, 'behavior_override')`，handler 后调用 `commitBehaviorBlock`，再发 `npc:behavior_started`（带 `fromLocation`）与 narrative/character changed；注意 `setBehavior` 的 `fromLocation` 在取消旅行之前捕获；失败 fallback 也走 announce。
- `settleCompletion` 删除 `if (block.type === 'move' ...)` 整段位置写入、`npc:arrived` 与 `character:changed`；仅保留 `on_complete_effects` 逻辑（同地点判断用当前 `current_location`；此时旅行到达已由 map 提交）。
- `nearbyLocations`：
```ts
if (apiSystem.has('map', 'listEdgesFrom')) {
  try {
    const edges = await apiSystem.call('map', 'listEdgesFrom', loc.id) as { to?: string }[]
    for (const edge of edges) if (typeof edge.to === 'string') result.add(edge.to)
  } catch { /* map 不可用只保留玩家所在地 */ }
}
```
- `announceBehavior(char, block, fromLocation)` payload 加 `fromLocation`；`narrateBehaviorStart(char, block, fromLocation)` 用 `fromLocation` 与玩家 `gameContext.location?.id` 比较。`random-event-system/index.ts` 的 `npc:behavior_started` 分支把 `npc?.current_location` 改为 `payload?.fromLocation ?? npc?.current_location`。

`npc-ai-system/index.ts` 数据校验中 `mod.locations?.has(x)` 全部换成：

```ts
const hasPlace = (id: unknown): boolean =>
  typeof id === 'string' && !!apiSystem.callSync('map', 'getPlace', id)
```

用于 work place、entertainment place、time_rules target 三处；错误建议改为“检查 map-system 的 places/regions/edges 定义”。

- [ ] **Step 4: 运行 NPC 测试与类型检查**

Run: `npx vitest run src/plugins/npc-ai-system/npc-travel.test.ts src/plugins/npc-ai-system/npc-ai-system.test.ts src/plugins/npc-ai-system/target-search.test.ts src/plugins/random-event-system/random-event-system.test.ts`
Expected: 全部通过；`npc-travel.test.ts` 的 4 个用例通过（含 region 零移动 stay 用例）；无 `npc:arrived` 断言。

Run: `npm run typecheck`
Expected: 退出码 0。

- [ ] **Step 5: 提交**

```bash
git add src/plugins/npc-ai-system/behavior-commit.ts src/plugins/npc-ai-system/npc-travel.test.ts \
  src/plugins/npc-ai-system/behavior-handlers.ts src/plugins/npc-ai-system/settle-pass.ts \
  src/plugins/npc-ai-system/index.ts src/plugins/npc-ai-system/types.ts src/plugins/npc-ai-system/narrative.ts \
  src/plugins/npc-ai-system/npc-ai-system.test.ts \
  src/plugins/random-event-system/index.ts src/plugins/random-event-system/random-event-system.test.ts
git commit -m "feat(npc-ai): run NPC movement through abstract travel and map arrivals"
```

---

### Task 4: Save/restore recovery, one-time legacy move migration, and restore hook ordering

**Files:**
- Modify: `src/core/save-system.ts`
- Modify: `src/core/save-system.test.ts`
- Modify: `src/core/core-resettables.ts`
- Modify: `src/plugins/map-system/index.ts`
- Create: `src/plugins/map-system/recovery.ts`
- Create: `src/plugins/map-system/recovery.test.ts`

**Consumes / Produces:**
- Consumes: Task 1 的 `restorePresenceState`（内部提交函数）、`TravelState`、`getPresence`、`getMapWorld` / `catalog.getPlace` / `graph.getEdge`、`TravelFailure` 语义；`save-system` 的 `restoreFromSave` 顺序；`modLoader.getMod()?.startingLocation` / `playerCharacter`；`errorReporter`。
- Produces:
  - core `save-system.ts` 通用 `registerRestoreHook({ id, order, run })` / `clearRestoreHooks()`；`restoreFromSave` 在角色注册、时间/玩家恢复、`gameStateProviders` 恢复之后，`game:load` 事件之前，按 `order` 升序、同序按 id 字典序 `await` 运行所有 restore hook；hook 异常被隔离并 `errorReporter.report`，不阻断读档。`core-resettables.ts` 登记清理 restore hooks（`save-restore-hooks`，test/mod-switch）。
  - `recovery.ts`：`recoverSavedPresence({ characters, nowMinutes, modName, startingLocation, playerId })`；`recoverCharacterPresence(char, ctx)`；严格校验 route edgeId 链；旧档移动一次性取消；修复非法位置；不发射 `map:*` / `character:changed` / 口上 / 任务事件。`MapPresence` 语义保持：无 travel 且 `current_location` 为 `null`/`undefined` 的普通 NPC 保持 `unplaced`（不报错、不 fallback）；仅玩家 `unplaced` 时按合法 `startingLocation` 恢复；只有非空且非合法 place 的 `current_location` 才进入 fallback 并报错。恢复活动旅行时深拷贝 `route`，保留原 `TravelState.id` 不重编号。
  - map-system `onEnable` 注册 `registerRestoreHook({ id: 'map-travel-recovery', order: 100, run: ({ data, nowMinutes }) => recoverSavedPresence({ characters: data.characters, nowMinutes, modName, startingLocation: mod.startingLocation ?? null, playerId: mod.playerCharacter ?? null }) })`。
  - 恢复诊断格式：`errorReporter.report({ source: 'map-system', severity: 'error'|'warning', file: 'save:<modName>', message: ... })`，message 必须包含角色 id、原路线/端点与具体原因；非法路线进入 fallback 前先报告，旧 `move_path` 取消报告 warning，不静默。

- [ ] **Step 1: 写失败测试（存读档时间边界、非法路线 fallback、旧移动迁移、hook 顺序与无事件）**

在 `src/core/save-system.test.ts` 增加 hook 顺序测试（可用内存 provider + restore hook）：

```ts
it('restore hooks 在 gameState provider 之后、game:load 之前按 order 执行', async () => {
  const order: string[] = []
  registerGameStateProvider({ id: 'test-provider', serialize: () => ({}), restore: () => { order.push('provider') } })
  registerRestoreHook({ id: 'late', order: 20, run: () => { order.push('hook:late') } })
  registerRestoreHook({ id: 'early', order: 10, run: () => { order.push('hook:early') } })
  const onLoad = () => { order.push('game:load') }
  eventBus.on('game:load', onLoad)
  try {
    await restoreFromSave(makeSaveData({ gameState: { 'test-provider': {} } }))
    expect(order).toEqual(['provider', 'hook:early', 'hook:late', 'game:load'])
  } finally {
    eventBus.off('game:load', onLoad)
    clearRestoreHooks()
  }
})
```

在 `src/plugins/map-system/recovery.test.ts` 写恢复用例（bootTestPlugins 后构造 SaveData / 直接调用恢复入口并验证事件计数）：

```ts
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { eventBus } from '../../core/event-bus'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { restoreFromSave, type SaveData } from '../../core/save-system'

const at = (hour: number, minute = 0): number => gameTimeToTotalMinutes({ year: 1, month: 1, day: 1, hour, minute })
const captured: any[] = []
const onArrived = (p: any) => { captured.push(p) }

beforeAll(async () => { await bootTestPlugins('test-mod'); eventBus.on('map:arrived', onArrived) })
afterEach(() => { captured.length = 0; errorReporter.clear() })
beforeEach(() => { captured.length = 0; errorReporter.clear() })

function saveWith(characters: any[], minute = 10): SaveData {
  return {
    modId: 'test-mod', modVersion: '1.0.0',
    gameTime: { minute, hour: 8, day: 1, month: 1, year: 1 },
    characters: characters.map((c) => ({ id: 'player', name: '玩家', base: {}, current_location: 'town_square', ...c })),
    gameState: {}, uiState: { foldStates: {} },
  }
}

describe('map travel recovery', () => {
  it('未过 ETA 保留旅行（保留 id、深拷贝 route）；已过 ETA 在读档时静默抵达且不发射 map 事件', async () => {
    const activeTravel = { id: 't1', origin: 'town_square', destination: 'prison_cell_2', route: ['town_square_detention:forward', 'detention_prison_cell_2:forward'], startedAt: at(8, 0), arriveAt: at(8, 35) }
    const active = { id: 'npc_active', name: '途中', base: {}, current_location: null, travel: activeTravel }
    const expired = { id: 'npc_expired', name: '逾期', base: {}, current_location: null,
      travel: { id: 't2', origin: 'town_square', destination: 'tavern', route: ['town_square_tavern:forward'], startedAt: at(7, 55), arriveAt: at(8, 0) } }
    const data = saveWith([{ id: 'player' }, active, expired], 10)
    // 当前 8:10：active ETA 8:35 未到期，expired ETA 8:00 已到期
    await restoreFromSave(data)
    const restoredActive = entitySystem.get('character', 'npc_active') as any
    expect(restoredActive.current_location).toBeNull()
    expect(restoredActive.travel).toMatchObject({ id: 't1', destination: 'prison_cell_2' })
    expect(restoredActive.travel.route).not.toBe(activeTravel.route)
    expect(restoredActive.travel.route).toEqual(activeTravel.route)
    expect((entitySystem.get('character', 'npc_expired') as any).current_location).toBe('tavern')
    expect((entitySystem.get('character', 'npc_expired') as any).travel).toBeNull()
    expect(captured).toHaveLength(0)
  })

  it('无 travel 的 null/undefined 位置：普通 NPC 保持 unplaced；玩家按合法 startingLocation 恢复；不误报非法位置', async () => {
    const unplacedNull = { id: 'npc_unplaced_null', name: '未落位空值', base: {}, current_location: null }
    const unplacedUndefined = { id: 'npc_unplaced_undefined', name: '未落位缺省', base: {} }
    const playerUnplaced = { id: 'player', name: '玩家', base: {}, current_location: null }
    await restoreFromSave(saveWith([playerUnplaced, unplacedNull, unplacedUndefined], 10))
    for (const id of ['npc_unplaced_null', 'npc_unplaced_undefined']) {
      const char = entitySystem.get('character', id) as any
      expect(char.current_location).toBeNull()
      expect(char.travel).toBeNull()
    }
    expect((entitySystem.get('character', 'player') as any).current_location).toBe('town_square')
    const errors = errorReporter.getErrors().filter(e => e.source === 'map-system')
    expect(errors.some(e => String(e.message).includes('npc_unplaced_'))).toBe(false)
    expect(captured).toHaveLength(0)
  })

  it('非法路线/失效终点报告角色、路线、原因，并按原起点→家→起始地点修复实体位置', async () => {
    const bad = { id: 'npc_bad', name: '坏路线', base: {}, current_location: null,
      behavior: { home_locations: { tavern: 1 } },
      travel: { id: 't3', origin: 'town_square', destination: 'tavern', route: ['removed-edge:forward'], startedAt: at(8, 0), arriveAt: at(8, 5) } }
    const missingHome = { id: 'npc_start_fallback', name: '起始兜底', base: {}, current_location: 'removed_place',
      behavior: { home_locations: { removed_home: 1 } } }
    await restoreFromSave(saveWith([{ id: 'player' }, bad, missingHome], 10))
    const repaired = entitySystem.get('character', 'npc_bad') as any
    expect(repaired.travel).toBeNull()
    expect(repaired.current_location).toBe('tavern')
    const errors = errorReporter.getErrors().filter(e => e.source === 'map-system')
    expect(errors.some(e => String(e.message).includes('npc_bad') && String(e.message).includes('removed-edge:forward'))).toBe(true)
    expect((entitySystem.get('character', 'npc_start_fallback') as any).current_location).toBe('town_square')
    expect(captured).toHaveLength(0)
  })

  it('旧档未完成 move_path 一次性取消在记录起点，不猜新边并清空旧字段', async () => {
    const legacy = {
      id: 'npc_old_move', name: '旧移动', base: {}, current_location: 'town_square',
      ai_behavior: { id: 'move', type: 'move', start_time: at(8, 0), duration: 5, move_path: ['tavern', 'prison_cell_2'], move_final_target: 'prison_cell_2' },
    }
    await restoreFromSave(saveWith([{ id: 'player' }, legacy], 10))
    const moved = entitySystem.get('character', 'npc_old_move') as any
    expect(moved.current_location).toBe('tavern')
    expect(moved.ai_behavior).toMatchObject({ type: 'wait', duration: 0 })
    expect(moved.ai_behavior.move_path).toBeUndefined()
    expect(moved.ai_behavior.move_final_target).toBeUndefined()
    expect(captured).toHaveLength(0)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/save-system.test.ts src/plugins/map-system/recovery.test.ts`
Expected: 失败，`registerRestoreHook` / `recovery.ts` 不存在，非法旅行未被修复，旧 `move_path` 仍在。

- [ ] **Step 3: 实现 restore hook 与地图恢复**

`save-system.ts` 注册表与执行顺序：

```ts
export interface RestoreHook {
  id: string
  order?: number
  run: (input: { data: SaveData; nowMinutes: number }) => void | Promise<void>
}
const restoreHooks = new Map<string, RestoreHook>()
export function registerRestoreHook(hook: RestoreHook): void {
  if (restoreHooks.has(hook.id)) {
    const existing = restoreHooks.get(hook.id)!
    if (existing.run !== hook.run) restoreHooks.set(hook.id, hook)
  } else {
    restoreHooks.set(hook.id, hook)
  }
}
export function clearRestoreHooks(): void { restoreHooks.clear() }
```

在 `restoreFromSave` 中，恢复 gameState providers 之后、`gameContext.setCompletedScenes`/`game:load` 之前（保持现有 completedScenes 位置不影响 hook）：
```ts
const restoreHooksSorted = [...restoreHooks.values()].sort((a, b) =>
  (a.order ?? 1000) - (b.order ?? 1000) || a.id.localeCompare(b.id))
for (const hook of restoreHooksSorted) {
  try {
    await hook.run({ data, nowMinutes: gameTimeToTotalMinutes(data.gameTime) })
  } catch (error) {
    errorReporter.report({
      source: 'save-system', severity: 'warning',
      message: `读档恢复 hook '${hook.id}' 失败：${error instanceof Error ? error.message : String(error)}`,
      suggestion: '检查该 hook 的恢复逻辑；其他 hook 与读档流程继续执行',
    })
  }
}
```
注意：现有 `restoreFromSave` 中 `gameStateProviders` 恢复循环在 `game:load` 之前；map hook 必须在这些 provider 恢复之后、`game:load` 之前。`core-resettables.ts` 登记 `clearRestoreHooks` 并 import。

`recovery.ts` 的核心逻辑（必须真正实现 `validateTravel` 全链路校验）：

```ts
interface RecoveryContext {
  world: CompiledMap
  modName: string
  nowMinutes: number
  startingLocation: string | null
  playerId: string | null
}

function copyTravel(travel: TravelState): TravelState {
  return { ...travel, route: [...travel.route] }
}

function bestHomePlace(char: any, world: CompiledMap): string | null {
  const home = char?.behavior?.home_locations as Record<string, number> | undefined
  if (!home) return null
  const sorted = Object.entries(home)
    .filter(([id]) => !!world.catalog.getPlace(id))
    .sort((a, b) => (Number(b[1]) - Number(a[1])) || a[0].localeCompare(b[0]))
  return sorted[0]?.[0] ?? null
}

function fallbackPlace(char: any, ctx: RecoveryContext, hadOrigin: string | null): string | null {
  const candidates = [hadOrigin, bestHomePlace(char, ctx.world), ctx.startingLocation]
  for (const id of candidates) {
    if (typeof id === 'string' && ctx.world.catalog.getPlace(id)) return id
  }
  return null
}

function validateRoute(travel: any, world: CompiledMap): string | null {
  if (!travel || typeof travel !== 'object') return 'travel 不是对象'
  for (const key of ['id', 'origin', 'destination'] as const) {
    if (typeof travel[key] !== 'string' || travel[key].trim() === '') return `缺少 ${key}`
  }
  if (!Number.isInteger(travel.startedAt) || !Number.isInteger(travel.arriveAt) || travel.startedAt < 0 || travel.arriveAt < travel.startedAt) {
    return 'startedAt/arriveAt 非法'
  }
  if (!world.catalog.getPlace(travel.origin)) return `起点 '${travel.origin}' 不是合法 place`
  if (!world.catalog.getPlace(travel.destination)) return `终点 '${travel.destination}' 不是合法 place`
  if (!Array.isArray(travel.route) || travel.route.length === 0) return 'route 为空'
  let cursor = travel.origin
  let total = 0
  for (const edgeId of travel.route) {
    const edge = typeof edgeId === 'string' ? world.graph.getEdge(edgeId) : null
    if (!edge) return `route 含不存在的 edgeId '${String(edgeId)}'`
    if (edge.from !== cursor) return `route 在 edge '${edgeId}' 处不连续（期望 from='${cursor}'，实际 '${edge.from}'）`
    cursor = edge.to
    total += edge.timeCost
  }
  if (cursor !== travel.destination) return `route 终点 '${cursor}' 与 destination '${travel.destination}' 不一致`
  if (travel.arriveAt - travel.startedAt !== total) return `ETA 与路线总耗时不一致（期望 ${total}）`
  return null
}
```

`recoverCharacterPresence` 顺序：
1. 若 `char.sp_flag?.offline`：`restorePresenceState(char, { location: null, travel: null })` 直接返回（离线优先，不发事件）。
2. 旧移动检测：`char.ai_behavior?.type === 'move' && (Array.isArray(char.ai_behavior.move_path) || char.ai_behavior.move_final_target)`：
   - `recordedStart = Array.isArray(move_path) && typeof move_path[0] === 'string' ? move_path[0] : null`；`start = ctx.world.catalog.getPlace(recordedStart) ? recordedStart : (validPlace(char.current_location) ?? fallbackPlace(...))`；
   - 清 `travel`；`restorePresenceState(char,{location:start,travel:null})`；删除 `move_path` 与 `move_final_target`；`char.ai_behavior = { id: '__move_recovered__', type: 'wait', start_time: ctx.nowMinutes, duration: 0 }`；同步 `char.state = 'wait'`、`char.current_behavior = char.ai_behavior.id`；
   - `errorReporter.report({ source:'map-system', severity:'warning', file:\`save:${ctx.modName}\`, message:\`角色 '${char.id}' 的旧档未完成移动已取消在 '${start ?? 'unplaced'}'（原 move_path=${JSON.stringify(move_path)}）\`, suggestion:'旧节点序列不映射为新边；下一次 NPC 结算会按新地图重新寻路' })`；返回（不再处理 travel）。
3. 有 `char.travel`：
   - `const issue = validateRoute(travel, ctx.world)`；
   - `issue` 非空：`errorReporter.report({ severity:'error', file:\`save:${ctx.modName}\`, message:\`角色 '${char.id}' 的旅行无效：${issue}；route=${JSON.stringify(travel.route)}；origin=${String(travel.origin)} destination=${String(travel.destination)}\`, suggestion:'按原起点→合法家地点→模组起始地点恢复，并修复导致 invalid 的地图/save 数据' })`；`const target = fallbackPlace(char, ctx, validPlace(travel.origin) ? travel.origin : null)`；`restorePresenceState(char,{location:target,travel:null})`；返回。
   - `valid`：若 `char.current_location` 同时存在，先 report warning `旅行与驻留位置同时存在，按旅行记录修正`（不必阻断）；若 `ctx.nowMinutes >= travel.arriveAt`：`restorePresenceState(char,{location:travel.destination,travel:null})`；否则 `restorePresenceState(char,{location:null,travel:copyTravel(travel)})`；返回。`copyTravel` 必须返回 `{ ...travel, route: [...travel.route] }`，保留 `travel.id` 与时间字段，不重编号、不与存档源对象共享 route 数组。
4. 无 travel：
   - 若 `current_location` 是合法非空 place：保留，确保 `travel` 为 null（若旧值 undefined 归一化为 null）；返回。
   - 若 `current_location === null || current_location === undefined`：普通 NPC 保持 `unplaced`：`restorePresenceState(char,{location:null,travel:null})`，不报错、不落位。玩家（`char.id === ctx.playerId`）若 `ctx.startingLocation` 是合法 place 则落位到该起点，否则保持 unplaced；该玩家规则是明确的 old-save 迁移契约，不扩展到 NPC。
   - 仅当 `current_location` 是非空非法值（例如已删除的 place ID 或 region ID）：`target = fallbackPlace(char, ctx, null)`；`restorePresenceState(char,{location:target,travel:null})`；`errorReporter.report({ source:'map-system', severity:'error', file:\`save:${ctx.modName}\`, message:\`角色 '${char.id}' 的位置 '${String(char.current_location)}' 不是合法 place，已恢复到 '${target ?? 'unplaced'}'\`, suggestion:'检查存档来源与地图迁移；必要时修正存档或模组起始地点' })`。
5. 恢复全程使用 `restorePresenceState`（Task 1 内部 helper，只写两个字段、不触碰 outbox）；不要调用 `teleport` / `settleTravel` / `eventBus.emit`。`recoverSavedPresence` 遍历 `data.characters` 调用上述逻辑；在 map `onEnable` 注册 restore hook，读取 `modLoader.getMod()` 的 `startingLocation`。

- [ ] **Step 4: 运行恢复相关测试与类型检查**

Run: `npx vitest run src/core/save-system.test.ts src/plugins/map-system/recovery.test.ts src/plugins/map-system/travel.test.ts`
Expected: 全部通过；恢复测试捕获 `map:arrived` 数量为 0；非法路线错误信息包含角色与 route 边 ID；null/undefined 的普通 NPC 位置保持 unplaced 且无 map-system error；恢复后的活动旅行 id 不变且 route 为新数组。

Run: `npm run typecheck`
Expected: 退出码 0。

- [ ] **Step 5: 提交**

```bash
git add src/core/save-system.ts src/core/save-system.test.ts src/core/core-resettables.ts \
  src/plugins/map-system/recovery.ts src/plugins/map-system/recovery.test.ts src/plugins/map-system/index.ts
git commit -m "feat(map): recover abstract travel and legacy moves on save restore"
```

---

### Task 5: Character lifecycle, confinement, and new-game initialization migrate to map-owned placement

**Files:**
- Modify: `src/plugins/character-system/index.ts`
- Modify: `src/plugins/character-system/character-system.test.ts`
- Modify: `src/plugins/character-system/plugin.toml`
- Modify: `src/plugins/map-system/plugin.toml`
- Modify: `src/plugins/confinement-system/index.ts`
- Modify: `src/plugins/confinement-system/prisoner.ts`
- Modify: `src/plugins/confinement-system/warden.ts`
- Modify: `src/plugins/confinement-system/escape.ts`
- Modify: `src/plugins/confinement-system/confinement-system.test.ts`
- Modify: `src/ui/services/character-creation.ts`
- Modify: `src/plugins/new-game-flow.test.ts`
- Modify: `src/core/boot.ts`
- Modify: `src/plugins/boot-smoke.test.ts`

**Consumes / Produces:**
- Consumes: Task 1 的 `map.placeActor` / `map.leaveWorld` / `map.teleport` / `map.listPlaces`；Task 1 的 `map.listPlaces({ tag })` 目录查询；`character-system` 的 `initLocations` / `setOffline` / `setOnline` / `spawnCharacter` 调用方；`gameContext` 派生 location resolver（Task 2）；confinement 现有流程与状态。
- Produces:
  - `character-system` 不再包含任何生产 `current_location =` 赋值：`initCharacterLocations`、`setOffline`、`setOnline`、`spawnCharacter` 全部通过 `apiSystem.call('map', ...)` 提交；`character.moveTo` API 删除（强制移动统一走 `map.teleport`）。`initLocations` 可异步并返回 Promise。
  - `character-system` / `map-system` 的 `data_dependencies` 调整：`map-system` 的 `depends_on` 去掉 `characters:initialized`（提供 `map:loaded`）；`character-system` 增加 `depends_on = ["map:loaded"]`（保留 `provides = ["characters:initialized"]`），使 `map` API 在 `character-system.onEnable` 前注册。其他依赖 `map:loaded` / `characters:initialized` 的插件不变。
  - 初始化规则：offline 跳过；已有合法当前位置/旅行跳过；否则选合法 home 最高权重（权重相同按地点 id 字典序）后 fallback 到玩家 `mod.startingLocation`（仅玩家）；无合法目标保持 `unplaced` 且不写位置。`setOnline` 目标为指定地点或 home 最高权重；无合法目标时保持 `offline=true` 并报告 `errorReporter`（不静默把角色放到非法地点）。`setOffline` 先 `map.leaveWorld` 再置 `sp_flag.offline=true`、发 `character:offline` / `character:changed`。
  - `spawnCharacter` 变为异步 API：注册时 `current_location: null, travel: null`；注册后 `map.placeActor`；失败 `entitySystem.unregister('character', id)`、report error、返回 `null`。
  - `character-creation.ts` 不再调用 `gameContext.setLocation` 或读取 `mod.locations`；`initWorldAndEnter` 在 `character.initLocations` 后读取派生 `ctx.location`（玩家已被放到起始地点）；`new-game-flow.test.ts` 断言玩家实体 `current_location === 'town_square'` 且 `gameContext.getContext().location.id === 'town_square'`。
  - `boot.ts` 删除 `applyInitialLocation`（派生 location 不再需要预置 core location）；`boot-smoke.test.ts` / `new-game-flow.test.ts` 按派生位置断言。
  - 异步调用方核对（只读搜索已确认，避免仅靠 typecheck 收尾）：生产代码中的所有 `initLocations` / `spawnCharacter` / `setOffline` / `setOnline` 调用均已 `await`，本 Task 保持其 `Promise` 返回类型并纳入回归：`src/ui/services/character-creation.ts`（`await apiSystem.call('character','initLocations')`）、`src/plugins/quest-system/runtime.ts`（`const id = await apiSystem.call('character','spawnCharacter', ...)`）、`src/plugins/confinement-system/index.ts`（`await setOffline` / `await setOnline`）、`src/plugins/confinement-system/escape.ts`（`await setOffline` / `await setOnline`）；`confinement-system/{prisoner,warden,index}.ts` 的 `character.moveTo` 均在 Task 5 改为已 `await` 的 `map.teleport`。已有或新增测试调用 `charApi.setOffline` / `charApi.setOnline` / `charApi.initLocations` 的 `character-system.test.ts` 全部改为 `await`；`apiSystem.call('character', ...)` 测试调用已 `await`。不新增 `callSync('character', ...)` 用法。
  - 监禁系统：`confinement-system` 内所有 `mod.locations` 遍历改为 `apiSystem.callSync('map','listPlaces', { tag })`（或一次性取 `listPlaces()` 后按 tag 过滤）；所有释放/换任/抓回/调教准备的强制移动改为 `await apiSystem.call('map','teleport',{ actorId, target, atMinutes, reason })`，reason 分别为 `'confinement_release'` / `'confinement_warden'` / `'confinement_recapture'` / `'confinement_prepare'`；不保留直接写 `current_location` 的 catch 兜底，失败时 `errorReporter` 报告并保持流程不产生错误位置。`getUnusedPrisonCell` / `findWardenRestLocation` / `pickHideout` / `trainingRoom` 均从地图目录查询，不再读 `mod.locations`。

- [ ] **Step 1: 写失败测试（离线取消旅行、在线放置、无直接写、监禁 teleport 原因、初始化起始地点）**

先运行只读调用方核对并确认输出与上面的审计一致：

```bash
rg -n "apiSystem\\.(call|callSync)\\('character', '(initLocations|spawnCharacter|setOffline|setOnline|moveTo)'" src mods --glob '*.ts' --glob '*.vue' --glob '*.js'
rg -n "charApi\\.(initLocations|setOffline|setOnline|moveTo)" src --glob '*.test.ts'
```

Expected：第一条只列出已带 `await` 的生产调用与测试调用；第二条只列出 `character-system.test.ts`（该文件在下面重写为全部 `await`）。若出现未 `await` 的生产调用，必须在同一 Task 先改为 `await` 并加入对应 Files 与提交清单后再继续。

在 `src/plugins/character-system/character-system.test.ts` 增加/改写为真实插件集成（使用 `bootTestPlugins`，不再用只 mock `api.call` 的旧 stub）：

```ts
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'

describe('character lifecycle via map api', () => {
  beforeAll(async () => { await bootTestPlugins('test-mod') })

  it('setOffline 取消进行中的旅行且不进入任何地点', async () => {
    const char = entitySystem.get('character', 'test_girl') as any
    const at = gameTimeToTotalMinutes(gameContext.getContext().time)
    await apiSystem.call('map', 'startTravel', { actorId: 'test_girl', target: 'tavern', atMinutes: at, reason: 'test' })
    const arrived: any[] = []
    const handler = (p: any) => { if (p.actorId === 'test_girl') arrived.push(p) }
    eventBus.on('map:arrived', handler)
    await apiSystem.call('character', 'setOffline', 'test_girl', 'bagged')
    eventBus.off('map:arrived', handler)
    expect(char.current_location).toBeNull()
    expect(char.travel).toBeNull()
    expect(char.sp_flag.offline).toBe(true)
    expect(arrived).toHaveLength(0)
  })

  it('setOnline 经 map.placeActor 落位，并保持 offline 标记与事件顺序', async () => {
    const char = entitySystem.get('character', 'test_girl') as any
    await apiSystem.call('character', 'setOnline', 'test_girl', 'tavern')
    expect(char.sp_flag.offline).toBe(false)
    expect(char.current_location).toBe('tavern')
    expect(gameContext.getContext().location?.id).not.toBe('tavern') // 玩家仍在 town_square
  })
})
```

在 `confinement-system.test.ts` 把“集成：装袋→投牢→释放”用例改为走真实 `map` 传送并断言事件：

```ts
it('释放囚犯使用 map.teleport 并发出 teleport 到达事件', async () => {
  const player = entitySystem.get('character', gameContext.getContext().player!.id) as any
  entitySystem.register('character', 'release_victim', {
    id: 'release_victim', name: 'release_victim', base: { hp: 100, mp: 50 },
    abilities: {}, talents: {}, sp_flag: {}, current_location: 'town_square',
    behavior: { home_locations: { tavern: 1 } },
  })
  const victim = entitySystem.get('character', 'release_victim') as any
  player.inventory = [{ itemId: '携袋', count: 1 }]
  await apiSystem.call('map', 'teleport', {
    actorId: player.id, target: 'prison_cell_1', atMinutes: gameTimeToTotalMinutes(gameContext.getContext().time), reason: 'test_place',
  })
  await apiSystem.call('effect-system', 'execute', [{ type: 'confinement_bagging', params: {} }], {
    sourceId: player.id, _targetIds: ['release_victim'], gameStore: { player },
  })
  await apiSystem.call('effect-system', 'execute', [{ type: 'confinement_put_into_prison', params: {} }], {
    sourceId: player.id, _targetIds: ['release_victim'], gameStore: { player, location: { id: 'prison_cell_1' } },
  })
  expect(victim.current_location).toBe('prison_cell_1')

  const arrived: any[] = []
  const handler = (p: any) => { if (p.actorId === 'release_victim') arrived.push(p) }
  eventBus.on('map:arrived', handler)
  await apiSystem.call('effect-system', 'execute', [{ type: 'confinement_set_free', params: {} }], {
    sourceId: player.id, _targetIds: ['release_victim'], gameStore: { player },
  })
  eventBus.off('map:arrived', handler)
  expect(victim.current_location).toBe('tavern')
  expect(arrived.some(p => p.method === 'teleport' && p.reason === 'confinement_release' && p.to === 'tavern')).toBe(true)
  player.inventory = []
})
```

（测试夹具中可以在投牢前置直接构造“已在牢房”的状态；释放动作本身必须真实执行 effect 链，不用直接改 `current_location` 模拟释放。）

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/plugins/character-system/character-system.test.ts src/plugins/confinement-system/confinement-system.test.ts src/plugins/new-game-flow.test.ts`
Expected: 失败，character 仍在直接写 `current_location`、`setOnline` 仍同步赋值、监禁仍调用 `character.moveTo` / 兜底写 `current_location`、新游戏 `ctx.location` 仍依赖 core 预置。

- [ ] **Step 3: 实现生命周期与监禁迁移**

`character-system/index.ts` 关键实现：

```ts
async function chooseInitialPlace(char: any): Promise<string | null> {
  const home = pickBestHomeLocation(char)
  if (home) return home
  const mod = modLoader.getMod()
  return char.id === mod?.playerCharacter && typeof mod.startingLocation === 'string' ? mod.startingLocation : null
}

async function initCharacterLocations(): Promise<void> {
  for (const char of entitySystem.getAll('character') as any[]) {
    if (char?.sp_flag?.offline) continue
    if (char.travel || typeof char.current_location === 'string') continue
    const target = await chooseInitialPlace(char)
    if (!target) continue
    const res = await apiSystem.call('map', 'placeActor', { actorId: char.id, target, reason: 'init' })
    if (!res?.ok) {
      errorReporter.report({
        source: 'character-system', severity: 'warning',
        message: `初始化角色 '${char.id}' 位置到 '${target}' 失败：${res?.reason ?? 'unknown'}`,
        suggestion: '检查角色的 home_locations 与 mod starting_location 是否指向合法 place',
      })
    }
  }
}

export async function onEnable(ctx: PluginContext): Promise<void> {
  await initCharacterLocations()
  ctx.api.register('character', {
    getCharactersAt: (locationId: string) => entitySystem.getAll<CharacterEntity>('character').filter((c: any) => c.current_location === locationId),
    getLocation: (charId: string) => (entitySystem.get<CharacterEntity>('character', charId)?.current_location as string | null | undefined) ?? null,
    // ...既有 getAttribute/setField/getSex
    setOffline: async (charId: string, reason?: string): Promise<void> => {
      const char = entitySystem.get<CharacterEntity>('character', charId) as any
      if (!char || char.sp_flag?.offline) return
      const left = await apiSystem.call('map', 'leaveWorld', { actorId: charId, reason: reason ?? 'offline' })
      if (!left?.ok) {
        errorReporter.report({ source: 'character-system', severity: 'warning', message: `setOffline 失败：角色 '${charId}' 不存在`, suggestion: '检查角色 ID' })
        return
      }
      if (!char.sp_flag) char.sp_flag = {}
      char.sp_flag.offline = true
      eventBus.emit('character:offline', { id: charId, reason })
      eventBus.emit('character:changed', { id: charId })
    },
    setOnline: async (charId: string, locationId?: string): Promise<void> => {
      const char = entitySystem.get<CharacterEntity>('character', charId) as any
      if (!char || !char.sp_flag?.offline) return
      const target = locationId ?? pickBestHomeLocation(char)
      if (!target) {
        errorReporter.report({ source: 'character-system', severity: 'warning', message: `setOnline 失败：角色 '${charId}' 没有可用上线地点`, suggestion: '传入合法 place 或配置 behavior.home_locations' })
        return
      }
      char.sp_flag.offline = false
      const placed = await apiSystem.call('map', 'placeActor', { actorId: charId, target, reason: 'online' })
      if (!placed?.ok) {
        char.sp_flag.offline = true
        errorReporter.report({ source: 'character-system', severity: 'warning', message: `setOnline 放置失败：${placed?.reason ?? 'unknown'}`, suggestion: '检查目标是否为合法 place' })
        return
      }
      eventBus.emit('character:online', { id: charId })
      eventBus.emit('character:changed', { id: charId })
    },
    initLocations: async (): Promise<void> => { await initCharacterLocations() },
    spawnCharacter: async (templateId: string, atLocation: string, overrides?: Record<string, any>): Promise<string | null> => {
      // 既有模板查找/深合并保留；用对象字面量一次性构造初始快照，禁止后续直接赋值 current_location/travel
      const initial = { ...data, id, current_location: null, travel: null }
      finalizeCharacterData(initial as CharacterEntity, modLoader.getMod())
      entitySystem.register('character', id, initial)
      const placed = await apiSystem.call('map', 'placeActor', { actorId: id, target: atLocation, reason: 'spawn' })
      if (!placed?.ok) {
        entitySystem.unregister('character', id)
        errorReporter.report({ source: 'character-system', severity: 'error', message: `spawnCharacter 放置失败：${placed?.reason ?? 'unknown'}`, suggestion: '检查 atLocation 是否为合法 place' })
        return null
      }
      return id
    },
    // 删除 moveTo 方法
  })
}
```

`plugin.toml`：
```toml
# map-system/plugin.toml
[data_dependencies]
provides = ["map:loaded"]
depends_on = []

# character-system/plugin.toml
[data_dependencies]
provides = ["characters:initialized"]
depends_on = ["map:loaded"]
```
（保留各文件其余现有字段；同时把 map-system `events.listen` 从旧 `location:enter` 改为 `map:arrived`，character-system 的旧事件元数据删除，任务 6 再统一核对所有插件 toml。）

`confinement-system` 迁移模板：
```ts
const nowMinutes = (): number => gameTimeToTotalMinutes(gameContext.getContext().time)

async function moveByTeleport(actorId: string, target: string, reason: string): Promise<boolean> {
  const result = await apiSystem.call('map', 'teleport', {
    actorId, target, atMinutes: nowMinutes(), reason,
  })
  if (!result?.ok) {
    errorReporter.report({
      source: 'confinement-system', severity: 'warning',
      message: `强制传送 '${actorId}' 到 '${target}' 失败：${result?.reason ?? 'unknown'}`,
      suggestion: '检查目标地点是否为合法 place，且角色未被标记 offline',
    })
    return false
  }
  return true
}

function placesWithTag(tag: string): string[] {
  return (apiSystem.callSync('map', 'listPlaces', { tag }) as { id: string }[]).map(p => p.id)
}
```
逐文件替换：
- `prisoner.ts`：`getUnusedPrisonCell` 遍历 `placesWithTag(PRISON_TAG)`；`charaRelease` 的 `character.moveTo` + catch 直接写替换为 `await moveByTeleport(charId, preDormitory, 'confinement_release')`（成功才清 `pre_dormitory`）；`charaBecomePrisoner` 读取 `char.current_location`（此时必须已在线位于牢房，若为 null 报告错误并返回，不写位置）。
- `warden.ts`：`findWardenRestLocation` 用 `placesWithTag(WARDEN_DORM_TAG)[0] ?? null`；换任/新任命移动用 `moveByTeleport(..., 'confinement_warden')`；失败时不上报 `character:changed` 不继续改 `pre_dormitory`。
- `escape.ts`：`pickHideout` 用 `apiSystem.callSync('map','listPlaces') as PlaceDef[]` 过滤 `tags` 排除 prison/detention/玩家所在地点；藏匿 `setOnline` 已走 character API；`recaptureFugitive` 用 `moveByTeleport(fugitiveId, emptyCell, 'confinement_recapture')`，成功后再 `charaBecomePrisoner`；`escapeSuccess` catch 分支删除 `char.current_location = null` 直接写，保留 `sp_flag.offline` 状态修改与错误上报（`setOffline` 自身负责清位置）；`checkFugitiveDeadline` 不改位置。
- `index.ts`：`confinement_prepare_training` 找调教室用 `placesWithTag(HUMILIATION_ROOM_TAG)[0]`；循环 `[playerId,targetId,warden]` 改为 `await moveByTeleport(charId, trainingRoom, 'confinement_prepare')`，失败时报告并跳过该角色的后续清洗/道具（或若核心角色失败则提前 return false，保持流程一致）；删除 catch 中 `c.current_location = trainingRoom`。
- `confinement-system.test.ts` 前置夹具中直接搭建“已在牢房”的状态可保留为测试夹具，但断言释放/换任/抓回/准备通过 `map:arrived` `method:'teleport'` 与对应 reason。

`character-creation.ts`：删除 `startLoc` / `gameContext.setLocation` 代码；`initLocations` 后读取 `const ctx = gameContext.getContext()` 并同步 Pinia；玩家位置由 `character.initLocations` 在同一个 `map.placeActor` 提交。`boot.ts`：删除 `applyInitialLocation` 相关代码（如存在），只保留玩家/时间/上下文初始化，让 `gameContext.getContext().location` 从已初始化角色派生；`boot-smoke.test.ts` 更新为断言派生地点而非 core 直接 setLocation。

- [ ] **Step 4: 运行生命周期、监禁、新游戏与引导测试**

Run: `npx vitest run src/plugins/character-system/character-system.test.ts src/plugins/confinement-system/confinement-system.test.ts src/plugins/new-game-flow.test.ts src/plugins/boot-smoke.test.ts src/plugins/e2e-flow.test.ts src/plugins/quest-system/quest-system.test.ts src/plugins/follow-system.test.ts`
Expected: 全部通过；`setOffline` 测试无 `map:arrived`；释放/换任/抓回/准备测试均捕获 `method:'teleport'` 及对应 reason；新游戏玩家 `current_location='town_square'` 且派生 `location.id='town_square'`；`spawnCharacter` / `initLocations` / `setOffline` / `setOnline` 的异步调用方均保持在 `await` 后断言。

Run: `npm run typecheck`
Expected: 退出码 0，`character.moveTo` 不再被任何生产代码调用；`src/plugins/character-system/index.ts` 与 `confinement-system` 中无 `current_location =` 直接写入。

- [ ] **Step 5: 提交**

```bash
git add src/plugins/character-system/index.ts src/plugins/character-system/character-system.test.ts \
  src/plugins/character-system/plugin.toml src/plugins/map-system/plugin.toml \
  src/plugins/confinement-system/index.ts src/plugins/confinement-system/prisoner.ts \
  src/plugins/confinement-system/warden.ts src/plugins/confinement-system/escape.ts \
  src/plugins/confinement-system/confinement-system.test.ts \
  src/ui/services/character-creation.ts src/plugins/new-game-flow.test.ts src/core/boot.ts src/plugins/boot-smoke.test.ts
git commit -m "refactor(lifecycle): route character and confinement placement through map APIs"
```

---

### Task 6: Delete temporary legacy map API and `mod.locations` projection; finish tests, docs, and contracts

**Files:**
- Delete: `src/plugins/map-system/legacy-api.ts`
- Create: `src/core/world-hooks.ts`
- Create: `src/plugins/map-system/cutover.test.ts`
- Create: `docs/adr/0051-abstract-travel-and-movement-events.md`
- Modify: `src/plugins/map-system/index.ts`
- Modify: `src/plugins/map-system/projection.ts`
- Modify: `src/plugins/map-system/recovery.ts`
- Modify: `src/plugins/map-system/load.ts`
- Modify: `src/plugins/map-system/runtime.test.ts`
- Modify: `src/plugins/map-system/load.test.ts`
- Modify: `src/core/mod-types.ts`
- Modify: `src/core/mod-parse/meta.ts`
- Modify: `src/core/mod-loader.ts`
- Modify: `src/core/mod-validate.ts`
- Modify: `src/core/boot.ts`
- Modify: `src/core/save-system.ts`
- Modify: `src/core/game-context.ts`
- Modify: `src/core/game-context.test.ts`
- Modify: `src/core/mod-validate.test.ts`
- Modify: `src/core/core-resettables.ts`
- Modify: `src/utils/test-helpers.ts`
- Modify: `src/plugins/phase-6-integration.test.ts`
- Modify: `src/core/mod-loader.test.ts`
- Modify: `src/plugins/condition-smoke.test.ts`
- Modify: `src/plugins/combat-base/combat-base.test.ts`
- Modify: `src/plugins/exposure-system.test.ts`
- Modify: `src/plugins/h-exposure/scene.ts`
- Modify: `src/plugins/h-exposure/plugin.toml`
- Modify: `src/plugins/instruction-item.test.ts`
- Modify: `src/plugins/instruction-insert-a.test.ts`
- Modify: `src/plugins/instruction-insert-b.test.ts`
- Modify: `src/plugins/instruction-insert-c.test.ts`
- Modify: `src/plugins/instruction-sm.test.ts`
- Modify: `src/plugins/instruction-wait-upon.test.ts`
- Modify: `src/plugins/instruction-take-shower.test.ts`
- Modify: `src/plugins/h-group-sex/index.test.ts`
- Modify: `src/plugins/interaction-system/interaction-shame-sample.test.ts`
- Modify: `src/plugins/interaction-system/interaction-v3-integration.test.ts`
- Modify: `src/plugins/intimacy-situation/intimacy-situation.integration.test.ts`
- Modify: `src/plugins/ntr-system/ntr-system.integration.test.ts`
- Modify: `src/plugins/quest-system/quest-system.test.ts`
- Modify: `src/plugins/situation-awareness/situation-awareness.test.ts`
- Modify: `src/plugins/sleep-system/sleep-system.test.ts`
- Modify: `src/plugins/confinement-system/confinement-system.test.ts`
- Modify: `src/ui/components/MapView.vue`（若 Task 2 仍保留 legacy 适配则清理）
- Modify: `src/plugins/map-system/plugin.toml`
- Modify: `src/plugins/follow-system/plugin.toml`
- Modify: `src/plugins/quest-system/plugin.toml`
- Modify: `src/plugins/dialogue-system/plugin.toml`
- Modify: `src/plugins/inventory-system/plugin.toml`
- Modify: `src/plugins/npc-ai-system/plugin.toml`
- Modify: `docs/adr/README.md`
- Modify: `docs/map-system.md`
- Modify: `docs/plugin-author-guide.md`
- Modify: `docs/ownership.md`
- Modify: `docs/developer-handbook.md`
- Modify: `docs/master-todo.md`
- Modify: `CONTEXT.md`

**Consumes / Produces:**
- Consumes: Tasks 1–5 完成后的所有新移动 API、`MapLayoutView`、`TravelState`、`MapMoveEvent`、restore hook、world reset hook；子计划 1 的 `map_world` definition、`CompiledMap`、`MapCatalog`、`MapLayoutDef`；全库测试与文档。
- Produces:
  - 删除 `legacy-api.ts` 与所有旧 `map` API 注册（`getCurrentLocation` / `getReachable` / `findPath` / `getChildren` / `getAncestors` / `getLocation` / `hasTag` / `getMapLayout` / `moveTo`）；`map` 公共 API 只保留子计划 1 的目录/寻路方法 + Task 1/2 新方法（`listPlaces` / `getLayoutForPlace` / `startTravel` / `teleport` / `cancelTravel` / `settleTravel` / `getTravel` / `getPresence` / `placeActor` / `leaveWorld` / `movePlayer`）。
  - `LoadedMod` 删除 `locations` 字段；`createEmptyMod` 不再创建；`mod-loader.ts` 删除 `syncLocationEntities` 与从 `mod.locations` 注册 location 实体的逻辑；`mod-validate.ts` 不再读 `mod.locations`/`mod.graph`；`boot.ts` / `save-system.ts` 不再从 `mod.locations` 建地点、读地点或 `setLocation`。
  - 地点实体池由 map-system 的 `projection.ts` 维护只读投影：`syncLocationEntities(catalog)` 只在不存在时注册/更新目录中的地点实体，保留外部测试预注册但在目录中的冲突以目录为准；`onEnable` 调用一次；`world-hooks.ts` 提供 `registerWorldResetHook` / `runWorldResetHooks` / `clearWorldResetHooks`，`modLoader.resetWorld()` 注册角色后调用 hooks，map-system 注册 `() => syncLocationEntities(getMapWorld()?.catalog)`；`recovery.ts` restore hook 开头也调用 `syncLocationEntities`，使存读档后 `entitySystem.get('location', id)` 与目录一致。`core/core-resettables.ts` 清理 world reset hooks。
  - `gameContext.ts` 完全删除 `location` 存储字段与 `setLocation` 方法；`getContext().location` 只由已注册 resolver 或实体池派生：默认 `resolveLocation()` 为 `this.locationResolver ? this.locationResolver(this.player) : (player?.current_location ? entitySystem.get('location', id) : null)`。`projection.resolveContextLocation` 非法地点直接返回 `null`（不再返回 `undefined` fallback）。`test-helpers.setTestLocation` 只维护 location 实体 + 玩家 `current_location`/`travel`，不调用 `setLocation`；所有手工测试位置改为 `setTestLocation(...)` 或 `map.placeActor`/`teleport`。
  - `map-system/projection.ts` 删除 `projectLegacyLocations` 及旧 `mod.locations` 投影逻辑；`map-system/index.ts` 的 post-definition validator 不再 import/调用旧投影函数，仅保留子计划 1 的引用校验与位置实体同步；`core/mod-validate.test.ts`、`map-system/load.test.ts`、`map-system/runtime.test.ts` 中显式调用/断言 `projectLegacyLocations` 的测试改为断言 `map_world` 目录与地图实体投影。
  - `h-exposure` 去除 `mod.locations`：`scene.ts` 的 `isIndoor(locId)` 改 `const place = apiSystem.callSync('map','getPlace', locId) as { tags?: readonly string[] } | null; return place?.tags?.includes('has_indoor') === true`；`checkIndoorTagCoverage()` 改 `const places = apiSystem.callSync('map','listPlaces') as { tags?: readonly string[] }[]` 并遍历 places 统计 `has_indoor`，空列表返回；删除不再使用的 `modLoader` import（若 scene.ts 无其他引用）。`h-exposure/plugin.toml` 的 `depends_on` 增加 `"map:loaded"`，保证 `onEnable` 调用 `checkIndoorTagCoverage()` 时 `map` API 已注册。`exposure-system.test.ts` 的“卫生检查”用例把 `mod.locations.get('tavern')` 改为 `apiSystem.callSync('map','getPlace','tavern')`（保留 tags 保存/恢复，验收后无残留）；新增/保留断言证明 `isIndoor` / `checkIndoorTagCoverage` 读的是地图目录而非 `mod.locations`。
  - 生产位置写点审计：Task 6 后 `src/plugins/map-system/travel.ts` 的提交函数是唯一允许写 `current_location` / `travel` 的生产代码（`src/utils/test-helpers.ts` 仅测试夹具）；`character-system`、`confinement-system`、`spawns.ts`、`h-exposure/scene.ts`、`save-system.ts`、`boot.ts`、`recovery.ts`、`projection.ts` 均不再直接赋值。`cutover.test.ts` 断言旧 API 消失；Step 4 用 `rg` 校验生产写点归口（见下）。
  - `cutover.test.ts` 回归新契约：启动 `test-mod` 后旧 API 均不存在、`mod.locations` 为 undefined、地图目录是唯一来源、玩家移动后派生 `location` 一致、地图无旧事件。
  - 文档同步：`docs/map-system.md` 记录 `TravelState` 字段、事件载荷与写入顺序、API 表（含新方法与 reason 约定）、消费者过滤表、存读档恢复规则、旧档迁移与“禁止直接写 current_location”；`docs/plugin-author-guide.md` 事件表移除 `location:*`/`npc:arrived`，加入 `map:departed`/`map:arrived` 与 filter 指引；`docs/ownership.md` 标明 `current_location`/`travel` 归 map-system；`docs/developer-handbook.md` 更新启动/恢复顺序；`CONTEXT.md` 增加 `Abstract travel`、`Presence`、`Map movement event` 术语并移除旧 `location:enter` 移动语义；新增 ADR 0051 记录本决策与 legacy 删除；`docs/adr/README.md` 加 0051 行；`docs/master-todo.md` 勾选子计划 2 关联待办（若存在则更新状态，不保留“旧 API 待删”）。
  - 插件元数据干净：`plugin.toml` 的 `[[events.listen]]` 只引用 `map:arrived`（玩家/NPC 相关监听）或删除已经不再监听的旧 `location:enter` / `location:leave` 条目；删除 `inventory-system` 残留旧事件声明与 `character-system` 旧 `location:enter` 声明；`map:system` 的事件描述同步为统一事件。

**Legacy 删除核对清单（必须全部关闭）：**

- 生产消费方（全部在上文 Tasks 2–5 已迁移，Task 6 检查不再残留）：
  - `map-system/legacy-api.ts` 自身、`map-system/index.ts` 旧注册与旧 `move` 命令分支、`map-system/projection.ts` 的 `projectLegacyLocations`；
  - `ui/components/MapView.vue`（`getMapLayout` / `moveTo`）与 `ui/layout/MapLayout.vue`（`moveTo` parent）；
  - `npc-ai-system/behavior-handlers.ts`（`findPath`）与 `settle-pass.ts`（`getReachable`）；
  - `core/boot.ts` / `core/save-system.ts` / `core/mod-loader.ts` / `core/mod-validate.ts` 的 `mod.locations` / `mod.graph`；
  - `npc-ai-system/index.ts` 的 `mod.locations` 校验、`npc-ai-system/spawns.ts`（Task 2 已改 `map.placeActor`，无直接 `current_location`）；
  - `confinement-system/index.ts`、`prisoner.ts`、`warden.ts`、`escape.ts` 的 `mod.locations` 搜索；
  - `h-exposure/scene.ts` 的 `mod.locations` 读取与 `isIndoor` / `checkIndoorTagCoverage`；
  - `ui/services/character-creation.ts` 的 `mod.locations` 与 `gameContext.setLocation`。
- 测试消费方（逐一改为 `map` 新 API / `setTestLocation` / 新事件后，不得再出现 legacy API 或 `mod.locations`）：
  - `plugins/map-system/runtime.test.ts`、`plugins/map-system/load.test.ts`、`plugins/map-system/api.test.ts` 中旧门面断言与 `projectLegacyLocations` 断言；`core/mod-validate.test.ts` 中显式 `projectLegacyLocations` 调用；
  - `plugins/phase-6-integration.test.ts`（旧 mock `getCurrentLocation` / `getReachable` 用例改为真实 boot 新 API 断言）；
  - `core/mod-loader.test.ts`（旧 `mod.locations` / `mod.graph` / location 池断言改为 `map_world` 目录与实体投影断言）；
  - `plugins/condition-smoke.test.ts`（若仍有旧结构断言改为 `map_world`）；
  - `plugins/combat-base/combat-base.test.ts`（删除 `mod.locations = new Map()` hack，使用真实/默认 `loadMod` 状态）；
  - `plugins/exposure-system.test.ts`（`mod.locations.get('tavern')` 改为 `apiSystem.callSync('map', 'getPlace', 'tavern')`，同时覆盖 `isIndoor` / `checkIndoorTagCoverage` 从目录读 tags）；
  - `plugins/instruction-item.test.ts`、`instruction-insert-a.test.ts`、`instruction-insert-b.test.ts`、`instruction-insert-c.test.ts`、`instruction-sm.test.ts`、`instruction-wait-upon.test.ts`（`mod.locations.values().next()` 改为 `setTestLocation({ ...TEST_LOCATION, furniture_count: 3, ... })`）；
  - `plugins/instruction-take-shower.test.ts`、`plugins/h-group-sex/index.test.ts`、`plugins/interaction-system/interaction-shame-sample.test.ts`、`interaction-v3-integration.test.ts`、`plugins/intimacy-situation/intimacy-situation.integration.test.ts`、`plugins/ntr-system/ntr-system.integration.test.ts`、`plugins/quest-system/quest-system.test.ts`、`plugins/situation-awareness/situation-awareness.test.ts`、`plugins/sleep-system/sleep-system.test.ts`、`plugins/confinement-system/confinement-system.test.ts`（剩余 `gameContext.setLocation` 全部替换为 `setTestLocation` 或直接设置玩家/地点实体夹具）；
  - `plugins/e2e-flow.test.ts`、`plugins/follow-system.test.ts`、`plugins/h-time-stop/h-time-stop.test.ts`、`plugins/interaction-system/interaction-model.test.ts`、`plugins/interaction-background.test.ts`、`plugins/random-event-system/random-event-system.test.ts`、`plugins/dialogue-system/location-greet.test.ts`、`plugins/new-game-flow.test.ts`、`plugins/boot-smoke.test.ts`、`core/game-context.test.ts`、`core/save-system.test.ts`、`core/character-contract.test.ts`（与已迁移事件一致，不残留旧事件名）。
  - 子计划 1 已由机械替换改为 `setTestLocation` 的 37 个测试文件继续使用新 helper，不再需要逐个改；Task 6 的 `rg` 核对必须证明它们不引用 `mod.locations` 或 `gameContext.setLocation`。

- [ ] **Step 1: 写失败测试（旧 API/投影/旧事件彻底消失，派生位置与实体投影一致）**

创建 `src/plugins/map-system/cutover.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { entitySystem } from '../../core/entity-system'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { getDefinition } from '../../core/definition-registry'
import type { CompiledMap } from './model'

describe('plan 2 cutover', () => {
  it('旧 map API 与 mod.locations 投影不存在，目录/寻路/移动只走新契约', async () => {
    await bootTestPlugins('test-mod')
    const map = getDefinition<CompiledMap>('map_world')!
    expect((modLoader.getMod() as any).locations).toBeUndefined()
    for (const method of ['getCurrentLocation', 'getReachable', 'findPath', 'getChildren', 'getAncestors', 'getLocation', 'hasTag', 'getMapLayout', 'moveTo']) {
      expect(apiSystem.has('map', method), `legacy map.${method} 仍被注册`).toBe(false)
    }
    expect(apiSystem.has('map', 'getPlace')).toBe(true)
    expect(apiSystem.has('map', 'movePlayer')).toBe(true)
    expect(entitySystem.get('location', 'town_square')).not.toBeNull()
    expect(entitySystem.get('location', 'town_square')?.name).toBe(map.catalog.getPlace('town_square')?.name)

    const player = entitySystem.get('character', 'player') as any
    const at = gameTimeToTotalMinutes(gameContext.getContext().time)
    player.current_location = 'town_square'
    const moved = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
    expect(moved.ok).toBe(true)
    expect(player.current_location).toBe('tavern')
    expect(gameContext.getContext().location?.id).toBe('tavern')
    expect(gameContext.getContext().location?.name).toBe(map.catalog.getPlace('tavern')?.name)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/plugins/map-system/cutover.test.ts`
Expected: 失败，旧 map 方法仍注册；`mod.locations` 仍存在；派生/实体投影断言失败或旧 API 断言先抛。

- [ ] **Step 3: 删除 legacy 并收口 core/world/projection**

实现要点：

1. 删除 `src/plugins/map-system/legacy-api.ts`；`map-system/index.ts` 的 `onEnable` 只注册 `...createMapApi()`（新方法由 `api.ts` 提供），删除 `...createLegacyMapApi()`；旧 `createLegacyMapApi` 的所有 import 删除。`move` 命令文本分支改用 `getPlace` / `listEdgesFrom` / `planRoute`：对 `loc.id` 的 `listEdgesFrom` 产出 `{ target, name, time_cost }`（名字通过 `apiSystem.callSync('map','getPlace', edge.to)`；为兼容现有 log 可保留 `via: 'edge'`，不再调用旧 `getReachable`）。
2. `map-system/projection.ts` 实现 Task 6 版本：**删除**子计划 1 的 `projectLegacyLocations(mod, map)` 及其旧投影 import/辅助；保留并收紧 Task 2 新增的派生函数，同时导出 `syncLocationEntities`；`map-system/index.ts` 的 post-definition validator 删除 `projectLegacyLocations` import 与调用（保留 `validateMapPlaceReferences` 和地点实体同步）。
```ts
export function resolveContextLocation(player: CharacterEntity | null): LocationData | null {
  if (!player) return null
  if (player.sp_flag?.offline || player.travel) return null
  const id = typeof player.current_location === 'string' ? player.current_location : null
  if (!id) return null
  const place = getMapWorld()?.catalog.getPlace(id)
  return place ? toLocationData(place) : null
}

export function syncLocationEntities(catalog: MapCatalog | undefined): void {
  if (!catalog) return
  for (const place of catalog.placeMap.values()) {
    const current = entitySystem.get('location', place.id)
    if (!current) {
      entitySystem.register('location', place.id, JSON.parse(JSON.stringify(toLocationData(place))))
    } else {
      const target = current as any
      target.id = place.id
      target.name = place.name
      target.parent = place.parent
      target.type = place.type
      target.tags = [...place.tags]
    }
  }
}
```
（`MapCatalog` 类型按子计划 1 实际导出路径 import；如 `placeMap` 是 `ReadonlyMap` 直接用。）
3. `world-hooks.ts`：
```ts
const worldResetHooks = new Set<() => void>()
export function registerWorldResetHook(hook: () => void): void { worldResetHooks.add(hook) }
export function runWorldResetHooks(): void { for (const hook of worldResetHooks) hook() }
export function clearWorldResetHooks(): void { worldResetHooks.clear() }
```
`mod-loader.registerEntities` 只注册字符；`resetWorld` 在 `registerEntities` 后 `runWorldResetHooks()`；map `onEnable`：`syncLocationEntities(getMapWorld()?.catalog)`、`registerWorldResetHook(() => syncLocationEntities(getMapWorld()?.catalog))`；recovery hook 开头同样 `syncLocationEntities(...)`。`core-resettables` 登记清理 world hooks。
4. `core/mod-types.ts` 删除 `locations` 字段；`mod-parse/meta.ts` 删除初始化；`mod-loader.ts` 删除 `syncLocationEntities`/对 `mod.locations` 的引用；`mod-validate.ts` 删除所有 `mod.locations`/`mod.graph` 逻辑（子计划 1 已用 map validate 替代的保留 map validate 路径，若仍含旧函数则删除）；`core/boot.ts` 删除任何 `mod.locations` / `setLocation`；`core/save-system.ts` 删除 location 实体重建和当前地点 fallback 段（restore hook 已负责 map 地点投影与恢复）。
5. `game-context.ts` 删除 `private location`、`setLocation` 与 `this.location` fallback；`getContext().location` 只返回 `this.resolveLocation()`；`resolveLocation` 先 resolver，否则由 `player.current_location` 查 `entitySystem.get('location', id)`。`core-resettables.ts` 删除/保留 `clearLocationResolver` 清理。`test-helpers.setTestLocation` 删除 `gameContext.setLocation` 调用。`ui/components/MapView.vue` 若保留任何旧 API 引用统一清理为 `getLayoutForPlace`/`movePlayer`。`travel.ts` 以外的生产文件不得出现 `current_location =` / `travel =` 写点；`src/utils/test-helpers.ts` 只作为测试夹具显式写入玩家状态。
6. 按上列 Legacy 测试清单逐个修改测试夹具与断言；子计划 1 创建的 `map-system/load.test.ts` 中 `loadMapWorld 设置 mod.locations` 用例改为断言 `map.catalog.placeMap` 与 `entitySystem` 投影，不再断言 `mod.locations`；`mod-validate.test.ts` 中调用 `projectLegacyLocations` 的设置改为 `putDefinition('map_world', ...)` + 新位置实体投影；`phase-6-integration.test.ts` 改为真实 `bootTestPlugins('test-mod')` 或更新 mock map 为新 API，删除旧 `getCurrentLocation`/`getReachable` 测试，保留角色初始化与 `getCharactersAt` 结果。
7. `h-exposure` 迁移按 Consumes/Produces 的明确实现替换 `scene.ts` 两处 `mod.locations` 使用与 `h-exposure/plugin.toml` 依赖；`exposure-system.test.ts` 同步改 `apiSystem.callSync('map','getPlace','tavern')` 夹具并保留 tags 恢复。
8. `plugin.toml` 元数据：全面 `rg` 旧事件名，把 `[[events.listen]] name = "map:arrived"` 对应到实际监听者（`quest-system` / `dialogue-system` / `follow-system` / `map-system` 若监听自身事件则删除自监听声明；`inventory-system` / `character-system` 删除已不存在的旧监听）；`npc-ai-system` 描述更新为“抽象旅行 + map:arrived 到达”，`confinement-system` 描述更新为“地图 API 查询/传送”。不要留下错误的事件声明导致契约检查失败。
9. 文档按 Consumes/Produces 段落同步；ADR 0051 需写明状态 `accepted`、日期 `2026-12-26`、决策内容（旅行状态与 outbox 写入顺序、`map:*` 事件与消费者过滤表、时间边界结算与恢复规则、死亡/卸载 legacy API 与 mod.locations 投影、单写点 `travel.ts`），并同步 `docs/adr/README.md` 索引。`docs/map-system.md` 中保留一小段“已移除 legacy”说明用于迁移读者，但不得出现可复制的旧 API 调用示例。

- [ ] **Step 4: 静态核对 + 全量定向测试 + 质量门**

Run: `rg -n "mod\\.locations|getReachable|findPath|getCurrentLocation|getMapLayout|'map', 'moveTo'|'map', 'getChildren'|'map', 'getAncestors'|'map', 'hasTag'|'map', 'getLocation'" src --glob '!**/*.test.ts'`
Expected: 无输出（退出码 1；若出现任何输出必须先删除）。

Run: `rg -n "mod\\.locations|'map', 'getReachable'|'map', 'findPath'|'map', 'moveTo'|getCurrentLocation|getMapLayout" src --glob '*.test.ts'`
Expected: 无输出（退出码 1）；测试只通过新 API 或 `setTestLocation` 构造夹具。

Run: `rg -n "location:enter|location:leave|npc:arrived" src --glob '*.ts' --glob '*.vue' --glob '*.toml'`
Expected: 无生产与测试残留；仅允许文档里的历史说明（此命令不扫描 docs）。

Run: `rg -n "\\.current_location\\s*=|\\btravel\\s*=" src --glob '!**/*.test.ts' --glob '!src/plugins/map-system/travel.ts' --glob '!src/utils/test-helpers.ts'`
Expected: 无输出（退出码 1）；除 `map-system/travel.ts` 提交函数与测试夹具 helper 外，没有任何生产写点。若出现 `save-system.ts` / `boot.ts` / `confinement-system` / `spawns.ts` / `h-exposure` / `recovery.ts` / `projection.ts` 等命中，必须改走 map API 后再继续。

Run: `npx vitest run src/plugins/map-system/cutover.test.ts src/plugins/map-system/runtime.test.ts src/plugins/map-system/load.test.ts src/plugins/map-system/recovery.test.ts src/plugins/phase-6-integration.test.ts src/core/mod-loader.test.ts src/core/mod-validate.test.ts src/core/game-context.test.ts src/core/save-system.test.ts src/plugins/condition-smoke.test.ts src/plugins/combat-base/combat-base.test.ts src/plugins/exposure-system.test.ts src/plugins/instruction-item.test.ts src/plugins/instruction-insert-a.test.ts src/plugins/instruction-insert-b.test.ts src/plugins/instruction-insert-c.test.ts src/plugins/instruction-sm.test.ts src/plugins/instruction-wait-upon.test.ts src/plugins/instruction-take-shower.test.ts src/plugins/h-group-sex/index.test.ts src/plugins/interaction-system/interaction-shame-sample.test.ts src/plugins/interaction-system/interaction-v3-integration.test.ts src/plugins/intimacy-situation/intimacy-situation.integration.test.ts src/plugins/ntr-system/ntr-system.integration.test.ts src/plugins/quest-system/quest-system.test.ts src/plugins/situation-awareness/situation-awareness.test.ts src/plugins/sleep-system/sleep-system.test.ts src/plugins/confinement-system/confinement-system.test.ts`
Expected: 全部通过；`cutover.test.ts` 的 1 个用例通过；`mod-validate.test.ts` 与新位置实体投影断言通过；`exposure-system.test.ts` 的室内标签覆盖用例不再访问 `mod.locations`；无旧 API/`projectLegacyLocations`/`mod.locations` 引用。

Run: `npm run typecheck`
Expected: 退出码 0。

Run: `npm run check:boundaries`
Expected: 输出 `[check-boundaries] 通过`。

Run: `npm run check:api`
Expected: 输出 `[check-api-contract] 通过`。

Run: `npm run validate`
Expected: 所有模组 0 error。

- [ ] **Step 5: 提交**

```bash
git add -A src/plugins/map-system src/plugins/phase-6-integration.test.ts src/core src/utils/test-helpers.ts \
  src/plugins/condition-smoke.test.ts src/plugins/combat-base/combat-base.test.ts src/plugins/exposure-system.test.ts \
  src/plugins/instruction-item.test.ts src/plugins/instruction-insert-a.test.ts src/plugins/instruction-insert-b.test.ts \
  src/plugins/instruction-insert-c.test.ts src/plugins/instruction-sm.test.ts src/plugins/instruction-wait-upon.test.ts \
  src/plugins/instruction-take-shower.test.ts src/plugins/h-group-sex/index.test.ts \
  src/plugins/interaction-system/interaction-shame-sample.test.ts src/plugins/interaction-system/interaction-v3-integration.test.ts \
  src/plugins/intimacy-situation/intimacy-situation.integration.test.ts src/plugins/ntr-system/ntr-system.integration.test.ts \
  src/plugins/quest-system/quest-system.test.ts src/plugins/situation-awareness/situation-awareness.test.ts \
  src/plugins/sleep-system/sleep-system.test.ts src/plugins/confinement-system/confinement-system.test.ts \
  src/plugins/h-exposure/scene.ts src/plugins/h-exposure/plugin.toml \
  src/ui/components/MapView.vue src/plugins/map-system/plugin.toml src/plugins/follow-system/plugin.toml \
  src/plugins/quest-system/plugin.toml src/plugins/dialogue-system/plugin.toml src/plugins/inventory-system/plugin.toml \
  src/plugins/npc-ai-system/plugin.toml docs/adr/0051-abstract-travel-and-movement-events.md \
  docs/adr/README.md docs/map-system.md docs/plugin-author-guide.md docs/ownership.md \
  docs/developer-handbook.md docs/master-todo.md CONTEXT.md
git commit -m "refactor(map): remove legacy map API and mod.locations projection"
```

---

## Final Verification

Task 6 完成后、合并前运行：

```bash
npm run typecheck
npx vitest run src/plugins/map-system src/plugins/npc-ai-system src/plugins/character-system src/plugins/confinement-system \
  src/plugins/follow-system.test.ts src/plugins/h-time-stop/h-time-stop.test.ts src/plugins/dialogue-system \
  src/plugins/quest-system src/plugins/random-event-system src/plugins/interaction-system src/plugins/situation-awareness \
  src/ui/engine-ui-bridge-travel.test.ts src/ui/integration.test.ts src/plugins/e2e-flow.test.ts src/plugins/new-game-flow.test.ts \
  src/plugins/exposure-system.test.ts src/core/game-context.test.ts src/core/save-system.test.ts src/core/mod-loader.test.ts \
  src/core/mod-validate.test.ts src/core/character-contract.test.ts
npm run check:boundaries
npm run check:api
npm run validate
npm run lint
npm run build
```

Run: `rg -n "\\.current_location\\s*=|\\btravel\\s*=" src --glob '!**/*.test.ts' --glob '!src/plugins/map-system/travel.ts' --glob '!src/utils/test-helpers.ts'`
Expected: 无输出。

Expected：
- `npm run typecheck` 退出码 0，无类型错误；
- 上述定向测试全部通过，覆盖抽象旅行状态/事件顺序/重入/到期/恢复、NPC 到达、玩家移动、跟随/监禁/时停/任务/口上/随机事件/互动/情境感知/UI bridge 与新游戏/存读档；
- `npm run check:boundaries` 输出 `[check-boundaries] 通过`；`npm run check:api` 输出 `[check-api-contract] 通过`；`npm run validate` 所有模组 0 error；`npm run lint` 无错误；`npm run build` 成功；
- `rg -n "mod\\.locations|'map', 'getReachable'|'map', 'findPath'|'map', 'moveTo'|location:enter|location:leave|npc:arrived" src mods --glob '!docs/**'` 无输出。
