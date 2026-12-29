// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { LayoutBox } from './graph-layout'
import { computeScopeLayoutLinks } from './layout-links'

describe('layout-links', () => {
  it('computes border intersection points for both ends and clamps rounded points into [0, 1]', () => {
    const boxes = new Map<string, LayoutBox>([
      ['left', { x: 0.1, y: 0.2, w: 0.2, h: 0.1 }],
      ['right', { x: 0.6, y: 0.2, w: 0.2, h: 0.1 }],
    ])
    const links = computeScopeLayoutLinks(
      [{ edge: 'edge_lr', fromPlace: 'left', toPlace: 'right' }],
      boxes,
    )
    expect(links).toEqual([
      {
        edge: 'edge_lr',
        points: [
          { x: 0.3, y: 0.25 },
          { x: 0.6, y: 0.25 },
        ],
      },
    ])
    for (const point of links[0]!.points!) {
      expect(point.x).toBeGreaterThanOrEqual(0)
      expect(point.x).toBeLessThanOrEqual(1)
      expect(point.y).toBeGreaterThanOrEqual(0)
      expect(point.y).toBeLessThanOrEqual(1)
    }
  })

  it('keeps only edges whose both endpoint places have boxes', () => {
    const boxes = new Map<string, LayoutBox>([
      ['a', { x: 0.1, y: 0.1, w: 0.2, h: 0.1 }],
      ['b', { x: 0.7, y: 0.1, w: 0.2, h: 0.1 }],
    ])
    const links = computeScopeLayoutLinks(
      [
        { edge: 'missing_to', fromPlace: 'a', toPlace: 'x' },
        { edge: 'missing_from', fromPlace: 'x', toPlace: 'b' },
        { edge: 'kept', fromPlace: 'a', toPlace: 'b' },
      ],
      boxes,
    )
    expect(links.map((link) => link.edge)).toEqual(['kept'])
  })

  it('sorts links deterministically by edge id', () => {
    const boxes = new Map<string, LayoutBox>([
      ['a', { x: 0.1, y: 0.1, w: 0.2, h: 0.1 }],
      ['b', { x: 0.7, y: 0.1, w: 0.2, h: 0.1 }],
    ])
    const links = computeScopeLayoutLinks(
      [
        { edge: 'edge_z', fromPlace: 'a', toPlace: 'b' },
        { edge: 'edge_a', fromPlace: 'b', toPlace: 'a' },
        { edge: 'edge_m', fromPlace: 'a', toPlace: 'b' },
      ],
      boxes,
    )
    expect(links.map((link) => link.edge)).toEqual(['edge_a', 'edge_m', 'edge_z'])
  })

  it('returns an empty array for empty input', () => {
    expect(computeScopeLayoutLinks([], new Map())).toEqual([])
  })
})
