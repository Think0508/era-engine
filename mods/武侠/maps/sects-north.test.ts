import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, curatedEdgeBases, planFor, routeLeg, TRAVELERS } from './test-helpers'

const map = compileWuxiaMap().map

describe('北地/中原门派与入口', () => {
  it('区域目标解析到默认入口', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'shaolin_region')).toEqual({
      ok: true,
      destination: 'shaolin_shaoshi_trail',
      legs: [routeLeg('luoyang', 'songshan_mountain', 120), routeLeg('songshan_mountain', 'shaolin_shaoshi_trail', 120)],
      totalMinutes: 240,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'xiangyang', 'wudang_region')).toMatchObject({ ok: true, destination: 'wudang_jiejian_pool', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'yanmenguan', 'heimuya_region')).toMatchObject({ ok: true, destination: 'heimuya_gorilla_beach', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.gumu_member, 'zhongnan_mountain', 'gumu_region')).toMatchObject({ ok: true, destination: 'gumu_gate', totalMinutes: 120 })
  })

  it('华山全量内部路线（含弟子寝房）、单点入口与 region 不可作起点', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_trail', 'huashan_zhidian')).toEqual({
      ok: true,
      destination: 'huashan_zhidian',
      legs: [
        routeLeg('huashan_trail', 'huashan_yuntai_peak', 15),
        routeLeg('huashan_yuntai_peak', 'huashan_juebi', 15),
        routeLeg('huashan_juebi', 'huashan_zhidian', 15),
      ],
      totalMinutes: 45,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'wangwu_mountain')).toMatchObject({ ok: true, totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'shaolin_region', 'wangwu_mountain')).toEqual({ ok: false, reason: 'invalid_origin' })
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('huashan_')).length).toBe(17)
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_training_ground', 'huashan_dizi_dorm')).toEqual({
      ok: true,
      destination: 'huashan_dizi_dorm',
      legs: [routeLeg('huashan_training_ground', 'huashan_dizi_dorm', 15, true)],
      totalMinutes: 15,
    })
  })

  it('华山新增 10 个地点与 13 条原图边完整，金蛇秘洞 45 分钟可达', () => {
    const newPlaces: Record<string, string> = {
      huashan_zhengqixuan: '正气轩',
      huashan_pubu: '瀑布',
      huashan_chaoyang_peak: '朝阳峰',
      huashan_chufang: '厨房',
      huashan_yuebuqun_residence: '岳不群居',
      huashan_yuntai_peak: '云台峰',
      huashan_juebi: '华山绝壁',
      huashan_jinshe_cave: '金蛇秘洞',
      huashan_lianhua_peak: '莲花峰',
      huashan_zhidian: '华山之巅',
    }
    for (const [id, name] of Object.entries(newPlaces)) {
      expect(map.catalog.placeMap.get(id)).toMatchObject({ name, parent: 'huashan_region' })
    }
    expect(map.catalog.placeMap.get('huashan_lianhua_peak')?.tags).toContain('faction_jian')
    expect(map.catalog.placeMap.get('huashan_yuntai_peak')?.tags).toContain('faction_yin')
    expect(map.catalog.placeMap.get('huashan_juebi')?.tags).toContain('faction_yin')
    expect(map.catalog.placeMap.get('huashan_yuebuqun_residence')?.tags).toContain('faction_qi')
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_trail', 'huashan_jinshe_cave')).toMatchObject({ ok: true, totalMinutes: 45 })
  })

  it('擂鼓山保留天聋地哑谷/茅屋并补 CURATED 5 分钟边；茅屋具名权限生效', () => {
    expect(map.catalog.placeMap.get('leigushan_tianlong_diyagu')).toMatchObject({ name: '天聋地哑谷', parent: 'leigushan' })
    expect(map.catalog.placeMap.get('leigushan_maowu')).toMatchObject({ name: '茅屋', parent: 'leigushan' })
    expect(planFor(map, TRAVELERS.ordinary, 'songshan_mountain', 'leigushan')).toMatchObject({ ok: true, totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'leigushan', 'leigushan_tianlong_diyagu')).toEqual({
      ok: true,
      destination: 'leigushan_tianlong_diyagu',
      legs: [routeLeg('leigushan', 'leigushan_tianlong_diyagu', 5, true)],
      totalMinutes: 5,
    })
    const deniedMiaowu = planFor(map, TRAVELERS.ordinary, 'leigushan_tianlong_diyagu', 'leigushan_maowu')
    expect(deniedMiaowu).toMatchObject({ ok: false, reason: 'no_route', destination: 'leigushan_maowu' })
    if (!deniedMiaowu.ok) {
      expect(deniedMiaowu.obstacles).toEqual(expect.arrayContaining([{
        edgeId: routeLeg('leigushan_tianlong_diyagu', 'leigushan_maowu', 5, true).edgeId,
        destination: 'leigushan_maowu',
        condition: 'traveler.id == "wu_yazi" || traveler.id == "su_xinghe"',
      }]))
    }
    for (const actor of [TRAVELERS.wu_yazi, TRAVELERS.su_xinghe]) {
      expect(planFor(map, actor, 'leigushan_tianlong_diyagu', 'leigushan_maowu')).toEqual({
        ok: true,
        destination: 'leigushan_maowu',
        legs: [routeLeg('leigushan_tianlong_diyagu', 'leigushan_maowu', 5, true)],
        totalMinutes: 5,
      })
    }
    expect(curatedEdgeBases(map)).toEqual(expect.arrayContaining([
      'curated_leigushan_leigushan_tianlong_diyagu',
      'curated_leigushan_maowu_leigushan_tianlong_diyagu',
    ]))
  })

  it('少林寺 21 地点与全量内部边', () => {
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('shaolin_')).length).toBe(21)
    expect(planFor(map, TRAVELERS.ordinary, 'shaolin_shaoshi_trail', 'shaolin_zhikeyuan')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, TRAVELERS.ordinary, 'shaolin_shaoshi_trail', 'shaolin_daxiongbaodian')).toEqual({
      ok: true,
      destination: 'shaolin_daxiongbaodian',
      legs: [
        routeLeg('shaolin_shaoshi_trail', 'shaolin_zhikeyuan', 15),
        routeLeg('shaolin_zhikeyuan', 'shaolin_tianwangdian', 15),
        routeLeg('shaolin_tianwangdian', 'shaolin_daxiongbaodian', 15),
      ],
      totalMinutes: 45,
    })
  })

  it('嵩山派全量节点与 mermaid 边：朝天门到左冷禅居仅走 15 分钟内部边', () => {
    // 蓝本 851-886 行实际为 10 个地点、10 条 mermaid 边；最短路径为 7 段 105 分钟。
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('songshan_pai_')).length).toBe(10)
    const plan = planFor(map, TRAVELERS.ordinary, 'songshan_pai_chaotian_gate', 'songshan_pai_zuo_residence')
    expect(plan).toMatchObject({ ok: true, destination: 'songshan_pai_zuo_residence', totalMinutes: 105 })
    if (plan.ok) expect(plan.legs.every(leg => leg.timeCost === 15)).toBe(true)
  })

  it('武当派 8 地点、全真教 15 地点与指定区间成本', () => {
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('wudang_')).length).toBe(8)
    expect(planFor(map, TRAVELERS.ordinary, 'wudang_jiejian_pool', 'wudang_zixiaogong')).toMatchObject({ ok: true, totalMinutes: 30 })
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('quanzhen_')).length).toBe(15)
    expect(planFor(map, TRAVELERS.ordinary, 'quanzhen_chongyang_gate', 'quanzhen_sanqingdian')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, TRAVELERS.ordinary, 'quanzhen_back_mountain', 'quanzhen_back_stream')).toMatchObject({ ok: true, totalMinutes: 15 })
  })

  it('古墓派 9 地点与全量 mermaid 边，Task 6 权限与密道使最短路线经后山捷径', () => {
    // 蓝本 817-848 行实际为 9 个地点、8 条 mermaid 边；Task 6 的 15 分钟后山密道令墓门→空棺石室最短为 45 分钟。
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('gumu_')).length).toBe(9)
    const internalLegs = [
      routeLeg('gumu_gate', 'gumu_entrance_tunnel', 15),
      routeLeg('gumu_entrance_tunnel', 'gumu_living_room', 15),
      routeLeg('gumu_living_room', 'gumu_cold_jade_chamber', 15),
      routeLeg('gumu_cold_jade_chamber', 'gumu_coffin_chamber', 15),
    ]
    const internalEdges = internalLegs.map(leg => {
      const edge = map.graph.getEdge(leg.edgeId)
      expect(edge, leg.edgeId).toMatchObject({ from: leg.from, to: leg.to, timeCost: 15 })
      expect(edge?.file, leg.edgeId).toMatch(/\/maps\/edges\/gumu\.toml$/)
      return edge!
    })
    expect(internalEdges.reduce((sum, edge) => sum + edge.timeCost, 0)).toBe(60)
    expect(planFor(map, TRAVELERS.gumu_member, 'zhongnan_mountain', 'gumu_region')).toEqual({
      ok: true,
      destination: 'gumu_gate',
      legs: [routeLeg('zhongnan_mountain', 'gumu_gate', 120)],
      totalMinutes: 120,
    })
    for (const nonMember of [TRAVELERS.ordinary, TRAVELERS.stranger]) {
      expect(planFor(map, nonMember, 'gumu_gate', 'gumu_coffin_chamber')).toMatchObject({
        ok: false,
        reason: 'no_route',
        destination: 'gumu_coffin_chamber',
      })
      expect(planFor(map, nonMember, 'quanzhen_back_stream', 'gumu_coffin_chamber')).toMatchObject({
        ok: false,
        reason: 'no_route',
        destination: 'gumu_coffin_chamber',
      })
    }
    expect(planFor(map, TRAVELERS.gumu_member, 'gumu_gate', 'gumu_coffin_chamber')).toEqual({
      ok: true,
      destination: 'gumu_coffin_chamber',
      legs: [
        routeLeg('gumu_gate', 'quanzhen_back_mountain', 15),
        routeLeg('quanzhen_back_mountain', 'quanzhen_back_stream', 15),
        routeLeg('quanzhen_back_stream', 'gumu_coffin_chamber', 15),
      ],
      totalMinutes: 45,
    })
  })

  it('恒山派、泰山派、黑木崖地点数与内部路线', () => {
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('hengshan_north_')).length).toBe(8)
    expect(planFor(map, TRAVELERS.ordinary, 'hengshan_north_jinlong_gorge', 'hengshan_north_xuankongsi')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('taishan_')).length).toBe(9)
    expect(planFor(map, TRAVELERS.ordinary, 'taishan_gate', 'taishan_bixiaci')).toMatchObject({ ok: true, totalMinutes: 120 })
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('heimuya_')).length).toBe(16)
    expect(planFor(map, TRAVELERS.ordinary, 'heimuya_gorilla_beach', 'heimuya_shijieshandao')).toMatchObject({ ok: true, totalMinutes: 15 })
  })

  it('9 个单点入口与 8 个门派入口均以 120 分钟原图主干边接入', () => {
    const entries: Array<[string, string, string]> = [
      ['qingliang_temple', '清凉寺', 'yanmenguan'],
      ['wangwu_mountain', '王屋山', 'luoyang'],
      ['feima_escort', '飞马镖局', 'changan'],
      ['shangjia_fort', '商家堡', 'shandong'],
      ['jinguo', '金国', 'yanjing'],
      ['manqing', '满清', 'changbaishan'],
      ['tianlong_sect', '天龙门', 'changbaishan'],
      ['shenlong_island', '神龙岛', 'changbaishan'],
      ['xixia', '西夏', 'lingzhou'],
    ]
    for (const [id, name, hub] of entries) {
      expect(map.catalog.placeMap.get(id)).toMatchObject({ name })
      expect(map.catalog.placeMap.get(id)?.parent).toBeNull()
      expect(planFor(map, TRAVELERS.ordinary, hub, id)).toMatchObject({ ok: true, destination: id, totalMinutes: 120 })
    }
    const regionEntries: Array<[string, string]> = [
      ['xiangyang', 'wudang_jiejian_pool'],
      ['songshan_mountain', 'shaolin_shaoshi_trail'],
      ['songshan_mountain', 'songshan_pai_chaotian_gate'],
      ['zhongnan_mountain', 'quanzhen_chongyang_gate'],
      ['zhongnan_mountain', 'gumu_gate'],
      ['yanmenguan', 'hengshan_north_jinlong_gorge'],
      ['shandong', 'taishan_gate'],
      ['yanmenguan', 'heimuya_gorilla_beach'],
    ]
    for (const [hub, entry] of regionEntries) {
      const actor = entry === 'gumu_gate' ? TRAVELERS.gumu_member : TRAVELERS.ordinary
      expect(planFor(map, actor, hub, entry)).toMatchObject({ ok: true, destination: entry, totalMinutes: 120 })
    }
  })
})
