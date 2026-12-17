import type { KnowerState } from './types'

/** 通用元知识命题（“A 知道 P”）的 category；只表达显式到二层的元知识，不做无限递归。 */
export const META_KNOWLEDGE_CATEGORY = 'meta.knowledge'

export interface MetaKnowledgeApi {
  get(id: string): unknown
  upsert(input: {
    id: string
    content: string
    category?: string
    truth?: 'true' | 'false' | 'unknown'
    source?: string
    evidenceRefs?: string[]
  }): unknown
  setKnower(id: string, charId: string, state: KnowerState): unknown
}

/**
 * 通用元知识命题 id：`knowledge:<knowerId>:<targetPropositionId>`。
 * 例如 targetPropositionId = `event:<eventId>` → `knowledge:<knowerId>:event:<eventId>`。
 */
export function metaKnowledgePropositionId(knowerId: string, targetPropositionId: string): string {
  return `knowledge:${knowerId}:${targetPropositionId}`
}

/** 确保元知识命题存在（不存在才 upsert，避免覆盖已有 knowers）；返回命题 id。 */
export function ensureMetaKnowledge(
  api: MetaKnowledgeApi,
  knowerId: string,
  targetPropositionId: string,
  content: string,
): string {
  const id = metaKnowledgePropositionId(knowerId, targetPropositionId)
  const existing = api.get(id)
  if (existing === null || existing === undefined) {
    api.upsert({
      id,
      content,
      category: META_KNOWLEDGE_CATEGORY,
      truth: 'true',
    })
  }
  return id
}

/** 给 observerId 写入“knowerId 知道 targetPropositionId”的元信念；返回元命题 id。 */
export function setMetaKnowledge(
  api: MetaKnowledgeApi,
  observerId: string,
  knowerId: string,
  targetPropositionId: string,
  content: string,
  state: KnowerState,
): string {
  const id = ensureMetaKnowledge(api, knowerId, targetPropositionId, content)
  api.setKnower(id, observerId, state)
  return id
}
