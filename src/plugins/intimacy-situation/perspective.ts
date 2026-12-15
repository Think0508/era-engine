import type { KnowerState } from '../proposition-system/types'
import { composeFrame, type FrameComposeDeps } from './compose'
import type {
  EventPerspectiveEntry,
  IntentAttribution,
  PropositionPerspectiveEntry,
  RolePerspectiveEntry,
  SituationPerspective,
  StateAssertion,
  StatePerspectiveEntry,
} from './types'

export interface PerspectiveDeps extends FrameComposeDeps {
  proposition: FrameComposeDeps['proposition'] & {
    getKnower(propositionId: string, characterId: string): KnowerState | null
  }
  observation: {
    getEventKnowledge(eventId: string, characterId: string): KnowerState | null
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function requireCharacterId(raw: unknown, prefix: string): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error(`${prefix}: characterId 必须是非空字符串`)
  }
  return raw.trim()
}

export function derivePerspective(
  rawFrame: unknown,
  rawCharacterId: unknown,
  deps: PerspectiveDeps,
  prefix = 'intimacy.getPerspective',
): SituationPerspective {
  const characterId = requireCharacterId(rawCharacterId, prefix)
  const frame = composeFrame(rawFrame, deps, prefix)

  const roles: RolePerspectiveEntry[] = []
  const events: EventPerspectiveEntry[] = []
  const propositions: PropositionPerspectiveEntry[] = []
  const states: StatePerspectiveEntry[] = []
  const intentAttributions: IntentAttribution[] = []

  const eventCache = new Map<string, KnowerState | null>()
  const propositionCache = new Map<string, KnowerState | null>()

  const eventKnowledge = (eventId: string): KnowerState | null => {
    if (eventCache.has(eventId)) return eventCache.get(eventId) ?? null
    const knowledge = deps.observation.getEventKnowledge(eventId, characterId) ?? null
    eventCache.set(eventId, knowledge)
    return knowledge
  }
  const propositionKnowledge = (propositionId: string): KnowerState | null => {
    if (propositionCache.has(propositionId)) return propositionCache.get(propositionId) ?? null
    const knowledge = deps.proposition.getKnower(propositionId, characterId) ?? null
    propositionCache.set(propositionId, knowledge)
    return knowledge
  }

  for (const [role, holders] of Object.entries(frame.roles)) {
    const rule = frame.roleAwareness?.[role]
    const sources: string[] = []
    const knownHolders = new Set<string>()

    if (rule?.public) {
      sources.push('public')
      for (const holder of holders) knownHolders.add(holder)
    }
    if (holders.includes(characterId)) {
      sources.push('self')
      knownHolders.add(characterId)
    }
    for (const eventId of rule?.revealedByEventIds ?? []) {
      if (eventKnowledge(eventId)) {
        sources.push(`event:${eventId}`)
        for (const holder of holders) knownHolders.add(holder)
      }
    }
    for (const propositionId of rule?.revealedByPropositionIds ?? []) {
      if (propositionKnowledge(propositionId)) {
        sources.push(`proposition:${propositionId}`)
        for (const holder of holders) knownHolders.add(holder)
      }
    }

    roles.push({
      role,
      known: sources.length > 0,
      holders: holders.filter(holder => knownHolders.has(holder)),
      sources,
    })
  }

  for (const occurrence of frame.occurrences) {
    if (occurrence.kind === 'event') {
      const knowledge = eventKnowledge(occurrence.eventId)
      if (knowledge) {
        events.push({
          kind: 'event',
          eventId: occurrence.eventId,
          knowledge: clone(knowledge),
        })
      }
      continue
    }
    if (occurrence.kind === 'proposition') {
      const knowledge = propositionKnowledge(occurrence.propositionId)
      if (knowledge) {
        propositions.push({
          kind: 'proposition',
          propositionId: occurrence.propositionId,
          knowledge: clone(knowledge),
        })
      }
      continue
    }

    const sources: string[] = []
    if (occurrence.subjectId === characterId && occurrence.knownBySubject !== false) {
      sources.push('self')
    }
    for (const eventId of occurrence.revealedByEventIds ?? []) {
      if (eventKnowledge(eventId)) sources.push(`event:${eventId}`)
    }
    for (const propositionId of occurrence.revealedByPropositionIds ?? []) {
      if (propositionKnowledge(propositionId)) sources.push(`proposition:${propositionId}`)
    }
    if (sources.length > 0) {
      const state: StateAssertion = clone(occurrence)
      states.push({ kind: 'state', state, sources })
    }
  }

  for (const attribution of frame.intentAttributions ?? []) {
    if (attribution.byCharacterId === characterId) intentAttributions.push(clone(attribution))
  }

  return { characterId, roles, events, propositions, states, intentAttributions }
}
