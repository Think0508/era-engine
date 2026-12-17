import type { PluginContext } from '../../core/types'
import { registerContextProvider } from '../../core/context-registry'
import { registerDefinitionLoader } from '../../core/definition-registry'
import type { EventFact } from '../event-fact-system/types'
import type {
  IntimacyEvaluationResult,
  SituationFrame,
  SituationFrameInput,
  SituationPerspective,
} from '../intimacy-situation/types'
import type { Agreement, StanceSnapshot } from '../relationship-system/types'
import type { KnowerState } from '../proposition-system/types'
import type { StakeProfile } from '../stake-system/types'
import type { ResponseState, ResponseStateInput, ResponseStateValues } from '../response-system/types'
import type { InteractionActionExecutor } from '../interaction-system/types'
import { parseNtrAgreement } from './agreement'
import { NTR_CONTEXT_FIELDS, createNtrContextProvider, isNtrContextField } from './context'
import { ntrCompleteExecutor, ntrDiscloseExecutor } from './executor'
import { registerNtrEffects } from './effects'
import {
  aggregateAwareness,
  cloneKnower,
  deriveAssessment,
  isAttemptInvolvementEvent,
  isRealizedInvolvementEvent,
  participantActors,
  participantIds,
  type NtrOtherSource,
} from './derive'
import { getNtrDefinitions, loadNtrDefinitions } from './load'
import type {
  NtrAgreementView,
  NtrBondInput,
  NtrBondReport,
  NtrHistoryEventView,
  NtrInvolvementConfig,
  NtrReactionResult,
  NtrReactInput,
  NtrSituationInput,
  NtrSituationReport,
} from './types'

interface StakeApi {
  get: (charId: string, targetId: string) => StakeProfile
}

interface RelationshipApi {
  get: (actorId: string, targetId: string) => StanceSnapshot
  listAgreements: (filter?: { party?: string; otherParty?: string; status?: 'active' | 'ended' }) => Agreement[]
  listTargets: (actorId: string, role?: string, options?: { includeEnded?: boolean }) => string[]
}

interface EventFactApi {
  get: (id: string) => EventFact | null
  list: (filter?: { actorId?: string }) => EventFact[]
}

interface ObservationApi {
  getEventKnowledge: (eventId: string, charId: string) => KnowerState | null
}

interface PropositionApi {
  get: (id: string) => unknown | null
  getKnower: (propositionId: string, charId: string) => KnowerState | null
}

interface IntimacyApi {
  compose: (input: SituationFrameInput) => SituationFrame
  getPerspective: (frame: SituationFrame, characterId: string) => SituationPerspective
  evaluate: (input: {
    frame: SituationFrame
    characterId: string
    counterpartRoles?: string[]
  }) => IntimacyEvaluationResult
}

interface ResponseApi {
  deriveState: (
    subject: {
      situation: { type: 'event'; eventId: string }
      characterId: string
      counterpartIds?: string[]
      contextValues?: Record<string, number>
    },
    overrides?: Partial<ResponseStateValues>,
  ) => ResponseState
  setState: (input: ResponseStateInput) => ResponseState
  getState: (characterId: string, targetId?: string | null) => ResponseState | null
  listStates: (characterId?: string) => ResponseState[]
}

interface Deps {
  stake: StakeApi
  relationship: RelationshipApi
  eventFact: EventFactApi
  observation: ObservationApi
  proposition: PropositionApi
  intimacy: IntimacyApi
  response: ResponseApi
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireNonEmpty(value: unknown, prefix: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${prefix}: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function activeRoles(stance: StanceSnapshot): string[] {
  return stance.roles.filter(role => role.endedAt === undefined).map(role => role.role)
}

function parseAgreements(
  agreements: Agreement[],
  subjectId: string,
  bondedId: string,
): NtrAgreementView[] {
  return agreements
    .filter(agreement => agreement.parties.includes(subjectId) && agreement.parties.includes(bondedId))
    .map(agreement => parseNtrAgreement(agreement))
}

function roleEntry(perspective: SituationPerspective, role: string): { known: boolean; holders: string[] } {
  const entry = perspective.roles.find(item => item.role === role)
  return { known: entry?.known === true, holders: entry?.holders.slice() ?? [] }
}

function resolveBondRoles(
  frame: SituationFrame,
  characterId: string,
  rawBondedId: unknown,
  prefix: string,
): string {
  const stakeholders = frame.roles.stakeholder
  if (!stakeholders) {
    throw new Error(`${prefix}: 情境帧缺少 stakeholder 角色位`)
  }
  if (!stakeholders.includes(characterId)) {
    throw new Error(`${prefix}: 角色 '${characterId}' 不在 stakeholder 角色位中`)
  }
  const bondedHolders = frame.roles.bonded
  if (!bondedHolders || bondedHolders.length === 0) {
    throw new Error(`${prefix}: 情境帧缺少 bonded 角色位或持有人`)
  }
  let bondedId: string
  if (rawBondedId !== undefined) {
    bondedId = requireNonEmpty(rawBondedId, prefix, 'bondedId')
    if (!bondedHolders.includes(bondedId)) {
      throw new Error(`${prefix}: bondedId '${bondedId}' 不在 bonded 角色位中`)
    }
  } else if (bondedHolders.length === 1) {
    bondedId = bondedHolders[0]
  } else {
    throw new Error(`${prefix}: bonded 角色位有多个持有人，必须显式提供 bondedId`)
  }
  if (bondedId === characterId) {
    throw new Error(`${prefix}: characterId 与 bondedId 不能相同`)
  }
  return bondedId
}

function involvementEventsFor(
  deps: Deps,
  eventIds: string[],
  config: NtrInvolvementConfig,
  bondedId: string,
  subjectId: string,
): EventFact[] {
  const events: EventFact[] = []
  for (const eventId of eventIds) {
    const event = deps.eventFact.get(eventId)
    if (!event) continue
    if (!isRealizedInvolvementEvent(event, config) && !isAttemptInvolvementEvent(event, config)) continue
    const actorIds = participantIds(event)
    if (!actorIds.has(bondedId)) continue
    const hasThird = [...actorIds].some(id => id !== bondedId && id !== subjectId)
    if (!hasThird) continue
    events.push(event)
  }
  return events
}

function thirdCandidates(
  frame: SituationFrame,
  perspective: SituationPerspective,
  objective: boolean,
  events: EventFact[],
  subjectId: string,
  bondedId: string,
): Array<{ characterId: string; role?: string }> {
  if (frame.roles.third !== undefined && !(objective && frame.roles.third.length === 0)) {
    const holders = objective
      ? frame.roles.third
      : (roleEntry(perspective, 'third').known ? roleEntry(perspective, 'third').holders : [])
    return holders
      .filter(id => id !== subjectId && id !== bondedId)
      .map(id => ({ characterId: id, role: 'third' }))
  }
  const ids = new Set<string>()
  for (const event of events) {
    for (const actor of participantActors(event)) {
      if (actor.characterId !== subjectId && actor.characterId !== bondedId) ids.add(actor.characterId)
    }
  }
  return [...ids].map(id => ({ characterId: id }))
}

function buildSituationReport(
  deps: Deps,
  frame: SituationFrame,
  characterId: string,
  bondedId: string,
  objective: boolean,
): NtrSituationReport {
  const config = getNtrDefinitions().involvement
  const perspective = deps.intimacy.getPerspective(frame, characterId)
  const perspectiveEventIds = perspective.events.map(entry => entry.eventId)
  const frameEventIds = frame.occurrences
    .filter((item): item is { kind: 'event'; eventId: string } => item.kind === 'event')
    .map(item => item.eventId)
  const consideredEventIds = objective ? frameEventIds : perspectiveEventIds
  const involvementEvents = involvementEventsFor(deps, consideredEventIds, config, bondedId, characterId)

  const knowledgeByEvent = new Map<string, KnowerState>()
  if (objective) {
    for (const event of involvementEvents) {
      const knower = deps.observation.getEventKnowledge(event.id, characterId)
      if (knower) knowledgeByEvent.set(event.id, knower)
    }
  } else {
    for (const entry of perspective.events) knowledgeByEvent.set(entry.eventId, entry.knowledge)
  }

  const knowledgeEntries: Array<{ knowledge: KnowerState | null | undefined }> = []
  for (const event of involvementEvents) {
    knowledgeEntries.push({ knowledge: knowledgeByEvent.get(event.id) ?? null })
  }
  for (const entry of perspective.propositions) {
    knowledgeEntries.push({ knowledge: entry.knowledge })
  }
  const awareness = aggregateAwareness(knowledgeEntries)

  const candidates = thirdCandidates(
    frame,
    perspective,
    objective,
    involvementEvents,
    characterId,
    bondedId,
  )

  const others: NtrOtherSource[] = candidates.map(candidate => {
    const stance = deps.relationship.get(bondedId, candidate.characterId)
    const relationshipRoles = activeRoles(stance)
    const events = involvementEvents.filter(event =>
      participantActors(event).some(actor => actor.characterId === candidate.characterId))
    return {
      characterId: candidate.characterId,
      known: true,
      role: candidate.role,
      events,
      relationshipRoles,
      stakeByBonded: deps.stake.get(candidate.characterId, bondedId),
      response: deps.response.getState(characterId, candidate.characterId),
    }
  })
  const subjectStance = deps.relationship.get(characterId, bondedId)
  const bondedStance = deps.relationship.get(bondedId, characterId)
  const agreements = parseAgreements(
    deps.relationship.listAgreements({ party: characterId, otherParty: bondedId, status: 'active' }),
    characterId,
    bondedId,
  )
  const base = deriveAssessment({
    subjectId: characterId,
    bondedId,
    subjectStake: deps.stake.get(characterId, bondedId),
    bondedStake: deps.stake.get(bondedId, characterId),
    rolesSubject: activeRoles(subjectStance),
    rolesBonded: activeRoles(bondedStance),
    agreements,
    others,
    awareness,
    propositions: perspective.propositions.map(entry => ({
      propositionId: entry.propositionId,
      knowledge: entry.knowledge,
    })),
    intentAttributions: perspective.intentAttributions,
    responses: deps.response.listStates(characterId),
    config,
  })

  const report: NtrSituationReport = {
    ...base,
    mode: objective ? 'objective' : 'perspective',
  }
  if (frame.focusEventId !== undefined) report.focusEventId = frame.focusEventId
  return report
}

function inspectSituationInternal(deps: Deps, raw: unknown, prefix: string): NtrSituationReport {
  if (!isPlainObject(raw)) throw new Error(`${prefix}: input 必须是对象`)
  const characterId = requireNonEmpty(raw.characterId, prefix, 'characterId')
  if (!isPlainObject(raw.frame)) throw new Error(`${prefix}: frame 必须是对象`)
  if (raw.objective !== undefined && typeof raw.objective !== 'boolean') {
    throw new Error(`${prefix}: objective 必须是布尔值`)
  }
  const objective = raw.objective === true
  const frame = deps.intimacy.compose(raw.frame as unknown as SituationFrameInput)
  const bondedId = resolveBondRoles(frame, characterId, raw.bondedId, prefix)
  return buildSituationReport(deps, frame, characterId, bondedId, objective)
}

function inspectBondInternal(deps: Deps, raw: unknown, prefix: string): NtrBondReport {
  if (!isPlainObject(raw)) throw new Error(`${prefix}: input 必须是对象`)
  const characterId = requireNonEmpty(raw.characterId, prefix, 'characterId')
  const bondedId = requireNonEmpty(raw.bondedId, prefix, 'bondedId')
  if (characterId === bondedId) throw new Error(`${prefix}: characterId 与 bondedId 不能相同`)
  if (raw.includeEndedAgreements !== undefined && typeof raw.includeEndedAgreements !== 'boolean') {
    throw new Error(`${prefix}: includeEndedAgreements 必须是布尔值`)
  }
  let propositionIds: string[] = []
  if (raw.propositionIds !== undefined) {
    if (!Array.isArray(raw.propositionIds)) {
      throw new Error(`${prefix}: propositionIds 必须是字符串数组`)
    }
    propositionIds = raw.propositionIds.map((id, index) =>
      requireNonEmpty(id, prefix, `propositionIds[${index}]`))
    for (const id of propositionIds) {
      if (deps.proposition.get(id) === null) {
        throw new Error(`${prefix}: propositionIds 引用的命题 '${id}' 不存在`)
      }
    }
  }

  const config = getNtrDefinitions().involvement
  const allEvents = deps.eventFact.list()
  const involvementEvents = allEvents.filter(event => {
    if (!isRealizedInvolvementEvent(event, config) && !isAttemptInvolvementEvent(event, config)) {
      return false
    }
    const actorIds = participantIds(event)
    if (!actorIds.has(bondedId)) return false
    return [...actorIds].some(id => id !== bondedId && id !== characterId)
  })

  const candidateIds = new Set<string>()
  for (const event of involvementEvents) {
    for (const actor of participantActors(event)) {
      if (actor.characterId !== characterId && actor.characterId !== bondedId) {
        candidateIds.add(actor.characterId)
      }
    }
  }
  for (const target of deps.relationship.listTargets(bondedId)) {
    if (target === characterId || target === bondedId) continue
    const roles = activeRoles(deps.relationship.get(bondedId, target))
    if (roles.some(role => config.roles.includes(role))) candidateIds.add(target)
  }

  const others: NtrOtherSource[] = [...candidateIds].map(candidateId => {
    const stance = deps.relationship.get(bondedId, candidateId)
    const relationshipRoles = activeRoles(stance).filter(role => config.roles.includes(role))
    const events = involvementEvents.filter(event =>
      participantActors(event).some(actor => actor.characterId === candidateId))
    return {
      characterId: candidateId,
      known: true,
      events,
      relationshipRoles,
      stakeByBonded: deps.stake.get(candidateId, bondedId),
      response: deps.response.getState(characterId, candidateId),
    }
  })

  const knowledgeEntries: Array<{ knowledge: KnowerState | null | undefined }> = []
  for (const event of involvementEvents) {
    knowledgeEntries.push({ knowledge: deps.observation.getEventKnowledge(event.id, characterId) })
  }
  const propositions: Array<{ propositionId: string; knowledge: KnowerState }> = []
  for (const propositionId of propositionIds) {
    const knowledge = deps.proposition.getKnower(propositionId, characterId)
    if (knowledge) {
      propositions.push({ propositionId, knowledge: cloneKnower(knowledge) })
      knowledgeEntries.push({ knowledge })
    }
  }
  const awareness = aggregateAwareness(knowledgeEntries)

  const agreementFilter: { party: string; otherParty: string; status?: 'active' | 'ended' } = {
    party: characterId,
    otherParty: bondedId,
  }
  if (raw.includeEndedAgreements !== true) agreementFilter.status = 'active'
  const agreements = parseAgreements(
    deps.relationship.listAgreements(agreementFilter),
    characterId,
    bondedId,
  )

  const base = deriveAssessment({
    subjectId: characterId,
    bondedId,
    subjectStake: deps.stake.get(characterId, bondedId),
    bondedStake: deps.stake.get(bondedId, characterId),
    rolesSubject: activeRoles(deps.relationship.get(characterId, bondedId)),
    rolesBonded: activeRoles(deps.relationship.get(bondedId, characterId)),
    agreements,
    others,
    awareness,
    propositions,
    intentAttributions: [],
    responses: deps.response.listStates(characterId),
    config,
  })

  const involvementIds = new Set(involvementEvents.map(event => event.id))
  const historyEvents = allEvents.filter(event =>
    involvementIds.has(event.id)
    || event.relatedEventIds.some(id => involvementIds.has(id)))
  const history: NtrHistoryEventView[] = historyEvents
    .slice()
    .sort((a, b) => (a.occurredAt ?? 0) - (b.occurredAt ?? 0) || a.id.localeCompare(b.id))
    .map(event => {
      const view: NtrHistoryEventView = {
        eventId: event.id,
        summary: event.summary,
        kind: event.kind,
        facets: event.facets.slice(),
        actors: participantActors(event).map(actor => ({ characterId: actor.characterId, role: actor.role })),
        involvement: isRealizedInvolvementEvent(event, config),
        attempt: isAttemptInvolvementEvent(event, config),
      }
      if (event.occurredAt !== undefined) view.occurredAt = event.occurredAt
      return view
    })

  return { ...base, history }
}

function reactInternal(deps: Deps, raw: unknown, prefix: string): NtrReactionResult {
  if (!isPlainObject(raw)) throw new Error(`${prefix}: input 必须是对象`)
  const characterId = requireNonEmpty(raw.characterId, prefix, 'characterId')
  if (!isPlainObject(raw.frame)) throw new Error(`${prefix}: frame 必须是对象`)
  if (raw.persist !== undefined && typeof raw.persist !== 'boolean') {
    throw new Error(`${prefix}: persist 必须是布尔值`)
  }
  let counterpartRoles: string[] | undefined
  if (raw.counterpartRoles !== undefined) {
    if (!Array.isArray(raw.counterpartRoles)) {
      throw new Error(`${prefix}: counterpartRoles 必须是字符串数组`)
    }
    counterpartRoles = raw.counterpartRoles.map((role, index) =>
      requireNonEmpty(role, prefix, `counterpartRoles[${index}]`))
  }
  const persist = raw.persist !== false
  const frame = deps.intimacy.compose(raw.frame as unknown as SituationFrameInput)
  const bondedId = resolveBondRoles(frame, characterId, raw.bondedId, prefix)
  const report = buildSituationReport(deps, frame, characterId, bondedId, false)
  const evaluation = deps.intimacy.evaluate({
    frame,
    characterId,
    ...(counterpartRoles ? { counterpartRoles } : {}),
  })
  const responses: ResponseState[] = []
  if (evaluation.known && evaluation.focusEventId) {
    for (const counterpartId of evaluation.counterpartIds) {
      const previous = deps.response.getState(characterId, counterpartId)
      const overrides: Partial<ResponseStateValues> | undefined = previous
        ? { selfAwareness: previous.selfAwareness, externalDisplay: previous.externalDisplay }
        : undefined
      const derived = deps.response.deriveState(
        {
          situation: { type: 'event', eventId: evaluation.focusEventId },
          characterId,
          counterpartIds: [counterpartId],
          contextValues: evaluation.contextValues,
        },
        overrides,
      )
      responses.push(persist ? deps.response.setState(derived) : derived)
    }
  }
  return { report, evaluation, responses, persisted: persist }
}

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'ntr',
    owner: 'ntr-system',
    load: (raw, _mod, modName) => loadNtrDefinitions(raw, modName),
  })
  registerNtrEffects()
}

export function onEnable(ctx: PluginContext): void {
  const deps: Deps = {
    stake: ctx.api.bindSync<StakeApi>('stake'),
    relationship: ctx.api.bindSync<RelationshipApi>('relationship'),
    eventFact: ctx.api.bindSync<EventFactApi>('event-fact'),
    observation: ctx.api.bindSync<ObservationApi>('observation'),
    proposition: ctx.api.bindSync<PropositionApi>('proposition'),
    intimacy: ctx.api.bindSync<IntimacyApi>('intimacy'),
    response: ctx.api.bindSync<ResponseApi>('response'),
  }

  const contextProvider = createNtrContextProvider({
    relationship: deps.relationship,
    stake: deps.stake,
    observation: deps.observation,
  })
  registerContextProvider('ntr', contextProvider.provider, {
    fields: NTR_CONTEXT_FIELDS,
    validateField: isNtrContextField,
    describeField: field => (isNtrContextField(field) ? NTR_CONTEXT_FIELDS[field] : null),
  })

  const interaction = ctx.api.bindSync<{
    registerExecutor: (id: string, executor: InteractionActionExecutor) => void
  }>('interaction')
  interaction.registerExecutor('ntr_complete', ntrCompleteExecutor)
  interaction.registerExecutor('ntr_disclose', ntrDiscloseExecutor)

  ctx.api.register('ntr', {
    inspectSituation: (input: NtrSituationInput): NtrSituationReport =>
      inspectSituationInternal(deps, input, 'ntr.inspectSituation'),
    inspectBond: (input: NtrBondInput): NtrBondReport =>
      inspectBondInternal(deps, input, 'ntr.inspectBond'),
    react: (input: NtrReactInput): NtrReactionResult =>
      reactInternal(deps, input, 'ntr.react'),
  })
}
