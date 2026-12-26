// 导航条件校验与求值上下文（owner: map-system）。
// core 只提供通用 scopes 机制；本模块声明地图插件认得的 traveler/origin/destination 根域。
import { conditionEngine, inspectCondition } from '../../core/condition-engine'
import { conditionRegistry } from '../../core/condition-registry'
import { totalMinutesToGameTime } from '../../core/game-context'
import type { GameContext } from '../../core/types'
import type { PlaceDef } from './model'

export interface NavigationConditionCheck {
  ok: boolean
  unknown: string[]
  premises: string[]
  error?: string
}

export interface NavigationConditionInput {
  base: GameContext
  traveler: Record<string, unknown> | null
  origin: PlaceDef
  destination: PlaceDef
  atMinutes: number
}

export type NavigationEvalContext = GameContext

const NAVIGATION_SCOPES = ['traveler', 'origin', 'destination'] as const
const TIME_FIELDS: ReadonlySet<string> = new Set(['minute', 'hour', 'day', 'month', 'year'])
const PLACE_FIELDS: ReadonlySet<string> = new Set(['id', 'name', 'type', 'parent'])

function isPlaceField(rest: string): boolean {
  if (PLACE_FIELDS.has(rest)) return true
  if (!rest.startsWith('tags.')) return false
  const tag = rest.slice('tags.'.length)
  return tag.length > 0 && !tag.includes('.')
}

function validateFieldForNavigation(field: string): boolean {
  if (field.startsWith('traveler.')) {
    const rest = field.slice('traveler.'.length)
    if (rest.length === 0) return false
    return conditionRegistry.validateField(`character.__traveler__.${rest}`)
  }
  if (field.startsWith('origin.')) {
    const rest = field.slice('origin.'.length)
    if (!isPlaceField(rest)) return false
    return conditionRegistry.validateField(`location.${rest}`)
  }
  if (field.startsWith('destination.')) {
    const rest = field.slice('destination.'.length)
    if (!isPlaceField(rest)) return false
    return conditionRegistry.validateField(`location.${rest}`)
  }
  if (field.startsWith('game.time.')) {
    const rest = field.slice('game.time.'.length)
    if (!TIME_FIELDS.has(rest)) return false
    return conditionRegistry.validateField(field)
  }
  if (field.startsWith('player.')) {
    return conditionRegistry.validateField(field)
  }
  return false
}

export function validateNavigationCondition(expression: string): NavigationConditionCheck {
  const inspected = inspectCondition(expression, { scopes: NAVIGATION_SCOPES })
  if (!inspected.ok) {
    return {
      ok: false,
      unknown: [],
      premises: [],
      error: inspected.error ?? `条件表达式不合法：${expression}`,
    }
  }
  const unknown: string[] = []
  for (const field of inspected.fields) {
    if (!validateFieldForNavigation(field)) unknown.push(field)
  }
  return {
    ok: unknown.length === 0,
    unknown,
    premises: inspected.premises,
  }
}

export function createNavigationConditionContext(input: NavigationConditionInput): NavigationEvalContext {
  return {
    ...input.base,
    player: input.base.player,
    location: null,
    time: totalMinutesToGameTime(input.atMinutes),
    scopes: {
      ...(input.base.scopes ?? {}),
      traveler: input.traveler,
      origin: input.origin,
      destination: input.destination,
    },
  }
}

export function evaluateNavigationCondition(expression: string, input: NavigationConditionInput): boolean {
  return conditionEngine.evaluate(expression, createNavigationConditionContext(input))
}
