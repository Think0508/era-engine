import { apiSystem } from '../../core/api'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import type { EventFact } from '../event-fact-system/types'
import { isRealizedInvolvementEvent, participantIds } from './derive'
import { getNtrDefinitions } from './load'

function characterName(charId: string): string {
  const character = entitySystem.get('character', charId) as { name?: unknown } | undefined
  return typeof character?.name === 'string' && character.name.trim() !== '' ? character.name : charId
}

/**
 * C1 content effect: 暗中调查目标（bonded）最近一次既成卷入事件。
 * 通过 observation.perceiveCue 的观察力 vs 难度判定写入焦点角色对 `event:<id>` 的
 * inference 信念（suspect/believe），不要求事件本身对观察者可见（适合暗查/偷看线索）。
 * 找不到目标相关的既成卷入事件时静默完成（没有可调查的内容），不凭空造事实。
 */
function resolveInvestigationTarget(execCtx: any): { actorId: string; targetId: string } | null {
  const actorId = typeof execCtx?.sourceId === 'string' ? execCtx.sourceId.trim() : ''
  const rawTarget = execCtx?._targetIds?.[0]
    ?? execCtx?.uiStore?.selectedCharacterId
    ?? execCtx?.selectedCharacterId
  const targetId = typeof rawTarget === 'string' ? rawTarget.trim() : ''
  if (!actorId || !targetId || actorId === targetId) return null
  return { actorId, targetId }
}

function latestInvolvementFor(deps: { eventFact: { list: (filter?: { actorId?: string }) => EventFact[] } }, actorId: string, targetId: string): EventFact | null {
  const config = getNtrDefinitions().involvement
  const events = deps.eventFact.list({ actorId: targetId })
  const candidates = events
    .filter(event => {
      if (!isRealizedInvolvementEvent(event, config)) return false
      const ids = participantIds(event)
      if (!ids.has(targetId)) return false
      return [...ids].some(id => id !== targetId && id !== actorId)
    })
    .sort((a, b) => (b.occurredAt ?? 0) - (a.occurredAt ?? 0) || b.id.localeCompare(a.id))
  return candidates[0] ?? null
}

export function registerNtrEffects(): void {
  if (!effectTypeRegistry.has('ntr_investigate')) {
    effectTypeRegistry.register('ntr_investigate', (params: any, execCtx: any) => {
    const actorId = typeof execCtx?.sourceId === 'string' ? execCtx.sourceId.trim() : ''
    const rawTarget = execCtx?._targetIds?.[0]
      ?? execCtx?.uiStore?.selectedCharacterId
      ?? execCtx?.selectedCharacterId
    const targetId = typeof rawTarget === 'string' ? rawTarget.trim() : ''
    if (!actorId || !targetId || actorId === targetId) {
      errorReporter.report({
        source: 'ntr-system',
        severity: 'warning',
        message: 'ntr_investigate: 缺少行动者或目标角色',
        suggestion: '为指令选择一个不同于行动者的目标角色',
      })
      return false
    }
    const difficulty = typeof params?.difficulty === 'number' && Number.isFinite(params.difficulty)
      ? Math.max(0, Math.min(100, params.difficulty))
      : 50

    const event = latestInvolvementFor(
      { eventFact: { list: filter => apiSystem.callSync('event-fact', 'list', filter) as EventFact[] } },
      actorId,
      targetId,
    )
    if (!event) return true

    apiSystem.callSync('observation', 'perceiveCue', {
      observerId: actorId,
      subjectId: targetId,
      propositionId: `event:${event.id}`,
      content: event.summary,
      difficulty,
      basis: 'inference',
    })
    return true
    })
  }

  if (!effectTypeRegistry.has('ntr_collect_evidence')) {
    effectTypeRegistry.register('ntr_collect_evidence', (params: any, execCtx: any) => {
    const resolved = resolveInvestigationTarget(execCtx)
    if (!resolved) {
      errorReporter.report({
        source: 'ntr-system',
        severity: 'warning',
        message: 'ntr_collect_evidence: 缺少行动者或目标角色',
        suggestion: '为指令选择一个不同于行动者的目标角色',
      })
      return false
    }
    const { actorId, targetId } = resolved
    const difficulty = typeof params?.difficulty === 'number' && Number.isFinite(params.difficulty)
      ? Math.max(0, Math.min(100, params.difficulty))
      : 50
    const event = latestInvolvementFor(
      { eventFact: { list: filter => apiSystem.callSync('event-fact', 'list', filter) as EventFact[] } },
      actorId,
      targetId,
    )
    if (!event) return true

    let knowledge = apiSystem.callSync('observation', 'getEventKnowledge', event.id, actorId) as
      { level?: string } | null
    if (!knowledge) {
      const cue = apiSystem.callSync('observation', 'perceiveCue', {
        observerId: actorId,
        subjectId: targetId,
        propositionId: `event:${event.id}`,
        content: event.summary,
        difficulty,
        basis: 'inference',
      }) as { perceived?: boolean; level?: string | null }
      if (!cue?.perceived || !cue.level) return true
      knowledge = { level: cue.level }
    }

    const level = typeof knowledge.level === 'string' ? knowledge.level : 'suspect'
    const strength = typeof params?.strength === 'number' && Number.isFinite(params.strength)
      ? Math.max(0, Math.min(100, Math.round(params.strength)))
      : level === 'certain' ? 90 : level === 'believe' ? 60 : 30
    const record = apiSystem.callSync('evidence', 'record', {
      kind: 'ntr_involvement',
      summary: `关于「${event.summary}」的证据`,
      eventId: event.id,
      holderIds: [actorId],
      targetIds: [targetId],
      strength,
      facets: ['ntr', 'involvement'],
      payload: { eventId: event.id, targetId, source: 'ntr_collect_evidence' },
    }) as { id?: string } | null
    const evidenceId = typeof record?.id === 'string' ? record.id : ''
    if (evidenceId !== '') {
      apiSystem.callSync('observation', 'applyEvidence', {
        characterId: actorId,
        propositionId: `event:${event.id}`,
        content: event.summary,
        evidenceIds: [evidenceId],
        direction: 'support',
        level: 'believe',
      })
    }
    return true
    })
  }

  if (!effectTypeRegistry.has('ntr_disclose_latest')) {
    effectTypeRegistry.register('ntr_disclose_latest', (params: any, execCtx: any) => {
      const resolved = resolveInvestigationTarget(execCtx)
      if (!resolved) {
        errorReporter.report({
          source: 'ntr-system',
          severity: 'warning',
          message: 'ntr_disclose_latest: 缺少行动者或目标角色',
          suggestion: '为指令选择一个不同于行动者的目标角色',
        })
        return false
      }
      const { actorId, targetId } = resolved
      const config = getNtrDefinitions().involvement
      const events = apiSystem.callSync('event-fact', 'list', { actorId: targetId }) as EventFact[]
      const candidates = events
        .filter(event => {
          if (!isRealizedInvolvementEvent(event, config)) return false
          const ids = participantIds(event)
          return ids.has(targetId) && ids.size >= 2
        })
        .filter(event => apiSystem.callSync('observation', 'getEventKnowledge', event.id, actorId) !== null)
        .sort((a, b) => (b.occurredAt ?? 0) - (a.occurredAt ?? 0) || b.id.localeCompare(a.id))
      const event = candidates[0]
      if (!event) return true

      const targetKnowledge = apiSystem.callSync('observation', 'getEventKnowledge', event.id, targetId)
      if (targetKnowledge === null) {
        apiSystem.callSync('observation', 'learnEvent', {
          eventId: event.id,
          knowerId: targetId,
          basis: 'told',
          level: 'believe',
        })
      }
      apiSystem.callSync('interaction', 'attempt', {
        actorId,
        kind: 'disclosure',
        summary: `${characterName(actorId)} 向 ${characterName(targetId)} 挑明了「${event.summary}」。`,
        targetIds: [targetId],
        difficulty: 0,
        reactionDelayMinutes: typeof params?.reactionDelayMinutes === 'number' && Number.isFinite(params.reactionDelayMinutes)
          ? Math.max(0, params.reactionDelayMinutes)
          : 30,
        intent: 'intentional',
        facets: ['disclosure', 'ntr_disclosure'],
        payload: { ntr: { disclosure: { eventId: event.id, disclosedBy: actorId, disclosedTo: targetId } } },
        relatedEventIds: [event.id],
      })
      return true
    })
  }

  if (!effectTypeRegistry.has('ntr_threaten')) {
    effectTypeRegistry.register('ntr_threaten', (params: any, execCtx: any) => {
      const resolved = resolveInvestigationTarget(execCtx)
      if (!resolved) {
        errorReporter.report({
          source: 'ntr-system',
          severity: 'warning',
          message: 'ntr_threaten: 缺少行动者或目标角色',
          suggestion: '为指令选择一个不同于行动者的目标角色',
        })
        return false
      }
      const { actorId, targetId } = resolved
      const evidences = apiSystem.callSync('evidence', 'list', { holderId: actorId, targetId }) as Array<{ id: string }>
      const evidenceIds = evidences.map(item => item.id).filter(id => typeof id === 'string' && id !== '')
      const demand = typeof params?.demand === 'string' && params.demand.trim() !== ''
        ? params.demand.trim()
        : '按我说的做。'
      const consequence = typeof params?.consequence === 'string' && params.consequence.trim() !== ''
        ? params.consequence.trim()
        : '把这件事公开。'
      const credibility = evidenceIds.length > 0 ? 60 : 20
      const difficulty = typeof params?.difficulty === 'number' && Number.isFinite(params.difficulty)
        ? Math.max(0, Math.min(100, params.difficulty))
        : 10
      apiSystem.callSync('interaction', 'attempt', {
        actorId,
        kind: 'threat',
        summary: `${characterName(actorId)} 以把柄要挟 ${characterName(targetId)}。`,
        targetIds: [targetId],
        difficulty,
        reactionDelayMinutes: typeof params?.reactionDelayMinutes === 'number' && Number.isFinite(params.reactionDelayMinutes)
          ? Math.max(0, params.reactionDelayMinutes)
          : 30,
        intent: 'intentional',
        facets: ['threat', 'coercion'],
        situationType: 'threat',
        threat: {
          demand,
          consequence,
          credibility,
          ...(evidenceIds.length > 0 ? { evidenceIds } : {}),
        },
        payload: { ntr: { threat: true, evidenceIds } },
      })
      return true
    })
  }
}
