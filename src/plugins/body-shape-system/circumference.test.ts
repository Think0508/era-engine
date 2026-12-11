// 注释：女性围度算法库测试——成人（D 因子/低 FM/ACG 尾部/联合约束/BMI 标记）、
// 儿童（定型基准×因子：下胸/罩杯分开、0/1–6 用 7 岁、腰/臀/胸 16、大腿 18、臀凸比无成长）、
// 设置/反算/调整、条件路径；旧胸/臀静态链路不受影响（body_shape.围度 独立）。
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { getDefinition } from '../../core/definition-registry'
import { conditionEngine } from '../../core/condition-engine'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './index'
import {
  clearCircumferenceWarnings,
  generateCircumference,
  type CircumferenceRuntime,
} from './circumference'
import { bodyShapeQuery } from './query'

const stubCtx: any = { api: apiSystem, events: eventBus, commands: commandRegistry }

let booted = false
async function ensureBoot(): Promise<void> {
  if (booted) return
  booted = true
  await modLoader.loadMod('test-mod')
  bsOnLoad(stubCtx)
  modLoader.applyDefinitionLoaders()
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


function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

const BASE = { 下胸围: 73.5, 罩杯差: 10.5, 腰围: 66, 臀围: 89, 大腿围: 51.5, 臀凸比: 1.85 }
const ADULT_INPUTS = { height: 158.5, weight: 51, bfpPercent: 26.5, shoulder: 35.43 }

function withBase(id: string, age?: number): void {
  makeChar(id, {
    base: { 性别: 2, ...(age !== undefined ? { 年龄: age } : {}) },
    body_shape: { 围度: { 定型基准: { ...BASE } } },
  })
}

function getRuntime(): CircumferenceRuntime {
  const ci = (getDefinition('body_shape') as any).circumference
  return {
    sexValue: 2,
    fallback: ci.fallback,
    generation: ci.generation,
    d: ci.d,
    child: ci.child,
    growthPolicy: { defaultAnchorAge: 18, limits: {} },
  }
}

describe('body-shape-system 女性围度算法库', () => {
  beforeAll(async () => {
    await ensureBoot()
  })

  beforeEach(() => {
    entitySystem.clear()
    clearCircumferenceWarnings()
  })

  it('成人无数据：懒物化 fallback（73.5/10.5/84/66/89/51.5/1.85）；无档位', async () => {
    makeChar('cv')
    const m = await bodyShapeQuery.getCircumferenceMetrics('cv')
    expect(m.下胸围.基准).toBe(73.5)
    expect(m.罩杯差.基准).toBe(10.5)
    expect(m.胸围.基准).toBe(84)
    expect(m.腰围.基准).toBe(66)
    expect(m.臀围.基准).toBe(89)
    expect(m.大腿围.基准).toBe(51.5)
    expect(m.臀凸比).toBe(1.85)
    expect(m.年龄).toBeNull()
    expect(m.腰围.阶段).toBe('成人')
    expect(m.大腿围.阶段).toBe('成人')
    expect(await bodyShapeQuery.getCircumference('cv', '胸围')).toBe(84)
    expect(await bodyShapeQuery.getCircumferenceBase('cv', '腰围')).toBe(66)
  })

  it('成人：四量固定后生成 5000 次——范围、尾部概率、均值、联合约束', () => {
    const r = getRuntime()
    const rng = lcg(24680)
    const n = 5000
    let lowUnder = 0
    let zeroCup = 0
    let flatCup = 0
    let smallCup = 0
    let bigCup = 0
    let hugeCup = 0
    let lowWaist = 0
    let highWaist = 0
    let lowHip = 0
    let highHip = 0
    let lowThigh = 0
    let highThigh = 0
    let highProj = 0
    let sumBust = 0
    let sumWaist = 0
    let sumHip = 0
    let sumThigh = 0
    let sumProj = 0
    for (let i = 0; i < n; i++) {
      const g = generateCircumference(r, ADULT_INPUTS, { rng })
      expect(g).not.toBeNull()
      expect(g!.rejected).toBeUndefined()
      expect(g!.下胸围).toBeGreaterThanOrEqual(50)
      expect(g!.下胸围).toBeLessThanOrEqual(88)
      expect(g!.罩杯差).toBeGreaterThanOrEqual(0)
      expect(g!.罩杯差).toBeLessThanOrEqual(28)
      expect(g!.胸围).toBeCloseTo(g!.下胸围 + g!.罩杯差, 9)
      expect(g!.腰围).toBeGreaterThanOrEqual(45)
      expect(g!.腰围).toBeLessThanOrEqual(85)
      expect(g!.臀围).toBeGreaterThanOrEqual(62)
      expect(g!.臀围).toBeLessThanOrEqual(125)
      expect(g!.大腿围).toBeGreaterThanOrEqual(30)
      expect(g!.大腿围).toBeLessThanOrEqual(80)
      expect(g!.臀凸比).toBeGreaterThanOrEqual(1.0)
      expect(g!.臀凸比).toBeLessThanOrEqual(3.5)
      // 联合约束（成人）
      expect(g!.腰围).toBeLessThan(g!.臀围)
      expect(g!.大腿围).toBeLessThan(g!.臀围)
      if (g!.下胸围 < 58) lowUnder++
      if (g!.罩杯差 === 0) zeroCup++
      if (g!.罩杯差 > 0 && g!.罩杯差 < 2) flatCup++
      if (g!.罩杯差 > 0 && g!.罩杯差 < 5) smallCup++
      if (g!.罩杯差 > 20) bigCup++
      if (g!.罩杯差 > 25) hugeCup++
      if (g!.腰围 < 52) lowWaist++
      if (g!.腰围 > 80) highWaist++
      if (g!.臀围 < 72) lowHip++
      if (g!.臀围 > 108) highHip++
      if (g!.大腿围 < 40) lowThigh++
      if (g!.大腿围 > 72) highThigh++
      if (g!.臀凸比 > 3.0) highProj++
      sumBust += g!.胸围
      sumWaist += g!.腰围
      sumHip += g!.臀围
      sumThigh += g!.大腿围
      sumProj += g!.臀凸比
    }
    // 尾部概率（建模目标，容许抽样误差）
    expect(lowUnder / n).toBeGreaterThan(0.02)
    expect(lowUnder / n).toBeLessThan(0.09)
    expect(zeroCup / n).toBeGreaterThan(0.005)
    expect(zeroCup / n).toBeLessThan(0.05)
    expect(flatCup / n).toBeGreaterThan(0.01)
    expect(flatCup / n).toBeLessThan(0.06)
    expect(smallCup / n).toBeGreaterThan(0.08)
    expect(smallCup / n).toBeLessThan(0.22)
    expect(bigCup / n).toBeGreaterThan(0.03)
    expect(bigCup / n).toBeLessThan(0.12)
    expect(hugeCup / n).toBeGreaterThan(0.002)
    expect(hugeCup / n).toBeLessThan(0.03)
    expect(lowWaist / n).toBeGreaterThan(0.07)
    expect(lowWaist / n).toBeLessThan(0.14)
    expect(highWaist / n).toBeGreaterThan(0.02)
    expect(highWaist / n).toBeLessThan(0.09)
    // 臀尾与主体重叠：极端侧（<72 / >108）概率低于 5%，但 72–80 / 100–108 仍可出现
    expect(lowHip / n).toBeGreaterThan(0.01)
    expect(lowHip / n).toBeLessThan(0.06)
    expect(highHip / n).toBeGreaterThan(0.005)
    expect(highHip / n).toBeLessThan(0.04)
    for (const [label, c] of [['大腿低尾', lowThigh], ['大腿高尾', highThigh], ['臀凸高尾', highProj]] as const) {
      expect(c / n, label).toBeGreaterThan(0.02)
      expect(c / n, label).toBeLessThan(0.09)
    }
    // 均值“差得不多”（目标：胸≈82.5、腰≈66、臀≈89、大腿≈51.5；大腿含双尾会高一些）
    expect(sumBust / n).toBeCloseTo(82.5, -1)
    expect(sumWaist / n).toBeCloseTo(65.5, -1)
    expect(sumHip / n).toBeCloseTo(89, -1)
    expect(sumThigh / n).toBeCloseTo(54.5, -1)
    expect(sumProj / n).toBeCloseTo(1.89, 1)
  })

  it('BMI 超界：返回 rejected=bmi（四量固定，不重抽四量）', () => {
    const r = getRuntime()
    const g = generateCircumference(r, { height: 190, weight: 30, bfpPercent: 10, shoulder: 30 }, { rng: lcg(1) })
    expect(g).not.toBeNull()
    expect(g!.rejected).toBe('bmi')
  })

  it('儿童 7/10/13/15/16/18：下胸/罩杯分开、胸围=和、腰臀胸 16、大腿 18、臀凸比无成长', async () => {
    const cases: [number, number, number, number, number, number, number][] = [
      // age, under, cup, bust, waist, hip, thigh
      [7, 55.0, 1.0, 56.0, 51.85, 61.73, 38.0],
      [10, 60.4, 2.6, 63.0, 59.56, 73.23, 39.73],
      [13, 74.0, 5.0, 79.0, 66.43, 84.44, 44.76],
      [15, 73.8, 6.6, 80.4, 67.36, 87.61, 47.95],
      [16, 73.5, 10.5, 84.0, 66.0, 89.0, 49.49],
      [18, 73.5, 10.5, 84.0, 66.0, 89.0, 51.5],
    ]
    for (const [age, under, cup, bust, waist, hip, thigh] of cases) {
      withBase(`c${age}`, age)
      const m = await bodyShapeQuery.getCircumferenceMetrics(`c${age}`)
      expect(m.年龄).toBe(age)
      expect(m.下胸围.当前).toBeCloseTo(under, 1)
      expect(m.罩杯差.当前).toBeCloseTo(cup, 1)
      expect(m.胸围.当前).toBeCloseTo(bust, 1)
      expect(m.腰围.当前).toBeCloseTo(waist, 1)
      expect(m.臀围.当前).toBeCloseTo(hip, 1)
      expect(m.大腿围.当前).toBeCloseTo(thigh, 1)
      expect(m.臀凸比).toBe(1.85)
      expect(m.胸围.阶段).toBe(age >= 16 ? '成人' : '儿童')
      expect(m.大腿围.阶段).toBe(age >= 18 ? '成人' : '儿童')
    }
  })

  it('儿童 0/1–6 用 7 岁因子（0/1 跳过、出生=1 岁）', async () => {
    for (const age of [0, 1, 3, 6]) {
      const id = `c0_${age}`
      withBase(id, age)
      const m = await bodyShapeQuery.getCircumferenceMetrics(id)
      expect(m.下胸围.当前).toBeCloseTo(55.0, 1)
      expect(m.腰围.当前).toBeCloseTo(51.85, 1)
      expect(m.臀围.当前).toBeCloseTo(61.73, 1)
      expect(m.大腿围.当前).toBeCloseTo(38.0, 1)
    }
  })

  it('setCircumferenceBase / setCircumferenceCurrent：手写基准、孩子当前反算', async () => {
    makeChar('cs')
    const m = await bodyShapeQuery.setCircumferenceBase('cs', {
      下胸围: 80, 罩杯差: 12, 腰围: 70, 臀围: 95, 大腿围: 55, 臀凸比: 2.0,
    })
    expect(m.下胸围.基准).toBe(80)
    expect(m.胸围.基准).toBe(92)
    expect(m.腰围.当前).toBe(70)

    withBase('cc', 7)
    const m7 = await bodyShapeQuery.setCircumferenceCurrent('cc', {
      下胸围: 55, 罩杯差: 1, 腰围: 51.85, 臀围: 61.73, 大腿围: 38, 臀凸比: 1.85,
    }, 7)
    expect(m7.下胸围.基准).toBeCloseTo(73.5, 1)
    expect(m7.罩杯差.基准).toBeCloseTo(10.5, 1)
    expect(m7.腰围.基准).toBeCloseTo(66, 1)
    expect(m7.臀围.基准).toBeCloseTo(89, 1)
    expect(m7.大腿围.基准).toBeCloseTo(51.5, 1)
  })

  it('adjust：改定型基准；发 body-shape:adjusted（value=基准）', async () => {
    withBase('ca')
    let evt: any = null
    const h = (p: any) => { evt = p }
    eventBus.on('body-shape:adjusted', h)
    try {
      expect(await bodyShapeQuery.adjust('ca', 'circumference_waist', 5)).toBe(71)
    } finally {
      eventBus.off('body-shape:adjusted', h)
    }
    expect(await bodyShapeQuery.getCircumferenceBase('ca', '腰围')).toBe(71)
    expect(evt.dim).toBe('circumference_waist')
    expect(evt.value).toBe(71)
    expect(evt.old).toBe(66)
    expect(evt.delta).toBe(5)
  })

  it('applyGeneratedCircumference：写入定型基准；成人当前=基准；不碰旧 body_shape.胸围/臀围', async () => {
    makeChar('cg')
    const rng = lcg(7)
    // 直接读 mod 配置生成一次，验证 apply 写的是独立围度段
    void rng
    const m = await bodyShapeQuery.applyGeneratedCircumference('cg')
    expect(m).not.toBeNull()
    expect(m.胸围.当前).toBeCloseTo(m.胸围.基准, 6)
    expect(m.腰围.当前).toBeCloseTo(m.腰围.基准, 6)
    const ch = entitySystem.get('character', 'cg') as any
    expect(ch.body_shape['围度']['定型基准']['腰围']).toBeCloseTo(m.腰围.基准, 6)
    expect(ch.body_shape['胸围']).toBeUndefined()
    expect(ch.body_shape['臀围']).toBeUndefined()
  })

  it('围度：锚点 14 时下胸/罩杯/臀在 14 岁精确，胸围=下胸+罩杯', async () => {
    makeChar('c_anchor', {
      base: { 性别: 2, 年龄: 14 },
      body_shape: {
        定型年龄: 14,
        围度: { 定型基准: { 下胸围: 65, 罩杯差: 15, 腰围: 55, 臀围: 80, 大腿围: 44, 臀凸比: 2 } },
      },
    })
    const m = await bodyShapeQuery.getCircumferenceMetrics('c_anchor')
    expect(m.下胸围.当前).toBeCloseTo(65, 6)
    expect(m.罩杯差.当前).toBeCloseTo(15, 6)
    expect(m.臀围.当前).toBeCloseTo(80, 6)
    expect(m.胸围.当前).toBeCloseTo(80, 6)
  })

  it('setBust：写当前值后定型锚点不变', async () => {
    makeChar('c_bust', {
      base: { 性别: 2, 年龄: 12 },
      body_shape: {
        定型年龄: 12,
        围度: { 定型基准: { 下胸围: 60, 罩杯差: 8, 腰围: 52, 臀围: 70, 大腿围: 38, 臀凸比: 2 } },
      },
    })
    expect(await bodyShapeQuery.setBust('c_bust', 75)).toBeCloseTo(75, 6)
    expect(await bodyShapeQuery.getAnchorAge('c_bust')).toBe(12)
  })

  it('条件路径：围度.{字段} / .基准 / .阶段 / .是否成年 / 臀凸比；男 → undefined', async () => {
    withBase('cd', 7)
    const ctx = {
      player: null, location: null,
      time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
      selectedCharacterId: 'cd', getEntity: () => null,
    } as any
    expect(conditionEngine.evaluate('body_shape.selected.围度.腰围 >= 50', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.围度.腰围.基准 == 66', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.围度.胸围 >= 55', ctx)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.selected.围度.腰围.阶段 == '儿童'", ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.围度.腰围.是否成年 == false', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.围度.臀凸比 >= 1.8', ctx)).toBe(true)
    makeChar('cm', { base: { 性别: 1 } })
    const ctxm = { ...ctx, selectedCharacterId: 'cm' }
    expect(conditionEngine.evaluate('body_shape.selected.围度.腰围 >= 50', ctxm)).toBe(false)
  })
})
