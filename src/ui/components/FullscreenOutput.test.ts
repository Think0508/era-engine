// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import FullscreenOutput from './FullscreenOutput.vue'
import { apiSystem } from '../../core/api'
import { gameContext } from '../../core/game-context'
import { errorReporter } from '../../core/error-reporter'
import { useGameStore } from '../stores/game-store'

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

const places: Record<string, any> = {
  square: { id: 'square', name: '广场', type: 'town', tags: [] },
  inn: { id: 'inn', name: '酒馆', type: 'building', tags: [] },
}

function mockMapApi(moveResult: any = { ok: true, method: 'travel', travel: null, timeCost: 5, arrived: true }) {
  const calls: { method: string; args: any[] }[] = []
  vi.spyOn(apiSystem, 'call').mockImplementation(async (_ns: string, method: string, ...args: any[]) => {
    calls.push({ method, args })
    if (method === 'getLayoutForPlace') return null
    if (method === 'listEdgesFrom') return [{ id: 'e1', from: 'square', to: 'inn', timeCost: 5 }]
    if (method === 'getPlace') return places[args[0]] ?? null
    if (method === 'planRoute') {
      return { ok: true, destination: 'inn', legs: [{ edgeId: 'e1', from: 'square', to: 'inn', timeCost: 5 }], totalMinutes: 5 }
    }
    if (method === 'movePlayer') return moveResult
    throw new Error(`unexpected map.${method}`)
  })
  return calls
}

function mountOutput(entry: any) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useGameStore(pinia)
  store.setPlayer({ id: 'player', name: '玩家' } as any)
  store.setLocation({ id: 'square', name: '广场', parent: null, type: 'town', tags: [] })
  store.addLogEntry(entry)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const app = createApp(FullscreenOutput)
  app.use(pinia)
  app.mount(container)
  return { app, container, store }
}

describe('FullscreenOutput 内嵌地图条目', () => {
  beforeEach(() => {
    gameContext.reset()
    errorReporter.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
    gameContext.reset()
    errorReporter.clear()
  })

  it('关闭内嵌地图只消费条目并显示回退文本，保留 exploration 且无空栈恢复错误', async () => {
    mockMapApi()
    const { app, container, store } = mountOutput({
      id: 'map-1', text: '地图：广场', type: 'map', interactive: true, payload: { locationId: 'square' },
    })
    await flush()
    expect(container.querySelector('.map-view.text-mode')).not.toBeNull()

    ;(container.querySelector('.map-close') as HTMLButtonElement).click()
    await flush()

    expect(gameContext.getModeStack()).toEqual(['exploration'])
    expect(gameContext.getCurrentMode()).toBe('exploration')
    expect(store.narrativeLogEntries[0].consumed).toBe(true)
    expect(container.querySelector('.map-view')).toBeNull()
    expect(container.textContent).toContain('地图：广场')
    expect(errorReporter.getErrorsBySource('game-context')).toEqual([])
    app.unmount()
  })

  it('内嵌地图移动成功只消费条目，不弹出 exploration 且无空栈恢复错误', async () => {
    const calls = mockMapApi()
    const { app, container, store } = mountOutput({
      id: 'map-1', text: '地图：广场', type: 'map', interactive: true, payload: { locationId: 'square' },
    })
    await flush()

    ;(container.querySelector('.map-exit.open') as HTMLButtonElement).click()
    await flush()

    expect(calls.find((call) => call.method === 'movePlayer')?.args[0]).toEqual({ target: 'inn' })
    expect(gameContext.getModeStack()).toEqual(['exploration'])
    expect(gameContext.getCurrentMode()).toBe('exploration')
    expect(store.narrativeLogEntries[0].consumed).toBe(true)
    expect(container.querySelector('.map-view')).toBeNull()
    expect(container.textContent).toContain('地图：广场')
    expect(errorReporter.getErrorsBySource('game-context')).toEqual([])
    app.unmount()
  })
})
