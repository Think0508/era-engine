import { describe, it, expect, beforeEach, beforeAll } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { putDefinition } from '../../core/definition-registry'
import { apiSystem } from '../../core/api'
import { gameContext } from '../../core/game-context'
import { errorReporter } from '../../core/error-reporter'
import { getErection, getInsertionTier, getEjaculationLimit, startRefractory, isRefractory, flaccidFactor, tierOfHardness } from './erection'

let metrics: Record<string, any> = {}
function registerChar(id: string, base: Record<string, any>) {
  const c: any = { id, name: id, base: { 兴奋度: 0, ...base }, action_info: {} }
  entitySystem.register('character', id, c)
  return c
}
function setupPenis(c: any, m: any) { metrics[c.id] = { 最大硬度: 900, 恢复力: 50, 持久度: 50, ...m } }
function setNow(min: number) {
  gameContext.setTime({ year: 1, month: 1, day: 1 + Math.floor(min / 1440), hour: Math.floor((min % 1440) / 60), minute: min % 60 })
}
// body-shape 的公共 API 是异步签名（ApiMethod 返回 Promise）；运行时 callSync 只接受同步实现，
// 测试桩按同步实现注册，返回类型标 any 以满足注册类型。
const stubBodyShape = () => apiSystem.register('body-shape', {
  resolvePenis: (id: string, s?: number): any => {
    const m = metrics[id]
    return m ? { ...m, 当前硬度: (m.最大硬度 ?? 0) * Math.min(100, s ?? 0) / 100 } : null
  },
})

beforeAll(() => {
  if (!apiSystem.has('body-shape', 'resolvePenis')) stubBodyShape()
})
beforeEach(() => {
  entitySystem.clear()
  metrics = {}
  errorReporter.clear()
  putDefinition('arousal_parameters', {
    arousal_max: 100, refractory_base_minutes: 10, refractory_range_minutes: 50, refractory_flaccid_start: 0.1,
  })
  setNow(1000)
})

describe('勃起与插入档', () => {
  it('S=83、最大硬度900、无不应期 → 硬度 747 gf、normal 档', () => {
    const c = registerChar('e1', { 兴奋度: 83 })
    setupPenis(c, { 最大硬度: 900 })
    const r = getErection('e1')
    expect(r.hardnessGf).toBeCloseTo(747, 5)
    expect(r.insertionTier).toBe('normal')
  })
  it('三档边界：550→assisted、551→normal、399→none、400→assisted', () => {
    expect(tierOfHardness(550)).toBe('assisted')
    expect(tierOfHardness(551)).toBe('normal')
    expect(tierOfHardness(399)).toBe('none')
    expect(tierOfHardness(400)).toBe('assisted')
  })
  it('无 body-shape 数据（女性/未启用）→ 硬度 0、none', () => {
    registerChar('e0', { 兴奋度: 100 })
    const r = getErection('e0')
    expect(r.hardnessGf).toBe(0)
    expect(r.insertionTier).toBe('none')
  })
  it('body-shape 公共 API 完全缺失 → 硬度 0、none，不崩', () => {
    registerChar('e6', { 兴奋度: 100 })
    apiSystem.clear()
    try {
      const r = getErection('e6')
      expect(r.hardnessGf).toBe(0)
      expect(r.insertionTier).toBe('none')
    } finally {
      stubBodyShape()
    }
  })
  it('getInsertionTier 与 getErection 同源：S=60、最大硬度900 → 540 gf → assisted', () => {
    const c = registerChar('e5', { 兴奋度: 60 })
    setupPenis(c, {})
    expect(getErection('e5').hardnessGf).toBeCloseTo(540, 5)
    expect(getInsertionTier('e5')).toBe('assisted')
  })
  it('有效射精欲上限：持久度 100 → ×1.5；0 → ×0.5；无阴茎数据 → 不修正', () => {
    const c = registerChar('l1', { 射精欲上限: 1000 })
    setupPenis(c, { 持久度: 100 })
    expect(getEjaculationLimit('l1')).toBe(1500)
    metrics['l1'].持久度 = 0
    expect(getEjaculationLimit('l1')).toBe(500)
    registerChar('l2', { 射精欲上限: 1000 })
    expect(getEjaculationLimit('l2')).toBe(1000)
  })
})

describe('不应期', () => {
  it('疲软因子从 0.1 线性回升，恢复力越高时长越短', () => {
    const c = registerChar('e2', { 兴奋度: 50 })
    setupPenis(c, { 恢复力: 100 })
    startRefractory('e2')
    expect(c.action_info.refractory_until - c.action_info.refractory_start).toBe(10)
    expect(flaccidFactor('e2')).toBeCloseTo(0.1, 5)
    setNow(1005)
    expect(flaccidFactor('e2')).toBeCloseTo(0.55, 5)
    setNow(1010)
    expect(flaccidFactor('e2')).toBe(1)
  })
  it('恢复力 0 → 60 分钟；isRefractory 到期转 false', () => {
    const c = registerChar('e3', {})
    setupPenis(c, { 恢复力: 0 })
    startRefractory('e3')
    expect(c.action_info.refractory_until - c.action_info.refractory_start).toBe(60)
    expect(isRefractory('e3')).toBe(true)
    setNow(1061)
    expect(isRefractory('e3')).toBe(false)
  })
  it('不应期不改兴奋度', () => {
    const c = registerChar('e4', { 兴奋度: 50 })
    setupPenis(c, {})
    startRefractory('e4')
    expect(c.base['兴奋度']).toBe(50)
  })
})
