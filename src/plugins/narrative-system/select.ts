import { conditionEngine } from '../../core/condition-engine'
import { errorReporter } from '../../core/error-reporter'
import { weightedRandom } from '../../utils/weighted-random'
import type { NarrativeContext } from './context'
import type { NarrativeBlock, NarrativeCatalog, NarrativeLayer } from './types'

export interface NarrativeCandidate {
  block: NarrativeBlock
  matched: boolean
  priority: number
  weight: number
}

export interface NarrativeSelection {
  block: NarrativeBlock | null
  candidates: NarrativeCandidate[]
}

export interface NarrativeExplainEntry {
  file: string
  layer: NarrativeLayer
  when?: string
  priority: number
  weight: number
  matched: boolean
  selected: boolean
}

export interface NarrativeExplain {
  eventId: string
  candidates: NarrativeExplainEntry[]
}

const CHARACTER_LAYER_MULTIPLIER = 10

export function selectNarrativeBlock(
  catalog: NarrativeCatalog,
  eventId: string,
  ctx: NarrativeContext,
  rng: () => number = Math.random,
): NarrativeSelection {
  const blocks = catalog.blocks.get(eventId) ?? []
  const candidates: NarrativeCandidate[] = []
  for (const block of blocks) {
    let matched = true
    if (block.when) {
      try {
        matched = !!conditionEngine.evaluate(block.when, ctx as any)
      } catch (err) {
        errorReporter.reportDedup(`narrative-when|${block.file}|${block.when}`, {
          source: 'narrative-system', severity: 'warning', file: block.file,
          message: `叙事块条件求值失败（已跳过）：${err instanceof Error ? err.message : String(err)}`,
          suggestion: '检查 when 中的字段路径与前提名',
        })
        matched = false
      }
    }
    const multiplier = block.layer === 'character' ? CHARACTER_LAYER_MULTIPLIER : 1
    candidates.push({
      block, matched,
      priority: block.priority ?? 0,
      weight: Math.max(0, block.weight ?? 1) * multiplier,
    })
  }
  const matched = candidates.filter(c => c.matched)
  if (matched.length === 0) return { block: null, candidates }
  const topPriority = Math.max(...matched.map(c => c.priority))
  const tier = matched.filter(c => c.priority === topPriority)
  const picked = weightedRandom(tier, tier.map(c => c.weight), { rng })
  return { block: picked?.block ?? null, candidates }
}

export function explainNarrativeEvent(
  catalog: NarrativeCatalog,
  eventId: string,
  ctx: NarrativeContext,
  rng: () => number = Math.random,
): NarrativeExplain {
  const selection = selectNarrativeBlock(catalog, eventId, ctx, rng)
  return {
    eventId,
    candidates: selection.candidates.map(c => ({
      file: c.block.file, layer: c.block.layer, when: c.block.when,
      priority: c.priority, weight: c.weight, matched: c.matched,
      selected: c.block === selection.block,
    })),
  }
}
