# 兴奋-勃起-射精管线 设计（arousal pipeline）

> 状态：设计规格（2026-12-12），用户裁定项与 v1 数值默认值已确认。
> 落地为独立插件 `h-arousal`，`h-core` 只保留 H 场景生命周期；`h-ejaculation` 的射精逻辑迁入。

## 1. 目标

统一管理一个（男）角色从**兴奋 → 勃起 → 插入资格 → 射精 → 不应期**的全过程，适用于**每一个男角色**（不只是玩家），且**不限定 H 模式**：日常场景的刺激同样能引起兴奋与勃起。

## 2. 数据模型

### 2.1 存储的状态（跨模式存续，存角色实体）

| 字段 | 归属 | 说明 |
|---|---|---|
| `兴奋度`（base 属性，0–100） | h-arousal | 底层状态，带时间衰减；刺激可叠加；射精时大幅削减不清零 |
| `action_info.refractory_until` | h-arousal | 不应期截止（绝对游戏分钟）；到期前勃起被疲软因子压制 |

> 射精欲/上限、精液量/上限、额外精液量由 h-arousal 的 `data/default/attributes.toml` 拥有（原 h-core 定义迁入）。

### 2.2 派生的量（不存）

| 量 | 公式 | 说明 |
|---|---|---|
| 兴奋度 `S` | `S = 兴奋度`（base 属性，0–100） | 兴奋度，**不是**硬度百分比。body-shape 内部同名 S 已改名为「相对硬度」 |
| 勃起百分比 `E` | `E = 曲线(S) × 疲软因子` | 0..100；不应期内疲软因子 < 1 并逐渐回升 |
| 相对硬度 | `E`（0..100） | 传给 body-shape |
| 当前硬度 gf | `最大硬度 × E / 100` | body-shape 现有公式（`docs/body-shape-system.md:93`） |
| 疲软因子 | 不应期内 `0.1 → 1` 线性回升 | 恢复力决定不应期总长 |

### 2.3 性功能参数

| 参数 | 归属 | 范围 | 作用 |
|---|---|---|---|
| 阴茎持久度 | body-shape-system 阴茎 | 0-100 | 有效射精欲上限 = 基准上限 × (0.5 + 持久度/100) |
| 阴茎恢复力 | body-shape-system 阴茎 | 0-100 | 决定不应期总长 |

两量同属阴茎特征（与最大硬度、膨胀系数并列）：身材生成算法负责采样，**不参与年龄成长**（默认不随年龄变化）。body-shape 拥有数值，h-arousal 只消费语义。

## 3. 管线

```
① 性刺激（来源不限：H 指令、日常暴露、对话、天赋、状态修正…）
     统一入口：addStimulus(charId, { source, intensity, tags? })
     内部应用修正（天赋/技巧/部位/情境/兴奋度修正）
          ↓
② 兴奋度 += 修正后的刺激；随时间统一衰减（全员、跨模式同一规则）
          ↓
③ S = 兴奋度；E = 曲线(S) × 疲软因子
          ↓
④ 当前硬度 gf = 最大硬度 × E / 100（body-shape resolvePenis(charId, E)）
          ↓
⑤ 插入资格三档（判绝对硬度 gf）：
     > 550 gf        → 可正常插入
     400–500 gf      → 需辅助插入
     < 400 gf        → 不能插入
     （1500–2000 gf 为“超常”硬度区间，非资格档）
     新增前提：PENIS_INSERTABLE_NORMAL / PENIS_INSERTABLE_ASSISTED / PENIS_NOT_INSERTABLE
          ↓
⑥ 兴奋过界 → 只提供信号/前提（如 HUNGRY_FOR_H），不直接切 H 模式
          ↓
⑦ 射精欲满（有效上限 = 基准 × (0.5 + 持久度/100)）→ 射精
     eja_climax 迁入新插件：忍耐判定、射精量公式、精液记录、h:shoot 事件
     （去掉 isPlayerChar 门控：全员自动判定 + 射精）
     射精判定只看射精欲是否满：疲软/不应期不阻止射精（2026-12-12 用户裁定）
          ↓
⑧ 射精后：兴奋度大幅削减（不清零）、射精欲归零、进入不应期
          ↓
⑨ 不应期：兴奋照常可涨，但 E 被疲软因子压制；因子随时间回升到 1
          ↓
⑩ 不应期结束 → 恢复正常勃起换算
```

## 4. 插入三档

绝对硬度 gf 阈值（现实数据参考）：

- 功能性阈值：> 550 gf 通常足以完成阴道插入
- 手动辅助下可插入：400–500 gf
- 不足以完成插入：< 400 gf
- 超常区间：1500–2000 gf（通常大众最大上限为 1500 gf）
- 统计平均硬度约 795 gf

三档作为**前提**供 TOML 指令使用，不新增指令本体。

## 5. 与现有系统的接缝

| 现有 | 接缝 |
|---|---|
| `body-shape-system` `resolvePenis(charId, sOverride)`（query.ts:567） | 传外部 E，派生尺寸/硬度；不改其内部公式 |
| `body-shape-system` 内部 `性兴奋度` = 相对硬度百分比 | 已定改名 `相对硬度`；新系统用 `兴奋度` |
| `h-core` orgasmJudge `shouldEjaculate` 玩家门控（orgasm.ts:594） | 去掉门控，全员判定 |
| `h-core` index.ts:207 / orgasm-effects.ts:82 玩家门控 | 去掉，统一由新插件触发 |
| `h-ejaculation` eja_climax / eja_shoot | 迁入新插件并合并重复后处理 |
| `realtime-settle` 射精欲消退仅玩家 | 全员同一规则 |
| `sleep-system` 射精欲/首射标记仅玩家 | 全员 |
| `realtime-settle` 30 分钟消退门控（last_eaj_add_time） | 随迁移重新设计 |

## 6. 数值参数

v1 默认值见 §13；各来源权重见 §10.4。全部可调。

## 7. 顺带清理（调研已确认的问题）

- `eja_climax` / `eja_shoot` 重复后处理块 → 合并为单一 `shoot()` 内部函数
- `h:shoot` 未 await → 统一 await
- 射精部位读错角色（insert_position 在被插入者上）→ 从被射者/正确来源读
- 直接改字段绕过 API（`base[射精欲] = 0`、`deductSemen` 直写、`delete body_items['13']`）
- `stop_endure` 静默无效（只在射精欲已满时生效）
- part 3 永久空洞（不进绝顶循环、无感度、无 h:orgasm）
- 精液≤2 干性绝顶在两处重复实现
- 文档漂移：`eja_add_target` 未实现、`eja_add/pl_p_adjust` 归属写错、`h-ejaculation.md` API 列表缺项

## 8. 兴奋相关量的层级（2026-12-12 讨论）

现状确认：引擎里同时存在多个“兴奋类”量，角色与生命周期各不相同，没有明确层级：

| 量 | 现有角色 | 生命周期 | 新设计中的定位 |
|---|---|---|---|
| 兴奋度（新） | 无 | 跨模式持久 + 每分钟衰减 | **唯一兴奋枢纽**：驱动勃起、H 动机、男性射精积累 |
| 欲情 | H/日常行动参数，判定修正 | `daily_reset` | **刺激输入**（不再当作兴奋度的平行表达） |
| 部位快感（阴茎等） | H 部位参数 | `daily_reset` | **刺激输入** + 部位绝顶来源 |
| 射精欲 | 男性射精槽 | base 持久 | **下游累积器**（由兴奋/P 快感驱动；有效上限受持久度修正） |
| 欲望值 | 慢变 libido 0-100 | base 持久（每日增长） | **背景乘数/自发兴奋源**，不是槽 |
| 相对硬度 | body-shape 派生 | 不存 | 显示/判定量（原 body-shape 的 S） |

跨模式统一原则：无论日常还是 H，所有来源都只通过 `addStimulus` 进入同一个「兴奋度」；
H 内的 欲情/部位快感 与日常的暴露/对话/状态都是**同一类输入**，不再各自走一套间接累积。

关于「欲情」的语义边界（2026-12-12 讨论结论）：
- 现状：欲情是一个**通用情欲聚合量**，来源已包括普通爱抚、性交、紧缚（SM 系）、催眠、媚药、刻印、苦痛转化等；
  它不是「仅正常欲情」。另有判定修正与初次性交苦痛除数等用途。
- 「倒错」目前**没有任何逻辑**：天赋数据存在（`h-core/talents.toml`），但无代码读取、无 state_adjusts。
- 已定方向（A 渐进）：欲情的语义目标 = 「一般性唤起」；SM/催眠/药物/刻印等来源先打标签，
  再逐步搬出欲情，改走各自带标签的刺激通道。倒错等特殊逻辑永远放来源/修正层，不改变欲情语义。

### 兴奋类量的时间尺度（解释为何不冗余）

| 量 | 尺度 | 生命周期 | 角色 |
|---|---|---|---|
| 兴奋度 | 分钟 | 持久 + 衰减 | 急性唤起枢纽 |
| 射精欲 | 数十分钟–数小时 | base 持久，射后归零、随时间消退 | 男性射精进度 |
| 欲情 | 一天 | `daily_reset` | H/行动级的情欲参数 |
| 欲望值 | 多天 | base 持久，每日增长 | 慢变 libido / 欲求不满 |

跨模式事实：欲情属性常驻、无模式门控，全员每日重置；但写入方以 H 指令为主，
非 H 只有抚摸/猥亵等少数指令。因此它是「跨模式存储、H 为中心使用」。

### 已定：欲情的来源纯度

采用 A 渐进版：先给所有写入点打 `source/kind` 标签（零行为变化），再把非「一般性唤起」来源逐步搬出欲情。

## 9. 已定的用户裁定

1. 范围：全员自动判定 + 射精（不只是玩家）
2. S = 兴奋度，硬度另算
3. 插入三档判绝对硬度 gf（>550 / 400–500 / <400）
4. 混合模型：存兴奋值，S/E 派生
5. 持久度修正有效射精欲上限（线性 ×(0.5+持久度/100)）
6. 恢复力放 body-shape 阴茎
7. 新插件统一拥有整条管线
8. 刺激源统一 API + 事件入口
9. 不应期不碰兴奋，只压勃起换算（疲软因子）
10. 疲软因子逐渐回升
11. 兴奋值全员统一时间衰减
12. 射精大幅削减兴奋值但不清零
13. 兴奋过界只提供信号/前提
14. body-shape 内部的 S 改名为「相对硬度」；新系统用「兴奋度」
15. 兴奋修正链放 TOML（数据驱动），不写死
16. 射精判定只看射精欲满；疲软/不应期不阻止射精
17. 兴奋度字段性别中立（女性之后共用，机制另设计）
18. 持久度与恢复力都归 body-shape 阴茎，身材生成采样、不随年龄成长
19. 欲情保留为刺激输入；当前语义为「当前情欲唤起（来源不限）」，倒错等特殊逻辑放来源/修正层
20. 欲情来源纯度采用 A 渐进版：先打来源标签，再把非「一般性唤起」来源逐步搬出欲情
21. 兴奋度底层模型：有界 0–100 + 指数衰减（半衰期默认 120 分钟，见 29）
22. 射精欲由所有性刺激按来源 `ejaculation_weight` 累积（P 相关高、心理/倒错低，权重在 TOML）
23. S→E 映射 v1 取线性（E = S），保留 83/91/100 锚点语义；手感不好再换曲线
24. 射精以阴茎来源主导：心理来源默认总权重 ≤30%，倒错天赋/系统可提高
25. 射精欲全员统一消退，H 内外一致（无模式门控）
26. 新插件 id = `h-arousal`（namespace `arousal`）；射精相关属性（射精欲/上限、精液量/上限、额外精液量）迁入其 `data/default/attributes.toml`，契约校验一并迁移
27. 兴奋度 = base 属性；不应期截止时间 = `action_info.refractory_until`（绝对游戏分钟）
28. 持久度/恢复力生成：截断正态 N(50, 15²) 钳制 [0,100]，不随年龄成长
29. 兴奋度衰减半衰期默认 120 分钟

## 10. 欲情写入点盘点与刺激换算框架（2026-12-12）

### 10.1 盘点（现状）

| 写入点 | 位置 | 分类 | A 渐进目标 |
|---|---|---|---|
| `settle_state` 欲情（性交/爱抚/侍奉/道具/日常抚摸/猥亵） | TOML 大量 | 一般 | 留 |
| `tech_adjust` 欲情分支 | `h-core/effects/settle-effects.ts` | 一般 | 留 |
| `feel_by_sex` / `pain_to_h` 的欲情 | `h-core/settle/pain-adjust.ts` | 一般 + 苦痛 | 一般部分留；苦痛部分打标签 |
| 绝顶附加 欲情 | `h-core/settle/orgasm.ts` | 绝顶余韵 | 留 |
| `bondage_tick` | `h-bondage/index.ts` | SM/紧缚 | 搬出 |
| `apply_aphrodisiac` / 媚药 | `body-item-effects.ts` / `sex.toml` | 药物 | 搬出 |
| `h-mark` 快乐/无觉副作用 | `h-mark/index.ts` | 刻印 | 搬出 |
| 天赋 `state_adjusts`（羞耻/开放） | `h-core/data/default/talents.toml` | 修正 | 乘数 |
| 欲望 ability | 各公式 | 修正 | 乘数 |
| 睡眠 `daily_reset` | sleep-system | 清零 | 保留 |

发现一处具体的不一致：`h-mark/index.ts` 的 `MARK_SIDE_EFFECTS` 用 `ATTR.AROUSAL`（'欲情'）作为 **abilities** 键写入
`char.abilities['欲情']`，而公式读的是 `char.abilities['欲望']`（`ATTR.LUST`）——注释所说的「快乐→欲望最低」
实际从未生效。这正是欲情/欲望命名混淆的实例，迁移时一并修正。

### 10.2 刺激换算框架

统一 API：`addStimulus(charId, { source, intensity, tags? })`。`intensity` 是来源自己的自然量纲
（欲情增量、P 快感、露出档位…），换算规则全部在 TOML：

```toml
[stimulus.general_lust]          # 一般爱抚/性交的欲情增量
kind = "event"                  # event | continuous | modifier
intensity_unit = "lust_delta"   # 来源自己的自然量纲
arousal = { curve = "saturate", half = 60, cap = 4 }
ejaculation = { weight = 0.15, cap = 100 }
stays_in_lust = true            # A 渐进：是否仍写入欲情
```

- 兴奋度：`points = min(cap, scale × intensity)`（linear）或 `cap × (1 − exp(−intensity / half))`（saturate）。
- `兴奋值 += points × modifier 乘积`（天赋/能力/刻印/欲望值等），钳制 0–100。
- 射精欲与兴奋度是**独立通道**：`射精欲 += intensity × ejaculation.weight`（受 cap 限制），
  有效上限 = 基准 × (0.5 + 持久度/100)。
- `modifier` 类来源不产生刺激，只改乘数。

三类来源：
- **event**：爱抚、性交、媚药、绝顶（每行动一次）
- **continuous**：紧缚、道具、持续暴露（每 tick）
- **modifier**：天赋、能力、刻印、欲望值

### 10.3 标定锚点（草拟，待调）

- 平均最大硬度 795 gf；正常插入 >550 gf ⇒ E>69% ⇒ 若 E≈S，则 S≈70。
- H 一回合（10–20 行动）应能把 S 从 ~10 推到 70–100 ⇒ 每次普通行动净增 ~5–8。
- 衰减：指数，半衰期 120 分钟（10 分钟行动损失约 5.6%）。
- 不应期时长：`10 + (1 − 恢复力/100) × 50` 分钟（10–60 分钟）。
- 射精欲有效上限：基准 × (0.5 + 持久度/100)。

### 10.4 来源权重草案（占位数值，待标定）

兴奋度与射精欲是**两条独立的换算通道**：同一刺激可给不同的兴奋点与射精量。

| 来源 | kind | intensity 量纲 | 兴奋度 cap / half | 射精权重 | 留在欲情 |
|---|---|---|---|---|---|
| general_lust（一般爱抚/性交/日常亲密） | event | 欲情增量 | 4 / 60 | 0.15 | 是 |
| body_feel（部位快感，tags.part） | event | 部位快感增量 | 4 / 150（非生殖部位降 cap） | part 3 = 1.0；其他 0.1 | 否（本非欲情） |
| served_p（pl_p_adjust） | event | 旧 eja 增量 | 3 / 150 | 1.0 | 否 |
| self_p（eja_add） | event | 旧 eja 增量 | 3 / 250 | 1.0 | 否 |
| bondage_tick（紧缚） | continuous | 每 tick 欲情增量 | 1/min | 0.1 | 否（搬出） |
| sm_pain（苦痛系） | event | 苦痛/欲情增量 | 3 / 300 | 0.2 | 否（搬出） |
| aphrodisiac（媚药） | event | 欲情增量（可达万级） | 20 / 3000 | 0.05 | 否（搬出） |
| orgasm_afterglow（绝顶余韵） | event | 欲情增量 | 5 / 300 | 0.1 | 是 |
| mark_baseline（刻印） | modifier | 刻印等级 | — | — | 否（搬出） |
| exposure（暴露，未来） | event/step | 档位 | 阶梯表 | 待设计 | 否 |
| ntr（未来） | continuous/step | 待设计 | 待设计 | 待设计 | 否 |

修正类（不产生刺激，只乘或加）：欲望值、天赋（开放/羞耻/倒错/敏感/钝感…）、能力（感度/技巧/欲望）、刻印、群交、连续重复减值。
数值仅为占位：先用锚点标定，再由测试/模拟收敛。

## 11. 落地形态

### 11.1 新插件 `h-arousal`
- 拥有：兴奋度、不应期状态、刺激换算表、射精判定/执行（自 h-ejaculation 迁入），以及射精/精液相关属性定义。
- 依赖：h-core（h_state 生命周期）、body-shape-system（硬度/持久度/恢复力）。
- 数据：`src/plugins/h-arousal/data/default/{attributes.toml, stimulus.toml, parameters.toml}`。

### 11.2 角色字段（插件拥有）
- `base.兴奋度`（属性）+ `action_info.refractory_until`（时间记录）。
- 射精会话量（忍耐次数、just_shoot、shoot_semen_amount…）仍在 h_state；射精欲/精液量同为 base 属性，定义迁入本插件。

### 11.3 公共 API（namespace `arousal`）
- `addStimulus(charId, { source, intensity, tags? })`
- `getArousal(charId)` / `setArousal(charId, value)`
- `getErection(charId)` → `{ excitement, erectionPercent, hardnessGf, insertionTier }`
- `getInsertionTier(charId)`
- `isRefractory(charId)` / `startRefractory(charId)`
- `getEjaculationGauge(charId)`

### 11.4 TOML effect
- `{ type = "add_stimulus", params = { source = "general_lust", intensity = 30 } }`
- 迁移期：h-core 的统一写入函数在 `settle_state 欲情` 时同时发刺激（A 渐进，`stays_in_lust=true` 的来源）。

### 11.5 前提
- `HUNGRY_FOR_H`（兴奋过界）
- `PENIS_INSERTABLE_NORMAL` / `PENIS_INSERTABLE_ASSISTED` / `PENIS_NOT_INSERTABLE`（按当前硬度 gf）

### 11.6 body-shape 扩展
- 阴茎 payload 新增 `持久度`、`恢复力`（0–100，生成采样，不成长）。
- 需补：generation 分布、validate、metrics、`getPenisMetrics` 暴露。

### 11.7 已发现的具体缺陷（迁移时一并修）
- `h-mark` 以 `ATTR.AROUSAL` 写 `abilities['欲情']`（应为 `ATTR.LUST`/`欲望`），副作用从未生效。
- `eja_climax` / `eja_shoot` 后处理重复；`h:shoot` 未 await；射精部位读错角色；`stop_endure` 静默无效；part 3 空洞；干性绝顶双实现。
- 文档漂移：`eja_add_target` 未实现；`eja_add/pl_p_adjust` 归属错误；`h-ejaculation.md` API 列表缺项。

## 12. 命名（已定）

| 概念 | 定案 | 说明 |
|---|---|---|
| 插件 id | `h-arousal` | 与 h-core/h-ejaculation 同族（虽跨模式，如 h-pregnancy） |
| API namespace | `arousal` | 短名，同 `body-shape`/`counter` |
| 兴奋度属性 | `兴奋度` | base 属性，0–100，不 `daily_reset`；自带条件路径 |
| 不应期时间 | `action_info.refractory_until` | 绝对游戏分钟，沿用 action_info 时间记录惯例 |
| TOML effect | `add_stimulus` | params: `source` / `intensity` / `tags?` |
| 前提 | `HUNGRY_FOR_H`、`PENIS_INSERTABLE_NORMAL`、`PENIS_INSERTABLE_ASSISTED`、`PENIS_NOT_INSERTABLE` | 全员适用，不用 `PL_` 前缀 |
| API 方法 | `addStimulus` / `getArousal` / `setArousal` / `getErection` / `getInsertionTier` / `isRefractory` / `startRefractory` / `getEjaculationGauge` | camelCase |
| `getErection` 返回 | `{ excitement, erectionPercent, hardnessGf, insertionTier }` | 不用 S/E 缩写 |
| body-shape 改名 | `性兴奋度` → `相对硬度` | 条件路径、指标、文档、测试同步 |
| body-shape 新字段 | `body_shape.阴茎.持久度` / `.恢复力` | 生成采样、不随年龄成长 |

射精相关属性（射精欲/上限、精液量/上限、额外精液量）随管线迁入 h-arousal，契约校验一并迁移。

## 13. 数值默认值（v1，全部可调）

| 参数 | 默认 | 说明 |
|---|---|---|
| 兴奋度上限 | 100 | base 属性 |
| 兴奋度衰减 | 指数，半衰期 120 min | 全员统一 |
| `HUNGRY_FOR_H` 阈值 | S ≥ 50 | 只提供前提 |
| 射精后兴奋 | ×0.5 | 不清零 |
| 不应期时长 | `10 + (1 − 恢复力/100) × 50` min | 10–60 min |
| 不应期疲软因子 | 起始 0.1，线性回升到 1 | E = S × 因子 |
| 射精欲消退 | −10/min | 全员、H 内外一致 |
| 射精欲有效上限 | 基准 × (0.5 + 持久度/100) | 不钳制裸值 |
| 持久度/恢复力生成 | N(50, 15²) 钳制 [0,100] | body-shape |
| 来源权重 | 见 10.4 占位表 | 待标定 |
