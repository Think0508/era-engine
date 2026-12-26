// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { EngineUIBridge } from './engine-ui-bridge'
import { bootTestPlugins } from '../utils/test-helpers'
import { apiSystem } from '../core/api'
import { entitySystem } from '../core/entity-system'
import { gameContext } from '../core/game-context'
import { useGameStore } from './stores/game-store'
import { useUIStore } from './stores/ui-store'

describe('EngineUIBridge travel arrival', () => {
  let bridge: EngineUIBridge
  let pinia: ReturnType<typeof createPinia>

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    await bootTestPlugins('test-mod')
    bridge = new EngineUIBridge(pinia)
    bridge.start()
  })

  it('玩家到达后同步派生地点、在场角色并清空选中', async () => {
    const gameStore = useGameStore(pinia)
    const uiStore = useUIStore(pinia)
    const player = entitySystem.get('character', 'player') as any
    player.current_location = 'town_square'
    uiStore.selectCharacter('innkeeper')
    expect(uiStore.selectedCharacterId).toBe('innkeeper')
    const moved = await apiSystem.call('map', 'movePlayer', { target: 'tavern' })
    expect(moved.ok).toBe(true)
    expect(gameStore.location?.id).toBe('tavern')
    expect(gameStore.charactersAtLocation.some((c: any) => c.id === 'player')).toBe(true)
    expect(gameContext.getContext().location?.id).toBe('tavern')
    expect(uiStore.selectedCharacterId).toBeNull()
    bridge.stop()
  })
})
