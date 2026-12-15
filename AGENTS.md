# AGENTS.md — era-engine

## 项目定位
- **现代文字 MUD 游戏引擎**（Vue 3 + TypeScript + Vite），三层架构：引擎/插件/模组彻底分离
- 对标 EmuERA/eraTW，核心原则：引擎/内容彻底分离、玩法插件化、多模组热切换
- 第一目标模组：武侠同人ERA，后续可切换哈利波特/仙侠等世界观
- **类 era，不是复刻 era**：从 era 迁移但底层重设计（数值驱动、天赋/技术/经验/关系解耦）；「对齐 erArk」只指公式与内容语义，不指架构。设计理念见 `docs/developer-handbook.md`
- **不追求与 erArk 兼容**：借鉴其设计思路即可，数据结构与代码结构是全新的。不得为兼容 erArk 保留默认角色 id（`'player'`/`'0'`）、手写重复解析器、旧字段兜底等牺牲清晰度的兼容层
- **代码质量标准**：结构清晰、干净、合理、优雅，符合现代游戏项目规范（强类型边界、单一职责、无重复实现、无静默失败）

## 最高架构铁律（不可违反）

```
┌──────────────────────────────────────────────────────┐
│ engine core 层（src/core/）                           │
│ 纯通用机制，零世界观/零内容/零美术                      │
│ 条件引擎、事件总线、存档系统、实体系统——不认不通用属性名│
├──────────────────────────────────────────────────────┤
│ 通用插件系统层（src/plugins/）                        │
│ 通用玩法框架，提供默认数据                              │
│ narrative-system、dialogue-system、effect-system      │
│ 所有 attributes.toml 等默认值在此层定义，mod 可 override│
├──────────────────────────────────────────────────────┤
│ mod 扩展层（mods/[mod名]/）                            │
│ 具体肉：角色、口上、世界观、专属指令                      │
│ 通过 patch/override 机制覆盖插件层的默认数据              │
│ 不能改引擎代码，只能改 TOML                            │
└──────────────────────────────────────────────────────┘
```

> **澄清（2026-09-23 用户裁定）**：铁律里「不认属性名」的准确含义是 **core 不认「不通用的」属性名** ——
> mod/世界观专属的属性名（气血/内力/调教度…）不得进 core；而 **体力/气力/精力/精液量/射精欲** 这类
> 足够底层通用的原生属性名**合法地留在 core**，其唯一登记处是 `src/core/entity-utils.ts` 的
> `ATTR` 常量与 `ATTR_CAPS` 上限表（ADR-0013）。`ATTR_CAPS` 保持现状（core 单表维护，不改由 mod 声明）。
>
> **澄清（2026-12-15）**：`个体值字段：通用.md`（15 项）与 `个体值字段：H.md`（4 项）的 **19 项个体值是全 mod 通用底层个体值**（不是武侠 mod 专属）：默认属性定义在 `src/plugins/trait-system/data/default/attributes.toml`（default 50 / category social / display_group 个体值），语义角色/范围/canonical `attr` 在 `src/plugins/trait-system/data/default/trait.toml`；mod 默认继承，`[bindings.trait-system]` 仅作可选重命名/扩展覆盖（ADR-0037）。

任何设计决策，优先检查：
1. 这个逻辑属于三层中的哪一层？
2. 依赖方向只能向下：core 不依赖 plugins/mods；插件只能 import core 与自己在 plugin.toml 中声明过的插件；mod 插件同理
3. 运行时通信优先走 API 系统或事件总线；禁止共享可变模块状态（singleton）与 Pinia store 跨插件访问

## 必读参考文档
- **文档总索引**：`docs/README.md`（一个主题一份权威文档；找文档先看这里）
- **当前待办**：`docs/master-todo.md`
- **开发者交接**：`docs/developer-handbook.md`

位于 `前期与ai对话的参考文档/`：
- **架构总纲**：`文字MUD游戏引擎 架构与开发规范总览（ai自动生成，可能有错误但可参考）.md`
  - 三层架构（core/plugins/mods）、技术栈、分阶段计划 —— 整体方向正确，但以下点已被本文件纠正：
    - 地图不应硬编码三级（改平铺+parent）
    - TOML主力不再兼容YAML（只支持TOML）
    - 角色不应只有单文件夹模式（新增批量清单）
    - 属性不应写死在插件里（新增属性别名+绑定机制）
- **用户需求原文**：`我对ai描述的需求及问题.md` —— 理解玩法需求的第一手来源
- **条件字典机制**：`全局属性字典的ai自动生成的建议说明.md` —— 条件注册与自动汇总的机制参考
- **角色关系/移动**：`角色关系系统ai自动生成的参考.md`、`武侠mod中角色自动移动倾向参考.md`
- **指令复刻检查清单**：`docs/skills/replicating-an-instruction.md` —— 逐条复刻 erArk 指令的完整验证清单（沉淀自 chat 复刻的 20+ 静默问题，复刻任何指令前必读）
- 其余文档为AI对话记录，有参考价值但不作为规范，与本文件冲突时以本文件为准

## 技术栈（严格遵循，不可换）
| 层 | 技术 | 用途 |
|----|------|------|
| 框架 | Vue 3 + TypeScript | 全项目统一 |
| 构建 | Vite | 构建/热更新/打包 |
| 状态 | Pinia | 仅UI状态同步，不存游戏数据 |
| 样式 | Tailwind CSS + CSS变量 | 主题系统，所有视觉走变量 |
| 组件 | Naive UI | 仅辅助界面（设置/存档/面板），核心游戏界面全定制 |
| 数据 | @iarna/toml | 主力数据格式，只支持TOML（不支持YAML） |
| 存储 | Dexie.js | IndexedDB存档，多命名空间隔离 |
| 脚本 | 自定义沙箱 | 动态逻辑用JS钩子（仅5%场景） |
| 测试 | Vitest | 单元测试 + 插件隔离测试 |

## 引擎源码目录结构（src/）
```
src/
├── core/                    # 内核：纯通用机制，禁止任何具体玩法/世界观/美术
│   ├── mod-loader.ts        # 模组加载器（TOML解析、模板继承、实体注册）
│   ├── plugin-manager.ts    # 插件发现、生命周期管理、依赖检查
│   ├── entity-system.ts     # 通用实体管理（按类型+ID存取，纯数据层）
│   ├── template.ts          # 模板深合并引擎（支持多级继承）
│   ├── binding-resolver.ts  # 属性绑定解析器（插件声明 ↔ 模组属性映射）
│   ├── condition-engine.ts  # 条件表达式 + 命名前提统一求值（比较/逻辑/数组包含/premise()）
│   ├── event-bus.ts         # 事件总线（发布订阅、优先级、通配符）
│   ├── save-system.ts       # 存档/读档（Dexie.js，命名空间隔离）
│   ├── game-context.ts      # 全局游戏状态容器
│   ├── condition-registry.ts # 条件字段注册与手册生成
│   ├── error-reporter.ts     # 统一错误上报
│   ├── types.ts              # 所有核心接口定义（PluginContext/GameContext等）
│   └── api.ts               # 对外公共API注册器
├── plugins/                 # 通用玩法插件（多套可并存，模组按需启用；以下仅示例，完整 34 个以目录为准）
│   ├── combat-base/         # 回合制战斗骨架（HP扣减、事件钩子；依赖 status-system）
│   ├── status-system/       # 状态效果系统（独立插件：中毒/醉意/buff等，战斗内外都用）
│   ├── ability-progression/ # 能力升级系统（XP/等级/unlocks，独立插件，战斗外副职也用）
│   ├── map-system/          # 地图与移动系统
│   ├── character-system/    # 角色属性管理（运行时读写绑定、AI行为等）
│   ├── dialogue-system/     # 交互式对话树（节点渲染、选项推进、场景内嵌对话）
│   ├── narrative-system/    # 叙事文本系统（事件/块/短语/变量/样式，docs/narrative-system.md）
│   ├── inventory-system/    # 背包物品系统
│   ├── quest-system/        # 任务剧情系统
│   ├── effect-system/       # 统一效果执行器
│   ├── sleep-system/        # 睡眠系统（睡觉指令跨天/睡眠结算对全员/睡眠等级/无意识H基础，docs/sleep-system.md）
│   ├── h-npc-ai/            # H 内 NPC AI（每时间片判定/逆推/群交/无意识H，docs/h-npc-ai.md）
│   ├── random-event-system/ # 行为期随机事件（行为挂钩/加权候选/子事件选项/触发记录）
│   └── gain-rule-system/    # 条件获得规则（「满足条件后获得xx」统一管线：天赋gain/事件奖励/成就，docs/gain-rule-system.md）
├── ui/                      # UI层
│   ├── layout/              # 响应式整体布局（PC左右分栏、手机上下堆叠）
│   ├── components/          # 全定制游戏组件（属性条、头像、日志、按钮）
│   └── views/               # 核心界面（主场景、战斗、对话、地图、背包）
└── utils/                   # 工具库
    └── sandbox.ts           # 沙箱脚本执行环境

# 注：数据加载期 TOML 结构校验在 core/mod-validate.ts（不在 utils）
# 注：core/ 与 plugins/ 的文件清单会演进，此树仅示意；实际以目录为准
```

## 模组目录结构（mods/[模组名]/）
每个模组 = 一个独立游戏世界。一次只启用一个模组，切换需重启。存档按模组隔离。
```
mods/武侠/
├── meta.toml                # 模组元信息 + 依赖插件声明（含semver版本号）
├── bindings.toml            # 属性绑定：插件通用名 → 模组实际属性
├── theme.toml               # 主题变量（颜色、字体、圆角、间距）
├── theme.css                # 【可选】自定义样式（纹理、边框、动画）
├── definitions/
│   ├── attributes.toml      # 所有自定义属性定义
│   ├── talents.toml         # 天赋/特质定义
│   ├── abilities.toml       # 技能/能力定义
│   ├── items.toml           # 物品/装备定义（可拆为 definitions/items/*.toml 按类别分文件）
│   ├── factions.toml        # 势力/门派定义
│   ├── relations.toml       # 关系类型定义
│   └── status-effects.toml  # 状态/buff定义
├── templates/
│   ├── character/           # 角色模板（多级继承链）
│   └── item/                # 物品模板
├── characters/
│   ├── named/               # 重要角色：独立文件夹（50-100人）
│   │   └── linghuchong/
│   │       ├── base.toml
│   │       ├── dialogue.toml      # 反应式口上（场景触发的短台词）
│   │       ├── conversations/     # 交互式对话（一个文件一个对话树）
│   │       │   ├── talk_about_sword.toml
│   │       │   └── daily_chat.toml
│   │       ├── behavior.toml
│   │       └── assets/
│   ├── roster.toml          # 次要角色：批量清单（500人，每人8-10行）
│   └── npc.toml             # 路人NPC：纯模板实例化
├── maps/
│   └── locations/           # 地点平铺，parent字段定义层级
│       ├── zhongyuan.toml   # 中原（type=region, parent=null）
│       ├── huashan.toml     # 华山（parent=zhongyuan）
│       └── siguoya.toml     # 思过崖（parent=huashan）
├── quests/
│   ├── main/                # 主线任务（每个任务一个toml）
│   └── side/                # 支线任务
├── scripts/                 # 模组自定义JS脚本（沙箱执行）
├── plugins/                 # 【可选】模组专属插件（仅此模组加载）
├── migrations/              # 存档版本迁移规则
└── assets/                  # 全局素材
```

> `mods/test-mod/` 是测试 fixture，**不含真实数据**：引擎改动不必为它让路，改不动就改它。
> 不要因为「test-mod 这样写」而保留兼容层或旧字段。

---


## 初始化与加载顺序（严格遵循）
唯一实现：`src/core/boot.ts` 的 `bootEngine()`（`main.ts` 与测试基座共用）。
1. TOML 解析器初始化（加载 `@iarna/toml`）
2. 模组加载器读取活跃模组：`meta.toml` → `definitions/` → 模板继承深合并 → 实体注册 → `bindings.toml` → 条件字段注册
3. 设置玩家角色（`meta.player_character`）与起始地点（`starting_location` ?? 第一个地点）
4. 插件发现：扫描 `src/plugins/` 与 `mods/[模组名]/plugins/` 下所有含 `plugin.toml` 的目录
5. 插件 `onLoad`（按 `extends` + `data_dependencies` 排序；可注册定义 loader）
6. 运行插件注册的定义 loader（`definition-registry`，如 body-shape）
7. 插件 `onEnable`（同一顺序；失败 = 禁用该插件 + 精准报错，不阻断启动）
8. 校验模组依赖（semver）与启用插件的必需属性绑定 → 缺依赖/缺绑定则精准报错
9. 主题加载 → UI bridge → Pinia store 初始化 → Vue 挂载 → 首场景渲染

> 插件的 `onLoad` 在模组数据加载**之后**执行；需要模组数据才能注册的校验器由插件在 `onLoad` 中补跑（如 `revalidateCharacterContract`）。

---


## 跨系统契约（必须遵守）

- **事件**：命名 `领域:动作`；插件自定义事件加插件前缀（`potion:brewed`）。处理器串行 await、错误隔离、检测同 tick 循环。
- **属性**：插件只通过 `ctx.api.call('engine', 'bindings.get/set', ...)` 或 `entity-utils.ts` 的 `ATTR` 常量读写；禁止硬编码中文属性名。
- **条件**：只支持 `> < >= <= == != && || !` 和括号；字段来自动态收集，不硬编码。
- **错误**：一律 `errorReporter.report({ source, severity, file, line, message, suggestion })`，禁止静默失败。
- **跨层**：core 不依赖 plugins/mods；插件只能 import core 与已在 `plugin.toml` 声明过的插件（运行时通信优先走公共 API 或事件总线）。

标准事件（同类插件必须发出/响应）：

| 领域 | 标准事件 |
|------|----------|
| combat | `combat:request` `combat:start` `combat:turn` `combat:skill_used` `combat:end` |
| item | `item:added` `item:removed` `item:used` |
| location | `location:enter` `location:leave` |
| dialogue | `dialogue:line` `dialogue:end` |
| quest | `quest:started` `quest:updated` `quest:completed` |
| character | `character:changed` |
| relation | `relation:added` `relation:changed` `relation:removed` |
| game | `game:new_day` `game:hour_changed` `game:night_start` `game:save` `game:load` |

## 机制文档索引

| 主题 | 权威文档 |
|------|----------|
| 总索引 / 文档规范 | `docs/README.md`、`docs/developer-handbook.md` |
| 属性 / 绑定 / 角色契约 | `docs/attributes-system.md`、`docs/bindings.md`、`docs/character-schema.md` |
| 通用个体值（19 项） | `docs/individual-value-system.md`（语义角色见 `docs/trait-system.md`） |
| 角色三级 / 模组文件字段 | `docs/mod-file-guide.md`、`docs/mod-author-guide.md` |
| 地图 | `docs/map-system.md` |
| 插件格式 / 继承 / 公共 API | `docs/plugin-author-guide.md` |
| 事件总线 / 模板合并 / 数据加载 / 时间 / 模式栈 / 启动流程 / 主题 / 错误接口 | `docs/developer-handbook.md` |
| 条件与前提 | `docs/premises.md` |
| 存档与迁移 | `docs/save-system.md` |
| NPC 行为与性能 | `docs/npc-ai-system.md` |
| 关系 | `docs/relationship-system.md`、`docs/relationship-authoring.md` |
| 对话/口上 | `docs/dialogue-format.md`、`docs/talk-common-system.md` |
| 任务/场景 | `docs/quest-system.md`、`docs/scene-system.md` |
| 状态效果 | `docs/status-system.md` |
| 天赋/能力/势力 | `docs/talent-system.md`、`docs/mod-file-guide.md` |
| 效果系统 | `docs/effect-system.md` |
| 通用交互解析框架（事实/信念/评价/内部行动/时间驱动后台） | `docs/interaction-framework.md` |
| 能力升级/标签 | `docs/ability-progression.md`、`docs/combat-system.md` |
| 战斗 | `docs/combat-system.md` |
| H 系统 | `docs/h-core.md` 及 `docs/README.md` 的 H 系统分组 |
| 秘籍-技能 | `docs/manual-system.md` |
| 复刻流程 | `docs/instruction-replication/migration-workflow.md` |

> 一个主题只有一份权威文档；新增系统时在 `docs/README.md` 登记并更新本表。

## 命名与文件规范
- **代码标识符**（变量名、组件名、文件路径、API字段、TOML键名）：必须英文/拼音，禁止中文
- **内容文本**（角色名、台词、属性显示名、地点描述）：可用中文
- **内容目录名**（模组文件夹、角色文件夹）：可用中文
- **ID命名**：同类型内唯一即可，跨类型允许重名。AI友好优先，不强制前缀
- **素材文件名**：英文/拼音，禁止中文

## 错误处理铁律
- 任何错误必须精准报出：**文件名 + 行号 + 错误原因 + 修复建议**
- 禁止静默失败、禁止控制台只打 `console.error`、禁止 catch 后什么都不做
- 插件错误降级为「禁用该插件 + 弹警告」，不清空数据、不死锁启动

## API 文档铁律（不可违反）
- **每个插件必须有完整的 API 文档**，记录在 `docs/plugin-author-guide.md` 中
- API 文档必须记录：namespace、所有方法名、参数签名、返回值、用途说明
- 新增插件时**必须同时更新 API 文档**，禁止"先写代码后补文档"
- 修改已有 API 签名/参数/行为时**必须同步更新 API 文档**
- `docs/plugin-author-guide.md` 的 API 速查表必须与实际 `ctx.api.register()` 一致
- 验收标准：`docs/plugin-author-guide.md` 覆盖所有已注册的 API namespace

## 使用手册铁律（不可违反）
- **一个系统主题只有一份权威手册**，索引在 `docs/README.md`（不再放 master-todo）
- 手册只写 API 之外的内容：是什么 / 数据格式 / 用法 / 前提 / 与其他系统的交互；API 统一在 `docs/plugin-author-guide.md`
- 新增系统时**必须同时创建手册**，修改系统行为时**必须同步更新那一份手册**
- 禁止平行手册、变更日志、会话记录与已完成清单（见 `docs/developer-handbook.md`「文档规范」）

## 架构合规铁律（不可违反）
- **三层单向依赖**：`src/core/` 不得出现任何具体玩法名词（**mod/世界观专属**属性名、模式名、系统名）——通用底层属性名（体力/气力/精力/精液量/射精欲…）是例外：它们以 `ATTR`/`ATTR_CAPS`（`src/core/entity-utils.ts`）为唯一来源合法留在 core（见「最高架构铁律」后的澄清）
- **插件依赖必须显式声明**：插件只能 import `src/core/` 与自己在 `plugin.toml` 中声明过的插件（`dependencies` / `extends`）；未声明或循环依赖由 `npm run check:boundaries` 拦截
- **属性名禁止硬编码**：插件代码中禁止出现中文属性名字符串（如 `'好感度'`、`'体力'`），必须走 `ctx.api.call('engine', 'bindings.get/set', ...)` 或 `entity-utils.ts` 常量
- 每次 commit 前必须验证：
  1. `src/core/` 无具体玩法引用
  2. 插件 import 只指向已声明依赖（`npm run check:boundaries`）
  3. API 文档与代码一致
- 上述验证写进 `开发检查清单.md` 的"跨阶段持续检查项"

## 依赖与通信规则
- **依赖方向单向**：`core ← plugins ← mods`；core 不 import 上层，插件不 import 未声明的插件或 mod（`npm run check:boundaries` 强制）
- 插件间的**运行时通信**优先走两条路径：
  1. **公共 API 系统**：`ctx.api.register()` + `ctx.api.call()` —— 适用于功能调用
  2. **事件总线**：`ctx.events.emit()` + `ctx.events.on()` —— 适用于通知/广播
- 可以 import 已声明依赖的公开代码（类型、函数、常量）；禁止共享可变模块变量（singleton）、Pinia store 跨插件访问
- 引擎核心暴露的能力也走 API 系统：`ctx.api.call('engine', 'xxx', ...)`
- 插件对外暴露的功能通过 `ctx.api.register()` 注册，无隐藏 API

## 样式铁律
- 所有颜色/字体/圆角/间距必须走 CSS 主题变量，禁止在组件内写死
- 核心游戏界面（主场景/战斗/对话/地图）全定制，禁止使用 Naive UI 组件
- 辅助界面（设置/存档/面板）可用 Naive UI 但必须走主题变量覆写
- 响应式设计：PC 端左右分栏，移动端（<768px）上下堆叠，按钮最小44px

## 安全
- 沙箱脚本禁止访问 DOM/全局对象/文件系统，只能调用受限公共API
- 脚本超时保护（5秒自动终止）
- LLM API key 只能通过环境变量或游戏设置面板输入，禁止写死在代码或配置文件里

## 开发环境注意（Windows）
- 默认 shell 为 pwsh 7（UTF-8 无 BOM），写文件仍一律用 write 工具，禁止 `Set-Content`/重定向写含中文的文件

## Agent skills

### Issue tracker

Issues live in GitHub Issues on this repo. External PRs are not a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles use their default label names. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context repo: `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
