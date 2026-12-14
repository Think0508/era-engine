import type { EvaluationProfile } from '../evaluation-system/types'
import type { EventFact, EventVisibility } from '../event-fact-system/types'

export const ACCEPTANCE_LEVELS = ['oppose', 'endure', 'accept', 'encourage'] as const
export type AcceptanceLevel = 'oppose' | 'endure' | 'accept' | 'encourage'

export const SELF_AWARENESS_LEVELS = ['unknown', 'recognized', 'denied'] as const
export type SelfAwarenessLevel = 'unknown' | 'recognized' | 'denied'

export const EXTERNAL_DISPLAYS = ['unspoken', 'hint', 'deny', 'state'] as const
export type ExternalDisplay = 'unspoken' | 'hint' | 'deny' | 'state'

export interface ActionFamilyRule {
  label?: string
  base?: number
  threshold?: number
  dimensions?: Record<string, number>
  traits?: Record<string, number>
}

export interface ResponseStateRules {
  pain: Record<string, number>
  comfort: Record<string, number>
  arousal: Record<string, number>
  acceptance: {
    encourage: number
    accept: number
    endure: number
  }
}

export interface ResponseStateValues {
  pain: number
  comfort: number
  arousal: number
  acceptance: AcceptanceLevel
  selfAwareness: SelfAwarenessLevel
  externalDisplay: ExternalDisplay
}

export interface ResponseState extends ResponseStateValues {
  characterId: string
  targetId: string | null
  sourceEventId: string | null
}

export interface ResponseStateInput extends ResponseStateValues {
  characterId: string
  targetId?: string | null
  sourceEventId?: string | null
}

export interface ChooseActionInput {
  characterId: string
  eventId: string
  actionFamily: string
  counterpartId?: string
  resultEventId?: string
  summary?: string
  visibility?: EventVisibility
  state?: Partial<ResponseStateValues>
}

export interface ActionResult {
  characterId: string
  sourceEventId: string
  actionFamily: string
  counterpartId: string | null
  actionEvent: EventFact
  state: ResponseState
}

export interface ResponseDefinitions {
  families: Record<string, ActionFamilyRule>
  state: ResponseStateRules
}

export interface ActionOption {
  family: string
  label: string
  score: number
  threshold: number
  available: boolean
  evidence: string[]
}

export interface ResponseOptions {
  characterId: string
  eventId: string
  counterpartId: string | null
  evaluation: EvaluationProfile
  options: ActionOption[]
}
