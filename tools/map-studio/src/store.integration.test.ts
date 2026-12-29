// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import App from './App.vue'
import { useStudioStore } from './store'
import { ApiClientError } from './api'
import type { StudioApiClient } from './api'
import type {
  AiPackRequest,
  AiPackResponse,
  AiParseResponse,
  ApplyResponse,
  BootstrapResponse,
  ImpactReport,
  ModWorkspaceDto,
  Operation,
  PreviewReadyResponse,
  PreviewResponse,
  RouteResponseDto,
} from './types'
import { layoutIdForScope } from './utils/layout-file'

function makeWorkspace(overrides: Partial<ModWorkspaceDto> = {}): ModWorkspaceDto {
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
      {
        file: 'mods/demo/maps/edges/e.toml',
        logicalPath: 'maps/edges/e.toml',
        category: 'edges',
        sha256: 'h4',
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
    edgeDeclarations: [
      {
        sourceFile: 'mods/demo/maps/edges/e.toml',
        sourceIndex: 0,
        id: 'e_decl',
        from: 'p1',
        to: 'p2',
        time_cost: 15,
        bidirectional: true,
        condition: null,
        blocked_message: null,
        expandedEdgeIds: ['e_decl:forward', 'e_decl:reverse'],
      },
    ],
    layouts: [],
    compiled: {
      nodes: [
        { kind: 'region', id: 'r1', name: '城内', type: 'district', tags: [], parent: null, defaultEntry: 'p1' },
        { kind: 'place', id: 'p1', name: 'Tavern', type: 'inn', tags: ['safe'], parent: 'r1' },
        { kind: 'place', id: 'p2', name: 'Shop', type: 'shop', tags: [], parent: 'r1' },
      ],
      edges: [
        {
          id: 'e_decl:forward',
          from: 'p1',
          to: 'p2',
          timeCost: 15,
          sourceFile: 'mods/demo/maps/edges/e.toml',
          declarationId: 'e_decl',
          direction: 'forward',
        },
        {
          id: 'e_decl:reverse',
          from: 'p2',
          to: 'p1',
          timeCost: 15,
          sourceFile: 'mods/demo/maps/edges/e.toml',
          declarationId: 'e_decl',
          direction: 'reverse',
        },
      ],
      layouts: [],
    },
    diagnostics: [],
    manifest: { files: [], directories: [] },
    ...overrides,
  }
}

const emptyImpact: ImpactReport = {
  nodes: [],
  edges: [],
  defaultEntries: [],
  placeReferences: [],
  layoutReferences: [],
  requiresConfirmation: false,
  suggestedCleanupOperations: [],
}

function upsertPlaceOp(id: string, targetFile = 'maps/places/p1.toml'): Operation {
  return {
    op: 'upsert_place',
    targetFile,
    place: { id, name: id, type: 'inn', tags: [], parent: null, access_condition: null },
  }
}

function readyPreview(
  previewId = 'preview-1',
  overrides: Partial<PreviewReadyResponse> = {},
): PreviewReadyResponse {
  return {
    ok: true,
    status: 'ready',
    previewId,
    expiresAt: 5000,
    label: null,
    operations: [],
    summary: {
      operationCount: 1,
      addedFiles: 0,
      modifiedFiles: 1,
      deletedFiles: 0,
      errorCount: 0,
      warningCount: 0,
    },
    impact: emptyImpact,
    files: [
      {
        file: 'mods/demo/maps/places/p1.toml',
        status: 'modified',
        oldSha256: 'old',
        newSha256: 'new',
        oldText: '[[places]]\nid = "p1"\n',
        newText: '[[places]]\nid = "p1"\nname = "Updated"\n',
        unifiedDiff:
          '--- a/mods/demo/maps/places/p1.toml\n+++ b/mods/demo/maps/places/p1.toml\n@@ -1,2 +1,3 @@\n [[places]]\n id = "p1"\n+name = "Updated"\n',
        canonicalized: false,
      },
    ],
    diagnostics: [],
    manifest: { files: [], directories: [] },
    ...overrides,
  }
}

function impactRequired(impact: Partial<ImpactReport> = {}): PreviewResponse {
  return {
    ok: true,
    status: 'impact_required',
    impact: { ...emptyImpact, ...impact },
    diagnostics: [],
    previewId: null,
  }
}

function applyResponse(workspace: ModWorkspaceDto): ApplyResponse {
  return {
    ok: true,
    modName: workspace.modName,
    appliedAt: 987654,
    files: [],
    backupId: 'backup-1',
    logId: 'log-1',
    manifest: { files: [], directories: [] },
    workspace,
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

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flushUi(rounds = 2): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await Promise.resolve()
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
  }
}

let mountedApp: ReturnType<typeof createApp> | null = null
let host: HTMLDivElement | null = null

async function mountIntegration(options: { workspace?: ModWorkspaceDto } = {}) {
  host = document.createElement('div')
  document.body.appendChild(host)
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useStudioStore()
  const workspace = options.workspace ?? makeWorkspace()
  const fake = makeFakeApi(workspace)
  store.configureApi(fake as unknown as StudioApiClient)
  const app = createApp(App)
  app.use(pinia)
  app.mount(host)
  mountedApp = app
  await flushUi()
  return { host, store, fake, workspace, pinia }
}

function setValue(
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): void {
  element.value = value
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
  const exact = buttons.find((button) => (button.textContent ?? '').trim() === text)
  if (exact) return exact
  const found = buttons.find((button) => (button.textContent ?? '').includes(text))
  if (!found) throw new Error(`button not found: ${text}`)
  return found
}

function findAction<T extends HTMLElement = HTMLButtonElement>(
  container: ParentNode,
  action: string,
): T {
  const found = container.querySelector<T>(`[data-action="${action}"]`)
  if (!found) throw new Error(`action not found: ${action}`)
  return found
}

function click(el: Element): void {
  ;(el as HTMLElement).click()
}

function firePointer(el: Element, type: string, clientX: number, clientY: number): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    button: 0,
  })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  el.dispatchEvent(event)
}

afterEach(() => {
  mountedApp?.unmount()
  mountedApp = null
  host?.remove()
  host = null
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('Map Studio store/App integration', () => {
  it('edits a place through InspectorPanel into a complete upsert operation and supports undo/redo', async () => {
    const { host: container, store, fake } = await mountIntegration()
    const row = Array.from(container.querySelectorAll<HTMLElement>('.tree-row')).find((item) =>
      (item.textContent ?? '').includes('Tavern'),
    )!
    click(row)
    await flushUi()
    const form = container.querySelector<HTMLElement>('.inspector .entity-form')!
    expect(form).not.toBeNull()
    setValue(form.querySelector<HTMLInputElement>('[data-field="name"]')!, 'Updated Tavern')
    setValue(form.querySelector<HTMLInputElement>('[data-field="tags"]')!, 'safe, cozy')
    click(findAction(form, 'submit'))
    await flushUi()
    expect(store.operations).toHaveLength(1)
    expect(store.operations[0]).toEqual({
      op: 'upsert_place',
      targetFile: 'maps/places/p1.toml',
      place: {
        id: 'p1',
        name: 'Updated Tavern',
        type: 'inn',
        tags: ['safe', 'cozy'],
        parent: 'r1',
        access_condition: null,
      },
    })
    expect(store.selection).toEqual({ kind: 'place', id: 'p1' })
    expect(fake.preview).not.toHaveBeenCalled()
    expect(container.querySelector('.studio-shell')?.textContent).toContain('预览并保存 (1)')

    store.undo()
    await flushUi()
    expect(store.operations).toEqual([])
    expect(store.redoOperations).toHaveLength(1)
    expect(container.querySelector('.studio-shell')?.textContent).toContain('预览并保存 (0)')
    store.redo()
    await flushUi()
    expect(store.operations).toHaveLength(1)
  })

  it('shows quick action cards and read-only reasons for locked files', async () => {
    const { host: container } = await mountIntegration()
    const inspector = container.querySelector<HTMLElement>('.inspector')!
    expect(inspector.textContent).toContain('添加地点')
    expect(inspector.textContent).toContain('添加区域')
    expect(inspector.textContent).toContain('添加通道')
    expect(inspector.textContent).toContain('试算路线')
    expect(inspector.textContent).toContain('结构提示')

    const shopRow = Array.from(container.querySelectorAll<HTMLElement>('.tree-row')).find((item) =>
      (item.textContent ?? '').includes('Shop'),
    )!
    click(shopRow)
    await flushUi()
    expect(inspector.textContent).toContain('此文件已锁定，只能查看')
    expect(inspector.textContent).toContain('文件来自只读来源')
    const submit = inspector.querySelector<HTMLButtonElement>('[data-action="submit"]')!
    expect(submit.disabled).toBe(true)
  })

  it('opens preview only after awaiting generation and applies a ready preview', async () => {
    const { host: container, store, fake, workspace } = await mountIntegration()
    store.addOperations([upsertPlaceOp('p1')])
    await flushUi()
    let resolvePreview!: (value: PreviewResponse) => void
    fake.preview.mockReturnValueOnce(
      new Promise<PreviewResponse>((resolve) => {
        resolvePreview = resolve
      }),
    )
    click(findAction(container, 'open-preview'))
    await flushUi(1)
    expect(container.querySelector('.preview-modal')).toBeNull()
    expect(container.querySelector('.topbar-pending')?.textContent).toContain('正在生成预览')
    expect(fake.preview.mock.calls[0]![1]).toEqual({
      operations: [upsertPlaceOp('p1'), expect.objectContaining({ op: 'update_layout' })],
    })

    resolvePreview(readyPreview('preview-apply'))
    await flushUi()
    const modal = container.querySelector<HTMLElement>('.preview-modal')!
    expect(modal).not.toBeNull()
    expect(modal.textContent).toContain('等待确认')
    expect(modal.textContent).not.toContain('尚未生成预览')

    const nextWorkspace = makeWorkspace({ version: 'next-version' })
    fake.apply.mockResolvedValueOnce(applyResponse(nextWorkspace))
    click(findAction(modal, 'apply'))
    await flushUi()
    expect(fake.apply).toHaveBeenCalledWith('demo', { previewId: 'preview-apply' })
    expect(container.querySelector('.preview-modal')).toBeNull()
    expect(store.operations).toEqual([])
    expect(store.redoOperations).toEqual([])
    expect(store.preview).toBeNull()
    expect(store.previewOperations).toEqual([])
    expect(store.previewOverrideOperations).toBeNull()
    expect(store.pendingImpactOperation).toBeNull()
    expect(store.layoutOverrides).toEqual({})
    expect(store.workspace?.version).toBe(nextWorkspace.version)
    expect(store.lastSavedAt).toBe(987654)
    expect(store.workspace).not.toBe(workspace)
    expect(container.querySelector('.studio-toast')?.textContent).toContain('已保存到磁盘')
  })

  it('runs the delete impact flow and requires explicit confirmation before apply', async () => {
    const { host: container, store, fake } = await mountIntegration()
    const row = Array.from(container.querySelectorAll<HTMLElement>('.tree-row')).find((item) =>
      (item.textContent ?? '').includes('Tavern'),
    )!
    click(row)
    await flushUi()

    const cleanupOp: Operation = {
      op: 'delete_edge_declaration',
      sourceFile: 'maps/edges/e.toml',
      baseId: 'e_decl',
    }
    const deleteImpact = impactRequired({
      requiresConfirmation: true,
      nodes: [{ id: 'p1', kind: 'place', action: 'delete' }],
      suggestedCleanupOperations: [cleanupOp],
    })
    fake.preview.mockResolvedValueOnce(deleteImpact)
    click(findAction(container.querySelector<HTMLElement>('.inspector .entity-form')!, 'delete'))
    await flushUi()
    expect(fake.preview).toHaveBeenCalledTimes(1)
    expect(fake.preview.mock.calls[0]![1]).toEqual({
      operations: [
        {
          op: 'delete_node',
          nodeId: 'p1',
          childDisposition: { kind: 'reparent', parentId: 'r1' },
          allowEdgeCascade: false,
        },
      ],
    })
    const modal = container.querySelector<HTMLElement>('.preview-modal')!
    expect(modal).not.toBeNull()
    expect(modal.textContent).toContain('需要确认影响')
    expect(modal.textContent).toContain('delete_edge_declaration')
    expect(findAction<HTMLButtonElement>(modal, 'confirm-impact').disabled).toBe(true)
    expect(findAction(modal, 'accept-impact').textContent).toContain('确认删除并加入操作栈')

    click(findAction(modal, 'accept-impact'))
    await flushUi()
    expect(container.querySelector('.preview-modal')).toBeNull()
    expect(fake.preview).toHaveBeenCalledTimes(1)
    expect(store.operations).toEqual([
      {
        op: 'delete_node',
        nodeId: 'p1',
        childDisposition: { kind: 'reparent', parentId: 'r1' },
        allowEdgeCascade: false,
      },
      cleanupOp,
    ])

    fake.preview.mockResolvedValueOnce(
      impactRequired({
        requiresConfirmation: true,
        nodes: [{ id: 'p1', kind: 'place', action: 'delete' }],
      }),
    )
    click(findAction(container, 'open-preview'))
    await flushUi()
    expect(fake.preview).toHaveBeenCalledTimes(2)
    expect(fake.preview.mock.calls[1]![1]).toEqual({
      operations: store.operations,
    })
    const saveModal = container.querySelector<HTMLElement>('.preview-modal')!
    expect(findAction<HTMLButtonElement>(saveModal, 'confirm-impact').disabled).toBe(false)

    fake.preview.mockResolvedValueOnce(readyPreview('ready-delete'))
    click(findAction(saveModal, 'confirm-impact'))
    await flushUi()
    expect(fake.preview).toHaveBeenCalledTimes(3)
    expect(fake.preview.mock.calls[2]![1]).toEqual({
      operations: store.operations,
      confirmImpact: true,
    })
    expect(container.querySelector('.preview-modal')?.textContent).toContain('等待确认')

    fake.apply.mockResolvedValueOnce(applyResponse(makeWorkspace({ version: 'after-delete' })))
    click(findAction(container.querySelector<HTMLElement>('.preview-modal')!, 'apply'))
    await flushUi()
    expect(store.operations).toEqual([])
    expect(container.querySelector('.preview-modal')).toBeNull()
  })

  it('keeps save-context cleanup isolated from a stale pending delete', async () => {
    const { host: container, store, fake } = await mountIntegration()
    const cleanupOp: Operation = {
      op: 'delete_edge_declaration',
      sourceFile: 'maps/edges/e.toml',
      baseId: 'e_decl',
    }
    const normalOp = upsertPlaceOp('p1')
    const staleDelete: Operation = {
      op: 'delete_node',
      nodeId: 'p2',
      childDisposition: { kind: 'reparent', parentId: null },
      allowEdgeCascade: false,
    }
    store.addOperations([normalOp])
    store.pendingImpactOperation = staleDelete
    await flushUi()

    fake.preview.mockResolvedValueOnce(
      impactRequired({
        requiresConfirmation: true,
        suggestedCleanupOperations: [cleanupOp],
      }),
    )
    click(findAction(container, 'open-preview'))
    await flushUi()
    expect(store.pendingImpactOperation).toBeNull()
    const modal = container.querySelector<HTMLElement>('.preview-modal')!
    let resolveCleanupPreview!: (value: PreviewResponse) => void
    fake.preview.mockReturnValueOnce(
      new Promise<PreviewResponse>((resolve) => {
        resolveCleanupPreview = resolve
      }),
    )
    click(findAction(modal, 'accept-impact'))
    await flushUi(1)
    const loadingModal = container.querySelector<HTMLElement>('.preview-modal')!
    expect(loadingModal.textContent).toContain('正在生成预览')
    expect(loadingModal.textContent).not.toContain('尚未生成预览')
    resolveCleanupPreview(readyPreview('after-cleanup'))
    await flushUi()
    expect(store.operations).toEqual([normalOp, expect.objectContaining({ op: 'update_layout' }), cleanupOp])
    expect(store.pendingImpactOperation).toBeNull()
    expect(fake.preview.mock.calls[1]![1]).toEqual({ operations: store.operations })
    expect(container.querySelector('.preview-modal')).not.toBeNull()
  })

  it('keeps the modal open on apply 409 conflict and reloads while preserving operations', async () => {
    const { host: container, store, fake, workspace } = await mountIntegration()
    const op = upsertPlaceOp('p1')
    store.addOperations([op])
    await flushUi()
    fake.preview.mockResolvedValueOnce(readyPreview('conflict-preview'))
    click(findAction(container, 'open-preview'))
    await flushUi()
    fake.apply.mockRejectedValueOnce(
      new ApiClientError(409, 'conflict', '输入文件已发生变化，请重新加载并预览', {
        conflictFiles: ['mods/demo/meta.toml'],
      }),
    )
    click(findAction(container.querySelector<HTMLElement>('.preview-modal')!, 'apply'))
    await flushUi()
    const modal = container.querySelector<HTMLElement>('.preview-modal')!
    expect(modal).not.toBeNull()
    expect(store.error).toMatchObject({ ok: false, code: 'conflict' })
    expect(store.conflictFiles).toEqual(['mods/demo/meta.toml'])
    expect(store.preview).toBeNull()
    expect(store.operations).toHaveLength(2)
    expect(store.operations[0]).toEqual(op)
    expect(store.operations[1]).toMatchObject({ op: 'update_layout' })
    expect(store.applying).toBe(false)
    expect(modal.textContent).toContain('mods/demo/meta.toml')
    expect(modal.textContent).toContain('重新加载并保留操作栈')

    const fresh = makeWorkspace({ version: 'reloaded-version' })
    fake.getWorkspace.mockResolvedValueOnce({ ok: true, workspace: fresh })
    click(findAction(modal, 'reload'))
    await flushUi()
    expect(fake.getWorkspace).toHaveBeenCalledTimes(2)
    expect(container.querySelector('.preview-modal')).toBeNull()
    expect(store.operations).toHaveLength(2)
    expect(store.operations[0]).toEqual(op)
    expect(store.operations[1]).toMatchObject({ op: 'update_layout' })
    expect(store.layoutOverrides.r1).toBeDefined()
    expect(store.conflictFiles).toEqual([])
    expect(store.error).toBeNull()
    expect(store.workspace?.version).toBe(fresh.version)
    expect(workspace.version).toBe('abcdef1234567890')
    expect(container.querySelector('.studio-toast')?.textContent).toBe(
      '已重新加载，操作栈已保留，可再次预览',
    )
  })

  it('shows canonicalization and error states in the save modal', async () => {
    const { host: container, store, fake } = await mountIntegration()
    store.addOperations([upsertPlaceOp('p1')])
    await flushUi()
    const canonical = readyPreview('canonical-preview', {
      files: [
        {
          file: 'mods/demo/maps/places/p1.toml',
          status: 'modified',
          oldSha256: 'old',
          newSha256: 'new',
          oldText: '# keep this comment\n[[places]]\nid = "p1"\n',
          newText: '[[places]]\nid = "p1"\nname = "Updated"\n',
          unifiedDiff:
            '--- a/mods/demo/maps/places/p1.toml\n+++ b/mods/demo/maps/places/p1.toml\n@@ -1,3 +1,3 @@\n-# keep this comment\n [[places]]\n id = "p1"\n+name = "Updated"\n',
          canonicalized: true,
        },
      ],
    })
    fake.preview.mockResolvedValueOnce(canonical)
    click(findAction(container, 'open-preview'))
    await flushUi()
    const modal = container.querySelector<HTMLElement>('.preview-modal')!
    expect(modal.querySelector('.canonical-banner')?.textContent).toContain('规范格式重写')
    expect(modal.querySelector('.canonical-comment-warning')?.textContent).toContain('注释')
    click(findAction(modal, 'close'))
    await flushUi()
    expect(store.preview).toBeNull()

    fake.preview.mockRejectedValueOnce(
      new ApiClientError(422, 'validation_failed', '操作校验失败', {
        issues: [{ path: 'place.id', reason: '必填' }],
      }, ['请修正操作']),
    )
    click(findAction(container, 'open-preview'))
    await flushUi()
    expect(container.querySelector('.preview-modal')).toBeNull()
    const banner = container.querySelector<HTMLElement>('.error-banner')
    expect(banner).not.toBeNull()
    expect(banner!.textContent).toContain('操作校验失败')
    expect(banner!.textContent).toContain('请修正操作')

    fake.preview.mockRejectedValueOnce(new Error('network exploded'))
    const failed = await store.buildPreview(false)
    expect(failed).toBeNull()
    expect(store.error).toEqual({
      ok: false,
      code: 'internal_error',
      message: 'network exploded',
    })
  })

  it('records canvas layout drag as update_layout and previews visual positions with label', async () => {
    const { host: container, store, fake } = await mountIntegration()
    store.setScope('r1')
    await flushUi()
    const svg = container.querySelector<SVGSVGElement>('.map-canvas')!
    svg.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 1000,
        bottom: 620,
        width: 1000,
        height: 620,
        toJSON: () => ({}),
      }) as DOMRect
    container.querySelector<HTMLButtonElement>('button[aria-label="重置缩放"]')!.click()
    await flushUi()
    const before = store.layoutPositions.p1
    expect(before).toBeDefined()
    const node = container.querySelector('.map-canvas [data-node-id="p1"]')!
    firePointer(node, 'pointerdown', 200, 124)
    firePointer(svg, 'pointermove', 300, 186)
    firePointer(svg, 'pointerup', 300, 186)
    await flushUi()

    const layoutOperation = store.operations.at(-1)
    expect(layoutOperation?.op).toBe('update_layout')
    if (!layoutOperation || layoutOperation.op !== 'update_layout') throw new Error('missing layout op')
    expect(layoutOperation.targetFile).toMatch(/^maps\/layout\/[A-Za-z0-9][A-Za-z0-9._-]*\.toml$/)
    const expectedX = Math.min(1 - before.w, Math.round((before.x + 0.1) * 1_000_000) / 1_000_000)
    const expectedY = Math.min(1 - before.h, Math.round((before.y + 0.1) * 1_000_000) / 1_000_000)
    expect(layoutOperation.layout).toEqual({
      zoom_levels: 1,
      nodes: [
        { place: 'p1', x: expectedX, y: expectedY, w: before.w, h: before.h },
      ],
    })
    expect(store.layoutOverrides.p1).toMatchObject({ x: expectedX, y: expectedY })
    expect(store.layoutPositions.p1).toMatchObject({ x: expectedX, y: expectedY })
    expect(container.querySelector('.layout-pending')?.textContent).toContain('视觉位置待保存')

    fake.preview.mockResolvedValueOnce(readyPreview('visual-preview'))
    click(findAction(container, 'save-visual-positions'))
    await flushUi()
    expect(fake.preview).toHaveBeenCalledWith('demo', {
      operations: store.operations,
      label: '视觉位置',
    })
    const modal = container.querySelector<HTMLElement>('.preview-modal')!
    expect(modal).not.toBeNull()
    expect(store.previewOperations).toEqual(store.operations)
  })

  it('disables layout editing when the target layout file is locked or the mod is read-only', async () => {
    const layoutFile = `maps/layout/${layoutIdForScope('r1')}.toml`
    const workspace = makeWorkspace({
      mapFiles: [
        ...makeWorkspace().mapFiles,
        {
          file: `mods/demo/${layoutFile}`,
          logicalPath: layoutFile,
          category: 'layout',
          sha256: 'h5',
          originalText: '',
          locked: true,
          lockedReason: '布局文件已锁定',
        },
      ],
    })
    const { store } = await mountIntegration({ workspace })
    store.setScope('r1')
    await flushUi()
    expect(store.canEditLayout).toBe(false)

    store.setScope(null)
    await flushUi()
    expect(store.canEditLayout).toBe(true)

    const readOnly = makeWorkspace({ metaIdValid: false })
    mountedApp?.unmount()
    mountedApp = null
    host?.remove()
    host = null
    const second = await mountIntegration({ workspace: readOnly })
    expect(second.store.canEditLayout).toBe(false)
    expect(second.host.querySelector<HTMLElement>('.inspector')?.textContent).toContain(
      'meta_id_mismatch',
    )
    expect(second.host.querySelector<HTMLButtonElement>('[aria-label="新建地点"]')?.disabled).toBe(
      true,
    )
  })

  it('routes through RouteTesterPanel and locates edges into the inspector while keeping highlight', async () => {
    const { host: container, store, fake } = await mountIntegration()
    click(buttonByText(container, '路线试算'))
    await flushUi()
    const panel = container.querySelector<HTMLElement>('.route-panel')!
    expect(panel).not.toBeNull()
    setValue(panel.querySelector<HTMLInputElement>('#route-from')!, 'p1')
    setValue(panel.querySelector<HTMLInputElement>('#route-target')!, 'p2')
    const routeResponse: RouteResponseDto = {
      ok: true,
      result: {
        ok: true,
        actorId: 'player',
        atMinutes: 480,
        from: 'p1',
        fromName: 'Tavern',
        target: 'p2',
        targetName: 'Shop',
        destination: 'p2',
        destinationName: 'Shop',
        totalMinutes: 15,
        legs: [
          {
            edgeId: 'e_decl:forward',
            from: 'p1',
            fromName: 'Tavern',
            to: 'p2',
            toName: 'Shop',
            timeCost: 15,
          },
        ],
      },
    }
    fake.route.mockResolvedValueOnce(routeResponse)
    click(panel.querySelector<HTMLButtonElement>('button[type="submit"]')!)
    await flushUi()
    expect(fake.route).toHaveBeenCalledWith({
      modName: 'demo',
      from: 'p1',
      target: 'p2',
      atMinutes: 480,
      actorId: 'player',
    })
    expect(store.routeResult).toEqual(routeResponse)
    expect(store.routeHighlight.highlightedEdgeIds).toEqual(['e_decl:forward'])

    click(panel.querySelector<HTMLElement>('.leg-item')!)
    await flushUi()
    expect(store.scopeId).toBe('p1')
    expect(store.selection).toEqual({ kind: 'edge', id: 'e_decl:forward' })
    expect(store.activeRouteEdgeId).toBe('e_decl:forward')
    expect(store.routeResult).not.toBeNull()
    expect(store.routeHighlight.activeLegEdgeId).toBe('e_decl:forward')
    expect(container.querySelector('.inspector .inspector-panel')).not.toBeNull()
    const edgeForm = container.querySelector<HTMLElement>('.inspector .entity-form')!
    expect(edgeForm).not.toBeNull()
    expect(edgeForm.querySelector<HTMLInputElement>('[data-field="id"]')?.value).toBe('e_decl')
    expect(edgeForm.textContent).toContain('e_decl:forward')
  })

  it('creates a new place from the inspector quick card and header create actions', async () => {
    const { host: container, store } = await mountIntegration()
    const inspector = container.querySelector<HTMLElement>('.inspector')!
    click(inspector.querySelector('[data-action="add-place"]')!)
    await flushUi()
    const form = inspector.querySelector<HTMLElement>('.entity-form')!
    expect(form).not.toBeNull()
    expect(inspector.textContent).toContain('新建地点')
    setValue(form.querySelector<HTMLInputElement>('[data-field="id"]')!, 'new_place')
    setValue(form.querySelector<HTMLInputElement>('[data-field="name"]')!, 'New Place')
    setValue(form.querySelector<HTMLInputElement>('[data-field="type"]')!, 'room')
    click(findAction(form, 'submit'))
    await flushUi()
    expect(store.operations).toHaveLength(1)
    expect(store.operations[0]).toMatchObject({
      op: 'upsert_place',
      targetFile: 'maps/places/new.toml',
      place: {
        id: 'new_place',
        name: 'New Place',
        type: 'room',
        parent: null,
      },
    })

    const headerCreate = Array.from(inspector.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.getAttribute('aria-label') === '新建通道',
    )!
    headerCreate.click()
    await flushUi()
    expect(inspector.textContent).toContain('新建通道')
    expect(inspector.querySelector<HTMLElement>('.entity-form')).not.toBeNull()
  })

  it('generates an AI pack, parses operations, and previews them without confirmImpact or alerts', async () => {
    const alertSpy = vi.fn()
    const originalAlert = (window as unknown as { alert?: unknown }).alert
    ;(window as unknown as { alert: unknown }).alert = alertSpy
    const { host: container, store, fake } = await mountIntegration()
    const pack: AiPackResponse = {
      ok: true,
      markdown: '# task pack\n原始文件原文',
      suggestedFilename: 'map-studio-task-pack.md',
      includedNodeIds: ['p1'],
      includedEdgeIds: [],
    }
    const aiOperation = upsertPlaceOp('ai_place', 'maps/places/ai_place.toml')
    const parsed: AiParseResponse = {
      ok: true,
      summary: 'AI summary',
      operations: [aiOperation],
      warnings: [],
    }
    fake.aiPack.mockResolvedValueOnce(pack)
    click(buttonByText(container, 'AI 助手'))
    await flushUi()
    const modal = container.querySelector<HTMLElement>('.ai-modal')!
    expect(modal).not.toBeNull()
    setValue(modal.querySelector<HTMLTextAreaElement>('#ai-user-text')!, '添加一个地点')
    await flushUi(1)
    click(buttonByText(modal, '生成任务包'))
    await flushUi()
    const packRequest = fake.aiPack.mock.calls[0]![0] as AiPackRequest
    expect(packRequest).toEqual({
      modName: 'demo',
      userText: '添加一个地点',
      selection: {
        selectedNodeIds: [],
        selectedEdgeIds: [],
        scopeId: null,
        includeRelatedEdges: true,
        includeDiagnostics: false,
      },
    })

    click(modal.querySelector<HTMLButtonElement>('#ai-tab-import')!)
    await flushUi(1)
    fake.aiParse.mockResolvedValueOnce(parsed)
    setValue(modal.querySelector<HTMLTextAreaElement>('#ai-parse-text')!, '{"operations":[]}')
    await flushUi(1)
    click(buttonByText(modal, '解析 AI 结果'))
    await flushUi()
    expect(fake.aiParse).toHaveBeenCalledWith({ text: '{"operations":[]}' })
    expect(modal.textContent).toContain('AI summary')

    fake.preview.mockResolvedValueOnce(readyPreview('ai-preview'))
    click(buttonByText(modal, '加入操作栈并预览'))
    await flushUi()
    expect(container.querySelector('.ai-modal')).toBeNull()
    expect(store.operations).toEqual([aiOperation])
    expect(fake.preview).toHaveBeenCalledWith('demo', { operations: [aiOperation] })
    expect(fake.preview.mock.calls[0]![1]).not.toHaveProperty('confirmImpact')
    expect(container.querySelector('.preview-modal')).not.toBeNull()
    expect(alertSpy).not.toHaveBeenCalled()
    if (originalAlert === undefined) {
      delete (window as unknown as { alert?: unknown }).alert
    } else {
      ;(window as unknown as { alert: unknown }).alert = originalAlert
    }
  })

  it('edits layout settings in LayoutInspector with explicit null clears', async () => {
    const layoutId = layoutIdForScope('r1')
    const layoutFile = `mods/demo/maps/layout/${layoutId}.toml`
    const existingLayout = {
      id: layoutId,
      file: layoutFile,
      background: 'bg.png',
      zoomLevels: 3,
      nodes: [{ place: 'p1', x: 0.2, y: 0.2, w: 0.18, h: 0.08, zoom: [1, 2] as [number, number] }],
      links: [],
    }
    const workspace = makeWorkspace({
      layouts: [existingLayout],
      compiled: {
        nodes: makeWorkspace().compiled.nodes,
        edges: makeWorkspace().compiled.edges,
        layouts: [existingLayout],
      },
      mapFiles: [
        ...makeWorkspace().mapFiles,
        {
          file: layoutFile,
          logicalPath: `maps/layout/${layoutId}.toml`,
          category: 'layout',
          sha256: 'h5',
          originalText: '',
          locked: false,
          lockedReason: null,
        },
      ],
    })
    const { host: container, store } = await mountIntegration({ workspace })
    // Select a place so the layout inspector's per-node controls appear.
    const row = Array.from(container.querySelectorAll<HTMLElement>('.tree-row')).find((item) =>
      (item.textContent ?? '').includes('Tavern'),
    )!
    click(row)
    await flushUi()
    store.setScope('r1')
    await flushUi()
    const targetFile = `maps/layout/${layoutId}.toml`
    const inspector = container.querySelector<HTMLElement>('.layout-inspector')!
    expect(inspector).not.toBeNull()
    expect(inspector.textContent).toContain(targetFile)
    expect(inspector.querySelector<HTMLInputElement>('#layout-background')?.value).toBe('bg.png')
    expect(inspector.querySelector<HTMLInputElement>('#layout-node-x')?.value).toBe('0.2')

    click(findAction(inspector, 'clear-background'))
    await flushUi()
    const bgOp = store.operations.at(-1)
    expect(bgOp).toEqual({
      op: 'update_layout',
      targetFile,
      layout: { background: null },
    })

    const zoomLevelsInput = inspector.querySelector<HTMLInputElement>('#layout-zoom-levels')!
    setValue(zoomLevelsInput, '4')
    click(findAction(inspector, 'apply-zoom-levels'))
    await flushUi()
    expect(store.operations.at(-1)).toEqual({
      op: 'update_layout',
      targetFile,
      layout: { zoom_levels: 4 },
    })

    setValue(inspector.querySelector<HTMLInputElement>('#layout-node-zoom-min')!, '')
    setValue(inspector.querySelector<HTMLInputElement>('#layout-node-zoom-max')!, '')
    setValue(inspector.querySelector<HTMLInputElement>('#layout-node-h')!, '0.12')
    click(findAction(inspector, 'apply-node'))
    await flushUi()
    expect(store.operations.at(-1)).toEqual({
      op: 'update_layout',
      targetFile,
      layout: { nodes: [{ place: 'p1', x: 0.2, y: 0.2, w: 0.18, h: 0.12 }] },
    })

    click(findAction(inspector, 'clear-node-zoom'))
    await flushUi()
    expect(store.operations.at(-1)).toEqual({
      op: 'update_layout',
      targetFile,
      layout: { nodes: [{ place: 'p1', zoom: null }] },
    })
  })

  it('does not open a save modal for a stale in-flight preview and keeps edits made meanwhile', async () => {
    const { host: container, store, fake } = await mountIntegration()
    store.addOperation(upsertPlaceOp('p1'))
    await flushUi()
    const slow = deferred<PreviewResponse>()
    fake.preview.mockReturnValueOnce(slow.promise)
    click(findAction(container, 'open-preview'))
    await flushUi(1)
    expect(container.querySelector('.preview-modal')).toBeNull()

    const editB = upsertPlaceOp('p2', 'maps/places/p2.toml')
    store.addOperation(editB)
    await flushUi()
    slow.resolve(readyPreview('stale-save', { operations: [upsertPlaceOp('p1')] }))
    await flushUi()

    expect(container.querySelector('.preview-modal')).toBeNull()
    expect(store.preview).toBeNull()
    expect(store.previewOperations).toEqual([])
    expect(store.previewedOperationIndices).toEqual([])
    expect(store.operations).toEqual([
      upsertPlaceOp('p1'),
      expect.objectContaining({ op: 'update_layout' }),
      editB,
    ])
    expect(container.querySelector('.topbar-pending')).toBeNull()
  })

  it('does not open a delete impact modal for a stale preview and clears pending after edits', async () => {
    const { host: container, store, fake } = await mountIntegration()
    const initial = upsertPlaceOp('initial')
    store.addOperation(initial)
    await flushUi()
    const row = Array.from(container.querySelectorAll<HTMLElement>('.tree-row')).find((item) =>
      (item.textContent ?? '').includes('Tavern'),
    )!
    click(row)
    await flushUi()

    const slow = deferred<PreviewResponse>()
    fake.preview.mockReturnValueOnce(slow.promise)
    const form = container.querySelector<HTMLElement>('.inspector .entity-form')!
    click(findAction(form, 'delete'))
    await flushUi(1)
    expect(store.pendingImpactOperation).not.toBeNull()
    expect(container.querySelector('.preview-modal')).toBeNull()

    const next = upsertPlaceOp('next')
    store.addOperation(next)
    await flushUi()
    expect(store.pendingImpactOperation).toBeNull()

    slow.resolve(
      impactRequired({
        requiresConfirmation: true,
        nodes: [{ id: 'p1', kind: 'place', action: 'delete' }],
      }),
    )
    await flushUi()

    expect(container.querySelector('.preview-modal')).toBeNull()
    expect(store.pendingImpactOperation).toBeNull()
    expect(store.preview).toBeNull()
    expect(store.operations).toEqual([initial, next])
    expect(store.operations.some((operation) => operation.op === 'delete_node')).toBe(false)
  })

  it('keeps the modal open while previewing after accepting cleanup so Escape cannot discard it', async () => {
    const { host: container, store, fake } = await mountIntegration()
    const cleanupOp: Operation = {
      op: 'delete_edge_declaration',
      sourceFile: 'maps/edges/e.toml',
      baseId: 'e_decl',
    }
    store.addOperation(upsertPlaceOp('p1'))
    await flushUi()
    fake.preview.mockResolvedValueOnce(
      impactRequired({
        requiresConfirmation: true,
        suggestedCleanupOperations: [cleanupOp],
      }),
    )
    click(findAction(container, 'open-preview'))
    await flushUi()
    const modal = container.querySelector<HTMLElement>('.preview-modal')!
    const slow = deferred<PreviewResponse>()
    fake.preview.mockReturnValueOnce(slow.promise)
    click(findAction(modal, 'accept-impact'))
    await flushUi(1)
    expect(container.querySelector('.preview-modal')).not.toBeNull()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushUi(1)
    expect(container.querySelector('.preview-modal')).not.toBeNull()
    slow.resolve(readyPreview('after-cleanup'))
    await flushUi()
    expect(container.querySelector('.preview-modal')).not.toBeNull()
  })

  it('visual-only save previews only update_layout operations and keeps place edits for normal save', async () => {
    const { host: container, store, fake } = await mountIntegration()
    const placeOp = upsertPlaceOp('p1')
    const layoutOperation: Operation = {
      op: 'update_layout',
      targetFile: 'maps/layout/world.toml',
      layout: {
        zoom_levels: 1,
        nodes: [{ place: 'p1', x: 0.2, y: 0.3, w: 0.2, h: 0.1 }],
      },
    }
    store.addOperations([placeOp, layoutOperation])
    await flushUi()

    fake.preview.mockResolvedValueOnce(
      readyPreview('visual-subset', {
        label: '视觉位置',
        operations: [layoutOperation],
      }),
    )
    click(findAction(container, 'save-visual-positions'))
    await flushUi()
    expect(fake.preview).toHaveBeenCalledWith('demo', {
      operations: [layoutOperation],
      label: '视觉位置',
    })
    expect(store.previewedOperationIndices).toEqual([1])
    const modal = container.querySelector<HTMLElement>('.preview-modal')!
    expect(modal.textContent).toContain('视觉位置')

    fake.apply.mockResolvedValueOnce(applyResponse(makeWorkspace({ version: 'after-visual' })))
    click(findAction(modal, 'apply'))
    await flushUi()
    expect(container.querySelector('.preview-modal')).toBeNull()
    expect(store.operations).toEqual([placeOp])
    expect(store.layoutOverrides).toEqual({})

    fake.preview.mockResolvedValueOnce(
      readyPreview('place-normal', { operations: [placeOp] }),
    )
    click(findAction(container, 'open-preview'))
    await flushUi()
    expect(fake.preview.mock.calls.at(-1)![1]).toEqual({
      operations: [placeOp, expect.objectContaining({ op: 'update_layout' })],
    })
    const normalModal = container.querySelector<HTMLElement>('.preview-modal')!
    fake.apply.mockResolvedValueOnce(applyResponse(makeWorkspace({ version: 'after-place' })))
    click(findAction(normalModal, 'apply'))
    await flushUi()
    expect(store.operations).toEqual([])
  })

  it('derives layout overrides from operations so undo restores canvas position and pending count', async () => {
    const { host: container, store } = await mountIntegration()
    store.setScope('r1')
    await flushUi()
    const before = store.layoutPositions.p1
    expect(before).toBeDefined()
    const svg = container.querySelector<SVGSVGElement>('.map-canvas')!
    svg.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 1000,
        bottom: 620,
        width: 1000,
        height: 620,
        toJSON: () => ({}),
      }) as DOMRect
    const node = container.querySelector('.map-canvas [data-node-id="p1"]')!
    firePointer(node, 'pointerdown', 200, 124)
    firePointer(svg, 'pointermove', 300, 186)
    firePointer(svg, 'pointerup', 300, 186)
    await flushUi()
    expect(store.operations).toHaveLength(1)
    expect(store.layoutOverrides.p1).not.toEqual(before)
    expect(store.layoutPositions.p1).not.toEqual(before)
    expect(container.querySelector('.layout-pending')?.textContent).toContain('视觉位置待保存')

    store.undo()
    await flushUi()
    expect(store.operations).toEqual([])
    expect(store.redoOperations).toHaveLength(1)
    expect(store.layoutOverrides).toEqual({})
    expect(store.layoutPositions.p1).toEqual(before)
    expect(container.querySelector('.layout-pending')).toBeNull()
  })

  it('updates canvas layout positions immediately from LayoutInspector numeric node edits', async () => {
    const { host: container, store } = await mountIntegration()
    const row = Array.from(container.querySelectorAll<HTMLElement>('.tree-row')).find((item) =>
      (item.textContent ?? '').includes('Tavern'),
    )!
    click(row)
    await flushUi()
    store.setScope('r1')
    await flushUi()
    const inspector = container.querySelector<HTMLElement>('.layout-inspector')!
    setValue(inspector.querySelector<HTMLInputElement>('#layout-node-x')!, '0.42')
    click(findAction(inspector, 'apply-node'))
    await flushUi()
    expect(store.operations).toHaveLength(1)
    expect(store.layoutOverrides.p1?.x).toBeCloseTo(0.42)
    expect(store.layoutPositions.p1?.x).toBeCloseTo(0.42)
    expect(container.querySelector('.layout-pending')?.textContent).toContain('视觉位置待保存')
  })

  it('keeps zoom_levels=4 on a new layout file when a later position update is added', async () => {
    const { host: container, store, fake } = await mountIntegration()
    const row = Array.from(container.querySelectorAll<HTMLElement>('.tree-row')).find((item) =>
      (item.textContent ?? '').includes('Tavern'),
    )!
    click(row)
    await flushUi()
    store.setScope('r1')
    await flushUi()
    const inspector = container.querySelector<HTMLElement>('.layout-inspector')!
    expect(inspector.textContent).toContain('新布局文件')
    setValue(inspector.querySelector<HTMLInputElement>('#layout-zoom-levels')!, '4')
    click(findAction(inspector, 'apply-zoom-levels'))
    await flushUi()
    const zoomOp = store.operations.at(-1)
    expect(zoomOp?.op).toBe('update_layout')
    if (!zoomOp || zoomOp.op !== 'update_layout') throw new Error('missing zoom op')
    expect(zoomOp.layout).toEqual({ zoom_levels: 4 })

    setValue(inspector.querySelector<HTMLInputElement>('#layout-node-x')!, '0.31')
    click(findAction(inspector, 'apply-node'))
    await flushUi()
    const positionOp = store.operations.at(-1)
    expect(positionOp?.op).toBe('update_layout')
    if (!positionOp || positionOp.op !== 'update_layout') throw new Error('missing position op')
    expect(positionOp.targetFile).toBe(zoomOp.targetFile)
    expect(positionOp.layout.zoom_levels).toBe(4)
    expect(positionOp.layout.nodes?.[0]?.x).toBeCloseTo(0.31)

    fake.preview.mockResolvedValueOnce(
      readyPreview('zoom-preview', { operations: store.operations }),
    )
    click(findAction(container, 'save-visual-positions'))
    await flushUi()
    expect(fake.preview).toHaveBeenCalledWith('demo', {
      operations: store.operations,
      label: '视觉位置',
    })
    expect(store.error).toBeNull()
    expect(container.querySelector('.preview-modal')).not.toBeNull()
  })

  it('locks conflict reload controls until reload finishes, then closes with a toast', async () => {
    const { host: container, store, fake } = await mountIntegration()
    const op = upsertPlaceOp('p1')
    store.addOperations([op])
    await flushUi()
    fake.preview.mockResolvedValueOnce(readyPreview('conflict-busy'))
    click(findAction(container, 'open-preview'))
    await flushUi()
    fake.apply.mockRejectedValueOnce(
      new ApiClientError(409, 'conflict', '输入文件已发生变化', {
        conflictFiles: ['mods/demo/meta.toml'],
      }),
    )
    click(findAction(container.querySelector<HTMLElement>('.preview-modal')!, 'apply'))
    await flushUi()
    const modal = container.querySelector<HTMLElement>('.preview-modal')!
    const reload = deferred<{ ok: true; workspace: ModWorkspaceDto }>()
    fake.getWorkspace.mockReturnValueOnce(reload.promise)
    const reloadButton = findAction<HTMLButtonElement>(modal, 'reload')
    click(reloadButton)
    await flushUi(1)

    expect(modal.textContent).not.toContain('尚未生成预览')
    const closeButtons = Array.from(
      modal.querySelectorAll<HTMLButtonElement>('[data-action="close"]'),
    )
    expect(closeButtons.length).toBeGreaterThan(0)
    expect(closeButtons.every((button) => button.disabled)).toBe(true)
    expect(findAction<HTMLButtonElement>(modal, 'reload').disabled).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    modal.querySelector('[data-testid="save-preview-backdrop"]')?.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    )
    closeButtons[0]!.click()
    await flushUi(1)
    expect(container.querySelector('.preview-modal')).not.toBeNull()
    expect(container.querySelector('.studio-toast')).toBeNull()
    expect(fake.getWorkspace).toHaveBeenCalledTimes(2)

    const fresh = makeWorkspace({ version: 'fresh-after-busy' })
    reload.resolve({ ok: true, workspace: fresh })
    await flushUi()
    expect(container.querySelector('.preview-modal')).toBeNull()
    expect(container.querySelector('.studio-toast')?.textContent).toBe(
      '已重新加载，操作栈已保留，可再次预览',
    )
  })

  it('keeps the conflict modal open with the error when a busy reload fails', async () => {
    const { host: container, store, fake } = await mountIntegration()
    const op = upsertPlaceOp('p1')
    store.addOperations([op])
    await flushUi()
    fake.preview.mockResolvedValueOnce(readyPreview('conflict-busy-fail'))
    click(findAction(container, 'open-preview'))
    await flushUi()
    fake.apply.mockRejectedValueOnce(
      new ApiClientError(409, 'conflict', '输入文件已发生变化', {
        conflictFiles: ['mods/demo/meta.toml'],
      }),
    )
    click(findAction(container.querySelector<HTMLElement>('.preview-modal')!, 'apply'))
    await flushUi()
    const modal = container.querySelector<HTMLElement>('.preview-modal')!
    const reload = deferred<{ ok: true; workspace: ModWorkspaceDto }>()
    fake.getWorkspace.mockReturnValueOnce(reload.promise)
    click(findAction(modal, 'reload'))
    await flushUi(1)
    expect(modal.textContent).not.toContain('尚未生成预览')
    reload.reject(new ApiClientError(500, 'internal_error', '重新加载失败'))
    await flushUi()
    const stillOpen = container.querySelector<HTMLElement>('.preview-modal')
    expect(stillOpen).not.toBeNull()
    expect(stillOpen!.textContent).toContain('重新加载失败')
    expect(container.querySelector('.studio-toast')).toBeNull()
    expect(store.operations).toHaveLength(2)
    expect(store.operations[0]).toEqual(op)
    expect(store.operations[1]).toMatchObject({ op: 'update_layout' })
  })

  it('does not start save or impact previews while a workspace load is in flight', async () => {
    const { host: container, store, fake } = await mountIntegration()
    store.addOperations([upsertPlaceOp('p1')])
    await flushUi()
    const row = Array.from(container.querySelectorAll<HTMLElement>('.tree-row')).find((item) =>
      (item.textContent ?? '').includes('Tavern'),
    )!
    click(row)
    await flushUi()
    const load = deferred<{ ok: true; workspace: ModWorkspaceDto }>()
    fake.getWorkspace.mockReturnValueOnce(load.promise)
    const reloading = store.reloadWorkspace({ preserveOperations: true })
    await flushUi(1)
    expect(store.loading).toBe(true)

    click(findAction(container, 'open-preview'))
    const form = container.querySelector<HTMLElement>('.inspector .entity-form')!
    click(findAction(form, 'delete'))
    await flushUi(1)
    expect(fake.preview).not.toHaveBeenCalled()
    expect(container.querySelector('.preview-modal')).toBeNull()

    load.resolve({ ok: true, workspace: makeWorkspace() })
    await reloading
    await flushUi()
  })

  it('keeps the visual-only subset when confirming impact and applies only layout operations', async () => {
    const { host: container, store, fake } = await mountIntegration()
    const placeOp = upsertPlaceOp('p1')
    const layoutOperation: Operation = {
      op: 'update_layout',
      targetFile: 'maps/layout/world.toml',
      layout: {
        zoom_levels: 1,
        nodes: [{ place: 'p1', x: 0.2, y: 0.3, w: 0.2, h: 0.1 }],
      },
    }
    store.addOperations([placeOp, layoutOperation])
    await flushUi()

    fake.preview.mockResolvedValueOnce(impactRequired())
    click(findAction(container, 'save-visual-positions'))
    await flushUi()
    expect(fake.preview).toHaveBeenCalledWith('demo', {
      operations: [layoutOperation],
      label: '视觉位置',
    })
    const modal = container.querySelector<HTMLElement>('.preview-modal')!
    fake.preview.mockResolvedValueOnce(
      readyPreview('visual-confirmed', { operations: [layoutOperation] }),
    )
    click(findAction(modal, 'confirm-impact'))
    await flushUi()
    expect(fake.preview).toHaveBeenLastCalledWith('demo', {
      operations: [layoutOperation],
      confirmImpact: true,
    })
    expect(store.previewedOperationIndices).toEqual([1])

    fake.apply.mockResolvedValueOnce(applyResponse(makeWorkspace({ version: 'after-visual-confirm' })))
    click(findAction(container.querySelector<HTMLElement>('.preview-modal')!, 'apply'))
    await flushUi()
    expect(container.querySelector('.preview-modal')).toBeNull()
    expect(store.operations).toEqual([placeOp])
  })

  it('keeps the conflict modal open and shows the error when reload fails, then closes on retry', async () => {
    const { host: container, store, fake } = await mountIntegration()
    const op = upsertPlaceOp('p1')
    store.addOperations([op])
    await flushUi()
    fake.preview.mockResolvedValueOnce(readyPreview('conflict-preview'))
    click(findAction(container, 'open-preview'))
    await flushUi()
    fake.apply.mockRejectedValueOnce(
      new ApiClientError(409, 'conflict', '输入文件已发生变化，请重新加载并预览', {
        conflictFiles: ['mods/demo/meta.toml'],
      }),
    )
    click(findAction(container.querySelector<HTMLElement>('.preview-modal')!, 'apply'))
    await flushUi()

    fake.getWorkspace.mockRejectedValueOnce(
      new ApiClientError(500, 'internal_error', '重新加载失败'),
    )
    click(findAction(container.querySelector<HTMLElement>('.preview-modal')!, 'reload'))
    await flushUi()
    const modal = container.querySelector<HTMLElement>('.preview-modal')
    expect(modal).not.toBeNull()
    expect(modal!.textContent).toContain('重新加载失败')
    expect(container.querySelector('.studio-toast')?.textContent ?? '').not.toContain('已重新加载')
    expect(store.error).toMatchObject({ ok: false, message: '重新加载失败' })
    expect(store.operations).toHaveLength(2)
    expect(store.operations[0]).toEqual(op)
    expect(store.operations[1]).toMatchObject({ op: 'update_layout' })

    const fresh = makeWorkspace({ version: 'reloaded-after-failure' })
    fake.getWorkspace.mockResolvedValueOnce({ ok: true, workspace: fresh })
    click(findAction(modal!, 'reload'))
    await flushUi()
    expect(container.querySelector('.preview-modal')).toBeNull()
    expect(container.querySelector('.studio-toast')?.textContent).toBe(
      '已重新加载，操作栈已保留，可再次预览',
    )
    expect(store.error).toBeNull()
    expect(store.workspace?.version).toBe(fresh.version)
    expect(store.operations).toHaveLength(2)
    expect(store.operations[0]).toEqual(op)
    expect(store.operations[1]).toMatchObject({ op: 'update_layout' })
  })
})
