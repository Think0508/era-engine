import { describe, expect, it } from 'vitest'
import { conditionEngine } from '../../core/condition-engine'
import { compileMap } from './compile'
import { validateNavigationCondition, validateNavigationConditionSyntax } from './conditions'
import { validateMapConditions } from './validate'

const tomlFiles = import.meta.glob('/mods/**/maps/**/*.toml', {
  import: 'default',
  eager: true,
}) as Record<string, string>

function filesByMod(): Map<string, Record<string, string>> {
  const byMod = new Map<string, Record<string, string>>()
  for (const path of Object.keys(tomlFiles).sort()) {
    const modName = /^\/mods\/([^/]+)\//.exec(path)?.[1]
    if (!modName) continue
    if (!byMod.has(modName)) byMod.set(modName, {})
    byMod.get(modName)![path] = tomlFiles[path]
  }
  return byMod
}

describe('mod map content validation', () => {
  it('所有模组的地图数据加载无 error 诊断', () => {
    const byMod = filesByMod()
    expect(byMod.has('test-mod')).toBe(true)
    for (const [modName, files] of byMod) {
      const result = compileMap(files, modName, {
        validateCondition: (expr) => {
          const check = validateNavigationCondition(expr)
          return { ok: check.ok, message: check.error, suggestion: '使用 traveler/origin/destination/game.time/player 条件字段' }
        },
      })
      expect(result.diagnostics.filter(d => d.severity === 'error'), `${modName} 地图存在加载 error`).toEqual([])
      const lateIssues = validateMapConditions(result.map, new Set(conditionEngine.getRegisteredPremiseIds()))
      expect(lateIssues, `${modName} 地图存在未注册条件字段或前提`).toEqual([])
      expect(result.map.catalog.placeMap.size, `${modName} 至少包含一个 place`).toBeGreaterThan(0)
    }
  })

  it('延迟条件/前提校验门禁拒绝未注册前提 premise(MISSING)', () => {
    const result = compileMap({
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
      '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "a-b"',
        'from = "a"',
        'to = "b"',
        'time_cost = 1',
        'condition = "premise(MISSING)"',
      ].join('\n'),
    }, 'demo', {
      validateCondition: (expr) => ({ ok: validateNavigationConditionSyntax(expr).ok }),
    })
    expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([])
    expect(result.map.graph.getEdge('a-b')).not.toBeNull()
    const issues = validateMapConditions(result.map, new Set())
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      severity: 'error',
      file: '/mods/demo/maps/edges/e.toml',
      path: 'edges.a-b.condition',
    })
    expect(issues[0].message).toContain('MISSING')
    expect(issues[0].suggestion).toContain('MISSING')
  })

  it('test-mod 保留六个地点、城镇区域与双向通道', () => {
    const result = compileMap(filesByMod().get('test-mod')!, 'test-mod', {
      validateCondition: (expr) => ({ ok: validateNavigationCondition(expr).ok }),
    })
    expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([])
    expect([...result.map.catalog.placeMap.keys()].sort()).toEqual([
      'detention_corridor',
      'humiliation_room',
      'prison_cell_1',
      'prison_cell_2',
      'tavern',
      'town_square',
    ])
    expect(result.map.catalog.getRegion('town_area')?.defaultEntry).toBe('town_square')
    expect(result.map.graph.getEdge('town_square_tavern:reverse')).toMatchObject({
      from: 'tavern',
      to: 'town_square',
      timeCost: 5,
    })
  })
})
