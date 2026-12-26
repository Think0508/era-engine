// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import LogEntryBody from './LogEntryBody.vue'
import { apiSystem } from '../../core/api'
import { useGameStore } from '../stores/game-store'

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('LogEntryBody map entry', () => {
  it('interactive map 条目在无布局时渲染 MapView 文本模式；readonly 条目回退文本', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useGameStore(pinia)
    store.setPlayer({ id: 'player', name: '玩家' } as any)
    store.setLocation({ id: 'square', name: '广场', parent: null, type: 'town', tags: [] })
    vi.spyOn(apiSystem, 'call').mockImplementation(async (_ns: string, method: string) => {
      if (method === 'getLayoutForPlace') return null
      if (method === 'getPlace') return { id: 'square', name: '广场', type: 'town', tags: [] }
      if (method === 'listEdgesFrom') return []
      throw new Error(`unexpected map.${method}`)
    })

    const mount = (readonly: boolean) => {
      const container = document.createElement('div')
      document.body.appendChild(container)
      const app = createApp(LogEntryBody, {
        entry: { id: 'map-1', text: '地图：广场', type: 'map', interactive: true, consumed: false },
        readonly,
      })
      app.use(pinia)
      app.mount(container)
      return { app, container }
    }

    const interactive = mount(false)
    await flush()
    expect(interactive.container.querySelector('.map-view.text-mode')).not.toBeNull()
    expect(interactive.container.textContent).toContain('这里没有可通行的出口')
    interactive.app.unmount()

    const history = mount(true)
    await flush()
    expect(history.container.querySelector('.map-view')).toBeNull()
    expect(history.container.textContent).toContain('地图：广场')
    history.app.unmount()
  })
})
