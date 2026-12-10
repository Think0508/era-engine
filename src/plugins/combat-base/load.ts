// battle-effects.toml 加载（owner: combat-base）：插件默认层 + mod 层 deepMerge。
import { getDefinition } from '../../core/definition-registry'
import { createLoadMerged } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'
import type { BattleEffectDef } from './def-types'

export function loadBattleEffects(rawTomlMap: RawTomlMap, modName: string): Record<string, BattleEffectDef> {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  return loadMerged<Record<string, BattleEffectDef>>('battle-effects.toml', 'effects') ?? {}
}

/** 当前 mod 的战斗效果库（注册表单一来源）。 */
export function getBattleEffects(): Record<string, BattleEffectDef> {
  return getDefinition<Record<string, BattleEffectDef>>('battle_effect') ?? {}
}
