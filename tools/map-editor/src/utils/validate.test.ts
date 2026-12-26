import { describe, expect, it } from 'vitest'
import { validateMap } from './validate'
import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'

const place = (id: string, over: Partial<MapNode> = {}): MapNode => ({
  id, name: id, kind: 'place', type: 'room', parent: null, tags: [],
  position: { x: 0, y: 0 }, collapsed: false, ...over,
})
const region = (id: string, over: Partial<MapNode> = {}): MapNode => ({
  id, name: id, kind: 'region', type: 'sect', parent: null, tags: [], defaultEntry: 'hall',
  position: { x: 0, y: 0 }, collapsed: false, ...over,
})
const edge = (over: Partial<MapEdge> = {}): MapEdge => ({ id: 'e1', from: 'hall', to: 'cliff', timeCost: 5, direction: 'directed', ...over })

describe('validateMap（正式 compileMap 校验）', () => {
  it('合法 place/region/边通过', async () => {
    const result = await validateMap([
      place('hall', { parent: 'sect' }),
      place('cliff', { parent: 'sect' }),
      region('sect', { defaultEntry: 'hall' }),
    ], [edge()])
    expect(result).toEqual({ errors: [], warnings: [] })
  })

  it('报告正式 schema 错误并带文件、路径与修复建议', async () => {
    const result = await validateMap([
      place('hall', { type: '' }),
      region('sect', { defaultEntry: 'missing' }),
    ], [])
    expect(result.errors.length).toBeGreaterThanOrEqual(2)
    expect(result.errors.some((line) => line.includes('/mods/editor/maps/places/exported.toml') && line.includes('places[0].type') && line.includes('修复：'))).toBe(true)
    expect(result.errors.some((line) => line.includes('regions[0].default_entry'))).toBe(true)
  })

  it('使用正式导航条件校验器拒绝 location.id 等非法条件', async () => {
    const result = await validateMap([place('hall'), place('cliff')], [edge({ condition: 'location.id == "hall"' })])
    expect(result.errors.some((line) => line.includes('/mods/editor/maps/edges/exported.toml') && line.includes('edges[0].condition'))).toBe(true)
  })

  it('通过正式 compileMap 校验布局文件（悬空 edge / 点数不足）', async () => {
    const badLayout = [
      '[layout]',
      'zoom_levels = 2',
      '[[layout.nodes]]',
      'place = "hall"',
      'x = 0.1',
      'y = 0.2',
      'w = 0.1',
      'h = 0.1',
      '[[layout.links]]',
      'edge = "missing"',
      'points = [{ x = 0.1, y = 0.2 }]',
    ].join('\n')
    const result = await validateMap(
      [place('hall'), place('cliff')],
      [edge({ points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }] })],
      { town: badLayout },
    )
    expect(result.errors.some((line) => line.includes('/mods/editor/maps/layout/town.toml') && line.includes('layout.links[0].edge'))).toBe(true)
    expect(result.errors.some((line) => line.includes('layout.links[0].points'))).toBe(true)
  })
})
