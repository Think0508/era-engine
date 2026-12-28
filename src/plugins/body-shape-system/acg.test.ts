// 注释：ACG 幻想女角色模型测试——联合生成/成长投影/人设权重/30% 修饰/区间判定。
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { getDefinition } from '../../core/definition-registry'
import { conditionEngine } from '../../core/condition-engine'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './index'
import * as acgModel from './acg'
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


const def = () => (getDefinition('body_shape') as any).acg
const BIAN_XIAO = '偏小'
const BIAO_ZHUN = '标准'
const GU_YOU = '固有随机'
const YUN_DONG = '运动健康'
const names = () => Object.keys(def().archetypes)

// 注释：固定种子的线性同余随机流——统计断言必须可复现；同一条流贯穿一个测试组。
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function ctx(id: string): any {
  return { player: null, location: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 }, selectedCharacterId: id, getEntity: () => null }
}
const evalCond = (expr: string, id: string): boolean => conditionEngine.evaluate(expr, ctx(id))

describe('body-shape-system ACG 幻想女角色', () => {
  beforeAll(async () => {
    await ensureBoot()
  })

  beforeEach(() => {
    entitySystem.clear()
  })

  it('联合生成：canonical 基准 + 模式/偏移 + 恰一次事件；不写旧胸/臀字段', async () => {
    makeChar('acg1', { base: { 性别: 2, 年龄: 14 } })
    let fired = 0
    const h = () => { fired++ }
    eventBus.on('character:changed', h)
    let g: any
    try {
      g = await bodyShapeQuery.generateAcgInitials('acg1')
    } finally {
      eventBus.off('character:changed', h)
    }
    expect(g).not.toBeNull()
    expect(g.模式).toBe('ACG')
    expect(g.人设).toBeNull()
    expect(g.修饰).toEqual([])
    expect(fired).toBe(1)
    const ch = entitySystem.get('character', 'acg1') as any
    expect(ch.body_shape.模式).toBe('ACG')
    expect(ch.body_shape.定型基准身高).toBeGreaterThan(0)
    expect(ch.body_shape['围度']['定型基准']['下胸围']).toBeGreaterThan(0)
    expect(ch.body_shape.定型基准腿长).toBeGreaterThan(0)
    expect(ch.body_shape.阴道.定型基准静息深度).toBeGreaterThan(0)
    expect(ch.body_shape['胸围']).toBeUndefined()
    expect(ch.body_shape['臀围']).toBeUndefined()
    await bodyShapeQuery.setGrowthTiming('acg1', { 发育偏移: 0, 胸臀偏移: 0 })
    expect(await bodyShapeQuery.getHeight('acg1')).toBeCloseTo(g.定型基准身高 * 0.978, 4)
  })

  it('人设：默认关闭无偏置；显式 9 类可用（含固有随机）', async () => {
    makeChar('acg2', { base: { 性别: 2, 年龄: 17 } })
    const g = await bodyShapeQuery.generateAcgInitials('acg2')
    expect(g.人设).toBeNull()
    const s = await bodyShapeQuery.generateAcgInitials('acg2', { 人设: '标准均衡' })
    expect(s.人设).toBe('标准均衡')
    expect(Array.isArray(s.修饰)).toBe(true)
    const neutral = await bodyShapeQuery.generateAcgInitials('acg2', { 人设: '固有随机' })
    expect(neutral.人设).toBe('固有随机')
    expect(neutral.修饰).toEqual([])
    for (const name of names()) {
      const r = await bodyShapeQuery.generateAcgInitials('acg2', { 人设: name })
      expect(r?.人设).toBe(name)
    }
  })

  it('早熟：全身 +1.5 使 12 岁按 13.5；胸臀 +3 只影响胸/臀', async () => {
    makeChar('acg3', { base: { 性别: 2, 年龄: 12 } })
    // fixture：ACG 有意的 3% 零罩杯点质量会让 胸臀偏移 乘 0 后前后相等；
    // 重抽一个正罩杯基准（有界重试并断言），不弱化后续成长断言。
    let g: any = null
    for (let attempt = 0; attempt < 10; attempt++) {
      g = await bodyShapeQuery.generateAcgInitials('acg3', { 人设: '固有随机' })
      if (g && g.围度.罩杯差 > 0) break
    }
    expect(g).not.toBeNull()
    expect(g.围度.罩杯差).toBeGreaterThan(0)
    await bodyShapeQuery.setGrowthTiming('acg3', { 发育偏移: 0, 胸臀偏移: 0 })
    expect(await bodyShapeQuery.getHeight('acg3')).toBeCloseTo(g.定型基准身高 * 0.92, 3)
    await bodyShapeQuery.setGrowthTiming('acg3', { 发育偏移: 1.5 })
    expect(await bodyShapeQuery.getHeight('acg3')).toBeCloseTo(g.定型基准身高 * (0.955 + 0.023 * 0.5), 3)
    const before = await bodyShapeQuery.getCircumference('acg3', '胸围')
    await bodyShapeQuery.setGrowthTiming('acg3', { 胸臀偏移: 3 })
    const after = await bodyShapeQuery.getCircumference('acg3', '胸围')
    expect(after).toBeGreaterThan(before)
    expect((await bodyShapeQuery.getGrowthTiming('acg3')).胸臀偏移).toBe(3)
  })

  it('区间判定：视觉胸围默认、杯差独立；身高/臀围同法', async () => {
    makeChar('acg4', { base: { 性别: 2, 年龄: 16 } })
    await bodyShapeQuery.applyAcgDesign('acg4', {
      身高: 160, 胸围: 90, 腰围: 60, 臀围: 86, current: false,
    })
    expect(evalCond("body_shape.selected.体态模式 == 'ACG'", 'acg4')).toBe(true)
    expect(evalCond('body_shape.selected.围度.胸围 >= 85', 'acg4')).toBe(true)
    expect(evalCond('body_shape.selected.围度.罩杯差 >= 16', 'acg4')).toBe(true)
    expect(evalCond('body_shape.selected.身高 >= 155', 'acg4')).toBe(true)
    expect(evalCond('body_shape.selected.围度.臀围 >= 85', 'acg4')).toBe(true)
    makeChar('real1', { base: { 性别: 2, 年龄: 16 } })
    expect(evalCond("body_shape.selected.体态模式 == '写实'", 'real1')).toBe(true)
  })

  it('写实模式不受影响：同一角色模式切回写实 → 基准仍在', async () => {
    makeChar('acg5', { base: { 性别: 2 } })
    await bodyShapeQuery.generateAcgInitials('acg5')
    await bodyShapeQuery.setShapeMode('acg5', '写实')
    expect(await bodyShapeQuery.getShapeMode('acg5')).toBe('写实')
    expect(await bodyShapeQuery.getHeight('acg5')).toBeGreaterThan(100)
  })

  it('反推：美琴 14 岁当前 161/45/78-56-79 → 当前精确，基准约 164.6/49.5', async () => {
    makeChar('mikoto', { base: { 性别: 2, 年龄: 14 } })
    const r = await bodyShapeQuery.applyAcgDesign('mikoto', {
      身高: 161, 体重: 45, 胸围: 78, 腰围: 56, 臀围: 79,
    })
    expect(r).not.toBeNull()
    expect(r.定型年龄).toBe(14)
    expect(r.定型基准身高).toBeCloseTo(161, 6)
    expect(r.定型基准体重).toBeCloseTo(45, 6)
    expect(await bodyShapeQuery.getHeight('mikoto')).toBeCloseTo(161, 3)
    expect(await bodyShapeQuery.getCircumference('mikoto', '胸围')).toBeCloseTo(78, 3)
    expect(await bodyShapeQuery.getCircumference('mikoto', '腰围')).toBeCloseTo(56, 3)
    expect(await bodyShapeQuery.getCircumference('mikoto', '臀围')).toBeCloseTo(79, 3)
    expect(acgModel.bustFineClassOf(78)).toMatch(/贫乳|偏小/)
  })

  it('反推：雏田 12 岁 + 胸臀偏移 3 → 当前 148.3/38.2/91-59-86 精确', async () => {
    makeChar('hinata', { base: { 性别: 2, 年龄: 12 } })
    const r = await bodyShapeQuery.applyAcgDesign('hinata', {
      身高: 148.3, 体重: 38.2, 胸围: 91, 腰围: 59, 臀围: 86, 胸臀偏移: 3,
    })
    expect(r).not.toBeNull()
    expect(r.胸臀偏移).toBe(3)
    expect(r.定型年龄).toBe(12)
    expect(await bodyShapeQuery.getHeight('hinata')).toBeCloseTo(148.3, 3)
    expect(await bodyShapeQuery.getCircumference('hinata', '胸围')).toBeCloseTo(91, 3)
    expect(await bodyShapeQuery.getCircumference('hinata', '腰围')).toBeCloseTo(59, 3)
    expect(await bodyShapeQuery.getCircumference('hinata', '臀围')).toBeCloseTo(86, 3)
    expect(r.围度.罩杯差).toBeGreaterThan(10)
  })

  it('反推：伊莉雅 10 岁 133/29/61-47-62 当前精确', async () => {
    makeChar('illya', { base: { 性别: 2, 年龄: 10 } })
    const r = await bodyShapeQuery.applyAcgDesign('illya', {
      身高: 133, 体重: 29, 胸围: 61, 腰围: 47, 臀围: 62,
    })
    expect(r.定型年龄).toBe(10)
    const proj = bodyShapeQuery.getAdultProjection('illya')
    // 注：10 岁下胸围期望被 under_main_bounds 下限 60 夹住 → 快照罩杯差≈1；
    // 快照语义下投影 = 快照 × f(16)/f(10) ≈ 6.67（不可能 > 36，36 是旧「定型基准」语义下的数）。
    // 这里断言投影确实按成长因子放大、未被夹回快照值。
    expect(proj.cup.value).toBeGreaterThan(r.围度.罩杯差)
    expect(await bodyShapeQuery.getHeight('illya')).toBeCloseTo(133, 3)
    expect(await bodyShapeQuery.getCircumference('illya', '胸围')).toBeCloseTo(61, 3)
    expect(await bodyShapeQuery.getCircumference('illya', '腰围')).toBeCloseTo(47, 3)
    expect(await bodyShapeQuery.getCircumference('illya', '臀围')).toBeCloseTo(62, 3)
  })

  it('反推 current=false：16 岁英梨梨 158/45/79.9-56-86 即定型基准', async () => {
    makeChar('eriri', { base: { 性别: 2, 年龄: 16 } })
    const r = await bodyShapeQuery.applyAcgDesign('eriri', {
      身高: 158, 体重: 45, 胸围: 79.9, 腰围: 56, 臀围: 86, current: false,
    })
    expect(r.定型基准身高).toBe(158)
    expect(r.定型基准体重).toBe(45)
    expect(r.围度.下胸围 + r.围度.罩杯差).toBeCloseTo(79.9, 6)
    expect(r.围度.腰围).toBe(56)
    expect(r.围度.臀围).toBe(86)
    expect(r.定型年龄).toBeNull()
  })

  it('导入 14 岁数据后推进到 16：按相对因子成长，定型年龄不变', async () => {
    makeChar('grow14', { base: { 性别: 2, 年龄: 14 } })
    await bodyShapeQuery.applyAcgDesign('grow14', { 身高: 155, 体重: 42, 胸围: 80, 腰围: 55, 臀围: 80 })
    const at14 = await bodyShapeQuery.getHeight('grow14')
    ;(entitySystem.get('character', 'grow14') as any).base['年龄'] = 16
    const at16 = await bodyShapeQuery.getHeight('grow14')

    expect(at14).toBeCloseTo(155, 3)
    expect(at16).toBeGreaterThan(at14)
    expect(bodyShapeQuery.getAnchorAge('grow14')).toBe(14)
    expect(bodyShapeQuery.getAdultProjection('grow14').height.value).toBeCloseTo(at16, 3)
  })

  it('细类边界', () => {
    expect(acgModel.heightFineClassOf(147.9)).toBe('萝莉')
    expect(acgModel.heightFineClassOf(148)).toBe('娇小')
    expect(acgModel.heightFineClassOf(155)).toBe('标准下')
    expect(acgModel.heightFineClassOf(159)).toBe('标准上')
    expect(acgModel.heightFineClassOf(163)).toBe('高挑')
    expect(acgModel.heightFineClassOf(172)).toBe('极高')
    expect(acgModel.bustFineClassOf(69.9)).toBe('绝壁')
    expect(acgModel.bustFineClassOf(70)).toBe('超贫乳')
    expect(acgModel.bustFineClassOf(78)).toBe('偏小')
    expect(acgModel.bustFineClassOf(87)).toBe('偏大')
    expect(acgModel.bustFineClassOf(96)).toBe('爆乳')
    expect(acgModel.cupFineClassOf(0)).toBe('绝壁')
    expect(acgModel.cupFineClassOf(4)).toBe('贫乳')
    expect(acgModel.cupFineClassOf(12)).toBe('标准')
    expect(acgModel.cupFineClassOf(20)).toBe('巨乳')
    expect(acgModel.cupFineClassOf(36)).toBe('超爆乳')
    expect(acgModel.hipFineClassOf(75.9)).toBe('稚臀')
    expect(acgModel.hipFineClassOf(76)).toBe('小臀')
    expect(acgModel.hipFineClassOf(87.4)).toBe('结实的肉臀')
    expect(acgModel.hipFineClassOf(87.5)).toBe('柔软的肉臀')
    expect(acgModel.hipFineClassOf(108)).toBe('沉甸甸的夸张巨臀')
  })

  it('连续基线 5000：均值/罩杯细类/尾部在容差内', () => {
    // 模型性质（ADR-0029 §3）：固定随机流下，连续分布的中心值/尾部比例落在文档实测容差内。
    const rng = lcg(12345)
    const n = 5000
    const acc = { h: 0, w: 0, b: 0, under: 0, cup: 0, bust: 0, waist: 0, hip: 0, thigh: 0, proj: 0 }
    let zero = 0, hipHigh = 0, projHigh = 0
    const bustCounts: Record<string, number> = {}
    const cupCounts: Record<string, number> = {}
    for (let i = 0; i < n; i++) {
      const g = acgModel.generateAcgInitials(def(), { rng })!
      const bust = g.围度.下胸围 + g.围度.罩杯差
      acc.h += g.定型基准身高; acc.w += g.定型基准体重; acc.b += g.定型基准体脂率
      acc.under += g.围度.下胸围; acc.cup += g.围度.罩杯差; acc.bust += bust
      acc.waist += g.围度.腰围; acc.hip += g.围度.臀围; acc.thigh += g.围度.大腿围; acc.proj += g.围度.臀凸比
      if (g.围度.罩杯差 <= 0.001) zero++
      const bc = acgModel.bustFineClassOf(bust)
      const cc = acgModel.cupFineClassOf(g.围度.罩杯差)
      bustCounts[bc] = (bustCounts[bc] ?? 0) + 1
      cupCounts[cc] = (cupCounts[cc] ?? 0) + 1
      if (g.围度.臀围 >= 96) hipHigh++
      if (g.围度.臀凸比 >= 3.0) projHigh++
    }
    const m = (k: keyof typeof acc) => acc[k] / n
    // 均值锚点：身高中心 156.5、体重≈43、体脂≈20.2、下胸≈70.2、罩杯差≈11.6、
    // 胸围≈81.9、腰≈56.9、臀≈82.6、大腿≈46.3、臀凸≈2.13（ADR-0029 §3 实测）。
    expect(m('h')).toBeGreaterThan(155.5); expect(m('h')).toBeLessThan(157.5)
    expect(m('w')).toBeGreaterThan(41.5); expect(m('w')).toBeLessThan(44.5)
    expect(m('b')).toBeGreaterThan(19); expect(m('b')).toBeLessThan(21)
    expect(m('under')).toBeGreaterThan(70); expect(m('under')).toBeLessThan(72)
    expect(m('cup')).toBeGreaterThan(11); expect(m('cup')).toBeLessThan(12.5)
    expect(m('bust')).toBeGreaterThan(81); expect(m('bust')).toBeLessThan(84)
    expect(m('waist')).toBeGreaterThan(56); expect(m('waist')).toBeLessThan(58)
    expect(m('hip')).toBeGreaterThan(81); expect(m('hip')).toBeLessThan(83.5)
    expect(m('thigh')).toBeGreaterThan(45); expect(m('thigh')).toBeLessThan(47)
    expect(m('proj')).toBeGreaterThan(2.0); expect(m('proj')).toBeLessThan(2.2)
    // 尾部/点质量比例：零罩杯≈3%、臀围≥96（高尾）≈5%、臀凸≥3.0（高尾）≈8–10%。
    expect(zero / n).toBeGreaterThan(0.02); expect(zero / n).toBeLessThan(0.04)
    expect(hipHigh / n).toBeGreaterThan(0.04); expect(hipHigh / n).toBeLessThan(0.09)
    expect(projHigh / n).toBeGreaterThan(0.08); expect(projHigh / n).toBeLessThan(0.12)
    // 分类完备：每个样本恰好落进一个胸围细类、一个罩杯细类。
    expect(Object.values(bustCounts).reduce((a, b) => a + b, 0)).toBe(n)
    expect(Object.values(cupCounts).reduce((a, b) => a + b, 0)).toBe(n)
    // 分布形状：中间区间仍占多数（“中间最大、两端厚尾”，不是强双峰）。
    expect(bustCounts[BIAN_XIAO] + bustCounts[BIAO_ZHUN]).toBeGreaterThan(n * 0.3)
    expect(cupCounts[BIAN_XIAO] + cupCounts[BIAO_ZHUN]).toBeGreaterThan(n * 0.4)
  })

  it('9 类权重：固有随机≈30%，8 类各≈8.75%', () => {
    // 模型性质（ADR-0030 §3）：人设权重 0.30 + 8×0.0875；固定流下固有随机落在 30%±4%。
    const rng = lcg(23456)
    const raw = def()
    const d = { ...raw, archetypes_enabled: true }
    const ns = names()
    const counts: Record<string, number> = {}
    const n = 3000
    for (let i = 0; i < n; i++) {
      const g = acgModel.generateAcgInitials(d, { rng })!
      counts[g.人设 ?? '?'] = (counts[g.人设 ?? '?'] ?? 0) + 1
    }
    expect(counts[GU_YOU] ?? 0).toBeGreaterThan(n * 0.26) // 固有随机不低于 26%
    expect(counts[GU_YOU] ?? 0).toBeLessThan(n * 0.34) // 且不高于 34%
    for (const name of ns.slice(1)) {
      expect(counts[name] ?? 0).toBeGreaterThan(n * 0.05) // 其余 8 类各占约 8.75%
    }
  })

  it('8 类强制：对应细类比例显著高于基线', () => {
    // 模型性质（ADR-0030 §2–3）：显式人设只提高对应区间的抽样权重，
    // 因此同一随机流下该类比例应显著高于无偏基线（固有随机）。
    const rng = lcg(34567)
    const d = def()
    const forced = (name: string, n = 2000) => Array.from({ length: n }, () => acgModel.generateAcgInitials(d, { 人设: name, rng })!)
    const pc = (arr: any[], fn: (g: any) => boolean) => arr.filter(fn).length / arr.length
    const base = forced('固有随机')
    const baseBfpSlender = pc(base, g => g.定型基准体脂率 < 18.5)
    const baseProjHigh = pc(base, g => g.围度.臀凸比 >= 2.3)
    const baseThighFlesh = pc(base, g => g.围度.大腿围 / g.定型基准身高 > 0.315)
    const baseBustBig = pc(base, g => g.围度.下胸围 + g.围度.罩杯差 >= 87)
    const basePetite = pc(base, g => g.定型基准身高 < 155)

    const standard = forced('标准均衡')
    // 标准均衡先验把视觉胸围压在“标准”细类（82–87）附近。
    expect(pc(standard, g => acgModel.bustFineClassOf(g.围度.下胸围 + g.围度.罩杯差) === '标准')).toBeGreaterThan(0.25)

    const curvy = forced('凹凸有致')
    // 凹凸有致同时抬升大胸围与大臀凸比例。
    expect(pc(curvy, g => g.围度.下胸围 + g.围度.罩杯差 >= 87)).toBeGreaterThan(baseBustBig + 0.1)
    expect(pc(curvy, g => g.围度.臀凸比 >= 2.3)).toBeGreaterThan(baseProjHigh + 0.1)

    const flat = forced('纤细贫乳')
    // 纤细贫乳抬升低体脂、小胸围与大臀凸（臀凸是独立轴，不被压平）。
    expect(pc(flat, g => g.定型基准体脂率 < 18.5)).toBeGreaterThan(baseBfpSlender + 0.1)
    expect(pc(flat, g => g.围度.下胸围 + g.围度.罩杯差 <= 82)).toBeGreaterThan(0.5)
    expect(pc(flat, g => g.围度.臀凸比 >= 2.3)).toBeGreaterThan(baseProjHigh + 0.1)

    const fleshy = forced('肉感巨乳')
    // 肉感巨乳抬升体脂与大胸围两个维度。
    expect(pc(fleshy, g => g.定型基准体脂率 >= 25.5)).toBeGreaterThan(0.2)
    expect(pc(fleshy, g => g.围度.下胸围 + g.围度.罩杯差 >= 87)).toBeGreaterThan(baseBustBig + 0.1)

    const petiteFlesh = forced('娇小肉感')
    // 娇小肉感显著提高矮身高比例。
    expect(pc(petiteFlesh, g => g.定型基准身高 < 155)).toBeGreaterThan(basePetite + 0.2)

    const loli = forced('贫乳萝莉')
    // 贫乳萝莉：矮身高、翘臀、细腿三项同时高于基线。
    expect(pc(loli, g => g.定型基准身高 < 155)).toBeGreaterThan(basePetite + 0.1)
    expect(pc(loli, g => g.围度.臀凸比 >= 2.3)).toBeGreaterThan(baseProjHigh + 0.1)
    expect(pc(loli, g => g.围度.大腿围 / g.定型基准身高 < 0.285)).toBeGreaterThan(0.4)

    const healthy = forced('健康少女')
    // 健康少女提高“肉腿”比例。
    expect(pc(healthy, g => g.围度.大腿围 / g.定型基准身高 > 0.315)).toBeGreaterThan(baseThighFlesh + 0.08)

    const sporty = forced('运动健康')
    // 运动健康同时提高肉腿与大胸围比例。
    expect(pc(sporty, g => g.围度.大腿围 / g.定型基准身高 > 0.315)).toBeGreaterThan(baseThighFlesh + 0.08)
    expect(pc(sporty, g => g.围度.下胸围 + g.围度.罩杯差 >= 87)).toBeGreaterThan(baseBustBig + 0.1)
  })

  it('标准均衡的 30% 修饰独立可叠加', () => {
    // 模型性质（ADR-0030 §3）：三个 optional 修饰各自 30% 独立触发，因此两两同时命中≈9%。
    const rng = lcg(45678)
    const d = def()
    const n = 2000
    let meat = 0, flat = 0, slender = 0, all = 0
    for (let i = 0; i < n; i++) {
      const g = acgModel.generateAcgInitials(d, { 人设: '标准均衡', rng })!
      const hasMeat = g.修饰.includes('肉腿')
      const hasFlat = g.修饰.includes('贫乳')
      const hasSlender = g.修饰.includes('纤细')
      if (hasMeat) meat++
      if (hasFlat) flat++
      if (hasSlender) slender++
      if (hasMeat && hasFlat && hasSlender) all++
    }
    expect(meat / n).toBeGreaterThan(0.26); expect(meat / n).toBeLessThan(0.34) // 肉腿≈30%
    expect(flat / n).toBeGreaterThan(0.26); expect(flat / n).toBeLessThan(0.34) // 贫乳≈30%
    expect(slender / n).toBeGreaterThan(0.26); expect(slender / n).toBeLessThan(0.34) // 纤细≈30%
    expect(all / n).toBeGreaterThan(0.015); expect(all / n).toBeLessThan(0.04) // 三者独立叠加≈2.7%
  })

  it('extraBias 与 archetypeWeights 扩展点', () => {
    // 模型性质（ADR-0030 §3）：extraBias 抬升指定区间权重但不产生人设/修饰；
    // archetypeWeights 只调整随机抽人设时的相对权重。
    const rng = lcg(56789)
    const d = def()
    const n = 600
    let flesh = 0
    for (let i = 0; i < n; i++) {
      const g = acgModel.generateAcgInitials(d, { extraBias: { thigh: { 肉腿: 4 }, bust: { 偏大: 3 } }, rng })!
      expect(g.人设).toBeNull()
      expect(g.修饰).toEqual([])
      if (g.围度.大腿围 / g.定型基准身高 > 0.315) flesh++
    }
    expect(flesh / n).toBeGreaterThan(0.4) // 肉腿权重 4 → 肉腿比例显著超过基线
    const d2 = { ...d, archetypes_enabled: true }
    const counts: Record<string, number> = {}
    for (let i = 0; i < 400; i++) {
      const g = acgModel.generateAcgInitials(d2, { archetypeWeights: { 固有随机: 0, 运动健康: 10 }, rng })!
      counts[g.人设 ?? '?'] = (counts[g.人设 ?? '?'] ?? 0) + 1
    }
    expect(counts[YUN_DONG] ?? 0).toBeGreaterThan(200) // 权重 10 且固有随机为 0 → 运动健康占多数
  })

  it('canonical 别名：setBust/setHip 写当前→反算基准；数值条件一致', async () => {
    makeChar('acg6', { base: { 性别: 2, 年龄: 16 } })
    // 固定下胸围/罩杯差：若随机下胸围 > 目标胸围，setBust 只能把罩杯差压到 0，回读不等于目标值。
    await bodyShapeQuery.setCircumferenceBase('acg6', { 下胸围: 70, 罩杯差: 8, 腰围: 56, 臀围: 84 })
    await bodyShapeQuery.setBust('acg6', 82)
    await bodyShapeQuery.setHip('acg6', 84)
    expect(await bodyShapeQuery.getBust('acg6')).toBeCloseTo(82, 6)
    expect(await bodyShapeQuery.getHip('acg6')).toBeCloseTo(84, 6)
    expect(await bodyShapeQuery.getCircumference('acg6', '胸围')).toBeCloseTo(82, 6)
    expect(await bodyShapeQuery.getCircumference('acg6', '臀围')).toBeCloseTo(84, 6)
    expect(evalCond('body_shape.selected.胸围 == 82', 'acg6')).toBe(true)
    expect(evalCond('body_shape.selected.围度.臀围 == 84', 'acg6')).toBe(true)
  })

  it('男性 generateAcgInitials → null；写实角色不写 ACG 字段', async () => {
    makeChar('m-acg', { base: { 性别: 1 } })
    expect(await bodyShapeQuery.generateAcgInitials('m-acg')).toBeNull()
    makeChar('real-acg', { base: { 性别: 2 } })
    expect(await bodyShapeQuery.getShapeMode('real-acg')).toBe('写实')
  })

  it('成长锚点：基准 156.5/43/10/71/82/46/74.3 在 1/6/7/10/12/14/16 的当前值', async () => {
    const cases: [number, number, number, number, number, number][] = [
      [1, 0.580, 0.30, 0.03, 0.66, 0.60],
      [6, 0.745, 0.48, 0.04, 0.77, 0.73],
      [7, 0.765, 0.52, 0.05, 0.79, 0.75],
      [10, 0.855, 0.65, 0.15, 0.85, 0.82],
      [12, 0.920, 0.76, 0.42, 0.89, 0.88],
      [14, 0.978, 0.91, 0.85, 0.95, 0.95],
      [16, 1.0, 1.0, 1.0, 1.0, 1.0],
    ]
    for (const [age, fh, fw, fc, fu, fhip] of cases) {
      makeChar(`g${age}`, {
        base: { 性别: 2, 年龄: age },
        body_shape: {
          模式: 'ACG',
          定型基准身高: 156.5, 定型基准体重: 43, 定型基准体脂率: 20, 定型基准肩宽: 34.2, 定型基准腿长: 74.3,
          围度: { 定型基准: { 下胸围: 71, 罩杯差: 10, 腰围: 56.5, 臀围: 82, 大腿围: 46, 臀凸比: 2 } },
        },
      })
      expect(await bodyShapeQuery.getHeight(`g${age}`)).toBeCloseTo(156.5 * fh, 4)
      expect(await bodyShapeQuery.getWeight(`g${age}`)).toBeCloseTo(43 * fw, 4)
      expect(await bodyShapeQuery.getCircumference(`g${age}`, '罩杯差')).toBeCloseTo(10 * fc, 4)
      expect(await bodyShapeQuery.getCircumference(`g${age}`, '下胸围')).toBeCloseTo(71 * fu, 4)
      expect(await bodyShapeQuery.getCircumference(`g${age}`, '臀围')).toBeCloseTo(82 * fhip, 4)
    }
    expect(await bodyShapeQuery.getHeightAdult('g14')).toBe(false)
    expect(await bodyShapeQuery.getHeightAdult('g16')).toBe(true)
  })
})




