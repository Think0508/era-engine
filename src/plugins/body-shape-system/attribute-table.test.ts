// 注释：角色属性字段表完整性验收——写实/ACG × 女/男 生成后可填满需求字段表。
// 女：身高/体重/体脂率/肩宽/下胸围/罩杯差/腰围/臀围/臀凸比/大腿围/腿长/阴道静息深度/中段腔径/kD/kOuter/kInner/胸型/八字奶/阴唇形状。
// 男：身高/体重/肩宽/常态勃起长度/常态勃起直径/最大硬度/kL/kC/持久度/恢复力。
// 说明：男性在 ACG 模式下没有独立 ACG 男性分布；男性字段仍由写实男性 runtime 生成/读取（见测试末尾）。
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './index'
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
  entitySystem.register('character', id, { id, name: id, base: { 性别: 2, 年龄: 16 }, talents: {}, ...over })
}

const call = async (method: string, ...args: any[]): Promise<any> => (bodyShapeQuery as any)[method](...args)

function isNum(v: any): boolean { return typeof v === 'number' && Number.isFinite(v) }
const UNDER = '下胸围'
const WAIST = '腰围'
const HIP = '臀围'
const THIGH = '大腿围'
const CIRC_FIELDS = [UNDER, WAIST, HIP, THIGH] as const

describe('角色属性字段表：生成/派生完整性', () => {
  beforeAll(async () => { await ensureBoot() })
  beforeEach(() => { entitySystem.clear() })

  it('女 · 写实：逐特征生成后可填满全部需求字段', async () => {
    makeChar('f-real', { base: { 性别: 2, 年龄: 16 } })
    expect(await call('applyGeneratedHeight', 'f-real', { age: 16 })).not.toBeNull()
    expect(await call('applyGeneratedWeight', 'f-real', { age: 16 })).not.toBeNull()
    expect(await call('applyGeneratedBodyFat', 'f-real', { age: 16 })).not.toBeNull()
    expect(await call('applyGeneratedShoulder', 'f-real', { age: 16 })).not.toBeNull()
    expect(await call('applyGeneratedCircumference', 'f-real', { age: 16 })).not.toBeNull()
    expect(await call('applyGeneratedLegLength', 'f-real', { age: 16 })).not.toBeNull()
    expect(await call('applyGeneratedVagina', 'f-real', { age: 16 })).not.toBeNull()

    const H = await call('getHeight', 'f-real')
    const W = await call('getWeight', 'f-real')
    const B = await call('getBodyFat', 'f-real')
    const S = await call('getShoulder', 'f-real')
    const C = await call('getCircumferenceMetrics', 'f-real')
    const L = await call('getLegLength', 'f-real')
    const V = await call('getVaginaMetrics', 'f-real')
    expect(isNum(H) && H > 0).toBe(true)
    expect(isNum(W) && W > 0).toBe(true)
    expect(isNum(B) && B > 0).toBe(true)
    expect(isNum(S) && S > 0).toBe(true)
    for (const k of CIRC_FIELDS) expect(isNum(C[k].当前) && C[k].当前 > 0).toBe(true)
    expect(isNum(C.罩杯差.当前) && C.罩杯差.当前 >= 0).toBe(true)
    expect(isNum(C.臀凸比) && C.臀凸比 > 0).toBe(true)
    expect(isNum(L) && L > 0).toBe(true)
    expect(isNum(V.当前静息深度) && V.当前静息深度 > 0).toBe(true)
    expect(isNum(V.当前静息腔径) && V.当前静息腔径 > 0).toBe(true)
    expect(isNum(V.深度膨胀系数) && V.深度膨胀系数 >= 1).toBe(true)
    expect(isNum(V.内段膨胀系数) && V.内段膨胀系数 >= 1).toBe(true)
    expect(isNum(V.外段收缩系数) && V.外段收缩系数 > 0 && V.外段收缩系数 <= 1).toBe(true)
    const SH = await call('getShapeMetrics', 'f-real')
    expect(typeof SH.胸型).toBe('string')
    expect(typeof SH.八字奶).toBe('boolean')
    expect(typeof SH.阴唇形状).toBe('string')
  })

  it('女 · ACG：generateAcgInitials（含阴道）后可填满全部需求字段', async () => {
    makeChar('f-acg', { base: { 性别: 2, 年龄: 16 } })
    const g = await call('generateAcgInitials', 'f-acg')
    expect(g).not.toBeNull()
    const H = await call('getHeight', 'f-acg')
    const W = await call('getWeight', 'f-acg')
    const B = await call('getBodyFat', 'f-acg')
    const S = await call('getShoulder', 'f-acg')
    const C = await call('getCircumferenceMetrics', 'f-acg')
    const L = await call('getLegLength', 'f-acg')
    const V = await call('getVaginaMetrics', 'f-acg')
    expect(isNum(H) && H > 0).toBe(true)
    expect(isNum(W) && W > 0).toBe(true)
    expect(isNum(B) && B > 0).toBe(true)
    expect(isNum(S) && S > 0).toBe(true)
    for (const k of CIRC_FIELDS) expect(isNum(C[k].当前) && C[k].当前 > 0).toBe(true)
    expect(isNum(C.罩杯差.当前) && C.罩杯差.当前 >= 0).toBe(true)
    expect(isNum(C.臀凸比) && C.臀凸比 > 0).toBe(true)
    expect(isNum(L) && L > 0).toBe(true)
    expect(isNum(V.当前静息深度) && V.当前静息深度 > 0).toBe(true)
    expect(isNum(V.当前静息腔径) && V.当前静息腔径 > 0).toBe(true)
    expect(isNum(V.深度膨胀系数) && V.深度膨胀系数 >= 1).toBe(true)
    expect(isNum(V.内段膨胀系数) && V.内段膨胀系数 >= 1).toBe(true)
    expect(isNum(V.外段收缩系数) && V.外段收缩系数 > 0 && V.外段收缩系数 <= 1).toBe(true)
    const SH = await call('getShapeMetrics', 'f-acg')
    expect(typeof SH.胸型).toBe('string')
    expect(typeof SH.八字奶).toBe('boolean')
    expect(typeof SH.阴唇形状).toBe('string')
  })

  it('男 · 写实：generateMaleInitials + applyGeneratedPenis 后可填满全部需求字段', async () => {
    makeChar('m-real', { base: { 性别: 1, 年龄: 18 } })
    expect(await call('generateMaleInitials', 'm-real', { age: 18 })).not.toBeNull()
    expect(await call('applyGeneratedPenis', 'm-real', { age: 18 })).not.toBeNull()
    const H = await call('getHeight', 'm-real')
    const W = await call('getWeight', 'm-real')
    const S = await call('getShoulder', 'm-real')
    const P = await call('getPenisMetrics', 'm-real')
    expect(isNum(H) && H > 0).toBe(true)
    expect(isNum(W) && W > 0).toBe(true)
    expect(isNum(S) && S > 0).toBe(true)
    expect(isNum(P.常态勃起长度) && P.常态勃起长度 > 0).toBe(true)
    expect(isNum(P.常态勃起直径) && P.常态勃起直径 > 0).toBe(true)
    expect(isNum(P.最大硬度) && P.最大硬度 > 0).toBe(true)
    expect(isNum(P.长度膨胀系数) && P.长度膨胀系数 >= 1).toBe(true)
    expect(isNum(P.围度膨胀系数) && P.围度膨胀系数 >= 1).toBe(true)
    expect(isNum(P.持久度) && P.持久度 >= 0 && P.持久度 <= 100).toBe(true)
    expect(isNum(P.恢复力) && P.恢复力 >= 0 && P.恢复力 <= 100).toBe(true)
  })

  it('男 · ACG 模式：没有独立 ACG 男性分布；男性字段仍由写实男 runtime 填满', async () => {
    makeChar('m-acg', { base: { 性别: 1, 年龄: 18 }, body_shape: { 模式: 'ACG' } })
    expect(await call('generateAcgInitials', 'm-acg')).toBeNull()
    expect(await call('getShapeMode', 'm-acg')).toBe('ACG')
    // 模式对男性不生效：heightFor/weightFor/shoulderFor 先按男性 runtime 分派
    expect(await call('generateMaleInitials', 'm-acg', { age: 18 })).not.toBeNull()
    expect(await call('applyGeneratedPenis', 'm-acg', { age: 18 })).not.toBeNull()
    expect(isNum(await call('getHeight', 'm-acg'))).toBe(true)
    expect(isNum(await call('getWeight', 'm-acg'))).toBe(true)
    expect(isNum(await call('getShoulder', 'm-acg'))).toBe(true)
    const P = await call('getPenisMetrics', 'm-acg')
    expect(isNum(P.常态勃起长度) && P.常态勃起长度 > 0).toBe(true)
    expect(isNum(P.常态勃起直径) && P.常态勃起直径 > 0).toBe(true)
    expect(isNum(P.最大硬度) && P.最大硬度 > 0).toBe(true)
    expect(isNum(P.长度膨胀系数) && P.长度膨胀系数 >= 1).toBe(true)
    expect(isNum(P.围度膨胀系数) && P.围度膨胀系数 >= 1).toBe(true)
    expect(isNum(P.持久度) && P.持久度 >= 0 && P.持久度 <= 100).toBe(true)
    expect(isNum(P.恢复力) && P.恢复力 >= 0 && P.恢复力 <= 100).toBe(true)
  })
})

