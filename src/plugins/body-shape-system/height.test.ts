// 注释：女性身高 feature 测试——成年基准随机、0–15 儿童成长（出生=1 岁、15 岁成熟）、
// 当前/基准档、阶段、设置/反算/生成、条件路径；与阴茎 16/阴道 12 的 per-feature 独立。
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { conditionEngine } from '../../core/condition-engine'
import type { HeightGenerationDef } from '../../core/mod-types'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './index'
import { clearHeightWarnings } from './height'
import { sampleHeight } from './generate'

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

const GEN: HeightGenerationDef = {
  main_mean: 158.5,
  main_sd: 6.5,
  main_bounds: [145, 178],
  tail_prob: 0.05,
  low_tail: [135, 145],
  high_tail: [178, 192],
}

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

describe('body-shape-system 女性身高', () => {
  beforeAll(async () => {
    await ensureBoot()
  })

  beforeEach(() => {
    entitySystem.clear()
    clearHeightWarnings()
  })

  it('成人：基准=当前=158.5、阶段成人、当前档/基准档小车', async () => {
    makeChar('hv')
    const m = await call('body-shape', 'getHeightMetrics', 'hv')
    expect(m.成年基准身高).toBe(158.5)
    expect(m.当前身高).toBe(158.5)
    expect(m.年龄).toBeNull()
    expect(m.阶段).toBe('成人')
    expect(m.是否成年).toBe(true)
    expect(m.成长因子).toBe(1)
    expect(m.身高档).toBe('小车')
    expect(m.基准身高档).toBe('小车')
    expect(await call('body-shape', 'getHeight', 'hv')).toBe(158.5)
    expect(await call('body-shape', 'getHeightBase', 'hv')).toBe(158.5)
    expect(await call('body-shape', 'getHeightTier', 'hv')).toBe('小车')
    expect(await call('body-shape', 'getHeightBaseTier', 'hv')).toBe('小车')
    expect(await call('body-shape', 'getHeightStage', 'hv')).toBe('成人')
    expect(await call('body-shape', 'getHeightAdult', 'hv')).toBe(true)
  })

  it('setHeight 写成年基准；当前立即跟随；发 character:changed', async () => {
    makeChar('hs')
    let fired = 0
    const h = () => { fired++ }
    eventBus.on('character:changed', h)
    try {
      expect(await call('body-shape', 'setHeight', 'hs', 170)).toBe(170)
    } finally {
      eventBus.off('character:changed', h)
    }
    expect(fired).toBe(1)
    expect(await call('body-shape', 'getHeightBase', 'hs')).toBe(170)
    expect(await call('body-shape', 'getHeight', 'hs')).toBe(170)
    expect(await call('body-shape', 'getHeightTier', 'hs')).toBe('标准')
    // 190 极值：当前档/基准档 大车
    await call('body-shape', 'setHeight', 'hs', 190)
    expect(await call('body-shape', 'getHeightTier', 'hs')).toBe('大车')
    expect(await call('body-shape', 'getHeightBaseTier', 'hs')).toBe('大车')
  })

  it('儿童：0/1=1 岁=49.7；2=87.2；7=122；12=152.4；14=158.6；15=158.5（成人）', async () => {
    const cases: [number, number, boolean][] = [
      [0, 49.7, false], [1, 49.7, false], [2, 87.2, false], [7, 122, false],
      [12, 152.4, false], [14, 158.6, false], [15, 158.5, true], [18, 158.5, true],
    ]
    for (const [age, want, adult] of cases) {
      makeChar(`ha${age}`, { base: { 性别: 2, 年龄: age } })
      const m = await call('body-shape', 'getHeightMetrics', `ha${age}`)
      expect(m.年龄).toBe(age)
      expect(m.当前身高).toBeCloseTo(want, 1)
      expect(m.阶段).toBe(adult ? '成人' : '儿童')
      expect(m.是否成年).toBe(adult)
      expect(m.成长因子).toBeCloseTo(age >= 15 ? 1 : m.成长因子, 9)
      expect(m.基准身高档).toBe('小车')
    }
  })

  it('非均值基准：170/145 的儿童当前 = 基准 × 因子', async () => {
    const cases: [number, number, number][] = [
      [170, 0, 53.312], [170, 12, 163.455], [170, 14, 170.102], [170, 15, 170],
      [145, 0, 45.472], [145, 12, 139.4175], [145, 14, 145.087], [145, 15, 145],
    ]
    for (const [base, age, want] of cases) {
      makeChar(`hb${base}_${age}`, { base: { 性别: 2, 年龄: age }, body_shape: { 成年基准身高: base } })
      const m = await call('body-shape', 'getHeightMetrics', `hb${base}_${age}`)
      expect(m.成年基准身高).toBe(base)
      expect(m.当前身高).toBeCloseTo(want, 2)
    }
  })

  it('setHeightCurrent：age 7 当前 120 → 基准≈155.9；15 当前 160 → 基准 160；0 当前 49.7 → 基准≈158.5', async () => {
    makeChar('hc', { base: { 性别: 2, 年龄: 7 } })
    const m = await call('body-shape', 'setHeightCurrent', 'hc', { 当前身高: 120 })
    expect(m.当前身高).toBeCloseTo(120, 6)
    expect(m.成年基准身高).toBeCloseTo(120 / 0.7697, 2)
    expect(await call('body-shape', 'getHeight', 'hc')).toBeCloseTo(120, 6)
    // age 15：因子 1
    makeChar('hc15', { base: { 性别: 2, 年龄: 15 } })
    const m15 = await call('body-shape', 'setHeightCurrent', 'hc15', { 当前身高: 160 })
    expect(m15.成年基准身高).toBe(160)
    expect(m15.当前身高).toBe(160)
    // age 0/1：1 岁因子
    makeChar('hc0', { base: { 性别: 2, 年龄: 0 } })
    const m0 = await call('body-shape', 'setHeightCurrent', 'hc0', { 当前身高: 49.7 })
    expect(m0.成年基准身高).toBeCloseTo(158.5, 0)
    expect(m0.当前身高).toBeCloseTo(49.7, 2)
  })

  it('adjust height 改成年基准；当前/当前档跟随；事件 value=基准', async () => {
    makeChar('hj', { base: { 性别: 2, 年龄: 7 } })
    await call('body-shape', 'setHeight', 'hj', 158.5)
    let evt: any = null
    const h = (p: any) => { evt = p }
    eventBus.on('body-shape:adjusted', h)
    try {
      expect(await call('body-shape', 'adjust', 'hj', 'height', 10)).toBe(168.5)
    } finally {
      eventBus.off('body-shape:adjusted', h)
    }
    expect(await call('body-shape', 'getHeightBase', 'hj')).toBe(168.5)
    expect(await call('body-shape', 'getHeight', 'hj')).toBeCloseTo(168.5 * 0.7697, 3)
    expect(evt.dim).toBe('height')
    expect(evt.value).toBe(168.5)
    expect(evt.tier).toBe('小车')
  })

  it('generateHeight / applyGeneratedHeight（age 7 当前按因子）', async () => {
    makeChar('hg', { base: { 性别: 2, 年龄: 7 } })
    const g = await call('body-shape', 'generateHeight', { age: 7 })
    expect(g.成年基准身高).toBeGreaterThanOrEqual(135)
    expect(g.成年基准身高).toBeLessThanOrEqual(192)
    expect(g.阶段).toBe('儿童')
    expect(g.当前身高).toBeCloseTo(g.成年基准身高 * 0.7697, 6)
    const m = await call('body-shape', 'applyGeneratedHeight', 'hg', { age: 7 })
    expect(m.成长因子).toBeCloseTo(0.7697, 4)
    expect(m.当前身高).toBeCloseTo(m.成年基准身高 * 0.7697, 6)
    expect(m.阶段).toBe('儿童')
    // 成人（无年龄）：当前=基准
    makeChar('hga')
    const ga = await call('body-shape', 'generateHeight')
    expect(ga.阶段).toBe('成人')
    expect(ga.当前身高).toBe(ga.成年基准身高)
  })

  it('sampleHeight：90/5/5 主体/低尾/高尾；范围/均值/主体 SD', () => {
    const rng = lcg(13579)
    const n = 3000
    let low = 0
    let high = 0
    let main = 0
    let sum = 0
    let sumAll = 0
    let sumSq = 0
    for (let i = 0; i < n; i++) {
      const h = sampleHeight(GEN, rng)
      expect(h).toBeGreaterThanOrEqual(135)
      expect(h).toBeLessThanOrEqual(192)
      sumAll += h
      if (h < 145) { low++ }
      else if (h > 178) { high++ }
      else { main++; sum += h; sumSq += h * h }
    }
    expect(low / n).toBeGreaterThan(0.03)
    expect(low / n).toBeLessThan(0.07)
    expect(high / n).toBeGreaterThan(0.03)
    expect(high / n).toBeLessThan(0.07)
    const mean = sum / main
    const sd = Math.sqrt(sumSq / main - mean * mean)
    expect(mean).toBeCloseTo(158.78, 0)
    expect(sd).toBeCloseTo(6.1, 0)
    // 整体均值再叠尾部，约 159.15
    expect(sumAll / n).toBeCloseTo(159.15, 0)
  })

  it('条件：身高/成年基准/基准身高档/阶段/是否成年；女真男假', async () => {
    makeChar('cv')
    const ctx = {
      player: null, location: null,
      time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
      selectedCharacterId: 'cv', getEntity: () => null,
    } as any
    expect(conditionEngine.evaluate('body_shape.selected.身高 >= 150', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.成年基准身高 >= 150', ctx)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.基准身高档 == '小车'", ctx)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.身高阶段 == '成人'", ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.身高是否成年 == true', ctx)).toBe(true)
    // 儿童
    makeChar('cv7', { base: { 性别: 2, 年龄: 7 } })
    const ctx7 = { ...ctx, selectedCharacterId: 'cv7' }
    expect(conditionEngine.evaluate('body_shape.selected.身高 < 160', ctx7)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.身高阶段 == '儿童'", ctx7)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.身高是否成年 == false', ctx7)).toBe(true)
    // 男（男性 runtime；169.5 标准）
    makeChar('cm', { base: { 性别: 1 } })
    const ctxm = { ...ctx, selectedCharacterId: 'cm' }
    expect(conditionEngine.evaluate('body_shape.selected.身高 >= 160', ctxm)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.基准身高档 == '标准'", ctxm)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.身高阶段 == '成人'", ctxm)).toBe(true)
  })

  it('性别分派 + 空/非法 payload 回退 + 0/1 岁跳过', async () => {
    makeChar('hm', { base: { 性别: 1 } })
    expect(await call('body-shape', 'getHeight', 'hm')).toBe(169.5)
    expect((await call('body-shape', 'getHeightMetrics', 'hm')).当前身高).toBe(169.5)
    makeChar('hx')
    expect(await call('body-shape', 'getHeight', 'hx')).toBe(158.5)          // 空 payload → fallback
    const ch = entitySystem.get('character', 'hx') as any
    expect(ch.body_shape['成年基准身高']).toBe(158.5)
    ch.body_shape['成年基准身高'] = -1
    expect(await call('body-shape', 'getHeight', 'hx')).toBe(158.5)          // 非法 → fallback
    // 0/1 岁同一因子
    makeChar('h01', { base: { 性别: 2, 年龄: 0 } })
    makeChar('h11', { base: { 性别: 2, 年龄: 1 } })
    expect(await call('body-shape', 'getHeight', 'h01')).toBeCloseTo(49.7, 1)
    expect(await call('body-shape', 'getHeight', 'h11')).toBeCloseTo(49.7, 1)
  })
})
