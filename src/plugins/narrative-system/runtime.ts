// 叙事事件运行时（owner: narrative-system）。
// 职责：emit 管线（事件过滤器 → 选块 → 逐行插值/样式解析 → narrativeLog + effects）、
// explain（候选诊断）、事件目录列表、公共 API 的实现。
import { apiSystem } from '../../core/api'
import { getDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { narrativeLog } from '../../core/narrative-log'
import { buildNarrativeContext, type NarrativeEmitInput } from './context'
import { resolveLineDisplay } from './display'
import { interpolate } from './interpolate'
import { explainNarrativeEvent, selectNarrativeBlock } from './select'
import type { NarrativeCatalog } from './types'

export function getNarrativeCatalog(): NarrativeCatalog | undefined {
  return getDefinition<NarrativeCatalog>('narrative_catalog')
}

const eventFilters = new Map<string, Array<(ctx: ReturnType<typeof buildNarrativeContext>) => boolean>>()

/** 注册事件过滤器（插件用，如 follow-system 让跟随者不打招呼）；返回注销函数。 */
export function registerEventFilter(
  eventId: string,
  filter: (ctx: ReturnType<typeof buildNarrativeContext>) => boolean,
): () => void {
  const list = eventFilters.get(eventId) ?? []
  list.push(filter)
  eventFilters.set(eventId, list)
  return () => {
    const current = eventFilters.get(eventId)
    const index = current?.indexOf(filter) ?? -1
    if (current && index >= 0) current.splice(index, 1)
  }
}

export function resetNarrativeRuntime(): void {
  eventFilters.clear()
}

function resolveSpeakerName(speaker: string | undefined, ctx: ReturnType<typeof buildNarrativeContext>): string | null {
  if (!speaker || speaker === 'narrator') return null
  // 注释：只认上下文自有角色键或真实角色实体（避免 speaker='name' 之类原型链键）
  const entity = Object.prototype.hasOwnProperty.call(ctx, speaker)
    ? (ctx as any)[speaker]
    : entitySystem.get('character', speaker)
  if (!entity) return null
  return entity.name ?? entity.id ?? speaker
}

export async function emitNarrative(eventId: string, input: NarrativeEmitInput = {}): Promise<void> {
  const catalog = getNarrativeCatalog()
  if (!catalog) return
  const ctx = buildNarrativeContext(input)
  if (eventFilters.get(eventId)?.some(filter => filter(ctx))) return
  const { block } = selectNarrativeBlock(catalog, eventId, ctx)
  if (!block) return
  for (const line of block.lines) {
    const text = interpolate(line.text, ctx, catalog)
    const display = resolveLineDisplay(line)
    const speaker = resolveSpeakerName(line.speaker, ctx)
    narrativeLog.write(speaker ? `${speaker}：${text}` : text, 'dialogue', 'narrative-system', undefined, undefined, display as any)
  }
  if (block.effects?.length) {
    try {
      // 注释：执行上下文来自已解析的叙事上下文（角色实体 → id），而不是原始 input：
      // target/source 可能来自 input 或缺省回退（selectedCharacterId），统一以 ctx 为准。
      const targetId = ctx.target?.id ?? null
      const sourceId = ctx.source?.id ?? ctx.actor?.id ?? ctx.player?.id ?? null
      await apiSystem.call('effect-system', 'execute', block.effects, {
        sourceId,
        _targetIds: targetId ? [targetId] : [],
        uiStore: { selectedCharacterId: targetId },
      })
    } catch (err) {
      errorReporter.reportDedup(`narrative-effects|${block.file}`, {
        source: 'narrative-system', severity: 'warning', file: block.file,
        message: `叙事块 effects 执行失败（已跳过）：${err instanceof Error ? err.message : String(err)}`,
        suggestion: '检查 effect-system 是否启用、effects 类型是否正确',
      })
    }
  }
}

export function explainNarrative(eventId: string, input: NarrativeEmitInput = {}) {
  const catalog = getNarrativeCatalog()
  if (!catalog) return { eventId, candidates: [] }
  return explainNarrativeEvent(catalog, eventId, buildNarrativeContext(input))
}

export function listNarrativeEvents(): Array<{ id: string; owner: string; description?: string; blockCount: number }> {
  const catalog = getNarrativeCatalog()
  if (!catalog) return []
  return [...catalog.events.values()].map(e => ({
    id: e.id, owner: e.owner, description: e.description,
    blockCount: catalog.blocks.get(e.id)?.length ?? 0,
  }))
}
