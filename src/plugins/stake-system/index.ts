import type { PluginContext } from '../../core/types'
import { registerContextProvider } from '../../core/context-registry'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { deriveStake } from './derive'
import { getStakeDefinitions, loadStakeDefinitions } from './load'
import type { StakeProfile } from './types'

interface TraitApi {
  get: (charId: string, role: string) => number | null
}

interface CharacterApi {
  getRelations: (charId: string, targetId: string) => Record<string, number>
  getSex: (charId: string) => number
}

const NUMERIC_STAKE_FIELDS = [
  'romantic',
  'sexual',
  'partner',
  'exclusiveExpectation',
  'investment',
  'confidence',
] as const

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'stake',
    owner: 'stake-system',
    load: (raw, _mod, modName) => loadStakeDefinitions(raw, modName),
  })
}

export function onEnable(ctx: PluginContext): void {
  const character = ctx.api.bindSync<CharacterApi>('character')
  const trait = ctx.api.bindSync<TraitApi>('trait')

  const orientationFactor = (charId: string, targetId: string): number => {
    const orientation = trait.get(charId, 'same_sex_orientation')
    if (orientation === null) return 100
    const fromSex = character.getSex(charId)
    const toSex = character.getSex(targetId)
    if (fromSex === 0 || toSex === 0) return 100
    return fromSex === toSex ? orientation : 100 - orientation
  }

  const getStake = (charId: string, targetId: string): StakeProfile =>
    deriveStake(character.getRelations(charId, targetId), getStakeDefinitions(), {
      orientationFactor: orientationFactor(charId, targetId),
    })

  ctx.api.register('stake', {
    get: getStake,
  })

  // 作为评价系统的可选上下文提供者：评价规则引用 stake.* 时按需查询，不形成硬依赖。
  registerContextProvider('stake', request => {
    if (!request.otherId) return null
    const profile = getStake(request.subjectId, request.otherId)
    const values: Record<string, number> = {}
    for (const field of NUMERIC_STAKE_FIELDS) {
      values[field] = profile[field]
    }
    return values
  })
}
