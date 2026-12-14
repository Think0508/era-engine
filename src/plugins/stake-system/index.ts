import type { PluginContext } from '../../core/types'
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

  ctx.api.register('stake', {
    get: (charId: string, targetId: string): StakeProfile =>
      deriveStake(character.getRelations(charId, targetId), getStakeDefinitions(), {
        orientationFactor: orientationFactor(charId, targetId),
      }),
  })
}
