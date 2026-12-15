import { compileScopedCondition, type ScopedConditionResolver } from '../../core/condition-engine'
import { getContextFieldMeta } from '../../core/context-registry'
import { evaluateScoreSpec, type ScoreBreakdown, type ScoreModifier, type ScoreRange, type ScoreSpec, type ScoreTerm } from '../../core/scoring'
import type { InputScope } from '../../core/query-scope'
import type { EvaluationProfile } from '../evaluation-system/types'
import type { SituationSnapshot } from '../event-fact-system/situation'
import { getSituationFieldRange } from '../event-fact-system/situation-fields'
import {
  DEFAULT_INTERACTION_NARRATIVE_EVENT,
  type InteractionActionOption,
  type InteractionActionRule,
  type InteractionDecisionDetail,
  type InteractionDefinitions,
  type InteractionRejectedEntry,
  type InteractionRecommendation,
  type InteractionRulePack,
  type InteractionRulePackMatch,
  type InteractionTargetAggregate,
  type InteractionTargetBreakdown,
  type InteractionTargeting,
} from './types'

export interface MatchedAction {
  packId: string
  actionId: string
  rule: InteractionActionRule
}

export interface DeriveOptionsInput {
  snapshot: SituationSnapshot
  baseProfile: EvaluationProfile
  targetProfiles: ReadonlyMap<string, EvaluationProfile>
  candidateTargetIds: readonly string[]
  definitions: InteractionDefinitions
  baseScope: InputScope
  targetScopes: ReadonlyMap<string, InputScope>
  detail?: InteractionDecisionDetail
}

export interface DeriveOptionsResult {
  options: InteractionActionOption[]
  recommended: InteractionRecommendation | null
  missingContexts: string[]
  rejectedPacks: InteractionRejectedEntry[]
  rejectedActions: InteractionRejectedEntry[]
}

export const STANDARD_NARRATIVE_PARAMS: readonly string[] = [
  'actionId',
  'actionLabel',
  'sourceEventId',
  'outcomeEventId',
]

function matchesSelector(match: InteractionRulePackMatch, snapshot: SituationSnapshot): boolean {
  if (match.kinds && !match.kinds.includes(snapshot.kind)) return false
  if (match.facetsAll && !match.facetsAll.every(facet => snapshot.facets.includes(facet))) return false
  if (match.facetsAny && !match.facetsAny.some(facet => snapshot.facets.includes(facet))) return false
  if (match.intents) {
    const hasIntent = snapshot.actors.some(actor =>
      actor.intent !== undefined && match.intents!.includes(actor.intent),
    )
    if (!hasIntent) return false
  }
  if (match.roles && !snapshot.actors.some(actor => match.roles!.includes(actor.role))) return false
  if (match.claimTruths) {
    const truths = [snapshot.claim?.truth, snapshot.deception?.truth].filter(
      (truth): truth is NonNullable<typeof truth> => truth !== undefined,
    )
    if (!truths.some(truth => match.claimTruths!.includes(truth))) return false
  }
  return true
}

export function packMatchesSituation(
  pack: InteractionRulePack,
  snapshot: SituationSnapshot,
): boolean {
  if (!pack.situations.includes(snapshot.type)) return false
  return pack.match ? matchesSelector(pack.match, snapshot) : true
}

/** 按规则包声明顺序返回情境层面命中的规则包 id（不含角色条件 when） */
export function matchRulePacks(
  definitions: InteractionDefinitions,
  snapshot: SituationSnapshot,
): string[] {
  const matched: string[] = []
  for (const [packId, pack] of Object.entries(definitions.rulePacks)) {
    if (packMatchesSituation(pack, snapshot)) matched.push(packId)
  }
  return matched
}

/** 按规则包声明顺序、包内行动声明顺序返回全部情境层面命中的行动（不含角色条件 when） */
export function collectMatchedActions(
  definitions: InteractionDefinitions,
  snapshot: SituationSnapshot,
): MatchedAction[] {
  const matched: MatchedAction[] = []
  for (const [packId, pack] of Object.entries(definitions.rulePacks)) {
    if (!packMatchesSituation(pack, snapshot)) continue
    for (const [actionId, rule] of Object.entries(pack.actions)) {
      matched.push({ packId, actionId, rule })
    }
  }
  return matched
}

/** 按行动 id 在全部规则包中查找（用于既有 pending 的既定 actionId 解析） */
export function findAction(
  definitions: InteractionDefinitions,
  actionId: string,
): MatchedAction | null {
  for (const [packId, pack] of Object.entries(definitions.rulePacks)) {
    const rule = pack.actions[actionId]
    if (rule) return { packId, actionId, rule }
  }
  return null
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function resolveConsiderationRange(
  actionId: string,
  source: string,
  explicit: ScoreRange | undefined,
  profile: EvaluationProfile,
): ScoreRange {
  if (explicit) return explicit
  if (source.startsWith('dim.')) {
    const dim = source.slice('dim.'.length)
    if (!dim || !Object.prototype.hasOwnProperty.call(profile.dimensions, dim)) {
      throw new Error(`interaction: 行动 '${actionId}' 的考虑项引用了不存在的评价维度 '${source}'`)
    }
    const value = profile.dimensions[dim]
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`interaction: 行动 '${actionId}' 引用的评价维度 '${dim}' 不存在或非法`)
    }
    return { from: 0, to: 100 }
  }
  if (source.startsWith('situation.')) {
    const range = getSituationFieldRange(source.slice('situation.'.length))
    if (!range) {
      throw new Error(`interaction: 行动 '${actionId}' 的考虑项来源 '${source}' 不是数值字段或未知`)
    }
    return range
  }
  const dot = source.indexOf('.')
  if (dot <= 0 || dot === source.length - 1) {
    throw new Error(`interaction: 行动 '${actionId}' 的考虑项来源 '${source}' 非法`)
  }
  const providerId = source.slice(0, dot)
  const field = source.slice(dot + 1)
  const meta = getContextFieldMeta(providerId, field)
  if (
    meta &&
    typeof meta.min === 'number' &&
    typeof meta.max === 'number' &&
    Number.isFinite(meta.min) &&
    Number.isFinite(meta.max) &&
    meta.min < meta.max
  ) {
    return { from: meta.min, to: meta.max }
  }
  throw new Error(
    `interaction: 行动 '${actionId}' 的考虑项来源 '${source}' 缺少归一化范围（请显式写 range，或让 provider 声明字段 min/max）`,
  )
}

function buildScoreSpec(
  actionId: string,
  rule: InteractionActionRule,
  profile: EvaluationProfile,
): ScoreSpec {
  const terms: ScoreTerm[] = []

  for (const [dim, weight] of Object.entries(rule.dimensions ?? {})) {
    const value = profile.dimensions[dim]
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`interaction: 行动 '${actionId}' 引用的评价维度 '${dim}' 不存在或非法`)
    }
    terms.push({ source: `dim.${dim}`, weight })
  }
  for (const [role, weight] of Object.entries(rule.traits ?? {})) {
    if (weight === 0) continue
    terms.push({ source: `trait.${role}`, weight })
  }
  for (const [key, weight] of Object.entries(rule.context ?? {})) {
    if (weight === 0) continue
    terms.push({ source: key, weight })
  }
  for (const item of rule.considerations ?? []) {
    const range = resolveConsiderationRange(actionId, item.source, item.range, profile)
    const term: ScoreTerm = { source: item.source, weight: item.weight, range }
    if (item.when) term.when = compileScopedCondition(item.when)
    terms.push(term)
  }

  const modifiers: ScoreModifier[] = (rule.modifiers ?? []).map(modifier => {
    const result: ScoreModifier = {}
    if (modifier.when) result.when = compileScopedCondition(modifier.when)
    if (modifier.add !== undefined) result.add = modifier.add
    if (modifier.mul !== undefined) result.mul = modifier.mul
    return result
  })

  return { base: rule.base ?? 0, terms, modifiers }
}

interface ScoreResult {
  score: number
  threshold: number
  available: boolean
  breakdown: ScoreBreakdown
  missing: string[]
}

function scoreAction(
  actionId: string,
  rule: InteractionActionRule,
  profile: EvaluationProfile,
  scope: InputScope,
): ScoreResult {
  const spec = buildScoreSpec(actionId, rule, profile)
  const resolver: ScopedConditionResolver = path => scope.resolveValue(path)
  const evaluated = evaluateScoreSpec(
    spec,
    source => scope.resolveNumber(source),
    condition => condition.evaluate(resolver),
  )
  const threshold = rule.threshold ?? 0
  return {
    score: evaluated.score,
    threshold,
    available: evaluated.score >= threshold,
    breakdown: evaluated.breakdown,
    missing: evaluated.missingSources,
  }
}

function buildEvidence(actionId: string, score: ScoreResult): string[] {
  const lines: string[] = []
  for (const term of score.breakdown.terms) {
    if (term.skipped === 'when') {
      lines.push(`${actionId}:term:${term.source}=skipped(when)`)
    } else if (term.skipped === 'missing') {
      lines.push(`${actionId}:term:${term.source}=missing`)
    } else {
      const normalized = term.normalized === null ? '' : ` norm=${term.normalized}`
      lines.push(
        `${actionId}:term:${term.source}=${term.value}${normalized}*${term.weight}=${term.contribution}`,
      )
    }
  }
  score.breakdown.modifiers.forEach((modifier, index) => {
    const parts = [`${actionId}:modifier[${index}]`, modifier.applied ? 'applied' : 'skipped']
    if (modifier.add !== undefined) parts.push(`add=${modifier.add}`)
    if (modifier.mul !== undefined) parts.push(`mul=${modifier.mul}`)
    lines.push(parts.join(':'))
  })
  lines.push(
    `${actionId}:score=${score.score} threshold=${score.threshold} available=${score.available}`,
  )
  return lines
}

function combineNumbers(values: number[], mode: 'mean' | 'sum'): number {
  if (values.length === 0) return 0
  const total = values.reduce((sum, value) => sum + value, 0)
  return mode === 'mean' ? total / values.length : total
}

function aggregateBreakdowns(
  breakdowns: ScoreBreakdown[],
  mode: 'mean' | 'sum',
  score: number,
): ScoreBreakdown {
  if (breakdowns.length === 1) return breakdowns[0]
  const base = combineNumbers(breakdowns.map(item => item.base), mode)
  const terms = breakdowns[0].terms.map((template, index) => {
    const entries = breakdowns.map(item => item.terms[index]).filter(Boolean)
    const numericValues = entries
      .map(entry => entry.value)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
    const normalizedValues = entries
      .map(entry => entry.normalized)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
    const contribution = combineNumbers(entries.map(entry => entry.contribution), mode)
    const allSkipped = entries.every(entry => entry.skipped !== null)
    const skipped = allSkipped ? entries[0]?.skipped ?? null : null
    return {
      source: template.source,
      weight: template.weight,
      range: template.range,
      value: numericValues.length > 0 ? combineNumbers(numericValues, mode) : null,
      normalized: normalizedValues.length > 0 ? combineNumbers(normalizedValues, mode) : null,
      contribution,
      skipped,
    }
  })
  const modifiers = breakdowns[0].modifiers
  const addTotal = combineNumbers(breakdowns.map(item => item.addTotal), mode)
  const mulProduct = combineNumbers(breakdowns.map(item => item.mulProduct), mode)
  const rawScore = base + terms.reduce((sum, term) => sum + term.contribution, 0) + addTotal
  return {
    base,
    terms,
    modifiers,
    addTotal,
    mulProduct,
    rawScore,
    score: clamp(Math.round(score), 0, 100),
  }
}

interface TargetEvaluation extends InteractionTargetBreakdown {
  breakdown: ScoreBreakdown
}

export function deriveInteractionOptions(input: DeriveOptionsInput): DeriveOptionsResult {
  const {
    snapshot,
    baseProfile,
    targetProfiles,
    candidateTargetIds,
    definitions,
    baseScope,
    targetScopes,
  } = input
  const detail = input.detail ?? 'full'
  const missingContexts: string[] = []
  const rejectedPacks: InteractionRejectedEntry[] = []
  const rejectedActions: InteractionRejectedEntry[] = []
  const scored: Array<{ order: number; option: InteractionActionOption }> = []

  function recordMissing(list: readonly string[] | undefined): void {
    for (const item of list ?? []) {
      if (!missingContexts.includes(item)) missingContexts.push(item)
    }
  }

  function evaluateGuard(scope: InputScope, expression: string): { pass: boolean; missing: string[] } {
    const compiled = compileScopedCondition(expression)
    const result = compiled.evaluate(path => scope.resolveValue(path))
    recordMissing(result.missing)
    return result
  }

  function makeTargetEvaluation(
    actionId: string,
    rule: InteractionActionRule,
    targetId: string,
    profile: EvaluationProfile,
    scope: InputScope,
  ): TargetEvaluation {
    const score = scoreAction(actionId, rule, profile, scope)
    recordMissing(score.missing)
    return {
      targetId,
      score: score.score,
      threshold: score.threshold,
      available: score.available,
      breakdown: score.breakdown,
      evidence: detail === 'full' ? buildEvidence(actionId, score) : [],
    }
  }

  function computeOption(
    actionId: string,
    packId: string,
    rule: InteractionActionRule,
    targeting: InteractionTargeting,
  ): InteractionActionOption | null {
    const mode = targeting.mode
    const threshold = rule.threshold ?? 0
    const narrative = {
      event: rule.narrativeEvent ?? DEFAULT_INTERACTION_NARRATIVE_EVENT,
      params: [...STANDARD_NARRATIVE_PARAMS],
    }
    const resultKeys = rule.resultKeys ? [...rule.resultKeys] : []

    if (mode === 'self') {
      const score = scoreAction(actionId, rule, baseProfile, baseScope)
      recordMissing(score.missing)
      return {
        actionId,
        rulePackId: packId,
        label: rule.label ?? actionId,
        executor: rule.executor,
        score: score.score,
        threshold: score.threshold,
        available: score.available,
        breakdown: score.breakdown,
        evidence: detail === 'full' ? buildEvidence(actionId, score) : [],
        targetIds: [],
        targets: [],
        resultKeys,
        narrative,
      }
    }

    // single/all 目标候选
    const targets: TargetEvaluation[] = []
    let lastFail: { missing: boolean; missingFields: string[] } | null = null
    for (const targetId of candidateTargetIds) {
      const profile = targetProfiles.get(targetId)
      const scope = targetScopes.get(targetId)
      if (!profile || !scope) continue
      if (targeting.when) {
        const guard = evaluateGuard(scope, targeting.when)
        if (!guard.pass) {
          lastFail = { missing: guard.missing.length > 0, missingFields: guard.missing }
          continue
        }
      }
      targets.push(makeTargetEvaluation(actionId, rule, targetId, profile, scope))
    }

    if (candidateTargetIds.length === 0) {
      if (mode === 'single' && !targeting.when) {
        const score = scoreAction(actionId, rule, baseProfile, baseScope)
        recordMissing(score.missing)
        return {
          actionId,
          rulePackId: packId,
          label: rule.label ?? actionId,
          executor: rule.executor,
          score: score.score,
          threshold: score.threshold,
          available: score.available,
          breakdown: score.breakdown,
          evidence: detail === 'full' ? buildEvidence(actionId, score) : [],
          targetIds: [],
          targets: [],
          resultKeys,
          narrative,
        }
      }
      rejectedActions.push({
        packId,
        actionId,
        reason: 'target_guard',
        ...(targeting.when !== undefined ? { expression: targeting.when } : {}),
      })
      return null
    }

    if (targets.length === 0) {
      rejectedActions.push({
        packId,
        actionId,
        reason: lastFail?.missing ? 'target_missing_input' : 'target_guard',
        ...(targeting.when !== undefined ? { expression: targeting.when } : {}),
        ...(lastFail?.missingFields.length ? { missing: lastFail.missingFields } : {}),
      })
      return null
    }

    if (mode === 'single') {
      let chosen = targets[0]
      for (const candidate of targets) {
        if (candidate.score > chosen.score) chosen = candidate
      }
      return {
        actionId,
        rulePackId: packId,
        label: rule.label ?? actionId,
        executor: rule.executor,
        score: chosen.score,
        threshold,
        available: chosen.score >= threshold,
        breakdown: chosen.breakdown,
        evidence: chosen.evidence,
        targetIds: [chosen.targetId],
        targets: [chosen],
        resultKeys,
        narrative,
      }
    }

    // mode === 'all'
    const aggregate: InteractionTargetAggregate = targeting.aggregate ?? 'max'
    const best = targets.reduce((a, b) => (b.score > a.score ? b : a))
    const worst = targets.reduce((a, b) => (b.score < a.score ? b : a))
    let score: number
    let breakdown: ScoreBreakdown
    let available: boolean
    if (aggregate === 'max') {
      score = best.score
      breakdown = best.breakdown
      available = score >= threshold
    } else if (aggregate === 'min') {
      score = worst.score
      breakdown = worst.breakdown
      available = score >= threshold
    } else if (aggregate === 'mean') {
      const rawMean = targets.reduce((sum, item) => sum + item.score, 0) / targets.length
      score = clamp(Math.round(rawMean), 0, 100)
      breakdown = aggregateBreakdowns(targets.map(item => item.breakdown), 'mean', rawMean)
      available = score >= threshold
    } else {
      const rawSum = targets.reduce((sum, item) => sum + item.score, 0)
      score = clamp(Math.round(rawSum), 0, 100)
      breakdown = aggregateBreakdowns(targets.map(item => item.breakdown), 'sum', rawSum)
      available = score >= threshold
    }
    const evidence = detail === 'full'
      ? (targets.length === 1
          ? targets[0].evidence
          : targets.flatMap(item => item.evidence.map(line => `target=${item.targetId}:${line}`)))
      : []
    return {
      actionId,
      rulePackId: packId,
      label: rule.label ?? actionId,
      executor: rule.executor,
      score,
      threshold,
      available,
      breakdown,
      evidence,
      targetIds: targets.map(item => item.targetId),
      targets,
      resultKeys,
      narrative,
    }
  }

  let order = 0
  for (const [packId, pack] of Object.entries(definitions.rulePacks)) {
    if (!packMatchesSituation(pack, snapshot)) continue
    if (pack.enabled === false) {
      rejectedPacks.push({ packId, reason: 'disabled' })
      continue
    }
    if (pack.when) {
      const guard = evaluateGuard(baseScope, pack.when)
      if (!guard.pass) {
        rejectedPacks.push({
          packId,
          reason: guard.missing.length > 0 ? 'missing_input' : 'guard',
          expression: pack.when,
          ...(guard.missing.length > 0 ? { missing: guard.missing } : {}),
        })
        continue
      }
    }

    for (const [actionId, rule] of Object.entries(pack.actions)) {
      if (rule.enabled === false) {
        rejectedActions.push({ packId, actionId, reason: 'disabled' })
        continue
      }
      if (rule.when) {
        const guard = evaluateGuard(baseScope, rule.when)
        if (!guard.pass) {
          rejectedActions.push({
            packId,
            actionId,
            reason: guard.missing.length > 0 ? 'missing_input' : 'guard',
            expression: rule.when,
            ...(guard.missing.length > 0 ? { missing: guard.missing } : {}),
          })
          continue
        }
      }

      const targeting: InteractionTargeting = rule.targeting ?? { mode: 'single' }
      const option = computeOption(actionId, packId, rule, targeting)
      if (option) {
        scored.push({ order, option })
        order++
      }
    }
  }

  scored.sort((a, b) => b.option.score - a.option.score || a.order - b.order)
  const options = scored.map(entry => entry.option)
  const recommendedOption = options.find(option => option.available)
  const recommended: InteractionRecommendation | null = recommendedOption
    ? { actionId: recommendedOption.actionId, targetIds: [...recommendedOption.targetIds] }
    : null
  return {
    options,
    recommended,
    missingContexts,
    rejectedPacks,
    rejectedActions,
  }
}
