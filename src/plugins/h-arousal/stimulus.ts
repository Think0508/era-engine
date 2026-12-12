// h-arousal 刺激入口：把来源自己的自然量纲换算成兴奋度点与射精欲点并累积。
// 换算规则全在 stimulus.toml（StimulusEntry）；本文件不含任何来源专属数值。
// 兴奋度性别中立；射精欲只对男性累积（女性机制另设计）。
import { entitySystem } from '../../core/entity-system'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { applyAttrDelta, ATTR } from '../../core/entity-utils'
import { getDefinition } from '../../core/definition-registry'
import { errorReporter } from '../../core/error-reporter'
import { registerStateWriteHook } from '../h-core/settle/state-settle'
import type { ArousalParams, StimulusEntry } from './types'

export interface StimulusInput {
  source: string
  intensity: number
  tags?: Record<string, string>
}

/** `tags.part` 的阴茎编号（与 h-core ORGASM_PART_ATTR 同一部位编号体系：3=阴茎）。 */
const PENIS_PART_ID = '3'

/** 兴奋度通道：linear = min(cap, scale×x)；saturate = cap×(1−e^(−x/half))。负强度按 0 处理；
 *  结果钳非负（负 scale 的数据错误不得倒扣兴奋度）。 */
export function computeArousalPoints(e: StimulusEntry, intensity: number): number {
  const a = e.arousal
  if (!a) return 0
  const x = Math.max(0, intensity)
  if (a.curve === 'linear') return Math.max(0, Math.min(a.cap, (a.scale ?? 1) * x))
  return Math.max(0, a.cap * (1 - Math.exp(-x / (a.half ?? 100))))
}

/** 射精欲通道（与兴奋度独立）：intensity×weight，受可选 cap 限制。负强度按 0 处理。 */
export function computeEjaculationPoints(e: StimulusEntry, intensity: number): number {
  const j = e.ejaculation
  if (!j) return 0
  const v = Math.max(0, intensity) * j.weight
  return j.cap !== undefined ? Math.min(j.cap, v) : v
}

export function addStimulus(charId: string, input: StimulusInput): void {
  const char = entitySystem.get('character', charId) as any
  if (!char) return
  // 非有限强度（NaN/±Infinity）无意义：不写任何属性；去重上报一次便于定位调用方数据错误
  if (!Number.isFinite(input.intensity)) {
    errorReporter.reportDedup(`h-arousal:non-finite:${input.source}`, {
      source: 'h-arousal',
      severity: 'warning',
      message: `刺激强度非有限数（来源 '${input.source}'，强度 ${String(input.intensity)}）`,
      suggestion: '检查调用方传入的 intensity（应为有限数）',
    })
    return
  }
  const table = (getDefinition('stimulus') ?? {}) as Record<string, StimulusEntry>
  const entry = table[input.source]
  if (!entry) {
    errorReporter.report({
      source: 'h-arousal',
      severity: 'warning',
      message: `未知刺激来源 '${input.source}'`,
      suggestion: '在 stimulus.toml 注册该来源',
    })
    return
  }
  // modifier 类来源不产生刺激（天赋/能力等修正在来源公式里已计入 intensity）
  if (entry.kind === 'modifier') return
  // 部位覆盖：阴茎(part 3)对射精的权重取 1.0，其他部位沿用表值
  const part = input.tags?.part
  const ejEntry = part === PENIS_PART_ID && entry.ejaculation
    ? { ...entry, ejaculation: { ...entry.ejaculation, weight: 1.0 } }
    : entry
  const max = (getDefinition('arousal_parameters') as ArousalParams | undefined)?.arousal_max ?? 100
  // 增量写入锁在基础值域：读有效值再写基础值会把修正烘焙进 base（无界膨胀）。
  // 上限走 opts.max（显式参数上限）；射精欲不传 max——有效上限是读时投影。
  applyAttrDelta(char, ATTR.AROUSAL_STATE, computeArousalPoints(entry, input.intensity), { max })
  // 性别约定同全仓：1=男、2=女，0/缺省按男兜底（只有明确的女性跳过射精欲）
  if (char.base?.[ATTR.SEX] === 2) return
  const eja = computeEjaculationPoints(ejEntry, input.intensity)
  if (eja > 0) applyAttrDelta(char, ATTR.EJA_GAUGE, eja)
}

/**
 * 把欲情写入转成兴奋度刺激（通用「欲情上涨」来源）：订阅 h-core 的状态写入观察点，
 * 只在欲情**正向**增量时投递 `general_lust` 刺激。由 h-arousal 的 onEnable 注册一次。
 */
export function registerLustStimulusHook(): void {
  registerStateWriteHook((char, state, delta) => {
    if (state === ATTR.AROUSAL && delta > 0) addStimulus(char.id, { source: 'general_lust', intensity: delta })
  })
}

/** TOML effect `add_stimulus`（params: source / intensity / tags?）——内容层投递刺激的入口。 */
export function registerStimulusEffects(): void {
  effectTypeRegistry.register('add_stimulus', (_p: any, execCtx: any) => {
    const source = _p?.source
    const intensity = Number(_p?.intensity ?? 0)
    if (typeof source !== 'string') return true
    for (const id of execCtx._targetIds as string[]) {
      addStimulus(id, { source, intensity, tags: _p?.tags })
    }
    return true
  })
}
