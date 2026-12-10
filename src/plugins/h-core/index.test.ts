// 注释：h-core body_item 归还语义测试（2026-08-12 Task 3，grill Q4 定案）
// 装槽占用（equip 扣背包）→ 手动卸下归还（unequip +1）→ H 结束 h_end 归还（+1）
import { describe, it, expect, beforeAll } from 'vitest'
import { modLoader } from '../../core/mod-loader'
import { entitySystem } from '../../core/entity-system'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { realtimeSettle } from '../../core/realtime-settle'
import { bindingResolver } from '../../core/binding-resolver'
import { commandRegistry } from '../../core/command-registry'
import { errorReporter } from '../../core/error-reporter'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { registerRuntimeMod } from '../../core/attribute-eval'
import { readRawAttr, getEntityAttr } from '../../core/entity-utils'
import { loadAllTestPlugins } from '../../utils/test-helpers'

async function bootPlugins() {
  await loadAllTestPlugins()
}

describe('body_item 归还语义', () => {
  beforeAll(async () => {
    entitySystem.clear()
    commandRegistry.clear()
    errorReporter.clear()
    await modLoader.loadMod('test-mod')
    const mod = modLoader.getMod()
    if (!mod) throw new Error('模组加载失败')
    bindingResolver.loadBindings(mod.bindings)
    await bootPlugins()
    gameContext.setPlayer('player')
    for (const id of ['toy1', 'toy2', 'toy3', 'gift_target']) {
      entitySystem.register('character', id, { id, name: id, inventory: [], base: { hp: 100 } })
    }
  })

  // 注释：body_item 归还语义（2026-08-12 Task 3，grill Q4 定案）
  function charWithToy(id: string) {
    const ch = entitySystem.get('character', id) as any
    if (!ch) return
    ch.inventory = [{ itemId: '乳头夹', count: 2 }]
    ch.body_items = {}
  }

  it('装槽占用：body_item_equip 装槽（装备类不消耗，背包数量不变）', async () => {
    charWithToy('toy1')
    await apiSystem.call('effect-system', 'execute', [
      { type: 'body_item_equip', params: { slot: 0 } },
    ], { sourceId: 'toy1', _itemId: '乳头夹', _targetIds: ['toy1'] })
    const ch = entitySystem.get('character', 'toy1') as any
    expect(ch.inventory.find((i: any) => i.itemId === '乳头夹').count).toBe(2)
    expect(ch.body_items['0'].itemId).toBe('乳头夹')
  })

  it('背包无物品时 body_item_equip 中止（不写槽位）', async () => {
    const ch = entitySystem.get('character', 'toy1') as any
    ch.inventory = []
    ch.body_items = {}
    await apiSystem.call('effect-system', 'execute', [
      { type: 'body_item_equip', params: { slot: 0 } },
    ], { sourceId: 'toy1', _itemId: '乳头夹', _targetIds: ['toy1'] })
    expect(ch.body_items['0']).toBeUndefined()
  })

  it('手动卸下：body_item_unequip 清槽（装备不消耗，不重复归还）', async () => {
    charWithToy('toy2')
    await apiSystem.call('effect-system', 'execute', [
      { type: 'body_item_equip', params: { slot: 0 } },
    ], { sourceId: 'toy2', _itemId: '乳头夹', _targetIds: ['toy2'] })
    await apiSystem.call('effect-system', 'execute', [
      { type: 'body_item_unequip', params: { slot: 0 } },
    ], { sourceId: 'toy2', _targetIds: ['toy2'] })
    const ch = entitySystem.get('character', 'toy2') as any
    expect(ch.body_items['0']).toBeUndefined()
    expect(ch.inventory.find((i: any) => i.itemId === '乳头夹').count).toBe(2)
  })

  it('H 结束清理 h_end 玩具 → 清槽（装备不消耗，不重复回背包）', async () => {
    const ch = entitySystem.get('character', 'toy3') as any
    if (!ch) return
    ch.inventory = [{ itemId: '挤奶器', count: 1 }]
    ch.body_items = { '4': { itemId: '挤奶器', active: true } }
    ch.h_state = { is_h: true, insert_position: -1 }
    // 触发 endHScene——h-core 在 onEnable 注册了 API：apiSystem.call('h-core', 'endHScene', playerId)
    // （h-npc-ai.test.ts / sleep-system.test.ts 同款驱动方式）
    await apiSystem.call('h-core', 'endHScene', 'player')
    const after = entitySystem.get('character', 'toy3') as any
    expect(after.body_items['4']).toBeUndefined()
    expect(after.inventory.find((i: any) => i.itemId === '挤奶器').count).toBe(1)
  })

  // 注释：礼物基础版（2026-08-12 Task 6，erArk 22-礼物与咖啡系统.md：1.2 礼物类别/1.3 好感礼物公式）
  describe('give_gift 礼物效果', () => {
    function setupGiftChars() {
      const target = entitySystem.get('character', 'gift_target') as any
      if (!target) return
      target.base['好感度'] = 30
      target.base['信赖度'] = 0
      target.base['好意'] = 0
      target.base['愤怒'] = 80
    }

    it('favor 礼物：好感按 calcFavorability 管线增加', async () => {
      setupGiftChars()
      const target = entitySystem.get('character', 'gift_target') as any
      const before = target.base['好感度']
      await apiSystem.call('effect-system', 'execute', [
        { type: 'give_gift', params: { mode: 'favor', favor_base: 30, target: 'selected' } },
      ], { sourceId: 'player', _targetIds: ['gift_target'] })
      // calcFavorability(30) 在无状态修正时为 floor(1.0×30)=30
      expect(target.base['好感度']).toBe(before + 30)
    })

    it('drug 礼物：不处理（药物效果由物品 effects 链直接表达），好感不变', async () => {
      setupGiftChars()
      const target = entitySystem.get('character', 'gift_target') as any
      target.base['好感度'] = 50
      await apiSystem.call('effect-system', 'execute', [
        { type: 'give_gift', params: { mode: 'drug', target: 'selected' } },
      ], { sourceId: 'player', _targetIds: ['gift_target'] })
      expect(target.base['好感度']).toBe(50)
    })

    it('apology 礼物：愤怒清零 + 好感+10 + 好意+10', async () => {
      setupGiftChars()
      const target = entitySystem.get('character', 'gift_target') as any
      await apiSystem.call('effect-system', 'execute', [
        { type: 'give_gift', params: { mode: 'apology', target: 'selected' } },
      ], { sourceId: 'player', _targetIds: ['gift_target'] })
      expect(target.base['愤怒']).toBe(0)
      expect(target.base['好感度']).toBe(40)
      expect(target.base['好意']).toBe(10)
    })
  })

  // 注释：expiry 到期清槽（2026-08-12 复刻 erArk realtime_settle.py:270-283）——
  // 安眠药 480 分钟 / 事前避孕药 43200 分钟到点自动清除（不归还背包，药已消耗）
  describe('expiry 到期清槽', () => {
    function makeExpiryChar(id: string, bodyItems: Record<string, any>) {
      entitySystem.register('character', id, { id, name: id, body_items: bodyItems })
    }

    it('expiry 已到期 → hour_changed 清槽（安眠药）', async () => {
      await gameContext.advanceTime(120) // 推进到 hour 2（nowMin=120）
      makeExpiryChar('exp1', { '9': { itemId: '安眠药', active: true, expiry: 100 } })
      await eventBus.emit('game:hour_changed', { minute: 0, hour: 2 })
      const ch = entitySystem.get('character', 'exp1') as any
      expect(ch.body_items['9']).toBeUndefined()
    })

    it('expiry 未到期 → 保留', async () => {
      makeExpiryChar('exp2', { '9': { itemId: '安眠药', active: true, expiry: 999999 } })
      await eventBus.emit('game:hour_changed', { minute: 0, hour: 1 })
      const ch = entitySystem.get('character', 'exp2') as any
      expect(ch.body_items['9']?.active).toBe(true)
    })

    it('无 expiry 字段（manual 玩具）→ 不受影响', async () => {
      makeExpiryChar('exp3', { '0': { itemId: '乳头夹', active: true } })
      await eventBus.emit('game:hour_changed', { minute: 0, hour: 1 })
      const ch = entitySystem.get('character', 'exp3') as any
      expect(ch.body_items['0']?.active).toBe(true)
    })
  })

  // 注释：H 中射精欲不自然消退——判据由 h-core 注册（core 不再直接读 h_state.is_h）
  describe('射精欲消退抑制（H 中）', () => {
    it('h_state.is_h 时抑制，离开 H 后恢复消退', () => {
      const now = gameTimeToTotalMinutes(gameContext.getContext().time)
      entitySystem.register('character', 'eja_gate', {
        id: 'eja_gate',
        name: 'eja_gate',
        base: { 射精欲: 500 },
        action_info: { last_eaj_add_time: now - 60 },
      })
      const ch = entitySystem.get('character', 'eja_gate') as any
      const prevPlayer = gameContext.getContext().player?.id
      gameContext.setPlayer('eja_gate')
      ch.h_state = { is_h: true }
      realtimeSettle(ch, 10)
      expect(ch.base['射精欲']).toBe(500)
      ch.h_state.is_h = false
      realtimeSettle(ch, 10)
      expect(ch.base['射精欲']).toBe(400)
      if (prevPlayer) gameContext.setPlayer(prevPlayer)
    })
  })

  // ── 2026-09-23 末轮 Item 3：h-core 审计站点的最小回归（挂修正 → 裸值不变）──────────────
  // 三个站点都是「把同一属性当前值的一部分当增量写回该属性基础值」，读有效值会按比例复利。
  // 判据一句话：挂上修正跑一遍，裸值必须与**无修正时应得的值**完全相同（对照组）。
  describe('审计站点（最小回归：挂修正 → 裸值不变）', () => {
    /** 造一个全新实体并跑同一动作，返回若干属性的**裸值**（对照/实验各用独立实体，互不污染） */
    function mk(id: string, base: Record<string, number>, useMods: boolean, mods: Record<string, number>): any {
      entitySystem.register('character', id, { id, name: id, base: { ...base }, abilities: {}, sp_flag: {} })
      const c = entitySystem.get('character', id) as any
      for (const [a, v] of Object.entries(mods)) {
        if (useMods) registerRuntimeMod(c, { id: `audit:${a}`, attr: a, flat: v }, v)
      }
      if (useMods) {
        for (const [a, v] of Object.entries(mods)) {
          expect(getEntityAttr(c, a)).toBe(readRawAttr(c, a) + v)   // 修正确实生效（判据读有效值）
        }
      }
      return c
    }

    it('tech_adjust：部位快感/欲情的 tenths 追加项（cur/10）取基础值', async () => {
      const run = async (useMods: boolean): Promise<any[]> => {
        const c = mk(`audit_tech_${useMods ? 'p' : 'c'}`, { 胸部: 100, 欲情: 100 }, useMods, { 胸部: 200, 欲情: 200 })
        await apiSystem.call('effect-system', 'execute', [{ type: 'tech_adjust', params: { part: '胸部' } }], {
          sourceId: 'player', _targetIds: [c.id], _timeCost: 10,
        })
        return [readRawAttr(c, '胸部'), readRawAttr(c, '欲情')]
      }
      // 修复前：追加项按有效值 300/10 = 30 计（对照 100/10 = 10）→ 两个属性都多涨 20
      expect(await run(true)).toEqual(await run(false))
    })

    it('listen_complaint_settle（无 settlement 兜底分支）：降怒量取基础值', async () => {
      const handler = effectTypeRegistry.getHandler('listen_complaint_settle')!
      const run = async (useMods: boolean): Promise<any> => {
        const c = mk(`audit_listen_${useMods ? 'p' : 'c'}`, { 愤怒: 100 }, useMods, { 愤怒: 200 })
        // 不传 settlement → 走 else 兜底分支（`current − value`）
        await handler({}, { sourceId: 'player', _targetIds: [c.id], _timeCost: 10 })
        return readRawAttr(c, '愤怒')
      }
      // 修复前：100 − 20 = 80 与 300 − 20 = 280（临时修正被烘进 base）→ 差值 200
      expect(await run(true)).toBe(await run(false))
    })

    it('settleState：tenths_add 追加项（cur/10）取基础值', async () => {
      const run = async (useMods: boolean): Promise<any> => {
        const c = mk(`audit_state_${useMods ? 'p' : 'c'}`, { 好意: 100 }, useMods, { 好意: 200 })
        // abilityLevel 0 → 系数 1.0；base = timeCost(0) + baseValue(10) → 追加 min(30, 裸值/10)
        await apiSystem.call('h-core', 'settleState', c.id, '好意', 10, 0, { abilityLevel: 0, continuous: 1 })
        return readRawAttr(c, '好意')
      }
      // 修复前：追加项按有效值 300/10 = 30 计（对照 100/10 = 10）→ 多涨 20
      expect(await run(true)).toBe(await run(false))
    })
  })
})
