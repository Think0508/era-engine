import type { LayoutDto } from '../../shared/contracts'

export interface GraphLayoutNode {
  id: string
  kind: 'place' | 'region'
  parent: string | null
}

export interface GraphLayoutEdge {
  from: string
  to: string
}

export interface LayoutBox {
  x: number
  y: number
  w: number
  h: number
}

export interface GraphLayoutInput {
  nodes: readonly GraphLayoutNode[]
  edges: readonly GraphLayoutEdge[]
  existing?: readonly LayoutDto[]
  iterations?: number
}

const DEFAULT_ITERATIONS = 80
const MAX_ITERATIONS = 500
const PRNG_SEED = 0x9e3779b9
const DEFAULT_W = 0.18
const DEFAULT_H = 0.08
const MIN_COORD = 0.02
const MAX_COORD = 0.96
const SPRING_REST = 0.3
const SPRING_STRENGTH = 0.04
const REPULSION_STRENGTH = 0.0008
const STEP_FACTOR = 0.4
const MAX_STEP = 0.02
const JITTER_X = 0.05
const JITTER_Y = 0.04
const EPSILON = 1e-6

function compareIds(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

// mulberry32 with a fixed seed keeps every layout pass byte-identical.
function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  if (value < min) return min
  if (value > max) return max
  return value
}

function round6(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000
  return rounded === 0 ? 0 : rounded
}

function resolveIterations(iterations: number | undefined): number {
  if (iterations === undefined) return DEFAULT_ITERATIONS
  if (!Number.isFinite(iterations)) return DEFAULT_ITERATIONS
  return clamp(Math.trunc(iterations), 0, MAX_ITERATIONS)
}

function computeDepths(nodes: readonly GraphLayoutNode[]): Map<string, number> {
  const nodeById = new Map<string, GraphLayoutNode>()
  for (const node of nodes) nodeById.set(node.id, node)
  const depths = new Map<string, number>()

  const depthOf = (id: string): number => {
    const cached = depths.get(id)
    if (cached !== undefined) return cached
    const path: string[] = []
    const seen = new Set<string>()
    let current: string | null = id
    while (current !== null) {
      const known = depths.get(current)
      if (known !== undefined) {
        let depth = known
        for (let i = path.length - 1; i >= 0; i -= 1) {
          depth += 1
          depths.set(path[i]!, depth)
        }
        return depths.get(id) ?? 0
      }
      if (seen.has(current)) break
      seen.add(current)
      path.push(current)
      const node = nodeById.get(current)
      current = node?.parent ?? null
      if (current !== null && !nodeById.has(current)) break
    }
    let depth = 0
    for (let i = path.length - 1; i >= 0; i -= 1) {
      depths.set(path[i]!, depth)
      depth += 1
    }
    return depths.get(id) ?? 0
  }

  for (const node of nodes) void depthOf(node.id)
  return depths
}

function savedAnchors(
  existing: readonly LayoutDto[] | undefined,
  nodeIds: ReadonlySet<string>,
): Map<string, LayoutBox> {
  const anchors = new Map<string, LayoutBox>()
  const layouts = [...(existing ?? [])].sort((a, b) => compareIds(a.id, b.id))
  for (const layout of layouts) {
    for (const node of layout.nodes) {
      if (!nodeIds.has(node.place)) continue
      if (anchors.has(node.place)) continue
      anchors.set(node.place, {
        x: node.x,
        y: node.y,
        w: node.w,
        h: node.h,
      })
    }
  }
  return anchors
}

function initialPositions(
  nodes: readonly GraphLayoutNode[],
  anchors: ReadonlyMap<string, LayoutBox>,
): Map<string, LayoutBox> {
  const depths = computeDepths(nodes)
  const boxes = new Map<string, LayoutBox>()
  for (const [id, box] of anchors) boxes.set(id, { ...box })

  const pending = nodes.filter((node) => !anchors.has(node.id))
  if (pending.length === 0) return boxes

  const layers = new Map<number, string[]>()
  let minDepth = Number.POSITIVE_INFINITY
  let maxDepth = Number.NEGATIVE_INFINITY
  for (const node of pending) {
    const depth = depths.get(node.id) ?? 0
    minDepth = Math.min(minDepth, depth)
    maxDepth = Math.max(maxDepth, depth)
    const layer = layers.get(depth)
    if (layer) layer.push(node.id)
    else layers.set(depth, [node.id])
  }
  for (const layer of layers.values()) layer.sort(compareIds)

  const random = mulberry32(PRNG_SEED)
  const sortedDepths = [...layers.keys()].sort((a, b) => a - b)
  for (const depth of sortedDepths) {
    const ids = layers.get(depth)!
    const depthRatio = maxDepth === minDepth ? 0.5 : (depth - minDepth) / (maxDepth - minDepth)
    const baseX = 0.1 + 0.55 * depthRatio
    for (let index = 0; index < ids.length; index += 1) {
      const id = ids[index]!
      const indexRatio = ids.length === 1 ? 0.5 : index / (ids.length - 1)
      const baseY = 0.15 + 0.7 * indexRatio
      const jitterX = (random() - 0.5) * JITTER_X
      const jitterY = (random() - 0.5) * JITTER_Y
      const x = clamp(baseX + jitterX, MIN_COORD, MAX_COORD - DEFAULT_W)
      const y = clamp(baseY + jitterY, MIN_COORD, MAX_COORD - DEFAULT_H)
      boxes.set(id, { x, y, w: DEFAULT_W, h: DEFAULT_H })
    }
  }
  return boxes
}

function settle(
  nodes: readonly GraphLayoutNode[],
  edges: readonly GraphLayoutEdge[],
  anchors: ReadonlyMap<string, LayoutBox>,
  boxes: Map<string, LayoutBox>,
  iterations: number,
): void {
  const sortedEdges = [...edges].sort((a, b) => {
    const from = compareIds(a.from, b.from)
    return from !== 0 ? from : compareIds(a.to, b.to)
  })
  const sortedNodes = nodes.filter((node) => !anchors.has(node.id))
  if (sortedNodes.length === 0) return

  const forces = new Map<string, { fx: number; fy: number }>()
  for (const node of nodes) forces.set(node.id, { fx: 0, fy: 0 })

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    for (const force of forces.values()) {
      force.fx = 0
      force.fy = 0
    }

    for (const edge of sortedEdges) {
      const a = boxes.get(edge.from)
      const b = boxes.get(edge.to)
      if (!a || !b || edge.from === edge.to) continue
      const acx = a.x + a.w / 2
      const acy = a.y + a.h / 2
      const bcx = b.x + b.w / 2
      const bcy = b.y + b.h / 2
      let dx = bcx - acx
      let dy = bcy - acy
      let dist = Math.hypot(dx, dy)
      if (dist < EPSILON) {
        dx = edge.from < edge.to ? 1 : -1
        dy = 0
        dist = 0
      }
      const ux = dx / Math.max(dist, EPSILON)
      const uy = dy / Math.max(dist, EPSILON)
      const spring = (dist - SPRING_REST) * SPRING_STRENGTH
      const forceA = forces.get(edge.from)!
      const forceB = forces.get(edge.to)!
      forceA.fx += ux * spring
      forceA.fy += uy * spring
      forceB.fx -= ux * spring
      forceB.fy -= uy * spring
    }

    for (let i = 0; i < nodes.length; i += 1) {
      const aNode = nodes[i]!
      const a = boxes.get(aNode.id)
      if (!a) continue
      for (let j = i + 1; j < nodes.length; j += 1) {
        const bNode = nodes[j]!
        const b = boxes.get(bNode.id)
        if (!b) continue
        const acx = a.x + a.w / 2
        const acy = a.y + a.h / 2
        const bcx = b.x + b.w / 2
        const bcy = b.y + b.h / 2
        let dx = bcx - acx
        let dy = bcy - acy
        let dist = Math.hypot(dx, dy)
        if (dist < EPSILON) {
          dx = 1
          dy = 0
          dist = EPSILON
        }
        const ux = dx / dist
        const uy = dy / dist
        const dist2 = Math.max(dx * dx + dy * dy, 0.02)
        const repulsion = REPULSION_STRENGTH / dist2
        const forceA = forces.get(aNode.id)!
        const forceB = forces.get(bNode.id)!
        forceA.fx -= ux * repulsion
        forceA.fy -= uy * repulsion
        forceB.fx += ux * repulsion
        forceB.fy += uy * repulsion
      }
    }

    for (const node of sortedNodes) {
      const box = boxes.get(node.id)
      if (!box) continue
      const force = forces.get(node.id)!
      const stepX = clamp(force.fx * STEP_FACTOR, -MAX_STEP, MAX_STEP)
      const stepY = clamp(force.fy * STEP_FACTOR, -MAX_STEP, MAX_STEP)
      box.x = clamp(box.x + stepX, MIN_COORD, MAX_COORD - box.w)
      box.y = clamp(box.y + stepY, MIN_COORD, MAX_COORD - box.h)
    }
  }
}

export function computeDeterministicLayout(input: GraphLayoutInput): Record<string, LayoutBox> {
  const sortedNodes = [...input.nodes]
    .sort((a, b) => compareIds(a.id, b.id))
    .filter((node, index, list) => index === 0 || list[index - 1]!.id !== node.id)
  const nodeIds = new Set(sortedNodes.map((node) => node.id))
  const anchors = savedAnchors(input.existing, nodeIds)
  const boxes = initialPositions(sortedNodes, anchors)
  settle(sortedNodes, input.edges, anchors, boxes, resolveIterations(input.iterations))

  const result: Record<string, LayoutBox> = {}
  for (const node of sortedNodes) {
    const box = boxes.get(node.id)!
    result[node.id] = {
      x: round6(box.x),
      y: round6(box.y),
      w: round6(box.w),
      h: round6(box.h),
    }
  }
  return result
}

export function buildLayoutPatchNodes(
  boxes: Record<string, LayoutBox>,
): { place: string; x: number; y: number; w: number; h: number }[] {
  return Object.keys(boxes)
    .sort(compareIds)
    .map((place) => {
      const box = boxes[place]!
      return { place, x: box.x, y: box.y, w: box.w, h: box.h }
    })
}
