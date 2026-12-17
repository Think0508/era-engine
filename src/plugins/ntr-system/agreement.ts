import type { Agreement } from '../relationship-system/types'
import type {
  NtrAgreementMode,
  NtrAgreementScope,
  NtrAgreementTermsView,
  NtrAgreementView,
  NtrDisclosure,
  NtrTriState,
} from './types'

const MODES = ['exclusive', 'open', 'permission'] as const
const SCOPES = ['sexual', 'romantic', 'both'] as const
const DISCLOSURES = ['required', 'optional', 'secret'] as const
const SEXUAL_SCOPE_FACETS = new Set(['sexual', 'intimacy', 'infidelity'])
const ROMANTIC_SCOPE_FACETS = new Set(['romantic', 'affair', 'romance'])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readStringList(
  value: unknown,
  label: string,
  warnings: string[],
): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    warnings.push(`terms.${label} 应为字符串数组，已忽略`)
    return undefined
  }
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '') {
      warnings.push(`terms.${label} 含非字符串/空项，已忽略整个字段`)
      return undefined
    }
    const normalized = item.trim()
    if (!result.includes(normalized)) result.push(normalized)
  }
  return result
}

function readPartners(value: unknown, warnings: string[]): string[] | 'any' | undefined {
  if (value === undefined) return undefined
  if (value === 'any') return 'any'
  return readStringList(value, 'partners', warnings)
}

function parseTerms(rawTerms: unknown): NtrAgreementTermsView {
  const warnings: string[] = []
  if (rawTerms !== undefined && !isPlainObject(rawTerms)) {
    warnings.push('terms 应为表（对象），已按空对象处理')
  }
  const raw: Record<string, unknown> = rawTerms !== undefined && isPlainObject(rawTerms)
    ? clone(rawTerms)
    : {}

  let mode: 'exclusive' | 'open' | 'permission' | undefined
  if (raw.mode !== undefined) {
    if (typeof raw.mode === 'string' && (MODES as readonly string[]).includes(raw.mode)) {
      mode = raw.mode as 'exclusive' | 'open' | 'permission'
    } else {
      warnings.push(`terms.mode '${String(raw.mode)}' 非法，已忽略`)
    }
  }

  let scope: NtrAgreementScope = 'both'
  if (raw.scope !== undefined) {
    if (typeof raw.scope === 'string' && (SCOPES as readonly string[]).includes(raw.scope)) {
      scope = raw.scope as NtrAgreementScope
    } else {
      warnings.push(`terms.scope '${String(raw.scope)}' 非法，已按 both 处理`)
    }
  }

  const acts = readStringList(raw.acts, 'acts', warnings)
  const partners = readPartners(raw.partners, warnings)
  const exceptions = readStringList(raw.exceptions, 'exceptions', warnings)

  let disclosure: NtrDisclosure | undefined
  if (raw.disclosure !== undefined) {
    if (typeof raw.disclosure === 'string' && (DISCLOSURES as readonly string[]).includes(raw.disclosure)) {
      disclosure = raw.disclosure as NtrDisclosure
    } else {
      warnings.push(`terms.disclosure '${String(raw.disclosure)}' 非法，已忽略`)
    }
  }

  let arranged = false
  if (raw.arranged !== undefined) {
    if (typeof raw.arranged === 'boolean') arranged = raw.arranged
    else warnings.push('terms.arranged 应为布尔值，已按 false 处理')
  }

  const view: NtrAgreementTermsView = { scope, arranged, raw, warnings }
  if (mode !== undefined) view.mode = mode
  if (acts !== undefined) view.acts = acts
  if (partners !== undefined) view.partners = partners
  if (exceptions !== undefined) view.exceptions = exceptions
  if (disclosure !== undefined) view.disclosure = disclosure
  return view
}

function resolveMode(agreement: Agreement, terms: NtrAgreementTermsView): NtrAgreementMode {
  if (terms.mode !== undefined) return terms.mode
  if (agreement.type === 'exclusive' || agreement.type === 'open' || agreement.type === 'permission') {
    return agreement.type
  }
  return 'other'
}

export function parseNtrAgreement(agreement: Agreement): NtrAgreementView {
  const terms = parseTerms(agreement.terms)
  const mode = resolveMode(agreement, terms)
  if (mode === 'other') {
    terms.warnings.push(
      `约定类型 '${agreement.type}' 未声明 terms.mode（exclusive/open/permission），仅展示、不参与违约/许可判定`,
    )
  }
  const view: NtrAgreementView = {
    id: agreement.id,
    type: agreement.type,
    mode,
    parties: agreement.parties.slice(),
    terms,
    status: agreement.status,
    since: agreement.since,
    origin: agreement.origin,
  }
  if (agreement.endedAt !== undefined) view.endedAt = agreement.endedAt
  if (agreement.endReason !== undefined) view.endReason = agreement.endReason
  return view
}

export interface AgreementCoverageInput {
  /** 事件 facets；关系来源（持续角色）传 [] */
  facets: string[]
  thirdId?: string
  source: 'event' | 'relationship'
}

export interface AgreementCoverageResult {
  applicable: boolean
  permitted: NtrTriState
  violated: boolean
  arranged: boolean
  evidence: string[]
}

function scopeMatches(scope: NtrAgreementScope, facets: string[]): boolean {
  if (scope === 'both' || facets.length === 0) return true
  if (scope === 'sexual') return facets.some(facet => SEXUAL_SCOPE_FACETS.has(facet))
  return facets.some(facet => ROMANTIC_SCOPE_FACETS.has(facet))
}

function actsMatch(acts: string[] | undefined, facets: string[]): boolean {
  if (!acts || acts.length === 0 || facets.length === 0) return true
  return facets.some(facet => acts.includes(facet))
}

function partnerMatches(partners: string[] | 'any' | undefined, thirdId: string | undefined): boolean {
  if (partners === undefined || partners === 'any') return true
  if (thirdId === undefined) return false
  return partners.includes(thirdId)
}

function exceptionMatches(exceptions: string[] | undefined, thirdId: string | undefined, facets: string[]): boolean {
  if (!exceptions || exceptions.length === 0) return false
  if (thirdId !== undefined && exceptions.includes(thirdId)) return true
  return facets.some(facet => exceptions.includes(facet))
}

/**
 * 计算一组 NTR 协议对某个卷入来源（某事件或某段持续角色关系）的规范覆盖。
 * 只读纯函数；不修改入参。mode='other' 的协议仅展示，不参与判定。
 */
export function evaluateAgreementCoverage(
  agreements: NtrAgreementView[],
  input: AgreementCoverageInput,
): AgreementCoverageResult {
  const evidence: string[] = []
  let recognized = 0
  let permitted = false
  let violated = false
  let arranged = false

  for (const agreement of agreements) {
    if (agreement.status !== 'active') continue
    const mode = agreement.mode
    if (mode === 'other') continue
    recognized += 1
    if (agreement.terms.arranged && (mode === 'open' || mode === 'permission')) {
      arranged = true
    }
    const terms = agreement.terms
    if (!scopeMatches(terms.scope, input.facets) || !actsMatch(terms.acts, input.facets)) {
      continue
    }
    const matchedPartner = partnerMatches(terms.partners, input.thirdId)
    const exempt = exceptionMatches(terms.exceptions, input.thirdId, input.facets)

    if (mode === 'exclusive') {
      if (exempt) {
        permitted = true
        evidence.push(`agreement:${agreement.id}:exception`)
      } else {
        violated = true
        evidence.push(`agreement:${agreement.id}:exclusive-violated`)
      }
      continue
    }
    if (mode === 'open') {
      if (matchedPartner) {
        permitted = true
        evidence.push(`agreement:${agreement.id}:open-permitted`)
      } else if (input.thirdId !== undefined) {
        violated = true
        evidence.push(`agreement:${agreement.id}:open-partner-restricted`)
      }
      continue
    }
    if (mode === 'permission') {
      if (matchedPartner) {
        permitted = true
        evidence.push(`agreement:${agreement.id}:permission-granted`)
      }
      continue
    }
  }

  let permittedState: NtrTriState
  if (violated) permittedState = false
  else if (permitted) permittedState = true
  else if (recognized > 0) permittedState = false
  else permittedState = 'unknown'

  return {
    applicable: recognized > 0,
    permitted: permittedState,
    violated,
    arranged,
    evidence,
  }
}

export function summarizeAgreementMode(
  agreements: NtrAgreementView[],
): 'none' | 'exclusive' | 'open' | 'permission' | 'mixed' | 'other' {
  const activeModes = new Set<NtrAgreementMode>()
  for (const agreement of agreements) {
    if (agreement.status === 'active') activeModes.add(agreement.mode)
  }
  if (activeModes.size === 0) return 'none'
  if (activeModes.size === 1) return [...activeModes][0]
  if (activeModes.size === 2 && activeModes.has('other')) {
    const only = [...activeModes].find(mode => mode !== 'other')
    return only ?? 'other'
  }
  return 'mixed'
}
