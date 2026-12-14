export type AwarenessLevel = 'unknown' | 'suspect' | 'believe' | 'certain'
export type KnowledgeBasis = 'witness' | 'evidence' | 'told' | 'inference'
export type Acknowledgment = 'accept' | 'deny' | 'unresolved'

export interface KnowerState {
  level: AwarenessLevel
  basis?: KnowledgeBasis
  acknowledgment?: Acknowledgment
}

export interface Proposition {
  id: string
  content: string
  knowers: Record<string, KnowerState>
}

export interface PropositionInput {
  id: string
  content: string
  knowers?: Record<string, KnowerState>
}
