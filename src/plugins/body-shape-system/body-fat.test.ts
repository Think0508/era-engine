// 注释：女性体脂率 feature 测试——成人 90/5/5、0–16 儿童成长（出生=1 岁、16 岁成熟）、
// 当前/阶段、设置/反算/生成、条件路径；独立于身高/体重；与身高/体重/阴道/阴茎 per-feature 独立。
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { conditionEngine } from '../../core/condition-engine'
import type { BodyFatGenerationDef } from '../../core/mod-types'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './index'
import { clearBodyFatWarnings } from './body-fat'
import { sampleBodyFat } from './generate'

const stubCtx: any = { api: apiSystem, events: eventBus, commands: commandRegistry }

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

const GEN: BodyFatGenerationDef = {
  main_mean: 26.5,
  main_sd: 4.5,
  main_bounds: [17, 35],
  tail_prob: 0.05,
  low_tail: [10, 17],
  high_tail: [35, 45],
}

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

describe('body-shape-system 女性体脂率', () => {
  beforeAll(async () => {
    await ensureBoot()
  })

  beforeEach(() => {
    entitySystem.clear()
    clearBodyFatWarnings()
  })

  it('成人：基准=当前=26.5、阶段成人；无档位', async () => {
    makeChar('bv')
    const m = await call('body-shape', 'getBodyFatMetrics', 'bv')
    expect(m.成年基准体脂率).toBe(26.5)
    expect(m.当前体脂率).toBe(26.5)
    expect(m.年龄).toBeNull()
    expect(m.阶段).toBe('成人')
    expect(m.是否成年).toBe(true)
    expect(m.成长因子).toBe(1)
    expect(await call('body-shape', 'getBodyFat', 'bv')).toBe(26.5)
    expect(await call('body-shape', 'getBodyFatBase', 'bv')).toBe(26.5)
    expect(await call('body-shape', 'getBodyFatStage', 'bv')).toBe('成人')
    expect(await call('body-shape', 'getBodyFatAdult', 'bv')).toBe(true)
  })

  it('setBodyFat 写成年基准；当前立即跟随；发 character:changed', async () => {
    makeChar('bs')
    let fired = 0
    const h = () => { fired++ }
    eventBus.on('character:changed', h)
    try {
      expect(await call('body-shape', 'setBodyFat', 'bs', 30)).toBe(30)
    } finally {
      eventBus.off('character:changed', h)
    }
    expect(fired).toBe(1)
    expect(await call('body-shape', 'getBodyFatBase', 'bs')).toBe(30)
    expect(await call('body-shape', 'getBodyFat', 'bs')).toBe(30)
  })

  it('儿童：0–3=1 岁=19；4=18；5/6=17.5；7=18；8=19；9=20.5；10=22；11=23.5；12=25；13=26.5；14=28；15=29；16=26.5（成人）', async () => {
    const cases: [number, number, boolean][] = [
      [0, 19.0005, false], [1, 19.0005, false], [2, 19.0005, false], [3, 19.0005, false],
      [4, 17.9935, false], [5, 17.49, false], [6, 17.49, false], [7, 17.9935, false],
      [8, 19.0005, false], [9, 20.511, false], [10, 21.995, false], [11, 23.5055, false],
      [12, 24.9895, false], [13, 26.5, false], [14, 28.0105, false], [15, 28.991, false],
      [16, 26.5, true], [18, 26.5, true],
    ]
    for (const [age, want, adult] of cases) {
      makeChar(`ba${age}`, { base: { 性别: 2, 年龄: age } })
      const m = await call('body-shape', 'getBodyFatMetrics', `ba${age}`)
      expect(m.年龄).toBe(age)
      expect(m.当前体脂率).toBeCloseTo(want, 3)
      expect(m.阶段).toBe(adult ? '成人' : '儿童')
      expect(m.是否成年).toBe(adult)
    }
  })

  it('非均值基准：30 的儿童当前 = 30 × 因子', async () => {
    const cases: [number, number][] = [
      [0, 21.51], [4, 20.37], [5, 19.8], [10, 24.9], [14, 31.71], [15, 32.82], [16, 30],
    ]
    for (const [age, want] of cases) {
      makeChar(`bb${age}`, { base: { 性别: 2, 年龄: age }, body_shape: { 成年基准体脂率: 30 } })
      const m = await call('body-shape', 'getBodyFatMetrics', `bb${age}`)
      expect(m.成年基准体脂率).toBe(30)
      expect(m.当前体脂率).toBeCloseTo(want, 2)
    }
  })

  it('setBodyFatCurrent：age 10 当前 22 → 基准≈26.5；16 当前 26.5 → 基准 26.5；3 当前 19 → 基准≈26.5', async () => {
    makeChar('bc', { base: { 性别: 2, 年龄: 10 } })
    const m = await call('body-shape', 'setBodyFatCurrent', 'bc', { 当前体脂率: 22 })
    expect(m.当前体脂率).toBeCloseTo(22, 6)
    expect(m.成年基准体脂率).toBeCloseTo(22 / 0.83, 2)
    expect(await call('body-shape', 'getBodyFat', 'bc')).toBeCloseTo(22, 6)
    makeChar('bc16', { base: { 性别: 2, 年龄: 16 } })
    const m16 = await call('body-shape', 'setBodyFatCurrent', 'bc16', { 当前体脂率: 26.5 })
    expect(m16.成年基准体脂率).toBe(26.5)
    expect(m16.当前体脂率).toBe(26.5)
    makeChar('bc3', { base: { 性别: 2, 年龄: 3 } })
    const m3 = await call('body-shape', 'setBodyFatCurrent', 'bc3', { 当前体脂率: 19 })
    expect(m3.成年基准体脂率).toBeCloseTo(26.5, 1)
    expect(m3.当前体脂率).toBeCloseTo(19, 2)
  })

  it('adjust body_fat 改成年基准；当前跟随；事件 value=基准', async () => {
    makeChar('bj', { base: { 性别: 2, 年龄: 10 } })
    await call('body-shape', 'setBodyFat', 'bj', 26.5)
    let evt: any = null
    const h = (p: any) => { evt = p }
    eventBus.on('body-shape:adjusted', h)
    try {
      expect(await call('body-shape', 'adjust', 'bj', 'body_fat', 5)).toBe(31.5)
    } finally {
      eventBus.off('body-shape:adjusted', h)
    }
    expect(await call('body-shape', 'getBodyFatBase', 'bj')).toBe(31.5)
    expect(await call('body-shape', 'getBodyFat', 'bj')).toBeCloseTo(31.5 * 0.83, 3)
    expect(evt.dim).toBe('body_fat')
    expect(evt.value).toBe(31.5)
    expect(evt.old).toBe(26.5)
    expect(evt.delta).toBe(5)
  })

  it('generateBodyFat / applyGeneratedBodyFat（age 10 当前按因子）', async () => {
    makeChar('bg', { base: { 性别: 2, 年龄: 10 } })
    const g = await call('body-shape', 'generateBodyFat', { age: 10 })
    // 模型性质：成年基准的生成范围是 [10,45]（主体 [17,35]、低尾 [10,17]、高尾 [35,45]）。
    expect(g.成年基准体脂率).toBeGreaterThanOrEqual(10)
    expect(g.成年基准体脂率).toBeLessThanOrEqual(45)
    expect(g.阶段).toBe('儿童')
    expect(g.当前体脂率).toBeCloseTo(g.成年基准体脂率 * 0.83, 6)
    const m = await call('body-shape', 'applyGeneratedBodyFat', 'bg', { age: 10 })
    expect(m.当前体脂率).toBeCloseTo(m.成年基准体脂率 * 0.83, 6)
    expect(m.阶段).toBe('儿童')
    // 成人（无年龄）：当前=基准
    makeChar('bga')
    const ga = await call('body-shape', 'generateBodyFat')
    expect(ga.阶段).toBe('成人')
    expect(ga.当前体脂率).toBe(ga.成年基准体脂率)
  })

  it('sampleBodyFat：90/5/5 主体/极低/极高；范围/均值/主体 SD', () => {
    const rng = lcg(97531)
    const n = 5000
    let low = 0
    let high = 0
    let main = 0
    let sum = 0
    let sumAll = 0
    let sumSq = 0
    for (let i = 0; i < n; i++) {
      const b = sampleBodyFat(GEN, rng)
      expect(b).toBeGreaterThanOrEqual(10)
      expect(b).toBeLessThanOrEqual(45)
      sumAll += b
      if (b < 17) { low++ }
      else if (b > 35) { high++ }
      else { main++; sum += b; sumSq += b * b }
    }
    expect(low / n).toBeGreaterThan(0.03)
    expect(low / n).toBeLessThan(0.07)
    expect(high / n).toBeGreaterThan(0.03)
    expect(high / n).toBeLessThan(0.07)
    const mean = sum / main
    const sd = Math.sqrt(sumSq / main - mean * mean)
    // 主体截断 [17,35] 后均值≈26.39、SD≈3.95（父分布 26.5/4.5）
    expect(mean).toBeCloseTo(26.4, 0)
    expect(sd).toBeCloseTo(3.95, 0)
    // 整体均值再叠尾部，约 26.43
    expect(sumAll / n).toBeCloseTo(26.43, 0)
  })

  it('条件：体脂率/成年基准/阶段/是否成年；女真男假', async () => {
    makeChar('cv')
    const ctx = {
      player: null, location: null,
      time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
      selectedCharacterId: 'cv', getEntity: () => null,
    } as any
    expect(conditionEngine.evaluate('body_shape.selected.体脂率 >= 20', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.成年基准体脂率 >= 20', ctx)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.体脂率阶段 == '成人'", ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.体脂率是否成年 == true', ctx)).toBe(true)
    // 儿童
    makeChar('cv10', { base: { 性别: 2, 年龄: 10 } })
    const ctx10 = { ...ctx, selectedCharacterId: 'cv10' }
    expect(conditionEngine.evaluate('body_shape.selected.体脂率 < 23', ctx10)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.体脂率阶段 == '儿童'", ctx10)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.体脂率是否成年 == false', ctx10)).toBe(true)
    // 男（男性 runtime；24）
    makeChar('cm', { base: { 性别: 1 } })
    const ctxm = { ...ctx, selectedCharacterId: 'cm' }
    expect(conditionEngine.evaluate('body_shape.selected.体脂率 >= 20', ctxm)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.体脂率阶段 == '成人'", ctxm)).toBe(true)
  })

  it('性别分派 + 空/非法 payload 回退 + 0–3 岁跳过', async () => {
    makeChar('bm', { base: { 性别: 1 } })
    expect(await call('body-shape', 'getBodyFat', 'bm')).toBe(24)
    expect((await call('body-shape', 'getBodyFatMetrics', 'bm')).当前体脂率).toBe(24)
    makeChar('bx')
    expect(await call('body-shape', 'getBodyFat', 'bx')).toBe(26.5)          // 空 payload → fallback
    const ch = entitySystem.get('character', 'bx') as any
    expect(ch.body_shape['成年基准体脂率']).toBe(26.5)
    ch.body_shape['成年基准体脂率'] = -1
    expect(await call('body-shape', 'getBodyFat', 'bx')).toBe(26.5)          // 非法 → fallback
    makeChar('b01', { base: { 性别: 2, 年龄: 0 } })
    makeChar('b11', { base: { 性别: 2, 年龄: 1 } })
    makeChar('b21', { base: { 性别: 2, 年龄: 2 } })
    for (const id of ['b01', 'b11', 'b21']) {
      expect(await call('body-shape', 'getBodyFat', id)).toBeCloseTo(19, 1)
    }
  })

  it('per-feature 独立：身高 15 / 体重 18 / 体脂率 16 / 阴道 12；身高/体重/体脂率互不影响', async () => {
    makeChar('hf', { base: { 性别: 2, 年龄: 16 } })
    expect(await call('body-shape', 'getHeightStage', 'hf')).toBe('成人')   // 身高 15 成熟
    expect(await call('body-shape', 'getWeightStage', 'hf')).toBe('儿童')   // 体重 18 成熟
    expect(await call('body-shape', 'getBodyFatStage', 'hf')).toBe('成人')  // 体脂率 16 成熟
    const vg = await call('body-shape', 'getVaginaMetrics', 'hf')
    expect(vg?.阶段).toBe('成人')                                          // 阴道 12 成熟
    // 身高/体重/体脂率互不影响
    makeChar('hi', { base: { 性别: 2, 年龄: 18 } })
    await call('body-shape', 'setHeight', 'hi', 170)
    expect(await call('body-shape', 'getWeight', 'hi')).toBe(51)
    expect(await call('body-shape', 'getBodyFat', 'hi')).toBe(26.5)
    await call('body-shape', 'setWeight', 'hi', 60)
    expect(await call('body-shape', 'getHeight', 'hi')).toBe(170)
    expect(await call('body-shape', 'getBodyFat', 'hi')).toBe(26.5)
    await call('body-shape', 'setBodyFat', 'hi', 30)
    expect(await call('body-shape', 'getHeight', 'hi')).toBe(170)
    expect(await call('body-shape', 'getWeight', 'hi')).toBe(60)
    expect(await call('body-shape', 'getBodyFat', 'hi')).toBe(30)
  })
})
