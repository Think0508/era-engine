import type {
  CompiledEdgeDto,
  CompiledNodeDto,
  ModWorkspaceDto,
  RouteResultDto,
} from '../../shared/contracts'

export type ViewScope = { kind: 'world' } | { kind: 'node'; id: string }

export interface GraphNodeView {
  id: string
  kind: 'place' | 'region'
  name: string
  type: string | null
  parent: string | null
  tags: string[]
  isExternal: boolean
  isEntry: boolean
  isLocked: boolean
  isAggregate: boolean
  internalPlaceCount?: number
  layoutPlaceId: string
}

export interface GraphEdgeView {
  id: string
  baseId: string
  from: string
  to: string
  timeCost: number
  condition: string | null
  blockedMessage: string | null
  kind: 'real' | 'shortcut'
  aggregateCount: number
  /** True when this display edge merges both forward and reverse directions of one declaration. */
  bidirectional?: boolean
  editable: boolean
  edgeGroup: 'curated' | 'edge' | 'other'
}

interface EdgeCandidate {
  edge: CompiledEdgeDto
  fromCard: string
  toCard: string
}

/**
 * Deterministically picks one real compiled edge representing a declaration group
 * oriented canonically from cardA to cardB (preferring `forward` direction then id order).
 */
function pickCanonicalCandidate(
  group: readonly EdgeCandidate[],
  cardA: string,
  cardB: string,
): EdgeCandidate {
  const oriented = group.filter(
    (candidate) => candidate.fromCard === cardA && candidate.toCard === cardB,
  )
  const pool = oriented.length > 0 ? oriented : group
  return [...pool].sort((a, b) => {
    const aRank = a.edge.direction === 'forward' ? 0 : 1
    const bRank = b.edge.direction === 'forward' ? 0 : 1
    if (aRank !== bRank) return aRank - bRank
    return compareIds(a.edge.id, b.edge.id)
  })[0]!
}

export interface GraphView {
  scope: ViewScope
  breadcrumb: { id: string; name: string; kind: 'place' | 'region' }[]
  nodes: GraphNodeView[]
  edges: GraphEdgeView[]
  scopeAnchorId: string | null
}

export interface RouteHighlight {
  highlightedNodeIds: string[]
  highlightedEdgeIds: string[]
  obstacleEdgeIds: string[]
  activeLegEdgeId: string | null
}

function compareIds(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function hasCondition(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim() !== ''
}

export function edgeGroupOf(edgeId: string): 'curated' | 'edge' | 'other' {
  if (edgeId.startsWith('curated_')) return 'curated'
  if (edgeId.startsWith('edge_')) return 'edge'
  return 'other'
}

function countPlacesUnder(regionId: string, nodeById: ReadonlyMap<string, CompiledNodeDto>): number {
  const counted = new Set<string>()
  for (const node of nodeById.values()) {
    if (node.kind !== 'place') continue
    const seen = new Set<string>()
    let current: CompiledNodeDto | undefined = node
    while (current && !seen.has(current.id)) {
      seen.add(current.id)
      if (current.parent === null) break
      if (current.parent === regionId) {
        counted.add(node.id)
        break
      }
      current = nodeById.get(current.parent)
    }
  }
  return counted.size
}

function topBucketId(
  nodeId: string,
  nodeById: ReadonlyMap<string, CompiledNodeDto>,
): string | null {
  const start = nodeById.get(nodeId)
  if (!start) return null
  const seen = new Set<string>()
  let current = start
  while (current.parent !== null && !seen.has(current.id)) {
    seen.add(current.id)
    const parent = nodeById.get(current.parent)
    if (!parent) return current.id
    current = parent
  }
  return current.id
}

function worldView(
  nodesById: ReadonlyMap<string, CompiledNodeDto>,
  compiledEdges: readonly CompiledEdgeDto[],
): GraphView {
  const nodes: GraphNodeView[] = []
  for (const node of nodesById.values()) {
    if (node.parent !== null) continue
    if (node.kind === 'place') {
      nodes.push({
        id: node.id,
        kind: 'place',
        name: node.name,
        type: node.type ?? null,
        parent: node.parent,
        tags: [...(node.tags ?? [])],
        isExternal: false,
        isEntry: false,
        isLocked: hasCondition(node.accessCondition),
        isAggregate: false,
        layoutPlaceId: node.id,
      })
    } else if (node.kind === 'region') {
      nodes.push({
        id: node.id,
        kind: 'region',
        name: node.name,
        type: node.type ?? null,
        parent: node.parent,
        tags: [...(node.tags ?? [])],
        isExternal: false,
        isEntry: false,
        isLocked: hasCondition(node.accessCondition),
        isAggregate: true,
        internalPlaceCount: countPlacesUnder(node.id, nodesById),
        layoutPlaceId: node.defaultEntry ?? node.id,
      })
    }
  }
  nodes.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'place' ? -1 : 1
    return compareIds(a.id, b.id)
  })

  const worldCardIds = new Set(nodes.map((node) => node.id))
  const entryPlaceIds = new Set(nodes.map((node) => node.layoutPlaceId))
  const groups = new Map<string, EdgeCandidate[]>()
  for (const edge of compiledEdges) {
    const fromCard = topBucketId(edge.from, nodesById)
    const toCard = topBucketId(edge.to, nodesById)
    if (fromCard === null || toCard === null || fromCard === toCard) continue
    if (!worldCardIds.has(fromCard) || !worldCardIds.has(toCard)) continue
    let group = groups.get(edge.declarationId)
    if (!group) {
      group = []
      groups.set(edge.declarationId, group)
    }
    group.push({ edge, fromCard, toCard })
  }
  const edges: GraphEdgeView[] = []
  for (const [declarationId, group] of groups) {
    const first = group[0]!
    const cardA = compareIds(first.fromCard, first.toCard) <= 0 ? first.fromCard : first.toCard
    const cardB = cardA === first.fromCard ? first.toCard : first.fromCard
    const chosen = pickCanonicalCandidate(group, cardA, cardB).edge
    const isTrunk = entryPlaceIds.has(chosen.from) && entryPlaceIds.has(chosen.to)
    edges.push({
      id: chosen.id,
      baseId: declarationId,
      from: cardA,
      to: cardB,
      timeCost: chosen.timeCost,
      condition: chosen.condition ?? null,
      blockedMessage: chosen.blockedMessage ?? null,
      kind: isTrunk ? 'real' : 'shortcut',
      aggregateCount: 1,
      editable: true,
      edgeGroup: edgeGroupOf(declarationId),
    })
  }
  edges.sort((a, b) => compareIds(a.id, b.id))

  return {
    scope: { kind: 'world' },
    breadcrumb: [],
    nodes,
    edges,
    scopeAnchorId: null,
  }
}

function nodeScopeView(
  workspace: ModWorkspaceDto,
  scopeNode: CompiledNodeDto,
  nodeById: ReadonlyMap<string, CompiledNodeDto>,
): GraphView {
  const breadcrumb: { id: string; name: string; kind: 'place' | 'region' }[] = []
  {
    const seen = new Set<string>()
    let current: CompiledNodeDto | undefined = scopeNode
    while (current && !seen.has(current.id)) {
      seen.add(current.id)
      breadcrumb.push({ id: current.id, name: current.name, kind: current.kind })
      current = current.parent !== null ? nodeById.get(current.parent) : undefined
    }
    breadcrumb.reverse()
  }

  const subtree = new Set<string>()
  for (const node of nodeById.values()) {
    const seen = new Set<string>()
    let current: CompiledNodeDto | undefined = node
    while (current && !seen.has(current.id)) {
      seen.add(current.id)
      if (current.id === scopeNode.id) {
        subtree.add(node.id)
        break
      }
      current = current.parent !== null ? nodeById.get(current.parent) : undefined
    }
  }

  const subtreePlaceIds = new Set<string>()
  for (const id of subtree) {
    const node = nodeById.get(id)
    if (node?.kind === 'place') subtreePlaceIds.add(id)
  }

  const externalIds = new Set<string>()
  for (const edge of workspace.compiled.edges) {
    const fromInSubtree = subtreePlaceIds.has(edge.from)
    const toInSubtree = subtreePlaceIds.has(edge.to)
    if (fromInSubtree && !toInSubtree) {
      const other = nodeById.get(edge.to)
      if (other?.kind === 'place') externalIds.add(other.id)
    } else if (toInSubtree && !fromInSubtree) {
      const other = nodeById.get(edge.from)
      if (other?.kind === 'place') externalIds.add(other.id)
    }
  }

  const includedPlaceIds = new Set<string>([...subtreePlaceIds, ...externalIds])

  const entryPlaceIds = new Set<string>()
  const relevantRegions = new Set<string>()
  for (const id of subtree) {
    const node = nodeById.get(id)
    if (node?.kind === 'region') relevantRegions.add(node.id)
  }
  {
    const seen = new Set<string>()
    let current: CompiledNodeDto | undefined = scopeNode
    while (current && !seen.has(current.id)) {
      seen.add(current.id)
      if (current.kind === 'region') relevantRegions.add(current.id)
      current = current.parent !== null ? nodeById.get(current.parent) : undefined
    }
  }
  for (const regionId of relevantRegions) {
    const region = nodeById.get(regionId)
    if (region?.defaultEntry) entryPlaceIds.add(region.defaultEntry)
  }

  const nodes: GraphNodeView[] = []
  for (const id of includedPlaceIds) {
    const node = nodeById.get(id)
    if (!node || node.kind !== 'place') continue
    nodes.push({
      id: node.id,
      kind: 'place',
      name: node.name,
      type: node.type ?? null,
      parent: node.parent,
      tags: [...(node.tags ?? [])],
      isExternal: externalIds.has(node.id),
      isEntry: entryPlaceIds.has(node.id),
      isLocked: hasCondition(node.accessCondition),
      isAggregate: false,
      layoutPlaceId: node.id,
    })
  }
  nodes.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'place' ? -1 : 1
    return compareIds(a.id, b.id)
  })

  const groups = new Map<string, EdgeCandidate[]>()
  for (const edge of workspace.compiled.edges) {
    if (!includedPlaceIds.has(edge.from) || !includedPlaceIds.has(edge.to)) continue
    const touchesSubtree = subtreePlaceIds.has(edge.from) || subtreePlaceIds.has(edge.to)
    if (!touchesSubtree) continue
    const group = groups.get(edge.declarationId)
    const item: EdgeCandidate = { edge, fromCard: edge.from, toCard: edge.to }
    if (group) group.push(item)
    else groups.set(edge.declarationId, [item])
  }
  const edges: GraphEdgeView[] = []
  for (const [declarationId, group] of groups) {
    const sortedGroup = [...group].sort((a, b) => compareIds(a.edge.id, b.edge.id))
    const first = sortedGroup[0]!
    const cardA = compareIds(first.fromCard, first.toCard) <= 0 ? first.fromCard : first.toCard
    const cardB = cardA === first.fromCard ? first.toCard : first.fromCard
    const chosen = pickCanonicalCandidate(sortedGroup, cardA, cardB).edge
    edges.push({
      id: chosen.id,
      baseId: declarationId,
      from: cardA,
      to: cardB,
      timeCost: chosen.timeCost,
      condition: chosen.condition ?? null,
      blockedMessage: chosen.blockedMessage ?? null,
      kind: 'real',
      aggregateCount: 1,
      bidirectional: group.length > 1,
      editable: true,
      edgeGroup: edgeGroupOf(chosen.id),
    })
  }
  edges.sort((a, b) => compareIds(a.id, b.id))

  return {
    scope: { kind: 'node', id: scopeNode.id },
    breadcrumb,
    nodes,
    edges,
    scopeAnchorId: scopeNode.id,
  }
}

export function buildGraphView(workspace: ModWorkspaceDto, scopeId: string | null): GraphView {
  const nodeById = new Map<string, CompiledNodeDto>()
  for (const node of workspace.compiled.nodes) nodeById.set(node.id, node)
  const scopeNode = scopeId !== null && scopeId !== '' ? nodeById.get(scopeId) : undefined
  if (!scopeNode) return worldView(nodeById, workspace.compiled.edges)
  return nodeScopeView(workspace, scopeNode, nodeById)
}

export function routeHighlight(
  result: RouteResultDto | null,
  activeLegEdgeId?: string | null,
): RouteHighlight {
  if (!result) {
    return {
      highlightedNodeIds: [],
      highlightedEdgeIds: [],
      obstacleEdgeIds: [],
      activeLegEdgeId: null,
    }
  }

  const obstacleEdgeIds: string[] = []
  const seenObstacles = new Set<string>()
  for (const obstacle of result.obstacles ?? []) {
    if (seenObstacles.has(obstacle.edgeId)) continue
    seenObstacles.add(obstacle.edgeId)
    obstacleEdgeIds.push(obstacle.edgeId)
  }

  if (!result.ok) {
    return {
      highlightedNodeIds: [],
      highlightedEdgeIds: [],
      obstacleEdgeIds,
      activeLegEdgeId: null,
    }
  }

  const highlightedNodeIds: string[] = []
  const seenNodes = new Set<string>()
  const addNode = (id: string | undefined): void => {
    if (!id || seenNodes.has(id)) return
    seenNodes.add(id)
    highlightedNodeIds.push(id)
  }
  const highlightedEdgeIds: string[] = []
  const seenEdges = new Set<string>()
  const addEdge = (id: string): void => {
    if (seenEdges.has(id)) return
    seenEdges.add(id)
    highlightedEdgeIds.push(id)
  }

  addNode(result.from)
  for (const leg of result.legs ?? []) {
    addNode(leg.from)
    addNode(leg.to)
    addEdge(leg.edgeId)
  }
  addNode(result.target)
  addNode(result.destination)

  return {
    highlightedNodeIds,
    highlightedEdgeIds,
    obstacleEdgeIds,
    activeLegEdgeId: activeLegEdgeId ?? null,
  }
}

export function edgeScopeTarget(workspace: ModWorkspaceDto, edgeId: string): string | null {
  const compiledById = workspace.compiled.edges.find((edge) => edge.id === edgeId)
  if (compiledById) return compiledById.from
  const compiledByDeclaration = workspace.compiled.edges.find((edge) => edge.declarationId === edgeId)
  if (compiledByDeclaration) return compiledByDeclaration.from
  const declaration = workspace.edgeDeclarations.find((item) => item.id === edgeId)
  return declaration ? declaration.from : null
}
