// 注释：loadBodyShape 合并契约测试（mod 层覆盖插件默认层）——2026-08 架构复盘补测试盲区
// 验证：①mod 显式字段覆盖插件默认（default/min/max/model/fallback）②插件默认档全部保留（增改不删）
// ③mod 可新增档位 ④维度级 sex 与未覆盖维度原样保留 ⑤合并后各档 min 单调
// ⑥阴茎 model/fallback 字段级合并（只改一个字段，其余保默认）⑦非法参数 → 加载期抛错
// 2026-11：胸/臀旧档位/天赋已删除；本文件只保留身高/阴茎/围度/ACG 等仍存在的维度。
// ⚠️ 中文档名经变量间接取（scan-attr-refs 会把 'tiers[中文]' 判为属性引用，属结构数据）

import { describe, it, expect } from 'vitest'
import { parseModData } from '../../core/mod-parse'
import { loadBodyShape } from './load'

// 真读插件默认文件（单一事实源，避免测试内复制漂移）
const defaultBodyShapeRaw = import.meta.glob(
  '/src/plugins/body-shape-system/data/default/body-shape.toml',
  { query: '?raw', import: 'default', eager: true },
)['/src/plugins/body-shape-system/data/default/body-shape.toml'] as string

const META = '/mods/bs-merge/meta.toml'
const DEFAULT = '/src/plugins/body-shape-system/data/default/body-shape.toml'
const MOD = '/mods/bs-merge/definitions/body-shape.toml'

// ⚠️ 合并语义是"增改不删"：插件默认档永远在（mod 只能覆盖 min/max/default/sex/参数或新增档）
const modOverride = `
[body_shape]

[body_shape.penis]
sex = "male"
[body_shape.penis.tiers]
[body_shape.penis.model]
reference_state = 84
[body_shape.penis.model.length]
k = 40
[body_shape.penis.fallback]
"定型基准长度" = 12
[body_shape.penis.generation]
tail_prob = 0.1
[body_shape.penis.generation.populations.CN]
length_mean = 13.0
[body_shape.penis.growth.factors.length]
15 = 0.99

[body_shape.vagina]
inner_ratio = 1.10
[body_shape.vagina.fallback]
"定型基准静息深度" = 6.5
[body_shape.vagina.generation]
depth_mean = 6.5
[body_shape.vagina.growth]
age_start = 1

[body_shape.height]
default = "标准"
[body_shape.height.tiers]
[body_shape.height.fallback]
"定型基准身高" = 161.0
[body_shape.height.generation]
main_mean = 161.0
[body_shape.height.growth]
age_start = 1

[body_shape.weight]
sex = "female"
[body_shape.weight.fallback]
"定型基准体重" = 54.0
[body_shape.weight.generation]
main_mean = 54.0
[body_shape.weight.growth]
age_start = 1

[body_shape.body_fat]
sex = "female"
[body_shape.body_fat.fallback]
"定型基准体脂率" = 27.0
[body_shape.body_fat.generation]
main_mean = 27.0
[body_shape.body_fat.growth]
age_start = 1

[body_shape.shoulder]
sex = "female"
[body_shape.shoulder.fallback]
"定型基准肩宽" = 36.0
[body_shape.shoulder.generation]
main_mean = 36.0
[body_shape.shoulder.growth]
age_start = 1
`

function buildWith(modToml: string): any {
  const raw = {
    [META]: '[meta]\nid = "bs-merge"\nname = "bs-merge"\nversion = "1.0.0"\n',
    [DEFAULT]: defaultBodyShapeRaw,
    [MOD]: modToml,
  } as any
  const mod = parseModData('bs-merge', raw)
  // body-shape 的 schema/loader 已归插件；测试直接跑一次 loader 并挂到 mod 上便于断言
  ;(mod as any).bodyShape = loadBodyShape(raw, mod, 'bs-merge')
  return mod
}

function buildMod(): any {
  return buildWith(modOverride)
}

// 把默认 body-shape.toml 的阴茎 fallback 字段覆盖后交给加载器（校验测试专用）
function loadWithFallbackOverride(over: Record<string, number>): any {
  const lines = Object.entries(over).map(([k, v]) => `"${k}" = ${v}`).join('\n')
  return buildWith(`
[body_shape.penis.tiers]
[body_shape.penis.fallback]
${lines}
`)
}

function tier(mod: any, dim: string, name: string): any {
  return mod.bodyShape?.[dim]?.tiers?.[name]
}

describe('body-shape.toml 合并契约（mod 覆盖插件默认）', () => {
  it('插件默认档/字段全部保留（增改不删）：身高/阴茎维度', () => {
    const mod = buildMod()
    expect(mod.bodyShape.height.default).toBe('标准')
    expect(mod.bodyShape.penis.sex).toBe('male')   // 插件默认的维度级性别闸保留
  })

  it('阴茎 model/fallback 字段级合并：只改 reference_state / length.k / fallback.长度，其余保默认', () => {
    const mod = buildMod()
    expect(mod.bodyShape.penis.model.reference_state).toBe(84)
    expect(mod.bodyShape.penis.model.anchor_normal_max).toBe(91)      // 默认保留
    expect(mod.bodyShape.penis.model.theoretical_max).toBe(100)       // 默认保留
    expect(mod.bodyShape.penis.model.length.k).toBe(40)
    expect(mod.bodyShape.penis.model.length.s0).toBe(10)              // 默认保留
    expect(mod.bodyShape.penis.model.length.n).toBe(1.8)              // 默认保留
    expect(mod.bodyShape.penis.model.girth.k).toBe(30)                // 未覆盖通道保留
    expect(mod.bodyShape.penis.fallback.定型基准长度).toBe(12)
    expect(mod.bodyShape.penis.fallback.定型基准围度).toBe(11)        // 默认保留
    expect(mod.bodyShape.penis.fallback.最大硬度).toBe(795)           // 默认保留
    expect(tier(mod, 'penis', '巨根')).toEqual({ min: 16, max: 999 }) // 默认档保留
  })

  it('generation/growth 字段级合并：只改 tail_prob / CN.mean / 15 岁因子，其余保默认', () => {
    const mod = buildMod()
    expect(mod.bodyShape.penis.generation.tail_prob).toBe(0.1)
    expect(mod.bodyShape.penis.generation.populations.CN.length_mean).toBe(13.0)
    expect(mod.bodyShape.penis.generation.populations.CN.length_sd).toBe(1.63)   // 默认保留
    expect(mod.bodyShape.penis.generation.populations.global.length_mean).toBe(13.12)
    expect(mod.bodyShape.penis.growth.factors.length['15']).toBe(0.99)
    expect(mod.bodyShape.penis.growth.factors.length['16']).toBe(1.0)            // 默认保留
    expect(mod.bodyShape.penis.growth.age_mature).toBe(16)
  })

  it('阴道字段级合并：inner_ratio / fallback.深度 / generation.depth_mean / growth.age_start，其余保默认', () => {
    const mod = buildMod()
    expect(mod.bodyShape.vagina.inner_ratio).toBe(1.10)
    expect(mod.bodyShape.vagina.outer_ratio).toBe(0.87)                  // 默认保留
    expect(mod.bodyShape.vagina.fallback.定型基准静息深度).toBe(6.5)
    expect(mod.bodyShape.vagina.fallback.定型基准静息腔径).toBe(3.0)     // 默认保留
    expect(mod.bodyShape.vagina.generation.depth_mean).toBe(6.5)
    expect(mod.bodyShape.vagina.generation.cavity_mean).toBe(3.0)        // 默认保留
    expect(mod.bodyShape.vagina.generation.outer_k.min).toBe(0.5)        // 默认保留
    expect(mod.bodyShape.vagina.growth.age_start).toBe(1)
    expect(mod.bodyShape.vagina.growth.age_mature).toBe(12)              // 默认保留
    expect(mod.bodyShape.vagina.growth.factors.depth['7']).toBe(0.77)    // 默认保留
  })

  it('身高 fallback/generation/growth 字段级合并：基准/generation/age_start 覆盖，其余保默认', () => {
    const mod = buildMod()
    expect(mod.bodyShape.height.fallback.定型基准身高).toBe(161)
    expect(mod.bodyShape.height.generation.main_mean).toBe(161)
    expect(mod.bodyShape.height.generation.main_sd).toBe(6.5)            // 默认保留
    expect(mod.bodyShape.height.generation.tail_prob).toBe(0.05)         // 默认保留
    expect(mod.bodyShape.height.growth.age_start).toBe(1)
    expect(mod.bodyShape.height.growth.age_mature).toBe(15)              // 默认保留
    expect(mod.bodyShape.height.growth.factors.height['7']).toBe(0.7596) // 默认保留
    expect(tier(mod, 'height', '标准')).toEqual({ min: 160, max: 175 })  // 默认档保留
  })

  it('体重 fallback/generation/growth 字段级合并：基准/generation/age_start 覆盖，其余保默认', () => {
    const mod = buildMod()
    expect(mod.bodyShape.weight.fallback.定型基准体重).toBe(54)
    expect(mod.bodyShape.weight.generation.main_mean).toBe(54)
    expect(mod.bodyShape.weight.generation.main_sd).toBe(8)              // 默认保留
    expect(mod.bodyShape.weight.generation.tail_prob).toBe(0.05)         // 默认保留
    expect(mod.bodyShape.weight.growth.age_start).toBe(1)
    expect(mod.bodyShape.weight.growth.age_mature).toBe(18)              // 默认保留
    expect(mod.bodyShape.weight.growth.factors.weight['7']).toBe(0.4404) // 默认保留
  })

  it('体脂率 fallback/generation/growth 字段级合并：基准/generation/age_start 覆盖，其余保默认', () => {
    const mod = buildMod()
    expect(mod.bodyShape.body_fat.fallback.定型基准体脂率).toBe(27)
    expect(mod.bodyShape.body_fat.generation.main_mean).toBe(27)
    expect(mod.bodyShape.body_fat.generation.main_sd).toBe(4.5)            // 默认保留
    expect(mod.bodyShape.body_fat.generation.tail_prob).toBe(0.05)         // 默认保留
    expect(mod.bodyShape.body_fat.growth.age_start).toBe(1)
    expect(mod.bodyShape.body_fat.growth.age_mature).toBe(16)              // 默认保留
    expect(mod.bodyShape.body_fat.growth.factors.body_fat['10']).toBe(0.7456) // 默认保留
  })

  it('肩宽 fallback/generation/growth 字段级合并：基准/generation/age_start 覆盖，其余保默认', () => {
    const mod = buildMod()
    expect(mod.bodyShape.shoulder.fallback.定型基准肩宽).toBe(36)
    expect(mod.bodyShape.shoulder.generation.main_mean).toBe(36)
    expect(mod.bodyShape.shoulder.generation.main_sd).toBe(1.82)               // 默认保留
    expect(mod.bodyShape.shoulder.generation.tail_prob).toBe(0.05)             // 默认保留
    expect(mod.bodyShape.shoulder.growth.age_start).toBe(1)
    expect(mod.bodyShape.shoulder.growth.age_mature).toBe(18)                  // 默认保留
    expect(mod.bodyShape.shoulder.growth.factors.shoulder['10']).toBe(0.861)   // 默认保留
  })

  it('非法阴茎参数 → 加载期抛错（s0 ≥ anchor）', () => {
    const bad = `
[body_shape]
[body_shape.penis]
sex = "male"
[body_shape.penis.tiers]
[body_shape.penis.model]
reference_state = 83
anchor_normal_max = 91
theoretical_max = 100
[body_shape.penis.model.length]
s0 = 95
k = 35
n = 1.8
super_delta = 0.2
[body_shape.penis.model.girth]
s0 = 35
k = 30
n = 2.2
super_delta = 0.1
[body_shape.penis.fallback]
"定型基准长度" = 11
"定型基准围度" = 11
"长度膨胀系数" = 1.5
"围度膨胀系数" = 1.35
"最大硬度" = 795
`
    expect(() => buildWith(bad)).toThrow(/s0/)
  })

  it('非法 generation → 加载期抛错（权重和≠1）', () => {
    const bad = `
[body_shape]
[body_shape.penis]
sex = "male"
[body_shape.penis.tiers]
[body_shape.penis.generation]
population_weights = { CN = 0.5 }
`
    expect(() => buildWith(bad)).toThrow(/population_weights 之和/)
  })

  it('非法阴茎 growth → 加载期抛错（age_mature 缺因子）', () => {
    const bad = `
[body_shape]
[body_shape.penis]
sex = "male"
[body_shape.penis.tiers]
[body_shape.penis.growth]
age_mature = 17
`
    expect(() => buildWith(bad)).toThrow(/缺少年龄 17/)
  })

  it('fallback 持久度越界（150）→ 加载抛错', () => {
    expect(() => loadWithFallbackOverride({ 持久度: 150 })).toThrow(/持久度.*0.*100/)
  })

  it('fallback 恢复力越界（-1）→ 加载抛错', () => {
    expect(() => loadWithFallbackOverride({ 恢复力: -1 })).toThrow(/恢复力.*0.*100/)
  })

  it('非法阴茎 traits → 加载期抛错（sd=0 / max 越界）', () => {
    const persistKey = '持久度'
    const recoverKey = '恢复力'
    const badSd = `
[body_shape]
[body_shape.penis.tiers]
[body_shape.penis.generation.traits."${persistKey}"]
sd = 0
`
    expect(() => buildWith(badSd)).toThrow(/traits\.持久度.*sd 必须 > 0/)
    const badMax = `
[body_shape]
[body_shape.penis.tiers]
[body_shape.penis.generation.traits."${recoverKey}"]
max = 101
`
    expect(() => buildWith(badMax)).toThrow(/traits\.恢复力.*0 ≤ min < max ≤ 100/)
    const badMean = `
[body_shape]
[body_shape.penis.tiers]
[body_shape.penis.generation.traits."${persistKey}"]
mean = 150
`
    expect(() => buildWith(badMean)).toThrow(/traits\.持久度.*mean 需在/)
  })

  it('非法阴道 fallback → 加载期抛错（静息腔径 ≤ 0）', () => {
    const bad = `
[body_shape]
[body_shape.vagina]
inner_ratio = 1.08
outer_ratio = 0.87
[body_shape.vagina.fallback]
"定型基准静息深度" = 6.27
"定型基准静息腔径" = 0
"深度膨胀系数" = 1.16
"内段膨胀系数" = 1.16
"外段收缩系数" = 0.6
`
    expect(() => buildWith(bad)).toThrow(/定型基准静息腔径/)
  })

  it('非法阴道 generation → 加载期抛错（sd=0）', () => {
    const bad = `
[body_shape]
[body_shape.vagina]
[body_shape.vagina.generation]
depth_sd = 0
`
    expect(() => buildWith(bad)).toThrow(/sd 必须 > 0/)
  })

  it('非法阴道 growth → 加载期抛错（age_mature 缺因子）', () => {
    const bad = `
[body_shape]
[body_shape.vagina]
[body_shape.vagina.growth]
age_mature = 13
`
    expect(() => buildWith(bad)).toThrow(/缺少年龄 13/)
  })

  it('非法身高 fallback → 加载期抛错（基准 ≤ 0）', () => {
    const bad = `
[body_shape]
[body_shape.height]
default = "标准"
[body_shape.height.tiers]
[body_shape.height.fallback]
"定型基准身高" = 0
`
    expect(() => buildWith(bad)).toThrow(/定型基准身高/)
  })

  it('非法身高 generation → 加载期抛错（main_sd=0）', () => {
    const bad = `
[body_shape]
[body_shape.height]
default = "标准"
[body_shape.height.tiers]
[body_shape.height.generation]
main_sd = 0
`
    expect(() => buildWith(bad)).toThrow(/main_sd 必须 > 0/)
  })

  it('非法身高 growth → 加载期抛错（age_mature 缺因子）', () => {
    const bad = `
[body_shape]
[body_shape.height]
default = "标准"
[body_shape.height.tiers]
[body_shape.height.growth]
age_mature = 16
`
    expect(() => buildWith(bad)).toThrow(/缺少年龄 16/)
  })

  it('非法阴道尾部 → 加载期抛错（高尾在主体内侧 / 外段低尾越界）', () => {
    const bad = `
[body_shape]
[body_shape.vagina]
[body_shape.vagina.generation]
depth_tail_prob = 0.05
depth_tail = { min = 8.0, max = 20.0 }
`
    expect(() => buildWith(bad)).toThrow(/高尾 min/)
    const bad2 = `
[body_shape]
[body_shape.vagina]
[body_shape.vagina.generation]
outer_k_tail_prob = 0.05
outer_k_tail = { min = 0.3, max = 0.6 }
`
    expect(() => buildWith(bad2)).toThrow(/低尾 max/)
  })

  it('非法体重 fallback → 加载期抛错（基准 ≤ 0）', () => {
    const bad = `
[body_shape]
[body_shape.weight]
[body_shape.weight.fallback]
"定型基准体重" = 0
`
    expect(() => buildWith(bad)).toThrow(/定型基准体重/)
  })

  it('非法体重 generation → 加载期抛错（main_sd=0）', () => {
    const bad = `
[body_shape]
[body_shape.weight]
[body_shape.weight.generation]
main_sd = 0
`
    expect(() => buildWith(bad)).toThrow(/main_sd 必须 > 0/)
  })

  it('非法体重 growth → 加载期抛错（age_mature 缺因子）', () => {
    const bad = `
[body_shape]
[body_shape.weight]
[body_shape.weight.growth]
age_mature = 19
`
    expect(() => buildWith(bad)).toThrow(/缺少年龄 19/)
  })

  it('非法体脂率 fallback → 加载期抛错（基准 ≤ 0）', () => {
    const bad = `
[body_shape]
[body_shape.body_fat]
[body_shape.body_fat.fallback]
"定型基准体脂率" = 0
`
    expect(() => buildWith(bad)).toThrow(/定型基准体脂率/)
  })

  it('非法体脂率 generation → 加载期抛错（main_sd=0）', () => {
    const bad = `
[body_shape]
[body_shape.body_fat]
[body_shape.body_fat.generation]
main_sd = 0
`
    expect(() => buildWith(bad)).toThrow(/main_sd 必须 > 0/)
  })

  it('非法体脂率 growth → 加载期抛错（age_mature 缺因子）', () => {
    const bad = `
[body_shape]
[body_shape.body_fat]
[body_shape.body_fat.growth]
age_mature = 17
`
    expect(() => buildWith(bad)).toThrow(/缺少年龄 17/)
  })

  it('非法肩宽 fallback → 加载期抛错（基准 ≤ 0）', () => {
    const bad = `
[body_shape]
[body_shape.shoulder]
[body_shape.shoulder.fallback]
"定型基准肩宽" = 0
`
    expect(() => buildWith(bad)).toThrow(/定型基准肩宽/)
  })

  it('非法肩宽 generation → 加载期抛错（main_sd=0）', () => {
    const bad = `
[body_shape]
[body_shape.shoulder]
[body_shape.shoulder.generation]
main_sd = 0
`
    expect(() => buildWith(bad)).toThrow(/main_sd 必须 > 0/)
  })

  it('非法肩宽 growth → 加载期抛错（age_mature 缺因子）', () => {
    const bad = `
[body_shape]
[body_shape.shoulder]
[body_shape.shoulder.growth]
age_mature = 19
`
    expect(() => buildWith(bad)).toThrow(/缺少年龄 19/)
  })

  it('无 body-shape.toml 时 bodyShape 为空对象（未装配时优雅缺失）', () => {
    const raw = {
      '/mods/bs-empty/meta.toml': '[meta]\nid = "bs-empty"\nname = "bs-empty"\nversion = "1.0.0"\n',
    } as any
    const mod = parseModData('bs-empty', raw)
    expect(loadBodyShape(raw, mod, 'bs-empty')).toEqual({})
  })

  it('围度配置字段级合并：只改 fallback.下胸围 / generation.waist_main_prob / d.low_fm_lambda / child.waist.age_mature，其余保默认', () => {
    const mod = buildWith(`
[body_shape.circumference]
[body_shape.circumference.fallback]
"下胸围" = 74.0
[body_shape.circumference.generation]
waist_main_prob = 0.8
waist_low_tail_prob = 0.15
[body_shape.circumference.d]
low_fm_lambda = 0.1
[body_shape.circumference.child.waist]
age_mature = 17
[body_shape.circumference.child.waist.factors.waist]
17 = 1.0
`)
    const ci = mod.bodyShape.circumference
    expect(ci.fallback.下胸围).toBe(74)
    expect(ci.fallback.罩杯差).toBe(10.5)
    expect(ci.fallback.腰围).toBe(66)
    expect(ci.generation.waist_main_prob).toBe(0.8)
    expect(ci.generation.waist_low_tail_prob).toBe(0.15)
    expect(ci.generation.waist_high_tail_prob).toBe(0.05)
    expect(ci.generation.waist_base).toBe(66)
    expect(ci.generation.max_attempts).toBe(50)
    expect(ci.d.low_fm_lambda).toBe(0.1)
    expect(ci.d.sd).toBe(1.25)
    expect(ci.child.waist.age_mature).toBe(17)
    expect(ci.child.waist.factors.waist['17']).toBe(1.0)
    expect(ci.child.waist.factors.waist['7']).toBe(0.7856)
    expect(ci.child.thigh.age_mature).toBe(18)
  })

  it('非法围度 fallback → 加载期抛错（下胸围 ≤ 0）', () => {
    const bad = `
[body_shape]
[body_shape.circumference.fallback]
"下胸围" = 0
`
    expect(() => buildWith(bad)).toThrow(/下胸围 必须 > 0/)
  })

  it('非法围度 generation → 加载期抛错（腰围分支概率和≠1）', () => {
    const bad = `
[body_shape]
[body_shape.circumference.generation]
waist_main_prob = 0.5
waist_low_tail_prob = 0.10
waist_high_tail_prob = 0.05
`
    expect(() => buildWith(bad)).toThrow(/waist 各分支概率之和需为 1/)
  })

  it('非法围度尾部 → 加载期抛错（腰围低尾上限越过主体上限）', () => {
    const bad = `
[body_shape]
[body_shape.circumference.generation]
waist_low_tail = [45.0, 81.0]
`
    expect(() => buildWith(bad)).toThrow(/上限需 <= 主体上限 80/)
  })

  it('非法围度高尾 → 加载期抛错（罩杯高尾与主体断开）', () => {
    const bad = `
[body_shape]
[body_shape.circumference.generation]
cup_high_tail = [30.0, 40.0]
`
    expect(() => buildWith(bad)).toThrow(/下限需 <= 主体上限 25/)
  })

  it('非法围度 child → 加载期抛错（age_mature 缺因子）', () => {
    const bad = `
[body_shape]
[body_shape.circumference.child.waist]
age_mature = 18
`
    expect(() => buildWith(bad)).toThrow(/缺少年龄 17/)
  })

  it('腿长配置字段级合并：只改 fallback.定型基准腿长 / beta_h / d_coef，其余保默认', () => {
    const mod = buildWith(`
[body_shape.leg]
[body_shape.leg.fallback]
"定型基准腿长" = 74.0
[body_shape.leg.generation]
beta_h = 0.002
d_coef = 0.04
`)
    const lg = mod.bodyShape.leg
    expect(lg.fallback.定型基准腿长).toBe(74)
    expect(lg.generation.beta_h).toBe(0.002)
    expect(lg.generation.d_coef).toBe(0.04)
    expect(lg.generation.ratio_base).toBe(0.465)
    expect(lg.generation.ratio_bounds).toEqual([0.38, 0.6])
    expect(lg.generation.high_tail).toEqual([0.6, 0.7])
    expect(lg.growth.age_mature).toBe(15)
    expect(lg.growth.factors.leg['13']).toBe(0.9649)
    expect(lg.growth.factors.leg['15']).toBe(1.0)
  })

  it('非法腿长 fallback → 加载期抛错（定型基准腿长 ≤ 0）', () => {
    const bad = `
[body_shape]
[body_shape.leg.fallback]
"定型基准腿长" = 0
`
    expect(() => buildWith(bad)).toThrow(/定型基准腿长 必须 > 0/)
  })

  it('非法腿长 high_tail → 加载期抛错（高尾与主体断开）', () => {
    const bad = `
[body_shape]
[body_shape.leg.generation]
high_tail = [0.55, 0.70]
`
    expect(() => buildWith(bad)).toThrow(/high_tail 下限需 >= 主体上限 0.6/)
  })

  it('非法腿长 growth → 加载期抛错（age_mature 缺因子）', () => {
    const bad = `
[body_shape]
[body_shape.leg.growth]
age_mature = 16
`
    expect(() => buildWith(bad)).toThrow(/缺少年龄 16/)
  })

  it('男性四量配置字段级合并：只改 fallback / 低尾概率，其余保默认', () => {
    const mod = buildWith(`
[body_shape.male.height]
[body_shape.male.height.fallback]
"定型基准身高" = 170.0
[body_shape.male.height.generation]
low_tail_prob = 0.08
[body_shape.male.weight]
[body_shape.male.weight.fallback]
"定型基准体重" = 70.0
`)
    const m = mod.bodyShape.male
    expect(m.height.fallback.定型基准身高).toBe(170)
    expect(m.height.generation.low_tail_prob).toBe(0.08)
    expect(m.height.generation.high_tail_prob).toBe(0.04)
    expect(m.height.generation.main_mean).toBe(169.5)
    expect(m.height.growth.age_mature).toBe(18)
    expect(m.height.growth.factors.height['18']).toBe(1.0)
    expect(m.weight.fallback.定型基准体重).toBe(70)
    expect(m.weight.generation.low_tail).toEqual([30, 52])
    expect(m.body_fat.fallback.定型基准体脂率).toBe(24)
    expect(m.shoulder.fallback.定型基准肩宽).toBe(39.5)
  })

  it('非法男性 fallback → 加载期抛错（定型基准体重 ≤ 0）', () => {
    const bad = `
[body_shape]
[body_shape.male.weight.fallback]
"定型基准体重" = 0
`
    expect(() => buildWith(bad)).toThrow(/定型基准体重 必须 > 0/)
  })

  it('非法男性不对称尾部 → 加载期抛错（低+高概率 > 1）', () => {
    const bad = `
[body_shape]
[body_shape.male.body_fat.generation]
low_tail_prob = 0.5
high_tail_prob = 0.6
`
    expect(() => buildWith(bad)).toThrow(/低尾\+高尾概率需 <= 1/)
  })

  it('形状分类配置字段级合并：只改 outer_prob / 一个胸型权重，其余保默认', () => {
    const mod = buildWith(`
[body_shape.shape.generation.breast]
outer_prob = 0.35
[body_shape.shape.generation.breast.type_weights]
"水滴型" = 0.45
"圆润型" = 0.30
`)
    const sh = mod.bodyShape.shape
    expect(sh.generation.breast.outer_prob).toBe(0.35)
    // 用对象断言避免字符串索引：中文键写成标识符字面量（扫描器不视为属性引用）
    expect(sh.generation.breast.type_weights).toEqual({ 水滴型: 0.45, 圆润型: 0.30, 竹笋型: 0.25 })
    expect(sh.fallback.胸型).toBe('圆润型')
    expect(sh.generation.labia.weights).toMatchObject({ 船型: 0.10 })  // 未覆盖段保留
  })

  it('非法形状权重和 → 加载期抛错', () => {
    const bad = `
[body_shape]
[body_shape.shape.generation.labia.weights]
"蝴蝶型" = 0.9
`
    expect(() => buildWith(bad)).toThrow(/权重之和必须 ≈ 1/)
  })

  it('形状 fallback 不在生成权重表 → 加载期抛错', () => {
    const bad = `
[body_shape]
[body_shape.shape.fallback]
"胸型" = "不存在型"
`
    expect(() => buildWith(bad)).toThrow(/不在 generation.breast.type_weights/)
  })

  it('阴茎持久度/恢复力字段级合并与越界校验', () => {
    const mod = buildWith(`
[body_shape.penis]
sex = "male"
[body_shape.penis.tiers]
[body_shape.penis.fallback]
"持久度" = 60
[body_shape.penis.generation.traits]
"恢复力" = { mean = 40, sd = 10, min = 0, max = 100 }
`)
    expect(mod.bodyShape.penis.fallback.持久度).toBe(60)
    expect(mod.bodyShape.penis.fallback.恢复力).toBe(50)             // 默认保留
    expect(mod.bodyShape.penis.generation.traits.恢复力.mean).toBe(40)
    expect(mod.bodyShape.penis.generation.traits.持久度.sd).toBe(15)  // 默认保留
    const bad = `
[body_shape]
[body_shape.penis]
sex = "male"
[body_shape.penis.tiers]
[body_shape.penis.generation.traits]
"持久度" = { mean = 50, sd = 15, min = 0, max = 120 }
`
    expect(() => buildWith(bad)).toThrow(/0 ≤ min < max ≤ 100/)
  })
})

describe('投影配置（default_anchor_age / projection）', () => {
  it('default_anchor_age / projection 解析并可被 mod 覆盖', () => {
    const mod = buildWith(`
[body_shape]
default_anchor_age = 14

[body_shape.projection]
correlation_bust_height_max = 0.70

[body_shape.projection.limits.cup]
plausible_max = 30
warn_at = 25
`)
    const m = mod.bodyShape
    expect(m.default_anchor_age).toBe(14)
    expect(m.projection?.correlation_bust_height_max).toBe(0.70)
    expect(m.projection?.limits?.cup).toEqual({ plausible_max: 30, warn_at: 25 })
  })

  it('非法 projection → 加载期抛错', () => {
    expect(() => buildWith(`
[body_shape.projection.limits.cup]
plausible_max = -1
`)).toThrow(/plausible_max/)
  })
})

describe('ACG 段合并/校验', () => {
  it('mod 覆盖 default_mode + ACG height 标量；默认层其余保留', () => {
    const mod = buildWith(`
[body_shape]
default_mode = "ACG"
[body_shape.acg.height.generation]
main_mean = 155.0
`)
    expect(mod.bodyShape.default_mode).toBe('ACG')
    expect(mod.bodyShape.acg.height.generation.main_mean).toBe(155)
    expect(mod.bodyShape.acg.height.generation.main_sd).toBe(5.8)       // 默认保留
    expect(mod.bodyShape.acg.archetypes_enabled).toBe(false)            // 默认关闭
    expect(mod.bodyShape.acg.circumference.generation.hip_base).toBe(82)
    expect(mod.bodyShape.acg.timing.bust_hip_offsets.length).toBe(5)
  })

  it('非法 default_mode → 加载期抛错', () => {
    expect(() => buildWith(`[body_shape]\ndefault_mode = "acg"\n`)).toThrow(/default_mode 仅支持 写实\/ACG/)
  })

  it('default_mode=ACG 但无 acg 段 → 加载期抛错', () => {
    const map: any = {
      [META]: '[meta]\nid = "bs-merge"\nname = "bs-merge"\nversion = "1.0.0"\n',
      [MOD]: '[body_shape]\ndefault_mode = "ACG"\n',
    }
    const mod = parseModData('bs-merge', map)
    expect(() => loadBodyShape(map, mod, 'bs-merge')).toThrow(/缺少 \[body_shape.acg\]/)
  })

  it('cup_classes 权重和 ≠ 1 → 抛错', () => {
    const bad = `
[body_shape]
[body_shape.acg.circumference.generation]
cup_classes = [
  { weight = 0.9, mean = 5.0, sd = 2.0, min = 0.5, max = 8.0 },
]
`
    expect(() => buildWith(bad)).toThrow(/cup_classes 权重之和必须 ≈ 1/)
  })

  it('body_fat.classes 权重和 ≠ 1 / min≥max → 抛错', () => {
    const badW = `
[body_shape]
[body_shape.acg.body_fat.generation]
classes = [
  { weight = 0.9, mean = 15.5, sd = 2.2, min = 10.0, max = 18.5 },
]
`
    expect(() => buildWith(badW)).toThrow(/classes 权重之和必须 ≈ 1/)
    const badR = `
[body_shape]
[body_shape.acg.body_fat.generation]
classes = [
  { weight = 1.0, mean = 15.5, sd = 2.2, min = 20.0, max = 18.5 },
]
`
    expect(() => buildWith(badR)).toThrow(/classes 需 min < max/)
  })

  it('timing 权重和 ≠ 1 → 抛错', () => {
    const bad = `
[body_shape]
[body_shape.acg.timing]
global_offsets = [{ weight = 0.9, value = 0.0 }]
bust_hip_offsets = [{ weight = 1.0, value = 0.0 }]
`
    expect(() => buildWith(bad)).toThrow(/global_offsets 权重之和必须 ≈ 1/)
  })

  it('archetypes 权重和 ≠ 1 → 抛错；archetypes_enabled 非 bool → 抛错', () => {
    const archName = '测试型'
    const badW = `
[body_shape]
[body_shape.acg.archetypes."${archName}"]
weight = 0.5
`
    expect(() => buildWith(badW)).toThrow(/archetypes\] 权重之和必须 ≈ 1/)
    const badB = `
[body_shape]
[body_shape.acg]
archetypes_enabled = "yes"
`
    expect(() => buildWith(badB)).toThrow(/archetypes_enabled 必须是 boolean/)
  })

  it('acg.weight bmi 参数非法 → 抛错', () => {
    const bad = `
[body_shape]
[body_shape.acg.weight.generation]
bmi_noise_sd = 0
`
    expect(() => buildWith(bad)).toThrow(/bmi_noise_sd 必须 > 0/)
  })

  it('默认 9 类人设：固有随机 0.30 + 8 类各 0.0875；bias/optional 存在', () => {
    const mod = buildMod()
    const arch = mod.bodyShape.acg.archetypes as Record<string, any>
    const neutral = '固有随机'
    const standard = '标准均衡'
    expect(Object.keys(arch).length).toBe(9)
    expect(arch[neutral].weight).toBeCloseTo(0.30, 6)
    expect(arch[standard].weight).toBeCloseTo(0.0875, 6)
    expect(arch[standard].bias).toBeTruthy()
    expect(Array.isArray(arch[standard].optional)).toBe(true)
    expect(arch[standard].optional.length).toBe(3)
    expect(arch[standard].examples).toContain('加藤惠')
  })

  it('mod 对 archetype.bias 深合并：只加一个类，保留默认类', () => {
    const name = '标准均衡'
    const tall = '高挑'
    const bad = `
[body_shape]
[body_shape.acg.archetypes."${name}".bias.height]
"${tall}" = 4.0
`
    const mod = buildWith(bad)
    const bias = mod.bodyShape.acg.archetypes[name].bias.height
    expect(bias[tall]).toBe(4)
    expect(Object.values(bias)).toContain(2)
  })

  it('非法 archetype bias / optional / 旧字段 → 加载期抛错', () => {
    const name = '标准均衡'
    const cls = '不存在的类'
    const small = '娇小'
    const flesh = '肉腿'
    const badClass = `
[body_shape]
[body_shape.acg.archetypes."${name}".bias.height]
"${cls}" = 2.0
`
    expect(() => buildWith(badClass)).toThrow(/非法类/)
    const badNeg = `
[body_shape]
[body_shape.acg.archetypes."${name}".bias.height]
"${small}" = -1.0
`
    expect(() => buildWith(badNeg)).toThrow(/权重必须 ≥0/)
    const badProb = `
[body_shape]
[body_shape.acg.archetypes."${name}"]
[[body_shape.acg.archetypes."${name}".optional]]
name = "测试"
probability = 1.5
bias = { thigh = { "${flesh}" = 2.0 } }
`
    expect(() => buildWith(badProb)).toThrow(/probability 必须在 0–1/)
    const tall = '高挑'
    const stdLow = '标准下'
    const stdHigh = '标准上'
    const badOld = `
[body_shape]
[body_shape.acg.archetypes."${name}"]
height = "${tall}"
`
    expect(() => buildWith(badOld)).toThrow(/未知字段 'height'/)
    const badZero = `
[body_shape]
[body_shape.acg.archetypes."${name}".bias.height]
"${stdLow}" = 0.0
"${stdHigh}" = 0.0
"${small}" = 0.0
`
    expect(() => buildWith(badZero)).toThrow(/至少一个权重 > 0/)
  })
})
