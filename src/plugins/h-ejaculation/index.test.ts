// 注释：h-ejaculation 射精欲衰减路径契约（2026-08-15 C1 修复——B6 小时监听删除）
// 单一衰减路径 = core realtime-settle.settleEjaDecay（行动级，仅玩家/-10 每分钟）；
// 30 分钟门控由本插件注册的抑制规则提供（last_eaj_add_time 归本插件所有）。本文件守护：
// 1) addEja 写 last_eaj_add_time（30 分钟门控前提）
// 2) 30 分钟内不消退 / 超过 30 分钟消退 / 无记录不消退
// 3) game:hour_changed 不再衰减（防重复实现回归——曾与 realtime-settle 双重衰减）
import { describe, it, expect, beforeAll } from 'vitest'
import { modLoader } from '../../core/mod-loader'
import { entitySystem } from '../../core/entity-system'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { bindingResolver } from '../../core/binding-resolver'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { realtimeSettle } from '../../core/realtime-settle'
import { errorReporter } from '../../core/error-reporter'
import { loadAllTestPlugins } from '../../utils/test-helpers'

async function bootPlugins() {
  await loadAllTestPlugins()
}

function setGameTime(hour: number, minute: number): void {
  gameContext.setTime({ minute, hour, day: 1, month: 1, year: 1 })
}

describe('h-ejaculation 射精欲衰减路径契约（C1 修复）', () => {
  beforeAll(async () => {
    entitySystem.clear()
    errorReporter.clear()
    await modLoader.loadMod('test-mod')
    const mod = modLoader.getMod()!
    bindingResolver.loadBindings(mod.bindings)
    await bootPlugins()
    const existing = entitySystem.get('character', 'player')
    if (!existing) entitySystem.register('character', 'player', { id: 'player', name: '玩家', base: {} } as any)
    gameContext.setPlayer('player')
  })

  function makeChar(id: string, eja: number, lastAddMinAgo: number | null, inH = false): any {
    const char: any = { id, name: id, base: { '射精欲': eja } }
    if (inH) char.h_state = { is_h: true }
    if (lastAddMinAgo != null) {
      const now = gameTimeToTotalMinutes(gameContext.getContext().time)
      char.action_info = { last_eaj_add_time: now - lastAddMinAgo }
    }
    entitySystem.register('character', id, char)
    return char
  }

  it('addEja 写 last_eaj_add_time（门控前提：射精欲增加后 30 分钟内不衰减）', async () => {
    setGameTime(8, 0)
    makeChar('player_add', 500, null)
    await apiSystem.call('h-ejaculation', 'addEja', 'player_add', 100)
    const ch = entitySystem.get('character', 'player_add') as any
    expect(ch.base['射精欲']).toBe(600)
    expect(ch.action_info?.last_eaj_add_time).toBe(gameTimeToTotalMinutes(gameContext.getContext().time))
  })

  // 消退门控测试用独立玩家实体（entitySystem 拒绝重复 id，且 gameContext 才是玩家判定的来源）
  let decaySeq = 0
  function makePlayer(eja: number, lastAddMinAgo: number | null): any {
    const id = `player_decay_${++decaySeq}`
    const ch = makeChar(id, eja, lastAddMinAgo)
    gameContext.setPlayer(id)
    return ch
  }

  it('距上次射精 >30 分钟 → realtimeSettle 消退 -10/分钟（门控由本插件注册）', () => {
    setGameTime(8, 0)
    const ch = makePlayer(500, 60)
    realtimeSettle(ch, 10)
    expect(ch.base['射精欲']).toBe(400)
  })

  it('距上次射精 ≤30 分钟 → 不消退', () => {
    setGameTime(8, 0)
    const ch = makePlayer(500, 10)
    realtimeSettle(ch, 60)
    expect(ch.base['射精欲']).toBe(500)
  })

  it('无 last_eaj_add_time（未射过精）→ 不消退', () => {
    const ch = makePlayer(500, null)
    realtimeSettle(ch, 10)
    expect(ch.base['射精欲']).toBe(500)
  })

  it('game:hour_changed 不再衰减（单一衰减路径 = realtime-settle 行动级，B6 监听已删）', async () => {
    setGameTime(8, 0)
    const player = entitySystem.get('character', 'player') as any
    player.base['射精欲'] = 1000
    const now = gameTimeToTotalMinutes(gameContext.getContext().time)
    player.action_info = { last_eaj_add_time: now - 120 }
    await eventBus.emit('game:hour_changed', { minute: 0, hour: 9 })
    expect(player.base['射精欲']).toBe(1000)
  })
})
