// 注释：女性体重 feature 测试——成人 96/2/2、0–18 儿童成长（出生=1 岁、18 岁成熟）、
// 当前/阶段、设置/反算/生成、条件路径；不耦合身高/BMI/体脂率；与身高/阴道/阴茎 per-feature 独立。
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { conditionEngine } from '../../core/condition-engine'
import type { WeightGenerationDef } from '../../core/mod-types'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './index'
import { clearWeightWarnings } from './weight'
import { sampleWeight } from './generate'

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

const GEN: WeightGenerationDef = {
  main_mean: 51,
  main_sd: 8,
  main_bounds: [40, 78],
  tail_prob: 0.05,
  low_tail: [30, 40],
  high_tail: [78, 92],
}

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

describe('body-shape-system 女性体重', () => {
  beforeAll(async () => {
    await ensureBoot()
  })

  beforeEach(() => {
    entitySystem.clear()
    clearWeightWarnings()
  })

  it('成人：基准=当前=51、阶段成人；无档位', async () => {
    makeChar('wv')
    const m = await call('body-shape', 'getWeightMetrics', 'wv')
    expect(m.成年基准体重).toBe(51)
    expect(m.当前体重).toBe(51)
    expect(m.年龄).toBeNull()
    expect(m.阶段).toBe('成人')
    expect(m.是否成年).toBe(true)
    expect(m.成长因子).toBe(1)
    expect(await call('body-shape', 'getWeight', 'wv')).toBe(51)
    expect(await call('body-shape', 'getWeightBase', 'wv')).toBe(51)
    expect(await call('body-shape', 'getWeightStage', 'wv')).toBe('成人')
    expect(await call('body-shape', 'getWeightAdult', 'wv')).toBe(true)
  })

  it('setWeight 写成年基准；当前立即跟随；发 character:changed', async () => {
    makeChar('ws')
    let fired = 0
    const h = () => { fired++ }
    eventBus.on('character:changed', h)
    try {
      expect(await call('body-shape', 'setWeight', 'ws', 60)).toBe(60)
    } finally {
      eventBus.off('character:changed', h)
    }
    expect(fired).toBe(1)
    expect(await call('body-shape', 'getWeightBase', 'ws')).toBe(60)
    expect(await call('body-shape', 'getWeight', 'ws')).toBe(60)
  })

  it('儿童：0/1=1 岁=9.4；2=11.92；7=22.64；12=40.77；15=49.82；18=51（成人）', async () => {
    const cases: [number, number, boolean][] = [
      [0, 9.4, false], [1, 9.4, false], [2, 11.92, false], [7, 22.64, false],
      [12, 40.77, false], [15, 49.82, false], [18, 51, true],
    ]
    for (const [age, want, adult] of cases) {
      makeChar(`wa${age}`, { base: { 性别: 2, 年龄: age } })
      const m = await call('body-shape', 'getWeightMetrics', `wa${age}`)
      expect(m.年龄).toBe(age)
      expect(m.当前体重).toBeCloseTo(want, 2)
      expect(m.阶段).toBe(adult ? '成人' : '儿童')
      expect(m.是否成年).toBe(adult)
    }
  })

  it('非均值基准：60 的儿童当前 = 60 × 因子', async () => {
    const cases: [number, number][] = [
      [0, 11.058], [7, 26.634], [12, 47.964], [15, 58.614], [18, 60],
    ]
    for (const [age, want] of cases) {
      makeChar(`wb${age}`, { base: { 性别: 2, 年龄: age }, body_shape: { 成年基准体重: 60 } })
      const m = await call('body-shape', 'getWeightMetrics', `wb${age}`)
      expect(m.成年基准体重).toBe(60)
      expect(m.当前体重).toBeCloseTo(want, 2)
    }
  })

  it('setWeightCurrent：age 7 当前 22.64 → 基准≈51；18 当前 51 → 基准 51；0 当前 9.4 → 基准≈51', async () => {
    makeChar('wc', { base: { 性别: 2, 年龄: 7 } })
    const m = await call('body-shape', 'setWeightCurrent', 'wc', { 当前体重: 22.64 })
    expect(m.当前体重).toBeCloseTo(22.64, 6)
    expect(m.成年基准体重).toBeCloseTo(22.64 / 0.4439, 2)
    expect(await call('body-shape', 'getWeight', 'wc')).toBeCloseTo(22.64, 6)
    makeChar('wc18', { base: { 性别: 2, 年龄: 18 } })
    const m18 = await call('body-shape', 'setWeightCurrent', 'wc18', { 当前体重: 51 })
    expect(m18.成年基准体重).toBe(51)
    expect(m18.当前体重).toBe(51)
    makeChar('wc0', { base: { 性别: 2, 年龄: 0 } })
    const m0 = await call('body-shape', 'setWeightCurrent', 'wc0', { 当前体重: 9.4 })
    expect(m0.成年基准体重).toBeCloseTo(51, 1)
    expect(m0.当前体重).toBeCloseTo(9.4, 2)
  })

  it('adjust weight 改成年基准；当前跟随；事件 value=基准', async () => {
    makeChar('wj', { base: { 性别: 2, 年龄: 7 } })
    await call('body-shape', 'setWeight', 'wj', 51)
    let evt: any = null
    const h = (p: any) => { evt = p }
    eventBus.on('body-shape:adjusted', h)
    try {
      expect(await call('body-shape', 'adjust', 'wj', 'weight', 5)).toBe(56)
    } finally {
      eventBus.off('body-shape:adjusted', h)
    }
    expect(await call('body-shape', 'getWeightBase', 'wj')).toBe(56)
    expect(await call('body-shape', 'getWeight', 'wj')).toBeCloseTo(56 * 0.4439, 3)
    expect(evt.dim).toBe('weight')
    expect(evt.value).toBe(56)
    expect(evt.old).toBe(51)
    expect(evt.delta).toBe(5)
  })

  it('generateWeight / applyGeneratedWeight（age 7 当前按因子）', async () => {
    makeChar('wg', { base: { 性别: 2, 年龄: 7 } })
    const g = await call('body-shape', 'generateWeight', { age: 7 })
    expect(g.成年基准体重).toBeGreaterThanOrEqual(30)
    expect(g.成年基准体重).toBeLessThanOrEqual(92)
    expect(g.阶段).toBe('儿童')
    expect(g.当前体重).toBeCloseTo(g.成年基准体重 * 0.4439, 6)
    const m = await call('body-shape', 'applyGeneratedWeight', 'wg', { age: 7 })
    expect(m.当前体重).toBeCloseTo(m.成年基准体重 * 0.4439, 6)
    expect(m.阶段).toBe('儿童')
    // 成人（无年龄）：当前=基准
    makeChar('wga')
    const ga = await call('body-shape', 'generateWeight')
    expect(ga.阶段).toBe('成人')
    expect(ga.当前体重).toBe(ga.成年基准体重)
  })

  it('sampleWeight：90/5/5 主体/低尾/高尾；范围/均值/主体 SD', () => {
    const rng = lcg(24680)
    const n = 5000
    let low = 0
    let high = 0
    let main = 0
    let sum = 0
    let sumAll = 0
    let sumSq = 0
    for (let i = 0; i < n; i++) {
      const w = sampleWeight(GEN, rng)
      expect(w).toBeGreaterThanOrEqual(30)
      expect(w).toBeLessThanOrEqual(92)
      sumAll += w
      if (w < 40) { low++ }
      else if (w > 78) { high++ }
      else { main++; sum += w; sumSq += w * w }
    }
    expect(low / n).toBeGreaterThan(0.03)
    expect(low / n).toBeLessThan(0.07)
    expect(high / n).toBeGreaterThan(0.03)
    expect(high / n).toBeLessThan(0.07)
    const mean = sum / main
    const sd = Math.sqrt(sumSq / main - mean * mean)
    // 主体截断 [40,78] 后均值上移到 ≈52.33、SD≈6.85（父分布 51/8）
    expect(mean).toBeCloseTo(52.33, 0)
    expect(sd).toBeCloseTo(6.85, 0)
    // 整体均值再叠尾部，约 53.1
    expect(sumAll / n).toBeCloseTo(53.1, 0)
  })

  it('条件：体重/成年基准/阶段/是否成年；女真男假', async () => {
    makeChar('cv')
    const ctx = {
      player: null, location: null,
      time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
      selectedCharacterId: 'cv', getEntity: () => null,
    } as any
    expect(conditionEngine.evaluate('body_shape.selected.体重 >= 50', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.成年基准体重 >= 50', ctx)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.体重阶段 == '成人'", ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.体重是否成年 == true', ctx)).toBe(true)
    // 儿童
    makeChar('cv7', { base: { 性别: 2, 年龄: 7 } })
    const ctx7 = { ...ctx, selectedCharacterId: 'cv7' }
    expect(conditionEngine.evaluate('body_shape.selected.体重 < 30', ctx7)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.体重阶段 == '儿童'", ctx7)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.体重是否成年 == false', ctx7)).toBe(true)
    // 男（男性 runtime；68）
    makeChar('cm', { base: { 性别: 1 } })
    const ctxm = { ...ctx, selectedCharacterId: 'cm' }
    expect(conditionEngine.evaluate('body_shape.selected.体重 >= 60', ctxm)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.体重阶段 == '成人'", ctxm)).toBe(true)
  })

  it('性别分派 + 空/非法 payload 回退 + 0/1 岁跳过', async () => {
    makeChar('wm', { base: { 性别: 1 } })
    expect(await call('body-shape', 'getWeight', 'wm')).toBe(68)
    expect((await call('body-shape', 'getWeightMetrics', 'wm')).当前体重).toBe(68)
    makeChar('wx')
    expect(await call('body-shape', 'getWeight', 'wx')).toBe(51)          // 空 payload → fallback
    const ch = entitySystem.get('character', 'wx') as any
    expect(ch.body_shape['成年基准体重']).toBe(51)
    ch.body_shape['成年基准体重'] = -1
    expect(await call('body-shape', 'getWeight', 'wx')).toBe(51)          // 非法 → fallback
    makeChar('w01', { base: { 性别: 2, 年龄: 0 } })
    makeChar('w11', { base: { 性别: 2, 年龄: 1 } })
    expect(await call('body-shape', 'getWeight', 'w01')).toBeCloseTo(9.4, 2)
    expect(await call('body-shape', 'getWeight', 'w11')).toBeCloseTo(9.4, 2)
  })

  it('per-feature 独立：身高 15 / 体重 18 / 阴道 12；身高-体重互不影响', async () => {
    makeChar('hf', { base: { 性别: 2, 年龄: 16 } })
    expect(await call('body-shape', 'getHeightStage', 'hf')).toBe('成人')   // 身高 15 成熟
    expect(await call('body-shape', 'getWeightStage', 'hf')).toBe('儿童')   // 体重 18 成熟
    const vg = await call('body-shape', 'getVaginaMetrics', 'hf')
    expect(vg?.阶段).toBe('成人')                                          // 阴道 12 成熟
    // 身高/体重互不影响
    makeChar('hi', { base: { 性别: 2, 年龄: 18 } })
    await call('body-shape', 'setHeight', 'hi', 170)
    expect(await call('body-shape', 'getWeight', 'hi')).toBe(51)
    await call('body-shape', 'setWeight', 'hi', 60)
    expect(await call('body-shape', 'getHeight', 'hi')).toBe(170)
    expect(await call('body-shape', 'getWeight', 'hi')).toBe(60)
  })
})
