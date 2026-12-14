import type { EvaluationProfile } from '../evaluation-system/types'

export interface ActionFamilyRule {
  label?: string
  base?: number
  threshold?: number
  dimensions?: Record<string, number>
  traits?: Record<string, number>
}

export interface ResponseDefinitions {
  families: Record<string, ActionFamilyRule>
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
