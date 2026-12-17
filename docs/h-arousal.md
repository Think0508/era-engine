# H 兴奋-勃起-射精管线（h-arousal）

## 做什么

把「兴奋 → 勃起 → 插入资格 → 射精 → 不应期」做成一条适用于**每个男角色**（不只是玩家）、**跨日常/H 模式**的统一管线。原 `h-ejaculation` 插件的射精逻辑已整体迁入本插件（该插件已删除）。

核心思想：

- **兴奋度是唯一兴奋枢纽**：所有来源（H 指令、日常亲密、紧缚、媚药、刻印…）都只通过 `addStimulus` 进入同一个 `兴奋度`（0–100，base 属性，跨模式持久，随时间指数衰减）。当前接线状态见下文「v1 接线状态」。
- **欲情/部位快感是刺激输入**，不是兴奋度的平行表达：欲情的正向增量经 h-core 的状态写入观察点转成 `general_lust` 刺激。
- **勃起是派生量**：`E = 兴奋度 × 疲软因子`，硬度 `gf = body-shape 最大硬度 × E / 100`。
- **射精欲是独立的下游累积器**：同一刺激按另一条权重通道累积；有效上限受阴茎持久度修正。

## 数据

### attributes（`data/default/attributes.toml`）

| 属性 | 默认 | 说明 |
|---|---|---|
| `兴奋度` | 0 | 兴奋枢纽，0–100，非 `daily_reset` |
| `射精欲` | 0 | 男性射精槽；有效上限 = `射精欲上限 × (0.5 + 持久度/100)` |
| `射精欲上限` | 1000 | 射精欲的基准上限 |
| `精液量` | 100 | 可射精液 |
| `精液量上限` | 100 | 精液量上限 |
| `额外精液量` | 0 | 临时额外精液（优先扣减） |

角色契约：以上射精属性缺失时，`h-arousal` 的角色校验器（`character-contract:h-arousal`）在加载期报 warning。

### 数值参数（`data/default/arousal.toml`，mod 可覆盖）

| 键 | 默认 | 作用 |
|---|---|---|
| `arousal_max` | 100 | 兴奋度上限 |
| `decay_half_life_minutes` | 120 | 兴奋度指数衰减半衰期（分钟） |
| `hungry_for_h_threshold` | 50 | `HUNGRY_FOR_H` 前提阈值 |
| `post_ejaculation_factor` | 0.5 | 射精后兴奋度削减比例（保留 `1 − 该值`，不清零） |
| `refractory_base_minutes` | 10 | 不应期最短时长 |
| `refractory_range_minutes` | 50 | 不应期随恢复力缩短的最大幅度 |
| `refractory_flaccid_start` | 0.1 | 不应期起始疲软因子 |
| `ejaculation_decay_per_minute` | 10 | 射精欲线性衰减速度 |

文件按后缀 `arousal.toml` 识别（插件默认层 + mod 层字段级 deepMerge）。

### 刺激来源表（`data/default/stimulus.toml`，mod 可覆盖）

每个来源一条 `[stimulus.<name>]`：

```toml
[stimulus.general_lust]
kind = "event"                  # event | continuous | modifier
intensity_unit = "lust_delta"   # 来源自己的自然量纲（文档性）
arousal = { curve = "saturate", half = 60, cap = 4 }   # 兴奋度换算
ejaculation = { weight = 0.15, cap = 100 }              # 射精欲换算
stays_in_lust = true            # A 渐进迁移元数据：true = 该来源目前仍由欲情写入路径产生强度
```

- 兴奋度换算：`linear` → `min(cap, scale × x)`；`saturate` → `cap × (1 − e^(−x/half))`。
- 射精欲换算：`x × weight`，受可选 `cap` 限制。负强度按 0 处理。
- `modifier` 类来源不产生刺激（只表示修正类来源，如天赋/刻印）。
- 部位覆盖：`tags.part = "3"`（阴茎）时射精欲权重取 1.0。

v1 来源：`general_lust`、`body_feel`、`served_p`、`self_p`、`bondage_tick`、`sm_pain`、`aphrodisiac`、`orgasm_afterglow`、`mark_baseline`（数值为占位，待标定）。

## 管线

```
刺激 addStimulus(charId, { source, intensity, tags? })
  → 兴奋度 += 换算点（钳 0..arousal_max）；男性同时 射精欲 += 射精权重
  → E = 兴奋度 × 疲软因子（不应期内 0.1 → 1 线性回升）
  → 硬度 gf = 最大硬度 × E / 100
  → 插入三档：> 550 正常；400–550 需辅助（500–550 现实未定义，取保守值）；< 400 不可插入
  → 射精欲 ≥ 有效上限 → ejaculation_check（忍耐判定 → shoot）
  → shoot：精液记录/避孕套/事件/状态更新 → 射精欲归零、兴奋度 ×0.5、进入不应期
```

- **时间衰减**：挂 `game:time_advanced`，全员（含 NPC）生效，时停冻结实体跳过。兴奋度指数衰减，射精欲线性衰减到 0。
- **不应期**：时长 `refractory_base_minutes + (1 − 恢复力/100) × refractory_range_minutes`（10–60 分钟），写 `action_info.refractory_start/refractory_until`（绝对游戏分钟）。不应期只压勃起换算（疲软因子），**不改兴奋度、不阻止射精**（射精判定只看射精欲）。
- **射精判定不看疲软**：不应期/疲软不阻止射精（用户裁定）。
- **全员自动**：H 中任意角色射精欲满都会标记 `shouldEjaculate` 并触发射精，无玩家门控。

## 性功能特征（body-shape）

`持久度` / `恢复力` 是 body-shape 阴茎特征（0–100，生成时截断正态 N(50, 15²)，不随年龄成长）：

| 特征 | 作用方 | 作用 |
|---|---|---|
| `持久度` | h-arousal | 有效射精欲上限 = 基准 × (0.5 + 持久度/100) |
| `恢复力` | h-arousal | 不应期总长（越高越短） |

h-arousal 只通过 body-shape 公共 API `getSnapshot` 读取，不拥有数值。

## v1 接线状态（A 渐进）

| 来源 | 接线 |
|---|---|
| `general_lust` | ✅ 自动：h-core 结算的欲情正向增量经状态写入观察点转成刺激 |
| `bondage_tick` / `aphrodisiac` | ✅ 双写：保留 erArk 的欲情写入，同时投递刺激（`stays_in_lust = true`；完全搬出欲情待标定） |
| `body_feel` / `served_p` / `self_p` / `sm_pain` / `orgasm_afterglow` / `mark_baseline` | ⏳ 表项已就绪、暂无调用方；内容层可用 `add_stimulus` effect 手动投递 |

`add_stimulus` effect：`{ type = "add_stimulus", params = { source = "general_lust", intensity = 30, tags? } }`。

## 前提

| 前提 | 语义 |
|---|---|
| `HUNGRY_FOR_H` | 演员兴奋度 ≥ `hungry_for_h_threshold`（只提供信号，不切 H 模式） |
| `PENIS_INSERTABLE_NORMAL` | 当前绝对硬度 > 550 gf |
| `PENIS_INSERTABLE_ASSISTED` | 当前绝对硬度 400–550 gf |
| `PENIS_NOT_INSERTABLE` | 当前绝对硬度 < 400 gf |
| `pl_penis_semen_dirty` / `pl_penis_not_semen_dirty` | 玩家阴茎是否有精液污浊 |

「演员」= 求值上下文的 `sourceId`（NPC AI 中被判定的角色），缺省回退玩家。

## Effect 类型

| effect | 说明 |
|---|---|
| `ejaculation_check` | 射精欲 ≥ 有效上限 → 忍耐判定（概率由技巧等级与忍耐次数决定）→ `shoot` |
| `ejaculate` | 直接 `shoot`（params: `level?`、`positionId?`） |
| `force_ejaculate` | 跳过上限与忍耐判定强制 `shoot`（原 `stop_endurance_shoot`） |
| `clean_penis_semen` | 清洗玩家阴茎精液标记 |
| `clear_body_semen` | 清空指定部位（`params.partId`）或全部体表精液 |
| `dirty_reset_in_shower` | 淋浴清洗（阴道/子宫/后穴/胃保留部分精液） |
| `record_shower_time` | 记录淋浴时间 |

## 射精与精液管理（原 h-ejaculation 手册内容）

- **shoot 是唯一射精实现**（合并原 `eja_climax` / `eja_shoot` 的重复后处理）：精液量计算 → 部位/被射者 → 避孕套或精液追踪 → `h:shoot`（await）→ h_state 更新 → 精液扣减/首射标记 → 射精欲归零、兴奋度削减、不应期。
- **射精部位**：优先被射者 `h_state.insert_position`（经 `insertPositionToBodyCid` 映射），无目标回退自己，再回退 6（阴道）。
- **精液量公式**：基础 small/normal/strong = 10/20/50 × 随机 0.8–1.2；normal/strong 再 ×（忍耐次数+1），small 不乘；再乘榨精能力、每日首射 ×2、精力剂 ×2、积攒精液 ×2、浓厚精液 ×2，且不超过剩余精液；精液 ≤ 2ml 只流前列腺液、不走射精流程（也不进入忍耐判定）。
- **体表精液**：`body_semen[surface_id] = [0, 当前ml, 等级, 总ml]`（只存数字键；部位定义/容量/淋浴保留/吸收见 h-core 的 `body-parts.toml`），等级按百分位阈值。可吸收部位在 H 场景每次行动结束（`game:execution_end`）按行动耗时结算，时停冻结的角色跳过（不是全局每 5 分钟 tick）。
- **避孕套**：槽位 13 有效时精液记入 `h_state.condom_count` 并清槽（与 `take_condom_off` 共用 `removeCondom`）。
- **事件**：`h:shoot` `{ character, target, amount, position, condom }`（await 后才返回）。
- **睡眠**：每个角色睡醒时射精欲清零、`day_first_shoot_semen = true`（见 `docs/sleep-system.md`）。

## 与其他系统的交互

| 系统 | 交互 |
|---|---|
| h-core | `h_state` 生命周期、`patchHState`、状态写入观察点（`registerStateWriteHook`）、二段结算触发 `ejaculation_check` |
| body-shape-system | 最大硬度/持久度/恢复力；`getErection` 把 E 作为假想 S 传给 `resolvePenis` 派生当前尺寸/硬度。**h-arousal 不回写 body-shape 的 `相对硬度`**：`body_shape.*` 条件路径读的是存储 S（导入初值或显式 `setRelativeHardness`），需要实时勃起请用 `PENIS_INSERTABLE_*` 前提 |
| sleep-system | 睡醒重置射精欲/首射标记 |
| h-npc-ai | 前提求值带 `sourceId`（演员）；AI 决策与 H 内行为 |
| h-time-stop | 衰减跳过冻结实体；射精实时结算 |
| counter-system / h-pregnancy | 消费 `h:shoot` 事件 |
| h-mark / h-bondage | 副作用与欲情写入；刻印副作用写 `欲望` 能力（修复原写错 `abilities['欲情']` 的 bug） |

## API

见 `docs/plugin-author-guide.md` 的 `arousal` 命名空间（刺激、勃起、不应期、射精欲、精液）。
