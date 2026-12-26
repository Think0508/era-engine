// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import MapView from './MapView.vue'
import { apiSystem } from '../../core/api'
import { gameContext } from '../../core/game-context'
import { useGameStore } from '../stores/game-store'

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

function mountView() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useGameStore(pinia)
  store.setPlayer({ id: 'player', name: '玩家' } as any)
  store.setLocation({ id: 'square', name: '广场', parent: null, type: 'town', tags: [] })
  const container = document.createElement('div')
  document.body.appendChild(container)
  const app = createApp(MapView)
  app.use(pinia)
  app.mount(container)
  return { app, container }
}

const exits = [
  { id: 'e1', from: 'square', to: 'inn', timeCost: 5 },
  { id: 'e2', from: 'square', to: 'vault', timeCost: 1, blockedMessage: '需要钥匙' },
]
const placeById: Record<string, any> = {
  square: { id: 'square', name: '广场', type: 'town', tags: [] },
  inn: { id: 'inn', name: '酒馆', type: 'building', tags: [] },
  vault: { id: 'vault', name: '库房', type: 'room', tags: [] },
}

beforeEach(() => {
  gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
  vi.spyOn(gameContext, 'exitMode').mockResolvedValue('map')
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('MapView', () => {
  it('无布局时渲染文本出口、耗时、可见阻碍，点击开放出口调用 map.movePlayer', async () => {
    const calls: { method: string; args: any[] }[] = []
    vi.spyOn(apiSystem, 'call').mockImplementation(async (_ns: string, method: string, ...args: any[]) => {
      calls.push({ method, args })
      if (method === 'getLayoutForPlace') return null
      if (method === 'listEdgesFrom') return exits
      if (method === 'getPlace') return placeById[args[0]] ?? null
      if (method === 'planRoute') {
        const target = args[0].target
        if (target === 'inn') return { ok: true, destination: 'inn', legs: [{ edgeId: 'e1', from: 'square', to: 'inn', timeCost: 5 }], totalMinutes: 5 }
        return { ok: false, reason: 'no_route', obstacles: [{ edgeId: 'e2', destination: 'vault', condition: 'traveler.talents.key == 1', message: '需要钥匙' }] }
      }
      if (method === 'movePlayer') return { ok: true, method: 'travel', travel: null, timeCost: 5, arrived: true }
      throw new Error(`unexpected map.${method}`)
    })

    const { app, container } = mountView()
    await flush()
    expect(container.querySelector('.map-view.text-mode')).not.toBeNull()
    const rows = [...container.querySelectorAll('.map-exit')] as HTMLElement[]
    expect(rows.map((row) => row.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '库房 需要钥匙',
      '酒馆 5 分钟',
    ])
    expect(container.textContent).not.toContain('traveler.talents')
    expect(rows[0].classList.contains('clickable')).toBe(false)
    ;(container.querySelector('.map-exit.open') as HTMLButtonElement).click()
    await flush()
    expect(calls.find((call) => call.method === 'movePlayer')?.args[0]).toEqual({ target: 'inn' })
    app.unmount()
  })

  it('有布局时节点名称取自目录并渲染合法 polyline SVG，不渲染旧 path 曲线', async () => {
    vi.spyOn(apiSystem, 'call').mockImplementation(async (_ns: string, method: string, ...args: any[]) => {
      if (method === 'getLayoutForPlace') return {
        id: 'town', zoomLevels: 3, background: 'assets/town.png',
        nodes: [
          { place: 'square', name: '布局旧名', x: 0.1, y: 0.2, w: 0.2, h: 0.1 },
          { place: 'inn', name: '布局旧名2', x: 0.5, y: 0.5, w: 0.2, h: 0.1 },
        ],
        links: [{ edgeId: 'e1', from: 'square', to: 'inn', points: [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.5 }], zoom: [1, 3] }],
      }
      if (method === 'getPlace') return placeById[args[0]] ?? null
      throw new Error(`unexpected map.${method}`)
    })

    const { app, container } = mountView()
    await flush()
    expect(container.querySelector('.visual-map')).not.toBeNull()
    expect(container.querySelector('.map-view.text-mode')).toBeNull()
    expect([...container.querySelectorAll('.map-node')].map((node) => node.textContent)).toEqual(['广场', '酒馆'])
    const polyline = container.querySelector('svg polyline')
    expect(polyline?.getAttribute('points')).toBe('10,20 50,50')
    expect(container.querySelector('svg path')).toBeNull()
    expect(container.textContent).not.toContain('布局旧名')
    app.unmount()
  })
})
