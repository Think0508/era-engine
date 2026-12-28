<script lang="ts">
export interface ClientRectLike {
  left: number
  top: number
  width: number
  height: number
}

export interface ViewBoxLike {
  x: number
  y: number
  w: number
  h: number
}

const VIEW_W = 1000
const VIEW_H = 620
const FALLBACK_CANVAS_WIDTH = VIEW_W
const FALLBACK_CANVAS_HEIGHT = VIEW_H
const FIT_PADDING = 36
const MIN_FIT_WIDTH = 320

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Computes a viewBox that frames all node rects inside the actual container aspect ratio
 * so `preserveAspectRatio="xMidYMid meet"` never letterboxes with empty top/bottom bands.
 */
export function computeContentFitViewport(
  rects: readonly ViewBoxLike[],
  containerWidth: number,
  containerHeight: number,
): ViewBoxLike {
  if (rects.length === 0) return { x: 0, y: 0, w: VIEW_W, h: VIEW_H }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const rect of rects) {
    minX = Math.min(minX, rect.x)
    minY = Math.min(minY, rect.y)
    maxX = Math.max(maxX, rect.x + rect.w)
    maxY = Math.max(maxY, rect.y + rect.h)
  }
  const contentW = maxX - minX + FIT_PADDING * 2
  const contentH = maxY - minY + FIT_PADDING * 2
  const aspect =
    containerWidth > 0 && containerHeight > 0
      ? containerWidth / containerHeight
      : VIEW_W / VIEW_H
  let w = contentW
  let h = contentH
  if (w / h < aspect) w = h * aspect
  else h = w / aspect
  if (w > VIEW_W) {
    w = VIEW_W
    h = w / aspect
  }
  if (w < MIN_FIT_WIDTH) {
    w = MIN_FIT_WIDTH
    h = w / aspect
  }
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  return {
    x: round2(cx - w / 2),
    y: round2(cy - h / 2),
    w: round2(w),
    h: round2(h),
  }
}

function effectiveSvgScale(
  rect: ClientRectLike,
  viewBox: ViewBoxLike,
): { scale: number; width: number; height: number } {
  const width = rect.width > 0 ? rect.width : FALLBACK_CANVAS_WIDTH
  const height = rect.height > 0 ? rect.height : FALLBACK_CANVAS_HEIGHT
  const scale = Math.min(width / viewBox.w, height / viewBox.h)
  return { scale: scale > 0 ? scale : 1, width, height }
}

export function clientDeltaToViewBox(
  clientDx: number,
  clientDy: number,
  rect: ClientRectLike,
  viewBox: ViewBoxLike,
): { dx: number; dy: number } {
  const { scale } = effectiveSvgScale(rect, viewBox)
  return { dx: clientDx / scale, dy: clientDy / scale }
}

export function clientDeltaToNormalized(
  clientDx: number,
  clientDy: number,
  rect: ClientRectLike,
  viewBox: ViewBoxLike,
  baseWidth = FALLBACK_CANVAS_WIDTH,
  baseHeight = FALLBACK_CANVAS_HEIGHT,
): { dx: number; dy: number } {
  const delta = clientDeltaToViewBox(clientDx, clientDy, rect, viewBox)
  return { dx: delta.dx / baseWidth, dy: delta.dy / baseHeight }
}

export function clientToViewBoxPoint(
  clientX: number,
  clientY: number,
  rect: ClientRectLike,
  viewBox: ViewBoxLike,
): { x: number; y: number } {
  const { scale, width, height } = effectiveSvgScale(rect, viewBox)
  const offsetX = (width - viewBox.w * scale) / 2
  const offsetY = (height - viewBox.h * scale) / 2
  return {
    x: viewBox.x + (clientX - rect.left - offsetX) / scale,
    y: viewBox.y + (clientY - rect.top - offsetY) / scale,
  }
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { CompiledNodeDto, ModWorkspaceDto } from '../../shared/contracts'
import type { Selection } from '../types'
import type { GraphEdgeView, GraphNodeView, GraphView, RouteHighlight } from '../utils/graph-view'

interface CanvasBox {
  x: number
  y: number
  w: number
  h: number
}

interface CanvasRect {
  x: number
  y: number
  w: number
  h: number
  cx: number
  cy: number
}

const props = withDefaults(
  defineProps<{
    workspace: ModWorkspaceDto
    view: GraphView
    positions: Record<string, CanvasBox>
    selection: Selection | null
    highlight?: RouteHighlight | null
    canDrag?: boolean
  }>(),
  {
    highlight: null,
    canDrag: false,
  },
)

const emit = defineEmits<{
  select: [selection: Selection]
  'enter-scope': [id: string]
  'move-node': [payload: { place: string; x: number; y: number; w: number; h: number }]
}>()

const svgRef = ref<SVGSVGElement | null>(null)
const viewport = ref({ x: 0, y: 0, w: VIEW_W, h: VIEW_H })
const viewBoxAttr = computed(
  () => `${viewport.value.x} ${viewport.value.y} ${viewport.value.w} ${viewport.value.h}`,
)
const scopeKey = computed(() =>
  props.view.scope.kind === 'world' ? 'world' : `node:${props.view.scope.id}`,
)

const aggregateMessage = ref<string | null>(null)
const panning = ref(false)
const showEdgeLabels = ref(false)

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function round6(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000
  return rounded === 0 ? 0 : rounded
}

function resetViewport(): void {
  viewport.value = { x: 0, y: 0, w: VIEW_W, h: VIEW_H }
}

function zoomBy(factor: number): void {
  const nextW = clamp(viewport.value.w * factor, 180, VIEW_W * 4)
  const nextH = nextW * (VIEW_H / VIEW_W)
  const cx = viewport.value.x + viewport.value.w / 2
  const cy = viewport.value.y + viewport.value.h / 2
  viewport.value = {
    x: round6(cx - nextW / 2),
    y: round6(cy - nextH / 2),
    w: round6(nextW),
    h: round6(nextH),
  }
}

function zoomIn(): void {
  zoomBy(0.9)
}

function zoomOut(): void {
  zoomBy(1.1)
}

function fitView(): void {
  const rects = renderNodes.value.map((item) => item.rect)
  const domRect = svgRef.value?.getBoundingClientRect()
  viewport.value = computeContentFitViewport(rects, domRect?.width ?? 0, domRect?.height ?? 0)
}

const zoomPercent = computed(() => Math.round((VIEW_W / viewport.value.w) * 100))

function onWheel(event: WheelEvent): void {
  if (event.ctrlKey) {
    zoomBy(event.deltaY < 0 ? 0.9 : 1.1)
    return
  }
  viewport.value = {
    ...viewport.value,
    x: viewport.value.x + event.deltaX,
    y: viewport.value.y + event.deltaY,
  }
}

watch(scopeKey, () => {
  aggregateMessage.value = null
  fitView()
})

onMounted(() => {
  fitView()
})

const compiledNodeById = computed(() => {
  const map = new Map<string, CompiledNodeDto>()
  for (const node of props.workspace.compiled.nodes) map.set(node.id, node)
  return map
})

function defaultEntryNameFor(node: GraphNodeView): string | null {
  const compiled = compiledNodeById.value.get(node.id)
  if (!compiled || compiled.kind !== 'region' || !compiled.defaultEntry) return null
  const entry = compiledNodeById.value.get(compiled.defaultEntry)
  return entry?.name ?? compiled.defaultEntry
}

function conditionFor(node: GraphNodeView): string | null {
  if (!node.isLocked) return null
  return compiledNodeById.value.get(node.id)?.accessCondition ?? null
}

const dragBox = ref<{ place: string; x: number; y: number; w: number; h: number } | null>(null)

const effectivePositions = computed<Record<string, CanvasBox>>(() => {
  const merged: Record<string, CanvasBox> = { ...props.positions }
  if (dragBox.value) {
    merged[dragBox.value.place] = {
      x: dragBox.value.x,
      y: dragBox.value.y,
      w: dragBox.value.w,
      h: dragBox.value.h,
    }
  }
  return merged
})

function boxFor(id: string, index: number): CanvasBox {
  const found = effectivePositions.value[id]
  if (found) return found
  return {
    x: 0.08 + (index % 5) * 0.18,
    y: 0.08 + Math.floor(index / 5) * 0.14,
    w: 0.18,
    h: 0.08,
  }
}

function toRect(box: CanvasBox): CanvasRect {
  const x = box.x * VIEW_W
  const y = box.y * VIEW_H
  const w = box.w * VIEW_W
  const h = box.h * VIEW_H
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 }
}

interface NodeBadge {
  kind: 'entry' | 'external' | 'locked'
  label: string
  x: number
  y: number
  width: number
  title: string | null
}

function layoutNodeBadges(
  rect: CanvasRect,
  node: GraphNodeView,
  condition: string | null,
): NodeBadge[] {
  const defs: { kind: NodeBadge['kind']; label: string; width: number; title: string | null }[] = []
  if (node.isEntry) defs.push({ kind: 'entry', label: '入口', width: 44, title: null })
  if (node.isExternal) defs.push({ kind: 'external', label: '外部', width: 40, title: null })
  if (node.isLocked) {
    defs.push({
      kind: 'locked',
      label: '受限',
      width: 42,
      title: condition ? `受限：${condition}` : '受限地点，设有通行条件',
    })
  }
  const gap = 4
  const offset = 6
  let right = rect.x + rect.w - offset
  const y = rect.y + offset
  return defs.map((def) => {
    const x = right - def.width
    right = x - gap
    return { ...def, x, y }
  })
}

function truncateLabel(value: string, maxChars: number): string {
  if (!Number.isFinite(maxChars)) return value
  if (value.length <= maxChars) return value
  return `${value.slice(0, Math.max(1, maxChars))}…`
}

interface RenderNode {
  node: GraphNodeView
  rect: CanvasRect
  isSelected: boolean
  isRoute: boolean
  condition: string | null
  defaultEntryName: string | null
  compact: boolean
  displayName: string
  metaLine: string | null
  secondaryLine: string | null
  titleFontSize: number
  titleY: number
  metaY: number
  secondaryY: number
  badges: NodeBadge[]
  ariaLabel: string
  title: string
  classes: Record<string, boolean>
}

const renderNodes = computed<RenderNode[]>(() => {
  const routeNodes = new Set(props.highlight?.highlightedNodeIds ?? [])
  return props.view.nodes.map((node, index) => {
    const rect = toRect(boxFor(node.id, index))
    const compact = rect.w < 130 || rect.h < 48
    const isSelected =
      props.selection !== null &&
      props.selection.kind === node.kind &&
      props.selection.id === node.id
    const isRoute = routeNodes.has(node.id)
    const condition = conditionFor(node)
    const defaultEntryName = node.isAggregate ? defaultEntryNameFor(node) : null
    const badges = layoutNodeBadges(rect, node, condition)
    const ariaParts: string[] = [node.kind === 'region' ? '区域' : '地点', node.name]
    const titleParts: string[] = [...ariaParts]
    if (node.isAggregate) {
      const entryLabel = `默认入口：${defaultEntryName ?? '未设置'}`
      ariaParts.push(entryLabel)
      titleParts.push(entryLabel)
      const countLabel = `共 ${node.internalPlaceCount ?? 0} 个地点（含下级）`
      ariaParts.push(countLabel)
      titleParts.push(countLabel)
    } else if (node.type) {
      ariaParts.push(`类型 ${node.type}`)
      titleParts.push(`类型 ${node.type}`)
    }
    if (node.isExternal) {
      ariaParts.push('外部')
      titleParts.push('外部')
    }
    if (node.isEntry) {
      ariaParts.push('入口')
      titleParts.push('入口')
    }
    if (condition) {
      ariaParts.push(`受限：${condition}`)
      titleParts.push(`受限：${condition}`)
    }
    if (isSelected) {
      ariaParts.push('已选中')
      titleParts.push('已选中')
    }

    let displayName = node.name
    let metaLine: string | null = null
    let secondaryLine: string | null = null
    if (compact) {
      const titleChars = Math.max(2, Math.min(7, Math.floor((rect.w - 16) / 12)))
      const metaChars = Math.max(3, Math.min(9, Math.floor((rect.w - 16) / 9)))
      displayName = truncateLabel(node.name, titleChars)
      if (node.isAggregate) {
        metaLine = truncateLabel(`入口：${defaultEntryName ?? '未设置'}`, metaChars)
      } else if (!node.isExternal) {
        metaLine = truncateLabel(node.type ?? node.id, metaChars)
      }
    } else if (node.isAggregate) {
      metaLine = `默认入口：${defaultEntryName ?? '未设置'}`
      secondaryLine = `共 ${node.internalPlaceCount ?? 0} 个地点（含下级）`
    } else if (!node.isExternal) {
      metaLine = node.type ?? node.id
    }
    if (node.isExternal && compact) metaLine = null

    // Below 4 canvas units a box cannot contain readable text with its ascent inside;
    // omit labels (full name remains in <title>) instead of overflowing sub-pixel boxes.
    const canRenderTitle = rect.h >= 4
    const desiredTitleFontSize = Math.min(13, Math.max(6, rect.h * 0.48))
    const fittingTitleFontSize = Math.max(1, (rect.h - 1) / 0.75)
    const titleFontSize = canRenderTitle
      ? Math.min(desiredTitleFontSize, fittingTitleFontSize)
      : 0
    const idealTitleOffset = compact
      ? Math.min(18, Math.max(titleFontSize * 0.9, rect.h * 0.42))
      : node.isAggregate
        ? Math.min(22, rect.h * 0.35)
        : node.isExternal
          ? Math.min(28, rect.h * 0.45)
          : Math.min(26, rect.h * 0.4)
    const minTitleY = rect.y + titleFontSize * 0.75
    const maxTitleY = Math.max(minTitleY, rect.y + rect.h - 1)
    const titleY = clamp(rect.y + idealTitleOffset, minTitleY, maxTitleY)

    if (rect.h < 28) {
      metaLine = null
      secondaryLine = null
    }
    const hasMetaRoom = metaLine !== null && rect.h >= 28
    const metaOffset = compact
      ? Math.min(rect.h - 4, titleY - rect.y + Math.max(12, rect.h * 0.3))
      : node.isAggregate
        ? Math.min(rect.h - 14, titleY - rect.y + 15)
        : Math.min(rect.h - 8, titleY - rect.y + 18)
    const metaY = hasMetaRoom
      ? clamp(rect.y + metaOffset, rect.y + 1, rect.y + Math.max(1, rect.h - 2))
      : titleY
    const secondaryY =
      secondaryLine !== null
        ? clamp(rect.y + rect.h - 6, rect.y + 1, rect.y + Math.max(1, rect.h - 2))
        : metaY

    return {
      node,
      rect,
      isSelected,
      isRoute,
      condition,
      defaultEntryName,
      compact,
      displayName,
      metaLine,
      secondaryLine,
      titleFontSize,
      titleY,
      metaY,
      secondaryY,
      badges,
      ariaLabel: ariaParts.join('，'),
      title: titleParts.join('，'),
      classes: {
        'node-group': true,
        'node-place': node.kind === 'place',
        'node-region': node.kind === 'region',
        'node-external': node.isExternal,
        'node-aggregate': node.isAggregate,
        'node-locked': node.isLocked,
        'is-compact': compact,
        'is-selected': isSelected,
        'is-dragging': dragBox.value?.place === node.id,
        'route-node': isRoute,
      },
    }
  })
})

interface RenderEdge {
  edge: GraphEdgeView
  x1: number
  y1: number
  x2: number
  y2: number
  midX: number
  midY: number
  interactive: boolean
  ariaLabel: string | null
  classes: Record<string, boolean>
  dataRouteEdge: boolean
  dataRouteObstacle: boolean
}

function isInteractiveEdge(edge: GraphEdgeView): boolean {
  return edge.kind === 'real' && edge.editable
}

function edgeAriaLabel(edge: GraphEdgeView): string {
  const parts = [`通道 ${edge.from} → ${edge.to}`, `${edge.timeCost} 分`]
  if (edge.condition) parts.push(`通行条件：${edge.condition}`)
  return parts.join('，')
}

const renderEdges = computed<RenderEdge[]>(() => {
  const rectById = new Map<string, CanvasRect>()
  props.view.nodes.forEach((node, index) => {
    rectById.set(node.id, toRect(boxFor(node.id, index)))
  })
  const routeEdges = new Set(props.highlight?.highlightedEdgeIds ?? [])
  const obstacleEdges = new Set(props.highlight?.obstacleEdgeIds ?? [])
  const edges: RenderEdge[] = []
  for (const edge of props.view.edges) {
    const from = rectById.get(edge.from)
    const to = rectById.get(edge.to)
    if (!from || !to) continue
    const isSelected =
      props.selection !== null &&
      props.selection.kind === 'edge' &&
      props.selection.id === edge.id
    const isRoute = routeEdges.has(edge.id)
    const isObstacle = obstacleEdges.has(edge.id)
    const interactive = isInteractiveEdge(edge)
    edges.push({
      edge,
      x1: from.cx,
      y1: from.cy,
      x2: to.cx,
      y2: to.cy,
      midX: (from.cx + to.cx) / 2,
      midY: (from.cy + to.cy) / 2,
      interactive,
      ariaLabel: interactive ? edgeAriaLabel(edge) : null,
      classes: {
        'edge-group': true,
        'edge-real': edge.kind === 'real',
        'aggregate-edge': edge.kind === 'aggregate',
        'is-selected': isSelected,
        'route-edge': isRoute,
        'route-obstacle': isObstacle,
      },
      dataRouteEdge: isRoute,
      dataRouteObstacle: isObstacle,
    })
  }
  return edges
})

const hasAggregateEdges = computed(() => renderEdges.value.some((item) => item.edge.kind === 'aggregate'))

function edgeLabelText(edge: GraphEdgeView): string {
  if (edge.kind === 'aggregate') return `${edge.aggregateCount} 条连接`
  return `${edge.timeCost} 分`
}

function edgeLabelWidth(edge: GraphEdgeView): number {
  return edge.kind === 'aggregate' ? 74 : 56
}

function edgeTitle(edge: GraphEdgeView): string {
  if (edge.kind === 'aggregate') {
    return `聚合视图，非可直接编辑的边。${edge.aggregateCount} 条连接`
  }
  const parts = [`${edge.from} → ${edge.to}`, `${edge.timeCost} 分`]
  if (edge.condition) parts.push(`通行条件：${edge.condition}`)
  return parts.join('，')
}

function edgeLabelVisible(edge: RenderEdge): boolean {
  if (showEdgeLabels.value) return true
  return Boolean(
    edge.classes['is-selected'] ||
      edge.classes['route-edge'] ||
      edge.classes['route-obstacle'],
  )
}

function onNodeClick(node: GraphNodeView): void {
  emit('select', { kind: node.kind, id: node.id })
}

function onNodeDoubleClick(node: GraphNodeView): void {
  emit('enter-scope', node.id)
}

function onEdgeClick(edge: GraphEdgeView): void {
  if (!isInteractiveEdge(edge)) {
    aggregateMessage.value = '聚合视图，非可直接编辑的边。进入区域查看真实通道。'
    return
  }
  emit('select', { kind: 'edge', id: edge.id })
}

function onEdgeKeydown(edge: GraphEdgeView, event: KeyboardEvent): void {
  if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return
  if (!isInteractiveEdge(edge)) return
  event.preventDefault()
  emit('select', { kind: 'edge', id: edge.id })
}

interface DragState {
  place: string
  startX: number
  startY: number
  box: CanvasBox
  moved: boolean
}

let dragState: DragState | null = null

function onNodePointerDown(node: GraphNodeView, event: PointerEvent): void {
  if (!props.canDrag) return
  if (node.kind !== 'place' || node.isAggregate) return
  if (typeof event.button === 'number' && event.button !== 0) return
  const box = effectivePositions.value[node.id]
  if (!box) return
  dragState = {
    place: node.id,
    startX: event.clientX,
    startY: event.clientY,
    box: { ...box },
    moved: false,
  }
  dragBox.value = { place: node.id, ...box }
  const pointerId = (event as PointerEvent).pointerId
  if (typeof pointerId === 'number' && typeof svgRef.value?.setPointerCapture === 'function') {
    try {
      svgRef.value.setPointerCapture(pointerId)
    } catch {
      // pointer capture is best-effort in synthetic and unsupported environments
    }
  }
  window.addEventListener('pointermove', onWindowPointerMove)
  window.addEventListener('pointerup', onWindowPointerUp)
  window.addEventListener('pointercancel', onWindowPointerUp)
}

function applyDragMove(event: PointerEvent): void {
  if (!dragState || !svgRef.value) return
  const rect = svgRef.value.getBoundingClientRect()
  const clientDx = event.clientX - dragState.startX
  const clientDy = event.clientY - dragState.startY
  const delta = clientDeltaToNormalized(clientDx, clientDy, rect, viewport.value)
  const dx = delta.dx
  const dy = delta.dy
  const nextX = clamp(dragState.box.x + dx, 0, 1 - dragState.box.w)
  const nextY = clamp(dragState.box.y + dy, 0, 1 - dragState.box.h)
  dragBox.value = {
    place: dragState.place,
    x: round6(nextX),
    y: round6(nextY),
    w: dragState.box.w,
    h: dragState.box.h,
  }
  if (Math.hypot(clientDx, clientDy) >= 3) dragState.moved = true
}

function finishDrag(event?: PointerEvent): void {
  const state = dragState
  if (!state) return
  if (event) applyDragMove(event)
  const box = dragBox.value
  dragState = null
  dragBox.value = null
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerUp)
  if (state.moved && box) {
    emit('move-node', {
      place: state.place,
      x: round6(box.x),
      y: round6(box.y),
      w: round6(box.w),
      h: round6(box.h),
    })
  }
}

function onWindowPointerMove(event: PointerEvent): void {
  applyDragMove(event)
}

function onWindowPointerUp(event: PointerEvent): void {
  finishDrag(event)
}

function onSvgPointerMove(event: PointerEvent): void {
  applyDragMove(event)
}

function onSvgPointerUp(event: PointerEvent): void {
  finishDrag(event)
}

interface PanState {
  startX: number
  startY: number
  startVx: number
  startVy: number
}

let panState: PanState | null = null

function onBackgroundPointerDown(event: PointerEvent): void {
  if (typeof event.button === 'number' && event.button !== 0) return
  if (!svgRef.value) return
  panning.value = true
  panState = {
    startX: event.clientX,
    startY: event.clientY,
    startVx: viewport.value.x,
    startVy: viewport.value.y,
  }
  window.addEventListener('pointermove', onWindowPanMove)
  window.addEventListener('pointerup', onWindowPanEnd)
  window.addEventListener('pointercancel', onWindowPanEnd)
}

function onWindowPanMove(event: PointerEvent): void {
  if (!panState || !svgRef.value) return
  const rect = svgRef.value.getBoundingClientRect()
  const delta = clientDeltaToViewBox(
    event.clientX - panState.startX,
    event.clientY - panState.startY,
    rect,
    viewport.value,
  )
  viewport.value = {
    ...viewport.value,
    x: panState.startVx - delta.dx,
    y: panState.startVy - delta.dy,
  }
}

function onWindowPanEnd(): void {
  panning.value = false
  panState = null
  window.removeEventListener('pointermove', onWindowPanMove)
  window.removeEventListener('pointerup', onWindowPanEnd)
  window.removeEventListener('pointercancel', onWindowPanEnd)
}

onBeforeUnmount(() => {
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerUp)
  window.removeEventListener('pointermove', onWindowPanMove)
  window.removeEventListener('pointerup', onWindowPanEnd)
  window.removeEventListener('pointercancel', onWindowPanEnd)
})
</script>

<template>
  <div class="map-canvas-shell">
    <svg
      ref="svgRef"
      class="map-canvas"
      :class="{ 'is-panning': panning }"
      :viewBox="viewBoxAttr"
      preserveAspectRatio="xMidYMid meet"
      role="group"
      :aria-label="`地图画布：${workspace.displayLabel}`"
      @pointerdown.self="onBackgroundPointerDown"
      @pointermove="onSvgPointerMove"
      @pointerup="onSvgPointerUp"
      @pointercancel="onSvgPointerUp"
      @wheel.prevent="onWheel"
    >
      <desc>
        地图画布：实线框为地点，虚线框为区域聚合卡或外部地点，蓝色描边表示选中，紫色表示试算路线；聚合视图，非可直接编辑的边。
      </desc>
      <text v-if="renderNodes.length === 0" x="500" y="310" text-anchor="middle" class="canvas-empty-text">
        这个模组还没有地图数据
      </text>

      <g
        v-for="edge in renderEdges"
        :key="edge.edge.id"
        :class="edge.classes"
        :data-edge-id="edge.edge.id"
        :data-edge-kind="edge.edge.kind"
        :data-editable="edge.edge.editable ? 'true' : 'false'"
        :data-route-edge="edge.dataRouteEdge ? 'true' : undefined"
        :data-route-obstacle="edge.dataRouteObstacle ? 'true' : undefined"
        :tabindex="edge.interactive ? 0 : undefined"
        :role="edge.interactive ? 'button' : undefined"
        :aria-label="edge.ariaLabel ?? undefined"
        @click.stop="onEdgeClick(edge.edge)"
        @keydown="onEdgeKeydown(edge.edge, $event)"
      >
        <title>{{ edgeTitle(edge.edge) }}</title>
        <line
          class="edge-line"
          :x1="edge.x1"
          :y1="edge.y1"
          :x2="edge.x2"
          :y2="edge.y2"
          :stroke-dasharray="edge.edge.kind === 'aggregate' ? '6 4' : undefined"
          @click.stop="onEdgeClick(edge.edge)"
        />
        <line
          class="edge-hit"
          :x1="edge.x1"
          :y1="edge.y1"
          :x2="edge.x2"
          :y2="edge.y2"
          stroke="transparent"
          stroke-width="16"
          @click.stop="onEdgeClick(edge.edge)"
        />
        <g
          v-if="edgeLabelVisible(edge)"
          class="edge-label"
          :transform="`translate(${edge.midX} ${edge.midY})`"
        >
          <rect
            :x="-edgeLabelWidth(edge.edge) / 2"
            y="-11"
            :width="edgeLabelWidth(edge.edge)"
            height="22"
            rx="5"
          />
          <text text-anchor="middle" y="4" class="edge-label-text">
            {{ edgeLabelText(edge.edge) }}
          </text>
        </g>
        <g
          v-if="edge.edge.kind === 'real' && edge.edge.condition"
          class="edge-condition"
          :transform="`translate(${edge.midX} ${edge.midY + 18})`"
        >
          <title>{{ `通行条件：${edge.edge.condition}` }}</title>
          <rect x="-17" y="-8" width="34" height="16" rx="4" />
          <text text-anchor="middle" y="3">条件</text>
        </g>
      </g>

      <g
        v-if="hasAggregateEdges"
        class="aggregate-note"
        aria-hidden="true"
        :transform="`translate(${viewport.x + 14} ${viewport.y + 82})`"
      >
        <rect class="aggregate-note-bg" x="-8" y="-15" width="174" height="23" rx="5" />
        <text x="0" y="1" class="aggregate-note-text">聚合视图，非可直接编辑的边</text>
      </g>

      <g
        v-for="item in renderNodes"
        :key="item.node.id"
        :class="item.classes"
        :data-node-id="item.node.id"
        :data-kind="item.node.kind"
        :data-external="item.node.isExternal ? 'true' : undefined"
        :data-locked="item.node.isLocked ? 'true' : undefined"
        :data-route-node="item.classes['route-node'] ? 'true' : undefined"
        :data-selected="item.isSelected ? 'true' : undefined"
        :aria-label="item.ariaLabel"
        role="button"
        tabindex="0"
        @click.stop="onNodeClick(item.node)"
        @dblclick.stop="onNodeDoubleClick(item.node)"
        @keydown.enter.prevent="onNodeClick(item.node)"
        @keydown.space.prevent="onNodeClick(item.node)"
        @pointerdown.stop="onNodePointerDown(item.node, $event)"
      >
        <title>{{ item.title }}</title>
        <rect
          class="node-box"
          :x="item.rect.x"
          :y="item.rect.y"
          :width="item.rect.w"
          :height="item.rect.h"
          rx="10"
          :stroke-dasharray="item.node.isAggregate || item.node.isExternal ? '3 3' : undefined"
          @click.stop="onNodeClick(item.node)"
          @dblclick.stop="onNodeDoubleClick(item.node)"
        />
        <rect
          v-if="item.isSelected && item.isRoute"
          class="node-route-marker"
          :x="item.rect.x"
          :y="item.rect.y + 8"
          width="4"
          :height="Math.max(8, item.rect.h - 16)"
          rx="2"
        />
        <g class="node-labels">
          <text
            v-if="item.titleFontSize > 0"
            class="node-name node-title"
            :x="item.rect.x + 12"
            :y="item.titleY"
            :font-size="item.titleFontSize"
            :style="{ fontSize: `${item.titleFontSize}px` }"
          >
            {{ item.displayName }}
          </text>
          <text
            v-if="item.metaLine !== null"
            class="node-sub node-meta"
            :x="item.rect.x + 12"
            :y="item.metaY"
          >
            {{ item.metaLine }}
          </text>
          <text
            v-if="item.secondaryLine !== null"
            class="node-sub node-meta"
            :x="item.rect.x + 12"
            :y="item.secondaryY"
          >
            {{ item.secondaryLine }}
          </text>
        </g>
        <g
          v-for="badge in item.badges"
          :key="badge.kind"
          class="node-badge"
          :class="`node-badge-${badge.kind}`"
          :data-badge="badge.kind"
          :transform="`translate(${badge.x} ${badge.y})`"
          :aria-label="badge.label"
        >
          <title v-if="badge.title">{{ badge.title }}</title>
          <rect :width="badge.width" height="20" rx="10" />
          <text :x="badge.width / 2" y="14" text-anchor="middle">{{ badge.label }}</text>
        </g>
      </g>
    </svg>

    <div class="canvas-toolbar" role="toolbar" aria-label="画布缩放">
      <button type="button" class="canvas-button" aria-label="缩小" title="缩小" @click="zoomOut">
        −
      </button>
      <button
        type="button"
        class="canvas-zoom-readout tabular"
        aria-label="重置缩放"
        title="重置为 100%"
        @click="resetViewport"
      >
        {{ zoomPercent }}%
      </button>
      <button type="button" class="canvas-button" aria-label="放大" title="放大" @click="zoomIn">
        +
      </button>
      <button
        type="button"
        class="canvas-button canvas-button-fit"
        aria-label="适应视图"
        title="适应视图"
        @click="fitView"
      >
        适应视图
      </button>
      <button
        type="button"
        class="canvas-button"
        :class="{ 'is-active': showEdgeLabels }"
        aria-label="连线标签"
        :aria-pressed="showEdgeLabels ? 'true' : 'false'"
        title="显示或隐藏连线标签"
        @click="showEdgeLabels = !showEdgeLabels"
      >
        连线标签
      </button>
    </div>

    <div v-if="aggregateMessage" class="canvas-toast" role="status">{{ aggregateMessage }}</div>
  </div>
</template>

<style scoped>
.map-canvas-shell {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  background-color: var(--color-bg-canvas);
  background-image: radial-gradient(circle, var(--color-canvas-dot) 1px, transparent 1.2px);
  background-size: 20px 20px;
}

.map-canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
  user-select: none;
}

.map-canvas.is-panning {
  cursor: grabbing;
}

.canvas-empty-text {
  fill: var(--color-text-muted);
  font-family: var(--font-sans);
  font-size: 15px;
}

.edge-group {
  cursor: pointer;
}

.edge-hit {
  pointer-events: stroke;
}

.edge-line {
  stroke: var(--color-edge);
  stroke-width: 1.5;
  fill: none;
  transition: stroke var(--dur-fast) var(--ease-standard);
}

.edge-group:hover .edge-line {
  stroke: var(--color-edge-strong);
  stroke-width: 2;
}

.aggregate-edge .edge-line {
  stroke: #b6c0cd;
  stroke-width: 1.2;
  opacity: 0.45;
}

.aggregate-edge:hover .edge-line {
  opacity: 0.75;
}

/* Route highlight is painted before selection so the active blue selection outline always wins. */
.edge-group.route-edge .edge-line {
  stroke: var(--color-route);
  stroke-width: 2.5;
  opacity: 1;
}

.edge-group.route-obstacle .edge-line {
  stroke: var(--color-edge-blocked);
  stroke-dasharray: 4 3;
  opacity: 1;
}

.edge-group.is-selected .edge-line,
.edge-group.is-selected.route-edge .edge-line,
.edge-group.is-selected.route-obstacle .edge-line {
  stroke: var(--color-primary);
  stroke-width: 2.5;
  opacity: 1;
}

.edge-label rect {
  fill: #ffffff;
  stroke: var(--color-edge-label-border);
  stroke-width: 1;
}

.edge-group.route-edge .edge-label rect {
  fill: var(--color-route-bg);
  stroke: var(--color-route);
}

.edge-group.is-selected .edge-label rect,
.edge-group.is-selected.route-edge .edge-label rect {
  fill: var(--color-primary-soft);
  stroke: var(--color-primary-border);
}

.edge-label-text {
  fill: var(--color-text-secondary);
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 500;
}

.edge-group.route-edge .edge-label-text {
  fill: var(--color-route);
}

.edge-group.is-selected .edge-label-text,
.edge-group.is-selected.route-edge .edge-label-text {
  fill: var(--color-primary-active);
}

.edge-group:focus {
  outline: none;
}

.edge-group:focus-visible .edge-line {
  stroke: var(--color-primary);
  stroke-width: 2.5;
  filter: drop-shadow(0 0 3px var(--color-focus-ring));
}

.edge-group:focus-visible .edge-label rect {
  stroke: var(--color-primary);
}

.edge-condition rect {
  fill: var(--color-warning-bg);
  stroke: var(--color-warning-border);
  stroke-width: 1;
}

.edge-condition text {
  fill: var(--color-warning-text);
  font-family: var(--font-sans);
  font-size: 10px;
  font-weight: 600;
}

.aggregate-note {
  pointer-events: none;
}

.aggregate-note-bg {
  fill: var(--color-node-bg);
  stroke: var(--color-node-border);
  opacity: 0.94;
}

.aggregate-note-text {
  fill: var(--color-text-muted);
  font-family: var(--font-sans);
  font-size: 12px;
}

.node-group {
  cursor: pointer;
  outline: none;
}

.node-box {
  fill: var(--color-node-bg);
  stroke: var(--color-node-border);
  stroke-width: 1.25;
  transition: stroke var(--dur-fast) var(--ease-standard);
}

.node-group:hover .node-box {
  stroke: var(--color-edge-strong);
}

.node-region .node-box,
.node-aggregate .node-box {
  fill: var(--color-node-region-bg);
  stroke: var(--color-node-region-border);
  stroke-width: 1.5;
}

.node-external .node-box {
  fill: var(--color-node-external-bg);
  stroke: var(--color-node-external-border);
}

/* Route highlight is painted before selection so the active blue selection outline always wins. */
.node-group.route-node .node-box {
  stroke: var(--color-route);
  stroke-width: 2.5;
}

.node-group.is-selected .node-box,
.node-group.is-selected.route-node .node-box {
  stroke: var(--color-primary);
  stroke-width: 2.5;
}

.node-route-marker {
  fill: var(--color-route);
  pointer-events: none;
}

.node-group.is-dragging .node-box {
  stroke: var(--color-primary);
  filter: drop-shadow(0 2px 8px rgba(15, 23, 42, 0.16));
}

.node-group:focus-visible .node-box {
  stroke: var(--color-primary);
  stroke-dasharray: 4 2;
}

.node-name {
  fill: var(--color-text);
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 600;
}

.node-external .node-name {
  fill: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 500;
}

.node-sub {
  fill: var(--color-text-muted);
  font-family: var(--font-sans);
  font-size: 11px;
}

.node-group.is-compact .node-name {
  font-size: 12px;
}

.node-group.is-compact .node-sub {
  font-size: 9px;
}

.node-badge rect {
  fill: var(--color-bg-subtle);
  stroke: var(--color-border);
  stroke-width: 1;
}

.node-badge text {
  fill: var(--color-text-secondary);
  font-family: var(--font-sans);
  font-size: 10px;
  font-weight: 600;
}

.node-badge-entry rect {
  fill: var(--color-success-bg);
  stroke: var(--color-success-border);
}

.node-badge-entry text {
  fill: var(--color-success-text);
}

.node-badge-locked rect {
  fill: var(--color-warning-bg);
  stroke: var(--color-warning-border);
}

.node-badge-locked text {
  fill: var(--color-warning-text);
}

.node-badge-external rect {
  fill: var(--color-bg-muted);
  stroke: var(--color-border-strong);
}

.canvas-toolbar {
  position: absolute;
  top: 8px;
  left: 8px;
  display: flex;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.94);
  box-shadow: var(--shadow-xs);
}

.canvas-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  height: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: var(--text-xs);
  font-weight: 600;
}

.canvas-button:hover {
  background: var(--color-bg-hover);
  color: var(--color-text);
}

.canvas-button.is-active {
  background: var(--color-primary-soft);
  color: var(--color-primary-active);
}

.canvas-zoom-readout {
  min-width: 46px;
  height: 28px;
  padding: 0 4px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
  cursor: pointer;
}

.canvas-zoom-readout:hover {
  background: var(--color-bg-hover);
  color: var(--color-text);
}

.canvas-toast {
  position: absolute;
  right: 12px;
  bottom: 12px;
  max-width: 300px;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.96);
  box-shadow: var(--shadow-sm);
  color: var(--color-text-secondary);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
}
</style>
