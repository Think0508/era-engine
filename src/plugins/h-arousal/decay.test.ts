import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { apiSystem } from '../../core/api'
import { putDefinition } from '../../core/definition-registry'
import { registerBodySettleFreezeRule, clearBodySettleFreezeRules } from '../../core/realtime-settle'
import { decayAll } from './decay'
import { onEnable } from './index'

function registerChar(id: string, base: Record<string, any>) {
  const c = { id, name: id, base: { 兴奋度: 0, 射精欲: 0, ...base } }
  entitySystem.register('character', id, c)
  return c
}

beforeEach(() => {
  entitySystem.clear()
  putDefinition('arousal_parameters', { decay_half_life_minutes: 120, ejaculation_decay_per_minute: 10 })
})
afterEach(() => clearBodySettleFreezeRules())

describe('时间衰减', () => {
  it('兴奋度指数衰减：半衰期 120 分钟', () => {
    const c = registerChar('d1', { 兴奋度: 80 })
    decayAll(120)
    expect(c.base['兴奋度']).toBeCloseTo(40, 5)
  })
  it('射精欲线性衰减到 0 为止，全员生效', () => {
    const a = registerChar('d2', { 射精欲: 100 })
    const b = registerChar('d3', { 射精欲: 25 })
    decayAll(10)
    expect(a.base['射精欲']).toBe(0)
    expect(b.base['射精欲']).toBe(0)
  })
  it('时停冻结的实体不衰减', () => {
    registerBodySettleFreezeRule(e => e.id === 'frozen')
    const c = registerChar('frozen', { 兴奋度: 80, 射精欲: 100 })
    decayAll(60)
    expect(c.base['兴奋度']).toBe(80)
    expect(c.base['射精欲']).toBe(100)
  })
  it('H 中的角色同样衰减（H 内外一致，原 H 中抑制规则已删）', () => {
    const c = registerChar('in_h', { 射精欲: 100 }) as any
    c.h_state = { is_h: true }
    decayAll(10)
    expect(c.base['射精欲']).toBe(0)
  })
  it('非正分钟数不做任何事', () => {
    const c = registerChar('d5', { 兴奋度: 80 })
    decayAll(0)
    expect(c.base['兴奋度']).toBe(80)
  })
  it('onEnable 幂等：两次 enable 后 time_advanced 只衰减一次', async () => {
    const ctx = { api: apiSystem, events: eventBus } as any
    onEnable(ctx)
    onEnable(ctx)  // 第二次应为 no-op（不重复注册监听）
    const c = registerChar('d6', { 兴奋度: 80 })
    await eventBus.emit('game:time_advanced', { minutes: 120 })
    expect(c.base['兴奋度']).toBeCloseTo(40, 5)
  })
})
