import { describe, expect, it } from 'vitest'
import { compileMap } from './compile'
import { MapCatalog } from './catalog'
import { NavigationGraph } from './graph'
import { validateNavigationCondition } from './conditions'
import { planRoute, type NavigationRuntime } from './navigation'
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
    // 同一条 e-bt 被检查两次，但障碍只能记录一项。
    expect(evaluations).toBe(2)
    expect(plan).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 't',
      obstacles: [{ edgeId: 'e-bt', destination: 't', condition: 'traveler.talents.fly == 1' }],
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
})
