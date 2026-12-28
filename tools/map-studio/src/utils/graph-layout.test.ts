import { describe, expect, it, vi } from 'vitest'
import {
  buildLayoutPatchNodes,
  computeDeterministicLayout,
  placeUnpinnedFallback,
  type GraphLayoutInput,
  type GraphLayoutNode,
  type LayoutBox,
} from './graph-layout'

describe('computeDeterministicLayout', () => {
  it('is deterministic and prefers saved layout coordinates', () => {
    const input = {
      nodes: [
        { id: 'b', kind: 'place' as const, parent: null },
        { id: 'a', kind: 'place' as const, parent: null },
      ],
      edges: [{ from: 'a', to: 'b' }],
    }
    const first = computeDeterministicLayout(input)
    expect(computeDeterministicLayout(input)).toEqual(first)
    const withExisting = computeDeterministicLayout({
      ...input,
      existing: [
        {
          id: 'l',
          file: 'mods/demo/maps/layout/l.toml',
          zoomLevels: 1,
          nodes: [{ place: 'a', x: 0.25, y: 0.5, w: 0.1, h: 0.2 }],
          links: [],
        },
      ],
    })
    expect(withExisting.a).toEqual({ x: 0.25, y: 0.5, w: 0.1, h: 0.2 })
  })

  it('produces boxes for every node within the normalized canvas with default sizes', () => {
    const input: GraphLayoutInput = {
      nodes: [
        { id: 'a', kind: 'place', parent: null },
        { id: 'b', kind: 'place', parent: 'a' },
        { id: 'c', kind: 'place', parent: 'a' },
        { id: 'r', kind: 'region', parent: null },
      ],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'a', to: 'c' },
        { from: 'b', to: 'c' },
      ],
    }
    const boxes = computeDeterministicLayout(input)
    expect(Object.keys(boxes)).toEqual(['a', 'b', 'c', 'r'])
    for (const id of ['a', 'b', 'c', 'r']) {
      const box = boxes[id]!
      expect(box.w).toBe(0.2)
      expect(box.h).toBe(0.1)
      expect(box.x).toBeGreaterThanOrEqual(0.02)
      expect(box.y).toBeGreaterThanOrEqual(0.03)
      expect(box.x).toBeLessThanOrEqual(0.98 - box.w + 1e-9)
      expect(box.y).toBeLessThanOrEqual(0.97 - box.h + 1e-9)
      expect(Number.isFinite(box.x)).toBe(true)
      expect(Number.isFinite(box.y)).toBe(true)
    }
  })

  it('spreads small-scope grid rows across the full canvas height instead of a narrow band', () => {
    const nodes = Array.from({ length: 19 }, (_, index) => ({
      id: `n_${String(index).padStart(2, '0')}`,
      kind: 'place' as const,
      parent: null,
    }))
    const boxes = computeDeterministicLayout({ nodes, edges: [] })
    const centersY = Object.values(boxes).map((box) => box.y + box.h / 2)
    const centersX = Object.values(boxes).map((box) => box.x + box.w / 2)
    expect(Math.max(...centersY) - Math.min(...centersY)).toBeGreaterThanOrEqual(0.5)
    expect(Math.max(...centersX) - Math.min(...centersX)).toBeGreaterThanOrEqual(0.6)
    const list = Object.values(boxes)
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i]!
        const b = list[j]!
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        expect(overlapX <= 1e-9 || overlapY <= 1e-9).toBe(true)
      }
    }
  })

  it('places unpinned nodes without overlap even when 90 saved anchors leave only 0.01 channels', () => {
    const nodes: GraphLayoutNode[] = []
    const existing: { place: string; x: number; y: number; w: number; h: number }[] = []
    for (let row = 0; row < 9; row += 1) {
      for (let col = 0; col < 10; col += 1) {
        const id = `a_${row}_${col}`
        nodes.push({ id, kind: 'place', parent: null })
        existing.push({
          place: id,
          x: 0.02 + col * 0.096,
          y: 0.03 + row * 0.104444,
          w: 0.086,
          h: 0.095,
        })
      }
    }
    nodes.push({ id: 'free_node', kind: 'place', parent: null })
    const boxes = computeDeterministicLayout({
      nodes,
      edges: [],
      existing: [{ id: 'l', file: 'l.toml', zoomLevels: 1, nodes: existing, links: [] }],
    })
    const anchorBoxes = existing.map((item) => boxes[item.place]!)
    for (const anchor of existing) {
      expect(boxes[anchor.place]).toEqual({
        x: Number(anchor.x.toFixed(6)),
        y: Number(anchor.y.toFixed(6)),
        w: Number(anchor.w.toFixed(6)),
        h: Number(anchor.h.toFixed(6)),
      })
    }
    const free = boxes.free_node!
    for (const anchor of anchorBoxes) {
      const overlapX = Math.min(free.x + free.w, anchor.x + anchor.w) - Math.max(free.x, anchor.x)
      const overlapY = Math.min(free.y + free.h, anchor.y + anchor.h) - Math.max(free.y, anchor.y)
      expect(overlapX <= 1e-9 || overlapY <= 1e-9).toBe(true)
    }
  })

  it('fallback packs unpinned nodes into narrow channels between 90 flush anchors', () => {
    const nodes: GraphLayoutNode[] = []
    const anchors = new Map<string, LayoutBox>()
    const boxes = new Map<string, LayoutBox>()
    for (let row = 0; row < 9; row += 1) {
      for (let col = 0; col < 10; col += 1) {
        const id = `a_${row}_${col}`
        const box: LayoutBox = {
          x: 0.02 + col * 0.096,
          y: 0.03 + row * 0.104444,
          w: 0.086,
          h: 0.095,
        }
        nodes.push({ id, kind: 'place', parent: null })
        anchors.set(id, { ...box })
        boxes.set(id, { ...box })
      }
    }
    nodes.push({ id: 'free_node', kind: 'place', parent: null })
    boxes.set('free_node', { x: 0.1, y: 0.1, w: 0.2, h: 0.1 })
    nodes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

    expect(placeUnpinnedFallback(nodes, anchors, boxes)).toBe(true)
    const free = boxes.get('free_node')!
    expect(free.x).toBeGreaterThanOrEqual(0.02)
    expect(free.x + free.w).toBeLessThanOrEqual(0.98 + 1e-9)
    expect(free.y).toBeGreaterThanOrEqual(0.03)
    expect(free.y + free.h).toBeLessThanOrEqual(0.97 + 1e-9)
    for (const anchor of anchors.values()) {
      const overlapX = Math.min(free.x + free.w, anchor.x + anchor.w) - Math.max(free.x, anchor.x)
      const overlapY = Math.min(free.y + free.h, anchor.y + anchor.h) - Math.max(free.y, anchor.y)
      expect(overlapX <= 1e-9 || overlapY <= 1e-9).toBe(true)
    }
  })

  it('fallback warns loudly instead of failing silently when anchors cover the whole canvas', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const nodes: GraphLayoutNode[] = [
        { id: 'anchor', kind: 'place', parent: null },
        { id: 'free_node', kind: 'place', parent: null },
      ]
      const full: LayoutBox = { x: 0.02, y: 0.03, w: 0.96, h: 0.94 }
      const anchors = new Map<string, LayoutBox>([['anchor', full]])
      const boxes = new Map<string, LayoutBox>([
        ['anchor', { ...full }],
        ['free_node', { x: 0.1, y: 0.1, w: 0.2, h: 0.1 }],
      ])
      expect(placeUnpinnedFallback(nodes, anchors, boxes)).toBe(false)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0]?.[0])).toContain('锚点')
    } finally {
      warn.mockRestore()
    }
  })

  it('is independent of node and edge input order', () => {
    const forward = computeDeterministicLayout({
      nodes: [
        { id: 'a', kind: 'place', parent: null },
        { id: 'b', kind: 'place', parent: 'a' },
        { id: 'c', kind: 'place', parent: 'b' },
      ],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
      ],
    })
    const reversed = computeDeterministicLayout({
      nodes: [
        { id: 'c', kind: 'place', parent: 'b' },
        { id: 'b', kind: 'place', parent: 'a' },
        { id: 'a', kind: 'place', parent: null },
      ],
      edges: [
        { from: 'b', to: 'c' },
        { from: 'a', to: 'b' },
      ],
    })
    expect(reversed).toEqual(forward)
  })

  it('keeps saved layout anchors fixed while laying out the remaining nodes', () => {
    const nodes = [
      { id: 'a', kind: 'place' as const, parent: null },
      { id: 'b', kind: 'place' as const, parent: null },
      { id: 'c', kind: 'place' as const, parent: null },
    ]
    const existing = [
      {
        id: 'layout-b',
        file: 'mods/demo/maps/layout/layout-b.toml',
        zoomLevels: 1,
        nodes: [{ place: 'b', x: 0.25, y: 0.5, w: 0.1, h: 0.2 }],
        links: [],
      },
      {
        id: 'layout-a',
        file: 'mods/demo/maps/layout/layout-a.toml',
        zoomLevels: 1,
        nodes: [
          { place: 'b', x: 0.75, y: 0.1, w: 0.2, h: 0.3 },
          { place: 'c', x: 0.2, y: 0.3, w: 0.12, h: 0.09 },
        ],
        links: [],
      },
    ]
    const boxes = computeDeterministicLayout({
      nodes,
      edges: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
      ],
      existing,
      iterations: 80,
    })
    // First layout after sorting by id wins: layout-a precedes layout-b.
    expect(boxes.b).toEqual({ x: 0.75, y: 0.1, w: 0.2, h: 0.3 })
    expect(boxes.c).toEqual({ x: 0.2, y: 0.3, w: 0.12, h: 0.09 })
    expect(boxes.a).toBeDefined()
    expect(boxes.a!.x).toBeGreaterThanOrEqual(0.02)
    expect(boxes.a!.x).toBeLessThanOrEqual(0.98 - boxes.a!.w + 1e-9)
    expect(boxes.a!.y).toBeGreaterThanOrEqual(0.03)
    expect(boxes.a!.y).toBeLessThanOrEqual(0.97 - boxes.a!.h + 1e-9)
  })

  it('produces zero-overlap boxes for a realistic 91-node world deterministically', () => {
    const nodes: { id: string; kind: 'place' | 'region'; parent: string | null }[] = []
    for (let index = 0; index < 27; index += 1) {
      nodes.push({ id: `region_${String(index).padStart(2, '0')}`, kind: 'region', parent: null })
    }
    for (let index = 0; index < 64; index += 1) {
      const parent = `region_${String(index % 27).padStart(2, '0')}`
      nodes.push({ id: `place_${String(index).padStart(2, '0')}`, kind: 'place', parent })
    }
    const edges: { from: string; to: string }[] = []
    for (let index = 0; index < 80; index += 1) {
      const from = `place_${String(index % 64).padStart(2, '0')}`
      const to = `place_${String((index * 7 + 3) % 64).padStart(2, '0')}`
      if (from !== to) edges.push({ from, to })
    }
    const boxes = computeDeterministicLayout({ nodes, edges })
    const ids = Object.keys(boxes)
    expect(ids).toHaveLength(91)
    for (const id of ids) {
      const box = boxes[id]!
      expect(box.x).toBeGreaterThanOrEqual(0.02 - 1e-9)
      expect(box.y).toBeGreaterThanOrEqual(0.03 - 1e-9)
      expect(box.x + box.w).toBeLessThanOrEqual(0.98 + 1e-9)
      expect(box.y + box.h).toBeLessThanOrEqual(0.97 + 1e-9)
    }
    for (let i = 0; i < ids.length; i += 1) {
      const a = boxes[ids[i]!]!
      for (let j = i + 1; j < ids.length; j += 1) {
        const b = boxes[ids[j]!]!
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        expect(overlapX <= 1e-9 || overlapY <= 1e-9).toBe(true)
      }
    }
    const reversedNodes = [...nodes].reverse()
    const reversedEdges = [...edges].reverse()
    expect(
      computeDeterministicLayout({ nodes: reversedNodes, edges: reversedEdges }),
    ).toEqual(boxes)
  })

  describe('large graphs and saved anchors', () => {
    function makeWorld(nodeCount: number, edgeCount: number) {
      const nodes: { id: string; kind: 'place' | 'region'; parent: string | null }[] = []
      for (let index = 0; index < nodeCount; index += 1) {
        const isRegion = index < 27
        nodes.push({
          id: isRegion
            ? `region_${String(index).padStart(2, '0')}`
            : `place_${String(index - 27).padStart(3, '0')}`,
          kind: isRegion ? 'region' : 'place',
          parent: isRegion ? null : `region_${String(index % 27).padStart(2, '0')}`,
        })
      }
      const edges: { from: string; to: string }[] = []
      for (let index = 0; index < edgeCount; index += 1) {
        const fromIndex = 27 + (index % (nodeCount - 27))
        const toIndex = 27 + ((index * 7 + 3) % (nodeCount - 27))
        if (fromIndex !== toIndex) {
          edges.push({ from: nodes[fromIndex]!.id, to: nodes[toIndex]!.id })
        }
      }
      return { nodes, edges }
    }

    const anchorSlots = [
      { x: 0.02, y: 0.03, w: 0.12, h: 0.08 },
      { x: 0.16, y: 0.03, w: 0.12, h: 0.08 },
      { x: 0.3, y: 0.03, w: 0.12, h: 0.08 },
      { x: 0.44, y: 0.03, w: 0.12, h: 0.08 },
      { x: 0.58, y: 0.03, w: 0.12, h: 0.08 },
      { x: 0.72, y: 0.03, w: 0.12, h: 0.08 },
      { x: 0.86, y: 0.03, w: 0.12, h: 0.08 },
      { x: 0.02, y: 0.14, w: 0.12, h: 0.08 },
      { x: 0.16, y: 0.14, w: 0.12, h: 0.08 },
      { x: 0.3, y: 0.14, w: 0.12, h: 0.08 },
    ]

    function boxesWithAnchors(anchorCount: number) {
      const world = makeWorld(91, 80)
      const anchorNodes = anchorSlots.slice(0, anchorCount).map((box, index) => ({
        place: `region_${String(index).padStart(2, '0')}`,
        ...box,
      }))
      const existing = [
        {
          id: 'layout-anchors',
          file: 'mods/demo/maps/layout/anchors.toml',
          zoomLevels: 1,
          nodes: anchorNodes,
          links: [],
        },
      ]
      return { world, existing, anchorIds: new Set(anchorNodes.map((node) => node.place)) }
    }

    function expectNoUnpinnedOverlaps(
      boxes: Record<string, { x: number; y: number; w: number; h: number }>,
      anchorIds: ReadonlySet<string>,
    ) {
      const ids = Object.keys(boxes)
      for (const id of ids) {
        const box = boxes[id]!
        expect(box.w).toBeGreaterThan(0)
        expect(box.h).toBeGreaterThan(0)
        expect(box.x).toBeGreaterThanOrEqual(0.02 - 1e-9)
        expect(box.y).toBeGreaterThanOrEqual(0.03 - 1e-9)
        expect(box.x + box.w).toBeLessThanOrEqual(0.98 + 1e-9)
        expect(box.y + box.h).toBeLessThanOrEqual(0.97 + 1e-9)
      }
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          const aId = ids[i]!
          const bId = ids[j]!
          if (anchorIds.has(aId) && anchorIds.has(bId)) continue
          const a = boxes[aId]!
          const b = boxes[bId]!
          const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
          const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
          expect(overlapX <= 1e-9 || overlapY <= 1e-9, `${aId} overlaps ${bId}`).toBe(true)
        }
      }
    }

    it('lays out 91 world nodes quickly on wide 7-column cards with zero overlaps', () => {
      const { nodes, edges } = makeWorld(91, 80)
      const start = performance.now()
      const boxes = computeDeterministicLayout({ nodes, edges })
      const elapsed = performance.now() - start
      expect(elapsed).toBeLessThan(120)
      expectNoUnpinnedOverlaps(boxes, new Set())
      for (const box of Object.values(boxes)) {
        expect(box.w).toBeGreaterThanOrEqual(0.11)
      }
    })

    it.each([1, 2, 10])(
      'places 91 nodes with %i non-overlapping saved anchors without unpinned overlaps',
      (anchorCount) => {
        const { world, existing, anchorIds } = boxesWithAnchors(anchorCount)
        const input: GraphLayoutInput = { ...world, existing }
        const boxes = computeDeterministicLayout(input)
        expect(Object.keys(boxes)).toHaveLength(91)
        expectNoUnpinnedOverlaps(boxes, anchorIds)
        for (const anchor of existing[0]!.nodes) {
          expect(boxes[anchor.place]).toEqual({
            x: anchor.x,
            y: anchor.y,
            w: anchor.w,
            h: anchor.h,
          })
        }
        expect(computeDeterministicLayout(input)).toEqual(boxes)
        const permuted = computeDeterministicLayout({
          nodes: [...world.nodes].reverse(),
          edges: [...world.edges].reverse(),
          existing: [
            {
              ...existing[0]!,
              nodes: [...existing[0]!.nodes].reverse(),
            },
          ],
        })
        expect(permuted).toEqual(boxes)
      },
    )

    it('lays out 337 nodes and 300 edges quickly with zero overlaps and within bounds', () => {
      const world = makeWorld(337, 300)
      // Warm the JIT so the measured run is not dominated by one-time compilation.
      const warm = computeDeterministicLayout(world)
      expect(Object.keys(warm)).toHaveLength(337)
      const started = performance.now()
      const boxes = computeDeterministicLayout(world)
      const elapsedMs = performance.now() - started
      expect(boxes).toEqual(warm)
      expectNoUnpinnedOverlaps(boxes, new Set())
      // CI machines can be slower than developer hardware; typical local runs are well under 50ms.
      expect(elapsedMs).toBeLessThan(120)
    })
  })

  it('quantizes generated coordinates and handles empty graphs', () => {
    expect(computeDeterministicLayout({ nodes: [], edges: [] })).toEqual({})
    const boxes = computeDeterministicLayout({
      nodes: [
        { id: 'a', kind: 'place', parent: null },
        { id: 'b', kind: 'place', parent: 'a' },
      ],
      edges: [{ from: 'a', to: 'b' }],
    })
    for (const box of Object.values(boxes)) {
      expect(box.x).toBe(Number(box.x.toFixed(6)))
      expect(box.y).toBe(Number(box.y.toFixed(6)))
    }
  })

  it('builds sorted layout patch nodes from boxes', () => {
    const patch = buildLayoutPatchNodes({
      b: { x: 0.2, y: 0.3, w: 0.18, h: 0.08 },
      a: { x: 0.1, y: 0.2, w: 0.18, h: 0.08 },
    })
    expect(patch).toEqual([
      { place: 'a', x: 0.1, y: 0.2, w: 0.18, h: 0.08 },
      { place: 'b', x: 0.2, y: 0.3, w: 0.18, h: 0.08 },
    ])
  })
})
