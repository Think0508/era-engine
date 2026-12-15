import type { PluginContext } from '../../core/types'
import { registerContextProvider, type ContextProviderRequest } from '../../core/context-registry'
import { registerGameStateProvider } from '../../core/save-system'
import { registerResettable } from '../../core/runtime-registry'
import type { KnowerState } from '../proposition-system/types'
import {
  clearEvidence,
  deriveLeverage,
  getEvidence,
  isEvidenceProviderField,
  listEvidence,
  nextEvidenceId,
  recordEvidence,
  removeEvidence,
  resolveEvidenceField,
  restoreEvidence,
  serializeEvidence,
  type PropositionKnowledgeReader,
} from './store'
import type { EvidenceFilter, EvidenceRecordInput, LeverageProfile } from './types'

interface PropositionApi {
  getKnower: (id: string, charId: string) => KnowerState | null
}

const EVIDENCE_STATIC_FIELDS = {
  count: { label: '持有证据数', min: 0, max: 100 },
  strength: { label: '最强证明力', min: 0, max: 100 },
  exposure: { label: '目标相信程度', min: 0, max: 100 },
} as const

const LEVERAGE_FIELDS = {
  total: { label: '主体对目标把柄胁迫力', min: 0, max: 100 },
  proof: { label: '主体对目标证明力', min: 0, max: 100 },
  exposure: { label: '目标相信程度', min: 0, max: 100 },
  count: { label: '主体对目标适用证据数', min: 0, max: 100 },
  incomingTotal: { label: '目标对主体把柄胁迫力', min: 0, max: 100 },
  incomingProof: { label: '目标对主体证明力', min: 0, max: 100 },
  incomingExposure: { label: '主体相信程度', min: 0, max: 100 },
  incomingCount: { label: '目标对主体适用证据数', min: 0, max: 100 },
} as const

function requireNonEmptyId(value: unknown, method: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`evidence.${method}: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

export function onLoad(_ctx: PluginContext): void {
  registerResettable({
    id: 'plugin:evidence-system',
    scopes: ['test'],
    reset: clearEvidence,
  })
}

export function onEnable(ctx: PluginContext): void {
  const proposition = ctx.api.bindSync<PropositionApi>('proposition')
  const reader: PropositionKnowledgeReader = proposition

  ctx.api.register('evidence', {
    record: (input: EvidenceRecordInput) => recordEvidence(input),
    get: (id: string) => getEvidence(id),
    list: (filter?: EvidenceFilter) => listEvidence(filter),
    remove: (id: string) => removeEvidence(id),
    nextId: (prefix?: string) => nextEvidenceId(prefix),
    getLeverage: (rawHolderId: string, rawTargetId: string): LeverageProfile => {
      const holderId = requireNonEmptyId(rawHolderId, 'getLeverage', 'holderId')
      const targetId = requireNonEmptyId(rawTargetId, 'getLeverage', 'targetId')
      return deriveLeverage(reader, holderId, targetId)
    },
    hasLeverage: (rawHolderId: string, rawTargetId: string, minTotal = 1): boolean => {
      const holderId = requireNonEmptyId(rawHolderId, 'hasLeverage', 'holderId')
      const targetId = requireNonEmptyId(rawTargetId, 'hasLeverage', 'targetId')
      return deriveLeverage(reader, holderId, targetId).total >= minTotal
    },
  })

  registerContextProvider(
    'evidence',
    request => {
      if (!request.otherId) return null
      const result: Record<string, number> = {}
      for (const field of Object.keys(EVIDENCE_STATIC_FIELDS)) {
        const value = resolveEvidenceField(reader, request.subjectId, request.otherId, field)
        if (value !== null) result[field] = value
      }
      return result
    },
    {
      fields: EVIDENCE_STATIC_FIELDS,
      validateField: field => isEvidenceProviderField(field),
      describeField: field => {
        if (!isEvidenceProviderField(field)) return null
        if (Object.prototype.hasOwnProperty.call(EVIDENCE_STATIC_FIELDS, field)) {
          return EVIDENCE_STATIC_FIELDS[field as keyof typeof EVIDENCE_STATIC_FIELDS]
        }
        return { label: field, min: 0, max: 100 }
      },
      resolveField: (request: ContextProviderRequest, field: string) => {
        if (!request.otherId) return null
        return resolveEvidenceField(reader, request.subjectId, request.otherId, field)
      },
    },
  )

  function leverageValues(subjectId: string, otherId: string): Record<string, number> {
    const own = deriveLeverage(reader, subjectId, otherId)
    const incoming = deriveLeverage(reader, otherId, subjectId)
    return {
      total: own.total,
      proof: own.proof,
      exposure: own.exposure,
      count: own.evidenceCount,
      incomingTotal: incoming.total,
      incomingProof: incoming.proof,
      incomingExposure: incoming.exposure,
      incomingCount: incoming.evidenceCount,
    }
  }

  registerContextProvider(
    'leverage',
    request => {
      if (!request.otherId) return null
      return leverageValues(request.subjectId, request.otherId)
    },
    {
      fields: LEVERAGE_FIELDS,
      validateField: field => Object.prototype.hasOwnProperty.call(LEVERAGE_FIELDS, field),
      resolveField: (request: ContextProviderRequest, field: string) => {
        if (!request.otherId) return null
        if (!Object.prototype.hasOwnProperty.call(LEVERAGE_FIELDS, field)) return null
        return leverageValues(request.subjectId, request.otherId)[field]
      },
    },
  )

  registerGameStateProvider({
    id: 'evidence-system',
    serialize: () => ({ records: serializeEvidence() }),
    restore: (data: unknown) => {
      const payload = data !== null && typeof data === 'object'
        ? data as Record<string, unknown>
        : null
      if (!payload || payload.records === undefined) {
        clearEvidence()
        return
      }
      restoreEvidence(payload.records)
    },
  })
}
