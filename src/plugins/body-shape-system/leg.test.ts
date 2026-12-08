// 注释：女性腿长测试——成人（身高锚点 × 腿身比 + D_leg；主体 clamp [0.38,0.60] + 5% 高尾 U(0.60,0.70)）、
// 儿童（成年基准×因子：0/1 跳过、15 岁成熟、13–15 仅小幅增长）、设置/反算/调整/生成、条件路径、性别闸。
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { conditionEngine } from '../../core/condition-engine'
import type { LegGenerationDef } from '../../core/mod-types'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './index'
import { clearLegWarnings } from './leg'
import { sampleLeg } from './generate'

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

const GEN: LegGenerationDef = {
  height_bar: 158.5,
  ratio_base: 0.465,
  beta_h: 0.0015,
  d_coef: 0.035,
  d_sd: 1.0,
  d_bounds: [-3, 3],
  ratio_sd: 0.018,
  ratio_bounds: [0.38, 0.60],
  high_tail_prob: 0.05,
  high_tail: [0.60, 0.70],
}

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

describe('body-shape-system 女性腿长', () => {
  beforeAll(async () => {
    await ensureBoot()
  })

  beforeEach(() => {
    entitySystem.clear()
    clearLegWarnings()
  })

  it('成人无数据：懒物化 fallback 73.7；腿长比≈0.465；无档位', async () => {
    makeChar('lv')
    const m = await call('body-shape', 'getLegLengthMetrics', 'lv')
    expect(m.成年基准腿长).toBe(73.7)
    expect(m.当前腿长).toBe(73.7)
    expect(m.年龄).toBeNull()
    expect(m.阶段).toBe('成人')
    expect(m.是否成年).toBe(true)
    expect(m.成长因子).toBe(1)
    expect(m.腿长比).toBeCloseTo(73.7 / 158.5, 4)
    expect(m.基准腿长比).toBeCloseTo(73.7 / 158.5, 4)
    expect(await call('body-shape', 'getLegLength', 'lv')).toBe(73.7)
    expect(await call('body-shape', 'getLegLengthBase', 'lv')).toBe(73.7)
    expect(await call('body-shape', 'getLegLengthRatio', 'lv')).toBeCloseTo(73.7 / 158.5, 4)
  })

  it('成人抽样 5000：leg=H×R、主体 [0.38,0.60]、高尾 >0.60 ≈5%、均值≈75.2', () => {
    const rng = lcg(24680)
    const n = 5000
    const H = 158.5
    let high = 0
    let sumLeg = 0
    let sumRatio = 0
    for (let i = 0; i < n; i++) {
      const s = sampleLeg(GEN, H, rng)
      expect(s.leg).toBeCloseTo(H * s.ratio, 9)
      expect(s.ratio).toBeGreaterThanOrEqual(0.38)
      expect(s.ratio).toBeLessThanOrEqual(0.70)
      if (s.ratio > 0.60) high++
      sumLeg += s.leg
      sumRatio += s.ratio
    }
    expect(high / n).toBeGreaterThan(0.03)
    expect(high / n).toBeLessThan(0.08)
    // 主体 95% × 0.465 + 高尾 5% × 0.65 ≈ 0.474；腿长 ≈75.2
    expect(sumRatio / n).toBeCloseTo(0.474, 2)
    expect(sumLeg / n).toBeCloseTo(75.2, 0)
  })

  it('身高越大腿身比略大：H=170 的腿长均值高于 H=158.5', () => {
    const rng1 = lcg(1)
    const rng2 = lcg(1)
    const n = 3000
    let s1 = 0
    let s2 = 0
    for (let i = 0; i < n; i++) {
      s1 += sampleLeg(GEN, 158.5, rng1).leg
      s2 += sampleLeg(GEN, 170, rng2).leg
    }
    expect(s2 / n).toBeGreaterThan(s1 / n + 5)
  })

  it('儿童 0/1–18：0/1=18.9、5=46.3、10=61.6、13=71.1、14=73.0、15=73.7；15 岁成熟', async () => {
    const cases: [number, number, boolean][] = [
      [0, 18.89, false], [1, 18.89, false], [2, 34.88, false], [5, 46.28, false],
      [7, 53.68, false], [10, 61.66, false], [12, 69.34, false],
      [13, 71.11, false], [14, 72.95, false], [15, 73.7, true], [18, 73.7, true],
    ]
    for (const [age, want, adult] of cases) {
      makeChar(`la${age}`, { base: { 性别: 2, 年龄: age }, body_shape: { 成年基准腿长: 73.7 } })
      const m = await call('body-shape', 'getLegLengthMetrics', `la${age}`)
      expect(m.年龄).toBe(age)
      expect(m.当前腿长).toBeCloseTo(want, 1)
      expect(m.阶段).toBe(adult ? '成人' : '儿童')
      expect(m.是否成年).toBe(adult)
      const h = await call('body-shape', 'getHeight', `la${age}`)
      expect(m.腿长比).toBeCloseTo(m.当前腿长 / h, 2)
    }
  })

  it('setLegLength / setLegLengthCurrent：写基准、孩子当前反算；adjust 发事件', async () => {
    makeChar('ls')
    const set = await call('body-shape', 'setLegLength', 'ls', 76)
    expect(set.成年基准腿长).toBe(76)
    expect(set.当前腿长).toBe(76)
    let evt: any = null
    const h = (p: any) => { evt = p }
    eventBus.on('body-shape:adjusted', h)
    try {
      expect(await call('body-shape', 'adjust', 'ls', 'leg_length', 2)).toBe(78)
    } finally {
      eventBus.off('body-shape:adjusted', h)
    }
    expect(evt.dim).toBe('leg_length')
    expect(evt.value).toBe(78)
    expect(evt.old).toBe(76)
    expect(evt.delta).toBe(2)

    makeChar('lc', { base: { 性别: 2, 年龄: 13 } })
    const cur = await call('body-shape', 'setLegLengthCurrent', 'lc', { 当前腿长: 71.1, age: 13 })
    expect(cur.当前腿长).toBeCloseTo(71.1, 1)
    expect(cur.成年基准腿长).toBeCloseTo(73.7, 1)
  })

  it('generateLegLength / applyGeneratedLegLength：身高基准驱动；成人当前=基准', async () => {
    makeChar('lg')
    const g = await call('body-shape', 'generateLegLength', 'lg')
    expect(g).not.toBeNull()
    expect(g.成年基准腿长).toBeGreaterThanOrEqual(158.5 * 0.38)
    expect(g.成年基准腿长).toBeLessThanOrEqual(158.5 * 0.70)
    const m = await call('body-shape', 'applyGeneratedLegLength', 'lg')
    expect(m.当前腿长).toBeCloseTo(m.成年基准腿长, 6)
    expect(m.阶段).toBe('成人')
    const ch = entitySystem.get('character', 'lg') as any
    expect(ch.body_shape['成年基准腿长']).toBeCloseTo(m.成年基准腿长, 6)
    expect(ch.body_shape['腿长']).toBeUndefined()   // 当前腿长是派生值，不存储
  })

  it('条件路径：腿长/基准/阶段/是否成年/腿长比/基准腿长比；男 → 假', async () => {
    makeChar('ld', { base: { 性别: 2, 年龄: 13 }, body_shape: { 成年基准腿长: 73.7 } })
    const ctx = {
      player: null, location: null,
      time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
      selectedCharacterId: 'ld', getEntity: () => null,
    } as any
    expect(conditionEngine.evaluate('body_shape.selected.腿长 >= 70', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.成年基准腿长 >= 73', ctx)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.腿长阶段 == '儿童'", ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.腿长是否成年 == false', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.腿长比 >= 0.44', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.基准腿长比 >= 0.46', ctx)).toBe(true)
    makeChar('lm', { base: { 性别: 1 } })
    const ctxm = { ...ctx, selectedCharacterId: 'lm' }
    expect(conditionEngine.evaluate('body_shape.selected.腿长 >= 50', ctxm)).toBe(false)
  })

  it('性别闸 + 空/非法 payload 回退', async () => {
    makeChar('lm2', { base: { 性别: 1 } })
    expect(await call('body-shape', 'getLegLength', 'lm2')).toBeNull()
    expect(await call('body-shape', 'getLegLengthMetrics', 'lm2')).toBeNull()
    makeChar('lx')
    expect(await call('body-shape', 'getLegLength', 'lx')).toBe(73.7)
    const ch = entitySystem.get('character', 'lx') as any
    expect(ch.body_shape['成年基准腿长']).toBe(73.7)
    ch.body_shape['成年基准腿长'] = -1
    expect(await call('body-shape', 'getLegLength', 'lx')).toBe(73.7)
  })
})
