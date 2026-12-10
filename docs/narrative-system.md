# narrative-system — 叙事文本系统

> owner：`narrative-system` 插件。数据默认层在 `src/plugins/narrative-system/data/default/narrative/`。
> 本手册是叙事文本（事件 / 块 / 行 / 短语 / 变量 / 样式）的唯一权威文档；
> 交互式对话树格式见 [dialogue-format.md](dialogue-format.md)，插件 API 汇总见 [plugin-author-guide.md](plugin-author-guide.md)。

## 概述

引擎里所有"输出到叙事日志的文本"统一走本系统：

```
事件 Event（什么时候要文字）
  → 块 Block（这一次可能输出什么，1..n 行 + 条件 + 权重）
    → 行 Line（一句话：speaker + text + 展示参数）
      → narrativeLog.write(...) → UI 渲染（BBCode / 逐字 / 点击）
```

设计背景与取舍见 [ADR-0034](adr/0034-narrative-text-system.md)。旧口上管线（`talk-common-system` +
`scene-dialogue.toml` / `character-dialogue.toml`）已删除，不再兼容。

## 一、核心概念

| 概念 | 回答的问题 | 身份 |
|---|---|---|
| **事件 Event** | 什么时候需要文字？ | 稳定 id `{领域}:{动作}`，如 `instruction:rest`、`h:normal_sex`、`character:greet` |
| **块 Block** | 这一次可能输出什么？ | 一个候选单位：1..n 行 + `when` + `priority` + `weight` + `effects` |
| **行 Line** | 具体的一句话是什么？ | `speaker` + `text` + 展示参数 |
| **层 Layer** | 这条文本属于谁？ | 由文件位置决定：插件默认 / mod 通用 / 角色专属 |
| **变量 Variable** | 文本里能引用什么？ | 条件字段路径（`{target.好感度}`）+ 短语变量（`{breast_s}`）两套注册表 |

事件 id 的"领域"是语义分组（`instruction` / `h` / `character` / `location` / `combat` / `system` …），
不等于插件名。mod 自定义事件建议带前缀避免撞名（如 `mod:武侠:custom_event`）。

## 二、目录、分层与合并

### 三层目录

层由**路径根**决定，层内文件如何拆分由作者决定（加载器按字段建索引：块按 `event`、
短语按 `variable`、事件按 `id`）：

```
src/plugins/{owner}/data/default/narrative/      # 插件默认层（Layer 1，最低优先级）
  narrative-events.toml
  blocks/**
  phrases/**
  styles.toml

mods/{mod}/definitions/narrative/                # mod 通用层
  narrative-events.toml
  blocks/**
  phrases/**
  styles.toml

mods/{mod}/characters/named/{id}/narrative/      # 角色专属层（权重 ×10）
  blocks/**
  phrases/**
```

### 合并规则

| 数据 | 跨层语义 |
|---|---|
| 事件声明 | 合并；`id` 全局唯一，重复声明 = 加载错误 |
| 叙事块 | 全部共存，进入同一候选池；层只影响默认权重倍率（角色专属 ×10） |
| 短语变量 | 同名整体替换（高层覆盖低层整个变量）；同层同名 = 加载错误 |
| 样式 `[styles]` | 同名键整体覆盖（不深合并） |

推荐（不强制）的文件组织约定：通用块一事件一文件；角色块按事件拆；短语按主题分文件。

### 事件声明文件命名约定

**`events.toml` 这个名字被 core 的随机事件加载器占用**（`*/events.toml` 会被当作
`[[events]]` 随机事件定义，要求 `behavior` 字段）。因此叙事事件声明统一用
**`narrative-events.toml`**（任意路径均可，只要在 narrative 目录下）。

### 样式

命名样式路径：`src/plugins/{owner}/data/default/narrative/styles.toml`（插件默认基座）+
`mods/{mod}/definitions/narrative/styles.toml`（mod 覆盖）。默认基座由 `narrative-system` 提供。
`[styles.speaker.角色名]` 是对话/叙事系统使用的说话者样式内部约定。

## 三、数据格式

### 事件声明

```toml
# narrative-events.toml（owner 插件默认层；mod 可追加）
[[events]]
id = "instruction:rest"
owner = "native-instructions"
description = "执行「休息」指令后"
roles = ["target", "location"]     # 该事件提供的上下文角色
params = ["locationId"]            # 该事件携带的参数
channel = "narrative_log"          # 可选：输出去向（默认 narrative_log）
source = "native-instructions/instructions/daily.toml#rest"  # 供目录生成器展示
```

- `roles` / `params` 用于加载期校验：文本引用了未声明的角色/参数 → warning。
- `channel` 声明文本输出去向，供文案目录展示：`narrative_log`（默认）/ `fullscreen_output` / `dialogue_panel`。当前运行时统一写叙事日志，`channel` 是内容清单元数据。
- `source` 可选，用于文案目录显示"谁发出这个事件"。
- 事件声明文件名用 `narrative-events.toml`（见上）。

### 叙事块字段

```toml
[[blocks]]
event = "instruction:rest"        # 必填：必须对应已声明事件
when = "target.体力 < 50"         # 可选：条件表达式（门槛）
priority = 0                      # 默认 0；高者压过低者（硬覆盖）
weight = 5                        # 同优先级组内相对权重，默认 1
lines = [
  { speaker = "narrator", text = "你靠着树干坐下，山风掠过。" },
  { speaker = "target", text = "「歇会儿吧，我替你看着。」" },
]
effects = [{ type = "recover_permil", params = { attr = "体力", rate = 100 } }]
```

| 字段 | 必填 | 语义 |
|---|---|---|
| `event` | 是 | 事件 id；未声明事件 → 加载 error |
| `when` | 否 | 能不能出现（条件门槛）；求值失败 → 去重 warning + 跳过该块 |
| `priority` | 否 | 谁压过谁（硬覆盖）：只保留最高优先级的非空组 |
| `weight` | 否 | 同优先级组内谁更常见（软分布）；角色专属层实际权重 ×10 |
| `lines` | 是 | 1..n 行；块内多行按顺序完整输出（无可用行 → 加载 error） |
| `effects` | 否 | 块输出后执行的效果列表（经 effect-system） |

三个字段的职责：`when` 管"能不能出现"，`priority` 管"谁压过谁"，`weight` 管"同组内谁更常见"。

### 行字段与展示参数

行可写字符串简写，或对象：

```toml
lines = [
  "一句话（默认展示参数）",
  { text = "重要的话慢慢说", style = "emphasis" },
  { speaker = "target", text = "「我替你看着。」", display = "typewriter", speed = 40 },
]
```

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `text` | string | 必填 | 文本内容，支持 BBCode 行内标记 |
| `speaker` | string | `narrator` | `narrator` / 上下文角色名（`actor`/`source`/`target`/`speaker`）/ 具体角色 id |
| `style` | string | 无 | 引用 `[styles]` 命名样式 |
| `trigger` | string | `"auto"` | `auto` 自动显示 / `click` 显示后等待点击 |
| `display` | string | `"instant"` | `instant` 一下全出 / `typewriter` 逐字 |
| `speed` | number | 60 | 逐字速度（毫秒/可见字），仅 typewriter 生效 |
| `pause` | number | 0 | 本条显示完后自动暂停的毫秒数（trigger=auto） |
| `color` | string | 无 | `#RRGGBB` 或 `#AARRGGBB` |
| `size` | string | 无 | 字号（small / large 等，渲染层映射） |
| `font` | string | 无 | 字体名 |

优先级：`text` 内 BBCode > 行字段 > `style` > 默认值（行字段覆盖样式）。渲染细节见 [dialogue-format.md](dialogue-format.md)。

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

| 字段 | 必填 | 说明 |
|---|---|---|
| `variable` | 是 | 变量名（不含花括号），文本里用 `{breast_s}` 引用 |
| `entries[].value` | 是 | 输出文本；可嵌套其他短语 |
| `entries[].when` | 否 | 条件表达式；求值失败 → 去重 warning + 跳过该条目 |
| `entries[].weight` | 否 | 条目相对权重，默认 1 |

短语注册表**只产出文本**；T/F 等派生值属于条件字段注册表。

## 四、变量与插值

### 上下文角色

事件发出时构造上下文对象（`narrative.emit(eventId, input)` 的 `input`）：

| 角色 | 含义 | 是否总有 |
|---|---|---|
| `actor` | 主动发起动作的角色（指令执行者） | 否 |
| `source` | 文本/效果来源的角色 | 否 |
| `target` | 动作对象（最常用；缺省 = 当前选中角色） | 否 |
| `speaker` | 这句话的说话者 | 否 |
| `player` / `location` / `time` / `game` | 全局上下文 | 是 |
| `params` | 本次事件携带的参数（由事件声明） | 按事件 |

### 实体路径

除上下文角色外，任意实体可用全名访问：`{character.岳灵珊.好感度}`。
条件的字段路径与文本插值走**同一个解析器、同一份注册表**：
`when = "target.体力 < 50"` 与 `text = "{target.name}累得直喘气"` 语义一致。

### 对话树插值

对话树（`dialogue-system`）的行文本通过 `narrative.interpolate` 插值，传入：

- `actor` = 对话角色 → `{actor.*}`
- `target` = 玩家；当对话角色是玩家时 = 玩家当前交互对象 → `{target.*}`
- `player` / `location` / `time` 来自全局上下文

旧的 `{character.name}` 两段式上下文角色写法已退役（当前对话数据不再使用）；三段式实体路径 `{character.{id}.字段}` 仍然有效。

### 短语变量

不带点的 `{word}` → 短语注册表；带点的 `{obj.prop}` → 上下文变量。
短语可以嵌套引用其他短语（`{vagina}` → `…{vagina_s}…`），最多 5 层并做循环检测；
超限时保留原文并告警。

### 转义与未识别变量

- `\{` 输出字面 `{`。
- BBCode `{{color:...}}` 与变量语法不冲突。
- 未识别变量在运行时**原样保留**（不报错、不崩溃），加载期尽量拦截。

## 五、选择算法

```
候选 = 该事件在所有层的块
  → when 求值为真（失败 → 报告并跳过）
  → 按 priority 分组，只保留最高优先级的非空组
  → 有效权重 = (weight ?? 1) × 层倍率（角色专属 ×10，其余 ×1）
  → 权重区间随机选 1 块
  → 按顺序输出块内全部行（逐行插值 + 样式解析）
  → 执行块级 effects
  → 池空 → 该事件无输出（静默）
```

三个字段的用途对照：

| 字段 | 用途 |
|---|---|
| `when` | 条件差分、状态判断、角色/地点限制 |
| `priority` | 专属必须压过通用时（角色死亡台词、关键剧情反应） |
| `weight` | 普通变体、稀有反应、情绪强度 |

### 调试

- `narrative.explain(eventId, context)` → 返回每个候选的来源文件、层、`when` 结果、
  优先级、有效权重、是否最终被选中。
- 游戏内 `@narrative` 命令 → 列出全部事件数与"待补（无块）"事件。
- 选择器接受可注入随机源，测试用固定 seed。

## 六、API

```typescript
narrative.emit(eventId, input?)            // 选择 + 输出 + effects
narrative.explain(eventId, input?)         // 调试：候选与权重理由
narrative.interpolate(text, input?)        // 纯插值（对话树等复用）
narrative.listEvents()                    // 事件目录（id/owner/块数）
narrative.registerEventFilter(eventId, fn) // 事件过滤器；返回注销函数
```

`input` = `{ actor?, source?, target?, speaker?, params? }`。完整签名见
[plugin-author-guide.md](plugin-author-guide.md) 的 narrative API 段。

## 七、文案工作流

1. **生成目录**：`npm run catalog:narrative`
   - `docs/generated/narrative-catalog.md`（人读：事件、owner、触发来源、上下文、现有内容、待补汇总）
   - `docs/generated/narrative-catalog.json`（工具读）
2. **读目录**：找 `⚠ 待补` 事件与自己 owner 的条目；看 `roles` / `params` 决定能写哪些变量。
3. **写文本**：在对应层建 `blocks/**`（和需要的 `phrases/**`）。
4. **再生成**：重跑 `npm run catalog:narrative`；CI/本地用
   `npm run check:narrative-catalog` 检查目录是否过期。
5. **验证**：`npm test`（`game:plugins_loaded` 后自动跑 narrative lint，会报未声明事件/角色/参数、未注册样式等）+ `npm run check:narrative-catalog`。`npm run validate` 只跑 mod 数据校验，不覆盖叙事 lint。

目录是**生成物**：不手写、不手工维护。

### 变体收敛建议（避免组合爆炸）

同一事件有很多相似文本时，按以下顺序收敛：

1. **一个文本 + 短语变量**：只有身体/部位/称呼等片段不同 → 抽成短语。
2. **一个块 + 复合条件**：只有条件不同、文本相同 → 写一个 `when` 用 `&&` / `||` 组合。
3. **多个仅条件不同的块**：确实要不同文本或不同权重时才拆。

目录会按"文本相同、仅条件不同"归组，只列条件的维度并集与各维度分支数，方便判断该不该拆。

## 八、常见错误

| 现象 | 原因 | 修复 |
|---|---|---|
| `叙事块引用了未声明的事件` | 块 `event` 拼错或事件未声明 | 在 `narrative-events.toml` 声明事件，或修正 `event` |
| `事件 'x' 没有任何叙事块（待补内容）` | 只有声明没有文本 | 写 `[[blocks]]`，或确认该事件暂不需要文本 |
| `事件 'x' 重复声明` | 两层/两处都声明了同一 id | 事件 id 全局唯一，删掉一处 |
| `第 N 行引用了事件 'x' 未声明的角色 'y'` | 文本用了 `{y.…}` 但 `roles` 没写 | 在事件声明 `roles` 加入 `y`，或修正文本 |
| `第 N 行引用了事件 'x' 未声明的参数 'p'` | `{params.p}` 未在 `params` 声明 | 补 `params` 或修正 |
| `引用了未注册样式 style="…"` | 样式名不在 `[styles]` | 在 `narrative/styles.toml` 注册或删除 `style` |
| 短语 `出现循环引用` / `超过最大嵌套深度` | 短语互相引用或嵌套过深 | 拆掉循环、减少层级（上限 5） |
| `短语变量 'x' 在同层重复定义` | 同层两个文件用了同一 `variable` | 改名或删除重复文件 |
| 文本里的 `{foo}` 原样显示 | 短语未定义 / 路径未注册 | 检查短语库与字段路径拼写 |
| 事件声明没被加载 | 文件叫了 `events.toml` 被随机事件加载器吃掉 | 改名为 `narrative-events.toml` |

## 九、测试与验证

- 单元/集成：`src/plugins/narrative-system/**/*.test.ts`
- 目录新鲜度：`npm run check:narrative-catalog`
- 加载期校验：`npm test`（`game:plugins_loaded` 后自动跑 narrative lint）。`npm run validate` 只跑 mod-validate 测试，不检查叙事数据。
