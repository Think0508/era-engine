export type EventVisibility =
  | { type: 'private' }
  | { type: 'witnessed'; witnessIds: string[] }
  | { type: 'public' }
  | { type: 'secret' }

export type EventIntent = 'intentional' | 'accidental' | 'induced' | 'coerced' | 'unconscious'

export interface EventParticipant {
  characterId: string
  role: string
}

export interface EventAgency {
  couldPrevent?: boolean
  couldLeave?: boolean
  attemptedPrevent?: boolean
  knewCouldPrevent?: boolean
  coerced?: boolean
  concealed?: boolean
  restricted?: boolean
  preventionCost?: number
}

export interface EventFactInput {
  id: string
  kind: string
  summary: string
  participants: EventParticipant[]
  visibility: EventVisibility
  intent?: EventIntent
  facets?: string[]
  intensity?: number
  taboo?: number
  agency?: EventAgency
  results?: Record<string, unknown>
}

export interface EventFact {
  id: string
  kind: string
  summary: string
  participants: EventParticipant[]
  visibility: EventVisibility
  intent?: EventIntent
  facets: string[]
  intensity: number
  taboo: number
  agency: EventAgency
  results?: Record<string, unknown>
}

export interface EventFactFilter {
  participantId?: string
  kind?: string
  facet?: string
}
