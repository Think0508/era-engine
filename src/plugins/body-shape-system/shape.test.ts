// 注释：女性形状分类（胸型/八字奶/阴唇形状）测试。
// 覆盖：默认 fallback、懒物化、性别闸、合法/非法 authored、随机生成权重、
//       局部生成不覆盖其他键、无年龄成长（0/5/18 同值）、写实/ACG 共用、条件路径、快照。

import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { conditionEngine } from '../../core/condition-engine'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './index'
import { bodyShapeQuery, getSnapshot } from './query'
import { sampleShape, BREAST_SHAPES, SHAPE_KEYS } from './shape'
import type { ShapeFallbackDef, ShapeGenerationDef } from './types'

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

const LABIA_SHAPES = ['蝴蝶型', '馒头型', '一线天', '鲍鱼型', '水滴型', '柳叶型', '船型'] as const

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

describe('女性形状分类 shape', () => {
  beforeAll(async () => { await ensureBoot() })
  beforeEach(() => { entitySystem.clear() })

  it('默认 fallback 并懒物化：圆润型 / 八字奶 false / 馒头型', async () => {
    makeChar('s1')
    const m = await bodyShapeQuery.getShapeMetrics('s1')
    expect(m).toEqual({ 胸型: '圆润型', 八字奶: false, 阴唇形状: '馒头型' })
    const ch = entitySystem.get('character', 's1') as any
    expect(ch.body_shape.形状).toEqual({ 胸型: '圆润型', 八字奶: false, 阴唇形状: '馒头型' })
  })

  it('性别闸：男/未写性别 → null 零写入；生成也返回 null', async () => {
    makeChar('sm', { base: { 性别: 1 } })
    expect(await bodyShapeQuery.getShapeMetrics('sm')).toBeNull()
    expect(await bodyShapeQuery.applyGeneratedShape('sm')).toBeNull()
    expect((entitySystem.get('character', 'sm') as any).body_shape?.['形状']).toBeUndefined()
    makeChar('sg', { base: {} })
    expect(await bodyShapeQuery.getShapeMetrics('sg')).toBeNull()
  })

  it('合法 authored 生效；非法值拒绝且不覆盖原值', async () => {
    makeChar('s2')
    const set = await bodyShapeQuery.setShapeBase('s2', { 胸型: '水滴型', 八字奶: true, 阴唇形状: '柳叶型' })
    expect(set).toEqual({ 胸型: '水滴型', 八字奶: true, 阴唇形状: '柳叶型' })
    expect(await bodyShapeQuery.setShapeBase('s2', { 胸型: '不存在的型' })).toBeNull()
    expect(await bodyShapeQuery.setShapeBase('s2', { 阴唇形状: '不存在的型' })).toBeNull()
    expect(await bodyShapeQuery.setShapeBase('s2', { 八字奶: 'yes' as any })).toBeNull()
    expect(await bodyShapeQuery.getShapeMetrics('s2')).toEqual({ 胸型: '水滴型', 八字奶: true, 阴唇形状: '柳叶型' })
    // payload 里的非法 authored 值读时回退 fallback
    ;(entitySystem.get('character', 's2') as any).body_shape.形状.胸型 = '乱写'
    expect((await bodyShapeQuery.getShapeMetrics('s2')).胸型).toBe('圆润型')
  })

  it('纯生成：胸型/阴唇形状落在权重表内，八字奶为布尔；权重可被注入 RNG 覆盖', () => {
    const FB: ShapeFallbackDef = { 胸型: '圆润型', 八字奶: false, 阴唇形状: '馒头型' }
    const GEN: ShapeGenerationDef = {
      breast: { outer_prob: 0.2, type_weights: { 水滴型: 0.4, 圆润型: 0.35, 竹笋型: 0.25 } },
      labia: { weights: Object.fromEntries(LABIA_SHAPES.map((k) => [k, 1 / LABIA_SHAPES.length])) },
    }
    const rng = lcg(4242)
    const breast = new Set<string>()
    const labia = new Set<string>()
    let outer = 0
    for (let i = 0; i < 3000; i++) {
      const g = sampleShape(GEN, FB, rng)
      expect(BREAST_SHAPES).toContain(g.胸型)
      expect(LABIA_SHAPES).toContain(g.阴唇形状)
      expect(typeof g.八字奶).toBe('boolean')
      breast.add(g.胸型)
      labia.add(g.阴唇形状)
      if (g.八字奶) outer++
    }
    expect(breast.size).toBe(3)
    expect(labia.size).toBe(LABIA_SHAPES.length)
    expect(outer / 3000).toBeGreaterThan(0.15)
    expect(outer / 3000).toBeLessThan(0.25)
  })

  it('applyGeneratedShape 写入全部键并只发一次 character:changed；generateShape 返回合法值', async () => {
    makeChar('s3')
    let fired = 0
    const h = () => { fired++ }
    eventBus.on('character:changed', h)
    try {
      const g = await bodyShapeQuery.generateShape()
      expect(SHAPE_KEYS.every((k) => (g as any)[k] !== undefined)).toBe(true)
      const m = await bodyShapeQuery.applyGeneratedShape('s3')
      expect(m).not.toBeNull()
    } finally {
      eventBus.off('character:changed', h)
    }
    expect(fired).toBe(1)
    const ch = entitySystem.get('character', 's3') as any
    expect(BREAST_SHAPES).toContain(ch.body_shape.形状.胸型)
    expect(LABIA_SHAPES).toContain(ch.body_shape.形状.阴唇形状)
  })

  it('局部生成只写指定键：不覆盖其他已定形状', async () => {
    makeChar('s4')
    await bodyShapeQuery.setShapeBase('s4', { 胸型: '竹笋型', 八字奶: false, 阴唇形状: '船型' })
    await bodyShapeQuery.applyGeneratedShape('s4', { only: ['胸型', '八字奶'] })
    const m = await bodyShapeQuery.getShapeMetrics('s4')
    expect(m.阴唇形状).toBe('船型')
    expect(BREAST_SHAPES).toContain(m.胸型)
  })

  it('无年龄成长：0/5/18 岁读同一 authored 值；getBodyAtAge 的快照也相同', async () => {
    makeChar('s5', { base: { 性别: 2, 年龄: 18 } })
    await bodyShapeQuery.setShapeBase('s5', { 胸型: '水滴型', 八字奶: true, 阴唇形状: '一线天' })
    const ch = entitySystem.get('character', 's5') as any
    for (const age of [0, 5, 18]) {
      ch.base['年龄'] = age
      expect(await bodyShapeQuery.getShapeMetrics('s5')).toEqual({ 胸型: '水滴型', 八字奶: true, 阴唇形状: '一线天' })
      const at = await bodyShapeQuery.getBodyAtAge('s5', age)
      expect(at).not.toBeNull()
      expect(at!.形状).toEqual({ 胸型: '水滴型', 八字奶: true, 阴唇形状: '一线天' })
    }
  })

  it('写实 / ACG 共用同一数据：同值互读，默认 fallback 一致', async () => {
    makeChar('sr', { base: { 性别: 2 } })
    makeChar('sa', { base: { 性别: 2 }, body_shape: { 模式: 'ACG' } })
    await bodyShapeQuery.setShapeBase('sr', { 胸型: '竹笋型', 八字奶: true, 阴唇形状: '蝴蝶型' })
    await bodyShapeQuery.setShapeBase('sa', { 胸型: '竹笋型', 八字奶: true, 阴唇形状: '蝴蝶型' })
    expect(await bodyShapeQuery.getShapeMetrics('sr')).toEqual(await bodyShapeQuery.getShapeMetrics('sa'))
    makeChar('sr2')
    makeChar('sa2', { body_shape: { 模式: 'ACG' } })
    expect(await bodyShapeQuery.getShapeMetrics('sr2')).toEqual(await bodyShapeQuery.getShapeMetrics('sa2'))
  })

  it('条件路径 body_shape.{id}.形状.* 可读；getSnapshot 含 shape', async () => {
    makeChar('s6')
    await bodyShapeQuery.setShapeBase('s6', { 胸型: '水滴型', 八字奶: true, 阴唇形状: '鲍鱼型' })
    const ctx = { player: null, location: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 }, getEntity: () => null } as any
    expect(conditionEngine.evaluate("body_shape.s6.形状.胸型 == '水滴型'", ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.s6.形状.八字奶 == true', ctx)).toBe(true)
    expect(conditionEngine.evaluate("body_shape.s6.形状.阴唇形状 == '鲍鱼型'", ctx)).toBe(true)
    expect(getSnapshot('s6')!.shape).toEqual({ 胸型: '水滴型', 八字奶: true, 阴唇形状: '鲍鱼型' })
    expect(getSnapshot('s6', { only: ['shape'] })!.penis).toBeNull()
  })
})
