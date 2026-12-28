// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import MapTree from './MapTree.vue'
import type { ModWorkspaceDto } from '../../shared/contracts'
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
        file: 'mods/demo/maps/places/b.toml',
        logicalPath: 'maps/places/b.toml',
        category: 'places',
        sha256: 'h2',
        originalText: '',
        locked: true,
        lockedReason: '来源文件为只读',
      },
    ],
    places: [
      {
        id: 'a',
        name: 'Tavern',
        type: 'inn',
        tags: ['safe'],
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
        access_condition: null,
        sourceFile: 'mods/demo/maps/places/b.toml',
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
    edgeDeclarations: [],
    layouts: [],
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
        { kind: 'place', id: 'a', name: 'Tavern', type: 'inn', tags: ['safe'], parent: 'r1' },
        { kind: 'place', id: 'b', name: 'Shop', type: 'shop', tags: [], parent: 'r1' },
      ],
      edges: [],
      layouts: [],
    },
    diagnostics: [],
    manifest: { files: [], directories: [] },
  }
}

interface TreeProps {
  workspace: ModWorkspaceDto
  selection: Selection | null
  search: string
  filters?: { kind: 'all' | 'place' | 'region'; lockedOnly?: boolean; taggedOnly?: boolean }
}

let mountedApp: ReturnType<typeof createApp> | null = null
let host: HTMLDivElement | null = null

function mountTree(initial: Partial<TreeProps> = {}) {
  host = document.createElement('div')
  document.body.appendChild(host)
  const props = reactive<TreeProps>({
    workspace: makeWorkspace(),
    selection: null,
    search: '',
    filters: { kind: 'all' },
    ...initial,
  })
  const select = vi.fn()
  const enterScope = vi.fn()
  const searchUpdate = vi.fn()
  const app = createApp({
    render: () =>
      h(MapTree, {
        workspace: props.workspace,
        selection: props.selection,
        search: props.search,
        filters: props.filters,
        onSelect: select,
        onEnterScope: enterScope,
        'onUpdate:search': searchUpdate,
      }),
  })
  app.mount(host)
  mountedApp = app
  return { host, props, select, enterScope, searchUpdate }
}

function rowByName(container: HTMLElement, name: string): HTMLElement {
  const rows = Array.from(container.querySelectorAll<HTMLElement>('.tree-row'))
  const row = rows.find((item) => (item.textContent ?? '').includes(name))
  if (!row) throw new Error(`row not found: ${name}`)
  return row
}

afterEach(() => {
  mountedApp?.unmount()
  mountedApp = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
})

describe('MapTree', () => {
  it('renders hierarchical region/place rows with types, entry and locked badges, counts and no search input', () => {
    const { host: container, searchUpdate } = mountTree()
    const rows = container.querySelectorAll('.tree-row')
    expect(rows).toHaveLength(3)
    const text = container.textContent ?? ''
    expect(text).toContain('Old Town')
    expect(text).toContain('Tavern')
    expect(text).toContain('Shop')
    expect(text).toContain('district')
    expect(text).toContain('inn')
    expect(text).toContain('shop')
    expect(text).toContain('入口')
    expect(text).toContain('已锁定')
    expect(text).toContain('共 3 项')
    const shopRow = rowByName(container, 'Shop')
    expect(shopRow.querySelector('.badge-locked')?.getAttribute('title')).toContain('来源文件为只读')
    expect(container.querySelector('input')).toBeNull()
    expect(container.querySelector('select')).toBeNull()
    expect(searchUpdate).not.toHaveBeenCalled()
  })

  it('filters reactively by the search prop and restores rows when cleared', async () => {
    const { host: container, props } = mountTree()
    props.search = 'tavern'
    await nextTick()
    let rows = Array.from(container.querySelectorAll<HTMLElement>('.tree-row'))
    expect(rows).toHaveLength(1)
    expect(rows[0]!.textContent).toContain('Tavern')
    expect(container.textContent).not.toContain('Old Town')
    expect(container.textContent).not.toContain('Shop')
    props.search = 'TAVERN'
    await nextTick()
    expect(container.querySelectorAll('.tree-row')).toHaveLength(1)
    props.search = ''
    await nextTick()
    rows = Array.from(container.querySelectorAll<HTMLElement>('.tree-row'))
    expect(rows).toHaveLength(3)
  })

  it('filters by kind, lockedOnly and taggedOnly', async () => {
    const { host: container, props } = mountTree()
    props.filters = { kind: 'place' }
    await nextTick()
    expect(container.querySelectorAll('.tree-row')).toHaveLength(2)
    expect(container.textContent).not.toContain('Old Town')
    props.filters = { kind: 'all', lockedOnly: true }
    await nextTick()
    expect(container.querySelectorAll('.tree-row')).toHaveLength(1)
    expect(container.textContent).toContain('Shop')
    props.filters = { kind: 'all', taggedOnly: true }
    await nextTick()
    expect(container.querySelectorAll('.tree-row')).toHaveLength(2)
    expect(container.textContent).toContain('Tavern')
    expect(container.textContent).toContain('Old Town')
    expect(container.textContent).not.toContain('Shop')
  })

  it('emits select on click, enter-scope on double click, marks selection and collapses locally', async () => {
    const { host: container, props, select, enterScope } = mountTree()
    props.selection = { kind: 'place', id: 'a' }
    await nextTick()
    const tavern = rowByName(container, 'Tavern')
    expect(tavern.classList.contains('is-selected')).toBe(true)
    expect(tavern.getAttribute('aria-selected')).toBe('true')

    tavern.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(select).toHaveBeenCalledWith({ kind: 'place', id: 'a' })

    const shop = rowByName(container, 'Shop')
    shop.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(enterScope).toHaveBeenCalledWith('b')

    const region = rowByName(container, 'Old Town')
    const toggle = region.querySelector<HTMLButtonElement>('.tree-toggle')
    expect(toggle).not.toBeNull()
    toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(select).toHaveBeenCalledTimes(1)
    expect(container.querySelectorAll('.tree-row')).toHaveLength(1)
    toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(container.querySelectorAll('.tree-row')).toHaveLength(3)
  })

  it('shows an empty state when filters match nothing', async () => {
    const { host: container, props } = mountTree()
    props.search = 'missing'
    await nextTick()
    expect(container.querySelectorAll('.tree-row')).toHaveLength(0)
    expect(container.textContent).toContain('没有匹配')
  })
})
