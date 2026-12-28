// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, type Component } from 'vue'
import PlaceForm from './PlaceForm.vue'
import RegionForm from './RegionForm.vue'
import EdgeForm from './EdgeForm.vue'
import InspectorPanel from './InspectorPanel.vue'
import SavePreviewModal from './SavePreviewModal.vue'
import type {
  ApiErrorResponse,
  DiagnosticDto,
  ImpactReport,
  ModWorkspaceDto,
  PreviewReadyResponse,
  PreviewResponse,
} from '../../shared/contracts'
import type { Selection } from '../types'

function makeWorkspace(): ModWorkspaceDto {
  return {
    modName: 'demo',
    displayLabel: '示例模组',
    metaId: 'demo',
    metaIdValid: true,
    startingLocation: 'a',
    version: 'v1',
    loadedAt: 1,
    mapFiles: [
      {
        file: 'mods/demo/maps/places/a.toml',
        logicalPath: 'maps/places/a.toml',
        category: 'places',
        sha256: 'h1',
        originalText: '',
        locked: false,
        lockedReason: null,
      },
      {
        file: 'mods/demo/maps/places/locked.toml',
        logicalPath: 'maps/places/locked.toml',
        category: 'places',
        sha256: 'h2',
        originalText: '',
        locked: true,
        lockedReason: '来源文件为只读',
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
      {
        file: 'mods/demo/maps/edges/locked-edges.toml',
        logicalPath: 'maps/edges/locked-edges.toml',
        category: 'edges',
        sha256: 'h5',
        originalText: '',
        locked: true,
        lockedReason: '边文件只读',
      },
      {
        file: 'mods/demo/maps/layout/main.toml',
        logicalPath: 'maps/layout/main.toml',
        category: 'layout',
        sha256: 'h6',
        originalText: '',
        locked: false,
        lockedReason: null,
      },
    ],
    places: [
      {
        id: 'a',
        name: 'Tavern',
        type: 'inn',
        tags: ['safe', 'rest'],
        parent: 'r1',
        access_condition: null,
        sourceFile: 'mods/demo/maps/places/a.toml',
        sourceIndex: 0,
      },
      {
        id: 'b',
        name: 'Shop',
        type: 'shop',
        tags: [],
        parent: 'r1',
        access_condition: 'player.talents.fly == 1',
        sourceFile: 'mods/demo/maps/places/locked.toml',
        sourceIndex: 0,
      },
    ],
    regions: [
      {
        id: 'r1',
        name: 'Old Town',
        type: 'district',
        tags: ['city'],
        parent: null,
        default_entry: 'a',
        sourceFile: 'mods/demo/maps/regions/r.toml',
        sourceIndex: 0,
      },
    ],
    edgeDeclarations: [
      {
        sourceFile: 'mods/demo/maps/edges/e.toml',
        sourceIndex: 0,
        id: 'a_b',
        from: 'a',
        to: 'b',
        time_cost: 15,
        bidirectional: false,
        condition: null,
        blocked_message: null,
        expandedEdgeIds: ['a_b'],
      },
      {
        sourceFile: 'mods/demo/maps/edges/locked-edges.toml',
        sourceIndex: 0,
        id: 'locked_edge',
        from: 'a',
        to: 'b',
        time_cost: null,
        bidirectional: true,
        condition: null,
        blocked_message: null,
        expandedEdgeIds: ['locked_edge:forward', 'locked_edge:reverse'],
      },
    ],
    layouts: [
      {
        id: 'main',
        file: 'mods/demo/maps/layout/main.toml',
        zoomLevels: 3,
        nodes: [{ place: 'a', x: 1, y: 2, w: 172, h: 64 }],
        links: [{ edge: 'a_b', points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }],
      },
    ],
    compiled: {
      nodes: [
        {
          kind: 'region',
          id: 'r1',
          name: 'Old Town',
          type: 'district',
          tags: ['city'],
          parent: null,
          defaultEntry: 'a',
        },
        {
          kind: 'place',
          id: 'a',
          name: 'Tavern',
          type: 'inn',
          tags: ['safe', 'rest'],
          parent: 'r1',
        },
        { kind: 'place', id: 'b', name: 'Shop', type: 'shop', tags: [], parent: 'r1' },
      ],
      edges: [
        {
          id: 'a_b',
          from: 'a',
          to: 'b',
          timeCost: 15,
          sourceFile: 'mods/demo/maps/edges/e.toml',
          declarationId: 'a_b',
          direction: 'single',
        },
      ],
      layouts: [],
    },
    diagnostics: [],
    manifest: { files: [], directories: [] },
  }
}

const mountedApps: Array<{ app: ReturnType<typeof createApp>; host: HTMLDivElement }> = []

function mountComponent(
  component: Component,
  initialProps: Record<string, unknown>,
  handlers: Record<string, (...args: unknown[]) => void> = {},
) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const props = reactive({ ...initialProps })
  const app = createApp({
    render: () => h(component, { ...props, ...handlers }),
  })
  app.mount(host)
  mountedApps.push({ app, host })
  return { host, props }
}

function cleanup() {
  while (mountedApps.length > 0) {
    const item = mountedApps.pop()!
    item.app.unmount()
    item.host.remove()
  }
  document.body.innerHTML = ''
}

function setInput(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

function setSelect(el: HTMLSelectElement, value: string) {
  el.value = value
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

function setCheckbox(el: HTMLInputElement, checked: boolean) {
  el.checked = checked
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

function getField<T extends HTMLElement>(host: HTMLElement, name: string): T {
  const el = host.querySelector<T>(`[data-field="${name}"]`)
  if (!el) throw new Error(`missing field: ${name}`)
  return el
}

function getButton(host: HTMLElement, action: string): HTMLButtonElement {
  const el = host.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  if (!el) throw new Error(`missing button: ${action}`)
  return el
}

function makeImpact(overrides: Partial<ImpactReport> = {}): ImpactReport {
  return {
    nodes: [],
    edges: [],
    defaultEntries: [],
    placeReferences: [],
    layoutReferences: [],
    requiresConfirmation: false,
    suggestedCleanupOperations: [],
    ...overrides,
  }
}

function makeReadyPreview(overrides: Partial<PreviewReadyResponse> = {}): PreviewReadyResponse {
  return {
    ok: true,
    status: 'ready',
    previewId: 'preview-123',
    expiresAt: 9999999999999,
    label: '测试',
    operations: [],
    summary: {
      operationCount: 2,
      addedFiles: 1,
      modifiedFiles: 1,
      deletedFiles: 0,
      errorCount: 0,
      warningCount: 1,
    },
    impact: makeImpact({
      nodes: [{ id: 'a', kind: 'place', action: 'update' }],
      requiresConfirmation: false,
    }),
    files: [
      {
        file: 'mods/demo/maps/places/a.toml',
        status: 'modified',
        oldSha256: 'old',
        newSha256: 'new',
        oldText: '# 保留注释\nid = "a"\nname = "Old"\n',
        newText: 'id = "a"\nname = "Tavern"\n',
        unifiedDiff:
          '--- a/mods/demo/maps/places/a.toml\n+++ b/mods/demo/maps/places/a.toml\n@@ -1,3 +1,3 @@\n # 保留注释\n-id = "a"\n+id = "a2"\n name = "Old"\n',
        canonicalized: true,
      },
      {
        file: 'mods/demo/maps/places/new.toml',
        status: 'added',
        oldSha256: null,
        newSha256: 'new2',
        oldText: null,
        newText: '[[places]]\nid = "new"\n',
        unifiedDiff:
          '--- /dev/null\n+++ b/mods/demo/maps/places/new.toml\n@@ -0,0 +1,2 @@\n+[[places]]\n+id = "new"\n',
        canonicalized: false,
      },
    ],
    diagnostics: [
      {
        severity: 'warning',
        category: 'isolated',
        file: 'mods/demo/maps/places/new.toml',
        path: 'places[0].id',
        message: '该地点可能无法到达',
        suggestion: '添加一条通道连接它',
      },
    ],
    manifest: { files: [], directories: [] },
    ...overrides,
  }
}

function makeDiagnostic(overrides: Partial<DiagnosticDto> = {}): DiagnosticDto {
  return {
    severity: 'error',
    category: 'place_reference',
    file: 'mods/demo/maps/places/a.toml',
    path: 'places[0].parent',
    message: '上级地点不存在',
    suggestion: '请选择存在的上级',
    ...overrides,
  }
}

describe('PlaceForm', () => {
  beforeEach(() => {
    cleanup()
  })
  afterEach(() => {
    cleanup()
  })

  it('creates a place with parsed tags, null optionals, template condition and exact op payload', async () => {
    const applyOperations = vi.fn()
    const { host } = mountComponent(
      PlaceForm,
      { workspace: makeWorkspace(), selection: null, mode: 'create' },
      { onApplyOperations: applyOperations },
    )

    const fileSuggestions = Array.from(
      getField<HTMLInputElement>(host, 'targetFile').list?.querySelectorAll('option') ?? [],
    ).map((option) => option.value)
    expect(fileSuggestions).toContain('maps/places/a.toml')

    setInput(getField<HTMLInputElement>(host, 'id'), 'new_place')
    setInput(getField<HTMLInputElement>(host, 'name'), '新地点')
    setInput(getField<HTMLInputElement>(host, 'type'), 'shop')
    setInput(getField<HTMLInputElement>(host, 'tags'), ' a, b ,, a ')
    setSelect(getField<HTMLSelectElement>(host, 'parent'), 'r1')
    setSelect(getField<HTMLSelectElement>(host, 'conditionTemplate'), 'faction')
    await nextTick()
    const condition = getField<HTMLTextAreaElement>(host, 'accessCondition')
    expect(condition.value).toBe('traveler.factions.gumu != false')
    expect(host.textContent).toContain('势力')

    getButton(host, 'submit').click()
    await nextTick()

    expect(applyOperations).toHaveBeenCalledTimes(1)
    expect(applyOperations).toHaveBeenCalledWith([
      {
        op: 'upsert_place',
        targetFile: 'maps/places/new.toml',
        place: {
          id: 'new_place',
          name: '新地点',
          type: 'shop',
          tags: ['a', 'b', 'a'],
          parent: 'r1',
          access_condition: 'traveler.factions.gumu != false',
        },
      },
    ])
  })

  it('emits null optionals and validates required fields/new path inline without alert', async () => {
    const alertSpy = vi.fn()
    window.alert = alertSpy
    const applyOperations = vi.fn()
    const { host } = mountComponent(
      PlaceForm,
      { workspace: makeWorkspace(), selection: null, mode: 'create' },
      { onApplyOperations: applyOperations },
    )

    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).not.toHaveBeenCalled()
    expect(host.querySelectorAll('.field-error').length).toBeGreaterThan(0)

    setInput(getField<HTMLInputElement>(host, 'id'), 'fresh')
    setInput(getField<HTMLInputElement>(host, 'name'), 'Fresh')
    setInput(getField<HTMLInputElement>(host, 'type'), 'room')
    setInput(getField<HTMLInputElement>(host, 'targetFile'), 'maps/regions/wrong.toml')
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).not.toHaveBeenCalled()
    expect(host.textContent).toContain('maps/places')

    setInput(getField<HTMLInputElement>(host, 'targetFile'), 'maps/places/fresh.toml')
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).toHaveBeenCalledWith([
      {
        op: 'upsert_place',
        targetFile: 'maps/places/fresh.toml',
        place: {
          id: 'fresh',
          name: 'Fresh',
          type: 'room',
          tags: [],
          parent: null,
          access_condition: null,
        },
      },
    ])
    expect(alertSpy).not.toHaveBeenCalled()
  })

  it('edits an existing place with readonly id and target file info, emits logical targetFile', async () => {
    const applyOperations = vi.fn()
    const { host } = mountComponent(
      PlaceForm,
      { workspace: makeWorkspace(), selection: { kind: 'place', id: 'a' }, mode: 'edit' },
      { onApplyOperations: applyOperations },
    )

    const idInput = getField<HTMLInputElement>(host, 'id')
    expect(idInput.value).toBe('a')
    expect(idInput.readOnly).toBe(true)
    expect(getField<HTMLInputElement>(host, 'name').value).toBe('Tavern')
    expect(getField<HTMLInputElement>(host, 'tags').value).toBe('safe, rest')
    expect(getField<HTMLSelectElement>(host, 'parent').value).toBe('r1')
    const target = getField<HTMLInputElement>(host, 'targetFile')
    expect(target.value).toBe('mods/demo/maps/places/a.toml')
    expect(target.readOnly).toBe(true)
    expect(host.textContent).toContain('已存在条目不可改文件；移动请使用 move_item')
    expect(host.querySelector('.dirty-indicator')).toBeNull()

    setInput(getField<HTMLInputElement>(host, 'name'), 'Tavern 2')
    await nextTick()
    expect(host.querySelector('.dirty-indicator')).not.toBeNull()
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).toHaveBeenCalledWith([
      {
        op: 'upsert_place',
        targetFile: 'maps/places/a.toml',
        place: {
          id: 'a',
          name: 'Tavern 2',
          type: 'inn',
          tags: ['safe', 'rest'],
          parent: 'r1',
          access_condition: null,
        },
      },
    ])
  })

  it('disables edit/delete for locked source file and shows locked reason', async () => {
    const applyOperations = vi.fn()
    const requestImpact = vi.fn()
    const { host } = mountComponent(
      PlaceForm,
      { workspace: makeWorkspace(), selection: { kind: 'place', id: 'b' }, mode: 'edit' },
      { onApplyOperations: applyOperations, onRequestImpactPreview: requestImpact },
    )

    expect(host.textContent).toContain('来源文件为只读')
    const submit = getButton(host, 'submit')
    const remove = getButton(host, 'delete')
    expect(submit.disabled).toBe(true)
    expect(remove.disabled).toBe(true)
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).not.toHaveBeenCalled()
    expect(requestImpact).not.toHaveBeenCalled()
  })

  it('emits delete_node via request-impact-preview (never apply) and close on cancel', async () => {
    const applyOperations = vi.fn()
    const requestImpact = vi.fn()
    const close = vi.fn()
    const { host } = mountComponent(
      PlaceForm,
      { workspace: makeWorkspace(), selection: { kind: 'place', id: 'a' }, mode: 'edit' },
      {
        onApplyOperations: applyOperations,
        onRequestImpactPreview: requestImpact,
        onClose: close,
      },
    )

    expect(host.querySelectorAll('input[type="radio"]').length).toBeGreaterThanOrEqual(2)
    setSelect(getField<HTMLSelectElement>(host, 'deleteParent'), '')
    setCheckbox(getField<HTMLInputElement>(host, 'allowEdgeCascade'), true)
    getButton(host, 'delete').click()
    await nextTick()
    expect(requestImpact).toHaveBeenCalledWith({
      op: 'delete_node',
      nodeId: 'a',
      childDisposition: { kind: 'reparent', parentId: null },
      allowEdgeCascade: true,
    })
    expect(applyOperations).not.toHaveBeenCalled()

    const cascade = getField<HTMLInputElement>(host, 'disposition-cascade')
    cascade.click()
    await nextTick()
    getButton(host, 'delete').click()
    expect(requestImpact).toHaveBeenLastCalledWith({
      op: 'delete_node',
      nodeId: 'a',
      childDisposition: { kind: 'cascade' },
      allowEdgeCascade: true,
    })

    getButton(host, 'cancel').click()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('resets fields when selection changes', async () => {
    const { host, props } = mountComponent(
      PlaceForm,
      { workspace: makeWorkspace(), selection: { kind: 'place', id: 'a' }, mode: 'edit' },
      {},
    )
    expect(getField<HTMLInputElement>(host, 'name').value).toBe('Tavern')
    props.selection = { kind: 'place', id: 'b' } satisfies Selection
    await nextTick()
    expect(getField<HTMLInputElement>(host, 'name').value).toBe('Shop')
    expect(getField<HTMLInputElement>(host, 'id').value).toBe('b')
  })

  it('suggests the parent place file for new places until target file is edited', async () => {
    const { host } = mountComponent(PlaceForm, {
      workspace: makeWorkspace(),
      selection: null,
      mode: 'create',
    })
    const target = getField<HTMLInputElement>(host, 'targetFile')
    expect(target.value).toBe('maps/places/new.toml')
    setSelect(getField<HTMLSelectElement>(host, 'parent'), 'a')
    await nextTick()
    expect(target.value).toBe('maps/places/a.toml')
    setInput(target, 'maps/places/custom.toml')
    setSelect(getField<HTMLSelectElement>(host, 'parent'), 'r1')
    await nextTick()
    expect(target.value).toBe('maps/places/custom.toml')
  })

  it('normalizes create-mode target files by adding category path and .toml extension', async () => {
    const applyOperations = vi.fn()
    const { host } = mountComponent(
      PlaceForm,
      { workspace: makeWorkspace(), selection: null, mode: 'create' },
      { onApplyOperations: applyOperations },
    )
    setInput(getField<HTMLInputElement>(host, 'id'), 'custom_room')
    setInput(getField<HTMLInputElement>(host, 'name'), 'Custom Room')
    setInput(getField<HTMLInputElement>(host, 'type'), 'room')
    setInput(getField<HTMLInputElement>(host, 'targetFile'), 'custom_room')
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).toHaveBeenCalledWith([
      {
        op: 'upsert_place',
        targetFile: 'maps/places/custom_room.toml',
        place: {
          id: 'custom_room',
          name: 'Custom Room',
          type: 'room',
          tags: [],
          parent: null,
          access_condition: null,
        },
      },
    ])

    applyOperations.mockClear()
    setInput(getField<HTMLInputElement>(host, 'targetFile'), 'maps/places/custom_room_two')
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).toHaveBeenCalledWith([
      {
        op: 'upsert_place',
        targetFile: 'maps/places/custom_room_two.toml',
        place: {
          id: 'custom_room',
          name: 'Custom Room',
          type: 'room',
          tags: [],
          parent: null,
          access_condition: null,
        },
      },
    ])
  })
})

describe('RegionForm', () => {
  beforeEach(() => {
    cleanup()
  })
  afterEach(() => {
    cleanup()
  })

  it('creates a region with places-only default_entry options and null optionals', async () => {
    const applyOperations = vi.fn()
    const { host } = mountComponent(
      RegionForm,
      { workspace: makeWorkspace(), selection: null, mode: 'create' },
      { onApplyOperations: applyOperations },
    )

    const entrySelect = getField<HTMLSelectElement>(host, 'defaultEntry')
    const entryValues = Array.from(entrySelect.options).map((option) => option.value)
    expect(entryValues).toContain('a')
    expect(entryValues).toContain('b')
    expect(entryValues).not.toContain('r1')

    setInput(getField<HTMLInputElement>(host, 'id'), 'r2')
    setInput(getField<HTMLInputElement>(host, 'name'), '新区域')
    setInput(getField<HTMLInputElement>(host, 'tags'), 'x, y')
    setInput(getField<HTMLInputElement>(host, 'targetFile'), 'maps/regions/r2.toml')
    setSelect(entrySelect, 'a')
    getButton(host, 'submit').click()
    await nextTick()

    expect(applyOperations).toHaveBeenCalledWith([
      {
        op: 'upsert_region',
        targetFile: 'maps/regions/r2.toml',
        region: {
          id: 'r2',
          name: '新区域',
          type: null,
          tags: ['x', 'y'],
          parent: null,
          default_entry: 'a',
        },
      },
    ])
  })

  it('normalizes create-mode target files by adding category path and .toml extension', async () => {
    const applyOperations = vi.fn()
    const { host } = mountComponent(
      RegionForm,
      { workspace: makeWorkspace(), selection: null, mode: 'create' },
      { onApplyOperations: applyOperations },
    )
    setInput(getField<HTMLInputElement>(host, 'id'), 'custom_region')
    setInput(getField<HTMLInputElement>(host, 'name'), 'Custom Region')
    setSelect(getField<HTMLSelectElement>(host, 'defaultEntry'), 'a')
    setInput(getField<HTMLInputElement>(host, 'targetFile'), 'custom_region')
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).toHaveBeenCalledWith([
      {
        op: 'upsert_region',
        targetFile: 'maps/regions/custom_region.toml',
        region: {
          id: 'custom_region',
          name: 'Custom Region',
          type: null,
          tags: [],
          parent: null,
          default_entry: 'a',
        },
      },
    ])
  })

  it('validates required fields inline and deletes via request-impact-preview', async () => {
    const applyOperations = vi.fn()
    const requestImpact = vi.fn()
    const { host } = mountComponent(
      RegionForm,
      {
        workspace: makeWorkspace(),
        selection: { kind: 'region', id: 'r1' },
        mode: 'edit',
      },
      { onApplyOperations: applyOperations, onRequestImpactPreview: requestImpact },
    )

    expect(getField<HTMLInputElement>(host, 'id').readOnly).toBe(true)
    expect(getField<HTMLInputElement>(host, 'targetFile').value).toBe('mods/demo/maps/regions/r.toml')
    expect(getField<HTMLSelectElement>(host, 'defaultEntry').value).toBe('a')

    setInput(getField<HTMLInputElement>(host, 'name'), '')
    setSelect(getField<HTMLSelectElement>(host, 'defaultEntry'), '')
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).not.toHaveBeenCalled()
    expect(host.querySelectorAll('.field-error').length).toBeGreaterThanOrEqual(2)

    setInput(getField<HTMLInputElement>(host, 'name'), 'Old Town 2')
    setSelect(getField<HTMLSelectElement>(host, 'defaultEntry'), 'b')
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).toHaveBeenCalledWith([
      {
        op: 'upsert_region',
        targetFile: 'maps/regions/r.toml',
        region: {
          id: 'r1',
          name: 'Old Town 2',
          type: 'district',
          tags: ['city'],
          parent: null,
          default_entry: 'b',
        },
      },
    ])

    const cascade = getField<HTMLInputElement>(host, 'disposition-cascade')
    cascade.click()
    await nextTick()
    getButton(host, 'delete').click()
    await nextTick()
    expect(requestImpact).toHaveBeenCalledWith({
      op: 'delete_node',
      nodeId: 'r1',
      childDisposition: { kind: 'cascade' },
      allowEdgeCascade: false,
    })
  })
})

describe('EdgeForm', () => {
  beforeEach(() => {
    cleanup()
  })
  afterEach(() => {
    cleanup()
  })

  it('creates an edge declaration with presets, switch, condition and complete fields', async () => {
    const applyOperations = vi.fn()
    const { host } = mountComponent(
      EdgeForm,
      { workspace: makeWorkspace(), selection: null, mode: 'create' },
      { onApplyOperations: applyOperations },
    )

    const fromSelect = getField<HTMLSelectElement>(host, 'from')
    const fromValues = Array.from(fromSelect.options).map((option) => option.value)
    expect(fromValues).toContain('a')
    expect(fromValues).toContain('b')
    expect(fromValues).not.toContain('r1')
    expect(host.textContent).toContain('区域')
    expect(
      getField<HTMLInputElement>(host, 'blockedMessage').hasAttribute('maxlength'),
    ).toBe(false)

    setInput(getField<HTMLInputElement>(host, 'id'), 'c_d')
    setSelect(fromSelect, 'a')
    setSelect(getField<HTMLSelectElement>(host, 'to'), 'b')
    setSelect(getField<HTMLSelectElement>(host, 'timePreset'), 'custom')
    await nextTick()
    setInput(getField<HTMLInputElement>(host, 'timeCustom'), '0')
    setCheckbox(getField<HTMLInputElement>(host, 'bidirectional'), true)
    setSelect(getField<HTMLSelectElement>(host, 'conditionTemplate'), 'faction')
    await nextTick()
    expect(getField<HTMLTextAreaElement>(host, 'condition').value).toBe(
      'traveler.factions.gumu != false',
    )
    setInput(getField<HTMLInputElement>(host, 'blockedMessage'), '无法通行')
    setInput(getField<HTMLInputElement>(host, 'targetFile'), 'maps/edges/cd.toml')

    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).toHaveBeenCalledWith([
      {
        op: 'upsert_edge_declaration',
        targetFile: 'maps/edges/cd.toml',
        edge: {
          id: 'c_d',
          from: 'a',
          to: 'b',
          time_cost: 0,
          bidirectional: true,
          condition: 'traveler.factions.gumu != false',
          blocked_message: '无法通行',
        },
      },
    ])
  })

  it('normalizes create-mode edge target files by adding category path and .toml extension', async () => {
    const applyOperations = vi.fn()
    const { host } = mountComponent(
      EdgeForm,
      { workspace: makeWorkspace(), selection: null, mode: 'create' },
      { onApplyOperations: applyOperations },
    )
    setInput(getField<HTMLInputElement>(host, 'id'), 'e_x')
    setSelect(getField<HTMLSelectElement>(host, 'from'), 'a')
    setSelect(getField<HTMLSelectElement>(host, 'to'), 'b')
    setInput(getField<HTMLInputElement>(host, 'targetFile'), 'custom_edge')
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).toHaveBeenCalledWith([
      {
        op: 'upsert_edge_declaration',
        targetFile: 'maps/edges/custom_edge.toml',
        edge: {
          id: 'e_x',
          from: 'a',
          to: 'b',
          time_cost: null,
          bidirectional: false,
          condition: null,
          blocked_message: null,
        },
      },
    ])
  })

  it('defaults time_cost to null, rejects invalid time/endpoints inline', async () => {
    const applyOperations = vi.fn()
    const { host } = mountComponent(
      EdgeForm,
      { workspace: makeWorkspace(), selection: null, mode: 'create' },
      { onApplyOperations: applyOperations },
    )

    setInput(getField<HTMLInputElement>(host, 'id'), 'edge_x')
    setSelect(getField<HTMLSelectElement>(host, 'from'), 'a')
    setSelect(getField<HTMLSelectElement>(host, 'to'), 'a')
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).not.toHaveBeenCalled()
    expect(host.textContent).toContain('起点与终点不能相同')

    setSelect(getField<HTMLSelectElement>(host, 'to'), 'b')
    setSelect(getField<HTMLSelectElement>(host, 'timePreset'), 'custom')
    await nextTick()
    setInput(getField<HTMLInputElement>(host, 'timeCustom'), '-3')
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).not.toHaveBeenCalled()
    expect(host.querySelectorAll('.field-error').length).toBeGreaterThan(0)

    setSelect(getField<HTMLSelectElement>(host, 'timePreset'), '')
    await nextTick()
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).toHaveBeenCalledWith([
      {
        op: 'upsert_edge_declaration',
        targetFile: 'maps/edges/new.toml',
        edge: {
          id: 'edge_x',
          from: 'a',
          to: 'b',
          time_cost: null,
          bidirectional: false,
          condition: null,
          blocked_message: null,
        },
      },
    ])
  })

  it('resolves expanded edge id selection and emits logical delete sourceFile', async () => {
    const applyOperations = vi.fn()
    const requestImpact = vi.fn()
    const { host } = mountComponent(
      EdgeForm,
      {
        workspace: makeWorkspace(),
        selection: { kind: 'edge', id: 'a_b:forward' },
        mode: 'edit',
      },
      { onApplyOperations: applyOperations, onRequestImpactPreview: requestImpact },
    )

    expect(getField<HTMLInputElement>(host, 'id').value).toBe('a_b')
    expect(getField<HTMLInputElement>(host, 'id').readOnly).toBe(true)
    expect(getField<HTMLSelectElement>(host, 'timePreset').value).toBe('15')
    expect(getField<HTMLInputElement>(host, 'targetFile').value).toBe('mods/demo/maps/edges/e.toml')
    expect(getField<HTMLInputElement>(host, 'targetFile').readOnly).toBe(true)

    setSelect(getField<HTMLSelectElement>(host, 'timePreset'), '30')
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).toHaveBeenCalledWith([
      {
        op: 'upsert_edge_declaration',
        targetFile: 'maps/edges/e.toml',
        edge: {
          id: 'a_b',
          from: 'a',
          to: 'b',
          time_cost: 30,
          bidirectional: false,
          condition: null,
          blocked_message: null,
        },
      },
    ])

    getButton(host, 'delete').click()
    await nextTick()
    expect(requestImpact).toHaveBeenCalledWith({
      op: 'delete_edge_declaration',
      sourceFile: 'maps/edges/e.toml',
      baseId: 'a_b',
    })
  })

  it('resolves expanded reverse id and disables locked edge edit', async () => {
    const requestImpact = vi.fn()
    const { host } = mountComponent(
      EdgeForm,
      {
        workspace: makeWorkspace(),
        selection: { kind: 'edge', id: 'locked_edge:reverse' },
        mode: 'edit',
      },
      { onRequestImpactPreview: requestImpact },
    )
    expect(getField<HTMLInputElement>(host, 'id').value).toBe('locked_edge')
    expect(host.textContent).toContain('边文件只读')
    expect(getButton(host, 'submit').disabled).toBe(true)
    expect(getButton(host, 'delete').disabled).toBe(true)
  })

  it('populates existing custom time cost when it is not a preset', async () => {
    const workspace = makeWorkspace()
    workspace.edgeDeclarations[0]!.time_cost = 45
    const applyOperations = vi.fn()
    const { host } = mountComponent(
      EdgeForm,
      {
        workspace,
        selection: { kind: 'edge', id: 'a_b' },
        mode: 'edit',
      },
      { onApplyOperations: applyOperations },
    )
    expect(getField<HTMLSelectElement>(host, 'timePreset').value).toBe('custom')
    expect(getField<HTMLInputElement>(host, 'timeCustom').value).toBe('45')
    getButton(host, 'submit').click()
    await nextTick()
    expect(applyOperations).toHaveBeenCalled()
    const op = applyOperations.mock.calls[0]![0] as unknown as Array<{
      edge: { time_cost: number | null }
    }>
    expect(op[0]!.edge.time_cost).toBe(45)
  })
})

describe('SavePreviewModal', () => {
  beforeEach(() => {
    cleanup()
  })
  afterEach(() => {
    cleanup()
  })

  it('renders nothing when closed and shows empty state when preview is null', async () => {
    const { host } = mountComponent(SavePreviewModal, {
      open: false,
      preview: null,
      busy: false,
      error: null,
      conflictFiles: [],
      impactContext: 'save',
    })
    expect(host.textContent).toBe('')

    const { props } = (() => {
      cleanup()
      return mountComponent(SavePreviewModal, {
        open: true,
        preview: null,
        busy: false,
        error: null,
        conflictFiles: [],
        impactContext: 'save',
      })
    })()
    expect(document.body.textContent).toContain('尚未生成预览')
    expect(document.body.querySelector('[role="dialog"]')?.getAttribute('aria-modal')).toBe('true')
    expect(props.open).toBe(true)
  })

  it('renders ready preview with file list, diff lines, canonical/comment banner, impact and apply emit', async () => {
    const apply = vi.fn()
    const close = vi.fn()
    const preview = makeReadyPreview()
    mountComponent(
      SavePreviewModal,
      {
        open: true,
        preview,
        busy: false,
        error: null,
        conflictFiles: [],
        impactContext: 'save',
      },
      { onApply: apply, onClose: close },
    )
    await nextTick()
    const text = document.body.textContent ?? ''
    expect(text).toContain('保存预览')
    expect(text).toContain('变更文件')
    expect(text).toContain('新增')
    expect(text).toContain('已修改')
    expect(text).toContain('重写文件会按规范格式输出：注释、空行与字段顺序会被规范化；未修改文件保持原字节不变')
    expect(text).toContain('保存前会创建临时备份，返回 backupId')
    expect(text).toContain('注释')
    expect(text).toContain('影响摘要')
    expect(text).toContain('校验结果')
    expect(text).toContain('该地点可能无法到达')

    const diffLines = Array.from(document.body.querySelectorAll<HTMLElement>('.diff-line'))
    expect(diffLines.some((line) => line.classList.contains('is-add'))).toBe(true)
    expect(diffLines.some((line) => line.classList.contains('is-del'))).toBe(true)
    expect(diffLines.some((line) => line.classList.contains('is-context'))).toBe(true)
    expect(diffLines.some((line) => line.querySelector('.diff-line-no') !== null)).toBe(true)
    expect(document.body.querySelector('.file-item.is-active')?.textContent).toContain('a.toml')

    const secondFile = document.body.querySelector<HTMLButtonElement>(
      '.file-item[data-file-index="1"]',
    )
    expect(secondFile).not.toBeNull()
    secondFile!.click()
    await nextTick()
    expect(document.body.querySelector('.file-item.is-active')?.textContent).toContain('new.toml')

    const applyButton = document.body.querySelector<HTMLButtonElement>('[data-action="apply"]')
    expect(applyButton?.textContent).toContain('确认保存')
    applyButton!.click()
    expect(apply).toHaveBeenCalledWith('preview-123')

    document.body.querySelector<HTMLButtonElement>('[data-action="close"]')?.click()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('disables apply on errors, jumps to diagnostic file, handles busy and Esc/backdrop', async () => {
    const apply = vi.fn()
    const close = vi.fn()
    const preview = makeReadyPreview({
      summary: {
        operationCount: 1,
        addedFiles: 0,
        modifiedFiles: 1,
        deletedFiles: 0,
        errorCount: 1,
        warningCount: 0,
      },
      diagnostics: [
        makeDiagnostic({ file: 'mods/demo/maps/places/new.toml', message: '字段错误' }),
      ],
    })
    const { props } = mountComponent(
      SavePreviewModal,
      {
        open: true,
        preview,
        busy: false,
        error: null,
        conflictFiles: [],
        impactContext: 'save',
      },
      { onApply: apply, onClose: close },
    )
    await nextTick()
    const applyButton = document.body.querySelector<HTMLButtonElement>('[data-action="apply"]')
    expect(applyButton?.disabled).toBe(true)
    expect(applyButton?.textContent).toContain('存在 1 个 error，修复后才能保存')
    applyButton?.click()
    expect(apply).not.toHaveBeenCalled()

    const diagButton = document.body.querySelector<HTMLButtonElement>('.diagnostic-button')
    expect(diagButton).not.toBeNull()
    diagButton!.click()
    await nextTick()
    expect(document.body.querySelector('.file-item.is-active')?.textContent).toContain('new.toml')

    props.busy = true
    await nextTick()
    expect(document.body.querySelector('[role="dialog"]')?.getAttribute('aria-busy')).toBe('true')
    expect(document.body.querySelector<HTMLButtonElement>('[data-action="close"]')?.disabled).toBe(
      true,
    )
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(close).not.toHaveBeenCalled()
    const backdrop = document.body.querySelector<HTMLElement>('.modal-backdrop')
    backdrop?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(close).not.toHaveBeenCalled()

    props.busy = false
    await nextTick()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('does not close on Escape while previewLoading is true', async () => {
    const close = vi.fn()
    const { props } = mountComponent(
      SavePreviewModal,
      {
        open: true,
        preview: null,
        busy: false,
        previewLoading: true,
        error: null,
        conflictFiles: [],
        impactContext: 'save',
      },
      { onClose: close },
    )
    await nextTick()
    expect(document.body.querySelector<HTMLButtonElement>('[data-action="close"]')?.disabled).toBe(
      true,
    )
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(close).not.toHaveBeenCalled()

    props.previewLoading = false
    await nextTick()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('shows conflict banner with reload and close without ready apply', async () => {
    const reload = vi.fn()
    const close = vi.fn()
    const apply = vi.fn()
    const error: ApiErrorResponse = {
      ok: false,
      code: 'conflict',
      message: '磁盘上的文件已发生变化',
    }
    mountComponent(
      SavePreviewModal,
      {
        open: true,
        preview: makeReadyPreview(),
        busy: false,
        error,
        conflictFiles: ['mods/demo/maps/places/a.toml', 'mods/demo/maps/places/new.toml'],
        impactContext: 'save',
      },
      { onReload: reload, onClose: close, onApply: apply },
    )
    await nextTick()
    const text = document.body.textContent ?? ''
    expect(text).toContain('磁盘上的文件已发生变化')
    expect(text).toContain('mods/demo/maps/places/a.toml')
    expect(text).toContain('mods/demo/maps/places/new.toml')
    expect(document.body.querySelector('[data-action="apply"]')).toBeNull()
    const reloadButton = document.body.querySelector<HTMLButtonElement>('[data-action="reload"]')
    expect(reloadButton?.textContent).toContain('重新加载并保留操作栈')
    reloadButton!.click()
    expect(reload).toHaveBeenCalledTimes(1)
    document.body.querySelector<HTMLButtonElement>('[data-action="close"]')?.click()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('disables conflict reload/close and ignores close gestures while previewLoading', async () => {
    const reload = vi.fn()
    const close = vi.fn()
    const error: ApiErrorResponse = {
      ok: false,
      code: 'conflict',
      message: '磁盘上的文件已发生变化',
    }
    mountComponent(
      SavePreviewModal,
      {
        open: true,
        preview: null,
        busy: false,
        previewLoading: true,
        error,
        conflictFiles: ['mods/demo/maps/places/a.toml'],
        impactContext: 'save',
      },
      { onReload: reload, onClose: close },
    )
    await nextTick()
    const reloadButton = document.body.querySelector<HTMLButtonElement>('[data-action="reload"]')
    expect(reloadButton?.disabled).toBe(true)
    reloadButton?.click()
    const closeButtons = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[data-action="close"]'),
    )
    expect(closeButtons.length).toBeGreaterThan(0)
    expect(closeButtons.every((button) => button.disabled)).toBe(true)
    for (const button of closeButtons) button.click()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    const backdrop = document.body.querySelector<HTMLElement>('[data-testid="save-preview-backdrop"]')!
    backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    await nextTick()
    expect(reload).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })

  it('shows non-conflict inline error with details and suggestions', async () => {
    const error: ApiErrorResponse = {
      ok: false,
      code: 'validation_failed',
      message: '操作校验失败',
      details: { path: 'place.id' },
      suggestions: ['请检查必填字段'],
    }
    mountComponent(SavePreviewModal, {
      open: true,
      preview: null,
      busy: false,
      error,
      conflictFiles: [],
      impactContext: 'save',
    })
    const text = document.body.textContent ?? ''
    expect(text).toContain('操作校验失败')
    expect(text).toContain('place.id')
    expect(text).toContain('请检查必填字段')
  })

  it('renders impact_required summary, cleanup checkboxes, accept and confirm emits', async () => {
    const acceptImpact = vi.fn()
    const confirmImpact = vi.fn()
    const close = vi.fn()
    const cleanupOne = {
      op: 'update_layout' as const,
      targetFile: 'maps/layout/main.toml',
      layout: { removeNodePlaces: ['a'] },
    }
    const cleanupTwo = {
      op: 'upsert_region' as const,
      targetFile: 'maps/regions/r.toml',
      region: {
        id: 'r1',
        name: 'Old Town',
        type: 'district',
        tags: ['city'],
        parent: null,
        default_entry: 'b',
      },
    }
    const impact = makeImpact({
      nodes: [
        { id: 'a', kind: 'place', action: 'delete' },
        { id: 'c', kind: 'place', action: 'cascade-delete' },
      ],
      edges: [
        {
          sourceFile: 'mods/demo/maps/edges/e.toml',
          baseId: 'a_b',
          expandedEdgeIds: ['a_b'],
          action: 'delete',
        },
      ],
      defaultEntries: [{ regionId: 'r1', placeId: 'a', resolution: 'repoint-in-batch' }],
      placeReferences: [],
      layoutReferences: [
        {
          layoutFile: 'mods/demo/maps/layout/main.toml',
          kind: 'node',
          targetId: 'a',
          resolution: 'cleanup-in-batch',
        },
      ],
      requiresConfirmation: true,
      suggestedCleanupOperations: [cleanupOne, cleanupTwo],
    })
    const preview: PreviewResponse = {
      ok: true,
      status: 'impact_required',
      impact,
      diagnostics: [],
      previewId: null,
    }
    mountComponent(
      SavePreviewModal,
      {
        open: true,
        preview,
        busy: false,
        error: null,
        conflictFiles: [],
        impactContext: 'save',
      },
      { onAcceptImpact: acceptImpact, onConfirmImpact: confirmImpact, onClose: close },
    )
    await nextTick()
    const text = document.body.textContent ?? ''
    expect(text).toContain('这一步会影响其他内容，需要你明确确认')
    expect(text).toContain('将删除')
    expect(text).toContain('a')
    expect(text).toContain('级联删除')
    expect(text).toContain('a_b')
    expect(text).toContain('r1')
    expect(text).toContain('main.toml')
    expect(document.body.querySelector('[data-action="apply"]')).toBeNull()
    expect(document.body.textContent).not.toContain('确认保存')

    const checkboxes = Array.from(
      document.body.querySelectorAll<HTMLInputElement>('.cleanup-item input[type="checkbox"]'),
    )
    expect(checkboxes).toHaveLength(2)
    expect(checkboxes.every((checkbox) => checkbox.checked)).toBe(true)
    setCheckbox(checkboxes[0]!, false)
    await nextTick()
    const acceptButton = document.body.querySelector<HTMLButtonElement>('[data-action="accept-impact"]')
    expect(acceptButton?.textContent).toContain('加入所选清理操作到操作栈')
    acceptButton!.click()
    expect(acceptImpact).toHaveBeenCalledWith([cleanupTwo])

    const confirmButton = document.body.querySelector<HTMLButtonElement>(
      '[data-action="confirm-impact"]',
    )
    expect(confirmButton?.textContent).toContain('确认影响并重新预览')
    expect(confirmButton?.disabled).toBe(false)
    confirmButton!.click()
    expect(confirmImpact).toHaveBeenCalledTimes(1)

    document.body.querySelector<HTMLButtonElement>('[data-action="close"]')?.click()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('disables confirm-impact in delete context and labels accept-impact for delete', async () => {
    const acceptImpact = vi.fn()
    const preview: PreviewResponse = {
      ok: true,
      status: 'impact_required',
      impact: makeImpact({
        nodes: [{ id: 'a', kind: 'place', action: 'delete' }],
        requiresConfirmation: true,
        suggestedCleanupOperations: [
          {
            op: 'delete_edge_declaration',
            sourceFile: 'maps/edges/e.toml',
            baseId: 'a_b',
          },
        ],
      }),
      diagnostics: [],
      previewId: null,
    }
    mountComponent(
      SavePreviewModal,
      {
        open: true,
        preview,
        busy: false,
        error: null,
        conflictFiles: [],
        impactContext: 'delete',
      },
      { onAcceptImpact: acceptImpact },
    )
    await nextTick()
    const acceptButton = document.body.querySelector<HTMLButtonElement>('[data-action="accept-impact"]')
    expect(acceptButton?.textContent).toContain('确认删除并加入操作栈')
    acceptButton!.click()
    expect(acceptImpact).toHaveBeenCalledWith([
      { op: 'delete_edge_declaration', sourceFile: 'maps/edges/e.toml', baseId: 'a_b' },
    ])
    expect(
      document.body.querySelector<HTMLButtonElement>('[data-action="confirm-impact"]')?.disabled,
    ).toBe(true)
  })

  it('detects inline TOML comments but ignores # inside quoted strings', async () => {
    const baseFile = makeReadyPreview().files[0]!
    const mountWithOldText = async (oldText: string) => {
      cleanup()
      mountComponent(SavePreviewModal, {
        open: true,
        preview: makeReadyPreview({
          files: [{ ...baseFile, oldText, canonicalized: true }],
        }),
        busy: false,
        error: null,
        conflictFiles: [],
        impactContext: 'save',
      })
      await nextTick()
    }
    await mountWithOldText('id = "a"\nurl = "https://example.com/#frag"\ntitle = "A # B"\n')
    expect(document.body.querySelector('.canonical-comment-warning')).toBeNull()
    await mountWithOldText('id = "a" # 行内注释\n')
    const warning = document.body.querySelector('.canonical-comment-warning')
    expect(warning).not.toBeNull()
    expect(warning?.textContent).toContain('注释')
  })

  it('treats removed lines beginning with --- text as deletions instead of file headers', async () => {
    const baseFile = makeReadyPreview().files[0]!
    const preview = makeReadyPreview({
      files: [
        {
          ...baseFile,
          unifiedDiff:
            '--- a/mods/demo/maps/places/a.toml\n+++ b/mods/demo/maps/places/a.toml\n@@ -1,2 +1,1 @@\n name = "Old"\n--- text\n+name = "New"\n',
        },
      ],
    })
    mountComponent(SavePreviewModal, {
      open: true,
      preview,
      busy: false,
      error: null,
      conflictFiles: [],
      impactContext: 'save',
    })
    await nextTick()
    const delLines = Array.from(document.body.querySelectorAll<HTMLElement>('.diff-line.is-del'))
    expect(delLines.some((line) => (line.textContent ?? '').includes('-- text'))).toBe(true)
    const metaLines = Array.from(
      document.body.querySelectorAll<HTMLElement>('.diff-line.is-meta'),
    )
    expect(metaLines.some((line) => (line.textContent ?? '').includes('--- text'))).toBe(false)
    const addLines = Array.from(document.body.querySelectorAll<HTMLElement>('.diff-line.is-add'))
    expect(addLines.some((line) => (line.textContent ?? '').includes('++ b/'))).toBe(false)
  })

  it('disables confirm-impact when suggested cleanup includes delete_edge_declaration', async () => {
    const preview: PreviewResponse = {
      ok: true,
      status: 'impact_required',
      impact: makeImpact({
        nodes: [{ id: 'a', kind: 'place', action: 'delete' }],
        requiresConfirmation: true,
        suggestedCleanupOperations: [
          {
            op: 'delete_edge_declaration',
            sourceFile: 'maps/edges/e.toml',
            baseId: 'a_b',
          },
        ],
      }),
      diagnostics: [],
      previewId: null,
    }
    mountComponent(SavePreviewModal, {
      open: true,
      preview,
      busy: false,
      error: null,
      conflictFiles: [],
      impactContext: 'save',
    })
    await nextTick()
    expect(
      document.body.querySelector<HTMLButtonElement>('[data-action="confirm-impact"]')?.disabled,
    ).toBe(true)
  })

  it('disables accept-impact in save context with zero selected cleanup but keeps delete context enabled', async () => {
    const acceptImpact = vi.fn()
    const previewSave: PreviewResponse = {
      ok: true,
      status: 'impact_required',
      impact: makeImpact({
        nodes: [{ id: 'a', kind: 'place', action: 'delete' }],
        requiresConfirmation: true,
        suggestedCleanupOperations: [
          {
            op: 'update_layout',
            targetFile: 'maps/layout/main.toml',
            layout: { removeNodePlaces: ['a'] },
          },
        ],
      }),
      diagnostics: [],
      previewId: null,
    }
    mountComponent(
      SavePreviewModal,
      {
        open: true,
        preview: previewSave,
        busy: false,
        error: null,
        conflictFiles: [],
        impactContext: 'save',
      },
      { onAcceptImpact: acceptImpact },
    )
    await nextTick()
    const checkbox = document.body.querySelector<HTMLInputElement>(
      '.cleanup-item input[type="checkbox"]',
    )
    expect(checkbox).not.toBeNull()
    setCheckbox(checkbox!, false)
    await nextTick()
    const saveAccept = document.body.querySelector<HTMLButtonElement>(
      '[data-action="accept-impact"]',
    )
    expect(saveAccept?.disabled).toBe(true)
    saveAccept?.click()
    expect(acceptImpact).not.toHaveBeenCalled()

    cleanup()
    const previewDelete: PreviewResponse = {
      ok: true,
      status: 'impact_required',
      impact: makeImpact({
        nodes: [{ id: 'a', kind: 'place', action: 'delete' }],
        requiresConfirmation: true,
        suggestedCleanupOperations: [],
      }),
      diagnostics: [],
      previewId: null,
    }
    mountComponent(
      SavePreviewModal,
      {
        open: true,
        preview: previewDelete,
        busy: false,
        error: null,
        conflictFiles: [],
        impactContext: 'delete',
      },
      { onAcceptImpact: acceptImpact },
    )
    await nextTick()
    const deleteAccept = document.body.querySelector<HTMLButtonElement>(
      '[data-action="accept-impact"]',
    )
    expect(deleteAccept?.disabled).toBe(false)
    expect(deleteAccept?.textContent).toContain('确认删除并加入操作栈')
    deleteAccept?.click()
    expect(acceptImpact).toHaveBeenLastCalledWith([])
  })
})

describe('InspectorPanel layout disclosure', () => {
  beforeEach(() => {
    cleanup()
  })
  afterEach(() => {
    cleanup()
  })

  it('keeps layout settings collapsed by default and closes them when selecting a form', async () => {
    const { host, props } = mountComponent(InspectorPanel, {
      workspace: makeWorkspace(),
      selection: null,
      scopeId: 'a',
      layoutPositions: {},
      validationDiagnostics: [],
    })
    await nextTick()
    const details = host.querySelector<HTMLDetailsElement>('details.layout-disclosure')!
    expect(details).not.toBeNull()
    expect(details.open).toBe(false)
    expect(details.hasAttribute('open')).toBe(false)
    const summary = details.querySelector('summary')!
    expect(summary.textContent).toContain('视觉布局设置（可选）')
    expect(summary.textContent).toContain('maps/layout/main.toml')
    expect(details.querySelector('.layout-inspector')).not.toBeNull()

    summary.click()
    await nextTick()
    expect(details.open).toBe(true)
    expect(details.hasAttribute('open')).toBe(true)

    props.selection = { kind: 'place', id: 'a' }
    await nextTick()
    expect(details.open).toBe(false)
    expect(details.hasAttribute('open')).toBe(false)

    summary.click()
    await nextTick()
    expect(details.open).toBe(true)
  })
})

describe('InspectorPanel suggested files', () => {
  beforeEach(() => {
    cleanup()
  })
  afterEach(() => {
    cleanup()
  })

  function mountInspector(scopeId: string) {
    return mountComponent(InspectorPanel, {
      workspace: makeWorkspace(),
      selection: null,
      scopeId,
      layoutPositions: {},
      validationDiagnostics: [],
    })
  }

  it('suggests a matching-category parent file when creating a region from a place scope', async () => {
    const { host } = mountInspector('a')
    host.querySelector<HTMLButtonElement>('button[aria-label="新建区域"]')!.click()
    await nextTick()
    const target = getField<HTMLInputElement>(host, 'targetFile').value
    expect(target).toMatch(/^maps\/regions\/.+\.toml$/)
    expect(target).not.toContain('maps/places/')
  })

  it('does not prefill a region file when creating a place from a region scope', async () => {
    const { host } = mountInspector('r1')
    host.querySelector<HTMLButtonElement>('button[aria-label="新建地点"]')!.click()
    await nextTick()
    const target = getField<HTMLInputElement>(host, 'targetFile').value
    expect(target).toMatch(/^maps\/places\/.+\.toml$/)
    expect(target).not.toContain('maps/regions/')
  })

  it('does not suggest a locked scope file and uses the edge category fallback for edges', async () => {
    const locked = mountInspector('b')
    locked.host.querySelector<HTMLButtonElement>('button[aria-label="新建地点"]')!.click()
    await nextTick()
    expect(getField<HTMLInputElement>(locked.host, 'targetFile').value).not.toBe(
      'maps/places/locked.toml',
    )
    cleanup()

    const edge = mountInspector('a')
    edge.host.querySelector<HTMLButtonElement>('button[aria-label="新建通道"]')!.click()
    await nextTick()
    const target = getField<HTMLInputElement>(edge.host, 'targetFile').value
    expect(target).toMatch(/^maps\/edges\/.+\.toml$/)
  })
})

describe('no native dialogs', () => {
  const alertSpy = vi.fn()
  beforeEach(() => {
    window.alert = alertSpy
    alertSpy.mockClear()
  })
  afterEach(() => {
    expect(alertSpy).not.toHaveBeenCalled()
  })
  it('never calls window.alert in forms', () => {
    expect(alertSpy).not.toHaveBeenCalled()
  })
})
