import { parse } from '@iarna/toml'
import { describe, expect, it } from 'vitest'
import { exportLayoutToml } from './layoutExport'
import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'

const node = (id: string, x = 192, y = 108): MapNode => ({
  id, name: id, kind: 'place', type: 'room', parent: null, tags: [],
  position: { x, y }, collapsed: false, zoom: [1, 2],
})
const edge = (over: Partial<MapEdge> = {}): MapEdge => ({
  id: 'e1', from: 'a', to: 'b', timeCost: 5, direction: 'bidirectional', ...over,
})

describe('exportLayoutToml', () => {
  it('输出正式 [layout]/[[layout.nodes]]/[[layout.links]] 结构', async () => {
    const toml = await exportLayoutToml(
      [node('a'), node('b', 960, 540)],
      [edge({ points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }], zoom: [1, 3] })],
      1920, 1080, 'assets/town.png',
    )
    expect(parse(toml)).toEqual({
      layout: {
        background: 'assets/town.png',
        zoom_levels: 3,
        nodes: [
          { place: 'a', x: 0.1, y: 0.1, w: 0.08, h: 0.06, zoom: [1, 2] },
          { place: 'b', x: 0.5, y: 0.5, w: 0.08, h: 0.06, zoom: [1, 2] },
        ],
        links: [{ edge: 'e1:forward', points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }], zoom: [1, 3] }],
      },
    })
  })

  it('reverse 边用原 edge id 且反转 points；不输出任何死布局字段', async () => {
    const toml = await exportLayoutToml(
      [node('a'), node('b')],
      [edge({ direction: 'reverse', points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }] })],
      1920, 1080,
    )
    const parsed = parse(toml) as any
    expect(parsed.layout.links[0]).toEqual({ edge: 'e1', points: [{ x: 0.9, y: 0.9 }, { x: 0.1, y: 0.1 }] })
    expect(parsed.layout.background).toBeUndefined()
    expect(toml).not.toMatch(/click_?zones|sub_?maps|version|\bpath\b/i)
  })

  it('少于 2 个控制点的边不生成 links；无 links 时省略 layout.links', async () => {
    const toml = await exportLayoutToml(
      [node('a'), node('b')],
      [edge({ points: [{ x: 0.1, y: 0.1 }] })],
      1920, 1080,
    )
    expect((parse(toml) as any).layout.links).toBeUndefined()
  })
})
