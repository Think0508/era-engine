import type { ContextProviderRequest } from '../../core/context-registry'
import type { Agreement, StanceSnapshot } from '../relationship-system/types'
import type { EventFact } from '../event-fact-system/types'
import type { KnowerState } from '../proposition-system/types'
import type { StakeProfile } from '../stake-system/types'
import { evaluateAgreementCoverage, parseNtrAgreement } from './agreement'
import {
  deriveEventVoluntary,
  isAttemptInvolvementEvent,
  isRealizedInvolvementEvent,
  participantIds,
} from './derive'
import { getNtrDefinitions } from './load'
import type { NtrAgreementView, NtrInvolvementConfig } from './types'

const LEVEL_CODE: Record<KnowerState['level'], number> = {
  unknown: 0,
  suspect: 1,
  believe: 2,
  certain: 3,
}

export const NTR_CONTEXT_FIELDS = {
  'role.stakeholder': { label: '焦点角色是该事件的 stakeholder', min: 0, max: 1 },
  'role.bonded': { label: '焦点角色是该事件的 bonded', min: 0, max: 1 },
  'role.third': { label: '焦点角色是该事件的 third', min: 0, max: 1 },
  'involvement.realized': { label: '事件含既成卷入', min: 0, max: 1 },
  'involvement.attempt': { label: '事件仅含试探/未成事卷入', min: 0, max: 1 },
  'involvement.actorCount': { label: '卷入事件参与者数', min: 0 },
  'knowledge.level': { label: '焦点角色对事件的知情等级(0..3)', min: 0, max: 3 },
  'event.voluntary': { label: '事件卷入自愿性(1=明确自愿)', min: 0, max: 1 },
  'subject.violation': { label: '焦点角色任一关联排他约定被违反', min: 0, max: 1 },
  'subject.permitted': { label: '焦点角色任一关联约定许可该卷入', min: 0, max: 1 },
  'pair.bonded': { label: 'other 是焦点角色的 bonded（被第三方卷入的 bonded）', min: 0, max: 1 },
  'pair.third': { label: 'other 是卷入焦点角色 bond 的 third', min: 0, max: 1 },
  'pair.partner': { label: 'other 是焦点角色的 partner/claim 对象', min: 0, max: 1 },
  'pair.involved': { label: 'other 是事件中的卷入参与者', min: 0, max: 1 },
  'pair.agreement.exclusive': { label: '焦点角色与 other 之间存在 active exclusive 约定', min: 0, max: 1 },
  'pair.agreement.open': { label: '焦点角色与 other 之间存在 active open 约定', min: 0, max: 1 },
  'pair.agreement.permission': { label: '焦点角色与 other 之间存在 active permission 约定', min: 0, max: 1 },
  'pair.violation': { label: '焦点角色与 other 之间的排他约定被本事件违反', min: 0, max: 1 },
  'pair.permitted': { label: '焦点角色与 other 之间的约定许可本事件', min: 0, max: 1 },
  'pair.perceivedClaim': { label: '焦点角色对 other 的 perceived claim（0..1）', min: 0, max: 1 },
  'pair.voluntary': { label: '本事件卷入对(焦点角色, other)是否明确自愿', min: 0, max: 1 },
} as const

export type NtrContextField = keyof typeof NTR_CONTEXT_FIELDS

export function isNtrContextField(field: string): field is NtrContextField {
  return Object.prototype.hasOwnProperty.call(NTR_CONTEXT_FIELDS, field)
}

export interface NtrContextDeps {
  relationship: {
    get(actorId: string, targetId: string): StanceSnapshot
    listAgreements(filter?: { party?: string; otherParty?: string; status?: 'active' | 'ended' }): Agreement[]
    listTargets(actorId: string, role?: string, options?: { includeEnded?: boolean }): string[]
  }
  stake: { get(charId: string, targetId: string): StakeProfile }
  observation: { getEventKnowledge(eventId: string, charId: string): KnowerState | null }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isEventSnapshot(value: unknown): value is EventFact {
  if (!isPlainObject(value)) return false
  return typeof value.id === 'string'
    && Array.isArray(value.facets)
    && Array.isArray(value.actors)
    && isPlainObject(value.constraints)
}

function hasAnyStake(stake: StakeProfile): boolean {
  return stake.romantic > 0 || stake.sexual > 0 || stake.partner > 0 || stake.exclusiveExpectation > 0
}

function activeAgreementsBetween(
  deps: NtrContextDeps,
  actorId: string,
  targetId: string,
): NtrAgreementView[] {
  const agreements = deps.relationship.listAgreements({ party: actorId, otherParty: targetId, status: 'active' })
  return agreements.map(agreement => parseNtrAgreement(agreement))
}

function hasRecognizedAgreement(views: NtrAgreementView[]): boolean {
  return views.some(view => view.mode !== 'other')
}

function partnerIdsOf(
  deps: NtrContextDeps,
  charId: string,
  cache: Map<string, string[]>,
): string[] {
  const cached = cache.get(charId)
  if (cached) return cached
  const candidates = new Set<string>()
  for (const target of deps.relationship.listTargets(charId)) {
    if (target !== charId) candidates.add(target)
  }
  for (const agreement of deps.relationship.listAgreements({ party: charId, status: 'active' })) {
    for (const party of agreement.parties) {
      if (party !== charId) candidates.add(party)
    }
  }
  const partners: string[] = []
  for (const candidate of candidates) {
    const stake = deps.stake.get(charId, candidate)
    if (stake.partner > 0 || stake.exclusiveExpectation > 0) {
      partners.push(candidate)
      continue
    }
    if (hasRecognizedAgreement(activeAgreementsBetween(deps, charId, candidate))) {
      partners.push(candidate)
    }
  }
  cache.set(charId, partners)
  return partners
}

function coverageForPair(
  deps: NtrContextDeps,
  event: EventFact,
  subjectId: string,
  pairId: string,
  actorIds: Set<string>,
): { violated: boolean; permitted: boolean } {
  const views = activeAgreementsBetween(deps, subjectId, pairId)
  if (views.length === 0) return { violated: false, permitted: false }
  const thirds = [...actorIds].filter(id => id !== subjectId && id !== pairId)
  let violated = false
  let permitted = false
  for (const thirdId of thirds) {
    const coverage = evaluateAgreementCoverage(views, {
      facets: event.facets,
      thirdId,
      source: 'event',
    })
    if (coverage.violated) violated = true
    if (coverage.permitted === true) permitted = true
  }
  return { violated, permitted: permitted && !violated }
}

function resolveContext(
  request: ContextProviderRequest,
  deps: NtrContextDeps,
  config: NtrInvolvementConfig,
): Record<string, number> | null {
  const event = request.situation
  if (!isEventSnapshot(event)) return null
  const realized = isRealizedInvolvementEvent(event, config)
  const attempted = isAttemptInvolvementEvent(event, config)
  if (!realized && !attempted) return null

  const actorIds = participantIds(event)
  if (actorIds.size < 2) return null

  const subjectId = request.subjectId
  const otherId = request.otherId ?? undefined

  const partnerCache = new Map<string, string[]>()
  const subjectPartners = partnerIdsOf(deps, subjectId, partnerCache)
  const subjectIsActor = actorIds.has(subjectId)

  // 焦点角色自己的 bond 对象：非 actor 时是他的 stake 对象；actor 时是他的 partner。
  const subjectBondTargets = new Set<string>(subjectPartners)
  if (!subjectIsActor) {
    for (const actorId of actorIds) {
      if (actorId === subjectId) continue
      if (hasAnyStake(deps.stake.get(subjectId, actorId))) subjectBondTargets.add(actorId)
      if (hasRecognizedAgreement(activeAgreementsBetween(deps, subjectId, actorId))) {
        subjectBondTargets.add(actorId)
      }
    }
  }

  const roleStakeholder = [...subjectBondTargets].some(
    target => actorIds.has(target) && [...actorIds].some(actorId => actorId !== subjectId && actorId !== target),
  )
  const roleBonded = subjectIsActor && subjectPartners.length > 0
  const roleThird = subjectIsActor && [...actorIds].some(actorId => {
    if (actorId === subjectId) return false
    return partnerIdsOf(deps, actorId, partnerCache).some(partner => partner !== subjectId)
  })

  const voluntary = deriveEventVoluntary(event)
  const knowledge = deps.observation.getEventKnowledge(event.id, subjectId)

  let subjectViolation = false
  let subjectPermitted = false
  for (const target of subjectBondTargets) {
    const check = coverageForPair(deps, event, subjectId, target, actorIds)
    if (check.violated) subjectViolation = true
    if (check.permitted) subjectPermitted = true
  }
  subjectPermitted = subjectPermitted && !subjectViolation

  const values: Record<string, number> = {
    'role.stakeholder': roleStakeholder ? 1 : 0,
    'role.bonded': roleBonded ? 1 : 0,
    'role.third': roleThird ? 1 : 0,
    'involvement.realized': realized ? 1 : 0,
    'involvement.attempt': attempted ? 1 : 0,
    'involvement.actorCount': actorIds.size,
    'knowledge.level': knowledge ? LEVEL_CODE[knowledge.level] : 0,
    'event.voluntary': voluntary === true ? 1 : 0,
    'subject.violation': subjectViolation ? 1 : 0,
    'subject.permitted': subjectPermitted ? 1 : 0,
  }

  if (otherId !== undefined) {
    const stakeToOther = deps.stake.get(subjectId, otherId)
    const pairAgreements = activeAgreementsBetween(deps, subjectId, otherId)
    const pairModes = new Set(pairAgreements.map(view => view.mode))
    const otherIsActor = actorIds.has(otherId)
    const otherBondTarget = [...actorIds].some(
      actorId =>
        actorId !== subjectId
        && actorId !== otherId
        && (hasAnyStake(deps.stake.get(subjectId, actorId))
          || hasRecognizedAgreement(activeAgreementsBetween(deps, subjectId, actorId))),
    )
    const pairBonded = otherIsActor
      && otherId !== subjectId
      && (hasAnyStake(stakeToOther) || hasRecognizedAgreement(pairAgreements))
      && [...actorIds].some(actorId => actorId !== subjectId && actorId !== otherId)
    const pairThird = otherIsActor
      && otherId !== subjectId
      && otherBondTarget
    const pairPartner = stakeToOther.partner > 0
      || stakeToOther.exclusiveExpectation > 0
      || hasRecognizedAgreement(pairAgreements)
    const pairCoverage = coverageForPair(deps, event, subjectId, otherId, actorIds)

    values['pair.bonded'] = pairBonded ? 1 : 0
    values['pair.third'] = pairThird ? 1 : 0
    values['pair.partner'] = pairPartner ? 1 : 0
    values['pair.involved'] = otherIsActor ? 1 : 0
    values['pair.agreement.exclusive'] = pairModes.has('exclusive') ? 1 : 0
    values['pair.agreement.open'] = pairModes.has('open') ? 1 : 0
    values['pair.agreement.permission'] = pairModes.has('permission') ? 1 : 0
    values['pair.violation'] = pairCoverage.violated ? 1 : 0
    values['pair.permitted'] = pairCoverage.permitted ? 1 : 0
    values['pair.perceivedClaim'] = Math.max(0, Math.min(1, stakeToOther.exclusiveExpectation / 100))
    values['pair.voluntary'] = voluntary === true ? 1 : 0
  }

  return values
}

export function createNtrContextProvider(deps: NtrContextDeps): {
  provider: (request: ContextProviderRequest) => Record<string, number> | null
  fields: typeof NTR_CONTEXT_FIELDS
} {
  return {
    fields: NTR_CONTEXT_FIELDS,
    provider: request => {
      const config = getNtrDefinitions().involvement
      return resolveContext(request, deps, config)
    },
  }
}
