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
const MIN_X = 0.02
const MAX_X = 0.98
const MIN_Y = 0.03
const MAX_Y = 0.97
const GRID_H_GAP = 0.016
const GRID_V_GAP = 0.014
const MAX_BOX_W = 0.2
const MAX_BOX_H = 0.1
const JITTER_FRACTION = 0.15
const SEPARATION_GAP = 0.006
const MAX_SEPARATION_PASSES = 80
const SPRING_REST = 0.3
const SPRING_STRENGTH = 0.04
const REPULSION_STRENGTH = 0.0008
const STEP_FACTOR = 0.4
const MAX_STEP = 0.02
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

function gridMetrics(nodeCount: number): { cols: number; rows: number; w: number; h: number } {
  const cols = nodeCount > 48 ? 7 : nodeCount > 20 ? 5 : Math.max(1, Math.ceil(Math.sqrt(nodeCount * 1.35)))
  const rows = Math.max(1, Math.ceil(nodeCount / cols))
  const w = Math.min(
    MAX_BOX_W,
    (MAX_X - MIN_X - (cols - 1) * GRID_H_GAP) / cols,
  )
  const h = Math.min(
    MAX_BOX_H,
    (MAX_Y - MIN_Y - (rows - 1) * GRID_V_GAP) / rows,
  )
  return { cols, rows, w, h }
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
  const boxes = new Map<string, LayoutBox>()
  for (const [id, box] of anchors) boxes.set(id, { ...box })

  const pending = nodes.filter((node) => !anchors.has(node.id))
  if (pending.length === 0) return boxes

  const { cols, rows, w, h } = gridMetrics(nodes.length)
  const totalW = cols * w + (cols - 1) * GRID_H_GAP
  const totalH = rows * h + (rows - 1) * GRID_V_GAP
  const originX = MIN_X + Math.max(0, (MAX_X - MIN_X - totalW) / 2)
  const originY = MIN_Y + Math.max(0, (MAX_Y - MIN_Y - totalH) / 2)
  const random = mulberry32(PRNG_SEED)
  const jitterX = GRID_H_GAP * JITTER_FRACTION
  const jitterY = GRID_V_GAP * JITTER_FRACTION

  for (let index = 0; index < pending.length; index += 1) {
    const id = pending[index]!.id
    const col = index % cols
    const row = Math.floor(index / cols)
    const cellX = originX + col * (w + GRID_H_GAP)
    const cellY = originY + row * (h + GRID_V_GAP)
    const x = clamp(
      cellX + (random() * 2 - 1) * jitterX,
      MIN_X,
      MAX_X - w,
    )
    const y = clamp(
      cellY + (random() * 2 - 1) * jitterY,
      MIN_Y,
      MAX_Y - h,
    )
    boxes.set(id, { x, y, w, h })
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
  if (iterations <= 0) return
  const sortedEdges = [...edges].sort((a, b) => {
    const from = compareIds(a.from, b.from)
    return from !== 0 ? from : compareIds(a.to, b.to)
  })
  const sortedNodes = nodes.filter((node) => !anchors.has(node.id))
  if (sortedNodes.length === 0) return

  const maxShift = Math.min(GRID_H_GAP, GRID_V_GAP) * 0.25
  const origins = new Map<string, { x: number; y: number }>()
  for (const node of sortedNodes) {
    const box = boxes.get(node.id)
    if (box) origins.set(node.id, { x: box.x, y: box.y })
  }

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
        dist = 1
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
      const origin = origins.get(node.id)!
      const force = forces.get(node.id)!
      const stepX = clamp(force.fx * STEP_FACTOR, -MAX_STEP, MAX_STEP)
      const stepY = clamp(force.fy * STEP_FACTOR, -MAX_STEP, MAX_STEP)
      const boundedX = clamp(box.x + stepX, origin.x - maxShift, origin.x + maxShift)
      const boundedY = clamp(box.y + stepY, origin.y - maxShift, origin.y + maxShift)
      box.x = clamp(boundedX, MIN_X, MAX_X - box.w)
      box.y = clamp(boundedY, MIN_Y, MAX_Y - box.h)
    }
  }
}

function separateBoxes(
  nodes: readonly GraphLayoutNode[],
  anchors: ReadonlyMap<string, LayoutBox>,
  boxes: Map<string, LayoutBox>,
): void {
  for (let pass = 0; pass < MAX_SEPARATION_PASSES; pass += 1) {
    let overlapped = false
    for (let i = 0; i < nodes.length; i += 1) {
      const aNode = nodes[i]!
      const a = boxes.get(aNode.id)
      if (!a) continue
      const aMovable = !anchors.has(aNode.id)
      for (let j = i + 1; j < nodes.length; j += 1) {
        const bNode = nodes[j]!
        const bMovable = !anchors.has(bNode.id)
        if (!aMovable && !bMovable) continue
        const b = boxes.get(bNode.id)
        if (!b) continue
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        if (overlapX <= 0 || overlapY <= 0) continue
        overlapped = true
        if (overlapX <= overlapY) {
          const push = overlapX + SEPARATION_GAP
          const aCenter = a.x + a.w / 2
          const bCenter = b.x + b.w / 2
          let direction = aCenter - bCenter
          if (Math.abs(direction) < EPSILON) {
            direction = compareIds(aNode.id, bNode.id) < 0 ? -1 : 1
          }
          const sign = direction >= 0 ? 1 : -1
          if (aMovable && bMovable) {
            a.x = clamp(a.x + (sign * push) / 2, MIN_X, MAX_X - a.w)
            b.x = clamp(b.x - (sign * push) / 2, MIN_X, MAX_X - b.w)
          } else if (aMovable) {
            a.x = clamp(a.x + sign * push, MIN_X, MAX_X - a.w)
          } else {
            b.x = clamp(b.x - sign * push, MIN_X, MAX_X - b.w)
          }
        } else {
          const push = overlapY + SEPARATION_GAP
          const aCenter = a.y + a.h / 2
          const bCenter = b.y + b.h / 2
          let direction = aCenter - bCenter
          if (Math.abs(direction) < EPSILON) {
            direction = compareIds(aNode.id, bNode.id) < 0 ? -1 : 1
          }
          const sign = direction >= 0 ? 1 : -1
          if (aMovable && bMovable) {
            a.y = clamp(a.y + (sign * push) / 2, MIN_Y, MAX_Y - a.h)
            b.y = clamp(b.y - (sign * push) / 2, MIN_Y, MAX_Y - b.h)
          } else if (aMovable) {
            a.y = clamp(a.y + sign * push, MIN_Y, MAX_Y - a.h)
          } else {
            b.y = clamp(b.y - sign * push, MIN_Y, MAX_Y - b.h)
          }
        }
      }
    }
    if (!overlapped) break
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
  separateBoxes(sortedNodes, anchors, boxes)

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
