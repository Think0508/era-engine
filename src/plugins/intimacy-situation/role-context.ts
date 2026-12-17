import type { StanceSnapshot } from '../relationship-system/types'
import type { StakeProfile } from '../stake-system/types'
import type { SituationPerspective } from './types'

export interface RoleContextDeps {
  relationship: {
    get(actorId: string, targetId: string): StanceSnapshot
    listAgreements(filter?: { status?: string }): Array<{
      type: string
      parties: string[]
      status: string
    }>
  }
  stake: { get(charId: string, targetId: string): StakeProfile }
}

const STAKE_FIELDS = [
  'romantic',
  'sexual',
  'partner',
  'exclusiveExpectation',
  'investment',
  'confidence',
] as const

const SAFE_SEGMENT = /^[A-Za-z][A-Za-z0-9_-]*$/

const INTENT_CODES: Record<string, number> = {
  intentional: 1,
  accidental: 2,
  induced: 3,
  coerced: 4,
  unconscious: 5,
}

function safe(value: string): boolean {
  return SAFE_SEGMENT.test(value)
}

/**
 * 把已知角色位之间的关系/stake 展开成 `intimacy.*` 上下文字段。
 * 只使用焦点视角中已知且唯一持有人的角色位；多持有人或未知角色位不生成歧义字段。
 * 提供 focusEventId 时，额外把焦点角色对焦点事件行动者的意图归因编码为
 * `intimacy.intent.<actorRole>`（intentional=1 / accidental=2 / induced=3 / coerced=4 / unconscious=5）。
 */
export function deriveRoleContextValues(
  perspective: SituationPerspective,
  deps: RoleContextDeps,
  focusEventId?: string,
): Record<string, number> {
  const singleHolders: Array<{ role: string; characterId: string }> = []
  for (const entry of perspective.roles) {
    if (!entry.known || entry.holders.length !== 1) continue
    if (!safe(entry.role)) continue
    singleHolders.push({ role: entry.role, characterId: entry.holders[0] })
  }

  const activeAgreements = deps.relationship.listAgreements({ status: 'active' })
  const values: Record<string, number> = {}
  if (focusEventId !== undefined) {
    for (const attribution of perspective.intentAttributions) {
      if (attribution.eventId !== focusEventId) continue
      const code = INTENT_CODES[attribution.intent]
      if (code === undefined) continue
      const matchingRoles = singleHolders.filter(item => item.characterId === attribution.actorId)
      if (matchingRoles.length !== 1) continue
      values[`intimacy.intent.${matchingRoles[0].role}`] = code
    }
  }
  for (const from of singleHolders) {
    for (const to of singleHolders) {
      if (from.role === to.role) continue
      if (from.characterId === to.characterId) continue

      const stance = deps.relationship.get(from.characterId, to.characterId)
      for (const [axis, value] of Object.entries(stance.values)) {
        if (!safe(axis) || typeof value !== 'number' || !Number.isFinite(value)) continue
        values[`intimacy.relation.${from.role}.${to.role}.${axis}`] = value
      }
      for (const consent of stance.consents) {
        if (!safe(consent.act)) continue
        values[`intimacy.consent.${from.role}.${to.role}.${consent.act}`] =
          consent.policy === 'allow' ? 1 : 0
      }
      for (const agreement of activeAgreements) {
        if (!safe(agreement.type)) continue
        if (!agreement.parties.includes(from.characterId)) continue
        if (!agreement.parties.includes(to.characterId)) continue
        values[`intimacy.agreement.${from.role}.${to.role}.${agreement.type}`] = 1
      }

      const stake = deps.stake.get(from.characterId, to.characterId)
      const stakeRecord = stake as unknown as Record<string, unknown>
      for (const field of STAKE_FIELDS) {
        const value = stakeRecord[field]
        if (typeof value !== 'number' || !Number.isFinite(value)) continue
        values[`intimacy.stake.${from.role}.${to.role}.${field}`] = value
      }
    }
  }
  return values
}
