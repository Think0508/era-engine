// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import MapCanvas, {
  borderAnchor,
  clientDeltaToNormalized,
  clientToViewBoxPoint,
  computeContentFitViewport,
  worldTagCategory,
} from './MapCanvas.vue'
import type {
  CompiledEdgeDto,
  CompiledNodeDto,
  ModWorkspaceDto,
} from '../../shared/contracts'
import type { Selection } from '../types'
import { buildGraphView } from '../utils/graph-view'
import type { GraphEdgeView, GraphNodeView, GraphView, RouteHighlight } from '../utils/graph-view'
import { computeDeterministicLayout } from '../utils/graph-layout'

function makeWorkspace(): ModWorkspaceDto {
  const nodes: CompiledNodeDto[] = [
    { kind: 'region', id: 'r1', name: '城内', type: 'district', tags: [], parent: null, defaultEntry: 'p1' },
    {
      kind: 'place',
      id: 'p1',
      name: '客栈',
      type: 'inn',
      tags: ['safe'],
      parent: 'r1',
      accessCondition: 'traveler.talents.key >= 1',
    },
    { kind: 'place', id: 'p2', name: '药铺', type: 'shop', tags: [], parent: 'r1' },
    { kind: 'region', id: 'r2', name: '江南', type: 'district', tags: [], parent: null, defaultEntry: 'p3' },
    { kind: 'place', id: 'p3', name: '渡口', type: 'dock', tags: [], parent: 'r2' },
  ]
  const edges: CompiledEdgeDto[] = [
    {
      id: 'e1:forward',
      from: 'p1',
      to: 'p2',
      timeCost: 15,
      condition: 'traveler.talents.key >= 1',
      sourceFile: 'mods/demo/maps/edges/e.toml',
      declarationId: 'e1',
      direction: 'forward',
    },
    {
      id: 'e2:forward',
      from: 'p1',
      to: 'p3',
      timeCost: 30,
      sourceFile: 'mods/demo/maps/edges/e.toml',
      declarationId: 'e2',
      direction: 'forward',
    },
    {
      id: 'obstacle:forward',
      from: 'p2',
      to: 'p1',
      timeCost: 5,
      condition: 'traveler.talents.key >= 1',
      sourceFile: 'mods/demo/maps/edges/e.toml',
      declarationId: 'obstacle',
      direction: 'forward',
    },
  ]
  return {
    modName: 'demo',
    displayLabel: '示例模组',
    metaId: 'demo',
    metaIdValid: true,
    startingLocation: null,
    version: 'v1',
    loadedAt: 1,
    mapFiles: [],
    places: [],
    regions: [],
    edgeDeclarations: [],
    layouts: [],
    compiled: { nodes, edges, layouts: [] },
    diagnostics: [],
    manifest: { files: [], directories: [] },
  }
}

function makeNode(
  overrides: Partial<GraphNodeView> & Pick<GraphNodeView, 'id' | 'name' | 'kind'>,
): GraphNodeView {
  return {
    type: null,
    parent: null,
    tags: [],
    isExternal: false,
    isEntry: false,
    isLocked: false,
    isAggregate: false,
    ...overrides,
    layoutPlaceId: overrides.layoutPlaceId ?? overrides.id,
  }
}

function makeEdge(
  overrides: Partial<GraphEdgeView> & Pick<GraphEdgeView, 'id' | 'from' | 'to'>,
): GraphEdgeView {
  const id = overrides.id
  return {
    ...overrides,
    id,
    baseId: overrides.baseId ?? id.split(':')[0]!,
    from: overrides.from,
    to: overrides.to,
    timeCost: overrides.timeCost ?? 15,
    condition: overrides.condition ?? null,
    blockedMessage: overrides.blockedMessage ?? null,
    kind: overrides.kind ?? 'real',
    aggregateCount: overrides.aggregateCount ?? 1,
    editable: overrides.editable ?? true,
    edgeGroup: overrides.edgeGroup ?? 'edge',
  }
}

function withLayoutPlaceIds(view: GraphView): GraphView {
  return {
    ...view,
    nodes: view.nodes.map((node) => ({ ...node, layoutPlaceId: node.id })),
  }
}

function makeWorldFixture() {
  const compiledNodes: CompiledNodeDto[] = [
    { kind: 'region', id: 'r', name: '古墓派', type: 'district', tags: [], parent: null, defaultEntry: 'b' },
    { kind: 'place', id: 'b', name: '古墓地宫', type: 'cave', tags: [], parent: 'r' },
    { kind: 'place', id: 'luoyang', name: '洛阳', type: 'city', tags: [], parent: null },
    { kind: 'place', id: 'huashan', name: '华山派', type: 'sect', tags: [], parent: null },
    {
      kind: 'place',
      id: 'zhuxia',
      name: '朱武连环庄',
      type: 'estate',
      tags: [],
      parent: null,
      accessCondition: 'traveler.items.token >= 1',
    },
    { kind: 'place', id: 'tianshan', name: '天山缥缈峰', type: 'mountain', tags: [], parent: null },
    { kind: 'place', id: 'lake', name: '太湖', type: 'lake', tags: [], parent: null },
    { kind: 'place', id: 'road', name: '蜀道', type: 'road', tags: [], parent: null },
  ]
  const edgeSource = 'mods/demo/maps/edges/world.toml'
  const compiledEdges: CompiledEdgeDto[] = [
    {
      id: 'edge_lh:forward',
      from: 'luoyang',
      to: 'huashan',
      timeCost: 30,
      condition: 'traveler.talents.key >= 1',
      sourceFile: edgeSource,
      declarationId: 'edge_lh',
      direction: 'forward',
    },
    {
      id: 'edge_lh:reverse',
      from: 'huashan',
      to: 'luoyang',
      timeCost: 30,
      condition: 'traveler.talents.key >= 1',
      sourceFile: edgeSource,
      declarationId: 'edge_lh',
      direction: 'reverse',
    },
    {
      id: 'edge_lz:forward',
      from: 'luoyang',
      to: 'zhuxia',
      timeCost: 120,
      sourceFile: edgeSource,
      declarationId: 'edge_lz',
      direction: 'forward',
    },
    {
      id: 'edge_rz:forward',
      from: 'b',
      to: 'zhuxia',
      timeCost: 45,
      sourceFile: edgeSource,
      declarationId: 'edge_rz',
      direction: 'forward',
    },
    {
      id: 'sc1:forward',
      from: 'luoyang',
      to: 'tianshan',
      timeCost: 15,
      sourceFile: edgeSource,
      declarationId: 'sc1',
      direction: 'forward',
    },
    {
      id: 'sc2:forward',
      from: 'luoyang',
      to: 'lake',
      timeCost: 10,
      sourceFile: edgeSource,
      declarationId: 'sc2',
      direction: 'forward',
    },
    {
      id: 'sc2:reverse',
      from: 'lake',
      to: 'luoyang',
      timeCost: 10,
      sourceFile: edgeSource,
      declarationId: 'sc2',
      direction: 'reverse',
    },
    {
      id: 'sc3:forward',
      from: 'lake',
      to: 'luoyang',
      timeCost: 12,
      sourceFile: edgeSource,
      declarationId: 'sc3',
      direction: 'forward',
    },
  ]
  const workspace: ModWorkspaceDto = {
    modName: 'demo',
    displayLabel: '示例模组',
    metaId: 'demo',
    metaIdValid: true,
    startingLocation: null,
    version: 'v1',
    loadedAt: 1,
    mapFiles: [],
    places: [],
    regions: [],
    edgeDeclarations: [],
    layouts: [],
    compiled: { nodes: compiledNodes, edges: compiledEdges, layouts: [] },
    diagnostics: [],
    manifest: { files: [], directories: [] },
  }
  const nodes: GraphNodeView[] = [
    makeNode({ id: 'luoyang', kind: 'place', name: '洛阳', type: 'city' }),
    makeNode({
      id: 'r',
      kind: 'region',
      name: '古墓派',
      type: 'district',
      isAggregate: true,
      internalPlaceCount: 2,
      layoutPlaceId: 'b',
    }),
    makeNode({ id: 'huashan', kind: 'place', name: '华山派', type: 'sect' }),
    makeNode({
      id: 'zhuxia',
      kind: 'place',
      name: '朱武连环庄',
      type: 'estate',
      isEntry: true,
      isExternal: true,
      isLocked: true,
    }),
    makeNode({ id: 'tianshan', kind: 'place', name: '天山缥缈峰', type: 'mountain' }),
    makeNode({ id: 'lake', kind: 'place', name: '太湖', type: 'lake' }),
    makeNode({ id: 'road', kind: 'place', name: '蜀道', type: 'road' }),
  ]
  const edges: GraphEdgeView[] = [
    makeEdge({
      id: 'edge_lh:forward',
      baseId: 'edge_lh',
      from: 'luoyang',
      to: 'huashan',
      timeCost: 30,
      condition: 'traveler.talents.key >= 1',
      kind: 'real',
    }),
    makeEdge({
      id: 'edge_lz:forward',
      baseId: 'edge_lz',
      from: 'luoyang',
      to: 'zhuxia',
      timeCost: 120,
      kind: 'real',
    }),
    makeEdge({
      id: 'edge_rz:forward',
      baseId: 'edge_rz',
      from: 'r',
      to: 'zhuxia',
      timeCost: 45,
      kind: 'real',
    }),
    makeEdge({
      id: 'sc1:forward',
      baseId: 'sc1',
      from: 'luoyang',
      to: 'tianshan',
      timeCost: 15,
      kind: 'shortcut',
      edgeGroup: 'other',
    }),
    makeEdge({
      id: 'sc2:forward',
      baseId: 'sc2',
      from: 'luoyang',
      to: 'lake',
      timeCost: 10,
      kind: 'shortcut',
      edgeGroup: 'other',
    }),
    makeEdge({
      id: 'sc3:forward',
      baseId: 'sc3',
      from: 'lake',
      to: 'luoyang',
      timeCost: 12,
      kind: 'shortcut',
      edgeGroup: 'other',
    }),
  ]
  const view: GraphView = {
    scope: { kind: 'world' },
    breadcrumb: [],
    nodes,
    edges,
    scopeAnchorId: null,
  }
  const positions = {
    luoyang: { x: 0.1, y: 0.2, w: 0.098, h: 0.05 },
    huashan: { x: 0.4, y: 0.2, w: 0.098, h: 0.05 },
    r: { x: 0.7, y: 0.2, w: 0.098, h: 0.05 },
    zhuxia: { x: 0.1, y: 0.5, w: 0.098, h: 0.05 },
    tianshan: { x: 0.4, y: 0.5, w: 0.098, h: 0.05 },
    lake: { x: 0.7, y: 0.5, w: 0.098, h: 0.05 },
    road: { x: 0.4, y: 0.8, w: 0.098, h: 0.05 },
  }
  return { workspace, view, positions }
}

function makeCardScopeFixture() {
  const workspace = makeWorkspace()
  const nodes: GraphNodeView[] = [
    makeNode({
      id: 'r1',
      kind: 'region',
      name: '城内',
      type: 'district',
      isAggregate: true,
      internalPlaceCount: 2,
      layoutPlaceId: 'p1',
    }),
    makeNode({
      id: 'r2',
      kind: 'region',
      name: '江南',
      type: 'district',
      isAggregate: true,
      internalPlaceCount: 1,
      layoutPlaceId: 'p3',
    }),
  ]
  const view: GraphView = {
    scope: { kind: 'node', id: 'root' },
    breadcrumb: [],
    nodes,
    edges: [],
    scopeAnchorId: null,
  }
  return { workspace, view }
}

function positionsFor(workspace: ModWorkspaceDto, view: GraphView) {
  return computeDeterministicLayout({
    nodes: view.nodes.map((node) => ({ id: node.id, kind: node.kind, parent: node.parent })),
    edges: view.edges.map((edge) => ({ from: edge.from, to: edge.to })),
    existing: workspace.layouts,
  })
}

interface CanvasProps {
  workspace: ModWorkspaceDto
  view: GraphView
  positions: Record<string, { x: number; y: number; w: number; h: number }>
  selection: Selection | null
  highlight: RouteHighlight | null
  canDrag: boolean
  backgroundUrl: string | null
  subgraphMode: 'network' | 'radial'
  canAutoArrange: boolean
}

let mountedApp: ReturnType<typeof createApp> | null = null
let host: HTMLDivElement | null = null

function mountCanvas(
  options: {
    workspace?: ModWorkspaceDto
    scope?: string | null
    positions?: CanvasProps['positions']
    canDrag?: boolean
    view?: GraphView
    backgroundUrl?: string | null
    subgraphMode?: 'network' | 'radial'
    canAutoArrange?: boolean
  } = {},
) {
  host = document.createElement('div')
  document.body.appendChild(host)
  const workspace = options.workspace ?? makeWorkspace()
  const view =
    options.view ??
    withLayoutPlaceIds(buildGraphView(workspace, options.scope ?? null))
  const props = reactive<CanvasProps>({
    workspace,
    view,
    positions: options.positions ?? positionsFor(workspace, view),
    selection: null,
    highlight: null,
    canDrag: options.canDrag ?? false,
    backgroundUrl: options.backgroundUrl ?? null,
    subgraphMode: options.subgraphMode ?? 'network',
    canAutoArrange: options.canAutoArrange ?? true,
  })
  const select = vi.fn()
  const enterScope = vi.fn()
  const moveNode = vi.fn()
  const changeSubgraphMode = vi.fn()
  const autoArrange = vi.fn()
  const app = createApp({
    render: () =>
      h(MapCanvas, {
        workspace: props.workspace,
        view: props.view,
        positions: props.positions,
        selection: props.selection,
        highlight: props.highlight,
        canDrag: props.canDrag,
        backgroundUrl: props.backgroundUrl,
        subgraphMode: props.subgraphMode,
        canAutoArrange: props.canAutoArrange,
        onSelect: select,
        onEnterScope: enterScope,
        onMoveNode: moveNode,
        onChangeSubgraphMode: changeSubgraphMode,
        onAutoArrange: autoArrange,
      }),
  })
  app.mount(host)
  mountedApp = app
  return { host, props, workspace, select, enterScope, moveNode, changeSubgraphMode, autoArrange }
}

function setScope(props: CanvasProps, workspace: ModWorkspaceDto, scope: string | null) {
  const view = withLayoutPlaceIds(buildGraphView(workspace, scope))
  props.view = view
  props.positions = positionsFor(workspace, view)
}

function click(el: Element) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
}

function dblclick(el: Element) {
  el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
}

function firePointer(el: Element, type: string, clientX: number, clientY: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  el.dispatchEvent(event)
}

function parseEdgePath(d: string): {
  p1: { x: number; y: number }
  p2: { x: number; y: number }
  control?: { x: number; y: number }
} {
  const nums = (d.match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi) ?? []).map(Number)
  if (d.includes('Q')) {
    expect(nums).toHaveLength(6)
    return {
      p1: { x: nums[0]!, y: nums[1]! },
      control: { x: nums[2]!, y: nums[3]! },
      p2: { x: nums[4]!, y: nums[5]! },
    }
  }
  expect(d).toContain('L')
  expect(nums).toHaveLength(4)
  return {
    p1: { x: nums[0]!, y: nums[1]! },
    p2: { x: nums[2]!, y: nums[3]! },
  }
}

function expectOnBorder(
  point: { x: number; y: number },
  rect: { x: number; y: number; w: number; h: number },
) {
  const tol = 0.02
  const onVertical =
    (Math.abs(point.x - rect.x) <= tol || Math.abs(point.x - (rect.x + rect.w)) <= tol) &&
    point.y >= rect.y - tol &&
    point.y <= rect.y + rect.h + tol
  const onHorizontal =
    (Math.abs(point.y - rect.y) <= tol || Math.abs(point.y - (rect.y + rect.h)) <= tol) &&
    point.x >= rect.x - tol &&
    point.x <= rect.x + rect.w + tol
  expect(onVertical || onHorizontal).toBe(true)
  const strictlyInside =
    point.x > rect.x + tol &&
    point.x < rect.x + rect.w - tol &&
    point.y > rect.y + tol &&
    point.y < rect.y + rect.h - tol
  expect(strictlyInside).toBe(false)
}

afterEach(() => {
  mountedApp?.unmount()
  mountedApp = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
})

describe('borderAnchor and worldTagCategory', () => {
  it('intersects horizontal, vertical and diagonal rays with the rect border', () => {
    const rect = { x: 100, y: 200, w: 100, h: 60 }
    const cx = 150
    const cy = 230

    expect(borderAnchor(rect, cx, cy)).toEqual({ x: cx, y: rect.y })

    const right = borderAnchor(rect, 500, cy)
    expect(right.x).toBeCloseTo(200)
    expect(right.y).toBeCloseTo(cy)
    const left = borderAnchor(rect, -500, cy)
    expect(left.x).toBeCloseTo(100)
    expect(left.y).toBeCloseTo(cy)

    const down = borderAnchor(rect, cx, 500)
    expect(down.x).toBeCloseTo(cx)
    expect(down.y).toBeCloseTo(260)
    const up = borderAnchor(rect, cx, -500)
    expect(up.x).toBeCloseTo(cx)
    expect(up.y).toBeCloseTo(200)

    const corner = borderAnchor(rect, 200, 260)
    expect(corner.x).toBeCloseTo(200)
    expect(corner.y).toBeCloseTo(260)

    const diagonal = borderAnchor(rect, 300, 240)
    expect(diagonal.x).toBeCloseTo(200)
    expect(diagonal.y).toBeCloseTo(233.3333, 3)
    expectOnBorder(diagonal, rect)
  })

  it('maps node types and region kind to five visual categories', () => {
    const classify = (overrides: Partial<GraphNodeView>) =>
      worldTagCategory(makeNode({ id: 'n', name: 'n', kind: 'place', ...overrides }))

    expect(classify({ type: 'city' })).toBe('city')
    expect(classify({ type: 'capital' })).toBe('city')
    expect(classify({ type: 'town' })).toBe('city')

    expect(classify({ type: 'mountain' })).toBe('mountain')
    expect(classify({ type: 'peak' })).toBe('mountain')

    expect(classify({ type: 'lake' })).toBe('water-road')
    expect(classify({ type: 'road' })).toBe('water-road')
    expect(classify({ type: 'pass' })).toBe('water-road')

    expect(classify({ kind: 'region', type: 'district' })).toBe('sect')
    expect(classify({ type: 'sect' })).toBe('sect')
    expect(classify({ type: 'faction' })).toBe('sect')
    expect(classify({ type: 'temple' })).toBe('sect')

    expect(classify({ type: 'estate' })).toBe('estate')
    expect(classify({ type: null })).toBe('estate')
  })
})

describe('MapCanvas', () => {
  it('renders world trunk nodes and edges without aggregate notes', () => {
    const world = makeWorldFixture()
    const { host: container } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
    })
    const svg = container.querySelector<SVGSVGElement>('.map-canvas')
    expect(svg).not.toBeNull()
    const initialViewBox = svg!.getAttribute('viewBox')!.split(' ').map(Number)
    for (const box of Array.from(container.querySelectorAll('.node-box'))) {
      const bx = Number(box.getAttribute('x'))
      const by = Number(box.getAttribute('y'))
      const bw = Number(box.getAttribute('width'))
      const bh = Number(box.getAttribute('height'))
      expect(bx).toBeGreaterThanOrEqual(initialViewBox[0]!)
      expect(by).toBeGreaterThanOrEqual(initialViewBox[1]!)
      expect(bx + bw).toBeLessThanOrEqual(initialViewBox[0]! + initialViewBox[2]!)
      expect(by + bh).toBeLessThanOrEqual(initialViewBox[1]! + initialViewBox[3]!)
    }
    const text = svg!.textContent ?? ''
    expect(text).toContain('洛阳')
    expect(text).toContain('古墓派')
    expect(text).toContain('默认入口：古墓地宫')
    expect(text).toContain('共 2 个地点（含下级）')
    expect(text).not.toContain('聚合视图')
    expect(container.querySelector('.aggregate-note')).toBeNull()
    expect(container.querySelector('.aggregate-edge')).toBeNull()
    const region = container.querySelector('[data-node-id="r"]')!
    expect(region.classList.contains('node-aggregate')).toBe(true)
    expect(region.querySelector('.world-tag-box')?.getAttribute('stroke-dasharray')).toBe('4 2')
  })

  it('renders world trunk edges as border-anchored paths and emits selection', () => {
    const world = makeWorldFixture()
    const { host: container, select } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
    })
    const lz = container.querySelector('[data-edge-id="edge_lz:forward"]')!
    expect(lz.classList.contains('edge-real')).toBe(true)
    expect(lz.classList.contains('aggregate-edge')).toBe(false)
    expect(lz.classList.contains('shortcut-edge')).toBe(false)
    expect(lz.getAttribute('data-edge-kind')).toBe('real')
    expect(lz.getAttribute('data-editable')).toBe('true')
    const lzLine = lz.querySelector('path.edge-line')!
    expect(lzLine).not.toBeNull()
    expect(lzLine.tagName.toLowerCase()).toBe('path')
    expect(lz.querySelector('path.edge-hit')?.getAttribute('d')).toBe(lzLine.getAttribute('d'))
    const tagRect = (id: string) => {
      const r = container.querySelector(`[data-node-id="${id}"] .world-tag-box`)!
      const x = Number(r.getAttribute('x'))
      const y = Number(r.getAttribute('y'))
      return { x, y, w: Number(r.getAttribute('width')), h: Number(r.getAttribute('height')) }
    }
    const lzPath = parseEdgePath(lzLine.getAttribute('d')!)
    expectOnBorder(lzPath.p1, tagRect('luoyang'))
    expectOnBorder(lzPath.p2, tagRect('zhuxia'))

    const lh = container.querySelector('[data-edge-id="edge_lh:forward"]')!
    const lhPath = parseEdgePath(lh.querySelector('path.edge-line')!.getAttribute('d')!)
    expectOnBorder(lhPath.p1, tagRect('luoyang'))
    expectOnBorder(lhPath.p2, tagRect('huashan'))

    click(lh)
    expect(select).toHaveBeenCalledWith({ kind: 'edge', id: 'edge_lh:forward' })
  })

  it('hides shortcuts by default and reveals curved parallel shortcuts via 密道捷径', async () => {
    const world = makeWorldFixture()
    const { host: container, props } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
    })
    expect(container.querySelectorAll('[data-edge-kind="shortcut"]')).toHaveLength(0)
    expect(container.querySelectorAll('.shortcut-edge')).toHaveLength(0)

    const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="密道捷径"]')!
    expect(toggle).not.toBeNull()
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    click(toggle)
    await nextTick()
    expect(toggle.getAttribute('aria-pressed')).toBe('true')

    const shortcuts = container.querySelectorAll('[data-edge-kind="shortcut"]')
    expect(shortcuts).toHaveLength(3)
    for (const edge of Array.from(shortcuts)) {
      expect(edge.classList.contains('shortcut-edge')).toBe(true)
    }

    const sc2D = container.querySelector('[data-edge-id="sc2:forward"] path.edge-line')!.getAttribute('d')!
    const sc3D = container.querySelector('[data-edge-id="sc3:forward"] path.edge-line')!.getAttribute('d')!
    expect(sc2D).toContain('Q')
    expect(sc3D).toContain('Q')
    expect(sc2D).not.toBe(sc3D)
    const tagBox = (id: string) => {
      const r = container.querySelector(`[data-node-id="${id}"] .world-tag-box`)!
      return {
        x: Number(r.getAttribute('x')),
        y: Number(r.getAttribute('y')),
        w: Number(r.getAttribute('width')),
        h: Number(r.getAttribute('height')),
      }
    }
    const sc2Path = parseEdgePath(sc2D)
    const sc3Path = parseEdgePath(sc3D)
    expectOnBorder(sc2Path.p1, tagBox('luoyang'))
    expectOnBorder(sc2Path.p2, tagBox('lake'))
    expectOnBorder(sc3Path.p1, tagBox('lake'))
    expectOnBorder(sc3Path.p2, tagBox('luoyang'))
    expect(sc2Path.control!.y).not.toBeCloseTo(sc3Path.control!.y)

    const sc1D = container.querySelector('[data-edge-id="sc1:forward"] path.edge-line')!.getAttribute('d')!
    expect(sc1D).not.toContain('Q')
    const sc1Path = parseEdgePath(sc1D)
    expectOnBorder(sc1Path.p1, tagBox('luoyang'))
    expectOnBorder(sc1Path.p2, tagBox('tianshan'))

    click(toggle)
    await nextTick()
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(container.querySelectorAll('[data-edge-kind="shortcut"]')).toHaveLength(0)

    props.selection = { kind: 'edge', id: 'sc1:forward' }
    await nextTick()
    const selected = container.querySelector('[data-edge-id="sc1:forward"]')!
    expect(selected.classList.contains('is-selected')).toBe(true)
    expect(selected.querySelector('.edge-label')?.textContent).toContain('15 分·密道')
    expect(selected.querySelector('title')?.textContent).toContain('秘密捷径')
    expect(toggle.getAttribute('aria-pressed')).toBe('false')

    props.selection = null
    props.highlight = {
      highlightedNodeIds: [],
      highlightedEdgeIds: ['sc2:reverse'],
      obstacleEdgeIds: ['sc3:forward'],
      activeLegEdgeId: null,
    }
    await nextTick()
    expect(container.querySelector('[data-edge-id="sc2:forward"]')?.classList.contains('route-edge')).toBe(true)
    expect(container.querySelector('[data-edge-id="sc3:forward"]')?.classList.contains('route-obstacle')).toBe(true)
    expect(container.querySelectorAll('[data-edge-kind="shortcut"]')).toHaveLength(2)
  })

  it('resets the shortcut toggle when the scope changes', async () => {
    const world = makeWorldFixture()
    const card = makeCardScopeFixture()
    const { host: container, props } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
    })
    const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="密道捷径"]')!
    click(toggle)
    await nextTick()
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelectorAll('[data-edge-kind="shortcut"]')).toHaveLength(3)

    props.workspace = card.workspace
    props.view = card.view
    props.positions = {
      r1: { x: 0.1, y: 0.1, w: 0.1, h: 0.05 },
      r2: { x: 0.4, y: 0.1, w: 0.1, h: 0.05 },
    }
    await nextTick()
    expect(container.querySelector('button[aria-label="密道捷径"]')).toBeNull()

    props.workspace = world.workspace
    props.view = world.view
    props.positions = world.positions
    await nextTick()
    const resetToggle = container.querySelector<HTMLButtonElement>('button[aria-label="密道捷径"]')!
    expect(resetToggle.getAttribute('aria-pressed')).toBe('false')
    expect(container.querySelectorAll('[data-edge-kind="shortcut"]')).toHaveLength(0)
  })

  it('renders real edges with time and condition labels, external nodes, and emits selection/navigation events', async () => {
    const { host: container, props, select, enterScope } = mountCanvas({ scope: 'r1' })
    const svg = container.querySelector<SVGSVGElement>('.map-canvas')!
    const text = svg.textContent ?? ''
    expect(text).toContain('客栈')
    expect(text).toContain('药铺')
    expect(text).toContain('渡口')
    expect(text).toContain('外部')
    expect(text).toContain('15 分')
    expect(text).toContain('30 分')
    const external = container.querySelector('[data-node-id="p3"]')
    expect(external?.getAttribute('data-external')).toBe('true')
    expect(external?.textContent).toContain('外部')
    const conditionEdge = container.querySelector('[data-edge-id="e1:forward"]')
    expect(conditionEdge?.textContent).toContain('15 分')
    expect(conditionEdge?.querySelector('.edge-condition')?.textContent ?? '').toContain('条件')

    const nodeRect = container.querySelector('[data-node-id="p1"] rect')!
    click(nodeRect)
    expect(select).toHaveBeenCalledWith({ kind: 'place', id: 'p1' })

    dblclick(container.querySelector('[data-node-id="p2"]')!)
    expect(enterScope).toHaveBeenCalledWith('p2')

    click(container.querySelector('[data-node-id="p3"]')!)
    expect(select).toHaveBeenCalledWith({ kind: 'place', id: 'p3' })

    click(container.querySelector('[data-edge-id="e1:forward"]')!)
    expect(select).toHaveBeenCalledWith({ kind: 'edge', id: 'e1:forward' })

    select.mockClear()
    const world = makeWorldFixture()
    props.workspace = world.workspace
    props.view = world.view
    props.positions = world.positions
    await nextTick()
    click(container.querySelector('[data-node-id="r"] .world-tag-box')!)
    expect(select).toHaveBeenCalledWith({ kind: 'region', id: 'r' })
    select.mockClear()
    click(container.querySelector('[data-edge-id="edge_lh:forward"]')!)
    expect(select).toHaveBeenCalledWith({ kind: 'edge', id: 'edge_lh:forward' })
  })

  it('hides edge labels by default and reveals them with the edge label toggle', async () => {
    const world = makeWorldFixture()
    const { host: container } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
    })
    const edge = container.querySelector('[data-edge-id="edge_lh:forward"]')!
    expect(edge.querySelector('.edge-label')).toBeNull()
    expect(edge.querySelector('title')?.textContent).toContain('30 分')
    const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="连线标签"]')!
    expect(toggle).not.toBeNull()
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    click(toggle)
    await nextTick()
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(edge.querySelector('.edge-label')?.textContent).toContain('30 分')
    click(toggle)
    await nextTick()
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(edge.querySelector('.edge-label')).toBeNull()
  })

  it('highlights a merged display edge when selection holds its opposite compiled direction id', async () => {
    const { host: container, props } = mountCanvas({ scope: 'r1' })
    props.workspace.compiled.edges.push({
      id: 'e1:reverse',
      from: 'p2',
      to: 'p1',
      timeCost: 15,
      sourceFile: 'mods/demo/maps/edges/e.toml',
      declarationId: 'e1',
      direction: 'reverse',
    })
    props.selection = { kind: 'edge', id: 'e1:reverse' }
    await nextTick()
    const displayEdge = container.querySelector('[data-edge-id="e1:forward"]')!
    expect(displayEdge.classList.contains('is-selected')).toBe(true)
    expect(displayEdge.querySelector('.edge-label')).not.toBeNull()
    expect(container.querySelector('[data-edge-id="e2:forward"]')!.classList.contains('is-selected')).toBe(false)
  })

  it('keeps labels visible for selected, route and obstacle edges while labels are off', async () => {
    const { host: container, props } = mountCanvas({ scope: 'r1' })
    expect(container.querySelector('[data-edge-id="e1:forward"] .edge-label')).toBeNull()
    expect(container.querySelector('[data-edge-id="e2:forward"] .edge-label')).toBeNull()

    props.selection = { kind: 'edge', id: 'e1:forward' }
    await nextTick()
    expect(
      container.querySelector('[data-edge-id="e1:forward"] .edge-label')?.textContent,
    ).toContain('15 分')
    expect(container.querySelector('[data-edge-id="e2:forward"] .edge-label')).toBeNull()

    props.selection = null
    props.highlight = {
      highlightedNodeIds: ['p1'],
      highlightedEdgeIds: ['e2:forward'],
      obstacleEdgeIds: ['obstacle:forward'],
      activeLegEdgeId: null,
    }
    await nextTick()
    expect(container.querySelector('[data-edge-id="e2:forward"] .edge-label')).not.toBeNull()
    expect(
      container.querySelector('[data-edge-id="obstacle:forward"] .edge-label'),
    ).not.toBeNull()
    expect(container.querySelector('[data-edge-id="e1:forward"] .edge-label')).toBeNull()
  })

  it('renders compact cards with truncated title, one short meta line and full tooltip', () => {
    const { view } = makeCardScopeFixture()
    const cardView: GraphView = {
      ...view,
      nodes: view.nodes.map((node) =>
        node.id === 'r1' ? { ...node, name: '非常非常非常长的区域名称' } : node,
      ),
    }
    const positions = {
      r1: { x: 0.1, y: 0.1, w: 0.1, h: 0.05 },
      r2: { x: 0.4, y: 0.1, w: 0.1, h: 0.05 },
    }
    const { host: container } = mountCanvas({ view: cardView, positions })
    const card = container.querySelector('[data-node-id="r1"]')!
    const title = card.querySelector('title')?.textContent ?? ''
    expect(title).toContain('非常非常非常长的区域名称')
    expect(title).toContain('默认入口：客栈')
    expect(title).toContain('共 2 个地点（含下级）')
    const labels = Array.from(card.querySelectorAll<SVGTextElement>('.node-labels text'))
    expect(labels).toHaveLength(2)
    const visibleTitle = labels[0]!.textContent?.trim() ?? ''
    expect(visibleTitle.endsWith('…')).toBe(true)
    expect(visibleTitle.length).toBeLessThanOrEqual(8)
    const meta = labels[1]!.textContent?.trim() ?? ''
    expect(meta).toBe('入口：客栈')
    const visibleText = labels.map((label) => label.textContent?.trim() ?? '').join('|')
    expect(visibleText).not.toContain('默认入口：客栈')
    expect(visibleText).not.toContain('共 2 个地点（含下级）')
    const box = card.querySelector('.node-box')!
    const boxY = Number(box.getAttribute('y'))
    const boxH = Number(box.getAttribute('height'))
    for (const label of labels) {
      const y = Number(label.getAttribute('y'))
      expect(y).toBeGreaterThan(boxY)
      expect(y).toBeLessThanOrEqual(boxY + boxH)
    }
  })

  it('keeps tiny card titles and font sizes inside the card bounds', () => {
    const { view } = makeCardScopeFixture()
    const tinyHeights = [4, 6, 9, 12, 15]
    const positions = Object.fromEntries(
      view.nodes.map((node, index) => [
        node.id,
        {
          x: 0.05 + index * 0.18,
          y: 0.2,
          w: 0.14,
          h: tinyHeights[index % tinyHeights.length]! / 620,
        },
      ]),
    )
    const { host: container } = mountCanvas({ view, positions })
    const cards = Array.from(container.querySelectorAll<SVGGElement>('.node-group'))
    expect(cards).toHaveLength(view.nodes.length)
    for (const card of cards) {
      const box = card.querySelector('.node-box')!
      const boxY = Number(box.getAttribute('y'))
      const boxH = Number(box.getAttribute('height'))
      expect(boxH).toBeGreaterThan(0)
      const title = card.querySelector<SVGTextElement>('.node-title')
      expect(title).not.toBeNull()
      const titleY = Number(title!.getAttribute('y'))
      const fontSize = Number(title!.getAttribute('font-size'))
      expect(Number.isFinite(fontSize)).toBe(true)
      expect(fontSize).toBeGreaterThan(0)
      expect(fontSize).toBeLessThanOrEqual(
        Math.min(13, Math.max(6, boxH * 0.48)) + 1e-9,
      )
      expect(titleY).toBeGreaterThanOrEqual(boxY + fontSize * 0.75 - 1e-9)
      expect(titleY).toBeLessThanOrEqual(boxY + boxH - 1 + 1e-9)
      expect(card.querySelector('.node-meta')).toBeNull()
      for (const label of Array.from(card.querySelectorAll<SVGTextElement>('.node-labels text'))) {
        const y = Number(label.getAttribute('y'))
        expect(y).toBeGreaterThanOrEqual(boxY)
        expect(y).toBeLessThanOrEqual(boxY + boxH)
      }
    }
  })

  it('omits text labels on sub-pixel-height cards while keeping tooltips', () => {
    const { view } = makeCardScopeFixture()
    const subHeights = [0.5, 1, 2, 3.5]
    const positions = Object.fromEntries(
      view.nodes.map((node, index) => [
        node.id,
        {
          x: 0.05 + index * 0.2,
          y: 0.2,
          w: 0.15,
          h: subHeights[index % subHeights.length]! / 620,
        },
      ]),
    )
    const { host: container } = mountCanvas({ view, positions })
    const cards = Array.from(container.querySelectorAll<SVGGElement>('.node-group'))
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      expect(card.querySelector('.node-title')).toBeNull()
      expect(card.querySelector('.node-meta')).toBeNull()
      expect(card.querySelector('title')?.textContent?.length).toBeGreaterThan(0)
    }
  })

  it('only renders compact meta lines when the card has vertical room and keeps labels inside', () => {
    const { view } = makeCardScopeFixture()
    const compactHeights = [20, 28, 31, 44]
    const positions = Object.fromEntries(
      view.nodes.map((node, index) => [
        node.id,
        {
          x: 0.04 + index * 0.19,
          y: 0.2,
          w: 0.13,
          h: compactHeights[index % compactHeights.length]! / 620,
        },
      ]),
    )
    const { host: container } = mountCanvas({ view, positions })
    const cards = Array.from(container.querySelectorAll<SVGGElement>('.node-group'))
    expect(cards).toHaveLength(view.nodes.length)
    for (const card of cards) {
      const box = card.querySelector('.node-box')!
      const boxY = Number(box.getAttribute('y'))
      const boxH = Number(box.getAttribute('height'))
      const title = card.querySelector<SVGTextElement>('.node-title')!
      const titleY = Number(title.getAttribute('y'))
      const fontSize = Number(title.getAttribute('font-size'))
      expect(fontSize).toBe(Math.min(13, Math.max(6, boxH * 0.48)))
      expect(titleY).toBeGreaterThanOrEqual(boxY + fontSize * 0.75 - 1e-9)
      expect(titleY).toBeLessThanOrEqual(boxY + boxH - 1 + 1e-9)
      const meta = card.querySelector<SVGTextElement>('.node-meta')
      if (boxH < 28) {
        expect(meta).toBeNull()
      } else {
        expect(meta).not.toBeNull()
        const metaY = Number(meta!.getAttribute('y'))
        expect(metaY).toBeGreaterThanOrEqual(boxY)
        expect(metaY).toBeLessThanOrEqual(boxY + boxH - 2 + 1e-9)
      }
      for (const label of Array.from(card.querySelectorAll<SVGTextElement>('.node-labels text'))) {
        const y = Number(label.getAttribute('y'))
        expect(y).toBeGreaterThanOrEqual(boxY)
        expect(y).toBeLessThanOrEqual(boxY + boxH)
      }
    }
  })

  it('applies selection and route highlight classes reactively', async () => {
    const { host: container, props } = mountCanvas({ scope: 'r1' })
    props.selection = { kind: 'edge', id: 'e1:forward' }
    props.highlight = {
      highlightedNodeIds: ['p1'],
      highlightedEdgeIds: ['e1:forward'],
      obstacleEdgeIds: ['obstacle:forward'],
      activeLegEdgeId: 'e1:forward',
    }
    await nextTick()
    const node = container.querySelector('[data-node-id="p1"]')!
    expect(node.classList.contains('route-node')).toBe(true)
    expect(node.getAttribute('data-route-node')).toBe('true')
    expect(container.querySelector('[data-edge-id="e1:forward"]')?.classList.contains('route-edge')).toBe(true)
    expect(container.querySelector('[data-edge-id="e1:forward"]')?.classList.contains('is-selected')).toBe(true)
    expect(container.querySelector('[data-edge-id="obstacle:forward"]')?.classList.contains('route-obstacle')).toBe(true)
  })

  it('highlights world route nodes via layoutPlaceId and edges via shared declaration id', async () => {
    const world = makeWorldFixture()
    const { host: container, props } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
    })
    props.highlight = {
      highlightedNodeIds: ['b', 'luoyang'],
      highlightedEdgeIds: ['edge_lh:reverse'],
      obstacleEdgeIds: [],
      activeLegEdgeId: null,
    }
    await nextTick()
    const regionNode = container.querySelector('[data-node-id="r"]')!
    expect(regionNode.classList.contains('route-node')).toBe(true)
    expect(regionNode.getAttribute('data-route-node')).toBe('true')
    expect(container.querySelector('[data-node-id="luoyang"]')?.classList.contains('route-node')).toBe(true)
    const edge = container.querySelector('[data-edge-id="edge_lh:forward"]')!
    expect(edge.classList.contains('route-edge')).toBe(true)
    expect(edge.getAttribute('data-route-edge')).toBe('true')
    expect(container.querySelector('[data-edge-id="edge_lz:forward"]')?.classList.contains('route-edge')).toBe(false)
  })

  it('supports accessible zoom buttons and resets the viewport when the scope changes', async () => {
    const { host: container, props, workspace } = mountCanvas({ scope: 'r1' })
    const svg = container.querySelector<SVGSVGElement>('.map-canvas')!
    const zoomIn = container.querySelector<HTMLButtonElement>('button[aria-label="放大"]')!
    const zoomOut = container.querySelector<HTMLButtonElement>('button[aria-label="缩小"]')!
    const fit = container.querySelector<HTMLButtonElement>('button[aria-label="适应视图"]')!
    expect(zoomIn).not.toBeNull()
    expect(zoomIn.getAttribute('title')).toBeTruthy()
    click(zoomIn)
    await nextTick()
    expect(svg.getAttribute('viewBox')).not.toBe('0 0 1000 620')
    const zoomed = svg.getAttribute('viewBox')
    click(zoomOut)
    await nextTick()
    expect(svg.getAttribute('viewBox')).not.toBe(zoomed)
    click(fit)
    await nextTick()
    const fitted = svg.getAttribute('viewBox')!
    expect(fitted.split(' ').map(Number)).toHaveLength(4)
    click(zoomIn)
    await nextTick()
    expect(svg.getAttribute('viewBox')).not.toBe(fitted)
    setScope(props, workspace, 'r2')
    await nextTick()
    expect(svg.getAttribute('viewBox')).not.toBe(fitted)
    const reset = container.querySelector<HTMLButtonElement>('button[aria-label="重置缩放"]')!
    click(reset)
    await nextTick()
    expect(svg.getAttribute('viewBox')).toBe('0 0 1000 620')
  })

  it('fits the viewport to node bounds and real container aspect without letterboxing', async () => {
    const { view, workspace } = makeCardScopeFixture()
    const { host: container } = mountCanvas({
      workspace,
      view,
      positions: {
        r1: { x: 0.1, y: 0.4, w: 0.15, h: 0.1 },
        r2: { x: 0.7, y: 0.45, w: 0.15, h: 0.1 },
      },
    })
    const svg = container.querySelector<SVGSVGElement>('.map-canvas')!
    svg.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 1000,
        bottom: 1000,
        width: 1000,
        height: 1000,
        toJSON: () => ({}),
      }) as DOMRect

    const fit = container.querySelector<HTMLButtonElement>('button[aria-label="适应视图"]')!
    click(fit)
    await nextTick()

    const [vx, vy, vw, vh] = svg.getAttribute('viewBox')!.split(' ').map(Number)
    expect(vw! / vh!).toBeCloseTo(1, 2)
    expect(vx!).toBeLessThan(100)
    expect(vx! + vw!).toBeGreaterThan(850)
    expect(vy!).toBeLessThan(0.4 * 620)
    expect(vy! + vh!).toBeGreaterThan(0.55 * 620)
    expect(container.querySelector('.aggregate-note')).toBeNull()
  })

  it('renders the ancient map background, toggles it without moving tags, and fits the full map', async () => {
    const world = makeWorldFixture()
    const { host: container } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
      backgroundUrl: 'blob:world-bg',
    })
    const svg = container.querySelector<SVGSVGElement>('.map-canvas')!
    const shell = container.querySelector('.map-canvas-shell')!
    const image = container.querySelector<SVGImageElement>('image.world-map-bg')!
    expect(image).not.toBeNull()
    expect(svg.firstElementChild).toBe(image)
    expect(image.getAttribute('href')).toBe('blob:world-bg')
    expect(image.getAttribute('x')).toBe('0')
    expect(image.getAttribute('y')).toBe('0')
    expect(image.getAttribute('width')).toBe('1000')
    expect(image.getAttribute('height')).toBe('620')
    expect(image.getAttribute('preserveAspectRatio')).toBe('none')
    expect(image.getAttribute('aria-hidden')).toBe('true')
    expect(shell.classList.contains('has-world-bg')).toBe(true)

    const bgButton = container.querySelector<HTMLButtonElement>('button[aria-label="古风底图"]')!
    expect(bgButton).not.toBeNull()
    expect(bgButton.getAttribute('aria-pressed')).toBe('true')
    expect(bgButton.disabled).toBe(false)

    await nextTick()
    const luoyangBox = container.querySelector('[data-node-id="luoyang"] .world-tag-box')!
    const before = {
      x: luoyangBox.getAttribute('x'),
      y: luoyangBox.getAttribute('y'),
      width: luoyangBox.getAttribute('width'),
      height: luoyangBox.getAttribute('height'),
    }
    const viewBoxBefore = svg.getAttribute('viewBox')
    click(bgButton)
    await nextTick()
    expect(bgButton.getAttribute('aria-pressed')).toBe('false')
    expect(container.querySelector('image.world-map-bg')).toBeNull()
    expect(shell.classList.contains('has-world-bg')).toBe(false)
    const afterBox = container.querySelector('[data-node-id="luoyang"] .world-tag-box')!
    expect(afterBox.getAttribute('x')).toBe(before.x)
    expect(afterBox.getAttribute('y')).toBe(before.y)
    expect(afterBox.getAttribute('width')).toBe(before.width)
    expect(afterBox.getAttribute('height')).toBe(before.height)
    expect(svg.getAttribute('viewBox')).toBe(viewBoxBefore)

    click(bgButton)
    await nextTick()
    expect(container.querySelector('image.world-map-bg')).not.toBeNull()
    expect(bgButton.getAttribute('aria-pressed')).toBe('true')

    svg.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 1000,
        bottom: 1000,
        width: 1000,
        height: 1000,
        toJSON: () => ({}),
      }) as DOMRect
    click(container.querySelector<HTMLButtonElement>('button[aria-label="适应视图"]')!)
    await nextTick()
    const fittedFull = svg.getAttribute('viewBox')!.split(' ').map(Number)
    expect(fittedFull[2]! / fittedFull[3]!).toBeCloseTo(1, 2)
    expect(fittedFull[0]!).toBeLessThanOrEqual(-20)
    expect(fittedFull[1]!).toBeLessThanOrEqual(-20)
    expect(fittedFull[0]! + fittedFull[2]!).toBeGreaterThanOrEqual(1020)
    expect(fittedFull[1]! + fittedFull[3]!).toBeGreaterThanOrEqual(640)
    const afterFitViewBox = svg.getAttribute('viewBox')

    click(bgButton)
    await nextTick()
    expect(svg.getAttribute('viewBox')).toBe(afterFitViewBox)
    click(container.querySelector<HTMLButtonElement>('button[aria-label="适应视图"]')!)
    await nextTick()
    const [nvx, nvy, nvw, nvh] = svg.getAttribute('viewBox')!.split(' ').map(Number)
    for (const tag of container.querySelectorAll('.world-tag-box')) {
      const tx = Number(tag.getAttribute('x'))
      const ty = Number(tag.getAttribute('y'))
      const tw = Number(tag.getAttribute('width'))
      const th = Number(tag.getAttribute('height'))
      expect(tx).toBeGreaterThanOrEqual(nvx!)
      expect(ty).toBeGreaterThanOrEqual(nvy!)
      expect(tx + tw).toBeLessThanOrEqual(nvx! + nvw!)
      expect(ty + th).toBeLessThanOrEqual(nvy! + nvh!)
    }
  })

  it('disables 古风底图 without a background URL and hides world controls outside world scope', () => {
    const world = makeWorldFixture()
    const first = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
    })
    const bgButton = first.host.querySelector<HTMLButtonElement>('button[aria-label="古风底图"]')!
    expect(bgButton).not.toBeNull()
    expect(bgButton.disabled).toBe(true)
    expect(bgButton.getAttribute('aria-pressed')).toBe('true')
    expect(first.host.querySelector('image.world-map-bg')).toBeNull()
    expect(first.host.querySelector('button[aria-label="密道捷径"]')).not.toBeNull()

    const card = makeCardScopeFixture()
    const second = mountCanvas({
      workspace: card.workspace,
      view: card.view,
      positions: {
        r1: { x: 0.1, y: 0.1, w: 0.1, h: 0.05 },
        r2: { x: 0.4, y: 0.1, w: 0.1, h: 0.05 },
      },
      backgroundUrl: 'blob:hidden',
    })
    expect(second.host.querySelector('button[aria-label="古风底图"]')).toBeNull()
    expect(second.host.querySelector('button[aria-label="密道捷径"]')).toBeNull()
    expect(second.host.querySelector('.world-legend')).toBeNull()
    expect(second.host.querySelector('image.world-map-bg')).toBeNull()
    expect(second.host.querySelector('.map-canvas-shell')?.classList.contains('has-world-bg')).toBe(false)
  })

  it('renders world tags with five category markers, full names, no meta line, and compact badges above titles', async () => {
    const world = makeWorldFixture()
    const { host: container } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
    })
    container.querySelector<HTMLButtonElement>('button[aria-label="重置缩放"]')!.click()
    await nextTick()
    const zhu = container.querySelector('[data-node-id="zhuxia"]')!
    const zhuTitle = zhu.querySelector('.world-tag-title')!
    expect(zhuTitle.textContent?.trim()).toBe('朱武连环庄')
    expect(zhuTitle.getAttribute('class')).toContain('node-name')
    expect(zhuTitle.getAttribute('class')).toContain('node-title')
    expect(zhu.querySelector('.node-meta')).toBeNull()
    expect(zhu.querySelector('.node-labels')).toBeNull()
    const tian = container.querySelector('[data-node-id="tianshan"]')!
    expect(tian.querySelector('.world-tag-title')?.textContent?.trim()).toBe('天山缥缈峰')
    for (const node of Array.from(container.querySelectorAll('.node-group'))) {
      expect(node.querySelector('.node-meta')).toBeNull()
    }

    const categoryOf = (id: string) =>
      container
        .querySelector(`[data-node-id="${id}"] .world-tag-marker`)
        ?.getAttribute('data-category')
    expect(categoryOf('luoyang')).toBe('city')
    expect(categoryOf('tianshan')).toBe('mountain')
    expect(categoryOf('huashan')).toBe('sect')
    expect(categoryOf('r')).toBe('sect')
    expect(categoryOf('lake')).toBe('water-road')
    expect(categoryOf('road')).toBe('water-road')
    expect(categoryOf('zhuxia')).toBe('estate')
    expect(container.querySelectorAll('.world-tag-marker[data-category]')).toHaveLength(7)

    const cityMarker = container.querySelector('[data-node-id="luoyang"] .world-tag-marker')!
    expect(cityMarker.getAttribute('transform')).toBe('translate(134 119) scale(0.8)')
    expect(
      container.querySelector('[data-node-id="luoyang"] .world-anchor-marker')?.getAttribute('transform'),
    ).toBe('translate(149 139.5) scale(1)')
    const cityShape = cityMarker.querySelector('rect')!
    expect(cityShape.getAttribute('fill')).toBe('#b54534')
    expect(cityShape.getAttribute('x')).toBe('-4')
    expect(cityShape.getAttribute('width')).toBe('8')
    const mountainShape = container.querySelector('[data-node-id="tianshan"] .world-tag-marker polygon')!
    expect(mountainShape.getAttribute('fill')).toBe('#3d5a5b')
    const waterShape = container.querySelector('[data-node-id="lake"] .world-tag-marker polygon')!
    expect(waterShape.getAttribute('fill')).toBe('#4d7a6e')
    const sectShape = container.querySelector('[data-node-id="huashan"] .world-tag-marker circle')!
    expect(sectShape.getAttribute('fill')).toBe('#2f4858')
    expect(sectShape.getAttribute('r')).toBe('4.5')
    const estateShape = container.querySelector('[data-node-id="zhuxia"] .world-tag-marker rect')!
    expect(estateShape.getAttribute('fill')).toBe('#8a6b45')

    const zhuBox = zhu.querySelector('.world-tag-box')!
    expect(zhuBox.getAttribute('rx')).toBe('5')
    expect(zhuBox.getAttribute('stroke-dasharray')).toBeNull()
    const zr = { x: 108.25, y: 293.5, w: 81.5, h: 23 }
    expect(Number(zhuBox.getAttribute('x'))).toBeCloseTo(zr.x, 3)
    expect(Number(zhuBox.getAttribute('width'))).toBeCloseTo(zr.w, 3)
    expect(Number(zhuBox.getAttribute('height'))).toBeCloseTo(zr.h, 3)
    const regionBox = container.querySelector('[data-node-id="r"] .world-tag-box')!
    expect(regionBox.getAttribute('stroke-dasharray')).toBe('4 2')

    expect(Number(zhuTitle.getAttribute('x'))).toBeCloseTo(zr.x + 16, 3)
    expect(zhuTitle.getAttribute('font-size')).toBe('11.5')
    expect(zhuTitle.getAttribute('style')).toContain('11.5px')
    const titleY = Number(zhuTitle.getAttribute('y'))
    expect(titleY).toBeGreaterThan(zr.y)
    expect(titleY).toBeLessThan(zr.y + zr.h)

    const badges = Array.from(zhu.querySelectorAll<SVGGElement>('.node-badge'))
    expect(badges).toHaveLength(3)
    const glyphTop = titleY - 11.5 * 0.75
    for (const badge of badges) {
      expect(badge.classList.contains('world-tag-badge')).toBe(true)
      const match = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)\s*\)/.exec(badge.getAttribute('transform') ?? '')
      expect(match).not.toBeNull()
      const bx = Number(match![1])
      const by = Number(match![2])
      const rect = badge.querySelector('rect')!
      const bw = Number(rect.getAttribute('width'))
      const bh = Number(rect.getAttribute('height'))
      expect(bh).toBeCloseTo(14, 3)
      expect(Number(rect.getAttribute('rx'))).toBeCloseTo(3, 3)
      expect(bw).toBeGreaterThan(15)
      expect(by).toBeCloseTo(zr.y - 9, 3)
      expect(by + bh).toBeLessThanOrEqual(glyphTop)
      expect(bx).toBeGreaterThanOrEqual(zr.x - 1e-6)
      expect(bx + bw).toBeLessThanOrEqual(zr.x + zr.w + 1e-6)
    }
    const entryBadge = badges.find((badge) => badge.getAttribute('data-badge') === 'entry')!
    const entryMatch = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)\s*\)/.exec(entryBadge.getAttribute('transform')!)!
    const entryBw = Number(entryBadge.querySelector('rect')!.getAttribute('width'))
    expect(Number(entryMatch[1]) + entryBw).toBeCloseTo(zr.x + zr.w - 4, 3)
    expect(entryBadge.textContent).toContain('入口')
    const lockedBadge = badges.find((badge) => badge.getAttribute('data-badge') === 'locked')!
    expect(lockedBadge.querySelector('title')?.textContent).toContain('traveler.items.token >= 1')
    const externalBadge = badges.find((badge) => badge.getAttribute('data-badge') === 'external')!
    expect(externalBadge.textContent).toContain('外部')

    expect(zhu.getAttribute('aria-label')).toContain('类型 estate')
    expect(zhu.getAttribute('aria-label')).toContain('入口')
    expect(zhu.getAttribute('aria-label')).toContain('外部')
    expect(zhu.getAttribute('aria-label')).toContain('受限：traveler.items.token >= 1')
    expect(zhu.querySelector('title')?.textContent).toContain('朱武连环庄')
    expect(zhu.querySelector('title')?.textContent).toContain('外部')
    const regionNode = container.querySelector('[data-node-id="r"]')!
    expect(regionNode.getAttribute('aria-label')).toContain('默认入口：古墓地宫')
    expect(regionNode.getAttribute('aria-label')).toContain('共 2 个地点（含下级）')
    expect(regionNode.getAttribute('aria-label')).toContain('类型 district')
  })

  it('renders the world legend with five categories and notes', () => {
    const world = makeWorldFixture()
    const { host: container } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
    })
    const legend = container.querySelector('details.world-legend')!
    expect(legend).not.toBeNull()
    expect(legend.hasAttribute('open')).toBe(true)
    expect(legend.querySelector('summary')?.textContent).toBe('图例')
    const items = Array.from(legend.querySelectorAll('li')).map((li) => li.textContent?.trim())
    expect(items).toEqual(['城池', '山岳', '门派势力', '湖泽道路', '庄园地界'])
    expect(legend.textContent).toContain('虚线框＝区域可下钻')
    expect(legend.textContent).toContain('朱砂虚线＝密道捷径')
    expect(legend.querySelectorAll('.world-legend-swatch')).toHaveLength(5)
  })

  it('emits move-node with normalized deltas when dragging with canDrag enabled', async () => {
    const positions = {
      p1: { x: 0.2, y: 0.2, w: 0.18, h: 0.08 },
      p2: { x: 0.5, y: 0.5, w: 0.18, h: 0.08 },
      p3: { x: 0.7, y: 0.2, w: 0.14, h: 0.06 },
    }
    const { host: container, moveNode, props } = mountCanvas({ scope: 'r1', positions, canDrag: true })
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
    await nextTick()
    const node = container.querySelector('[data-node-id="p1"]')!
    firePointer(node, 'pointerdown', 200, 124)
    firePointer(svg, 'pointermove', 300, 186)
    firePointer(svg, 'pointerup', 300, 186)
    await nextTick()
    expect(moveNode).toHaveBeenCalledWith({
      place: 'p1',
      x: 0.3,
      y: 0.3,
      w: 0.18,
      h: 0.08,
    })

    moveNode.mockClear()
    props.canDrag = false
    await nextTick()
    firePointer(node, 'pointerdown', 200, 124)
    firePointer(svg, 'pointermove', 300, 186)
    firePointer(svg, 'pointerup', 300, 186)
    expect(moveNode).not.toHaveBeenCalled()
  })

  it('drags world region tags using layoutPlaceId as the move-node place', async () => {
    const world = makeWorldFixture()
    const { host: container, moveNode } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
      canDrag: true,
    })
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
    click(container.querySelector<HTMLButtonElement>('button[aria-label="重置缩放"]')!)
    await nextTick()
    expect(svg.getAttribute('viewBox')).toBe('0 0 1000 620')
    const regionNode = container.querySelector('[data-node-id="r"]')!
    firePointer(regionNode, 'pointerdown', 700, 124)
    firePointer(svg, 'pointermove', 800, 186)
    await nextTick()
    const box = container.querySelector('[data-node-id="r"] .node-box')!
    // Anchor moved from (749, 139.5) by (+100, +62) to (849, 201.5); pill sits 20.5px above anchor.
    expect(Number(box.getAttribute('x')) + Number(box.getAttribute('width')) / 2).toBeCloseTo(849, 3)
    expect(Number(box.getAttribute('y')) + Number(box.getAttribute('height')) / 2).toBeCloseTo(181, 3)
    expect(
      container.querySelector('[data-node-id="r"] .world-anchor-marker')?.getAttribute('transform'),
    ).toBe('translate(849 201.5) scale(1)')
    expect(svg.getAttribute('viewBox')).toBe('0 0 1000 620')
    firePointer(svg, 'pointerup', 800, 186)
    await nextTick()
    expect(moveNode).toHaveBeenCalledWith({
      place: 'b',
      x: 0.8,
      y: 0.3,
      w: 0.098,
      h: 0.05,
    })
    expect(svg.getAttribute('viewBox')).toBe('0 0 1000 620')
  })

  it('never drags aggregate cards outside world scope even when canDrag is true', async () => {
    const card = makeCardScopeFixture()
    const { host: container, moveNode } = mountCanvas({
      workspace: card.workspace,
      view: card.view,
      positions: {
        r1: { x: 0.1, y: 0.1, w: 0.1, h: 0.05 },
        r2: { x: 0.4, y: 0.1, w: 0.1, h: 0.05 },
      },
      canDrag: true,
    })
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
    const aggregateNode = container.querySelector('[data-node-id="r1"]')!
    firePointer(aggregateNode, 'pointerdown', 200, 124)
    firePointer(svg, 'pointermove', 300, 186)
    firePointer(svg, 'pointerup', 300, 186)
    await nextTick()
    expect(moveNode).not.toHaveBeenCalled()
  })

  it('lays out multiple node badges sequentially from the top-right without overlap', async () => {
    const { host: container } = mountCanvas({ scope: 'r1' })
    const twoBadgeNode = container.querySelector('[data-node-id="p1"]')!
    const twoBadges = Array.from(twoBadgeNode.querySelectorAll<SVGGElement>('.node-badge'))
    expect(twoBadges).toHaveLength(2)
    const toInterval = (badge: SVGGElement) => {
      const match = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)\s*\)/.exec(
        badge.getAttribute('transform') ?? '',
      )
      expect(match).not.toBeNull()
      const x = Number(match![1])
      const y = Number(match![2])
      const rect = badge.querySelector('rect')!
      const width = Number(rect.getAttribute('width'))
      const height = Number(rect.getAttribute('height'))
      return { x, y, width, height }
    }
    const intervalsTwo = twoBadges.map(toInterval)
    for (let i = 0; i < intervalsTwo.length; i += 1) {
      for (let j = i + 1; j < intervalsTwo.length; j += 1) {
        const a = intervalsTwo[i]!
        const b = intervalsTwo[j]!
        expect(a.x + a.width <= b.x || b.x + b.width <= a.x).toBe(true)
      }
    }

    const baseView = withLayoutPlaceIds(buildGraphView(makeWorkspace(), 'r1'))
    const customView: GraphView = {
      ...baseView,
      nodes: baseView.nodes.map((node) =>
        node.id === 'p1' ? { ...node, isEntry: true, isExternal: true, isLocked: true } : node,
      ),
    }
    const second = mountCanvas({ view: customView })
    const threeBadgeNode = second.host.querySelector('[data-node-id="p1"]')!
    const threeBadges = Array.from(threeBadgeNode.querySelectorAll<SVGGElement>('.node-badge'))
    expect(threeBadges).toHaveLength(3)
    const intervalsThree = threeBadges.map(toInterval)
    for (let i = 0; i < intervalsThree.length; i += 1) {
      for (let j = i + 1; j < intervalsThree.length; j += 1) {
        const a = intervalsThree[i]!
        const b = intervalsThree[j]!
        expect(a.x + a.width <= b.x || b.x + b.width <= a.x).toBe(true)
      }
    }
    const lockedBadge = threeBadges.find((badge) => badge.getAttribute('data-badge') === 'locked')
    expect(lockedBadge?.querySelector('title')?.textContent).toContain('traveler.talents.key >= 1')
    const entryBadge = threeBadges.find((badge) => badge.getAttribute('data-badge') === 'entry')
    expect(entryBadge?.textContent).toContain('入口')
  })

  it('makes real and shortcut edges keyboard operable while non-editable edges stay non-focusable', async () => {
    const world = makeWorldFixture()
    const lockedView: GraphView = {
      ...world.view,
      edges: world.view.edges.map((edge) =>
        edge.id === 'edge_lz:forward' ? { ...edge, editable: false } : edge,
      ),
    }
    const { host: container, select } = mountCanvas({
      workspace: world.workspace,
      view: lockedView,
      positions: world.positions,
    })
    const lockedEdge = container.querySelector('[data-edge-id="edge_lz:forward"]')!
    expect(lockedEdge.getAttribute('tabindex')).toBeNull()
    expect(lockedEdge.getAttribute('role')).toBeNull()
    expect(lockedEdge.getAttribute('data-editable')).toBe('false')
    click(lockedEdge)
    await nextTick()
    expect(select).not.toHaveBeenCalled()
    expect(container.querySelector('.canvas-toast')?.textContent).toContain('不可直接编辑')

    const realEdge = container.querySelector('[data-edge-id="edge_lh:forward"]')!
    expect(realEdge.getAttribute('tabindex')).toBe('0')
    expect(realEdge.getAttribute('role')).toBe('button')
    expect(realEdge.getAttribute('aria-label')).toContain('30 分')
    expect(realEdge.getAttribute('aria-label')).toContain('洛阳')
    realEdge.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(select).toHaveBeenCalledWith({ kind: 'edge', id: 'edge_lh:forward' })
    select.mockClear()
    realEdge.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    expect(select).toHaveBeenCalledWith({ kind: 'edge', id: 'edge_lh:forward' })

    click(container.querySelector<HTMLButtonElement>('button[aria-label="密道捷径"]')!)
    await nextTick()
    select.mockClear()
    const shortcut = container.querySelector('[data-edge-id="sc1:forward"]')!
    expect(shortcut.getAttribute('tabindex')).toBe('0')
    expect(shortcut.getAttribute('aria-label')).toContain('15 分·密道')
    expect(shortcut.getAttribute('aria-label')).toContain('秘密捷径')
    shortcut.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(select).toHaveBeenCalledWith({ kind: 'edge', id: 'sc1:forward' })
  })

  it('marks combined selection + route state while keeping selection classes and marker', async () => {
    const { host: container, props } = mountCanvas({ scope: 'r1' })
    props.selection = { kind: 'place', id: 'p1' }
    props.highlight = {
      highlightedNodeIds: ['p1'],
      highlightedEdgeIds: ['e1:forward'],
      obstacleEdgeIds: [],
      activeLegEdgeId: 'e1:forward',
    }
    await nextTick()
    const node = container.querySelector('[data-node-id="p1"]')!
    expect(node.classList.contains('is-selected')).toBe(true)
    expect(node.classList.contains('route-node')).toBe(true)
    expect(node.querySelector('.node-route-marker')).not.toBeNull()
    props.selection = { kind: 'edge', id: 'e1:forward' }
    await nextTick()
    const edge = container.querySelector('[data-edge-id="e1:forward"]')!
    expect(edge.classList.contains('is-selected')).toBe(true)
    expect(edge.classList.contains('route-edge')).toBe(true)
    expect(edge.getAttribute('data-route-edge')).toBe('true')
  })

  it('maps drag deltas through letterboxed preserveAspectRatio meet scaling', async () => {
    const positions = {
      p1: { x: 0.2, y: 0.2, w: 0.18, h: 0.08 },
      p2: { x: 0.5, y: 0.5, w: 0.18, h: 0.08 },
      p3: { x: 0.7, y: 0.2, w: 0.14, h: 0.06 },
    }
    const { host: container, moveNode } = mountCanvas({ scope: 'r1', positions, canDrag: true })
    const svg = container.querySelector<SVGSVGElement>('.map-canvas')!
    svg.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 800,
        bottom: 800,
        width: 800,
        height: 800,
        toJSON: () => ({}),
      }) as DOMRect
    container.querySelector<HTMLButtonElement>('button[aria-label="重置缩放"]')!.click()
    await nextTick()
    const node = container.querySelector('[data-node-id="p1"]')!
    firePointer(node, 'pointerdown', 100, 100)
    firePointer(svg, 'pointermove', 180, 149.6)
    firePointer(svg, 'pointerup', 180, 149.6)
    await nextTick()
    expect(moveNode).toHaveBeenCalledWith({
      place: 'p1',
      x: 0.3,
      y: 0.3,
      w: 0.18,
      h: 0.08,
    })
  })

  it('pans the background, zooms with ctrl+wheel, resets via the zoom readout, and never pans during node drag', async () => {
    const positions = {
      p1: { x: 0.2, y: 0.2, w: 0.18, h: 0.08 },
      p2: { x: 0.5, y: 0.5, w: 0.18, h: 0.08 },
      p3: { x: 0.7, y: 0.2, w: 0.14, h: 0.06 },
    }
    const { host: container, moveNode } = mountCanvas({ scope: 'r1', positions, canDrag: true })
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
    await nextTick()

    firePointer(svg, 'pointerdown', 200, 200)
    window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 260, clientY: 230 }))
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: 260, clientY: 230 }))
    await nextTick()
    const panned = svg.getAttribute('viewBox')!
    expect(panned).not.toBe('0 0 1000 620')

    const readout = container.querySelector<HTMLButtonElement>('button[aria-label="重置缩放"]')!
    expect(readout.textContent?.trim()).toBe('100%')
    const wheel = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
    Object.defineProperty(wheel, 'ctrlKey', { value: true })
    Object.defineProperty(wheel, 'deltaY', { value: -100 })
    svg.dispatchEvent(wheel)
    await nextTick()
    const zoomed = svg.getAttribute('viewBox')!
    expect(zoomed).not.toBe(panned)
    expect(readout.textContent?.trim()).not.toBe('100%')

    readout.click()
    await nextTick()
    expect(svg.getAttribute('viewBox')).toBe('0 0 1000 620')
    expect(readout.textContent?.trim()).toBe('100%')

    const node = container.querySelector('[data-node-id="p1"]')!
    firePointer(node, 'pointerdown', 200, 124)
    window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 260, clientY: 154 }))
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: 260, clientY: 154 }))
    await nextTick()
    expect(moveNode).toHaveBeenCalled()
    expect(svg.getAttribute('viewBox')).toBe('0 0 1000 620')
  })
})

describe('MapCanvas ancient background regressions', () => {
  it('pans the canvas even when pointerdown originates on the background image element', async () => {
    const world = makeWorldFixture()
    const { host: container } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
      backgroundUrl: 'blob:world-bg',
    })
    const svg = container.querySelector<SVGSVGElement>('.map-canvas')!
    const image = container.querySelector<SVGImageElement>('image.world-map-bg')!
    svg.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 1000, height: 620, right: 1000, bottom: 620, toJSON: () => ({}) }) as DOMRect
    container.querySelector<HTMLButtonElement>('button[aria-label="重置缩放"]')!.click()
    await nextTick()
    expect(svg.getAttribute('viewBox')).toBe('0 0 1000 620')

    firePointer(image, 'pointerdown', 200, 200)
    window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 260, clientY: 230 }))
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 260, clientY: 230 }))
    await nextTick()
    expect(svg.getAttribute('viewBox')).not.toBe('0 0 1000 620')
  })

  it('fitView shows the entire background without cropping on wide containers', async () => {
    const world = makeWorldFixture()
    const { host: container } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
      backgroundUrl: 'blob:world-bg',
    })
    const svg = container.querySelector<SVGSVGElement>('.map-canvas')!
    svg.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 1400, height: 600, right: 1400, bottom: 600, toJSON: () => ({}) }) as DOMRect
    click(container.querySelector<HTMLButtonElement>('button[aria-label="适应视图"]')!)
    await nextTick()
    const [vx, vy, vw, vh] = svg.getAttribute('viewBox')!.split(' ').map(Number)
    expect(vw! / vh!).toBeCloseTo(1400 / 600, 2)
    expect(vx!).toBeLessThanOrEqual(0)
    expect(vy!).toBeLessThanOrEqual(0)
    expect(vx! + vw!).toBeGreaterThanOrEqual(1000)
    expect(vy! + vh!).toBeGreaterThanOrEqual(620)
  })

  it('renders subgraph layout mode switch and auto-arrange controls only outside world scope', async () => {
    const world = mountCanvas({ scope: null })
    expect(world.host.querySelector('button[aria-label="年轮放射布局开关"]')).toBeNull()
    expect(world.host.querySelector('button[aria-label="自动重排"]')).toBeNull()

    const { host: container, props, changeSubgraphMode, autoArrange } = mountCanvas({
      scope: 'r1',
      subgraphMode: 'network',
      canAutoArrange: true,
    })
    const sw = container.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="年轮放射布局开关"]')!
    expect(sw).not.toBeNull()
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(sw.textContent).toContain('网络力导向')

    const btn = container.querySelector<HTMLButtonElement>('button[aria-label="自动重排"]')!
    expect(btn).not.toBeNull()
    expect(btn.disabled).toBe(false)

    click(sw)
    expect(changeSubgraphMode).toHaveBeenCalledWith('radial')
    click(btn)
    expect(autoArrange).toHaveBeenCalledTimes(1)

    props.subgraphMode = 'radial'
    await nextTick()
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(sw.textContent).toContain('年轮放射')
    click(sw)
    expect(changeSubgraphMode).toHaveBeenLastCalledWith('network')

    props.canAutoArrange = false
    await nextTick()
    expect(btn.disabled).toBe(true)
  })

  it('renders collapsed world tags with only an anchor marker and never leaks non-world boxes', async () => {
    const world = makeWorldFixture()
    const positions = {
      ...world.positions,
      // Stack two sect-like non-city tags at the exact same anchor so at least one collapses
      tianshan: { ...world.positions.tianshan, x: 0.4, y: 0.5 },
      road: { ...world.positions.road, x: 0.4, y: 0.5 },
      lake: { ...world.positions.lake, x: 0.4, y: 0.5 },
      r: { ...world.positions.r, x: 0.4, y: 0.5 },
      huashan: { ...world.positions.huashan, x: 0.4, y: 0.5 },
    }
    const { host: container } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions,
    })
    container.querySelector<HTMLButtonElement>('button[aria-label="重置缩放"]')!.click()
    await nextTick()
    expect(container.querySelectorAll('.node-group > .node-box:not(.world-tag-box)')).toHaveLength(0)
    expect(container.querySelectorAll('.world-anchor-marker')).toHaveLength(world.view.nodes.length)
    for (const g of Array.from(container.querySelectorAll('.node-group'))) {
      const hasBox = g.querySelector('.world-tag-box') !== null
      const hasTitle = g.querySelector('.world-tag-title') !== null
      expect(hasBox).toBe(hasTitle)
    }
  })

  function makeCrowdedWorldPositions(world: ReturnType<typeof makeWorldFixture>) {
    const extraNodes = Array.from({ length: 24 }, (_, i) =>
      makeNode({ id: `extra_sect_${i}`, kind: 'place', name: `测试门派${i}`, type: 'sect' }),
    )
    const positions: Record<string, { x: number; y: number; w: number; h: number }> = {
      ...world.positions,
    }
    for (const n of [...world.view.nodes, ...extraNodes]) {
      positions[n.id] = { x: 0.4, y: 0.5, w: 0.098, h: 0.05 }
    }
    const view: GraphView = { ...world.view, nodes: [...world.view.nodes, ...extraNodes] }
    return { view, positions }
  }

  it('switches between avoidance and anchor-pinned tag modes via an accessible switch', async () => {
    const world = makeWorldFixture()
    const { view, positions } = makeCrowdedWorldPositions(world)
    const { host: container } = mountCanvas({
      workspace: world.workspace,
      view,
      positions,
    })
    container.querySelector<HTMLButtonElement>('button[aria-label="重置缩放"]')!.click()
    await nextTick()
    const sw = container.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="标签原位模式开关"]')!
    expect(sw).not.toBeNull()
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(container.querySelectorAll('.world-tag-box').length).toBeLessThan(view.nodes.length)
    expect(container.querySelectorAll('.world-tag-leader').length).toBeGreaterThan(0)

    sw.click()
    await nextTick()
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(container.querySelectorAll('.world-tag-box')).toHaveLength(view.nodes.length)
    expect(container.querySelectorAll('.world-tag-leader')).toHaveLength(0)
    // Every tag center equals its exact anchor center in anchor-pinned mode
    for (const g of Array.from(container.querySelectorAll('[data-node-id]'))) {
      const box = g.querySelector('.world-tag-box')!
      const marker = g.querySelector('.world-anchor-marker')!
      const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(marker.getAttribute('transform') ?? '')!
      const cx = Number(box.getAttribute('x')) + Number(box.getAttribute('width')) / 2
      const cy = Number(box.getAttribute('y')) + Number(box.getAttribute('height')) / 2
      expect(cx).toBeCloseTo(Number(m[1]), 3)
      expect(cy).toBeCloseTo(Number(m[2]), 3)
    }

    sw.click()
    await nextTick()
    expect(sw.getAttribute('aria-checked')).toBe('false')
  })

  it('temporarily reveals a collapsed tag and brings hovered tags to the top in world scope', async () => {
    const world = makeWorldFixture()
    const { view, positions } = makeCrowdedWorldPositions(world)
    const { host: container } = mountCanvas({
      workspace: world.workspace,
      view,
      positions,
    })
    container.querySelector<HTMLButtonElement>('button[aria-label="重置缩放"]')!.click()
    await nextTick()
    const collapsed = container.querySelector<SVGGElement>('.node-group.tag-collapsed')
    expect(collapsed).not.toBeNull()
    const id = collapsed!.getAttribute('data-node-id')!
    expect(collapsed!.querySelector('.world-tag-box')).toBeNull()
    // Collapsed tags must keep a hit-testable anchor circle so hover/click/drag reach the group
    const hit = collapsed!.querySelector<SVGCircleElement>('.world-anchor-marker > .world-anchor-hit')!
    expect(hit).not.toBeNull()
    expect(Number(hit.getAttribute('r'))).toBe(10)

    firePointer(hit, 'pointerenter', 400, 310)
    firePointer(hit, 'pointerover', 400, 310)
    await nextTick()
    const hovered = container.querySelector<SVGGElement>(`[data-node-id="${id}"]`)!
    expect(hovered.classList.contains('is-hovered')).toBe(true)
    expect(hovered.querySelector('.world-tag-box')).not.toBeNull()
    const groups = Array.from(container.querySelectorAll('.node-group'))
    expect(groups[groups.length - 1].getAttribute('data-node-id')).toBe(id)

    firePointer(hovered, 'pointerleave', 400, 310)
    await nextTick()
    expect(container.querySelector(`[data-node-id="${id}"]`)!.classList.contains('is-hovered')).toBe(false)
  })

  it('keeps world tags at constant screen size when zooming in so geographic centers spread apart', async () => {
    const world = makeWorldFixture()
    const { host: container } = mountCanvas({
      workspace: world.workspace,
      view: world.view,
      positions: world.positions,
    })
    const svg = container.querySelector<SVGSVGElement>('.map-canvas')!
    svg.getBoundingClientRect = () =>
      ({ x: 0, y: 0, left: 0, top: 0, width: 1000, height: 620, right: 1000, bottom: 620, toJSON: () => ({}) }) as DOMRect
    container.querySelector<HTMLButtonElement>('button[aria-label="重置缩放"]')!.click()
    await nextTick()
    const box1 = container.querySelector('[data-node-id="luoyang"] .world-tag-box')!
    const w1 = Number(box1.getAttribute('width'))
    const title1 = Number(container.querySelector('[data-node-id="luoyang"] .world-tag-title')!.getAttribute('font-size'))
    expect(w1).toBeCloseTo(47, 3)
    expect(title1).toBeCloseTo(11.5, 3)

    click(container.querySelector<HTMLButtonElement>('button[aria-label="放大"]')!)
    await nextTick()
    const vbW = Number(svg.getAttribute('viewBox')!.split(' ')[2])
    expect(vbW).toBeCloseTo(900, 3)
    const box2 = container.querySelector('[data-node-id="luoyang"] .world-tag-box')!
    const w2 = Number(box2.getAttribute('width'))
    expect(w2 / vbW).toBeCloseTo(w1 / 1000, 6)
    expect(w2).toBeCloseTo(w1 * 0.9, 3)
    expect(Number(container.querySelector('[data-node-id="luoyang"] .world-tag-title')!.getAttribute('font-size'))).toBeCloseTo(title1 * 0.9, 3)
  })
})

describe('computeContentFitViewport', () => {
  it('returns the default viewport when there are no nodes', () => {
    expect(computeContentFitViewport([], 1000, 1000)).toEqual({ x: 0, y: 0, w: 1000, h: 620 })
  })

  it('matches container aspect, centers on content and keeps padding', () => {
    const rects = [
      { x: 100, y: 200, w: 140, h: 62 },
      { x: 760, y: 280, w: 140, h: 62 },
    ]
    const box = computeContentFitViewport(rects, 1000, 1000)
    expect(box.w / box.h).toBeCloseTo(1, 3)
    expect(box.x).toBeLessThanOrEqual(100 - 20)
    expect(box.x + box.w).toBeGreaterThanOrEqual(900 + 20)
    expect(box.y).toBeLessThanOrEqual(200 - 20)
    expect(box.y + box.h).toBeGreaterThanOrEqual(342 + 20)
    expect(box.x + box.w / 2).toBeCloseTo(500, 0)
    expect(box.y + box.h / 2).toBeCloseTo((200 + 342) / 2, 0)
  })

  it('avoids extreme zoom on tiny graphs and falls back to base aspect without DOM size', () => {
    const tiny = computeContentFitViewport(
      [{ x: 420, y: 280, w: 160, h: 62 }],
      0,
      0,
    )
    expect(tiny.w).toBeGreaterThanOrEqual(300)
    expect(tiny.w / tiny.h).toBeCloseTo(1000 / 620, 2)
  })
})

describe('MapCanvas coordinate transforms', () => {
  it('converts client deltas to normalized deltas using uniform meet scale', () => {
    const rect = { left: 0, top: 0, width: 800, height: 800 }
    const viewBox = { x: 0, y: 0, w: 1000, h: 620 }
    const delta = clientDeltaToNormalized(80, 49.6, rect, viewBox)
    expect(delta.dx).toBeCloseTo(0.1)
    expect(delta.dy).toBeCloseTo(0.1)
  })

  it('converts client points with xMidYMid letterbox offsets', () => {
    const rect = { left: 0, top: 0, width: 800, height: 800 }
    const viewBox = { x: 0, y: 0, w: 1000, h: 620 }
    const topCenter = clientToViewBoxPoint(400, 152, rect, viewBox)
    expect(topCenter.x).toBeCloseTo(500)
    expect(topCenter.y).toBeCloseTo(0)
    const center = clientToViewBoxPoint(400, 400, rect, viewBox)
    expect(center.x).toBeCloseTo(500)
    expect(center.y).toBeCloseTo(310)
  })
})
