import { describe, expect, it } from 'vitest'
import type { LayoutBox } from './graph-layout'
import {
  computeSubgraphLayout,
  type SubgraphLayoutMode,
  type TopoLayoutInput,
  type TopoLayoutNode,
} from './topo-layout'

const MODES: SubgraphLayoutMode[] = ['network', 'radial']

function expectClean(boxes: Record<string, LayoutBox>, anchors: Record<string, LayoutBox> = {}): void {
  const entries = Object.entries(boxes)
  for (const [id, b] of entries) {
    expect(Number.isFinite(b.x) && Number.isFinite(b.y), `${id} non-finite`).toBe(true)
    if (anchors[id]) {
      expect(b, `anchor ${id} moved`).toEqual(anchors[id])
    } else {
      expect(b.x, `${id} x min`).toBeGreaterThanOrEqual(0.02 - 1e-6)
      expect(b.y, `${id} y min`).toBeGreaterThanOrEqual(0.03 - 1e-6)
      expect(b.x + b.w, `${id} x max`).toBeLessThanOrEqual(0.98 + 1e-6)
      expect(b.y + b.h, `${id} y max`).toBeLessThanOrEqual(0.97 + 1e-6)
      expect(b.w).toBeGreaterThan(0)
      expect(b.h).toBeGreaterThan(0)
    }
  }
  for (let i = 0; i < entries.length; i += 1) {
    const [ida, a] = entries[i]!
    for (let j = i + 1; j < entries.length; j += 1) {
      const [idb, b] = entries[j]!
      if (anchors[ida] && anchors[idb]) continue
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
      expect(ox <= 1e-6 || oy <= 1e-6, `${ida} overlaps ${idb} (ox=${ox}, oy=${oy})`).toBe(true)
    }
  }
}

function centerOf(b: LayoutBox, aspect = 1000 / 620): { x: number; y: number } {
  // Work in pixel-equivalent coordinates (1000x620 viewBox) so distances are true screen distances
  return { x: (b.x + b.w / 2) * aspect, y: b.y + b.h / 2 }
}

function makeNetworkFixture() {
  const nodes: TopoLayoutNode[] = []
  // Two interconnected internal clusters plus branches and isolated nodes
  nodes.push({ id: 'hub', kind: 'place', parent: null, isExternal: false, isEntry: true })
  for (let i = 0; i < 8; i += 1) {
    nodes.push({ id: `inner_${i}`, kind: 'place', parent: null, isExternal: false, isEntry: false })
  }
  for (let i = 0; i < 4; i += 1) {
    nodes.push({ id: `outer_ext_${i}`, kind: 'place', parent: null, isExternal: true, isEntry: false })
  }
  for (let i = 0; i < 2; i += 1) {
    nodes.push({ id: `loner_${i}`, kind: 'place', parent: null, isExternal: false, isEntry: false })
  }
  const edges = [
    { from: 'hub', to: 'inner_0' },
    { from: 'hub', to: 'inner_1' },
    { from: 'hub', to: 'inner_2' },
    { from: 'inner_0', to: 'inner_3' },
    { from: 'inner_1', to: 'inner_4' },
    { from: 'inner_2', to: 'inner_5' },
    { from: 'inner_3', to: 'inner_6' },
    { from: 'inner_4', to: 'inner_7' },
    { from: 'inner_0', to: 'inner_1' },
    { from: 'inner_1', to: 'inner_2' },
    { from: 'outer_ext_0', to: 'inner_6' },
    { from: 'outer_ext_1', to: 'inner_7' },
    { from: 'outer_ext_2', to: 'inner_3' },
    { from: 'outer_ext_3', to: 'inner_4' },
  ]
  return { nodes, edges }
}

describe('computeSubgraphLayout', () => {
  it('is byte-identical across permuted node, edge and anchor insertion orders', () => {
    const base = makeNetworkFixture()
    const anchors: Record<string, LayoutBox> = {
      inner_5: { x: 0.62, y: 0.22, w: 0.16, h: 0.09 },
      inner_2: { x: 0.12, y: 0.66, w: 0.16, h: 0.09 },
    }
    for (const mode of MODES) {
      const first = computeSubgraphLayout({ ...base, anchors, mode, preferredCenterId: 'hub' })
      const reversed: TopoLayoutInput = {
        nodes: [...base.nodes].reverse(),
        edges: [...base.edges].reverse(),
        anchors: { inner_2: anchors.inner_2, inner_5: anchors.inner_5 },
        mode,
        preferredCenterId: 'hub',
      }
      expect(computeSubgraphLayout(reversed)).toEqual(first)
      expectClean(first, anchors)
    }
  })

  it('produces organic non-grid positions where connected nodes sit closer than unconnected ones', () => {
    for (const mode of MODES) {
      const nodes: TopoLayoutNode[] = Array.from({ length: 20 }, (_, i) => ({
        id: `n_${String(i).padStart(2, '0')}`,
        kind: 'place',
        parent: i < 6 ? 'branch_a' : 'branch_b',
        isExternal: false,
        isEntry: i === 0,
      }))
      // Branched topology: n0 root -> chain branches
      const edges = [
        { from: 'n_00', to: 'n_01' },
        { from: 'n_00', to: 'n_05' },
        ...Array.from({ length: 4 }, (_, k) => ({ from: `n_0${k + 1}`, to: `n_0${k + 2}` })),
        { from: 'n_05', to: 'n_06' },
        ...Array.from({ length: 12 }, (_, k) => ({ from: `n_${String(k + 6).padStart(2, '0')}`, to: `n_${String(k + 7).padStart(2, '0')}` })),
      ]
      const boxes = computeSubgraphLayout({ nodes, edges, mode, preferredCenterId: 'n_00' })
      expectClean(boxes)
      // Guard against silently falling back to the corner-packed fallback grid (which occupies top-left band)
      const ys = Object.values(boxes).map((b) => b.y)
      expect(Math.max(...ys) - Math.min(...ys), `${mode} must not fall back to packed grid`).toBeGreaterThan(0.4)
      const list = Object.values(boxes)
      // In a multi-column grid nearly every card shares its exact column x with 2+ other cards.
      const sharingColumn = list.filter(
        (a) => list.filter((b) => Math.abs(a.x - b.x) < 0.002).length >= 3,
      ).length
      expect(sharingColumn / list.length).toBeLessThan(0.5)

      const idList = nodes.map((n) => n.id)
      const edgeSet = new Set(edges.flatMap((e) => [`${e.from}->${e.to}`, `${e.to}->${e.from}`]))
      let adjDist = 0
      let nonAdjDist = 0
      let adjN = 0
      let nonAdjN = 0
      for (let i = 0; i < idList.length; i += 1) {
        for (let j = i + 1; j < idList.length; j += 1) {
          const a = centerOf(boxes[idList[i]!]!)
          const b = centerOf(boxes[idList[j]!]!)
          const d = Math.hypot(a.x - b.x, a.y - b.y)
          if (edgeSet.has(`${idList[i]}->${idList[j]}`)) {
            adjDist += d
            adjN += 1
          } else {
            nonAdjDist += d
            nonAdjN += 1
          }
        }
      }
      expect(adjDist / adjN).toBeLessThan(nonAdjDist / nonAdjN)
    }
  })

  it('network mode places external nodes on the outer ring toward their internal neighbors', () => {
    const { nodes, edges } = makeNetworkFixture()
    const boxes = computeSubgraphLayout({
      nodes,
      edges,
      mode: 'network',
      preferredCenterId: 'hub',
    })
    expectClean(boxes)
    const internalIds = nodes.filter((n) => !n.isExternal).map((n) => n.id)
    const internalCenters = internalIds.map((id) => centerOf(boxes[id]!))
    const icx = internalCenters.reduce((s, c) => s + c.x, 0) / internalCenters.length
    const icy = internalCenters.reduce((s, c) => s + c.y, 0) / internalCenters.length
    const internalRadii = internalCenters.map((c) => Math.hypot(c.x - icx, c.y - icy)).sort((a, b) => a - b)
    const medianInternalR = internalRadii[Math.floor(internalRadii.length / 2)]!

    for (const n of nodes.filter((n) => n.isExternal)) {
      const ec = centerOf(boxes[n.id]!)
      const r = Math.hypot(ec.x - icx, ec.y - icy)
      expect(r, `${n.id} should be outside internal core`).toBeGreaterThan(medianInternalR)
      // Closer to its connected internal neighbor than to the centroid (stands outside toward neighbor)
      const neighborId = edges.find((e) => e.from === n.id || e.to === n.id)!
      const nId = neighborId.from === n.id ? neighborId.to : neighborId.from
      const nc = centerOf(boxes[nId]!)
      const distToNeighbor = Math.hypot(ec.x - nc.x, ec.y - nc.y)
      const distNeighborToIc = Math.hypot(nc.x - icx, nc.y - icy)
      expect(distToNeighbor).toBeLessThanOrEqual(distNeighborToIc + 0.24)
    }
  })

  it('radial mode arranges concentric BFS rings around the preferred root', () => {
    const nodes: TopoLayoutNode[] = [
      { id: 'root', kind: 'place', parent: null, isExternal: false, isEntry: true },
    ]
    const edges: { from: string; to: string }[] = []
    for (let i = 0; i < 5; i += 1) {
      const l1 = `l1_${i}`
      nodes.push({ id: l1, kind: 'place', parent: null, isExternal: false, isEntry: false })
      edges.push({ from: 'root', to: l1 })
      for (let j = 0; j < 2; j += 1) {
        const l2 = `l2_${i}_${j}`
        nodes.push({ id: l2, kind: 'place', parent: null, isExternal: false, isEntry: false })
        edges.push({ from: l1, to: l2 })
      }
    }
    nodes.push({ id: 'outside_city', kind: 'place', parent: null, isExternal: true, isEntry: false })
    edges.push({ from: 'outside_city', to: 'l1_2' })

    const boxes = computeSubgraphLayout({
      nodes,
      edges,
      mode: 'radial',
      preferredCenterId: 'root',
    })
    expectClean(boxes)
    const origin = { x: 0.5 * (1000 / 620), y: 0.5 }
    const rOf = (id: string) => {
      const c = centerOf(boxes[id]!)
      return Math.hypot(c.x - origin.x, c.y - origin.y)
    }
    expect(rOf('root')).toBeLessThan(0.05)
    const r1 = Array.from({ length: 5 }, (_, i) => rOf(`l1_${i}`))
    const r2 = nodes.filter((n) => n.id.startsWith('l2_')).map((n) => rOf(n.id))
    const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length
    expect(mean(r1)).toBeGreaterThan(mean([rOf('root')]) + 0.08)
    expect(mean(r2)).toBeGreaterThan(mean(r1) + 0.05)
    expect(rOf('outside_city')).toBeGreaterThan(mean(r2))
  })

  it('handles extreme crowding with many fixed anchors and 95 nodes without overlap', () => {
    const nodes: TopoLayoutNode[] = []
    for (let i = 0; i < 80; i += 1) {
      nodes.push({ id: `m_${String(i).padStart(2, '0')}`, kind: 'place', parent: i % 5 === 0 ? 'grp' : null, isExternal: false, isEntry: i === 0 })
    }
    for (let i = 0; i < 15; i += 1) {
      nodes.push({ id: `e_${String(i).padStart(2, '0')}`, kind: 'place', parent: null, isExternal: true, isEntry: false })
    }
    const edges: { from: string; to: string }[] = []
    for (let i = 1; i < 80; i += 1) {
      edges.push({ from: `m_${String((i - 1) >> 1).padStart(2, '0')}`, to: `m_${String(i).padStart(2, '0')}` })
      if (i % 3 === 0) edges.push({ from: `m_${String(i).padStart(2, '0')}`, to: `m_${String((i * 7) % 80).padStart(2, '0')}` })
    }
    for (let i = 0; i < 15; i += 1) {
      edges.push({ from: `e_${String(i).padStart(2, '0')}`, to: `m_${String(i * 5).padStart(2, '0')}` })
    }
    const anchors: Record<string, LayoutBox> = {}
    // 25 non-overlapping fixed anchors arranged around outer frame leaving interior channels
    for (let i = 0; i < 25; i += 1) {
      const id = `m_${String(i).padStart(2, '0')}`
      const col = i % 5
      const row = Math.floor(i / 5)
      anchors[id] = { x: 0.03 + col * 0.19, y: 0.04 + row * 0.18, w: 0.15, h: 0.08 }
    }
    for (const mode of MODES) {
      const boxes = computeSubgraphLayout({ nodes, edges, anchors, mode, preferredCenterId: 'm_00' })
      expect(Object.keys(boxes)).toHaveLength(95)
      expectClean(boxes, anchors)
    }
  })

  it('never welds many coincident external neighbors sharing the same internal hub into stacked piles', () => {
    const nodes: TopoLayoutNode[] = [
      { id: 'gate', kind: 'place', parent: null, isExternal: false, isEntry: true },
      { id: 'inner_a', kind: 'place', parent: null, isExternal: false, isEntry: false },
      { id: 'inner_b', kind: 'place', parent: null, isExternal: false, isEntry: false },
    ]
    const edges = [
      { from: 'gate', to: 'inner_a' },
      { from: 'gate', to: 'inner_b' },
    ]
    // 9 external cities ALL connecting to the same internal hub (like 洛阳 external neighbors)
    for (let i = 0; i < 9; i += 1) {
      const id = `city_${i}`
      nodes.push({ id, kind: 'place', parent: null, isExternal: true, isEntry: false })
      edges.push({ from: 'gate', to: id })
    }
    for (const mode of MODES) {
      const boxes = computeSubgraphLayout({ nodes, edges, mode, preferredCenterId: 'gate' })
      expectClean(boxes)
      // No two external nodes share near-identical centers
      const extIds = nodes.filter((n) => n.isExternal).map((n) => n.id)
      for (let i = 0; i < extIds.length; i += 1) {
        for (let j = i + 1; j < extIds.length; j += 1) {
          const a = boxes[extIds[i]!]!
          const b = boxes[extIds[j]!]!
          const d = Math.hypot(a.x - b.x, a.y - b.y)
          expect(d, `${mode} ${extIds[i]} & ${extIds[j]} coincide`).toBeGreaterThan(0.02)
        }
      }
      // Spread across a wide arc, not collapsed into one corner
      const xs = extIds.map((id) => boxes[id]!.x)
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.2)
    }
  })

  it('handles empty, single-node, and all-external inputs cleanly', () => {
    for (const mode of MODES) {
      expect(computeSubgraphLayout({ nodes: [], edges: [], mode })).toEqual({})
      const single = computeSubgraphLayout({
        nodes: [{ id: 'solo', kind: 'place', parent: null, isExternal: false, isEntry: true }],
        edges: [],
        mode,
      })
      expectClean(single)
      const allExt: TopoLayoutNode[] = [
        { id: 'x', kind: 'place', parent: null, isExternal: true, isEntry: false },
        { id: 'y', kind: 'place', parent: null, isExternal: true, isEntry: false },
        { id: 'z', kind: 'place', parent: null, isExternal: true, isEntry: false },
      ]
      const extBoxes = computeSubgraphLayout({
        nodes: allExt,
        edges: [{ from: 'x', to: 'y' }, { from: 'y', to: 'z' }],
        mode,
      })
      expect(Object.keys(extBoxes).sort()).toEqual(['x', 'y', 'z'])
      expectClean(extBoxes)
    }
  })
})
