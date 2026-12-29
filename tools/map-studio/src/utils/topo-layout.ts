import {
  placeUnpinnedFallback,
  type GraphLayoutNode,
  type LayoutBox,
} from './graph-layout'

export type SubgraphLayoutMode = 'network' | 'radial'

export interface TopoLayoutNode {
  id: string
  kind: 'place' | 'region'
  parent: string | null
  isExternal: boolean
  isEntry: boolean
}

export interface TopoLayoutEdge {
  from: string
  to: string
}

export interface TopoLayoutInput {
  nodes: readonly TopoLayoutNode[]
  edges: readonly TopoLayoutEdge[]
  /** Fixed anchor boxes (normalized): position and size are never modified. */
  anchors?: Readonly<Record<string, LayoutBox>>
  mode: SubgraphLayoutMode
  preferredCenterId?: string | null
  iterations?: number
}

interface Point {
  x: number
  y: number
}

interface WBox {
  cx: number
  cy: number
  w: number
  h: number
}

const ASPECT = 1000 / 620
const MIN_X = 0.02
const MAX_X = 0.98
const MIN_Y = 0.03
const MAX_Y = 0.97
const PRNG_SEED = 0x7f4a7c15
const DEFAULT_ITERATIONS = 320
const TAU = Math.PI * 2

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function round6(value: number): number {
  const r = Math.round(value * 1e6) / 1e6
  return r === 0 ? 0 : r
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  if (value < min) return min
  if (value > max) return max
  return value
}

// mulberry32 deterministic PRNG (independent of input array order because node order is sorted first)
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

function hashSign(a: string, b: string): number {
  let h = 2166136261 >>> 0
  const s = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h & 1) === 0 ? -1 : 1
}

function cardSizeForCount(n: number): { normW: number; normH: number } {
  if (n <= 12) return { normW: 0.19, normH: 0.1 }
  if (n <= 30) return { normW: 0.165, normH: 0.088 }
  if (n <= 60) return { normW: 0.145, normH: 0.08 }
  return { normW: 0.12, normH: 0.072 }
}

interface Topology {
  ids: string[]
  nodeById: Map<string, TopoLayoutNode>
  neighbors: Map<string, string[]>
  degree: Map<string, number>
  internalIds: string[]
  externalIds: string[]
  rootId: string | null
  layerOf: Map<string, number>
  bfsParent: Map<string, string | null>
  childrenBfs: Map<string, string[]>
  idealAngle: Map<string, number>
  internalNeighborsOfExternal: Map<string, string[]>
  uniqueUndirectedEdges: { from: string; to: string }[]
}

function buildTopology(input: TopoLayoutInput): Topology {
  const sortedInputNodes = [...input.nodes].sort((a, b) => compareIds(a.id, b.id))
  const nodes: TopoLayoutNode[] = []
  for (const n of sortedInputNodes) {
    if (nodes.length === 0 || nodes[nodes.length - 1]!.id !== n.id) nodes.push(n)
  }
  const ids = nodes.map((n) => n.id)
  const idSet = new Set(ids)
  const nodeById = new Map(nodes.map((n) => [n.id, n]))

  const adjSet = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]))
  const edgePairSet = new Set<string>()
  const uniqueUndirectedEdges: { from: string; to: string }[] = []
  const sortedEdges = [...input.edges].sort((a, b) => compareIds(a.from, b.from) || compareIds(a.to, b.to))
  for (const e of sortedEdges) {
    if (e.from === e.to || !idSet.has(e.from) || !idSet.has(e.to)) continue
    adjSet.get(e.from)!.add(e.to)
    adjSet.get(e.to)!.add(e.from)
    const lo = compareIds(e.from, e.to) <= 0 ? e.from : e.to
    const hi = lo === e.from ? e.to : e.from
    const key = `${lo}\u0000${hi}`
    if (!edgePairSet.has(key)) {
      edgePairSet.add(key)
      uniqueUndirectedEdges.push({ from: lo, to: hi })
    }
  }
  uniqueUndirectedEdges.sort((a, b) => compareIds(a.from, b.from) || compareIds(a.to, b.to))

  const neighbors = new Map<string, string[]>()
  const degree = new Map<string, number>()
  for (const id of ids) {
    const list = [...adjSet.get(id)!].sort(compareIds)
    neighbors.set(id, list)
    degree.set(id, list.length)
  }

  const internalIds = ids.filter((id) => !nodeById.get(id)!.isExternal)
  const externalIds = ids.filter((id) => nodeById.get(id)!.isExternal)
  const internalSet = new Set(internalIds)

  const pickHighestDegree = (pool: readonly string[]): string | null => {
    if (pool.length === 0) return null
    let best = pool[0]!
    for (const id of pool) {
      if (degree.get(id)! > degree.get(best)! || (degree.get(id) === degree.get(best) && compareIds(id, best) < 0)) {
        best = id
      }
    }
    return best
  }

  let rootId: string | null = null
  if (input.preferredCenterId && idSet.has(input.preferredCenterId) && internalSet.has(input.preferredCenterId)) {
    rootId = input.preferredCenterId
  } else {
    const entryPool = internalIds.filter((id) => nodeById.get(id)!.isEntry)
    rootId = pickHighestDegree(entryPool) ?? pickHighestDegree(internalIds) ?? ids[0] ?? null
  }

  const layerOf = new Map<string, number>()
  const bfsParent = new Map<string, string | null>()
  if (rootId !== null) {
    layerOf.set(rootId, 0)
    bfsParent.set(rootId, null)
    let frontier: string[] = [rootId]
    let layer = 0
    while (frontier.length > 0) {
      frontier.sort(compareIds)
      const next: string[] = []
      for (const u of frontier) {
        for (const v of neighbors.get(u)!) {
          if (!internalSet.has(v) || layerOf.has(v)) continue
          layerOf.set(v, layer + 1)
          bfsParent.set(v, u)
          next.push(v)
        }
      }
      frontier = next
      layer += 1
    }
  }
  let maxLayer = 0
  for (const l of layerOf.values()) if (l > maxLayer) maxLayer = l
  // Unreached internal components (islands or disconnected clusters) go to a deeper outer layer
  for (const id of internalIds) {
    if (!layerOf.has(id)) {
      layerOf.set(id, maxLayer + 1)
      bfsParent.set(id, null)
    }
  }

  const childrenBfs = new Map<string, string[]>()
  for (const u of internalIds) {
    const p = bfsParent.get(u)
    if (p !== null && p !== undefined) {
      const list = childrenBfs.get(p)
      if (list) list.push(u)
      else childrenBfs.set(p, [u])
    }
  }
  for (const list of childrenBfs.values()) list.sort(compareIds)

  // Tidy radial tree angles: leaves placed in DFS order along a continuous (non-wrapped) angle span
  // [-pi/2, 3pi/2), internal nodes take the mean angle of their children bottom-up. This preserves
  // parent-child sectors across rings without wrap-around averaging artifacts.
  const allLeaves: string[] = []
  const collectLeaves = (u: string): void => {
    const children = childrenBfs.get(u) ?? []
    if (children.length === 0) {
      allLeaves.push(u)
      return
    }
    for (const c of children) collectLeaves(c)
  }
  if (rootId !== null) collectLeaves(rootId)
  const orphanRoots = internalIds.filter((id) => bfsParent.get(id) === null && id !== rootId).sort(compareIds)
  for (const o of orphanRoots) collectLeaves(o)

  const idealAngle = new Map<string, number>()
  const angleStart = -Math.PI / 2
  allLeaves.forEach((leaf, i) => {
    idealAngle.set(leaf, angleStart + (allLeaves.length <= 1 ? 0.5 : i / allLeaves.length) * TAU)
  })
  const maxInternalLayer = Math.max(0, ...internalIds.map((id) => layerOf.get(id) ?? 0))
  for (let l = maxInternalLayer; l >= 0; l -= 1) {
    for (const u of internalIds) {
      if ((layerOf.get(u) ?? 0) !== l || allLeaves.includes(u)) continue
      const children = childrenBfs.get(u) ?? []
      if (children.length === 0) continue
      const mean = children.reduce((s, c) => s + (idealAngle.get(c) ?? angleStart), 0) / children.length
      idealAngle.set(u, mean)
    }
  }
  if (rootId !== null && !idealAngle.has(rootId)) {
    idealAngle.set(rootId, angleStart + Math.PI)
  }

  const internalNeighborsOfExternal = new Map<string, string[]>()
  for (const id of externalIds) {
    internalNeighborsOfExternal.set(
      id,
      neighbors.get(id)!.filter((nId) => internalSet.has(nId)),
    )
  }

  return {
    ids,
    nodeById,
    neighbors,
    degree,
    internalIds,
    externalIds,
    rootId,
    layerOf,
    bfsParent,
    childrenBfs,
    idealAngle,
    internalNeighborsOfExternal,
    uniqueUndirectedEdges,
  }
}

function normAnchorToWBox(box: LayoutBox): WBox {
  return {
    cx: (box.x + box.w / 2) * ASPECT,
    cy: box.y + box.h / 2,
    w: box.w * ASPECT,
    h: box.h,
  }
}

function wBoxToNorm(wb: WBox): LayoutBox {
  const w = wb.w / ASPECT
  return {
    x: round6(wb.cx / ASPECT - w / 2),
    y: round6(wb.cy - wb.h / 2),
    w: round6(w),
    h: round6(wb.h),
  }
}

function clampCenterToBounds(cx: number, cy: number, w: number, h: number): Point {
  return {
    x: clamp(cx, MIN_X * ASPECT + w / 2, MAX_X * ASPECT - w / 2),
    y: clamp(cy, MIN_Y + h / 2, MAX_Y - h / 2),
  }
}

function collectFixed(
  input: TopoLayoutInput,
  topology: Topology,
): { anchorBoxes: Map<string, WBox>; anchorNorm: Map<string, LayoutBox>; sizes: Map<string, { w: number; h: number }> } {
  const { normW, normH } = cardSizeForCount(topology.ids.length)
  const anchorBoxes = new Map<string, WBox>()
  const anchorNorm = new Map<string, LayoutBox>()
  const sizes = new Map<string, { w: number; h: number }>()
  for (const id of topology.ids) {
    const a = input.anchors?.[id]
    if (a && Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.w) && Number.isFinite(a.h)) {
      anchorBoxes.set(id, normAnchorToWBox(a))
      anchorNorm.set(id, { x: a.x, y: a.y, w: a.w, h: a.h })
      sizes.set(id, { w: a.w * ASPECT, h: a.h })
    } else {
      sizes.set(id, { w: normW * ASPECT, h: normH })
    }
  }
  return { anchorBoxes, anchorNorm, sizes }
}

function networkPositions(
  input: TopoLayoutInput,
  topology: Topology,
  anchorBoxes: ReadonlyMap<string, WBox>,
  sizes: ReadonlyMap<string, { w: number; h: number }>,
  extraPinnedIds: ReadonlySet<string> = new Set(),
  ringTargets?: ReadonlyMap<string, number>,
): Map<string, WBox> {
  const pos = new Map<string, Point>()
  const rootAnchor = topology.rootId ? anchorBoxes.get(topology.rootId) : undefined
  const refCenter: Point = rootAnchor
    ? { x: rootAnchor.cx, y: rootAnchor.cy }
    : { x: (ASPECT * (MIN_X + MAX_X)) / 2, y: (MIN_Y + MAX_Y) / 2 }
  const random = mulberry32(PRNG_SEED)

  // Initial internal positions: tidy fan layout using leaf-derived parent-mean angles
  for (const id of topology.internalIds) {
    const anc = anchorBoxes.get(id)
    if (anc) {
      pos.set(id, { x: anc.cx, y: anc.cy })
      continue
    }
    const layer = topology.layerOf.get(id) ?? 1
    const deg = topology.degree.get(id) ?? 0
    if (deg === 0) {
      // Isolated internal nodes spread along outer arc
      const idx = topology.internalIds.filter((nId) => (topology.degree.get(nId) ?? 0) === 0).indexOf(id)
      const count = topology.internalIds.filter((nId) => (topology.degree.get(nId) ?? 0) === 0).length
      const a = (idx / Math.max(1, count)) * TAU - Math.PI / 2
      pos.set(id, {
        x: refCenter.x + Math.cos(a) * 0.38,
        y: refCenter.y + Math.sin(a) * 0.34,
      })
      continue
    }
    const angle = (topology.idealAngle.get(id) ?? 0) + (ringTargets ? 0 : (random() - 0.5) * 0.08)
    const targetR = ringTargets?.get(id)
    const r = targetR !== undefined ? targetR : layer === 0 ? 0.01 : Math.min(0.44, 0.085 * layer)
    const rxFactor = ringTargets ? 1.0 : 1.5
    pos.set(id, {
      x: refCenter.x + Math.cos(angle) * r * rxFactor,
      y: refCenter.y + Math.sin(angle) * r,
    })
  }

  // Initial external positions on outer ring toward internal neighbors
  for (const id of topology.externalIds) {
    const anc = anchorBoxes.get(id)
    if (anc) {
      pos.set(id, { x: anc.cx, y: anc.cy })
      continue
    }
    const nIds = topology.internalNeighborsOfExternal.get(id) ?? []
    let sx = 0
    let sy = 0
    for (const nId of nIds) {
      const p = pos.get(nId)
      if (p) {
        sx += p.x - refCenter.x
        sy += p.y - refCenter.y
      }
    }
    const angle = Math.hypot(sx, sy) > 1e-6 ? Math.atan2(sy, sx) : random() * TAU
    pos.set(id, {
      x: refCenter.x + Math.cos(angle) * 0.36,
      y: refCenter.y + Math.sin(angle) * 0.36,
    })
  }

  relaxNetwork(input, topology, pos, sizes, anchorBoxes, refCenter, extraPinnedIds, ringTargets)

  const result = new Map<string, WBox>()
  for (const id of topology.ids) {
    const anc = anchorBoxes.get(id)
    const p = pos.get(id)!
    const s = sizes.get(id)!
    if (anc) result.set(id, { ...anc })
    else result.set(id, { cx: p.x, cy: p.y, w: s.w, h: s.h })
  }
  return result
}

function relaxNetwork(
  input: TopoLayoutInput,
  topology: Topology,
  pos: Map<string, Point>,
  sizes: ReadonlyMap<string, { w: number; h: number }>,
  anchorBoxes: ReadonlyMap<string, WBox>,
  refCenter: Point,
  extraPinnedIds: ReadonlySet<string>,
  ringTargets?: ReadonlyMap<string, number>,
): void {
  const isAnchored = (id: string): boolean => anchorBoxes.has(id) || extraPinnedIds.has(id)
  const iterations = Math.max(
    0,
    Math.min(1500, Math.floor(input.iterations ?? DEFAULT_ITERATIONS)),
  )
  if (iterations === 0) return

  // Sibling groups by non-null parent among internal nodes (for gentle cohesion)
  const parentGroups = new Map<string, string[]>()
  for (const id of topology.internalIds) {
    const p = topology.nodeById.get(id)!.parent
    if (p !== null) {
      const list = parentGroups.get(p)
      if (list) list.push(id)
      else parentGroups.set(p, [id])
    }
  }
  const siblingGroups = [...parentGroups.values()].filter((g) => g.length >= 2)

  const edges = topology.uniqueUndirectedEdges

  for (let t = 0; t < iterations; t += 1) {
    const progress = iterations <= 1 ? 1 : t / (iterations - 1)
    const maxStep = 0.055 * (1 - progress) + 0.0035 * progress
    const padX = 0.03 * (1 - progress) + 0.008 * progress
    const padY = 0.024 * (1 - progress) + 0.006 * progress
    const delta = new Map<string, Point>(topology.ids.map((id) => [id, { x: 0, y: 0 }]))

    // 1. Anisotropic spring forces on edges
    for (const e of edges) {
      const a = pos.get(e.from)!
      const b = pos.get(e.to)!
      const sa = sizes.get(e.from)!
      const sb = sizes.get(e.to)!
      const dx = b.x - a.x
      const dy = b.y - a.y
      const rawDist = Math.hypot(dx, dy)
      const dEff = Math.hypot(dx, dy * 2.0)
      const l0 = Math.max(0.24, (sa.w + sb.w) * 0.45 + 0.035)
      let ux: number
      let uy: number
      if (rawDist < 1e-6) {
        const sign = hashSign(e.from, e.to)
        ux = sign
        uy = 0
      } else {
        ux = dx / rawDist
        uy = dy / rawDist
      }
      // Spring rest length sits slightly below touching distance so edges settle close without overlap
      const move = clamp((dEff - l0) * 0.25, -0.035, 0.04)
      const aMovable = !isAnchored(e.from)
      const bMovable = !isAnchored(e.to)
      if (aMovable && bMovable) {
        const da = delta.get(e.from)!
        const db = delta.get(e.to)!
        da.x += (ux * move) / 2
        da.y += (uy * move) / 2
        db.x -= (ux * move) / 2
        db.y -= (uy * move) / 2
      } else if (aMovable) {
        const da = delta.get(e.from)!
        da.x += ux * move
        da.y += uy * move
      } else if (bMovable) {
        const db = delta.get(e.to)!
        db.x -= ux * move
        db.y -= uy * move
      }
    }

    // 2. Pairwise AABB repulsion along the center-to-center ray (prevents single-axis vertical-column lockup)
    const n = topology.ids.length
    for (let i = 0; i < n; i += 1) {
      const idA = topology.ids[i]!
      const a = pos.get(idA)!
      const sa = sizes.get(idA)!
      const aMovable = !isAnchored(idA)
      for (let j = i + 1; j < n; j += 1) {
        const idB = topology.ids[j]!
        const bMovable = !isAnchored(idB)
        if (!aMovable && !bMovable) continue
        const b = pos.get(idB)!
        const sb = sizes.get(idB)!
        const dx = b.x - a.x
        const dy = b.y - a.y
        // Long-range Coulomb repulsion (Fruchterman-Reingold style) so non-adjacent nodes always push apart
        const distLR = Math.hypot(dx, dy)
        if (distLR > 1e-6 && (aMovable || bMovable)) {
          const mag = Math.min(0.006, 0.0012 / Math.max(distLR, 0.1))
          const mxL = (dx / distLR) * mag
          const myL = (dy / distLR) * mag
          if (aMovable && bMovable) {
            delta.get(idA)!.x -= mxL / 2
            delta.get(idA)!.y -= myL / 2
            delta.get(idB)!.x += mxL / 2
            delta.get(idB)!.y += myL / 2
          } else if (aMovable) {
            delta.get(idA)!.x -= mxL
            delta.get(idA)!.y -= myL
          } else {
            delta.get(idB)!.x += mxL
            delta.get(idB)!.y += myL
          }
        }

        const ox = (sa.w + sb.w) / 2 + padX - Math.abs(dx)
        const oy = (sa.h + sb.h) / 2 + padY - Math.abs(dy)
        if (ox <= 0 || oy <= 0) continue
        let ux: number
        let uy: number
        if (Math.abs(dx) < 0.12 * Math.abs(dy)) {
          // Near-vertical alignment: add deterministic sideways angle to break vertical column symmetry
          const side = dx === 0 ? hashSign(idA, idB) : Math.sign(dx)
          const len = Math.hypot(0.45 * side, dy)
          ux = (0.45 * side) / len
          uy = dy / len
        } else if (Math.abs(dx) + Math.abs(dy) < 1e-6) {
          const angle = (hashSign(idA, idB) > 0 ? 0.8 : -0.8) + i * 0.7 + j * 1.3
          ux = Math.cos(angle)
          uy = Math.sin(angle)
        } else {
          const len = Math.hypot(dx, dy)
          ux = dx / len
          uy = dy / len
        }
        const tX = Math.abs(ux) > 1e-6 ? ox / Math.abs(ux) : Infinity
        const tY = Math.abs(uy) > 1e-6 ? oy / Math.abs(uy) : Infinity
        const t = Math.min(tX, tY)
        const step = clamp(t * 0.6, 0, 0.045)
        const mx = ux * step
        const my = uy * step
        if (aMovable && bMovable) {
          const da = delta.get(idA)!
          const db = delta.get(idB)!
          da.x -= mx / 2
          da.y -= my / 2
          db.x += mx / 2
          db.y += my / 2
        } else if (aMovable) {
          const da = delta.get(idA)!
          da.x -= mx
          da.y -= my
        } else {
          const db = delta.get(idB)!
          db.x += mx
          db.y += my
        }
      }
    }

    // Centroid of internal nodes for radial references
    let icx = refCenter.x
    let icy = refCenter.y
    if (topology.internalIds.length > 0) {
      let sx = 0
      let sy = 0
      for (const id of topology.internalIds) {
        const p = pos.get(id)!
        sx += p.x
        sy += p.y
      }
      icx = sx / topology.internalIds.length
      icy = sy / topology.internalIds.length
    }

    // 3. Sibling cohesion, weak centering, and external outer-ring polar constraint
    for (const group of siblingGroups) {
      let gx = 0
      let gy = 0
      for (const id of group) {
        const p = pos.get(id)!
        gx += p.x
        gy += p.y
      }
      gx /= group.length
      gy /= group.length
      for (const id of group) {
        if (isAnchored(id)) continue
        const p = pos.get(id)!
        const d = delta.get(id)!
        d.x += (gx - p.x) * 0.012
        d.y += (gy - p.y) * 0.012
      }
    }

    for (const id of topology.internalIds) {
      if (isAnchored(id)) continue
      const p = pos.get(id)!
      const d = delta.get(id)!
      if ((topology.degree.get(id) ?? 0) > 0) {
        d.x += (icx - p.x) * 0.014
        d.y += (icy - p.y) * 0.014
      } else {
        const vx = p.x - icx
        const vy = p.y - icy
        const len = Math.hypot(vx, vy)
        if (len > 1e-6) {
          d.x += (vx / len) * 0.012
          d.y += (vy / len) * 0.012
        }
      }
    }

    for (const id of topology.externalIds) {
      if (isAnchored(id)) continue
      const p = pos.get(id)!
      const nIds = topology.internalNeighborsOfExternal.get(id) ?? []
      // Target sits just outside the centroid of this external node's internal neighbors,
      // pointing outward from the internal core -> external nodes stay on the outside facing their neighbors.
      let ncx = icx
      let ncy = icy
      if (nIds.length > 0) {
        ncx = 0
        ncy = 0
        for (const nId of nIds) {
          const np = pos.get(nId)!
          ncx += np.x
          ncy += np.y
        }
        ncx /= nIds.length
        ncy /= nIds.length
      }
      const extTargetR = ringTargets?.get(id)
      if (extTargetR !== undefined) {
        // Radial mode: pull external nodes onto the dedicated outer ring around refCenter
        const vx = ncx - refCenter.x
        const vy = ncy - refCenter.y
        const len = Math.hypot(vx, vy)
        const ux = len > 1e-4 ? vx / len : Math.cos(hashSign(id, 'e') * 0.7)
        const uy = len > 1e-4 ? vy / len : Math.sin(hashSign(id, 'e') * 0.7)
        const tx = refCenter.x + ux * extTargetR
        const ty = refCenter.y + uy * extTargetR
        const d = delta.get(id)!
        d.x += (tx - p.x) * 0.15
        d.y += (ty - p.y) * 0.15
        continue
      }
      let vx = ncx - icx
      let vy = ncy - icy
      let len = Math.hypot(vx, vy)
      if (len < 1e-4) {
        vx = p.x - icx
        vy = p.y - icy
        len = Math.hypot(vx, vy)
      }
      if (len < 1e-4) {
        vx = 1
        vy = 0
        len = 1
      }
      const ux = vx / len
      const uy = vy / len
      const s = sizes.get(id)!
      const standOff = s.w * 0.45 + 0.08
      const tx = ncx + ux * standOff
      const ty = ncy + uy * standOff
      const d = delta.get(id)!
      d.x += (tx - p.x) * 0.12
      d.y += (ty - p.y) * 0.12
    }

    // 4. Optional radial ring targets (used by radial mode to pull layers onto concentric orbits elastically)
    if (ringTargets) {
      for (const [id, targetR] of ringTargets) {
        if (isAnchored(id)) continue
        const p = pos.get(id)!
        const rx = p.x - refCenter.x
        const ry = p.y - refCenter.y
        const rCur = Math.hypot(rx, ry)
        const ux = rCur > 1e-6 ? rx / rCur : 1
        const uy = rCur > 1e-6 ? ry / rCur : 0
        const pull = clamp((targetR - rCur) * 0.12, -0.035, 0.035)
        const d = delta.get(id)!
        d.x += ux * pull
        d.y += uy * pull
      }
    }

    // Apply capped steps and keep movable boxes inside safe canvas bounds
    for (const id of topology.ids) {
      if (isAnchored(id)) continue
      const p = pos.get(id)!
      const d = delta.get(id)!
      const mag = Math.hypot(d.x, d.y)
      const scale = mag > maxStep && mag > 0 ? maxStep / mag : 1
      const s = sizes.get(id)!
      const next = clampCenterToBounds(p.x + d.x * scale, p.y + d.y * scale, s.w, s.h)
      p.x = next.x
      p.y = next.y
    }
  }
}

function radialPositions(
  input: TopoLayoutInput,
  topology: Topology,
  anchorBoxes: ReadonlyMap<string, WBox>,
  sizes: ReadonlyMap<string, { w: number; h: number }>,
  centerFixedIds: Set<string>,
): Map<string, WBox> {
  const center: Point = { x: (ASPECT * (MIN_X + MAX_X)) / 2, y: (MIN_Y + MAX_Y) / 2 }
  // Pin unpinned root at circle center so it never drifts during relaxation or separation
  if (topology.rootId !== null && !anchorBoxes.has(topology.rootId)) {
    centerFixedIds.add(topology.rootId)
  }

  // Target ring radius per layer: monotonically increasing, capped inside canvas vertical half-span
  const maxLayer = Math.max(1, ...topology.internalIds.map((id) => topology.layerOf.get(id) ?? 1))
  const hasExt = topology.externalIds.length > 0
  const ringCap = hasExt ? 0.28 : 0.38
  const ringGap = Math.min(0.17, (ringCap - 0.16) / Math.max(1, Math.min(maxLayer, 4) - 0.2))
  const ringTargets = new Map<string, number>()
  for (const id of topology.internalIds) {
    const layer = topology.layerOf.get(id) ?? 1
    ringTargets.set(id, layer === 0 ? 0 : Math.min(ringCap, 0.16 + (layer - 1) * ringGap))
  }
  const outerTargetR = Math.min(0.39, ringCap + 0.1)
  for (const id of topology.externalIds) {
    ringTargets.set(id, outerTargetR)
  }

  const posBoxes = networkPositions(input, topology, anchorBoxes, sizes, centerFixedIds, ringTargets)

  // Override the unpinned root position exactly at center
  if (topology.rootId !== null && centerFixedIds.has(topology.rootId)) {
    const s = sizes.get(topology.rootId)!
    posBoxes.set(topology.rootId, { cx: center.x, cy: center.y, w: s.w, h: s.h })
  }
  return posBoxes
}

function hasAnyOverlapOrOutOfBounds(boxes: Map<string, WBox>, anchorBoxes: ReadonlyMap<string, WBox>): boolean {
  for (const [id, b] of boxes) {
    if (anchorBoxes.has(id)) continue
    const minX = MIN_X * ASPECT
    const maxX = MAX_X * ASPECT
    if (b.cx - b.w / 2 < minX - 1e-6 || b.cx + b.w / 2 > maxX + 1e-6) return true
    if (b.cy - b.h / 2 < MIN_Y - 1e-6 || b.cy + b.h / 2 > MAX_Y + 1e-6) return true
  }
  const ids = [...boxes.keys()]
  for (let i = 0; i < ids.length; i += 1) {
    const idA = ids[i]!
    const a = boxes.get(idA)!
    const aAnchored = anchorBoxes.has(idA)
    for (let j = i + 1; j < ids.length; j += 1) {
      const idB = ids[j]!
      if (aAnchored && anchorBoxes.has(idB)) continue
      const b = boxes.get(idB)!
      const ox = (a.w + b.w) / 2 - Math.abs(a.cx - b.cx)
      const oy = (a.h + b.h) / 2 - Math.abs(a.cy - b.cy)
      if (ox > 1e-7 && oy > 1e-7) return true
    }
  }
  return false
}

function finalizeLayout(
  topology: Topology,
  boxes: Map<string, WBox>,
  anchorBoxes: ReadonlyMap<string, WBox>,
  anchorNorm: ReadonlyMap<string, LayoutBox>,
  centerFixedIds: ReadonlySet<string>,
): Record<string, LayoutBox> {
  const fixedForSep = new Set<string>([...anchorBoxes.keys(), ...centerFixedIds])
  // Clamp movable centers inside safe bounds before separation
  for (const [id, b] of boxes) {
    if (fixedForSep.has(id)) continue
    const p = clampCenterToBounds(b.cx, b.cy, b.w, b.h)
    b.cx = p.x
    b.cy = p.y
  }

  const ids = topology.ids
  let stagnantPasses = 0
  let lastBadCount = Infinity
  for (let pass = 0; pass < 120; pass += 1) {
    const gapX = pass < 35 ? 0.018 : pass < 65 ? 0.01 : 0.0006
    const gapY = pass < 35 ? 0.013 : pass < 65 ? 0.008 : 0.0006
    for (let i = 0; i < ids.length; i += 1) {
      const idA = ids[i]!
      const aMovable = !fixedForSep.has(idA)
      const a = boxes.get(idA)!
      for (let j = i + 1; j < ids.length; j += 1) {
        const idB = ids[j]!
        const bMovable = !fixedForSep.has(idB)
        if (!aMovable && !bMovable) continue
        const b = boxes.get(idB)!
        const dx = b.cx - a.cx
        const dy = b.cy - a.cy
        const ox = (a.w + b.w) / 2 + gapX - Math.abs(dx)
        const oy = (a.h + b.h) / 2 + gapY - Math.abs(dy)
        if (ox <= 0 || oy <= 0) continue
        let ux: number
        let uy: number
        if (Math.abs(dx) < 0.12 * Math.abs(dy)) {
          const side = Math.abs(dx) < 1e-7 ? hashSign(idA, idB) : Math.sign(dx)
          const vx = 0.4 * side
          const len = Math.hypot(vx, dy)
          ux = vx / len
          uy = dy / len
        } else if (Math.abs(dx) + Math.abs(dy) < 1e-7) {
          const side = hashSign(idA, idB)
          ux = 0.8 * side
          uy = 0.6
        } else {
          const len = Math.hypot(dx, dy)
          ux = dx / len
          uy = dy / len
        }
        const tX = Math.abs(ux) > 1e-6 ? ox / Math.abs(ux) : Infinity
        const tY = Math.abs(uy) > 1e-6 ? oy / Math.abs(uy) : Infinity
        const push = Math.min(tX, tY) + 0.0003
        const mx = ux * push
        const my = uy * push
        if (aMovable && bMovable) {
          const pa = clampCenterToBounds(a.cx - mx / 2, a.cy - my / 2, a.w, a.h)
          const pb = clampCenterToBounds(b.cx + mx / 2, b.cy + my / 2, b.w, b.h)
          a.cx = pa.x
          a.cy = pa.y
          b.cx = pb.x
          b.cy = pb.y
        } else if (aMovable) {
          const pa = clampCenterToBounds(a.cx - mx, a.cy - my, a.w, a.h)
          a.cx = pa.x
          a.cy = pa.y
        } else {
          const pb = clampCenterToBounds(b.cx + mx, b.cy + my, b.w, b.h)
          b.cx = pb.x
          b.cy = pb.y
        }
      }
    }
    // Track bad pairs to break rare symmetric stagnation deterministically
    let badCount = 0
    for (let i = 0; i < ids.length; i += 1) {
      const idA = ids[i]!
      if (anchorBoxes.has(idA)) continue
      for (let j = i + 1; j < ids.length; j += 1) {
        const idB = ids[j]!
        if (anchorBoxes.has(idB)) continue
        const a = boxes.get(idA)!
        const b = boxes.get(idB)!
        if ((a.w + b.w) / 2 - Math.abs(a.cx - b.cx) > 1e-7 && (a.h + b.h) / 2 - Math.abs(a.cy - b.cy) > 1e-7) {
          badCount += 1
        }
      }
    }
    if (!hasAnyOverlapOrOutOfBounds(boxes, anchorBoxes)) break
    if (badCount >= lastBadCount) stagnantPasses += 1
    else stagnantPasses = 0
    lastBadCount = badCount
    if (stagnantPasses >= 3) {
      stagnantPasses = 0
      for (const id of ids) {
        if (fixedForSep.has(id)) continue
        const b = boxes.get(id)!
        const angle = hashSign(id, String(pass)) * 0.6 + pass * 1.618
        const p = clampCenterToBounds(
          b.cx + Math.cos(angle) * 0.012,
          b.cy + Math.sin(angle) * 0.012,
          b.w,
          b.h,
        )
        b.cx = p.x
        b.cy = p.y
      }
    }
  }

  const result: Record<string, LayoutBox> = {}
  if (hasAnyOverlapOrOutOfBounds(boxes, anchorBoxes)) {
    // Reuse proven fallback slot placer in normalized coordinate space
    const graphNodes: GraphLayoutNode[] = topology.ids.map((id) => {
      const n = topology.nodeById.get(id)!
      return { id: n.id, kind: n.kind, parent: n.parent }
    })
    const normBoxes = new Map<string, LayoutBox>()
    for (const id of ids) {
      normBoxes.set(id, anchorBoxes.has(id) ? { ...anchorNorm.get(id)! } : wBoxToNorm(boxes.get(id)!))
    }
    placeUnpinnedFallback(graphNodes, new Map(anchorNorm), normBoxes)
    for (const id of ids) {
      result[id] = anchorNorm.has(id) ? { ...anchorNorm.get(id)! } : { ...normBoxes.get(id)! }
    }
    return result
  }

  for (const id of ids) {
    result[id] = anchorNorm.has(id) ? { ...anchorNorm.get(id)! } : wBoxToNorm(boxes.get(id)!)
  }
  return result
}

/**
 * Deterministic topology-driven layout for non-world subgraph scopes:
 * - 'network': BFS fan seed + spring/repulsion relaxation with external neighbors on an outer ring.
 * - 'radial': concentric BFS rings around the preferred entry with outward leaf/external rings.
 * Fixed anchors never move; movable boxes are separated without overlap and kept in canvas bounds.
 */
export function computeSubgraphLayout(input: TopoLayoutInput): Record<string, LayoutBox> {
  const topology = buildTopology(input)
  if (topology.ids.length === 0) return {}
  const { anchorBoxes, anchorNorm, sizes } = collectFixed(input, topology)
  const centerFixedIds = new Set<string>()
  const boxes =
    input.mode === 'radial'
      ? radialPositions(input, topology, anchorBoxes, sizes, centerFixedIds)
      : networkPositions(input, topology, anchorBoxes, sizes)
  return finalizeLayout(topology, boxes, anchorBoxes, anchorNorm, centerFixedIds)
}
