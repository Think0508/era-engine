# 插件作者指南

> 给写玩法插件的人。简洁，只讲接口和约定。

## 你的职责

在 `src/plugins/你的插件名/` 创建 `plugin.toml` + `index.ts`，实现 onLoad/onEnable。

## plugin.toml 最小模板

```toml
[meta]
id = "my-plugin"              # 必需：全局唯一
name = "我的插件"
version = "1.0.0"

[data_dependencies]
provides = ["my:ready"]       # 可选：你提供什么数据能力
depends_on = ["characters:initialized"]  # 可选：你依赖什么

[required_attributes]          # 可选：需要mod绑定的属性
hp = { type = "number", description = "生命值" }

[condition_fields]             # 可选：你注册的条件字段
"my.in_progress" = { type = "boolean", description = "是否进行中" }

[[events.listen]]              # 可选：你监听的事件
name = "combat:end"
description = "战斗结束时处理"

[ui]                           # 可选：你注册的指令（effects类）
location_commands = [
  { id = "gather", label = "采集", modes = ["exploration"],
    condition = "location.tags.has_gather == true", priority = 50,
    effects = [{type = "gather", params = {}}] }
]
```

其他可选字段：`[optional_ability_tags]`（能力标签，缺失只 warning）、`[[commands]]`（控制台 GM 指令，`{ name, description, handler }`）。

## index.ts 最小模板

```typescript
import type { PluginContext } from '../../core/types'

export function onLoad(ctx: PluginContext): void {
  // 声明期：注册条件字段/校验器、监听事件
  // 注意：onLoad 在 mod 数据加载之后执行（bootEngine：loadMod → onLoad → onEnable）
}

export function onEnable(ctx: PluginContext): void {
  // 开张期：mod 数据已加载，可以调用 API、注册指令

  // 1. 注册你的 API（其他插件通过 ctx.api.call('my-plugin', 'xxx') 调用）
  ctx.api.register('my-plugin', {
    doSomething: (arg: string) => { /* ... */ },
  })

  // 2. 动态注册指令（比 plugin.toml [ui] 更灵活，handler 是真实函数）
  ctx.commands.register({
    id: 'my-action',
    label: '我的动作',
    group: 'character_commands',
    modes: ['exploration'],
    priority: 10,
    source: 'plugin:my-plugin',
    handler: async (execCtx) => {
      // execCtx.uiStore / execCtx.gameStore / execCtx.engine
      // 执行完发叙事事件
      await ctx.api.call('narrative', 'emit', 'instruction:my-action', {
        actor: execCtx.sourceId ?? undefined,
        target: execCtx.uiStore.selectedCharacterId ?? undefined,
      })
    },
  })

  // 3. 监听事件
  ctx.events.on('game:hour_changed', (payload) => {
    // 处理
  })

}
```

## 生命周期

``loadMod（模组数据）→ onLoad（声明期）→ onEnable（开张期）``

- onLoad：注册 effect type、监听事件、声明条件字段（mod 数据已加载）
- onEnable：调用 API、注册指令、注册前提

## 定义类型（数据 schema 归插件）

插件可以在 `onLoad` 注册自己的定义类型；boot 会在全部 `onLoad` 之后、`onEnable` 之前运行它：

```typescript
import { registerDefinitionLoader, getDefinition } from '../../core/definition-registry'

export function onLoad(): void {
  registerDefinitionLoader({
    type: 'my_def',
    owner: 'my-plugin',
    load: (rawTomlMap, mod, modName) => parseMyDefs(rawTomlMap, modName),
  })
}

export function onEnable(): void {
  const def = getDefinition<MyDef>('my_def')
}
```

实例：`body-shape-system` 的 `load.ts` + `index.ts` 的 `onLoad`。

## 插件继承（extends）

```toml
[meta]
extends = "combat-base"   # 最多继承一个父插件
```
- 子插件可通过 `ctx.parent.api` 调用父插件 API；`required_attributes` 与事件监听目前**不**自动继承（见 `docs/master-todo.md`）
- onEnable 时 `ctx.parent.api` 可访问父插件注册的 API
- 加载顺序：父 onLoad → 子 onLoad → 父 onEnable → 子 onEnable

## 你能用的接口

| 接口 | 怎么调 | 说明 |
|------|--------|------|
| 事件总线 | `ctx.events.on/off/emit` | async 串行，优先级，通配符 `combat:*` |
| 公共 API | `ctx.api.call('namespace', 'method', ...args)` | 调其他插件的 API |
| 类型门面 | `apiSystem.bind<T>('ns')` / `bindSync<T>('ns')` | owner 导出纯类型，消费方 `import type`（不产生运行时依赖） |
| 注册 API | `ctx.api.register('namespace', { method: fn })` | 暴露你的能力 |
| 指令注册 | `ctx.commands.register(cmd)` / `unregister(id)` | 动态注册指令 |
| 父插件 API | `ctx.parent.api` | extends 时可用 |
| 游戏状态 | `gameContext.getContext()` | 当前地点/玩家/时间（只读快照）；`GameContext.scopes` 可携带插件命名根域（内置根优先） |

## 类型门面（2026-12-10）

字符串 API 的运行时契约由 `npm run check:api` 静态检查；需要编译期参数/返回类型时，用 `bind`：

```typescript
// owner 插件：只导出类型（api-types.ts），不含运行时 import
export interface AbilityApi {
  getLevel(charId: string, abilityId: string): number
  // ...
}

// 消费方：类型 import 会被擦除，不构成插件依赖
import type { AbilityApi } from '../ability-progression/api-types'
const abilities = apiSystem.bindSync<AbilityApi>('abilities')
const level = abilities.getLevel(charId, '华山剑法')   // 参数/返回都有类型
```

- `bind` 走 `call`（返回 Promise）；`bindSync` 走 `callSync`（仅同步实现的方法）。
- 方法名与接口属性一一对应；运行时 namespace/method 仍是字符串，由 owner 注册。
- `import type` / `export type` 不参与 `check-boundaries`（运行时被擦除）；普通 import 仍受依赖声明约束。
- 现有范例：`ability-progression/api-types.ts` 的 `AbilityApi`。

## 核心引擎 API（ctx.api.call('engine', ...))

| 方法 | 参数 | 说明 |
|------|------|------|
| `getEntity(type, id)` | `(string, string)` | 获取实体数据 |
| `bindings.get(entityId, key)` | `(string, string)` | 读绑定属性 |
| `bindings.set(entityId, key, value)` | `(string, string, any)` | 写绑定属性 |
| `enterMode(mode)` | `(string)` | push 模式到栈 |
| `exitMode()` | `()` | pop 模式出栈 |
| `saveGame(slot, label?)` | `(string, string?)` | 手动存档（槽位模型见 `docs/save-system.md`；slot = 数字槽 `"0".."99"` / `"auto"`） |
| `loadGame(slot)` | `(string)` | 读档（返回 SaveData \| null） |
| `getSaveSlots(modId?)` | `(string?)` | 获取存档头部列表（返回 SaveHead[]，只读 head 表，按模组命名空间过滤） |
| `getSaveHead(slotId)` | `(string)` | 获取单槽头部（SaveHead \| null） |
| `deleteSave(slotId)` | `(string)` | 删除存档（head+data） |
| `exportSave(slotId)` | `(string)` | 导出存档 JSON 字符串（string \| null） |
| `importSave(json)` | `(string)` | 导入存档（校验 modId → 分配空数字槽，返回槽位字符串；跨模组/非法结构抛错） |
| `getSaveMemory(modId?)` | `(string?)` | 读取存档界面记忆 `{ lastSavePage, lastSaveId }`（localStorage 设备级，按 mod 隔离） |
| `setSaveMemory(mem, modId?)` | `(object, string?)` | 写入存档界面记忆（数字槽保存后由面板调用，对齐 erArk save_info.json） |
| `uiText.get(key)` | `(string)` | 世界观文案查询（mod `[ui_text]` 覆盖 → 引擎默认 → 原 key） |
| `abilities.getDefinitions()` | `()` | 能力定义表 `Record<string, AbilityDef>`（UI 展示用） |
| `abilities.settleJuel(charId)` | `(string)` | 睡眠宝珠转换（状态值→宝珠+清零+反感抵消），返回叙事文本行 `string[]` |
| `premises.register(id, handler, opts?)` | `(string, fn, { intentional?: boolean }?)` | 注册命名前提（mod 插件自定义前提，不依赖 h-core）。同一前提被重复注册会报 `premise-dup` 警告；有意覆盖/镜像传 `{ intentional: true }` |
| `premises.evaluate(ids, ctx)` | `(string[], ctx)` | 前提数组求值（全部 truthy 才 true） |
| `premises.getRegisteredIds()` | `()` | 已注册前提 id 列表（调试/校验用） |

> API 字符串契约由 `npm run check:api` 静态检查（TypeScript AST 扫描 `register` 注册点与 `call/callSync` 调用点，
> 覆盖 `src/` 与 `mods/`）。新增/重命名 API 后必须跑；有意的负向测试用 `// api-contract-ignore` 标注；
> 动态注册（展开对象/变量）会被跳过并在输出里提示。

## 插件 API 速查

### 通用系统插件

#### map — 地图与导航服务

```typescript
// 查询/规划（同步返回，经 ctx.api.call 包装为 Promise；同步消费用 callSync）
ctx.api.call('map', 'planRoute', query)             // → RoutePlan（确定性 Dijkstra 路线规划/失败原因）
ctx.api.call('map', 'getPlace', id)                 // → PlaceDef | null（place 详情）
ctx.api.call('map', 'getRegion', id)                // → RegionDef | null（region 详情）
ctx.api.call('map', 'getNode', id)                  // → MapNodeDef | null（place 或 region）
ctx.api.call('map', 'getNodeChildren', id)          // → MapNodeDef[]（按 ID 排序的直接子节点）
ctx.api.call('map', 'getNodeAncestors', id)         // → MapNodeDef[]（parent 链祖先，由近到远，防环）
ctx.api.call('map', 'resolvePlace', targetId)       // → PlaceDef | null（place 直接返回；region 解析 default_entry）
ctx.api.call('map', 'listEdgesFrom', placeId)       // → readonly EdgeDef[]（按 edge ID 排序的出边）
ctx.api.call('map', 'listPlaces', { tag? })         // → readonly PlaceDef[]（按 id 排序的 place 快照）
ctx.api.call('map', 'getLayoutForPlace', placeId)   // → MapLayoutView | null（返回只读视觉布局，不产生拓扑；UI 仅用其坐标/背景/缩放，名称从 getPlace 取）

// 抽象旅行与显式移动（写入方法为 Promise；状态提交后经 outbox 依次派发 character:changed → map:*）
await ctx.api.call('map', 'movePlayer', { target, reason? })          // 玩家相邻移动（EXECUTING/时停/旅行收口）
await ctx.api.call('map', 'startTravel', { actorId, target, atMinutes, reason }) // → StartTravelResult
await ctx.api.call('map', 'teleport', { actorId, target, atMinutes, reason })    // 仅合法 place，非空 reason
await ctx.api.call('map', 'cancelTravel', { actorId, atMinutes, reason })        // → CancelTravelResult
await ctx.api.call('map', 'settleTravel', atMinutes?)                 // 幂等结算到期旅行
ctx.api.call('map', 'getTravel', actorId)             // → TravelState | null
ctx.api.call('map', 'getPresence', actorId)           // → MapPresence（offline/traveling/present/unplaced）
ctx.api.call('map', 'placeActor', { actorId, target, reason }) // 非旅行直接放置（初始化/生成/恢复）
ctx.api.call('map', 'leaveWorld', { actorId, reason })         // 清空位置与旅行（离开世界）
```

- `RouteQuery = { actorId, from, target, atMinutes }`；`atMinutes` 为查询时刻的累计分钟（≥ 0 整数）。
- `RoutePlan`：
  - 成功：`{ ok: true, destination, legs: [{ edgeId, from, to, timeCost }], totalMinutes }`（`legs` 保存真实边 ID）。
  - 失败：`{ ok: false, reason: 'invalid_origin' | 'invalid_target' | 'no_route', destination?, obstacles? }`。
  - `no_route` 的 `obstacles` 为 `{ edgeId, destination, condition, message? }[]`：收集可达边界上失败的边 `condition` 或目标 `access_condition`，按 `edgeId + condition` 去重，再按 `edgeId`、`condition` 升序排序；`message` 来自该边的 `blocked_message`（未声明则省略）。
- 导航条件是纯查询，按旅行者求值：`traveler.*`（查询路线的角色）、`origin.*` / `destination.*`（当前边起点/终点 place：`id` / `name` / `type` / `parent` / `tags.{tag}`）、`game.time.*` 五字段（`minute` / `hour` / `day` / `month` / `year`）、显式 `player.*` 始终只表示玩家；不允许 `location.*`。经过一条边同时检查边 `condition` 与目标地点 `access_condition`。`traveler.factions.<slug> != false` 仅当该势力终端值为非空排名字符串时成立；路径缺失、空串、`0`、`false` 均拒绝（见“条件与前提 API”）。
- 通用根域扩展：`GameContext.scopes` 可注入命名根域快照（条件内 `<scope>.<field>`）；**内置根优先于同名 scope**（如 `player` / `location` / `game` 不会被 scope 覆盖）。求值时 `scopes` 的键自动作为额外根域；静态校验用 `inspectCondition(expr, { scopes })` 声明额外根域名，具体字段再经 `conditionRegistry.validateField` 校验。内置 `game.time.*` 提供上述五字段（`minute` / `hour` / `day` / `month` / `year`）。
- 条件在编译期由 `validateNavigationCondition` 校验语法/字段；未注册前提在 `game:plugins_loaded` 时统一报错。
- 位置写入归 `map-system`：`character.current_location` / `character.travel` 只能由 `map` API 改变（`startTravel` / `teleport` / `cancelTravel` / `placeActor` / `leaveWorld` / `movePlayer`），禁止其他插件直接赋值；`gameContext.location` 只是派生只读视图（离线/旅行/非法地点为 `null`）。
- 统一移动事件只有 `map:departed` 与 `map:arrived`，载荷 `{ actorId, from, to, method, reason, route?, occurredAt }`，`method = 'travel' | 'teleport' | 'cancel'`。`map:departed` 只在进入抽象旅行时发出；`map:arrived` 在旅行完成（`reason: 'eta'`）、取消返回起点（保留原因）与传送完成时发出。事件顺序固定为状态提交 → `character:changed` → `map:*`。消费者必须按 `actorId` / `method` / 时停状态显式过滤（各插件过滤表见 `docs/map-system.md` §7.5）。旧的地点进入/离开与 NPC 到达事件已删除，不得再声明监听。
- `TravelState = { id, origin, destination, route: edgeId[], startedAt, arriveAt }`；旅行中 `current_location === null`，到达前不占地点。`teleport` 只接受合法 place 且必须传非空 `reason`；`settleTravel` 由 `game:hour_changed` / `game:time_advanced`（priority `-1000`）驱动且幂等。读档恢复与旧档 `move_path` 安全取消规则见 `docs/map-system.md` §7.6 与 ADR-0051。
- 地图数据格式、字段表与校验见 `docs/map-system.md`；移动默认耗时在 `definitions/move.toml` 的 `[move] edge_default_time_cost` 配置（默认 10，仅此字段）。
- 呈现（MapView 布局/文本两态）、文档生成（`gen:map-docs` / `check:map-docs`）与开发者路线诊断（`map:route`）见 `docs/map-system.md` §8。

#### npc-ai — NPC 行为系统（2026-08-10）

```typescript
ctx.api.call('npc-ai', 'getBehavior', charId)                          // → BehaviorBlock | null（{id,type,start_time,duration,target?,move_path?,move_final_target?,params?}）
ctx.api.call('npc-ai', 'getState', charId)                             // → string | null（wait/move/rest/sleep/work/entertainment/socialize/wander…）
ctx.api.call('npc-ai', 'setBehavior', charId, specId, params?)         // → boolean（强制设定行为：按行为规格+处理器生成行为块，从现在开始；发 npc:behavior_started）
ctx.api.call('npc-ai', 'isSkipped', charId)                            // → boolean（dead/离线/无意识/插件跳过谓词）
ctx.api.call('npc-ai', 'registerBehaviorHandler', type, handler)       // → void（扩展新行为类型；H 期注册 h_*）
ctx.api.call('npc-ai', 'registerPreCheck', id, handler)                // → void（扩展前置门控）
```

- 行为处理器签名：`(ctx: { charId, char, spec, params, start_time, now }) => BehaviorBlock | Promise<BehaviorBlock>`——`spec` 是 ai-behaviors.toml 规格（含 duration/on_complete_effects/narrative），处理器负责状态依赖计算（时长/目标/路径）
- 前置门控签名：`(charId, char, now) => { handled: boolean }`——`handled=true` 表示接管决策（须已设行为块）
- 事件：`npc:behavior_started` `{character, behavior_id, type, duration, target?}`；NPC 到达统一由 `map:arrived` 广播（`actorId = NPC id`、`method: 'travel'`、`reason: 'eta'`），不再有 NPC 专属到达事件
- 条件字段：`character.{id}.state`（行为类型）、`character.{id}.current_behavior`（行为规格 ID）、`character.{id}.current_location`（NPC 当前位置）——口上/任务/目标条件可直接用（如 `character.令狐冲.state == 'sleep'`、AI 目标条件 `selected.current_location == 'X'`）
- AI 前提 handler ctx 约定：`{ sourceId: 被决策的 NPC id }`，返回数值即权重（0 = 淘汰）
- 完整说明见 `docs/npc-ai-system.md`

#### random-event — 行为期随机事件（2026-08-10）

```typescript
ctx.api.call('random-event', 'triggerFor', subjectId, behaviorId, targetId)  // → Promise<void>（手动触发一次事件选择与结算）
ctx.api.call('random-event', 'chooseOption', index)                          // → Promise<boolean>（玩家选择子事件选项；index 非法 false）
ctx.api.call('random-event', 'getPending')                                  // → PendingOption | null（{behaviorId, subjectId, targetId, fatherId, options: [{eventId, text}]}）
ctx.api.call('random-event', 'clearPending')                                // → void（作废挂起选项）
```

- 事件数据：`definitions/events/*.toml` 按行为分文件（`[[events]]`：id/behavior/type/adv/side/text/premises/condition/trigger_guard/option_son/effects）
- 触发：玩家每次指令结算（`game:execution_end`，挂载键 = 指令 id）+ NPC 新行为开始（`npc:behavior_started`，挂载键 = 行为块 id）；NPC 文本事件需玩家同地点，静默事件（text 空）任意地点
- 系统效果：`noop` / `record_event` / `record_event_today` / `open_son_options` / `set_interactant`（mode: player/self/player_target_to_me/masturbator/most_desire）/ `interrupt_activity`
- UI 事件：`random-event:options` `{fatherId, options}`、`random-event:options_clear`（engine-ui-bridge 同步选项条）
- 条件字段：`player.current_behavior`（玩家当前行为 = 指令 id / move / wait）
- 完整说明见 `docs/random-event-system.md`

#### character — 角色服务

```typescript
ctx.api.call('character', 'getCharactersAt', locationId)      // → EntityData[]
ctx.api.call('character', 'getLocation', charId)              // → string | null
ctx.api.call('character', 'getAttribute', charId, attr)       // → any（走命名空间搜索）
ctx.api.call('character', 'setAttribute', charId, attr, value)// → void
ctx.api.call('character', 'setField', charId, path, value)    // → void（直接设 entity.field）
ctx.api.call('character', 'getSex', charId)                   // → number（base 性别：0 未知 / 1 男 / 2 女；缺省 0）
// 离线生命周期（2026-08-10）——角色从活动世界消失（装袋搬走/外勤等指令的落点）
// 位置写入统一经 map API（character.moveTo 已删除，强制移动走 map.teleport）
ctx.api.call('character', 'setOffline', charId, reason?)      // → Promise<boolean>（经 map.leaveWorld 离开世界后置 sp_flag.offline + 发 character:offline {id, reason}；幂等成功 true，失败报告并 false）
ctx.api.call('character', 'setOnline', charId, locationId?)   // → Promise<boolean>（经 map.placeActor 恢复在线；缺省位置 = 合法 home_locations 最高权重；发 character:online；失败保持 offline 并报告）
ctx.api.call('character', 'isOffline', charId)                // → boolean
ctx.api.call('character', 'initLocations')                    // → Promise<void>（经 map.placeActor 重新分配全部角色位置——世界重建后调用（新游戏）；已有合法位置跳过，幂等）
// 运行时角色生成（C7，2026-08-14）——按模板实例化角色（模板怪物/临时 NPC）：
// 模板（templates/character/ 或运行时注入）与 overrides 深合并 → 注册进 entitySystem
//（随存档持久化）→ 放置到 atLocation。返回实体 id；模板不存在 → errorReporter + null
ctx.api.call('character', 'spawnCharacter', templateId, atLocation, overrides?) // → string | null（id 规则 {templateId}_{timestamp}_{随机后缀}）
```

- 离线生命周期契约：`character:offline` 是统一清理信号——各"在场活动状态"属主监听它清自己的领域（follow-system 已接入：解除跟随 reason=offline）。只清位置，不动身份持久数据（属性/物品/经验；关系归 relationship-system）

#### trait — 个体值与语义角色读取（trait-system）

```typescript
ctx.api.call('trait', 'get', charId, role)   // → number | null（按角色 min..max 钳制；缺失返回 null；未知角色/非有限值抛错）
ctx.api.call('trait', 'listRoles')           // → string[]（已定义语义角色 id，默认 21 个）
ctx.api.call('trait', 'getAll', charId)      // → Record<string, number | null>（全部已定义角色 → 值或 null）
ctx.api.call('trait', 'sample')              // → Record<string, number>（按 copula 相关结构采样整套个体值；无 copula 时取区间中点）
```

- `trait-system` 默认层提供 20 项通用个体值属性（`category=social`、`default=50`、`display_group=个体值`，见 `docs/individual-value-system.md`）与 21 个默认语义角色（20 个体值 + `same_sex_orientation`）。插件代码只用语义角色 id，禁止硬编码中文属性名。
- 读取优先级：① 若 mod 在 `[bindings.trait-system]` 为该角色写了显式绑定，则读绑定属性有效值（绑定优先覆盖）；② 否则若角色定义有 canonical `attr`（20 个个体值角色默认直连，无需任何绑定），则读该属性有效值；③ 两者都没有 → 返回 `null`。
- 缺失语义：角色实体不存在、属性缺失、绑定目标缺失 → 返回 `null`（不伪造 0/50）；绑定键存在但绑定属性缺失时**不回退** canonical。语义角色未定义或读到的值不是有限数字 → 抛错（`trait: ...`）。
- 范围钳制：`get`/`getAll` 将读到的有效值按角色 `min..max` 钳制（如 `倒错度 = 200` 读出 `100`、`贞操观 = -150` 读出 `-100`）；条件路径 `character.{id}.{属性名}` 直接读有效值，不经 trait 钳制。
- 绑定是可选的：只用于重命名 canonical 属性（如观察力叫「洞察力」）或没有 canonical `attr` 的角色（`same_sex_orientation` 默认无属性，未接入时返回 `null`）。`same_sex_orientation` 约定 0-100（越高同性吸引越强）；`stake-system` 用它计算性取向因子。
- 全部同步、只读：不存角色数据、不发事件、不写存档、不定义玩法；`trait-system` 无插件依赖。完整角色表、`attr` 校验与错误语义见 `docs/trait-system.md`；20 项字段语义与负值约定见 `docs/individual-value-system.md`。

#### relationship — 关系记录（relationship-system）

```typescript
ctx.api.call('relationship', 'get', actorId, targetId)                    // → StanceSnapshot { actorId, targetId, values, roles, consents }
ctx.api.call('relationship', 'getValue', actorId, targetId, axis)         // → number（缺失取轴默认值）
ctx.api.call('relationship', 'setValue', actorId, targetId, axis, value, options?)
ctx.api.call('relationship', 'adjustValue', actorId, targetId, axis, delta, options?)
ctx.api.call('relationship', 'getRoles', actorId, targetId, options?)     // → RoleGrant[]（默认仅 active）
ctx.api.call('relationship', 'hasRole', actorId, targetId, role)          // → boolean
ctx.api.call('relationship', 'listTargets', actorId, role?, options?)     // → string[]（actor 持有该角色的目标 id）
ctx.api.call('relationship', 'addRole', actorId, targetId, role, options?)// → RoleGrant（重复 active 幂等）
ctx.api.call('relationship', 'endRole', actorId, targetId, role, options?)// → RoleGrant | null（保留历史）
ctx.api.call('relationship', 'getConsent', actorId, targetId, act)        // → ConsentRecord | null
ctx.api.call('relationship', 'setConsent', actorId, targetId, act, policy, options?) // policy: allow|deny
ctx.api.call('relationship', 'clearConsent', actorId, targetId, act)      // → boolean
ctx.api.call('relationship', 'getPair', actorId, targetId)                // → PairSnapshot（无序对共享）
ctx.api.call('relationship', 'getPairFact', actorId, targetId, metric)    // → number
ctx.api.call('relationship', 'recordPairFact', actorId, targetId, metric, delta, options?)
ctx.api.call('relationship', 'setPairFact', actorId, targetId, metric, value, options?)
ctx.api.call('relationship', 'createAgreement', input)                    // → Agreement
ctx.api.call('relationship', 'endAgreement', id, options?)                // → Agreement | null
ctx.api.call('relationship', 'getAgreement', id)                          // → Agreement | null
ctx.api.call('relationship', 'listAgreements', filter?)                    // → Agreement[]
ctx.api.call('relationship', 'getDefinitions')                            // → 当前定义快照
ctx.api.call('relationship', 'resetToInitial')                            // → void（清空并重放初始种子）
```

- 数据模型：stance（有向四轴 values + 显式 roles + 明示持续 consents）/ pair（无序对称 metrics）/ agreement（共享约定）；不存派生标签/NTR 视图/stake/知情/事件历史。因果与边界见 `docs/relationship-system.md`。
- 条件路径：`relationship.<actor>.<target>.<axis|role.<id>|consent.<act>|agreement.<type>>`（代理域 `relationship`）。
- 上下文 provider `relation`：字段 `affection/desire/grudge/favor/...`（轴）、`role.<id>`、`consent.<act>`（1/-1/0）、`agreement.<type>`（0/1）。
- 效果：`relationship_set_value / relationship_adjust_value / relationship_add_role / relationship_end_role / relationship_set_consent / relationship_record_pair_fact / relationship_create_agreement / relationship_end_agreement`。
- 初始数据格式与 AI 提示词见 `docs/relationship-authoring.md`。

#### stake — 关系 stake（stake-system）

```typescript
ctx.api.call('stake', 'get', charId, targetId) // → StakeProfile
```

- `StakeProfile`：`romantic / sexual / partner / exclusiveExpectation / investment / confidence / evidence / roles`。`exclusiveExpectation` 是 subject 自己的主观排他/优先期待（perceived claim），不等于共同 `agreement`（约定由 NTR 领域直接消费）。
- 由 `relationship.get` 的四轴与 active 显式角色、以及 `stake.toml` 的角色语义推导；不存储、不写关系。
- 性取向因子：读取 `trait.get(charId, 'same_sex_orientation')` 与双方 `character.getSex`；`trait.get` 返回 `null`（无 canonical 属性且未绑定）或性别未知 → 因子 100，同性 → 取向值，异性 → `100 - 取向值`。因子只缩放好感/情欲推导的 base，显式角色下限不受缩放；`evidence` 在因子 < 100 时追加 `orientation:<因子>`。见 `docs/trait-system.md`。
- `stake-system` 仅消费关系系统的四轴/显式角色与性别/性取向；同时在 `onEnable` 向 core `context-registry` 注册 `stake` 上下文提供者（数值字段 `romantic/sexual/partner/exclusiveExpectation/investment/confidence`），供评价规则的 `context = { "stake.partner" = ... }` 使用；评价系统不硬依赖 stake。
- 事件、观察/知情、命题、证据/把柄、评价、响应状态与交互行动由独立的 `event-fact` / `observation` / `proposition` / `evidence` / `evaluation` / `response` / `interaction` 插件提供（仍不产出 NTR 线/阶段）。
- 完整公式与 `stake.toml` 定义见 `docs/stake-system.md`。

#### event-fact — 通用事件事实 v2（event-fact-system 2.0）

```typescript
ctx.api.call('event-fact', 'record', input)            // → EventFact（深拷贝）
ctx.api.call('event-fact', 'get', id)                  // → EventFact | null（深拷贝）
ctx.api.call('event-fact', 'list', filter?)            // → EventFact[]（深拷贝）
ctx.api.call('event-fact', 'remove', id)               // → boolean
ctx.api.call('event-fact', 'canObserve', id, charId)   // → boolean
ctx.api.call('event-fact', 'nextId', prefix)           // → string（如 'action:1'；不修改 store）
```

- `EventFactInput`：`id / kind / summary / actors / perception` 必填；`constraints? / facets? / intensity? / taboo? / payload? / results? / relatedEventIds? / causality? / occurredAt?` 可选。`actors = [{ characterId, role, intent? }]`；`perception = { visibility, difficulty? }`；`constraints: Record<charId, { couldPrevent?… preventionCost? }>`。校验失败或重复 id 抛 `event-fact: ...`。
- `EventFactFilter`：`{ actorId?, role?, kind?, facet?, relatedEventId? }`；`canObserve` 按 `perception.visibility`（private=actors / witnessed=actors 或 witnessIds / public / secret=false）判定。
- `nextId(prefix)`：prefix 去空白后非空；扫描 `^<prefix>:(\d+)$` 最大序号 +1；不修改 store、不预留 id。
- 存档 provider `event-fact-system`：`{ events: EventFact[] }`；test 域 resettable `plugin:event-fact-system`。
- `event-fact-system` 同时拥有 `SituationSnapshot` 与 `situation.*` 字段目录（`kind/type/intensity/taboo/perception.difficulty|visibility/facets.*/self.intent|role|constraint.*/other.*/payload.*|claim.*|offer.*|threat.*|deception.*`）；完整字段、默认值与可见性矩阵见 `docs/event-fact-system.md`。

#### proposition — 命题与感知信念（proposition-system 2.0）

```typescript
ctx.api.call('proposition', 'upsert', input)                  // → Proposition
ctx.api.call('proposition', 'get', id)                        // → Proposition | null
ctx.api.call('proposition', 'setKnower', id, charId, state)   // → boolean
ctx.api.call('proposition', 'getKnower', id, charId)          // → KnowerState | null
ctx.api.call('proposition', 'reviseKnower', id, charId, rev)  // → KnowerState | null
ctx.api.call('proposition', 'revise', id, revision)           // → Proposition | null
ctx.api.call('proposition', 'setAcknowledgment', id, charId, ack) // → boolean
ctx.api.call('proposition', 'getAcknowledgment', id, charId)  // → Acknowledgment | null
ctx.api.call('proposition', 'remove', id)                     // → boolean
ctx.api.call('proposition', 'list', filter?)                  // → Proposition[]
ctx.api.call('proposition', 'listByCharacter', charId, opts?) // → CharacterBelief[]
```

- 命题：`{ id, content, category?, truth: 'true'|'false'|'unknown'（默认 unknown）, source?, evidenceRefs: string[], knowers: Record<charId, KnowerState>, acknowledgments: Record<charId, Acknowledgment> }`。
- `KnowerState`：`{ level: 'unknown'|'suspect'|'believe'|'certain', basis?: 'witness'|'evidence'|'told'|'inference', source?: string, evidenceRefs?: string[] }`；`acknowledgment` 已拆出独立存储。
- `reviseKnower` 支持升降级（`level` 缺省保留原级；`basis/source` 传 `null` 清除；`evidenceRefs` 替换）；`revise` 修正命题真值/来源/证据/分类/内容；`list` 支持 `{ category?, truth?, knowerId?, minLevel?, basis? }`；`listByCharacter` 按角色反查 `{ proposition, knower, acknowledgment? }[]`。
- 存档 provider `proposition-system` `{ propositions }`；完整校验见 `docs/proposition-system.md`。

#### observation — 观察与知情 v2（observation-system 2.0）

```typescript
ctx.api.call('observation', 'observeEvent', eventId, observerId)   // → ObserveEventResult
ctx.api.call('observation', 'perceiveEvent', eventId, observerId, options?) // → PerceiveEventResult
ctx.api.call('observation', 'learnEvent', input)                   // → { propositionId, knower }
ctx.api.call('observation', 'applyEvidence', input)                // → { propositionId, knower, proposition }
ctx.api.call('observation', 'perceiveCue', input)                  // → PerceiveCueResult
ctx.api.call('observation', 'getEventKnowledge', eventId, charId)  // → KnowerState | null
```

- `perceiveEvent(eventId, observerId, { difficulty?, basis?, source?, evidenceRefs? }?)`：先判 `canObserve`，再读 `trait.get(observerId,'observation')`；`margin = observation - difficulty`（默认事件 `perception.difficulty`）`<0` 未察觉、`<20` suspect、`>=20` believe；不降级；写入事件命题（truth/source/evidenceRefs）与 knower。
- `learnEvent`：`basis 'evidence'` 需要非空 `evidenceRefs`；`acknowledgment` 经 `setAcknowledgment` 独立写入；其余同前（默认 level：inference→suspect，否则 believe）。
- `applyEvidence`：`{ characterId, propositionId, content?, category?, truth?, source?, evidenceIds, direction?: 'support'|'refute', level? }`；命题不存在需 content；合并证据引用；support 至少 believe（已有高等级不降级），refute 降一级（certain→believe→suspect→unknown），basis=evidence。
- `perceiveCue` 保持线索察觉语义；`observeEvent` 为可见性直通 certain/witness。无状态、不发事件；绑定 `event-fact`/`proposition`/`trait`。完整说明见 `docs/observation-system.md`。

#### evidence — 证据与把柄（evidence-system 1.0）

```typescript
ctx.api.call('evidence', 'record', input)                  // → EvidenceRecord
ctx.api.call('evidence', 'get', id)                        // → EvidenceRecord | null
ctx.api.call('evidence', 'list', filter?)                  // → EvidenceRecord[]（holderId/targetId/propositionId/eventId/kind）
ctx.api.call('evidence', 'remove', id)                     // → boolean
ctx.api.call('evidence', 'nextId', prefix?)                // → string（默认 evidence）
ctx.api.call('evidence', 'getLeverage', holderId, targetId) // → LeverageProfile
ctx.api.call('evidence', 'hasLeverage', holderId, targetId, minTotal?) // → boolean
```

- `EvidenceRecord`：`{ id, kind, summary, propositionId?, eventId?, holderIds, targetIds, strength(0..100 默认 50), facets, payload?, createdAt? }`；`id` 缺省自动 `evidence:<n>`；`targetIds` 空表示对任意目标适用；`propositionId ?? ('event:'+eventId)` 为被证明命题。
- `LeverageProfile = { holderId, targetId, total, proof, exposure, evidenceCount }`：对每条适用证据 `contribution = strength × rank(target 对命题 knower.level)/3`；`total = round(max contribution)`、`proof = round(max strength)`、`exposure = round(max factor×100)`。**不存 leverage 字段**。
- 上下文提供者：`evidence`（`count/strength/exposure` 0..100 + 动态 `kind.<k>` / `proposition.<id>`）；`leverage`（`total/proof/exposure/count` = subject→other；`incomingTotal/incomingProof/incomingExposure/incomingCount` = other→subject，均 0..100 元数据）。
- 存档 provider `evidence-system` `{ records }`；test 域 resettable `plugin:evidence-system`；依赖 `proposition-system`。默认交互规则包 `data/default/interaction.toml`（`threat_* / leverage_* / deception_*`）。完整说明见 `docs/evidence-system.md`。

#### evaluation — 事件评价 v4（evaluation-system 4.0）

```typescript
ctx.api.call('evaluation', 'evaluate', subject) // → EvaluationResult
```

- `EvaluationSubject = { situation: { type, eventId }, characterId, counterpartIds?, contextValues? }`；`EvaluationResult = { situation, characterId, profiles: EvaluationProfile[] }`；`EvaluationProfile = { situationId, situationType, characterId, counterpartId: string | null, dimensions, missingTraits, missingContexts, evidence }`。`counterpartIds` 省略 = 由快照 actors 推导全部其他角色；`[]` = 仅主体（counterpartId null）；显式列表每个 counterpart 独立画像/Provider request。`contextValues` 为非内置 provider 字段提供值（优先于 provider 解析；用于角色化情境等派生上下文）。
- 公式：`base + Σ facets + Σ traits×原始值 + Σ context×值 + Σ agency(true)（读 snapshot.constraints[characterId]）`；维度 `modifiers`（条件 add/mul，缺字段 fail-closed 并记 missingContexts）；天赋公式点 `evaluation.<dim>`：`talents.getModifiers(charId,'evaluation.<dim>',{ facets })` → `(score+Σplus)×(1+Σmultiply)`；最终 round+clamp 0..100。
- 上下文 `context = { "<providerId>.<field>" = weight }` 经 core `context-registry` / `createInputScope` 解析；`request.situation` 为 `SituationSnapshot`；provider 异常包装 `evaluation: 上下文提供者 '<id>' 执行失败：...`。
- 定义 loader 类型 `evaluation`；依赖 `event-fact-system` / `trait-system`。完整说明见 `docs/evaluation-system.md`。

#### response — 响应状态（response-system 2.0）

```typescript
ctx.api.call('response', 'deriveState', subject, overrides?)  // → ResponseState（不写 store）
ctx.api.call('response', 'setState', input)                   // → ResponseState
ctx.api.call('response', 'getState', characterId, targetId?)  // → ResponseState | null
ctx.api.call('response', 'listStates', characterId?)          // → ResponseState[]
```

- **不再提供** `getOptions` / `choose`、行动家族或行动写入；`response.toml` 只保留 `[state]`（旧 `families` 明确报迁移错误）；原 6 行动家族已迁入 `ntr-system` 域规则包。
- `deriveState(subject: EvaluationSubject, overrides?: Partial<ResponseStateValues>)`：调用 `evaluation.evaluate(subject)` 取首个非 null counterpart 画像（否则第一个）按 `[state]` 推导 `pain/comfort/arousal`（`clamp(round(Σ weight×dim),0,100)`）与 `acceptance`（`comfort-pain` 对照 encourage/accept/endure 阈值，默认 50/20/-10），默认 `selfAwareness=unknown`、`externalDisplay=unspoken`；`overrides` 可覆盖任意状态值键（校验失败抛 `response: 状态覆盖 ...`）；返回 `{ characterId, targetId, sourceEventId, ...values }`；不写 store。
- `setState/getState/listStates`：按 `(characterId,targetId)` 存取、校验与深拷贝（错误前缀 `response:` / `response.getState:` / `response.listStates:`）。
- 上下文提供者 `response`：字段 `pain/comfort/arousal`（0..100）、`acceptance`（0..3：oppose/endure/accept/encourage）、`selfAwareness`（0..2：unknown/recognized/denied）、`externalDisplay`（0..3：unspoken/hint/deny/state），带字段元数据与 `resolveField` 按 `(subject,other)` 读状态；无状态返回 null/缺失。
- 存档 provider `response-system` `{ states }`；resettable `plugin:response-system`；依赖仅 `evaluation-system`。完整说明见 `docs/response-system.md`。

#### interaction — 可调用交互模型 v3（interaction-system 4.0 / 规则包 schema v3）

```typescript
// 纯查询（只读、无副作用）
ctx.api.call('interaction', 'evaluate', input, options?)  // → InteractionAppraisal
ctx.api.call('interaction', 'decide', input, options?)    // → InteractionDecision
// 写路径
ctx.api.call('interaction', 'attempt', input)             // → InteractionAttemptResult
ctx.api.call('interaction', 'ingest', input)              // → InteractionAttemptResult
ctx.api.call('interaction', 'execute', input)             // → Promise<InteractionExecuteResult>
// 运维/扩展
ctx.api.call('interaction', 'listPending', filter?)       // → PendingReaction[]
ctx.api.call('interaction', 'registerExecutor', id, executor) // → void
```

- `situation` 为五类联合 `{ type: 'event'|'claim'|'offer'|'threat'|'deception', eventId }`；`InteractionQueryInput = { situation, characterId, counterpartIds?, contextValues? }`；`counterpartIds` 省略 = 快照 actors 中全部其他角色，`[]` = 无目标；`contextValues` 为非内置 provider 字段提供值并透传给 evaluation/作用域条件；`options = { detail?: 'summary'|'full' }`。
- `evaluate` → `InteractionAppraisal = { situation, situationSnapshot, characterId, known, profile（主体基础画像）, counterparts: [{ counterpartId, profile, known }], trace: { situationSnapshot } }`；纯评价不返回 matchedRulePacks；`known = observation.getEventKnowledge(eventId, characterId) !== null`。
- `decide` → `InteractionDecision = { appraisal, options, recommended: { actionId, targetIds } | null, trace: { missingContexts, rejectedPacks, rejectedActions, detail } }`：
  - `InteractionActionOption = { actionId, rulePackId, label, executor, score, threshold, available, breakdown: ScoreBreakdown, evidence, targetIds, targets: [{ targetId, score, threshold, available, breakdown, evidence }], resultKeys, narrative }`。
  - `options` 只含通过 `enabled` + `when` 的候选；`available = score >= threshold`；按 score 降序（同分声明顺序）；`recommended` 为第一个 available 选项的 `{actionId,targetIds}`。
  - 评分/条件/归一化沿用 ADR-0041：`base + Σterms`（有 range clamp01×weight；无 range 原始值×weight；when 跳过；缺失贡献 0 记 trace）→ modifiers（add 后 mul）→ `clamp(0..100, round(...))`；`when` 为纯作用域条件（`situation.*` / `dim.*` / `trait.*` / provider 字段，缺字段 fail-closed）。`narrative.params = ['actionId','actionLabel','sourceEventId','outcomeEventId']`，默认 `interaction:reaction`。
  - `action.when` / `pack.when` 是 subject/situation 级；`targeting = { mode: self|single|all, aggregate?: max|mean|min|sum, when? }` 的 `when` 按每目标独立作用域求值；`all` 按 aggregate（默认 max）聚合 score 并保留每目标 `targets`；targeting 全部失败进 `rejectedActions`（`reason: 'target_guard'|'target_missing_input'`）。
  - 被拒 pack/action：`trace.rejectedPacks/rejectedActions` 项 `{ packId, actionId?, reason: 'disabled'|'guard'|'missing_input'|'target_guard'|'target_missing_input', expression?, missing? }`。
- `attempt(input)`：`{ actorId?, kind, summary, observers?, targetIds?, difficulty?, reactionDelayMinutes?, intent?, facets?, intensity?, taboo?, constraints?, payload?, results?, relatedEventIds?, situationType?, claim?, offer?, threat?, deception? }` → 记录 EventFact v2 → `observation.perceiveEvent`（`perception.difficulty` + observation trait）→ 仅实际感知者写事件信念与 claim/deception 的 `told` 信念（claim/deception 命题写入 truth/source/evidenceRefs）并排期待办；返回 `{ event, perceivedBy, scheduledReactionIds }`。效果 `interaction_attempt` 委托 `attempt`，支持 `target: "selected"` 与结构化 payload 参数。
- `ingest({ eventId, observers?, reactionDelayMinutes?, situationType? })`：把外部写入的 EventFact 接入同一感知/信念/排期链；默认观察者：显式 observers / witnessed witnessIds / 其余 actors（排除首要 actor）；错误前缀 `interaction.ingest:`。
- `execute({ situation, characterId, actionId, targetIds?, contextValues? })`：校验知晓情境、行动在通过门控的行动空间且 available；`targetIds` 省略用选项 targets，显式须与选项一致（self 模式禁止目标）；`contextValues` 必须与决策时一致，并随延迟待办保存。执行器 done → 记录结果事实（outcome 配置）并在玩家可观察时叙事并消费同源待办；wait → pending（既定 actionId/targetIds/dueAt=now）；cancel → cancelled。返回 `{status:'done',actionId,targetIds,actionEvent}` / `{status:'waiting',actionId,targetIds,pending}` / `{status:'cancelled',actionId,targetIds}`。错误前缀 `interaction.execute:`。
- **结果事实与回环**：`outcome = { kind?, facets?, visibility?: private|present|public|secret, perception?: { difficulty? }, payload?, results? }`；结果事实 actors = actor + targets、perception 由 outcome 派生、payload/results 合并、causality 从源事件派生、occurredAt=now；outcome 可感知（present/public）时对候选观察者 `perceiveEvent` → 写信念/结构化主张信念 → 排期后续待办。循环防护：`MAX_CAUSAL_DEPTH=3`、`MAX_CAUSAL_CHAIN=8`、`REACTION_COOLDOWN_MINUTES=10` 与同角色待办去重。
- **规则包 schema v3 多默认层**：加载顺序 `interaction-system/data/default/interaction.toml` → 域插件 `data/default/interaction.toml`（按路径排序）→ `mods/<mod>/definitions/interaction.toml`；每层必须 `schema_version = 3`（v1/v2 报迁移错误）；跨默认层规则包/行动 id 冲突报错；mod 深合并覆盖（数组替换、`null` 删除）并可新增。
  - `[rule_packs.<id>]`：`label? / situations（非空五类数组）/ match?（kinds/facets_all/facets_any/intents/roles/claim_truths）/ when? / enabled? / actions`。
  - 行动：`label? / executor / base? / threshold? / enabled? / when? / targeting? / outcome? / dimensions? / traits? / context? / considerations? / modifiers? / result_keys? / narrative_event?`；considerations 无 range 取字段元数据（`situation.*` 新目录、`dim.*`、provider 字段 min/max；动态 `payload.*` 等需显式 range）。`outcome` 支持 `kind/facets/visibility/perception/payload/results/reveals`；`reveals = { source_event = true }` 表示行动被感知时向观察者揭示“行动者知道源事件”（由 kernel 写通用元知识）。
  - 三层校验：loader（`interaction.toml:` 前缀）→ post-definition（dim/trait/新 situation 字段/source）→ `game:plugins_loaded` 运行期引用（executor/narrative 事件/provider 字段/范围；经 `errorReporter`）。
  - 默认数据：`interaction-system` default(confront/gossip)+offer(`offer_accept/offer_decline/offer_negotiate`)；`ntr-system` `ntr_*`（stakeholder/bonded/third 角色门控）；`h-exposure` `exposure_*`；`evidence-system` `threat_*/leverage_*/deception_*`；`data/samples/shame.toml` 为保留的 v3 样例。
- **执行器契约**：`context = { actionId, rule, pending, actorId, targetIds, primaryTargetId, sourceEvent, situation, profile, targetProfiles, now, services }`；返回 `{status:'wait'}` / `{status:'cancel'}` / `{status:'done', targetIds?, summary?, results?, payload?, narrate?, narrativeParams?}`；内置 `wait_for_target`（等待全部目标同地点）/ `share_information`（告知并排期）；`ntr-system` 注册领域执行器 `ntr_complete`（立即完成自我行动）/ `ntr_disclose`（定向告知 `targetIds` 并排期反应）；自定义执行器经 `registerExecutor` 注册。
- **待办与驱动**：`PendingReaction = { id, characterId, sourceEventId, targetIds, situationType, dueAt, reactionDelayMinutes, actionId, rootEventId, causalDepth, createdAt, contextValues? }`；监听 `game:time_advanced`（priority 100）与 `map:arrived`（忽略 `method === 'cancel'`），按 `dueAt+id` 排序处理；单条异常上报隔离；存档 provider `interaction-system` `{ pending }`；resettable `plugin:interaction-system`。
- 依赖：`event-fact-system ^2` / `observation-system ^2` / `proposition-system ^2` / `evaluation-system ^4` / `trait-system ^1`；`narrative` 与 `talents` 为软依赖。完整架构与 trace 说明见 `docs/interaction-framework.md` 与 ADR-0040/0041/0042。

#### situation-awareness — 通用情境感知编排（situation-awareness 1.0）

```typescript
ctx.api.call('situation-awareness', 'registerActivitySource', source)          // → boolean
ctx.api.call('situation-awareness', 'observeEventAtLocation', eventId, locationId, excludeIds?) // → string[]
ctx.api.call('situation-awareness', 'observeActivityForObserver', eventId, observerId) // → void
ctx.api.call('situation-awareness', 'runKnowledgeDisplayPass')                 // → void
```

- 通用自动感知/知识传播编排层（不依赖 H/NTR）：
  - `registerActivitySource({ id, listActiveAtLocation(locationId) => [{ eventId, locationId }] })`：领域活动源只读查询，不复制领域状态；
  - `observeEventAtLocation`：让同地点非参与者/非排除/非离线角色经 `interaction.ingest` 观察事件（`observation.perceiveEvent` 观察力 vs 难度）；`observeActivityForObserver` 指定单个观察者；
  - 自动监听：`map:arrived`（priority 200，过滤 `method` 为 `travel`/`teleport`）查询活动源并观察进行中活动；`game:time_advanced`（priority 200）和到达地点时运行 `runKnowledgeDisplayPass`；
  - 知识显示/泄漏：对 `event:<id>` 已知情者 A，同地点观察者经 `observation.perceiveCue` 察觉其神态；难度 `clamp(30,95,70+round((self_control-50)*0.5))`；元命题 id `knowledge:<A>:event:<id>`（`proposition-system/meta.ts`：category `meta.knowledge`、truth `true`、显式二层）。
- 公开行动揭示知识归 `interaction`：`outcome.reveals = { source_event = true }`（TOML 内 `reveals = { source_event = true }`）→ 观察者感知行动事实后自动得到“行动者知道源事件”的元知识（`believe/inference`）。
- H 领域适配器 `h-scene-source`：`h:start` 写带顶层 `locationId` 的 `h_scene`（difficulty 非隐藏 30/隐奸 80；target intent 由 `sp_flag.unconscious_h/sleeping` 推断）并调用 `observeEventAtLocation`；注册活动源（参与者仍 `h_state.is_h`）。NTR 不监听 H/时间/地点事件。
- 依赖 `event-fact-system / proposition-system / observation-system / interaction-system / trait-system`；无存档状态。完整说明见 `docs/situation-awareness.md`，决策见 ADR-0047。

#### intimacy — 亲密情境层（intimacy-situation 1.0）

```typescript
ctx.api.call('intimacy', 'compose', input)                          // → SituationFrame
ctx.api.call('intimacy', 'getPerspective', frame, characterId)       // → SituationPerspective
ctx.api.call('intimacy', 'evaluate', input)                          // → IntimacyEvaluationResult
ctx.api.call('intimacy', 'decide', input)                            // → IntimacyDecisionResult
ctx.api.call('intimacy', 'execute', input)                           // → Promise<InteractionExecuteResult>
```

- `compose(input)`：`input = { roles, occurrences?, focusEventId?, roleAwareness?, intentAttributions?, phase?, locationId?, at? }`。`roles` 为 `角色位 → 角色 ID[]`（至少一个角色位；角色位须为英文/拼音标识符；持有人数组可为空；人数不触发特殊路径）；`occurrences` 支持事件、命题、状态断言；`focusEventId` 必须是 occurrences 中的事件发生项；`roleAwareness` 按角色位声明 `public/revealedByEventIds/revealedByPropositionIds`；`intentAttributions` 声明某角色对事件参与者意图的归因（可不同于客观意图）。组合时校验引用存在与重复；错误前缀 `intimacy.compose:`。返回独立的 `SituationFrame`，不存储、不写存档。
- `getPerspective(frame, characterId)`：按 `observation.getEventKnowledge` 与 `proposition.getKnower` 裁剪焦点视角，返回 `{ characterId, roles, events, propositions, states, intentAttributions }`。角色位按 self/public/揭示证据裁剪已知持有人（未知时 `known:false`、`holders:[]`）；事件/命题仅在实际知情时进入；状态断言在主体知情（`knownBySubject` 缺省 true）或揭示证据实际知道时进入；只返回该角色自己的意图归因。错误前缀 `intimacy.getPerspective:`。
- `evaluate/decide/execute`：`input = { frame, characterId, counterpartRoles?/targetRoles?, detail? }`（execute 另有 `actionId`）；以 `frame.focusEventId` 为锚点调用 evaluation/interaction。只有焦点视角知道焦点事件时才评价/决策；`counterpartRoles/targetRoles` 按已知角色位解析为角色 ID（未知角色位不泄露持有人）。`evaluate` 返回 `{ frame, characterId, perspective, focusEventId, known, counterpartIds, contextValues, evaluation|null }`；`decide` 同形含 `decision|null`；`execute` 先按目标角色位决策，再调用 interaction 执行。评价与决策附带角色相对上下文 `intimacy.relation.<from>.<to>.<axis>` / `intimacy.consent.<from>.<to>.<act>`（allow=1/deny=0）/ `intimacy.agreement.<from>.<to>.<type>`（active=1）/ `intimacy.stake.<from>.<to>.<field>`，以及焦点事件意图归因 `intimacy.intent.<actorRole>`（`intentional=1/accidental=2/induced=3/coerced=4/unconscious=5`，仅焦点事件、已知且唯一持有人角色位），仅由已知且唯一持有人的角色位派生；`contextValues` 随 interaction 执行和延迟待办保留。
- 依赖 `event-fact-system` / `observation-system` / `proposition-system` / `evaluation-system` / `interaction-system` / `relationship-system` / `stake-system`；无状态、无存档 provider；注册 `intimacy` 上下文 provider 用于字段校验（值由上述 API 注入）。完整说明见 `docs/intimacy-situation.md`。

#### ntr — NTR 领域模型（ntr-system 5.0）

```typescript
ctx.api.call('ntr', 'inspectSituation', input) // → NtrSituationReport
//   input = { frame, characterId, bondedId?, objective? }
ctx.api.call('ntr', 'inspectBond', input)      // → NtrBondReport
//   input = { characterId, bondedId, propositionIds?, includeEndedAgreements? }
ctx.api.call('ntr', 'react', input)            // → NtrReactionResult
//   input = { frame, characterId, bondedId?, counterpartRoles?, persist? }
```

- 领域契约：NTR 是只读视角家族，不存 NTR 线/进度/阶段/角色位/标签。卷入来自事件（`ntr.toml` 配置的 `realized_facets/attempt_facets`、actors、intent、constraints）+ 关系持续角色（默认 `lover/paramour/fwb`）；stake 的 `exclusiveExpectation` 是 perceived claim，`agreement` 是唯一共同规范来源（`terms`: `mode/scope/acts/partners/exceptions/disclosure/arranged`）。判断正交：`ntrFamily / exclusiveViolation / voluntaryInfidelity / permitted / arranged / bss / rival / undisclosed / halfDiscovered / confirmed / attemptOnly / multipleThirds`（详见 `docs/ntr-system.md`）。
- `inspectSituation`：帧角色位约定 `stakeholder`（含 `characterId`）、`bonded`（唯一持有人或显式 `bondedId`）、可选 `third`（可多持有人/未知/缺席）等，不要求三个角色互不相同；默认焦点视角（`intimacy.getPerspective`，未知第三方不泄露），`objective: true` 才给全知结构（供叙事/调试，不用于角色反应）。
- `inspectBond`：无帧长期报告（事件扫描 + 关系卷入 + 可选 `propositionIds` 知情 + 响应状态 + `history`）；`includeEndedAgreements` 控制是否含已结束协议。
- `react`：`intimacy.evaluate` → 对每个 counterpart `response.deriveState(..., overrides 保留已有 selfAwareness/externalDisplay)` → 默认 `response.setState`；返回 `{ report, evaluation, responses, persisted }`；焦点未知焦点事件时 `evaluation.known=false`、`responses=[]`。
- 上下文 provider `ntr`（数值结构字段，不暴露 bss/绿帽标签）：`role.stakeholder/bonded/third`、`involvement.realized/attempt/actorCount`、`knowledge.level`、`event.voluntary`、`subject.violation/permitted`、`pair.bonded/third/partner/involved`、`pair.agreement.exclusive/open/permission`、`pair.violation/permitted`、`pair.perceivedClaim`、`pair.voluntary`（详见 `docs/ntr-system.md`）。
- 域默认规则包 `data/default/interaction.toml`（schema v3）按 `ntr.role.*`/`ntr.pair.*` 门控：stakeholder 行动（`ntr_confront/ntr_confide/ntr_hide_deny/ntr_observe_probe/ntr_tease/ntr_arrange_encourage/ntr_leave`）、bonded 行动（`ntr_confess/ntr_report/ntr_continue/ntr_end`）、third 行动（`ntr_pursue/ntr_report/ntr_withdraw`）；领域执行器 `ntr_complete`（即时完成自我行动）与 `ntr_disclose`（定向告知 `targetIds` 并排期反应）。口上见 `data/default/narrative/blocks/ntr-reactions.toml`。
- `data/default/ntr.toml`（mod 可覆盖 `definitions/ntr.toml`）：`schema_version = 1`；`[involvement] realized_facets / attempt_facets / roles`。
- 内容接入：自动发现/到达地点观察/二阶知情/公开行动揭示已属通用层（`situation-awareness` + `h-scene-source` + `interaction.outcome.reveals`，见 ADR-0047）；`ntr-system` 不再监听 `h:start/map:arrived/game:time_advanced`。NTR 保留：参与者过滤（忽略 `witness/present/observer/audience`）、NTR 规则公开行动声明 `outcome.reveals.source_event`、手动内容指令 `data/default/instructions/ntr-actions.toml` 的 `ntr_flirt / ntr_investigate / ntr_collect_evidence / ntr_threaten / ntr_disclose`（效果与叙事见 `docs/ntr-system.md`）。现状与分组见 `docs/ntr-content-plan.md`。
- 依赖 `intimacy-situation / proposition-system / stake-system / relationship-system / event-fact-system / observation-system / response-system / interaction-system / evidence-system`；无状态、无存档 provider。作者提示词见 `docs/ntr-authoring.md`，完整契约见 `docs/ntr-system.md`。

#### body-shape — 身体特征（2026-11）

```typescript
ctx.api.call('body-shape', 'getSnapshot', charId, { only? })    // → BodySnapshot | null
//   一次取全：mode/sex/age/height/weight/bodyFat/shoulder/circumference/leg/
//   penis/penisSizeRank/vagina/shape/relativeHardness/bust/hip/growthTiming
//   only: 只计算指定字段（其余 null）——热路径只读单项时用，避免全维度计算
ctx.api.call('body-shape', 'resolvePath', segments, ctx)        // 条件代理 body_shape.* 的转发目标（一般不用手调）
ctx.api.call('body-shape', 'resolvePenis', charId, s?)          // → PenisMetrics | null（纯查询零写入；s = 假想相对硬度，
//   由内部 S 曲线派生当前尺寸/硬度；h-arousal 传 E 用。女/未配置 → null）
ctx.api.call('body-shape', 'diagnose', charId)                  // → ProjectionDiagnostic[]（只读投影/相关性诊断；同时报告 warning）
```

形状分类（无年龄成长；写实/ACG 共用；低层库面 `bodyShapeQuery.*`）：

| 方法 | 返回 | 说明 |
|---|---|---|
| `getShapeMetrics(charId)` | ShapeMetrics \| null | 胸型/八字奶/阴唇形状 |
| `setShapeBase(charId, patch)` | ShapeMetrics \| null | 写形状分类（发 `character:changed`） |
| `generateShape({ only? })` | Partial<ShapeAuthored> \| null | 纯随机生成（不写实体） |
| `applyGeneratedShape(charId, { only? })` | ShapeMetrics \| null | 生成并写入（发 `character:changed`） |

定型锚点 / 成长策略（低层库面 `bodyShapeQuery.*`，非跨插件契约；`diagnose` 同时是公共 API）：

| 方法 | 返回 | 说明 |
|---|---|---|
| `getAnchorAge(charId)` | number \| null | 读定型年龄（缺省 18） |
| `setAnchorAge(charId, age)` | number \| null | 写定型年龄（≥0，发 `character:changed`） |
| `getGrowthMode(charId)` | '跟随' \| '封顶' \| '定格' \| null | 读成长模式 |
| `setGrowthMode(charId, mode)` | mode \| null | 写成长模式（发 `character:changed`） |
| `getAdultProjection(charId)` | Record<string, { value, clamped, ceiling }> \| null | 只读成年投影 |

- 条件：`body_shape.{id}.定型年龄`、`body_shape.{id}.成长模式`、`body_shape.{id}.成年投影.{channel}`（`.上限` / `.受限`）、`body_shape.{id}.形状.{胸型|八字奶|阴唇形状}`、`body_shape.{id}.阴茎.{持久度|恢复力}`。

> 低层逐字段 getter/setter 仍以 `bodyShapeQuery` 从插件模块导出，供算法测试与插件内部使用；
> 它们不再是跨插件的运行时 API 契约（避免几十个字段变成稳定接口）。

- 儿童只存**定型基准**：当前值 = 定型基准 × `f(生长年龄) / f(定型年龄)`（读时派生）。`set*Base` 写快照，`set*Current` 把孩子当前值反算成基准；`applyAcgDesign` 才是「已知年龄的权威数据」导入入口（原样落库 + 设 `定型年龄`）。
- 条件走代理域 `body_shape.*`；完整方法表（数十个）见 `docs/body-shape-system.md` §API。

#### dialogue — 交互式对话树

```typescript
ctx.api.call('dialogue', 'startConversation', ref, speaker?)// → void（交互对话；ref = ConversationRef 或 "character:令狐冲/teach_sword" / "scene:任务ID/内嵌对话ID" 简写，speaker 可选默认说话者）
ctx.api.call('dialogue', 'getConversation', type, key, name?) // → Conversation | undefined（查找对话数据；type=character|global|quest|event|scene）
ctx.api.call('dialogue', 'registerSceneConversations', sceneId, dialogues) // → void（任务系统运行时注册内嵌对话）
```

- `startConversation` 需显式传 ref（ConversationRef 或简写字符串）；「交谈」指令自动选取选中角色第一个对话
- 反应式口上/叙事文本不再由 dialogue-system 提供——统一走 `narrative.emit`（见下文 narrative API）

#### follow — 跟随/同行系统（2026-08-10）

```typescript
ctx.api.call('follow', 'isFollowing', charId)                 // → boolean（is_follow ≠ 0）
ctx.api.call('follow', 'getMode', charId)                     // → number（0-4）
ctx.api.call('follow', 'setMode', charId, mode)               // → boolean（0/1/2/4；3 已移除会报错）
ctx.api.call('follow', 'invite', charId)                      // → boolean（智能跟随，= setMode(1)）
ctx.api.call('follow', 'end', charId, reason?)                // → boolean（解除；reason: instruction/fatigue/offline）
ctx.api.call('follow', 'getFollowers')                        // → string[]（所有跟随中的角色 ID）
ctx.api.call('follow', 'isControlled', charId)                // → boolean（跟随中——character-system AI 移动跳过查询）
```

- 模式语义（复刻 erArk `is_follow`）：0 不跟随 / 1 智能跟随（玩家移动时同位置跟随者瞬移同步）/ 2 强制跟随（每小时移动到玩家位置）/ 3 已移除（方舟专属）/ 4 召唤 TODO（存储 + warning，AI 未实现）
- 事件：`follow:started` `{character, mode}`、`follow:ended` `{character, reason}`（自定义域，带插件前缀）
- 条件字段：`character.{id}.following`（boolean）、`character.{id}.follow_mode`（number）——数据存实体顶层镜像字段（`following`/`follow_mode`），与 `sp_flag.is_follow` 单点同步
- 前提：`TARGET_IS_FOLLOW` / `TARGET_NOT_FOLLOW` / `IS_FOLLOW` / `NOT_FOLLOW` / `IS_FOLLOW_4` / `NO_TARGET_OR_TARGET_CAN_COOPERATE`
- 效果：`set_follow`（params: `mode` 0-4 **必填**、target——指令效果链用，等价 erArk 效果 363/365；缺 mode 报错拒绝，防漏写参数静默变"结束同行"）
- 自动解除：疲劳（可选绑定 `hp` ≤1，未绑定则跳过）、角色离线（character:offline）、隐奸开始（h-hidden 走 follow API）
- 完整说明见 `docs/follow-system.md`

#### effect-system — 效果执行

```typescript
ctx.api.call('effect-system', 'execute', effects, execCtx)    // → Promise<void>
ctx.api.call('effect-system', 'registerType', type, handler)  // → void
ctx.api.call('effect-system', 'hasType', type)                // → boolean
```

- effect handler 签名：`(params, execCtx) => boolean | Promise<boolean | void>`
- 任务系统注册的 effect 类型（quest-system 域内使用）：
  `set_var = { type = "set_var", params = { scene?, var = "key", value = ... } }`（写场景变量；`scene` 省略 = 最新激活场景，详见 `docs/quest-system.md` 场景变量）

#### status — 状态效果

```typescript
ctx.api.call('status', 'hasStatus', charId, statusId)         // → boolean
ctx.api.call('status', 'getStack', charId, statusId)          // → number
ctx.api.call('status', 'getRemaining', charId, statusId)      // → number（剩余分钟）
ctx.api.call('status', 'apply', charId, statusId)             // → void
ctx.api.call('status', 'remove', charId, statusId)            // → void
```

#### counter-system — 计数器/统计视图

```typescript
ctx.api.call('counter-system', 'get', charId, key, ...rest)           // → 计数/视图读数
ctx.api.call('counter-system', 'real', charId, key, ...rest)          // → 真实值（减初始）
ctx.api.call('counter-system', 'list', charId, counterId)             // → { initial, named, list } | null
ctx.api.call('counter-system', 'listGroup', charId, counterId, dim1?) // → 分组表节点（UI 渲染用）
ctx.api.call('counter-system', 'relationList', charId, roleId)        // → 具有该显式角色的目标 id 列表（读 relationship）
ctx.api.call('counter-system', 'defs')                                 // → 当前作用域计数器定义
ctx.api.call('counter-system', 'views')                                // → 当前作用域视图定义
```

- 计数器在 `counters.toml` 声明（scope/type/event/add/初始）；只读视图包装已有数据源，不搬家、不双写。
- 效果 `counter_add`：目标可为 number / group_table / list（参数见手册）。
- 完整说明见 `docs/counter-system.md`。

#### abilities — 能力

```typescript
ctx.api.call('abilities', 'getDefinitions')                   // → Record<string, AbilityDef>（能力定义表；UI 展示用）
ctx.api.call('abilities', 'settleJuel', charId)               // → string[]（睡眠宝珠转换：状态值→宝珠+清零
                                                              //   +反感抵消；返回叙事文本行。sleep-system 调用）
ctx.api.call('abilities', 'getByTag', charId, tag)            // → {id, level, xp}[]
ctx.api.call('abilities', 'hasTag', charId, tag)              // → boolean
ctx.api.call('abilities', 'getLevel', charId, abilityId)      // → number
ctx.api.call('abilities', 'gainXp', charId, abilityId, xp)    // → void（xp 模式即时升级）
ctx.api.call('abilities', 'checkUpgrade', charId)             // → void（2026-08-11：结算点调用，
                                                              //   condition 模式能力按 per-level needs
                                                              //   升级 + 扣宝珠；睡眠/H结束调用）
ctx.api.call('abilities', 'registerLevelCapProvider', fn)     // → void（2026-09-23 秘籍系统：外部层数上限
                                                              //   fn(charId, abilityId, def) → number|null，
                                                              //   null = 不表态；多个取最小。只拦增长不回退）
ctx.api.call('abilities', 'registerXpCurveProvider', fn)      // → void（外部经验曲线（品级表驱动）：
                                                              //   fn(charId, abilityId, def, level) → number|null）
ctx.api.call('abilities', 'recheck', charId, abilityId?)      // → void（外部上限放宽后补升；幂等）
ctx.api.call('abilities', 'getMaxLevel', charId, abilityId)   // → number（def.max_level 与外部提供者取 min）
```

#### talents — 天赋查询（ability-progression 3.0 / ADR-0041）

```typescript
ctx.api.call('talents', 'has', charId, talentId)              // → boolean
ctx.api.call('talents', 'getLevel', charId, talentId)         // → number（存在性天赋为 1/0）
ctx.api.call('talents', 'list', charId)                       // → string[]（已拥有天赋 id，排序）
ctx.api.call('talents', 'getModifiers', charId, formula, filter?) // → { plus?, multiply? }[]
                                                              //   formula 如 "evaluation.norm_conflict"
                                                              //   filter = { facets?: string[] }
```

- `getModifiers` 读取 `talents.toml` 中 `modifiers` 的 `formula` 匹配项，按天赋等级缩放 `plus/multiply`；只接受 `when_facet` / `when_facets_any` 的 facets 过滤；带 `when_tag / when_type / when_ability / condition` 的 modifier 不进入评价公式点（命令/战斗公式专用）。evaluation-system 通过可选 API 调用，未启用本插件时为空。
- 同时向 core `context-registry` 注册只读目录：`skill.<能力id>`（能力等级；字段/范围按当前 mod 能力定义动态校验）、`talent.<天赋id>`（拥有/等级；按天赋定义校验）。

#### manual — 秘籍-技能系统（2026-09-23）

```typescript
ctx.api.call('manual', 'getState', charId, manualId)          // → ManualState|null（{ level, cap, maxLayer,
                                                              //   nextCost, canPractice, reasons[], heldVolumes[] }）
ctx.api.call('manual', 'listManuals', charId)                 // → ManualState[]（持有载体的 + 已修炼的）
ctx.api.call('manual', 'practice', charId, manualId, layers)  // → { ok, gained, reasons[] }（layers=0 = 连修到底）
ctx.api.call('manual', 'grantLayer', charId, manualId, toLayer)  // → { ok, gained, reasons[] }（剧情直给，不花经验）
ctx.api.call('manual', 'unlockCap', charId, manualId, cap)    // → boolean（永久提升可练上限，只增不减）
ctx.api.call('manual', 'getConfig')                           // → { exp_attr, slot_attr, wit_attr, xp_per_wit,
                                                              //     kill_exp_divisor, first_kill_multiplier }
```

#### internal — 内功装配（2026-09-23）

```typescript
ctx.api.call('internal', 'equip', charId, abilityId)          // → { ok, reason? }（可装配 = 能力有 equipped_mods）
ctx.api.call('internal', 'unequip', charId, abilityId)        // → { ok, reason? }
ctx.api.call('internal', 'list', charId)                      // → string[]（装配中的能力 ID）
ctx.api.call('internal', 'slots', charId)                     // → { used, total, unlimited }（total=-1 = 无限）
```

- 效果类型（可在任何指令/任务 effects 使用）：`practice_manual`（params.manual / params.layers，0=连修到底）、
  `learn_manual_layer`（params.manual / params.layer，剧情直给层数，不花经验）、
  `unlock_manual_cap`（params.manual / params.cap，永久提升可练上限）、
  `equip_internal` / `unequip_internal`（params.ability）、`grant_exp`（params.amount）、
  `open_manual_panel`（params.manual?，打开「秘籍」面板）
- 插件域事件：`manual:layer_gained`（`{character, manual, layer}`）、`manual:cap_unlocked`、
  `internal:equipped` / `internal:unequipped`
- 条件路径：`character.{id}.manuals.{秘籍ID}.level` / `.cap_unlocked`、`character.{id}.equipped.{能力ID}`
- 注册给其他插件的提供者：`abilities.registerLevelCapProvider` / `registerXpCurveProvider`（层数上限与经验曲线）、
  `combat.registerSkillCostProvider`（技能没写 `cost` 时按品级表给蓝耗）、`follow.isFollowing`（技能经验闸门）
- 完整说明：`docs/manual-system.md`

#### inventory — 背包物品

```typescript
ctx.api.call('inventory', 'getEquipmentSlots')                // → EquipmentSlot[]（装备槽定义；UI 初始化用）
ctx.api.call('inventory', 'addItem', charId, itemId, count)   // → void
ctx.api.call('inventory', 'removeItem', charId, itemId, count)// → boolean（成功 true；物品不存在/数量不足/角色不存在 false）
ctx.api.call('inventory', 'useItem', charId, itemId, targetId?)// → Promise<boolean>（consume 默认 true 先扣 1，数量不足
                                                              //   返回 false 不执行 effects；consume=false 只执行 effects；
                                                              //   targetId 提供时 effects 目标用 targetId）
ctx.api.call('inventory', 'getInventory', charId)             // → {itemId, count}[]
ctx.api.call('inventory', 'getByTag', charId, tag)            // → {itemId, count}[]（按物品 tag 查询——confinement 携袋等）
ctx.api.call('inventory', 'equip', charId, itemId, slot)      // → void
ctx.api.call('inventory', 'unequip', charId, slot)            // → void
```

#### set — 套装检测

```typescript
ctx.api.call('set', 'checkSets', charId)                      // → Promise<void>（检查套装状态：凑齐给效果、失去件移除）
ctx.api.call('set', 'getActiveSets', charId)                  // → string[]（激活的套装 ID 列表）
```

#### hunger-system — 饥饿系统

```typescript
ctx.api.call('hunger-system', 'getHunger', charId)            // → number（当前饥饿值）
ctx.api.call('hunger-system', 'getDigestion', charId)         // → number（当前消化剩余分钟）
```

- 饥饿值增长收敛于引擎行动级结算（erArk realtime_settle 语义）；本插件负责进食/消化/NPC 自动进食/每日口粮
- 效果类型：`eat_food`（params: {itemId}；需背包有食物且消化剩余=0；扣食物→减饥饿值→设消化 CD→回体力/气力）
- 数据配置：h-config.toml `[hunger]`（digestion_per_hour/npc_auto_eat_threshold/daily_ration_id/daily_ration_count），可 patch/override
- 完整说明见 `docs/hunger-system.md`

#### combat — 战斗骨架

```typescript
ctx.api.call('combat', 'getCombatContext')                    // → CombatContext | null
ctx.api.call('combat', 'getCombatState')                      // → 快照（含 stats/channels/effects）
ctx.api.call('combat', 'registerRuleSet', {
  id: 'my-ruleset',                                            // 归属/诊断
  hooks: { hookName: handler },                                // 公式/生命周期钩子（可返回 number 或 {value, parts}）
  actions: { myAction: handler },                              // 自定义战斗动作（同名覆盖）
  appliers: { myApply: handler },                              // zone 条目的施加器
})                                                             // → void（子插件扩展的唯一入口）
ctx.api.call('combat', 'addZoneEffect', entityId, partial)    // → void（modify_stat / modify_channel / …）
// 运行时实例：src/plugins/combat-base/effect-instance.ts
//   ZoneEffect（效果区状态） / SkillEffectEntry（相位词条）
//   getCombatState().effects[] = toSnapshot(ZoneEffect)，字段名保持稳定
ctx.api.call('combat', 'recalcStats', entityId)               // → void
ctx.api.call('combat', 'start', enemies, allies?)             // → void（发出 combat:start）
ctx.api.call('combat', 'executeAction', actorId, action, targetId) // → void（发出 combat:turn）
ctx.api.call('combat', 'end', winner, outcome)                // → void（发出 combat:end）
// 技能蓝耗（2026-09-23 秘籍-技能系统）：显式 cost 优先 → 外部提供者 → 0
ctx.api.call('combat', 'getSkillCost', charId, skillId)        // → number（战斗内校验/UI 同一口径）
ctx.api.call('combat', 'registerSkillCostProvider', fn)        // → void（fn(charId, skillId, def) → number|null；
                                                              //   秘籍系统按品级表 cost 注册；显式 cost 时提供者不参与）
// 公式中间量通道（机制层：base 只存不解释，语义由注册通道的插件定义）
ctx.api.call('combat', 'registerChannel', { id, label?, description? })  // → void（幂等）
ctx.api.call('combat', 'getChannels')                         // → [{id,label,description,source}]
// 公式明细（调参/调试/UI）
ctx.api.call('combat', 'getLastFormula')                      // → {hook,parts,channels,value} | null
ctx.api.call('combat', 'getFormulaHistory', n?)                // → FormulaRecord[]（最近 50 条）
ctx.api.call('combat', 'clearFormulaHistory')
ctx.api.call('combat', 'setFormulaDetail', on)                // 明细写入叙事日志
ctx.api.call('combat', 'getFormulaDetail')                    // → boolean
// 已注册的动作/施加器名（数据校验/UI 用）
ctx.api.call('combat', 'getBattleActionNames')                 // → string[]
ctx.api.call('combat', 'getApplyNames')                        // → string[]
// 效果条目解析 / 挂载
ctx.api.call('combat', 'resolveEffect', raw)                   // → { ok, entry } | { ok:false, error }
ctx.api.call('combat', 'addResolvedEffect', entityId, entry, opts?)  // → void（被动/天赋常驻编译）
ctx.api.call('combat', 'mountResolved', entityId, entry, opts?)      // → Promise（保留层数/合并/时长）
ctx.api.call('combat', 'mountEffect', entityId, effectId, opts?)     // → Promise（按库条目 id 挂载）
ctx.api.call('combat', 'applyDamage', entityId, amount, opts?)       // → Promise<void>（走死亡/复活相位）
// 效果库 / 随机源
ctx.api.call('combat', 'recordFormula', rec)                   // → void（自定义公式阶段写入明细）
ctx.api.call('combat', 'getParamVocab')                        // → 参数白名单（中文标签/类型/说明）
ctx.api.call('combat', 'getEffectCatalog')                     // → 效果库目录（UI 表单数据源）
ctx.api.call('combat', 'setRng', rng)                          // → void（注入 RNG，测试确定性）
```

#### combat-wuxia — 武侠战斗规则集（武侠 mod 提供，extends combat-base）

> 只在加载 `武侠` mod 时启用；API 命名空间仍为 `combat-wuxia`。
> 代码在 `mods/武侠/plugins/combat-wuxia/`，数据在 `mods/武侠/definitions/`。

```typescript
ctx.api.call('combat-wuxia', 'getSnapshot', charId)           // → 六维/系数/风格/防御面板
ctx.api.call('combat-wuxia', 'getUsableSkills', charId)       // → 可用主动技（八系过滤）
ctx.api.call('combat-wuxia', 'getAbilitiesByTag', charId, tag)// → {id, level}[]（只按 tags；类别不走标签）
ctx.api.call('combat-wuxia', 'getPassivesByKind', charId, kind) // → {id, level}[]（被动类别：内功/护体/轻功/异术）
ctx.api.call('combat-wuxia', 'getChannels')                   // → 武侠通道清单（先攻/命中率/…）
ctx.api.call('combat-wuxia', 'previewDamage', sourceId, skillId?, level?, targetId?)
                                                              // → {parts, value, hitRate, hitParts}
ctx.api.call('combat-wuxia', 'setFormulaDetail', on) / ('getFormulaDetail')
// 公式与通道的权威说明见 docs/combat-system.md
```

#### quest — 任务

```typescript
ctx.api.call('quest', 'start', sceneId)                       // → void（start_scene 别名，event/quest 通用）
ctx.api.call('quest', 'getActiveScenes')                      // → string[]（活跃 scene ID 列表）
ctx.api.call('quest', 'getSceneStatus', sceneId)              // → 'not_started' | 'active' | 'completed'
ctx.api.call('quest', 'advanceStep', sceneId, nextStepId)     // → void
ctx.api.call('quest', 'checkAutoStart')                       // → void（M3：统一自动启动入口——求值所有未开始场景的 condition/auto_start_condition，满足即启动）
// 动态 scene（2026-08-14 confinement-system 追捕委托）——解决"敌人 id 运行时才知道，写不进 TOML"
ctx.api.call('quest', 'registerDynamicScene', sceneId, scene) // → void（注册运行时构造的 Quest 对象）
ctx.api.call('quest', 'startDynamicScene', sceneId, scene)    // → void（注册 + 启动一步完成）
ctx.api.call('quest', 'unregisterDynamicScene', sceneId)      // → void（移除动态 scene——追捕结束/读档重建）
// ⚠️ 动态 scene 不随存档序列化：注册方（如 confinement）负责在存档 restore 后按原样重建
// 触发器索引（C6，2026-08-14）——triggers 声明 → command hook + dialogue_end 索引重建
ctx.api.call('quest', 'reindexTriggers')                      // → void（新增/删除带 triggers 的任务后调用；初始/读档自动重建）
// 运行时注册（C7，2026-08-14）——动态/制式任务生成入口：写入 mod.quests（数据走与 TOML 任务
// 同一套校验/执行链路）+ 立即重建触发器索引 + 检查 condition 自动触发。重复 id → errorReporter
//（区别于 registerDynamicScene：后者注册进独立动态表，不持久；本 API 注册后常驻 mod.quests）
ctx.api.call('quest', 'registerScene', scene)                 // → void（scene 为完整 Quest 对象；id 需全局唯一，建议前缀/时间戳）
// 场景变量（C2，2026-08-14）——任务间通信走数据；同步实现（条件引擎 resolvePath 同步求值链直接调用）
ctx.api.call('quest', 'getVar', sceneId, key)                 // → any（场景变量值；场景不存在/未设置 → undefined）
ctx.api.call('quest', 'setVar', sceneId, key, value)          // → void（写场景变量；scene 必须已激活）
// 对应 effect：set_var = { type = "set_var", params = { scene?, var = "key", value = ... } }
//   scene 省略 → 最新激活场景
// 条件路径：quest.{sceneId}.var.{name}（如 quest.切磋任务.var.won_duel == 'yes'）；quest.{sceneId}.status 同域
```

#### gain-rule-system — 条件获得规则（2026-08-16）

```typescript
// 统一「满足条件后获得xx」管线——自动/事件/手动触发；天赋/物品/成就统一调度
ctx.api.call('gain-rule-system', 'checkAuto', charId, context)
//   → Promise<void>（检查单角色 auto 规则；context: 'execution'|'npc-settle'|'sleep'）
ctx.api.call('gain-rule-system', 'checkAll', context)         // → Promise<void>（全量检查；缺省 'sleep'）
ctx.api.call('gain-rule-system', 'queryManualCandidates', charId)
//   → CompiledRule[]（手动候选——UI 待设计时接线）
ctx.api.call('gain-rule-system', 'confirmManual', charId, ruleId)
//   → Promise<boolean>（手动确认，跳过条件直接执行）
ctx.api.call('gain-rule-system', 'listRules')                 // → CompiledRule[]（调试/校验）
ctx.api.call('gain-rule-system', 'isAchievementUnlocked', achId, targetId?)
//   → boolean（成就达成查询；targetId 缺省按成就 scope 解析）
ctx.api.call('gain-rule-system', 'getGlobalAchievements')     // → Record<string, boolean>（全局成就表）
```
效果类型（可在任何指令/任务 effects 使用）：`grant_talent`（params.talent，含 replace 升级链）、
`remove_talent`（params.talent）、`record_achievement`（params.id）。详见 `docs/gain-rule-system.md`。

##### script 步骤（C3，2026-08-14）——脚本执行上下文（非 ctx.api.call，脚本内直接可用的变量/函数）

```typescript
// 任务步骤 type = "script"、script = "xxx.js"（mods/{mod}/scripts/ 下，raw 文本加载）时，
// 脚本在沙箱 with(ctx) 中执行，ctx 提供：
sceneId: string                            // 当前 scene id
stepId: string                             // 当前步骤 id
params: Record<string, any>                // 步骤 params 字段（TOML 注入）
sourceId: string | null                    // 执行来源角色（step.source，默认 player）
targetIds: string[]                        // 执行目标角色（step.target，默认 UI 选中）
payload: any                               // custom objective 时 = 事件 payload，否则 null
getVar(key)                                // 读场景变量（同 quest.getVar 语义）
setVar(key, value)                         // 写场景变量（同 quest.setVar 语义）
say(speaker, text)                         // → void（narrativeLog.write(text, 'dialogue', 'quest-system')）
await api.call(ns, method, ...args)        // → Promise<any>（异步调用任意已注册 API）
getBinding(entityId, key)                  // → any（读绑定属性）
rand(min, max)                             // → number（[min, max] 闭区间随机整数）
// 返回值语义：string = 跳转该 step id；false = 走 step.else；undefined/其他 = 走 step.next；
// 抛错 = errorReporter 上报 + 走 step.next。沙箱屏蔽全局对象（Error 不可用，抛错用 throw '文本'）
// 完整说明见 docs/quest-system.md「script 步骤（C3）」
```

#### clothing-system — 服装框架（2026-12-26）

```typescript
ctx.api.call('clothing', 'getRegionState', charId, regionId)
//   → { visibility, skinExposure, silhouette, exposure }（0-1）
ctx.api.call('clothing', 'getOutfitSummary', charId)
//   → { visibleSerious, trueErotic, trueContrast, visibleErotic, visibleContrast }
ctx.api.call('clothing', 'assemble', charId)                    // → { views, regions }（调试/UI）
ctx.api.call('clothing', 'getWornParts', charId)                // → ClothingPart[]
ctx.api.call('clothing', 'getPart', partId)                     // → ClothingPart | undefined
ctx.api.call('clothing', 'getStyle', styleId)                   // → StyleDef | undefined
ctx.api.call('clothing', 'getStyleTags', styleId)               // → string[]
ctx.api.call('clothing', 'listStyles', filter?)
//   → StyleDef[]（filter: { category?, gender?, tag?, material? }；
//      gender 按“可穿者”过滤，unisex 总匹配；material 考虑 fixed_material）
ctx.api.call('clothing', 'listMaterials')                       // → MaterialDef[]
ctx.api.call('clothing', 'listRegions')                         // → RegionDef[]
ctx.api.call('clothing', 'listScales')                          // → ScaleDef[]
ctx.api.call('clothing', 'getTier', scaleId, value)
//   → { kind:'ordered', id, label, index, min, max } | { kind:'centered', label, side, band, distance, neutral } | null
ctx.api.call('clothing', 'getPartTier', partId, scaleId)        // → 同上（按部件字段取当前值）
ctx.api.call('clothing', 'getDecorationText', partId, vars?)    // → string | null（渲染装饰的 text_template）
ctx.api.call('clothing', 'getAxes')                              // → AxisDef[]（偏好轴注册表）
ctx.api.call('clothing', 'getDerivations')                       // → DerivationRule[]（旧 trait → 权重规则）
ctx.api.call('clothing', 'getLinearModel')                       // → LinearPreferenceModel | null（拟合线性模型）
ctx.api.call('clothing', 'getLinearFeatureValues', charId)       // → Record<featureId, number> | null（解析后的线性特征）
ctx.api.call('clothing', 'getPreferences', charId)               // → Record<axis, number>
ctx.api.call('clothing', 'setPreferences', charId, profile)      // → void
ctx.api.call('clothing', 'derivePreferences', charId)            // → Record<axis, number>（线性模型优先；无模型时回退 trait 派生）
ctx.api.call('clothing', 'derivePreferenceProfile', charId)
//   → { preferences: Record<axis, number>, archetypes: Record<archetype, number> }
ctx.api.call('clothing', 'getArchetypes', charId)                // → Record<archetype, number>（top-k 归一化）
ctx.api.call('clothing', 'setArchetypes', charId, labels)        // → void
ctx.api.call('clothing', 'listArchetypes')                       // → ArchetypeDef[]
ctx.api.call('clothing', 'deriveArchetypes', charId)             // → Record<archetype, number>
ctx.api.call('clothing', 'deriveStickiness', charId)             // → number 0-1（个体值派生）
ctx.api.call('clothing', 'getPreferenceModel')                   // → PreferenceModel（温度/软阈值）
ctx.api.call('clothing', 'scoreStyle', styleId, weights, context?)
//   → number | null
ctx.api.call('clothing', 'rankStyles', weights, filter?, context?)  // → StyleDef[]（按分数降序）
ctx.api.call('clothing', 'suggestStyle', charId, filter?, context?) // → StyleDef | null
ctx.api.call('clothing', 'getStickiness', charId)                // → number 0-1
ctx.api.call('clothing', 'setStickiness', charId, value)         // → void（钳制 0-1）
ctx.api.call('clothing', 'createPart', { styleId, material?, thickness?, fit?, durability?, layer?, wetness? })
//   → ClothingPart（未知样式/材质/不允许的材质 → throw）
ctx.api.call('clothing', 'wear', charId, partId)                // → boolean（槽位冲突 false）
ctx.api.call('clothing', 'takeOff', charId, partId, { stash? }?)// → boolean
ctx.api.call('clothing', 'stashFiltered', charId, { categories?, excludeCategories?, tags?, excludeTags?, maxLayer? })
//   → string[]（脱下并暂存的部件 id）
ctx.api.call('clothing', 'unstashAll', charId)                  // → number（穿回数量）
ctx.api.call('clothing', 'addToWardrobe', charId, partId)       // → void
ctx.api.call('clothing', 'removePart', partId)                  // → void
```

- 条件代理域：`clothing.{id|selected}.region.{region}.{visibility|silhouette|exposure}`、`clothing.{id|selected}.outfit.{visible_serious|true_erotic|true_contrast|visible_erotic|visible_contrast}`。
- 前提：`CLOTHING_NUDE`、`CLOTHING_UNDERWEAR_TOP/BOTTOM/FULL`、`CLOTHING_OUTER_TOP/BOTTOM/FULL`、`CLOTHING_COAT`、`CLOTHING_SOCKS`、`CLOTHING_SHOES`、`CLOTHING_HAS_DECORATION`、`CLOTHING_SKIRT/SWIM/SEXY/KIMONO/CHILDISH`、`CHEST_EXPOSED`、`CROTCH_EXPOSED`、`ANUS_EXPOSED`。
- 效果：`clothing_wear`、`clothing_take_off`、`clothing_take_off_all`、`clothing_wear_all`。
- 事件：`clothing:part_worn`、`clothing:part_removed`、`clothing:changed`。
- 数据与公式详见 `docs/clothing-system.md`。

### H 系统插件

#### h-core — H 核心

```typescript
ctx.api.call('h-core', 'startHScene', ...)                     // → void
ctx.api.call('h-core', 'endHScene', ...)                       // → void
ctx.api.call('h-core', 'getLevel', charId, levelType)          // → number
ctx.api.call('h-core', 'calcFavorability', charId)             // → number
ctx.api.call('h-core', 'calcTrust', charId)                    // → number
ctx.api.call('h-core', 'calcJudge', judgeBase, favorability, trust, charId?, judgeClass?) // → JudgeResult
ctx.api.call('h-core', 'getFallLevel', charId)                              // → number（陷落等级 0/1-4/-1--4，erArk get_character_fall_level，2026-08-16 新增——h-npc-ai 恢复判定用）
ctx.api.call('h-core', 'getFavorabilityLevel', charId)         // → number
ctx.api.call('h-core', 'getTrustLevel', charId)                // → number
// 通用状态结算（统一管线：能力系数/素质/fall/连续减值/tenths/max(0) 钳制等）
ctx.api.call('h-core', 'settleState', charId, state, baseValue, timeCost, opts?)
//   opts?: { abilityLevel?, abilityKeyOverride?, isGroupSex?, continuous?, negate?, tenthsAdd?, extraAdjust?,
//            externalAbilityLevel? }
//   externalAbilityLevel：快感状态的外部能力等级 → 系数 = sqrt(目标部位感度 × 外部等级)
//   （erArk chara_feel_state_adjust:296-299，如 pain_to_h 心理快感 = sqrt(心理感度 × 发起者.技巧)）
//   例：隐奸持续快感 —— settleState(npcId, '羞耻', 0, timeCost*5, { abilityLevel: 露出等级, extraAdjust: 3.1, tenthsAdd: false })
// 喜好 / 体位面板
ctx.api.call('h-core', 'getFavoriteList', charId, kind)        // → { id, name, score }[]（kind: 'positions' | 'parts'）
ctx.api.call('h-core', 'describeFavorites', charId)             // → string（喜好的可读描述）
ctx.api.call('h-core', 'getAvailableSexPositions', sexType?)   // → 可用体位（h-config + 腰技 + 家具等级）
// h_state 生命周期（唯一 owner = h-core；其他插件禁止整体赋值或字段直写）
ctx.api.call('h-core', 'getHState', charId)                    // → H_STATE | null（只读，不创建）
ctx.api.call('h-core', 'ensureHState', charId, init?)           // → H_STATE | null（缺失时创建并合并 init）
ctx.api.call('h-core', 'patchHState', charId, patch)            // → boolean（仅已存在时合并字段）
ctx.api.call('h-core', 'clearHState', charId)                   // → boolean（清除单个角色的 H 状态）
```

前提注册/求值统一走 engine 命名空间（不依赖 h-core，见下文「条件与前提」）。

#### h-arousal — 兴奋-勃起-射精管线（namespace `arousal`）

```typescript
// 刺激与兴奋度
ctx.api.call('arousal', 'addStimulus', charId, { source, intensity, tags? })
//   → void（唯一刺激入口：按 stimulus.toml 换算兴奋度与射精欲；tags.part = 部位编号）
ctx.api.call('arousal', 'getArousal', charId)                 // → number（当前兴奋度 0–100）
ctx.api.call('arousal', 'setArousal', charId, value)          // → void（绝对写入，钳 0..arousal_max）

// 勃起 / 插入资格 / 不应期
ctx.api.call('arousal', 'getErection', charId)
//   → { excitement, erectionPercent, hardnessGf, insertionTier }
ctx.api.call('arousal', 'getInsertionTier', charId)           // → 'normal' | 'assisted' | 'none'
ctx.api.call('arousal', 'getEjaculationLimit', charId)        // → number（有效射精欲上限 = 基准 × (0.5 + 持久度/100)）
ctx.api.call('arousal', 'isRefractory', charId)               // → boolean
ctx.api.call('arousal', 'startRefractory', charId)            // → void（写 action_info.refractory_start/until）

// 射精欲与精液
ctx.api.call('arousal', 'getEjaculationGauge', charId)       // → number（射精欲基础值，与判定同域；有效上限用 getEjaculationLimit）
ctx.api.call('arousal', 'getEja', charId)                     // → number（射精欲基础值）
ctx.api.call('arousal', 'setEja', charId, val)                // → void（绝对值写入；非有限值拒绝）
ctx.api.call('arousal', 'addEja', charId, delta)              // → void（增量累加——射精欲字段唯一写入口；
                                                             //   h-core 结算经此写入，禁止其他插件直接改字段）
ctx.api.call('arousal', 'getSemenOnBody', charId)             // → object（body_semen：{partId: [0, 当前ml, 等级, 总ml]}）
ctx.api.call('arousal', 'absorbSemen', charId, addTime?)      // → void（肛/胃精液吸收）
ctx.api.call('arousal', 'resetPenisDirty')                    // → void（只清玩家 dirty.penis_dirty_dict.semen）
```

Effect 类型：`ejaculation_check`（上限+忍耐判定→射精）、`ejaculate`（直接射精）、`force_ejaculate`（强制射精）、
`add_stimulus`（内容层投递刺激：params `source`/`intensity`/`tags?`）、
`clean_penis_semen`、`clear_body_semen`、`dirty_reset_in_shower`、`record_shower_time`。
前提：`HUNGRY_FOR_H`、`PENIS_INSERTABLE_NORMAL`、`PENIS_INSERTABLE_ASSISTED`、`PENIS_NOT_INSERTABLE`、
`pl_penis_semen_dirty`、`pl_penis_not_semen_dirty`。详见 `docs/h-arousal.md`。

#### h-pregnancy — 妊娠

```typescript
ctx.api.call('h-pregnancy', 'isPregnant', charId)             // → boolean
ctx.api.call('h-pregnancy', 'getDays', charId)                // → number
ctx.api.call('h-pregnancy', 'getPeriod', charId)              // → string
ctx.api.call('h-pregnancy', 'getMilk', charId)                // → number（当前泌乳量）
```

#### h-first-time — 第一次

```typescript
ctx.api.call('h-first-time', 'isVirgin', charId, key?)        // → boolean
ctx.api.call('h-first-time', 'getRecord', charId, key)        // → any
ctx.api.call('h-first-time', 'setFirstTime', charId, key)     // → void
```

#### h-exposure — 露出

```typescript
ctx.api.call('h-exposure', 'getLevel', charId)                // → number（露出模式 0-4）
ctx.api.call('h-exposure', 'setLevel', charId, level)         // → void（直接设模式 0-4）
ctx.api.call('h-exposure', 'getModeName', charId)             // → string（无/室内露出/室外露出/人前露出/无意识露出）
ctx.api.call('h-exposure', 'updateMode', charId)              // → number（动态模式切换：按场景重评估并写入，返回新模式）
ctx.api.call('h-exposure', 'checkAchievements', charId)       // → number[]（达成成就 ID 列表：931/932/933）
```

效果类型（`effect-type-registry` 注册）：
- `exposure_set_level`：`params.level` 显式（0-4）或缺省=按场景自动计算初始模式（邀请露出用）；设置 mode≥1 时初始化成就记录 rec[1]/rec[2]，并经软依赖记录 `exposure` 事件事实
- `exposure_discovered`：被发现占位（半成品——面板系统未实装，仅叙事日志），并经软依赖记录 `discovery` 事件事实

前提（erArk 原名）：`EXHIBITIONISM_SEX_MODE_0/GE_1/1~4`（自己）、`TARGET_EXHIBITIONISM_SEX_MODE_GE_1/1~4`、`TARGET_NOT_IN_EXHIBITIONISM_SEX_MODE`（目标）、`PLAYER_NOT_IN_EXHIBITIONISM_SEX_MODE`（玩家）。

指令：`ask_exhibitionism_sex`（邀请露出）、`exhibitionism_sex_end`（结束露出）。详见 `docs/h-exposure.md`。

#### h-mark — 刻印

```typescript
ctx.api.call('h-mark', 'getLevel', charId, markId)            // → number
ctx.api.call('h-mark', 'setLevel', charId, markId, level)     // → void（直接设刻印等级，不小于当前才生效；触发副作用——
                                                               //   confinement-system 强制刻印用；2026-08-14 审查补）
ctx.api.call('h-mark', 'checkOne', charId, markId)            // → void（检查并尝试升级指定刻印）
ctx.api.call('h-mark', 'checkAll', charId)                    // → void（对所有刻印执行 checkOne）
ctx.api.call('h-mark', 'getMarkAdjust', charId, markId)       // → number（刻印系数）
```

#### h-hypnosis — 催眠

```typescript
ctx.api.call('h-hypnosis', 'getDegree', charId)               // → number
ctx.api.call('h-hypnosis', 'getType', charId)                 // → string
ctx.api.call('h-hypnosis', 'isHypnotized', charId)            // → boolean
ctx.api.call('h-hypnosis', 'getTypeName', charId)             // → string
```

#### h-hidden — 隐奸

```typescript
ctx.api.call('h-hidden', 'getMode', charId)                   // → number
ctx.api.call('h-hidden', 'setMode', charId, mode)             // → void
ctx.api.call('h-hidden', 'getDiscoveryDegree', charId)        // → number
ctx.api.call('h-hidden', 'getModeName', charId)               // → string
ctx.api.call('h-hidden', 'getHiddenLevel', charId)            // → {cid, name}（发现度档位）
ctx.api.call('h-hidden', 'isHidden', charId)                  // → boolean
ctx.api.call('h-hidden', 'checkAchievements', charId)         // → number[]（已达成成就 ID 列表）
```

- 被发现在 `settleDiscovered` 中经软依赖（`event-fact-system` 可选）记录 `discovery` 事件事实；详见 `docs/h-hidden.md`。

#### h-group-sex — 群交

```typescript
ctx.api.call('h-group-sex', 'isActive')                       // → boolean
ctx.api.call('h-group-sex', 'getTemplate', charId)            // → GroupTemplate | null（返回可变引用，槽位可直改）
ctx.api.call('h-group-sex', 'setTemplate', charId, template)  // → void
ctx.api.call('h-group-sex', 'setNpcAiType', charId, type)     // → void
ctx.api.call('h-group-sex', 'getNpcAiType', charId)           // → string
ctx.api.call('h-group-sex', 'getNpcAiName', type)             // → string
```

> 槽位行为标识 = **指令 id（string）**（2026-08-11，取代 erArk 数字 behaviorId）；
> 模板执行走 commandRegistry 取指令 effects（废弃 h_execute_behavior）。

#### h-npc-ai — H 内 NPC AI（2026-08-11）

```typescript
ctx.api.call('h-npc-ai', 'isActiveH', charId)                 // → boolean（NPC 逆推状态，含催眠 active_h）
ctx.api.call('h-npc-ai', 'setActiveH', charId, on)            // → void（手动开关逆推）
ctx.api.call('h-npc-ai', 'triggerActiveH', npcId)             // → Promise<boolean>（触发一次逆推执行器：NPC 选行为赋给玩家执行）
ctx.api.call('h-npc-ai', 'tryActiveH', npcId, judgeBase?)     // → Promise<boolean>（尝试夺回主动权，默认 base=150——M20 修正，与代码一致）
ctx.api.call('h-npc-ai', 'recoverFromUnconsciousH', actorId, infoText?, opts?)  // → Promise<void>（从无意识H中恢复：erArk recover_from_unconscious_h，2026-08-11 无意识组；opts.mode='sleep'（缺省）| 'time_stop'——时停模式由 h-time-stop 的 time_stop_off 链调用，2026-08-16）
ctx.api.call('h-npc-ai', 'registerSexAssistSource', source)   // → void（注册调教助手行为源——confinement-system 调用：
                                                               //   source(wardenId) → 指令id | null；per-tick 消费执行）
ctx.api.call('h-npc-ai', 'enterHBlock', charId)               // → void（置 h_wait 冻结块——助手拉入 H 的监狱长补日常 AI 冻结）
ctx.api.call('h-npc-ai', 'exitHBlock', charId)                // → void（置 h_end 立即过期块——H 结束衔接日常 AI）
```

效果类型（指令/脚本可调用）：`npc_active_h_on` / `npc_active_h_off`（开关目标逆推）、
`npc_active_h_act`（触发逆推执行器）、`try_pl_active_h`（夺回判定，`params.base` 默认 100）。
指令 tag 词表（part:/flag:）与逆推/群交 AI 机制详见 `docs/h-npc-ai.md`。
无意识H（睡奸结算/醒来判定/恢复流程）详见 `docs/sleep-system.md` §7。
调教助手（sex_assist，confinement-system 协同 H）详见 `docs/confinement-system.md` §八。

#### confinement — 监禁调教（插件 id: confinement-system，2026-08-14）

```typescript
ctx.api.call('confinement', 'becomePrisoner', charId)         // → Promise<void>（成为囚犯——投牢/追捕归还）
ctx.api.call('confinement', 'release', charId)                // → Promise<void>（释放囚犯：清 flag/记录/回宿舍/取回衣服）
ctx.api.call('confinement', 'isImprisoned', charId)           // → boolean（是否被监禁）
ctx.api.call('confinement', 'isEscaping', charId)             // → boolean（是否逃跑中）
ctx.api.call('confinement', 'getPrisoners')                   // → { [charId]: { imprisonedAt, escapeProbability } }
ctx.api.call('confinement', 'getSettings')                    // → ConfinementSettings（管理面板读取）
ctx.api.call('confinement', 'setSettings', patch)             // → void（管理面板写入，发 confinement:settings_changed）
ctx.api.call('confinement', 'getUnusedPrisonCell')            // → string（空牢房 id；无 → ''）
ctx.api.call('confinement', 'getWardenId')                    // → string | null（当前监狱长）
ctx.api.call('confinement', 'designateWarden', charId)        // → Promise<boolean>（任命监狱长）
ctx.api.call('confinement', 'removeWarden')                   // → void（解除监狱长）
ctx.api.call('confinement', 'getFugitives')                   // → { [charId]: { hideout, escapedDay } }（追捕委托状态）
ctx.api.call('confinement', 'debugPrisoners')                 // → string[]（@ debug 命令辅助）
```

效果类型：`confinement_bagging`（装袋）、`confinement_put_into_prison`（投牢）、
`confinement_set_free`（释放）、`confinement_release_from_bag`（放出袋中人）、
`confinement_recapture`（抓回逃犯，params.fugitive 必填）、`confinement_designate_warden`、
`confinement_remove_warden`、`confinement_train_prisoners`（每日训练结算）、
`confinement_prepare_training`（调教前准备：三方移动调教室 + 清洗/润滑/道具）。
前提（T_IMPRISONMENT_1/0、HAVE_BAG、IN_PRISON、PRISONER_IN_CUSTODY 等）、指令集、数据格式
与 6 模式训练扩展指南详见 `docs/confinement-system.md`。

#### sleep-system — 睡眠系统（2026-08-11）

```typescript
ctx.api.call('sleep-system', 'isSleeping', charId)            // → boolean（正在睡眠，sp_flag.sleeping）
ctx.api.call('sleep-system', 'getSleepLevel', charId)         // → number（睡眠等级 0-3，熟睡值按 sleep.toml 阈值推导）
ctx.api.call('sleep-system', 'getSleepLevelInfo', sleepPoint) // → {level, name}
ctx.api.call('sleep-system', 'isSleepTimeWindow')             // → boolean（睡眠时间窗口：≥ plan_to_sleep_time 或 < plan_to_wake_time）
ctx.api.call('sleep-system', 'setAsleep', charId)             // → void（入睡标记 + unnormal bit5,6）
ctx.api.call('sleep-system', 'clearAsleep', charId)           // → void（醒来标记清除）
```

效果类型（指令/脚本可调用）：`add_small_sanity_point`（1504：理智 15%/h 恢复，绑定 sanity
可选——未绑定 warning+跳过；上限读"精力上限"属性）、`consume_sanity`（2026-08-11：精力消耗
+ `action_info.today_sanity_point_cost` 今日计数——催眠/体控系指令成本，供睡眠精力成长）、
`add_small_semen_point`（1505：精液 15%/h 恢复，仅玩家）、
`unconscious_h_set`（设目标无意识等级 0-7 + unnormal 位）、`unconscious_h_clear`
（清 0 + unnormal 位）。前提（TIRED_GE_75_OR_SLEEP_TIME_OR_HP_1 / T_ACTION_SLEEP /
T_NORMAL_1/2/6 / SCENE_ALL_UNCONSCIOUS_OR_SLEEP 等）与数据格式详见 `docs/sleep-system.md`。

#### h-bondage — 紧缚

```typescript
ctx.api.call('h-bondage', 'getBondage', charId)               // → number（捆绑类型 ID，0=未捆绑）
ctx.api.call('h-bondage', 'getBondageName', charId)           // → string
ctx.api.call('h-bondage', 'getBondageTypes')                  // → BondageType[]（捆绑类型配置列表）
```

#### h-time-stop — 时停（2026-08-15：TSP 统一为精力）

```typescript
ctx.api.call('h-time-stop', 'isActive')                        // → boolean
ctx.api.call('h-time-stop', 'getStamina', charId)              // → number（当前时停精力，走 bindings [bindings.h-time-stop].sanity）
ctx.api.call('h-time-stop', 'getStaminaMax', charId)           // → number（精力上限属性，缺省 100）
ctx.api.call('h-time-stop', 'getDuration')                     // → number（时停总时长（分钟），erArk achievement.time_stop_duration）
ctx.api.call('h-time-stop', 'getOrgasmCount', charId, partId?) // → number
ctx.api.call('h-time-stop', 'moveStart', timeCost)             // → Promise<{mode:'teleport'|'normal', cost:number}|null>（时停中=瞬移扣费；开关开且前置满足=自动 on→瞬移→off 静默循环；否则 {mode:'normal', cost:0}；无玩家角色时返回 null）
ctx.api.call('h-time-stop', 'getAutoMove')                     // → boolean（自动时停移动开关）
ctx.api.call('h-time-stop', 'setAutoMove', on)                 // → void（设置自动时停移动开关）
```

资源：时停内每次行动（含移动）按耗时扣精力（`consume_sanity` 通道，公式
`min(max(耗时×2, 1), 当前精力)`，erArk realtime_settle.py:412），扣费计入今日消耗
（`today_sanity_point_cost`）参与睡眠精力成长；精力归零自动中断（自动执行 TIME_STOP_OFF 全链）。
自动时停移动开关（`getAutoMove`/`setAutoMove`）为 UI 偏好，不随存档。
旧 `getTSP/getTSPMax/getXP`（TSP/tsp_max 属性）已删除。

移动集成：`map.movePlayer` 在可达性校验后调用 `h-time-stop.moveStart`——时停中返回
`{mode:'teleport', cost}`（扣 `cost` 精力，归零自动解除），map-system 以零耗时
`map.teleport(reason:'time_stop')` 瞬移（`execution_end.timeCost = 0`）；未时停但 `setAutoMove(true)` 且前置满足
（精力>0、TIRED_LE_84、NOT_H）→ 自动 时停on→瞬移→时停off 完整循环（完全静默，无叙事输出）；
前置不满足或开关关 → `{mode:'normal', cost:0}`，走普通相邻旅行（`startTravel` 推进耗时并 `settleTravel`）。
时停中玩家 `map:arrived` 到达时，搬运目标（`time_stop_carry` 的 `carryTargetId`）经
`map.teleport(reason:'time_stop_carry')` 跟随同步。

### 辅助系统

#### narrative — 叙事文本（事件/块/短语/插值）

```typescript
ctx.api.call('narrative', 'emit', eventId, input?)          // → Promise<void>（选块 + 输出全部行 + 块级 effects）
ctx.api.call('narrative', 'explain', eventId, input?)       // → { eventId, candidates[] }（候选诊断：when/权重/是否选中）
ctx.api.call('narrative', 'interpolate', text, input?)      // → Promise<string>（短语 + 上下文变量插值）
ctx.api.call('narrative', 'listEvents')                     // → { id, owner, description?, blockCount }[]
ctx.api.call('narrative', 'registerEventFilter', eventId, (ctx) => boolean) // → () => void（注销函数）
```

- `input` = `{ actor?, source?, target?, speaker?, params? }`；`target` 缺省 = 当前选中角色
- 事件声明（`roles` / `params`）、块字段、三层目录、短语与插值规则见 `docs/narrative-system.md`
- `registerEventFilter` 返回 true 时跳过该事件输出（如 follow-system 让跟随者到达不打招呼）；替代旧 `dialogue.registerSceneCharFilter`
- 事件过滤器在测试/重载时由 narrative-system 的 resettable 清理，插件无需自行注销

## 条件与前提 API

条件表达式与前提由 `src/core/condition-engine.ts` 统一管理（2026-08-13 合并——前提 = 表达式的命名别名，`premise(X)` 内联语法）。注册与求值走 **engine 命名空间**（不依赖任何具体插件）：

```typescript
// 在自己的 onEnable 中注册新前提
ctx.api.call('engine', 'premises.register', 'MY_PREMISE_ID', (ctx) => {
  return ctx.selectedCharacterId !== null
})

// 动态求值（一般不需要——TOML 条件/指令系统已内置）
ctx.api.call('engine', 'premises.evaluate', premises, ctx)     // → boolean
ctx.api.call('engine', 'premises.getRegisteredIds')            // → string[]
```

前提 handler 签名：`(ctx: GameContext) => boolean | number`
- ctx = 完整 GameContext（`selectedCharacterId` = 选中/目标，`sourceId` = 触发者/被判定者，可读 `player`/`location`/`time`/`mode`）
- 返回 `false` 或 `<= 0` 时前提不满足；返回数值在权重场景（NPC AI/随机事件）按值求和
- 重复注册允许（后注册覆盖前注册，用于子系统覆盖基础前提）
- `GameContext.scopes` 为通用根域扩展：调用方在快照中提供 `{ <scope>: value }`，表达式 `<scope>.<field>` 在解析器未命中内置根时读取该值；内置根（`player` / `location` / `game` / `character` / `selected` / `target` / `inventory` / `quest` 等）始终优先，同名 scope 不会覆盖它们。地图导航据此提供 `traveler` / `origin` / `destination` 根域（见 map API）。
- 路径求值：普通路径缺失字段默认返回数值 `0`（严格解析 `resolvePathValue(..., { strict: true })` 返回 `undefined`）；包含 `factions` 段的路径（如 `traveler.factions.<slug>`）缺失或中间段非对象时返回 `undefined`，而非 `0`。`factions` 终端值只接受非空排名字符串或 `false`，其余值（缺失、空串/纯空白、`0`、`true`、对象等）归一为 `undefined`；因此 `...factions.<slug> != false` 仅由非空排名字符串满足，缺失/空串/`0`/`false` 均拒绝（`undefined` 在布尔比较中按 false 处理）。
- 条件表达式内联引用：`condition = "premise(NOT_H) && player.气血 < 30"`；`premises` 数组 = 简写
- 校验严格：未注册前提 → 加载期 error + 注销（详见 `docs/premises.md`）

**Mod 自定义前提**：见 `docs/mod-author-guide.md`。

## 标准事件（你可以监听或发出）

> payload 的类型契约在 `src/core/event-types.ts` 的 `GameEventMap`（下表与之保持一致，错误 payload 由 TS 拦截）。
> 未登记的事件保持宽松；插件事件用 `declare module` 扩展该接口即可获得类型。

| 事件 | 发出者 | 参数 | 说明 |
|------|--------|------|------|
| map:departed | map-system | `{ actorId, from, to, method, reason, route?, occurredAt }` | 进入抽象旅行（`method: 'travel'`，带固化 edgeId 路线） |
| map:arrived | map-system | `{ actorId, from, to, method, reason, route?, occurredAt }` | 旅行到达（`reason: 'eta'`）/ 取消返回（`method: 'cancel'`）/ 传送完成（`method: 'teleport'`）；消费者按 actor/method/时停过滤 |
| game:hour_changed | game-context | `{ hour, minute }` | 每小时 |
| game:new_day | game-context | `{ day, reason }` | 每天开始时 |
| game:night_start | game-context | `{ hour }` | 夜晚开始（默认 22:00） |
| game:mode_changed | game-context | `{ mode, action: 'enter' \| 'exit' }` | 模式栈变化 |
| game:execution_start | command-executor | `{ commandId }` | 指令执行开始 |
| game:execution_end | command-executor | `{ commandId, timeCost }` | 指令执行结束 |
| game:load | save-system | `{}` | 读档完成 |
| game:wake_up | game-context | `{}` | 玩家起床（未登记类型） |
| character:registered | entity-system | `{ characters: {id, data}[] }` | 角色注册（微任务批量合并；插件做幂等初始化，如属性写入方） |
| character:changed | 多来源 | `{ id }` | 角色数据变化（属性/位置/物品等） |
| character:ability_up | ability-progression | `{ character, ability, newLevel }` | 能力升级 |
| dialogue:start | dialogue-system | `{ ref, conversationId }` | 对话开始 |
| dialogue:line | dialogue-system | `{ speaker, text, style? }` | 对话行输出 |
| dialogue:end | dialogue-system | `{ character, conversationId }` | 对话结束（character 可为 null） |
| combat:start | combat-base | `{ participants }` | 战斗开始 |
| combat:turn | combat-base | `{ actor, action, skillId, target, result }` | 战斗回合（NPC 与玩家都发） |
| combat:skill_used | combat-base | `{ actor, skillId, level, target, result }` | **真的用出了**一次主动技能（内力已扣、行动未被作废；命中与否都发）。谁积累技能经验由监听方决定（manual-system 的闸门：玩家/在队） |
| combat:end | combat-base | `{ winner, outcome, participants, enemies }` | 战斗结束（`enemies` = 本场敌方实体 ID，含已阵亡者——击破经验结算用） |
| item:added | inventory-system | `{ character, itemId, count }` | 物品添加 |
| item:removed | inventory-system | `{ character, itemId, count }` | 物品移除 |
| item:used | inventory-system | `{ character, itemId, targetId? }` | 物品使用 |
| narrative:written | narrative-log | `{ text, type, source }` | 日志条目写入（未登记类型） |

你的插件自定义事件必须加插件名前缀（`myplugin:xxx`），防止冲突。标准事件不加前缀。位置变化只消费 `map:departed` / `map:arrived`，不要直接写 `character.current_location` / `character.travel`；事件处理器内再次调用 `map` 写入 API 时只提交状态并排队新事件，不会递归重入。

## 指令的 effects vs handler

- **effects 类**（plugin.toml [ui]）：数据驱动，`effects = [{type: "xxx", params: {}}]`，由 effect-system 执行
- **handler 类**（ctx.commands.register）：编程式，handler 是真实函数，适合复杂逻辑
- 两者都可以注册指令，effects 类适用于纯数据驱动的指令

## 注意事项

- 可以 import 你在 `plugin.toml` 中声明过依赖的插件（`dependencies` / `extends`）；未声明的跨插件 import 会被 `npm run check:boundaries` 拦截。运行时通信优先走事件总线 + 公共 API
- 禁止硬编码属性名——用 bindings 或 `entity-utils.ts` 工具函数
- 禁止直接 console.error——用 errorReporter（`src/core/error-reporter.ts`）
- 插件错误降级为「禁用该插件 + 弹警告」，不死锁启动
- 测试：每个插件必须有启用/禁用隔离测试
- **新增插件时必须同步更新本文档的 API 速查表**
