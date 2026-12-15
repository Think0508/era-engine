import type { StakeDefinitions, StakeProfile, StakeRelationInput } from './types'

export interface StakeOptions {
  orientationFactor?: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function deriveStake(
  relations: StakeRelationInput,
  defs: StakeDefinitions,
  options: StakeOptions = {},
): StakeProfile {
  const rawFactor = options.orientationFactor ?? 100
  const factor = Number.isFinite(rawFactor) ? clamp(rawFactor, 0, 100) : 100
  const values = relations?.values ?? {}
  const roles = relations?.roles ?? []

  const readGauge = (key: string): number => {
    const value = values[key]
    return typeof value === 'number' && Number.isFinite(value) ? clamp(value, 0, 100) : 0
  }

  const affection = readGauge(defs.values.affection)
  const desire = readGauge(defs.values.desire)
  const matched: string[] = []
  let partnerRole = false
  let exclusiveRole = false
  let romanticRole = false
  let sexualRole = false

  for (const roleId of roles) {
    const rule = defs.roles[roleId]
    if (!rule) continue
    matched.push(roleId)
    if (rule.partner === true) partnerRole = true
    if (rule.exclusive === true) exclusiveRole = true
    if (rule.romantic === true) romanticRole = true
    if (rule.sexual === true) sexualRole = true
  }

  const P = defs.thresholds.affection
  const D = defs.thresholds.desire
  const bothThresholds = affection >= P && desire >= D
  const baseRomantic = bothThresholds
    ? Math.round(((affection + desire) / 2) * factor / 100)
    : 0
  const baseSexual = desire >= D ? Math.round(desire * factor / 100) : 0

  const romantic = clamp(
    romanticRole || partnerRole ? Math.max(P, baseRomantic) : baseRomantic,
    0,
    100,
  )
  const sexual = clamp(sexualRole ? Math.max(D, baseSexual) : baseSexual, 0, 100)
  const partner = partnerRole ? 100 : 0
  const exclusiveExpectation = exclusiveRole ? 100 : 0
  const investment = Math.round((affection + desire) / 2)
  const confidence = matched.length > 0 ? 100 : bothThresholds ? 80 : (affection >= P || desire >= D ? 60 : 0)
  const evidence = [
    ...matched.map(roleId => `role:${roleId}`),
    ...(affection >= P ? [`affection:${affection}`] : []),
    ...(desire >= D ? [`desire:${desire}`] : []),
    ...(factor < 100 ? [`orientation:${factor}`] : []),
  ]

  return {
    romantic,
    sexual,
    partner,
    exclusiveExpectation,
    investment,
    confidence,
    evidence,
    roles: matched,
  }
}
