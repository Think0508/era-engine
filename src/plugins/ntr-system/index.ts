import type { PluginContext } from '../../core/types'
import { deriveNtrView } from './derive'
import type { AwarenessLevel } from '../proposition-system/types'
import type { StakeProfile } from '../stake-system/types'
import type { NtrView } from './types'

interface StakeApi {
  get: (charId: string, targetId: string) => StakeProfile
}

interface PropositionApi {
  getKnower: (id: string, charId: string) => { level: AwarenessLevel } | null
}

export function onEnable(ctx: PluginContext): void {
  const stake = ctx.api.bindSync<StakeApi>('stake')
  const proposition = ctx.api.bindSync<PropositionApi>('proposition')

  ctx.api.register('ntr', {
    getView: (stakeholderId: string, bondedId: string, otherId: string, propositionId?: string): NtrView => {
      const stakeholder = stakeholderId?.trim()
      const bonded = bondedId?.trim()
      const other = otherId?.trim()
      if (!stakeholder || !bonded || !other) throw new Error('ntr.getView: stakeholder/bonded/other 不能为空')
      if (new Set([stakeholder, bonded, other]).size !== 3) {
        throw new Error('ntr.getView: stakeholder/bonded/other 必须是三个不同角色')
      }

      const awareness = (propositionId
        ? proposition.getKnower(propositionId, stakeholder)?.level
        : undefined) ?? 'unknown'

      return deriveNtrView({
        stakeholderStake: stake.get(stakeholder, bonded),
        bondedStake: stake.get(bonded, stakeholder),
        bondedToOther: stake.get(bonded, other),
        awareness,
      })
    },
  })
}
