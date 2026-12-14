import type { StakeDefinitions, StakeProfile } from './types'

export interface StakeOptions {
  orientationFactor?: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function deriveStake(
  relations: Record<string, number>,
  defs: StakeDefinitions,
  options: StakeOptions = {},
): StakeProfile {
  const rawFactor = options.orientationFactor ?? 100
  const factor = Number.isFinite(rawFactor) ? clamp(rawFactor, 0, 100) : 100

  const readGauge = (key: string): number => {
    const value = relations[key]
    return typeof value === 'number' && Number.isFinite(value) ? clamp(value, 0, 100) : 0
  }

  const affection = readGauge(defs.values.affection)
  const desire = readGauge(defs.values.desire)
  const matched: string[] = []
  let partnerType = false
  let exclusiveType = false
  let romanticType = false
  let sexualType = false

  for (const [typeName, rule] of Object.entries(defs.relationTypes)) {
    if (!Object.prototype.hasOwnProperty.call(relations, typeName)) continue
    matched.push(typeName)
    if (rule.partner === true) partnerType = true
    if (rule.exclusive === true) exclusiveType = true
    if (rule.romantic === true) romanticType = true
    if (rule.sexual === true) sexualType = true
  }

  const P = defs.thresholds.affection
  const D = defs.thresholds.desire
  const bothThresholds = affection >= P && desire >= D
  const baseRomantic = bothThresholds
    ? Math.round(((affection + desire) / 2) * factor / 100)
    : 0
  const baseSexual = desire >= D ? Math.round(desire * factor / 100) : 0

  const romantic = clamp(
    romanticType || partnerType ? Math.max(P, baseRomantic) : baseRomantic,
    0,
    100,
  )
  const sexual = clamp(sexualType ? Math.max(D, baseSexual) : baseSexual, 0, 100)
  const partner = partnerType ? 100 : 0
  const exclusiveExpectation = exclusiveType ? 100 : 0
  const investment = Math.round((affection + desire) / 2)
  const confidence = matched.length > 0 ? 100 : bothThresholds ? 80 : (affection >= P || desire >= D ? 60 : 0)
  const evidence = [
    ...matched.map(typeName => `relation:${typeName}`),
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
    relationTypes: matched,
  }
}
