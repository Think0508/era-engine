import { describe, expect, it } from 'vitest'
import { compileMap } from './compile'
import { MapCatalog } from './catalog'
import { NavigationGraph } from './graph'
import { createNavigationConditionContext, validateNavigationCondition } from './conditions'
import { planRoute, type NavigationRuntime, type RoutePlan } from './navigation'
import { gameTimeToTotalMinutes } from '../../core/game-context'
import { conditionEngine } from '../../core/condition-engine'
import type { CompiledMap, PlaceDef } from './model'

function compiled(files: Record<string, string>) {
  return compileMap(files, 'demo', {
    defaultEdgeTimeCost: 10,
    validateCondition: (expr) => {
      const check = validateNavigationCondition(expr)
      return { ok: check.ok, message: check.error, suggestion: '使用 traveler/origin/destination/game.time/player 条件字段' }
    },
  }).map
}

function runtime(traveler: any, player: any): NavigationRuntime {
  const base: any = {
    player,
    location: null,
    time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
    getEntity: (type: string, id: string) => {
      if (type !== 'character') return null
      if (id === 'player') return player
      if (id === 'traveler') return traveler
      return null
    },
  }
  return {
    getTraveler: (actorId) => (actorId === 'traveler' ? traveler : null),
    getBaseContext: () => base,
    evaluateCondition: (expr, ctx) => conditionEngine.evaluate(expr, ctx),
  }
}

function places(extraEdges: string): Record<string, string> {
  return {
    '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\ntags = ["public"]\nparent = "area"\n',
    '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\ntags = ["night"]\n',
    '/mods/demo/maps/places/c.toml': '[[places]]\nid = "c"\nname = "丙"\ntype = "room"\ntags = []\n',
    '/mods/demo/maps/regions/area.toml': '[[regions]]\nid = "area"\nname = "区"\ndefault_entry = "a"\n',
    '/mods/demo/maps/edges/e.toml': extraEdges,
  }
}

describe('planRoute', () => {
  it('区分 traveler 与 player 权限，校验 origin/destination/game.time', () => {
    const map = compiled({
      ...places(''),
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "a-b"',
        'from = "a"',
        'to = "b"',
        'time_cost = 3',
        'condition = "traveler.talents.fly == 1 && player.talents.fly == 0 && origin.id == \\"a\\" && destination.tags.night == true && game.time.hour >= 20"',
      ].join('\n'),
    })
    const flyer = { id: 'traveler', talents: { fly: 1 }, base: {} }
    const plainPlayer = { id: 'player', talents: {}, base: {} }
    const at = gameTimeToTotalMinutes({ minute: 0, hour: 20, day: 1, month: 1, year: 1 })
    const ok = planRoute(map, { actorId: 'traveler', from: 'a', target: 'b', atMinutes: at }, runtime(flyer, plainPlayer))
    expect(ok).toEqual({ ok: true, destination: 'b', legs: [{ edgeId: 'a-b', from: 'a', to: 'b', timeCost: 3 }], totalMinutes: 3 })
    const playerWithFly = { id: 'player', talents: { fly: 1 }, base: {} }
    const denied = planRoute(map, { actorId: 'traveler', from: 'a', target: 'b', atMinutes: at }, runtime(flyer, playerWithFly))
    expect(denied).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 'b',
      obstacles: [{ edgeId: 'a-b', destination: 'b', condition: 'traveler.talents.fly == 1 && player.talents.fly == 0 && origin.id == "a" && destination.tags.night == true && game.time.hour >= 20' }],
    })
    const wrongTime = planRoute(map, { actorId: 'traveler', from: 'a', target: 'b', atMinutes: at - 720 }, runtime(flyer, plainPlayer))
    expect(wrongTime.ok).toBe(false)
    if (!wrongTime.ok) expect(wrongTime.reason).toBe('no_route')
  })

  it('相同成本选稳定边/节点顺序，支持零成本环与区域目标', () => {
    const map = compiled(places([
      '[[edges]]',
      'id = "e-z"',
      'from = "a"',
      'to = "b"',
      'time_cost = 2',
      '',
      '[[edges]]',
      'id = "e-a"',
      'from = "a"',
      'to = "b"',
      'time_cost = 2',
      '',
      '[[edges]]',
      'id = "b-c"',
      'from = "b"',
      'to = "c"',
      'time_cost = 0',
      '',
      '[[edges]]',
      'id = "c-a"',
      'from = "c"',
      'to = "a"',
      'time_cost = 0',
      '',
      '[[edges]]',
      'id = "a-c-slow"',
      'from = "a"',
      'to = "c"',
      'time_cost = 2',
    ].join('\n')))
    const rt = runtime(null, { id: 'player', base: {} })
    const at = 0
    const plan = planRoute(map, { actorId: 'traveler', from: 'a', target: 'c', atMinutes: at }, rt)
    expect(plan).toEqual({
      ok: true,
      destination: 'c',
      legs: [
        { edgeId: 'e-a', from: 'a', to: 'b', timeCost: 2 },
        { edgeId: 'b-c', from: 'b', to: 'c', timeCost: 0 },
      ],
      totalMinutes: 2,
    })
    const region = planRoute(map, { actorId: 'traveler', from: 'b', target: 'area', atMinutes: at }, rt)
    expect(region).toEqual({
      ok: true,
      destination: 'a',
      legs: [
        { edgeId: 'b-c', from: 'b', to: 'c', timeCost: 0 },
        { edgeId: 'c-a', from: 'c', to: 'a', timeCost: 0 },
      ],
      totalMinutes: 0,
    })
    const startEq = planRoute(map, { actorId: 'traveler', from: 'a', target: 'a', atMinutes: at }, rt)
    expect(startEq).toEqual({ ok: true, destination: 'a', legs: [], totalMinutes: 0 })
    expect(planRoute(map, { actorId: 'traveler', from: 'area', target: 'c', atMinutes: at }, rt)).toEqual({ ok: false, reason: 'invalid_origin' })
    expect(planRoute(map, { actorId: 'traveler', from: 'a', target: 'missing', atMinutes: at }, rt)).toEqual({ ok: false, reason: 'invalid_target' })
  })

  it('失败时返回可达边界上的结构化阻碍、带上 blocked_message 并按 edgeId+condition 去重排序', () => {
    const map = compiled({
      ...places(''),
      '/mods/demo/maps/places/b.toml': [
        '[[places]]',
        'id = "b"',
        'name = "乙"',
        'type = "room"',
        'tags = ["night"]',
        'access_condition = "traveler.talents.key == 1"',
      ].join('\n'),
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "b-edge"',
        'from = "a"',
        'to = "b"',
        'time_cost = 1',
        'condition = "traveler.talents.fly == 1"',
        'blocked_message = "守卫封路"',
        '',
        '[[edges]]',
        'id = "a-b-open"',
        'from = "a"',
        'to = "b"',
        'time_cost = 1',
        'blocked_message = "密门需要钥匙"',
        '',
        '[[edges]]',
        'id = "b-c-zero"',
        'from = "b"',
        'to = "c"',
        'time_cost = 0',
        '',
        '[[edges]]',
        'id = "c-a-zero"',
        'from = "c"',
        'to = "a"',
        'time_cost = 0',
      ].join('\n'),
    })
    const rt = runtime({ id: 'traveler', talents: { fly: 0, key: 0 }, base: {} }, { id: 'player', base: {} })
    const plan = planRoute(map, { actorId: 'traveler', from: 'a', target: 'c', atMinutes: 0 }, rt)
    expect(plan).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 'c',
      obstacles: [
        { edgeId: 'a-b-open', destination: 'b', condition: 'traveler.talents.key == 1', message: '密门需要钥匙' },
        { edgeId: 'b-edge', destination: 'b', condition: 'traveler.talents.fly == 1', message: '守卫封路' },
      ],
    })
  })

  it('阻碍按 edgeId+condition 去重并按 edgeId、condition 升序，未声明 blocked_message 时省略 message', () => {
    const map = compiled({
      ...places(''),
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "z-block"',
        'from = "a"',
        'to = "b"',
        'time_cost = 1',
        'condition = "traveler.talents.fly == 1"',
        '',
        '[[edges]]',
        'id = "a-block-2"',
        'from = "a"',
        'to = "b"',
        'time_cost = 1',
        'condition = "traveler.talents.key == 1"',
        '',
        '[[edges]]',
        'id = "a-block-1"',
        'from = "a"',
        'to = "b"',
        'time_cost = 1',
        'condition = "traveler.talents.key == 1"',
        '',
        '[[edges]]',
        'id = "a-c"',
        'from = "a"',
        'to = "c"',
        'time_cost = 0',
        '',
        '[[edges]]',
        'id = "c-a"',
        'from = "c"',
        'to = "a"',
        'time_cost = 0',
        '',
        '[[edges]]',
        'id = "c-b"',
        'from = "c"',
        'to = "b"',
        'time_cost = 0',
        'condition = "traveler.talents.fly == 1"',
      ].join('\n'),
    })
    const rt = runtime({ id: 'traveler', talents: { fly: 0, key: 0 }, base: {} }, { id: 'player', base: {} })
    const plan = planRoute(map, { actorId: 'traveler', from: 'a', target: 'b', atMinutes: 0 }, rt)
    expect(plan).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 'b',
      obstacles: [
        { edgeId: 'a-block-1', destination: 'b', condition: 'traveler.talents.key == 1' },
        { edgeId: 'a-block-2', destination: 'b', condition: 'traveler.talents.key == 1' },
        { edgeId: 'c-b', destination: 'b', condition: 'traveler.talents.fly == 1' },
        { edgeId: 'z-block', destination: 'b', condition: 'traveler.talents.fly == 1' },
      ],
    })
  })

  it('同一节点因等成本更优 rank 二次展开时，同一阻碍只记录一次', () => {
    const map = compiled({
      ...places(''),
      '/mods/demo/maps/places/s.toml': '[[places]]\nid = "s"\nname = "起"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/z.toml': '[[places]]\nid = "z"\nname = "转"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/t.toml': '[[places]]\nid = "t"\nname = "终"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "e-sb"',
        'from = "s"',
        'to = "b"',
        'time_cost = 2',
        '',
        '[[edges]]',
        'id = "e-sa"',
        'from = "s"',
        'to = "a"',
        'time_cost = 2',
        '',
        '[[edges]]',
        'id = "e-az"',
        'from = "a"',
        'to = "z"',
        'time_cost = 0',
        '',
        '[[edges]]',
        'id = "e-zb"',
        'from = "z"',
        'to = "b"',
        'time_cost = 0',
        '',
        '[[edges]]',
        'id = "e-bt"',
        'from = "b"',
        'to = "t"',
        'time_cost = 1',
        'condition = "traveler.talents.fly == 1"',
      ].join('\n'),
    })
    const baseRt = runtime({ id: 'traveler', talents: { fly: 0 }, base: {} }, { id: 'player', base: {} })
    let evaluations = 0
    const rt: NavigationRuntime = {
      ...baseRt,
      evaluateCondition: (expr, ctx) => {
        evaluations++
        return baseRt.evaluateCondition(expr, ctx)
      },
    }
    const plan = planRoute(map, { actorId: 'traveler', from: 's', target: 't', atMinutes: 0 }, rt)
    // 路径 s->b 先以 rank [b, e-sb] 展开 b；随后 s->a->z->b 以等成本、更优 rank [a, ...] 再次展开 b，
    // 同一条 e-bt 在同一查询内复用条件结果，但障碍只能记录一项。
    expect(evaluations).toBe(1)
    expect(plan).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 't',
      obstacles: [{ edgeId: 'e-bt', destination: 't', condition: 'traveler.talents.fly == 1' }],
    })
  })

  it('同一地点因等成本更优 rank 二次展开时，目的地 access_condition 只求值一次', () => {
    const map = compiled({
      ...places(''),
      '/mods/demo/maps/places/s.toml': '[[places]]\nid = "s"\nname = "起"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/z.toml': '[[places]]\nid = "z"\nname = "转"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/t.toml': [
        '[[places]]',
        'id = "t"',
        'name = "终"',
        'type = "room"',
        'tags = []',
        'access_condition = "traveler.talents.fly == 1"',
      ].join('\n'),
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "e-sb"',
        'from = "s"',
        'to = "b"',
        'time_cost = 2',
        '',
        '[[edges]]',
        'id = "e-sa"',
        'from = "s"',
        'to = "a"',
        'time_cost = 2',
        '',
        '[[edges]]',
        'id = "e-az"',
        'from = "a"',
        'to = "z"',
        'time_cost = 0',
        '',
        '[[edges]]',
        'id = "e-zb"',
        'from = "z"',
        'to = "b"',
        'time_cost = 0',
        '',
        '[[edges]]',
        'id = "e-bt"',
        'from = "b"',
        'to = "t"',
        'time_cost = 1',
      ].join('\n'),
    })
    const baseRt = runtime({ id: 'traveler', talents: { fly: 0 }, base: {} }, { id: 'player', base: {} })
    let evaluations = 0
    const rt: NavigationRuntime = {
      ...baseRt,
      evaluateCondition: (expr, ctx) => {
        evaluations++
        return baseRt.evaluateCondition(expr, ctx)
      },
    }
    const plan = planRoute(map, { actorId: 'traveler', from: 's', target: 't', atMinutes: 0 }, rt)
    expect(evaluations).toBe(1)
    expect(plan).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 't',
      obstacles: [{ edgeId: 'e-bt', destination: 't', condition: 'traveler.talents.fly == 1' }],
    })
  })

  it('成功路线在目标成本确定后停止扩展更高成本节点，不触碰无关阻碍边', () => {
    const map = compiled({
      ...places(''),
      '/mods/demo/maps/places/s.toml': '[[places]]\nid = "s"\nname = "起"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/t.toml': '[[places]]\nid = "t"\nname = "终"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/d.toml': '[[places]]\nid = "d"\nname = "远"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/x.toml': '[[places]]\nid = "x"\nname = "外"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "e-st"',
        'from = "s"',
        'to = "t"',
        'time_cost = 1',
        '',
        '[[edges]]',
        'id = "e-sd"',
        'from = "s"',
        'to = "d"',
        'time_cost = 5',
        '',
        '[[edges]]',
        'id = "e-dx"',
        'from = "d"',
        'to = "x"',
        'time_cost = 1',
        'condition = "traveler.talents.key == 1"',
      ].join('\n'),
    })
    const baseRt = runtime({ id: 'traveler', talents: { key: 0 }, base: {} }, { id: 'player', base: {} })
    let evaluations = 0
    const rt: NavigationRuntime = {
      ...baseRt,
      evaluateCondition: (expr, ctx) => {
        evaluations++
        return baseRt.evaluateCondition(expr, ctx)
      },
    }
    const plan = planRoute(map, { actorId: 'traveler', from: 's', target: 't', atMinutes: 0 }, rt)
    expect(plan).toEqual({
      ok: true,
      destination: 't',
      legs: [{ edgeId: 'e-st', from: 's', to: 't', timeCost: 1 }],
      totalMinutes: 1,
    })
    expect(evaluations).toBe(0)
  })

  it('目标成本等于队列最小成本时继续处理，找到经由后续节点的等成本更优 rank 路线', () => {
    const map = compiled({
      ...places(''),
      '/mods/demo/maps/places/s.toml': '[[places]]\nid = "s"\nname = "起"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/z.toml': '[[places]]\nid = "z"\nname = "转"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/t.toml': '[[places]]\nid = "t"\nname = "终"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "e-st"',
        'from = "s"',
        'to = "t"',
        'time_cost = 2',
        '',
        '[[edges]]',
        'id = "e-sa"',
        'from = "s"',
        'to = "a"',
        'time_cost = 2',
        '',
        '[[edges]]',
        'id = "e-az"',
        'from = "a"',
        'to = "z"',
        'time_cost = 0',
        '',
        '[[edges]]',
        'id = "e-zt"',
        'from = "z"',
        'to = "t"',
        'time_cost = 0',
      ].join('\n'),
    })
    const rt = runtime(null, { id: 'player', base: {} })
    const plan = planRoute(map, { actorId: 'traveler', from: 's', target: 't', atMinutes: 0 }, rt)
    expect(plan).toEqual({
      ok: true,
      destination: 't',
      legs: [
        { edgeId: 'e-sa', from: 's', to: 'a', timeCost: 2 },
        { edgeId: 'e-az', from: 'a', to: 'z', timeCost: 0 },
        { edgeId: 'e-zt', from: 'z', to: 't', timeCost: 0 },
      ],
      totalMinutes: 2,
    })
  })

  it('零成本目标在队列仍含零成本节点时不提前截断，选择经由后续零成本节点更优 rank 路线', () => {
    const map = compiled({
      ...places(''),
      '/mods/demo/maps/places/s.toml': '[[places]]\nid = "s"\nname = "起"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/z.toml': '[[places]]\nid = "z"\nname = "转"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/t.toml': '[[places]]\nid = "t"\nname = "终"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "e-st"',
        'from = "s"',
        'to = "t"',
        'time_cost = 0',
        '',
        '[[edges]]',
        'id = "e-sa"',
        'from = "s"',
        'to = "a"',
        'time_cost = 0',
        '',
        '[[edges]]',
        'id = "e-az"',
        'from = "a"',
        'to = "z"',
        'time_cost = 0',
        '',
        '[[edges]]',
        'id = "e-zt"',
        'from = "z"',
        'to = "t"',
        'time_cost = 0',
      ].join('\n'),
    })
    const rt = runtime(null, { id: 'player', base: {} })
    const plan = planRoute(map, { actorId: 'traveler', from: 's', target: 't', atMinutes: 0 }, rt)
    expect(plan).toEqual({
      ok: true,
      destination: 't',
      legs: [
        { edgeId: 'e-sa', from: 's', to: 'a', timeCost: 0 },
        { edgeId: 'e-az', from: 'a', to: 'z', timeCost: 0 },
        { edgeId: 'e-zt', from: 'z', to: 't', timeCost: 0 },
      ],
      totalMinutes: 0,
    })
  })

  it('无路线时仍穷尽全部可达节点并返回高成本边界上的完整阻碍集合', () => {
    const map = compiled({
      ...places(''),
      '/mods/demo/maps/places/s.toml': '[[places]]\nid = "s"\nname = "起"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/x.toml': '[[places]]\nid = "x"\nname = "外"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/y.toml': '[[places]]\nid = "y"\nname = "远外"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/t.toml': '[[places]]\nid = "t"\nname = "终"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "e-sa"',
        'from = "s"',
        'to = "a"',
        'time_cost = 1',
        '',
        '[[edges]]',
        'id = "e-ax"',
        'from = "a"',
        'to = "x"',
        'time_cost = 1',
        'condition = "traveler.talents.key == 1"',
        '',
        '[[edges]]',
        'id = "e-sb"',
        'from = "s"',
        'to = "b"',
        'time_cost = 100',
        '',
        '[[edges]]',
        'id = "e-by"',
        'from = "b"',
        'to = "y"',
        'time_cost = 1',
        'condition = "traveler.talents.key == 2"',
      ].join('\n'),
    })
    const rt = runtime({ id: 'traveler', talents: { key: 0 }, base: {} }, { id: 'player', base: {} })
    const plan = planRoute(map, { actorId: 'traveler', from: 's', target: 't', atMinutes: 0 }, rt)
    expect(plan).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 't',
      obstacles: [
        { edgeId: 'e-ax', destination: 'x', condition: 'traveler.talents.key == 1' },
        { edgeId: 'e-by', destination: 'y', condition: 'traveler.talents.key == 2' },
      ],
    })
  })

  it('无路线时补算被更好路径延迟的条件边并纳入 obstacles', () => {
    const map = compiled({
      ...places(''),
      '/mods/demo/maps/places/s.toml': '[[places]]\nid = "s"\nname = "起"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/places/t.toml': '[[places]]\nid = "t"\nname = "终"\ntype = "room"\ntags = []\n',
      '/mods/demo/maps/edges/e.toml': [
        '[[edges]]',
        'id = "e-sa"',
        'from = "s"',
        'to = "a"',
        'time_cost = 1',
        '',
        '[[edges]]',
        'id = "e-sb"',
        'from = "s"',
        'to = "b"',
        'time_cost = 2',
        '',
        '[[edges]]',
        'id = "e-ab-slow"',
        'from = "a"',
        'to = "b"',
        'time_cost = 5',
        'condition = "traveler.talents.key == 1"',
      ].join('\n'),
    })
    const rt = runtime({ id: 'traveler', talents: { key: 0 }, base: {} }, { id: 'player', base: {} })
    const plan = planRoute(map, { actorId: 'traveler', from: 's', target: 't', atMinutes: 0 }, rt)
    expect(plan).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 't',
      obstacles: [
        { edgeId: 'e-ab-slow', destination: 'b', condition: 'traveler.talents.key == 1' },
      ],
    })
  })

  it('atMinutes 必须是非负整数', () => {
    const map = compiled(places(''))
    const rt = runtime(null, { id: 'player', base: {} })
    expect(() => planRoute(map, { actorId: 'traveler', from: 'a', target: 'b', atMinutes: -1 }, rt)).toThrow(RangeError)
    expect(() => planRoute(map, { actorId: 'traveler', from: 'a', target: 'b', atMinutes: 1.5 }, rt)).toThrow(RangeError)
  })

  it('拒绝手工构造 CompiledMap 的非有限/非整数/负边权', () => {
    const rt = runtime(null, { id: 'player', base: {} })
    const build = (timeCost: number): CompiledMap => {
      const places: PlaceDef[] = [
        { kind: 'place', id: 'a', name: '甲', type: 'room', tags: [], parent: null, file: 'hand-built' },
        { kind: 'place', id: 'b', name: '乙', type: 'room', tags: [], parent: null, file: 'hand-built' },
      ]
      return {
        catalog: new MapCatalog(places),
        graph: new NavigationGraph([{ id: 'bad-edge', from: 'a', to: 'b', timeCost, file: 'hand-built' }]),
        layouts: new Map(),
      }
    }
    const invalidCosts: number[] = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1.5,
      -1,
      -0.5,
      '5' as unknown as number,
    ]
    for (const cost of invalidCosts) {
      expect(
        () => planRoute(build(cost), { actorId: 'traveler', from: 'a', target: 'b', atMinutes: 0 }, rt),
        `timeCost=${String(cost)}`,
      ).toThrow(/边 'bad-edge' 的 timeCost 必须是非负整数/)
    }
    expect(planRoute(build(0), { actorId: 'traveler', from: 'a', target: 'b', atMinutes: 0 }, rt)).toEqual({
      ok: true,
      destination: 'b',
      legs: [{ edgeId: 'bad-edge', from: 'a', to: 'b', timeCost: 0 }],
      totalMinutes: 0,
    })
  })
})

function createLcg(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state
  }
}

function bellmanFord(
  nodeIds: readonly string[],
  edges: readonly { from: string; to: string; timeCost: number }[],
  from: string,
  target: string,
): number | null {
  const dist = new Map<string, number>()
  dist.set(from, 0)
  for (let round = 0; round < nodeIds.length - 1; round++) {
    let changed = false
    for (const edge of edges) {
      const base = dist.get(edge.from)
      if (base === undefined) continue
      const candidate = base + edge.timeCost
      const current = dist.get(edge.to)
      if (current === undefined || candidate < current) {
        dist.set(edge.to, candidate)
        changed = true
      }
    }
    if (!changed) break
  }
  return dist.get(target) ?? null
}

interface ReferenceEntry {
  nodeId: string
  cost: number
  rank: readonly string[]
}

function referenceCompareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function referenceCompareRanks(a: readonly string[], b: readonly string[]): number {
  const shared = Math.min(a.length, b.length)
  for (let i = 0; i < shared; i++) {
    const cmp = referenceCompareStrings(a[i], b[i])
    if (cmp !== 0) return cmp
  }
  return a.length - b.length
}

function referenceCompareEntries(a: ReferenceEntry, b: ReferenceEntry): number {
  if (a.cost !== b.cost) return a.cost - b.cost
  const byNode = referenceCompareStrings(a.nodeId, b.nodeId)
  if (byNode !== 0) return byNode
  return referenceCompareRanks(a.rank, b.rank)
}

/** 独立的穷尽式参考实现：不早停、不缓存，直接复刻原始语义。 */
function referencePlanRoute(map: CompiledMap, query: { actorId: string; from: string; target: string; atMinutes: number }, runtime: NavigationRuntime): RoutePlan {
  const targetPlace = map.catalog.resolvePlace(query.target)
  if (!targetPlace) return { ok: false, reason: 'invalid_target' }
  const from = query.from
  const destination = targetPlace.id
  if (from === destination) return { ok: true, destination, legs: [], totalMinutes: 0 }
  const base = runtime.getBaseContext()
  const traveler = runtime.getTraveler(query.actorId)
  const dist = new Map<string, number>()
  const bestRank = new Map<string, readonly string[]>()
  const prev = new Map<string, { node: string; edgeId: string }>()
  const expanded = new Set<string>()
  const obstacles = new Map<string, { edgeId: string; destination: string; condition: string; message?: string }>()
  const queue: ReferenceEntry[] = []
  dist.set(from, 0)
  bestRank.set(from, [])
  queue.push({ nodeId: from, cost: 0, rank: [] })
  while (queue.length > 0) {
    let bestIndex = 0
    for (let i = 1; i < queue.length; i++) {
      if (referenceCompareEntries(queue[i], queue[bestIndex]) < 0) bestIndex = i
    }
    const entry = queue.splice(bestIndex, 1)[0]
    const currentDist = dist.get(entry.nodeId)
    const currentRank = bestRank.get(entry.nodeId)
    if (currentDist === undefined || currentRank === undefined) continue
    if (entry.cost !== currentDist || referenceCompareRanks(entry.rank, currentRank) !== 0) continue
    const signature = `${entry.nodeId}\u0000${entry.cost}\u0000${entry.rank.join('\u0000')}`
    if (expanded.has(signature)) continue
    expanded.add(signature)
    for (const edge of map.graph.outgoing(entry.nodeId)) {
      const originPlace = map.catalog.getPlace(edge.from)
      const destinationPlace = map.catalog.getPlace(edge.to)
      if (!originPlace || !destinationPlace) continue
      let failedCondition: string | undefined
      let conditionContext: ReturnType<typeof createNavigationConditionContext> | undefined
      const getContext = () => {
        if (!conditionContext) {
          conditionContext = createNavigationConditionContext({
            base,
            traveler,
            origin: originPlace,
            destination: destinationPlace,
            atMinutes: query.atMinutes,
          })
        }
        return conditionContext
      }
      if (edge.condition !== undefined && !runtime.evaluateCondition(edge.condition, getContext())) {
        failedCondition = edge.condition
      }
      if (failedCondition === undefined && destinationPlace.accessCondition !== undefined) {
        if (!runtime.evaluateCondition(destinationPlace.accessCondition, getContext())) {
          failedCondition = destinationPlace.accessCondition
        }
      }
      if (failedCondition !== undefined) {
        const key = `${edge.id}\u0000${failedCondition}`
        if (!obstacles.has(key)) {
          const obstacle: { edgeId: string; destination: string; condition: string; message?: string } = {
            edgeId: edge.id,
            destination: edge.to,
            condition: failedCondition,
          }
          if (edge.blockedMessage !== undefined) obstacle.message = edge.blockedMessage
          obstacles.set(key, obstacle)
        }
        continue
      }
      const candidateCost = entry.cost + edge.timeCost
      const candidateRank = [...entry.rank, edge.to, edge.id]
      const existingCost = dist.get(edge.to)
      let better = false
      if (existingCost === undefined || candidateCost < existingCost) better = true
      else if (candidateCost === existingCost) {
        const existingRank = bestRank.get(edge.to)
        if (!existingRank || referenceCompareRanks(candidateRank, existingRank) < 0) better = true
      }
      if (!better) continue
      dist.set(edge.to, candidateCost)
      bestRank.set(edge.to, candidateRank)
      prev.set(edge.to, { node: entry.nodeId, edgeId: edge.id })
      queue.push({ nodeId: edge.to, cost: candidateCost, rank: candidateRank })
    }
  }
  const totalMinutes = dist.get(destination)
  if (totalMinutes === undefined) {
    const sortedObstacles = [...obstacles.values()].sort((a, b) => {
      const byEdge = referenceCompareStrings(a.edgeId, b.edgeId)
      if (byEdge !== 0) return byEdge
      return referenceCompareStrings(a.condition, b.condition)
    })
    const failure: RoutePlan = { ok: false, reason: 'no_route', destination }
    if (sortedObstacles.length > 0) failure.obstacles = sortedObstacles
    return failure
  }
  const reversed: { edgeId: string; from: string; to: string; timeCost: number }[] = []
  let cursor = destination
  while (cursor !== from) {
    const link = prev.get(cursor)!
    const edge = map.graph.getEdge(link.edgeId)!
    reversed.push({ edgeId: edge.id, from: edge.from, to: edge.to, timeCost: edge.timeCost })
    cursor = link.node
  }
  reversed.reverse()
  return { ok: true, destination, legs: reversed, totalMinutes }
}

describe('planRoute 差分与确定性', () => {
  it('10,000 次固定随机查询与 Bellman-Ford 最优成本一致且结果可重复', () => {
    const nodeCount = 32
    const edgeCount = 96
    const nodeIds = Array.from({ length: nodeCount }, (_, i) => `n${i}`)
    const rand = createLcg(0x5eed1234)
    const files: Record<string, string> = {}
    for (const id of nodeIds) {
      files[`/mods/demo/maps/places/${id}.toml`] = `[[places]]\nid = "${id}"\nname = "${id}"\ntype = "room"\ntags = []\n`
    }
    const edgeLines: string[] = []
    let edgeIndex = 0
    const pushEdge = (from: string, to: string, timeCost: number) => {
      if (edgeIndex > 0) edgeLines.push('')
      edgeLines.push(
        '[[edges]]',
        `id = "e-${String(edgeIndex).padStart(3, '0')}"`,
        `from = "${from}"`,
        `to = "${to}"`,
        `time_cost = ${timeCost}`,
      )
      edgeIndex++
    }
    for (let i = 0; i < nodeCount - 1; i++) {
      pushEdge(nodeIds[i], nodeIds[i + 1], rand() % 4)
    }
    while (edgeIndex < edgeCount) {
      const fromIdx = rand() % nodeCount
      let toIdx = rand() % nodeCount
      if (toIdx === fromIdx) toIdx = (toIdx + 1) % nodeCount
      pushEdge(nodeIds[fromIdx], nodeIds[toIdx], rand() % 7)
    }
    files['/mods/demo/maps/edges/random.toml'] = edgeLines.join('\n')
    const map = compileMap(files, 'demo', { defaultEdgeTimeCost: 10 }).map
    const edges = map.graph.edges()
    const rt = runtime(null, { id: 'player', base: {} })

    for (let q = 0; q < 10000; q++) {
      const from = nodeIds[rand() % nodeCount]
      const target = nodeIds[rand() % nodeCount]
      const query = { actorId: 'traveler', from, target, atMinutes: q }
      const expected = bellmanFord(nodeIds, edges, from, target)
      const plan = planRoute(map, query, rt)
      const repeat = planRoute(map, query, rt)
      expect(repeat).toEqual(plan)
      if (expected === null) {
        expect(plan).toEqual({ ok: false, reason: 'no_route', destination: target })
        continue
      }
      expect(plan.ok).toBe(true)
      if (!plan.ok) continue
      expect(plan.destination).toBe(target)
      expect(plan.totalMinutes).toBe(expected)
      let cursor = from
      let total = 0
      for (const leg of plan.legs) {
        const edge = map.graph.getEdge(leg.edgeId)
        expect(edge).not.toBeNull()
        expect(leg.from).toBe(cursor)
        expect(leg.from).toBe(edge!.from)
        expect(leg.to).toBe(edge!.to)
        expect(leg.timeCost).toBe(edge!.timeCost)
        total += leg.timeCost
        cursor = leg.to
      }
      expect(cursor).toBe(target)
      expect(total).toBe(plan.totalMinutes)
    }
  })

  it('随机图差分：早停结果与穷尽参考实现逐字段一致（含零成本环、条件、tie）', () => {
    const nodeCount = 36
    const nodeIds = Array.from({ length: nodeCount }, (_, i) => `n${i}`)
    const rand = createLcg(0xe4a7c0de)
    const files: Record<string, string> = {}
    for (let i = 0; i < nodeCount; i++) {
      const id = nodeIds[i]
      const tags = i === 10 ? 'tags = ["blocked"]' : 'tags = []'
      const access =
        i === 7
          ? 'access_condition = "traveler.talents.key == 1 && origin.id != \\"n5\\""\n'
          : i === 11
            ? 'access_condition = "traveler.talents.key >= 2"\n'
            : i === 17
              ? 'access_condition = "destination.tags.blocked != true"\n'
              : ''
      files[`/mods/demo/maps/places/${id}.toml`] =
        `[[places]]\nid = "${id}"\nname = "${id}"\ntype = "room"\n${tags}\n${access}`
    }
    const conditionPool = [
      'traveler.talents.key == 1',
      'traveler.talents.key >= 2',
      'origin.id == "n3"',
      'destination.tags.blocked != true',
      'game.time.minute < 30',
      'traveler.talents.key == 1 && origin.id != "n9"',
    ]
    const edgeLines: string[] = []
    let edgeIndex = 0
    const pushEdge = (from: string, to: string, timeCost: number, condition?: string, blockedMessage?: string) => {
      if (edgeIndex > 0) edgeLines.push('')
      edgeLines.push(
        '[[edges]]',
        `id = "e-${String(edgeIndex).padStart(3, '0')}"`,
        `from = "${from}"`,
        `to = "${to}"`,
        `time_cost = ${timeCost}`,
      )
      if (condition !== undefined) edgeLines.push(`condition = "${condition}"`)
      if (blockedMessage !== undefined) edgeLines.push(`blocked_message = "${blockedMessage}"`)
      edgeIndex++
    }
    for (let i = 0; i < nodeCount - 1; i++) {
      pushEdge(nodeIds[i], nodeIds[i + 1], rand() % 5)
    }
    while (edgeIndex < 150) {
      const fromIdx = rand() % nodeCount
      let toIdx = rand() % nodeCount
      if (toIdx === fromIdx) toIdx = (toIdx + 1) % nodeCount
      const condition = rand() % 5 === 0 ? conditionPool[rand() % conditionPool.length] : undefined
      const blockedMessage = condition !== undefined && rand() % 3 === 0 ? `阻塞-${edgeIndex}` : undefined
      pushEdge(nodeIds[fromIdx], nodeIds[toIdx], rand() % 5, condition, blockedMessage)
    }
    files['/mods/demo/maps/edges/random.toml'] = edgeLines.join('\n')
    const map = compiled(files)
    const rt = runtime({ id: 'traveler', talents: { key: 1 }, base: {} }, { id: 'player', base: {} })

    for (let q = 0; q < 240; q++) {
      const from = nodeIds[rand() % nodeCount]
      const target = nodeIds[rand() % nodeCount]
      const query = { actorId: 'traveler', from, target, atMinutes: rand() % 120 }
      const plan = planRoute(map, query, rt)
      const expected = referencePlanRoute(map, query, rt)
      expect(plan, `q=${q} ${from}->${target}`).toEqual(expected)
      expect(planRoute(map, query, rt)).toEqual(plan)
    }
  })
})
