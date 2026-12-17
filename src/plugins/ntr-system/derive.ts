import type { EventFact } from '../event-fact-system/types'
import type { IntentAttribution } from '../intimacy-situation/types'
import type { AwarenessLevel, KnowerState } from '../proposition-system/types'
import type { StakeProfile } from '../stake-system/types'
import type { ResponseState } from '../response-system/types'
import { evaluateAgreementCoverage, summarizeAgreementMode } from './agreement'
import type {
  NtrAgreementView,
  NtrBondBaseReport,
  NtrInvolvementConfig,
  NtrInvolvementEventView,
  NtrInvolvementReport,
  NtrJudgments,
  NtrKnowledgeReport,
  NtrOtherReport,
  NtrTriState,
} from './types'

const LEVEL_ORDER: Record<AwarenessLevel, number> = {
  unknown: 0,
  suspect: 1,
  believe: 2,
  certain: 3,
}

const EMPTY_STAKE: StakeProfile = {
  romantic: 0,
  sexual: 0,
  partner: 0,
  exclusiveExpectation: 0,
  investment: 0,
  confidence: 0,
  evidence: [],
  roles: [],
}

export function cloneStake(stake: StakeProfile | undefined): StakeProfile {
  return stake ? JSON.parse(JSON.stringify(stake)) as StakeProfile : { ...EMPTY_STAKE, evidence: [], roles: [] }
}

export function cloneKnower(knower: KnowerState | undefined | null): KnowerState {
  if (!knower) return { level: 'unknown' }
  return JSON.parse(JSON.stringify(knower)) as KnowerState
}

/** 非参与者的 actor 角色（目击/在场/旁观等；不算卷入参与者，不作为第三方或自愿性依据） */
const NON_PARTICIPANT_ROLES = new Set(['witness', 'present', 'observer', 'audience'])

export function isParticipantActor(actor: EventFact['actors'][number]): boolean {
  return !NON_PARTICIPANT_ROLES.has(actor.role.trim().toLowerCase())
}

export function participantActors(event: EventFact): EventFact['actors'] {
  return event.actors.filter(isParticipantActor)
}

export function participantIds(event: EventFact): Set<string> {
  return new Set(participantActors(event).map(actor => actor.characterId))
}

export function isRealizedInvolvementEvent(event: EventFact, config: NtrInvolvementConfig): boolean {
  return event.facets.some(facet => config.realizedFacets.includes(facet))
}

export function isAttemptInvolvementEvent(event: EventFact, config: NtrInvolvementConfig): boolean {
  if (isRealizedInvolvementEvent(event, config)) return false
  return event.facets.some(facet => config.attemptFacets.includes(facet))
}

/**
 * 事件中参与者的自愿性（只统计参与者，忽略 witness/present 等旁观角色）：
 * - 命中约束/意图/事件 facets 的胁迫、无意识、诱导 → false；
 * - 所有参与者都有明确意图且均为 intentional/accidental → true；
 * - 信息不足 → 'unknown'（不默认为自愿）。
 */
export function deriveEventVoluntary(event: EventFact): NtrTriState {
  if (event.facets.some(facet => facet === 'coerced' || facet === 'forced' || facet === 'unconscious')) {
    return false
  }
  const participants = participantActors(event)
  for (const actor of participants) {
    const constraints = event.constraints[actor.characterId]
    if (constraints?.coerced === true || constraints?.restricted === true) return false
    if (actor.intent === 'coerced' || actor.intent === 'unconscious' || actor.intent === 'induced') {
      return false
    }
  }
  if (participants.length === 0) return 'unknown'
  if (participants.some(actor => actor.intent === undefined)) return 'unknown'
  return participants.every(actor => actor.intent === 'intentional' || actor.intent === 'accidental')
}

function eventInvolvesPair(event: EventFact, bondedId: string, otherId: string): boolean {
  const ids = participantIds(event)
  return ids.has(bondedId) && ids.has(otherId)
}

function buildEventView(event: EventFact, config: NtrInvolvementConfig): NtrInvolvementEventView {
  const view: NtrInvolvementEventView = {
    eventId: event.id,
    summary: event.summary,
    kind: event.kind,
    facets: event.facets.slice(),
    realized: isRealizedInvolvementEvent(event, config),
    attempted: isAttemptInvolvementEvent(event, config),
    voluntary: deriveEventVoluntary(event),
    actors: event.actors.map(actor => {
      const entry: { characterId: string; role: string; intent?: EventFact['actors'][number]['intent'] } = {
        characterId: actor.characterId,
        role: actor.role,
      }
      if (actor.intent !== undefined) entry.intent = actor.intent
      return entry
    }),
  }
  if (event.occurredAt !== undefined) view.occurredAt = event.occurredAt
  return view
}

function aggregateVoluntary(events: NtrInvolvementEventView[]): NtrTriState {
  const realized = events.filter(event => event.realized)
  if (realized.length === 0) return 'unknown'
  if (realized.some(event => event.voluntary === false)) return false
  if (realized.every(event => event.voluntary === true)) return true
  return 'unknown'
}

function deriveContinuity(realizedCount: number, hasAttempt: boolean, hasRelationship: boolean): NtrInvolvementReport['continuity'] {
  if (realizedCount === 0 && !hasAttempt && !hasRelationship) return 'none'
  if (realizedCount === 0 && !hasRelationship) return 'attempt'
  if (realizedCount === 1 && !hasRelationship) return 'single'
  return 'ongoing'
}

export function emptyInvolvement(): NtrInvolvementReport {
  return {
    realized: false,
    attempted: false,
    continuity: 'none',
    voluntary: 'unknown',
    events: [],
    relationshipRoles: [],
  }
}

export interface AgreementCoverageSummary {
  applicable: boolean
  permitted: NtrTriState
  violated: boolean
  arranged: boolean
  evidence: string[]
}

function summarizeCoverage(
  agreements: NtrAgreementView[],
  sources: Array<{ facets: string[]; thirdId?: string; source: 'event' | 'relationship' }>,
): AgreementCoverageSummary {
  let anyApplicable = false
  let anyViolated = false
  let allPermitted = sources.length > 0
  let someDecidedFalse = false
  const evidence: string[] = []
  for (const source of sources) {
    const coverage = evaluateAgreementCoverage(agreements, source)
    if (coverage.applicable) anyApplicable = true
    if (coverage.violated) anyViolated = true
    if (coverage.permitted !== true) allPermitted = false
    if (coverage.permitted === false) someDecidedFalse = true
    evidence.push(...coverage.evidence)
  }
  let permitted: NtrTriState = 'unknown'
  if (anyViolated) permitted = false
  else if (sources.length > 0 && allPermitted) permitted = true
  else if (anyApplicable && someDecidedFalse) permitted = false
  const arranged = agreements.some(
    agreement =>
      agreement.status === 'active'
      && agreement.terms.arranged
      && (agreement.mode === 'open' || agreement.mode === 'permission'),
  )
  return {
    applicable: anyApplicable,
    permitted,
    violated: anyViolated,
    arranged,
    evidence: [...new Set(evidence)],
  }
}

function collectOtherSources(
  events: EventFact[],
  relationshipRoles: string[],
): Array<{ facets: string[]; source: 'event' | 'relationship'; eventId?: string }> {
  const sources: Array<{ facets: string[]; source: 'event' | 'relationship'; eventId?: string }> = []
  for (const event of events) {
    if (event.facets.length === 0) continue
    const source = { facets: event.facets.slice(), source: 'event' as const }
    sources.push({ ...source, eventId: event.id })
  }
  if (relationshipRoles.length > 0) {
    sources.push({ facets: [], source: 'relationship' })
  }
  return sources
}

export interface NtrOtherSource {
  characterId?: string
  known: boolean
  role?: string
  events: EventFact[]
  relationshipRoles: string[]
  stakeByBonded: StakeProfile
  response?: ResponseState | null
}

export interface NtrAssessmentInput {
  subjectId: string
  bondedId: string
  subjectStake: StakeProfile
  bondedStake: StakeProfile
  rolesSubject: string[]
  rolesBonded: string[]
  agreements: NtrAgreementView[]
  others: NtrOtherSource[]
  awareness: KnowerState
  propositions: Array<{ propositionId: string; knowledge: KnowerState }>
  intentAttributions: IntentAttribution[]
  responses: ResponseState[]
  config: NtrInvolvementConfig
}

function hasRomanticOrSexualStake(stake: StakeProfile): boolean {
  return stake.romantic > 0 || stake.sexual > 0
}

function hasAnyStake(stake: StakeProfile): boolean {
  return stake.romantic > 0 || stake.sexual > 0 || stake.partner > 0 || stake.exclusiveExpectation > 0
}

function buildOtherReport(
  source: NtrOtherSource,
  input: NtrAssessmentInput,
): { report: NtrOtherReport; coverage: AgreementCoverageSummary; evidence: string[] } {
  const events = source.characterId !== undefined
    ? source.events.filter(event =>
      eventInvolvesPair(event, input.bondedId, source.characterId as string)
      && (isRealizedInvolvementEvent(event, input.config) || isAttemptInvolvementEvent(event, input.config)))
    : source.events.filter(event =>
      isRealizedInvolvementEvent(event, input.config) || isAttemptInvolvementEvent(event, input.config))
  const eventViews = events.map(event => buildEventView(event, input.config))
  const realizedCount = eventViews.filter(event => event.realized).length
  const hasAttempt = eventViews.some(event => event.attempted)
  const relationshipRoles = source.relationshipRoles.filter(role => input.config.roles.includes(role))
  const realizedEvents = events.filter(event => isRealizedInvolvementEvent(event, input.config))
  const sources = collectOtherSources(realizedEvents, relationshipRoles)
    .map(item => ({ ...item, thirdId: source.characterId }))
  const coverage = summarizeCoverage(input.agreements, sources)

  const involvement: NtrInvolvementReport = {
    realized: realizedCount > 0 || relationshipRoles.length > 0,
    attempted: hasAttempt,
    continuity: deriveContinuity(realizedCount, hasAttempt, relationshipRoles.length > 0),
    voluntary: aggregateVoluntary(eventViews),
    events: eventViews,
    relationshipRoles,
  }
  const report: NtrOtherReport = {
    known: source.known,
    involvement,
    permitted: coverage.permitted,
    rival: hasRomanticOrSexualStake(input.subjectStake) && hasRomanticOrSexualStake(source.stakeByBonded),
    stakeByBonded: cloneStake(source.stakeByBonded),
    response: source.response ? JSON.parse(JSON.stringify(source.response)) as ResponseState : null,
  }
  if (source.characterId !== undefined) report.characterId = source.characterId
  if (source.role !== undefined) report.role = source.role
  const evidence: string[] = []
  if (source.characterId !== undefined) {
    for (const event of events) evidence.push(`involvement:event:${event.id}`)
    for (const role of relationshipRoles) evidence.push(`involvement:role:${source.characterId}:${role}`)
  }
  return { report, coverage, evidence }
}

function aggregateInvolvement(others: NtrOtherReport[]): NtrInvolvementReport {
  const eventsById = new Map<string, NtrInvolvementEventView>()
  const relationshipRoles = new Set<string>()
  for (const other of others) {
    for (const event of other.involvement.events) eventsById.set(event.eventId, event)
    for (const role of other.involvement.relationshipRoles) relationshipRoles.add(role)
  }
  const events = [...eventsById.values()].sort((a, b) => a.eventId.localeCompare(b.eventId))
  const realized = others.some(other => other.involvement.realized)
  const attempted = others.some(other => other.involvement.attempted)
  const realizedCount = events.filter(event => event.realized).length
  const hasRelationship = [...relationshipRoles].length > 0
  return {
    realized,
    attempted,
    continuity: deriveContinuity(realizedCount, attempted && !realized, hasRelationship),
    voluntary: aggregateVoluntary(events),
    events,
    relationshipRoles: [...relationshipRoles],
  }
}

function deriveBondFlags(input: NtrAssessmentInput): { mutualPartner: boolean; recognizedBond: boolean } {
  const mutualPartner = (input.subjectStake.partner > 0 && input.bondedStake.partner > 0)
    || input.agreements.some(
      agreement =>
        agreement.status === 'active'
        && (agreement.mode === 'exclusive' || agreement.mode === 'open' || agreement.mode === 'permission'),
    )
  const recognizedBond = mutualPartner
    || (input.rolesSubject.length > 0 && input.rolesBonded.length > 0)
  return { mutualPartner, recognizedBond }
}

function deriveJudgments(
  input: NtrAssessmentInput,
  others: NtrOtherReport[],
  coverage: AgreementCoverageSummary,
  involvement: NtrInvolvementReport,
  recognizedBond: boolean,
): NtrJudgments {
  const ntrFamily = hasAnyStake(input.subjectStake) && (involvement.realized || involvement.attempted)
  let voluntaryInfidelity: NtrTriState = false
  if (coverage.violated) {
    const realizedEvents = involvement.events.filter(event => event.realized)
    if (realizedEvents.some(event => event.voluntary === true)) voluntaryInfidelity = true
    else if (realizedEvents.length > 0 && realizedEvents.every(event => event.voluntary === false)) {
      voluntaryInfidelity = false
    } else voluntaryInfidelity = 'unknown'
  }
  const level = input.awareness.level
  return {
    ntrFamily,
    exclusiveViolation: coverage.violated,
    voluntaryInfidelity,
    permitted: coverage.permitted,
    arranged: coverage.arranged,
    bss: hasAnyStake(input.subjectStake) && involvement.realized && !recognizedBond,
    rival: others.some(other => other.rival),
    undisclosed: involvement.realized && (level === 'unknown' || level === 'suspect'),
    halfDiscovered: involvement.realized && (level === 'suspect' || level === 'believe'),
    confirmed: involvement.realized && level === 'certain',
    attemptOnly: involvement.attempted && !involvement.realized,
    multipleThirds: others.length > 1,
  }
}

export function deriveAssessment(input: NtrAssessmentInput): NtrBondBaseReport {
  const others: NtrOtherReport[] = []
  const evidence: string[] = []
  const coverageSources: Array<{ facets: string[]; thirdId?: string; source: 'event' | 'relationship' }> = []

  for (const source of input.others) {
    const built = buildOtherReport(source, input)
    others.push(built.report)
    evidence.push(...built.evidence)
    if (source.characterId !== undefined) {
      const realizedEvents = source.events.filter(event =>
        eventInvolvesPair(event, input.bondedId, source.characterId as string)
        && isRealizedInvolvementEvent(event, input.config))
      for (const event of realizedEvents) {
        coverageSources.push({ facets: event.facets.slice(), thirdId: source.characterId, source: 'event' })
      }
      if (built.report.involvement.relationshipRoles.length > 0) {
        coverageSources.push({ facets: [], thirdId: source.characterId, source: 'relationship' })
      }
    } else {
      for (const event of source.events.filter(item => isRealizedInvolvementEvent(item, input.config))) {
        coverageSources.push({ facets: event.facets.slice(), source: 'event' })
      }
    }
  }

  const involvement = aggregateInvolvement(others)
  const coverage = summarizeCoverage(input.agreements, coverageSources)
  evidence.push(...coverage.evidence)
  const bondFlags = deriveBondFlags(input)
  const judgments = deriveJudgments(input, others, coverage, involvement, bondFlags.recognizedBond)

  const knowledge: NtrKnowledgeReport = {
    subject: cloneKnower(input.awareness),
    propositions: input.propositions.map(item => ({
      propositionId: item.propositionId,
      knowledge: cloneKnower(item.knowledge),
    })),
    intentAttributions: input.intentAttributions.map(item => ({ ...item })),
  }

  for (const agreement of input.agreements) {
    evidence.push(`agreement:${agreement.id}:${agreement.mode}`)
    for (const warning of agreement.terms.warnings) {
      evidence.push(`agreement:${agreement.id}:warning:${warning}`)
    }
  }
  evidence.push(`stake:romantic=${input.subjectStake.romantic}`, `stake:sexual=${input.subjectStake.sexual}`)
  evidence.push(`stake:partner=${input.subjectStake.partner}`, `stake:exclusiveExpectation=${input.subjectStake.exclusiveExpectation}`)
  evidence.push(`knowledge:${input.awareness.level}`)

  return {
    subjectId: input.subjectId,
    bondedId: input.bondedId,
    stake: cloneStake(input.subjectStake),
    bondedStake: cloneStake(input.bondedStake),
    perceivedClaim: input.subjectStake.exclusiveExpectation,
    rolesSubject: input.rolesSubject.slice(),
    rolesBonded: input.rolesBonded.slice(),
    recognizedBond: bondFlags.recognizedBond,
    mutualPartner: bondFlags.mutualPartner,
    agreements: input.agreements.map(agreement => JSON.parse(JSON.stringify(agreement)) as NtrAgreementView),
    agreementMode: summarizeAgreementMode(input.agreements),
    others,
    involvement,
    knowledge,
    judgments,
    responses: input.responses.map(state => JSON.parse(JSON.stringify(state)) as ResponseState),
    evidence: [...new Set(evidence)],
  }
}

export function aggregateAwareness(entries: Array<{ knowledge: KnowerState | null | undefined }>): KnowerState {
  let best: KnowerState | null = null
  for (const entry of entries) {
    const knowledge = entry.knowledge
    if (!knowledge) continue
    if (!best || LEVEL_ORDER[knowledge.level] > LEVEL_ORDER[best.level]) {
      best = knowledge
    }
  }
  return cloneKnower(best)
}

export function maxAwareness(levels: KnowerState[]): KnowerState {
  return aggregateAwareness(levels.map(knowledge => ({ knowledge })))
}
