import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, curatedEdgeBases, planFor, routeLeg, TRAVELERS, type TestTraveler } from './test-helpers'

const compiled = compileWuxiaMap()
const map = compiled.map

const EXPECTED_CURATED = [
  'curated_huashan_dizi_dorm_huashan_training_ground',
  'curated_luoyang_luoyang_gaibang_hq',
  'curated_luoyang_luoyang_jindao_mansion',
  'curated_luoyang_luoyang_lvzhu_lane',
  'curated_xiangyang_xiangyang_outskirts',
  'curated_xiangyang_outskirts_xiangyang_sword_tomb',
  'curated_hengyang_hengyang_qunyuyuan',
  'curated_hengyang_hengyang_miaorenfeng_residence',
  'curated_jingzhou_jingzhou_government_office',
  'curated_jingzhou_jingzhou_prison',
  'curated_shandong_shandong_seaside',
  'curated_yanjing_yanjing_wanan_temple',
  'curated_yanjing_yanjing_ruyang_mansion',
  'curated_yanjing_yanjing_outskirts',
  'curated_changbaishan_changbaishan_guanwai_hu_family',
  'curated_fuzhou_fuzhou_xiangyang_alley_house',
  'curated_yangzhou_yangzhou_lichunyuan',
  'curated_gusu_gusu_xingzi_forest',
  'curated_gusu_gusu_jiaxing',
  'curated_gusu_jiaxing_gusu_jiaxing_tieqiang_temple',
  'curated_hangzhou_hangzhou_ping_yizhi_residence',
  'curated_hangzhou_hangzhou_niujiacun',
  'curated_hangzhou_hangzhou_seaside',
  'curated_leigushan_leigushan_tianlong_diyagu',
  'curated_leigushan_maowu_leigushan_tianlong_diyagu',
  'curated_tiezhang_hall_tiezhang_peak',
  'curated_tiezhang_hall_tiezhang_residence',
  'curated_tiezhang_hall_tiezhang_prison',
  'curated_tiezhang_cave_tiezhang_peak',
  'curated_mizong_gongdengyou_mizong_jingshi',
  'curated_mizong_gongdengyou_mizong_sengshe',
  'curated_mantuo_bathhouse_mantuo_main_room',
  'curated_menggu_cliff_menggu_desert',
  'curated_menggu_desert_menggu_dwellings',
  'curated_menggu_dwellings_menggu_noble_yurt',
  'curated_menggu_khan_tent_menggu_noble_yurt',
  'curated_wuliang_mountain_wuliang_valley',
  'curated_wuliang_langhuan_fudi_wuliang_valley',
  'curated_wuliang_sword_sect_wuliang_sword_sect_yubi',
  'curated_wuliang_sword_sect_wuliang_sword_sect_jianhu',
  'curated_wuliang_sword_sect_wuliang_sword_sect_jianhugong',
  'curated_yanjing_outskirts_yanjing_wanyan_mansion',
  'curated_piaomiao_cliff_piaomiao_tiesuoguqiao',
]

const EXPECTED_SPECIAL_BASES = [
  'edge_gumu_coffin_chamber_quanzhen_back_stream',
  'edge_gumu_gate_quanzhen_back_mountain',
  'edge_songshan_mountain_songshan_pai_zuo_residence',
]

/**
 * 蓝本中明确要求、但当前导航条件系统无法表达的动态/未解锁语义。
 * 经裁决不发明断龙石/术数/解锁变量等字段，也不预填副职、势力或 AI 工种占位定义；
 * 相关地点与边保持普通无条件连接，待后续系统接入后再补充条件。
 */
export const NO_MAPPED_CONDITION = [
  {
    blueprint: '地点.md 819 行',
    requirement: '古墓入口墓道：断龙石放下后不可通行',
    places: ['gumu_entrance_tunnel'],
    handling: '保留 墓门↔入口墓道↔起居室 的普通内部边，不新增动态断龙石状态字段',
  },
  {
    blueprint: '地点.md 597 行',
    requirement: '后山小溪（未解锁）：古墓密道外围入口未声明独立条件',
    places: ['quanzhen_back_stream'],
    handling: '保持普通无条件地点与显式双向密道，不发明额外条件',
  },
  {
    blueprint: '地点.md 555、560 行',
    requirement: '桃花岛按条件才能去 / 桃林有术数条件',
    places: ['taohua_island_beach', 'taohua_taolin'],
    handling: '按 mermaid 建全部双向边，不新增术数或天赋/副职占位数据',
  },
  {
    blueprint: '地点.md 403、420、727 行',
    requirement: '襄阳剑冢、姑苏嘉兴铁枪庙、华山金蛇秘洞的“隐藏/未解锁”没有权限名单',
    places: ['xiangyang_sword_tomb', 'gusu_jiaxing_tieqiang_temple', 'huashan_jinshe_cave'],
    handling: '无可表达权限，不发明条件；保留 tags 标记并按原图/CURATED 边正常迁移',
  },
  {
    blueprint: '地点.md 729-734 行',
    requirement: '华山气宗/剑宗/隐宗归属',
    places: ['huashan_zhengqixuan', 'huashan_lianhua_peak', 'huashan_yuntai_peak'],
    handling: '无势力数据可表达归属，只用 faction_qi/faction_jian/faction_yin 标签记录，不阻挡普通访问',
  },
] as const

const EXPECTED_RESTRICTED: Record<string, string> = {
  huashan_sword_cliff_cave: 'traveler.id == "fengqingyang" || traveler.id == "linghuchong"',
  leigushan_maowu: 'traveler.id == "wu_yazi" || traveler.id == "su_xinghe"',
  wuliang_langhuan_fudi:
    'traveler.id == "li_canghai" || traveler.id == "wu_yazi" || traveler.id == "li_qiushui" || traveler.id == "ding_chunqiu"',
  mantuo_langhuan_cave:
    'traveler.id == "li_qiushui" || traveler.id == "ding_chunqiu" || traveler.id == "li_qingluo" || traveler.id == "wang_yuyan"',
  gumu_gate: 'traveler.factions.gumu != false',
  gumu_coffin_chamber: 'traveler.factions.gumu != false',
  piaomiao_lingjiu_cliff: 'traveler.factions.lingjiu != false',
  meizhuang_dungeon: 'traveler.factions.meizhuang != false',
}

const MOD_ROOT = join(__dirname, '..')

function walkFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walkFiles(full))
    else out.push(relative(MOD_ROOT, full).replaceAll('\\', '/'))
  }
  return out
}

function travelerWithFaction(slug: string, rank: string): TestTraveler {
  return { id: `${slug}_${rank}`, talents: {}, factions: { [slug]: rank } }
}

describe('武侠地图全图审计', () => {
  it('全量编译 0 error / 0 warning；每个 region 默认入口合法；仅天门/辽国按蓝本自身排除', () => {
    expect(compiled.diagnostics).toEqual([])
    expect(map.catalog.placeMap.size).toBe(337)
    expect(map.catalog.nodeMap.size - map.catalog.placeMap.size).toBe(27)
    for (const node of map.catalog.nodeMap.values()) {
      if (node.kind === 'region') expect(map.catalog.resolvePlace(node.id)?.id).toBe(node.defaultEntry)
    }
    for (const name of ['天门', '辽国']) {
      expect([...map.catalog.placeMap.values()].some(p => p.name === name), name).toBe(false)
    }
  })

  it('所有 place 至少被一个合法 persona 从洛阳到达；受限地点阻挡普通 traveler', () => {
    const personas: TestTraveler[] = [
      TRAVELERS.ordinary,
      TRAVELERS.linghuchong,
      TRAVELERS.fengqingyang,
      TRAVELERS.wang_yuyan,
      TRAVELERS.li_canghai,
      TRAVELERS.wu_yazi,
      TRAVELERS.su_xinghe,
      TRAVELERS.gumu_member,
      TRAVELERS.lingjiu_member,
      TRAVELERS.meizhuang_member,
    ]
    const reachable = new Set<string>()
    for (const persona of personas) {
      for (const placeId of map.catalog.placeMap.keys()) {
        if (planFor(map, persona, 'luoyang', placeId).ok) reachable.add(placeId)
      }
    }
    const missing = [...map.catalog.placeMap.keys()].filter(id => !reachable.has(id))
    expect(missing).toEqual([])
    expect(reachable.has('gumu_gate')).toBe(true)
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'gumu_gate').ok).toBe(false)
  })

  it('具名权限：思过崖石洞/琅嬛玉洞/琅嬛福地/茅屋', () => {
    expect(planFor(map, TRAVELERS.linghuchong, 'huashan_sword_cliff', 'huashan_sword_cliff_cave')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, TRAVELERS.fengqingyang, 'huashan_sword_cliff', 'huashan_sword_cliff_cave')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_sword_cliff', 'huashan_sword_cliff_cave')).toMatchObject({ ok: false, reason: 'no_route' })

    for (const actor of [TRAVELERS.li_qiushui, TRAVELERS.ding_chunqiu, TRAVELERS.li_qingluo, TRAVELERS.wang_yuyan]) {
      expect(planFor(map, actor, 'mantuo_back_garden', 'mantuo_langhuan_cave')).toEqual({
        ok: true,
        destination: 'mantuo_langhuan_cave',
        legs: [routeLeg('mantuo_back_garden', 'mantuo_langhuan_cave', 15)],
        totalMinutes: 15,
      })
    }
    expect(planFor(map, TRAVELERS.ordinary, 'mantuo_back_garden', 'mantuo_langhuan_cave')).toMatchObject({
      ok: false,
      reason: 'no_route',
      destination: 'mantuo_langhuan_cave',
    })

    for (const actor of [TRAVELERS.li_canghai, TRAVELERS.wu_yazi, TRAVELERS.li_qiushui, TRAVELERS.ding_chunqiu]) {
      expect(planFor(map, actor, 'wuliang_valley', 'wuliang_langhuan_fudi')).toEqual({
        ok: true,
        destination: 'wuliang_langhuan_fudi',
        legs: [routeLeg('wuliang_valley', 'wuliang_langhuan_fudi', 5, true)],
        totalMinutes: 5,
      })
    }
    expect(planFor(map, TRAVELERS.ordinary, 'wuliang_valley', 'wuliang_langhuan_fudi')).toMatchObject({
      ok: false,
      reason: 'no_route',
      destination: 'wuliang_langhuan_fudi',
    })

    for (const actor of [TRAVELERS.wu_yazi, TRAVELERS.su_xinghe]) {
      expect(planFor(map, actor, 'leigushan_tianlong_diyagu', 'leigushan_maowu')).toEqual({
        ok: true,
        destination: 'leigushan_maowu',
        legs: [routeLeg('leigushan_tianlong_diyagu', 'leigushan_maowu', 5, true)],
        totalMinutes: 5,
      })
    }
    expect(planFor(map, TRAVELERS.ordinary, 'leigushan_tianlong_diyagu', 'leigushan_maowu')).toMatchObject({
      ok: false,
      reason: 'no_route',
      destination: 'leigushan_maowu',
    })
  })

  it('势力私有：古墓派/灵鹫宫石壁/梅庄地牢与密道', () => {
    for (const nonMember of [TRAVELERS.ordinary, TRAVELERS.stranger]) {
      const deniedGate = planFor(map, nonMember, 'zhongnan_mountain', 'gumu_region')
      expect(deniedGate).toMatchObject({ ok: false, reason: 'no_route', destination: 'gumu_gate' })
      if (!deniedGate.ok) {
        expect(deniedGate.obstacles).toEqual(
          expect.arrayContaining([
            {
              edgeId: routeLeg('zhongnan_mountain', 'gumu_gate', 120).edgeId,
              destination: 'gumu_gate',
              condition: 'traveler.factions.gumu != false',
            },
          ])
        )
        const gateObstacles = deniedGate.obstacles!.filter(o => o.destination === 'gumu_gate')
        expect(gateObstacles.length).toBeGreaterThan(0)
        expect(gateObstacles.every(o => o.condition === 'traveler.factions.gumu != false')).toBe(true)
      }
      expect(planFor(map, nonMember, 'quanzhen_back_stream', 'gumu_coffin_chamber')).toMatchObject({
        ok: false,
        reason: 'no_route',
        destination: 'gumu_coffin_chamber',
      })
      expect(planFor(map, nonMember, 'quanzhen_back_mountain', 'gumu_gate')).toMatchObject({
        ok: false,
        reason: 'no_route',
        destination: 'gumu_gate',
      })
      expect(planFor(map, nonMember, 'piaomiao_back_mountain', 'piaomiao_lingjiu_cliff')).toMatchObject({
        ok: false,
        reason: 'no_route',
        destination: 'piaomiao_lingjiu_cliff',
      })
      expect(planFor(map, nonMember, 'meizhuang_inner_room', 'meizhuang_dungeon')).toMatchObject({
        ok: false,
        reason: 'no_route',
        destination: 'meizhuang_dungeon',
      })
    }
    expect(planFor(map, TRAVELERS.gumu_member, 'quanzhen_back_stream', 'gumu_coffin_chamber')).toEqual({
      ok: true,
      destination: 'gumu_coffin_chamber',
      legs: [routeLeg('quanzhen_back_stream', 'gumu_coffin_chamber', 15)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.gumu_member, 'quanzhen_back_mountain', 'gumu_gate')).toEqual({
      ok: true,
      destination: 'gumu_gate',
      legs: [routeLeg('quanzhen_back_mountain', 'gumu_gate', 15)],
      totalMinutes: 15,
    })
    expect(planFor(map, travelerWithFaction('gumu', '弟子'), 'quanzhen_back_mountain', 'gumu_gate')).toMatchObject({ ok: true, totalMinutes: 15 })

    expect(planFor(map, TRAVELERS.lingjiu_member, 'piaomiao_back_mountain', 'piaomiao_lingjiu_cliff')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, travelerWithFaction('lingjiu', 'leader'), 'piaomiao_back_mountain', 'piaomiao_lingjiu_cliff')).toMatchObject({
      ok: true,
      totalMinutes: 15,
    })

    expect(planFor(map, TRAVELERS.meizhuang_member, 'meizhuang_inner_room', 'meizhuang_dungeon')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, travelerWithFaction('meizhuang', '庄主'), 'meizhuang_inner_room', 'meizhuang_dungeon')).toMatchObject({
      ok: true,
      totalMinutes: 15,
    })

    expect(planFor(map, TRAVELERS.ordinary, 'songshan_pai_zuo_residence', 'songshan_mountain')).toEqual({
      ok: true,
      destination: 'songshan_mountain',
      legs: [routeLeg('songshan_pai_zuo_residence', 'songshan_mountain', 15)],
      totalMinutes: 15,
    })
  })

  it('特殊密道显式合法：special.toml 恰好 3 条原图双向 15 分钟边且无额外条件', () => {
    const specialEdges = [...map.graph.edges()].filter(edge => edge.file.endsWith('/maps/edges/special.toml'))
    expect([...new Set(specialEdges.map(edge => edge.id.replace(/:(forward|reverse)$/, '')))].sort()).toEqual(EXPECTED_SPECIAL_BASES)
    expect(specialEdges).toHaveLength(6)
    for (const edge of specialEdges) {
      expect(edge.timeCost).toBe(15)
      expect(edge.condition).toBeUndefined()
      expect(edge.blockedMessage).toBeUndefined()
      expect(edge.file).toMatch(/\/maps\/edges\/special\.toml$/)
      expect(edge.id.startsWith('edge_')).toBe(true)
    }
  })

  it('权限条件精确清单与未映射条件审计：不发明条件字段或副职/势力/AI 占位定义', () => {
    const actualRestricted = Object.fromEntries(
      [...map.catalog.placeMap.values()]
        .filter(place => place.accessCondition !== undefined)
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map(place => [place.id, place.accessCondition])
    )
    expect(actualRestricted).toEqual(EXPECTED_RESTRICTED)
    for (const condition of Object.values(EXPECTED_RESTRICTED)) {
      expect(condition).not.toMatch(/\bmember\b|术数|断龙石|unlock/i)
      expect(condition).toMatch(/^(?:traveler\.id == "[a-z_]+"(?: \|\| traveler\.id == "[a-z_]+")*|traveler\.factions\.[a-z_]+ != false)$/)
    }
    for (const edge of map.graph.edges()) {
      expect(edge.condition, edge.id).toBeUndefined()
      expect(edge.blockedMessage, edge.id).toBeUndefined()
    }
    for (const entry of NO_MAPPED_CONDITION) {
      for (const placeId of entry.places) {
        expect(map.catalog.getPlace(placeId)?.accessCondition, placeId).toBeUndefined()
      }
    }
    const placeholderFiles = walkFiles(MOD_ROOT).filter(file =>
      /(^|\/)(ai-work\.toml|ai-entertainment\.toml|factions\.toml|professions\.toml)$/.test(file)
    )
    expect(placeholderFiles).toEqual([])
  })

  it('全图路线抽查、CURATED 精确集合与原图边分组、无单向边审计', () => {
    const checks: Array<[string, string, number]> = [
      ['luoyang', 'yanjing', 60],
      ['luoyang', 'chengdu', 180],
      ['changan', 'dali', 120],
      ['luoyang', 'shaolin_region', 240],
      ['xiangyang', 'wudang_region', 120],
      ['hangzhou', 'meizhuang_region', 240],
      ['chengdu', 'emei_region', 120],
      ['hengyang', 'yaowang_region', 120],
      ['fuzhou', 'xiake_region', 120],
      ['taihu_lake', 'mantuo_region', 120],
      ['changan', 'kongtong_region', 120],
      ['yanmenguan', 'heimuya_region', 120],
      ['xiangyang', 'xiangyang_sword_tomb', 10],
      ['gusu', 'gusu_jiaxing_tieqiang_temple', 10],
      ['luoyang', 'luoyang_gaibang_hq', 5],
      ['luoyang', 'huashan_dizi_dorm', 150],
      ['hengyang', 'tiezhang_cave', 135],
      ['xizang', 'mizong_jingshi', 165],
      ['zhangjiakou', 'menggu_khan_tent', 105],
    ]
    for (const [from, target, totalMinutes] of checks) {
      expect(planFor(map, TRAVELERS.ordinary, from, target), `${from}->${target}`).toMatchObject({ ok: true, totalMinutes })
    }

    const curated = curatedEdgeBases(map)
    expect(curated).toHaveLength(43)
    expect(curated).toEqual([...EXPECTED_CURATED].sort())
    const allEdges = [...map.graph.edges()]
    const allBases = new Set(allEdges.map(edge => edge.id.replace(/:(forward|reverse)$/, '')))
    const originalBases = [...allBases].filter(id => id.startsWith('edge_'))
    expect(allBases.size).toBe(397)
    expect(originalBases).toHaveLength(354)
    expect(allEdges).toHaveLength(794)
    expect(allEdges.filter(edge => edge.id.startsWith('curated_'))).toHaveLength(86)
    expect(allEdges.filter(edge => edge.id.startsWith('edge_'))).toHaveLength(708)

    for (const edge of allEdges) {
      expect(edge.id.startsWith('edge_') || edge.id.startsWith('curated_'), edge.id).toBe(true)
      expect(edge.id.endsWith(':forward') || edge.id.endsWith(':reverse'), edge.id).toBe(true)
      expect(map.catalog.getRegion(edge.from), edge.id).toBeNull()
      expect(map.catalog.getRegion(edge.to), edge.id).toBeNull()
      expect(map.catalog.getPlace(edge.from), edge.id).not.toBeNull()
      expect(map.catalog.getPlace(edge.to), edge.id).not.toBeNull()
      const base = edge.id.replace(/:(forward|reverse)$/, '')
      const forward = edge.id.endsWith(':forward')
      expect(edge.from < edge.to).toBe(forward)
      const reverseId = `${base}:${forward ? 'reverse' : 'forward'}`
      const reverse = map.graph.getEdge(reverseId)
      expect(reverse, reverseId).not.toBeNull()
      expect(reverse?.from, reverseId).toBe(edge.to)
      expect(reverse?.to, reverseId).toBe(edge.from)
      expect(reverse?.timeCost, reverseId).toBe(edge.timeCost)
      if (base.startsWith('curated_')) {
        expect(edge.file, edge.id).toMatch(/\/maps\/edges\/curated_[^/]+\.toml$/)
      } else {
        expect(edge.file, edge.id).not.toMatch(/\/maps\/edges\/curated_[^/]+\.toml$/)
      }
    }
  })
})
