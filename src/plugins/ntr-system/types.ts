import type { AwarenessLevel } from '../proposition-system/types'
import type { StakeProfile } from '../stake-system/types'

export interface InvolvementProfile {
  romantic: number
  sexual: number
  partner: number
}

export interface NtrViewInput {
  stakeholderStake: StakeProfile
  bondedStake: StakeProfile
  bondedToOther: StakeProfile
  awareness: AwarenessLevel
}

export interface NtrView {
  ntrFamily: boolean
  bss: boolean
  breach: boolean
  mutualPartner: boolean
  objective: boolean
  subjective: boolean
  awareness: AwarenessLevel
  stakeholderStake: StakeProfile
  involvement: InvolvementProfile
}
