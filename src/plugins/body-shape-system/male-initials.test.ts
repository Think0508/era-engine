// 注释：男性四量测试——成人（身高 169.5±6.5、体重 68±9、体脂 24±5、肩宽 39.5±2.2；尾部不对称）、
// 儿童（18 岁成熟；新参考数据因子；体脂先升后降）、男/女按性别分派、BMI/BFP 软校验、组合生成。
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { conditionEngine } from '../../core/condition-engine'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './index'
import { sampleHeight, sampleWeight, sampleBodyFat, sampleShoulder } from './generate'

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
    base: { 性别: 1 },
    talents: {},
    ...over,
  })
}

const call = async (ns: string, method: string, ...args: any[]): Promise<any> =>
  (apiSystem as any).call(ns, method, ...args)

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function maleGen(): { h: any; w: any; b: any; s: any } {
  const m = (modLoader.getMod() as any).bodyShape.male
  return {
    h: m.height.generation,
    w: m.weight.generation,
    b: m.body_fat.generation,
    s: m.shoulder.generation,
  }
}

describe('body-shape-system 男性四量', () => {
  beforeAll(async () => {
    await ensureBoot()
  })

  beforeEach(() => {
    entitySystem.clear()
  })

  it('成人抽样 5000：四量范围、不对称尾部概率、均值', () => {
    const g = maleGen()
    const rng = lcg(24680)
    const n = 5000
    let hLow = 0
    let hHigh = 0
    let wLow = 0
    let wHigh = 0
    let bLow = 0
    let bHigh = 0
    let sLow = 0
    let sHigh = 0
    let sumH = 0
    let sumW = 0
    let sumB = 0
    let sumS = 0
    for (let i = 0; i < n; i++) {
      const h = sampleHeight(g.h, rng)
      const w = sampleWeight(g.w, rng)
      const b = sampleBodyFat(g.b, rng)
      const s = sampleShoulder(g.s, rng)
      expect(h).toBeGreaterThanOrEqual(110)
      expect(h).toBeLessThanOrEqual(275)
      expect(w).toBeGreaterThanOrEqual(30)
      expect(w).toBeLessThanOrEqual(300)
      expect(b).toBeGreaterThanOrEqual(4)
      expect(b).toBeLessThanOrEqual(55)
      expect(s).toBeGreaterThanOrEqual(29)
      expect(s).toBeLessThanOrEqual(55)
      if (h < 155) hLow++
      if (h > 184) hHigh++
      if (w < 52) wLow++
      if (w > 88) wHigh++
      if (b < 12) bLow++
      if (b > 35) bHigh++
      if (s < 34) sLow++
      if (s > 44.5) sHigh++
      sumH += h
      sumW += w
      sumB += b
      sumS += s
    }
    expect(hLow / n).toBeCloseTo(0.06, 2)
    expect(hHigh / n).toBeCloseTo(0.04, 2)
    expect(wLow / n).toBeCloseTo(0.05, 2)
    expect(wHigh / n).toBeCloseTo(0.07, 2)
    expect(bLow / n).toBeCloseTo(0.09, 2)
    expect(bHigh / n).toBeCloseTo(0.09, 2)
    expect(sLow / n).toBeCloseTo(0.06, 2)
    expect(sHigh / n).toBeCloseTo(0.07, 2)
    // 含尾整体均值
    expect(sumH / n).toBeCloseTo(169.7, -1)
    expect(sumW / n).toBeCloseTo(75.5, -1)
    expect(sumB / n).toBeCloseTo(24.5, -1)
    expect(sumS / n).toBeCloseTo(39.7, -1)
  })

  it('男/女分派：男性 char 读男性 runtime，女性 char 读女性 runtime', async () => {
    makeChar('mf', { base: { 性别: 2 } })
    const fh = await call('body-shape', 'getHeight', 'mf')
    const fw = await call('body-shape', 'getWeight', 'mf')
    const fb = await call('body-shape', 'getBodyFat', 'mf')
    const fs = await call('body-shape', 'getShoulder', 'mf')
    expect(fh).toBe(158.5)
    expect(fw).toBe(51)
    expect(fb).toBe(26.5)
    expect(fs).toBe(35.43)

    makeChar('mm')
    expect(await call('body-shape', 'getHeight', 'mm')).toBe(169.5)
    expect(await call('body-shape', 'getWeight', 'mm')).toBe(68)
    expect(await call('body-shape', 'getBodyFat', 'mm')).toBe(24)
    expect(await call('body-shape', 'getShoulder', 'mm')).toBe(39.5)
    expect(await call('body-shape', 'getHeightTier', 'mm')).toBe('标准')
    expect(await call('body-shape', 'getHeightStage', 'mf')).toBe('成人')
  })

  it('男性儿童 0/1–18：18 岁成熟、因子表、体脂先升后降', async () => {
    const base = { 成年基准身高: 169.5, 成年基准体重: 68, 成年基准体脂率: 24, 成年基准肩宽: 39.5 }
    const cases: [number, number, number, number, number, boolean][] = [
      // age, height, weight, bfp, shoulder, adult
      [0, 75.17, 10.59, 18.3, 26.1, false],
      [1, 75.17, 10.59, 18.3, 26.1, false],
      [2, 86.95, 13.22, 18.3, 26.1, false],
      [10, 137.77, 35.57, 24.0, 30.0, false],
      [13, 157.21, 50.69, 18.5, 33.0, false],
      [14, 163.01, 56.26, 16.5, 34.0, false],
      [15, 166.83, 60.18, 15.5, 35.0, false],
      [18, 169.5, 68.0, 24.0, 39.5, true],
    ]
    for (const [age, h, w, b, s, adult] of cases) {
      makeChar(`mc${age}`, { base: { 性别: 1, 年龄: age }, body_shape: { ...base } })
      expect(await call('body-shape', 'getHeight', `mc${age}`)).toBeCloseTo(h, 1)
      expect(await call('body-shape', 'getWeight', `mc${age}`)).toBeCloseTo(w, 1)
      expect(await call('body-shape', 'getBodyFat', `mc${age}`)).toBeCloseTo(b, 1)
      expect(await call('body-shape', 'getShoulder', `mc${age}`)).toBeCloseTo(s, 1)
      expect(await call('body-shape', 'getHeightStage', `mc${age}`)).toBe(adult ? '成人' : '儿童')
      const m = await call('body-shape', 'getHeightMetrics', `mc${age}`)
      expect(m.阶段).toBe(adult ? '成人' : '儿童')
    }
    // 体脂先升后降：10 > 14，18 对接成人基准
    makeChar('mb10', { base: { 性别: 1, 年龄: 10 }, body_shape: { ...base } })
    makeChar('mb14', { base: { 性别: 1, 年龄: 14 }, body_shape: { ...base } })
    const b10 = await call('body-shape', 'getBodyFat', 'mb10')
    const b14 = await call('body-shape', 'getBodyFat', 'mb14')
    expect(b10).toBeGreaterThan(b14)
  })

  it('generate*({sex:"male"}) / applyGenerated* / set* / adjust 在男性 char 上生效', async () => {
    makeChar('mg')
    const gh = await call('body-shape', 'generateHeight', { sex: 'male' })
    expect(gh.成年基准身高).toBeGreaterThanOrEqual(110)
    expect(gh.成年基准身高).toBeLessThanOrEqual(275)
    const mh = await call('body-shape', 'applyGeneratedHeight', 'mg')
    expect(mh.成年基准身高).toBeGreaterThanOrEqual(110)
    expect(mh.成年基准身高).toBeLessThanOrEqual(275)
    expect(await call('body-shape', 'setWeight', 'mg', 70)).toBe(70)
    expect(await call('body-shape', 'adjust', 'mg', 'body_fat', 2)).toBeCloseTo(26, 6)
    const gw = await call('body-shape', 'generateWeight', { sex: 'male' })
    expect(gw.成年基准体重).toBeGreaterThanOrEqual(30)
    expect(gw.成年基准体重).toBeLessThanOrEqual(300)
  })

  it('条件与 hgt_N：男性 char 的身高条件/档位前提按男性 runtime', async () => {
    makeChar('mc')
    const ctx = {
      player: null, location: null,
      time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
      selectedCharacterId: 'mc', sourceId: 'mc', getEntity: () => null,
    } as any
    expect(conditionEngine.evaluate('body_shape.selected.身高 >= 165', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.体重 >= 60', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.体脂率 >= 20', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.肩宽 >= 38', ctx)).toBe(true)
    expect(conditionEngine.getPremiseValue('hgt_1', ctx)).toBe(true)
    expect(conditionEngine.getPremiseValue('hgt_0', ctx)).toBe(false)
  })

  it('checkMaleComposition 三种结果', async () => {
    expect(await call('body-shape', 'checkMaleComposition', 169.5, 68, 24)).toBe('ok')
    expect(await call('body-shape', 'checkMaleComposition', 175, 50, 35)).toBe('low-bmi-high-bfp')
    expect(await call('body-shape', 'checkMaleComposition', 160, 90, 10)).toBe('high-bmi-low-bfp')
  })

  it('generateMaleInitials：女性 → null；男性写四量并发 character:changed', async () => {
    makeChar('mf2', { base: { 性别: 2 } })
    expect(await call('body-shape', 'generateMaleInitials', 'mf2')).toBeNull()

    makeChar('mm2')
    let fired = 0
    const h = () => { fired++ }
    eventBus.on('character:changed', h)
    let res: any
    try {
      res = await call('body-shape', 'generateMaleInitials', 'mm2')
    } finally {
      eventBus.off('character:changed', h)
    }
    expect(fired).toBe(1)
    expect(res).not.toBeNull()
    expect(res.成年基准身高).toBeGreaterThanOrEqual(110)
    expect(res.成年基准身高).toBeLessThanOrEqual(275)
    expect(res.成年基准体重).toBeGreaterThanOrEqual(30)
    expect(res.成年基准体重).toBeLessThanOrEqual(300)
    expect(res.rejected).toBeUndefined()
    expect(await call('body-shape', 'getHeightBase', 'mm2')).toBeCloseTo(res.成年基准身高, 6)
    expect(await call('body-shape', 'getWeightBase', 'mm2')).toBeCloseTo(res.成年基准体重, 6)
    expect(await call('body-shape', 'getBodyFatBase', 'mm2')).toBeCloseTo(res.成年基准体脂率, 6)
    expect(await call('body-shape', 'getShoulderBase', 'mm2')).toBeCloseTo(res.成年基准肩宽, 6)
  })
})
