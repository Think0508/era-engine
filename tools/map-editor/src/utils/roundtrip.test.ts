import { describe, expect, it } from 'vitest'
import { exportToToml } from './tomlExport'
import { parseTopologyFiles } from './tomlImport'
import type { MapNode } from '../types/node'

describe('new-schema TOML round-trip', () => {
  it('导出再导入保留 place/region/edge 核心字段，死字段不复活', async () => {
    const nodes: MapNode[] = [
      { id: 'hall', name: '大殿', kind: 'place', type: 'hall', parent: 'sect', tags: ['public'], accessCondition: 'traveler.talents.fly >= 1', visible: false, position: { x: 0, y: 0 }, collapsed: false },
      { id: 'sect', name: '华山派', kind: 'region', type: 'sect', parent: null, tags: [], defaultEntry: 'hall', visible: true, position: { x: 0, y: 0 }, collapsed: false },
    ]
    const exported = await exportToToml(nodes, [
      { id: 'e1', from: 'hall', to: 'hall', timeCost: 3, direction: 'directed', blockedMessage: '无路' },
    ])
    const imported = await parseTopologyFiles(exported.files)
    expect(imported.nodes.map((node) => [node.id, node.kind, node.accessCondition, node.defaultEntry])).toEqual([
      ['hall', 'place', 'traveler.talents.fly >= 1', undefined],
      ['sect', 'region', undefined, 'hall'],
    ])
    expect(imported.nodes.every((node) => node.visible === true)).toBe(true)
    expect(imported.nodes.every((node) => node.attrs === undefined)).toBe(true)
    expect(imported.edges[0]).toMatchObject({ id: 'e1', from: 'hall', to: 'hall', timeCost: 3, blockedMessage: '无路' })
  })
})
