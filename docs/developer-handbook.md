# 开发者交接手册

> 给继续开发引擎的 AI 或人类工程师。简洁，只讲核心。

## 引擎现状

| Phase | 状态 | 内容 |
|-------|------|------|
| 1 | ✅ | 项目初始化（Vite+Vue3+TS+Tailwind+Vitest） |
| 2 | ✅ | 核心数据层（mod-loader/template/entity-system/binding-resolver） |
| 3 | ✅ | 条件+事件（condition-registry/event-bus/game-context） |
| 4 | ✅ | API+插件（api/plugin-manager） |
| 5 | ✅ | UI 框架（布局/主题/stores/组件/指令栏/叙事日志） |
| 6-7 | ✅ | 地图+角色+对话插件（map-system/character-system/dialogue-system） |
| 8-10 | ✅ | 状态/能力/背包/效果/套装/战斗/任务插件 |
| H | ✅ | H 系统（h-core/射精/妊娠/第一次/露出/刻印）|
| 11-15 | ✅ | MVP→发布（@命令/存档/沙箱/角色创建/PWA）|

> 上表是历史阶段记录；当前未完成项只看 `docs/master-todo.md`。

## 设计理念（类 era，不是复刻 era）

本游戏从 era 迁移而来，但底层是重新设计的。判断新设计时看这些原则：

- **数值驱动**：角色字段以数值为主（软区间 1-100、±100、千分制），便于增减、分级、判定、迁移与微调。数值有三种面目，且不互斥：
  - **活数值**：经验、好感度等，可随意 +N，上限高，方便映射等级；
  - **死数值**：道德感、羞耻心等，有稳定上限，+1 都要慎重，本身承担叙事；
  - **叙事数值**：不必被任何代码消费，只用于丰富人设。MOD 作者只需抓住关键数值，其余可只作人设。
- **天赋只放独特的、塑造人设的、有专属加成的东西**（性格、敏感性、副职天赋、有名字的战斗天赋），不放通用机制；天赋不设等级（等级归技术），进阶用「失去旧天赋 + 获得更强天赋」。
- **技术 = 有等级的角色通用能力**：刻印、部位技能、通用 H 技能、副职技能的通用等级。用于指令判定加权与条件组合。
- **关系独立**：不是「只对于玩家」；一个角色的关系就是一张有向表。
- **战斗与 H 解耦**：只通过收益相连；主循环是战斗→好感→攻略→H，邪道/事件/征服是变式。
- **副职**连接生产与经济循环，是战斗与 H 之外的第三块。

> 「对齐 erArk」只指公式/数值/内容语义，不指架构或数据模型。

## 核心架构

```
core/     引擎内核——纯通用机制，禁止任何具体玩法
plugins/  通用玩法插件——多套可并存，mod 按需启用
ui/       UI层——Vue3+Tailwind，全走CSS变量
mods/     内容模组——TOML数据，一次只启用一个
```

**铁律**：
1. 三层绝对分离：core 不认具体 mod/世界观专属属性名（通用底层属性如体力/精力由 `entity-utils.ts` 的 `ATTR` 常量登记，ADR-0013）
2. 依赖方向单向（core ← plugins ← mods）——插件只能 import `plugin.toml` 中声明过的依赖；运行时通信优先走 `ctx.api.call()` 或事件总线
3. 属性名禁止硬编码——走绑定系统或 entity-utils.ts 常量
4. 每个插件必须有完整的 API 文档（`docs/plugin-author-guide.md`）
5. 每个插件系统必须有独立的使用手册（`docs/` 下对应 .md）

详见本文「文档规范」「错误接口」「主题变量最小必需集」「游戏启动流程」与 `docs/ownership.md`。

## 已实现模块速查

| 模块 | 路径 | 职责 |
|------|------|------|
| mod-loader | core/mod-loader.ts + core/mod-parse/ | 加载 mod TOML → 实体注册（mod-parse/ 是解析编排 + 各数据类型 loader） |
| template | core/template.ts | 模板深合并（多级继承） |
| entity-system | core/entity-system.ts | 按 type+id 存取实体 |
| binding-resolver | core/binding-resolver.ts | 插件通用名 ↔ mod 属性名映射 |
| event-bus | core/event-bus.ts | async 串行/优先级/通配符/循环检测 |
| game-context | core/game-context.ts | 全局状态（时间/派生地点视图/模式栈/执行状态/选中角色） |
| condition-engine | core/condition-engine.ts | 条件表达式 + 命名前提统一求值（比较/逻辑/数组包含/premise()） |
| condition-registry | core/condition-registry.ts | 条件字段动态收集+手册生成 |
| api | core/api.ts | 公共API系统（register/call） |
| plugin-manager | core/plugin-manager.ts | 插件发现/生命周期/extends/data_dependencies |
| plugin-discovery | core/plugin-discovery.ts | 插件发现（唯一实现）/孤儿插件检测 |
| command-registry | core/command-registry.ts | 指令 single source of truth |
| command-executor | core/command-executor.ts | 指令执行（包裹EXECUTING） |
| narrative-log | core/narrative-log.ts | 叙事日志存储+淘汰 |
| error-reporter | core/error-reporter.ts | 统一错误上报 |
| data-dependencies | core/data-dependencies.ts | 插件数据依赖topo-sort |
| definition-registry | core/definition-registry.ts | 插件拥有的定义类型注册表（onLoad 注册，boot 在 onEnable 前运行） |
| context-registry | core/context-registry.ts | 查询时数值上下文提供者注册表（provider id → Record<string, number>；评价等派生系统经此取可选上下文） |

> 📋 **原生词条速查**：引擎原生默认数据（天赋/关系/关系 stake 语义/能力/属性/状态/物品/束缚/实绩/装备槽/天赋获得规则）的完整清单、数量与"新增词条"模板见 `docs/native-entries-catalog.md`（`npm run gen:catalog` 自动生成 + `npm run check:catalog` 校验查重/悬空引用）。

> 🗺️ **地图生成物、路线诊断与 Map Studio**：`npm run gen:map-docs` 生成 `docs/generated/map/`（世界概览/Mermaid/层级/路线诊断），`npm run check:map-docs` 校验缺失/过期/编译 error，`npm run map:route -- --mod <模组> --from <起点> --to <目标place|region> [--actor player] [--at 480] [--traveler <json>] [--player <json>]` 输出开发者路线诊断；这些工具在最终校验阶段同时检查条件字段与前提引用（未注册前提即失败）。生成物**生成，勿手改**。本地地图工作台 Map Studio：`npm run map:studio`（`-- --no-open` / `--port <n>` / `--root <dir>`）；检查命令 `npm run typecheck:map-studio`、`npm run test:map-studio`、`npm run lint:map-studio`、`npm run build:map-studio`；功能、安全与无头校验限制见 [`../tools/map-studio/README.md`](../tools/map-studio/README.md)。

## 已实现插件速查

| 插件 | provides | API namespace | 职责 |
|------|----------|---------------|------|
| map-system | map:loaded | map | 地图定义加载器（`map_world`/`move_config`）、地点目录/导航/抽象旅行/文本与布局地图呈现（MapView）、统一移动事件（`map:departed`/`map:arrived`）与 `map` API |
| character-system | characters:initialized | character | 角色位置初始化/AI移动/NPC生成/属性读写 |
| dialogue-system | dialogue:ready | dialogue | 交互对话(startConversation)/对话树运行时 |
| narrative-system | narrative:ready | narrative | 口上/叙事演出(emit/explain/interpolate)/事件与短语注册表 |
| effect-system | effects:ready | effect-system | 10核心effect类型/execute/target解析/depends_on/错误隔离 |
| status-system | status:ready | status | apply/remove/tick/stack缩放/duration/condition字段 |
| ability-progression | abilities:ready | abilities | gain_xp/升级/unlocks/getByTag/hasTag |
| inventory-system | inventory:ready | inventory | addItem/removeItem/useItem/equip/unequip/item事件 |
| set-system | sets:ready | set | 广义套装检测/动态给予移除/effects注入 |
| combat-base | combat:ready | combat | 回合循环/钩子系统/队友接口/标准事件 |
| quest-system | quests:ready | quest | 7step类型/objective事件驱动/auto_start |
| h-core | h:ready | h-core | H指令管道/前提系统/15公式/实行判定/h_state/绝顶 |
| h-arousal | arousal:ready | h-arousal | 兴奋/勃起/插入资格/射精欲/射精/精液追踪 |
| h-pregnancy | pregnancy:ready | h-pregnancy | 受孕判定/7阶段孕期/泌乳 |
| h-first-time | first-time:ready | h-first-time | 处女/初次标记/剧痛惩罚 |
| h-exposure | exposure:ready | h-exposure | 4级露出/被发现处理 |
| h-mark | mark:ready | h-mark | 7刻印升级/降级/修正查询 |

> 完整插件清单以 `src/plugins/` 目录为准（当前 34 个）；本表只列核心插件。

> 武侠 mod 的 `combat-wuxia` 是 mod 专属插件（extends combat-base，provides `combat-wuxia:ready`），
> 只在加载该 mod 时启用，不在引擎插件表里。

## 日志渲染：单一 LogEntryBody + 三个外壳

三条渲染管线共用同一数据源（`gameStore.narrativeLogEntries` / `historyLog`）：

| 外壳 | 何时显示 | 角色 |
|------|----------|------|
| NarrativeLog | IDLE 状态，exploration/combat/dialogue 布局中 | 滚动历史日志，供翻阅 |
| FullscreenOutput | EXECUTING 完成后进入 output 模式时 | 全屏覆盖层，逐条推进，点一下出下一条 |
| FullscreenHistory | log 模式 | 只读历史列表 |

**结构**：单条条目的展示（普通文本 / typewriter / choice / map / 点击提示）只有一份实现
`LogEntryBody.vue`；推进状态机在 `composables/useLogCursor.ts`，choice 焦点/键盘在
`composables/useChoiceFocus.ts`，type→样式映射在 `utils/log-style.ts`。外壳只负责列表、
游标策略和键盘目标。

**铁律**：对 `entry._display`、`entry.interactive`、`entry.payload` 等字段的新增或修改，
只需改 `LogEntryBody`（及需要感知的 composable），不要再在三个外壳里各写一份。

## 开发流程

1. 改代码后跑 `npm run typecheck && npm test`
2. 对照本文「提交前自检与已知陷阱」自审（一致性验证 + 已知陷阱）
3. 代码中 TODO 用 `// TODO(phase-x):` 标记
4. 关键交接位置写简洁注释
5. 不加无关注释，但 TODO 和交接注释允许破例

### 文档规范（最小集）

**原则**：一个主题只有一份权威文档；新文档必须先说明它取代谁。索引只在 `docs/README.md`。

系统手册（`docs/<system>.md`）只写接手需要的四件事：

1. **是什么**：一两句。
2. **数据怎么写**：TOML 字段与最小示例。
3. **怎么用**：前提/效果各一条；API 一律指向 `plugin-author-guide.md`，不复制方法表。
4. **与谁交互**：事件/依赖，一两行。

禁止进文档：变更日志、会话记录、已完成清单、逐行代码翻译、重复的 API 列表、没有消费方的 TODO。
计划、报告、一次性核对表留在 git 历史，不进 `docs/`。
小系统 ≤ 60 行；大系统按主题分节。写不出上面四件事的文档不该存在——删掉，或在索引里指向现有权威文档。
每份手册开头写：`最后核对：YYYY-MM-DD · 代码路径`。

**开发收尾**：`typecheck` + `test` + `validate` 全绿；勾 `docs/master-todo.md`；临时文件与探针测试不留在仓库。

### 测试分层（2026-09-11）

测试按"是否需要装载 mod/引擎数据"分两层（判据 = 文件内是否出现 `loadMod(`/`parseModData(`/`talkCommonOnEnable`）：

| 命令 | 内容 | 实测 |
|------|------|------|
| `npm run test:unit` | 单元文件（core 机制/纯函数/插件隔离用例），**日常内循环用这个** | 当前 95 个文件 |
| `npm run test:integration` | 重集成文件（真实引擎+mod 数据装载） | 当前 83 个文件 |
| `npm run test` | 全量（= 两层之和） | 当前 178 个文件 |
| `npm run test:tiers` | 只打印分层清单与数量（排查用） | 即时 |
| `npm run validate` | 数据文件独立校验（脱离游戏） | ~数秒 |

> 数量以 `npm run test:tiers` 实测为准（文档不记易漂移的用例数）。分层不是"跳过测试"：
> `test:unit` + `test:integration` = 全量。

### 测试基座与插件发现（2026-12-08）

- 全量插件 boot：`bootTestPlugins(modName?, options?)`（`src/utils/test-helpers.ts`）——与 `main.ts` 同源（loadMod → bindings/condition → player → onLoad/onEnable → 插件）。选项：`bindings`（覆盖绑定表，默认 mod.bindings）、`selectedCharacterId`、`beforePlugins`（插件加载前的测试专属准备）。boot 不预置 core location：地点由角色位置与地图定义派生（玩家经 `character.initLocations` → `map.placeActor` 落到起始地点）。
- 自定义 boot 流程：`loadAllTestPlugins()` 只负责「创建 PluginManager + 发现全部引擎插件 + loadPlugins」，测试自己完成 mod 加载与上下文准备。
- 插件发现只有一份实现：`src/core/plugin-discovery.ts` 的 `discoverPlugins()`；禁止在 main/测试里再写 `import.meta.glob('/src/plugins/...')`。
- 三层边界：`npm run check:boundaries`（`scripts/check-boundaries.cjs`）。跨插件 import 只允许指向 `plugin.toml` 中声明过的依赖（`dependencies`/`extends`），未声明或成环即失败。
- API 字符串契约：`npm run check:api`（`scripts/check-api-contract.cjs`）静态比对 `register` 与 `call/callSync`。

### 全局状态与重置（2026-12-10）

- core 的可变状态统一登记在 `src/core/core-resettables.ts`，按域执行：`resetRuntime('boot' | 'test' | 'mod-switch')`。
- **新增全局状态必须在登记表声明 reset 与适用域**，不要新增裸模块变量却不登记。
- 验收：`src/core/runtime-registry.test.ts` 的同进程二次启动指纹（boot → 指纹 → `resetRuntime('test')` → boot → 指纹一致）。
- 插件在 `onLoad` 用 `registerResettable({ id: 'plugin:xxx', ... })` 登记自己的 once 标志；二次启动指纹已覆盖全部 API namespace 与事件监听。

## 下一步

**TODO 全文**：`docs/master-todo.md`（只含未完成项与 L3 推迟池）。

**查找顺序**：`docs/README.md` 找到对应系统的唯一权威手册 → `docs/master-todo.md` 看是否有已知缺口 → 开工。

---

## 核心机制参考

> 从 AGENTS.md 迁入的机制细节（2026-12-07）。AGENTS 只保留铁律与文档索引。

### 事件链与异步处理
- 处理器可以是 async（返回 Promise），总线按优先级顺序 **await 每个处理器**——串行执行，不并行
- 每个 handler 必须 try/catch 包裹，报错不阻断后续 handler（错误隔离）
- 总线检测 same-tick 循环（同一事件 → 同一处理器触发两次）并断链报错，不死循环
- 慢操作（如 LLM 调用）不应作为事件处理器——应从 UI 渲染管线调用
- 插件加载错误：降级为「禁用该插件 + 弹红色警告（含来源/文件、原因与建议；`line` 可选，仅确有行号时提供）」，不死锁启动
- `@` 前缀 debug 命令输出到叙事日志，浏览器 console 用于调试（无独立开发者面板）

---

### 模板深合并规则

子项继承父模板时，按字段类型差异合并：

| 字段类型 | 合并规则 |
|----------|----------|
| 基本类型（number/string/boolean） | 子覆盖父 |
| 对象 | 深合并：子的key覆盖父的同名key，父独有的key保留 |
| 数组 | 子**替换**父（不追加） |
| 设为 `null` | 从结果中**移除**该字段 |

支持无限层级继承。引擎内置循环继承检测（A→B→C→A），发现死循环精准报错（文件 + 继承链 + 原因与建议；`ErrorReport.line` 可选）。

---

### 模组切换机制

- **一次只启用一个模组**。在启动配置中指定当前活跃模组
- 切换模组 = 重启游戏，加载新模组的全部数据
- 存档按模组命名空间隔离：`saves/武侠/slot_1`、`saves/哈利波特/slot_1` 互不影响
- 模组专属插件放在 `mods/[模组名]/plugins/`，只在加载该模组时发现并启用

---

### 依赖与版本约束

所有依赖声明强制使用 semver：

**模组 meta.toml**：
```toml
[meta]
id = "武侠"
name = "武侠世界"
version = "1.0.0"

dependencies = [
  { plugin = "map-system", version = ">=1.0.0" }
]
```

**插件 plugin.toml**：
```toml
[meta]
id = "my-combat-ruleset"
name = "自定义战斗规则集"
version = "1.0.0"
extends = "combat-base"
dependencies = [
  { plugin = "combat-base", version = "^1.0.0" }
]
```

mod 专属插件也一样：放在 `mods/[mod]/plugins/[plugin]/plugin.toml`，声明 `extends` / `dependencies`。

版本不匹配时：明确报错（需要哪个版本、当前是哪个版本），阻止加载。

---

### TOML格式自动校验
- 数据加载时严格TOML解析 + 结构校验，精准报文件 + TOML 键路径/条目索引 + 原因 + 建议（`ErrorReport.line` 可选；`@iarna/toml` 不保留键行号，结构/语义错误用键路径，行号仅用于确有行号的 TOML 语法错误）
- 提供 `npm run validate` 命令——脱离游戏，独立校验所有模组数据文件
- 自动生成的条件手册也要校验：确保所有引用的字段路径真实存在于属性表中

### 数据加载技术实现（TOML在浏览器SPA中如何加载）

**问题**：纯浏览器端无Node `fs`，`mods/` 下的TOML文件如何读入内存？

**方案**：使用 Vite 的 `import.meta.glob` —— 构建时自动扫描文件系统，生成映射表打入bundle，运行时按需加载原始字符串：

```typescript
// src/core/mod-loader.ts
const tomlFiles = import.meta.glob('/mods/**/*.toml', { as: 'raw' })

// 运行时加载某个文件
const rawToml = await tomlFiles['/mods/武侠/definitions/attributes.toml']()
const data = TOML.parse(rawToml)
```

**关键特性**：
- 构建时：Vite 扫描 `/mods/` 下所有 `.toml` 文件，生成路径→模块的映射表
- 运行时：`import()` 走 Vite 内置模块系统，dev模式走真实HTTP请求，生产模式走代码分割chunk
- 模组切换：`mod-loader` 仅加载目标模组的文件，不碰其他模组
- HMR：**未实现，有意不做**（全 `src/` 零处 `import.meta.hot`）。改 TOML → Vite 让该惰性模块失效 → 无 `accept` 处理器 → **整页重载**：数据生效，但内存进度回到标题界面。详见本文「开发时改 TOML 的行为」
- 局限：新增模组文件夹需重启Vite dev server（因glob在启动时扫描）。但切换模组本来就要求重启，不是额外负担

### 数据边界校验（mod-parse）

`src/core/mod-parse/index.ts` 只做编排；每个数据类型一个 loader：
`meta / attributes / characters / world-config / runtime-data`（地图数据由 `map-system` 经 definition-registry 加载），共享 `shared.ts`（TOML 解析与三层合并）与
`schema.ts`（手写零依赖结构校验）。

插件拥有自己的数据类型时，在 `onLoad` 向 `src/core/definition-registry.ts` 注册 loader；
boot 在全部 onLoad 之后、onEnable 之前运行它（例：body-shape-system 的 `load.ts`）。

边界校验只检查 TOML 结构（类型/必填/数组元素），语义校验仍在 `mod-validate.ts` 与各 loader。
校验失败通过 `errorReporter` 报 **文件 + TOML 键路径 + 原因 + 建议**，并跳过该条目
（不中止整个 mod 加载；`meta.toml` 缺失仍是致命错误）。注意 `@iarna/toml` 不保留键的行号，
因此 schema 错误用键路径定位，行号只出现在 TOML 语法错误里。

---

### 插件如何扩展 UI

`SlotRegistry` 已于 2026-12-09 删除（从未有渲染方）。插件不直接扩展 UI：

- **行为入口**：通过 `ctx.commands.register()` 注册指令（见 CommandRegistry）。
- **展示**：UI 组件直接读取实体状态渲染；需要新界面时在 `src/ui/` 添加组件并由引擎接线。

**GameContext 接口定义**（供条件求值和插件访问的全局只读状态）：
```typescript
interface GameContext {
  player: EntityData | null           // 玩家实体
  location: LocationData | null       // 派生只读当前地点（离线/旅行/非法地点为 null）
  time: GameTimeData                  // 游戏时间
  scopes?: Readonly<Record<string, unknown>> // 插件提供的命名根域快照（内置根优先）
  getEntity: (type: string, id: string) => EntityData | null  // 查询任意实体
}
```

**相关领域类型**（由模组/插件数据结构决定，以下为最小共识）：
```typescript
interface GameTimeData {
  minute: number     // 0-59
  hour: number       // 0-23
  day: number        // 自然日
  month: number      // 自然月
  year: number       // 年
}

interface LocationData {
  id: string
  name: string
  parent: string | null
  type: string       // 用户自定义
  tags: string[]
}

// EntityData 是动态键值对容器，字段完全由模组定义决定
// 典型字段：base（基础属性）、talents、abilities、
// factions、inventory、behavior、current_location 等
// 内核只提供存取方法，不预设任何字段名
type EntityData = Record<string, any>
```

---

### 条件字段动态收集与手册

引擎在加载期把以下来源汇入 `conditionRegistry`（内存中的唯一目录）：

1. **模组 `attributes.toml`** → 每个属性生成条件路径（`player.{属性名}`、`character.{角色ID}.{属性名}` 等）
2. **插件 `condition_fields`** → 插件在 `plugin.toml` 中声明的字段（插件 onEnable 时登记）
3. **`bindings.toml`** → 每个绑定生成条件路径（`player.hp` 等价于 `player.气血`）
4. **引擎内置基础字段**：`location.*`、`game.time.{minute,hour,day,month,year}`、`quest.{任务ID}.status` 等（`GameContext.scopes` 允许插件注入额外命名根域，内置根优先）

`condition-registry.ts` 可以 `generateManual()` 生成 Markdown 手册，但**浏览器端不能在项目根目录写文件**，所以启动时不会生成 `可用条件属性手册.md`。需要手册时在开发环境调用该方法（或运行 `condition-registry.test.ts` 查看输出）。

**校验**：加载含 `condition` 字段的 TOML 时，引擎检查路径是否已在 `conditionRegistry` 中注册；未知字段精准报错（文件 + TOML 键路径 + 字段名/原因 + 建议；`ErrorReport.line` 可选）。

**换模组后**：`loadMod` 清空并重新注册，目录始终对应当前模组。

---

### 游戏时间系统

**数据结构**：
```typescript
game.time = { minute: number, hour: number, day: number, month: number, year: number }
```

**核心机制**：时间不由真实时钟驱动，由每个行动完成后推进。行动自身报告耗时（分钟），引擎调用 `advanceTime(分钟数)`。

**行动耗时写入数据**：
- 移动：每条显式 `edge` 可写 `time_cost = 30`（分钟），省略用 `definitions/move.toml` 的 `[move] edge_default_time_cost`（默认 10）
- 技能/物品/烹饪：在技能或物品定义里写 `time_cost` 字段
- 对话/交互：行动代码内部返回耗时

**日夜周期**：
- `hour >= 24` → `hour -= 24`，`day++`，发出事件 `game:new_day`
- 每整点变化时发出 `game:hour_changed`
- 夜晚阈值（如22:00）发出 `game:night_start`，UI提示

**睡觉**：睡觉行动跳转到第二天自设时刻（如6:00），触发精力回复。睡眠逻辑由精力插件实现，引擎只提供时间推进 + 事件。

**条件字段**（基础字段，见本文「条件字段动态收集与手册生成」）：
```
game.time.minute — 当前分钟（0-59）
game.time.hour   — 当前小时（0-23）
game.time.day    — 当前天数
game.time.month  — 当前月份
game.time.year   — 当前年份
```

**可扩展性**：任何系统（困意/精力/马匹/轻功等）只需：
- 监 `game:hour_changed` 等事件做自己的逻辑
- 行动耗时修正：行动内部读角色属性/物品后返回修正后的耗时即可，不改引擎

---

### 活跃模组配置

项目根目录下配置文件：

```toml
# era-engine.config.toml（项目根目录）
active_mod = "武侠"
```

`mod-loader.ts` 启动时读取 `active_mod`，只加载对应 `mods/[active_mod]/` 文件夹。切换模组：改此值，重启 `npm run dev`。

---

### 主题变量最小必需集

`theme.toml` 必须包含以下变量（引擎 UI 组件只引用这些变量名）：

```toml
[colors]
primary = "#8B4513"          # 主色调
secondary = "#D2B48C"        # 辅助色
background = "#F5F0E1"       # 页面背景
surface = "#FFF8E7"          # 卡片/面板背景
text = "#2C1810"             # 主要文字
text_secondary = "#8B7355"   # 次要文字
border = "#A0866D"           # 边框
success = "#4CAF50"          # 成功/正面
danger = "#E53935"           # 危险/负面
warning = "#FF9800"          # 警告

[typography]
font_body = "楷体, serif"
font_title = "隶书, serif"
font_size_base = "16px"

[spacing]
radius_button = "2px"
radius_panel = "4px"
gap_small = "8px"
gap_medium = "16px"
gap_large = "32px"
```

映射为 CSS 变量（`--color-primary`、`--font-body` 等）。所有组件只用变量，永不写死值。模组可加自定义变量。

---

### 统一错误上报接口

```typescript
// src/core/error-reporter.ts
errorReporter.report({
  source: "map-system",                  // 来源模块
  severity: "error",                     // "error" | "warning"
  file: "mods/武侠/maps/edges/huashan.toml",
  message: "edges[0].to: 边终点 'lingzhou_palace' 不存在或已被校验排除",
  suggestion: "改为 maps/places/*.toml 中已声明的 place id"
})
```

所有引擎代码通过此接口报错，**禁止直接 `console.error`**。`@` 前缀 debug 命令可用于查看错误，浏览器 console 用于调试。`errorReporter.getErrors()` 查询全部错误列表。

---

### 开发时改 TOML 的行为（**无 HMR**，有意不做）

**现状（2026-09-22 核实）**：`mod-loader.ts` **没有** `import.meta.hot` 处理（全 `src/` 零处）。
TOML 经 `import.meta.glob(..., { eager: false })` 惰性导入，因此改一个 TOML 文件时，
Vite 让该模块失效后**向上传播到入口模块 → 整页重载**：

- 数据会生效（整页重载后重新走 `loadMod` 解析全部数据）
- 但**内存中的游戏进度丢失**（回到标题界面）—— 不是"引擎就地重载该文件"
- **新增**模组文件夹仍需重启 Vite dev server（glob 在启动时扫描）

**为什么不做**：改 TOML 属于改游戏内容，正常流程本就重启游戏；HMR 的收益仅是"省一次手动刷新"，
而整页重载已自动发生。真要做无感热重载，需在 `mod-loader.ts` 对每个 glob 模块注册
`import.meta.hot.accept` 并实现引擎侧就地重载（含模板缓存 / 实体系统 / 效果区的一致性处理）——
收益不抵复杂度。**这是有意的设计取舍，不是待办欠账。**

**与"属性即时生效"无关**：游戏内"改了属性立刻可见"由属性有效值层负责
（读属性即重算，见 `docs/attributes-system.md`），不需要 HMR。

---

### 模式栈与执行状态

**执行状态**：游戏在 IDLE 和 EXECUTING 之间交替。
- **IDLE**：玩家可浏览NPC、查看菜单、从指令栏选择行动
- **EXECUTING**：行动执行中（移动、对话、战斗回合、物品使用）——指令栏隐藏，全屏文本布局激活，输出流到叙事日志
- **EXECUTING 不嵌套**：当前执行必须结束（或中止）才能开始下一个执行。对话被战斗打断 → 对话**中止**（不暂停、不恢复），战斗开始。战斗后回 IDLE，mod 可通过事件触发新对话。

**模式栈**：模式用栈管理。进入模式 push，退出模式 pop。
```
exploration → (交谈) → dialogue → (对话结束) → exploration
exploration → (战斗) → combat → (战斗中交谈) → dialogue → (对话结束) → combat → (战斗结束) → exploration
```

**模式切换机制**：通过 effect 触发
```toml
# 进入模式（push 到栈顶）
effects = [{type = "enter_mode", params = {mode = "dialogue"}}]
# 退出模式（pop 栈顶）
effects = [{type = "exit_mode", params = {}}]
```

`enter_mode` push 模式到栈并发出 `game:mode_changed` 事件。拥有该模式的系统监听事件，从 IDLE 接管。进入模式的系统负责在结束时调用 `exitMode()`。

**布局切换**：由 (state × mode) 驱动
- IDLE + exploration → 探索布局
- IDLE + combat → 战斗布局
- EXECUTING (任何模式) → 全屏文本布局

---

### 跨文件 ID 引用校验

**加载时校验**（error，上报并定位；具体 abort / skip / partial-load 语义取决于各校验器，地图条目的实际影响见 `docs/map-system.md` §6）：

| 引用类型 | 校验内容 |
|----------|----------|
| 地图边 `from` / `to` | 必须是有效 place（不能是 region） |
| 地图区域 `default_entry` | 必须是归属该区域的 place |
| 能力 `unlocks.ability` | ability ID 存在 |
| 任务 `steps.character` | 角色 ID 存在 |
| 任务 `steps.conversation` | 对话 ID 存在 |
| `bindings.toml` 属性名 | 属性在 attributes.toml 中定义 |
| 对话 `choices.next` | node ID 存在 |
| effect `depends_on` | effect id 存在 |

报错定位：`errorReporter.report()` 的 `file` + `message` + `suggestion`（`line` 可选，仅确有行号时填写）；TOML 结构/语义与地图诊断使用文件 + TOML 键路径或条目索引（如 `places[0].type`、`edges[0].to`、`edges.<id>.condition`）。

**运行时校验**（warning + 跳过，不阻止）：
- `apply_status` 的 status ID → 不存在则 warning + 跳过
- `start_conversation` 的对话 ID → 不存在则 warning + 跳过
- `modify_attribute` 的 attr → 通过绑定系统解析，未绑定则 warning + 跳过

---

### 游戏启动流程

```
打开游戏
  ↓
读取 active_mod（localStorage 覆盖 > era-engine.config.toml）
  ├─ 空 → 只挂载「模组选择」界面（选中后写入 localStorage 并 reload）
  └─ 有 → bootEngine（8 步：loadMod → 上下文 → 插件 onLoad/onEnable → 依赖/绑定校验）
        ↓
        显示「标题界面」（引擎提供，mod 只提供标题文字/图片）：
        ┌─────────────────┐
        │    {mod.title}   │
        │                   │
        │  [新的冒险]       │
        │  [继续冒险]       │ ← 有存档时显示
        │  [设置]           │
        │  [切换模组]       │
        └─────────────────┘
        ↓
        [新的冒险] → 角色创建流程 → 进入游戏
        [继续冒险] → 存档列表 → 选择 → 读档 → 进入游戏
```

**地图定义与地点初始化顺序**：`loadMod` 不解析地图文件。全部插件 `onLoad` 注册 `map_world` / `move_config` 定义 loader、世界重置 hook 后，`applyDefinitionLoaders()` 运行纯定义加载器（`map-system` 解析校验出 `CompiledMap`）与 post-definition 引用校验（`validateMapPlaceReferences` 检查起始/家/工作/娱乐地点引用，不修改 `mod`、不写 `mod.locations`）。`map-system.onEnable` 注册地点 resolver、调用 `syncLocationEntities(getMapWorld()?.catalog)` 初始化地点实体只读投影、注册 `map` API；`character-system.onEnable` 首步通过 `map.placeActor` 将玩家按 `starting_location`、NPC 按合法 `home_locations` 落位。`gameContext.location` 无存储字段，只由 resolver 或玩家 `current_location` → 地点实体池派生。`game:plugins_loaded` 时 `validateMapPremises` 检查未注册前提。世界重建（`modLoader.resetWorld()`）先清实体并重建角色，再运行 world reset hooks（`map-system` 重新同步地点投影）。

**存读档与恢复顺序**：`save-system.restoreFromSave` 校验存档 → `entitySystem.clear()` → 补齐契约并注册角色 → `gameContext.reset()` / 恢复时间 / 恢复玩家 → 恢复 completedScenes 与 gameState providers → 按 `order` 升序（同序按 `id` 字典序）运行 restore hooks（异常隔离上报）→ 广播 `game:load`。`map-system` restore hook（order 100）在 `game:load` 前同步地点实体投影并按“原起点 → 家地点 → 起始地点”修复角色位置/旅行与旧档 `move_path` 安全取消，恢复阶段不发 `map:*` / 口上 / 任务事件。详见 `docs/map-system.md` §7.6 与 ADR-0051。

mod 的 `meta.toml` 可声明标题信息：
```toml
[meta]
title = "武侠世界"
title_image = "assets/title.png"    # 可选
description = "一个武侠同人 ERA 游戏"
player_character = "player_01"       # 玩家实体的固定 ID
starting_location = "华山_正殿"       # 可选：创建完成后起始地点
# 加载画面素材（可选，2026-08-10）——引擎启动期间显示（loadMod 后、Vue 挂载前）：
#   loading_video 优先（autoplay muted loop）；否则 loading_image（图片/GIF）
#   路径相对 mod 根；未声明 → 引擎用闪烁"加载中……"文字 fallback（不报错）
loading_image = "assets/loading.gif"
# loading_video = "assets/loading.mp4"
```

---

## 提交前自检与已知陷阱

> 原根目录 `开发检查清单.md` 的内容于 2026-12-17 并入本文后归档（`docs/archive/开发检查清单.md`）。

### 自审命令

```bash
npm run typecheck       # TypeScript 类型检查
npm test                # 全量（日常内循环可用 test:unit）
npm run validate        # TOML 数据全量校验
npm run dev             # 浏览器实测
```

### 一致性验证

**类型**：`src/core/types.ts` 含公共接口（PluginContext / GameContext / GameTimeData / LocationData / EntityData）；插件入口签名 `export function onEnable(ctx: PluginContext)`；所有 `ctx.api.call` 的命名空间/方法在 `docs/plugin-author-guide.md` 有记录。

**事件**：标准事件遵循 `领域:动作`（如 `item:added` 而非 `add_item`），标准事件表见 `docs/plugin-author-guide.md`；非标准事件加插件前缀。

**属性绑定**：属性读写走 `ctx.api.call('engine', 'bindings.get/set', ...)` 或 `ATTR` 常量；无硬编码属性路径（如 `entity.base.气血`）；`bindings.toml` 映射对应 `plugin.toml` 的 `required_attributes` 键名。

**条件系统**：表达式只含 `> < >= <= == != && || !` 与括号；字段来源只有 `attributes.toml` + 插件 `condition_fields` + 引擎内置字段；`premise(X)` 引用的前提已注册（未注册 = 加载期 error）。

**架构层**：`src/core/` 不含 mod/世界观专属属性名或玩法逻辑；插件 import 只指向已声明依赖（extends 优先走 `ctx.parent.api`）；插件代码中无中文属性名字符串；对外功能全部经 `ctx.api.register()` 注册；`npm run check:boundaries` 通过。

### 响应式 UI

PC 左右分栏，<768px 上下堆叠；按钮最小 44px 触摸目标；尺寸用相对单位或 CSS 变量。

### 性能与存档

NPC AI 全量分轮结算（玩家当前地点 + 相邻地点当轮优先），分帧调度每帧 ≤ 10ms，活跃度 < 0.3 降频。存档多槽位、命名空间隔离与迁移链验证见 `docs/save-system.md`。

### 已知陷阱

| 陷阱 | 预防 |
|------|------|
| 条件路径写死 `player.base.hp` 而非走绑定 | 代码里只用 `ctx.api.call('engine', 'bindings.get', ...)` |
| 子插件绕过父插件 API 直接改内部状态 | 走 `ctx.parent.api`（import 限于类型/纯函数） |
| TOML 嵌套数组写错格式 | 运行 `npm run validate` |
| 事件名不遵循 `domain:action` | 事件总线 emit 时校验格式 |
| 地图数据放错路径或把 parent 当通道 | 用 `maps/places`、`maps/regions`、`maps/edges`、`maps/layout` 的 TOML；通行只来自显式 `edge`（见 `docs/map-system.md`） |
| 角色不分三级全建文件夹 | 龙套用 roster.toml，路人用 npc.toml |
| 静默 catch 不报错误 | 错误处理必须走 `errorReporter.report()` |
| CSS 写死颜色而非走变量 | review 时检查所有 `color:` / `background:` |
| 时间用 setInterval 而非行动驱动 | 时间只通过 `advanceTime(分钟)` 推进 |
| 忘记错误定位信息 | `errorReporter.report()` 至少含 `source` + `severity` + `message` + `suggestion`；有文件时填 `file`，TOML 结构/语义/地图诊断填 TOML 路径/条目索引；`line` 可选，仅确有行号时填（不是必填） |
| 硬编码主题变量名 | 只用已登记的主题变量（见 `src/ui/theme/theme-loader.ts` 的 `THEME_VAR_MAP`） |
