import type { PluginContext } from '../../core/types'
import { deriveNtrView } from './derive'
import type {
  SituationFrame,
  SituationFrameInput,
  SituationPerspective,
} from '../intimacy-situation/types'
import type { StakeProfile } from '../stake-system/types'
import type { NtrView } from './types'

interface StakeApi {
  get: (charId: string, targetId: string) => StakeProfile
}

interface IntimacyApi {
  compose(input: SituationFrameInput): SituationFrame
  getPerspective(frame: SituationFrame, characterId: string): SituationPerspective
}

export function onEnable(ctx: PluginContext): void {
  const stake = ctx.api.bindSync<StakeApi>('stake')
  const intimacy = ctx.api.bindSync<IntimacyApi>('intimacy')

  ctx.api.register('ntr', {
    getView: (stakeholderId: string, bondedId: string, otherId: string, propositionId?: string): NtrView => {
      const stakeholder = stakeholderId?.trim()
      const bonded = bondedId?.trim()
      const other = otherId?.trim()
      if (!stakeholder || !bonded || !other) throw new Error('ntr.getView: stakeholder/bonded/other 不能为空')
      if (new Set([stakeholder, bonded, other]).size !== 3) {
        throw new Error('ntr.getView: stakeholder/bonded/other 必须是三个不同角色')
      }

      const claimId = typeof propositionId === 'string' ? propositionId.trim() : ''
      const frame = intimacy.compose({
        roles: {
          stakeholder: [stakeholder],
          bonded: [bonded],
          other: [other],
        },
        occurrences: claimId ? [{ kind: 'proposition', propositionId: claimId }] : [],
      })
      const perspective = intimacy.getPerspective(frame, stakeholder)
      const awareness = perspective.propositions
        .find(entry => entry.propositionId === claimId)?.knowledge.level ?? 'unknown'

      return deriveNtrView({
        stakeholderStake: stake.get(stakeholder, bonded),
        bondedStake: stake.get(bonded, stakeholder),
        bondedToOther: stake.get(bonded, other),
        awareness,
      })
    },
  })
}
