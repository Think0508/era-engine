# 对话树与叙事展示格式规范 — dialogue-format.md

## 概述

本规范定义引擎中"输出到叙事日志的文本"的**展示格式**与**交互式对话树格式**。

文本内容的组织与触发（事件 / 块 / 行 / 短语 / 变量 / 样式）归 `narrative-system`，
见 [narrative-system.md](narrative-system.md)。本文只保留：

- 对话树（conversation）的数据格式与运行时行为；
- 行（line）的展示参数、`[styles]` 命名样式、BBCode；
- 渲染层实现要点与加载期校验。

## 一、层级关系

```
Scene（多步剧情）
  └→ 步（step）
      ├── dialogue  → Conversation（对话树，一步内的分支）
      ├── objective → 目标
      ├── combat    → 战斗
      └── reward    → 奖励

Conversation（对话树）
  └→ nodes（节点）
      ├── lines    → 文本行（本规范 §二）
      ├── choices  → 分支
      └── effects  → 效果

Line（文本行——最小单位）
  └→ text（可含 BBCode）
  └→ style / trigger / display / speed / pause / color / size / font（展示参数）
```

反应式文本（谁在什么情况下说一句什么）不再是独立的行格式，而是 narrative 的
**事件 + 块 + 行**（见 [narrative-system.md](narrative-system.md)）。

## 二、`lines` 统一格式

对话节点、叙事块共用同一套行字段：

```toml
# 简写——字符串 = 默认展示参数
lines = ["一句话", "另一句话"]

# 完整写法——对象控制展示参数
lines = [
  { text = "一句话", style = "style_name" },
  { speaker = "target", text = "带行内标记的话里的{{color:#FF0000 这几个字}}是红的" },
]
```

每条 line 支持的字段（与引擎实现一致；未列字段写了会静默无效）：

| 字段 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `text` | string | 必填 | 文本内容，支持 BBCode 行内标记 |
| `speaker` | string | `narrator` | 说话者：`narrator` / 上下文角色名 / 具体角色 id（对话树与叙事块通用） |
| `style` | string | 无 | 引用 `[styles]` 定义的命名样式 |
| `trigger` | string | `"auto"` | `"auto"` 自动显示 / `"click"` 显示后出现 `▼ 点击继续`，点击才消费本条 |
| `display` | string | `"instant"` | `"instant"` 一下全出 / `"typewriter"` 逐字显示（可见字符渐进，标记不露字） |
| `speed` | number | 60 | 逐字速度（毫秒/可见字），仅 display=typewriter 生效 |
| `color` | string | 无 | 文字颜色，hex 格式 `#RRGGBB` 或 `#AARRGGBB`（半透明经 toCssColor 转换） |
| `size` | string | 无 | 字号：instant 分支映射 small→0.85em / large→1.3em，**其余值（含 `"20px"`）无效**；typewriter 分支整体不应用 size |
| `font` | string | 无 | 字体名，如 `"楷体"`、`"serif"`（逐字分支也生效） |
| `pause` | number | 0 | 本条显示完后**自动暂停的毫秒数**（trigger=auto 时生效）：全屏流中该条显示完自动停顿 N 毫秒再继续下一条，等待期间点击可跳过（列表模式无效） |
| `effects` | Effect[] | 无 | 本条文字显示后执行的 effects（可选） |

> 已知边界：`italic / strikethrough / bold / bg` 行级字段在引擎数据模型中不存在，
> 写了不报错但静默无效——整句斜体/删除线/加粗请用行内 BBCode
> （`*斜体*` / `~~删除线~~` / `**加粗**`）。

优先级：`text` 里的 BBCode > `style` > 本条字段 > 默认值

### trigger × display 组合

```
auto × instant      → 立刻一下全出（默认）
auto × typewriter   → 自动逐字显示
click × instant     → 玩家点击后一下全出
click × typewriter  → 玩家点击后逐字显示
```

## 三、`[styles]` 命名样式

命名样式把展示参数（trigger/display/speed/color/size/font）抽取为可复用的名，
让作者只需写 `style = "emphasis"`。

### 定义位置

```
src/plugins/narrative-system/data/default/narrative/styles.toml   ← 插件默认层（基座）
mods/[mod]/definitions/narrative/styles.toml                      ← mod 层（同名键整体覆盖）
```

基座内容：`narrator` 灰色楷体旁白 / `thought` 更淡心声 / `slow`（typewriter 100ms）/
`fast`（typewriter 30ms）/ `whisper`（typewriter 70ms 灰小字）/ `emphasis`（click+typewriter 30ms 红）/
`click`（click+instant）/ `shout`（红色大号）/ `announce`（暗金 `#bdb76b` 楷体系统宣告）。

两层语义：各插件默认层 styles 随 `pluginDefaultModules` glob 进入 rawTomlMap，
多插件同名键按插件目录字典序后者覆盖前者；mod 层同名键**整体覆盖**默认层（不深合并）。
**归属约定**：默认基座由 `narrative-system` 提供。
`speaker` 是普通键，系统按 `[styles.speaker.角色名]` 的**内部约定**使用（说话者名样式）。

### 工作流

```
第1步：在 definitions/narrative/styles.toml 中定义一个样式
第2步：在行上写 style = "样式名" 引用
第3步：如需微调，在行级覆盖同名字段即可
```

### 格式

```toml
# mods/武侠/definitions/narrative/styles.toml
[styles]
click = { trigger = "click", display = "instant" }
type_slow = { display = "typewriter", speed = 100 }   # speed = 毫秒/可见字，值越大越慢
type_fast = { display = "typewriter", speed = 30 }
emphasis = { trigger = "click", display = "typewriter", speed = 30, color = "#CC4444" }
whisper = { display = "typewriter", speed = 70, color = "#888888", size = "small" }
shout = { color = "#FF0000", size = "large" }
narrator = { color = "#666666", font = "楷体" }
thought = { color = "#999999", font = "楷体" }
```

使用：

```toml
lines = [
  "普通对话。",
  { text = "重要的话慢慢说", style = "emphasis" },
  { text = "小声嘀咕", style = "whisper" },
  { text = "旁白叙述", style = "narrator" },
  { text = "风格引用后再覆盖单个参数", style = "emphasis", speed = 50 },
]
```

### 各种 style 的渲染效果

| style | trigger | display | 视觉 | 玩家操作 |
|-------|---------|---------|------|---------|
| 默认（无 style） | auto | instant | 白色文字，瞬间全出 | 播完直接继续 |
| `narrator` | auto | instant | 灰色 (`#666666`) 楷体，瞬间全出 | 播完直接继续 |
| `whisper` | auto | typewriter | 灰色 (`#888888`) 小字，逐字出现 | 逐字播完直接继续 |
| `type_fast` | auto | typewriter | 白色，快速逐字（30ms/字） | 逐字播完直接继续 |
| `announce` | auto | instant | 暗金 (`#bdb76b`) 楷体，系统宣告 | 瞬间全出 |
| `emphasis` | click | typewriter | 红色 (`#CC4444`)，逐字慢速 | 逐字播完后出现 `▼ 点击继续`，点击后才结束本条 |
| `click` | click | instant | 白色，瞬间全出 | 全出后出现 `▼ 点击继续`，点击后才结束本条 |

**注意**：`trigger = "click"` 的条目标记为可点击条目，末尾出现 `▼ 点击继续` 提示，
**点击该提示**（不是屏幕任意位置）才消费本条；逐字播放中的文本点击 = 跳过播放
（`TypewriterText` 语义，不消费条目）。

## 四、BBCode 行内标记

在 `text` 字符串内部使用，只影响被包裹的部分：

| 语法 | 效果 | 示例 |
|------|------|------|
| `**加粗**` | 加粗 | `他说：**绝对不行**` |
| `*斜体*` | 斜体 | `心想：*这下糟了*` |
| `~~删除线~~` | 删除线 | `~~这段话不算数~~` |
| `\|\|spoiler\|\|` | 涂黑（悬停显示） | `凶手是\|\|张三\|\|` |
| `{{color:#RRGGBB 文字}}` | 颜色 | `{{color:#FF0000 危险！}}` |
| `{{color:#AARRGGBB 文字}}` | 颜色+透明度 | `{{color:#80FF0000 半透明红字}}` |
| `{{font:字体名 文字}}` | 字体 | `{{font:楷体 旁白}}` |
| `{{size:large 文字}}` | 字号 | `{{size:large 标题}}` |

嵌套使用：

```
{{color:#FF0000 他说：**{{font:楷体 绝对不行}}**}}
```

## 五、对话树（完整示例）

对话树定义在：

- `mods/{mod}/characters/named/{charId}/conversations/[{子目录}/]{name}.toml`
- `mods/{mod}/conversations/*.toml`（全局）
- 任务内嵌：`[[dialogues]]`（`id` + `nodes`，与独立文件同格式）
- 运行时注册：`dialogue.registerSceneConversations(sceneId, dialogues)`

节点 `lines` 支持字符串或对象（对象经 `normalizeConversationLine` 统一为 `NarrativeLine`）。

```toml
# characters/named/linghuchong/conversations/talk_about_sword.toml
id = "talk_about_sword"
# 条件：仅当该对话可触发时出现
condition = "character.令狐冲.好感度 >= 30"

[[nodes]]
id = "start"
lines = [
  "令狐冲正在擦拭长剑。",
  "他抬头看见你，微微一笑。",
  "「师弟来得正好。我正想找人聊聊剑法。」",
]
choices = [
  { text = "请教独孤九剑", next = "ask_dugu", condition = "quest.独孤九剑.status == 'active'" },
  { text = "聊聊近况", next = "chitchat" },
  { text = "告辞", next = "farewell" },
]

[[nodes]]
id = "ask_dugu"
lines = [
  "令狐冲压低声音：",
  "「独孤九剑的精要，在于无招胜有招。」",
  "「你记住了，遇敌时不要想下一招是什么。」",
]
# 触发效果：学会独孤九剑
effects = [{ type = "set_field", params = { path = "abilities.独孤九剑", value = 1 } }]
choices = [
  { text = "受教了", next = "end" },
]

[[nodes]]
id = "farewell"
lines = [
  "令狐冲拱了拱手：「慢走。」",
]
```

### 运行时行为

- `dialogue.startConversation(ref, speaker?)` 进入 `dialogue` 模式并渲染 `start` 节点。
- `choices[].condition` 不满足的选项被隐藏（求值失败 → 去重 warning + 隐藏）。
- `choice.next` 推进节点；无 `next` = 终端选项（先执行 `effects` 再结束）。
- 终端节点（无 choices 且无 next）结束对话并退出 `dialogue` 模式（保留其上的嵌套模式）。
- 节点/选项 `effects` 经 effect-system 执行，执行上下文带对话目标角色。
- 玩家选择通过 `dialogue:select` 事件推进（UI），测试/脚本可用 `selectChoice(entryId, index)`。

## 六、速度参数速查

`speed` 单位 = **毫秒/可见字**（引擎 TypewriterText 语义）：
逐字按「可见字符」渐进——**BBCode 标记字符不计入、不显示**（样式即时生效），字/秒 ≈ 1000 ÷ speed。

| speed 值 | 效果 | 适用场景 |
|----------|------|----------|
| 20 | 很快（50 字/秒） | 急促、兴奋 |
| 40 | 快（25 字/秒） | 轻松聊天 |
| 60 | 中等（≈16 字/秒） | 默认，普通对话 |
| 80 | 慢（12.5 字/秒） | 叙述、回忆 |
| 100 | 很慢（10 字/秒） | 沉重、犹豫的语气 |

## 七、变量插值

文本插值归 `narrative-system`：带点 `{obj.prop}` → 上下文变量（`player` / `character` /
`target` / `location` / `time` / `params` …），不带点 `{word}` → 短语变量；
未识别变量原样保留。完整规则、可用路径与转义见
[narrative-system.md §四](narrative-system.md)。

对话树运行时通过 `narrative.interpolate(text, { target })` 插值，
因此对话行与叙事块共享同一套变量语义。

## 八、渲染层实现要点

1. **存储**：`narrativeLog.write(text, type, source, interactive?, payload?, display?)`
   （`src/core/narrative-log.ts`）——文本 + 可选的 `LogDisplay`
   （trigger/display/speed/pause/color/size/font）整体入条目，不做分段。
2. **渲染分支**（`LogEntryBody.vue`，三个日志外壳共用）：
   - `_display.display === "typewriter"` → `<TypewriterText>`（**可见字符渐进**：标记不露字、
     样式即时生效，speed=ms/可见字）；颜色/字体取 `_display`（8 位 hex 经 `toCssColor` 转 rgba）；
   - 其余 → `<FormattedText>`（BBCode 解析渲染 + `_display` 的 color/font/size 作整体参数）；
   - `_display.trigger === "click"` → 条目末渲染 `▼ 点击继续`，点击该提示才消费条目
     （`dialogue:line`/`narrative:consumed` 事件流由 UI store 管理）。
3. **样式解析**：`narrative-system` 的 `resolveLineDisplay(line)`——查 `[styles]` 注册表
   （插件默认基座 + 活跃 mod）→ 行级/词条字段覆盖 → 产出 LogDisplay；早退条件是
   **全部**展示字段均为空。
4. **行内 BBCode**：`FormattedText` / `TypewriterText` 共用 `ui/utils/bbcode-parser.ts`
   （块级先、行内后，扁平化分段）；`ui/utils/color.ts` 的 `toCssColor()` 统一转换 `#AARRGGBB`。
5. 事件/任务系统的叙事文本同样经 `narrativeLog.write` 输出，命中同一渲染管线。

## 九、加载期校验

- **对话树**（`dialogue-system`）：在 `game:plugins_loaded` 后校验
  `Conversation.condition` 与选项 `condition` 的字段路径/前提是否已注册，
  错误进 `errorReporter`（带文件/建议）。
- **叙事文本**（`narrative-system`）：校验块 `when`、文本中的角色/参数引用、
  样式注册与 effect 类型，见 [narrative-system.md §八](narrative-system.md)。

校验只报告、不阻断 mod 加载（与运行时"不崩输出"的语义一致）。
