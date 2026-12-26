import { describe, expect, it } from 'vitest'
import type { GameContext } from '../../src/core/types'
import { compileMap } from '../../src/plugins/map-system/compile'
import { validateNavigationCondition } from '../../src/plugins/map-system/conditions'
import type { NavigationRuntime } from '../../src/plugins/map-system/navigation'
import { createStaticNavigationRuntime, diagnoseRoute, formatRouteDiagnosis } from './route-diagnostic'

const validateCondition = (expr: string) => ({ ok: validateNavigationCondition(expr).ok })

function buildMap() {
  return compileMap({
    '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "广场"\ntype = "town"\nparent = "town"\n',
    '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "塔"\ntype = "tower"\n',
    '/mods/demo/maps/regions/a.toml': '[[regions]]\nid = "town"\nname = "城镇"\ndefault_entry = "a"\n',
    '/mods/demo/maps/edges/a.toml': [
      '[[edges]]',
      'id = "a-b"',
      'from = "a"',
      'to = "b"',
      'time_cost = 7',
      'condition = "traveler.talents.fly >= 1"',
      'blocked_message = "需要轻功"',
      '',
      '[[edges]]',
      'id = "a-b-walk"',
      'from = "a"',
      'to = "b"',
      'time_cost = 20',
      'condition = "traveler.talents.fly >= 2"',
      'blocked_message = "仍需要轻功"',
      '',
      '[[edges]]',
      'id = "b-a"',
      'from = "b"',
      'to = "a"',
      'time_cost = 7',
    ].join('\n'),
  }, 'demo', { validateCondition }).map
}

function buildAccessMap() {
  return compileMap({
    '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "广场"\ntype = "town"\n',
    '/mods/demo/maps/places/b.toml': [
      '[[places]]',
      'id = "b"',
      'name = "密室"',
      'type = "room"',
      'access_condition = "traveler.talents.key >= 1"',
    ].join('\n'),
    '/mods/demo/maps/edges/a.toml': [
      '[[edges]]',
      'id = "a-b"',
      'from = "a"',
      'to = "b"',
      'time_cost = 4',
      'blocked_message = "需要钥匙"',
    ].join('\n'),
  }, 'demo', { validateCondition }).map
}

function buildParallelMap() {
  return compileMap({
    '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "广场"\ntype = "town"\n',
    '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "塔"\ntype = "tower"\n',
    '/mods/demo/maps/edges/a.toml': [
      '[[edges]]',
      'id = "z-slow"',
      'from = "a"',
      'to = "b"',
      'time_cost = 12',
      '',
      '[[edges]]',
      'id = "b-open"',
      'from = "a"',
      'to = "b"',
      'time_cost = 9',
      '',
      '[[edges]]',
      'id = "c-zero"',
      'from = "a"',
      'to = "b"',
      'time_cost = 0',
      'condition = "traveler.talents.fly >= 1"',
      'blocked_message = "需要轻功"',
      '',
      '[[edges]]',
      'id = "a-zero"',
      'from = "a"',
      'to = "b"',
      'time_cost = 0',
      'condition = "traveler.talents.fly >= 1"',
      'blocked_message = "需要轻功"',
    ].join('\n'),
  }, 'demo', { validateCondition }).map
}

function buildActorTimeMap() {
  return compileMap({
    '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "广场"\ntype = "town"\n',
    '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "塔"\ntype = "tower"\n',
    '/mods/demo/maps/edges/a.toml': [
      '[[edges]]',
      'id = "a-b"',
      'from = "a"',
      'to = "b"',
      'time_cost = 2',
      'condition = "traveler.id == \\"hero\\" && player.talents.fly == 1 && game.time.hour == 21"',
      'blocked_message = "时辰或身份不符"',
    ].join('\n'),
  }, 'demo', { validateCondition }).map
}

function buildIsolatedMap() {
  return compileMap({
    '/mods/demo/maps/places/a.toml': '[[places]]\nid = "a"\nname = "广场"\ntype = "town"\n',
    '/mods/demo/maps/places/b.toml': '[[places]]\nid = "b"\nname = "塔"\ntype = "tower"\n',
  }, 'demo', { validateCondition }).map
}

describe('diagnoseRoute', () => {
  it('成功时返回带名称/条件/阻挡文本的分段路线', () => {
    const map = buildMap()
    const result = diagnoseRoute(map, {
      actorId: 'player', from: 'a', target: 'b', atMinutes: 480,
      traveler: { id: 'player', talents: { fly: 2 } }, player: { id: 'player', talents: { fly: 0 } },
    })
    expect(result).toMatchObject({
      ok: true, from: 'a', fromName: '广场', target: 'b', targetName: '塔',
      destination: 'b', destinationName: '塔', totalMinutes: 7,
    })
    expect(result.legs).toEqual([{
      edgeId: 'a-b', from: 'a', fromName: '广场', to: 'b', toName: '塔',
      timeCost: 7, condition: 'traveler.talents.fly >= 1', blockedMessage: '需要轻功',
    }])
    const text = formatRouteDiagnosis(result)
    expect(text).toContain('路线：广场 (a) → 塔 (b)')
    expect(text).toContain('结果：可达；目的地 塔（b）；总耗时 7 分钟')
    expect(text).toContain('条件：traveler.talents.fly >= 1')
    expect(text).toContain('阻挡提示：需要轻功')
  })

  it('失败时返回原因与带完整条件的障碍列表；区域目标解析到默认入口', () => {
    const map = buildMap()
    const blocked = diagnoseRoute(map, {
      actorId: 'player', from: 'a', target: 'b', atMinutes: 480,
      traveler: { id: 'player', talents: { fly: 0 } }, player: { id: 'player', talents: { fly: 0 } },
    })
    expect(blocked.ok).toBe(false)
    expect(blocked.reason).toBe('no_route')
    expect(blocked.obstacles?.map((o) => o.edgeId)).toEqual(['a-b', 'a-b-walk'])
    expect(blocked.obstacles?.[0]).toMatchObject({
      destination: 'b', destinationName: '塔', condition: 'traveler.talents.fly >= 1', message: '需要轻功',
    })
    const text = formatRouteDiagnosis(blocked)
    expect(text).toContain('结果：不可达（no_route）')
    expect(text).toContain('条件：traveler.talents.fly >= 1')
    expect(text).toContain('提示：需要轻功')

    const viaRegion = diagnoseRoute(map, {
      actorId: 'player', from: 'b', target: 'town', atMinutes: 480,
      traveler: { id: 'player', talents: { fly: 2 } },
    })
    expect(viaRegion).toMatchObject({ ok: true, targetName: '城镇', destination: 'a', destinationName: '广场', totalMinutes: 7 })
  })

  it('无效起点/目标返回结构化 reason；非法 atMinutes 抛 RangeError', () => {
    const map = buildMap()
    expect(diagnoseRoute(map, { actorId: 'player', from: 'ghost', target: 'b', atMinutes: 0 })).toMatchObject({ ok: false, reason: 'invalid_origin' })
    expect(diagnoseRoute(map, { actorId: 'player', from: 'a', target: 'ghost', atMinutes: 0 })).toMatchObject({ ok: false, reason: 'invalid_target' })
    expect(() => diagnoseRoute(map, { actorId: 'player', from: 'a', target: 'b', atMinutes: -1 })).toThrow(RangeError)
    for (const invalid of [1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => diagnoseRoute(map, { actorId: 'player', from: 'a', target: 'b', atMinutes: invalid })).toThrow(RangeError)
      expect(() => createStaticNavigationRuntime({ actorId: 'player', atMinutes: invalid })).toThrow(RangeError)
    }
  })

  it('目标地点 access_condition 失败时输出完整访问条件与边 blocked_message', () => {
    const map = buildAccessMap()
    const blocked = diagnoseRoute(map, {
      actorId: 'player', from: 'a', target: 'b', atMinutes: 480,
      traveler: { id: 'player', talents: { key: 0 } },
    })
    expect(blocked).toMatchObject({
      ok: false, reason: 'no_route', destination: 'b', destinationName: '密室',
    })
    expect(blocked.obstacles).toEqual([{
      edgeId: 'a-b',
      destination: 'b',
      destinationName: '密室',
      condition: 'traveler.talents.key >= 1',
      message: '需要钥匙',
    }])
    const text = formatRouteDiagnosis(blocked)
    expect(text).toContain('结果：不可达（no_route）')
    expect(text).toContain('[阻碍] 边 a-b → 密室 (b) · 条件：traveler.talents.key >= 1 · 提示：需要钥匙')

    const open = diagnoseRoute(map, {
      actorId: 'player', from: 'a', target: 'b', atMinutes: 480,
      traveler: { id: 'player', talents: { key: 1 } },
    })
    expect(open).toMatchObject({ ok: true, totalMinutes: 4 })
    expect(open.legs).toEqual([{
      edgeId: 'a-b', from: 'a', fromName: '广场', to: 'b', toName: '密室',
      timeCost: 4, blockedMessage: '需要钥匙',
    }])
    expect(open.legs?.[0].condition).toBeUndefined()
  })

  it('平行边选择、零耗时与确定性输出；同地点路线为零段', () => {
    const map = buildParallelMap()
    const fallback = diagnoseRoute(map, {
      actorId: 'player', from: 'a', target: 'b', atMinutes: 480,
      traveler: { id: 'player', talents: { fly: 0 } },
    })
    expect(fallback).toMatchObject({ ok: true, totalMinutes: 9 })
    expect(fallback.legs?.map((leg) => leg.edgeId)).toEqual(['b-open'])

    const free = diagnoseRoute(map, {
      actorId: 'player', from: 'a', target: 'b', atMinutes: 480,
      traveler: { id: 'player', talents: { fly: 1 } },
    })
    expect(free).toMatchObject({ ok: true, totalMinutes: 0 })
    expect(free.legs?.map((leg) => leg.edgeId)).toEqual(['a-zero'])
    const freeAgain = diagnoseRoute(map, {
      actorId: 'player', from: 'a', target: 'b', atMinutes: 480,
      traveler: { id: 'player', talents: { fly: 1 } },
    })
    expect(formatRouteDiagnosis(free)).toBe(formatRouteDiagnosis(freeAgain))
    expect(formatRouteDiagnosis(free)).toContain('总耗时 0 分钟')
    expect(formatRouteDiagnosis(free)).toContain('[a-zero] 广场 (a) → 塔 (b) · 0 分钟')
    expect(formatRouteDiagnosis(free)).toContain('条件：traveler.talents.fly >= 1')
    expect(formatRouteDiagnosis(free)).toContain('阻挡提示：需要轻功')

    const same = diagnoseRoute(map, { actorId: 'player', from: 'a', target: 'a', atMinutes: 0 })
    expect(same).toMatchObject({ ok: true, destination: 'a', destinationName: '广场', totalMinutes: 0, legs: [] })
    expect(formatRouteDiagnosis(same)).toContain('结果：可达；目的地 广场（a）；总耗时 0 分钟')
  })

  it('精确使用 actor/时刻/player 条件，并允许注入自定义 runtime', () => {
    const map = buildActorTimeMap()
    const ok = diagnoseRoute(map, {
      actorId: 'hero', from: 'a', target: 'b', atMinutes: 1260,
      player: { id: 'player', talents: { fly: 1 } },
    })
    expect(ok).toMatchObject({ ok: true, actorId: 'hero', atMinutes: 1260, totalMinutes: 2 })
    const text = formatRouteDiagnosis(ok)
    expect(text).toContain('角色：hero；时刻：1260 分钟')

    const wrongActor = diagnoseRoute(map, {
      actorId: 'npc', from: 'a', target: 'b', atMinutes: 1260,
      player: { id: 'player', talents: { fly: 1 } },
    })
    expect(wrongActor).toMatchObject({ ok: false, reason: 'no_route' })
    expect(wrongActor.obstacles?.[0]).toMatchObject({
      edgeId: 'a-b',
      condition: 'traveler.id == "hero" && player.talents.fly == 1 && game.time.hour == 21',
      message: '时辰或身份不符',
    })

    const wrongTime = diagnoseRoute(map, {
      actorId: 'hero', from: 'a', target: 'b', atMinutes: 480,
      player: { id: 'player', talents: { fly: 1 } },
    })
    expect(wrongTime).toMatchObject({ ok: false, reason: 'no_route' })

    const denyRuntime: NavigationRuntime = {
      ...createStaticNavigationRuntime({
        actorId: 'player', atMinutes: 480, traveler: { id: 'player', talents: { fly: 2 } },
      }),
      evaluateCondition: () => false,
    }
    const denied = diagnoseRoute(
      buildMap(),
      { actorId: 'player', from: 'a', target: 'b', atMinutes: 480 },
      denyRuntime,
    )
    expect(denied).toMatchObject({ ok: false, reason: 'no_route' })
    expect(denied.obstacles?.map((obstacle) => obstacle.edgeId)).toEqual(['a-b', 'a-b-walk'])
  })

  it('无阻碍不可达与无效起点的格式化保持稳定', () => {
    const isolated = buildIsolatedMap()
    const noRoute = diagnoseRoute(isolated, { actorId: 'player', from: 'a', target: 'b', atMinutes: 0 })
    expect(noRoute).toEqual({
      ok: false,
      actorId: 'player',
      atMinutes: 0,
      from: 'a',
      fromName: '广场',
      target: 'b',
      targetName: '塔',
      destination: 'b',
      destinationName: '塔',
      reason: 'no_route',
    })
    expect('obstacles' in noRoute).toBe(false)
    const noRouteText = formatRouteDiagnosis(noRoute)
    expect(noRouteText).toContain('结果：不可达（no_route）')
    expect(noRouteText).not.toContain('[阻碍]')

    const map = buildMap()
    const badOrigin = diagnoseRoute(map, { actorId: 'player', from: 'ghost', target: 'b', atMinutes: 0 })
    expect(badOrigin).toMatchObject({ ok: false, reason: 'invalid_origin', fromName: null, targetName: '塔' })
    expect(badOrigin.destination).toBeUndefined()
    expect(formatRouteDiagnosis(badOrigin)).toContain('路线：ghost (ghost) → 塔 (b)')

    const badTarget = diagnoseRoute(map, { actorId: 'player', from: 'a', target: 'ghost', atMinutes: 0 })
    expect(badTarget).toMatchObject({ ok: false, reason: 'invalid_target', fromName: '广场', targetName: null })
    expect(formatRouteDiagnosis(badTarget)).toContain('路线：广场 (a) → ghost (ghost)')
  })
})

describe('createStaticNavigationRuntime', () => {
  it('默认提供以 actorId 为 id 的空旅行者与由 atMinutes 派生的上下文', () => {
    const runtime = createStaticNavigationRuntime({ actorId: 'hero', atMinutes: 1260 })
    expect(runtime.getTraveler('hero')).toEqual({
      id: 'hero', base: {}, talents: {}, abilities: {}, current_location: null,
    })
    expect(runtime.getTraveler('other')).toBeNull()
    const base = runtime.getBaseContext()
    expect(base.player).toBeNull()
    expect(base.location).toBeNull()
    expect(base.time).toEqual({ minute: 0, hour: 21, day: 1, month: 1, year: 0 })
    expect(base.scopes).toBeUndefined()
    expect(base.getEntity('character', 'hero')).toBeNull()
  })

  it('合并自定义旅行者缺省字段，并走正式 conditionEngine 求值', () => {
    const runtime = createStaticNavigationRuntime({
      actorId: 'hero',
      atMinutes: 1260,
      traveler: { talents: { fly: 2 } },
      player: { id: 'player', talents: { fly: 1 } },
      baseScopes: { turn: 3 },
    })
    expect(runtime.getTraveler('hero')).toMatchObject({
      id: 'hero',
      base: {},
      talents: { fly: 2 },
      abilities: {},
      current_location: null,
    })
    const base = runtime.getBaseContext()
    expect(base.player).toEqual({ id: 'player', talents: { fly: 1 } })
    expect(base.scopes).toEqual({ turn: 3 })
    const context: GameContext = {
      ...base,
      scopes: { ...base.scopes, traveler: { id: 'hero', talents: { fly: 2 } } },
    }
    expect(runtime.evaluateCondition('traveler.talents.fly >= 2 && player.talents.fly == 1', context)).toBe(true)
    expect(runtime.evaluateCondition('traveler.talents.fly >= 5 || game.time.hour < 20', context)).toBe(false)
  })
})
