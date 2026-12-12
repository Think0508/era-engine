import type { PluginContext, GameContext } from '../../core/types'
import { conditionEngine } from '../../core/condition-engine'
import { gameContext } from '../../core/game-context'
import { registerCharacterValidator } from '../../core/character-contract'
import { registerDefinitionLoader, getDefinition } from '../../core/definition-registry'
import { errorReporter } from '../../core/error-reporter'
import { getEntityAttr, setEntityAttr, ATTR } from '../../core/entity-utils'
import { entitySystem } from '../../core/entity-system'
import { revalidateCharacterContract } from '../../core/mod-validate'
import { registerResettable } from '../../core/runtime-registry'
import { isBodySettleFrozen } from '../../core/realtime-settle'
import { loadArousalParams, loadStimulusTable } from './load'
import { addStimulus, registerLustStimulusHook, registerStimulusEffects } from './stimulus'
import { decayAll } from './decay'
import { registerPremises } from './premises'
import {
  getErection, getInsertionTier, getEjaculationLimit, isRefractory, startRefractory,
} from './erection'
import {
  absorbSemenOf, addEja, getEja, getSemenOnBody, registerEjaculationEffects, resetPenisDirty, setEja,
} from './ejaculation'
import type { ArousalParams } from './types'

export const CONTRACT_REQUIRED_BASE = [
  ATTR.AROUSAL_STATE, ATTR.EJA_GAUGE, ATTR.EJA_GAUGE_MAX, ATTR.SEMEN, ATTR.SEMEN_MAX, ATTR.EXTRA_SEMEN,
]

// 注释：“只注册一次”守卫（同 h-core 的监听标志模式）——重复 onEnable 不得重复注册事件/前提/API
// （plugin-manager 无幂等保证；重复监听 = 双倍衰减/双倍精液吸收）
let enabled = false

export function onLoad(_ctx: PluginContext): void {
  // 注释：测试/重启用：清除“只注册一次”守卫（h-core 的 state-write hook 列表在 test 域被清空后，
  // 下一次启动必须允许重新注册，否则欲情→刺激链路静默断掉）
  registerResettable({
    id: 'plugin:h-arousal',
    scopes: ['test'],
    reset: () => { enabled = false },
  })
  registerCharacterValidator({
    id: 'h-arousal',
    validate: (charId, char, mod) => {
      for (const key of CONTRACT_REQUIRED_BASE) {
        if ((char as any)?.base?.[key] === undefined) {
          errorReporter.report({
            source: 'character-contract:h-arousal',
            severity: 'warning',
            file: `mods/${mod.id}/definitions/attributes.toml`,
            message: `角色 '${charId}' 缺射精必需属性 '${key}'`,
            suggestion: `在 h-arousal 默认层或 mod definitions/attributes.toml 定义 '${key}'`,
          })
        }
      }
    },
  })
  // 注释：补跑已加载 mod 的角色校验（与 h-core 同理：onLoad 晚于 loadMod，
  // 注册后立即补跑，否则本校验器对启动时已加载的角色永不执行）
  revalidateCharacterContract()
  // 注释：数据定义加载（读取处 getDefinition('arousal_parameters' / 'stimulus')）
  registerDefinitionLoader({ type: 'arousal_parameters', owner: 'h-arousal', load: loadArousalParams })
  registerDefinitionLoader({ type: 'stimulus', owner: 'h-arousal', load: loadStimulusTable })
  // 注释：射精域 effect（ejaculation_check / ejaculate / force_ejaculate / 淋浴清理）
  registerEjaculationEffects()
  // 注释：内容层刺激入口（add_stimulus）
  registerStimulusEffects()
}

export function onEnable(ctx: PluginContext): void {
  if (enabled) return
  enabled = true
  // 注释：内容层前提（HUNGRY_FOR_H / PENIS_INSERTABLE_* / PENIS_NOT_INSERTABLE）
  registerPremises()
  // 注释：玩家阴茎精液污浊前提（原射精插件注册；handler 上下文 = 完整 GameContext，
  // ctx.player 即玩家实体——玩家 id 由 meta.toml 决定，禁止硬编码）
  conditionEngine.registerPremise('pl_penis_semen_dirty', (pctx: GameContext) => {
    return !!pctx.player?.dirty?.penis_dirty_dict?.semen
  })
  conditionEngine.registerPremise('pl_penis_not_semen_dirty', (pctx: GameContext) => {
    return !pctx.player?.dirty?.penis_dirty_dict?.semen
  })
  // 注释：欲情写入 → 兴奋度刺激（订阅 h-core 结算管线的状态写入观察点）
  registerLustStimulusHook()
  // 注释：时间衰减（全员、H 内外一致）挂 game:time_advanced——它覆盖所有时间推进
  // （含 NPC 与睡眠）；realtimeSettle 只对玩家调用，不能作为衰减挂点。时停冻结在 decayAll 内跳过。
  ctx.events.on('game:time_advanced', (payload: { minutes: number }) => decayAll(payload?.minutes ?? 0))
  // 注释：H 每次行动后 → 精液吸收（erArk realtime_settle.py:130-139；原射精插件监听）
  ctx.events.on('game:execution_end', (payload: any) => {
    const mode = gameContext.getCurrentMode()
    if (mode !== 'h_scene') return
    const addTime = payload?.timeCost ?? 10
    for (const ch of entitySystem.getAll('character')) {
      const c = ch as any
      if (!c?.body_semen || !c?.h_state?.is_h) continue
      // 时停冻结的实体不吸收（与 decay 同一冻结规则）
      if (isBodySettleFrozen(c)) continue
      absorbSemenOf(c, addTime)
    }
  })
  ctx.api.register('arousal', {
    addStimulus,
    getArousal: (charId: string) => {
      const c = entitySystem.get('character', charId) as any
      return Number(getEntityAttr(c, ATTR.AROUSAL_STATE) ?? 0)
    },
    setArousal: (charId: string, value: number) => {
      if (!Number.isFinite(value)) return
      const c = entitySystem.get('character', charId) as any
      if (!c) return
      const max = (getDefinition('arousal_parameters') as ArousalParams | undefined)?.arousal_max ?? 100
      setEntityAttr(c, ATTR.AROUSAL_STATE, Math.min(max, Math.max(0, value)))
    },
    getErection,
    getInsertionTier,
    getEjaculationLimit,
    isRefractory,
    startRefractory,
    // 与判定同一基础值域（有效上限用 getEjaculationLimit，不要用本值自行封顶）
    getEjaculationGauge: (charId: string) => getEja(charId),
    getEja,
    setEja,
    addEja,
    getSemenOnBody,
    absorbSemen: (charId: string, addTime: number = 10) => {
      absorbSemenOf(entitySystem.get('character', charId), addTime)
    },
    resetPenisDirty,
  })
}
