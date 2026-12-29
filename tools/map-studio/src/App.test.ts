// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import App from './App.vue'
import { useStudioStore } from './store'
import type { StudioApiClient } from './api'
import type {
  ApiErrorResponse,
  BootstrapResponse,
  ModWorkspaceDto,
  Operation,
  PreviewResponse,
} from './types'

function makeWorkspace(): ModWorkspaceDto {
  return {
    modName: 'demo',
    displayLabel: '示例模组',
    metaId: 'demo',
    metaIdValid: true,
    startingLocation: 'p1',
    version: 'abcdef1234567890',
    loadedAt: 1000,
    mapFiles: [
      {
        file: 'mods/demo/maps/places/p1.toml',
        logicalPath: 'maps/places/p1.toml',
        category: 'places',
        sha256: 'h1',
        originalText: '',
        locked: false,
        lockedReason: null,
      },
      {
        file: 'mods/demo/maps/places/p2.toml',
        logicalPath: 'maps/places/p2.toml',
        category: 'places',
        sha256: 'h2',
        originalText: '',
        locked: true,
        lockedReason: '文件来自只读来源',
      },
      {
        file: 'mods/demo/maps/regions/r.toml',
        logicalPath: 'maps/regions/r.toml',
        category: 'regions',
        sha256: 'h3',
        originalText: '',
        locked: false,
        lockedReason: null,
      },
    ],
    places: [
      {
        id: 'p1',
        name: 'Tavern',
        type: 'inn',
        tags: ['safe'],
        parent: 'r1',
        access_condition: null,
        sourceFile: 'mods/demo/maps/places/p1.toml',
        sourceIndex: 0,
      },
      {
        id: 'p2',
        name: 'Shop',
        type: 'shop',
        tags: [],
        parent: 'r1',
        access_condition: null,
        sourceFile: 'mods/demo/maps/places/p2.toml',
        sourceIndex: 0,
      },
    ],
    regions: [
      {
        id: 'r1',
        name: '城内',
        type: 'district',
        tags: [],
        parent: null,
        default_entry: 'p1',
        sourceFile: 'mods/demo/maps/regions/r.toml',
        sourceIndex: 0,
      },
    ],
    edgeDeclarations: [],
    layouts: [],
    compiled: {
      nodes: [
        { kind: 'region', id: 'r1', name: '城内', type: 'district', tags: [], parent: null, defaultEntry: 'p1' },
        { kind: 'place', id: 'p1', name: 'Tavern', type: 'inn', tags: ['safe'], parent: 'r1' },
        { kind: 'place', id: 'p2', name: 'Shop', type: 'shop', tags: [], parent: 'r1' },
      ],
      edges: [],
      layouts: [],
    },
    diagnostics: [
      {
        severity: 'error',
        category: 'compile',
        file: 'mods/demo/maps/places/p1.toml',
        path: 'places[0].name',
        message: '地点名称缺失',
        suggestion: '请填写地点名称',
      },
    ],
    manifest: { files: [], directories: [] },
  }
}

function makeFakeApi(workspace: ModWorkspaceDto) {
  const bootstrapResponse: BootstrapResponse = {
    ok: true,
    activeMod: 'demo',
    mods: [
      {
        modName: 'demo',
        displayLabel: '示例模组',
        metaId: 'demo',
        metaIdValid: true,
        startingLocation: 'p1',
        hasMaps: true,
      },
    ],
    session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
  }
  return {
    bootstrap: vi.fn(async () => bootstrapResponse),
    getWorkspace: vi.fn(async () => ({ ok: true as const, workspace })),
    preview: vi.fn(),
    apply: vi.fn(),
    route: vi.fn(),
    aiPack: vi.fn(),
    aiParse: vi.fn(),
  }
}

function operation(id: string): Operation {
  return {
    op: 'upsert_place',
    targetFile: 'maps/places/p1.toml',
    place: { id, name: id, type: 'inn', tags: [], parent: null, access_condition: null },
  }
}

function impactPreview(): PreviewResponse {
  return {
    ok: true,
    status: 'impact_required',
    impact: {
      nodes: [],
      edges: [],
      defaultEntries: [],
      placeReferences: [],
      layoutReferences: [],
      requiresConfirmation: false,
      suggestedCleanupOperations: [],
    },
    diagnostics: [],
    previewId: null,
  }
}

async function flushUi(): Promise<void> {
  await Promise.resolve()
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

let mountedApp: ReturnType<typeof createApp> | null = null
let host: HTMLDivElement | null = null

async function mountApp(options: { bootstrap?: BootstrapResponse } = {}) {
  host = document.createElement('div')
  document.body.appendChild(host)
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useStudioStore()
  const workspace = makeWorkspace()
  const fakeApi = makeFakeApi(workspace)
  if (options.bootstrap) {
    fakeApi.bootstrap.mockResolvedValue(options.bootstrap)
  }
  store.configureApi(fakeApi as unknown as StudioApiClient)
  const app = createApp(App)
  app.use(pinia)
  app.mount(host)
  mountedApp = app
  await flushUi()
  return { host, store, fakeApi, pinia }
}

function findButton(container: HTMLElement, label: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
    (item) => (item.getAttribute('aria-label') ?? item.textContent ?? '').trim() === label,
  )
  if (!button) throw new Error(`button not found: ${label}`)
  return button
}

function findTreeRow(container: HTMLElement, name: string): HTMLElement {
  const row = Array.from(container.querySelectorAll<HTMLElement>('.tree-row')).find((item) =>
    (item.textContent ?? '').includes(name),
  )
  if (!row) throw new Error(`tree row not found: ${name}`)
  return row
}

afterEach(() => {
  mountedApp?.unmount()
  mountedApp = null
  host?.remove()
  host = null
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('App', () => {
  it('loads bootstrap data into the top bar, tree, canvas and status bar', async () => {
    const { host: container } = await mountApp()
    const text = container.textContent ?? ''
    expect(text).toContain('Map Studio')
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="选择模组"]')
    expect(select).not.toBeNull()
    expect(select!.value).toBe('demo')
    expect(text).toContain('已加载')
    expect(container.querySelectorAll('.tree-row')).toHaveLength(3)
    expect(text).toContain('Tavern')
    expect(container.querySelector('.map-canvas')).not.toBeNull()
    expect(container.querySelector('.map-canvas')?.textContent).toContain('城内')
    expect(container.querySelector('.map-canvas')?.textContent).toContain('默认入口：Tavern')
    expect(text).toContain('作用域：世界')
    expect(text).toContain('选中 0 项')
    expect(text).toContain('未保存操作 0 项')
    expect(text).toContain('版本 abcdef12')
    expect(text).toContain('本次尚未保存')
    expect(container.querySelector('[data-testid="diagnostics-badge"]')?.textContent?.trim()).toBe('1')
    expect(container.querySelector('[data-action="save-visual-positions"]')?.hasAttribute('disabled')).toBe(true)
  })

  it('filters the tree from the top bar search input without MapTree owning a search input', async () => {
    const { host: container } = await mountApp()
    const searchInput = container.querySelector<HTMLInputElement>('.topbar input')
    expect(searchInput).not.toBeNull()
    expect(container.querySelector('.left-pane input')).toBeNull()
    searchInput!.value = 'tavern'
    searchInput!.dispatchEvent(new Event('input', { bubbles: true }))
    await flushUi()
    expect(container.querySelectorAll('.tree-row')).toHaveLength(1)
    expect(container.querySelector('.left-pane')?.textContent).toContain('Tavern')
    searchInput!.value = ''
    searchInput!.dispatchEvent(new Event('input', { bubbles: true }))
    await flushUi()
    expect(container.querySelectorAll('.tree-row')).toHaveLength(3)
  })

  it('shows quick cards when empty, edit forms for selection, and read-only locked reasons', async () => {
    const { host: container } = await mountApp()
    const inspector = container.querySelector<HTMLElement>('.inspector')!
    expect(inspector.textContent).toContain('在左侧选择一个地点、区域或通道，或从这里开始。')
    expect(inspector.querySelector('[data-action="add-place"]')).not.toBeNull()
    expect(inspector.querySelector('[data-action="add-region"]')).not.toBeNull()
    expect(inspector.querySelector('[data-action="add-edge"]')).not.toBeNull()
    expect(inspector.querySelector('[data-action="open-route"]')).not.toBeNull()

    findTreeRow(container, 'Tavern').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushUi()
    const form = inspector.querySelector<HTMLElement>('.entity-form')!
    expect(form).not.toBeNull()
    expect(form.querySelector<HTMLInputElement>('[data-field="id"]')?.value).toBe('p1')
    expect(form.querySelector<HTMLInputElement>('[data-field="name"]')?.value).toBe('Tavern')
    expect(form.querySelector<HTMLInputElement>('[data-field="type"]')?.value).toBe('inn')
    expect(form.querySelector<HTMLInputElement>('[data-field="tags"]')?.value).toBe('safe')
    const selectedText = inspector.textContent ?? ''
    expect(selectedText).toContain('Tavern')
    expect(selectedText).toContain('mods/demo/maps/places/p1.toml')
    expect(selectedText).toContain('布局设置')

    findTreeRow(container, '城内').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushUi()
    expect(inspector.querySelector<HTMLElement>('.entity-form')).not.toBeNull()
    expect(inspector.textContent).toContain('默认入口')

    findTreeRow(container, 'Shop').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushUi()
    const lockedText = inspector.textContent ?? ''
    expect(lockedText).toContain('此文件已锁定，只能查看')
    expect(lockedText).toContain('文件来自只读来源')
    expect(
      inspector.querySelector<HTMLButtonElement>('[data-action="submit"]')?.disabled,
    ).toBe(true)
  })

  it('toggles undo/redo buttons and handles Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y shortcuts', async () => {
    const { host: container, store } = await mountApp()
    const undoButton = findButton(container, '撤销')
    const redoButton = findButton(container, '重做')
    expect(undoButton.disabled).toBe(true)
    expect(redoButton.disabled).toBe(true)
    store.addOperation(operation('new-place'))
    await flushUi()
    expect(undoButton.disabled).toBe(false)
    expect(redoButton.disabled).toBe(true)
    expect(container.textContent).toContain('未保存操作 1 项')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
    await flushUi()
    expect(store.operations).toHaveLength(0)
    expect(undoButton.disabled).toBe(true)
    expect(redoButton.disabled).toBe(false)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', ctrlKey: true, shiftKey: true, bubbles: true }))
    await flushUi()
    expect(store.operations).toHaveLength(1)
    expect(store.redoOperations).toHaveLength(0)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
    await flushUi()
    expect(store.operations).toHaveLength(0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }))
    await flushUi()
    expect(store.operations).toHaveLength(1)

    undoButton.click()
    await flushUi()
    expect(store.operations).toHaveLength(0)
    redoButton.click()
    await flushUi()
    expect(store.operations).toHaveLength(1)
  })

  it('toggles the diagnostics panel with severity, category, file, path, message and suggestion', async () => {
    const { host: container } = await mountApp()
    const toggle = findButton(container, '校验')
    expect(container.querySelector('.diagnostics-panel')).toBeNull()
    toggle.click()
    await flushUi()
    const panel = container.querySelector<HTMLElement>('.diagnostics-panel')
    expect(panel).not.toBeNull()
    const panelText = panel!.textContent ?? ''
    expect(panelText).toContain('错误')
    expect(panelText).toContain('编译')
    expect(panelText).toContain('mods/demo/maps/places/p1.toml')
    expect(panelText).toContain('places[0].name')
    expect(panelText).toContain('地点名称缺失')
    expect(panelText).toContain('请填写地点名称')
    toggle.click()
    await flushUi()
    expect(container.querySelector('.diagnostics-panel')).toBeNull()
  })

  it('navigates scopes from the tree and breadcrumb and updates footer state', async () => {
    const { host: container, store } = await mountApp()
    const regionRow = findTreeRow(container, '城内')
    regionRow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await flushUi()
    expect(store.scopeId).toBe('r1')
    const text = container.textContent ?? ''
    expect(text).toContain('作用域：城内')
    const worldButton = Array.from(container.querySelectorAll<HTMLButtonElement>('.breadcrumb button')).find(
      (button) => (button.textContent ?? '').includes('世界'),
    )
    expect(worldButton).not.toBeNull()
    worldButton!.click()
    await flushUi()
    expect(store.scopeId).toBeNull()

    store.addOperation(operation('new-place'))
    store.select({ kind: 'place', id: 'p1' })
    await flushUi()
    expect(container.textContent).toContain('选中 1 项')
    expect(container.textContent).toContain('未保存操作 1 项')
  })

  it('opens save preview with Ctrl+S and advertises the shortcut on the save button', async () => {
    const { host: container, store, fakeApi } = await mountApp()
    store.addOperation(operation('shortcut'))
    await flushUi()
    const saveButton = container.querySelector<HTMLButtonElement>('[data-action="open-preview"]')!
    expect(saveButton.getAttribute('title')).toContain('Ctrl+S')
    fakeApi.preview.mockResolvedValueOnce(impactPreview())
    const event = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(event)
    await flushUi()
    expect(event.defaultPrevented).toBe(true)
    expect(fakeApi.preview).toHaveBeenCalledTimes(1)
    const ctrlSavedOps = (fakeApi.preview.mock.calls[0]![1] as { operations: Array<{ op: string }> }).operations
    expect(ctrlSavedOps).toHaveLength(2)
    expect(ctrlSavedOps[0]).toEqual(operation('shortcut'))
    expect(ctrlSavedOps[1]!.op).toBe('update_layout')
    expect(container.querySelector('.preview-modal')).not.toBeNull()
  })

  it('does not preview on Ctrl+S with an empty operation stack or while workspace loading', async () => {
    const { host: container, store, fakeApi } = await mountApp()
    expect(store.operations).toHaveLength(0)
    const emptySave = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(emptySave)
    await flushUi()
    expect(emptySave.defaultPrevented).toBe(false)
    expect(fakeApi.preview).not.toHaveBeenCalled()
    expect(container.querySelector('.preview-modal')).toBeNull()

    store.addOperation(operation('one'))
    await flushUi()
    let resolveWorkspace!: (value: { ok: true; workspace: ModWorkspaceDto }) => void
    fakeApi.getWorkspace.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveWorkspace = resolve
      }),
    )
    const loading = store.reloadWorkspace({ preserveOperations: true })
    await flushUi()
    expect(store.loading).toBe(true)
    const loadingSave = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(loadingSave)
    await flushUi()
    expect(loadingSave.defaultPrevented).toBe(false)
    expect(fakeApi.preview).not.toHaveBeenCalled()
    resolveWorkspace({ ok: true, workspace: makeWorkspace() })
    await loading
    await flushUi()

    fakeApi.preview.mockResolvedValueOnce(impactPreview())
    const readySave = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(readySave)
    await flushUi()
    expect(readySave.defaultPrevented).toBe(true)
    expect(fakeApi.preview).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.preview-modal')).not.toBeNull()
  })

  it('suppresses global undo, redo and save shortcuts while preview is pending or a modal is open', async () => {
    const { host: container, store, fakeApi } = await mountApp()
    store.addOperation(operation('one'))
    await flushUi()
    let resolvePreview!: (value: PreviewResponse) => void
    fakeApi.preview.mockReturnValueOnce(
      new Promise<PreviewResponse>((resolve) => {
        resolvePreview = resolve
      }),
    )
    const savePending = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(savePending)
    await flushUi()
    expect(fakeApi.preview).toHaveBeenCalledTimes(1)
    expect(savePending.defaultPrevented).toBe(true)

    const undoPending = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(undoPending)
    await flushUi()
    expect(store.operations).toHaveLength(2)
    expect(undoPending.defaultPrevented).toBe(false)
    const secondSave = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(secondSave)
    expect(fakeApi.preview).toHaveBeenCalledTimes(1)
    expect(secondSave.defaultPrevented).toBe(false)

    resolvePreview(impactPreview())
    await flushUi()
    expect(container.querySelector('.preview-modal')).not.toBeNull()

    const undoModal = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(undoModal)
    await flushUi()
    expect(store.operations).toHaveLength(2)
    expect(undoModal.defaultPrevented).toBe(false)
    const redoModal = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(redoModal)
    expect(store.operations).toHaveLength(2)
    expect(redoModal.defaultPrevented).toBe(false)
    const saveModal = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(saveModal)
    expect(fakeApi.preview).toHaveBeenCalledTimes(1)
    expect(saveModal.defaultPrevented).toBe(false)

    container
      .querySelector<HTMLButtonElement>('.preview-modal [data-action="close"]')!
      .click()
    await flushUi()
    findButton(container, 'AI 助手').click()
    await flushUi()
    expect(container.querySelector('.ai-modal')).not.toBeNull()
    const undoAi = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(undoAi)
    await flushUi()
    expect(store.operations).toHaveLength(2)
    expect(undoAi.defaultPrevented).toBe(false)
  })

  it('leaves Ctrl+Z and Ctrl+S to editable inputs', async () => {
    const { host: container, store, fakeApi } = await mountApp()
    store.addOperation(operation('one'))
    await flushUi()
    const search = container.querySelector<HTMLInputElement>('.topbar input')!
    const saveInInput = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    search.dispatchEvent(saveInInput)
    await flushUi()
    expect(saveInInput.defaultPrevented).toBe(false)
    expect(fakeApi.preview).not.toHaveBeenCalled()

    const undoInInput = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    search.dispatchEvent(undoInInput)
    await flushUi()
    expect(undoInInput.defaultPrevented).toBe(false)
    expect(store.operations).toHaveLength(1)
  })

  it('removes the window keyboard listener when unmounted', async () => {
    const { store } = await mountApp()
    const undoSpy = vi.spyOn(store, 'undo')
    mountedApp!.unmount()
    mountedApp = null
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
    expect(undoSpy).not.toHaveBeenCalled()
  })

  it('renders readable error details and suggestions with an accessible dismiss button', async () => {
    const { host: container, store } = await mountApp()
    const errorResponse: ApiErrorResponse = {
      ok: false,
      code: 'conflict',
      message: '磁盘上的文件已发生变化',
      details: {
        conflictFiles: ['mods/demo/maps/places/p1.toml'],
        conflictCount: 1,
        huge: 'x'.repeat(5000),
      },
      suggestions: ['重新加载并保留操作', '检查外部修改'],
    }
    store.error = errorResponse
    await flushUi()
    const banner = container.querySelector<HTMLElement>('.error-banner')
    expect(banner).not.toBeNull()
    expect(banner!.getAttribute('role')).toBe('alert')
    expect(banner!.getAttribute('aria-label')).toBeTruthy()
    const text = banner!.textContent ?? ''
    expect(text).toContain('磁盘上的文件已发生变化')
    expect(text).toContain('conflict')
    expect(text).toContain('mods/demo/maps/places/p1.toml')
    expect(text).toContain('重新加载并保留操作')
    expect(text).toContain('检查外部修改')
    expect(text).not.toContain('x'.repeat(300))
    expect(text.length).toBeLessThan(1200)
    const dismiss = banner!.querySelector<HTMLButtonElement>('button')
    expect(dismiss).not.toBeNull()
    expect(dismiss!.getAttribute('aria-label')).toContain('关闭')
    dismiss!.click()
    await flushUi()
    expect(store.error).toBeNull()
    expect(container.querySelector('.error-banner')).toBeNull()
  })

  it('marks read-only mods in the mod selector', async () => {
    const bootstrap: BootstrapResponse = {
      ok: true,
      activeMod: 'demo',
      mods: [
        {
          modName: 'demo',
          displayLabel: '示例模组',
          metaId: 'demo',
          metaIdValid: true,
          startingLocation: 'p1',
          hasMaps: true,
        },
        {
          modName: 'readonly',
          displayLabel: '只读模组',
          metaId: null,
          metaIdValid: false,
          startingLocation: null,
          hasMaps: true,
        },
      ],
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    }
    const { host: container } = await mountApp({ bootstrap })
    const options = Array.from(
      container.querySelectorAll<HTMLOptionElement>('select[aria-label="选择模组"] option'),
    ).map((option) => (option.textContent ?? '').trim())
    expect(options).toContain('示例模组')
    expect(options).toContain('只读模组（只读）')
  })
})
