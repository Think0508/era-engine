import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { commandRegistry } from '../../core/command-registry'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { getDefinition, putDefinition } from '../../core/definition-registry'
import { compileMap } from './compile'
import { validateNavigationCondition } from './conditions'

beforeAll(async () => {
  await bootTestPlugins('test-mod')
})

afterEach(() => {
  vi.restoreAllMocks()
  narrativeLog.clear()
})

describe('move command', () => {
  it('无布局时写 interactive map 日志条目并带精确 locationId payload', async () => {
    const at = gameTimeToTotalMinutes(gameContext.getContext().time)
    await apiSystem.call('map', 'teleport', { actorId: 'player', target: 'town_square', atMinutes: at, reason: 'test' })
    const enterMode = vi.spyOn(gameContext, 'enterMode').mockResolvedValue()
    narrativeLog.clear()
    const command = commandRegistry.getById('move')!
    await command.handler!({} as any)
    const entry = narrativeLog.getEntries().at(-1)!
    expect(entry).toMatchObject({
      text: '地图：城镇广场',
      type: 'map',
      source: 'map-system',
      interactive: true,
    })
    expect(entry.payload).toEqual({ locationId: 'town_square' })
    expect(entry.consumed).toBeUndefined()
    expect(enterMode).not.toHaveBeenCalled()
  })

  it('当前位置未知时不进入 map 模式也不写日志', async () => {
    const player = gameContext.getContext().player as any
    const previousLocation = player.current_location
    const previousTravel = player.travel
    player.current_location = null
    player.travel = null
    const enterMode = vi.spyOn(gameContext, 'enterMode').mockResolvedValue()
    narrativeLog.clear()
    try {
      const command = commandRegistry.getById('move')!
      await command.handler!({} as any)
      expect(enterMode).not.toHaveBeenCalled()
      expect(narrativeLog.getEntries()).toHaveLength(0)
    } finally {
      player.current_location = previousLocation
      player.travel = previousTravel
    }
  })

  it('有布局时进入 map 模式而不是写文本条目', async () => {
    const original = getDefinition('map_world')
    const map = compileMap({
      '/mods/demo/maps/places/a.toml': '[[places]]\nid = "town_square"\nname = "城镇广场"\ntype = "town"\n',
      '/mods/demo/maps/regions/a.toml': '[[regions]]\nid = "town_area"\nname = "城镇"\ndefault_entry = "town_square"\n',
      '/mods/demo/maps/layout/town.toml': '[layout]\nzoom_levels = 2\n[[layout.nodes]]\nplace = "town_square"\nx = 0.1\ny = 0.1\nw = 0.2\nh = 0.1\n',
    }, 'demo', { validateCondition: (expr) => ({ ok: validateNavigationCondition(expr).ok }) }).map
    putDefinition('map_world', map)
    try {
      const at = gameTimeToTotalMinutes(gameContext.getContext().time)
      await apiSystem.call('map', 'teleport', { actorId: 'player', target: 'town_square', atMinutes: at, reason: 'test' })
      const enterMode = vi.spyOn(gameContext, 'enterMode').mockResolvedValue()
      narrativeLog.clear()
      const command = commandRegistry.getById('move')!
      await command.handler!({} as any)
      expect(enterMode).toHaveBeenCalledWith('map')
      expect(narrativeLog.getEntries()).toHaveLength(0)
    } finally {
      putDefinition('map_world', original)
    }
  })
})
