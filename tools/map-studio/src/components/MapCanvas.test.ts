// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import MapCanvas, {
  clientDeltaToNormalized,
  clientToViewBoxPoint,
  computeContentFitViewport,
} from './MapCanvas.vue'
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

function mountCanvas(
  options: {
    scope?: string | null
    positions?: CanvasProps['positions']
    canDrag?: boolean
    view?: GraphView
  } = {},
) {
  host = document.createElement('div')
  document.body.appendChild(host)
  const workspace = makeWorkspace()
  const view = options.view ?? buildGraphView(workspace, options.scope ?? null)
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
    const initialViewBox = svg!.getAttribute('viewBox')!.split(' ').map(Number)
    for (const box of container.querySelectorAll('.node-box')) {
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

  it('hides aggregate edge labels by default and reveals them with the edge label toggle', async () => {
    const { host: container } = mountCanvas()
    const aggregate = container.querySelector('[data-edge-id="aggregate:r1->r2"]')!
    expect(aggregate.querySelector('.edge-label')).toBeNull()
    expect(aggregate.querySelector('title')?.textContent).toContain('1 条连接')
    const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="连线标签"]')!
    expect(toggle).not.toBeNull()
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    click(toggle)
    await nextTick()
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(aggregate.querySelector('.edge-label')?.textContent).toContain('1 条连接')
    click(toggle)
    await nextTick()
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(aggregate.querySelector('.edge-label')).toBeNull()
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

  it('renders compact cards with truncated title, one short meta line and full tooltip', async () => {
    const workspace = makeWorkspace()
    const world = buildGraphView(workspace, null)
    world.nodes = world.nodes.map((node) =>
      node.id === 'r1' ? { ...node, name: '非常非常非常长的区域名称' } : node,
    )
    const positions = {
      r1: { x: 0.1, y: 0.1, w: 0.1, h: 0.05 },
      r2: { x: 0.4, y: 0.1, w: 0.1, h: 0.05 },
    }
    const { host: container } = mountCanvas({ view: world, positions })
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
    const workspace = makeWorkspace()
    const world = buildGraphView(workspace, null)
    const tinyHeights = [4, 6, 9, 12, 15]
    const positions = Object.fromEntries(
      world.nodes.map((node, index) => [
        node.id,
        {
          x: 0.05 + index * 0.18,
          y: 0.2,
          w: 0.14,
          h: tinyHeights[index % tinyHeights.length]! / 620,
        },
      ]),
    )
    const { host: container } = mountCanvas({ view: world, positions })
    const cards = Array.from(container.querySelectorAll<SVGGElement>('.node-group'))
    expect(cards).toHaveLength(world.nodes.length)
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
    const workspace = makeWorkspace()
    const world = buildGraphView(workspace, null)
    const subHeights = [0.5, 1, 2, 3.5]
    const positions = Object.fromEntries(
      world.nodes.map((node, index) => [
        node.id,
        {
          x: 0.05 + index * 0.2,
          y: 0.2,
          w: 0.15,
          h: subHeights[index % subHeights.length]! / 620,
        },
      ]),
    )
    const { host: container } = mountCanvas({ view: world, positions })
    const cards = Array.from(container.querySelectorAll<SVGGElement>('.node-group'))
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      expect(card.querySelector('.node-title')).toBeNull()
      expect(card.querySelector('.node-meta')).toBeNull()
      expect(card.querySelector('title')?.textContent?.length).toBeGreaterThan(0)
    }
  })

  it('only renders compact meta lines when the card has vertical room and keeps labels inside', () => {
    const workspace = makeWorkspace()
    const world = buildGraphView(workspace, null)
    const compactHeights = [20, 28, 31, 44]
    const positions = Object.fromEntries(
      world.nodes.map((node, index) => [
        node.id,
        {
          x: 0.04 + index * 0.19,
          y: 0.2,
          w: 0.13,
          h: compactHeights[index % compactHeights.length]! / 620,
        },
      ]),
    )
    const { host: container } = mountCanvas({ view: world, positions })
    const cards = Array.from(container.querySelectorAll<SVGGElement>('.node-group'))
    expect(cards).toHaveLength(world.nodes.length)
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
    const { host: container } = mountCanvas({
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

    const note = container.querySelector<SVGGElement>('.aggregate-note')
    expect(note).not.toBeNull()
    expect(note!.getAttribute('transform')).toBe(`translate(${vx! + 14} ${vy! + 82})`)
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

    const baseView = buildGraphView(makeWorkspace(), 'r1')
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

  it('makes real edges keyboard operable while aggregate edges stay non-focusable', async () => {
    const { host: container, props, workspace, select } = mountCanvas()
    const aggregateEdge = container.querySelector('[data-edge-id="aggregate:r1->r2"]')!
    expect(aggregateEdge.getAttribute('tabindex')).toBeNull()
    expect(aggregateEdge.getAttribute('role')).toBeNull()
    aggregateEdge.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    expect(select).not.toHaveBeenCalled()

    setScope(props, workspace, 'r1')
    await nextTick()
    const realEdge = container.querySelector('[data-edge-id="e1:forward"]')!
    expect(realEdge.getAttribute('tabindex')).toBe('0')
    expect(realEdge.getAttribute('role')).toBe('button')
    expect(realEdge.getAttribute('aria-label')).toContain('15 分')
    realEdge.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(select).toHaveBeenCalledWith({ kind: 'edge', id: 'e1:forward' })
    select.mockClear()
    realEdge.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    expect(select).toHaveBeenCalledWith({ kind: 'edge', id: 'e1:forward' })
  })

  it('never drags aggregate cards even when canDrag is true', async () => {
    const workspace = makeWorkspace()
    const world = buildGraphView(workspace, null)
    const { host: container, moveNode } = mountCanvas({
      view: world,
      canDrag: true,
      positions: positionsFor(workspace, world),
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
