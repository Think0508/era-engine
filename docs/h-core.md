# H 核心系统（h-core）

## 做什么

H 系统的总控。提供 H 指令的结算公式（判断/好感/信赖/状态值/绝顶判定/体力气力）、H 场景的进入和退出管理、口上聊天结算。所有 H 子系统（射精/妊娠/刻印等）经 h-core 注册的 effect 类型与 API 协作。

前提（Premise）系统已并入条件引擎统一管理（2026-08-13 合并）——前提注册/求值走 `engine.premises.*`（见 `docs/premises.md`），本插件不再暴露 `registerPremise`/`evaluatePremises`。

## 关键概念

- **结算公式**：`calcJudge(judgeBase, favorability, trust, charId?, judgeClass?) → JudgeResult`——综合好感度、信赖、当前状态、绝顶值判定成功/失败程度；`judge_class` 查 hConfig `[judge.adjustments]` 表叠加修正
- **部位目录**：`data/default/body-parts.toml` 是 H 部位编号的唯一来源（`surface_id` 身体表面/`feel_id` 快感/`insert` 插入键、容量、淋浴保留、吸收），由 h-core 加载；mod 可在 `definitions/body-parts.toml` 按 key 覆盖。`body_semen` 只存数字 `surface_id`，中文名仅显示。
- **H 状态（h_state）**：角色运行时字段（`H_STATE`，定义在 `h-core/types.ts`），含插入位/体位、绝顶相关、射精与二段结算字段，以及少量跨插件扩展字段（群交模板、隐奸发现度、装睡、逆推、调教助手——每个字段的 owner 见类型注释）。**生命周期与字段写入唯一归 h-core**：其他插件禁止 `ch.h_state = ...` 或 `ch.h_state.field = ...`，用 `h-core/h-state.ts` 的类型化函数（`getHState/ensureHState/patchHState/clearHState`，也可经同名 API）。契约测试：`h-core/h-state-contract.test.ts`
- **effect 类型**：h-core 在 onLoad 注册全部 H 结算 effect（judge_check / settle_favorability / settle_trust / settle_state / settle_hp_mp / tech_adjust / pain_* / feel_by_sex / pl_p_adjust / h_start_h / h_end_h / h_orgasm_check / orgasm_edge_on/off / cloth_* / body_item_* / vibrator_* / apply_lubricant / apply_aphrodisiac / apply_instant_toy / give_gift / chat_settle / talk_add_adjust / h_experience / release_time_stop_orgasm 等）——注册集中在 `src/plugins/h-core/effects/` 各域模块（2026-08-15 E2 拆分）
- **服装**：衣物归 `clothing-system`（见 `docs/clothing-system.md`）。h-core 的 `cloth_*` 效果只是对 clothing 的 stash/unstash 包装；H 开始自动脱内衣（暂存），H 结束穿回。旧前提名（WEAR_BRA 等）保留，数据源改为 clothing API。
- **射精欲读写**：h-core 不直接碰 `base['射精欲']`，读写全部走 h-arousal 公共 API（`arousal` namespace 的 `getEja / setEja / addEja / getEjaculationLimit`，注册于 `src/plugins/h-arousal/index.ts`，未启用时静默降级）。例外：前提求值是同步只读路径（`premise-instruct.ts` 的 `PL_EJA_POINT_*` / 精液前提直接读 base），不在此规则内
- **状态写入观察点**：`h-core/settle/state-settle.ts` 的 `registerStateWriteHook(fn)` / `notifyStateWrite(char, state, delta)`——`settleOneState` 每次实际写入状态后通知观察者（delta = 钳制后的实际增量）。观察者错误被隔离并上报，不阻断结算。h-arousal 据此把欲情的正向增量转成 `general_lust` 兴奋度刺激（`registerLustStimulusHook`，onEnable 注册一次）。

## Mod 作者使用

用前提（`engine.premises`）控制 H 指令的条件，用 effect（如 `h_start_h`/`settle_state`）驱动 H 结算。自定义结算走 mod 专属插件注册新 effect 类型。

## API（见 `docs/plugin-author-guide.md`）

```
ctx.api.call('h-core', 'startHScene', allyId, targetId)             → void
ctx.api.call('h-core', 'endHScene', allyId)                          → void
ctx.api.call('h-core', 'getLevel', value, thresholds?)              → number（getLevel 语义见 entity-utils.ts）
ctx.api.call('h-core', 'calcFavorability', charId, baseValue)       → number（好感结算，读角色状态/素质修正）
ctx.api.call('h-core', 'calcTrust', charId, durationMinutes)        → number（信赖结算，读角色状态/素质修正）
ctx.api.call('h-core', 'calcJudge', judgeBase, fav, trust, charId?, judgeClass?) → JudgeResult
ctx.api.call('h-core', 'getFavorabilityLevel', value)               → { level, judgeAdd }
ctx.api.call('h-core', 'getTrustLevel', value)                      → { level, judgeAdd }
ctx.api.call('h-core', 'settleState', charId, state, baseValue, timeCost, opts?) → 状态值结算（settleOneState 管线）
ctx.api.call('h-core', 'getHState', charId)                    → H_STATE | null（只读，不创建）
ctx.api.call('h-core', 'ensureHState', charId, init?)           → H_STATE | null（缺失时创建并合并 init）
ctx.api.call('h-core', 'patchHState', charId, patch)            → boolean（仅已存在时合并字段）
// 插件代码优先直接 import { patchHState } from '../h-core/h-state'（类型化；plugin.toml 需声明 h-core 依赖）
ctx.api.call('h-core', 'clearHState', charId)                   → boolean（清除单个角色的 H 状态）
```

前提所有权：一个前提只有一个语义 owner。已实装系统的前提由该系统注册；h-core 的 `pendingFalse` 只允许保留“owner 尚未实装”的占位。完整启动后不得有 `premise-dup` 警告（契约测试：`premise-ownership.test.ts`）。

前提注册/求值：`ctx.api.call('engine', 'premises.register/evaluate', ...)`（`docs/premises.md`）。

## Override 规则

effect 类型注册后注册覆盖前注册（`docs/mod-override.md` §运行时 override）。mod 专属插件可覆盖 h-core 的 effect 类型；前提 handler 经 `engine.premises` 后注册覆盖前注册。
