export interface EvidenceRecordInput {
  id?: string
  kind: string
  summary: string
  /** 该证据证明的命题 id */
  propositionId?: string
  /** 关联事件 id（未给出 propositionId 时按 `event:<eventId>` 关联命题） */
  eventId?: string
  holderIds: string[]
  /** 该证据可胁迫/针对的角色；缺省 = 对任意 otherId 适用（由上下文提供者语义决定） */
  targetIds?: string[]
  /** 证明力 0..100，默认 50 */
  strength?: number
  facets?: string[]
  payload?: Record<string, unknown>
  createdAt?: number
}

export interface EvidenceRecord {
  id: string
  kind: string
  summary: string
  propositionId?: string
  eventId?: string
  holderIds: string[]
  targetIds: string[]
  strength: number
  facets: string[]
  payload?: Record<string, unknown>
  createdAt?: number
}

export interface EvidenceFilter {
  holderId?: string
  targetId?: string
  propositionId?: string
  eventId?: string
  kind?: string
}

export interface LeverageProfile {
  holderId: string
  targetId: string
  /** 0..100：最强单条证据的 leverage 贡献（strength × 目标相信程度） */
  total: number
  /** 0..100：持有证据的最高证明力 */
  proof: number
  /** 0..100：目标对被证明命题的相信程度（unknown=0/suspect≈33/believe≈67/certain=100） */
  exposure: number
  /** 适用证据条数 */
  evidenceCount: number
}
