# ADR-0051：抽象旅行与统一移动事件 —— map-system 独占位置写入，移除 legacy map API 与 mod.locations 投影

状态：accepted
日期：2026-12-26

## 背景

ADR-0050 将地图统一为 `CompiledMap`（只读 `MapCatalog` + `NavigationGraph` + 布局表）与确定性 `planRoute`，但保留了过渡用的 `mod.locations` 只读投影、`legacy-api.ts` 临时门面，以及多个插件直接写 `character.current_location` / 发 `location:enter` / `location:leave` / `npc:arrived` 的旧路径。结果是位置事实存在多个写入点、玩家与 NPC 移动语义分裂、旅行中无法表达“已出发但未到达”，且条件求值容易退化为只看玩家。需要把位置生命周期收口到 `map-system` 并完成消费者迁移与旧接口删除。

## 决策

### 1. 唯一位置事实与单写点

- `character.current_location: string | null` 与 `character.travel: TravelState | null` 归 `map-system` 所有；`gameContext.location` 只是派生只读视图。
- 生产代码唯一允许写入这两个字段的位置是 `src/plugins/map-system/travel.ts` 内部的提交函数（`commitPresence` 及其调用方 `commitTravel` / `commitArrival` / `commitTeleport` / `commitCancel` 与恢复专用 `restorePresenceState`）。其他插件只能经公共 `map` API 改变位置；`src/utils/test-helpers.ts` 的 `setTestLocation` 仅作为测试夹具。
- `TravelState` 严格为 `{ id, origin, destination, route: edgeId[], startedAt, arriveAt }`：`route` 是出发时由 `planRoute` 固化的边 ID 序列，不保存 `legIndex`、中间节点或边内进度。旅行中 `current_location === null`，到达前角色不出现在任何地点查询、同地点筛选、NPC 生成或互动中。
- 恢复/旧档安全修复经 `restorePresenceState` 写两字段，不触碰 outbox、不发射 `map:*` / `character:changed` / 口上 / 任务事件。

### 2. 公共 API 与写入顺序

`map` API 只保留目录/寻路查询与显式移动方法：

- 查询/规划：`planRoute`、`getPlace`、`getRegion`、`getNode`、`getNodeChildren`、`getNodeAncestors`、`resolvePlace`、`listEdgesFrom`、`listPlaces`、`getLayoutForPlace`。
- 位置运行时：`startTravel`、`teleport`、`cancelTravel`、`settleTravel`、`getTravel`、`getPresence`、`placeActor`、`leaveWorld`、`movePlayer`。
- `teleport` 只接受合法 `place`（拒绝 `region`）且必须带非空语义 `reason`，可绕过通行条件。所有物理移动先用 `map.planRoute({ actorId, from, target, atMinutes })`；`region` 目标解析到 `default_entry`。
- 状态写入顺序不可交换：先提交一致的 `current_location` / `travel` 状态，再经 `map-system` 内部 outbox 依次派发 `character:changed`、`map:departed` 或 `map:arrived`；同一次状态提交只发一个 `character:changed`。事件 handler 内再次调用 `map.startTravel` / `map.teleport` / `map.cancelTravel` 只提交状态并把新事件入队，由最外层 drain 顺序派发，不递归发同种事件。

### 3. 统一移动事件与消费者过滤

统一事件只有 `map:departed` 与 `map:arrived`，载荷固定为 `{ actorId, from, to, method, reason, route?, occurredAt }`，`method` 取 `'travel' | 'teleport' | 'cancel'`：

- `map:departed` 只在进入抽象旅行时发出。
- `map:arrived` 在旅行完成、取消返回起点、传送完成时发出；旅行到达 `reason` 固定 `'eta'`，取消保留调用方原因，传送保留调用方语义原因。
- 旅行到达的 `occurredAt` 使用计划 ETA `arriveAt`，不是实际结算时刻。

| 消费者 | 过滤条件 | 动作 |
|--------|----------|------|
| `follow-system`（priority -100） | 玩家为 actor、`method` 为 `travel`/`teleport`、`from !== to` | 将匹配跟随者经 `map.teleport`（`reason: 'follow'`）同步到目的地 |
| `dialogue-system` | 玩家为 actor、`method === 'travel'`、非时停 | 发 `map:arrived` 场景口上与在场角色 `character:greet` |
| `quest-system` | 玩家为 actor、`method` 为 `travel`/`teleport`、非时停 | `reach_location` objective 与 `checkAutoStart` |
| `random-event-system` | 非时停、玩家为 actor、`method === 'travel'` | 清挂起选项并发玩家 `move` 随机事件 |
| `interaction-system`（priority 100） | `method !== 'cancel'` | 调 kernel `processDue()` |
| `situation-awareness`（priority 200） | actor 与 to 有效、`method` 为 `travel`/`teleport` | 观察到达地活动并排期知识显示 |
| `h-time-stop` | 时停中、玩家为 actor、`method` 为 `travel`/`teleport`、`from !== to` | 搬运目标经 `map.teleport`（`reason: 'time_stop_carry'`）同步 |
| `npc-ai-system` | 玩家为 actor、`method` 为 `travel`/`teleport`、非时停 | 按到达地执行 NPC 生成 |
| `ui/engine-ui-bridge` | 任意 `map:arrived`；玩家到达时同步派生地点/清选中 | 刷新 `gameStore.location` 与在场角色列表 |

`location:enter`、`location:leave` 与 `npc:arrived` 已从事件类型、生产代码、测试与 `plugin.toml` 监听声明中删除；NPC 到达由 `map:arrived`（`actorId = NPC id`）统一广播。

### 4. 时间边界到达结算

- 到达调度只由 `game:hour_changed`（priority `-1000`）与 `game:time_advanced`（priority `-1000`）驱动；`settleTravel(atMinutes?)` 幂等。
- 到达时间 ≤ 查询时刻即抵达；逾期结算按 `arriveAt` 排序处理并补发 `occurredAt = arriveAt`，不会把逾期角色继续留在起点或丢弃其旅行。
- `startTravel` 在 `arriveAt <= 当前游戏时间` 时立即触发 `settleTravel`，返回 `{ ok: true, travel, arrived: true }` 并使角色在调用返回时已抵达。

### 5. 读档恢复与旧档迁移

- `restoreFromSave` 在 `game:load` 之前运行 restore hooks；`map-system` 的 hook 开头调用 `syncLocationEntities(catalog)` 重建地点实体投影，再恢复角色位置/旅行。
- 未过 ETA 的合法旅行保留（深拷贝 `route`，不占地点）；已过 ETA 直接提交目的地并清空旅行；非法路线/终点按“原起点 → 合法家地点（最高权重） → 模组起始地点”修复，并逐条经 `errorReporter` 报告角色、路线与原因；恢复阶段不发 `map:*` / 口上 / 任务事件。
- 旧档中 `ai_behavior.type === 'move'` 且带 `move_path` / `move_final_target` 的未完成移动只做一次性安全取消：优先回到合法 `move_path[0]`，否则当前合法位置或 fallback 地点；清除 `move_path` / `move_final_target`，重置为过期 wait 让新 AI 重新规划；不把旧节点序列猜成新边，不保留兼容层。
- 离线角色恢复为无位置/无旅行；普通 NPC 的合法空位置保持 unplaced，玩家空位置回落到合法 `starting_location`。

### 6. 派生位置与地点实体投影

- `gameContext` 删除内部的 `location` 存储字段与 `setLocation` 方法；`getContext().location` 只通过 `resolveLocation()` 派生：优先已注册 resolver，否则按玩家 `current_location` 读取实体池地点。`resolveContextLocation` 对离线、旅行、缺失/非法/未知地点一律返回 `null`，不再有 `undefined` fallback。
- 地点实体池由 `map-system/projection.ts` 的 `syncLocationEntities(catalog)` 维护只读投影：不存在则注册，存在则以目录字段为准更新；保留外部测试预注册的非目录地点。`world-hooks.ts` 提供 `registerWorldResetHook` / `runWorldResetHooks` / `clearWorldResetHooks`；`modLoader.resetWorld()` 重建角色后运行 hooks，`map-system` 注册目录投影 hook；`map-system.onEnable` 与恢复 hook 也执行同步。`core-resettables` 清理 world reset hooks。

### 7. 删除 legacy API 与 mod.locations 投影

- 删除 `src/plugins/map-system/legacy-api.ts` 与旧 `map` API：`getCurrentLocation` / `getReachable` / `findPath` / `getChildren` / `getAncestors` / `getLocation` / `hasTag` / `getMapLayout` / `moveTo`；`map-system/index.ts` 只注册新 API，`move` 指令文本分支改用 `listEdgesFrom` + `getPlace`，有布局时进入 map 模式。
- 删除 `LoadedMod.locations` 字段、`createEmptyMod` 初始化、`mod-loader` 的 `mod.locations` 注册/同步、`mod-validate`/`boot`/`save-system` 的 `mod.locations`/`mod.graph` 读取与旧地点重建；地图目录 `CompiledMap.catalog` 是唯一地点来源。
- 删除 `projectLegacyLocations`；`h-exposure` 的 `isIndoor` / `checkIndoorTagCoverage` 改读 `map.getPlace` / `map.listPlaces`（`plugin.toml` 声明依赖 `map:loaded`）；所有消费者与测试只通过新 `map` API、`setTestLocation` 或事件迁移。
- 本 ADR 不实现地图 UI 呈现工具或武侠内容，仅收口抽象移动内核、消费者与文档契约。

## 后果

- 位置写入、旅行状态与到达事件只有一个所有者，回归测试可直接断言旧 API 不存在、`mod.locations` 为 undefined、目录/实体投影与派生 `gameContext.location` 一致。
- 新增移动消费者必须订阅 `map:arrived` 并按上表显式过滤 `actorId` / `method` / 时停状态；不得直接赋值 `current_location` 或 `travel`。
- 旧 `location:enter` / `location:leave` / `npc:arrived` 监听者、`mod.locations` 读取者与 `legacy-api` 调用者会直接失去接口，必须迁移到新 API/事件；不保留兼容层。
- 恢复 hook 负责实体投影与位置修复，`save-system` 不再知道地点语义；新增世界级投影可在 `world-hooks` 注册。
- 测试夹具必须使用 `setTestLocation`、`map.placeActor` / `map.teleport` 或显式玩家/实体夹具；条件冒烟中地图条件须以 `createNavigationConditionContext` 求值。
