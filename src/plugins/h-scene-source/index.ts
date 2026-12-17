import type { PluginContext } from '../../core/types'
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import type { EventFact, EventFactInput, EventIntent } from '../event-fact-system/types'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function characterName(charId: string): string {
  const character = entitySystem.get('character', charId) as { name?: unknown } | undefined
  return typeof character?.name === 'string' && character.name.trim() !== '' ? character.name : charId
}

function hSceneLocation(charId: string): string | null {
  const context = gameContext.getContext()
  if (context.player?.id === charId && typeof context.location?.id === 'string') return context.location.id
  const character = entitySystem.get('character', charId) as { current_location?: unknown } | undefined
  return typeof character?.current_location === 'string' ? character.current_location : null
}

function hSceneHiddenMode(charId: string): number {
  const character = entitySystem.get('character', charId) as
    { sp_flag?: { hidden_sex_mode?: unknown } } | undefined
  const value = character?.sp_flag?.hidden_sex_mode
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** H 领域语义：从目标当前状态推断 H 场景中的非自愿/被诱导意图（不能判断时未知） */
function inferHSceneTargetIntent(targetId: string): EventIntent | undefined {
  const character = entitySystem.get('character', targetId) as {
    sp_flag?: Record<string, unknown>
  } | undefined
  const flag = character?.sp_flag?.unconscious_h
  if (flag === 1 || flag === 3) return 'unconscious'
  if (flag === 2 || (typeof flag === 'number' && flag >= 4 && flag <= 7)) return 'induced'
  if (character?.sp_flag?.sleeping === true) return 'unconscious'
  return undefined
}

function warn(message: string, suggestion: string): void {
  errorReporter.report({ source: 'h-scene-source', severity: 'warning', message, suggestion })
}

/**
 * H 领域适配：h:start → 记录带 locationId 的 h_scene 事实，并把“同地点可能观察”交给
 * situation-awareness 的通用编排（观察力 vs 难度由 observation/interaction 判定）。
 * 可见性难度：非隐藏 30；hidden_sex_mode >= 2（隐奸）80。
 */
function recordHSceneEvent(payload: unknown): void {
  if (!isPlainObject(payload)) return
  const allyId = typeof payload.ally === 'string' ? payload.ally.trim() : ''
  const targetId = typeof payload.target === 'string' ? payload.target.trim() : ''
  if (!allyId || !targetId || allyId === targetId) return
  try {
    const targetIntent = inferHSceneTargetIntent(targetId)
    const targetActor: EventFactInput['actors'][number] = { characterId: targetId, role: 'partner' }
    if (targetIntent !== undefined) targetActor.intent = targetIntent
    const locationId = hSceneLocation(allyId) ?? hSceneLocation(targetId)
    const hidden = Math.max(hSceneHiddenMode(allyId), hSceneHiddenMode(targetId)) >= 2
    const difficulty = hidden ? 80 : 30
    const hScene: Record<string, unknown> = { allyId, targetId, hidden }
    if (targetIntent !== undefined) hScene.targetIntent = targetIntent
    const input: EventFactInput & { locationId?: string } = {
      id: apiSystem.callSync('event-fact', 'nextId', 'h') as string,
      kind: 'h_scene',
      summary: `${characterName(allyId)} 与 ${characterName(targetId)} 发生性行为`,
      actors: [
        { characterId: allyId, role: 'actor', intent: 'intentional' },
        targetActor,
      ],
      perception: { visibility: { type: 'public' }, difficulty },
      facets: hidden ? ['sexual', 'hidden'] : ['sexual'],
      payload: { hScene },
      occurredAt: gameTimeToTotalMinutes(gameContext.getContext().time),
    }
    if (locationId !== null) input.locationId = locationId
    const event = apiSystem.callSync('event-fact', 'record', input) as EventFact
    if (locationId !== null && apiSystem.has('situation-awareness', 'observeEventAtLocation')) {
      apiSystem.callSync('situation-awareness', 'observeEventAtLocation', event.id, locationId, [allyId, targetId])
    }
  } catch (error) {
    warn(
      `记录 H 场景事件事实失败：${error instanceof Error ? error.message : String(error)}`,
      '检查 event-fact-system / situation-awareness 是否启用；失败不影响 H 主流程',
    )
  }
}

function registerActivitySource(): void {
  if (!apiSystem.has('situation-awareness', 'registerActivitySource')) return
  apiSystem.callSync('situation-awareness', 'registerActivitySource', {
    id: 'h-scene-source',
    listActiveAtLocation(locationId: string): Array<{ eventId: string; locationId: string }> {
      const events = apiSystem.callSync('event-fact', 'list', {
        kind: 'h_scene',
        locationId,
      }) as EventFact[]
      return events
        .filter(event =>
          event.actors
            .filter(actor => actor.role === 'actor' || actor.role === 'partner')
            .every(actor => {
              const character = entitySystem.get('character', actor.characterId) as
                { h_state?: { is_h?: boolean } } | undefined
              return character?.h_state?.is_h === true
            }),
        )
        .map(event => ({ eventId: event.id, locationId }))
    },
  })
}

export function onLoad(_ctx: PluginContext): void {
  // 纯事件监听/注册，无状态
}

export function onEnable(ctx: PluginContext): void {
  ctx.events.on('h:start', (payload: unknown) => {
    recordHSceneEvent(payload)
  })
  ctx.events.on('game:plugins_loaded', () => {
    registerActivitySource()
  })
}
