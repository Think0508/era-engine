import { parse } from '@iarna/toml'
import { describe, expect, it } from 'vitest'
import { collectLayoutNodes, exportLayoutToml } from './layoutExport'
import { validateMap } from './validate'
import { exportToToml } from './tomlExport'
import { compileMap } from '../../../../src/plugins/map-system/compile'
import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'

const node = (id: string, x = 192, y = 108): MapNode => ({
  id, name: id, kind: 'place', type: 'room', parent: null, tags: [],
  position: { x, y }, collapsed: false, zoom: [1, 2],
})
const edge = (over: Partial<MapEdge> = {}): MapEdge => ({
  id: 'e1', from: 'a', to: 'b', timeCost: 5, direction: 'bidirectional', ...over,
})

describe('collectLayoutNodes', () => {
  it('仅收集指定地图的直接子 place，保留顺序并应用位置覆盖', () => {
    const nodes: MapNode[] = [
      { ...node('b', 20, 30), parent: 'sect' },
      { ...node('sub', 40, 50), parent: 'sect', kind: 'region' },
      { ...node('a', 1, 2), parent: 'sect' },
      { ...node('grand', 60, 70), parent: 'a' },
      { ...node('other', 80, 90), parent: null },
    ]

    const collected = collectLayoutNodes(nodes, 'sect', { a: { x: 7, y: 8 } })
    expect(collected.map((n) => n.id)).toEqual(['b', 'a'])
    expect(collected.find((n) => n.id === 'a')?.position).toEqual({ x: 7, y: 8 })
    expect(collected.find((n) => n.id === 'b')?.position).toEqual({ x: 20, y: 30 })
    expect(collectLayoutNodes(nodes, null).map((n) => n.id)).toEqual(['other'])
  })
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
    expect(toml).not.toMatch(/clickZones|click_zones|subMaps|sub_maps|version|\bpath\b/)
  })

  it('少于 2 个控制点的边不生成 links；无 links 时省略 layout.links', async () => {
    const toml = await exportLayoutToml(
      [node('a'), node('b')],
      [edge({ points: [{ x: 0.1, y: 0.1 }] })],
      1920, 1080,
    )
    expect((parse(toml) as any).layout.links).toBeUndefined()
  })

  it('正向导出经正式 validateMap / compileMap 编译通过', async () => {
    const nodes = [node('a'), node('b', 960, 540)]
    const edges = [edge({ points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }], zoom: [1, 3] })]
    const layoutToml = await exportLayoutToml(nodes, edges, 1920, 1080, 'assets/town.png')

    const validation = await validateMap(nodes, edges, { town: layoutToml })
    expect(validation).toEqual({ errors: [], warnings: [] })

    const exported = await exportToToml(nodes, edges)
    const raw: Record<string, string> = {}
    for (const [relative, content] of Object.entries(exported.files)) {
      raw[`/mods/editor/${relative}`] = content
    }
    raw['/mods/editor/maps/layout/town.toml'] = layoutToml
    const compiled = compileMap(raw, 'editor')
    expect(compiled.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([])
    const layout = compiled.map.layouts.get('town')
    expect(layout?.nodes.map((layoutNode) => layoutNode.place)).toEqual(['a', 'b'])
    expect(layout?.links.map((link) => link.edge)).toEqual(['e1:forward'])
  })
})
