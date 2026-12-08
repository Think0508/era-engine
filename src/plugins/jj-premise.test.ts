// 注释：jj_0~3 前提可达性测试（2026-12 镜像删除）
// 权威数据 = body_shape.阴茎（authored 成年基准长度/围度 + 系数 + 最大硬度）；
// 唯一来源 = body-shape API getPenisSizeRank（正常最大长度 S=91 落档），无 base.阴茎大小 镜像。
// 本测试 boot body-shape-system，验证：
//   ①authored 五数按正常最大长度落档 ②rank = 档一致 ③重复读稳定（无随机）
//   ④改 body_shape 后 jj_N 立即通过/排除（无镜像/事件滞后）⑤女性不适用

import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../core/entity-system'
import { eventBus } from '../core/event-bus'
import { commandRegistry } from '../core/command-registry'
import { apiSystem } from '../core/api'
import { modLoader } from '../core/mod-loader'
import { conditionEngine } from '../core/condition-engine'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './body-shape-system/index'

const stubCtx: any = { api: apiSystem, events: eventBus, commands: commandRegistry, ui: { registerSlot: () => {} } }

let booted = false
async function ensureBoot(): Promise<void> {
  if (booted) return
  booted = true
  await modLoader.loadMod('test-mod')
  bsOnLoad(stubCtx)
  bsOnEnable(stubCtx)
}

const call = async (ns: string, method: string, ...args: any[]): Promise<any> =>
  (apiSystem as any).call(ns, method, ...args)

// 成年基准长度 + 长度膨胀系数 → 正常最大长度（S=91）落档：
//   5×1.5/1.482≈5.06→短小(0) / 11×1.5/1.482≈11.13→普通(1)
//   15×1.64/1.617≈15.21→粗大(2) / 19×1.6/1.578≈19.26→巨根(3)
const CASES: [string, any, number][] = [
  ['a', { 成年基准长度: 5, 成年基准围度: 6.3, 长度膨胀系数: 1.5, 围度膨胀系数: 1.2, 最大硬度: 500 }, 0],
  ['b', { 成年基准长度: 11, 成年基准围度: 11, 长度膨胀系数: 1.5, 围度膨胀系数: 1.35, 最大硬度: 795 }, 1],
  ['c', { 成年基准长度: 15, 成年基准围度: 11, 长度膨胀系数: 1.64, 围度膨胀系数: 1.35, 最大硬度: 900 }, 2],
  ['d', { 成年基准长度: 19, 成年基准围度: 14, 长度膨胀系数: 1.6, 围度膨胀系数: 1.5, 最大硬度: 1100 }, 3],
]

function ctxOf(id: string): any {
  return {
    player: null,
    location: null,
    time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
    sourceId: id,
    selectedCharacterId: id,
  }
}

describe('jj_ 阴茎大小前提可达性（canonical 五数 → 正常最大档 rank）', () => {
  beforeAll(async () => {
    await ensureBoot()
  })

  beforeEach(() => {
    entitySystem.clear()
  })

  it('authored 五数 → rank=正常最大档，jj_N 通过/排除，且不写 base.阴茎大小', async () => {
    for (const [id, patch, want] of CASES) {
      entitySystem.register('character', id, { id, base: { 性别: 1 }, body_shape: { 阴茎: patch } })
      expect(await call('body-shape', 'getPenisSizeRank', id)).toBe(want)
      expect(await call('body-shape', 'getPenisTier', id)).toBe(['短小', '普通', '粗大', '巨根'][want])
      expect(Object.prototype.hasOwnProperty.call((entitySystem.get('character', id) as any).base, '阴茎大小')).toBe(false)
      for (let s = 0; s <= 3; s++) {
        expect(conditionEngine.getPremiseValue(`jj_${s}`, ctxOf(id))).toBe(s === want)
      }
    }
  })

  it('重复读取稳定：同一角色 rank 不变（无随机掷档）', async () => {
    entitySystem.register('character', 'p1', { id: 'p1', base: { 性别: 1 } })  // 无 authored → fallback
    const r1 = await call('body-shape', 'getPenisSizeRank', 'p1')
    const r2 = await call('body-shape', 'getPenisSizeRank', 'p1')
    expect(r1).toBe(1)   // fallback 11×1.5/1.482 → 普通
    expect(r2).toBe(r1)
    expect(conditionEngine.getPremiseValue('jj_1', ctxOf('p1'))).toBe(true)
  })

  it('改 body_shape 后 jj_N 立即跟随（无镜像/事件滞后）', async () => {
    entitySystem.register('character', 'm1', { id: 'm1', base: { 性别: 1 }, body_shape: { 阴茎: CASES[2][1] } })
    expect(conditionEngine.getPremiseValue('jj_2', ctxOf('m1'))).toBe(true)
    await call('body-shape', 'setPenisBase', 'm1', {
      成年基准长度: 19, 成年基准围度: 14, 长度膨胀系数: 1.6, 围度膨胀系数: 1.5, 最大硬度: 1100,
    })
    expect(await call('body-shape', 'getPenisSizeRank', 'm1')).toBe(3)
    expect(conditionEngine.getPremiseValue('jj_2', ctxOf('m1'))).toBe(false)
    expect(conditionEngine.getPremiseValue('jj_3', ctxOf('m1'))).toBe(true)
  })

  it('女性 → rank null，jj_0~3 全部 false', async () => {
    entitySystem.register('character', 'f1', { id: 'f1', base: { 性别: 2 } })
    expect(await call('body-shape', 'getPenisSizeRank', 'f1')).toBeNull()
    for (let s = 0; s <= 3; s++) {
      expect(conditionEngine.getPremiseValue(`jj_${s}`, ctxOf('f1'))).toBe(false)
    }
  })
})
