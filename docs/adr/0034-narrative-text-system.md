# ADR-0034: 叙事文本系统（事件/块/行/层/变量）

## 状态

已采纳（2026-12-11）。取代 [ADR-0017](0017-talk-behavior-text-dual-role.md) 与
[ADR-0018](0018-behavior-talk-display-fields.md)。

## 背景

旧口上机制（`dialogue-system` + `talk-common-system`）存在结构性问题：

1. `scene` 是没有身份的自由字符串——同时是指令 id、talk-common 变量名、纸娃娃行为 id；
   全仓库上百个不同 scene 名，无注册表、无 schema，拼错不报错。
2. 同一概念有四种格式：`ReactiveLine`、talk-common 词条、对话树 `nodes.lines`、代码里的
   `narrativeLog.write`。
3. 系统专属文本只能写死：除 talk-common 自己，没有插件能为自己的系统提供默认叙事层。
4. 没有事件上下文：触发只传 `(scene, charId)`，文本无法引用本次指令的参数或结果。
5. 一次触发只输出一行：无法表达"旁白 + 角色台词 + 系统提示"的组合。
6. 覆盖规则不可预测：整文件替换、整体键覆盖、同池竞争三种语义并存。
7. speaker / actor / target 是隐式的：由 `charId` 一个参数同时承担多个含义。
8. 系统叙事双轨：数据驱动口上与代码硬编码文本互不相通。

talk-common 承载的 erArk 导入数据均为 AI 生成内容，用户已决定叙事文本不使用任何
AI 生成内容，数据整体废弃；`mods/武侠` 目前没有真实口上内容，mod 侧迁移负担几乎为零。

## 决策

### 事件身份

每个叙事触发点有稳定、可注册、可校验的 id：`{领域}:{动作}`（如 `instruction:rest`、
`h:normal_sex`、`character:greet`）。事件声明包含 `owner` / `description` / `roles` /
`params` / `source`，全局唯一，重复声明 = 加载错误。

### 块选择

选择单位是**块**而不是行：块内 1..n 行按顺序完整输出，解决序列问题。算法：

```
when 条件筛选 → priority 最高非空组 → 有效权重 = weight × 层倍率（角色专属 ×10）
→ 权重区间随机选 1 块 → 输出全部行 → 执行块级 effects → 池空则静默
```

三个字段职责分离：`when` 是门槛，`priority` 是硬覆盖，`weight` 是软分布。
**砍掉的四个隐式机制**：前提自动权重（`high_N`）、情境加权（hConfig `[talk.situations]`）、
版本过滤（`version` + `character_text_version`）、混合率 + 行为地文替换。
需要时一律用显式 `when` / `weight` / 多候选块表达。

### 两套注册表

- **条件字段注册表**（现有 `conditionRegistry`）：数值/布尔/字符串，`when` 条件与文本插值共用同一解析器。
- **短语注册表**（新）：只产出文本片断，`{breast_s}` 形式（不带点），支持嵌套、权重与条件，
  带循环检测与最大深度 5。

带点 `{obj.prop}` → 上下文变量；不带点 `{word}` → 短语变量；未识别变量原样保留；`\{` 转义。

### 三层目录

层由路径根决定，层内文件自由组织，加载器按字段建索引：

| 层 | 路径 |
|---|---|
| 插件默认 | `src/plugins/{owner}/data/default/narrative/` |
| mod 通用 | `mods/{mod}/definitions/narrative/` |
| 角色专属 | `mods/{mod}/characters/named/{id}/narrative/` |

合并规则：事件声明合并（id 唯一）；块全部共存进同一候选池（层只影响权重倍率）；
短语同名整体替换；样式同名键整体覆盖。

### talk-common 删除

删除 `talk-common-system` 插件及其全部默认数据、旧口上 loader（`dialogue-load` /
`talk-scene` / `talk-selection`）、hConfig `[talk]`、`dialogue.triggerScene` /
`dialogue.interpolate` / `dialogue.registerSceneCharFilter`。`dialogue-system` 只保留
交互式对话树运行时，并依赖 `narrative-system` 的行渲染与插值。

### 文案目录

`npm run catalog:narrative` 生成 `docs/generated/narrative-catalog.md`（人读）与 `.json`
（工具读）：事件、owner、触发来源、上下文角色/参数、各层块、待补清单、变体归组。
目录是生成物，不手写；`npm run check:narrative-catalog` 检查新鲜度。

## 被否决的方案

1. **保留 `scene` 字符串**：只需小改，但拼写错误仍无身份、无法注册/校验，问题 1 原样保留。
2. **统一到对话树**：对话树是交互式分支，反应式文本每次触发只有一次选择，套用对话树会让
   简单场景变重、且无法表达"块内多行顺序输出"。
3. **全面重写纸娃娃（身体部位组合）**：talk-common 的纸娃娃数据是 AI 生成的废弃内容；
   重写等于先把废弃数据搬进新格式。改为短语库从零手写，真实需要时再补。
4. **保留混合率/情境加权等 erArk 隐式机制**：语义不可预测、与显式 `when`/`weight` 重复，
   且依赖已删除的数据。

## 影响

- 正面：事件有身份可校验；一套块/行格式；变量统一；三层归属清晰；文案目录自动生成；
  删除数十 MB 废弃数据与一整个插件。
- 负面：旧 mod 口上数据与 API 不再兼容（已确认无真实内容需迁移）；大量直接断言
  `talk-common.getText` 的存量测试需改写或删除。
- 后续：剧情/任务文本（类 2）、系统说明文字（类 4）、UI 文本（类 5）不在本 ADR 范围。
