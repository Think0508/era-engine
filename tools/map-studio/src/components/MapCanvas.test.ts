// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import MapCanvas from './MapCanvas.vue'
import type {
  CompiledEdgeDto,
  CompiledNodeDto,
  ModWorkspaceDto,
} from '../../shared/contracts'
import type { Selection } from '../types'
import { buildGraphView } from '../utils/graph-view'
import type { GraphView, RouteHighlight } from '../utils/graph-view'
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
}

let mountedApp: ReturnType<typeof createApp> | null = null
let host: HTMLDivElement | null = null

function mountCanvas(options: { scope?: string | null; positions?: CanvasProps['positions']; canDrag?: boolean } = {}) {
  host = document.createElement('div')
  document.body.appendChild(host)
  const workspace = makeWorkspace()
  const view = buildGraphView(workspace, options.scope ?? null)
  const props = reactive<CanvasProps>({
    workspace,
    view,
    positions: options.positions ?? positionsFor(workspace, view),
    selection: null,
    highlight: null,
    canDrag: options.canDrag ?? false,
  })
  const select = vi.fn()
  const enterScope = vi.fn()
  const moveNode = vi.fn()
  const app = createApp({
    render: () =>
      h(MapCanvas, {
        workspace: props.workspace,
        view: props.view,
        positions: props.positions,
        selection: props.selection,
        highlight: props.highlight,
        canDrag: props.canDrag,
        onSelect: select,
        onEnterScope: enterScope,
        onMoveNode: moveNode,
      }),
  })
  app.mount(host)
  mountedApp = app
  return { host, props, workspace, select, enterScope, moveNode }
}

function setScope(props: CanvasProps, workspace: ModWorkspaceDto, scope: string | null) {
  const view = buildGraphView(workspace, scope)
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

afterEach(() => {
  mountedApp?.unmount()
  mountedApp = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
})

describe('MapCanvas', () => {
  it('renders the normalized SVG with aggregate region cards and aggregate edge note', () => {
    const { host: container } = mountCanvas()
    const svg = container.querySelector<SVGSVGElement>('.map-canvas')
    expect(svg).not.toBeNull()
    expect(svg!.getAttribute('viewBox')).toBe('0 0 1000 620')
    const text = svg!.textContent ?? ''
    expect(text).toContain('城内')
    expect(text).toContain('江南')
    expect(text).toContain('默认入口：客栈')
    expect(text).toContain('默认入口：渡口')
    expect(text).toContain('共 2 个地点（含下级）')
    expect(text).toContain('共 1 个地点（含下级）')
    expect(text).toContain('聚合视图，非可直接编辑的边')
    expect(text).toContain('1 条连接')
    const aggregateNode = container.querySelector('[data-node-id="r1"]')
    expect(aggregateNode?.classList.contains('node-aggregate')).toBe(true)
    expect(aggregateNode?.querySelector('rect')?.getAttribute('stroke-dasharray')).toBeTruthy()
    const aggregateEdge = container.querySelector('[data-edge-id="aggregate:r1->r2"]')
    expect(aggregateEdge?.classList.contains('aggregate-edge')).toBe(true)
    expect(aggregateEdge?.querySelector('line')?.getAttribute('stroke-dasharray')).toBeTruthy()
    expect(aggregateEdge?.getAttribute('data-editable')).toBe('false')
  })

  it('renders real edges with time and condition labels, external nodes, and emits selection/navigation events', () => {
    const { host: container, props, workspace, select, enterScope } = mountCanvas({ scope: 'r1' })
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
    setScope(props, workspace, null)
    return nextTick().then(() => {
      click(container.querySelector('[data-node-id="r1"] rect')!)
      expect(select).toHaveBeenCalledWith({ kind: 'region', id: 'r1' })
      select.mockClear()
      click(container.querySelector('[data-edge-id="aggregate:r1->r2"]')!)
      expect(select).not.toHaveBeenCalled()
    })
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
    expect(svg.getAttribute('viewBox')).toBe('0 0 1000 620')
    click(zoomIn)
    await nextTick()
    expect(svg.getAttribute('viewBox')).not.toBe('0 0 1000 620')
    setScope(props, workspace, 'r2')
    await nextTick()
    expect(svg.getAttribute('viewBox')).toBe('0 0 1000 620')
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
})
