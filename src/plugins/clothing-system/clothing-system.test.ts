// clothing-system 单元测试
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { bindingResolver } from '../../core/binding-resolver'
import { commandRegistry } from '../../core/command-registry'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { modLoader } from '../../core/mod-loader'
import { conditionEngine } from '../../core/condition-engine'
import { clearAssembleCache } from './assemble'
import { getCatalog, getMaterials, getStyle, getStyles, getTuning } from './catalog'
import { deriveLinearPreferenceProfile, derivePreferenceProfile, deriveStickiness, normalizeTrait, rankStyles, styleAxisVector, topArchetypes } from './compute/preference'
import { onEnable, onLoad } from './index'
import { applyStartingClothing, createPart, stashFiltered, takeOff, unstashAll, wear } from './instance'
import { resolvePath } from './query'
import { getOutfit, resetClothingState } from './state'
import { aggregate, contrast, summarizeOutfit } from './compute/outfit'
import { effectiveCover, effectivePart } from './compute/part'
import { composeRegion } from './compute/region'
import { tierOf } from './compute/scale'
import { loadMaterials, loadRegions, loadScales, loadStyles } from './load'
import type { CenteredScale, OrderedScale, PreferenceCatalog } from './types'

const stubCtx: any = { api: apiSystem, events: eventBus, commands: commandRegistry }

beforeAll(async () => {
  await modLoader.loadMod('test-mod')
  onLoad(stubCtx)
  modLoader.applyDefinitionLoaders()
  onEnable(stubCtx)
})

beforeEach(() => {
  resetClothingState()
  clearAssembleCache()
})

const raw = (toml: string) => ({
  '/src/plugins/clothing-system/data/default/clothing-regions.toml': toml,
})

describe('clothing-system · 部位目录', () => {
  it('读取部位字段并为缺省项补默认值', () => {
    const regions = loadRegions(raw(`
[regions.chest]
name = "胸部"
exposure = true
silhouette = true
[regions.anus]
name = "后穴"
exposure = true
`), 'test-mod')
    expect(regions.get('chest')).toEqual({
      key: 'chest', name: '胸部', exposure: true, silhouette: true,
      weight: 1, parent: undefined, hParts: [],
    })
    expect(regions.get('anus')?.silhouette).toBe(false)
  })

  it('坏条目报错并跳过，不阻断其他部位', () => {
    const regions = loadRegions(raw(`
[regions.good]
name = "好"
[regions.bad]
name = ""
`), 'test-mod')
    expect(regions.has('good')).toBe(true)
    expect(regions.has('bad')).toBe(false)
  })
})

const baseRegions = new Map([
  ['chest', { key: 'chest', name: '胸部', exposure: true, silhouette: true, weight: 1, hParts: [] }],
])

describe('clothing-system · 材质与样式', () => {
  it('默认材质库：21 种材质全部加载', () => {
    expect(getMaterials().map(m => m.key).sort()).toEqual([
      '纯棉', '麻布', '丝绸', '轻纱', '丝纱', '网纱', '蕾丝', '雪纺', '乳胶', '皮革', '帆布', '牛仔', '白纱', '金属',
      '羊毛', '冰丝', '天鹅绒', '灯芯绒', '羽绒', '通用聚酯纤维', '抓绒',
    ].sort())
  })

  it('默认样式库：各品类代表样式全部加载', () => {
    const ids = new Set(getStyles().map(s => s.id))
    expect(ids.has('死库水')).toBe(true)
    expect(ids.has('胸罩')).toBe(true)
    expect(ids.has('丁字裤')).toBe(true)
    expect(ids.has('内裤')).toBe(true)
    expect(ids.has('旗袍')).toBe(true)
    expect(ids.has('JK制服')).toBe(true)
    expect(ids.has('西服')).toBe(true)
    expect(ids.has('和服')).toBe(true)
    expect(ids.has('热裤')).toBe(true)
    expect(ids.has('瑜伽裤')).toBe(true)
    expect(ids.has('迷你裙')).toBe(true)
    expect(ids.has('丝袜')).toBe(true)
    expect(ids.has('过膝袜')).toBe(true)
    expect(ids.has('小皮鞋')).toBe(true)
    expect(ids.has('皮鞋')).toBe(true)
    expect(ids.has('珍珠项链')).toBe(true)
    expect(ids.has('长外套')).toBe(true)
    expect(ids.has('总武高等学校女子制服')).toBe(true)
    // loader 对坏条目逐条跳过；数量下限防止大面积静默丢失
    expect(ids.size).toBeGreaterThan(120)
  })

  it('装饰样式：全部带 tags', () => {
    const decorations = getStyles().filter(s => s.category === 'decoration')
    expect(decorations.length).toBeGreaterThan(0)
    for (const decoration of decorations) {
      expect(decoration.tags.length).toBeGreaterThan(0)
    }
  })

  it('样式：读取 cover，并拒绝未知部位/种类', () => {
    const materials = loadMaterials({
      '/src/plugins/clothing-system/data/default/clothing-materials.toml':
        '[materials.cotton]\nname = "cotton"\ntransparency = 0.05\n',
    }, 'test-mod')
    const styles = loadStyles({
      '/src/plugins/clothing-system/data/default/clothing-styles/underwear.toml': `
[styles.test_bra]
name = "test_bra"
category = "underwear_top"
gender = "female"
materials = ["cotton"]
serious = 35
erotic = 55
transparency = 0.3
silhouette = 0.6
[styles.test_bra.cover.chest]
coverage = 0.9

[styles.bad_style]
name = "bad_style"
category = "not_a_category"
gender = "female"
serious = 10
erotic = 10
transparency = 0.1
silhouette = 0.1
[styles.bad_style.cover.no_such_region]
coverage = 1
`,
    }, 'test-mod', baseRegions, materials)

    expect(styles.get('test_bra')?.cover).toEqual([{ region: 'chest', coverage: 0.9, transparency: undefined, silhouette: undefined, layer: undefined }])
    expect(styles.has('bad_style')).toBe(false)
  })

  it('装饰：placeable_on 必须引用部位，text_template 只允许装饰', () => {
    const regions = new Map([
      ...baseRegions,
      ['face', { key: 'face', name: '脸', exposure: true, silhouette: false, weight: 1, hParts: [] }],
    ])
    const styles = loadStyles({
      '/src/plugins/clothing-system/data/default/clothing-styles/decoration.toml': `
[styles.ok_sticker]
name = "ok_sticker"
category = "decoration"
gender = "unisex"
serious = 10
erotic = 50
transparency = 0
silhouette = 0
placeable_on = ["face"]
text_template = "值 {value}"

[styles.bad_region]
name = "bad_region"
category = "decoration"
gender = "unisex"
serious = 10
erotic = 50
transparency = 0
silhouette = 0
placeable_on = ["no_such_region"]

[styles.bad_non_decoration]
name = "bad_non_decoration"
category = "outer_top"
gender = "unisex"
serious = 10
erotic = 50
transparency = 0
silhouette = 0
placeable_on = ["face"]
`,
    }, 'test-mod', regions, new Map())

    expect(styles.get('ok_sticker')?.placeableOn).toEqual(['face'])
    expect(styles.get('ok_sticker')?.textTemplate).toBe('值 {value}')
    expect(styles.has('bad_region')).toBe(false)
    expect(styles.has('bad_non_decoration')).toBe(false)
  })

  it('样式：mod 层跨文件重复 id 报错，插件默认层可被 mod 覆盖', () => {
    const materials = new Map()
    const raw = {
      '/src/plugins/clothing-system/data/default/clothing-styles/a.toml': '[styles.test_skirt]\nname="test_skirt"\ncategory="outer_bottom"\ngender="unisex"\nserious=50\nerotic=20\ntransparency=0.1\nsilhouette=0.4\n',
      '/mods/test-mod/definitions/clothing-styles/b.toml': '[styles.test_skirt]\nname="test_skirt_2"\ncategory="outer_bottom"\ngender="unisex"\nserious=50\nerotic=20\ntransparency=0.1\nsilhouette=0.4\n',
      '/mods/test-mod/definitions/clothing-styles/c.toml': '[styles.test_skirt]\nname="test_skirt_3"\ncategory="outer_bottom"\ngender="unisex"\nserious=50\nerotic=20\ntransparency=0.1\nsilhouette=0.4\n',
    }
    const styles = loadStyles(raw, 'test-mod', baseRegions, materials)
    expect(styles.get('test_skirt')?.name).toBe('test_skirt_2')
  })
})

describe('clothing-system · 单件有效参数', () => {
  const style = {
    id: 's', name: 's', category: 'outer_top' as const, gender: 'unisex' as const,
    materials: null, serious: 50, erotic: 40, transparency: 0.2, silhouette: 0.5,
    tags: [], cover: [],
  }
  const mat = {
    key: 'm', name: 'm', transparency: 0.1, silhouette: 0.1,
    thicknessTransparency: -0.2, thicknessSilhouette: -0.2,
    wetTransparency: 0.5, durabilityFactor: 1,
  }
  const part = {
    id: 'p', styleId: 's', category: 'outer_top' as const, layer: 50,
    material: 'm', thickness: 0.5, fit: 100, durability: 50, wetness: 0.5, order: 1,
  }

  it('厚度降低透明度，湿润提高透明度，合体度提高轮廓', () => {
    const t = getTuning()
    const dry = effectivePart({ ...part, wetness: 0 }, style, mat, t)
    const wet = effectivePart(part, style, mat, t)
    expect(wet.transparency).toBeGreaterThan(dry.transparency)
    const thick = effectivePart({ ...part, thickness: 1 }, style, mat, t)
    const thin = effectivePart({ ...part, thickness: 0 }, style, mat, t)
    expect(thick.transparency).toBeLessThan(thin.transparency)
    const loose = effectivePart({ ...part, fit: 0 }, style, mat, t)
    const tight = effectivePart({ ...part, fit: 100 }, style, mat, t)
    expect(tight.silhouette).toBeGreaterThan(loose.silhouette)
  })

  it('所有输出钳制在合法区间', () => {
    const very = effectivePart({ ...part, thickness: 99, wetness: 99, durability: 0 }, style, mat, getTuning())
    expect(very.transparency).toBeGreaterThanOrEqual(0)
    expect(very.transparency).toBeLessThanOrEqual(1)
    expect(very.erotic).toBeLessThanOrEqual(100)
  })

  it('湿润只影响透明度，不影响轮廓度', () => {
    const t = getTuning()
    const dry = effectivePart({ ...part, wetness: 0 }, style, mat, t)
    const wet = effectivePart({ ...part, wetness: 0.8 }, style, mat, t)
    expect(wet.transparency).toBeGreaterThan(dry.transparency)
    expect(wet.silhouette).toBeCloseTo(dry.silhouette)
  })

  it('材质决定厚度对轮廓的方向：金属减，丝绸加', () => {
    const t = getTuning()
    const metal = { ...mat, silhouette: -0.2, thicknessSilhouette: -0.3 }
    const silk = { ...mat, silhouette: 0.1, thicknessSilhouette: 0.1 }
    const base = { ...part, thickness: 0.8, fit: 50 }
    expect(effectivePart(base, style, metal, t).silhouette)
      .toBeLessThan(effectivePart(base, style, silk, t).silhouette)
  })

  it('部位级 cover 值是样式基准，材质修正仍叠加', () => {
    const t = getTuning()
    const cover = { region: 'chest', coverage: 1, silhouette: 0.9 }
    const metal = { ...mat, silhouette: -0.2, thicknessSilhouette: -0.3 }
    const values = effectiveCover(cover, part, style, metal, t)
    expect(values.silhouette).toBeLessThan(0.9)
    expect(values.silhouette).toBeGreaterThanOrEqual(0)
  })

  it('修正有符号：皮革降透明度、金属降轮廓度', () => {
    const t = getTuning()
    const leather = {
      ...mat, transparency: -0.1, silhouette: 0.15,
      thicknessTransparency: -0.3, thicknessSilhouette: -0.18,
    }
    const metal = {
      ...mat, transparency: -0.1, silhouette: -0.2,
      thicknessTransparency: -0.2, thicknessSilhouette: -0.3,
    }
    const p = { ...part, thickness: 0.8, wetness: 0, fit: 50 }
    expect(effectivePart(p, style, leather, t).transparency).toBeLessThan(style.transparency)
    expect(effectivePart(p, style, metal, t).silhouette).toBeLessThan(style.silhouette)
  })

  it('薄丝绸与厚丝绸都是正修正，但厚丝绸更小', () => {
    const t = getTuning()
    const silk = {
      ...mat, transparency: 0.15, silhouette: 0.10,
      thicknessTransparency: -0.15, thicknessSilhouette: -0.08,
    }
    const thin = { ...part, thickness: 0.1, wetness: 0, fit: 50 }
    const thick = { ...part, thickness: 0.9, wetness: 0, fit: 50 }
    const thinEff = effectivePart(thin, style, silk, t)
    const thickEff = effectivePart(thick, style, silk, t)
    expect(thinEff.transparency).toBeGreaterThan(style.transparency)
    expect(thickEff.transparency).toBeGreaterThan(style.transparency)
    expect(thickEff.transparency).toBeLessThan(thinEff.transparency)
    expect(thinEff.silhouette).toBeGreaterThan(style.silhouette)
    expect(thickEff.silhouette).toBeGreaterThan(style.silhouette)
    expect(thickEff.silhouette).toBeLessThan(thinEff.silhouette)
  })
})

describe('clothing-system · 部位合成', () => {
  const region = { key: 'chest', name: '胸部', exposure: true, silhouette: true, weight: 1, hParts: [] }
  const layer = (partId: string, at: number, coverage: number, transparency = 0, silhouette = 0) =>
    ({ partId, layer: at, order: 0, coverage, transparency, silhouette })

  it('不透明单层：可见度 1-c，暴露度 1-c', () => {
    const r = composeRegion([layer('a', 20, 0.5)], region, getTuning())
    expect(r.visibility).toBeCloseTo(0.5)
    expect(r.skinExposure).toBeCloseTo(0.5)
  })

  it('两层叠加：可见度相乘', () => {
    const r = composeRegion([layer('a', 20, 0.5), layer('b', 50, 0.5)], region, getTuning())
    expect(r.visibility).toBeCloseTo(0.25)
  })

  it('全透明层不遮挡', () => {
    const r = composeRegion([layer('a', 20, 1, 1)], region, getTuning())
    expect(r.visibility).toBeCloseTo(1)
    expect(r.skinExposure).toBeCloseTo(0)
  })

  it('轮廓度：外层不透明松垮遮住内层轮廓', () => {
    const inner = layer('inner', 20, 1, 0, 1)
    const outerLoose = layer('outer', 50, 1, 0, 0)
    const outerTight = layer('outer', 50, 1, 0, 1)
    expect(composeRegion([inner, outerLoose], region, getTuning()).silhouette).toBeCloseTo(0)
    expect(composeRegion([inner, outerTight], region, getTuning()).silhouette).toBeCloseTo(1)
  })

  it('非轮廓部位不产出轮廓度', () => {
    const leg = { ...region, key: 'leg', silhouette: false }
    expect(composeRegion([layer('a', 20, 1, 0, 1)], leg, getTuning()).silhouette).toBe(0)
  })
})

describe('clothing-system · 着装汇总', () => {
  const view = (id: string, serious: number, erotic: number) => ({
    part: { id, styleId: 's', category: 'outer_top' as const, layer: 50, wetness: 0, order: 1 },
    style: {
      id: 's', name: 's', category: 'outer_top' as const, gender: 'unisex' as const, materials: null,
      serious, erotic, transparency: 0, silhouette: 0, tags: [], cover: [],
    },
    effective: { transparency: 0, silhouette: 0, erotic },
  })
  const chest = { key: 'chest', name: '胸部', exposure: true, silhouette: true, weight: 1, hParts: [] }
  const layers = (entries: [string, number, number?][]) => [{
    region: chest,
    layers: entries.map(([partId, coverage, layer]) =>
      ({ partId, layer: layer ?? 20, order: 0, coverage, transparency: 0, silhouette: 0 })),
  }]

  it('空着装返回全零', () => {
    expect(summarizeOutfit([], [], getTuning())).toEqual({
      visibleSerious: 0, trueErotic: 0, trueContrast: 0, visibleErotic: 0, visibleContrast: 0,
    })
  })

  it('加权平均与 soft_or', () => {
    expect(aggregate([{ value: 20, weight: 1 }, { value: 80, weight: 3 }], 'average')).toBeCloseTo(65)
    const soft = aggregate([{ value: 80, weight: 1 }, { value: 80, weight: 1 }], 'soft_or')
    expect(soft).toBeGreaterThan(80)
    expect(soft).toBeLessThanOrEqual(100)
  })

  it('反差：两者都高才高', () => {
    expect(contrast(100, 100)).toBe(100)
    expect(contrast(100, 0)).toBe(0)
    expect(contrast(80, 80)).toBeLessThan(contrast(100, 100))
  })

  it('被外套完全遮住的内衣：计入真实色情值，不计入可见色情值', () => {
    const inner = view('inner', 30, 90)
    const outerBase = view('outer', 70, 10)
    const outer = { ...outerBase, part: { ...outerBase.part, layer: 80 } }
    const s = summarizeOutfit([inner, outer], layers([['inner', 1, 20], ['outer', 1, 80]]), getTuning())
    expect(s.visibleSerious).toBeCloseTo(70)
    expect(s.trueErotic).toBeGreaterThan(s.visibleErotic)
  })
})

describe('clothing-system · 部件实例与槽位', () => {
  it('每槽一件；组合款与上下装互斥；装饰可多件', () => {
    const top = createPart({ styleId: '蕾丝文胸' })
    const dress = createPart({ styleId: '素色长裙' })
    const pants = createPart({ styleId: '长裤' })
    const n1 = createPart({ styleId: '珍珠项链' })
    const n2 = createPart({ styleId: '珍珠项链' })
    expect(wear('c1', top.id)).toBe(true)
    expect(wear('c1', dress.id)).toBe(true)
    expect(wear('c1', pants.id)).toBe(false)
    expect(wear('c1', n1.id)).toBe(true)
    expect(wear('c1', n2.id)).toBe(true)
  })

  it('takeOff 与 stash/wearAll 往返', () => {
    const part = createPart({ styleId: '蕾丝文胸' })
    wear('c1', part.id)
    expect(takeOff('c1', part.id, { stash: true })).toBe(true)
    expect(getOutfit('c1').worn).toEqual([])
    expect(getOutfit('c1').stashed).toEqual([part.id])
    expect(unstashAll('c1')).toBe(1)
    expect(getOutfit('c1').worn).toEqual([part.id])
    expect(getOutfit('c1').stashed).toEqual([])
  })

  it('stashFiltered 按种类过滤', () => {
    const bra = createPart({ styleId: '蕾丝文胸' })
    const pants = createPart({ styleId: '棉内裤' })
    wear('c1', bra.id)
    wear('c1', pants.id)
    expect(stashFiltered('c1', { categories: ['underwear_top'] })).toEqual([bra.id])
    expect(getOutfit('c1').worn).toEqual([pants.id])
  })

  it('固定材质：样式自带材质时拒绝其他材质', () => {
    const denim = createPart({ styleId: '牛仔丁字裤' })
    expect(denim.material).toBe('牛仔')
    expect(() => createPart({ styleId: '牛仔丁字裤', material: '纯棉' })).toThrow()
    const jewelry = createPart({ styleId: '镶金流苏' })
    expect(jewelry.material).toBe('金属')
  })

  it('装饰放置：单部位默认；多部位必须指定且必须合法', () => {
    const piercing = createPart({ styleId: '脐钉' })
    expect(piercing.placement).toBe('abdomen')
    expect(() => createPart({ styleId: 'QoS 图案贴纸' })).toThrow()
    const sticker = createPart({ styleId: 'QoS 图案贴纸', placement: 'face' })
    expect(sticker.placement).toBe('face')
    expect(() => createPart({ styleId: 'QoS 图案贴纸', placement: 'neck' })).toThrow()
  })

  it('装饰文字模板：静态与动态变量', () => {
    const graffiti = createPart({ styleId: '插入计数涂鸦', placement: 'thigh' })
    expect(apiSystem.callSync('clothing', 'getDecorationText', graffiti.id, { value: 12 }))
      .toBe('插入 12 次')
    const sticker = createPart({ styleId: '绿奴贴纸：自我性癖暴露', placement: 'face' })
    expect(apiSystem.callSync('clothing', 'getDecorationText', sticker.id)).toBe('我是绿奴')
  })

  it('性别限定：绑定 gender 后按 1 男 / 2 女 拒绝', () => {
    bindingResolver.loadBindings({ 'clothing-system': { gender: '性别' } })
    try {
      entitySystem.register('character', 'g1', { id: 'g1', base: { 性别: 1 } })
      entitySystem.register('character', 'g2', { id: 'g2', base: { 性别: 2 } })
      const bra = createPart({ styleId: '蕾丝文胸' })
      expect(wear('g1', bra.id)).toBe(false)
      expect(wear('g2', bra.id)).toBe(true)
    } finally {
      bindingResolver.loadBindings({})
      entitySystem.unregister('character', 'g1')
      entitySystem.unregister('character', 'g2')
    }
  })
})

describe('clothing-system · 装配 / API / 条件', () => {
  it('API：穿脱后能读到部位状态与汇总', () => {
    const part = createPart({ styleId: '素色长裙', material: '纯棉' })
    wear('c1', part.id)
    const state = apiSystem.callSync('clothing', 'getRegionState', 'c1', 'groin_front')
    expect(state.exposure).toBeGreaterThan(0)
    const summary = apiSystem.callSync('clothing', 'getOutfitSummary', 'c1')
    expect(summary.visibleSerious).toBeGreaterThan(0)
  })

  it('条件路径：region 与 outfit', () => {
    const part = createPart({ styleId: '素色长裙', material: '纯棉' })
    wear('c1', part.id)
    const ctx: any = { selectedCharacterId: 'c1' }
    expect(resolvePath(['c1', 'region', 'groin_front', 'exposure'], ctx)).toBeGreaterThan(0)
    expect(resolvePath(['selected', 'outfit', 'visible_serious'], ctx)).toBeGreaterThan(0)
    expect(conditionEngine.evaluate('clothing.c1.outfit.visible_serious > 0', ctx)).toBe(true)
  })

  it('未覆盖的部位：可见度 1、暴露度 0', () => {
    expect(apiSystem.callSync('clothing', 'getRegionState', 'c1', 'face'))
      .toEqual({ visibility: 1, skinExposure: 0, silhouette: 0, exposure: 0 })
  })

  it('API：listStyles 过滤 category / gender / tag / material', () => {
    const bottoms = apiSystem.callSync('clothing', 'listStyles', { category: 'outer_bottom' })
    expect(bottoms.length).toBeGreaterThan(0)
    expect(bottoms.every((s: any) => s.category === 'outer_bottom')).toBe(true)

    const femaleSkirts = apiSystem.callSync('clothing', 'listStyles', { gender: 'female', tag: 'skirt' })
    expect(femaleSkirts.length).toBeGreaterThan(0)
    expect(femaleSkirts.every((s: any) => s.gender === 'female' || s.gender === 'unisex')).toBe(true)

    const denim = apiSystem.callSync('clothing', 'listStyles', { material: '牛仔' })
    expect(denim.some((s: any) => s.id === '牛仔裤')).toBe(true)
    expect(denim.every((s: any) =>
      s.fixedMaterial === '牛仔' || (s.fixedMaterial === undefined && (s.materials === null || s.materials.includes('牛仔'))),
    )).toBe(true)
  })
})

describe('clothing-system · 初始服装', () => {
  it('starting_clothing 扫描实例化并穿上（幂等）', () => {
    entitySystem.register('character', 'npc_start_cloth', {
      id: 'npc_start_cloth',
      name: 'npc',
      starting_clothing: [{ style: '蕾丝文胸', material: '蕾丝' }],
    })
    try {
      applyStartingClothing()
      expect(getOutfit('npc_start_cloth').worn).toHaveLength(1)
      applyStartingClothing()
      expect(getOutfit('npc_start_cloth').worn).toHaveLength(1)
    } finally {
      entitySystem.unregister('character', 'npc_start_cloth')
    }
  })
})

describe('clothing-system · 风格偏好', () => {
  it('默认轴：tag 轴带迁移别名，numeric 轴有 source', () => {
    const axes = getCatalog().preference.axes
    expect(axes.get('vibe:sultry')).toMatchObject({ kind: 'tag', group: 'vibe' })
    expect(axes.get('vibe:sultry')?.fromTags).toContain('sexy')
    expect(axes.get('exposure_comfort')).toMatchObject({ kind: 'numeric', source: 'region_exposure' })
  })

  it('样式轴向量：旧 tags 经别名命中，暴露度是 cover 平均不透明度', () => {
    const bra = getStyle('蕾丝文胸')!
    const trousers = getStyle('长裤')!
    expect(styleAxisVector(bra)['vibe:sultry']).toBe(1)
    expect(styleAxisVector(trousers)['vibe:sultry']).toBe(0)
    expect(styleAxisVector(bra).exposure_comfort).toBeGreaterThan(0)
  })

  it('派生权重：线性项 + 交互项 + 原型项，并做校准/软阈值', () => {
    const preference: PreferenceCatalog = {
      axes: new Map([['test:axis', { id: 'test:axis', kind: 'tag', group: 'test' }]]),
      derivations: [{
        axis: 'test:axis',
        coefficients: { shame: -0.5, perversion: 0.5 },
        interactions: [{ traits: ['shame', 'perversion'], coefficient: 0.25 }],
        archetypeCoefficients: { alpha: 0.5 },
        appliesTo: 'all',
        bias: 0,
        gain: 1,
      }],
      archetypes: new Map([
        ['alpha', { id: 'alpha', name: 'A', centroid: { shame: 0 }, preferences: {} }],
        ['beta', { id: 'beta', name: 'B', centroid: { shame: 100 }, preferences: {} }],
      ]),
      model: { archetypeTemperature: 0.1, softThreshold: 0.01 },
      stickiness: { base: 0.2, gain: 0.6, coefficients: { self_control: 0.8, curiosity: -0.5 } },
      bipolarTraits: new Set(['shame']),
    }
    const profile = derivePreferenceProfile({ shame: 0, perversion: 50 }, preference)
    expect(profile.preferences['test:axis']).toBeCloseTo(0.667, 2)
    expect(Object.keys(profile.archetypes)).toContain('alpha')
    const withInteraction = derivePreferenceProfile({ shame: 100, perversion: 100 }, preference)
    expect(withInteraction.preferences['test:axis']).toBeGreaterThan(0)
  })

  it('归一化：0..100 以 50 为中点；−100..100 的负侧用 150 半幅', () => {
    expect(normalizeTrait(0)).toBe(-1)
    expect(normalizeTrait(50)).toBe(0)
    expect(normalizeTrait(100)).toBe(1)
    expect(normalizeTrait(50, true)).toBe(0)
    expect(normalizeTrait(100, true)).toBe(1)
    expect(normalizeTrait(-100, true)).toBe(-1)
    expect(normalizeTrait(0, true)).toBeCloseTo(-1 / 3, 3)
  })

  it('原型标签：只留 top-k 并归一化', () => {
    const top = topArchetypes({ a: 0.9, b: 0.05, c: 0.03, d: 0.019, e: 0.001 }, 3, 0.02)
    expect(Object.keys(top)).toEqual(['a', 'b', 'c'])
    expect(Object.values(top).reduce((s, v) => s + v, 0)).toBeCloseTo(1, 6)
  })

  it('粘性：自制高、好奇低更高', () => {
    const preference: PreferenceCatalog = {
      axes: new Map(), derivations: [], archetypes: new Map(),
      model: { archetypeTemperature: 0.1, softThreshold: 0 },
      stickiness: { base: 0.2, gain: 0.6, coefficients: { self_control: 0.8, curiosity: -0.5 } },
      bipolarTraits: new Set(),
    }
    const cautious = deriveStickiness({ self_control: 100, curiosity: 0 }, preference)
    const restless = deriveStickiness({ self_control: 0, curiosity: 100 }, preference)
    expect(cautious).toBeGreaterThan(restless)
    expect(cautious).toBeLessThanOrEqual(0.8)
    expect(restless).toBeGreaterThanOrEqual(0.2)
  })

  it('默认偏好模型：原型、派生规则与双极刻度都已加载', () => {
    const preference = getCatalog().preference
    expect(preference.archetypes.size).toBeGreaterThanOrEqual(8)
    expect(preference.derivations.length).toBeGreaterThan(50)
    expect(preference.bipolarTraits.has('shame')).toBe(true)
    expect(preference.model.archetypeTemperature).toBeGreaterThan(0)
    const exposure = preference.derivations.find(r => r.axis === 'exposure_comfort')
    expect(exposure?.appliesTo).toBe('female')
  })

  it('性别调节：applies_to 跳过异性别，trait_male 覆盖系数', () => {
    const base: PreferenceCatalog = {
      axes: new Map([['t', { id: 't', kind: 'tag', group: 'g' }]]),
      derivations: [{
        axis: 't', coefficients: { shame: -1 }, interactions: [], archetypeCoefficients: {},
        appliesTo: 'female', bias: 0, gain: 1,
      }],
      archetypes: new Map(),
      model: { archetypeTemperature: 0.1, softThreshold: 0 },
      stickiness: { base: 0, gain: 0, coefficients: {} },
      bipolarTraits: new Set(),
    }
    expect(derivePreferenceProfile({ shame: 0 }, base, 'female').preferences.t).toBeCloseTo(1, 5)
    expect(derivePreferenceProfile({ shame: 0 }, base, 'male').preferences.t).toBeUndefined()

    const shared: PreferenceCatalog = {
      ...base,
      derivations: [{ ...base.derivations[0], appliesTo: 'all', maleCoefficients: { shame: 0.5 } }],
    }
    expect(derivePreferenceProfile({ shame: 0 }, shared, 'female').preferences.t).toBeCloseTo(1, 5)
    expect(derivePreferenceProfile({ shame: 0 }, shared, 'male').preferences.t).toBeCloseTo(-0.5, 5)
  })

  it('排序：偏好优雅且不喜暴露时，和服高于兔女郎服', () => {
    const ranked = rankStyles({ 'vibe:elegant': 1, exposure_comfort: -1 })
    const index = (id: string) => ranked.findIndex(s => s.id === id)
    expect(index('和服')).toBeGreaterThanOrEqual(0)
    expect(index('兔女郎服')).toBeGreaterThanOrEqual(0)
    expect(index('和服')).toBeLessThan(index('兔女郎服'))
  })

  it('API：偏好存取与 suggestStyle', () => {
    apiSystem.callSync('clothing', 'setPreferences', 'c1', { 'vibe:elegant': 1 })
    expect(apiSystem.callSync('clothing', 'getPreferences', 'c1')).toEqual({ 'vibe:elegant': 1 })
    expect(apiSystem.callSync('clothing', 'suggestStyle', 'c1')).not.toBeNull()
  })

  it('API：原型标签存取、目录与模型参数', () => {
    apiSystem.callSync('clothing', 'setArchetypes', 'c1', { total_nympho: 0.7, mischief: 0.3 })
    expect(apiSystem.callSync('clothing', 'getArchetypes', 'c1')).toEqual({ total_nympho: 0.7, mischief: 0.3 })
    const archetypes = apiSystem.callSync('clothing', 'listArchetypes') as Array<{ id: string; name: string }>
    expect(archetypes.length).toBeGreaterThanOrEqual(8)
    expect(archetypes.some(a => a.id === 'total_nympho')).toBe(true)
    expect(apiSystem.callSync('clothing', 'getPreferenceModel')).toHaveProperty('softThreshold')
  })

  it('排序加项：熟悉度 × 粘性可压过偏好', () => {
    const ranked = rankStyles({ 'vibe:sultry': 1 }, { category: 'underwear_top' }, {},
      style => (style.id === '裹胸布' ? 2 : 0))
    expect(ranked[0]?.id).toBe('裹胸布')
  })

  it('API：stickiness 存取并钳制', () => {
    apiSystem.callSync('clothing', 'setStickiness', 'c1', 0.8)
    expect(apiSystem.callSync('clothing', 'getStickiness', 'c1')).toBe(0.8)
    apiSystem.callSync('clothing', 'setStickiness', 'c1', 9)
    expect(apiSystem.callSync('clothing', 'getStickiness', 'c1')).toBe(1)
  })
})

describe('clothing-system · 前提与效果', () => {
  it('前提：裸露 / 裙子', () => {
    const ctx: any = { sourceId: 'c1', player: { id: 'c1' } }
    expect(conditionEngine.evaluatePremises(['CLOTHING_NUDE'], ctx)).toBe(true)
    const skirt = createPart({ styleId: '素色长裙' })
    wear('c1', skirt.id)
    expect(conditionEngine.evaluatePremises(['CLOTHING_SKIRT'], ctx)).toBe(true)
    expect(conditionEngine.evaluatePremises(['CLOTHING_NUDE'], ctx)).toBe(false)
  })

  it('效果：clothing_take_off_all 进 stash，clothing_wear_all 穿回', () => {
    const bra = createPart({ styleId: '蕾丝文胸' })
    wear('c1', bra.id)
    const takeOffAll = effectTypeRegistry.getHandler('clothing_take_off_all')!
    const wearAll = effectTypeRegistry.getHandler('clothing_wear_all')!
    takeOffAll({ excludeCategories: ['decoration'] }, { _targetIds: ['c1'] })
    expect(getOutfit('c1').worn).toEqual([])
    expect(getOutfit('c1').stashed).toEqual([bra.id])
    wearAll({}, { _targetIds: ['c1'] })
    expect(getOutfit('c1').worn).toEqual([bra.id])
  })
})

describe('clothing-system · 参数刻度', () => {
  const scaleRaw = (toml: string) => ({
    '/src/plugins/clothing-system/data/default/clothing-scales.toml': toml,
  })

  it('ordered：按 min 排序读取；缺口被拒绝', () => {
    const scales = loadScales(scaleRaw(`
[scales.dur]
kind = "ordered"
min = 0
max = 100
[scales.dur.brackets.b]
label = "B"
min = 50
max = 100
[scales.dur.brackets.a]
label = "A"
min = 0
max = 50
`), 'test-mod')
    const dur = scales.get('dur')
    expect(dur?.kind).toBe('ordered')
    if (dur?.kind === 'ordered') expect(dur.brackets.map(b => b.id)).toEqual(['a', 'b'])

    const broken = loadScales(scaleRaw(`
[scales.dur]
kind = "ordered"
min = 0
max = 100
[scales.dur.brackets.a]
label = "A"
min = 0
max = 40
[scales.dur.brackets.b]
label = "B"
min = 50
max = 100
`), 'test-mod')
    expect(broken.has('dur')).toBe(false)
  })

  it('centered：距离必须递增、大于中性半径并覆盖端点', () => {
    const ok = loadScales(scaleRaw(`
[scales.fit]
kind = "centered"
min = 0
max = 100
center = 50
neutral_label = "合身"
neutral_radius = 10
distances = [30, 50]
low_labels = ["宽松"]
high_labels = ["紧身"]
`), 'test-mod')
    expect(ok.get('fit')?.kind).toBe('centered')

    const bad = loadScales(scaleRaw(`
[scales.fit]
kind = "centered"
min = 0
max = 100
center = 50
neutral_label = "合身"
neutral_radius = 10
distances = [5, 50]
low_labels = ["宽松"]
high_labels = ["紧身"]
`), 'test-mod')
    expect(bad.has('fit')).toBe(false)
  })

  it('tierOf ordered：min 闭 max 开，两端收边', () => {
    const scale: OrderedScale = {
      kind: 'ordered', id: 'dur', name: 'dur', min: 0, max: 100,
      brackets: [
        { id: 'a', label: 'A', min: 0, max: 50 },
        { id: 'b', label: 'B', min: 50, max: 100 },
      ],
    }
    expect((tierOf(scale, 0) as any).id).toBe('a')
    expect((tierOf(scale, 49.9) as any).id).toBe('a')
    expect((tierOf(scale, 50) as any).id).toBe('b')
    expect((tierOf(scale, 100) as any).id).toBe('b')
    expect((tierOf(scale, -5) as any).id).toBe('a')
  })

  it('tierOf centered：中性带、两侧、标签沿用', () => {
    const scale: CenteredScale = {
      kind: 'centered', id: 'fit', name: 'fit', min: 0, max: 100, center: 50,
      neutralLabel: '合身', neutralRadius: 10, distances: [30, 50],
      lowLabels: ['宽松', '大了一号'], highLabels: ['紧身', '紧绷'],
    }
    expect((tierOf(scale, 50) as any).neutral).toBe(true)
    expect((tierOf(scale, 39) as any).side).toBe('low')
    expect((tierOf(scale, 39) as any).label).toBe('宽松')
    expect((tierOf(scale, 20) as any).label).toBe('大了一号')
    expect((tierOf(scale, 90) as any).label).toBe('紧绷')

    const oneSided: CenteredScale = {
      ...scale, id: 'thickness', min: 0, max: 1, center: 0.5, neutralRadius: 0.1,
      distances: [0.25, 0.4, 0.5], lowLabels: ['薄', '超薄', '透肉'], highLabels: ['厚'],
    }
    expect((tierOf(oneSided, 0.95) as any).label).toBe('厚')
    expect((tierOf(oneSided, 0.05) as any).label).toBe('透肉')
  })

  it('API：getTier / getPartTier', () => {
    const part = createPart({ styleId: '布衣', material: '纯棉' })
    expect(apiSystem.callSync('clothing', 'getTier', 'durability', 65).id).toBe('holed')
    expect(apiSystem.callSync('clothing', 'getTier', 'fit', 50).label).toBe('合身')
    expect(apiSystem.callSync('clothing', 'getPartTier', part.id, 'durability').label).toBe('崭新')
    expect(apiSystem.callSync('clothing', 'getPartTier', part.id, 'thickness').label).toBe('正常')
    expect(apiSystem.callSync('clothing', 'getPartTier', part.id, 'fit').label).toBe('合身')
  })
})

describe('clothing-system · 线性偏好模型', () => {
  it('默认目录加载拟合线性模型（特征、男女轴规则）', () => {
    const model = getCatalog().preference.linearModel
    expect(model).toBeTruthy()
    expect(model!.features.has('trait.self_confidence')).toBe(true)
    expect(model!.features.has('technique.欲望')).toBe(true)
    expect(model!.features.has('body.臀凸比')).toBe(true)
    expect(model!.features.has('age.外表年龄')).toBe(true)
    expect(model!.features.has('setting.zongman')).toBe(true)
    expect(model!.female.has('exposure_comfort')).toBe(true)
    expect(model!.male.has('exposure_comfort')).toBe(true)
    expect(model!.female.has('erotic_preference')).toBe(true)
  })

  it('deriveLinearPreferenceProfile：bias + Σ coef × feature，clamp/软阈值', () => {
    const preference: PreferenceCatalog = {
      axes: new Map([['a', { id: 'a', kind: 'tag', group: 'g' }]]),
      derivations: [], archetypes: new Map(),
      model: { archetypeTemperature: 0.1, softThreshold: 0.01 },
      stickiness: { base: 0, gain: 0, coefficients: {} },
      bipolarTraits: new Set(),
      linearModel: {
        softThreshold: 0.05,
        defaultSetting: 'wuxia',
        features: new Map(),
        female: new Map([['a', { axis: 'a', bias: 0.1, coefficients: { f1: 2, f2: -1 } }]]),
        male: new Map([['a', { axis: 'a', bias: 0, coefficients: { f1: -0.5 } }]]),
      },
    }
    expect(deriveLinearPreferenceProfile({ f1: 0.2, f2: 0.1 }, preference, 'female').preferences.a).toBeCloseTo(0.4, 5)
    expect(deriveLinearPreferenceProfile({ f1: 1, f2: 0 }, preference, 'male').preferences.a).toBeCloseTo(-0.5, 5)
    expect(deriveLinearPreferenceProfile({ f1: 0, f2: 0 }, preference, 'female').preferences.a).toBeCloseTo(0.1, 5)
    expect(deriveLinearPreferenceProfile({ f1: 0, f2: 0 }, preference, 'male').preferences.a).toBe(0)
  })

  it('API：线性特征解析（无 trait/ability/body 插件时用默认值）', () => {
    const values = apiSystem.callSync('clothing', 'getLinearFeatureValues', 'unknown-char') as Record<string, number>
    expect(values).toBeTruthy()
    const pick = (prefix: string) => Object.entries(values).find(([key]) => key.startsWith(prefix))?.[1]
    expect(pick('trait.self')).toBe(0)
    expect(pick('technique.')).toBe(0)
    expect(pick('age.')).toBe(18)
    expect(Object.keys(values).filter(key => key.startsWith('setting.')).every(key => values[key] === 0)).toBe(true)
  })

  it('API：线性特征读取外表年龄（回退年龄）与题材；derivePreferences 走线性模型', () => {
    entitySystem.register('character', 'lin_age', {
      id: 'lin_age', name: 'lin', base: { '性别': 2, '年龄': 33, '题材': 'zongman' },
    })
    entitySystem.register('character', 'lin_age2', {
      id: 'lin_age2', name: 'lin2', base: { '性别': 1, '外表年龄': 22 },
    })
    try {
      const v1 = apiSystem.callSync('clothing', 'getLinearFeatureValues', 'lin_age') as Record<string, number>
      const pick = (values: Record<string, number>, prefix: string) =>
        Object.entries(values).find(([key]) => key.startsWith(prefix))?.[1]
      expect(pick(v1, 'age.')).toBe(33)
      expect(Object.entries(v1).some(([key, value]) => key.startsWith('setting.') && value === 1)).toBe(true)
      const v2 = apiSystem.callSync('clothing', 'getLinearFeatureValues', 'lin_age2') as Record<string, number>
      expect(pick(v2, 'age.')).toBe(22)
      const derived = apiSystem.callSync('clothing', 'derivePreferences', 'lin_age') as Record<string, number>
      expect(typeof derived.exposure_comfort).toBe('number')
      expect(derived.exposure_comfort).toBeGreaterThanOrEqual(-1)
      expect(derived.exposure_comfort).toBeLessThanOrEqual(1)
    } finally {
      entitySystem.unregister('character', 'lin_age')
      entitySystem.unregister('character', 'lin_age2')
    }
  })
})
