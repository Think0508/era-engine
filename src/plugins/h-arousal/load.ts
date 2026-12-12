// h-arousal 数据加载（owner: h-arousal）：
//   arousal.toml   → 数值参数（插件默认层 + mod 层字段级 deepMerge）
//   stimulus.toml  → 刺激来源表（同上，按来源名合并后整体校验）
import { deepMerge } from '../../core/template'
import { parseFile } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'
import type { ArousalParams, StimulusEntry } from './types'

const PARAMS_DEFAULTS: ArousalParams = {
  arousal_max: 100,
  decay_half_life_minutes: 120,
  hungry_for_h_threshold: 50,
  post_ejaculation_factor: 0.5,
  refractory_base_minutes: 10,
  refractory_range_minutes: 50,
  refractory_flaccid_start: 0.1,
  ejaculation_decay_per_minute: 10,
}

export function loadArousalParams(raw: RawTomlMap): ArousalParams {
  let out: Partial<ArousalParams> = {}
  for (const path of Object.keys(raw).filter(p => p.endsWith('/arousal.toml'))) {
    out = deepMerge(out, parseFile(path, raw[path])) as Partial<ArousalParams>
  }
  const params = { ...PARAMS_DEFAULTS, ...out }
  validateArousalParams(params)
  return params
}

/** 数值参数校验：每一项必须有限且在语义范围内（mod 覆盖写错一个符号 = 静默数值失控）。 */
export function validateArousalParams(p: ArousalParams): void {
  const finite = (key: keyof ArousalParams, ok: boolean, hint: string) => {
    const v = p[key]
    if (typeof v !== 'number' || !Number.isFinite(v) || !ok) {
      throw new Error(`arousal.${key} 非法：${String(v)}（${hint}）`)
    }
  }
  finite('arousal_max', p.arousal_max > 0 && p.arousal_max <= 100, '需 0 < arousal_max ≤ 100')
  finite('decay_half_life_minutes', p.decay_half_life_minutes > 0, '需 > 0（半衰期，分钟）')
  finite('hungry_for_h_threshold', p.hungry_for_h_threshold >= 0, '需 ≥ 0')
  finite('post_ejaculation_factor', p.post_ejaculation_factor >= 0 && p.post_ejaculation_factor <= 1, '需 0–1')
  finite('refractory_base_minutes', p.refractory_base_minutes >= 0, '需 ≥ 0')
  finite('refractory_range_minutes', p.refractory_range_minutes >= 0, '需 ≥ 0')
  finite('refractory_flaccid_start', p.refractory_flaccid_start >= 0 && p.refractory_flaccid_start <= 1, '需 0–1')
  finite('ejaculation_decay_per_minute', p.ejaculation_decay_per_minute >= 0, '需 ≥ 0')
}

export function loadStimulusTable(raw: RawTomlMap): Record<string, StimulusEntry> {
  let out: { stimulus?: Record<string, StimulusEntry> } = { stimulus: {} }
  for (const path of Object.keys(raw).filter(p => p.endsWith('/stimulus.toml'))) {
    out = deepMerge(out, parseFile(path, raw[path])) as { stimulus?: Record<string, StimulusEntry> }
  }
  const table = out.stimulus ?? {}
  validateStimulusTable(table)
  return table
}

export function validateStimulusTable(table: Record<string, any>): void {
  for (const [name, e] of Object.entries(table)) {
    if (!['event', 'continuous', 'modifier'].includes(e?.kind)) {
      throw new Error(`stimulus.${name}.kind 非法：${String(e?.kind)}（应为 event/continuous/modifier）`)
    }
    if (e.arousal) {
      if (!['linear', 'saturate'].includes(e.arousal.curve)) {
        throw new Error(`stimulus.${name}.arousal.curve 非法：${String(e.arousal.curve)}（应为 linear/saturate）`)
      }
      if (!Number.isFinite(e.arousal.cap) || e.arousal.cap < 0) {
        throw new Error(`stimulus.${name}.arousal.cap 需是 ≥ 0 的有限数（当前：${String(e.arousal.cap)}）`)
      }
      if (e.arousal.scale !== undefined && (!Number.isFinite(e.arousal.scale) || e.arousal.scale < 0)) {
        throw new Error(`stimulus.${name}.arousal.scale 需是 ≥ 0 的有限数（当前：${String(e.arousal.scale)}）`)
      }
      if (e.arousal.curve === 'saturate' && !(Number.isFinite(e.arousal.half) && e.arousal.half > 0)) {
        throw new Error(`stimulus.${name}.arousal.half 需 > 0（saturate 曲线，当前：${String(e.arousal.half)}）`)
      }
    }
    if (e.ejaculation) {
      if (!Number.isFinite(e.ejaculation.weight)) {
        throw new Error(`stimulus.${name}.ejaculation.weight 需是有限数（当前：${String(e.ejaculation.weight)}）`)
      }
      if (e.ejaculation.cap !== undefined && (!Number.isFinite(e.ejaculation.cap) || e.ejaculation.cap < 0)) {
        throw new Error(`stimulus.${name}.ejaculation.cap 需是 ≥ 0 的有限数（当前：${String(e.ejaculation.cap)}）`)
      }
    }
  }
}
