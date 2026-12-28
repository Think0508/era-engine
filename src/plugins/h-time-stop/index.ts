// 注释：h-time-stop 插件——时停系统，完全对齐 erArk
// 全局时停模式 + 精力消耗（consume_sanity 通道，按行动时长扣费）+ 归零自动中断 +
// 时停总时长统计 + 等级门槛（窄域/广域时停素质，经验解锁）+ 移动门控 + 时停奸
//
// 版本沿革：
// - HEAD（2026-08-15 复查 3 轮）：TSP→精力统一、自动时停移动、搬运跟随、realtimeSettle
//   冻结谓词、各插件时停守卫、时长统计、全场 release 置位、绝顶门控（h-core settleOrgasm 承担）
// - 2026-08-16 grill 复刻增量：① 等级门槛（窄域/广域时停素质经验解锁，修正 ADR-0015 的
//   "无门槛"决策——gain.needs 机制解决了 erArk 无获得途径问题）② 移动门控（move 指令补
//   TIME_STOP_JUDGE_FOR_MOVE 前提，窄域时停中不可移动）③ 536 恢复链（关闭时 H 中目标
//   醒来判定，经 h-npc-ai recoverFromUnconsciousH mode='time_stop'）④ 时停奸指令
//   （5214 语义，叙事与睡奸区分）⑤ 无意识精液记录+醒来口上（h-arousal +
//   talk-common 默认层数据）⑥ unnormal bit6 深度无意识位维护
//
// ⚠️ 关键正确性（2026-08-15 审计）：不监听 h:orgasm 累积——时停门控角色不发 h:orgasm
// （h-core settleOrgasm 门控承担累积），监听会把正常结算的绝顶再累计一次 → 解除时双结算

import { conditionEngine } from '../../core/condition-engine'
import type { PluginContext, GameContext } from '../../core/types'
import type { EngineApi } from '../../core/engine-api-types'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { entitySystem } from '../../core/entity-system'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { patchHState } from '../h-core/h-state'
import { errorReporter } from '../../core/error-reporter'
import { bindingResolver } from '../../core/binding-resolver'
import { registerGameStateProvider } from '../../core/save-system'
import { getEntityAttr, ATTR } from '../../core/entity-utils'
import { registerBodySettleFreezeRule } from '../../core/realtime-settle'

let timeStopActive = false
let timeStopDuration = 0  // 注释：时停总时长（分钟，erArk achievement.time_stop_duration）
let frozenTime: { minute: number; hour: number; day: number; month: number; year: number } | null = null
// 注释：自动时停移动开关（Task 3）——开：未时停的普通移动自动执行 时停on→瞬移→时停off 循环（完全静默）
let autoTimeStopMove = false
// 注释：sanity 绑定懒校验标记（2026-08-15 审计 C-I-1）——首次开时停时检查并提示一次；
// 放使用点而非 onEnable：插件全局加载，不用时停的 mod（如 example-mod）不该收到加载期噪音
let sanityBindWarned = false

// 注释：时停前无意识快照（★3 修复（第六轮））——time_stop_on 全图覆写 unconscious_h=3，
// 原 time_stop_off 全清 0 会把睡奸标记(1)/催眠(4-7)静默抹掉（催眠需重新催眠、睡奸标记丢失
// 且 settleSleepH 因 !==1 永久早退）——off 时恢复时停前的值。
// ⚠️ 2026-08-14 审查：原为 onLoad 闭包局部变量——时停中存档（非 H 时停可行）读档后
// off 无快照 → 角色永久冻结。提升模块级 + 随存档 provider 序列化。
let prevUnconscious = new Map<string, number>()

// ── 共享读取 ──

function getTargetId(ctx: any): string | null {
  return ctx.selectedCharacterId ?? ctx.uiStore?.selectedCharacterId ?? null
}

function getSelfId(ctx: any): string | null {
  return ctx.gameStore?.player?.id ?? ctx.sourceId ?? null
}

function getPlayerId(): string | null {
  return gameContext.getContext().player?.id ?? null
}

// 注释：时停精力读取（TSP → 精力统一，2026-08-15）——走 bindings
// （bindings.toml [bindings.h-time-stop].sanity → mod 实际属性，如 精力；
// 扣费通道走 [bindings.sleep-system].sanity（consume_sanity 效果）——双绑定键，
// 通常同值，见 docs/h-time-stop.md）
function getStamina(charId: string): number | null {
  const v = bindingResolver.getForPlugin('h-time-stop', charId, 'sanity')
  return typeof v === 'number' ? v : null
}

// 注释：时停精力**裸值**读取（2026-09-23 Item 1 修复，用户裁定）——费用与中断判据必须与
// **扣减通道同域**：扣费走 consume_sanity（sleep-system/index.ts:75 读裸值、:85 `down = min(amount, 裸值)`）。
// 修复前两者读有效值：裸值 0 + 临时「精力 +100」→ 有效值 100 → cost = min(max(t×2,1),100) > 0
// → 扣减被夹成 min(cost, 0) = 0 → 有效值永不 ≤0 → **时停永不自动中断、也永不计费（免费时停）**。
// 域归属：费用/中断是「读出来就写回去」的读-改-写对（读的域 = 扣的域），故取裸值；
// 而 SANITY_POINT_G_0 这类**门槛判定**与公开 API 仍读有效值（临时 buff 帮达标，见下）。
function getStaminaRaw(charId: string): number | null {
  const v = bindingResolver.getRawForPlugin('h-time-stop', charId, 'sanity')
  return typeof v === 'number' ? v : null
}

// 注释：时停精力成本公式（erArk realtime_settle.py:412-415）：
// cost = min(max(true_add_time × 2, 1), currentStamina)
function calcTimeStopCost(timeCost: number, cur: number): number {
  return Math.min(Math.max(timeCost * 2, 1), cur)
}

function getTalentOf(charId: string | null | undefined, talentId: string): number {
  if (!charId) return 0
  const ch = entitySystem.get('character', charId) as any
  return ch?.talents?.[talentId] ?? 0
}

// 注释：获取角色的时停标记
function getUnconsciousH(charId: string): number {
  const ch = entitySystem.get('character', charId) as any
  return ch?.sp_flag?.unconscious_h ?? 0
}

// 注释：unnormal_flag bit6 = 深度无意识（含时停，erArk NORMAL_6 :1051）；bit5 = 睡眠。
// time_stop_on 全员置 bit6（erArk 1241 → settle_chara_unnormal_flag(6)）；
// off 按快照恢复后重算：恢复 1（睡奸）→ bit5|6；恢复 0（清醒）→ 清 bit5|6；
// 其他值（醉酒2/催眠4-7）→ 各自系统管理，不触碰
const UNNORMAL_BIT5_SLEEP = 0x10
const UNNORMAL_BIT6_DEEP = 0x20

function setUnnormalDeep(ch: any): void {
  if (!ch?.sp_flag) return
  ch.sp_flag.unnormal_flag = (ch.sp_flag.unnormal_flag ?? 0) | UNNORMAL_BIT6_DEEP
}

function recalcUnnormalAfterRestore(ch: any, unconsciousH: number): void {
  if (!ch?.sp_flag) return
  const cur = ch.sp_flag.unnormal_flag ?? 0
  if (unconsciousH === 1) {
    ch.sp_flag.unnormal_flag = cur | UNNORMAL_BIT5_SLEEP | UNNORMAL_BIT6_DEEP
  } else if (unconsciousH === 0) {
    ch.sp_flag.unnormal_flag = cur & ~(UNNORMAL_BIT5_SLEEP | UNNORMAL_BIT6_DEEP)
  }
  // 2/4-7 不触碰（醉酒/催眠系统管理）
}

// 注释：地图旅行时钟协调（跨插件只走 map 公共 API）——时停开始暂停旅行结算，
// 结束时按当前时钟差恢复并平移在途 ETA，保证冻结期间不抵达且剩余时长不丢。
function reportMapClockSyncError(err: unknown): void {
  errorReporter.report({
    source: 'h-time-stop',
    severity: 'warning',
    message: `时停地图旅行时钟同步失败：${err instanceof Error ? err.message : String(err)}`,
    suggestion: '检查 map-system 是否已注册 pauseTravel/resumeTravel/syncTravelPauseState API',
  })
}

function syncMapTravelClock(paused: boolean): void {
  const method = paused ? 'pauseTravel' : 'resumeTravel'
  if (!apiSystem.has('map', method)) return
  try {
    const at = gameTimeToTotalMinutes(gameContext.getContext().time)
    apiSystem.callSync('map', method, at)
  } catch (err) {
    reportMapClockSyncError(err)
  }
}

function syncMapTravelPauseOnLoad(paused: boolean, pausedAtMinutes: number): void {
  if (!apiSystem.has('map', 'syncTravelPauseState')) return
  try {
    apiSystem.callSync('map', 'syncTravelPauseState', paused, paused ? pausedAtMinutes : undefined)
  } catch (err) {
    reportMapClockSyncError(err)
  }
}

// 注释：关闭时停完整链（1244清搬运→1246清自由→536恢复H目标→1242恢复标记→527绝顶解放）——
// 效果注册与精力归零强制中断共用（erArk realtime_settle.py:513-517 强制中断走完整 TIME_STOP_OFF 链）
async function doTimeStopOff(quiet = false): Promise<void> {
  if (!timeStopActive) {
    // 幂等：时停已不活动时也清掉可能残留的地图暂停状态
    syncMapTravelClock(false)
    return
  }
  timeStopActive = false
  frozenTime = null
  // 注释：清搬运 + 清自由（对齐 1244 + 1246）
  for (const ch of entitySystem.getAll('character')) {
    const c = ch as any
    if (c.time_stop_data) { c.time_stop_data = {} }
  }

  // 注释：536——恢复玩家 H 中的目标（对齐 erArk default.py:7166-7186 RECOVER_FROM_UNCONSCIOUS_ADD_ADJUST，
  // 必须在 1242 清标记之前执行——目标仍 unconscious_h==3，h-npc-ai recover 内部做醒来结算
  // （行为终止/semen+cloth 二段/继续H判定/时间+5））
  const playerId = getPlayerId()
  const player = playerId ? entitySystem.get('character', playerId) as any : null
  const targetId = player?.h_state?.target_character_id ?? null
  if (playerId && targetId && player?.h_state?.is_h && getUnconsciousH(targetId) === 3) {
    try {
      await apiSystem.call('h-npc-ai', 'recoverFromUnconsciousH', playerId, undefined, { mode: 'time_stop' })
      // recover 已将目标 unconscious_h 清 0（handleNpcInstructCondition 复位）——
      // 从快照剔除，防止下面快照恢复把时停前旧值写回
      prevUnconscious.delete(targetId)
    } catch (err) {
      errorReporter.report({
        source: 'h-time-stop',
        severity: 'warning',
        message: `时停关闭恢复 H 目标失败：${err instanceof Error ? err.message : String(err)}`,
        suggestion: '检查 h-npc-ai 插件是否已加载（recoverFromUnconsciousH API）',
      })
    }
  }

  // 注释：恢复时停前无意识值（★3 修复——原全清 0 抹掉睡奸/催眠标记）。
  // ★3 边缘修复（第七轮）：只恢复快照内角色——时停中 spawn 的新角色不在快照，
  // 不触碰其标记（原 `?? 0` 会把新角色带的无意识标记抹成 0）
  for (const ch of entitySystem.getAll('character')) {
    const c = ch as any
    if (c.sp_flag && prevUnconscious.has(c.id)) {
      c.sp_flag.unconscious_h = prevUnconscious.get(c.id) ?? 0
      // 注释：unnormal bit5/6 按恢复值重算（对齐 erArk 1242 → settle_chara_unnormal_flag(6)；
      // 恢复 1=睡奸 保持 bit5|6，恢复 0=清醒 清位）
      recalcUnnormalAfterRestore(c, c.sp_flag.unconscious_h)
    }
  }

  // 注释：绝顶释放（对齐 527 / erArk TIME_STOP_ORGASM_RELEASE，default.py:6764-6800）
  for (const ch of entitySystem.getAll('character')) {
    const c = ch as any
    // 注释：时停解放标记全场置位（最终审查 I-2——erArk default.py:6678
    // TIME_STOP_ORGASM_RELEASE 对全场无条件 time_stop_release=True；
    // 原实现只有带累积的角色经 release_time_stop_orgasm 置位）
    if (c.h_state) patchHState(c.id, { time_stop_release: true })
    // 2026-08-08 修复：原只输出日志无数值——时停累计的绝顶被静默丢弃。
    // 经 effect 通道调 h-core 的 release_time_stop_orgasm（跨插件禁止直接 import），
    // 把 time_stop_orgasm_count 转成真实高潮结算（数值+事件+日志）
    if (c.h_state?.time_stop_orgasm_count && Object.keys(c.h_state.time_stop_orgasm_count).length > 0) {
      try {
        await apiSystem.call('effect-system', 'execute', [{ type: 'release_time_stop_orgasm' }], {
          sourceId: c.id,
          _targetIds: [c.id],
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        // 注释：只静默"未注册"（插件缺失降级）；其余错误如实上报（2026-08-15 审计收紧——
        // 原按消息含 'release_time_stop_orgasm' 过滤会把 handler 内部异常一并吞掉）
        if (!msg.includes('未注册')) {
          errorReporter.report({
            source: 'h-time-stop',
            severity: 'error',
            message: `时停解放结算失败：${msg}`,
          })
        }
      }
    }
  }
  syncMapTravelClock(false)
  if (!quiet) narrativeLog.write('时间重新流动', 'system', 'h-time-stop')
}

export function onLoad(_ctx: PluginContext): void {
  // 注释：时停前提（erArk TIME_STOP_ON/OFF——读模块级状态，睡眠等指令的 TIME_STOP_OFF 前提依赖）
  conditionEngine.registerPremise('TIME_STOP_ON', () => timeStopActive)
  conditionEngine.registerPremise('TIME_STOP_OFF', () => !timeStopActive)

  // 注释：时停精力前提（erArk SANITY_POINT_G_0——玩家精力 > 0，时停内行动可行性判定）
  conditionEngine.registerPremise('SANITY_POINT_G_0', (ctx: GameContext) => {
    const playerId = ctx.player?.id ?? getPlayerId()
    if (!playerId) return false
    return (getStamina(playerId) ?? 0) > 0
  })

  // 注释：时停解放前提（2026-08-13 审计补真语义——h-config talk.situations 情境加权引用）
  // ⚠️ 注册覆盖链（2026-08-15 审计修正注释）：本处 onLoad 先注册真语义 → h-core onEnable
  // 的恒 false 占位（premise-instruct.ts）后注册覆盖 → onEnable 末尾 reg() 再次覆盖回真语义。
  // 最终正确依赖 onEnable 的 reg()——若 reg 失败（premiseRegWarned 只报一次 warning），
  // 时停解放口上（地文 180 条引用）会静默全灭。
  // self_ = 行为发起者（sourceId）；target_ = 选中/被判定者
  const releaseOf = (charId: string | null | undefined): boolean => {
    const ch = charId ? entitySystem.get('character', charId) as any : null
    return !!ch?.h_state?.time_stop_release
  }
  conditionEngine.registerPremise('self_time_stop_orgasm_relase', (ctx: GameContext) => {
    return releaseOf(ctx.sourceId ?? ctx.player?.id)
  })
  // target_time_stop_orgasm_relase（错拼别名）在 onEnable 统一注册一次，见 reg('TARGET_TIME_STOP_ORGASM_RELASE')

  // 注释：time_stop_on——开启时停（对齐 erArk 效果 1241）
  effectTypeRegistry.register('time_stop_on', (params: any, _execCtx: any) => {
    if (timeStopActive) return true
    // 注释：sanity 绑定懒校验（2026-08-15 审计 C-I-1）——首次使用时检查；绑漏时
    // SANITY_POINT_G_0 恒 false（指令不可用）+ 行动误报"精力值不足自动解除"，此处
    // 一次性指明修复路径。放使用点：插件全局加载，不用时停的 mod 零加载期噪音。
    if (!sanityBindWarned) {
      const playerId = getPlayerId()
      if (!playerId) return true  // 注释：无玩家环境（测试/前奏）不置位不报——等真实游戏环境再查
      sanityBindWarned = true
      if (getStamina(playerId) === null) {
        errorReporter.report({
          source: 'h-time-stop',
          severity: 'warning',
          message: '时停无法读取精力：mod 未绑定 sanity（读取键 [bindings.h-time-stop].sanity；扣费键 [bindings.sleep-system].sanity，两键都需配置）——时停指令将不可用',
          suggestion: 'bindings.toml 追加：\n[bindings.h-time-stop]\nsanity = "精力"\n[bindings.sleep-system]\nsanity = "精力"',
        })
      }
    }
    timeStopActive = true
    frozenTime = { ...gameContext.getContext().time }
    syncMapTravelClock(true)
    prevUnconscious = new Map()
    for (const ch of entitySystem.getAll('character')) {
      const c = ch as any
      if (!c.sp_flag) c.sp_flag = {}
      prevUnconscious.set(c.id, c.sp_flag.unconscious_h ?? 0)
      c.sp_flag.unconscious_h = 3
      // 注释：unnormal bit6 深度无意识（对齐 erArk 1241 → settle_chara_unnormal_flag(6)）
      setUnnormalDeep(c)
      if (c.h_state) {
        patchHState(c.id, { time_stop_orgasm_count: {}, time_stop_release: false })
      }
    }
    if (!params?.quiet) narrativeLog.write('时间停止了！', 'system', 'h-time-stop')
    return true
  })

  // 注释：time_stop_off——关闭时停（对齐 erArk 1244→1246→536→1242→527）
  effectTypeRegistry.register('time_stop_off', async (params: any, _execCtx: any) => {
    await doTimeStopOff(!!params?.quiet)
    return true
  })

  // 注释：unconscious_flag_to_3——单独设置角色时停状态（对齐 erArk 效果 484）
  effectTypeRegistry.register('unconscious_flag_to_3', (_p: any, execCtx: any) => {
    for (const id of execCtx._targetIds as string[]) {
      const ch = entitySystem.get('character', id) as any
      if (!ch) continue
      if (!ch.sp_flag) ch.sp_flag = {}
      ch.sp_flag.unconscious_h = 3
      setUnnormalDeep(ch)
    }
    return true
  })

  // 搬运/自由效果
  effectTypeRegistry.register('time_stop_carry', (_p: any, execCtx: any) => {
    const ids = execCtx._targetIds as string[]
    if (ids.length > 0) {
      const src = entitySystem.get('character', execCtx.sourceId) as any
      if (src) {
        if (!src.time_stop_data) src.time_stop_data = {}
        src.time_stop_data.carryTargetId = ids[0]
        narrativeLog.write(`开始搬运${(entitySystem.get('character', ids[0]) as any)?.name ?? ids[0]}`, 'system', 'h-time-stop')
      }
    }
    return true
  })

  effectTypeRegistry.register('time_stop_carry_stop', (_p: any, execCtx: any) => {
    const src = entitySystem.get('character', execCtx.sourceId) as any
    if (src?.time_stop_data) {
      delete src.time_stop_data.carryTargetId
      narrativeLog.write('停止搬运', 'system', 'h-time-stop')
    }
    return true
  })

  // ⚠️ 半成品标记（2026-08-15 审计 C-I-2）：free 目标"在时停中自由活动"的 AI 豁免未实现——
  // npc-ai 跳过集对 unconscious_h>=1 一律跳过（无 freeTargetId 豁免），被"自由"的角色仍被冻结。
  // 本效果 + 8 个自由前提已注册（mod 可用前提做口上/条件），但目标的实际自由行动待 npc-ai
  // 豁免机制（skip-registry 无反向豁免）落地。无默认指令暴露本效果（erArk 原指令已砍，未实装）。
  effectTypeRegistry.register('time_stop_free', async (_p: any, execCtx: any) => {
    const ids = execCtx._targetIds as string[]
    if (ids.length > 0) {
      const src = entitySystem.get('character', execCtx.sourceId) as any
      if (src) {
        if (!src.time_stop_data) src.time_stop_data = {}
        src.time_stop_data.freeTargetId = ids[0]
        // 注释：自由活动解锁扣 50 精力（erArk 固定 50 理智）——TSP 删除后走 consume_sanity
        // 通道（sleep-system 注册：clamp 到当前值 + 累计 today_sanity_point_cost；跨插件禁直接 import）
        await apiSystem.call('effect-system', 'execute', [
          { type: 'consume_sanity', target: 'self', params: { amount: 50 } },
        ], { sourceId: execCtx.sourceId, _targetIds: [execCtx.sourceId] })
        narrativeLog.write(`${(entitySystem.get('character', ids[0]) as any)?.name ?? ids[0]} 可在时停中自由活动`, 'system', 'h-time-stop')
      }
    }
    return true
  })

  effectTypeRegistry.register('time_stop_free_stop', (_p: any, execCtx: any) => {
    const src = entitySystem.get('character', execCtx.sourceId) as any
    if (src?.time_stop_data) delete src.time_stop_data.freeTargetId
    return true
  })
}

export async function onEnable(ctx: PluginContext): Promise<void> {
  // 注释：时停中身体实时结算冻结（复查轮 3，erArk realtime_settle.py:306 时停中疲劳不结算；
  // 时间冻结 → 疲劳/饥饿/尿意/精液/射精欲全冻结——行动推进的时间在 execution_end 回拨，
  // 但结算副作用不回滚，必须在入口拦截。core 通用机制 + 插件谓词，skip-registry 同款分层）
  registerBodySettleFreezeRule((entity: any) => entity?.sp_flag?.unconscious_h === 3)

  let premiseRegWarned = false
  const reg = async (id: string, fn: (c: any) => boolean, opts?: { intentional?: boolean }) => {
    try { await ctx.api.bind<EngineApi>('engine').premises.register(id, fn, opts) } catch (err) {
      if (!premiseRegWarned) {
        premiseRegWarned = true
        errorReporter.report({
          source: 'h-time-stop',
          severity: 'warning',
          message: "前提注册失败（h-core 未就绪？）：" + (err instanceof Error ? err.message : String(err)),
          suggestion: 'h-core plugin may not be loaded (registerPremise API) - this plugin premises will be unavailable',
        })
      }
    }
  }

  // 时停状态前提（TIME_STOP_ON/OFF 已在 onLoad 注册；T_UNCONSCIOUS_FLAG_3 由 h-core 的无意识系列注册）

  reg('UNCONSCIOUS_FLAG_3', (ctx2: any) => {
    const charId = getSelfId(ctx2); return charId ? getUnconsciousH(charId) === 3 : false
  })

  // 注释：能力等级前提（2026-08-16 修订——HEAD 版恒 true 全开放（ADR-0015"无门槛"）→
  // 改读素质门槛，grill Q2 定案；gain.needs 经验解锁解决了 erArk 无获得途径问题，见 ADR-0015
  // 演进记录）：PRIMARY = 窄域时停（可开关，不可移动）；INTERMEDIATE = 广域时停（可移动+搬运）；
  // ADVANCED = 精确时停（erArk 318 未实装 → 恒 false，无指令引用）
  reg('PRIMARY_TIME_STOP', (ctx2: any) => {
    const id = getSelfId(ctx2); return id ? getTalentOf(id, '窄域时停') > 0 : false
  })
  reg('INTERMEDIATE_TIME_STOP', (ctx2: any) => {
    const id = getSelfId(ctx2); return id ? getTalentOf(id, '广域时停') > 0 : false
  })
  reg('ADVANCED_TIME_STOP', () => false)
  // 注释：时停中移动判定（erArk TIME_STOP_JUDGE_FOR_MOVE）——时停关闭恒可移动；
  // 时停中需广域时停（erArk handle_premise_arts.py:1001-1015）
  reg('TIME_STOP_JUDGE_FOR_MOVE', (ctx2: any) => {
    if (!timeStopActive) return true
    const id = getSelfId(ctx2); return id ? getTalentOf(id, '广域时停') > 0 : false
  })

  // 注释：搬运与装袋互斥前提（erArk carry_target 前提 PL_NOT_BAGGING_CHARA）——
  // 本插件自注册（语义与 confinement-system/premises.ts:112-117 完全一致：玩家未在
  // 装袋搬运任何人，读玩家实体 sp_flag.bagging_chara_id 为空；无 ctx 依赖），
  // 避免指令数据依赖 confinement 插件注册的前提（插件未启用 → 指令被严格校验注销）；
  // 后注册覆盖（boot 全家桶）时行为不变
  // 注释：有意镜像（intentional）——语义 owner 是 confinement-system，但 h-time-stop 的搬运
  // 指令不应因未启用 confinement 而被严格校验注销，故声明为有意的跨插件镜像。
  reg('PL_NOT_BAGGING_CHARA', () => {
    const playerId = getPlayerId()
    if (!playerId) return true
    return !((entitySystem.get('character', playerId) as any)?.sp_flag?.bagging_chara_id)
  }, { intentional: true })

  // 搬运前提
  reg('NOT_CARRY_ANYBODY_IN_TIME_STOP', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return true
    return !(entitySystem.get('character', id) as any)?.time_stop_data?.carryTargetId
  })
  reg('CARRY_SOMEBODY_IN_TIME_STOP', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    return !!(entitySystem.get('character', id) as any)?.time_stop_data?.carryTargetId
  })
  reg('TARGET_IS_CARRIED_IN_TIME_STOP', (ctx2: any) => {
    const id = getSelfId(ctx2); const tId = getTargetId(ctx2); if (!id || !tId) return false
    return (entitySystem.get('character', id) as any)?.time_stop_data?.carryTargetId === tId
  })

  // 自由活动前提
  reg('NOBODY_FREE_IN_TIME_STOP', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return true
    return !(entitySystem.get('character', id) as any)?.time_stop_data?.freeTargetId
  })
  reg('SOMEBODY_FREE_IN_TIME_STOP', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    return !!(entitySystem.get('character', id) as any)?.time_stop_data?.freeTargetId
  })
  reg('SELF_FREE_IN_TIME_STOP', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    return entitySystem.getAll('character').some((c: any) => c?.time_stop_data?.freeTargetId === id)
  })
  reg('SELF_NOT_FREE_IN_TIME_STOP', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return true
    return !entitySystem.getAll('character').some((c: any) => c?.time_stop_data?.freeTargetId === id)
  })
  reg('TARGET_FREE_IN_TIME_STOP', (ctx2: any) => {
    const tId = getTargetId(ctx2); if (!tId) return false
    return entitySystem.getAll('character').some((c: any) => c?.time_stop_data?.freeTargetId === tId)
  })
  reg('TARGET_NOT_FREE_IN_TIME_STOP', (ctx2: any) => {
    const tId = getTargetId(ctx2); if (!tId) return true
    return !entitySystem.getAll('character').some((c: any) => c?.time_stop_data?.freeTargetId === tId)
  })

  // 绝顶释放前提
  reg('SELF_TIME_STOP_ORGASM_RELEASE', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    return (entitySystem.get('character', id) as any)?.h_state?.time_stop_release === true
  })
  reg('TARGET_TIME_STOP_ORGASM_RELEASE', (ctx2: any) => {
    const tId = getTargetId(ctx2); if (!tId) return false
    return (entitySystem.get('character', tId) as any)?.h_state?.time_stop_release === true
  })
  // ★ 修复（第七轮）：地文数据 180 条引用拼错版本 `target_time_stop_orgasm_relase`
  // （erArk 源码同拼错，handle_premise_sp_flag.py:2449）——真语义别名注册，
  // 否则时停解放口上全部静默死亡（h-core placeholder 注册的是错拼版，恒 false）
  reg('TARGET_TIME_STOP_ORGASM_RELASE', (ctx2: any) => {
    const tId = getTargetId(ctx2); if (!tId) return false
    return (entitySystem.get('character', tId) as any)?.h_state?.time_stop_release === true
  })
  reg('SELF_ORGASM_EDGE_RELAESE_OR_TIME_STOP_ORGASM_RELAESE', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    const ch = entitySystem.get('character', id) as any
    return (ch?.h_state?.orgasm_edge === 2) || (ch?.h_state?.time_stop_release === true)
  })

  // 注释：时停中 H 绝顶的累积由 h-core settleOrgasm 门控承担（orgasm.ts:395-400——
  // unconscious_h===3 → time_stop_orgasm_count[part] += climaxCount 且不结算不推事件）。
  // ⚠️ 2026-08-15 审计删除原 h:orgasm 监听器（累积 +1）：它只在"非冻结角色绝顶"时触发
  // （门控角色不发 h:orgasm），会把正常结算的绝顶再累计一次 → 解除时双结算。
  // 唯一合法累积入口 = settleOrgasm 门控；release 由 time_stop_off 调 release_time_stop_orgasm。

  // 注释：每次 H 行动后，若时停中，给时姦经验（对齐 erArk common_default.py:938-941）
  // B9 修复（audit-b I8）：原写自定义字符串键（time_stop_rape/time_stop_raped）——
  // 能力升级表按 erArk 数字 ID 读（erark-attr-ledger：时姦=124、被时姦=125），
  // 字符串键无消费方 → 经验永不能驱动升级。时停中玩家为施为方（得 124），
  // 被冻结的 H 角色为受害方（得 125，11-睡眠与无意识H.md §5.2）
  // 2026-08-16 审查修复：125 循环排除玩家自己——时停中玩家也带 unconscious_h=3，
  // 原实现会把玩家自己也计入"被时姦经验"（语义错误：玩家是施为方）
  ctx.events.on('game:execution_end', () => {
    if (!timeStopActive) return
    const playerId = getPlayerId()
    const player = playerId ? entitySystem.get('character', playerId) as any : null
    if (player) {
      if (!player.experience) player.experience = {}
      player.experience['124'] = (player.experience['124'] ?? 0) + 1
    }
    for (const ch of entitySystem.getAll('character')) {
      const c = ch as any
      if (!c?.id || c.id === playerId) continue
      if (!c.h_state?.is_h || !c.sp_flag?.unconscious_h) continue
      if (!c.experience) c.experience = {}
      // 注释：被时姦经验 125（erArk 数字 ID）
      c.experience['125'] = (c.experience['125'] ?? 0) + 1
    }
  })

  // 注释：每次行动后——扣玩家精力 + 时间冻结 + 时长统计（erArk realtime_settle.py:412-434）
  // 精力成本公式：cost = min(max(true_add_time × 2, 1), currentStamina)
  // true_add_time = 本次行动的 timeCost（分钟，execution_end payload 直读——
  // 不再走 execution_start 记录 lastActionTimeCost，避免拦截/嵌套执行的误报耗时）
  // 归零自动中断（:417-434）：扣后精力 ≤ 0 → 自动执行 TIME_STOP_OFF 全链
  ctx.events.on('game:execution_end', async (payload: any) => {
    if (!timeStopActive) return
    // 注释：audit-i 修复——统一用 gameContext 解析玩家（id 非 'player' 时也正确）
    const playerId = getPlayerId()
    if (!playerId) {
      timeStopActive = false; frozenTime = null
      syncMapTravelClock(false)
      errorReporter.report({
        source: 'h-time-stop',
        severity: 'warning',
        message: '时停中找不到玩家实体——时停已解除（正常流程不应发生）',
      })
      return
    }
    const timeCost = Number(payload?.timeCost ?? 0)
    if (timeCost > 0) {
      // 注释：时停总时长统计（erArk character_behavior.py:59-62 achievement.time_stop_duration += pl_duration）
      timeStopDuration += timeCost
      // 注释：费用读**裸值**（2026-09-23 Item 1）——与 consume_sanity 的扣减同域，
      // 否则临时「精力 +N」修正会算出扣不动的费用（扣减被夹到裸值 → 免费时停）
      const cost = calcTimeStopCost(timeCost, getStaminaRaw(playerId) ?? 0)
      if (cost > 0) {
        try {
          // 注释：经 effect 通道走 consume_sanity（sleep-system 注册：clamp + 累计
          // today_sanity_point_cost；跨插件禁止直接 import sleep-system 源码）
          await apiSystem.call('effect-system', 'execute', [
            { type: 'consume_sanity', target: 'self', params: { amount: cost } },
          ], { sourceId: playerId, _targetIds: [playerId] })
        } catch (err) {
          errorReporter.report({
            source: 'h-time-stop',
            severity: 'error',
            message: `时停精力扣费失败：${err instanceof Error ? err.message : String(err)}`,
          })
        }
      }
      // 注释：归零自动中断（erArk realtime_settle.py:417-434）——扣后精力 ≤ 0 →
      // 自动执行 TIME_STOP_OFF 全链（quiet 避免重复叙事——此处已输出解除原因）
      // 注释：判据读**裸值**（2026-09-23 Item 1）——扣减落在裸值域，中断必须看同一个数，
      // 否则临时加成把有效值撑在 0 以上 → 永不中断
      if ((getStaminaRaw(playerId) ?? 0) <= 0) {
        narrativeLog.write('精力值不足，时停自动解除', 'system', 'h-time-stop')
        await doTimeStopOff(true)
      }
    }
    if (frozenTime) gameContext.setTime(frozenTime)
  })

  // 注释：移动门控补丁（grill Q4 定案）——move 指令（map-system 注册，无前提）
  // 补 TIME_STOP_JUDGE_FOR_MOVE 前提：窄域时停中不可移动（指令不可执行，对齐 erArk §3.2）。
  // 时停知识全部留在本插件，map-system 保持通用；加载顺序依赖 map-system 先 onEnable
  // （字母序成立），缺失时降级 warning
  const moveCmd = commandRegistry.getById('move')
  if (moveCmd) {
    commandRegistry.unregister('move')
    commandRegistry.register({
      ...moveCmd,
      premises: [...(moveCmd.premises ?? []), 'TIME_STOP_JUDGE_FOR_MOVE'],
    })
  } else {
    errorReporter.report({
      source: 'h-time-stop',
      severity: 'warning',
      message: '找不到 move 指令，时停移动门控未挂载',
      suggestion: 'map-system 插件需在 h-time-stop 之前 onEnable（或 move 指令已被移除）',
    })
  }

  // 注释：时停开启/关闭（静默版）——自动时停移动的开关循环用（quiet 避免重复叙事）
  const quietTimeStop = async (on: boolean, sourceId: string): Promise<void> => {
    await apiSystem.call('effect-system', 'execute', [
      { type: on ? 'time_stop_on' : 'time_stop_off', params: { quiet: true } },
    ], { sourceId, _targetIds: [sourceId] })
  }

  ctx.api.register('h-time-stop', {
    isActive: () => timeStopActive,
    // 注释：TSP → 精力统一（2026-08-15）：getTSP/getTSPMax/getXP 删除，精力走 bindings
    getStamina: (charId: string) => getStamina(charId) ?? 0,
    getStaminaMax: (charId: string) => {
      const ch = entitySystem.get('character', charId) as any
      if (!ch) return 100
      const max = getEntityAttr(ch, ATTR.STAMINA_MAX)
      return typeof max === 'number' && max > 0 ? max : 100
    },
    getDuration: () => timeStopDuration,
    getOrgasmCount: (charId: string, partId?: number) => {
      const ch = entitySystem.get('character', charId) as any
      const oc = ch?.h_state?.time_stop_orgasm_count ?? {}
      return partId != null ? oc[partId] ?? 0 : oc
    },
    // 注释：自动时停移动开关（未时停时的便利功能；需广域时停素质，门槛兼容）
    getAutoMove: () => autoTimeStopMove,
    setAutoMove: (on: boolean) => { autoTimeStopMove = !!on },
    // 注释：移动启动（Task 3）——时停中 = 瞬移（不推进时间）+ 精力扣费；未时停但开关开
    // 且前置满足（广域时停 + 精力>0 + TIRED_LE_84 + NOT_H）→ 自动 on→瞬移→off 完整循环（完全静默）；
    // 其余 → normal（map-system 走普通移动路径）
    moveStart: async (timeCost: number) => {
      const playerId = getPlayerId()
      if (!playerId) return null
      const timeCostNum = Number(timeCost ?? 0)
      if (timeStopActive) {
        // 注释：时停时长统计对齐 erArk 口径（character_behavior.py:60 每次玩家行动含移动）
        timeStopDuration += timeCostNum
        // 注释：费用读**裸值**（2026-09-23 Item 1）——与 consume_sanity 扣减同域，同 execution_end
        const cost = calcTimeStopCost(timeCostNum, getStaminaRaw(playerId) ?? 0)
        if (cost > 0) {
          await apiSystem.call('effect-system', 'execute', [
            { type: 'consume_sanity', target: 'self', params: { amount: cost } },
          ], { sourceId: playerId, _targetIds: [playerId] })
        }
        // 注释：归零自动解除（与 execution_end 监听器同语义）——判据读**裸值**（2026-09-23 Item 1）
        if ((getStaminaRaw(playerId) ?? 0) <= 0) {
          narrativeLog.write('精力值不足，时停自动解除', 'system', 'h-time-stop')
          await quietTimeStop(false, playerId)
        }
        return { mode: 'teleport', cost }
      }
      if (autoTimeStopMove) {
        // 注释：前置求值全部走条件引擎前提（2026-08-16 审查修正：原精力检查手写
        // getStamina——与 SANITY_POINT_G_0 前提重复实现，改为前提求值保持一致）。
        // ctx 注入 sourceId=玩家（门槛前提 getSelfId 读 sourceId——gameContext.getContext()
        // 无此字段，缺省 → 无 talent → 自动移动永不触发）
        const ctx = { ...gameContext.getContext(), sourceId: playerId } as any
        const gateOk = conditionEngine.getPremiseValue('INTERMEDIATE_TIME_STOP', ctx)
        const sanityOk = conditionEngine.getPremiseValue('SANITY_POINT_G_0', ctx)
        const tiredOk = conditionEngine.getPremiseValue('TIRED_LE_84', ctx)
        const notH = conditionEngine.getPremiseValue('NOT_H', ctx)
        if (gateOk && sanityOk && tiredOk && notH) {
          await quietTimeStop(true, playerId)
          timeStopDuration += timeCostNum
          // 注释：费用读**裸值**（2026-09-23 Item 1）——本处虽未在 Item 1 列举的四个行号内，
          // 但它与 :504/:586 是同一个 calcTimeStopCost → consume_sanity 通道：读有效值会算出
          // 扣不动的费用（扣减被夹到裸值）并把它当返回值报出去，故一并收口到裸值域
          const cost = calcTimeStopCost(timeCostNum, getStaminaRaw(playerId) ?? 0)
          if (cost > 0) {
            await apiSystem.call('effect-system', 'execute', [
              { type: 'consume_sanity', target: 'self', params: { amount: cost } },
            ], { sourceId: playerId, _targetIds: [playerId] })
          }
          await quietTimeStop(false, playerId)
          return { mode: 'teleport', cost }
        }
      }
      return { mode: 'normal', cost: 0 }
    },
  })

  // 注释：搬运跟随（Task 3，erArk handle_npc_ai_in_h.py:74-80 语义）——时停中玩家行动后
  // 搬运目标同步位置（玩家瞬移/移动 → 被搬运者跟随到同地点）
  ctx.events.on('map:arrived', async (payload: any) => {
    const to = payload?.to, from = payload?.from
    if (!to || to === from) return
    if (!timeStopActive) return
    const playerId = getPlayerId()
    if (!playerId) return
    if (payload?.actorId !== playerId) return
    if (payload?.method !== 'travel' && payload?.method !== 'teleport') return
    const player = entitySystem.get('character', playerId) as any
    const carryId = player?.time_stop_data?.carryTargetId
    if (!carryId) return
    const result = await apiSystem.call('map', 'teleport', {
      actorId: carryId,
      target: to,
      atMinutes: payload.occurredAt,
      reason: 'time_stop_carry',
    })
    if (!result?.ok) {
      errorReporter.report({
        source: 'h-time-stop',
        severity: 'warning',
        message: `时停搬运目标 '${carryId}' 传送到 '${to}' 失败：${result?.reason ?? 'unknown'}`,
        suggestion: '检查目标地点是否为合法 place 与搬运目标状态',
      })
    }
  })

  // 注释：存档 provider（2026-08-14 存档复刻）——时停开关/冻结时刻/无意识快照随存档，
  // 否则读档后"实体全冻结但 timeStopActive=false"的半坏状态（时停中存不了档，
  // 防御深度：实体标记已随存档，开关必须配对恢复）
  registerGameStateProvider({
    id: 'h-time-stop',
    serialize: () => ({
      timeStopActive,
      frozenTime: frozenTime ? { ...frozenTime } : null,
      prevUnconscious: Object.fromEntries(prevUnconscious),
      timeStopDuration,
    }),
    restore: (data) => {
      timeStopActive = !!data?.timeStopActive
      frozenTime = data?.frozenTime ? { ...data.frozenTime } : null
      prevUnconscious = new Map(Object.entries(data?.prevUnconscious ?? {}))
      timeStopDuration = Number(data?.timeStopDuration ?? 0)
      const savedPausedAt = frozenTime ? gameTimeToTotalMinutes(frozenTime) : Number.NaN
      const pausedAt = Number.isInteger(savedPausedAt) && savedPausedAt >= 0
        ? savedPausedAt
        : gameTimeToTotalMinutes(gameContext.getContext().time)
      syncMapTravelPauseOnLoad(timeStopActive, pausedAt)
    },
  })
}
