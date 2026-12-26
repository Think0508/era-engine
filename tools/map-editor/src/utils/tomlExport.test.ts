import { parse } from '@iarna/toml'
import { describe, expect, it } from 'vitest'
import { exportToToml } from './tomlExport'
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

describe('exportToToml', () => {
  it('按新 schema 导出 places/regions/edges，不写 visible/attrs 等死字段', async () => {
    const result = await exportToToml([
      place('hall', { type: 'hall', tags: ['public'], parent: 'sect', accessCondition: 'traveler.talents.fly >= 1', attrs: { clickZones: [] } }),
      region('sect', { defaultEntry: 'hall' }),
    ], [edge({ condition: 'traveler.talents.fly >= 1', blockedMessage: '轻功不足' })])

    expect(result).toMatchObject({ placeCount: 1, regionCount: 1, edgeCount: 1 })
    expect(Object.keys(result.files).sort()).toEqual([
      'maps/edges/exported.toml', 'maps/places/exported.toml', 'maps/regions/exported.toml',
    ])
    expect(parse(result.files['maps/places/exported.toml'])).toEqual({
      places: [{ id: 'hall', name: 'hall', type: 'hall', parent: 'sect', tags: ['public'], access_condition: 'traveler.talents.fly >= 1' }],
    })
    expect(parse(result.files['maps/regions/exported.toml'])).toEqual({
      regions: [{ id: 'sect', name: 'sect', type: 'sect', tags: [], default_entry: 'hall' }],
    })
    expect(parse(result.files['maps/edges/exported.toml'])).toEqual({
      edges: [{ id: 'e1', from: 'hall', to: 'cliff', time_cost: 5, condition: 'traveler.talents.fly >= 1', blocked_message: '轻功不足' }],
    })
    expect(result.files['maps/places/exported.toml']).not.toContain('visible')
    expect(result.files['maps/places/exported.toml']).not.toContain('clickZones')
  })

  it('双向只写一条 bidirectional = true；reverse 导出时交换 from/to；按 id 稳定排序', async () => {
    const result = await exportToToml([place('hall'), place('cliff')], [
      edge({ id: 'hall-cliff', direction: 'bidirectional' }),
      edge({ id: 'back', from: 'hall', to: 'cliff', direction: 'reverse', timeCost: 9 }),
    ])
    expect(parse(result.files['maps/edges/exported.toml'])).toEqual({
      edges: [
        { id: 'back', from: 'cliff', to: 'hall', time_cost: 9 },
        { id: 'hall-cliff', from: 'hall', to: 'cliff', time_cost: 5, bidirectional: true },
      ],
    })
  })

  it('省略空类别文件', async () => {
    const result = await exportToToml([place('hall')], [])
    expect(Object.keys(result.files)).toEqual(['maps/places/exported.toml'])
  })
})
