import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, curatedEdgeBases, loadWuxiaMapToml } from './test-helpers'

const MAP_ROOT = __dirname

function walkFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walkFiles(full))
    else out.push(relative(MAP_ROOT, full).replaceAll('\\', '/'))
  }
  return out
}

describe('武侠地图 TOML 全局不变量', () => {
  it('编译无 error、无 warning，region 默认入口可解析且归属该 region', () => {
    const { map, diagnostics } = compileWuxiaMap()
    expect(diagnostics).toEqual([])
    expect(map.catalog.placeMap.size).toBeGreaterThan(0)
    for (const node of map.catalog.nodeMap.values()) {
      if (node.kind === 'region') {
        expect(map.catalog.resolvePlace(node.id)?.id).toBe(node.defaultEntry)
      }
    }
  })

  it('ID/显示名/标签遵守约定，不含旧目录 maps/locations 或 maps/graph 文件', () => {
    const { map } = compileWuxiaMap()
    for (const place of map.catalog.placeMap.values()) {
      expect(place.id).toMatch(/^[a-z][a-z0-9_]*$/)
      expect(place.name.trim()).not.toBe('')
      expect(place.type).toMatch(/^[a-z][a-z0-9_]*$/)
      for (const tag of place.tags) expect(tag).toMatch(/^[a-z][a-z0-9_]*$/)
    }
    const files = walkFiles(MAP_ROOT)
    expect(files.some(file => file.startsWith('locations/') || file.startsWith('graph/'))).toBe(false)
    const tomlFiles = files.filter(file => file.endsWith('.toml'))
    expect(tomlFiles.length).toBeGreaterThan(0)
    for (const file of tomlFiles) {
      expect(file).toMatch(/^(places|regions|edges|layout)\//)
    }
    for (const key of Object.keys(loadWuxiaMapToml())) {
      expect(key).toMatch(/^\/mods\/武侠\/maps\/(places|regions|edges|layout)\//)
    }
  })

  it('curated_ 与 edge_ 分组严格分离，边按字典序成对双向，curated 精确为 43 条批准补边', () => {
    const { map } = compileWuxiaMap()
    for (const edge of map.graph.edges()) {
      const base = edge.id.replace(/:(forward|reverse)$/, '')
      expect(base).toMatch(/^(edge|curated)_[a-z][a-z0-9_]*$/)
      if (base.startsWith('curated_')) {
        expect(edge.file).toMatch(/\/maps\/edges\/curated_[^/]+\.toml$/)
      } else {
        expect(edge.file).not.toMatch(/\/maps\/edges\/curated_[^/]+\.toml$/)
      }
      expect(edge.from < edge.to).toBe(edge.id.endsWith(':forward'))
      const sortedFrom = edge.from < edge.to ? edge.from : edge.to
      const sortedTo = edge.from < edge.to ? edge.to : edge.from
      const prefix = base.startsWith('curated_') ? 'curated' : 'edge'
      expect(base).toBe(`${prefix}_${sortedFrom}_${sortedTo}`)
      const pairId = edge.id.endsWith(':forward') ? edge.id.replace(/:forward$/, ':reverse') : edge.id.replace(/:reverse$/, ':forward')
      const reverse = map.graph.getEdge(pairId)
      expect(reverse).not.toBeNull()
      expect(reverse?.from).toBe(edge.to)
      expect(reverse?.to).toBe(edge.from)
      expect(reverse?.timeCost).toBe(edge.timeCost)
    }
    expect(curatedEdgeBases(map)).toEqual([
      'curated_changbaishan_changbaishan_guanwai_hu_family',
      'curated_fuzhou_fuzhou_xiangyang_alley_house',
      'curated_gusu_gusu_jiaxing',
      'curated_gusu_gusu_xingzi_forest',
      'curated_gusu_jiaxing_gusu_jiaxing_tieqiang_temple',
      'curated_hangzhou_hangzhou_niujiacun',
      'curated_hangzhou_hangzhou_ping_yizhi_residence',
      'curated_hangzhou_hangzhou_seaside',
      'curated_hengyang_hengyang_miaorenfeng_residence',
      'curated_hengyang_hengyang_qunyuyuan',
      'curated_huashan_dizi_dorm_huashan_training_ground',
      'curated_jingzhou_jingzhou_government_office',
      'curated_jingzhou_jingzhou_prison',
      'curated_leigushan_leigushan_tianlong_diyagu',
      'curated_leigushan_maowu_leigushan_tianlong_diyagu',
      'curated_luoyang_luoyang_gaibang_hq',
      'curated_luoyang_luoyang_jindao_mansion',
      'curated_luoyang_luoyang_lvzhu_lane',
      'curated_mantuo_bathhouse_mantuo_main_room',
      'curated_menggu_cliff_menggu_desert',
      'curated_menggu_desert_menggu_dwellings',
      'curated_menggu_dwellings_menggu_noble_yurt',
      'curated_menggu_khan_tent_menggu_noble_yurt',
      'curated_mizong_gongdengyou_mizong_jingshi',
      'curated_mizong_gongdengyou_mizong_sengshe',
      'curated_piaomiao_cliff_piaomiao_tiesuoguqiao',
      'curated_shandong_shandong_seaside',
      'curated_tiezhang_cave_tiezhang_peak',
      'curated_tiezhang_hall_tiezhang_peak',
      'curated_tiezhang_hall_tiezhang_prison',
      'curated_tiezhang_hall_tiezhang_residence',
      'curated_wuliang_langhuan_fudi_wuliang_valley',
      'curated_wuliang_mountain_wuliang_valley',
      'curated_wuliang_sword_sect_wuliang_sword_sect_jianhu',
      'curated_wuliang_sword_sect_wuliang_sword_sect_jianhugong',
      'curated_wuliang_sword_sect_wuliang_sword_sect_yubi',
      'curated_xiangyang_outskirts_xiangyang_sword_tomb',
      'curated_xiangyang_xiangyang_outskirts',
      'curated_yangzhou_yangzhou_lichunyuan',
      'curated_yanjing_outskirts_yanjing_wanyan_mansion',
      'curated_yanjing_yanjing_outskirts',
      'curated_yanjing_yanjing_ruyang_mansion',
      'curated_yanjing_yanjing_wanan_temple',
    ])
  })
})
