# 天赋系统 — talent-system

> 天赋的定义、效果声明、自动习得、mod override 全链路。

> **约定（设计理念）**：天赋默认 `max = 1`（存在性）。需要等级的放技术（ability），
> 天赋进阶用 `replace`：失去旧天赋、获得更强天赋。天赋只放独特的、塑造人设的、有专属加成的东西，
> 不放通用机制（详见 `docs/developer-handbook.md`「设计理念」）。

---

## 一、定义格式

```toml
# mods/武侠/definitions/talents.toml

[talents]

[talents."剑骨"]
name = "剑骨"
description = "天生适合练剑，剑法伤害+5%"
max = 1                      # 约定：天赋无等级（引擎兼容旧等级值）
tags = ["combat"]            # 可选：分类标签

# 数值效果（modifier）
[[talents."剑骨".modifiers]]
formula = "combat_damage"    # 影响的公式点
when_tag = "sword"           # 过滤条件：当技能标签含 "sword"
multiply = 0.05              # 数值效果（5%）

# 自动习得条件
[talents."初出茅庐"]
name = "初出茅庐"
max = 1
gain = { condition = "player.技巧 >= 10" }

# 替换类天赋（升级）
[talents."剑术大师"]
name = "剑术大师"
max = 1
gain = { condition = "player.talents.剑术精通 >= 1", replace = "剑术精通" }
# 满足条件时，剑术精通升级为剑术大师（移除剑术精通）
```

## 二、modifier（数值效果）

天赋通过 `modifiers` 影响已有的公式点。当前支持的公式点：

| formula | 作用 | 查询模式 | 调用位置 |
|---------|------|---------|---------|
| `judge` | 实行值判定（所有 H 指令） | `sumTalentModifiers(char, 'judge', {type})` | h-core/judge.ts |
| `combat_damage` | 战斗伤害（整体倍率，可按技能过滤） | `multiplyTalentModifiers(char, 'combat_damage', {tag, ability})` | 武侠 mod 的 combat-wuxia |
| `combat_channel` | **战斗公式中间量通道**（+ `channel` 字段，13 个可选值见 `docs/combat-system.md` 通道表） | 武侠规则集编译期按 `when_*` 过滤 | 武侠 mod 的 combat-wuxia |
| `combat_hit` / `combat_dodge` / `combat_crit` / `combat_crit_mul` / `combat_defense` / `combat_in` | 战斗统计键（命中点/闪避点/暴击点/暴击倍率/防御倍率/减伤） | 武侠规则集编译期 | 武侠 mod 的 combat-wuxia |
| `favorability` | 好感度变化 | `multiplyTalentModifiers(char, 'favorability', {})` | h-core/favorability.ts |
| `trust` | 信赖度变化 | `multiplyTalentModifiers(char, 'trust', {})` | h-core/trust.ts |

**战斗通道天赋写法**（`channel` 必填，须是战斗插件已注册的通道；未注册 → 加载期 error）：

```toml
[[talents."剑骨".modifiers]]
formula = "combat_channel"
channel = "风格系数"      # 中间量名（见 docs/combat-system.md 通道表）
when_tag = "刀剑"          # 可选过滤（when_tag/when_type/when_ability 同 combat_damage）
multiply = 0.10            # 每级 ×0.1（percent）；plus = 平加值
```

`combat_damage` 与 `combat_channel` 的区别：前者乘"整体伤害"（可理解为 e2 步骤的总加成），
后者只作用于**指定的那个中间量**（如风格系数、武功威力、防御、命中率）。

**modifier 过滤字段**（全部可选，不写则匹配所有）：

| 字段 | 说明 | 例子 |
|------|------|------|
| `when_tag` | 按能力标签匹配（abilities 的 tags） | `"sword"`, `"anal"` |
| `when_type` | 按指令 type 匹配（战斗公式不使用） | `"anal"`, `"kiss"` |
| `when_ability` | 按具体能力 ID 匹配 | `"降龙十八掌"` |
| `condition` | 额外条件表达式 | `"game.time.hour >= 22"` |
| `channel` | **仅 `combat_channel`**：战斗公式中间量通道名 | `"风格系数"`, `"防御"` |

**效果字段**（二选一或都用）：

| 字段 | 含义 | 例子 |
|------|------|------|
| `plus` | 每级加法值 | `plus = 10` → Lv3 时 +30 |
| `multiply` | 每级乘法系数 | `multiply = 0.05` → Lv3 时 +15% |

> ⚠️ **`plus` 的单位按 formula 分档、并不统一**（`combat_channel` 是平加原值、`combat_damage` 是百分数、
> `combat_crit` 是点数、`combat_crit_mul` 是比例）——写战斗天赋前**必查**
> `docs/combat-system.md`「伤害数值链」节的「天赋 modifiers 的单位」表，别照抄别的 formula 的数字。

### 战斗天赋的两种写法

1. `modifiers`：改已有公式点（`combat_damage` / `combat_channel` / `combat_crit` / `combat_in` …）。
2. `battle_effects`：直接引用战斗效果库的条目：

```toml
battle_effects = [
  { effect = "护体", value = { percent = 0.3 } },
  { effect = "属性增益", attr = "力道", value = { percent = 0.2 } },
]
```

由 combat-wuxia 在战斗开始时编译进效果区；引用契约（参数白名单、`when_*` 过滤）见
`docs/combat-system.md`。注意：天赋编译的战斗效果**整场常驻**（duration 强制 `battle`），
需要“一次性 / 有限回合”的用条目的 `uses` 或结算机制表达。

## 三、自动习得（gain）

> ⚠️ 2026-08-16 迁移：天赋自动获得逻辑已迁移至 **gain-rule-system 插件**（`docs/gain-rule-system.md`）。
> `talents.toml` 内嵌 `gain` 字段保留为语法糖，加载期编译为规则；统一调度点 =
> `game:execution_end` 事件（指令后查 player+selected）+ npc-ai 结算（每 NPC）+ 睡觉全量。
> core 的 `checkTalentGain` 已移除（原调用点 command-executor/sleep-system 已改接插件 API）。

每次指令执行后（`game:execution_end`），引擎检查玩家角色是否满足未拥有的天赋的 `gain.condition`。

```toml
[talents."初出茅庐"]
name = "初出茅庐"
max = 1
gain = { condition = "player.技巧 >= 10" }
```

- 条件满足 → 自动获得该天赋（获得后在日志中显示）
- 已有 → 不再检查
- 条件不满足 → 下次指令执行后再检查

**替换类天赋**（`replace` 字段）：

```toml
[talents."剑术大师"]
max = 5
gain = { condition = "player.talents.剑术精通 >= 5", replace = "剑术精通" }
```

满足条件时，移除 `剑术精通` 并赋予 `剑术大师`。用于天赋升级链。

## 四、天赋的 patch 与 override

天赋遵循三层优先级规则（详见 `docs/mod-override.md`）：

| 层 | 来源 | 说明 |
|---|------|------|
| 1 | 通用插件 `data/default/talents.toml` | 提供默认天赋定义 |
| 2 | Mod 专属插件 `data/talents.toml` | 覆盖或增加天赋 |
| 3 | Mod `definitions/talents.toml` | 最终定义 |

同层同名 ID → 加载时报错。跨层同名 → 高覆盖低。

定义类型 `talent` 的 schema/loader/校验归 `ability-progression` 插件（`src/plugins/ability-progression/`）；core 只提供 `definition-registry` 与加载阶段。

**新增天赋**：直接在 `definitions/talents.toml` 加新的 `[talents."新ID"]` 即可。

**删除插件默认天赋**：在 `definitions/talents.toml` 中写 `"插件天赋ID" = null`。

**修改插件默认天赋的某字段**：在 `definitions/talents.toml` 中写同名 ID，只写要改的字段（深合并）。

## 五、条件引用

天赋是存在性标记，可在条件和口上中引用：

```toml
# 指令 condition
condition = "player.talents.剑骨 >= 1"

# 口上 condition
condition = "premise(HAVE_TALENT_剑骨)"

# 口上 condition 直接引用（如果注册了路径）
condition = "player.talents.剑骨 == 1"
```

## 六、与 attributes.toml 的关系

天赋不需要在 `attributes.toml` 中注册。它直接存在 `char.talents` 命名空间中。
`attributes.toml` 用于属性和参数（体力、好感度、欲情等），天赋是独立的。

## 七、完整示例

```toml
[talents]

[talents."降龙精通"]
name = "降龙精通"
description = "降龙十八掌伤害+10%/级"
max = 5
gain = { condition = "player.abilities.降龙十八掌 >= 3" }
[[talents."降龙精通".modifiers]]
formula = "combat_damage"
when_ability = "降龙十八掌"
multiply = 0.10

[talents."魅惑体质"]
name = "魅惑体质"
description = "所有指令实行值+5/级"
max = 3
[[talents."魅惑体质".modifiers]]
formula = "judge"
plus = 5
```

## 八、手动获得 / 失去天赋

- **手动获得**：`grant_talent` effect（gain-rule-system 注册）——可在指令/任务 effects 中直接使用；
  手动候选 UI 走 `gain-rule-system.queryManualCandidates/confirmManual`（UI 待设计）
- **失去**：`remove_talent` effect；条件驱动失去（精液膨腹等可失去素质）用规则的
  `lose_condition + lose_effects`（见 `docs/gain-rule-system.md` §2.2）
- 原 `gainTalentManual`（core talent-utils）已随迁移移除
