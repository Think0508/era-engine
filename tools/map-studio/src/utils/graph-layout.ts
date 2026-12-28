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
const MAX_SEPARATION_PASSES = 30
const OVERLAP_TOLERANCE = 1e-9
const SPRING_REST = 0.3
const SPRING_STRENGTH = 0.04
const REPULSION_STRENGTH = 0.0008
const STEP_FACTOR = 0.4
const MAX_STEP = 0.02
const EPSILON = 1e-6
const LARGE_GRAPH_THRESHOLD = 90
const FALLBACK_SHRINK_FACTOR = 0.82
const MAX_FALLBACK_ATTEMPTS = 160
const MIN_FALLBACK_BOX_SIZE = 1e-5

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

interface GridMetrics {
  cols: number
  rows: number
  w: number
  h: number
  hGap: number
  vGap: number
}

function fitAxis(
  count: number,
  maxBox: number,
  preferredGap: number,
  span: number,
): { size: number; gap: number } {
  if (count <= 1) return { size: Math.min(maxBox, span), gap: preferredGap }
  let gap = preferredGap
  // Extremely dense grids need to compress the gap so every cell keeps a positive size.
  if (gap * (count - 1) > span * 0.5) gap = (span * 0.5) / (count - 1)
  const size = Math.min(maxBox, (span - gap * (count - 1)) / count)
  return { size, gap }
}

function gridMetrics(nodeCount: number): GridMetrics {
  // Column count favors readable card widths (7 columns for dense scopes); skipping the
  // expensive force settle for large N is handled separately via LARGE_GRAPH_THRESHOLD.
  const cols =
    nodeCount > 48
      ? 7
      : nodeCount > 20
        ? 5
        : Math.max(1, Math.ceil(Math.sqrt(nodeCount * 1.35)))
  const rows = Math.max(1, Math.ceil(nodeCount / cols))
  const xAxis = fitAxis(cols, MAX_BOX_W, GRID_H_GAP, MAX_X - MIN_X)
  const yAxis = fitAxis(rows, MAX_BOX_H, GRID_V_GAP, MAX_Y - MIN_Y)
  return {
    cols,
    rows,
    w: xAxis.size,
    h: yAxis.size,
    hGap: xAxis.gap,
    vGap: yAxis.gap,
  }
}

function boxesOverlap(a: LayoutBox, b: LayoutBox): boolean {
  const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return overlapX > OVERLAP_TOLERANCE && overlapY > OVERLAP_TOLERANCE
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

  const { cols, rows, w, h, hGap, vGap } = gridMetrics(nodes.length)
  // Spread grid cells across the full usable canvas and center each card in its cell
  // so small scopes do not collapse into a narrow horizontal band.
  const pitchX = (MAX_X - MIN_X) / cols
  const pitchY = (MAX_Y - MIN_Y) / rows
  const random = mulberry32(PRNG_SEED)
  // Large graphs skip the force settle and use a direct non-overlapping grid.
  const large = nodes.length > LARGE_GRAPH_THRESHOLD
  const jitterX = large ? 0 : Math.min(hGap, Math.max(0, pitchX - w)) * JITTER_FRACTION
  const jitterY = large ? 0 : Math.min(vGap, Math.max(0, pitchY - h)) * JITTER_FRACTION

  for (let index = 0; index < pending.length; index += 1) {
    const id = pending[index]!.id
    const col = index % cols
    const row = Math.floor(index / cols)
    const cellX = MIN_X + col * pitchX + (pitchX - w) / 2
    const cellY = MIN_Y + row * pitchY + (pitchY - h) / 2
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

const FALLBACK_CLEARANCE = 0.0005

function boxIsFree(candidate: LayoutBox, blockers: readonly LayoutBox[]): boolean {
  for (const blocker of blockers) {
    if (boxesOverlap(candidate, blocker)) return false
  }
  return true
}

/**
 * Attempts a bottom-left-stable shelf/candidate placement for all movable nodes at (w, h).
 * Any overlap-free placement can be slid left/down until it rests against a canvas wall or
 * another box's edge, so candidate coordinates derived from blocker edges are complete.
 * Does not mutate `boxes` unless every movable node is placed.
 */
function tryPlaceMovablesAtSize(
  movable: readonly GraphLayoutNode[],
  anchorBoxes: readonly LayoutBox[],
  w: number,
  h: number,
): Map<string, LayoutBox> | null {
  const placed: LayoutBox[] = []
  const result = new Map<string, LayoutBox>()
  const maxRight = MAX_X - w
  const maxBottom = MAX_Y - h
  if (maxRight < MIN_X || maxBottom < MIN_Y) return null

  for (const node of movable) {
    const blockers = placed.length === 0 ? anchorBoxes : [...anchorBoxes, ...placed]
    const xs = new Set<number>([MIN_X, maxRight])
    const ys = new Set<number>([MIN_Y, maxBottom])
    for (const b of blockers) {
      const candidatesX = [b.x + b.w + FALLBACK_CLEARANCE, b.x - w - FALLBACK_CLEARANCE]
      const candidatesY = [b.y + b.h + FALLBACK_CLEARANCE, b.y - h - FALLBACK_CLEARANCE]
      for (const x of candidatesX) if (x >= MIN_X && x <= maxRight) xs.add(x)
      for (const y of candidatesY) if (y >= MIN_Y && y <= maxBottom) ys.add(y)
    }
    const sortedXs = [...xs].sort((a, b) => a - b)
    const sortedYs = [...ys].sort((a, b) => a - b)
    let found: LayoutBox | null = null
    search: for (const y of sortedYs) {
      for (const x of sortedXs) {
        const candidate: LayoutBox = { x, y, w, h }
        if (boxIsFree(candidate, blockers)) {
          found = candidate
          break search
        }
      }
    }
    if (!found) return null
    placed.push(found)
    result.set(node.id, found)
  }
  return result
}

/**
 * Re-places unpinned nodes around fixed anchors when separation stalls.
 * Returns true only when every unpinned node was placed with zero overlap; never mutates
 * boxes on failure and warns loudly rather than failing silently.
 */
export function placeUnpinnedFallback(
  nodes: readonly GraphLayoutNode[],
  anchors: ReadonlyMap<string, LayoutBox>,
  boxes: Map<string, LayoutBox>,
): boolean {
  const movable = nodes
    .filter((node) => !anchors.has(node.id))
    .sort((a, b) => compareIds(a.id, b.id))
  if (movable.length === 0) return true
  const reference = boxes.get(movable[0]!.id)
  const anchorBoxes = nodes
    .filter((node) => anchors.has(node.id))
    .map((node) => boxes.get(node.id))
    .filter((box): box is LayoutBox => box !== undefined)
  let w = Math.max(MIN_FALLBACK_BOX_SIZE, reference?.w ?? 0.12)
  let h = Math.max(MIN_FALLBACK_BOX_SIZE, reference?.h ?? 0.06)

  for (let attempt = 0; attempt < MAX_FALLBACK_ATTEMPTS; attempt += 1) {
    const placement = tryPlaceMovablesAtSize(movable, anchorBoxes, w, h)
    if (placement) {
      for (const [id, box] of placement) boxes.set(id, box)
      return true
    }
    if (w <= MIN_FALLBACK_BOX_SIZE && h <= MIN_FALLBACK_BOX_SIZE) break
    w = Math.max(MIN_FALLBACK_BOX_SIZE, w * FALLBACK_SHRINK_FACTOR)
    h = Math.max(MIN_FALLBACK_BOX_SIZE, h * FALLBACK_SHRINK_FACTOR)
  }
  console.warn(
    '[map-studio] 无法在不重叠的前提下放置未固定节点：已保存锚点覆盖了全部可用画布区域，请移动或删除部分锚点。',
  )
  return false
}

function separateBoxes(
  nodes: readonly GraphLayoutNode[],
  anchors: ReadonlyMap<string, LayoutBox>,
  boxes: Map<string, LayoutBox>,
): void {
  let settled = false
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
        // Saved anchors never move. If two saved anchors overlap each other, that is
        // user-saved layout data and cannot be fixed without moving anchors; it is not
        // counted as a solver failure and is skipped here.
        if (!aMovable && !bMovable) continue
        const b = boxes.get(bNode.id)
        if (!b) continue
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        if (overlapX <= OVERLAP_TOLERANCE || overlapY <= OVERLAP_TOLERANCE) continue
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
    if (!overlapped) {
      settled = true
      break
    }
  }
  if (settled) return

  let hasUnpinnedOverlap = false
  for (let i = 0; i < nodes.length && !hasUnpinnedOverlap; i += 1) {
    const aNode = nodes[i]!
    const a = boxes.get(aNode.id)
    if (!a) continue
    for (let j = i + 1; j < nodes.length; j += 1) {
      const bNode = nodes[j]!
      if (anchors.has(aNode.id) && anchors.has(bNode.id)) continue
      const b = boxes.get(bNode.id)
      if (!b) continue
      if (boxesOverlap(a, b)) {
        hasUnpinnedOverlap = true
        break
      }
    }
  }
  if (!hasUnpinnedOverlap) return

  // Relaxation can stall when movable boxes are pushed against canvas clamp boundaries.
  // Re-place every unpinned node on collision-free candidate slots that avoid fixed anchors.
  placeUnpinnedFallback(nodes, anchors, boxes)
}

export function computeDeterministicLayout(input: GraphLayoutInput): Record<string, LayoutBox> {
  const sortedNodes = [...input.nodes]
    .sort((a, b) => compareIds(a.id, b.id))
    .filter((node, index, list) => index === 0 || list[index - 1]!.id !== node.id)
  const nodeIds = new Set(sortedNodes.map((node) => node.id))
  const anchors = savedAnchors(input.existing, nodeIds)
  const boxes = initialPositions(sortedNodes, anchors)
  if (sortedNodes.length <= LARGE_GRAPH_THRESHOLD) {
    settle(sortedNodes, input.edges, anchors, boxes, resolveIterations(input.iterations))
  }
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
