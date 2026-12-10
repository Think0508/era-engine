import { conditionEngine, resolvePathValue } from '../../core/condition-engine'
import { errorReporter } from '../../core/error-reporter'
import { weightedRandom } from '../../utils/weighted-random'
import type { NarrativeContext } from './context'
import type { NarrativeCatalog, NarrativePhrase } from './types'

export const MAX_PHRASE_DEPTH = 5
const ESCAPED_BRACE = '\u0000'

export function interpolate(
  text: string,
  ctx: NarrativeContext,
  catalog: NarrativeCatalog,
  rng: () => number = Math.random,
): string {
  return interpolateInner(text, ctx, catalog, rng, 0, new Set())
}

function interpolateInner(
  text: string,
  ctx: NarrativeContext,
  catalog: NarrativeCatalog,
  rng: () => number,
  depth: number,
  stack: Set<string>,
): string {
  const protectedText = text.replace(/\\\{/g, ESCAPED_BRACE)
  const replaced = protectedText.replace(/\{([^{}]+)\}/g, (match, body: string) => {
    const key = body.trim()
    if (key.includes('.')) {
      const value = resolvePathValue(key, ctx as any, { strict: true })
      return value === undefined || value === null ? match : String(value)
    }
    const phrase = catalog.phrases.get(key)
    if (!phrase) return match
    if (stack.has(key) || depth >= MAX_PHRASE_DEPTH) {
      errorReporter.reportDedup(`narrative-phrase|${key}|${depth}`, {
        source: 'narrative-system', severity: 'warning',
        file: phrase.file,
        message: `短语 '{${key}}' ${stack.has(key) ? '出现循环引用' : `超过最大嵌套深度 ${MAX_PHRASE_DEPTH}`}，已保留原文`,
        suggestion: '检查短语文件中的嵌套引用',
      })
      return match
    }
    const value = pickPhraseValue(phrase, ctx, rng)
    if (value === null) return match
    return interpolateInner(value, ctx, catalog, rng, depth + 1, new Set(stack).add(key))
  })
  return replaced.split(ESCAPED_BRACE).join('{')
}

export function pickPhraseValue(
  phrase: NarrativePhrase,
  ctx: NarrativeContext,
  rng: () => number = Math.random,
): string | null {
  const entries = phrase.entries.filter(entry => {
    if (!entry.when) return true
    try {
      return !!conditionEngine.evaluate(entry.when, ctx as any)
    } catch (err) {
      errorReporter.reportDedup(`${entry.file}|${entry.when}`, {
        source: 'narrative-system',
        severity: 'warning',
        file: entry.file,
        message: `短语条件求值失败：'${entry.when}'（${err instanceof Error ? err.message : String(err)}），该条目已跳过`,
        suggestion: '检查短语 when 表达式：字段路径拼写、语法、以及引用的前提是否已注册',
      })
      return false
    }
  })
  if (entries.length === 0) return null
  return weightedRandom(entries, entries.map(e => Math.max(0, e.weight ?? 1)), { rng })?.value ?? null
}
