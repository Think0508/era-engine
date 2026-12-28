import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, curatedEdgeBases, planFor, routeLeg, TRAVELERS } from './test-helpers'

const map = compileWuxiaMap().map

describe('世界主干', () => {
  it('样本地点与保留的剑冢/嘉兴/铁枪庙存在，仅蓝本自身排除项不在图中', () => {
    expect(map.catalog.getPlace('songshan_mountain')?.name).toBe('嵩山')
    expect(map.catalog.getPlace('hangzhou_seaside')?.parent).toBe('hangzhou')
    expect(map.catalog.placeMap.get('xiangyang_sword_tomb')).toMatchObject({ name: '剑冢', parent: 'xiangyang_outskirts' })
    expect(map.catalog.placeMap.get('gusu_jiaxing')).toMatchObject({ name: '嘉兴', parent: 'gusu' })
    expect(map.catalog.placeMap.get('gusu_jiaxing_tieqiang_temple')).toMatchObject({ name: '铁枪庙', parent: 'gusu_jiaxing' })
    for (const name of ['辽国', '天门']) {
      expect([...map.catalog.placeMap.values()].some(p => p.name === name), name).toBe(false)
    }
  })

  it('主干原图路径成本符合 120/30 约定与稳定边顺序', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'yanjing')).toEqual({
      ok: true,
      destination: 'yanjing',
      legs: [routeLeg('luoyang', 'taihang_road', 30), routeLeg('taihang_road', 'yanjing', 30)],
      totalMinutes: 60,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'changan', 'dali')).toEqual({
      ok: true,
      destination: 'dali',
      legs: [
        routeLeg('changan', 'shudao', 30),
        routeLeg('shudao', 'chengdu', 30),
        routeLeg('chengdu', 'qingxi_road', 30),
        routeLeg('qingxi_road', 'dali', 30),
      ],
      totalMinutes: 120,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'chengdu')).toMatchObject({ ok: true, totalMinutes: 180 })
  })

  it('城市子地点/剑冢/嘉兴/铁枪庙只走 curated_ 5 分钟边', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'hangzhou', 'hangzhou_seaside')).toEqual({
      ok: true,
      destination: 'hangzhou_seaside',
      legs: [routeLeg('hangzhou', 'hangzhou_seaside', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'xiangyang', 'xiangyang_sword_tomb')).toEqual({
      ok: true,
      destination: 'xiangyang_sword_tomb',
      legs: [
        routeLeg('xiangyang', 'xiangyang_outskirts', 5, true),
        routeLeg('xiangyang_outskirts', 'xiangyang_sword_tomb', 5, true),
      ],
      totalMinutes: 10,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'gusu', 'gusu_jiaxing_tieqiang_temple')).toEqual({
      ok: true,
      destination: 'gusu_jiaxing_tieqiang_temple',
      legs: [
        routeLeg('gusu', 'gusu_jiaxing', 5, true),
        routeLeg('gusu_jiaxing', 'gusu_jiaxing_tieqiang_temple', 5, true),
      ],
      totalMinutes: 10,
    })
    const curated = curatedEdgeBases(map)
    expect(curated).toEqual(expect.arrayContaining([
      'curated_xiangyang_outskirts_xiangyang_sword_tomb',
      'curated_gusu_gusu_jiaxing',
      'curated_gusu_jiaxing_gusu_jiaxing_tieqiang_temple',
    ]))
    expect(curated.every(id => id.startsWith('curated_'))).toBe(true)
  })
})
