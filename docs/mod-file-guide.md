# Mod 文件字段字典（mod-file-guide）

> 面向：不写代码的 mod 作者。**逐文件查字段**：能写什么、以什么形式写、区间、默认、不写会怎样。
> 配套：
> - **手把手流程**：`docs/mod-workflow.md`（从 0 到 500 角色的开发路径）
> - **数据写法参考**：`mods/test-mod/`（测试 fixture，不含真实数据、不是教程；它跟随引擎改，不反向约束引擎）
> - **角色字段分层**：`docs/character-schema.md` §11（L1 能写 / L2 罕见 / L3 别碰）
> - **数据层级**：低→高 = 插件默认层 → mod 定义层 → 角色模板 → 具体角色 → 存档（合并规则：同 key 覆盖 / 对象深合并 / **数组整表替换** / `= null` 删除）

## 怎么用

1. 新建 `mods/你的mod名/`，先写 `meta.toml`（id/name/version 必填）
2. 想查"某个字段能不能写、默认多少" → 翻本文件对应节
3. 写完跑 `npm run validate` 校验（0 error 即数据结构合法）
   结构错误（字段类型不对、数组写成了表等）会报 `文件 + 键路径 + 原因 + 建议` 并跳过该条目；
   其余条目继续加载。修完后重跑 `npm run validate`。

---

## 1. meta.toml —— 模组元信息（必写）

| 字段 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `id` | string | ✅ | — | 模组唯一 ID（文件名无关） |
| `name` | string | ✅ | — | 显示名 |
| `version` | string | ✅ | — | semver（1.0.0） |
| `title` | string | — | — | 标题界面文字 |
| `description` | string | — | — | 模组简介 |
| `player_character` | string | — | — | 玩家实体 ID（须在 roster.toml 定义） |
| `starting_location` | string | — | — | 新游戏起始地点 ID（须在 maps/places/ 存在） |
| `dependencies` | 数组 | — | — | 插件依赖 `{ plugin, version }`（semver 约束） |
| `[creation].steps` | 数组 | — | — | 角色创建流程（input/choose） |
| `[ui_text]` | 表 | — | — | 世界观文案覆盖（key → 文本，缺省回退引擎通用中文；key 表见 `docs/save-system.md`） |

不写会怎样：缺 id/name/version → 加载报错；其余缺 → 用默认行为。

## 2. bindings.toml —— 属性绑定（重命名映射）

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `[bindings.插件ID]` | 表 | 按需 | 启用声明了 `required_attributes` 的插件时必填（当前 combat-base / confinement-system 的 `hp`/`mp`）；`[bindings.trait-system]` 仅重命名或无 canonical `attr` 的语义角色才需要 |
| `通用名 = "属性名"` | string | 按需 | 插件要的 hp → 你的「气血」；trait 角色重命名如 `observation = "洞察力"`，或无 canonical 角色 `same_sex_orientation = "同性倾向"` |

不写会怎样：mod 未启用声明了 `required_attributes` 的插件 → 无影响；启用了但缺绑定 → 启动校验（`bootEngine` 的 `validateBindings`）报错并阻止进入游戏。
`[bindings.trait-system]` **默认不需要**：20 项通用个体值默认直连 canonical 属性（`家境/智力/…/羞耻心`），`trait.get` 直接读到值；只有重命名属性或使用无 canonical `attr` 的角色（如默认 `same_sex_orientation`）才写。未绑定且无 canonical `attr` 的角色 `trait.get` 返回 `null`（不报错，见 `docs/trait-system.md`）。
注意：只能映射**插件声明**的属性或 trait 语义角色；h-core 代码硬编码的属性名不能靠它改名。

## 3. theme.toml —— 主题变量（必写最小集 26 个）

| 字段 | 类型 | 说明 |
|------|------|------|
| `[colors]` primary/secondary/background/surface/text/text_secondary/border/success/danger/warning | string | 颜色（hex） |
| `[typography]` font_body/font_title/font_size_base | string | 字体/字号 |
| `[spacing]` radius_button/radius_panel/gap_small/gap_medium/gap_large | string | 圆角/间距 |

不写会怎样：缺变量 → UI 按引擎兜底值（建议写全）。模组可加自定义变量。

## 4. definitions/attributes.toml —— 属性定义（h-core 标准角色卡 + trait-system 20 项个体值已提供默认，这里只写差异）

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| 属性名（key） | — | ✅ | 中文加引号 `"体力"`；定义后角色数据才能写它 |
| `type` | string | ✅ | `number`（目前仅此一种） |
| `default` | number | — | 默认值；角色不写 → 用此值（读档缺字段自动补齐 + warning） |
| `category` | string | ✅ | 存储命名空间：`base`/`parameter`/`mark`/`ability`/`social`/`economy`/… |
| `display` | boolean | — | 属性面板显示 |
| `display_group` | string | — | 面板分组名 |
| `daily_reset` | boolean | — | 每天睡眠结算归零（parameter 快感/状态用） |
| `sex` | string | — | `female`/`male` 性别过滤 |
| `level_thresholds` | number[] | — | 10 级制阈值（parameter 快感用） |

**常用属性速查**（区间为逻辑钳制，非数据约束；默认/读取方完整表见 character-schema §2）：

| 属性 | 默认 | 区间（逻辑钳制） | 命名空间 |
|------|------|------------------|----------|
| 体力 / 气力 | 100 / 100 | 0 ~ 体力上限(2500) / 气力上限(2000) | base |
| 精力 | 100 | 0-100 | base |
| 疲劳度 | 0 | 0-160（realtime-settle 增长钳制） | base |
| 饥饿值 | 0 | 0-240 | base |
| 尿意 | 0 | 0-300 | base |
| 欲望值 / 射精欲 | 0 / 0 | 0 ~ 射精欲上限(1000) | base |
| 精液量 | 100 | 0 ~ 精液量上限(100) | base |
| 好感度 / 信赖度 | 30 / 0 | 0-100（结算钳制） | social |
| 情绪 / 理性 | 50 / 100 | 0-100 | base |
| 快感 10 部位（皮肤~心理） | 0 | 10 级制（level_thresholds 末值 100000） | parameter |
| 行为参数 15 种（润滑~优越） | 0 | 每日清零 | parameter |
| 刻印 7 种 | 0 | 0-5 级（abilities 存储） | mark → abilities |
| 感度/扩张/性技/技巧系 | 0 | 0-10 级 | ability |
| 精神 | 100 | 0-100（h-hypnosis 钳制） | base |
| 个体值 20 项（家境…观察力、坚定度/道德感/贞操观/羞耻心） | 50 | 0..100（通用 16）/ -100..100（H 4，负值=性质反转）；软约束 | social |

不写会怎样：不写本文件 = 全用插件默认（h-core 标准角色卡 + trait-system 20 项个体值）。角色数据写了未定义属性 → 加载 warning「裸字段」。

## 5. definitions/abilities.toml —— 能力定义（新增）

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| 能力名（key） | — | ✅ | 角色数据 `abilities = { "吐纳术" = 3 }` 前必须定义 |
| `name` / `description` | string | — | 显示名/说明 |
| `type` | string | — | `active`（主动）/ `passive`（被动） |
| `category` | string | — | **主动技能**的系别（八系：拳法/掌法/指腿/刀剑/奇兵/暗毒/气功/异术）——伤害公式读它 |
| `passive_kind` | string | — | **被动技能**的类别（四类：内功/护体/轻功/异术）——角色面板四栏与按类别查询读它 |
| `max_level` | number | — | 0 = 无等级能力；>0 = 升级能力（存 {level, xp}） |
| `tags` | string[] | — | 自由标签（**横切分类**，如 combat_active/sword；系别与被动类别不走标签） |
| `cost` | number | — | 主动技能内力消耗；**不写则按秘籍品级表自动匹配**（三流 170 … 绝世 8500） |
| `xp_curve` / `xp_per_level` | string/number | — | 升级曲线（linear/exponential/custom/geometric） |
| `[[unlocks]]` | 数组 | — | 技能树 `{ at_level, ability?, talent? }`（引用的能力/天赋须已定义） |
| `time_cost` / `condition` | — | — | active 能力使用耗时/使用条件 |

## 6. definitions/talents.toml —— 天赋定义（新增）

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | string | ✅ | 天赋名（key 即 id） |
| `max` | number | — | 1 = 有/无型；n = 等级型 |
| `description` / `tags` | — | — | 说明/自由标签 |

角色数据写未定义天赋 → **加载报错**（error，阻止加载）。

## 7. definitions/relationship.toml —— 关系定义（relationship-system v1）

可选。覆盖/扩展通用插件默认定义（默认层：`src/plugins/relationship-system/data/default/relationship.toml`）。默认已有四轴 `affection/desire/grudge/favor`、情爱显式角色 `spouse/lover/paramour/fwb`、共享指标、合意行为、约定类型与作者预设。按对象深合并（`= null` 删除）。完整语义见 [relationship-system.md](relationship-system.md)。

| 段 | 说明 |
|----|------|
| `[axes.<id>]` | 关系轴（`name/kind: gauge\|ledger/min/max/default`）；核心四轴必须存在且 kind 不可改（gauge 0-100 / favor ledger） |
| `[roles.<id>]` | 显式关系角色（`name/category?/address?`）；A 认定 B 是自己的某角色 |
| `[metrics.<id>]` | 共享成对指标（`name/kind: count\|amount`） |
| `[acts.<id>]` | 明示持续合意行为词汇（`name`） |
| `[agreement_types.<id>]` | 共享约定类型（`name`）；`terms` 由创建方/领域规则解释 |
| `[presets.<id>]` | 作者层预设（`axes`/`roles`/`description`），只用于初始关系数据展开 |

**初始关系数据**不写在角色卡里，放在 `mods/<模组>/relationships/`：`stances/<角色ID>.toml`（该角色对别人的有向立场：轴数值/显式角色/明示合意）与 `shared.toml`（成对指标/约定/`mutual` 简写）。格式、预设与 AI 提示词模板见 [relationship-authoring.md](relationship-authoring.md)。

## 7.1 definitions/stake.toml —— 关系 stake 语义（stake-system）

可选。覆盖默认 stake 语义（默认层：`src/plugins/stake-system/data/default/stake.toml`）；不写则用默认（轴 `affection`/`desire`，阈值 40/40，角色 `spouse/lover/paramour/fwb`）。按对象深合并，只写差分即可。公式见 `docs/stake-system.md`。

| 段/字段 | 类型 | 必填 | 默认 | 说明 |
|---------|------|------|------|------|
| `[values].affection` | string | ✅ | `"affection"` | 作为好感读取的关系轴 ID |
| `[values].desire` | string | ✅ | `"desire"` | 作为情欲读取的关系轴 ID |
| `[thresholds].affection` | number | ✅ | `40` | 好感阈值（0-100）；参与浪漫/性推导 |
| `[thresholds].desire` | number | ✅ | `40` | 情欲阈值（0-100）；达到后产生性 stake |
| `[roles.<角色ID>]` | 表 | — | — | 显式关系角色语义；角色 ID 应与 `definitions/relationship.toml` 的 `[roles]` 一致 |
| `partner` | boolean | — | `false` | 命中 → `partner=100`，并把 `romantic` 下限抬到 `thresholds.affection` |
| `exclusive` | boolean | — | `false` | 命中 → `exclusiveExpectation=100` |
| `romantic` | boolean | — | `false` | 命中 → `romantic` 下限为 `thresholds.affection` |
| `sexual` | boolean | — | `false` | 命中 → `sexual` 下限为 `thresholds.desire` |

规则表只允许 `partner`/`exclusive`/`romantic`/`sexual` 四个布尔键；`roles` 或规则条目不是表、出现未知键、值非布尔 → 加载报错。

```toml
# mods/<模组>/definitions/stake.toml（示例：调低阈值，并给已定义角色「master」加浪漫语义）
[thresholds]
affection = 30
desire = 30

[roles.master]
romantic = true
```

## 7.2 definitions/trait.toml —— 语义角色与取值范围（trait-system）

可选。覆盖/增补通用插件默认的语义角色（默认层：`src/plugins/trait-system/data/default/trait.toml`）；不写则用全部 21 个默认角色（20 个体值 + `same_sex_orientation`）。`trait-system` 默认层同时提供 20 项通用个体值属性（`src/plugins/trait-system/data/default/attributes.toml`），**mod 默认继承、无需重定义，也无需写绑定**。语义角色本身不存数据，`trait.get` 实时读取角色属性有效值（缺失返回 `null`）。

| 段/字段 | 类型 | 必填 | 说明 |
|---------|------|------|------|
| `[roles.<角色id>]` | 表 | — | 语义角色定义；`{ min = 0, max = 100, attr = "观察力" }` 内联写法等价 |
| `min` / `max` | number | ✅ | 有限数字且 `min <= max`；读值钳制到此范围 |
| `attr` | string | — | canonical 属性名（可选；trim 后须非空字符串）；默认直连该角色属性有效值，**无需绑定**。只允许 `min`/`max`/`attr` 三字段；未知字段或非法 `attr` 加载报错 |

`attr` 是 canonical 属性名（如 `attr = "观察力"`）；mod 若改了属性名（如「洞察力」），优先用 `[bindings.trait-system] observation = "洞察力"`（显式绑定优先于 canonical），也可覆盖角色定义改 `attr`。**默认角色 id 与 `attr`**：

| role id | `attr` | 范围 |
|---------|--------|------|
| `family_background` | 家境 | 0..100 |
| `intelligence` | 智力 | 0..100 |
| `charm` | 魅力 | 0..100 |
| `aesthetics` | 审美 | 0..100 |
| `curiosity` | 好奇心 | 0..100 |
| `playfulness` | 玩乐心 | 0..100 |
| `perversion` | 倒错度 | 0..100 |
| `self_destruction` | 自毁倾向 | 0..100 |
| `self_confidence` | 自信心 | 0..100 |
| `self_esteem` | 自尊心 | 0..100 |
| `flexibility` | 变通程度 | 0..100 |
| `self_control` | 自制力 | 0..100 |
| `courage` | 勇气 | 0..100 |
| `justice` | 正义心 | 0..100 |
| `activity` | 好动程度 | 0..100 |
| `observation` | 观察力 | 0..100 |
| `resolve` | 坚定度 | -100..100 |
| `morality` | 道德感 | -100..100 |
| `chastity` | 贞操观 | -100..100 |
| `shame` | 羞耻心 | -100..100 |
| `same_sex_orientation` | —（无默认属性） | 0..100 |

`same_sex_orientation` 无默认属性：mod 可定义属性并写 `[bindings.trait-system] same_sex_orientation = "同性倾向"`，或在此给它补 `attr`；未接入时 `trait.get` 返回 `null`。绑定是可选的——20 项个体值角色直连 canonical 属性，自定义角色写了 `attr` 也无需绑定。完整角色语义、API、优先级与绑定规则见 `docs/trait-system.md`；字段说明见 `docs/individual-value-system.md`。

## 8. definitions/status-effects.toml —— 状态效果定义（新增）

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` / `description` | string | — | 显示名/说明 |
| `category` | string | — | `debuff`/`buff`/`neutral` |
| `duration` | number | ✅ | 持续分钟数；-1 = 永久 |
| `tick_interval` | number | — | 每 N 分钟触发 tick_effects；0 = 不触发 |
| `stackable` / `max_stack` | boolean/number | — | 叠加规则（重新施加 = 刷新时长 + 叠加，上限 max_stack） |
| `tick_effects` / `on_apply_effects` / `on_remove_effects` | 数组 | — | 效果列表（数值类 tick 效果自动 × 层数） |

## 9. definitions/equipment.toml / items.toml / body-parts.toml

**equipment.toml**（槽位）：h-core 已提供 9 槽，一般不写。自定义槽位：`[[slots]]` `{ id, name, category, removable, auto_off }`。
**body-parts.toml**（部位目录，可选）：h-core 已提供默认表，按 `[parts.<key>]` 覆盖/新增。字段见 `src/plugins/h-core/data/default/body-parts.toml`；常用：
`name`（规范显示名）、`surface_id`（body_semen 数字键，唯一）、`feel_id`（快感编号，唯一）、
`insert = { 插入键 = 插入位 }`、`max_volume`、`shower_keep_rate`、`absorb`。
**items.toml**（物品）：h-core 不含物品，mod 内容需自写。字段：

| 字段 | 说明 |
|------|------|
| `id` / `name` / `description` | 标识/显示/说明 |
| `type` | consumable/weapon/armor/clothing/material/… |
| `stackable` | 可堆叠 |
| `use` | self（使用）/ equip（装备）/ h_drug… |
| `effects` | 使用效果（同 effect 系统） |
| `attack_bonus` / `defense_bonus` | 装备加成 |

## 10. templates/character/*.toml —— 角色模板（第③层，可复用初始卡）

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | string | ✅ | 模板 ID（roster 的 template 引用它） |
| `name` | string | — | 显示名 |
| `extends` | string | — | 父模板 ID（最多一层；循环继承检测报错） |
| 其余实体字段 | — | — | 同 roster 条目（base/abilities/talents/equipment/behavior…） |

**差分规则**（文件头注释已写）：子模板只写与父模板的差异；对象深合并；**数组整表替换**；`= null` 删除。
模板相对属性默认值也是差分：没写的属性自动用 attributes.toml 的 default。

## 11. characters/roster.toml —— 具体角色（第④层，批量清单）

每个 `[[roster]]` 条目一个角色：

| 字段 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `id` / `name` | string | ✅ | — | 角色 ID（同类型内唯一）/ 显示名 |
| `template` | string | — | 无模板 | 继承的模板 ID |
| `base` | 内联表 | — | 属性默认 | 基础属性（键 = attributes.toml 定义） |
| `abilities` | 内联表 | — | 能力默认 0 | 简写数字=等级（展开为 {level,xp}） |
| `talents` | 内联表 | — | 0 | 天赋（未定义 → 报错） |
| `experience` | 内联表 | — | — | erArk 数值 id 直通（键名禁改） |
| `status_effects` | 数组 | — | — | 初始状态 `{ id, remaining_duration, stack }` |
| `inventory` | 数组 | — | — | `[{ itemId = "回气丹", count = 3 }]`（对象写法 `{ 物品ID = 数量 }` 加载时自动转换） |
| `equipment` | 内联表 | — | — | `{ 槽位 = 物品ID }` |
| `assets` | 内联表 | — | — | `{ portrait = "路径" }`（立绘，文件不存在不报错） |
| `behavior` | 内联表 | — | — | `{ activity = 0-1, home_locations = { 地点ID = 权重 } }` |
| `current_location` | string | — | — | 初始位置（运行时引擎接管） |
| `dead` | boolean | — | 存活 | 死亡标记 |
| `pregnancy` | 内联表 | — | — | 孕妇初始设定（h-pregnancy 尊重初值） |
| `first_times` | 内联表 | — | — | `{ virgin_V = true }` 非处女设定 |
| `spawn_condition` | string | — | — | 条件满足才创建该角色 |

**分层**：上表全为 **L1**（角色层直接写）。**L2** 罕见（params/sp_flag，写了 warning）。**L3** 别写（h_state/body_items/first_records/dirty/hypnosis/action_info/achievement/equipment_off/equipment_visible/equipment_blood——引擎独占，写了无效）。
**差分**：相对 template 只写差异；不写 template 则全部自己写。

## 12. characters/named/{角色ID}/ —— 重要角色文件夹

- `base.toml`：与 roster 条目同构（同字段表）；**named 覆盖同名 roster 条目**（升级路径）
- `narrative/`：角色专属叙事文本（blocks/phrases，见 `docs/narrative-system.md`）
- `conversations/*.toml`：交互式对话树（见下）
- `behavior.toml` / `assets/`：可选

## 13. conversations/*.toml —— 对话树

> 反应式口上/叙事文本已统一为 narrative 事件：见 `docs/narrative-system.md`。

**conversations/*.toml**（对话树）：

| 字段 | 必填 | 说明 |
|------|------|------|
| `id` | ✅ | 对话树 ID（全局唯一） |
| `condition` | — | 自动选择该对话的条件 |
| `[[nodes]].id` | ✅ | 节点 ID（choices.next 引用） |
| `lines` | ✅ | 文本数组 |
| `choices` | — | `{ text, next, condition? }` |
| `effects` | — | 到达节点执行的效果 |
| `next` | — | 无 choices 时的自动跳转 |

无 choices 且无 next = 终端节点（对话结束）。完整格式见 docs/dialogue-format.md。

## 14. characters/npc.toml —— 路人生成规则

文件结构是 `[[spawns]]` 数组，每个元素：

| 字段 | 必填 | 说明 |
|------|------|------|
| `template` | ✅ | 模板 ID（templates/character/） |
| `at_locations` | ✅ | 生成地点（首次进入时生成） |
| `count` | ✅ | `{ min, max }` 随机数量（或整数） |
| `names` | — | 随机姓名池（与 `name_generator` 二选一） |
| `name_generator` | — | 生成姓名的 JS 脚本（当前未实装，优先用 `names`） |
| `overrides` | — | 覆盖模板的具体值 |

生成后角色存存档（存档权威，模板改动不影响已生成角色）。

## 15. maps/places/*.toml + maps/regions/*.toml —— 地点与区域

### 地点 `[[places]]`（地图系统）

| 字段 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `id` | string | ✅ | — | 全局唯一节点 ID（place/region 共用；重复即 error） |
| `name` | string | ✅ | — | 显示名 |
| `type` | string | ✅ | — | 非空地点类型（town/room/building…，UI/内容分类用） |
| `tags` | string[] | — | `[]` | 功能标签（条件 `location.tags.xx` / 导航 `origin.tags.xx`、`destination.tags.xx`） |
| `parent` | string | — | — | 父节点 ID，可为 place 或 region（省略 = 顶级）；**只表达包含，不产生通行** |
| `access_condition` | string | — | — | 进入该地点的通行条件（作用于所有入边；字段限 `traveler.*` / `origin.*` / `destination.*` / `game.time.*` / `player.*`） |

```toml
# mods/<模组>/maps/places/town.toml
[[places]]
id = "town_square"
name = "城镇广场"
type = "town"
tags = ["public"]
parent = "town_area"
```

### 区域 `[[regions]]`（地图系统）

| 字段 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `id` | string | ✅ | — | 全局唯一节点 ID（与 place 共用命名空间） |
| `name` | string | ✅ | — | 显示名 |
| `default_entry` | string | ✅ | — | 默认入口 place ID；必须存在且通过 `parent` 链归属该区域 |
| `type` | string | — | — | 可选非空类型名（sect/district…） |
| `tags` | string[] | — | `[]` | 功能标签 |
| `parent` | string | — | — | 父节点 ID，可为 place 或 region（省略 = 顶级） |

区域不能成为 `current_location`，不能作为边端点；目标是区域时导航解析到 `default_entry`。不可达/孤立 place 仅产生 warning；无有效 `default_entry` 是 error。

## 16. maps/edges/*.toml + maps/layout/*.toml + definitions/move.toml —— 通道、布局与移动配置

### 通道 `[[edges]]`（地图系统）

| 字段 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `id` | string | ✅ | — | 全局唯一稳定边 ID（双向边按展开后 ID 判重） |
| `from` / `to` | string | ✅ | — | 起点/终点 place ID（必须是有效 place，不能是 region） |
| `time_cost` | integer | — | `move.edge_default_time_cost`（默认 10） | 非负整数分钟 |
| `bidirectional` | boolean | — | `false` | `true` 展开为 `<id>:forward`（from→to）与 `<id>:reverse`（to→from） |
| `condition` | string | — | — | 按旅行者求值的通行条件；不满足时该边不可通行 |
| `blocked_message` | string | — | — | 失败提示文本；投影为 `EdgeDef.blockedMessage`，规划失败时进入对应 obstacle 的 `message` |

```toml
# mods/<模组>/maps/edges/town.toml
[[edges]]
id = "town_square_tavern"
from = "town_square"
to = "tavern"
time_cost = 5
bidirectional = true
condition = "origin.tags.public == true"
blocked_message = "守卫封路"
```

### 视觉布局 `[layout]`（`maps/layout/*.toml`）

布局只做视觉引用，不参与寻路；布局 ID = 文件名去掉 `.toml`（不同子目录同名即 error）。

| 段/字段 | 类型 | 必填 | 说明 |
|---------|------|------|------|
| `[layout].zoom_levels` | integer | ✅ | 正整数最大缩放层级 |
| `[layout].background` | string | — | 非空素材路径 |
| `[[layout.nodes]].place` | string | ✅ | 有效 place ID（不能是 region） |
| `[[layout.nodes]].x` / `y` / `w` / `h` | number | ✅ | 有限数字（坐标/尺寸） |
| `[[layout.nodes]].zoom` | `[min, max]` | — | 有限数字，`1 <= min <= max <= zoom_levels` |
| `[[layout.links]].edge` | string | ✅ | 已存在边 ID（双向边用 `:forward` / `:reverse`） |
| `[[layout.links]].points` | `{x,y}[]` | ✅ | 至少 2 个点，每点仅 `x` / `y` 有限数字 |
| `[[layout.links]].zoom` | `[min, max]` | — | 同上 |

### 移动配置 `[move]`（`definitions/move.toml`）

| 字段 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `edge_default_time_cost` | integer | — | `10` | 边省略 `time_cost` 时的默认分钟；必须 ≥ 0 整数；未知字段报 error |

> 旧路径 `maps/locations/*.toml`、`maps/graph/*.toml`、`maps/layout/*.json` 与 `move.toml` 的 `parent_time_cost` / `child_time_cost` 字段已移除，加载报 error 并提示迁移（完整字段/校验见 `docs/map-system.md`）。

## 17. quests/main|side/*.toml —— 任务

| 字段 | 必填 | 说明 |
|------|------|------|
| `id` / `title` / `description` / `type` | ✅ | type = main/side（仅分类标签） |
| `prerequisites` | — | 前置任务 ID |
| `auto_start_condition` | — | 条件满足自动开始 |
| `[[steps]]` | ✅ | 见下 |

步骤类型（9 种，与 docs/quest-system.md 一致）：`dialogue`（character/conversation 引用须存在）/ `combat`（enemies/on_win/on_lose）/ `objective`（objective 子格式，事件驱动）/ `reward`（effects）/ `spawn`（template/at_location/count）/ `condition`（condition + next/else）/ `goto`（target）/ `scene`（scene_id 嵌套子场景）/ `script`（沙箱 JS 瞬间逻辑 + next/else）。
objective 子格式：`{ type = reach_location|kill_count|collect_items|talk_to, target, count?, item? }`。

## 18. 其他（简表）

| 文件 | 用途 | 参考 |
|------|------|------|
| `definitions/h-config.toml` | H 公式系数（改 hunger/体位表/判定修正） | docs/h-core.md |
| `definitions/evaluation.toml` | 评价维度规则（facets/traits/context/agency/modifiers 覆盖） | docs/evaluation-system.md |
| `definitions/response.toml` | 响应状态规则 `[state]`（pain/comfort/arousal/acceptance；无 families） | docs/response-system.md |
| `definitions/interaction.toml` | 交互规则包 schema v3（`schema_version = 3`；覆盖/新增 `rule_packs`，pack/action 深合并） | docs/interaction-framework.md |
| `definitions/calendar.toml` | 日历显示 | — |
| `definitions/instructions/*.toml` | 指令定义（mod 自定义玩法指令；复刻 erArk 指令另见复刻 SOP） | docs/instruction-replication/migration-workflow.md |
| `definitions/sets.toml` | 套装 | docs/set-system.md |
| `definitions/narrative/narrative-events.toml` | 叙事事件声明（id/owner/roles/params） | docs/narrative-system.md |
| `definitions/narrative/blocks/**` | 叙事块（文本内容，按事件组织） | docs/narrative-system.md |
| `definitions/narrative/phrases/**` | 短语变量（可复用文本片断） | docs/narrative-system.md |
| `definitions/narrative/styles.toml` | 叙事命名样式——写法/可选字段/覆盖规则见 docs/mod-author-guide.md「命名样式（styles）」节；同名键整体覆盖 narrative-system 提供的插件默认基座 | docs/narrative-system.md |
| `definitions/bondage/types.toml` | 紧缚类型（⚠️ **整表替换**：写了须完整复制 `src/plugins/h-core/data/default/bondage/types.toml` 的 15 种再改） | docs/bondage-system.md |
| `definitions/manuals.toml` / `definitions/manuals/*.toml` | 秘籍定义（层表/成长/层奖励/门槛/经验） | docs/manual-system.md |
| `definitions/manual-tiers.toml` | 秘籍品级表（经验 base / 系数成长 roll 区间 / 武常） | docs/manual-system.md §7.2 |
| `definitions/manual-config.toml` | 秘籍系统配置（经验池/内功位/悟性 属性名与数值系数） | docs/manual-system.md §7.4 |
| `migrations/*.toml` | 存档版本迁移 | docs/save-system.md |
| `theme.css` | 自定义样式 | — |
| `scripts/` | mod 专属 JS（沙箱） | `docs/plugin-author-guide.md`（沙箱） |

> **未实现**：`definitions/factions.toml`（势力定义）在模组目录结构中出现，但引擎尚无加载器——写了不会被加载，等实现后再写。

---

## 附录：常见错误速查

| 症状 | 原因 | 修法 |
|------|------|------|
| 加载 warning「未定义的属性 X」 | 角色数据写了 attributes.toml 未定义的键（裸字段） | 先定义，或删除该键 |
| 加载 error「使用了未定义的天赋」 | talents 未定义 | 在 talents.toml 定义 |
| warning「引擎独占字段」 | 写了 h_state/body_items 等 L3 字段 | 删除 |
| warning「params 行为参数」 | 写了 params（daily_reset 仅首日意义） | 删除或改默认值 |
| 加载 error「边端点 / 布局引用非法」 | 边 `from`/`to` 指向 region 或不存在；布局 `place`/`edge` 引用不存在 | 改用 maps/places/ 中的 place ID 或 maps/edges/ 的边 ID（双向边用展开 ID） |
| warning「地点孤立」 | place 没有任何入边/出边（parent 不算通行） | 在 maps/edges/ 添加连接该地点的显式边 |
| 加载 error「旧地图路径/旧 move 字段」 | 仍使用已移除路径或旧字段 | 按诊断迁移到 maps/places、maps/regions、maps/edges、maps/layout TOML 与新 `move.toml` |
| validate 报 id 冲突/引用不存在 | 复制了别人的数据但没改 id | 按报错文件与 TOML 键路径/条目索引逐个改唯一 id 或删除冲突条目 |
