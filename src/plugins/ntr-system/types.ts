import type { EventIntent } from '../event-fact-system/types'
import type { IntentAttribution, IntimacyEvaluationResult, SituationFrameInput } from '../intimacy-situation/types'
import type { KnowerState } from '../proposition-system/types'
import type { StakeProfile } from '../stake-system/types'
import type { ResponseState } from '../response-system/types'

export interface NtrInvolvementConfig {
  realizedFacets: string[]
  attemptFacets: string[]
  roles: string[]
}

export interface NtrDefinitions {
  schemaVersion: number
  involvement: NtrInvolvementConfig
}

export type NtrAgreementMode = 'exclusive' | 'open' | 'permission' | 'other'
export type NtrAgreementScope = 'sexual' | 'romantic' | 'both'
export type NtrDisclosure = 'required' | 'optional' | 'secret'

export interface NtrAgreementTermsView {
  mode?: 'exclusive' | 'open' | 'permission'
  scope: NtrAgreementScope
  acts?: string[]
  partners?: string[] | 'any'
  exceptions?: string[]
  disclosure?: NtrDisclosure
  arranged: boolean
  raw: Record<string, unknown>
  warnings: string[]
}

export interface NtrAgreementView {
  id: string
  type: string
  mode: NtrAgreementMode
  parties: string[]
  terms: NtrAgreementTermsView
  status: 'active' | 'ended'
  since: number
  origin: string
  endedAt?: number
  endReason?: string
}

export type NtrTriState = boolean | 'unknown'
export type NtrContinuity = 'none' | 'attempt' | 'single' | 'ongoing'

export interface NtrInvolvementEventView {
  eventId: string
  summary: string
  kind: string
  facets: string[]
  occurredAt?: number
  realized: boolean
  attempted: boolean
  voluntary: NtrTriState
  actors: Array<{ characterId: string; role: string; intent?: EventIntent }>
}

export interface NtrInvolvementReport {
  realized: boolean
  attempted: boolean
  continuity: NtrContinuity
  voluntary: NtrTriState
  events: NtrInvolvementEventView[]
  relationshipRoles: string[]
}

export interface NtrOtherReport {
  characterId?: string
  known: boolean
  role?: string
  involvement: NtrInvolvementReport
  permitted: NtrTriState
  rival: boolean
  stakeByBonded: StakeProfile
  response: ResponseState | null
}

export interface NtrKnowledgeReport {
  subject: KnowerState
  propositions: Array<{ propositionId: string; knowledge: KnowerState }>
  intentAttributions: IntentAttribution[]
}

export interface NtrJudgments {
  ntrFamily: boolean
  exclusiveViolation: boolean
  voluntaryInfidelity: NtrTriState
  permitted: NtrTriState
  arranged: boolean
  bss: boolean
  rival: boolean
  undisclosed: boolean
  halfDiscovered: boolean
  confirmed: boolean
  attemptOnly: boolean
  multipleThirds: boolean
}

export interface NtrBondBaseReport {
  subjectId: string
  bondedId: string
  stake: StakeProfile
  bondedStake: StakeProfile
  /** subject 自己的排他/优先期待（stake.exclusiveExpectation），不是共同约定 */
  perceivedClaim: number
  rolesSubject: string[]
  rolesBonded: string[]
  recognizedBond: boolean
  mutualPartner: boolean
  agreements: NtrAgreementView[]
  agreementMode: 'none' | 'exclusive' | 'open' | 'permission' | 'mixed' | 'other'
  others: NtrOtherReport[]
  involvement: NtrInvolvementReport
  knowledge: NtrKnowledgeReport
  judgments: NtrJudgments
  responses: ResponseState[]
  evidence: string[]
}

export interface NtrSituationReport extends NtrBondBaseReport {
  mode: 'perspective' | 'objective'
  focusEventId?: string
}

export interface NtrHistoryEventView {
  eventId: string
  summary: string
  kind: string
  facets: string[]
  occurredAt?: number
  actors: Array<{ characterId: string; role: string }>
  involvement: boolean
  attempt: boolean
}

export interface NtrBondReport extends NtrBondBaseReport {
  history: NtrHistoryEventView[]
}

export interface NtrSituationInput {
  frame: SituationFrameInput
  characterId: string
  bondedId?: string
  objective?: boolean
}

export interface NtrBondInput {
  characterId: string
  bondedId: string
  propositionIds?: string[]
  includeEndedAgreements?: boolean
}

export interface NtrReactInput {
  frame: SituationFrameInput
  characterId: string
  bondedId?: string
  counterpartRoles?: string[]
  persist?: boolean
}

export interface NtrReactionResult {
  report: NtrSituationReport
  evaluation: IntimacyEvaluationResult
  responses: ResponseState[]
  persisted: boolean
}
