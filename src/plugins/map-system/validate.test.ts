import { afterEach, describe, expect, it } from 'vitest'
import { putDefinition } from '../../core/definition-registry'
import { conditionRegistry } from '../../core/condition-registry'
import { createEmptyMod } from '../../core/mod-parse/meta'
import { compileMap } from './compile'
import { validateNavigationConditionSyntax } from './conditions'
import { validateMapConditions, validateMapPlaceReferences, validateMapPremises } from './validate'

afterEach(() => conditionRegistry.clear())

describe('validateMapConditions', () => {
  it('编译阶段只校验语法/作用域保留边，插件字段注册后延迟校验通过', () => {
    const map = compileMap({
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
      '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "ab"',
        'from = "a"',
        'to = "b"',
        'time_cost = 1',
        'condition = "traveler.imprisonment != true && player.factions.gumu != false"',
      ].join('\n'),
    }, 'demo', {
      validateCondition: (expr) => {
        const check = validateNavigationConditionSyntax(expr)
        return { ok: check.ok, message: check.error, suggestion: '使用 traveler/origin/destination/game.time/player' }
      },
    }).map
    expect(map.graph.getEdge('ab')).not.toBeNull()

    const before = validateMapConditions(map, new Set())
    expect(before).toHaveLength(1)
    expect(before[0].path).toBe('edges.ab.condition')
    expect(before[0].message).toContain('traveler.imprisonment')

    conditionRegistry.registerFromPlugin('confinement-system', {
      'character.{id}.imprisonment': { type: 'boolean', description: '监禁' },
    })
    expect(validateMapConditions(map, new Set())).toEqual([])
  })
})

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

describe('validateMapPlaceReferences', () => {
  it('validateMapPlaceReferences 报告起始、家、工作与娱乐地点悬空引用', () => {
    const mod = createEmptyMod()
    mod.startingLocation = 'missing_start'
    mod.entities.set('character', new Map([['c1', { id: 'c1', behavior: { home_locations: { missing_home: 1 } } }]]))
    putDefinition('map_world', compileMap({
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
    }, 'demo', { validateCondition: () => ({ ok: true }) }).map)
    putDefinition('ai_work_type', { gate: { place: 'missing_work' } })
    putDefinition('ai_entertainment_type', { drink: { place: 'missing_drink' } })
    const issues = validateMapPlaceReferences(mod, 'demo')
    expect(issues.map(i => i.path)).toEqual(expect.arrayContaining([
      'meta.starting_location',
      'character.c1.behavior.home_locations.missing_home',
      'work_types.gate.place',
      'entertainment_types.drink.place',
    ]))
  })
})
