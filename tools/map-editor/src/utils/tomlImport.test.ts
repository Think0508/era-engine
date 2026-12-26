import { describe, expect, it } from 'vitest'
import { parseTopologyFiles } from './tomlImport'

describe('parseTopologyFiles', () => {
  it('解析 places/regions/edges 新 TOML 为编辑器节点与边', async () => {
    const result = await parseTopologyFiles({
      'places/test.toml': '[[places]]\nid = "hall"\nname = "大殿"\ntype = "hall"\ntags = ["public"]\nparent = "sect"\n',
      'regions/test.toml': '[[regions]]\nid = "sect"\nname = "华山派"\ndefault_entry = "hall"\n',
      'edges/test.toml': '[[edges]]\nid = "hall_cliff"\nfrom = "hall"\nto = "cliff"\ntime_cost = 7\nbidirectional = true\ncondition = "traveler.talents.fly >= 1"\nblocked_message = "轻功不足"\n',
    })
    expect(result.nodes.map((node) => [node.id, node.kind, node.parent, node.defaultEntry])).toEqual([
      ['hall', 'place', 'sect', undefined],
      ['sect', 'region', null, 'hall'],
    ])
    expect(result.nodes.every((node) => !('visible' in node) && !('attrs' in node))).toBe(true)
    expect(result.edges).toEqual([
      expect.objectContaining({
        id: 'hall_cliff', from: 'hall', to: 'cliff', timeCost: 7,
        direction: 'bidirectional', condition: 'traveler.talents.fly >= 1', blockedMessage: '轻功不足',
      }),
    ])
  })

  it('缺少必填 id 时抛出含文件路径与条目位置的错误', async () => {
    await expect(parseTopologyFiles({
      'places/bad.toml': '[[places]]\nname = "无ID"\ntype = "room"\n',
    })).rejects.toThrow('places/bad.toml')
  })
})
