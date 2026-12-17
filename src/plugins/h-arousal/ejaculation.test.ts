// 注释：h-arousal 射精域测试（自旧射精插件 index.test.ts 与
// phase-h-integration.test.ts 的 eja_shoot 链路迁移/扩展）。
// 守护：shoot 统一后处理（精液扣减/just_shoot/首射标记/插入复位/事件 await）、
// 避孕套、射精部位取被射者、force_ejaculate、无精液、精液吸收、射精欲 API。
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { narrativeLog } from '../../core/narrative-log'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { errorReporter } from '../../core/error-reporter'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { putDefinition } from '../../core/definition-registry'
import { registerBodySettleFreezeRule, clearBodySettleFreezeRules } from '../../core/realtime-settle'
import { createHState } from '../h-core/types'
import { loadBodyParts } from '../h-core/body-part-catalog'
import bodyPartsToml from '../h-core/data/default/body-parts.toml?raw'
import { onLoad, onEnable } from './index'
import { shoot } from './ejaculation'

function registerChar(id: string, base: Record<string, any> = {}): any {
  const c: any = {
    id,
    name: id,
    base: { 精液量: 0, 精液量上限: 100, 额外精液量: 0, 射精欲: 0, 射精欲上限: 1000, 兴奋度: 0, ...base },
    action_info: {},
    talents: {},
  }
  entitySystem.register('character', id, c)
  return c
}

function makeHState(init: Record<string, any> = {}): any {
  return Object.assign(createHState(), init)
}

function setGameTime(hour: number, minute: number): void {
  gameContext.setTime({ minute, hour, day: 1, month: 1, year: 1 })
}

// body-shape 阴茎指标桩（持久度/恢复力/最大硬度）——按角色 id 查
let metrics: Record<string, any> = {}

beforeAll(() => {
  // 插件的 onLoad 不是幂等的（effect 重复注册抛错）——整个文件只跑一次
  onLoad({} as any)
  onEnable({ api: apiSystem, events: eventBus } as any)
  if (!apiSystem.has('body-shape', 'resolvePenis')) {
    apiSystem.register('body-shape', {
      resolvePenis: (id: string, s?: number): any => {
        const m = metrics[id]
        return m ? { ...m, 当前硬度: (m.最大硬度 ?? 0) * Math.min(100, s ?? 0) / 100 } : null
      },
    })
  }
})

beforeEach(() => {
  entitySystem.clear()
  metrics = {}
  errorReporter.clear()
  narrativeLog.clear()
  setGameTime(8, 0)
  putDefinition('arousal_parameters', {
    arousal_max: 100, post_ejaculation_factor: 0.5,
    refractory_base_minutes: 10, refractory_range_minutes: 50, refractory_flaccid_start: 0.1,
  })
  // 部位目录：直接注入插件默认数据（不复制表，读同一份 TOML）
  putDefinition('body_part', loadBodyParts(
    { '/src/plugins/h-core/data/default/body-parts.toml': bodyPartsToml },
    'test-mod',
  ))
})

describe('shoot 统一射精后处理', () => {
  it('shoot：精液扣减、just_shoot=1、首射标记清除、插入复位、h:shoot 已 await', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const shooter = registerChar('s1', { 精液量: 100, 精液量上限: 100, 兴奋度: 80 })
    shooter.h_state = makeHState({ target_character_id: 's2', insert_position: 0, endure_not_shoot_count: 2 })
    shooter.action_info = { day_first_shoot_semen: true }
    const target = registerChar('s2', {})
    target.h_state = makeHState({ insert_position: 8 })

    let received = false
    const listener = async () => { await Promise.resolve(); received = true }
    eventBus.on('h:shoot', listener)
    try {
      const result = await shoot(shooter, { level: 'normal', positionId: 6 })
      // 监听器内 await 一个微任务后置 flag：shoot 返回时 flag 必须已为 true（emit 已 await）
      expect(received).toBe(true)
      expect(result.noSemen).toBe(false)
      expect(shooter.h_state.just_shoot).toBe(1)
      expect(shooter.h_state.insert_position).toBe(-1)
      expect(target.h_state.insert_position).toBe(-1)  // 被射者插入位同样复位
      expect(shooter.base['精液量'] + shooter.base['额外精液量']).toBeLessThan(100)
      expect(shooter.action_info.day_first_shoot_semen).toBe(false)
      expect(shooter.action_info.last_eaj_add_time).toBe(gameTimeToTotalMinutes(gameContext.getContext().time))
      expect(shooter.base['射精欲']).toBe(0)
      // 射精后兴奋度大幅削减（×post_ejaculation_factor 的剩余，不清零）+ 进入不应期
      expect(shooter.base['兴奋度']).toBe(40)
      expect(shooter.action_info.refractory_until).toBeGreaterThan(shooter.action_info.refractory_start)
    } finally {
      eventBus.off('h:shoot', listener)
      vi.restoreAllMocks()
    }
  })

  it('避孕套：condom_count 累计、槽位 13 清除、h:shoot.condom=true', async () => {
    const c = registerChar('s3', { 精液量: 100, 精液量上限: 100 })
    c.body_items = { '13': { itemId: '避孕套', active: true } }
    c.h_state = makeHState()
    let payload: any
    const listener = (p: any) => { payload = p }
    eventBus.on('h:shoot', listener)
    try {
      const result = await shoot(c, { level: 'normal', positionId: 6 })
      expect(c.body_items['13']).toBeUndefined()
      expect(c.h_state.condom_count[0]).toBe(1)
      expect(c.h_state.condom_count[1]).toBe(result.amount)
      expect(payload.condom).toBe(true)
    } finally {
      eventBus.off('h:shoot', listener)
    }
  })

  it('射精部位取被射者 insert_position（1=A → 8 肛），不是射精者的 -1', async () => {
    const shooter = registerChar('m1', { 精液量: 100, 精液量上限: 100 })
    const receiver = registerChar('f1', {})
    shooter.h_state = makeHState({ target_character_id: 'f1', insert_position: -1 })
    receiver.h_state = makeHState({ insert_position: 1 })
    await shoot(shooter, { level: 'normal' })
    expect(receiver.body_semen?.[8]?.[1]).toBeGreaterThan(0)
    expect(receiver.h_state.shoot_position_body).toBe(8)
  })

  it('ejaculation_check 不传 positionId 时取被射者部位（不是射精者的 -1）', async () => {
    const shooter = registerChar('m5', { 精液量: 100, 精液量上限: 100, 射精欲: 1000, 射精欲上限: 1000 })
    const receiver = registerChar('f5', {})
    shooter.h_state = makeHState({ target_character_id: 'f5', insert_position: -1, endure_not_shoot_count: 10 })
    receiver.h_state = makeHState({ insert_position: 1 })  // A → 肛 8
    const handler = effectTypeRegistry.getHandler('ejaculation_check')!
    await handler({}, { _targetIds: ['m5'] })
    expect(receiver.body_semen?.[8]?.[1]).toBeGreaterThan(0)
    expect(receiver.h_state.shoot_position_body).toBe(8)
  })

  it('resolveShootPosition 跳过 -1 哨兵：目标未插入时取射精者自己的部位', async () => {
    const shooter = registerChar('m6', { 精液量: 100, 精液量上限: 100 })
    const receiver = registerChar('f6', {})
    shooter.h_state = makeHState({ target_character_id: 'f6', insert_position: 4 })  // M → 口 2
    receiver.h_state = makeHState({ insert_position: -1 })
    await shoot(shooter, { level: 'normal' })
    expect(receiver.body_semen?.[2]?.[1]).toBeGreaterThan(0)
  })

  it('force_ejaculate：射精欲未满也能射精', async () => {
    const c = registerChar('m2', { 射精欲: 10, 射精欲上限: 1000, 精液量: 100, 精液量上限: 100 })
    c.h_state = makeHState()
    const handler = effectTypeRegistry.getHandler('force_ejaculate')!
    expect(handler).toBeDefined()
    await handler({}, { _targetIds: ['m2'], sourceId: 'm2' })
    expect(c.h_state.just_shoot).toBe(1)
  })

  it('ejaculation_check：有效上限受持久度修正（100 → 600/1000 不射；0 → 射）', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const c = registerChar('m4', { 射精欲: 600, 射精欲上限: 1000, 精液量: 100, 精液量上限: 100 })
    c.h_state = makeHState({ endure_not_shoot_count: 10 })
    metrics['m4'] = { 最大硬度: 900, 持久度: 100, 恢复力: 50 }
    const handler = effectTypeRegistry.getHandler('ejaculation_check')!
    try {
      await handler({}, { _targetIds: ['m4'] })
      expect(c.h_state.just_shoot).toBe(0)  // 600 < 1000×1.5
      metrics['m4'].持久度 = 0
      c.base['射精欲'] = 600
      c.h_state.endure_not_shoot_count = 10
      await handler({}, { _targetIds: ['m4'] })
      expect(c.h_state.just_shoot).toBe(1)  // 600 ≥ 1000×0.5
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('无精液（≤2ml）：不进入忍耐判定（endure=0 也不会“忍住”）、叙事、忍耐清零', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const c = registerChar('m3', { 精液量: 2, 精液量上限: 100, 射精欲: 1000, 射精欲上限: 1000 })
    c.h_state = makeHState({ endure_not_shoot_count: 0 })
    const handler = effectTypeRegistry.getHandler('ejaculation_check')!
    try {
      await handler({}, { _targetIds: ['m3'] })
      expect(c.h_state.just_shoot).toBe(0)
      expect(c.h_state.endure_not_shoot_count).toBe(0)
      expect(narrativeLog.getEntries().some(e => e.text.includes('前列腺液'))).toBe(true)
    } finally {
      vi.restoreAllMocks()
    }
  })
})

describe('精液吸收与射精欲 API', () => {
  it('game:execution_end 精液吸收：仅肛(8)/胃(15)，其余部位保留', async () => {
    const c = registerChar('a1', { 饥饿值: 0 })
    c.h_state = makeHState({ is_h: true })
    c.body_semen = { 8: [0, 100, 10, 100], 15: [0, 100, 5, 100], 6: [0, 100, 5, 100] }
    await gameContext.enterMode('h_scene')
    try {
      await eventBus.emit('game:execution_end', { commandId: 'x', timeCost: 10 })
      expect(c.body_semen[8][1]).toBeLessThan(100)
      expect(c.body_semen[15][1]).toBeLessThan(100)
      expect(c.body_semen[6][1]).toBe(100)
      expect(c.body_semen[8][2]).toBe(5)  // 98/200=49% → L5（等级随剩余量重算）
    } finally {
      await gameContext.exitMode()
    }
  })

  it('addEja 增加射精欲并写 last_eaj_add_time', async () => {
    const c = registerChar('p1', { 射精欲: 500 })
    await apiSystem.call('arousal', 'addEja', 'p1', 100)
    expect(c.base['射精欲']).toBe(600)
    expect(c.action_info.last_eaj_add_time).toBe(gameTimeToTotalMinutes(gameContext.getContext().time))
  })

  it('setEja/getEja 读写同一基础值域，负值归零', async () => {
    const c = registerChar('p2', { 射精欲: 300 })
    await apiSystem.call('arousal', 'setEja', 'p2', -50)
    expect(c.base['射精欲']).toBe(0)
    await apiSystem.call('arousal', 'setEja', 'p2', 420)
    expect(await apiSystem.call('arousal', 'getEja', 'p2')).toBe(420)
  })

  it('非有限值拒绝：setEja/addEja(NaN) 不污染射精欲', async () => {
    const c = registerChar('p3', { 射精欲: 300 })
    await apiSystem.call('arousal', 'setEja', 'p3', NaN)
    expect(c.base['射精欲']).toBe(300)
    await apiSystem.call('arousal', 'addEja', 'p3', Infinity)
    expect(c.base['射精欲']).toBe(300)
  })

  it('时停冻结的角色不吸收精液（与衰减同一冻结规则）', async () => {
    registerBodySettleFreezeRule(e => e.id === 'a2')
    const c = registerChar('a2', { 饥饿值: 0 })
    c.h_state = makeHState({ is_h: true })
    c.body_semen = { 8: [0, 100, 10, 100] }
    await gameContext.enterMode('h_scene')
    try {
      await eventBus.emit('game:execution_end', { commandId: 'x', timeCost: 10 })
      expect(c.body_semen[8][1]).toBe(100)
    } finally {
      clearBodySettleFreezeRules()
      await gameContext.exitMode()
    }
  })
})
