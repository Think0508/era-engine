import type {
  Acknowledgment,
  AwarenessLevel,
  KnowledgeBasis,
  KnowerState,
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
