# 三层所有权契约（Ownership）

> 最后核对：2026-12-15 · `src/core/`、`src/plugins/`、`src/ui/`、`mods/`
>
> 这份文档回答一个问题：**某个东西归谁所有？** 架构铁律说「三层分离」，但只有把数据、状态、schema、生命周期的所有者写清楚，分层才是可检查的，而不是口号。
> 边界检查：`npm run check:boundaries`（core 内部 import 环、插件依赖合并图成环）。

## 1. 层的所有权

| 层 | 拥有 | 不拥有 |
|----|------|--------|
| **core** | 通用机制；era 基线词汇与机制（`ATTR`/`ATTR_CAPS`、实时结算框架、H 运行时键，ADR-0013）；模组数据模型与加载（过渡期，见 §3）；会话状态（`gameContext`）；实体池；存档；条件引擎；插件生命周期；公共 API 注册表 | 具体 mod 内容；插件专属的运行时状态（含宝珠转换/need 求值——ADR-0031）；UI 状态；具体世界观文案 |
| **plugins** | 自己的玩法机制、API 命名空间、默认数据（可被 mod override）、自己的运行时状态 | 别的插件的内部状态；mod 内容；UI 组件 |
| **mods** | 世界观内容、角色/地图/任务数据、override、模板；mod 专属插件（`mods/[mod]/plugins/`） | 引擎代码；其他 mod 的数据 |
| **ui** | 展示、布局、UI 偏好状态（`ui-store`）；对 core 的只读镜像（`game-store`） | 游戏数据的权威副本；直接改写 core 内部状态（应经 bridge 或公共 API） |

> **通用个体值归属**：20 项通用个体值默认属性（`trait-system/data/default/attributes.toml`，
> default 50 / category social / display_group 个体值）与语义角色/范围/canonical `attr` 映射
> （`trait-system/data/default/trait.toml`）归 **trait-system**；所有 mod 默认继承，**不重定义**
> 个体值（可选 `[bindings.trait-system]` 重命名/扩展覆盖）。`h-core` 不再拥有原 3 项人设属性
> （坚定度/道德感/贞操观，已并入 20 项）。见 ADR-0037、`docs/individual-value-system.md`。

## 2. 运行时状态的唯一所有者

| 状态 | 所有者 | 其他模块的访问方式 |
|------|--------|--------------------|
| 当前模组对象 | `src/core/mod-state.ts` | `getCurrentMod()`（只读） |
| 游戏时间 / 派生地点视图 / 模式栈 / 执行状态 / 选中角色 | `src/core/game-context.ts` | `gameContext.getContext()` 或既有方法；`location` 只是派生只读视图（resolver 或玩家 `current_location` → 地点实体池），当前位置事实归 `map-system` |
| 实体（角色/地点/定义） | `src/core/entity-system.ts` | `entitySystem.get/getAll` |
| 存档数据 | `src/core/save-system.ts` | `saveGame/loadGame/...` 或 `engine` API |
| 条件 / 前提 | `src/core/condition-engine.ts` + `condition-registry.ts` | `evaluate` / `premise` API |
| 地图定义、导航与位置/旅行状态（`map_world` / `move_config` / `character.current_location` / `character.travel`） | `map-system`（经 `definition-registry` 注册定义 loader；位置/旅行由 `src/plugins/map-system/travel.ts` 提交函数独占写入） | 其他模块读取已加载定义用 `getDefinition<CompiledMap>('map_world')` / `getDefinition<MoveConfig>('move_config')` 或 `map` API（`getMoveConfig()` 是内部便捷函数）；位置/旅行只经 `map` 公共 API（或订阅 `map:departed` / `map:arrived`），禁止直接赋值；地点实体池是 `projection.ts` 的 `syncLocationEntities` 只读投影，`mod.locations` 与 legacy API 已删除 |
| 上下文提供者（context providers） | `src/core/context-registry.ts`（core 通用注册表；插件注册 `id → resolver`） | `registerContextProvider` / `resolveContextProvider`；评价/派生系统按需解析，不共享领域状态 |
| H 场景状态（`h_state`） | `h-core`（形状、类型契约、`h-state.ts` 访问器） | 其他插件用 `h-core/h-state.ts` 的类型化函数；字段类型由 owner 插件 module augmentation 声明 |
| 响应状态（response states） | `response-system`（`state.ts` 运行时 Map + 存档 provider `response-system`） | 其他模块经 `response` API（`deriveState` / `getState` / `setState` / `listStates`）；行动选择/执行归 `interaction-system` |
| 交互待办反应（interaction pending） | `interaction-system`（`state.ts` 运行时 Map + 存档 provider `interaction-system`） | 其他模块经 `interaction` API（`evaluate` / `decide` / `execute` / `attempt` / `ingest` / `listPending`）；跨系统触发只走事件/效果 |
| 证据记录（evidence records） | `evidence-system`（`store.ts` 运行时 Map + 存档 provider `evidence-system`） | 其他模块经 `evidence` API（`record/get/list/remove/nextId/getLeverage/hasLeverage`）；leverage 查询时派生不存储 |
| 命题与逐角色信念 | `proposition-system`（`store.ts` Map + 存档 provider `proposition-system`） | `proposition` API；事件事实归 `event-fact-system`（provider `event-fact-system`） |
| 上下文输入目录（context providers） | core `context-registry` 注册表；字段与语义归各 owner：trait-system `trait.<role>`、character-system `experience.<id>`、relationship-system `relation.*`、ability-progression `skill.<abilityId>` / `talent.<talentId>`、status-system `status.<状态id>`、stake-system `stake.*`、evidence-system `evidence.*` / `leverage.*`、response-system `response.*`、event-fact-system `situation.*` | 评价/交互规则只按 `<providerId>.<field>` 引用；元数据（min/max/label）与动态校验随 provider 注册；见 ADR-0041 / ADR-0043 |
| 角色属性 | `entity-system` 中的实体 + `attribute-eval` 管线 | `entity-utils.ts` 的 `ATTR` 常量 / `bindings.*` API |
| UI 偏好 | `src/ui/stores/ui-store.ts`（Pinia + localStorage） | store action |
| core 的响应式镜像 | `src/ui/stores/game-store.ts` | 只由 `engine-ui-bridge.ts` 写入 |

## 3. 已知的未完成项（这份契约的目标）

这些是当前事实，不是理想：

1. **模组数据 schema/loader 已按类型迁到 owner 插件**（2026-12-09/10，通过 `definition-registry`）：`body_shape`、`sleep_config`、`counter`、`battle_effect`、`ai_target`、`ai_behavior`/`ai_work_type`/`ai_entertainment_type`、`h_config`、`item`、`equipment_slot`、`gain_rule`、`achievement`、`status_effect`、`set`、`manual`、`move_config`、`map_world`（地点目录/导航图/布局，owner map-system）、`ability`、`talent`、`instruction`（含 `effect_blocks`，owner h-core）、`relationship`（轴/角色/指标/行为/约定类型/预设 + 初始关系种子，owner relationship-system）、`stake`（owner stake-system）、`trait`（语义角色与范围、canonical `attr` 映射，owner trait-system；20 项默认属性见 §1 通用个体值归属）、`evaluation`（维度评价规则，owner evaluation-system）、`response`（仅 `[state]` 响应状态规则，owner response-system）、`interaction`（版本化规则包 schema v3：多默认层 interaction-system→域插件→mod、五类 situations、match、when/considerations/modifiers、targeting、outcome、结果键/叙事事件引用，owner interaction-system；见 `docs/interaction-framework.md`）、`style` / `narrative_catalog`（owner narrative-system）、`conversation`（owner dialogue-system）、`npc_spawn`（owner npc-ai-system）、`juel`（owner ability-progression）、`quest`（任务/场景，owner quest-system）。core 只提供 TOML 管线与注册表。`calendar` 与 `migrations` 不是待迁项：前者是 core 时间机制的世界配置（`game-context` 消费），后者是 core 存档迁移步骤（`save-system` 消费）。
2. **`h_state` 的写路径已统一**：h-core 拥有形状与实现；其他插件通过 `h-core/h-state.ts` 的类型化函数（或同名 API）写入，由 `h-state-contract.test.ts` 强制（含别名写入扫描）。剩余：跨插件字段仍集中声明在 h-core 的 `H_STATE` 里，长期应按 owner 拆成声明合并。
3. **UI 的 core 访问边界**：展示组件可以只读 core / store；**写 core 的逻辑放在 `engine-ui-bridge` 或 `src/ui/services/`**（如角色创建已抽到 `services/character-creation.ts`）。不再用「所有 UI→core import 都算违规」的口径——那会产生大量无行动价值的告警。剩余问题是 `game-store` 的镜像职责（见下一条）。
4. **`game-store` 存了游戏数据镜像**：与「Pinia 只存 UI 状态」的字面规则冲突；它由 bridge 单向同步，短期保留，长期要么改名/降级为 view model，要么移除镜像。
5. **mod 插件可含 TypeScript 并 import core 内部**：`mods/武侠/plugins/combat-wuxia` 是 mod 层规则的合法落点，但应优先走公共 API 与 `ctx.parent.api`。
6. **软服务依赖不写进 manifest**（2026-12-09 决定）：跨插件 API 调用默认是软依赖，代码必须用 `apiSystem.has` / try-catch 守卫；`plugin.toml` 只声明硬依赖。插件依赖检查会把 `dependencies` 与 `data_dependencies` 合成一张图查环。

## 4. 判定规则（新增代码时问自己）

1. 这个数据/状态如果被删除，谁的世界会坏？所有者就是谁。
2. core 里出现具体 mod 的角色/地点/任务/属性名 → 违规（era 基线除外，ADR-0013）。
3. 插件 A 读写插件 B 的状态 → 必须走 B 的公共 API 或事件；否则先在 `plugin.toml` 声明依赖，并让 B 提供访问器。
4. UI 想读游戏数据 → 优先 `game-store` 镜像或公共 API；**UI 组件不要写 core 状态**，写操作放 `engine-ui-bridge` 或 `ui/services/` 控制器。
5. 新增跨层 import → 先跑 `npm run check:boundaries`；它应当失败，而不是靠注释解释。
