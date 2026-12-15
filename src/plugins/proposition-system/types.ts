export type AwarenessLevel = 'unknown' | 'suspect' | 'believe' | 'certain'
export type KnowledgeBasis = 'witness' | 'evidence' | 'told' | 'inference'
export type Acknowledgment = 'accept' | 'deny' | 'unresolved'
export type PropositionTruth = 'true' | 'false' | 'unknown'

/** 纯认知状态：谁相信/知道什么及依据（acknowledgment 已拆出，不混同认知） */
export interface KnowerState {
  level: AwarenessLevel
  basis?: KnowledgeBasis
  /** 信念来源引用（事件 id / 证据 id / 告知者等） */
  source?: string
  evidenceRefs?: string[]
}

export interface Proposition {
  id: string
  content: string
  category?: string
  truth: PropositionTruth
  /** 世界真值的来源引用（事实/证据/主张声明方） */
  source?: string
  evidenceRefs: string[]
  knowers: Record<string, KnowerState>
  acknowledgments: Record<string, Acknowledgment>
}

export interface PropositionInput {
  id: string
  content: string
  category?: string
  truth?: PropositionTruth
  source?: string
  evidenceRefs?: string[]
  knowers?: Record<string, KnowerState>
  acknowledgments?: Record<string, Acknowledgment>
}

export interface KnowerRevision {
  level?: AwarenessLevel
  basis?: KnowledgeBasis | null
  source?: string | null
  evidenceRefs?: string[]
}

export interface PropositionRevision {
  content?: string
  category?: string | null
  truth?: PropositionTruth
  source?: string | null
  evidenceRefs?: string[]
}

export interface PropositionFilter {
  category?: string
  truth?: PropositionTruth
  knowerId?: string
  minLevel?: AwarenessLevel
  basis?: KnowledgeBasis
}

/** 按角色反查的信念条目 */
export interface CharacterBelief {
  proposition: Proposition
  knower: KnowerState
  acknowledgment?: Acknowledgment
}
