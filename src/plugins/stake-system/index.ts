import type { PluginContext } from '../../core/types'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { deriveStake } from './derive'
import { getStakeDefinitions, loadStakeDefinitions } from './load'
import type { StakeProfile } from './types'

interface CharacterApi {
  getRelations: (charId: string, targetId: string) => Record<string, number>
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
  ctx.api.register('stake', {
    get: (charId: string, targetId: string): StakeProfile =>
      deriveStake(character.getRelations(charId, targetId), getStakeDefinitions()),
  })
}
