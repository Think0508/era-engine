// 注释：女性阴道 feature 测试——成人双状态 + 三段腔径 + 女性儿童成长 + 每 feature 独立成长。
// 覆盖：静息/兴奋公式、固定比例 1.08/0.87、外段收缩、cm、状态事件、条件路径、生成/回退、
//       age 0/1/7/10/11/12/18 的当前值、setVaginaResting 反算、阴茎 16 与阴道 12 独立。

import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { conditionEngine } from '../../core/condition-engine'
import type { FeatureGrowthDef, VaginaGenerationDef } from '../../core/mod-types'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './index'
import { clearVaginaWarnings } from './vagina'
import { sampleVagina, vaginaAgeFactors } from './generate'

const stubCtx: any = { api: apiSystem, events: eventBus, commands: commandRegistry, ui: { registerSlot: () => {} } }

let booted = false
async function ensureBoot(): Promise<void> {
  if (booted) return
  booted = true
  await modLoader.loadMod('test-mod')
  bsOnLoad(stubCtx)
  bsOnEnable(stubCtx)
}

function makeChar(id: string, over: any = {}): void {
  entitySystem.register('character', id, {
    id,
    name: id,
    base: { 性别: 2 },
    talents: {},
    ...over,
  })
}

const call = async (ns: string, method: string, ...args: any[]): Promise<any> =>
  (apiSystem as any).call(ns, method, ...args)

// 与 data/default/body-shape.toml 一致的采样夹具
const GEN: VaginaGenerationDef = {
  depth_mean: 6.27,
  depth_sd: 0.9,
  depth_bounds: [4, 9],
  depth_tail_prob: 0.05,
  depth_tail: { min: 9, max: 20 },
  cavity_mean: 3.0,
  cavity_sd: 0.7,
  cavity_bounds: [1.5, 5],
  cavity_tail_prob: 0.05,
  cavity_tail: { min: 5, max: 6 },
  depth_k_tail_prob: 0.05,
  depth_k_main: { mean: 1.16, sd: 0.05, min: 1.05, max: 1.35 },
  depth_k_tail: { min: 1.35, max: 2.5 },
  inner_k: { mean: 1.16, sd: 0.05, min: 1.05, max: 1.35 },
  inner_k_tail_prob: 0.05,
  inner_k_tail: { min: 1.35, max: 1.6 },
  outer_k: { min: 0.5, max: 0.7 },
  outer_k_tail_prob: 0.05,
  outer_k_tail: { min: 0.3, max: 0.5 },
}
const GROWTH: FeatureGrowthDef = {
  age_start: 0,
  age_mature: 12,
  factors: {
    depth: {
      0: 0.56, 1: 0.56, 2: 0.585, 3: 0.61, 4: 0.635, 5: 0.66,
      6: 0.715, 7: 0.77, 8: 0.825, 9: 0.88, 10: 0.88, 11: 0.94, 12: 1.0,
    },
  },
}
const RATIOS = { inner: 1.08, outer: 0.87 }

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

describe('body-shape-system 女性阴道', () => {
  beforeAll(async () => {
    await ensureBoot()
  })

  beforeEach(() => {
    entitySystem.clear()
    clearVaginaWarnings()
  })

  it('成人 fallback：静息/兴奋/三段腔径 + 中段不变', async () => {
    makeChar('jv')
    const m = await call('body-shape', 'getVaginaMetrics', 'jv')
    expect(m.成年基准静息深度).toBe(6.27)
    expect(m.成年基准静息腔径).toBe(3.0)
    expect(m.年龄).toBeNull()
    expect(m.阶段).toBe('成人')
    expect(m.是否成年).toBe(true)
    expect(m.成长因子深度).toBe(1)
    expect(m.成长因子宽度).toBe(1)
    expect(m.状态).toBe('静息')
    expect(m.兴奋).toBe(false)
    expect(m.当前静息深度).toBeCloseTo(6.27, 6)
    expect(m.当前静息腔径).toBeCloseTo(3.0, 6)
    expect(m.兴奋深度).toBeCloseTo(7.2732, 4)
    expect(m.内段静息腔径).toBeCloseTo(3.24, 4)
    expect(m.内段兴奋腔径).toBeCloseTo(3.7584, 4)
    expect(m.外段静息腔径).toBeCloseTo(2.61, 4)
    expect(m.外段兴奋腔径).toBeCloseTo(1.566, 4)
    expect(m.当前深度).toBeCloseTo(6.27, 6)
    expect(m.当前内段腔径).toBeCloseTo(3.24, 4)
    expect(m.当前外段腔径).toBeCloseTo(2.61, 4)
  })

  it('状态切换：当前 = 兴奋；状态覆盖查询不持久化；专用事件不发 character:changed', async () => {
    makeChar('js')
    const me = await call('body-shape', 'getVaginaMetrics', 'js', '兴奋')
    expect(me.状态).toBe('兴奋')
    expect(me.兴奋).toBe(true)
    expect(me.当前深度).toBeCloseTo(7.2732, 4)
    expect(me.当前内段腔径).toBeCloseTo(3.7584, 4)
    expect(me.当前外段腔径).toBeCloseTo(1.566, 4)
    // 覆盖查询不落状态
    expect(await call('body-shape', 'getVaginaState', 'js')).toBe('静息')

    let stateEvt: any = null
    let cc = 0
    const h1 = (p: any) => { stateEvt = p }
    const h2 = () => { cc++ }
    eventBus.on('body-shape:vagina_state_changed', h1)
    eventBus.on('character:changed', h2)
    let m: any
    try {
      m = await call('body-shape', 'setVaginaState', 'js', '兴奋')
    } finally {
      eventBus.off('body-shape:vagina_state_changed', h1)
      eventBus.off('character:changed', h2)
    }
    expect(m.状态).toBe('兴奋')
    expect(await call('body-shape', 'getVaginaState', 'js')).toBe('兴奋')
    expect(stateEvt.状态).toBe('兴奋')
    expect(stateEvt.当前深度).toBeCloseTo(7.2732, 4)
    expect(cc).toBe(0)                     // 状态变化不发 character:changed
    expect(await call('body-shape', 'setVaginaState', 'js', 'bad')).toBeNull()
  })

  it('setVaginaBase 成年基准五数；当前按年龄/状态派生', async () => {
    makeChar('jb', { base: { 性别: 2, 年龄: 18 } })
    const m = await call('body-shape', 'setVaginaBase', 'jb', {
      成年基准静息深度: 7,
      成年基准静息腔径: 3.5,
      深度膨胀系数: 1.2,
      内段膨胀系数: 1.1,
      外段收缩系数: 0.6,
    })
    expect(m.成年基准静息深度).toBe(7)
    expect(m.当前静息深度).toBe(7)
    expect(m.兴奋深度).toBeCloseTo(8.4, 6)
    expect(m.内段静息腔径).toBeCloseTo(3.78, 6)
    expect(m.内段兴奋腔径).toBeCloseTo(4.158, 6)
    expect(m.外段静息腔径).toBeCloseTo(3.045, 6)
    expect(m.外段兴奋腔径).toBeCloseTo(1.827, 6)
  })

  it('儿童：age 0/1/7/10/11/12/18 → 当前 = 成年基准 × 因子；12=成年', async () => {
    const cases: [number, number][] = [[0, 0.56], [1, 0.56], [7, 0.77], [10, 0.88], [11, 0.94], [12, 1.0], [18, 1.0]]
    for (const [age, f] of cases) {
      makeChar(`ja${age}`, { base: { 性别: 2, 年龄: age } })
      const m = await call('body-shape', 'getVaginaMetrics', `ja${age}`)
      expect(m.阶段).toBe(age >= 12 ? '成人' : '儿童')
      expect(m.是否成年).toBe(age >= 12)
      expect(m.成长因子深度).toBeCloseTo(f, 6)
      expect(m.成长因子宽度).toBeCloseTo(f, 6)
      expect(m.当前静息深度).toBeCloseTo(6.27 * f, 4)
      expect(m.当前静息腔径).toBeCloseTo(3.0 * f, 4)
      expect(m.兴奋深度).toBeCloseTo(6.27 * f * 1.16, 4)
      expect(m.内段静息腔径).toBeCloseTo(3.0 * f * 1.08, 4)
      expect(m.外段静息腔径).toBeCloseTo(3.0 * f * 0.87, 4)
    }
  })

  it('setVaginaResting：孩子当前静息 → 反算成年基准；当前=输入', async () => {
    makeChar('jr', { base: { 性别: 2, 年龄: 7 } })
    const m = await call('body-shape', 'setVaginaResting', 'jr', { 当前静息深度: 4.0, 当前静息腔径: 2.0 })
    expect(m.当前静息深度).toBeCloseTo(4.0, 6)
    expect(m.当前静息腔径).toBeCloseTo(2.0, 6)
    expect(m.成年基准静息深度).toBeCloseTo(4.0 / 0.77, 4)
    expect(m.成年基准静息腔径).toBeCloseTo(2.0 / 0.77, 4)
  })

  it('性别闸：男性 → null 且零写入', async () => {
    makeChar('jm', { base: { 性别: 1 } })
    expect(await call('body-shape', 'getVaginaMetrics', 'jm')).toBeNull()
    expect(await call('body-shape', 'resolveVagina', 'jm')).toBeNull()
    expect((entitySystem.get('character', 'jm') as any).body_shape?.['阴道']).toBeUndefined()
  })

  it('generateVagina / applyGeneratedVagina（age=7 当前按因子缩放）', async () => {
    makeChar('jg', { base: { 性别: 2, 年龄: 7 } })
    const g = await call('body-shape', 'generateVagina', { age: 7 })
    expect(g.成年基准静息深度).toBeGreaterThanOrEqual(4)
    expect(g.成年基准静息深度).toBeLessThanOrEqual(20)
    expect(g.成年基准静息腔径).toBeGreaterThanOrEqual(1.5)
    expect(g.成年基准静息腔径).toBeLessThanOrEqual(6)
    expect(g.成长因子深度).toBeCloseTo(0.77, 6)
    expect(g.阶段).toBe('儿童')
    expect(g.是否成年).toBe(false)
    expect(g.当前静息深度).toBeCloseTo(g.成年基准静息深度 * 0.77, 6)
    expect(g.兴奋深度).toBeCloseTo(g.当前静息深度 * g.深度膨胀系数, 6)
    expect(g.内段静息腔径).toBeCloseTo(g.当前静息腔径 * 1.08, 6)
    expect(g.外段静息腔径).toBeCloseTo(g.当前静息腔径 * 0.87, 6)
    const m = await call('body-shape', 'applyGeneratedVagina', 'jg', { age: 7 })
    expect(m.成长因子深度).toBeCloseTo(0.77, 6)
    expect(m.当前静息深度).toBeCloseTo(m.成年基准静息深度 * 0.77, 6)
    expect(m.当前静息腔径).toBeCloseTo(m.成年基准静息腔径 * 0.77, 6)
  })

  it('代理域条件：成年基准/当前/状态/兴奋/内段/外段；女真男假', async () => {
    makeChar('jc')
    const ctx = {
      player: null,
      location: null,
      time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
      selectedCharacterId: 'jc',
      getEntity: () => null,
    } as any
    expect(conditionEngine.evaluate('body_shape.selected.阴道.成年基准静息深度 >= 6', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴道.当前深度 >= 6', ctx)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.阴道.状态 == '静息'", ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴道.兴奋 == false', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴道.内段当前腔径 >= 3.2', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴道.外段当前腔径 <= 3', ctx)).toBe(true)
    await call('body-shape', 'setVaginaState', 'jc', '兴奋')
    expect(conditionEngine.evaluate("body_shape.selected.阴道.状态 == '兴奋'", ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴道.当前深度 >= 7', ctx)).toBe(true)
    makeChar('jm2', { base: { 性别: 1 } })
    const ctx2 = { ...ctx, selectedCharacterId: 'jm2' }
    expect(conditionEngine.evaluate('body_shape.selected.阴道.当前深度 > 0', ctx2)).toBe(false)
  })

  it('每 feature 成长独立：阴茎 16 / 阴道 12，互不影响', async () => {
    const mod = modLoader.getMod() as any
    expect(mod.bodyShape.penis.growth.age_mature).toBe(16)
    expect(mod.bodyShape.vagina.growth.age_mature).toBe(12)

    makeChar('m12', { base: { 性别: 1, 年龄: 12 } })
    makeChar('f12', { base: { 性别: 2, 年龄: 12 } })
    makeChar('m14', { base: { 性别: 1, 年龄: 14 } })
    makeChar('f14', { base: { 性别: 2, 年龄: 14 } })
    makeChar('m16', { base: { 性别: 1, 年龄: 16 } })

    const pm12 = await call('body-shape', 'getPenisMetrics', 'm12')
    expect(pm12.成长因子长度).toBeCloseTo(0.724, 3)   // 男性 16 岁未到
    expect(await call('body-shape', 'getVaginaMetrics', 'm12')).toBeNull()
    const vm12 = await call('body-shape', 'getVaginaMetrics', 'f12')
    expect(vm12.成长因子深度).toBe(1)                 // 女性 12 岁已到
    expect(await call('body-shape', 'getPenisMetrics', 'f12')).toBeNull()

    expect((await call('body-shape', 'getPenisMetrics', 'm14')).成长因子长度).toBeCloseTo(0.946, 3)
    expect((await call('body-shape', 'getVaginaMetrics', 'f14')).成长因子深度).toBe(1)
    expect((await call('body-shape', 'getPenisMetrics', 'm16')).成长因子长度).toBe(1)
  })

  it('sampleVagina：范围/均值/5% 深度尾/固定比例/儿童因子', () => {
    const rng = lcg(24680)
    const n = 2000
    let sumD = 0
    let sumW = 0
    let sumKD = 0
    let sumKI = 0
    let sumKO = 0
    let tail = 0
    let tailD = 0
    let tailW = 0
    let tailI = 0
    let tailO = 0
    for (let i = 0; i < n; i++) {
      const g = sampleVagina(GEN, GROWTH, RATIOS, { age: 7 }, rng)
      expect(g.成年基准静息深度).toBeGreaterThanOrEqual(4)
      expect(g.成年基准静息深度).toBeLessThanOrEqual(20)
      expect(g.成年基准静息腔径).toBeGreaterThanOrEqual(1.5)
      expect(g.成年基准静息腔径).toBeLessThanOrEqual(6)
      expect(g.深度膨胀系数).toBeGreaterThanOrEqual(1.05)
      expect(g.深度膨胀系数).toBeLessThanOrEqual(2.5)
      expect(g.内段膨胀系数).toBeGreaterThanOrEqual(1.05)
      expect(g.内段膨胀系数).toBeLessThanOrEqual(1.6)
      expect(g.外段收缩系数).toBeGreaterThanOrEqual(0.3)
      expect(g.外段收缩系数).toBeLessThanOrEqual(0.7)
      expect(g.成长因子深度).toBeCloseTo(0.77, 6)
      expect(g.当前静息深度).toBeCloseTo(g.成年基准静息深度 * 0.77, 9)
      expect(g.当前静息腔径).toBeCloseTo(g.成年基准静息腔径 * 0.77, 9)
      expect(g.内段静息腔径).toBeCloseTo(g.当前静息腔径 * 1.08, 9)
      expect(g.外段静息腔径).toBeCloseTo(g.当前静息腔径 * 0.87, 9)
      expect(g.兴奋深度).toBeCloseTo(g.当前静息深度 * g.深度膨胀系数, 9)
      expect(g.内段兴奋腔径).toBeCloseTo(g.内段静息腔径 * g.内段膨胀系数, 9)
      expect(g.外段兴奋腔径).toBeCloseTo(g.外段静息腔径 * g.外段收缩系数, 9)
      if (g.深度膨胀系数 >= 1.35) tail++
      if (g.成年基准静息深度 > 9) tailD++
      if (g.成年基准静息腔径 > 5) tailW++
      if (g.内段膨胀系数 > 1.35) tailI++
      if (g.外段收缩系数 < 0.5) tailO++
      sumD += g.成年基准静息深度
      sumW += g.成年基准静息腔径
      sumKD += g.深度膨胀系数
      sumKI += g.内段膨胀系数
      sumKO += g.外段收缩系数
    }
    // 主体不变；5% 尾部把均值抬高（深度 6.27→≈6.69；腔径 3.0→≈3.13）
    expect(sumD / n).toBeCloseTo(6.69, 1)
    expect(sumW / n).toBeCloseTo(3.13, 1)
    expect(sumKD / n).toBeCloseTo(1.2, 1)
    expect(sumKI / n).toBeCloseTo(1.18, 1)
    expect(sumKO / n).toBeCloseTo(0.59, 1)
    for (const c of [tail, tailD, tailW, tailI, tailO]) {
      expect(c / n).toBeGreaterThan(0.02)
      expect(c / n).toBeLessThan(0.09)
    }
  })

  it('vaginaAgeFactors：缺失/>=12 → 1；0/7/11.5；无 width_factors 时=深度因子', () => {
    expect(vaginaAgeFactors(null, GROWTH)).toEqual({ depth: 1, width: 1 })
    expect(vaginaAgeFactors(12, GROWTH)).toEqual({ depth: 1, width: 1 })
    expect(vaginaAgeFactors(18, GROWTH)).toEqual({ depth: 1, width: 1 })
    expect(vaginaAgeFactors(0, GROWTH)).toEqual({ depth: 0.56, width: 0.56 })
    expect(vaginaAgeFactors(7, GROWTH)).toEqual({ depth: 0.77, width: 0.77 })
    const f = vaginaAgeFactors(11.5, GROWTH)
    expect(f.depth).toBeCloseTo(0.97, 6)
    expect(f.width).toBeCloseTo(0.97, 6)
    expect(vaginaAgeFactors(7, undefined)).toEqual({ depth: 1, width: 1 })
  })
})
