import { describe, expect, it } from 'vitest'
import { compileMap } from './compile'
import type { MapDiagnostic } from './model'

function demoMap(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    '/mods/demo/maps/places/base.toml': [
      '[[places]]',
      'id = "square"',
      'name = "广场"',
      'type = "town"',
      'tags = ["public"]',
      'parent = "town"',
      '',
      '[[places]]',
      'id = "inn"',
      'name = "客栈"',
      'type = "building"',
      'tags = ["rest"]',
      'parent = "square"',
      '',
      '[[places]]',
      'id = "vault"',
      'name = "密库"',
      'type = "room"',
      'tags = ["hidden"]',
      'parent = "square"',
      'access_condition = "traveler.talents.key == 1"',
    ].join('\n'),
    '/mods/demo/maps/regions/base.toml': [
      '[[regions]]',
      'id = "town"',
      'name = "城镇"',
      'type = "district"',
      'tags = ["civil"]',
      'default_entry = "square"',
    ].join('\n'),
    '/mods/demo/maps/edges/base.toml': [
      '[[edges]]',
      'id = "square-inn"',
      'from = "square"',
      'to = "inn"',
      'time_cost = 5',
      'bidirectional = true',
      '',
      '[[edges]]',
      'id = "square-vault"',
      'from = "square"',
      'to = "vault"',
      'condition = "origin.tags.public == true"',
      'blocked_message = "需要机关钥匙"',
    ].join('\n'),
    ...overrides,
  }
}

function errorsOf(diagnostics: MapDiagnostic[]): MapDiagnostic[] {
  return diagnostics.filter(d => d.severity === 'error')
}

describe('compileMap', () => {
  it('展开双向边、解析区域默认入口并保留稳定排序', () => {
    const result = compileMap(demoMap(), 'demo', {
      defaultEdgeTimeCost: 10,
      validateCondition: () => ({ ok: true }),
    })
    expect(errorsOf(result.diagnostics)).toEqual([])
    expect(result.map.catalog.getPlace('square')?.name).toBe('广场')
    expect(result.map.catalog.getRegion('town')).toMatchObject({
      defaultEntry: 'square',
      type: 'district',
      tags: ['civil'],
    })
    expect(result.map.catalog.resolvePlace('town')?.id).toBe('square')
    expect(result.map.graph.getEdge('square-vault')?.blockedMessage).toBe('需要机关钥匙')
    expect(result.map.graph.edges().map(e => e.id)).toEqual([
      'square-inn:forward',
      'square-inn:reverse',
      'square-vault',
    ])
    expect(result.map.graph.outgoing('square')).toEqual([
      expect.objectContaining({ id: 'square-inn:forward', from: 'square', to: 'inn', timeCost: 5 }),
      expect.objectContaining({ id: 'square-vault', from: 'square', to: 'vault', timeCost: 10 }),
    ])
  })

  it('报告重复 ID、未知字段、非法成本、悬空 parent、成环、无入口区域与非 place 端点', () => {
    const result = compileMap(demoMap({
      '/mods/demo/maps/places/bad.toml': [
        '[[places]]',
        'id = "square"',
        'name = "重复"',
        'type = "town"',
        'tags = []',
        '',
        '[[places]]',
        'id = "ghost"',
        'name = "幽灵"',
        'type = "room"',
        'parent = "missing"',
        'exits = []',
        '',
        '[[places]]',
        'id = "loop_a"',
        'name = "环A"',
        'type = "room"',
        'parent = "loop_b"',
        '',
        '[[places]]',
        'id = "loop_b"',
        'name = "环B"',
        'type = "room"',
        'parent = "loop_a"',
      ].join('\n'),
      '/mods/demo/maps/regions/bad.toml': [
        '[[regions]]',
        'id = "empty_region"',
        'name = "无入口区域"',
        'default_entry = "missing_place"',
        '',
        '[[regions]]',
        'id = "outside_region"',
        'name = "越界区域"',
        'default_entry = "inn"',
      ].join('\n'),
      '/mods/demo/maps/edges/bad.toml': [
        '[[edges]]',
        'id = "bad-cost"',
        'from = "square"',
        'to = "inn"',
        'time_cost = -1',
        '',
        '[[edges]]',
        'id = "to-region"',
        'from = "square"',
        'to = "town"',
        'time_cost = 1',
        '',
        '[[edges]]',
        'id = "collision"',
        'from = "square"',
        'to = "inn"',
        'time_cost = 1',
        'bidirectional = true',
        '',
        '[[edges]]',
        'id = "collision:reverse"',
        'from = "inn"',
        'to = "square"',
        'time_cost = 1',
      ].join('\n'),
    }), 'demo', { defaultEdgeTimeCost: 10, validateCondition: () => ({ ok: true }) })

    const errors = errorsOf(result.diagnostics)
    expect(errors.length).toBeGreaterThan(0)
    for (const d of errors) {
      expect(d.file.length).toBeGreaterThan(0)
      expect(d.path.length).toBeGreaterThan(0)
      expect(d.message.length).toBeGreaterThan(0)
      expect(d.suggestion.length).toBeGreaterThan(0)
    }
    expect(errors.some(d => d.file.endsWith('bad.toml') && d.message.includes('重复'))).toBe(true)
    expect(errors.some(d => d.path === 'places[1].exits')).toBe(true)
    expect(errors.some(d => d.path === 'places[1].parent')).toBe(true)
    expect(errors.some(d => d.message.includes('环'))).toBe(true)
    expect(errors.some(d => d.path === 'regions[0].default_entry')).toBe(true)
    expect(errors.some(d => d.path === 'regions[1].default_entry')).toBe(true)
    expect(errors.some(d => d.path === 'edges[0].time_cost')).toBe(true)
    expect(errors.some(d => d.path === 'edges[1].to')).toBe(true)
    expect(errors.some(d => d.message.includes('冲突'))).toBe(true)
  })

  it('布局节点/连线引用必须指向 place 与 edge，且不生成拓扑', () => {
    const result = compileMap(demoMap({
      '/mods/demo/maps/layout/town.toml': [
        '[layout]',
        'background = "assets/town.png"',
        'zoom_levels = 3',
        '',
        '[[layout.nodes]]',
        'place = "square"',
        'x = 0.1',
        'y = 0.1',
        'w = 0.2',
        'h = 0.1',
        '',
        '[[layout.links]]',
        'edge = "square-inn:forward"',
        'points = [{ x = 0.1, y = 0.1 }, { x = 0.3, y = 0.2 }]',
      ].join('\n'),
    }), 'demo', { defaultEdgeTimeCost: 10, validateCondition: () => ({ ok: true }) })
    expect(errorsOf(result.diagnostics)).toEqual([])
    expect(result.map.layouts.get('town')?.nodes[0].place).toBe('square')
    expect(result.map.graph.edges().map(e => e.id)).not.toContain('layout-only-edge')
  })

  it('region 允许 type/tags（省略 tags 为 []），parent 可为 place 或 region', () => {
    const result = compileMap({
      '/mods/demo/maps/places/base.toml': [
        '[[places]]',
        'id = "gate"',
        'name = "山门"',
        'type = "gate"',
        '',
        '[[places]]',
        'id = "hall"',
        'name = "大殿"',
        'type = "hall"',
        'parent = "sect"',
        '',
        '[[places]]',
        'id = "dorm"',
        'name = "厢房"',
        'type = "room"',
        'parent = "inner"',
      ].join('\n'),
      '/mods/demo/maps/regions/base.toml': [
        '[[regions]]',
        'id = "sect"',
        'name = "门派"',
        'type = "sect"',
        'tags = ["sword"]',
        'parent = "gate"',
        'default_entry = "hall"',
        '',
        '[[regions]]',
        'id = "inner"',
        'name = "内院"',
        'parent = "sect"',
        'default_entry = "dorm"',
      ].join('\n'),
    }, 'demo', { validateCondition: () => ({ ok: true }) })
    expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([])
    expect(result.map.catalog.getRegion('sect')).toMatchObject({
      parent: 'gate',
      type: 'sect',
      tags: ['sword'],
    })
    expect(result.map.catalog.getRegion('inner')).toMatchObject({
      parent: 'sect',
      tags: [],
    })
  })

  it('校验回调返回的未知条件字段会附带文件与路径', () => {
    const result = compileMap(demoMap({
      '/mods/demo/maps/edges/cond.toml': [
        '[[edges]]',
        'id = "cond-edge"',
        'from = "square"',
        'to = "inn"',
        'time_cost = 1',
        'condition = "location.id == \\"square\\""',
      ].join('\n'),
    }), 'demo', {
      defaultEdgeTimeCost: 10,
      validateCondition: () => ({ ok: false, message: '导航条件不允许根域 location', suggestion: '改用 origin/destination/traveler/player/game.time' }),
    })
    const err = errorsOf(result.diagnostics).find(d => d.path === 'edges[0].condition')
    expect(err?.file).toBe('/mods/demo/maps/edges/cond.toml')
    expect(err?.suggestion).toContain('origin')
  })

  it('受影响 descendant 各自产生指向因果祖先的诊断且不重复矛盾', () => {
    const result = compileMap({
      '/mods/demo/maps/places/chain.toml': [
        '[[places]]',
        'id = "ghost"',
        'name = "幽灵"',
        'type = "room"',
        'parent = "missing"',
        '',
        '[[places]]',
        'id = "orphan_child"',
        'name = "孤子"',
        'type = "room"',
        'parent = "ghost"',
        '',
        '[[places]]',
        'id = "orphan_grandchild"',
        'name = "孤孙"',
        'type = "room"',
        'parent = "orphan_child"',
        '',
        '[[places]]',
        'id = "blocked"',
        'name = "封禁"',
        'type = "room"',
        'access_condition = "traveler.blocked == 1"',
        '',
        '[[places]]',
        'id = "blocked_child"',
        'name = "封禁子"',
        'type = "room"',
        'parent = "blocked"',
        '',
        '[[places]]',
        'id = "cycle_a"',
        'name = "环甲"',
        'type = "room"',
        'parent = "cycle_b"',
        '',
        '[[places]]',
        'id = "cycle_b"',
        'name = "环乙"',
        'type = "room"',
        'parent = "cycle_a"',
        '',
        '[[places]]',
        'id = "cycle_child"',
        'name = "环子"',
        'type = "room"',
        'parent = "cycle_a"',
      ].join('\n'),
    }, 'demo', {
      validateCondition: expr => expr.includes('traveler.blocked')
        ? { ok: false, message: '条件字段 traveler.blocked 不存在', suggestion: '改用已有字段' }
        : { ok: true },
    })
    const errors = errorsOf(result.diagnostics)
    expect(result.map.catalog.placeMap.size).toBe(0)
    for (const id of [
      'ghost',
      'orphan_child',
      'orphan_grandchild',
      'blocked',
      'blocked_child',
      'cycle_a',
      'cycle_b',
      'cycle_child',
    ]) {
      expect(result.map.catalog.getPlace(id)).toBeNull()
    }
    const parentErrors = (index: number) => errors.filter(d => d.path === `places[${index}].parent`)
    expect(parentErrors(0)).toHaveLength(1)
    expect(parentErrors(1)).toHaveLength(1)
    expect(parentErrors(1)[0]).toMatchObject({ severity: 'error', file: '/mods/demo/maps/places/chain.toml' })
    expect(parentErrors(1)[0].message).toContain('ghost')
    expect(parentErrors(1)[0].suggestion.length).toBeGreaterThan(0)
    expect(parentErrors(1)[0].message).not.toContain('不存在')
    expect(parentErrors(2)).toHaveLength(1)
    expect(parentErrors(2)[0].message).toContain('ghost')
    expect(errors.filter(d => d.path === 'places[3].access_condition')).toHaveLength(1)
    expect(parentErrors(3)).toHaveLength(0)
    expect(parentErrors(4)).toHaveLength(1)
    expect(parentErrors(4)[0].message).toContain('blocked')
    expect(parentErrors(6)).toHaveLength(1)
    expect(parentErrors(6)[0].message).toContain('环')
    expect(parentErrors(7)).toHaveLength(1)
    expect(parentErrors(7)[0].message).toContain('cycle_a')
  })

  it('检测嵌套同 stem 布局文件的重复 id 并报告两个文件而非覆盖', () => {
    const first = '/mods/demo/maps/layout/a/town.toml'
    const second = '/mods/demo/maps/layout/b/town.toml'
    const result = compileMap({
      '/mods/demo/maps/places/base.toml': [
        '[[places]]',
        'id = "square"',
        'name = "广场"',
        'type = "room"',
      ].join('\n'),
      [first]: ['[layout]', 'background = "a.png"', 'zoom_levels = 2'].join('\n'),
      [second]: ['[layout]', 'background = "b.png"', 'zoom_levels = 2'].join('\n'),
    }, 'demo', { validateCondition: () => ({ ok: true }) })
    const errors = errorsOf(result.diagnostics)
    const duplicates = errors.filter(d =>
      d.message.includes('town') && d.message.includes(first) && d.message.includes(second))
    expect(duplicates).toHaveLength(1)
    expect(duplicates[0].path.length).toBeGreaterThan(0)
    expect(duplicates[0].suggestion.length).toBeGreaterThan(0)
    expect(duplicates[0].message).toContain('重复')
    expect(result.map.layouts.size).toBe(1)
    expect(result.map.layouts.get('town')).toMatchObject({
      file: first,
      background: 'a.png',
      zoomLevels: 2,
    })
  })

  it('边 ID 冲突独立于端点/条件/成本拒绝，后续声明不能静默顶替', () => {
    const result = compileMap({
      '/mods/demo/maps/places/base.toml': [
        '[[places]]',
        'id = "square"',
        'name = "广场"',
        'type = "room"',
        '',
        '[[places]]',
        'id = "inn"',
        'name = "客栈"',
        'type = "room"',
      ].join('\n'),
      '/mods/demo/maps/edges/dup.toml': [
        '[[edges]]',
        'id = "dup-endpoint"',
        'from = "square"',
        'to = "missing"',
        'time_cost = 1',
        '',
        '[[edges]]',
        'id = "dup-endpoint"',
        'from = "square"',
        'to = "inn"',
        'time_cost = 1',
        '',
        '[[edges]]',
        'id = "bi"',
        'from = "square"',
        'to = "inn"',
        'time_cost = 1',
        'bidirectional = true',
        'condition = "bad"',
        '',
        '[[edges]]',
        'id = "bi:reverse"',
        'from = "inn"',
        'to = "square"',
        'time_cost = 1',
        '',
        '[[edges]]',
        'id = "dup-cost"',
        'from = "square"',
        'to = "inn"',
        'time_cost = 2',
        '',
        '[[edges]]',
        'id = "dup-cost"',
        'from = "square"',
        'to = "inn"',
        'time_cost = -1',
      ].join('\n'),
    }, 'demo', {
      validateCondition: expr => expr === 'bad'
        ? { ok: false, message: '条件非法', suggestion: '修正条件' }
        : { ok: true },
    })
    const errors = errorsOf(result.diagnostics)
    expect(errors.some(d => d.path === 'edges[0].to')).toBe(true)
    expect(errors.some(d => d.path === 'edges[1].id' && d.message.includes('冲突'))).toBe(true)
    expect(result.map.graph.getEdge('dup-endpoint')).toBeNull()
    expect(errors.some(d => d.path === 'edges[2].condition')).toBe(true)
    expect(errors.some(d => d.path === 'edges[3].id' && d.message.includes('冲突'))).toBe(true)
    expect(errors.some(d => d.path === 'edges[3].id' && d.message.includes('bi:reverse'))).toBe(true)
    expect(result.map.graph.getEdge('bi:forward')).toBeNull()
    expect(result.map.graph.getEdge('bi:reverse')).toBeNull()
    expect(errors.some(d => d.path === 'edges[5].time_cost')).toBe(true)
    expect(errors.some(d => d.path === 'edges[5].id' && d.message.includes('冲突'))).toBe(true)
    expect(result.map.graph.edges().filter(e => e.id === 'dup-cost')).toHaveLength(1)
    expect(result.map.graph.getEdge('dup-cost')?.timeCost).toBe(2)
  })

  it('双向边同时占用基础 id 与展开 id，任意声明顺序都冲突', () => {
    const places = [
      '[[places]]', 'id = "a"', 'name = "甲"', 'type = "room"', '',
      '[[places]]', 'id = "b"', 'name = "乙"', 'type = "room"',
    ].join('\n')
    const compileEdges = (edges: string) => compileMap({
      '/mods/demo/maps/places/base.toml': places,
      '/mods/demo/maps/edges/e.toml': edges,
    }, 'demo', { validateCondition: () => ({ ok: true }) })

    const bidirThenBase = compileEdges([
      '[[edges]]', 'id = "x"', 'from = "a"', 'to = "b"', 'time_cost = 1', 'bidirectional = true', '',
      '[[edges]]', 'id = "x"', 'from = "b"', 'to = "a"', 'time_cost = 1',
    ].join('\n'))
    const errors1 = errorsOf(bidirThenBase.diagnostics)
    expect(errors1.some(d => d.path === 'edges[1].id' && d.message.includes('冲突') && d.message.includes('x'))).toBe(true)
    expect(bidirThenBase.map.graph.edges().map(e => e.id)).toEqual(['x:forward', 'x:reverse'])

    const baseThenBidir = compileEdges([
      '[[edges]]', 'id = "x"', 'from = "a"', 'to = "b"', 'time_cost = 1', '',
      '[[edges]]', 'id = "x"', 'from = "b"', 'to = "a"', 'time_cost = 1', 'bidirectional = true',
    ].join('\n'))
    const errors2 = errorsOf(baseThenBidir.diagnostics)
    expect(errors2.some(d => d.path === 'edges[1].id' && d.message.includes('冲突') && d.message.includes('x'))).toBe(true)
    expect(baseThenBidir.map.graph.edges().map(e => e.id)).toEqual(['x'])

    const forwardThenBidir = compileEdges([
      '[[edges]]', 'id = "x:forward"', 'from = "a"', 'to = "b"', 'time_cost = 1', '',
      '[[edges]]', 'id = "x"', 'from = "b"', 'to = "a"', 'time_cost = 1', 'bidirectional = true',
    ].join('\n'))
    expect(errorsOf(forwardThenBidir.diagnostics).some(d => d.path === 'edges[1].id' && d.message.includes('冲突'))).toBe(true)
    expect(forwardThenBidir.map.graph.edges().map(e => e.id)).toEqual(['x:forward'])
  })

  it('旧地图路径产生迁移错误且不加载', () => {
    const result = compileMap({
      '/mods/demo/maps/locations/map.toml': '[[locations]]\nid = "a"\nname = "甲"\n',
      '/mods/demo/maps/graph/g.toml': '[[edges]]\nfrom = "a"\nto = "a"\n',
      '/mods/demo/maps/layout/town.json': '{}',
    }, 'demo', { validateCondition: () => ({ ok: true }) })
    const errors = result.diagnostics.filter(d => d.severity === 'error')
    expect(errors.map(d => d.file)).toEqual([
      '/mods/demo/maps/graph/g.toml',
      '/mods/demo/maps/layout/town.json',
      '/mods/demo/maps/locations/map.toml',
    ])
    const byFile = new Map(errors.map(d => [d.file, d]))
    expect(byFile.get('/mods/demo/maps/locations/map.toml')?.suggestion).toContain('maps/places/')
    expect(byFile.get('/mods/demo/maps/locations/map.toml')?.suggestion).toContain('maps/regions/')
    expect(byFile.get('/mods/demo/maps/graph/g.toml')?.suggestion).toContain('maps/edges/')
    expect(byFile.get('/mods/demo/maps/layout/town.json')?.suggestion).toContain('maps/layout/*.toml')
    expect(result.map.catalog.placeMap.size).toBe(0)
  })
})
