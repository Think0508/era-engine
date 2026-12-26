import { describe, expect, it } from 'vitest'
import { compileMap } from './compile'
import { validateMapPremises } from './validate'

describe('validateMapPremises', () => {
  it('报告未注册前提并忽略已注册前提', () => {
    const map = compileMap({
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
      '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "ab"',
        'from = "a"',
        'to = "b"',
        'time_cost = 1',
        'condition = "premise(HAS_PASS) && premise(MISSING_PASS)"',
      ].join('\n'),
    }, 'demo', {
      validateCondition: () => ({ ok: true }),
    }).map
    const issues = validateMapPremises(map, new Set(['has_pass']))
    expect(issues).toHaveLength(1)
    expect(issues[0].file).toBe('/mods/demo/maps/edges/e.toml')
    expect(issues[0].path).toBe('edges.ab.condition')
    expect(issues[0].message).toContain('MISSING_PASS')
  })
})
