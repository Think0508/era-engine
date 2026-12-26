import { describe, expect, it } from 'vitest'
import { validateMap } from './validate'
import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'

const place = (id: string, over: Partial<MapNode> = {}): MapNode => ({
  id, name: id, kind: 'place', type: 'room', parent: null, tags: [], visible: true,
  position: { x: 0, y: 0 }, collapsed: false, ...over,
})
const region = (id: string, over: Partial<MapNode> = {}): MapNode => ({
  id, name: id, kind: 'region', type: 'sect', parent: null, tags: [], defaultEntry: 'hall', visible: true,
  position: { x: 0, y: 0 }, collapsed: false, ...over,
})
const edge = (over: Partial<MapEdge> = {}): MapEdge => ({ id: 'e1', from: 'hall', to: 'cliff', timeCost: 5, direction: 'directed', ...over })

describe('validateMap（正式 compileMap 校验）', () => {
  it('合法 place/region/边通过；编辑器私有 visible/attrs 不进入校验 TOML', async () => {
    const result = await validateMap([
      place('hall', { parent: 'sect', visible: false, attrs: { clickZones: [{ x: 0, y: 0, w: 1, h: 1 }] } }),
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
})
