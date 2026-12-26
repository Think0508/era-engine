import { conditionEngine } from '../../src/core/condition-engine'
import { totalMinutesToGameTime } from '../../src/core/game-context'
import type { GameContext } from '../../src/core/types'
import type { CompiledMap } from '../../src/plugins/map-system/model'
import { planRoute, type NavigationRuntime, type RoutePlan } from '../../src/plugins/map-system/navigation'

export interface RouteDiagnosticQuery {
  actorId: string
  from: string
  target: string
  atMinutes: number
  traveler?: Record<string, unknown> | null
  player?: Record<string, unknown> | null
  baseScopes?: Readonly<Record<string, unknown>>
}

export interface DiagnosedLeg {
  edgeId: string
  from: string
  fromName: string
  to: string
  toName: string
  timeCost: number
  condition?: string
  blockedMessage?: string
}

export interface DiagnosedObstacle {
  edgeId: string
  destination: string
  destinationName: string
  condition: string
  message?: string
}

export interface RouteDiagnosticResult {
  ok: boolean
  actorId: string
  atMinutes: number
  from: string
  fromName: string | null
  target: string
  targetName: string | null
  destination?: string
  destinationName?: string
  totalMinutes?: number
  reason?: 'invalid_origin' | 'invalid_target' | 'no_route'
  legs?: DiagnosedLeg[]
  obstacles?: DiagnosedObstacle[]
}

type RuntimeTraveler = NonNullable<ReturnType<NavigationRuntime['getTraveler']>>

function assertAtMinutes(atMinutes: number): void {
  if (!Number.isInteger(atMinutes) || atMinutes < 0) {
    throw new RangeError(`atMinutes 必须是非负整数，收到 ${String(atMinutes)}`)
  }
}

export function createStaticNavigationRuntime(input: {
  actorId: string
  atMinutes: number
  traveler?: Record<string, unknown> | null
  player?: Record<string, unknown> | null
  baseScopes?: Readonly<Record<string, unknown>>
}): NavigationRuntime {
  assertAtMinutes(input.atMinutes)
  const traveler = {
    id: input.actorId,
    base: {},
    talents: {},
    abilities: {},
    current_location: null,
    ...(input.traveler ?? {}),
  }
  const base: GameContext = {
    player: (input.player ?? null) as unknown as GameContext['player'],
    location: null,
    time: totalMinutesToGameTime(input.atMinutes),
    getEntity: () => null,
    ...(input.baseScopes ? { scopes: input.baseScopes } : {}),
  }
  return {
    getTraveler: (actorId: string) =>
      actorId === input.actorId ? (traveler as unknown as RuntimeTraveler) : null,
    getBaseContext: () => base,
    evaluateCondition: (expression: string, context: GameContext) => conditionEngine.evaluate(expression, context),
  }
}

export function diagnoseRoute(
  map: CompiledMap,
  query: RouteDiagnosticQuery,
  runtime?: NavigationRuntime,
): RouteDiagnosticResult {
  assertAtMinutes(query.atMinutes)
  const activeRuntime = runtime ?? createStaticNavigationRuntime(query)
  const fromPlace = map.catalog.getPlace(query.from)
  const targetNode = map.catalog.getNode(query.target)
  const plan: RoutePlan = planRoute(map, {
    actorId: query.actorId, from: query.from, target: query.target, atMinutes: query.atMinutes,
  }, activeRuntime)
  const base = {
    actorId: query.actorId,
    atMinutes: query.atMinutes,
    from: query.from,
    fromName: fromPlace?.name ?? null,
    target: query.target,
    targetName: targetNode?.name ?? null,
  }
  if (!plan.ok) {
    return {
      ...base,
      ok: false,
      ...(plan.destination
        ? {
            destination: plan.destination,
            destinationName: map.catalog.getPlace(plan.destination)?.name ?? plan.destination,
          }
        : {}),
      reason: plan.reason,
      ...(plan.obstacles?.length
        ? {
            obstacles: plan.obstacles.map((obstacle) => ({
              edgeId: obstacle.edgeId,
              destination: obstacle.destination,
              destinationName: map.catalog.getPlace(obstacle.destination)?.name ?? obstacle.destination,
              condition: obstacle.condition,
              ...(obstacle.message ? { message: obstacle.message } : {}),
            })),
          }
        : {}),
    }
  }
  const legs: DiagnosedLeg[] = plan.legs.map((leg) => {
    const edge = map.graph.getEdge(leg.edgeId)
    return {
      edgeId: leg.edgeId,
      from: leg.from,
      fromName: map.catalog.getPlace(leg.from)?.name ?? leg.from,
      to: leg.to,
      toName: map.catalog.getPlace(leg.to)?.name ?? leg.to,
      timeCost: leg.timeCost,
      ...(edge?.condition ? { condition: edge.condition } : {}),
      ...(edge?.blockedMessage ? { blockedMessage: edge.blockedMessage } : {}),
    }
  })
  return {
    ...base,
    ok: true,
    destination: plan.destination,
    destinationName: map.catalog.getPlace(plan.destination)?.name ?? plan.destination,
    totalMinutes: plan.totalMinutes,
    legs,
  }
}

export function formatRouteDiagnosis(result: RouteDiagnosticResult): string {
  const lines: string[] = [
    `路线：${result.fromName ?? result.from} (${result.from}) → ${result.targetName ?? result.target} (${result.target})`,
    `角色：${result.actorId}；时刻：${result.atMinutes} 分钟`,
  ]
  if (result.ok) {
    lines.push(`结果：可达；目的地 ${result.destinationName ?? result.destination}（${result.destination}）；总耗时 ${result.totalMinutes} 分钟`)
    for (const [index, leg] of (result.legs ?? []).entries()) {
      lines.push(`  ${index + 1}. [${leg.edgeId}] ${leg.fromName} (${leg.from}) → ${leg.toName} (${leg.to}) · ${leg.timeCost} 分钟`)
      lines.push(`     条件：${leg.condition ?? '（无）'}`)
      lines.push(`     阻挡提示：${leg.blockedMessage ?? '（无）'}`)
    }
    return lines.join('\n')
  }
  lines.push(`结果：不可达（${result.reason ?? 'unknown'}）`)
  for (const obstacle of result.obstacles ?? []) {
    const message = obstacle.message ? ` · 提示：${obstacle.message}` : ''
    lines.push(`  - [阻碍] 边 ${obstacle.edgeId} → ${obstacle.destinationName} (${obstacle.destination}) · 条件：${obstacle.condition}${message}`)
  }
  return lines.join('\n')
}
