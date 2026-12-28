// 确定性导航规划器（owner: map-system）。
// 纯查询：不修改地图、目录或运行时状态；边权非负；稳定以 (cost, nodeId, pathRank) 决策。
import { conditionEngine } from '../../core/condition-engine'
import { gameContext } from '../../core/game-context'
import { entitySystem } from '../../core/entity-system'
import type { CharacterEntity, GameContext } from '../../core/types'
import { createNavigationConditionContext } from './conditions'
import type { CompiledMap, EdgeDef, PlaceDef } from './model'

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
  if (typeof cost !== 'number' || !Number.isInteger(cost) || cost < 0) {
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

/** 比较虚拟候选 rank（prefix + [nodeId, edgeId]）与已有 rank，不分配新数组。 */
function compareExtendedRank(
  prefix: readonly string[],
  nodeId: string,
  edgeId: string,
  other: readonly string[],
): number {
  const shared = Math.min(prefix.length, other.length)
  for (let i = 0; i < shared; i++) {
    const cmp = compareStrings(prefix[i], other[i])
    if (cmp !== 0) return cmp
  }
  if (other.length <= prefix.length) return 1
  const byNode = compareStrings(nodeId, other[prefix.length])
  if (byNode !== 0) return byNode
  if (other.length <= prefix.length + 1) return 1
  const byEdge = compareStrings(edgeId, other[prefix.length + 1])
  if (byEdge !== 0) return byEdge
  return prefix.length + 2 - other.length
}

interface NodeState {
  nodeId: string
  cost: number
  rank: readonly string[]
  prevNode: string | null
  prevEdgeId: string | null
  place: PlaceDef
}

function compareEntries(a: NodeState, b: NodeState): number {
  if (a.cost !== b.cost) return a.cost - b.cost
  const byNode = compareStrings(a.nodeId, b.nodeId)
  if (byNode !== 0) return byNode
  return compareRanks(a.rank, b.rank)
}

class MinHeap {
  private items: NodeState[] = []

  get size(): number {
    return this.items.length
  }

  peek(): NodeState | undefined {
    return this.items[0]
  }

  push(item: NodeState): void {
    const items = this.items
    let index = items.length
    items.push(item)
    while (index > 0) {
      const parent = (index - 1) >> 1
      const parentItem = items[parent]
      if (compareEntries(item, parentItem) >= 0) break
      items[index] = parentItem
      index = parent
    }
    items[index] = item
  }

  pop(): NodeState | undefined {
    const items = this.items
    if (items.length === 0) return undefined
    const top = items[0]
    const last = items.pop()!
    const length = items.length
    if (length === 0) return top
    let index = 0
    while (true) {
      const left = index * 2 + 1
      if (left >= length) break
      const right = left + 1
      let child = left
      if (right < length && compareEntries(items[right], items[left]) < 0) child = right
      const childItem = items[child]
      if (compareEntries(childItem, last) >= 0) break
      items[index] = childItem
      index = child
    }
    items[index] = last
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
  states: ReadonlyMap<string, NodeState>,
): RouteLeg[] {
  const reversed: RouteLeg[] = []
  const seen = new Set<string>()
  let cursor = destination
  while (cursor !== from) {
    if (seen.has(cursor)) {
      throw new Error(`planRoute: 前驱链成环（节点 '${cursor}'）`)
    }
    seen.add(cursor)
    const link = states.get(cursor)
    if (!link || link.prevNode === null || link.prevEdgeId === null) {
      throw new Error(`planRoute: 缺少节点 '${cursor}' 的前驱记录`)
    }
    const edge = map.graph.getEdge(link.prevEdgeId)
    if (!edge) {
      throw new Error(`planRoute: 前驱边 '${link.prevEdgeId}' 不在导航图中`)
    }
    if (edge.from !== link.prevNode || edge.to !== cursor) {
      throw new Error(
        `planRoute: 前驱边 '${link.prevEdgeId}' 与节点链不一致（${link.prevNode} -> ${cursor}）`,
      )
    }
    reversed.push({ edgeId: edge.id, from: edge.from, to: edge.to, timeCost: edge.timeCost })
    cursor = link.prevNode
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
  const from = query.from
  const fromPlace = map.catalog.placeMap.get(from) ?? null
  if (!fromPlace) {
    return { ok: false, reason: 'invalid_origin' }
  }
  const targetPlace = map.catalog.resolvePlace(query.target)
  if (!targetPlace) {
    return { ok: false, reason: 'invalid_target' }
  }
  const destination = targetPlace.id
  if (from === destination) {
    return { ok: true, destination, legs: [], totalMinutes: 0 }
  }

  const base = runtime.getBaseContext()
  const traveler = runtime.getTraveler(query.actorId)
  const states = new Map<string, NodeState>()
  const obstacles = new Map<string, RouteObstacle>()
  const accessCache = new Map<EdgeDef, string | null>()
  const deferredConditions = new Set<EdgeDef>()
  const heap = new MinHeap()
  let targetCost: number | undefined

  const recordObstacle = (edge: EdgeDef, condition: string): void => {
    const key = `${edge.id}\u0000${condition}`
    if (obstacles.has(key)) return
    const obstacle: RouteObstacle = { edgeId: edge.id, destination: edge.to, condition }
    if (edge.blockedMessage !== undefined) obstacle.message = edge.blockedMessage
    obstacles.set(key, obstacle)
  }

  const failedConditionFor = (
    edge: EdgeDef,
    originPlace: NodeState['place'],
    destinationPlace: NodeState['place'],
  ): string | null => {
    const cached = accessCache.get(edge)
    if (cached !== undefined) return cached
    let failedCondition: string | null = null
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
    if (edge.condition !== undefined && !runtime.evaluateCondition(edge.condition, getContext())) {
      failedCondition = edge.condition
    }
    if (
      failedCondition === null &&
      destinationPlace.accessCondition !== undefined &&
      !runtime.evaluateCondition(destinationPlace.accessCondition, getContext())
    ) {
      failedCondition = destinationPlace.accessCondition
    }
    accessCache.set(edge, failedCondition)
    return failedCondition
  }

  const sourceState: NodeState = {
    nodeId: from,
    cost: 0,
    rank: [],
    prevNode: null,
    prevEdgeId: null,
    place: fromPlace,
  }
  states.set(from, sourceState)
  heap.push(sourceState)

  while (heap.size > 0) {
    if (targetCost !== undefined) {
      const top = heap.peek()
      if (top !== undefined && top.cost > targetCost) break
    }
    const entry = heap.pop()!
    if (states.get(entry.nodeId) !== entry) continue
    const originPlace = entry.place

    for (const edge of map.graph.outgoing(entry.nodeId)) {
      const candidateCost = entry.cost + edge.timeCost
      // 目标已可达时，高于当前目标成本的候选不可能以非负边权构成更优路径或更优 tie。
      if (targetCost !== undefined && candidateCost > targetCost) continue
      const existingState = states.get(edge.to)
      const destinationPlace = existingState
        ? existingState.place
        : (map.catalog.placeMap.get(edge.to) ?? null)
      if (!destinationPlace) continue

      let better = false
      if (existingState === undefined || candidateCost < existingState.cost) {
        better = true
      } else if (
        candidateCost === existingState.cost &&
        compareExtendedRank(entry.rank, edge.to, edge.id, existingState.rank) < 0
      ) {
        better = true
      }
      const hasCondition = edge.condition !== undefined || destinationPlace.accessCondition !== undefined
      if (!better) {
        // 不会改善 destination 的候选边即使被条件放行也不会改变搜索状态；
        // 成功路线忽略阻碍，失败时再对延迟集合补求值即可保持完整阻碍集。
        if (hasCondition && !accessCache.has(edge)) deferredConditions.add(edge)
        continue
      }
      if (hasCondition) {
        const failedCondition = failedConditionFor(edge, originPlace, destinationPlace)
        if (failedCondition !== null) {
          recordObstacle(edge, failedCondition)
          continue
        }
      }

      const candidateRank = [...entry.rank, edge.to, edge.id]
      const nextState: NodeState = {
        nodeId: edge.to,
        cost: candidateCost,
        rank: candidateRank,
        prevNode: entry.nodeId,
        prevEdgeId: edge.id,
        place: destinationPlace,
      }
      states.set(edge.to, nextState)
      if (edge.to === destination) targetCost = candidateCost
      heap.push(nextState)
    }
  }

  const destinationState = states.get(destination)
  const totalMinutes = destinationState?.cost
  if (totalMinutes === undefined) {
    for (const edge of deferredConditions) {
      const originPlace = states.get(edge.from)?.place ?? map.catalog.placeMap.get(edge.from) ?? null
      const destinationPlace =
        states.get(edge.to)?.place ?? map.catalog.placeMap.get(edge.to) ?? null
      if (!originPlace || !destinationPlace) continue
      const failedCondition = failedConditionFor(edge, originPlace, destinationPlace)
      if (failedCondition !== null) recordObstacle(edge, failedCondition)
    }
    const sortedObstacles = [...obstacles.values()].sort((a, b) => {
      const byEdge = compareStrings(a.edgeId, b.edgeId)
      if (byEdge !== 0) return byEdge
      return compareStrings(a.condition, b.condition)
    })
    const failure: RoutePlan = { ok: false, reason: 'no_route', destination }
    if (sortedObstacles.length > 0) failure.obstacles = sortedObstacles
    return failure
  }

  const legs = reconstructLegs(map, from, destination, states)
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
