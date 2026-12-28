import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, curatedEdgeBases, planFor, routeLeg, TRAVELERS } from './test-helpers'
import { apiSystem } from '../../../src/core/api'
import { entitySystem } from '../../../src/core/entity-system'
import { gameContext, gameTimeToTotalMinutes } from '../../../src/core/game-context'
import { modLoader } from '../../../src/core/mod-loader'
import { bootTestPlugins } from '../../../src/utils/test-helpers'

const map = compileWuxiaMap().map

describe('武侠垂直切片：洛阳/长安/华山派/蜀道', () => {
  it('region 不是 place，default_entry 是归属它的具体 place；切片保留弟子寝房与丐帮总舵', () => {
    expect(map.catalog.getPlace('huashan_region')).toBeNull()
    expect(map.catalog.getRegion('huashan_region')?.defaultEntry).toBe('huashan_trail')
    expect(map.catalog.resolvePlace('huashan_region')?.id).toBe('huashan_trail')
    expect(map.catalog.placeMap.get('luoyang_lvzhu_lane')?.name).toBe('绿竹巷')
    expect(map.catalog.placeMap.get('luoyang_jindao_mansion')?.name).toBe('金刀王府')
    expect(map.catalog.placeMap.get('luoyang_gaibang_hq')).toMatchObject({ name: '丐帮总舵', parent: 'luoyang' })
    expect(map.catalog.placeMap.get('huashan_dizi_dorm')).toMatchObject({ name: '弟子寝房', parent: 'huashan_region' })
    expect(curatedEdgeBases(map)).toEqual(expect.arrayContaining([
      'curated_huashan_dizi_dorm_huashan_training_ground',
      'curated_luoyang_luoyang_gaibang_hq',
      'curated_luoyang_luoyang_jindao_mansion',
      'curated_luoyang_luoyang_lvzhu_lane',
    ]))
  })

  it('目标为 region 解析到华山山道；洛阳/长安入口边存在', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'huashan_region')).toEqual({
      ok: true,
      destination: 'huashan_trail',
      legs: [routeLeg('luoyang', 'huashan_trail', 120)],
      totalMinutes: 120,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'changan', 'huashan_region')).toEqual({
      ok: true,
      destination: 'huashan_trail',
      legs: [routeLeg('changan', 'huashan_trail', 120)],
      totalMinutes: 120,
    })
  })

  it('跨区道路样例：长安→成都经蜀道 60 分钟，洛阳→成都 180 分钟', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'changan', 'chengdu')).toEqual({
      ok: true,
      destination: 'chengdu',
      legs: [routeLeg('changan', 'shudao', 30), routeLeg('shudao', 'chengdu', 30)],
      totalMinutes: 60,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'chengdu')).toMatchObject({ ok: true, totalMinutes: 180 })
  })

  it('显式边与 parent 分离：城市子地点 5 分钟，华山内部与弟子寝房 15 分钟', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'luoyang_jindao_mansion')).toEqual({
      ok: true,
      destination: 'luoyang_jindao_mansion',
      legs: [routeLeg('luoyang', 'luoyang_jindao_mansion', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'luoyang_lvzhu_lane')).toMatchObject({ ok: true, totalMinutes: 5 })
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'luoyang_gaibang_hq')).toEqual({
      ok: true,
      destination: 'luoyang_gaibang_hq',
      legs: [routeLeg('luoyang', 'luoyang_gaibang_hq', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_training_ground', 'huashan_dizi_dorm')).toEqual({
      ok: true,
      destination: 'huashan_dizi_dorm',
      legs: [routeLeg('huashan_training_ground', 'huashan_dizi_dorm', 15, true)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_trail', 'huashan_training_ground')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_trail', 'huashan_dizi_dorm')).toEqual({
      ok: true,
      destination: 'huashan_dizi_dorm',
      legs: [
        routeLeg('huashan_trail', 'huashan_training_ground', 15),
        routeLeg('huashan_training_ground', 'huashan_dizi_dorm', 15, true),
      ],
      totalMinutes: 30,
    })
  })

  it('受限的思过崖石洞：令狐冲 195 分钟可达，普通旅行者被 access_condition 阻挡', () => {
    expect(planFor(map, TRAVELERS.linghuchong, 'luoyang', 'huashan_sword_cliff_cave')).toEqual({
      ok: true,
      destination: 'huashan_sword_cliff_cave',
      legs: [
        routeLeg('luoyang', 'huashan_trail', 120),
        routeLeg('huashan_trail', 'huashan_training_ground', 15),
        routeLeg('huashan_training_ground', 'huashan_jade_maiden_peak', 15),
        routeLeg('huashan_jade_maiden_peak', 'huashan_luoyan_peak', 15),
        routeLeg('huashan_luoyan_peak', 'huashan_sword_cliff', 15),
        routeLeg('huashan_sword_cliff', 'huashan_sword_cliff_cave', 15),
      ],
      totalMinutes: 195,
    })
    const deniedCave = planFor(map, TRAVELERS.ordinary, 'huashan_sword_cliff', 'huashan_sword_cliff_cave')
    expect(deniedCave).toMatchObject({ ok: false, reason: 'no_route', destination: 'huashan_sword_cliff_cave' })
    if (!deniedCave.ok) {
      expect(deniedCave.obstacles?.filter(o => o.destination === 'huashan_sword_cliff_cave')).toEqual([{
        edgeId: routeLeg('huashan_sword_cliff', 'huashan_sword_cliff_cave', 15).edgeId,
        destination: 'huashan_sword_cliff_cave',
        condition: 'traveler.id == "fengqingyang" || traveler.id == "linghuchong"',
      }])
    }
    expect(planFor(map, TRAVELERS.fengqingyang, 'huashan_sword_cliff', 'huashan_sword_cliff_cave').ok).toBe(true)
  })
})

describe('武侠模组真实加载与新游戏落位', () => {
  it('加载后玩家自动落位洛阳，并可经合法边导航移动', async () => {
    await bootTestPlugins('武侠')
    expect(modLoader.getMod()?.startingLocation).toBe('luoyang')
    const player = entitySystem.get('character', 'player') as any
    expect(player.current_location).toBe('luoyang')
    expect(gameContext.getContext().location?.id).toBe('luoyang')
    const at = gameTimeToTotalMinutes(gameContext.getContext().time)
    const plan = apiSystem.callSync('map', 'planRoute', {
      actorId: 'player',
      from: 'luoyang',
      target: 'huashan_region',
      atMinutes: at,
    })
    expect(plan).toMatchObject({ ok: true, destination: 'huashan_trail', totalMinutes: 120 })
    const moved = await apiSystem.call('map', 'movePlayer', { target: 'luoyang_jindao_mansion' })
    expect(moved).toMatchObject({ ok: true, method: 'travel', timeCost: 5, arrived: true })
    expect(player.current_location).toBe('luoyang_jindao_mansion')
  })
})
