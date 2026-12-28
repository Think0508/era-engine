import { describe, expect, it } from 'vitest'
import {
  buildLayoutPatchNodes,
  computeDeterministicLayout,
  type GraphLayoutInput,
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
      expect(box.w).toBe(0.18)
      expect(box.h).toBe(0.08)
      expect(box.x).toBeGreaterThanOrEqual(0.02)
      expect(box.x).toBeLessThanOrEqual(0.96)
      expect(box.y).toBeGreaterThanOrEqual(0.02)
      expect(box.y).toBeLessThanOrEqual(0.96)
      expect(box.x).toBeLessThanOrEqual(0.96 - box.w + 1e-9)
      expect(box.y).toBeLessThanOrEqual(0.96 - box.h + 1e-9)
      expect(Number.isFinite(box.x)).toBe(true)
      expect(Number.isFinite(box.y)).toBe(true)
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
    expect(boxes.a!.x).toBeLessThanOrEqual(0.96 - 0.18 + 1e-9)
    expect(boxes.a!.y).toBeGreaterThanOrEqual(0.02)
    expect(boxes.a!.y).toBeLessThanOrEqual(0.96 - 0.08 + 1e-9)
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
