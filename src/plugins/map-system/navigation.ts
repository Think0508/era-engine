// 确定性导航规划器（owner: map-system）。
// 纯查询：不修改地图、目录或运行时状态；边权非负；稳定以 (cost, nodeId, pathRank) 决策。
import { conditionEngine } from '../../core/condition-engine'
import { gameContext } from '../../core/game-context'
import { entitySystem } from '../../core/entity-system'
import type { CharacterEntity, GameContext } from '../../core/types'
import { createNavigationConditionContext } from './conditions'
import type { CompiledMap, EdgeDef } from './model'

export interface RouteQuery {
  actorId: string
  from: string
  target: string
  atMinutes: number
}

export interface RouteLeg {
  edgeId: string
  from: string
  to: string
  timeCost: number
}

export interface RouteObstacle {
  edgeId: string
  destination: string
  condition: string
  message?: string
}

export type RoutePlan =
  | { ok: true; destination: string; legs: RouteLeg[]; totalMinutes: number }
  | { ok: false; reason: 'invalid_origin' | 'invalid_target' | 'no_route'; destination?: string; obstacles?: RouteObstacle[] }

export interface NavigationRuntime {
  getTraveler(actorId: string): {
    id: string
    base?: Record<string, number>
    talents?: Record<string, number>
    abilities?: Record<string, unknown>
    current_location?: string | null
    [key: string]: unknown
  } | null
  getBaseContext(): GameContext
  evaluateCondition(expression: string, context: GameContext): boolean
}

function assertValidEdgeTimeCost(edge: EdgeDef): void {
  const cost: unknown = edge.timeCost
  if (typeof cost !== 'number' || !Number.isFinite(cost) || !Number.isInteger(cost) || cost < 0) {
    throw new RangeError(
      `planRoute: 边 '${edge.id}' 的 timeCost 必须是非负整数，收到 ${String(cost)}`,
    )
  }
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function compareRanks(a: readonly string[], b: readonly string[]): number {
  const shared = Math.min(a.length, b.length)
  for (let i = 0; i < shared; i++) {
    const cmp = compareStrings(a[i], b[i])
    if (cmp !== 0) return cmp
  }
  return a.length - b.length
}

interface HeapEntry {
  nodeId: string
  cost: number
  rank: readonly string[]
}

function compareEntries(a: HeapEntry, b: HeapEntry): number {
  if (a.cost !== b.cost) return a.cost - b.cost
  const byNode = compareStrings(a.nodeId, b.nodeId)
  if (byNode !== 0) return byNode
  return compareRanks(a.rank, b.rank)
}

class MinHeap {
  private items: HeapEntry[] = []

  get size(): number {
    return this.items.length
  }

  push(item: HeapEntry): void {
    const items = this.items
    items.push(item)
    let index = items.length - 1
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (compareEntries(items[index], items[parent]) >= 0) break
      const tmp = items[parent]
      items[parent] = items[index]
      items[index] = tmp
      index = parent
    }
  }

  pop(): HeapEntry | undefined {
    const items = this.items
    if (items.length === 0) return undefined
    const top = items[0]
    const last = items.pop()!
    if (items.length === 0) return top
    items[0] = last
    let index = 0
    while (true) {
      const left = index * 2 + 1
      const right = left + 1
      let smallest = index
      if (left < items.length && compareEntries(items[left], items[smallest]) < 0) smallest = left
      if (right < items.length && compareEntries(items[right], items[smallest]) < 0) smallest = right
      if (smallest === index) break
      const tmp = items[index]
      items[index] = items[smallest]
      items[smallest] = tmp
      index = smallest
    }
    return top
  }
}

export function createNavigationRuntime(): NavigationRuntime {
  return {
    getTraveler(actorId: string) {
      return entitySystem.get<CharacterEntity>('character', actorId) ?? null
    },
    getBaseContext() {
      return gameContext.getContext()
    },
    evaluateCondition(expression: string, context: GameContext) {
      return conditionEngine.evaluate(expression, context)
    },
  }
}

function reconstructLegs(
  map: CompiledMap,
  from: string,
  destination: string,
  prev: ReadonlyMap<string, { node: string; edgeId: string }>,
): RouteLeg[] {
  const reversed: RouteLeg[] = []
  const seen = new Set<string>()
  let cursor = destination
  while (cursor !== from) {
    if (seen.has(cursor)) {
      throw new Error(`planRoute: 前驱链成环（节点 '${cursor}'）`)
    }
    seen.add(cursor)
    const link = prev.get(cursor)
    if (!link) {
      throw new Error(`planRoute: 缺少节点 '${cursor}' 的前驱记录`)
    }
    const edge = map.graph.getEdge(link.edgeId)
    if (!edge) {
      throw new Error(`planRoute: 前驱边 '${link.edgeId}' 不在导航图中`)
    }
    if (edge.from !== link.node || edge.to !== cursor) {
      throw new Error(`planRoute: 前驱边 '${link.edgeId}' 与节点链不一致（${link.node} -> ${cursor}）`)
    }
    reversed.push({ edgeId: edge.id, from: edge.from, to: edge.to, timeCost: edge.timeCost })
    cursor = link.node
  }
  reversed.reverse()
  return reversed
}

export function planRoute(map: CompiledMap, query: RouteQuery, runtime: NavigationRuntime): RoutePlan {
  if (!Number.isInteger(query.atMinutes) || query.atMinutes < 0) {
    throw new RangeError(`planRoute: atMinutes 必须是非负整数，收到 ${String(query.atMinutes)}`)
  }
  for (const edge of map.graph.edges()) {
    assertValidEdgeTimeCost(edge)
  }
  if (!map.catalog.getPlace(query.from)) {
    return { ok: false, reason: 'invalid_origin' }
  }
  const targetPlace = map.catalog.resolvePlace(query.target)
  if (!targetPlace) {
    return { ok: false, reason: 'invalid_target' }
  }
  const from = query.from
  const destination = targetPlace.id
  if (from === destination) {
    return { ok: true, destination, legs: [], totalMinutes: 0 }
  }

  const base = runtime.getBaseContext()
  const traveler = runtime.getTraveler(query.actorId)
  const dist = new Map<string, number>()
  const bestRank = new Map<string, readonly string[]>()
  const prev = new Map<string, { node: string; edgeId: string }>()
  const expanded = new Set<string>()
  const obstacles = new Map<string, RouteObstacle>()
  const heap = new MinHeap()

  dist.set(from, 0)
  bestRank.set(from, [])
  heap.push({ nodeId: from, cost: 0, rank: [] })

  while (heap.size > 0) {
    const entry = heap.pop()!
    const currentDist = dist.get(entry.nodeId)
    const currentRank = bestRank.get(entry.nodeId)
    if (currentDist === undefined || currentRank === undefined) continue
    if (entry.cost !== currentDist || compareRanks(entry.rank, currentRank) !== 0) continue
    const signature = `${entry.nodeId}\u0000${entry.cost}\u0000${entry.rank.join('\u0000')}`
    if (expanded.has(signature)) continue
    expanded.add(signature)

    for (const edge of map.graph.outgoing(entry.nodeId)) {
      const originPlace = map.catalog.getPlace(edge.from)
      const destinationPlace = map.catalog.getPlace(edge.to)
      if (!originPlace || !destinationPlace) continue

      let failedCondition: string | undefined
      let conditionContext: GameContext | undefined
      const getContext = (): GameContext => {
        if (!conditionContext) {
          conditionContext = createNavigationConditionContext({
            base,
            traveler,
            origin: originPlace,
            destination: destinationPlace,
            atMinutes: query.atMinutes,
          })
        }
        return conditionContext
      }

      if (edge.condition !== undefined) {
        if (!runtime.evaluateCondition(edge.condition, getContext())) {
          failedCondition = edge.condition
        }
      }
      if (failedCondition === undefined && destinationPlace.accessCondition !== undefined) {
        if (!runtime.evaluateCondition(destinationPlace.accessCondition, getContext())) {
          failedCondition = destinationPlace.accessCondition
        }
      }
      if (failedCondition !== undefined) {
        const key = `${edge.id}\u0000${failedCondition}`
        if (!obstacles.has(key)) {
          const obstacle: RouteObstacle = {
            edgeId: edge.id,
            destination: edge.to,
            condition: failedCondition,
          }
          if (edge.blockedMessage !== undefined) obstacle.message = edge.blockedMessage
          obstacles.set(key, obstacle)
        }
        continue
      }

      const candidateCost = entry.cost + edge.timeCost
      const candidateRank = [...entry.rank, edge.to, edge.id]
      const existingCost = dist.get(edge.to)
      let better = false
      if (existingCost === undefined || candidateCost < existingCost) {
        better = true
      } else if (candidateCost === existingCost) {
        const existingRank = bestRank.get(edge.to)
        if (!existingRank || compareRanks(candidateRank, existingRank) < 0) better = true
      }
      if (!better) continue
      dist.set(edge.to, candidateCost)
      bestRank.set(edge.to, candidateRank)
      prev.set(edge.to, { node: entry.nodeId, edgeId: edge.id })
      heap.push({ nodeId: edge.to, cost: candidateCost, rank: candidateRank })
    }
  }

  const totalMinutes = dist.get(destination)
  if (totalMinutes === undefined) {
    const sortedObstacles = [...obstacles.values()].sort((a, b) => {
      const byEdge = compareStrings(a.edgeId, b.edgeId)
      if (byEdge !== 0) return byEdge
      return compareStrings(a.condition, b.condition)
    })
    const failure: RoutePlan = { ok: false, reason: 'no_route', destination }
    if (sortedObstacles.length > 0) failure.obstacles = sortedObstacles
    return failure
  }

  const legs = reconstructLegs(map, from, destination, prev)
  let cursor = from
  let legTotal = 0
  for (const leg of legs) {
    if (leg.from !== cursor) {
      throw new Error(`planRoute: 路径不连续（期望从 '${cursor}' 出发，实际为 '${leg.from}'）`)
    }
    const edge: EdgeDef | null = map.graph.getEdge(leg.edgeId)
    if (!edge) throw new Error(`planRoute: 边 '${leg.edgeId}' 不在导航图中`)
    legTotal += leg.timeCost
    cursor = leg.to
  }
  if (cursor !== destination || legTotal !== totalMinutes) {
    throw new Error(
      `planRoute: 回溯路径与最短距离不一致（终点 '${cursor}'，总成本 ${legTotal}，最短距离 ${totalMinutes}）`,
    )
  }
  return { ok: true, destination, legs, totalMinutes }
}
