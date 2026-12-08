// 注释：女性肩宽 feature 测试——成人 90/5/5（cm，源 mm÷10）、0–18 儿童成长（出生=1 岁、1–5 推论、18 岁成熟）、
// 当前/阶段/肩宽比、设置/反算/生成、条件路径；独立于身高；与身高/体重/体脂率/阴道/阴茎 per-feature 独立。
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { conditionEngine } from '../../core/condition-engine'
import type { ShoulderGenerationDef } from '../../core/mod-types'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './index'
import { clearShoulderWarnings } from './shoulder'
import { sampleShoulder } from './generate'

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

const GEN: ShoulderGenerationDef = {
  main_mean: 35.43,
  main_sd: 1.82,
  main_bounds: [30.4, 38.7],
  tail_prob: 0.05,
  low_tail: [27.0, 30.4],
  high_tail: [38.7, 44.0],
}

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

describe('body-shape-system 女性肩宽', () => {
  beforeAll(async () => {
    await ensureBoot()
  })

  beforeEach(() => {
    entitySystem.clear()
    clearShoulderWarnings()
  })

  it('成人：基准=当前=35.43、阶段成人、肩宽比≈0.2214；无档位', async () => {
    makeChar('sv')
    const m = await call('body-shape', 'getShoulderMetrics', 'sv')
    expect(m.成年基准肩宽).toBe(35.43)
    expect(m.当前肩宽).toBe(35.43)
    expect(m.年龄).toBeNull()
    expect(m.阶段).toBe('成人')
    expect(m.是否成年).toBe(true)
    expect(m.成长因子).toBe(1)
    expect(m.肩宽比).toBeCloseTo(35.43 / 158.5, 4)
    expect(m.基准肩宽比).toBeCloseTo(35.43 / 158.5, 4)
    expect(await call('body-shape', 'getShoulder', 'sv')).toBe(35.43)
    expect(await call('body-shape', 'getShoulderBase', 'sv')).toBe(35.43)
    expect(await call('body-shape', 'getShoulderStage', 'sv')).toBe('成人')
    expect(await call('body-shape', 'getShoulderAdult', 'sv')).toBe(true)
  })

  it('setShoulder 写成年基准；当前立即跟随；发 character:changed', async () => {
    makeChar('ss')
    let fired = 0
    const h = () => { fired++ }
    eventBus.on('character:changed', h)
    try {
      expect(await call('body-shape', 'setShoulder', 'ss', 38)).toBe(38)
    } finally {
      eventBus.off('character:changed', h)
    }
    expect(fired).toBe(1)
    expect(await call('body-shape', 'getShoulderBase', 'ss')).toBe(38)
    expect(await call('body-shape', 'getShoulder', 'ss')).toBe(38)
  })

  it('儿童：0/1=17.5；2=19；3=20.8；4=22.5；5=24.5；6=26.5；…；17=35.2；18=35.43（成人）', async () => {
    const cases: [number, number, boolean][] = [
      [0, 17.5, false], [1, 17.5, false], [2, 19.0, false], [3, 20.8, false],
      [4, 22.5, false], [5, 24.5, false], [6, 26.5, false], [7, 27.5, false],
      [8, 28.5, false], [9, 29.5, false], [10, 30.5, false], [11, 31.5, false],
      [12, 32.5, false], [13, 33.5, false], [14, 34.2, false], [15, 34.7, false],
      [16, 35.0, false], [17, 35.2, false], [18, 35.43, true],
    ]
    for (const [age, want, adult] of cases) {
      makeChar(`sa${age}`, { base: { 性别: 2, 年龄: age } })
      const m = await call('body-shape', 'getShoulderMetrics', `sa${age}`)
      expect(m.年龄).toBe(age)
      expect(m.当前肩宽).toBeCloseTo(want, 1)
      expect(m.阶段).toBe(adult ? '成人' : '儿童')
      expect(m.是否成年).toBe(adult)
    }
  })

  it('非均值基准：40 的儿童当前 = 40 × 因子', async () => {
    const cases: [number, number][] = [
      [0, 19.76], [2, 21.44], [6, 29.92], [10, 34.44], [15, 39.16], [18, 40],
    ]
    for (const [age, want] of cases) {
      makeChar(`sb${age}`, { base: { 性别: 2, 年龄: age }, body_shape: { 成年基准肩宽: 40 } })
      const m = await call('body-shape', 'getShoulderMetrics', `sb${age}`)
      expect(m.成年基准肩宽).toBe(40)
      expect(m.当前肩宽).toBeCloseTo(want, 1)
    }
  })

  it('setShoulderCurrent：age 10 当前 30.5 → 基准≈35.42；18 当前 35.43 → 基准 35.43', async () => {
    makeChar('sc', { base: { 性别: 2, 年龄: 10 } })
    const m = await call('body-shape', 'setShoulderCurrent', 'sc', { 当前肩宽: 30.5 })
    expect(m.当前肩宽).toBeCloseTo(30.5, 6)
    expect(m.成年基准肩宽).toBeCloseTo(30.5 / 0.861, 2)
    expect(await call('body-shape', 'getShoulder', 'sc')).toBeCloseTo(30.5, 6)
    makeChar('sc18', { base: { 性别: 2, 年龄: 18 } })
    const m18 = await call('body-shape', 'setShoulderCurrent', 'sc18', { 当前肩宽: 35.43 })
    expect(m18.成年基准肩宽).toBe(35.43)
    expect(m18.当前肩宽).toBe(35.43)
  })

  it('adjust shoulder 改成年基准；当前跟随；事件 value=基准', async () => {
    makeChar('sj', { base: { 性别: 2, 年龄: 10 } })
    await call('body-shape', 'setShoulder', 'sj', 35.43)
    let evt: any = null
    const h = (p: any) => { evt = p }
    eventBus.on('body-shape:adjusted', h)
    try {
      expect(await call('body-shape', 'adjust', 'sj', 'shoulder', 5)).toBeCloseTo(40.43, 6)
    } finally {
      eventBus.off('body-shape:adjusted', h)
    }
    expect(await call('body-shape', 'getShoulderBase', 'sj')).toBeCloseTo(40.43, 6)
    expect(await call('body-shape', 'getShoulder', 'sj')).toBeCloseTo(40.43 * 0.861, 3)
    expect(evt.dim).toBe('shoulder')
    expect(evt.value).toBeCloseTo(40.43, 6)
    expect(evt.old).toBe(35.43)
  })

  it('generateShoulder / applyGeneratedShoulder（age 10 当前按因子）', async () => {
    makeChar('sg', { base: { 性别: 2, 年龄: 10 } })
    const g = await call('body-shape', 'generateShoulder', { age: 10 })
    expect(g.成年基准肩宽).toBeGreaterThanOrEqual(27.0)
    expect(g.成年基准肩宽).toBeLessThanOrEqual(44.0)
    expect(g.阶段).toBe('儿童')
    expect(g.当前肩宽).toBeCloseTo(g.成年基准肩宽 * 0.861, 6)
    const m = await call('body-shape', 'applyGeneratedShoulder', 'sg', { age: 10 })
    expect(m.当前肩宽).toBeCloseTo(m.成年基准肩宽 * 0.861, 6)
    expect(m.阶段).toBe('儿童')
    // 成人（无年龄）：当前=基准
    makeChar('sga')
    const ga = await call('body-shape', 'generateShoulder')
    expect(ga.阶段).toBe('成人')
    expect(ga.当前肩宽).toBe(ga.成年基准肩宽)
  })

  it('肩宽比：正常 0.2235；极端 44.0/146.5≈0.300、27.0/177.6≈0.152；身高变化跟随；身高缺失 fallback 158.5', async () => {
    makeChar('sr')
    const m = await call('body-shape', 'getShoulderMetrics', 'sr')
    expect(m.肩宽比).toBeCloseTo(35.43 / 158.5, 4)
    expect(m.基准肩宽比).toBeCloseTo(35.43 / 158.5, 4)
    // 极端宽肩 + 矮身
    makeChar('sr1', { base: { 性别: 2 }, body_shape: { 成年基准肩宽: 44.0, 成年基准身高: 146.5 } })
    const m1 = await call('body-shape', 'getShoulderMetrics', 'sr1')
    expect(m1.肩宽比).toBeCloseTo(44.0 / 146.5, 3)
    // 极端窄肩 + 高身
    makeChar('sr2', { base: { 性别: 2 }, body_shape: { 成年基准肩宽: 27.0, 成年基准身高: 177.6 } })
    const m2 = await call('body-shape', 'getShoulderMetrics', 'sr2')
    expect(m2.肩宽比).toBeCloseTo(27.0 / 177.6, 3)
    // 身高变化 → 比值跟随
    makeChar('sr3')
    await call('body-shape', 'setHeight', 'sr3', 170)
    const m3 = await call('body-shape', 'getShoulderMetrics', 'sr3')
    expect(m3.肩宽比).toBeCloseTo(35.43 / 170, 4)
  })

  it('sampleShoulder：90/5/5 主体/窄/宽；范围/均值/主体 SD', () => {
    const rng = lcg(86420)
    const n = 5000
    let low = 0
    let high = 0
    let main = 0
    let sum = 0
    let sumAll = 0
    let sumSq = 0
    for (let i = 0; i < n; i++) {
      const s = sampleShoulder(GEN, rng)
      expect(s).toBeGreaterThanOrEqual(27.0)
      expect(s).toBeLessThanOrEqual(44.0)
      sumAll += s
      if (s < 30.4) { low++ }
      else if (s > 38.7) { high++ }
      else { main++; sum += s; sumSq += s * s }
    }
    expect(low / n).toBeGreaterThan(0.03)
    expect(low / n).toBeLessThan(0.07)
    expect(high / n).toBeGreaterThan(0.03)
    expect(high / n).toBeLessThan(0.07)
    const mean = sum / main
    const sd = Math.sqrt(sumSq / main - mean * mean)
    // 主体截断 [30.4,38.7] 后均值≈35.30、SD≈1.65（父分布 35.43/1.82）
    expect(mean).toBeCloseTo(35.3, 0)
    expect(sd).toBeCloseTo(1.65, 0)
    // 整体均值再叠尾部，约 35.27
    expect(sumAll / n).toBeCloseTo(35.27, 0)
  })

  it('条件：肩宽/成年基准/阶段/是否成年/肩宽比/基准肩宽比；女真男假', async () => {
    makeChar('cv')
    const ctx = {
      player: null, location: null,
      time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
      selectedCharacterId: 'cv', getEntity: () => null,
    } as any
    expect(conditionEngine.evaluate('body_shape.selected.肩宽 >= 30', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.成年基准肩宽 >= 30', ctx)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.肩宽阶段 == '成人'", ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.肩宽是否成年 == true', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.肩宽比 >= 0.2', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.基准肩宽比 >= 0.2', ctx)).toBe(true)
    // 儿童
    makeChar('cv10', { base: { 性别: 2, 年龄: 10 } })
    const ctx10 = { ...ctx, selectedCharacterId: 'cv10' }
    expect(conditionEngine.evaluate('body_shape.selected.肩宽 < 32', ctx10)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.肩宽阶段 == '儿童'", ctx10)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.肩宽是否成年 == false', ctx10)).toBe(true)
    // 男（男性 runtime；39.5）
    makeChar('cm', { base: { 性别: 1 } })
    const ctxm = { ...ctx, selectedCharacterId: 'cm' }
    expect(conditionEngine.evaluate('body_shape.selected.肩宽 >= 38', ctxm)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.肩宽阶段 == '成人'", ctxm)).toBe(true)
  })

  it('性别分派 + 空/非法 payload 回退 + 0/1 岁跳过', async () => {
    makeChar('sm', { base: { 性别: 1 } })
    expect(await call('body-shape', 'getShoulder', 'sm')).toBe(39.5)
    expect((await call('body-shape', 'getShoulderMetrics', 'sm')).当前肩宽).toBe(39.5)
    makeChar('sx')
    expect(await call('body-shape', 'getShoulder', 'sx')).toBe(35.43)          // 空 payload → fallback
    const ch = entitySystem.get('character', 'sx') as any
    expect(ch.body_shape['成年基准肩宽']).toBe(35.43)
    ch.body_shape['成年基准肩宽'] = -1
    expect(await call('body-shape', 'getShoulder', 'sx')).toBe(35.43)          // 非法 → fallback
    makeChar('s01', { base: { 性别: 2, 年龄: 0 } })
    makeChar('s11', { base: { 性别: 2, 年龄: 1 } })
    for (const id of ['s01', 's11']) {
      expect(await call('body-shape', 'getShoulder', id)).toBeCloseTo(17.5, 1)
    }
  })

  it('per-feature 独立：身高 15 / 体重 18 / 体脂率 16 / 肩宽 18 / 阴道 12；互不影响', async () => {
    makeChar('hf', { base: { 性别: 2, 年龄: 17 } })
    expect(await call('body-shape', 'getHeightStage', 'hf')).toBe('成人')   // 身高 15 成熟
    expect(await call('body-shape', 'getWeightStage', 'hf')).toBe('儿童')   // 体重 18 成熟
    expect(await call('body-shape', 'getBodyFatStage', 'hf')).toBe('成人')  // 体脂率 16 成熟
    expect(await call('body-shape', 'getShoulderStage', 'hf')).toBe('儿童') // 肩宽 18 成熟
    const vg = await call('body-shape', 'getVaginaMetrics', 'hf')
    expect(vg?.阶段).toBe('成人')                                          // 阴道 12 成熟
    // 18 岁：体重/肩宽都成人
    makeChar('hf18', { base: { 性别: 2, 年龄: 18 } })
    expect(await call('body-shape', 'getWeightStage', 'hf18')).toBe('成人')
    expect(await call('body-shape', 'getShoulderStage', 'hf18')).toBe('成人')
    // 互不影响
    makeChar('hi', { base: { 性别: 2, 年龄: 18 } })
    await call('body-shape', 'setHeight', 'hi', 170)
    await call('body-shape', 'setWeight', 'hi', 60)
    await call('body-shape', 'setBodyFat', 'hi', 30)
    await call('body-shape', 'setShoulder', 'hi', 40)
    expect(await call('body-shape', 'getHeight', 'hi')).toBe(170)
    expect(await call('body-shape', 'getWeight', 'hi')).toBe(60)
    expect(await call('body-shape', 'getBodyFat', 'hi')).toBe(30)
    expect(await call('body-shape', 'getShoulder', 'hi')).toBe(40)
  })
})
