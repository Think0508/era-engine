# h-time-stop — 时停系统

> 完全对齐 erArk 时停语义（realtime_settle.py / default.py / character_behavior.py），素质门槛决策见 ADR-0015（含 2026-08-16 演进记录）。

## 概念

- **资源**：精力。⚠️ **双绑定键**（2026-08-15 审计）：读取走 `[bindings.h-time-stop].sanity`，扣费通道走 `[bindings.sleep-system].sanity`（consume_sanity）——**两个键都必须绑定**（通常同值 `"精力"`），漏绑时插件加载期 warning + 时停指令不可用：
  ```toml
  [bindings.h-time-stop]
  sanity = "精力"
  [bindings.sleep-system]
  sanity = "精力"
  ```
- **激活**：`time_stop_on` 指令（前提：**窄域时停素质**、精力>0、疲劳≤84、未时停）。激活时全场 `sp_flag.unconscious_h=3`（unnormal bit6 深度无意识置位），游戏时间冻结。
- **行动扣费**：时停中任何行动按耗时×2 扣精力（至少 1，截断到当前值），归零自动解除时停（完整 TIME_STOP_OFF 链）。
  ⚠️ **域归属（2026-09-23 Item 1 修复）**：费用与归零中断判据读的是**裸精力**（`getRawForPlugin`），
  而不是有效值——扣费走 `consume_sanity`（读裸值 + 把扣减夹到裸值），算费用的操作数必须与扣的操作数同域；
  读有效值时「裸精力 0 + 临时『精力 +100』」会算出扣不动的费用（`min(cost, 0) = 0`），
  有效值永不 ≤0 → **时停永不中断也永不计费（免费时停）**。
  门槛前提 `SANITY_POINT_G_0`（能否开时停）仍读**有效值**——那是判定、不是扣减，临时 buff 帮达标。
- **绝顶累积**：H 中绝顶在时停期间累积到 `h_state.time_stop_orgasm_count`（h-core settleOrgasm 门控承担——⚠️ 不监听 h:orgasm，监听会双结算），解除时一次性释放（累积≥3 触发超强绝顶，全场 `time_stop_release` 置位）。
- **关闭链（2026-08-16 复刻）**：对齐 erArk 1244→1246→**536**→1242→527——清搬运/自由 → **恢复玩家 H 中目标**（h-npc-ai `recoverFromUnconsciousH` mode='time_stop'：行为终止/semen+cloth 二段/**严重骚扰实行判定（600 阈值）+ 陷落三分支**/时间+5）→ 快照恢复无意识标记（unnormal 重算）→ 绝顶解放。
- **门槛（2026-08-16 grill 定案 + 审查修正）**：`PRIMARY_TIME_STOP`=窄域时停素质（经验解锁：时姦经验 124≥50）；`INTERMEDIATE_TIME_STOP`/`TIME_STOP_JUDGE_FOR_MOVE`=广域时停素质（124≥200；原含"无意识绝顶经验 78≥10"——78 只写給目标/NPC，玩家恒 0 即死门槛，审查修正删除）；`ADVANCED_TIME_STOP` 恒 false（318 未实装）。窄域时停中**不可移动**（move 指令补 `TIME_STOP_JUDGE_FOR_MOVE` 前提）。
- **搬运/自由**：carry_target（搬运目标随玩家到达——`map:arrived` 经 `map.teleport(reason:'time_stop_carry')` 同步）、free（目标自由活动，扣 50 精力）。⚠️ **free 为半成品**（2026-08-15 标注）：效果+前提已注册，但 NPC 侧"自由活动"的 AI 豁免未实现（npc-ai 跳过集无 freeTargetId 豁免，目标仍被冻结）；无默认指令暴露本效果（erArk 原指令未实装已砍）。
- **自动时停移动**：UI 开关（指令栏 Ex_COM）。开启后普通场景移动自动 时停on→瞬移→时停off（完全静默，时间不前进，扣精力；**需广域时停素质**）。
- **地图旅行暂停同步（2026-12-29）**：时停冻结期间经 map 公共 API `pauseTravel(atMinutes)` 暂停旅行结算——冻结期不产生 `map:arrived`；暂停中 `startTravel` 返回结构化失败 `travel_paused`（不落状态/事件）。解除时 `resumeTravel(atMinutes)` 按暂停到恢复的游戏时钟差平移在途 `startedAt`/`arriveAt`（保持剩余时长；对暂停时已到期的旅行在恢复时刻再到达，不向过去回填事件）。**读档同步契约**：`h-time-stop` provider 只恢复自己的 `timeStopActive`/`frozenTime` 等字段，`map-travel-pause` provider 只持久化/恢复自己的存档段且 restore 不写地图暂停；地图暂停由 `map-system` 的**唯一** restore hook `map-travel-pause-reconcile`（order 50，早于地图恢复 hook order 100）调用 `syncTravelPauseState` **直接设定**一次、绝不平移已保存的旅行时间轴。裁决优先级固定：**`h-time-stop` 存档段存在且 `timeStopActive` 为 boolean 时该值权威**（`true` 用有效 `frozenTime` 分钟、否则存档当前时间作 `pausedAt`；`false` 为未暂停；时停拥有时间冻结权）→ 否则回退 `map-travel-pause` 段的 boolean `paused`（无 h-time-stop 时手动地图暂停仍可往返，`pausedAt` 取有效值否则存档当前时间）→ 两者都不存在则未暂停。因此结果与 provider 注册顺序无关；四种保存/运行时暂停组合下加载的 `startedAt`/`arriveAt` 保持不变，之后 `resumeTravel` 只按“保存的暂停时刻 → 实际恢复时刻”的差值平移。暂停中读档恢复保留 `arriveAt <= now` 的冻结旅行（不提前判到达）。所有转为未激活的路径（正常关闭、精力归零自动中断、缺失玩家强制解除、幂等 `doTimeStopOff`）都会同步恢复/清理地图暂停状态。
- **无意识精液叙事（2026-12-11 迁移）**：时停/睡奸中射精记 `dirty.body_semen_in_unconscious`（引擎部位编号），醒来由 `settle_unconscious_semen_and_cloth` 发出叙事事件 **`h:unconscious_cum_on_body`**（`params.part` / `params.level`）；文本由 narrative-system 按块选择，**内容待补**（事件声明在 h-npc-ai 默认层，mod 可写块覆盖）。

## 数据

- 指令：插件默认层 `data/default/instructions/time_stop.toml`（6 条：time_stop_on/off/off_in_h/carry_target/stop_carry_target/**time_stop_h 时停奸**），mod 可 override
- 前提：TIME_STOP_ON/OFF、SANITY_POINT_G_0、PRIMARY/INTERMEDIATE/ADVANCED_TIME_STOP（门槛，见 ADR-0015）、TIME_STOP_JUDGE_FOR_MOVE（移动门控）、PL_NOT_BAGGING_CHARA（自注册，confinement 同语义）、搬运/自由全套、时停解放前提（self/target_time_stop_orgasm_relase）
- 存档：时停开关/冻结时刻/无意识快照/时长统计随存档（gameState provider `h-time-stop`）；地图旅行暂停状态随存档（provider `map-travel-pause`），读档由 map-system 单一 restore hook `map-travel-pause-reconcile`（order 50）按 `h-time-stop.timeStopActive` 优先的规则幂等直设

## 与其他系统交互

| 系统 | 交互 |
|------|------|
| h-core | 时停门控（settle-gate）、judge_check +9999、绝顶释放 effect、**恢复判定（严重骚扰 calcJudge + getFallLevel API，2026-08-16）** |
| h-npc-ai | **536 恢复链（recoverFromUnconsciousH mode='time_stop'，2026-08-16）**；无意识醒来精液口上触发 |
| sleep-system | consume_sanity 扣费（计入今日消耗→睡眠精力成长）、add_small_sanity_point 恢复 |
| map-system | moveStart 瞬移改道（可选集成，try/catch 降级）；**move 指令前提门控（TIME_STOP_JUDGE_FOR_MOVE 补丁）**；`pauseTravel`/`resumeTravel` 冻结与平移在途旅行，`syncTravelPauseState` 由单一 restore hook 按 `h-time-stop` 段优先完成读档协调 |
| npc-ai-system | 跳过集（unconscious 冻结，不结算）；时停中不生成路人（spawn 守卫） |
| random-event-system | 时停中不触发玩家随机事件（守卫） |
| follow-system | 冻结角色不跟随；搬运目标随玩家移动 |
| dialogue-system | 无意识屏蔽（时停目标只出 unconscious 口上）；时停中 enter/greet 叙事静默（narrative 事件由 dialogue-system 的 `map:arrived` 监听发出） |
| combat-base | 时停中拒战（冻结敌人不可战） |
| status/hunger | hour_changed tick/进食时停守卫（冻结世界不被污染） |
| h-arousal/h-pregnancy | 精液吸收/涨奶时停守卫（realtime 家族冻结）；**无意识射精部位记录（body_semen_in_unconscious，2026-08-16）** |
| narrative-system / h-npc-ai | **无意识醒来精液叙事事件 `h:unconscious_cum_on_body`（事件声明在 h-npc-ai，文本由 narrative 选块，内容待补）** |
| realtimeSettle | core 冻结规则（插件谓词注册）——时停中疲劳/饥饿/尿意等不结算（erArk realtime_settle.py:306） |

## 已知缺口（半成品标注）

- **spawn pending 路径**（2026-08-15 复查轮 3 登记）：`command-executor.processPendingSpawns`（任务/脚本生成的待生成角色）无时停守卫——时停中 spawn_condition 满足时会生成清醒角色。当前无 mod 数据触发该路径；触发需 mod 自定义 spawn_condition。
- **时停中结束 H 丢绝顶累计**：endHScene 清 h_state 整包（master-todo 已登记，修复方向=endHScene 时停守卫转存）。
- **时停中射精不冻结**（既有登记）：`ejaculation_check` / `shoot` 实时结算。
- **群交 applyGroupSexRealtimeTick 无守卫**（2026-08-15 登记）：需群交模式在时停中开启才可达（群交模式当前仅脚本可开），直写羞耻/心理绕过心理门控。
- **free 自由活动 AI 豁免未实现**（2026-08-15 登记）：npc-ai 跳过集无 freeTargetId 豁免。
- **时停中 spawn 的新角色不冻结**（快照外，2026-08-16 登记）：time_stop_off 只恢复快照内角色。

## 前提速查（mod 作者）

| 前提 | 语义 |
|------|------|
| TIME_STOP_ON / TIME_STOP_OFF | 时停激活 / 未激活 |
| SANITY_POINT_G_0 | 精力 > 0（**有效值**——门槛判定；费用/中断走裸值，见上「域归属」） |
| PRIMARY_TIME_STOP / INTERMEDIATE_TIME_STOP / ADVANCED_TIME_STOP | 窄域时停 / 广域时停 / 精确时停（未实装恒 false） |
| TIME_STOP_JUDGE_FOR_MOVE | 时停中可移动（需广域时停；move 指令前提） |
| PL_NOT_BAGGING_CHARA | 玩家未在装袋搬运（confinement 同语义，本插件自注册） |
| NOT_CARRY_ANYBODY_IN_TIME_STOP / CARRY_SOMEBODY_IN_TIME_STOP / TARGET_IS_CARRIED_IN_TIME_STOP | 搬运状态 |
| NOBODY_FREE_IN_TIME_STOP / SOMEBODY_FREE_IN_TIME_STOP / SELF_FREE_IN_TIME_STOP / TARGET_FREE_IN_TIME_STOP（+ NOT 变体） | 自由活动状态 |
| self_time_stop_orgasm_relase / target_time_stop_orgasm_relase | 时停解放状态（口上情境加权） |
