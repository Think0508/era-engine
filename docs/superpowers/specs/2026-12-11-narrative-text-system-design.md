# 叙事文本系统设计（Narrative Text System）

> 日期：2026-12-11
> 状态：设计已确认，待实施
> 范围：子项目 1——**角色的对话反应内容**（类 1）+ **短语替换标准件**（类 3）+ 事件/变量注册表
> 不在本规格：剧情/事件/任务文本（类 2）、系统说明文字（类 4）、UI 文本（类 5）

## 背景

现有口上机制（`dialogue-system` + `talk-common-system`）存在以下结构性问题：

1. **`scene` 是没有身份的自由字符串**：它同时是指令 id、talk-common 变量名、纸娃娃行为 id。全仓库 TOML 中已有 153 个不同 scene 名，无注册表、无 schema；加载期只校验非空，拼错不报错。
2. **同一概念有四种格式**：`ReactiveLine`、talk-common 词条、对话树 `nodes.lines`（仅字符串）、代码里的 `narrativeLog.write`。
3. **系统专属文本只能写死**：除 talk-common 自己，没有插件能为自己的系统提供默认叙事层，mod 也无法覆盖代码中的文本。
4. **没有事件上下文**：触发只传 `(scene, charId)`，文本无法引用本次指令的参数或结果。
5. **一次触发只输出一行**：无法表达“旁白 + 角色台词 + 系统提示”的组合。
6. **覆盖规则不可预测**：整文件替换、整体键覆盖、同池竞争三种语义并存。
7. **speaker / actor / target 是隐式的**：由 `charId` 一个参数同时承担多个含义。
8. **系统叙事双轨**：数据驱动口上与代码硬编码文本互不相通。

其中 talk-common 承载的 erArk 导入数据均为 AI 生成内容，用户已决定叙事文本不使用任何 AI 生成内容，数据整体废弃。`mods/武侠` 目前没有真实口上内容，mod 侧迁移负担几乎为零。

## 目标

- 给每个叙事触发点一个**稳定、可注册、可校验的身份**（事件）。
- 用**一套块/行格式**统一表达角色反应、默认文本与专属文本。
- 用**一套变量命名空间**同时服务条件与文本插值。
- 让**通用 / 角色专属 / 系统专属**三种文本有清晰、可预测的归属与覆盖规则。
- 为文案作者提供**自动生成的叙事需求清单**：写什么、写给谁、在什么条件下、显示在哪里、还缺什么。
- 删除 `talk-common-system` 插件及其全部默认数据。

## 非目标

- 不重写剧情/任务文本机制（类 2，另立规格）。
- 不重写系统说明文字与 UI 文本（类 4/5）。
- 不引入 LLM 文本生成。
- 不做多语言（i18n）基础设施。
- 不追求与 erArk 口上数据格式兼容。

## 核心模型

五个概念，各回答一个问题：

| 概念 | 回答的问题 | 身份 |
|---|---|---|
| **事件 Event** | 什么时候需要文字？ | 稳定 id，如 `instruction:rest`、`h:normal_sex` |
| **块 Block** | 这一次可能输出什么？ | 一个候选单位，含 1..n 行 + 条件 + 权重 |
| **行 Line** | 具体的一句话是什么？ | speaker + text + 展示参数 |
| **层 Layer** | 这条文本属于谁？ | 由文件位置决定：插件默认 / mod 通用 / 角色专属 |
| **变量 Variable** | 文本里能引用什么？ | 上下文变量 + 短语变量，两套注册表 |

### 事件声明

```toml
# events.toml（owner 插件默认层；mod 可追加）
[[events]]
id = "instruction:rest"
owner = "native-instructions"
description = "执行「休息」指令后"
roles = ["target", "location"]     # 该事件提供的上下文角色
params = ["locationId"]            # 该事件携带的参数
source = "native-instructions/instructions/daily.toml#rest"  # 供目录生成器展示
```

- `id` 格式 `{领域}:{动作}`；领域是语义分组（`instruction` / `h` / `combat` / `system` / `relation` / `location` …），不等于插件名。
- `owner` 记录实现者。
- mod 自定义事件建议加前缀避免撞名：`mod:武侠:custom_event`；`id` 重复 = 加载错误。
- `source` 可选，用于文案目录显示“谁发出这个事件”；目录生成器也会扫描指令 TOML 中的事件引用自动关联。

### 叙事块

```toml
[[blocks]]
event = "instruction:rest"
when = "target.体力 < 50"
priority = 0          # 默认 0；高者压过低者（硬覆盖）
weight = 5            # 同优先级组内的相对权重，默认 1
lines = [
  { speaker = "narrator", text = "你靠着树干坐下，山风掠过。" },
  { speaker = "target", text = "「歇会儿吧，我替你看着。」" },
]
effects = [{ type = "recover_permil", params = { attr = "体力", rate = 100 } }]
```

- **选择单位是块，不是行**：块内多行按顺序完整输出，解决序列问题。
- `speaker` 取值：`narrator`、上下文角色名（`actor`/`source`/`target`/`speaker`）、具体角色 id。`speaker` 缺省 = `narrator`。
- 行字段：`text` 必填；可选 `style / trigger / display / speed / pause / color / size / font`（与现有行结构一致）。

### 短语变量

```toml
# phrases/body.toml
variable = "breast_s"

[[entries]]
when = "target.胸部尺寸 < 10"
weight = 3
value = "平坦的胸部"

[[entries]]
when = "target.胸部尺寸 >= 25"
value = "丰满的胸部"
```

- 短语注册表**只产出文本**；T/F 等派生值属于条件字段注册表。
- 条目字段：`when`、`weight`、`value`。
- 支持嵌套短语，但必须有循环检测与最大深度（5 层）；超限时保留原文并告警。

## 选择语义

```
候选 = 该事件在所有层的块
  → 条件筛选：when 求值为真（求值失败 → 报告并跳过该块）
  → 按 priority 分组（默认 0），只保留最高优先级的非空组
  → 有效权重 = (weight ?? 1) × 层倍率（角色专属层默认 ×10，其余 ×1）
  → 权重区间随机选 1 块
  → 按顺序输出块内全部行
  → 执行块级 effects
  → 池空 → 该事件无输出
```

三个字段的职责：

| 字段 | 语义 | 用途 |
|---|---|---|
| `when` | 能不能出现（门槛） | 条件差分、状态判断、角色/地点限制 |
| `priority` | 谁压过谁（硬覆盖） | 专属必须压过通用时（角色死亡台词、关键剧情反应） |
| `weight` | 同层内谁更常见（软分布） | 普通变体、稀有反应、情绪强度 |

**砍掉的四个隐式机制**（不再实现）：

1. 前提自动权重（`high_N`）——`premise(X)` 只作为条件；权重显式写 `weight = N`。
2. 情境加权（hConfig `[talk.situations]`）——用 `when` + `weight` 表达。
3. 版本过滤（`version` + `character_text_version`）——需要时写普通条件。
4. 混合率 + 行为地文替换——用块内多个候选（带权重）表达。

调试与确定性：

- `narrative.explain(eventId, context)` 返回每个候选的来源文件、`when` 结果、有效权重、最终是否被选中。
- 选择器接受可注入随机源，测试用固定 seed。
- 开发命令 `@narrative <eventId>` 现场预览候选池。

MVP 不支持“同一事件多组各自选一个”的加法组合；需要时用块级 `effects` 链到另一个事件，等真实数据出现再考虑 `group` 机制。

## 变量模型

### 两套注册表

| 注册表 | 产出 | 语法 | 用途 |
|---|---|---|---|
| 条件字段注册表（已有 `conditionRegistry`） | 数值 / 布尔 / 字符串 | `{actor.体力}`、`{character.令狐冲.好感度}` | `when` 条件与文本插值共用 |
| 短语注册表（新） | 文本片断 | `{breast_s}`（不带点） | 叙事文本中的可复用描述 |

**条件和文本读同一套字段路径**：`when = "target.体力 < 50"` 与 `text = "{target.name}累得直喘气"` 走同一个解析器、同一份注册表。

### 上下文角色

事件发出时构造上下文对象：

| 角色 | 含义 | 是否总有 |
|---|---|---|
| `actor` | 主动发起动作的角色（指令执行者） | 否 |
| `source` | 文本/效果来源的角色 | 否 |
| `target` | 动作对象（最常用） | 否 |
| `speaker` | 这句话的说话者 | 否 |
| `player` / `location` / `time` / `game` | 全局上下文 | 是 |
| `params` | 本次事件携带的参数（由事件声明） | 按事件 |

除角色外，任意实体可用全名访问：`{character.岳灵珊.好感度}`。MVP 不提供列表遍历；真实需要时再加 `participants` 之类的路径。

事件声明里的 `roles` / `params` 用于加载期校验：文本引用了未声明的角色/参数 → warning；引用未注册字段路径 → error。

### 插值规则

- 带点 `{obj.prop}` → 上下文变量；不带点 `{word}` → 短语变量（沿用现有惯例）。
- 未识别变量：运行时原样保留，加载期尽量拦截。
- 转义：`\{` 输出字面 `{`；BBCode `{{color:...}}` 与变量语法不冲突。
- 两层替换顺序：先短语（可嵌套、有限循环），再上下文变量。

## 分层与合并规则

### 目录

```
src/plugins/{owner}/data/default/narrative/
  events.toml
  blocks/**
  phrases/**
  styles.toml

mods/{mod}/definitions/narrative/
  events.toml
  blocks/**
  phrases/**

mods/{mod}/characters/named/{id}/narrative/
  blocks/**
  phrases/**
```

层由路径根决定；层内文件如何拆分由作者决定，加载器按字段建索引（块按 `event`、短语按 `variable`、事件按 `id`）。推荐约定（不强制）：通用块一事件一文件；角色块按事件拆；短语按主题分文件。

### 合并规则

| 数据 | 跨层语义 |
|---|---|
| 事件声明 | 合并；`id` 全局唯一，重复声明 = 加载错误 |
| 叙事块 | 全部共存，进入同一候选池；层只影响默认权重倍率（角色 ×10） |
| 短语变量 | 同名整体替换（高层覆盖低层整个变量） |
| 样式 `[styles]` | 同名整体覆盖（沿用现状） |

## 所有权与 API

| 职责 | 归属 |
|---|---|
| 事件注册表、块索引、选择器、插值、短语库、样式 | 新插件 `narrative-system` |
| 交互式对话树运行时 | `dialogue-system`，依赖 `narrative-system` 的行渲染与插值 |
| H 事件发出、H 数值结算 | `h-core`（通过 API 发事件） |
| 指令事件发出 | `native-instructions` 等（TOML effects） |
| 具体文本内容 | mod 层 |

对外核心 API：

```ts
narrative.emit(eventId, context)      // 选择 + 输出 + effects
narrative.explain(eventId, context)   // 调试：候选与权重理由
narrative.interpolate(text, context)  // 纯插值（对话树等复用）
```

## 文案需求清单（Content Brief）

这是本设计的正式验收项之一。文案需要知道“哪个指令、在什么条件下、向我要内容，补上后会显示在什么条件下的什么地方”，因此 `narrative-system` 必须提供：

```
npm run catalog:narrative
  → docs/generated/narrative-catalog.md（人读）
  → docs/generated/narrative-catalog.json（工具读）
```

每个事件的条目至少包含：

- 事件 id、owner、描述；
- 触发来源：指令 id / 名称 / 文件（来自指令 TOML 对事件的引用），或代码调用点（来自事件声明的 `source`）；
- 触发条件：指令 `premises`、effect 级 `condition`（能自动获取的部分）；
- 可用上下文：`roles`、`params`；
- 输出去向：叙事日志 / 全屏输出 / 对话面板；
- 现有内容：各层块数量、文件、每条块的 `when` 与文本预览；
- 覆盖状态：无内容 → `⚠ 待补`；
- 汇总区：全部待补事件清单，按 owner/领域分组。

补充要求：

- 目录是**生成物**，不手写、不手工维护。
- 在删除旧数据之前，额外生成一次**旧数据对照表**：旧 scene → 触发指令 → 旧 talk-common 文件 → 将删除。让文案在“旧的需要什么”与“新结构需要什么”之间有一张完整的对照地图。
- 事件 id 拼错、事件无任何文本、文本引用不存在的事件，都应在目录生成时报告。
- **变体归组（避免组合爆炸）**：同一事件下，文本相同、只有条件不同的块归为一组，目录只列条件的**维度并集**（如 `好感度`、`胸部尺寸`、`unconscious_h`）与各维度的分支数，不逐条罗列排列组合。旧 AI 数据的组合变体同样按此归组，仅作为“这里可以给哪些条件”的提示；新手写内容优先“一个文本 + 短语变量”，其次“一个块 + 复合条件”，最后才拆成多个仅条件不同的块。

## 迁移计划

### 文本数据

| 现状 | 去向 |
|---|---|
| `scene-dialogue.toml` / `character-dialogue.toml` / `characters/named/{id}/dialogue.toml` | 改写为 `narrative/blocks/**`（test-mod 手工迁移；武侠 mod 目前无内容） |
| talk-common `behavior/**`（AI 生成默认口上） | 整体删除；文件名清单只作为事件清单参考 |
| talk-common `body/`、`body_part/`、`action_*`（纸娃娃地文） | 整体删除；短语库从零手写 |
| `talk/styles.toml` | 改名 `narrative/styles.toml`，内容保留 |

### 代码调用点

| 调用点 | 改法 |
|---|---|
| 指令 TOML 的 `trigger_dialogue`（约 150 处） | 机械改写为 `narrative_emit`，`scene = "x"` → `event = "instruction:x"`（H 指令归 `h:` 域） |
| `dialogue.triggerScene` 调用者：h-core（chat/愤怒结算）、follow-system、dialogue-system 自身 | 改为 `narrative.emit`，并带上 actor/target/params |
| `talk-common` 的 `getText` / `getTextEntry` / `getBehaviorText` / `replace` | 由 `narrative-system` 的事件与插值取代；`h-npc-ai` 的无意识醒来文本改为事件 |
| `location:enter` 的 `enter` / `greet` | 改为 `location:enter`、`character:greet` 两个事件 |
| hConfig `[talk]`（混合率、总开关、情境） | 删除配置项 |

### 保留

条件引擎与字段注册表、`weightedRandom`、`narrativeLog` 与全部渲染组件（BBCode/逐字/点击）、错误上报、`[styles]` 概念、对话树节点运行时。

### 分阶段执行

1. **建新机制**：`narrative-system` + 注册表 + 选择器 + 插值 + 单测（与旧系统并存，不接线）。
2. **接事件**：指令 effects 机械迁移；h-core / follow-system 改用新 API；test-mod 旧口上迁为块。
3. **接渲染与对话**：对话树 `lines` 支持统一行格式；`location:enter` 迁移。
4. **删旧**：删除 `talk-common-system` 插件与全部默认数据、旧口上 loader、hConfig `[talk]`；ADR-0017/0018 标记 superseded，新增 ADR 记录本次设计。
5. **补文档与工具**：`docs/narrative-system.md` 成为唯一权威；删除 `talk-common-system.md`；更新 `instruction-to-narrative.md`、`plugin-author-guide.md`、`docs/README.md`；接入 `catalog:narrative`。

## 删除清单

- `src/plugins/talk-common-system/`（插件整体删除，按方案 A）。
- talk-common 全部默认 TOML 数据（约 331 文件 / 数十 MB）。
- `dialogue-load.ts` 中旧口上格式与 `scene-dialogue.toml` / `character-dialogue.toml` 加载。
- hConfig `[talk]` 段及 `readTalkBehaviorConfig`。
- ADR-0017（行为地文双轨）、ADR-0018（行为轨展示字段）——标记 superseded。
- 直接断言 `talk-common.getText` 的存量测试——随旧系统一起改写。

## 测试

- 单测：事件注册表、层解析与合并、优先级、固定 seed 的权重分布、插值（上下文/短语/转义）、短语循环与深度、`explain` 输出。
- 集成：指令 → 事件 → 文本 → 日志；角色专属覆盖；短语复用；无数据时静默；目录生成器输出快照。
- 加载期：重复事件、未注册字段、未声明角色/参数、不存在的事件引用、未注册样式/effect 类型。

## 风险

- **存量测试改写量大**：大量 `instruction-*.test.ts` 依赖 talk-common 输出，属预期工作量。
- **事件清单需要一次性盘点**：153 个旧 scene 名要映射到新事件 id，部分 H 行为名与纸娃娃数据耦合；映射表由迁移脚本生成并人工审核。
- **文案目录的触发条件无法完全自动化**：指令条件可读 TOML，代码路径只能靠事件声明的 `source` 与人工注释，目录中要明确标注“来源为声明”。

## 后续（不在本规格）

- 类 2：剧情/事件/任务文本（显式引用、文件级组织、节点序列）。
- 类 4：各系统说明文字的统一覆盖约定与文本清单。
- 类 5：UI 文本。
