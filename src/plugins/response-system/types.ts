export const ACCEPTANCE_LEVELS = ['oppose', 'endure', 'accept', 'encourage'] as const
export type AcceptanceLevel = 'oppose' | 'endure' | 'accept' | 'encourage'

export const SELF_AWARENESS_LEVELS = ['unknown', 'recognized', 'denied'] as const
export type SelfAwarenessLevel = 'unknown' | 'recognized' | 'denied'

export const EXTERNAL_DISPLAYS = ['unspoken', 'hint', 'deny', 'state'] as const
export type ExternalDisplay = 'unspoken' | 'hint' | 'deny' | 'state'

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

export interface ResponseDefinitions {
  state: ResponseStateRules
}
