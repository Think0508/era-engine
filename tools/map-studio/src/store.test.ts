// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ApiClientError } from './api'
import type { StudioApiClient } from './api'
import { MAX_OPERATION_STEPS, useStudioStore } from './store'
import { layoutTargetFileForScope } from './utils/layout-file'
import type {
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

function makeWorkspace(modName = 'demo', overrides: Partial<ModWorkspaceDto> = {}): ModWorkspaceDto {
  return {
    modName,
    displayLabel: '示例模组',
    metaId: modName,
    metaIdValid: true,
    startingLocation: 'a',
    version: 'abcdef1234567890',
    loadedAt: 1000,
    mapFiles: [],
    places: [
      {
        id: 'a',
        name: '客栈',
        type: 'inn',
        tags: ['safe'],
        parent: null,
        access_condition: null,
        sourceFile: `mods/${modName}/maps/places/a.toml`,
        sourceIndex: 0,
      },
      {
        id: 'b',
        name: '药铺',
        type: 'shop',
        tags: [],
        parent: null,
        access_condition: null,
        sourceFile: `mods/${modName}/maps/places/a.toml`,
        sourceIndex: 1,
      },
    ],
    regions: [],
    edgeDeclarations: [
      {
        sourceFile: `mods/${modName}/maps/edges/e.toml`,
        sourceIndex: 0,
        id: 'e_decl',
        from: 'a',
        to: 'b',
        time_cost: 15,
        bidirectional: false,
        condition: null,
        blocked_message: null,
        expandedEdgeIds: ['e_decl:forward'],
      },
    ],
    layouts: [],
    compiled: {
      nodes: [
        { kind: 'place', id: 'a', name: '客栈', type: 'inn', tags: ['safe'], parent: null },
        { kind: 'place', id: 'b', name: '药铺', type: 'shop', tags: [], parent: null },
      ],
      edges: [
        {
          id: 'e_decl:forward',
          from: 'a',
          to: 'b',
          timeCost: 15,
          sourceFile: `mods/${modName}/maps/edges/e.toml`,
          declarationId: 'e_decl',
          direction: 'forward',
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

function op(id: string): Operation {
  return {
    op: 'upsert_place',
    targetFile: 'maps/places/a.toml',
    place: { id, name: id, type: 'inn', tags: [], parent: null, access_condition: null },
  }
}

function layoutOp(place: string, targetFile = 'maps/layout/world.toml'): Operation {
  return {
    op: 'update_layout',
    targetFile,
    layout: {
      zoom_levels: 1,
      nodes: [{ place, x: 0.1, y: 0.2, w: 0.2, h: 0.1 }],
    },
  }
}

function deleteOp(nodeId = 'a'): Operation {
  return {
    op: 'delete_node',
    nodeId,
    childDisposition: { kind: 'reparent', parentId: null },
    allowEdgeCascade: false,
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

async function createLoadedStore(workspace = makeWorkspace(), fake = makeFakeApi()) {
  const { store } = createStore(fake)
  fake.bootstrap.mockResolvedValue({
    ok: true,
    activeMod: workspace.modName,
    mods: [{ modName: workspace.modName, displayLabel: 'Demo', metaId: workspace.modName, metaIdValid: true, startingLocation: null, hasMaps: true }],
    session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
  })
  fake.getWorkspace.mockResolvedValue({ ok: true, workspace })
  await store.bootstrapAndLoad()
  return { store, fake, workspace }
}

function impactPreview(): PreviewResponse {
  return { ok: true, status: 'impact_required', impact: emptyImpact, diagnostics: [], previewId: null }
}

function readyPreview(previewId = 'preview-1', operations: Operation[] = []): PreviewReadyResponse {
  return {
    ok: true,
    status: 'ready',
    previewId,
    expiresAt: 5000,
    label: null,
    operations,
    summary: {
      operationCount: operations.length,
      addedFiles: 0,
      modifiedFiles: 1,
      deletedFiles: 0,
      errorCount: 0,
      warningCount: 0,
    },
    impact: emptyImpact,
    files: [],
    diagnostics: [],
    manifest: { files: [], directories: [] },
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

function makeFakeApi() {
  return {
    bootstrap: vi.fn(),
    getWorkspace: vi.fn(),
    preview: vi.fn(),
    apply: vi.fn(),
    route: vi.fn(),
    aiPack: vi.fn(),
    aiParse: vi.fn(),
  }
}

function createStore(fake = makeFakeApi()) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useStudioStore()
  store.configureApi(fake as unknown as StudioApiClient)
  return { store, fake }
}

const restoreObjectUrlMocks: Array<() => void> = []

afterEach(() => {
  while (restoreObjectUrlMocks.length > 0) restoreObjectUrlMocks.pop()!()
})

function installObjectUrlMock() {
  const originalCreate = URL.createObjectURL
  const originalRevoke = URL.revokeObjectURL
  let counter = 0
  const create = vi.fn(() => `blob:test-${++counter}`)
  const revoke = vi.fn()
  URL.createObjectURL = create as unknown as typeof URL.createObjectURL
  URL.revokeObjectURL = revoke as unknown as typeof URL.revokeObjectURL
  restoreObjectUrlMocks.push(() => {
    if (originalCreate === undefined) {
      delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL
    } else {
      URL.createObjectURL = originalCreate
    }
    if (originalRevoke === undefined) {
      delete (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL
    } else {
      URL.revokeObjectURL = originalRevoke
    }
  })
  return { create, revoke }
}

function makeRegionWorkspace(
  layouts: ModWorkspaceDto['layouts'] = [],
  overrides: Partial<ModWorkspaceDto> = {},
): ModWorkspaceDto {
  const compiledNodes = [
    { kind: 'region' as const, id: 'r', name: '区域', type: 'area', tags: [], parent: null, defaultEntry: 'b' },
    { kind: 'place' as const, id: 'b', name: '入口', type: 'inn', tags: [], parent: 'r' },
    { kind: 'place' as const, id: 'c', name: '内部', type: 'room', tags: [], parent: 'r' },
    { kind: 'place' as const, id: 'a', name: '野外', type: 'road', tags: [], parent: null },
  ]
  const compiledEdges = [
    {
      id: 'edge_a_b:forward',
      from: 'a',
      to: 'b',
      timeCost: 9,
      sourceFile: 'mods/demo/maps/edges/e.toml',
      declarationId: 'edge_a_b',
      direction: 'forward' as const,
    },
    {
      id: 'edge_a_b:reverse',
      from: 'b',
      to: 'a',
      timeCost: 9,
      sourceFile: 'mods/demo/maps/edges/e.toml',
      declarationId: 'edge_a_b',
      direction: 'reverse' as const,
    },
  ]
  return makeWorkspace('demo', {
    layouts,
    compiled: { nodes: compiledNodes, edges: compiledEdges, layouts },
    ...overrides,
  })
}

function worldLayout(overrides: Partial<ModWorkspaceDto['layouts'][number]> = {}) {
  return {
    id: 'world',
    file: 'mods/demo/maps/layout/world.toml',
    background: 'assets/map/world-bg.webp',
    zoomLevels: 1,
    nodes: [{ place: 'b', x: 0.7, y: 0.4, w: 0.098, h: 0.05 }],
    links: [],
    ...overrides,
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

type FakeApiWithBackground = ReturnType<typeof makeFakeApi> & {
  getLayoutBackground: ReturnType<typeof vi.fn>
}

function makeBackgroundFakeApi(): FakeApiWithBackground {
  return {
    ...makeFakeApi(),
    getLayoutBackground: vi.fn(),
  }
}

describe('useStudioStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('bootstrapAndLoad picks the returned active mod or the first discovered mod and loads it', async () => {
    const workspaceB = makeWorkspace('b')
    const { store, fake } = createStore()
    const mods = [
      { modName: 'a', displayLabel: 'A', metaId: 'a', metaIdValid: true, startingLocation: null, hasMaps: true },
      { modName: 'b', displayLabel: 'B', metaId: 'b', metaIdValid: true, startingLocation: null, hasMaps: true },
    ]
    const bootstrapResponse: BootstrapResponse = {
      ok: true,
      activeMod: 'b',
      mods,
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    }
    fake.bootstrap.mockResolvedValue(bootstrapResponse)
    fake.getWorkspace.mockResolvedValue({ ok: true, workspace: workspaceB })
    await store.bootstrapAndLoad()
    expect(store.activeMod).toBe('b')
    expect(store.mods).toHaveLength(2)
    expect(store.workspace).toEqual(workspaceB)
    expect(fake.getWorkspace).toHaveBeenCalledWith('b')
    expect(store.loading).toBe(false)
    expect(store.error).toBeNull()
  })

  it('bootstrapAndLoad falls back to the first mod or null when there are no mods', async () => {
    const { store, fake } = createStore()
    fake.bootstrap.mockResolvedValueOnce({
      ok: true,
      activeMod: 'missing',
      mods: [
        { modName: 'first', displayLabel: 'First', metaId: 'first', metaIdValid: true, startingLocation: null, hasMaps: true },
      ],
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    })
    fake.getWorkspace.mockResolvedValueOnce({ ok: true, workspace: makeWorkspace('first') })
    await store.bootstrapAndLoad()
    expect(store.activeMod).toBe('first')
    expect(fake.getWorkspace).toHaveBeenCalledWith('first')

    const second = createStore()
    second.fake.bootstrap.mockResolvedValueOnce({
      ok: true,
      activeMod: null,
      mods: [],
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    })
    await second.store.bootstrapAndLoad()
    expect(second.store.activeMod).toBeNull()
    expect(second.store.workspace).toBeNull()
    expect(second.fake.getWorkspace).not.toHaveBeenCalled()
  })

  it('sets error on bootstrap failure and clears it on retry', async () => {
    const { store, fake } = createStore()
    fake.bootstrap.mockRejectedValueOnce(new ApiClientError(500, 'internal_error', '读取失败'))
    await store.bootstrapAndLoad()
    expect(store.error).toMatchObject({ ok: false, code: 'internal_error', message: '读取失败' })
    expect(store.loading).toBe(false)
    fake.bootstrap.mockResolvedValueOnce({
      ok: true,
      activeMod: null,
      mods: [],
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    })
    await store.bootstrapAndLoad()
    expect(store.error).toBeNull()
  })

  it('caps operations at 50, clears redo on new additions and supports undo/redo', async () => {
    const { store } = createStore()
    for (let index = 0; index < MAX_OPERATION_STEPS + 1; index += 1) {
      store.addOperation(op(`p${index}`))
    }
    expect(store.operations).toHaveLength(MAX_OPERATION_STEPS)
    expect(store.operations[0]).toEqual(op('p1'))
    expect(store.operationCount).toBe(MAX_OPERATION_STEPS)
    store.undo()
    expect(store.operations).toHaveLength(MAX_OPERATION_STEPS - 1)
    expect(store.redoOperations).toHaveLength(1)
    expect(store.canRedo).toBe(true)
    store.addOperation(op('new'))
    expect(store.redoOperations).toHaveLength(0)
    expect(store.canRedo).toBe(false)
    expect(store.operations[store.operations.length - 1]).toEqual(op('new'))
    store.redo()
    expect(store.operations[store.operations.length - 1]).toEqual(op('new'))
  })

  it('supports addOperations cap and clears stale preview on mutations', async () => {
    const { store, fake } = createStore()
    fake.bootstrap.mockResolvedValue({
      ok: true,
      activeMod: 'demo',
      mods: [{ modName: 'demo', displayLabel: 'Demo', metaId: 'demo', metaIdValid: true, startingLocation: null, hasMaps: true }],
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    })
    fake.getWorkspace.mockResolvedValue({ ok: true, workspace: makeWorkspace() })
    await store.bootstrapAndLoad()
    fake.preview.mockResolvedValueOnce(readyPreview('p1', [op('a')]))
    store.addOperation(op('a'))
    await store.buildPreview()
    expect(store.preview).not.toBeNull()
    store.addOperations([op('b'), op('c')])
    expect(store.operations.map((item) => item.op === 'upsert_place' && item.place.id)).toEqual(['a', 'b', 'c'])
    expect(store.preview).toBeNull()
    expect(store.previewOperations).toEqual([])
    store.undo()
    expect(store.operations).toHaveLength(2)
    expect(store.redoOperations).toHaveLength(1)

    const many = Array.from({ length: 60 }, (_, index) => op(`m${index}`))
    store.addOperations(many)
    expect(store.operations).toHaveLength(MAX_OPERATION_STEPS)
    expect(store.operations[0]).toEqual(op('m10'))
  })

  it('builds base deterministic layout positions from the graph view and existing layouts', async () => {
    const workspace = makeWorkspace('demo', {
      layouts: [
        {
          id: 'world',
          file: 'mods/demo/maps/layout/world.toml',
          zoomLevels: 2,
          nodes: [{ place: 'a', x: 0.25, y: 0.5, w: 0.15, h: 0.1 }],
          links: [],
        },
      ],
    })
    const { store, fake } = createStore()
    fake.bootstrap.mockResolvedValue({
      ok: true,
      activeMod: 'demo',
      mods: [{ modName: 'demo', displayLabel: 'Demo', metaId: 'demo', metaIdValid: true, startingLocation: null, hasMaps: true }],
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    })
    fake.getWorkspace.mockResolvedValue({ ok: true, workspace })
    await store.bootstrapAndLoad()
    const positions = store.layoutPositions
    expect(positions.a).toEqual({ x: 0.25, y: 0.5, w: 0.15, h: 0.1 })
    expect(positions.b).toBeDefined()
    expect(store.layoutPositions).toEqual(positions)
    expect(store.selectedNode).toBeNull()
    expect(store.selectedEdge).toBeNull()
  })

  it('buildPreview sends the selected operations and stores previewOperations', async () => {
    const workspace = makeWorkspace()
    const { store, fake } = createStore()
    fake.bootstrap.mockResolvedValue({
      ok: true,
      activeMod: 'demo',
      mods: [{ modName: 'demo', displayLabel: 'Demo', metaId: 'demo', metaIdValid: true, startingLocation: null, hasMaps: true }],
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    })
    fake.getWorkspace.mockResolvedValue({ ok: true, workspace })
    await store.bootstrapAndLoad()
    store.addOperation(op('a'))
    store.conflictFiles = ['old']
    fake.preview.mockResolvedValueOnce(impactPreview())
    const response = await store.buildPreview()
    expect(response?.status).toBe('impact_required')
    expect(store.preview?.status).toBe('impact_required')
    expect(store.preview?.previewId ?? null).toBeNull()
    expect(store.previewOperations).toEqual([op('a')])
    expect(store.conflictFiles).toEqual([])
    expect(fake.preview).toHaveBeenCalledWith('demo', { operations: [op('a')] })

    fake.preview.mockResolvedValueOnce(readyPreview('p2', [op('override')]))
    await store.buildPreview(true, '清理', [op('override')])
    expect(store.operations.map((item) => item.op === 'upsert_place' && item.place.id)).toEqual(['a'])
    expect(store.previewOperations).toEqual([op('override')])
    expect(fake.preview).toHaveBeenLastCalledWith('demo', {
      operations: [op('override')],
      label: '清理',
      confirmImpact: true,
    })

    fake.preview.mockRejectedValueOnce(new ApiClientError(422, 'invalid_operations', '操作无效'))
    const failed = await store.buildPreview()
    expect(failed).toBeNull()
    expect(store.error).toMatchObject({ ok: false, code: 'invalid_operations', message: '操作无效' })
    expect(store.preview).toBeNull()
  })

  it('discards stale preview success and error responses after stack mutations or newer requests', async () => {
    const { store, fake } = await createLoadedStore()
    const initialRevision = store.operationRevision
    store.addOperation(op('A'))
    expect(store.operationRevision).toBeGreaterThan(initialRevision)

    const slow = deferred<PreviewResponse>()
    fake.preview.mockReturnValueOnce(slow.promise)
    const pending = store.buildPreview()
    store.addOperation(op('B'))
    slow.resolve(readyPreview('stale', [op('A')]))
    expect(await pending).toBeNull()
    expect(store.preview).toBeNull()
    expect(store.previewOperations).toEqual([])
    expect(store.previewOverrideOperations).toBeNull()
    expect(store.previewedOperationIndices).toEqual([])
    expect(store.pendingImpactOperation).toBeNull()
    expect(store.operations).toEqual([op('A'), op('B')])

    const slowError = deferred<PreviewResponse>()
    fake.preview.mockReturnValueOnce(slowError.promise)
    const pendingError = store.buildPreview()
    const revisionBeforeUndo = store.operationRevision
    store.undo()
    expect(store.operationRevision).toBeGreaterThan(revisionBeforeUndo)
    slowError.reject(new ApiClientError(422, 'invalid_operations', 'stale error'))
    expect(await pendingError).toBeNull()
    expect(store.error).toBeNull()
    expect(store.preview).toBeNull()
    expect(store.operations).toEqual([op('A')])
    expect(store.redoOperations).toEqual([op('B')])

    const first = deferred<PreviewResponse>()
    const second = deferred<PreviewResponse>()
    fake.preview.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const firstRequest = store.buildPreview()
    const secondRequest = store.buildPreview()
    second.resolve(readyPreview('latest', [op('A')]))
    expect(await secondRequest).not.toBeNull()
    expect(store.preview?.previewId).toBe('latest')
    first.resolve(readyPreview('older', [op('A')]))
    expect(await firstRequest).toBeNull()
    expect(store.preview?.previewId).toBe('latest')
    expect(store.previewOperations).toEqual([op('A')])
    expect(store.previewedOperationIndices).toEqual([0])
  })

  it('clears pending delete impact and ignores its late preview when the stack changes', async () => {
    const { store, fake } = await createLoadedStore()
    store.addOperation(op('existing'))
    const slow = deferred<PreviewResponse>()
    fake.preview.mockReturnValueOnce(slow.promise)
    const request = store.queueDeleteImpact(deleteOp())
    expect(store.pendingImpactOperation).toEqual(deleteOp())
    store.undo()
    expect(store.pendingImpactOperation).toBeNull()
    slow.resolve(impactPreview())
    expect(await request).toBeNull()
    expect(store.pendingImpactOperation).toBeNull()
    expect(store.preview).toBeNull()
    expect(store.previewOperations).toEqual([])
    expect(store.previewOverrideOperations).toBeNull()
    expect(store.operations).toEqual([])
  })

  it('tracks previewed operation indices and removes only the submitted subset on apply', async () => {
    const { store, fake } = await createLoadedStore()
    const placeA = op('A')
    const layoutOne = layoutOp('a')
    const placeB = op('B')
    const layoutTwo = layoutOp('b')
    store.addOperations([placeA, layoutOne, placeB, layoutTwo])

    fake.preview.mockResolvedValueOnce(readyPreview('visual', [layoutOne, layoutTwo]))
    await store.buildPreview(false, '视觉位置', [layoutOne, layoutTwo])
    expect(store.previewedOperationIndices).toEqual([1, 3])
    fake.apply.mockResolvedValueOnce(applyResponse(makeWorkspace()))
    expect(await store.applyPreview()).not.toBeNull()
    expect(store.operations).toEqual([placeA, placeB])
    expect(store.layoutOverrides).toEqual({})

    fake.preview.mockResolvedValueOnce(readyPreview('full', store.operations))
    await store.buildPreview()
    expect(store.previewedOperationIndices).toEqual([0, 1])
    fake.apply.mockResolvedValueOnce(applyResponse(makeWorkspace()))
    expect(await store.applyPreview()).not.toBeNull()
    expect(store.operations).toEqual([])
  })

  it('returns false from reloadAfterConflict when reload fails and true after it succeeds', async () => {
    const { store, fake } = await createLoadedStore()
    store.addOperation(op('A'))
    fake.preview.mockResolvedValueOnce(readyPreview('conflict'))
    await store.buildPreview()
    fake.apply.mockRejectedValueOnce(new ApiClientError(409, 'conflict', '磁盘已变化'))
    await store.applyPreview()
    expect(store.operations).toEqual([op('A')])

    fake.getWorkspace.mockRejectedValueOnce(new ApiClientError(500, 'internal_error', '重新加载失败'))
    expect(await store.reloadAfterConflict()).toBe(false)
    expect(store.error).toMatchObject({ ok: false, message: '重新加载失败' })
    expect(store.operations).toEqual([op('A')])

    fake.getWorkspace.mockResolvedValueOnce({
      ok: true,
      workspace: makeWorkspace('demo', { version: 'fresh' }),
    })
    expect(await store.reloadAfterConflict()).toBe(true)
    expect(store.error).toBeNull()
    expect(store.operations).toEqual([op('A')])
  })

  it('applyPreview only applies a ready preview, updates workspace and clears operations', async () => {
    const workspace = makeWorkspace()
    const nextWorkspace = makeWorkspace('demo', { version: 'next-version' })
    const { store, fake } = createStore()
    fake.bootstrap.mockResolvedValue({
      ok: true,
      activeMod: 'demo',
      mods: [{ modName: 'demo', displayLabel: 'Demo', metaId: 'demo', metaIdValid: true, startingLocation: null, hasMaps: true }],
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    })
    fake.getWorkspace.mockResolvedValue({ ok: true, workspace })
    await store.bootstrapAndLoad()
    expect(await store.applyPreview()).toBeNull()
    expect(fake.apply).not.toHaveBeenCalled()

    store.addOperation(op('a'))
    fake.preview.mockResolvedValueOnce(impactPreview())
    await store.buildPreview()
    expect(await store.applyPreview()).toBeNull()
    expect(fake.apply).not.toHaveBeenCalled()

    fake.preview.mockResolvedValueOnce(readyPreview('ready-token'))
    await store.buildPreview()
    fake.apply.mockResolvedValueOnce(applyResponse(nextWorkspace))
    const applied = await store.applyPreview()
    expect(applied?.backupId).toBe('backup-1')
    expect(fake.apply).toHaveBeenCalledWith('demo', { previewId: 'ready-token' })
    expect(store.workspace).toEqual(nextWorkspace)
    expect(store.lastSavedAt).toBe(987654)
    expect(store.operations).toEqual([])
    expect(store.redoOperations).toEqual([])
    expect(store.preview).toBeNull()
    expect(store.previewOperations).toEqual([])
    expect(store.applying).toBe(false)
  })

  it('applyPreview handles 409 conflicts by keeping operations and clearing the consumed preview', async () => {
    const workspace = makeWorkspace()
    const { store, fake } = createStore()
    fake.bootstrap.mockResolvedValue({
      ok: true,
      activeMod: 'demo',
      mods: [{ modName: 'demo', displayLabel: 'Demo', metaId: 'demo', metaIdValid: true, startingLocation: null, hasMaps: true }],
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    })
    fake.getWorkspace.mockResolvedValue({ ok: true, workspace })
    await store.bootstrapAndLoad()
    store.addOperation(op('a'))
    fake.preview.mockResolvedValueOnce(readyPreview('ready-token'))
    await store.buildPreview()
    fake.apply.mockRejectedValueOnce(
      new ApiClientError(409, 'conflict', '磁盘已变化', { conflictFiles: ['mods/a/meta.toml'] }),
    )
    const result = await store.applyPreview()
    expect(result).toBeNull()
    expect(store.conflictFiles).toEqual(['mods/a/meta.toml'])
    expect(store.operations).toEqual([op('a')])
    expect(store.preview).toBeNull()
    expect(store.error).toMatchObject({ ok: false, code: 'conflict' })
    expect(store.applying).toBe(false)

    fake.getWorkspace.mockResolvedValueOnce({ ok: true, workspace })
    await store.reloadAfterConflict()
    expect(fake.getWorkspace).toHaveBeenCalledTimes(2)
    expect(store.operations).toEqual([op('a')])
    expect(store.conflictFiles).toEqual([])
    expect(store.preview).toBeNull()
    expect(store.error).toBeNull()
  })

  it('loadWorkspace approves preserveOperations and prunes stale selection/scope/route', async () => {
    const workspace = makeWorkspace()
    const { store, fake } = createStore()
    fake.bootstrap.mockResolvedValue({
      ok: true,
      activeMod: 'demo',
      mods: [{ modName: 'demo', displayLabel: 'Demo', metaId: 'demo', metaIdValid: true, startingLocation: null, hasMaps: true }],
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    })
    fake.getWorkspace.mockResolvedValue({ ok: true, workspace })
    await store.bootstrapAndLoad()
    store.addOperation(op('a'))
    store.select({ kind: 'place', id: 'a' })
    store.setScope('a')
    store.lastSavedAt = 123
    fake.route.mockResolvedValueOnce({
      ok: true,
      result: { ok: false, actorId: 'p', atMinutes: 0, from: 'a', target: 'x', fromName: null, targetName: null, reason: 'invalid_target' },
    })
    await store.loadRoute({ modName: 'demo', from: 'a', target: 'x', atMinutes: 0 })
    expect(store.routeResult?.result.ok).toBe(false)

    const fresh = makeWorkspace('demo', { version: 'fresh' })
    fresh.compiled.nodes = [{ kind: 'place', id: 'c', name: '新地点', type: 'inn', tags: [], parent: null }]
    fake.getWorkspace.mockResolvedValueOnce({ ok: true, workspace: fresh })
    await store.reloadWorkspace({ preserveOperations: true })
    expect(store.operations).toEqual([op('a')])
    expect(store.selection).toBeNull()
    expect(store.scopeId).toBeNull()
    expect(store.routeResult).toBeNull()
    expect(store.routeError).toBeNull()
    expect(store.lastSavedAt).toBeNull()
    expect(store.workspace).toEqual(fresh)

    fake.getWorkspace.mockResolvedValueOnce({ ok: true, workspace })
    await store.reloadWorkspace()
    expect(store.operations).toEqual([])
    expect(store.workspace).toEqual(workspace)
  })

  it('selectMod clears local state before loading the selected mod', async () => {
    const { store, fake } = createStore()
    fake.bootstrap.mockResolvedValue({
      ok: true,
      activeMod: 'demo',
      mods: [
        { modName: 'demo', displayLabel: 'Demo', metaId: 'demo', metaIdValid: true, startingLocation: null, hasMaps: true },
        { modName: 'other', displayLabel: 'Other', metaId: 'other', metaIdValid: true, startingLocation: null, hasMaps: true },
      ],
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    })
    fake.getWorkspace.mockResolvedValueOnce({ ok: true, workspace: makeWorkspace('demo') })
    await store.bootstrapAndLoad()
    store.addOperation(op('a'))
    store.select({ kind: 'place', id: 'a' })
    store.setScope('a')
    fake.getWorkspace.mockResolvedValueOnce({ ok: true, workspace: makeWorkspace('other') })
    await store.selectMod('other')
    expect(fake.getWorkspace).toHaveBeenLastCalledWith('other')
    expect(store.activeMod).toBe('other')
    expect(store.operations).toEqual([])
    expect(store.redoOperations).toEqual([])
    expect(store.preview).toBeNull()
    expect(store.selection).toBeNull()
    expect(store.scopeId).toBeNull()
    expect(store.workspace?.modName).toBe('other')
  })

  it('loads routes, unwraps the response wrapper in routeHighlight and locates edges', async () => {
    const { store, fake } = createStore()
    fake.bootstrap.mockResolvedValue({
      ok: true,
      activeMod: 'demo',
      mods: [{ modName: 'demo', displayLabel: 'Demo', metaId: 'demo', metaIdValid: true, startingLocation: null, hasMaps: true }],
      session: { apiVersion: 1, port: 1, boundHost: '127.0.0.1' },
    })
    fake.getWorkspace.mockResolvedValue({ ok: true, workspace: makeWorkspace() })
    await store.bootstrapAndLoad()
    const response: RouteResponseDto = {
      ok: true,
      result: {
        ok: true,
        actorId: 'player',
        atMinutes: 0,
        from: 'a',
        fromName: '客栈',
        target: 'b',
        targetName: '药铺',
        totalMinutes: 15,
        legs: [
          {
            edgeId: 'e_decl:forward',
            from: 'a',
            fromName: '客栈',
            to: 'b',
            toName: '药铺',
            timeCost: 15,
          },
        ],
      },
    }
    fake.route.mockResolvedValueOnce(response)
    await store.loadRoute({ modName: 'demo', from: 'a', target: 'b', atMinutes: 0 })
    expect(store.routeResult).toEqual(response)
    expect(store.routeLoading).toBe(false)
    expect(store.routeHighlight.highlightedEdgeIds).toEqual(['e_decl:forward'])
    expect(store.routeHighlight.highlightedNodeIds).toEqual(['a', 'b'])
    expect(store.routeHighlight.activeLegEdgeId).toBeNull()

    store.locateEdge('e_decl:forward')
    expect(store.scopeId).toBe('a')
    expect(store.selection).toEqual({ kind: 'edge', id: 'e_decl:forward' })
    expect(store.activeRouteEdgeId).toBe('e_decl:forward')
    expect(store.routeHighlight.activeLegEdgeId).toBe('e_decl:forward')
    expect(store.selectedEdge?.id).toBe('e_decl:forward')

    fake.route.mockRejectedValueOnce(new ApiClientError(400, 'bad_request', '路线输入错误'))
    await store.loadRoute({ modName: 'demo', from: 'a', target: 'b', atMinutes: -1 })
    expect(store.routeError).toMatchObject({ ok: false, code: 'bad_request' })
    expect(store.routeLoading).toBe(false)
  })

  it('wraps AI pack and parse requests without generating a preview', async () => {
    const { store, fake } = createStore()
    const pack: AiPackResponse = {
      ok: true,
      markdown: '# 任务包',
      suggestedFilename: 'task.md',
      includedNodeIds: ['a'],
      includedEdgeIds: [],
    }
    const parsed: AiParseResponse = { ok: true, summary: '摘要', operations: [op('a')], warnings: [] }
    fake.aiPack.mockResolvedValueOnce(pack)
    fake.aiParse.mockResolvedValueOnce(parsed)
    await store.loadAiPack({
      modName: 'demo',
      userText: '加个地点',
      selection: { includeRelatedEdges: true, includeDiagnostics: false },
    })
    expect(store.aiPack).toEqual(pack)
    expect(store.aiLoading).toBe(false)
    await store.loadAiParse({ text: '{}' })
    expect(store.aiParse).toEqual(parsed)
    expect(fake.preview).not.toHaveBeenCalled()

    fake.aiParse.mockRejectedValueOnce(new ApiClientError(422, 'invalid_ai_format', '格式错误'))
    await store.loadAiParse({ text: 'bad' })
    expect(store.aiError).toMatchObject({ ok: false, code: 'invalid_ai_format' })
    expect(store.aiLoading).toBe(false)
  })

  it('clears preview and error via clearPreview/clearError', async () => {
    const { store, fake } = createStore()
    fake.bootstrap.mockRejectedValueOnce(new ApiClientError(500, 'internal_error', '失败'))
    await store.bootstrapAndLoad()
    expect(store.error).not.toBeNull()
    store.clearError()
    expect(store.error).toBeNull()
    store.preview = impactPreview()
    store.previewOperations = [op('a')]
    store.clearPreview()
    expect(store.preview).toBeNull()
    expect(store.previewOperations).toEqual([])
  })

  it('ignores stale overlapping workspace loads and bumps revision again on commit', async () => {
    const { store, fake } = createStore()
    const slowA = deferred<{ ok: true; workspace: ModWorkspaceDto }>()
    const fastB = deferred<{ ok: true; workspace: ModWorkspaceDto }>()
    fake.getWorkspace.mockReturnValueOnce(slowA.promise).mockReturnValueOnce(fastB.promise)

    const loadA = store.loadWorkspace('demo')
    const loadB = store.loadWorkspace('other')
    expect(store.loading).toBe(true)

    const workspaceB = makeWorkspace('other')
    fastB.resolve({ ok: true, workspace: workspaceB })
    await loadB
    expect(store.workspace).toEqual(workspaceB)
    expect(store.activeMod).toBe('other')
    expect(store.loading).toBe(false)
    const revisionAfterB = store.operationRevision

    slowA.resolve({ ok: true, workspace: makeWorkspace('demo') })
    await loadA
    expect(store.workspace).toEqual(workspaceB)
    expect(store.activeMod).toBe('other')
    expect(store.operationRevision).toBe(revisionAfterB)
    expect(store.loading).toBe(false)
  })

  it('invalidates a preview started while a workspace load is in flight when the load commits', async () => {
    const { store, fake } = await createLoadedStore()
    store.addOperation(op('A'))
    const load = deferred<{ ok: true; workspace: ModWorkspaceDto }>()
    fake.getWorkspace.mockReturnValueOnce(load.promise)
    const loading = store.reloadWorkspace({ preserveOperations: true })
    const revisionWhileLoading = store.operationRevision

    const preview = deferred<PreviewResponse>()
    fake.preview.mockReturnValueOnce(preview.promise)
    const previewRequest = store.buildPreview()

    load.resolve({ ok: true, workspace: makeWorkspace('demo', { version: 'fresh' }) })
    await loading
    expect(store.operationRevision).toBeGreaterThan(revisionWhileLoading)
    preview.resolve(readyPreview('started-during-load', [op('A')]))
    expect(await previewRequest).toBeNull()
    expect(store.preview).toBeNull()
    expect(store.previewedOperationIndices).toEqual([])
  })

  it('keeps previewPending true until every overlapping preview request settles', async () => {
    const { store, fake } = await createLoadedStore()
    store.addOperation(op('A'))
    const first = deferred<PreviewResponse>()
    const second = deferred<PreviewResponse>()
    fake.preview.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    expect(store.previewPending).toBe(false)
    expect(store.previewPendingCount).toBe(0)
    const firstRequest = store.buildPreview()
    expect(store.previewPendingCount).toBe(1)
    expect(store.previewPending).toBe(true)
    const secondRequest = store.buildPreview()
    expect(store.previewPendingCount).toBe(2)

    second.resolve(readyPreview('second', [op('A')]))
    expect(await secondRequest).not.toBeNull()
    expect(store.previewPendingCount).toBe(1)
    expect(store.previewPending).toBe(true)

    first.resolve(readyPreview('first', [op('A')]))
    expect(await firstRequest).toBeNull()
    expect(store.previewPendingCount).toBe(0)
    expect(store.previewPending).toBe(false)

    const failing = deferred<PreviewResponse>()
    fake.preview.mockReturnValueOnce(failing.promise)
    const failingRequest = store.buildPreview()
    failing.reject(new ApiClientError(422, 'invalid_operations', 'bad'))
    expect(await failingRequest).toBeNull()
    expect(store.previewPendingCount).toBe(0)
    expect(store.previewPending).toBe(false)
  })

  it('merges partial layout patches over base/current boxes with remove-before-merge semantics', async () => {
    const { store } = await createLoadedStore()
    const baseA = store.layoutPositions.a!
    const baseB = store.layoutPositions.b!
    expect(baseA).toBeDefined()
    expect(baseB).toBeDefined()
    const targetFile = 'maps/layout/world.toml'

    store.addOperation({
      op: 'update_layout',
      targetFile,
      layout: { nodes: [{ place: 'a', x: 0.42 }] },
    })
    expect(store.layoutOverrides.a).toEqual({
      x: 0.42,
      y: baseA.y,
      w: baseA.w,
      h: baseA.h,
    })
    expect(store.layoutPositions.a).toEqual(store.layoutOverrides.a)

    store.addOperation({
      op: 'update_layout',
      targetFile,
      layout: { nodes: [{ place: 'a', y: 0.11, h: 0.12 }] },
    })
    expect(store.layoutOverrides.a).toEqual({
      x: 0.42,
      y: 0.11,
      w: baseA.w,
      h: 0.12,
    })

    store.addOperation({
      op: 'update_layout',
      targetFile,
      layout: { removeNodePlaces: ['a'] },
    })
    expect(store.layoutOverrides.a).toBeUndefined()
    expect(store.layoutPositions.a).toEqual(baseA)

    store.undo()
    expect(store.layoutOverrides.a).toEqual({
      x: 0.42,
      y: 0.11,
      w: baseA.w,
      h: 0.12,
    })
    store.undo()
    expect(store.layoutOverrides.a).toEqual({
      x: 0.42,
      y: baseA.y,
      w: baseA.w,
      h: baseA.h,
    })
    store.redo()
    expect(store.layoutOverrides.a?.y).toBe(0.11)

    store.clearOperations()
    store.addOperation({
      op: 'update_layout',
      targetFile,
      layout: {
        removeNodePlaces: ['a'],
        nodes: [{ place: 'a', x: 0.33 }],
      },
    })
    expect(store.layoutOverrides.a).toEqual({
      x: 0.33,
      y: baseA.y,
      w: baseA.w,
      h: baseA.h,
    })
  })

  it('re-submits the exact visual-only subset when confirming impact and applies only it', async () => {
    const { store, fake } = await createLoadedStore()
    const placeA = op('A')
    const layoutOne = layoutOp('a')
    const placeB = op('B')
    const layoutTwo = layoutOp('b')
    store.addOperations([placeA, layoutOne, placeB, layoutTwo])

    fake.preview.mockResolvedValueOnce(impactPreview())
    expect(await store.buildVisualPreview('视觉位置')).not.toBeNull()
    expect(store.previewedOperationIndices).toEqual([1, 3])

    fake.preview.mockResolvedValueOnce(readyPreview('visual-confirm', [layoutOne, layoutTwo]))
    expect(await store.confirmImpactPreview()).not.toBeNull()
    expect(fake.preview).toHaveBeenLastCalledWith('demo', {
      operations: [layoutOne, layoutTwo],
      confirmImpact: true,
    })
    expect(store.previewedOperationIndices).toEqual([1, 3])

    fake.apply.mockResolvedValueOnce(applyResponse(makeWorkspace()))
    expect(await store.applyPreview()).not.toBeNull()
    expect(store.operations).toEqual([placeA, placeB])
  })

  it('maps world.toml anchors keyed by region defaultEntry onto the region card without leaking into inner scope', async () => {
    const workspace = makeRegionWorkspace([worldLayout()])
    const { store } = await createLoadedStore(workspace)
    const positions = store.layoutPositions
    expect(positions.r).toEqual({ x: 0.7, y: 0.4, w: 0.098, h: 0.05 })
    expect(positions.b).toBeUndefined()
    expect(positions.r?.x).toBeCloseTo(0.7)

    store.setScope('r')
    expect(store.layoutPositions.b).toBeDefined()
    expect(store.layoutPositions.b).not.toEqual({ x: 0.7, y: 0.4, w: 0.098, h: 0.05 })
    expect(store.layoutPositions.r).toBeUndefined()
  })

  it('recordLayoutMove with a region layoutPlaceId updates the card preview and writes world.toml, undo restores', async () => {
    const workspace = makeRegionWorkspace([worldLayout()])
    const { store } = await createLoadedStore(workspace)
    const before = store.layoutPositions.r!
    expect(before).toEqual({ x: 0.7, y: 0.4, w: 0.098, h: 0.05 })

    store.recordLayoutMove('b', { x: 0.12, y: 0.23, w: 0.098, h: 0.05 }, null)
    const operation = store.operations[store.operations.length - 1]!
    expect(operation).toMatchObject({
      op: 'update_layout',
      targetFile: 'maps/layout/world.toml',
      layout: { nodes: [{ place: 'b', x: 0.12, y: 0.23, w: 0.098, h: 0.05 }] },
    })
    expect(store.layoutPositions.r).toEqual({ x: 0.12, y: 0.23, w: 0.098, h: 0.05 })

    store.undo()
    expect(store.layoutPositions.r).toEqual(before)
    store.redo()
    expect(store.layoutPositions.r).toEqual({ x: 0.12, y: 0.23, w: 0.098, h: 0.05 })
  })

  it('never leaks update_layout overrides across different layout targetFiles in either direction', async () => {
    const workspace = makeRegionWorkspace([worldLayout()])
    const { store } = await createLoadedStore(workspace)
    const worldInitial = { ...store.layoutPositions.r! }

    store.setScope('r')
    store.recordLayoutMove('b', { x: 0.55, y: 0.66, w: 0.15, h: 0.06 }, 'r')
    expect(store.layoutPositions.b).toMatchObject({ x: 0.55, y: 0.66 })

    store.setScope(null)
    expect(store.layoutOverrides.r).toBeUndefined()
    expect(store.layoutPositions.r).toEqual(worldInitial)

    store.recordLayoutMove('b', { x: 0.11, y: 0.22, w: 0.098, h: 0.05 }, null)
    expect(store.layoutPositions.r).toMatchObject({ x: 0.11, y: 0.22 })

    store.setScope('r')
    expect(store.layoutPositions.b).toMatchObject({ x: 0.55, y: 0.66 })
    expect(store.layoutPositions.b).not.toMatchObject({ x: 0.11, y: 0.22 })
  })

  it('handles partial layout overrides and removeNodePlaces for a region layoutPlaceId', async () => {
    const workspace = makeRegionWorkspace([worldLayout()])
    const { store } = await createLoadedStore(workspace)
    const baseBox = store.layoutPositions.r!
    const targetFile = 'maps/layout/world.toml'

    store.addOperation({
      op: 'update_layout',
      targetFile,
      layout: { nodes: [{ place: 'b', x: 0.33 }] },
    })
    expect(store.layoutOverrides.r).toEqual({
      x: 0.33,
      y: baseBox.y,
      w: baseBox.w,
      h: baseBox.h,
    })
    expect(store.layoutOverrides.b).toBeUndefined()
    expect(store.layoutPositions.r).toEqual(store.layoutOverrides.r)

    store.addOperation({
      op: 'update_layout',
      targetFile,
      layout: { removeNodePlaces: ['b'] },
    })
    expect(store.layoutOverrides.r).toBeUndefined()
    expect(store.layoutPositions.r).toEqual(baseBox)

    store.addOperation({
      op: 'update_layout',
      targetFile,
      layout: {
        removeNodePlaces: ['b'],
        nodes: [{ place: 'b', y: 0.5 }],
      },
    })
    expect(store.layoutOverrides.r).toEqual({
      x: baseBox.x,
      y: 0.5,
      w: baseBox.w,
      h: baseBox.h,
    })
  })

  it('fills backgroundUrl for the world layout background and clears it outside world scope', async () => {
    const { create, revoke } = installObjectUrlMock()
    const fake = makeBackgroundFakeApi()
    const blob = new Blob(['world-bg'], { type: 'image/webp' })
    fake.getLayoutBackground.mockResolvedValue(blob)
    const workspace = makeRegionWorkspace([worldLayout()])
    const { store } = await createLoadedStore(workspace, fake)
    await flushMicrotasks()

    expect(fake.getLayoutBackground).toHaveBeenCalledWith('demo', 'world')
    expect(store.backgroundUrl).toBe('blob:test-1')
    expect(create).toHaveBeenCalledWith(blob)

    store.setScope('r')
    expect(store.backgroundUrl).toBeNull()
    expect(revoke).toHaveBeenCalledWith('blob:test-1')

    store.setScope(null)
    await flushMicrotasks()
    expect(store.backgroundUrl).not.toBeNull()
    expect(fake.getLayoutBackground).toHaveBeenCalledTimes(1)
  })

  it('keeps backgroundUrl null when the world layout has no background or the api lacks getLayoutBackground', async () => {
    const { create } = installObjectUrlMock()
    const fake = makeBackgroundFakeApi()
    const workspace = makeRegionWorkspace([worldLayout({ background: '' })])
    const { store } = await createLoadedStore(workspace, fake)
    await flushMicrotasks()
    expect(store.backgroundUrl).toBeNull()
    expect(fake.getLayoutBackground).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()

    const noMethodFake = makeFakeApi()
    const withBackground = makeRegionWorkspace([worldLayout()])
    const second = await createLoadedStore(withBackground, noMethodFake)
    await flushMicrotasks()
    expect(second.store.backgroundUrl).toBeNull()
  })

  it('revokes stale background responses when a newer request supersedes them', async () => {
    const { revoke } = installObjectUrlMock()
    const fake = makeBackgroundFakeApi()
    const slowA = deferred<Blob | null>()
    const fastB = deferred<Blob | null>()
    fake.getLayoutBackground
      .mockReturnValueOnce(slowA.promise)
      .mockReturnValueOnce(fastB.promise)
    const workspaceV1 = makeRegionWorkspace([worldLayout()], { version: 'v1' })
    const workspaceV2 = makeRegionWorkspace(
      [worldLayout({ background: 'assets/map/world-bg-v2.webp' })],
      { version: 'v2' },
    )
    const { store } = await createLoadedStore(workspaceV1, fake)
    await flushMicrotasks()
    expect(fake.getLayoutBackground).toHaveBeenCalledTimes(1)

    fake.getWorkspace.mockResolvedValueOnce({ ok: true, workspace: workspaceV2 })
    await store.reloadWorkspace()
    expect(fake.getLayoutBackground).toHaveBeenCalledTimes(2)
    expect(fake.getLayoutBackground).toHaveBeenLastCalledWith('demo', 'world')

    fastB.resolve(new Blob(['B']))
    await flushMicrotasks()
    expect(store.backgroundUrl).toBe('blob:test-1')

    slowA.resolve(new Blob(['A']))
    await flushMicrotasks()
    expect(store.backgroundUrl).toBe('blob:test-1')
    expect(revoke).toHaveBeenCalledWith('blob:test-2')
  })

  it('falls back silently to null when getLayoutBackground rejects', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const { revoke } = installObjectUrlMock()
      const fake = makeBackgroundFakeApi()
      fake.getLayoutBackground.mockRejectedValueOnce(new Error('boom'))
      const workspace = makeRegionWorkspace([worldLayout()])
      const { store } = await createLoadedStore(workspace, fake)
      await flushMicrotasks()
      expect(store.backgroundUrl).toBeNull()
      expect(revoke).not.toHaveBeenCalled()
      expect(consoleSpy).not.toHaveBeenCalled()
    } finally {
      consoleSpy.mockRestore()
    }
  })
})

describe('subgraph topology layout store integration', () => {
  function makeSubgraphWorkspace(locked = false): ModWorkspaceDto {
    const places = [
      { id: 'p1', name: '山门', type: 'entrance', tags: [], parent: 'r' },
      { id: 'p2', name: '正殿', type: 'hall', tags: [], parent: 'r' },
      { id: 'p3', name: '偏殿', type: 'hall', tags: [], parent: 'r' },
      { id: 'p4', name: '后山', type: 'peak', tags: [], parent: 'r' },
      { id: 'p5', name: '丹房', type: 'room', tags: [], parent: 'r' },
      { id: 'ext', name: '洛阳', type: 'city', tags: [], parent: null },
    ]
    const decls = [
      { id: 'e_bi', from: 'p1', to: 'p2', bidirectional: true },
      { id: 'e_23', from: 'p2', to: 'p3', bidirectional: true },
      { id: 'e_34', from: 'p3', to: 'p4', bidirectional: true },
      { id: 'e_45', from: 'p4', to: 'p5', bidirectional: true },
      { id: 'e_ext1', from: 'p1', to: 'ext', bidirectional: true },
      { id: 'e_ext3', from: 'p3', to: 'ext', bidirectional: true },
    ]
    const compiledEdges = decls.flatMap((d) => [
      {
        id: `${d.id}:forward`,
        from: d.from,
        to: d.to,
        timeCost: 10,
        sourceFile: `mods/demo/maps/edges/${d.id}.toml`,
        declarationId: d.id,
        direction: 'forward' as const,
      },
      {
        id: `${d.id}:reverse`,
        from: d.to,
        to: d.from,
        timeCost: 10,
        sourceFile: `mods/demo/maps/edges/${d.id}.toml`,
        declarationId: d.id,
        direction: 'reverse' as const,
      },
    ])
    return makeWorkspace('demo', {
      startingLocation: 'p1',
      places: places.map((p, idx) => ({
        ...p,
        tags: p.tags as string[],
        access_condition: null,
        sourceFile: `mods/demo/maps/places/${p.id}.toml`,
        sourceIndex: idx,
      })),
      regions: [
        {
          id: 'r',
          name: '青云观',
          type: 'sect',
          default_entry: 'p1',
          tags: [],
          parent: null,
          sourceFile: 'mods/demo/maps/regions/r.toml',
          sourceIndex: 0,
        },
      ],
      edgeDeclarations: decls.map((d, idx) => ({
        sourceFile: `mods/demo/maps/edges/${d.id}.toml`,
        sourceIndex: idx,
        id: d.id,
        from: d.from,
        to: d.to,
        time_cost: 10,
        bidirectional: d.bidirectional,
        condition: null,
        blocked_message: null,
        expandedEdgeIds: d.bidirectional ? [`${d.id}:forward`, `${d.id}:reverse`] : [`${d.id}:forward`],
      })),
      layouts: [
        {
          id: 'r',
          file: 'mods/demo/maps/layout/r.toml',
          zoomLevels: 1,
          nodes: [{ place: 'p4', x: 0.8, y: 0.75, w: 0.15, h: 0.08 }],
          links: [],
        },
      ],
      mapFiles: locked
        ? [
            {
              file: 'mods/demo/maps/layout/r.toml',
              logicalPath: 'maps/layout/r.toml',
              category: 'layout',
              sha256: 'h',
              originalText: '',
              locked: true,
              lockedReason: 'locked by fixture',
            },
          ]
        : [],
      compiled: {
        nodes: [
          { kind: 'region' as const, id: 'r', name: '青云观', type: 'sect', tags: [], parent: null, defaultEntry: 'p1' },
          ...places.map((p) => ({
            kind: 'place' as const,
            id: p.id,
            name: p.name,
            type: p.type,
            tags: p.tags,
            parent: p.parent,
          })),
        ],
        edges: compiledEdges,
        layouts: [],
      },
    })
  }

  function expectNoOverlap(positions: Record<string, { x: number; y: number; w: number; h: number }>) {
    const list = Object.values(positions)
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i]!
        const b = list[j]!
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        expect(ox <= 1e-6 || oy <= 1e-6).toBe(true)
      }
    }
  }

  it('uses topology layout for node scopes, keeps saved anchors and manual moves across mode switches', async () => {
    const { store } = await createLoadedStore(makeSubgraphWorkspace())
    store.setScope('r')
    expect(store.subgraphLayoutMode).toBe('network')
    expect(store.layoutPositions.p4).toEqual({ x: 0.8, y: 0.75, w: 0.15, h: 0.08 })
    expectNoOverlap(store.layoutPositions)

    // Manual move p2 in this session -> becomes an override that must persist across mode switch
    store.recordLayoutMove('p2', { x: 0.12, y: 0.66, w: 0.16, h: 0.09 }, 'r')
    const manualP2 = { ...store.layoutPositions.p2! }
    const networkP1 = { ...store.layoutPositions.p1! }

    store.setSubgraphLayoutMode('radial')
    expect(store.subgraphLayoutMode).toBe('radial')
    expect(store.layoutPositions.p4).toEqual({ x: 0.8, y: 0.75, w: 0.15, h: 0.08 })
    expect(store.layoutPositions.p2).toEqual(manualP2)
    // Unpinned p1 should change position when switching mode
    expect(store.layoutPositions.p1).not.toEqual(networkP1)
  })

  it('autoArrangeCurrentScope rearranges all nodes as one undoable update_layout operation', async () => {
    const { store } = await createLoadedStore(makeSubgraphWorkspace())
    // World scope refuses
    expect(store.autoArrangeCurrentScope()).toBe(false)
    expect(store.operationCount).toBe(0)

    store.setScope('r')
    store.recordLayoutMove('p1', { x: 0.05, y: 0.05, w: 0.16, h: 0.09 }, 'r')
    const before = JSON.parse(JSON.stringify(store.layoutPositions)) as typeof store.layoutPositions
    const opCountBefore = store.operationCount

    const ok = store.autoArrangeCurrentScope()
    expect(ok).toBe(true)
    expect(store.operationCount).toBe(opCountBefore + 1)
    expect(store.layoutPositions.p1).not.toMatchObject({ x: 0.05, y: 0.05 })
    expect(store.layoutPositions.p4).not.toEqual({ x: 0.8, y: 0.75, w: 0.15, h: 0.08 })
    expectNoOverlap(store.layoutPositions)

    store.undo()
    expect(store.layoutPositions).toEqual(before)
    expect(store.operationCount).toBe(opCountBefore)
  })

  it('refuses auto-arrange when target layout file is locked', async () => {
    const { store } = await createLoadedStore(makeSubgraphWorkspace(true))
    store.setScope('r')
    expect(store.canEditLayout).toBe(false)
    expect(store.autoArrangeCurrentScope()).toBe(false)
    expect(store.operationCount).toBe(0)
  })

  it('merges bidirectional edges in node scope while keeping selectedEdge resolvable', async () => {
    const { store } = await createLoadedStore(makeSubgraphWorkspace())
    store.setScope('r')
    expect(store.graphView.edges).toHaveLength(6)
    const mergedBi = store.graphView.edges.find((e) => e.baseId === 'e_bi')!
    expect(mergedBi.bidirectional).toBe(true)
    expect(mergedBi.id).toBe('e_bi:forward')
    store.select({ kind: 'edge', id: mergedBi.id })
    expect(store.selectedEdge?.id).toBe('e_bi:forward')
    expect(store.selectedEdge?.declarationId).toBe('e_bi')
  })
})

describe('layout snapshot sync before save preview', () => {
  type UpdateLayoutOp = Extract<Operation, { op: 'update_layout' }>
  const linksOpsOf = (operations: readonly Operation[], targetFile: string): UpdateLayoutOp[] =>
    operations.filter((op): op is UpdateLayoutOp =>
      op.op === 'update_layout' && op.targetFile === targetFile && op.layout.links !== undefined,
    )

  function makeSyncWorkspace(locked = false): ModWorkspaceDto {
    const places = [
      { id: 'p1', name: '山门', type: 'entrance', tags: [], parent: 'r' },
      { id: 'p2', name: '正殿', type: 'hall', tags: [], parent: 'r' },
      { id: 'p3', name: '偏殿', type: 'hall', tags: [], parent: 'r' },
      { id: 'p4', name: '后山', type: 'peak', tags: [], parent: 'r' },
      { id: 'p5', name: '丹房', type: 'room', tags: [], parent: 'r' },
      { id: 'ext', name: '洛阳', type: 'city', tags: [], parent: null },
    ]
    const decls = [
      { id: 'e_bi', from: 'p1', to: 'p2', bidirectional: true },
      { id: 'e_23', from: 'p2', to: 'p3', bidirectional: true },
      { id: 'e_34', from: 'p3', to: 'p4', bidirectional: true },
      { id: 'e_45', from: 'p4', to: 'p5', bidirectional: true },
      { id: 'e_ext1', from: 'p1', to: 'ext', bidirectional: true },
      { id: 'e_ext3', from: 'p3', to: 'ext', bidirectional: true },
    ]
    const compiledEdges = decls.flatMap((d) => [
      {
        id: `${d.id}:forward`,
        from: d.from,
        to: d.to,
        timeCost: 10,
        sourceFile: `mods/demo/maps/edges/${d.id}.toml`,
        declarationId: d.id,
        direction: 'forward' as const,
      },
      {
        id: `${d.id}:reverse`,
        from: d.to,
        to: d.from,
        timeCost: 10,
        sourceFile: `mods/demo/maps/edges/${d.id}.toml`,
        declarationId: d.id,
        direction: 'reverse' as const,
      },
    ])
    return makeWorkspace('demo', {
      startingLocation: 'p1',
      places: places.map((p, idx) => ({
        ...p,
        tags: p.tags as string[],
        access_condition: null,
        sourceFile: `mods/demo/maps/places/${p.id}.toml`,
        sourceIndex: idx,
      })),
      regions: [
        {
          id: 'r',
          name: '青云观',
          type: 'sect',
          default_entry: 'p1',
          tags: [],
          parent: null,
          sourceFile: 'mods/demo/maps/regions/r.toml',
          sourceIndex: 0,
        },
      ],
      edgeDeclarations: decls.map((d, idx) => ({
        sourceFile: `mods/demo/maps/edges/${d.id}.toml`,
        sourceIndex: idx,
        id: d.id,
        from: d.from,
        to: d.to,
        time_cost: 10,
        bidirectional: d.bidirectional,
        condition: null,
        blocked_message: null,
        expandedEdgeIds: d.bidirectional ? [`${d.id}:forward`, `${d.id}:reverse`] : [`${d.id}:forward`],
      })),
      layouts: [
        {
          id: 'r',
          file: 'mods/demo/maps/layout/r.toml',
          zoomLevels: 1,
          nodes: [{ place: 'p4', x: 0.8, y: 0.75, w: 0.15, h: 0.08 }],
          links: [],
        },
      ],
      mapFiles: locked
        ? [
            {
              file: 'mods/demo/maps/layout/r.toml',
              logicalPath: 'maps/layout/r.toml',
              category: 'layout',
              sha256: 'h',
              originalText: '',
              locked: true,
              lockedReason: 'locked by fixture',
            },
          ]
        : [],
      compiled: {
        nodes: [
          { kind: 'region' as const, id: 'r', name: '青云观', type: 'sect', tags: [], parent: null, defaultEntry: 'p1' },
          ...places.map((p) => ({
            kind: 'place' as const,
            id: p.id,
            name: p.name,
            type: p.type,
            tags: p.tags,
            parent: p.parent,
          })),
        ],
        edges: compiledEdges,
        layouts: [],
      },
    })
  }
  it('syncScopeLayoutLinks queues a real update_layout with links and apply clears the queue', async () => {
    const workspace = makeRegionWorkspace()
    const { store, fake } = await createLoadedStore(workspace)
    store.setScope('r')
    const targetFile = layoutTargetFileForScope(workspace, 'r')
    fake.preview.mockResolvedValueOnce(readyPreview('sync-ready'))

    store.syncScopeLayoutLinks()
    await store.buildPreview()

    expect(store.operationCount).toBeGreaterThan(0)
    const request = fake.preview.mock.calls[0]?.[1] as { operations: Operation[] }
    const requestLinksOps = linksOpsOf(request.operations, targetFile)
    expect(requestLinksOps.length).toBeGreaterThan(0)
    for (const link of requestLinksOps.at(-1)!.layout.links!) {
      expect(link.edge).toBe('edge_a_b:forward')
      expect(link.points?.length ?? 0).toBeGreaterThanOrEqual(2)
    }
    expect(layoutLinksOpsInQueue(store.operations, targetFile)).toBeGreaterThan(0)

    fake.apply.mockResolvedValueOnce(applyResponse(workspace))
    expect(await store.applyPreview()).not.toBeNull()
    expect(store.operationCount).toBe(0)
  })

  it('merges sync into existing queued update_layout (no stacking) and refreshes endpoints after move', async () => {
    const workspace = makeRegionWorkspace()
    const { store, fake } = await createLoadedStore(workspace)
    store.setScope('r')
    const targetFile = layoutTargetFileForScope(workspace, 'r')
    fake.preview.mockResolvedValue(readyPreview('sync-ready'))

    store.syncScopeLayoutLinks()
    const countAfterFirst = store.operationCount
    const firstLinksOps = linksOpsOf(store.operations, targetFile)
    expect(firstLinksOps).toHaveLength(1)
    const beforeLinksJson = JSON.stringify(firstLinksOps[0]!.layout.links)

    store.syncScopeLayoutLinks()
    expect(store.operationCount).toBe(countAfterFirst)
    expect(linksOpsOf(store.operations, targetFile)).toHaveLength(1)

    store.recordLayoutMove('a', { x: 0.05, y: 0.75, w: 0.2, h: 0.1 }, 'r')
    const countAfterMove = store.operationCount
    store.syncScopeLayoutLinks()
    // Synced into the existing update_layout rather than appending a new one
    expect(store.operationCount).toBe(countAfterMove)
    const mergedLinksOps = linksOpsOf(store.operations, targetFile)
    expect(mergedLinksOps.length).toBeGreaterThanOrEqual(1)
    const lastLinks = mergedLinksOps.at(-1)!.layout.links!
    expect(JSON.stringify(lastLinks)).not.toBe(beforeLinksJson)
  })

  it('cleans stale saved links via removeLinkEdges and apply clears queue cleanly', async () => {
    const ws = makeSyncWorkspace()
    ws.layouts[0]!.links = [
      { edge: 'ghost_old_edge:forward', points: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }] },
      { edge: 'e_bi:forward', points: [{ x: 0.01, y: 0.01 }, { x: 0.02, y: 0.02 }] },
    ]
    const { store, fake } = await createLoadedStore(ws)
    store.setScope('r')
    fake.preview.mockResolvedValue(readyPreview('pv-clean'))
    store.syncScopeLayoutLinks()
    await store.buildPreview()

    const targetFile = layoutTargetFileForScope(ws, 'r')
    const req = fake.preview.mock.calls[0]?.[1] as { operations: Operation[] }
    const patches = req.operations.filter(
      (op): op is UpdateLayoutOp => op.op === 'update_layout' && op.targetFile === targetFile,
    )
    expect(patches.some((p) => p.layout.removeLinkEdges?.includes('ghost_old_edge:forward'))).toBe(true)

    fake.apply.mockResolvedValueOnce(applyResponse(ws))
    expect(await store.applyPreview()).not.toBeNull()
    expect(store.operationCount).toBe(0)
  })

  it('keeps low-level buildPreview pure without mutating the queue when sync is not called', async () => {
    const { store, fake } = await createLoadedStore(makeSyncWorkspace())
    store.setScope('r')
    fake.preview.mockResolvedValueOnce(readyPreview('pure-preview'))
    await store.buildPreview()
    expect(store.operationCount).toBe(0)
    expect(store.operations).toEqual([])
  })

  it('includes queued unsaved upsert_place and upsert_edge_declaration in layout nodes and links', async () => {
    const ws = makeSyncWorkspace()
    const { store, fake } = await createLoadedStore(ws)
    store.setScope('r')
    fake.preview.mockResolvedValue(readyPreview('pv-add'))
    store.addOperation({
      op: 'upsert_place',
      targetFile: 'maps/places/r.toml',
      place: { id: 'p_new', name: '新厢房', type: 'room', parent: 'r' },
    })
    store.addOperation({
      op: 'upsert_edge_declaration',
      targetFile: 'maps/edges/e_single_new.toml',
      edge: { id: 'e_single_new', from: 'p1', to: 'p_new', time_cost: 10, bidirectional: false },
    })
    store.addOperation({
      op: 'upsert_edge_declaration',
      targetFile: 'maps/edges/e_bi_new.toml',
      edge: { id: 'e_bi_new', from: 'p2', to: 'p_new', time_cost: 20, bidirectional: true },
    })

    store.syncScopeLayoutLinks()
    await store.buildPreview()
    const targetFile = layoutTargetFileForScope(ws, 'r')
    const req = fake.preview.mock.calls.at(-1)?.[1] as { operations: Operation[] }
    const layoutPatches = req.operations.filter(
      (op): op is UpdateLayoutOp => op.op === 'update_layout' && op.targetFile === targetFile,
    )
    expect(layoutPatches.some((p) => p.layout.nodes?.some((n) => n.place === 'p_new'))).toBe(true)
    const allLinks = layoutPatches.flatMap((p) => p.layout.links ?? [])
    const edgeIds = new Set(allLinks.map((l) => l.edge))
    expect(edgeIds.has('e_single_new')).toBe(true)
    expect(edgeIds.has('e_bi_new:forward')).toBe(true)

    fake.apply.mockResolvedValueOnce(applyResponse(ws))
    expect(await store.applyPreview()).not.toBeNull()
    expect(store.operationCount).toBe(0)
  })

  it('removes deleted places from layout nodes via removeNodePlaces', async () => {
    const ws = makeSyncWorkspace()
    ws.layouts[0]!.nodes.push({ place: 'p5', x: 0.3, y: 0.3, w: 0.15, h: 0.08 })
    const { store, fake } = await createLoadedStore(ws)
    store.setScope('r')
    fake.preview.mockResolvedValue(readyPreview('pv-del'))
    store.addOperation({
      op: 'delete_node',
      nodeId: 'p5',
      childDisposition: { kind: 'reparent', parentId: 'r' },
      allowEdgeCascade: true,
    })
    store.syncScopeLayoutLinks()
    await store.buildPreview()
    const targetFile = layoutTargetFileForScope(ws, 'r')
    const req = fake.preview.mock.calls[0]?.[1] as { operations: Operation[] }
    const patches = req.operations.filter(
      (op): op is UpdateLayoutOp => op.op === 'update_layout' && op.targetFile === targetFile,
    )
    expect(patches.some((p) => p.layout.removeNodePlaces?.includes('p5'))).toBe(true)
    expect(patches.flatMap((p) => p.layout.links ?? []).some((l) => l.edge.includes('p5'))).toBe(false)
  })

  function layoutLinksOpsInQueue(operations: readonly Operation[], targetFile: string): number {
    return operations.filter((op) => op.op === 'update_layout' && op.targetFile === targetFile && op.layout.links !== undefined).length
  }
})
