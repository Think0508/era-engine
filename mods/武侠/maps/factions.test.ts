import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, curatedEdgeBases, planFor, routeLeg, TRAVELERS } from './test-helpers'

const { map, diagnostics } = compileWuxiaMap()

function placeIdsWithPrefix(prefix: string): string[] {
  return [...map.catalog.placeMap.values()].filter(p => p.id.startsWith(prefix)).map(p => p.id).sort()
}

function edgeBasesInFile(fileSuffix: string): string[] {
  const bases = new Set<string>()
  for (const edge of map.graph.edges()) {
    if (!edge.file.endsWith(fileSuffix)) continue
    bases.add(edge.id.replace(/:(forward|reverse)$/, ''))
  }
  return [...bases].sort()
}

describe('势力地点与三级房间', () => {
  it('编译无诊断，6 个势力 region 默认入口均为归属该 region 的 place', () => {
    expect(diagnostics).toEqual([])
    const expected: Array<[string, string]> = [
      ['mantuo_region', 'mantuo_camellia_garden'],
      ['meizhuang_region', 'meizhuang_front_gate'],
      ['piaomiao_region', 'piaomiao_foot'],
      ['jueqing_region', 'jueqing_valley_mouth'],
      ['xiake_region', 'xiake_beach'],
      ['menggu_region', 'menggu_desert'],
    ]
    for (const [regionId, entry] of expected) {
      expect(map.catalog.getRegion(regionId)?.defaultEntry, regionId).toBe(entry)
      expect(map.catalog.placeMap.get(entry)?.parent, entry).toBe(regionId)
    }
  })

  it('势力目标解析到默认入口，跨区成本符合约定', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'taihu_lake', 'mantuo_region')).toEqual({
      ok: true,
      destination: 'mantuo_camellia_garden',
      legs: [routeLeg('taihu_lake', 'mantuo_camellia_garden', 120)],
      totalMinutes: 120,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'hangzhou', 'meizhuang_region')).toEqual({
      ok: true,
      destination: 'meizhuang_front_gate',
      legs: [routeLeg('hangzhou', 'xihu_lake', 120), routeLeg('xihu_lake', 'meizhuang_front_gate', 120)],
      totalMinutes: 240,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'chengdu', 'jueqing_region')).toMatchObject({
      ok: true,
      destination: 'jueqing_valley_mouth',
      totalMinutes: 120,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'fuzhou', 'xiake_region')).toMatchObject({
      ok: true,
      destination: 'xiake_beach',
      totalMinutes: 120,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'tianshan', 'piaomiao_region')).toMatchObject({
      ok: true,
      destination: 'piaomiao_foot',
      totalMinutes: 120,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'zhangjiakou', 'menggu_region')).toMatchObject({
      ok: true,
      destination: 'menggu_desert',
      totalMinutes: 60,
    })
  })

  it('保留的浴池/蒙古 5 点/无量山系与三级点由 CURATED 边连通，计数正确', () => {
    expect(map.catalog.placeMap.get('mantuo_bathhouse')).toMatchObject({ name: '浴池', parent: 'mantuo_main_room' })
    expect(planFor(map, TRAVELERS.ordinary, 'mantuo_main_room', 'mantuo_bathhouse')).toEqual({
      ok: true,
      destination: 'mantuo_bathhouse',
      legs: [routeLeg('mantuo_main_room', 'mantuo_bathhouse', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'yanjing_outskirts', 'yanjing_wanyan_mansion')).toEqual({
      ok: true,
      destination: 'yanjing_wanyan_mansion',
      legs: [routeLeg('yanjing_outskirts', 'yanjing_wanyan_mansion', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'menggu_desert', 'menggu_cliff')).toEqual({
      ok: true,
      destination: 'menggu_cliff',
      legs: [routeLeg('menggu_desert', 'menggu_cliff', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'menggu_desert', 'menggu_khan_tent')).toEqual({
      ok: true,
      destination: 'menggu_khan_tent',
      legs: [
        routeLeg('menggu_desert', 'menggu_dwellings', 15, true),
        routeLeg('menggu_dwellings', 'menggu_noble_yurt', 15, true),
        routeLeg('menggu_noble_yurt', 'menggu_khan_tent', 15, true),
      ],
      totalMinutes: 45,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'luocha', 'menggu_desert')).toMatchObject({ ok: true, totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'wuliang_mountain', 'wuliang_sword_sect')).toMatchObject({ ok: true, totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'wuliang_sword_sect', 'wuliang_sword_sect_jianhugong')).toEqual({
      ok: true,
      destination: 'wuliang_sword_sect_jianhugong',
      legs: [routeLeg('wuliang_sword_sect', 'wuliang_sword_sect_jianhugong', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'wuliang_mountain', 'wuliang_valley')).toEqual({
      ok: true,
      destination: 'wuliang_valley',
      legs: [routeLeg('wuliang_mountain', 'wuliang_valley', 5, true)],
      totalMinutes: 5,
    })
    const deniedFudi = planFor(map, TRAVELERS.ordinary, 'wuliang_valley', 'wuliang_langhuan_fudi')
    expect(deniedFudi).toMatchObject({ ok: false, reason: 'no_route', destination: 'wuliang_langhuan_fudi' })
    if (!deniedFudi.ok) {
      expect(deniedFudi.obstacles).toEqual(expect.arrayContaining([{
        edgeId: routeLeg('wuliang_valley', 'wuliang_langhuan_fudi', 5, true).edgeId,
        destination: 'wuliang_langhuan_fudi',
        condition: 'traveler.id == "li_canghai" || traveler.id == "wu_yazi" || traveler.id == "li_qiushui" || traveler.id == "ding_chunqiu"',
      }]))
    }
    for (const actor of [TRAVELERS.li_canghai, TRAVELERS.wu_yazi]) {
      expect(planFor(map, actor, 'wuliang_valley', 'wuliang_langhuan_fudi')).toEqual({
        ok: true,
        destination: 'wuliang_langhuan_fudi',
        legs: [routeLeg('wuliang_valley', 'wuliang_langhuan_fudi', 5, true)],
        totalMinutes: 5,
      })
    }
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('mantuo_')).length).toBe(11)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('meizhuang_')).length).toBe(10)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('piaomiao_')).length).toBe(18)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('jueqing_')).length).toBe(17)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('xiake_')).length).toBe(9)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('menggu_')).length).toBe(5)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('wuliang_')).length).toBe(7)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('wuliang_sword_sect')).length).toBe(4)
    expect(curatedEdgeBases(map)).toEqual(expect.arrayContaining([
      'curated_mantuo_bathhouse_mantuo_main_room',
      'curated_menggu_cliff_menggu_desert',
      'curated_menggu_desert_menggu_dwellings',
      'curated_menggu_dwellings_menggu_noble_yurt',
      'curated_menggu_khan_tent_menggu_noble_yurt',
      'curated_piaomiao_cliff_piaomiao_tiesuoguqiao',
      'curated_wuliang_mountain_wuliang_valley',
      'curated_wuliang_langhuan_fudi_wuliang_valley',
      'curated_wuliang_sword_sect_wuliang_sword_sect_yubi',
      'curated_wuliang_sword_sect_wuliang_sword_sect_jianhu',
      'curated_wuliang_sword_sect_wuliang_sword_sect_jianhugong',
      'curated_yanjing_outskirts_yanjing_wanyan_mansion',
    ]))
  })

  it('曼陀山庄 mermaid 11 地点 11 边，山茶花圃经云锦楼到厅堂 30，后花园到琅嬛玉洞 15', () => {
    expect(placeIdsWithPrefix('mantuo_')).toEqual([
      'mantuo_back_garden',
      'mantuo_bathhouse',
      'mantuo_camellia_garden',
      'mantuo_chufang',
      'mantuo_dongxiang',
      'mantuo_guifang',
      'mantuo_langhuan_cave',
      'mantuo_main_room',
      'mantuo_tingtang',
      'mantuo_xixiang',
      'mantuo_yunjinlou',
    ])
    expect(edgeBasesInFile('/maps/edges/mantuo.toml').length).toBe(11)
    expect(planFor(map, TRAVELERS.ordinary, 'mantuo_camellia_garden', 'mantuo_tingtang')).toEqual({
      ok: true,
      destination: 'mantuo_tingtang',
      legs: [
        routeLeg('mantuo_camellia_garden', 'mantuo_yunjinlou', 15),
        routeLeg('mantuo_yunjinlou', 'mantuo_tingtang', 15),
      ],
      totalMinutes: 30,
    })
    expect(planFor(map, TRAVELERS.wang_yuyan, 'mantuo_back_garden', 'mantuo_langhuan_cave')).toEqual({
      ok: true,
      destination: 'mantuo_langhuan_cave',
      legs: [routeLeg('mantuo_back_garden', 'mantuo_langhuan_cave', 15)],
      totalMinutes: 15,
    })
    expect(map.catalog.placeMap.get('mantuo_bathhouse')).toMatchObject({
      tags: ['mantuo', 'bath', 'private'],
    })
    expect(map.catalog.placeMap.get('mantuo_bathhouse')?.accessCondition).toBeUndefined()
  })

  it('梅庄 mermaid 10 地点 9 边，正门经小院到厢房 30，内室到地牢 15', () => {
    expect(placeIdsWithPrefix('meizhuang_')).toEqual([
      'meizhuang_dungeon',
      'meizhuang_front_gate',
      'meizhuang_huashi',
      'meizhuang_inner_room',
      'meizhuang_menweifang',
      'meizhuang_qinshi',
      'meizhuang_qishi',
      'meizhuang_shushi',
      'meizhuang_xiangfang',
      'meizhuang_xiaoyuan',
    ])
    expect(edgeBasesInFile('/maps/edges/meizhuang.toml').length).toBe(9)
    expect(planFor(map, TRAVELERS.ordinary, 'meizhuang_front_gate', 'meizhuang_xiangfang')).toEqual({
      ok: true,
      destination: 'meizhuang_xiangfang',
      legs: [
        routeLeg('meizhuang_front_gate', 'meizhuang_xiaoyuan', 15),
        routeLeg('meizhuang_xiaoyuan', 'meizhuang_xiangfang', 15),
      ],
      totalMinutes: 30,
    })
    expect(planFor(map, TRAVELERS.meizhuang_member, 'meizhuang_inner_room', 'meizhuang_dungeon')).toEqual({
      ok: true,
      destination: 'meizhuang_dungeon',
      legs: [routeLeg('meizhuang_inner_room', 'meizhuang_dungeon', 15)],
      totalMinutes: 15,
    })
  })

  it('天山缥缈峰 mermaid 17 地点 + 断崖共 18 地点，峰下到铁索孤桥 15，后山到石壁 15', () => {
    // 蓝本 1073-1091 行 bullet 列表声明“断崖”，但 1093-1135 行 mermaid 未包含它；按“所有已声明地点必须保留”原则补为 CURATED_CONNECTION C43，连接铁索孤桥 15 分钟。
    expect(placeIdsWithPrefix('piaomiao_')).toEqual([
      'piaomiao_back_mountain',
      'piaomiao_chengtianbu',
      'piaomiao_chitianbu',
      'piaomiao_cliff',
      'piaomiao_foot',
      'piaomiao_haotianbu',
      'piaomiao_houdian',
      'piaomiao_juntianbu',
      'piaomiao_lianwuchang',
      'piaomiao_lingjiu_cliff',
      'piaomiao_lingjiugongdadian',
      'piaomiao_lingjiugongqiandian',
      'piaomiao_luantianbu',
      'piaomiao_tiesuoguqiao',
      'piaomiao_xuantianbu',
      'piaomiao_yangtianbu',
      'piaomiao_youtianbu',
      'piaomiao_zhutianbu',
    ])
    expect(edgeBasesInFile('/maps/edges/piaomiao.toml').length).toBe(23)
    expect(map.catalog.placeMap.get('piaomiao_cliff')).toMatchObject({
      name: '断崖',
      type: 'cliff',
      parent: 'piaomiao_region',
      tags: ['piaomiao', 'cliff'],
    })
    expect(planFor(map, TRAVELERS.ordinary, 'piaomiao_foot', 'piaomiao_tiesuoguqiao')).toEqual({
      ok: true,
      destination: 'piaomiao_tiesuoguqiao',
      legs: [routeLeg('piaomiao_foot', 'piaomiao_tiesuoguqiao', 15)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'piaomiao_tiesuoguqiao', 'piaomiao_cliff')).toEqual({
      ok: true,
      destination: 'piaomiao_cliff',
      legs: [routeLeg('piaomiao_tiesuoguqiao', 'piaomiao_cliff', 15, true)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.lingjiu_member, 'piaomiao_back_mountain', 'piaomiao_lingjiu_cliff')).toEqual({
      ok: true,
      destination: 'piaomiao_lingjiu_cliff',
      legs: [routeLeg('piaomiao_back_mountain', 'piaomiao_lingjiu_cliff', 15)],
      totalMinutes: 15,
    })
  })

  it('绝情谷 mermaid 17 地点 17 边，谷口到大厅 15，寒潭到谷底 15', () => {
    expect(placeIdsWithPrefix('jueqing_').length).toBe(17)
    expect(edgeBasesInFile('/maps/edges/jueqing.toml').length).toBe(17)
    expect(planFor(map, TRAVELERS.ordinary, 'jueqing_valley_mouth', 'jueqing_shuixianshanzhuangdating')).toEqual({
      ok: true,
      destination: 'jueqing_shuixianshanzhuangdating',
      legs: [routeLeg('jueqing_valley_mouth', 'jueqing_shuixianshanzhuangdating', 15)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'jueqing_hantan', 'jueqing_jueqinggudi')).toEqual({
      ok: true,
      destination: 'jueqing_jueqinggudi',
      legs: [routeLeg('jueqing_hantan', 'jueqing_jueqinggudi', 15)],
      totalMinutes: 15,
    })
  })

  it('侠客岛 mermaid 9 地点 8 边，海滩到山路 15，迎宾馆 ID/路线稳定', () => {
    expect(placeIdsWithPrefix('xiake_')).toEqual([
      'xiake_beach',
      'xiake_biguanshi',
      'xiake_daozhujushi',
      'xiake_ershisijianshishi',
      'xiake_fanting',
      'xiake_shanlu',
      'xiake_xiangfang',
      'xiake_yanketing',
      'xiake_yingbinguan',
    ])
    expect(edgeBasesInFile('/maps/edges/xiake.toml').length).toBe(8)
    expect(map.catalog.placeMap.get('xiake_yingbinguan')).toMatchObject({ name: '迎宾馆', parent: 'xiake_region' })
    expect(planFor(map, TRAVELERS.ordinary, 'xiake_beach', 'xiake_shanlu')).toEqual({
      ok: true,
      destination: 'xiake_shanlu',
      legs: [routeLeg('xiake_beach', 'xiake_shanlu', 15)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'xiake_shanlu', 'xiake_yingbinguan')).toEqual({
      ok: true,
      destination: 'xiake_yingbinguan',
      legs: [routeLeg('xiake_shanlu', 'xiake_yingbinguan', 15)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'xiake_yanketing', 'xiake_yingbinguan')).toEqual({
      ok: true,
      destination: 'xiake_yingbinguan',
      legs: [routeLeg('xiake_yanketing', 'xiake_yingbinguan', 15)],
      totalMinutes: 15,
    })
  })

  it('蒙古保留全部 5 地点，悬崖/聚落链为 CURATED 边', () => {
    expect(placeIdsWithPrefix('menggu_')).toEqual([
      'menggu_cliff',
      'menggu_desert',
      'menggu_dwellings',
      'menggu_khan_tent',
      'menggu_noble_yurt',
    ])
    expect(map.catalog.placeMap.get('menggu_desert')).toMatchObject({ name: '大漠', parent: 'menggu_region' })
    expect(map.catalog.placeMap.get('menggu_cliff')).toMatchObject({
      name: '悬崖',
      parent: 'menggu_desert',
      tags: ['menggu', 'third_level', 'cliff'],
    })
    expect(map.catalog.placeMap.get('menggu_dwellings')).toMatchObject({ name: '民居', parent: 'menggu_region' })
    expect(map.catalog.placeMap.get('menggu_noble_yurt')).toMatchObject({ name: '贵族蒙古包', parent: 'menggu_region' })
    expect(map.catalog.placeMap.get('menggu_khan_tent')).toMatchObject({ name: '蒙古大帐', parent: 'menggu_region' })
  })

  it('燕子坞/罗刹单点与完颜府存在，trunk_factions 精确 12 条原图外部边', () => {
    expect(map.catalog.placeMap.get('yanziwu')).toMatchObject({ name: '燕子坞' })
    expect(map.catalog.placeMap.get('yanziwu')?.parent ?? null).toBeNull()
    expect(map.catalog.placeMap.get('luocha')).toMatchObject({ name: '罗刹' })
    expect(map.catalog.placeMap.get('luocha')?.parent ?? null).toBeNull()
    expect(map.catalog.placeMap.get('yanjing_wanyan_mansion')).toMatchObject({
      name: '完颜府',
      parent: 'yanjing_outskirts',
      tags: ['third_level', 'yanjing'],
    })
    expect(edgeBasesInFile('/maps/edges/trunk_factions.toml')).toEqual([
      'edge_chengdu_jueqing_valley_mouth',
      'edge_fuzhou_xiake_beach',
      'edge_lingzhou_menggu_desert',
      'edge_luocha_menggu_desert',
      'edge_mantuo_camellia_garden_taihu_lake',
      'edge_mantuo_camellia_garden_yanziwu',
      'edge_meizhuang_front_gate_xihu_lake',
      'edge_menggu_desert_yanmen_road',
      'edge_menggu_desert_zhangjiakou',
      'edge_piaomiao_foot_tianshan',
      'edge_taihu_lake_yanziwu',
      'edge_wuliang_mountain_wuliang_sword_sect',
    ])
    expect(planFor(map, TRAVELERS.ordinary, 'yanmen_road', 'menggu_desert')).toEqual({
      ok: true,
      destination: 'menggu_desert',
      legs: [routeLeg('yanmen_road', 'menggu_desert', 30)],
      totalMinutes: 30,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'taihu_lake', 'yanziwu')).toEqual({
      ok: true,
      destination: 'yanziwu',
      legs: [routeLeg('taihu_lake', 'yanziwu', 120)],
      totalMinutes: 120,
    })
  })

  it('curated_factions.toml 精确包含 C32-C43 12 条补边', () => {
    expect(edgeBasesInFile('/maps/edges/curated_factions.toml')).toEqual([
      'curated_mantuo_bathhouse_mantuo_main_room',
      'curated_menggu_cliff_menggu_desert',
      'curated_menggu_desert_menggu_dwellings',
      'curated_menggu_dwellings_menggu_noble_yurt',
      'curated_menggu_khan_tent_menggu_noble_yurt',
      'curated_piaomiao_cliff_piaomiao_tiesuoguqiao',
      'curated_wuliang_langhuan_fudi_wuliang_valley',
      'curated_wuliang_mountain_wuliang_valley',
      'curated_wuliang_sword_sect_wuliang_sword_sect_jianhu',
      'curated_wuliang_sword_sect_wuliang_sword_sect_jianhugong',
      'curated_wuliang_sword_sect_wuliang_sword_sect_yubi',
      'curated_yanjing_outskirts_yanjing_wanyan_mansion',
    ])
  })
})
