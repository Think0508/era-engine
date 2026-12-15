import type {
  Acknowledgment,
  AwarenessLevel,
  KnowledgeBasis,
  KnowerState,
  Proposition,
  PropositionTruth,
} from '../proposition-system/types'

export interface ObserveEventResult {
  observed: boolean
  propositionId: string
  knower: KnowerState | null
}

export interface LearnEventInput {
  eventId: string
  knowerId: string
  basis: KnowledgeBasis
  level?: AwarenessLevel
  acknowledgment?: Acknowledgment
  source?: string
  evidenceRefs?: string[]
}

export interface PerceiveCueInput {
  observerId: string
  subjectId: string
  propositionId: string
  content: string
  difficulty: number
  basis?: KnowledgeBasis
}

export interface PerceiveCueResult {
  perceived: boolean
  level: AwarenessLevel | null
  propositionId: string
  knower: KnowerState | null
  observation: number | null
}

export interface PerceiveEventOptions {
  /** 覆盖事件 perception.difficulty（默认读取事件） */
  difficulty?: number
  basis?: KnowledgeBasis
  source?: string
  evidenceRefs?: string[]
}

export interface PerceiveEventResult {
  perceived: boolean
  level: AwarenessLevel | null
  propositionId: string
  knower: KnowerState | null
  observation: number | null
  difficulty: number
}

export interface ApplyEvidenceInput {
  characterId: string
  propositionId: string
  /** 命题不存在时创建所需内容 */
  content?: string
  category?: string
  truth?: PropositionTruth
  source?: string
  evidenceIds: string[]
  direction?: 'support' | 'refute'
  level?: AwarenessLevel
}

export interface ApplyEvidenceResult {
  propositionId: string
  knower: KnowerState
  proposition: Proposition
}
