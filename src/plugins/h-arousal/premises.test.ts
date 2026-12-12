import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { putDefinition } from '../../core/definition-registry'
import { apiSystem } from '../../core/api'
import { gameContext } from '../../core/game-context'
import { conditionEngine } from '../../core/condition-engine'
import { registerPremises } from './premises'

let metrics: Record<string, any> = {}
function registerChar(id: string, base: Record<string, any>) {
  const c = { id, name: id, base: { 兴奋度: 0, ...base }, action_info: {} }
  entitySystem.register('character', id, c)
  return c
}
function setupPenis(c: any, m: any) { metrics[c.id] = { 最大硬度: 900, 恢复力: 50, 持久度: 50, ...m } }
function evalP(name: string, id: string): boolean {
  return conditionEngine.getPremiseValue(name, { ...gameContext.getContext(), sourceId: id } as any) as boolean
}

beforeAll(() => {
  if (!apiSystem.has('body-shape', 'resolvePenis')) {
    // body-shape 公共 API 是异步签名（ApiMethod 返回 Promise）；运行时 callSync 只接受同步实现，
    // 测试桩按同步实现注册，返回类型标 any 以满足注册类型（与 erection.test.ts 同）。
    apiSystem.register('body-shape', {
      resolvePenis: (id: string, s?: number): any => {
        const m = metrics[id]
        return m ? { ...m, 当前硬度: (m.最大硬度 ?? 0) * Math.min(100, s ?? 0) / 100 } : null
      },
    })
  }
  registerPremises()
})
beforeEach(() => {
  entitySystem.clear()
  metrics = {}
  putDefinition('arousal_parameters', { arousal_max: 100, hungry_for_h_threshold: 50 })
})

describe('h-arousal 前提', () => {
  it('HUNGRY_FOR_H：兴奋度 ≥ 阈值', () => {
    const c = registerChar('p1', { 兴奋度: 50 })
    expect(evalP('HUNGRY_FOR_H', 'p1')).toBe(true)
    c.base['兴奋度'] = 49
    expect(evalP('HUNGRY_FOR_H', 'p1')).toBe(false)
  })
  it('插入三档前提：按 sourceId 的硬度', () => {
    const c = registerChar('p2', { 兴奋度: 100 })
    setupPenis(c, { 最大硬度: 900 })
    expect(evalP('PENIS_INSERTABLE_NORMAL', 'p2')).toBe(true)
    c.base['兴奋度'] = 50   // 450 gf
    expect(evalP('PENIS_INSERTABLE_ASSISTED', 'p2')).toBe(true)
    c.base['兴奋度'] = 30   // 270 gf
    expect(evalP('PENIS_NOT_INSERTABLE', 'p2')).toBe(true)
  })
  it('无 sourceId → 回退玩家', () => {
    const p = registerChar('player', { 兴奋度: 60 })
    setupPenis(p, {})
    gameContext.setPlayer('player')
    expect(conditionEngine.getPremiseValue('HUNGRY_FOR_H', gameContext.getContext())).toBe(true)
  })
})
