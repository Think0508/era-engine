# 战斗系统（combat-base + combat-wuxia）

> 2026-08-31 合同 v1.0 落地重写：战斗本地管线（相位结算 + 效果区 + 隔离回写）。
> 2026-09-11 修订（合同 v1.1）：公式修订 + **公式中间量通道**（效果与天赋可给公式的某一步加值）+
> 补齐 `action_pre` + 修正五个相位的统计被静默丢弃（当版命中不截断；后于 2026-12-26 改为 K=90 + 5–95 夹值）。
> 2026-09-11 v1.2：**毒伤害** + 「挂状态」类别 + 第 9 个通道「毒伤害」。
> 2026-09-12 **v4.0**：**战斗效果 = 库定义 + 技能引用**（参数白名单覆盖）·
> 数值三形态 + 每层乘性 `growth` · `delivery`/`settle`/`apply_at` 三相位字段 · **施加器**机制 ·
> 新增 3 个通道（准头 / 力道项 / 灵敏项）· 毒合并为单条层数模型 · 火毒寒毒冰火相消 ·
> 删除 `apply_status`/`apply_effect`/`mode`/`k`/`merge_group` 与隐式 `×层数` 缩放（不留兼容分支）。
> 2026-12-26 修订：**防御**改百分比边际递减减伤（`D = 根骨×1 + 定力×1`，减伤率 `min(75%, D/(D+500))`）·
> **命中** K=90 + 5–95 夹值 + 准头改 `轻功系数×1 + 灵敏×1` · **先攻连动**改连续期望余数模型 ·
> **阴阳适性**接入标准伤害（倍率 `1 + 招式适性×当前内功对应适性/10000`；玩家按 `equipped_abilities`，
> NPC 按品级 → `max(阴,阳)` → 代码顺序自动选内功）。
>
> 唯一权威公式实现：`mods/武侠/plugins/combat-wuxia/formula.ts`；通道机制：`src/plugins/combat-base/formula-channels.ts`；
> **效果条目解析：`src/plugins/combat-base/effect-entry.ts`**（字段语义以此文件为准）；
> **运行时实例：`src/plugins/combat-base/effect-instance.ts`**（`ZoneEffect` / `SkillEffectEntry` 与 `instantiate` 工厂）。

## 做什么

回合制战斗骨架 + 武侠公式层。combat-base 提供**战斗本地管线**：战斗孤立场景（hp/mp 快照隔离、
结束回写）、回合循环（每轮重排行动序 + 先攻期望连动）、18 相位攻击管线、效果区、公式中间量通道、反击/递归防护、
死亡/复活、permanent 吸收回写；武侠 mod 的 combat-wuxia 插件 extends combat-base，覆盖武侠公式钩子、注册通道与施加器、
编译被动/天赋（只在加载武侠 mod 时启用）。

发出标准事件 `combat:request` → `combat:start` → `combat:turn`（每行动）→ `combat:end`。

## 战斗效果条目（v4.0）

**一个效果 = 库定义（`definitions/battle-effects.toml`）+ 技能引用（`abilities[].battle_effects`）。**

### 先分清两个东西（本节的术语基准）

| 叫法 | 是什么 | 住在哪 | 生命周期 |
|---|---|---|---|
| **战斗效果条目**（技能词条） | 技能上挂的"这一招会干什么"：`{ effect = "流血", chance = 0.3 }` | 静态数据：`abilities[].battle_effects` → 库里 `[effects.X]` | 每个相位现造现弃（id = `技能名#效果名`），**从不进入效果区** |
| **战斗状态**（BUFF / DEBUFF） | 真正挂在人身上、会显示在效果区里的东西 | 运行时：`combatant.zone`（`getCombatState().combatants[x].effects`） | 驻留，带 `stack` / `remainingTurns`，id = **库条目名本身** |

判据就是库条目的 `delivery`：**`instant` = 技能词条**（就地执行）、**`zone` = 战斗状态**（挂到身上）。
技能 A 一下让对手出现【流血】，前者是词条、后者是状态——是两个对象。

运行时对应两个类型（`effect-instance.ts`）：**战斗状态** = `ZoneEffect`（带
`duration/remainingTurns/stack/usesLeft/displayName/origin`），**技能词条** = `SkillEffectEntry`
（带 `chance/resolved`，现造现弃）。二者共享 `EffectParams`，由 `instantiate(entry, overrides)`
从库条目 + 引用参数生成，禁止再手写字段映射。`getCombatState().effects[]` 仍是 `ZoneEffect`
的快照投影（字段名不变）。

效果区里的状态按 **`origin`（来源）** 分三类，`getCombatState` 会一并返回，UI 据此分组即可（不必解析 id 字符串）：

| `origin` | `originId` | 谁弄进来的 | 例子 |
|---|---|---|---|
| `skill` | 技能名 | 技能词条挂上去的（被技能 A 出来的 BUFF/DEBUFF） | 命中后挂上的【流血】 |
| `passive` | 被动技名 | 被动技在战斗开始时常驻编译（id = `passive:能力#条目`） | 内功心法引用的【回血】（整场） |
| `talent` | 天赋名 | 战斗天赋同上（id = `talent:天赋#条目`） | 天赋给的常驻减伤 |
| `system` | — | 插件 API / mod 脚本直接挂 | `mountEffect` 调用 |

> 同一个库条目被谁引用，决定它会不会进效果区、以及以什么来源出现：主动技引用 `instant` 条目 → 当场执行不进区；
> 主动技引用 `zone` 条目 → 命中/使用时挂上（`origin=skill`）；被动/天赋引用**任何**条目 → 战斗开始就常驻进区
> （`origin=passive|talent`，时长强制 `battle`）。

**为什么非要 `origin` 不可**（三条用途，按"硬"到"软"，缺了它就得解析 id 字符串——格式一改就静默失效）：

1. **驱散 / 净化类效果的正确性判据**。"清除目标身上全部负面状态"必须**只清 `origin='skill'` 的**——
   被动技/天赋给的是"你会什么"（内在能力），不该被一发净化打掉；反过来"卸除增益"也一样。
   没有 `origin`，这类效果迟早会误伤常驻条目。
2. **UI 显示口径**。常驻条目的 `remainingTurns` 恒为 0，面板该显示**"常驻"而不是"0 回合"**；
   而且 BUFF 区通常只列"被挂上去的"，被动/天赋常驻应折叠或单列——两者靠 `origin` 分开，不靠名字猜。
3. **日志归因**。能写「【内功心法】回复 200 气血」而不是一句无主语的"回复 200 气血"；
   调试时也能一眼看出这条状态是怎么进来的。

**跨来源同名：按来源各自独立，不合并**（这是有意为之，别改成"同名一份"）：

- **技能 ↔ 技能**：同名 = 同一个 id（库条目名）→ **按 `merge` 正常合并/刷新**。
  两个不同技能都挂【流血】，目标身上只有一份，重复命中刷新时长/叠层——这是预期行为。
- **技能 ↔ 被动/天赋**：id 不同（被动/天赋用 `passive:能力#条目` 复合键）→ **两条独立实例，各算各的回合**。
  理由：**合并会让"临时叠加"类技能变成废招**——若玩家身上已有被动给的常驻【回血】，合并后
  技能那条要么被降级成 5 回合、要么被常驻吞掉（时长取久者），用了等于没用；分开才能让玩家
  实打实感觉到"我多垫了一层"。反过来，被动常驻也不该被一个临时技能顶掉。
- 由此：**"同名一份"的唯一性规则是「同 id 一份」**。想让某效果在一个人身上绝对只有一份，
  就让所有来源走同一侧（全写在技能里，或全写在被动里）。
- 结构上的兜底：被动/天赋的条目**只能挂到持有者自己身上**（`addResolvedEffect` 只往本人 zone 推），
  所以这种同名并存只可能发生在**自身 BUFF**，永远不会污染敌方 DEBUFF。

```toml
# ① 库定义：时机、目标、落地方式、结算动作、默认参数
[effects."火毒"]
name = "火毒"
description = "每回合开始受到 5% 气血上限伤害（每层 ×1.5），持续 5 回合；化解自身寒毒并引爆敌方寒毒"
delivery = "zone"
target = "enemy"
apply = "apply_element"                     # 施加器（缺省 = mount 直接挂载）
apply_args = { element = "火毒", opposite = "寒毒" }
action = "periodic_damage"                  # zone：结算动作
settle = "turn_start"                       # zone：结算相位
value = { percent = 0.05 }                  # 数值三形态见下
growth = 0.5                                # 每层乘性增量
merge = "strongest"
category = "debuff"
level_names = ["火毒", "烈火毒", "焚身毒"]     # 层数 → 显示名（可选）

# ② 技能引用：只写"引用谁 + 覆盖哪些参数"
[abilities."火毒掌"]
battle_effects = [
  { effect = "火毒", stacks = 2, chance = 0.6 },
]
```

### 字段速查

| 字段 | 取值 | 说明 |
|---|---|---|
| `delivery` | `zone` / `instant`（缺省） | zone = 驻留（挂到身上，按 settle 结算）；instant = 就地执行 |
| `action` | 已注册动作名 | zone：**结算动作**；instant：**执行动作** |
| `trigger` | 相位 | **instant 专用**：发生相位（on_hit / attack_end / action_end / death…） |
| `settle` | 相位 | **zone 专用**：驻留期间的结算相位；**省略 = 常驻修正**（modify_stat/modify_channel 直接进聚合） |
| `apply_at` | 相位 | **zone 专用**：何时施加；缺省按 target 推导 → `enemy`→`on_hit`、`self`→`on_use` |
| `apply` | 施加器名 | **zone 专用**：缺省 `mount`（直接挂载）；`apply_poison`（毒）/`apply_element`（冰火） |
| `apply_args` | 表 | 传给施加器的参数 |
| `action_args` | 表 | **动作专用参数**（不参与通用求值；由动作自己解释，如 dispel 的 `effect_ids`、summon 的 `entity/side`） |
| `target` | `self` / `enemy` / `ally` / `all_enemies` / `all_allies` | zone：挂给谁；instant：作用谁。多目标按目标逐个执行（`chance` 按目标各掷） |
| `chance` | 0–1（缺省 1） | 触发几率默认值；技能行 `chance` 覆盖。zone 型在**施加时**掷 |
| `duration` | `{turns=N}` / `"battle"` / `"permanent"` | zone 专用；**省略 → 通用默认 5 回合** |
| `merge` | `refresh`（缺省）/`stack`/`strongest` | 重复施加的合并策略 |
| `max_stack` | 整数（缺省 99） | `merge=stack` 时的层数上限 |
| `value` | 数字 / `{flat?, percent?, set?}` | 数值三形态（见下） |
| `growth` | 数字（缺省 0） | 每层乘性增量：`value × (1 + growth×(层数−1))` |
| `stat` | 统计键 | `modify_stat` 用（见「统计键」） |
| `channel` | 通道名 | `modify_channel` 用（见「公式中间量通道」） |
| `category` | `buff` / `debuff` / `neutral` | 乘势等按此判定 |
| `level_names` | 字符串数组 | 层数 → 显示名（缺省 `名字 x层`） |
| `param_labels` | 表 | 覆盖参数在 UI 里的中文标签（只写要改的） |
| `skill` | 技能 id | `counter`/`cancel` 反击时使用的技能 |
| `max_per_action` | 整数（缺省 1；0 = 不限） | `extra_attack`（追击）每次行动的最大追加次数 |
| `priority` | 整数 | 同相位内**大者先**结算 |
| `condition` | 内置字面量 | `target_has_debuff`/`target_has_buff`/`self_has_debuff`/`self_has_buff` |
| `uses` | 整数 | 触发 N 次后移除（封穴 = 1） |
| `when_skill` | 技能 id | 只在施展该技能时参与 |
| `when_tag` | 标签 | 只在施展带该标签的技能时参与（需要相位上下文；常驻修正不支持） |
| `when_category` | 系别 | 只在施展该系别的技能时参与（如 `刀剑`；同上） |
| `when_categories` | 字符串数组 | 同上，多系别任一匹配（如 `["拳法", "掌法", "指腿"]`） |
| `min_level` | 整数 | 技能等级 ≥ N 才参与 |

### 数值三形态与层数缩放

```toml
value  = 20                              # 固定数（≡ { flat = 20 }）
value  = { percent = 0.05 }              # 比例（基准由动作定义）
value  = { flat = 10, percent = 0.05 }   # 比例 + 固定（先比例后固定）
value  = { set = 0 }                     # 覆盖基准（**仅 modify_channel**）
growth = 0.5                             # 层数 k 的数值 = 基础值 × (1 + growth×(k−1))
```

`percent` 的**基准由动作定义**：

| 动作 | percent 的基准 |
|---|---|
| `periodic_damage` | 受方最大气血 |
| `heal_hp` / `heal_mp` | 自身最大气血 / 最大内力 |
| `leech_hp` / `leech_mp` / `leech_mp_max` / `mp_drain` | 对方最大气血 / 最大内力 |
| `leech_hp_from_damage`（饮血） | **本次实际扣掉的血量** |
| `reflect`（反震） | 受击前的待结算伤害 |
| `modify_stat` / `modify_channel` | 原值（倍数） |

三个"随层数递增"的效果同型（都是乘性）：

| 效果 | value | growth | 层数 1/2/3 |
|---|---|---|---|
| 破绽 | `{percent = -0.5}` | 0.5 | 受伤 +50% / +75% / +100% |
| 火毒·寒毒 | `{percent = 0.05}` | 0.5 | 5% / 7.5% / 10% 气血上限 |
| 毒 | `{percent = 0.01, flat = 0.1×M}` | 0.25 | ×1 / ×1.25 / ×1.5 |

### 技能侧引用（参数白名单）

技能只能覆盖下列参数（**结构字段一律以库条目为准**；越界 → 加载期 error）：

`chance`（0–1，缺省 1，**多段技按段掷**）、`value`、`growth`、`stacks`（施加层数，缺省 1）、
`turns`、`merge`、`max_stack`、`uses`、`priority`、`condition`、`when_skill`、`min_level`、
`attr`（modify_attribute 的属性名覆盖）、`skill`（counter / trigger_skill 的技能覆盖）。

> 需要给某技能定制结构（换时机/换目标/换动作）→ **单独写一条库条目**，不要在技能里覆盖。

### 合并策略

| merge | 语义 |
|---|---|
| `refresh`（缺省） | 按本次声明的数值/层数重新施加，只重置时长 |
| `stack` | 层数累加（受 `max_stack` 限），基础数值不变（层数由 `growth` 放大） |
| `strongest` | 本次层数 ≥ 现有层数才升级（数值取大），否则只重置时长——弱的一击不降级 |

## 回合数语义（合同，与实际施加时机无关）

| 类型 | `turns = N` 的含义 |
|---|---|
| **常驻型**（破甲/失势/致盲/截脉/缓慢…，无 settle） | 含挂上那回合在内共 N 个回合。挂上时对方**还没动** → 影响 N 回合；挂上时对方**本回合已结束** → 只影响 **N−1 回合** |
| **结算型·turn_start**（流血/毒/火毒/寒毒） | 恰好 **N 次结算**，每次都在该角色行动**之前**（先吃伤害再行动） |
| **结算型·turn_end**（回血/回内） | 恰好 **N 次结算**，在该角色行动**之后** |

实现：`tickDurations(c, phase)` 在角色自己的回合按 `settle` 分桶扣数（`turn_end` 的条目在 turn_end
相位之后扣，其余在 turn_start 相位之后扣）。

> ⚠️ 毒发**不打断**本回合行动：毒在行动前结算，扣完血若角色存活，照常行动；被毒死属于死亡
> （失去行动资格），不是额外的"打断"机制。历史文档里"毒杀可打断该角色本回合行动"的措辞已废弃。

### 先攻连动（期望余数模型，2026-12-26 连续化）

轮初重排行动序时，每人的**期望连动次数 = clamp(log2(自己先攻 / 对方存活者中最快先攻), 0, 3)**：
2 倍 = 每轮 +1、4 倍 = +2、8 倍 = +3（封顶 +3，即快方每轮最多 4 动）。
把期望值逐轮累进到自己的「余数」：整数部分本轮兑现，小数部分留到后续轮；
例如 1.5× 先攻 → 第 1 轮 0 次（余 0.585）、第 2 轮 +1（余 0.17），长期平均 = log2(1.5) 次额外行动。
行动序展开成 `[A, A, B]`：快方连动完才轮到对方。

| 规则点 | 语义 |
|---|---|
| 比较值 | **最终先攻值**（`先攻` 钩子返回值 = 轻功系数 + `先攻` 通道），不是裸面板 |
| 比较对象 | **对方存活者中最快者**——必须碾过对方全员才连动（否则带个弱杂兵就能对强敌多打一套） |
| 期望连动 | `min(max(log2(自己 / 对方最快), 0), 3)`；无 2×/4×/8× 断崖 |
| 余数累进 | 每轮余数 += 期望值，`floor` 为兑现次数，小数留下；**不用 RNG**（结果可复现） |
| 自己先攻 ≤ 0 | 0 次（清空余数；双方全 0 都不连动） |
| 对方最快先攻 ≤ 0 | 封顶 +3（比值无穷；清空余数） |
| 采样时机 | **轮初冻结**：轮中先攻变化（缓慢/buff 到期/属性被改）**不影响本轮**，下一轮重算 |

**连动 = 完整回合**（不是"额外攻击"）：照跑 `turn_start` / `turn_end` 相位、扣时长、扣内力，因此

- 连动方吃毒/DOT **按自己的行动次数**结算（一轮内多跳）——回合越多越被伤害，是预期的策略博弈；
- 连动方的**自身 buff/减速同样按自己的行动次数更快烧掉**（3 回合的「缓慢」在一轮内就走完），
  即"用减速反制连动"天然偏弱——与上一条是同一枚硬币，属可接受的一致推论；
- 反伤/反击机会按行动次数同倍放大；内力消耗也同倍。

**实现**：`src/plugins/combat-base/turn-loop.ts` 的 `EXTRA_TURN_CAP`（常量 3，调平衡改这一行）
+ `extraTurnsFor(combat, actorId, own, bestOpponent)` + `buildRound` 展开 `combat.order`；
余数存在 `CombatScene.extraTurnCarry`；每轮兑现次数快照在 `CombatScene.extraTurns`，经
`combat.getCombatState().combatants[id].extraTurns` 暴露（`order` 里的重复项即是连动）。
连动**不增加 `combat.round`**（"第 N 轮"日志语义不变）。

## 相位管线

`attack_pre → attack_launch → hit_roll → [miss: attack_miss | on_hit → damage_base → damage_crit →
damage_output → damage_on_target → damage_mitigate → 防御减伤 → damage_taken] → attack_end`；
整招结束 `action_end`（连绵复读）。回合级：`turn_start` / `turn_end`；行动前：`action_pre`（禁技/技能加成）；
使用技：`on_use`；死亡：`death`（复活）。

| 流程 | 相位/钩子 | 可改的中间量（通道） |
|---|---|---|
| 回合初结算（DoT/到期） | `turn_start` + `tickDurations` | 毒伤害（毒系 DoT） |
| 回合末结算（回血/回内/到期） | `turn_end` + `tickDurations(turn_end)` | — |
| 用技能前（禁技/技能加成） | `action_pre`（+`action_block`） | 本次行动：全部通道 |
| 使用技能（扣内力/挂效果） | `on_use` | 全部通道（常驻） |
| 出手前 / 出手时 | `attack_pre` / `attack_launch` | `命中率` `闪避率` `准头` `暴击率`* `暴击倍率`* `武功威力` `风格系数` `其他加成` `防御` |
| 命中判定 | `hit_roll` + `hit_rate` 钩子 | `准头`（攻/守两侧）`命中率` `闪避率` |
| 基础伤害（e1/e2） | `base_damage` 钩子 + `on_hit`/`damage_base` | `力道项`/`灵敏项` `武功威力` `风格系数` `其他加成` `毒伤害` |
| 暴击（e3） | `damage_crit` + `crit_rate`/`crit_mul` 钩子 | 统计键 `crit_rate` `crit_mul` |
| 浮动（e4） | `damage_output` + `float_mul` 钩子 | `浮动系数` |
| 打到对方（e5，取消） | `damage_on_target` | `防御` |
| 真伤害前（护体/反震/反击） | `damage_mitigate` | `防御`；统计键 `damage_in`（正 = 减伤、负 = 易伤，**不截断**） |
| 防御减伤（e7/e7.5） | `defense_value`（武侠规则集恒返回 0）+ `final_damage` 钩子 | `防御`（作用于有效防御 D；`set 0` = 无视防御）；武侠规则集减伤率 = min(75%, D/(D+500)) |
| 受到伤害后（e8） | `damage_taken` | —（本段已结算） |
| 出手结束（命中或未命中） | `attack_end` | ctx 带 `pendingDamage` = **本段实际扣血量** |
| 多段 | 每段独立走完整管线 | 每段各自求值（`chance` **按段掷**） |

`*` = 该阶段目前用既有统计键表达（`crit_rate`/`crit_mul`），未注册通道。

> 相位决定**什么时候**生效；**改哪个数值**见下一节「伤害数值链（中间值 → 落点匹配手册）」——
> 同一个统计键在不同相位会落到数值链的不同位置（如 `damage_out` 有②/⑤两个落点）。

## 战斗效果动作（已注册）

| 动作 | 落点 | 说明 |
|---|---|---|
| `modify_stat` | 统计键 | 常驻（无 trigger）进聚合；有 trigger 则只作用于该相位 |
| `modify_channel` | 公式通道 | 同上；`value.set` 表示覆盖基准 |
| `mount_effect` | zone 引用入口 | 由 combat-base 内建：按库条目的 `apply` 施加器把效果挂到目标 |
| `action_block` | 行动前 | 该次行动作废、轮到下一位（玩家与 NPC 一致） |
| `periodic_damage` | 任意相位 | 按数值扣血（走死亡/复活/受伤害后链路） |
| `heal_hp` / `heal_mp` | 任意相位 | 按数值回复（封顶） |
| `leech_hp` / `leech_mp` / `leech_mp_max` / `mp_drain` | 命中后 | 吸取转移 / 上限吸收 / 削减内力 |
| `leech_hp_from_damage` | attack_end | 按本次**实际扣血量**回血（饮血） |
| `reflect` | damage_mitigate | 反震（按待结算伤害的比例） |
| `counter` / `cancel` | damage_mitigate / damage_on_target | 反击 / 取消伤害（`skill` 指定反击技能；counter 的 `action_args.chance` = 反击概率） |
| `repeat` | action_end | 复读整招（连绵；`chance` 必须 < 1，再扣内力；`action_args = { chance, free = true }` 可额外掷概率并免内力） |
| `extra_attack` | 命中后 | 追击：同招再打一次（不递归、扣内力、`max_per_action` 限次） |
| `revive` | death | 复活（`uses=1` 一场一次） |
| `poison_dot` | turn_start | 武侠规则集注册：毒系持续伤害（过「毒伤害」通道） |
| `dispel` | 目标效果区 | 清除状态：默认自己清 debuff、敌人清 buff；`action_args` 可指定 `category` / `effect_ids` / `include_persistent`，`value.flat` = 最多清除条数（0 = 不限） |
| `self_damage` | 任意相位 | 自损（`value.percent` 基准 = 自身最大气血；反噬/同归） |
| `extra_action` | action_end | 本回合后再行动一次（插入行动序；每轮上限 `EXTRA_ACTION_CAP` = 2） |
| `trigger_skill` | 任意相位 | 接续施展另一招（`skill` 指定；不递归、照常扣内力） |
| `summon` | 任意相位 | 把一名角色拉进战斗（`action_args = { entity, side = "ally"|"enemy" }`） |
| `shield` | 受击链路 | 护盾：zone 型条目的吸收池 = `value × 最大气血`，由 `applyDamageTo` 优先消耗 |
| `grow_effect` | 任意相位 | 成长计数器：把 `action_args.effect_id` 指向的效果层数 +N（受该效果 `max_stack` 限） |
| `blood_pact` | attack_pre | 燃血：以自身气血换等额基础伤害（`value.percent` 基准 = 最大气血；至少留 1 点，不会致死） |
| `random_channel` | 任意相位 | 把通道/统计键设成随机值：`channel` 用通道 `set`；`stat` 用统计键（点数组 flat、倍率组 percent）；`values = [{value,weight}]` 按权重，否则 `[min,max]` 均匀 |
| `disable_skill` | 任意相位 | 封住目标一个已学主动技能（`action_args.skill_id?` 缺省随机、`turns?` 缺省 5）；marker 驻留效果区，行动前检查 |
| `mount_by_id` | 任意相位 | 按库条目 id 挂载到本效果目标（`action_args.effect_id` 或 `effect_ids`，`turns?` 覆盖时长） |
| `seal_attack` | marker | 驻留期间禁止攻击类行动（增益/道具不受影响）；handler 不做事 |
| `convert_damage` | damage_on_target | 取消本次伤害并化为治疗（`value.percent` 基准 = 最大气血，作为单次上限） |
| `form` | 任意相位 | 形态：给 `action_args.attrs` 的每个属性挂 `percent` 加成，持续 `turns` |
| `combo` | 任意相位（需 overlay） | 连击计数器：每 `threshold` 次触发，本次叠加 `stat`/`channel` 加成 |
| `category_streak` | 任意相位（需 overlay） | 连续不同技能类别叠伤害（`max`/`per_stack`/`stat`）；重复类别清空 |
| `mana_shield` | 任意相位 | 化气为盾：消耗内力凝成吸收池（1 点池抵 2 点伤害），由 `applyDamageTo` 消耗 |
| `copy_skill` | 任意相位 | 复制目标一个主动技能到本场（`copiedSkills`，等级沿用来源） |
| `phoenix_egg` | death | 首次死亡化为蛋（15% 气血）；蛋再死则真死；蛋在最后一回合孵化 |
| `phoenix_hatch` | turn_start | 涅槃孵化：半血重生 + 3 回合浴火（伤害 +30%） |

## 战斗条件词表（`condition`）

`condition` 是库条目/技能引用的字符串。基础字面量之外，参数化词表统一为
`<scope>_<谓词>[:参数][比较符数字]`，`scope = self | target`（target = 本次效果的作用对象）：

| 写法 | 含义 |
|---|---|
| `self_has_debuff` / `target_has_buff` | 身上有任意 DEBUFF / BUFF（旧字面量，保留） |
| `<scope>_has_effect:<效果id>` | 效果区里存在该 id（含被动/天赋常驻） |
| `<scope>_effect_stack:<效果id>>=N` | 该效果层数比较（`>= <= > < == !=`） |
| `<scope>_hp_below:<0..1>` / `_hp_above:` | 当前气血 / 上限 低于 / 高于比例 |
| `<scope>_mp_below:<0..1>` / `_mp_above:` | 当前内力 / 上限 低于 / 高于比例 |
| `<scope>_attr:<属性名>>=N` | 读属性**有效值**并比较（属性名由 mod 定义；如 `self_attr:武器基础>=1` = 持有武器） |

例：`condition = "self_hp_below:0.3"`、`condition = "target_effect_stack:破绽>=3"`。
未识别的条件：上报一次 warning 并按通过处理。实现：`src/plugins/combat-base/battle-conditions.ts`。

## 施加器（zone 型条目的"怎么挂"）

| 施加器 | 说明 |
|---|---|
| `mount`（缺省） | 直接挂载：按 `merge`/`stacks`/`duration` 合并进效果区 |
| `apply_poison`（武侠规则集） | 先算毒功面板的 M 快照，再以 `{percent: 1%气血上限, flat: 0.1×M}` 挂载 |
| `apply_element`（武侠规则集） | 冰火相消：挂本元素 → 清自己身上层数 **≤ 本次层数**的对立毒 → 引爆对方对立毒（按层数结算一次并清除） |

插件可用 `ctx.api.call('combat','registerRuleSet', { id, appliers: { [name]: fn } })` 注册自己的施加器。

## 公式中间量通道（13 个）

| 通道 | 落点 | 语义 |
|---|---|---|
| `先攻` | 每轮行动序 + 连动期望 | 默认 = 轻功系数；`flat=-10` = 缓慢（下一轮生效）。**同时决定连动期望**：期望额外行动 = clamp(log2(比值),0,3)，余数跨轮累进；flat 加成会连续影响长期行动频率 |
| `命中率` | 命中判定（攻方） | **0 基准**：flat = 点数、set = 覆盖贡献；**percent 对 0 基准无效**。结果最终夹在 5–95 |
| `闪避率` | 命中判定（守方） | 同上（与「命中率」相减） |
| `准头` | 命中判定的准头 | **比例修正现算准头**（轻功系数+灵敏）：`percent -0.5` = 失势、`-0.3` = 致盲 |
| `浮动系数` | 伤害浮动 | 默认 0.9–1.1 随机；`set 1.0` = 稳定输出 |
| `防御` | 有效防御值 D（减伤前） | flat = 平加、percent = 倍率、`set 0` = 无视防御；武侠规则集把 D 转成减伤率 D/(D+500)（封顶 75%） |
| `最终伤害` | 数值链⑩（**防御减伤之后**） | flat = 平加、percent = 倍率、`set 0` = 该次伤害归 0。**攻守双方写入合并后只应用一次**（求解见下节） |
| `武功威力` | 伤害分项 | 该段威力（power×威力曲线÷段数） |
| `风格系数` | 伤害分项 | 乘法链内分项（×1.1 类加成） |
| `其他加成` | 伤害公式末项 | flat 平加伤害 |
| `力道项` / `灵敏项` | 伤害公式属性分项 | `percent -0.3` = 截脉（力道减三成；只影响对应轴） |
| `毒伤害` | 毒伤（即时与持续共用） | 受方减免：flat/percent/`set 0` = 免疫毒伤（只作用于伤害数字，不阻止挂毒） |

**语义**：`base′ = set ?? base` → `value = (base′ + flat) × (1 + percent)`；层数缩放由效果数值的
`growth` 在累加前完成。通道只在战斗本地存活（战斗开始编译、复活重建、战斗结束全清）。

**多来源叠加规则**（同一通道被多个效果/天赋写入时）：

| 分量 | 合并方式 | 后果 |
|---|---|---|
| `flat` | **相加** → 加到基准上 | 平加在 percent **之前**，所以平加值会被 percent 放大 |
| `percent` | **相加** → 最后只做**一次**乘法 | `+10%` 与 `+20%` → `×1.30`（**不是** 1.1×1.2）。所谓"×2"必须写成 `percent = 1.0`，与别的 percent 相加而非相乘 |
| `set` | **后者覆盖**（合并顺序：常驻包 → 各相位 overlay → 天赋包） | `set` **替换基准**（原值被丢弃），但 `flat/percent` 仍作用其上 |

例：基准 100，`flat +100` + `percent +50%` → `(100+100)×1.5 = 300`（**不是** `100×1.5+100 = 250`）。

## 战斗统计键（7 个）

| 键 | 单位 | 吃哪一项 |
|---|---|---|
| `hit_bonus` / `dodge_bonus` / `crit_rate` | 点数 | `value.flat` |
| `crit_mul` / `damage_out` / `damage_in` / `defense_mult` | 倍率 | `value.percent` |

用错单位（点数组给 percent / 倍率组给 flat）→ 忽略该分量并报一次 warning（**不做静默换算**）。

- `damage_in`：**正 = 减伤**（护体 `+0.3`）、**负 = 易伤**（破绽 `-0.5`）；**不截断**（易伤无上限）。
- `defense_mult`：正 = 加防、负 = 破甲（`-0.5` = 防御 ×0.5 → 公式 `×(1+defense_mult)`）。

## 伤害数值链（中间值 → 落点匹配手册）

**这一节解决一个问题**：我要写"伤害 ×1.5 / +10% / 减半"这类效果时，该挂哪个中间值？
下面先给**命名中间值的有序定义**（名字 = 公式日志 `parts` 里的键名，`@公式明细` 指令可实时查看），
再给**"我想改 xx → 用哪个落点"对照表**。

### 命名中间值（每段命中各算一次，按发生顺序）

```
① 公式输出      = base_damage 钩子返回的 value（唯一权威定义见「武侠公式」节）
                  ├ 力道项/灵敏项 → 武功威力 → 三项小计 × 武功系数倍率 × 风格系数 × 精通系数
                  │  + 内力项；核心伤害 × 阴阳适性倍率（仅在提供阴阳适性输入时，缺省 1.0）；+ 其他加成
                  ├ × (1 + 天赋伤害加成)        ← combat_damage 类天赋在这一步
                  └ + 即时毒伤 M′               ← 毒在这一步并入（所以即时毒伤吃暴击/浮动/防御）
② 基础伤害      = max(0, 公式输出 × (1 + damage_out))          ← 日志键「基础伤害」
③ 暴击率/暴击倍率（damage_crit 相位求值；不暴击则倍率 = 1）
④ 输出伤害      = max(0, round(基础伤害 × 暴击倍率 × 浮动系数))  ← 日志键「输出伤害」
⑤ （damage_output 相位的 damage_out 在④之后再乘一次，**不**计入「输出伤害」）
⑥ （damage_on_target 相位的 cancel → 此后归 0）
⑦ 扣防前        = max(0, round(输出伤害 × (1 − 减伤)))          ← 日志键「扣防前」
                  减伤 = damage_in（常驻 + damage_on_target/damage_mitigate 相位）
⑧ 防御          = 有效防御 D = (根骨×1 + 定力×1) × (1 + defense_mult) → 通道「防御」
                                                               ← 日志键「防御」
   防御减伤率 r = min(75%, D / (D + 500))                      ← 日志键「减伤率」
⑨ 防御减伤后    = max(0, round(扣防前 × (1 − r)))              ← 日志键「扣防御后」
⑩ 最终伤害      = max(0, round(防御减伤后 过通道「最终伤害」))   ← 日志键「最终伤害」
⑪ 实际扣血      = min(最终伤害, 目标当前 HP)                    ← 溢出部分丢弃（过量伤害不计）
```

**三个必须记住的区别**

| 陷阱 | 说明 |
|---|---|
| **「最终伤害」≠ 实际扣血** | ⑩ 是公式结果；⑪ 才是真扣掉的血。目标血少时⑪ < ⑩，溢出不记账。饮血（`leech_hp_from_damage`）读的是⑪ |
| **「基础伤害」= 过了 damage_out 之后的值** | 同名键在 `base_damage` 记录里被覆写两次（公式自身 → +天赋 → +damage_out），**最终显示的是②**。要看公式本体用①的其他分项（三项小计/风格系数…）反推 |
| **`damage_out` 有两个落点** | **常驻**（无 trigger）与 `attack_pre`/`attack_launch`/`hit_roll`/`on_hit`/`damage_base` 相位 → 落在②；**`damage_output` 相位** → 落在⑤。两者都是乘法，净结果相同，但**日志里体现的键不同**（前者改「基础伤害」，后者只改「扣防前」） |

### 我想改 xx → 用哪个落点

| 你想改的东西 | 落点 | 写法 | 生效位置 |
|---|---|---|---|
| 公式里的力道分项（力道×3） | 通道 `力道项` | `percent`（`-0.3` = 减三成） | ① 之前 |
| 公式里的灵敏分项（暗毒系） | 通道 `灵敏项` | `percent` | ① 之前 |
| 该段武功威力 | 通道 `武功威力` | `flat` / `percent` / `set` | ① 之前 |
| 风格系数（×1.1 类） | 通道 `风格系数` | `flat` / `percent` / `set` | ① 之前 |
| 公式末尾平加伤害 | 通道 `其他加成` | `flat` / `set`（**percent 对 0 基准无效**） | ① 末尾 |
| **「基础伤害」×1.5 / +10%** | 统计键 `damage_out` | `percent`（`0.5` = +50%） | ②（`damage_output` 相位则 ⑤） |
| 命中率 +10 点 | 统计键 `hit_bonus` | `flat`（**点数**） | 命中判定 |
| 对方闪避 −10 点 | 统计键 `dodge_bonus` | `flat`（点数） | 命中判定 |
| 闪避/命中能力减半 | 通道 `准头` | `percent -0.5` | 命中判定 |
| 命中率/闪避率点数覆盖（最终仍夹在 5–95） | 通道 `命中率` / `闪避率` | `flat` / `set`（**percent 对 0 基准无效**） | 命中判定 |
| 稳定输出（关掉浮动） | 通道 `浮动系数` | `set 1.0` | ④ |
| 暴击率 +10 点 | 统计键 `crit_rate` | `flat`（**点数**） | ③（常驻值归钩子读，见下「归属契约」） |
| 暴击倍率 +0.5 | 统计键 `crit_mul` | `percent` | ③（同上） |
| **受到的伤害 +50%（易伤）** | 统计键 `damage_in` | `percent` **负值**（`-0.5`） | ⑦ |
| 减伤 30% | 统计键 `damage_in` | `percent` 正值（`0.3`） | ⑦ |
| 防御减半（破甲） | 统计键 `defense_mult` | `percent -0.5` | ⑧ |
| 无视防御 | 通道 `防御` | `set 0` | ⑧ |
| **最终伤害 ×0.5 / +N 点** | 通道 `最终伤害` | `percent` / `flat`（`set 0` = 该次伤害归 0） | ⑩ |
| 毒伤减免（即时+持续） | 通道 `毒伤害` | `flat` / `percent` / `set 0` | 毒伤害 |

> 三个易混落点的区别：**降低伤害**有三条路，作用位置不同——
> ① `damage_in` 正值（比例，⑦ = 扣防御**之前**，对高防御目标收益更大）；
> ② 通道 `防御`（改⑧那一项，平加/倍率/`set 0` 无视防御）；
> ③ 通道 `最终伤害`（⑩ = 扣防御**之后**的最后一道，`flat` 就是"最终伤害 ±N 点"的字面语义）。
> 想"目标血少时也至少打掉 N"用①；想"精确 ±N 点"用③。

### 常量 vs 可改的边界

不是所有中间量都开了接口。判据 = ①天赋常改 ②改属性达不到 ③改完影响本次计算；
被**刻意剪掉**的（改属性即可表达、或已有统计键落点）：`武器项`/`武功系数`/`精通系数`/`内力项`/
`基础命中率`/`K`/`准头比率`、以及 `基础伤害`/`受伤`/`暴击率`/`暴击倍率`（= 既有统计键）。
**要加回来 = 通道注册表加一行 + 公式里读一行**（见 `mods/武侠/plugins/combat-wuxia/formula.ts` 的 `WUXIA_CHANNEL_DEFS`）。

### 天赋 modifiers 的单位（⚠️ 各 formula 不一致）

`docs/talent-system.md` 把 `plus` 写作"加法值"、`multiply` 写作"乘法系数"，但**实际换算按 formula 分档**
（`mods/武侠/plugins/combat-wuxia/index.ts` 的 `TALENT_FORMULA_STATS` + 编译分支）：

| formula | `plus` 的含义 | `multiply` 的含义 |
|---|---|---|
| `combat_channel` | `flat`（平加原值） | `percent`（比例） |
| `combat_damage` | **百分数**（`plus = 50` → `+50%`，内部 `plus/100`） | 比例（`0.5` → `+50%`） |
| `combat_hit` / `combat_dodge` / `combat_crit`（点数组） | **点数**（`plus = 10` → +10 点） | 比例 × 100（`0.1` → +10 点） |
| `combat_crit_mul` / `combat_defense` / `combat_in`（倍率组） | **比例**（`plus = 0.5` → +50%） | 比例（`0.5` → +50%） |

同一句 `plus = 50` 在 `combat_channel` 是"+50 原值"、在 `combat_damage` 是"+50%"、在 `combat_crit` 是
"+50 点暴击率"——**写天赋时先查这张表，别照抄别的 formula 的数字**。
另：`combat_damage` 走独立的 `talentDamageMods`（在 ① 内以 `×(1+Σ)` 求值），**不会**再建常驻
`damage_out` 条目（避免双计费）；其余 `combat_*` 编译为**常驻 `modify_stat` 条目**进效果区。

> **统计键的归属契约**（防双重计费，2026 修订）：分两组，写钩子/加效果前先确认在哪一组——
> **A 组**（`hit_bonus` / `dodge_bonus` / `crit_rate` / `crit_mul` / `defense_mult`）：**常驻值由公式钩子
> 自己读** `ctx.source.stats` / `ctx.target.stats`，combat-base 只把**相位 overlay** 叠到钩子返回值上。
> **B 组**（`damage_out` / `damage_in`）：常驻值由 **combat-base 自己**在其数值链位置应用，钩子不读。
> 曾经 `crit_rate`/`crit_mul` 两组都读 → 常驻 `+50` 点实测变 `+100` 点、`crit_mul +1.0` 变 `×3.5`；
> 现已修正为 A 组，并有回归测试（`mods/武侠/plugins/combat-wuxia/combat-wuxia.test.ts` 的「统计键计费」describe）。

## 毒 / 火毒 / 寒毒

**毒**（单条定义 + 层数）：技能写 `{ effect = "毒", stacks = N }`，N = 1/2/3 → 显示名 毒/猛毒/剧毒。

```
M = 该段武功威力 × (1 + 暗毒系数/1000) × 毒功系数 × 毒功精通系数     ← 施加时快照（施加器 apply_poison 算）
毒功系数     = (1 + 技能毒性/1000) × (1 + 人物毒功/50)
毒功精通系数 = 1 + 人物毒功/200
即时毒伤：本段基础伤害 = D(标准公式) + M′       M′ = M 过**受方**的「毒伤害」通道
持续毒伤（该角色自己的回合开始、行动前）= (1%×气血上限 + 0.1×M) × (1 + 0.25×(层数−1)) → 过「毒伤害」→ 扣血
```
- 结算：`turn_start` 相位先结算毒伤 → 再 `tickDurations` 扣回合数；`turns = 8` 恰好 8 次毒发。
- 重复命中：`merge = strongest` → 层数取高、M 取大、回合重置；弱毒不覆盖强毒。
- 持续毒伤**不走**命中/暴击/浮动/防御/取消/反震/反击，也**不吃**通用减伤 `damage_in`。

**火毒 / 寒毒**（施加器 `apply_element`，5 回合）：
1. 敌方得到本次层数的本元素毒（`merge = strongest`）；
2. **自己**身上层数 **≤ 本次层数**的对立毒被清除（高于本级别的留着）；
3. **敌方**身上若有对立毒 → 按其层数立刻结算**一次**伤害（过「毒伤害」）并**清除**（天生不共存）。

## 钩子

覆盖型（子插件独占）：`initiative / hit_rate / base_damage / crit_rate / crit_mul /
float_mul / defense_value / final_damage / is_attack_skill`
链式：`battle_start / combatant_init（被动/天赋编译）/ turn_start（动态技能指令挂载）/ turn_end`

- `final_damage`：数值链⑧→⑩之间调用，ctx 额外带 `input` = 进入终伤阶段的值；combat-wuxia 在其中
  计算防御减伤并应用通道「最终伤害」（不注册该钩子 → 原值透传）。
  防御值百分比减伤公式 `D/(D+500)` 也在这个钩子里执行（`defense_value` 恒返回 0，不再做平减）。

钩子 ctx 统一带 `channels: { source, target }`；返回值可以是 `number` 或 `{ value, parts }`。

## 武侠公式（mods/武侠/plugins/combat-wuxia/formula.ts）

- 命中：`准头 = 轻功系数 + 灵敏`；`比率 = 攻方准头 /(攻方准头 + 守方准头)`（双方全 0 → 0.5）；
  `命中率 = clamp(90 + (比率 − 0.5)×90 + 攻方 hit_bonus − 守方 dodge_bonus + 通道 ±, 5, 95)`，
  其中准头先过各自的「准头」通道（比例修正）。
- 标准系：`核心 = (力道×3 + 武功威力(L) + 武器基础) × (1+武功系数/1000) × 风格系数 × 精通系数 + 当前内力/25`；
  `base = 核心 × 阴阳适性倍率 + 其他加成`。属性分项先过「力道项」/「灵敏项」通道。暗毒系以 `灵敏×3` 代 `力道×3`。
- **阴阳适性**（招式定义 `yin_affinity` / `yang_affinity` × 当前内功同名字段）：
  - 招式类型由数值决定：仅阴值=阴性、仅阳值=阳性、阴=阳=调和（双 0=无适性）。
  - 取内功值：阴招取内功阴、阳招取内功阳、调和取内功 `max(阴, 阳)`；无适性/无内功（或没有已装配内功）→ 倍率 `1.0`。
  - `倍率 = 1 + (招式适性 × 内功对应适性) / 10000`（无下限；负内功适性可产生负倍率，最终由「基础伤害」的 `max(0)` 归零）。
  - 当前内功：**玩家** = `char.equipped_abilities` 中第一本已学会（level>0）的内功（manual-system 装配；空 = 无内功，不自动兜底）；
    **NPC** = 按角色 `abilities` 中已学会内功选一本：品级高优先（不入流<三流<二流<一流<超一流<顶级<绝世；
    `grade` 缺省回退 `xp_tier`）→ 适性 `max(阴, 阳)` 高 → 代码顺序先。详见 `combat-wuxia/internal-art.ts`。
  - 阴阳适性只作用于伤害公式，不乘暴击率；气功/异术脚本系暂不接入。
- 气功/异术：`scripts/damage_<skillId>.js` 沙箱脚本（返回基础伤害数字）。
- 先攻 = 轻功系数；期望连动 = clamp(log2(先攻比), 0, 3) 次/轮，小数余数跨轮累进（见「先攻连动」）；
  暴击 = 福缘/5 + 修正（%点），倍率 1.5 + 加成；浮动 0.9–1.1。
- 防御 D = (根骨×1 + 定力×1) × (1 + defense_mult) → 通道「防御」；
  减伤率 = min(75%, D/(D+500))；最终伤害 ×(1 − 减伤率)。
- 被动技能（type=passive）与战斗天赋（`modifiers` `combat_*`/`combat_channel`、`talent.battle_effects`）
  在战斗开始时编译进效果区/通道包。

## 数据校验（武侠规则集 onEnable + game:mod_loaded）

- **库条目**：`action` 必须已注册；`trigger`/`settle`/`apply_at` 必须是合法相位；`apply` 必须已注册；
  `merge` 枚举；`value` 形态；`value.set` 仅 `modify_channel`；`modify_stat` 的 `stat` 合法且单位匹配；
  `modify_channel` 的 `channel` 必须已注册；`when_skill` 必须指向已定义技能；`repeat` 的 `chance` 必须 < 1；
  `apply_poison` 必须配 `poison_dot`；`damage_in` 极端值 warning。
- **技能引用**：`effect` 必须存在（列可用名）；**白名单外的字段 → error**；`repeat` 的技能侧 `chance` 必须 < 1。
- **旧字段**：技能写 `effects`（而非 `battle_effects`）→ error 提示改名。
- **技能契约**：category 唯一、power_curve 格式、特殊系脚本存在性；`yin_affinity`/`yang_affinity` 若写必须为有限数值。

## API

```
# combat-base
ctx.api.call('combat', 'getCombatState')
    → 战斗快照；combatants[id].effects[] = 效果区里的**战斗状态**
      （name / stack / remainingTurns / category / trigger / value / growth / origin / originId）
ctx.api.call('combat', 'registerRuleSet', { id, hooks, actions, appliers })
    # 子插件扩展的唯一入口：
    #   hooks    = { 钩子名: fn }   覆盖型同名后者胜；链式钩子按注册顺序
    #   actions  = { 动作名: fn }   战斗动作（同名覆盖，热重载安全）
    #   appliers = { 施加器名: fn } zone 条目的 apply
ctx.api.call('combat', 'resolveEffect', raw)               # {ok, entry} | {ok:false, error}
ctx.api.call('combat', 'mountEffect', entityId, effectId, {sourceId, params, value, turns})
ctx.api.call('combat', 'mountResolved', entityId, entry, {sourceId, value, turns})
ctx.api.call('combat', 'addResolvedEffect', entityId, entry, {id})   # 常驻编译（被动/天赋）
ctx.api.call('combat', 'applyDamage', entityId, amount, {source, kind, triggerTakenPhase})
ctx.api.call('combat', 'registerChannel', {id, label?, description?})
ctx.api.call('combat', 'getChannels') / ('getParamVocab') / ('getEffectCatalog')   # 手册/UI 数据源
ctx.api.call('combat', 'getLastFormula') / ('getFormulaHistory') / ('setFormulaDetail')

# combat-wuxia（武侠 mod 插件）
ctx.api.call('combat-wuxia', 'getSnapshot', charId)
ctx.api.call('combat-wuxia', 'getUsableSkills', charId)
ctx.api.call('combat-wuxia', 'previewDamage', sourceId, skillId?, level?, targetId?)
```

调试指令：`@公式明细`（主菜单，开关明细输出并打印最近一次公式的全部中间量）。

## Mod 作者使用

- 武侠规则集代码在 `mods/武侠/plugins/combat-wuxia/`；武侠属性与战斗效果库在
  `mods/武侠/definitions/attributes.toml`、`battle-effects.toml`（只在加载武侠 mod 时启用）。
- 给技能加效果：`battle_effects = [{ effect = "流血", chance = 0.3 }]`（效果名见
  `docs/native-entries-catalog.md` 的「战斗效果」一节，或 `combat.getEffectCatalog()`）。
- 新效果：在 mod 的 `definitions/battle-effects.toml` 写 `[effects."XXX"]`（与插件默认层同 id 深合并）。
- 调参：`@公式明细` + `combat-wuxia.previewDamage`；战斗测试：主菜单"战斗测试（临时）"。

## 能力标签与被动类别

- **主动技能**：`category` = 唯一系别（拳法/掌法/指腿/刀剑/奇兵/暗毒/气功/异术）。
- **被动技能**：`passive_kind` = 内功/护体/轻功/异术。
- `tags` 只做横切分类（`combat_active`、`sword` 等），不承载系别/类别。
- 查询：`getUsableSkills`（主动）、`getPassivesByKind`（被动）、`getAbilitiesByTag`（只查 tags）。
- 加载期校验：`passive_kind` 非法值或主动技能写 `passive_kind` → error；被动写 `category` → warning。

## 挂账（后续轮）

- 战斗 UI 面板与技能选择视觉（当前为动态指令 + 叙事日志 MVP）；**拖拽式技能编辑器**（数据侧已备：
  `getEffectCatalog` 给出分类/参数/默认值，`getParamVocab` 给出参数中文标签与类型）。
- 战斗内道具（回血丹类）走 UI 轮；装备系统（武器基础 weapon_base 绑定）。
- 战斗外毒换算（status-system `中毒`）；细化的抗毒/解毒设计（`毒伤害` 通道是唯一落点；
  `毒抗性`/`带毒体质` 天赋仍是待重设计的占位）。
- 通道扩展：`暴击率`/`暴击倍率`/`基础伤害` 的 percent/set 形态、技能标签过滤 `when_tag`。
- 把通道暴露进条件字典（如 `combat.风格系数 > 2`）。
- 毒影响 NPC AI 行为（中毒逃跑/求医）。
- **目标选择 UI**：effect 层已支持 `ally` / `all_enemies` / `all_allies`，但战斗指令目前只选敌方单体
  （`executeAction` API 已接受任意 targetId）；队友/群体目标的界面选择走 UI 轮。
- **跨战斗成长**（古龙系“随杀人数/使用次数变强”）属于角色成长/秘籍体系，不放进战斗效果；
  战斗内的成长用 `grow_effect` + 层数效果表达。
- **内伤 / 延迟发作**（玄冥神掌、化骨绵掌类）更适合 status-system 的长期状态，战斗内先用周期伤害近似。
- 心神类目前只有“跳过一次行动”（`action_block`）与数值减益；乱行动/强制随机行动待做。
