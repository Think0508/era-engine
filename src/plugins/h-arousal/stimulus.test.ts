import { describe, it, expect, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { putDefinition } from '../../core/definition-registry'
import { ATTR } from '../../core/entity-utils'
import { configureAttributeEval, registerRuntimeMod, __resetAttributeEval } from '../../core/attribute-eval'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { addStimulus, computeArousalPoints, computeEjaculationPoints, registerLustStimulusHook, registerStimulusEffects } from './stimulus'
import { clearStateWriteHooks, notifyStateWrite } from '../h-core/settle/state-settle'

function registerChar(id: string, base: Record<string, any>) {
  const c = { id, name: id, base: { 性别: 1, 兴奋度: 0, 射精欲: 0, ...base } }
  entitySystem.register('character', id, c)
  return c
}

beforeEach(() => {
  entitySystem.clear()
  __resetAttributeEval()
  putDefinition('stimulus', {
    general_lust: { kind: 'event', arousal: { curve: 'saturate', half: 100, cap: 10 }, ejaculation: { weight: 0.5, cap: 80 } },
    drug: { kind: 'event', arousal: { curve: 'linear', scale: 0.1, cap: 20 } },
    baseline: { kind: 'modifier' },
  })
  putDefinition('arousal_parameters', { arousal_max: 100 })
})

describe('刺激换算', () => {
  it('saturate：cap×(1−e^(−x/half))，大刺激封顶', () => {
    expect(computeArousalPoints({ kind: 'event', arousal: { curve: 'saturate', half: 100, cap: 10 } }, 100)).toBeCloseTo(6.32, 1)
    expect(computeArousalPoints({ kind: 'event', arousal: { curve: 'saturate', half: 100, cap: 10 } }, 100000)).toBeCloseTo(10, 5)
  })
  it('linear：scale×x 受 cap', () => {
    expect(computeArousalPoints({ kind: 'event', arousal: { curve: 'linear', scale: 0.1, cap: 20 } }, 50)).toBe(5)
    expect(computeArousalPoints({ kind: 'event', arousal: { curve: 'linear', scale: 0.1, cap: 20 } }, 1000)).toBe(20)
  })
  it('射精通道独立：intensity×weight 受 cap', () => {
    expect(computeEjaculationPoints({ kind: 'event', ejaculation: { weight: 0.5, cap: 80 } }, 100)).toBe(50)
    expect(computeEjaculationPoints({ kind: 'event', ejaculation: { weight: 0.5, cap: 80 } }, 1000)).toBe(80)
  })
  it('addStimulus 写兴奋度并受上限钳制', () => {
    const c = registerChar('st1', { 兴奋度: 95 })
    addStimulus('st1', { source: 'general_lust', intensity: 100 })
    expect(c.base['兴奋度']).toBe(100)
  })
  it('addStimulus 同时累积射精欲（男性）', () => {
    const c = registerChar('st2', {})
    addStimulus('st2', { source: 'general_lust', intensity: 100 })
    expect(c.base['射精欲']).toBe(50)
  })
  it('女性只累积兴奋度，不累积射精欲；性别缺省(0)按男兜底', () => {
    const c = registerChar('st3', { 性别: 2 })
    addStimulus('st3', { source: 'general_lust', intensity: 100 })
    expect(c.base['兴奋度']).toBeGreaterThan(0)
    expect(c.base['射精欲']).toBe(0)
    const u = registerChar('st12', { 性别: 0 })
    addStimulus('st12', { source: 'general_lust', intensity: 100 })
    expect(u.base['射精欲']).toBeGreaterThan(0)
  })
  it('modifier 来源不产生刺激', () => {
    const c = registerChar('st4', {})
    addStimulus('st4', { source: 'baseline', intensity: 100 })
    expect(c.base['兴奋度']).toBe(0)
  })
  it('未知来源 → warning，不崩', () => {
    const c = registerChar('st5', {})
    addStimulus('st5', { source: 'nope', intensity: 10 })
    expect(c.base['兴奋度']).toBe(0)
  })
  it('兴奋度上的运行时修正不被烘焙进基础值（applyAttrDelta 锁基础值域）', () => {
    configureAttributeEval({ definitions: { [ATTR.AROUSAL_STATE]: {} } })
    const c = registerChar('st6', {})
    registerRuntimeMod(c, { id: 'status:test', attr: ATTR.AROUSAL_STATE, flat: 30 }, 30)
    addStimulus('st6', { source: 'general_lust', intensity: 100 })
    // saturate 100 → 10×(1−e^−1) ≈ 6.321；base 只加换算点，不含 +30 修正
    expect(c.base['兴奋度']).toBeCloseTo(6.321, 3)
  })
  it('非有限强度（NaN）什么都不写', () => {
    const c = registerChar('st7', {})
    addStimulus('st7', { source: 'general_lust', intensity: NaN })
    expect(c.base['兴奋度']).toBe(0)
    expect(c.base['射精欲']).toBe(0)
  })
  it('负 scale 不倒扣兴奋度', () => {
    expect(computeArousalPoints({ kind: 'event', arousal: { curve: 'linear', scale: -0.1, cap: 20 } }, 50)).toBe(0)
  })
  it('tags.part = 阴茎(3) 时射精权重取 1.0（普通部位沿用表值）', () => {
    const plain = registerChar('st9', {})
    addStimulus('st9', { source: 'general_lust', intensity: 100 })
    expect(plain.base['射精欲']).toBe(50)
    const penile = registerChar('st10', {})
    addStimulus('st10', { source: 'general_lust', intensity: 100, tags: { part: '3' } })
    expect(penile.base['射精欲']).toBe(80)  // 100×1.0 受 cap 80
  })
  it('add_stimulus effect 把 params 投递给目标', () => {
    registerStimulusEffects()
    const c = registerChar('st11', {})
    effectTypeRegistry.getHandler('add_stimulus')!({ source: 'general_lust', intensity: 100 }, { _targetIds: ['st11'] })
    expect(c.base['兴奋度']).toBeGreaterThan(0)
  })
})

describe('状态写入 hook', () => {
  it('欲情写入经 hook 驱动兴奋度（source general_lust）', () => {
    const c = registerChar('hook1', { 欲情: 0, 兴奋度: 0 })
    registerLustStimulusHook()
    notifyStateWrite(c, '欲情', 30)
    expect(c.base['兴奋度']).toBeGreaterThan(0)
    clearStateWriteHooks()
  })
})
