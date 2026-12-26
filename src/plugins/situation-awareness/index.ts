import type { PluginContext } from '../../core/types'
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { registerResettable } from '../../core/runtime-registry'
import type { EventFact } from '../event-fact-system/types'
import type { KnowerState } from '../proposition-system/types'
import { ensureMetaKnowledge, type MetaKnowledgeApi } from '../proposition-system/meta'

interface ActivitySource {
  id: string
  listActiveAtLocation: (locationId: string) => Array<{ eventId: string; locationId: string }>
}

const activitySources = new Map<string, ActivitySource>()
let knowledgeDisplayTimer: ReturnType<typeof setTimeout> | null = null

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireNonEmpty(value: unknown, prefix: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${prefix}: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function characterName(charId: string): string {
  const character = entitySystem.get('character', charId) as { name?: unknown } | undefined
  return typeof character?.name === 'string' && character.name.trim() !== '' ? character.name : charId
}

function characterLocation(charId: string): string | null {
  const character = entitySystem.get('character', charId) as { current_location?: unknown } | undefined
  return typeof character?.current_location === 'string' ? character.current_location : null
}

function characterIdsAtLocation(locationId: string): string[] {
  return entitySystem
    .getAll('character')
    .map((character: any) => character?.id)
    .filter(
      (id): id is string =>
        typeof id === 'string'
        && characterLocation(id) === locationId
        && (entitySystem.get('character', id) as { sp_flag?: { offline?: unknown } } | undefined)?.sp_flag?.offline !== true,
    )
    .sort()
}

function coLocatedCharacterIds(charId: string): string[] {
  const location = characterLocation(charId)
  if (location === null) return []
  return characterIdsAtLocation(location).filter(id => id !== charId)
}

function propositionApi(): MetaKnowledgeApi {
  return {
    get: (id: string) => apiSystem.callSync('proposition', 'get', id),
    upsert: input => apiSystem.callSync('proposition', 'upsert', input),
    setKnower: (id: string, charId: string, state: KnowerState) =>
      apiSystem.callSync('proposition', 'setKnower', id, charId, state),
  }
}

function readKnowers(propositionId: string): Record<string, { level?: string }> {
  const proposition = apiSystem.callSync('proposition', 'get', propositionId) as
    { knowers?: Record<string, { level?: string }> } | null
  return proposition?.knowers ?? {}
}

function displayDifficultyFor(knowerId: string): number {
  const selfControl = apiSystem.callSync('trait', 'get', knowerId, 'self_control')
  const value = typeof selfControl === 'number' && Number.isFinite(selfControl) ? selfControl : 50
  return Math.max(30, Math.min(95, 70 + Math.round((value - 50) * 0.5)))
}

/**
 * 通用知识显示/泄漏判定：知道某事件的角色，其神态/反应可能被同地点观察者察觉。
 * 不针对 NTR；适用于秘密、绯闻、亲密事件、任务真相等等。难度由知情者自制力决定；
 * 观察者用 observation.perceiveCue（观察力 vs 难度）得到元知识 `knowledge:<A>:event:<E>`。
 */
function runKnowledgeDisplayPass(): void {
  const events = apiSystem.callSync('event-fact', 'list') as EventFact[]
  const api = propositionApi()
  for (const event of events) {
    const propositionId = `event:${event.id}`
    const knowers = readKnowers(propositionId)
    for (const [knowerId, knower] of Object.entries(knowers)) {
      if (!knower || knower.level === undefined || knower.level === 'unknown') continue
      const observers = coLocatedCharacterIds(knowerId)
      if (observers.length === 0) continue
      const content = `${characterName(knowerId)} 知道「${event.summary}」`
      const metaId = ensureMetaKnowledge(api, knowerId, propositionId, content)
      const difficulty = displayDifficultyFor(knowerId)
      for (const observerId of observers) {
        try {
          apiSystem.callSync('observation', 'perceiveCue', {
            observerId,
            subjectId: knowerId,
            propositionId: metaId,
            content,
            difficulty,
            basis: 'inference',
          })
        } catch (error) {
          errorReporter.report({
            source: 'situation-awareness',
            severity: 'warning',
            message: `知识显示判定失败：${error instanceof Error ? error.message : String(error)}`,
            suggestion: '检查 observation/proposition 插件是否正常启用',
          })
        }
      }
    }
  }
}

function observeEventAtLocation(rawEventId: unknown, rawLocationId: unknown, rawExcludeIds?: unknown): string[] {
  const prefix = 'situation-awareness.observeEventAtLocation'
  const eventId = requireNonEmpty(rawEventId, prefix, 'eventId')
  const locationId = requireNonEmpty(rawLocationId, prefix, 'locationId')
  let excludeIds: string[] = []
  if (rawExcludeIds !== undefined) {
    if (!Array.isArray(rawExcludeIds)) throw new Error(`${prefix}: excludeIds 必须是字符串数组`)
    excludeIds = rawExcludeIds.map((id, index) => requireNonEmpty(id, prefix, `excludeIds[${index}]`))
  }
  const event = apiSystem.callSync('event-fact', 'get', eventId) as EventFact | null
  if (event === null) throw new Error(`${prefix}: 事件 '${eventId}' 不存在`)
  const actorIds = new Set(event.actors.map(actor => actor.characterId))
  const observers = characterIdsAtLocation(locationId)
    .filter(id => !excludeIds.includes(id) && !actorIds.has(id))
  if (observers.length > 0) {
    apiSystem.callSync('interaction', 'ingest', { eventId, observers })
  }
  return observers
}

function observeActivityForObserver(rawEventId: unknown, rawObserverId: unknown): void {
  const prefix = 'situation-awareness.observeActivityForObserver'
  const eventId = requireNonEmpty(rawEventId, prefix, 'eventId')
  const observerId = requireNonEmpty(rawObserverId, prefix, 'observerId')
  const event = apiSystem.callSync('event-fact', 'get', eventId) as EventFact | null
  if (event === null) throw new Error(`${prefix}: 事件 '${eventId}' 不存在`)
  if (event.actors.some(actor => actor.characterId === observerId)) return
  apiSystem.callSync('interaction', 'ingest', { eventId, observers: [observerId] })
}

function observeActivitiesAtLocation(entrantId: string, locationId: string): void {
  for (const source of activitySources.values()) {
    let active: Array<{ eventId: string; locationId: string }>
    try {
      active = source.listActiveAtLocation(locationId)
    } catch (error) {
      errorReporter.report({
        source: 'situation-awareness',
        severity: 'warning',
        message: `活动源 '${source.id}' 查询失败：${error instanceof Error ? error.message : String(error)}`,
        suggestion: '检查活动源实现',
      })
      continue
    }
    for (const item of active) {
      if (!item || typeof item.eventId !== 'string' || item.eventId.trim() === '') continue
      try {
        observeActivityForObserver(item.eventId, entrantId)
      } catch (error) {
        errorReporter.report({
          source: 'situation-awareness',
          severity: 'warning',
          message: `进入地点观察活动 '${item.eventId}' 失败：${error instanceof Error ? error.message : String(error)}`,
          suggestion: '检查 event-fact/interaction 插件是否正常启用',
        })
      }
    }
  }
}

function scheduleKnowledgeDisplayPass(): void {
  if (knowledgeDisplayTimer !== null) return
  knowledgeDisplayTimer = setTimeout(() => {
    knowledgeDisplayTimer = null
    runKnowledgeDisplayPass()
  }, 0)
}

export function onLoad(_ctx: PluginContext): void {
  registerResettable({
    id: 'plugin:situation-awareness',
    scopes: ['test'],
    reset: () => {
      activitySources.clear()
      if (knowledgeDisplayTimer !== null) {
        clearTimeout(knowledgeDisplayTimer)
        knowledgeDisplayTimer = null
      }
    },
  })
}

export function onEnable(ctx: PluginContext): void {
  ctx.api.register('situation-awareness', {
    registerActivitySource: (raw: unknown): boolean => {
      if (!isPlainObject(raw)) {
        throw new Error('situation-awareness.registerActivitySource: source 必须是对象')
      }
      const id = requireNonEmpty(raw.id, 'situation-awareness.registerActivitySource', 'id')
      if (typeof raw.listActiveAtLocation !== 'function') {
        throw new Error('situation-awareness.registerActivitySource: listActiveAtLocation 必须是函数')
      }
      activitySources.set(id, {
        id,
        listActiveAtLocation: raw.listActiveAtLocation as ActivitySource['listActiveAtLocation'],
      })
      return true
    },
    observeEventAtLocation: (eventId: unknown, locationId: unknown, excludeIds?: unknown): string[] =>
      observeEventAtLocation(eventId, locationId, excludeIds),
    observeActivityForObserver: (eventId: unknown, observerId: unknown): void =>
      observeActivityForObserver(eventId, observerId),
    runKnowledgeDisplayPass: (): void => runKnowledgeDisplayPass(),
  })

  ctx.events.on('map:arrived', (payload: any) => {
    if (typeof payload?.actorId !== 'string' || typeof payload?.to !== 'string') return
    if (payload?.method !== 'travel' && payload?.method !== 'teleport') return
    observeActivitiesAtLocation(payload.actorId, payload.to)
    scheduleKnowledgeDisplayPass()
  }, 200)

  ctx.events.on('game:time_advanced', () => {
    scheduleKnowledgeDisplayPass()
  }, 200)
}
