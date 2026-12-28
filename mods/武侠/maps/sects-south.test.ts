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

describe('南/西南/西部门派与单点入口', () => {
  it('编译无诊断，所有区域默认入口均为归属该 region 的 place', () => {
    expect(diagnostics).toEqual([])
    const expected: Array<[string, string]> = [
      ['emei_region', 'emei_gate'],
      ['qingcheng_region', 'qingcheng_gate'],
      ['kunlun_pai_region', 'kunlun_pai_sansheng_ao'],
      ['kongtong_region', 'kongtong_tianti'],
      ['wudu_region', 'wudu_ridge'],
      ['xingxiu_region', 'xingxiu_peak'],
      ['yaowang_region', 'yaowang_garden'],
      ['hengshan_south_region', 'hengshan_south_gate'],
      ['mizong_region', 'mizong_gate'],
      ['xueshan_region', 'xueshan_plaza'],
      ['taohua_region', 'taohua_island_beach'],
      ['tiezhang_region', 'tiezhang_peak'],
    ]
    for (const [regionId, entry] of expected) {
      expect(map.catalog.getRegion(regionId)?.defaultEntry, regionId).toBe(entry)
      expect(map.catalog.placeMap.get(entry)?.parent, entry).toBe(regionId)
    }
  })

  it('区域目标解析与主干入口成本', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'chengdu', 'emei_region')).toEqual({
      ok: true,
      destination: 'emei_gate',
      legs: [routeLeg('chengdu', 'emei_gate', 120)],
      totalMinutes: 120,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'hengyang', 'yaowang_region')).toMatchObject({ ok: true, destination: 'yaowang_garden', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'chengdu', 'yaowang_region')).toMatchObject({ ok: true, destination: 'yaowang_garden', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'xizang', 'mizong_region')).toMatchObject({ ok: true, destination: 'mizong_gate', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'changan', 'kongtong_region')).toMatchObject({ ok: true, destination: 'kongtong_tianti', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'hangzhou', 'taohua_region')).toMatchObject({ ok: true, destination: 'taohua_island_beach', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'hengyang', 'tiezhang_region')).toMatchObject({ ok: true, destination: 'tiezhang_peak', totalMinutes: 120 })
  })

  it('文字单链、保留的密宗/铁掌帮内部点与前缀计数', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'mizong_gate', 'mizong_gongdengyou')).toEqual({
      ok: true,
      destination: 'mizong_gongdengyou',
      legs: [routeLeg('mizong_gate', 'mizong_dadian', 15), routeLeg('mizong_dadian', 'mizong_gongdengyou', 15)],
      totalMinutes: 30,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'tianlong_temple', 'dali_duan')).toMatchObject({ ok: true, totalMinutes: 120 })
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('mizong_')).length).toBe(5)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('tiezhang_')).length).toBe(5)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('xueshan_')).length).toBe(8)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('taohua_')).length).toBe(6)
  })

  it('密宗静室/僧舍与铁掌帮 4 个内部连接为 CURATED 15 分钟边', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'mizong_gongdengyou', 'mizong_jingshi')).toEqual({
      ok: true,
      destination: 'mizong_jingshi',
      legs: [routeLeg('mizong_gongdengyou', 'mizong_jingshi', 15, true)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'mizong_gongdengyou', 'mizong_sengshe')).toEqual({
      ok: true,
      destination: 'mizong_sengshe',
      legs: [routeLeg('mizong_gongdengyou', 'mizong_sengshe', 15, true)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'tiezhang_peak', 'tiezhang_hall')).toEqual({
      ok: true,
      destination: 'tiezhang_hall',
      legs: [routeLeg('tiezhang_peak', 'tiezhang_hall', 15, true)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'tiezhang_peak', 'tiezhang_cave')).toEqual({
      ok: true,
      destination: 'tiezhang_cave',
      legs: [routeLeg('tiezhang_peak', 'tiezhang_cave', 15, true)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'tiezhang_peak', 'tiezhang_residence')).toEqual({
      ok: true,
      destination: 'tiezhang_residence',
      legs: [routeLeg('tiezhang_peak', 'tiezhang_hall', 15, true), routeLeg('tiezhang_hall', 'tiezhang_residence', 15, true)],
      totalMinutes: 30,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'tiezhang_peak', 'tiezhang_prison')).toEqual({
      ok: true,
      destination: 'tiezhang_prison',
      legs: [routeLeg('tiezhang_peak', 'tiezhang_hall', 15, true), routeLeg('tiezhang_hall', 'tiezhang_prison', 15, true)],
      totalMinutes: 30,
    })
    expect(curatedEdgeBases(map)).toEqual(expect.arrayContaining([
      'curated_tiezhang_hall_tiezhang_peak',
      'curated_tiezhang_hall_tiezhang_residence',
      'curated_tiezhang_hall_tiezhang_prison',
      'curated_tiezhang_cave_tiezhang_peak',
      'curated_mizong_gongdengyou_mizong_jingshi',
      'curated_mizong_gongdengyou_mizong_sengshe',
    ]))
  })

  it('峨嵋派 mermaid 9 地点 12 边，山门到金顶 30 分钟', () => {
    expect(placeIdsWithPrefix('emei_').length).toBe(9)
    expect(edgeBasesInFile('/maps/edges/emei.toml').length).toBe(12)
    expect(planFor(map, TRAVELERS.ordinary, 'emei_gate', 'emei_jinding')).toEqual({
      ok: true,
      destination: 'emei_jinding',
      legs: [
        routeLeg('emei_gate', 'emei_qingyinge', 15),
        routeLeg('emei_qingyinge', 'emei_jinding', 15),
      ],
      totalMinutes: 30,
    })
    expect(map.catalog.placeMap.get('emei_yunuchi')).toMatchObject({ name: '玉女池', parent: 'emei_region' })
    expect(map.catalog.placeMap.get('emei_jindingdadian')).toMatchObject({ name: '金顶大殿', parent: 'emei_region' })
  })

  it('青城派文字链 4 地点 3 边，山门到天师洞 45 分钟', () => {
    expect(placeIdsWithPrefix('qingcheng_').length).toBe(4)
    expect(edgeBasesInFile('/maps/edges/qingcheng.toml').length).toBe(3)
    expect(planFor(map, TRAVELERS.ordinary, 'qingcheng_gate', 'qingcheng_tianshidong')).toEqual({
      ok: true,
      destination: 'qingcheng_tianshidong',
      legs: [
        routeLeg('qingcheng_gate', 'qingcheng_songfengguan', 15),
        routeLeg('qingcheng_songfengguan', 'qingcheng_laojunge', 15),
        routeLeg('qingcheng_laojunge', 'qingcheng_tianshidong', 15),
      ],
      totalMinutes: 45,
    })
  })

  it('昆仑派文字链 3 地点 2 边，三圣坳到居室 30 分钟', () => {
    expect(placeIdsWithPrefix('kunlun_pai_').length).toBe(3)
    expect(edgeBasesInFile('/maps/edges/kunlun_pai.toml').length).toBe(2)
    expect(planFor(map, TRAVELERS.ordinary, 'kunlun_pai_sansheng_ao', 'kunlun_pai_jushi')).toEqual({
      ok: true,
      destination: 'kunlun_pai_jushi',
      legs: [
        routeLeg('kunlun_pai_sansheng_ao', 'kunlun_pai_sanshengtang', 15),
        routeLeg('kunlun_pai_sanshengtang', 'kunlun_pai_jushi', 15),
      ],
      totalMinutes: 30,
    })
  })

  it('崆峒派文字链 3 地点 2 边，天梯石阶到药王洞 30 分钟', () => {
    expect(placeIdsWithPrefix('kongtong_').length).toBe(3)
    expect(edgeBasesInFile('/maps/edges/kongtong.toml').length).toBe(2)
    expect(planFor(map, TRAVELERS.ordinary, 'kongtong_tianti', 'kongtong_yaowangdong')).toEqual({
      ok: true,
      destination: 'kongtong_yaowangdong',
      legs: [
        routeLeg('kongtong_tianti', 'kongtong_leishengfeng', 15),
        routeLeg('kongtong_leishengfeng', 'kongtong_yaowangdong', 15),
      ],
      totalMinutes: 30,
    })
  })

  it('五毒教 mermaid 5 地点 6 边，五毒岭到议事厅 15 分钟', () => {
    expect(placeIdsWithPrefix('wudu_').length).toBe(5)
    expect(edgeBasesInFile('/maps/edges/wudu.toml').length).toBe(6)
    expect(planFor(map, TRAVELERS.ordinary, 'wudu_ridge', 'wudu_yishiting')).toEqual({
      ok: true,
      destination: 'wudu_yishiting',
      legs: [routeLeg('wudu_ridge', 'wudu_yishiting', 15)],
      totalMinutes: 15,
    })
  })

  it('星宿海文字链 4 地点 3 边，默认点在链中间', () => {
    expect(placeIdsWithPrefix('xingxiu_').length).toBe(4)
    expect(edgeBasesInFile('/maps/edges/xingxiu.toml').length).toBe(3)
    expect(planFor(map, TRAVELERS.ordinary, 'xingxiu_peak', 'xingxiu_shenchudeshandong')).toEqual({
      ok: true,
      destination: 'xingxiu_shenchudeshandong',
      legs: [
        routeLeg('xingxiu_peak', 'xingxiu_shengu', 15),
        routeLeg('xingxiu_shengu', 'xingxiu_shenchudeshandong', 15),
      ],
      totalMinutes: 30,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'xingxiu_shidi', 'xingxiu_peak')).toEqual({
      ok: true,
      destination: 'xingxiu_peak',
      legs: [routeLeg('xingxiu_shidi', 'xingxiu_peak', 15)],
      totalMinutes: 15,
    })
  })

  it('药王庄文字链 4 地点 3 边，花圃到铁铸大屋 45 分钟', () => {
    expect(placeIdsWithPrefix('yaowang_').length).toBe(4)
    expect(edgeBasesInFile('/maps/edges/yaowang.toml').length).toBe(3)
    expect(planFor(map, TRAVELERS.ordinary, 'yaowang_garden', 'yaowang_tiezhudawu')).toEqual({
      ok: true,
      destination: 'yaowang_tiezhudawu',
      legs: [
        routeLeg('yaowang_garden', 'yaowang_chenglingsuju', 15),
        routeLeg('yaowang_chenglingsuju', 'yaowang_yaotian', 15),
        routeLeg('yaowang_yaotian', 'yaowang_tiezhudawu', 15),
      ],
      totalMinutes: 45,
    })
  })

  it('衡山派 mermaid 3 地点 2 边，山门到回雁峰 30 分钟', () => {
    expect(placeIdsWithPrefix('hengshan_south_').length).toBe(3)
    expect(edgeBasesInFile('/maps/edges/hengshan_south.toml').length).toBe(2)
    expect(planFor(map, TRAVELERS.ordinary, 'hengshan_south_gate', 'hengshan_south_huiyanfeng')).toEqual({
      ok: true,
      destination: 'hengshan_south_huiyanfeng',
      legs: [
        routeLeg('hengshan_south_gate', 'hengshan_south_zhurongfeng', 15),
        routeLeg('hengshan_south_zhurongfeng', 'hengshan_south_huiyanfeng', 15),
      ],
      totalMinutes: 30,
    })
  })

  it('密宗内部线性链仅 2 条原图边，其余 2 条为 curated', () => {
    expect(edgeBasesInFile('/maps/edges/mizong.toml')).toEqual([
      'edge_mizong_dadian_mizong_gate',
      'edge_mizong_dadian_mizong_gongdengyou',
    ])
    expect(map.catalog.placeMap.get('mizong_gongdengyou')).toMatchObject({ name: '供灯油处', parent: 'mizong_region' })
    expect(map.catalog.placeMap.get('mizong_jingshi')).toMatchObject({ name: '静室', parent: 'mizong_region' })
    expect(map.catalog.placeMap.get('mizong_sengshe')).toMatchObject({ name: '僧舍', parent: 'mizong_region' })
  })

  it('雪山派 mermaid 8 地点 7 边，广场到弟子居 30 分钟且带凌霄城标签', () => {
    expect(placeIdsWithPrefix('xueshan_').length).toBe(8)
    expect(edgeBasesInFile('/maps/edges/xueshan.toml').length).toBe(7)
    expect(planFor(map, TRAVELERS.ordinary, 'xueshan_plaza', 'xueshan_diziju')).toEqual({
      ok: true,
      destination: 'xueshan_diziju',
      legs: [
        routeLeg('xueshan_plaza', 'xueshan_yanwuchang', 15),
        routeLeg('xueshan_yanwuchang', 'xueshan_diziju', 15),
      ],
      totalMinutes: 30,
    })
    expect(map.catalog.getRegion('xueshan_region')?.tags).toEqual(expect.arrayContaining(['xueshan', 'lingxiao']))
    for (const id of placeIdsWithPrefix('xueshan_')) {
      expect(map.catalog.placeMap.get(id)?.tags, id).toEqual(expect.arrayContaining(['xueshan', 'lingxiao']))
    }
  })

  it('桃花岛 mermaid 6 地点 6 边，海滩到桃林 15 分钟且 Task 4 无权限条件', () => {
    expect(placeIdsWithPrefix('taohua_').length).toBe(6)
    expect(edgeBasesInFile('/maps/edges/taohua.toml').length).toBe(6)
    expect(planFor(map, TRAVELERS.ordinary, 'taohua_island_beach', 'taohua_taolin')).toEqual({
      ok: true,
      destination: 'taohua_taolin',
      legs: [routeLeg('taohua_island_beach', 'taohua_taolin', 15)],
      totalMinutes: 15,
    })
    expect(map.catalog.placeMap.get('taohua_island_beach')?.accessCondition).toBeUndefined()
  })

  it('铁掌帮 5 地点全部保留，无原图内部边文件为空占位', () => {
    expect(placeIdsWithPrefix('tiezhang_')).toEqual([
      'tiezhang_cave',
      'tiezhang_hall',
      'tiezhang_peak',
      'tiezhang_prison',
      'tiezhang_residence',
    ])
    expect(map.catalog.placeMap.get('tiezhang_hall')).toMatchObject({ name: '铁掌帮大堂', parent: 'tiezhang_region' })
    expect(map.catalog.placeMap.get('tiezhang_residence')).toMatchObject({ name: '居所', parent: 'tiezhang_region' })
    expect(map.catalog.placeMap.get('tiezhang_prison')).toMatchObject({ name: '囚牢', parent: 'tiezhang_region' })
    expect(map.catalog.placeMap.get('tiezhang_cave')).toMatchObject({ name: '山洞', parent: 'tiezhang_region' })
    expect(edgeBasesInFile('/maps/edges/tiezhang.toml')).toEqual([])
  })

  it('13 个单点入口 place 名称正确、无 parent，并接入 14 条 120 分钟主干边', () => {
    const entries: Array<[string, string]> = [
      ['taiwan_zheng', '台湾郑氏'],
      ['dali_duan', '大理段氏'],
      ['tianlong_temple', '天龙寺'],
      ['mu_prince_mansion', '沐王府'],
      ['wanjie_valley', '万劫谷'],
      ['shennong_gang', '神农帮'],
      ['qinghai_black_sect', '青海黑教'],
      ['zhuwu_manor', '朱武连环庄'],
      ['guangming_peak', '光明顶'],
      ['dalun_temple', '大轮寺'],
      ['jingang_sect', '金刚门'],
      ['baituo_manor', '白驼山庄'],
      ['huibu', '回部'],
    ]
    for (const [id, name] of entries) {
      expect(map.catalog.placeMap.get(id), id).toMatchObject({ name })
      expect(map.catalog.placeMap.get(id)?.parent, id).toBeNull()
    }
    const routes: Array<[string, string]> = [
      ['fuzhou', 'taiwan_zheng'],
      ['dali', 'dali_duan'],
      ['dali_duan', 'tianlong_temple'],
      ['dali', 'tianlong_temple'],
      ['dali', 'mu_prince_mansion'],
      ['dali', 'wanjie_valley'],
      ['wuliang_mountain', 'shennong_gang'],
      ['qinghai', 'qinghai_black_sect'],
      ['kunlun_mountain', 'zhuwu_manor'],
      ['kunlun_mountain', 'guangming_peak'],
      ['daxueshan', 'dalun_temple'],
      ['xiyu', 'jingang_sect'],
      ['xiyu', 'baituo_manor'],
      ['tianshan', 'huibu'],
    ]
    for (const [from, to] of routes) {
      expect(planFor(map, TRAVELERS.ordinary, from, to), `${from}->${to}`).toEqual({
        ok: true,
        destination: to,
        legs: [routeLeg(from, to, 120)],
        totalMinutes: 120,
      })
    }
  })

  it('trunk_south_sects.toml 精确包含 27 条原图外部边，curated_south_sects.toml 精确包含 C26-C31 六条', () => {
    expect(edgeBasesInFile('/maps/edges/trunk_south_sects.toml')).toEqual([
      'edge_baituo_manor_xiyu',
      'edge_changan_kongtong_tianti',
      'edge_chengdu_emei_gate',
      'edge_chengdu_qingcheng_gate',
      'edge_chengdu_yaowang_garden',
      'edge_dali_dali_duan',
      'edge_dali_duan_tianlong_temple',
      'edge_dali_mu_prince_mansion',
      'edge_dali_tianlong_temple',
      'edge_dali_wanjie_valley',
      'edge_dalun_temple_daxueshan',
      'edge_daxueshan_xueshan_plaza',
      'edge_fuzhou_taiwan_zheng',
      'edge_guangming_peak_kunlun_mountain',
      'edge_hangzhou_taohua_island_beach',
      'edge_hengshan_south_gate_hengyang',
      'edge_hengyang_tiezhang_peak',
      'edge_hengyang_wudu_ridge',
      'edge_hengyang_yaowang_garden',
      'edge_huibu_tianshan',
      'edge_jingang_sect_xiyu',
      'edge_kunlun_mountain_kunlun_pai_sansheng_ao',
      'edge_kunlun_mountain_zhuwu_manor',
      'edge_mizong_gate_xizang',
      'edge_qinghai_qinghai_black_sect',
      'edge_qinghai_xingxiu_peak',
      'edge_shennong_gang_wuliang_mountain',
    ])
    expect(edgeBasesInFile('/maps/edges/curated_south_sects.toml')).toEqual([
      'curated_mizong_gongdengyou_mizong_jingshi',
      'curated_mizong_gongdengyou_mizong_sengshe',
      'curated_tiezhang_cave_tiezhang_peak',
      'curated_tiezhang_hall_tiezhang_peak',
      'curated_tiezhang_hall_tiezhang_prison',
      'curated_tiezhang_hall_tiezhang_residence',
    ])
  })
})
