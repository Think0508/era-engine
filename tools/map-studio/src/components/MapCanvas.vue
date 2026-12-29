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

export type WorldTagCategory = 'city' | 'mountain' | 'sect' | 'water-road' | 'estate'

/**
 * Intersects the ray from the rect center toward (towardX, towardY) with the rect border.
 * Degenerate zero delta returns the top-center point.
 */
export function borderAnchor(
  rect: ViewBoxLike,
  towardX: number,
  towardY: number,
): { x: number; y: number } {
  const cx = rect.x + rect.w / 2
  const cy = rect.y + rect.h / 2
  const dx = towardX - cx
  const dy = towardY - cy
  if (dx === 0 && dy === 0) return { x: cx, y: rect.y }
  const hw = rect.w / 2
  const hh = rect.h / 2
  const scaleX = dx !== 0 ? hw / Math.abs(dx) : Infinity
  const scaleY = dy !== 0 ? hh / Math.abs(dy) : Infinity
  const t = Math.min(scaleX, scaleY)
  return { x: cx + dx * t, y: cy + dy * t }
}

export function worldTagCategory(
  node: import('../utils/graph-view').GraphNodeView,
): WorldTagCategory {
  const type = node.type ?? ''
  if (type === 'city' || type === 'capital' || type === 'town') return 'city'
  if (type === 'mountain' || type === 'peak') return 'mountain'
  if (type === 'lake' || type === 'road' || type === 'pass') return 'water-road'
  if (node.kind === 'region' || type === 'sect' || type === 'faction' || type === 'temple') {
    return 'sect'
  }
  return 'estate'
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
  options?: { allowZoomOut?: boolean },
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
  if (w > VIEW_W && !options?.allowZoomOut) {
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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { CompiledNodeDto, ModWorkspaceDto } from '../../shared/contracts'
import type { Selection } from '../types'
import type { GraphEdgeView, GraphNodeView, GraphView, RouteHighlight } from '../utils/graph-view'
import {
  computeWorldLabelLayout,
  worldTagScreenWidth,
  type WorldLabelPlacement,
} from '../utils/world-label-layout'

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
    backgroundUrl?: string | null
    subgraphMode?: 'network' | 'radial'
    canAutoArrange?: boolean
  }>(),
  {
    highlight: null,
    canDrag: false,
    backgroundUrl: null,
    subgraphMode: 'network',
    canAutoArrange: false,
  },
)

const emit = defineEmits<{
  select: [selection: Selection]
  'enter-scope': [id: string]
  'move-node': [payload: { place: string; x: number; y: number; w: number; h: number }]
  'change-subgraph-mode': [mode: 'network' | 'radial']
  'auto-arrange': []
}>()

const svgRef = ref<SVGSVGElement | null>(null)
const viewport = ref({ x: 0, y: 0, w: VIEW_W, h: VIEW_H })
const svgScreenSize = ref({ w: VIEW_W, h: VIEW_H })
const viewBoxAttr = computed(
  () => `${viewport.value.x} ${viewport.value.y} ${viewport.value.w} ${viewport.value.h}`,
)
const scopeKey = computed(() =>
  props.view.scope.kind === 'world' ? 'world' : `node:${props.view.scope.id}`,
)
const isWorldScope = computed(() => props.view.scope.kind === 'world')
// ViewBox units per screen CSS pixel: world tags multiply sizes by this so on screen they stay constant size.
const worldTagUnitsPerPx = computed(() => {
  const sw = svgScreenSize.value.w > 0 ? svgScreenSize.value.w : VIEW_W
  const sh = svgScreenSize.value.h > 0 ? svgScreenSize.value.h : VIEW_H
  const scale = Math.min(sw / viewport.value.w, sh / viewport.value.h)
  return scale > 0 ? 1 / scale : 1
})
let resizeObserver: ResizeObserver | null = null
function measureSvgSize(): void {
  const r = svgRef.value?.getBoundingClientRect()
  if (r && r.width > 0 && r.height > 0) svgScreenSize.value = { w: r.width, h: r.height }
}

const canvasMessage = ref<string | null>(null)
const panning = ref(false)
const showEdgeLabels = ref(false)
const showBackground = ref(true)
const showShortcuts = ref(false)
/** false = collision-avoiding labels (default); true = every tag centered on its geographic anchor. */
const anchorTagMode = ref(false)
const hoveredNodeId = ref<string | null>(null)

const showWorldBackground = computed(
  () => isWorldScope.value && Boolean(props.backgroundUrl) && showBackground.value,
)

// Intrinsic pixel size of the background image, read once its blob URL is available.
// viewBox map box keeps the image's exact aspect ratio (height = VIEW_H) so nothing is stretched or cropped.
const bgNaturalSize = ref<{ w: number; h: number } | null>(null)
const mapVbWidth = computed(() => {
  if (isWorldScope.value && bgNaturalSize.value && bgNaturalSize.value.h > 0) {
    return (VIEW_H * bgNaturalSize.value.w) / bgNaturalSize.value.h
  }
  return VIEW_W
})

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
  const nextH = nextW * (viewport.value.h / viewport.value.w)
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
  const fittingBackground = showWorldBackground.value
  const rects = fittingBackground
    ? [{ x: 0, y: 0, w: mapVbWidth.value, h: VIEW_H }]
    : renderNodes.value.map((item) => item.rect)
  const domRect = svgRef.value?.getBoundingClientRect()
  viewport.value = computeContentFitViewport(rects, domRect?.width ?? 0, domRect?.height ?? 0, {
    allowZoomOut: fittingBackground,
  })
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

watch(
  () => props.backgroundUrl,
  (url, prev) => {
    bgNaturalSize.value = null
    if (url && isWorldScope.value && typeof Image !== 'undefined') {
      const img = new Image()
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          bgNaturalSize.value = { w: img.naturalWidth, h: img.naturalHeight }
          if (isWorldScope.value) fitView()
        }
      }
      img.src = url
    }
    if (url && !prev && isWorldScope.value) fitView()
  },
  { immediate: true },
)

watch(scopeKey, () => {
  hoveredNodeId.value = null
  canvasMessage.value = null
  showShortcuts.value = false
  fitView()
})

onMounted(() => {
  measureSvgSize()
  fitView()
  if (typeof ResizeObserver !== 'undefined' && svgRef.value) {
    resizeObserver = new ResizeObserver(() => measureSvgSize())
    resizeObserver.observe(svgRef.value)
  }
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
  const baseW = isWorldScope.value ? mapVbWidth.value : VIEW_W
  const x = box.x * baseW
  const y = box.y * VIEW_H
  const w = box.w * baseW
  const h = box.h * VIEW_H
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 }
}

interface NodeBadge {
  kind: 'entry' | 'external' | 'locked'
  label: string
  x: number
  y: number
  width: number
  height: number
  rx: number
  textY: number
  title: string | null
  fontSize?: number
}

function layoutNodeBadges(
  rect: CanvasRect,
  node: GraphNodeView,
  condition: string | null,
  worldTag: boolean,
  unitScale = 1,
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
  if (worldTag) {
    const u = unitScale
    const height = 14 * u
    const rx = 3 * u
    const textY = 10.5 * u
    const gap = 2 * u
    const y = rect.y - 9 * u
    const width =
      defs.length === 0
        ? 0
        : Math.min(26 * u, (rect.w - 8 * u - (defs.length - 1) * gap) / defs.length)
    let right = rect.x + rect.w - 4 * u
    const badges: NodeBadge[] = []
    for (const def of defs) {
      const x = right - width
      if (width < 10 * u) break
      badges.push({ ...def, width, height, rx, textY, x, y, fontSize: 9.5 * u })
      right = x - gap
    }
    return badges
  }
  const gap = 4
  const offset = 6
  let right = rect.x + rect.w - offset
  const y = rect.y + offset
  return defs.map((def) => {
    const x = right - def.width
    right = x - gap
    return { ...def, height: 20, rx: 10, textY: 14, x, y }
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
  category: WorldTagCategory
  displayName: string
  metaLine: string | null
  secondaryLine: string | null
  titleFontSize: number
  titleY: number
  metaY: number
  secondaryY: number
  badges: NodeBadge[]
  titleX: number
  markerX: number
  markerScale: number
  anchorX: number
  anchorY: number
  showTag: boolean
  leaderD: string | null
  ariaLabel: string
  title: string
  classes: Record<string, boolean>
}

function worldZRank(
  category: WorldTagCategory,
  isSelected: boolean,
  isRoute: boolean,
  isHovered: boolean,
): number {
  if (isHovered) return 120
  if (isSelected) return 100
  if (isRoute) return 90
  switch (category) {
    case 'city':
      return 50
    case 'mountain':
      return 40
    case 'water-road':
      return 30
    case 'sect':
      return 20
    default:
      return 10
  }
}

const renderNodes = computed<RenderNode[]>(() => {
  const routeNodes = new Set(props.highlight?.highlightedNodeIds ?? [])
  const worldScope = isWorldScope.value
  const u = worldTagUnitsPerPx.value
  const bases = props.view.nodes.map((node, index) => toRect(boxFor(node.id, index)))
  const useAnchorMode = worldScope && anchorTagMode.value
  const worldPlacements: Map<string, WorldLabelPlacement> | null = useAnchorMode
    ? new Map(
        props.view.nodes.map((node, index) => {
          const base = bases[index]
          return [
            node.id,
            {
              id: node.id,
              showTag: true,
              cx: base.cx,
              cy: base.cy,
              w: worldTagScreenWidth(node.name) * u,
              h: 23 * u,
              leaderFrom: null,
              leaderTo: null,
            } satisfies WorldLabelPlacement,
          ]
        }),
      )
    : worldScope
      ? computeWorldLabelLayout(
          props.view.nodes.map((node, index) => {
            const base = bases[index]
            const isSelected =
              props.selection !== null &&
              props.selection.kind === node.kind &&
              props.selection.id === node.id
            const isRoute = routeNodes.has(node.id) || routeNodes.has(node.layoutPlaceId)
            return {
              id: node.id,
              name: node.name,
              category: worldTagCategory(node),
              anchorX: base.cx,
              anchorY: base.cy,
              forceVisible: isSelected || isRoute,
            }
          }),
          viewport.value,
          svgScreenSize.value.w,
          svgScreenSize.value.h,
          { x: 0, y: 0, w: mapVbWidth.value, h: VIEW_H },
        )
      : null

  const entries = props.view.nodes.map((node, index) => {
    const baseRect = bases[index]
    const category = worldTagCategory(node)
    const isSelected =
      props.selection !== null &&
      props.selection.kind === node.kind &&
      props.selection.id === node.id
    const isRoute = routeNodes.has(node.id) || routeNodes.has(node.layoutPlaceId)
    const isHovered = worldScope && hoveredNodeId.value === node.id
    const placement = worldPlacements?.get(node.id) ?? null
    // Hovering a collapsed anchor dot temporarily reveals its label above the dot without moving other tags.
    const hoverReveal = worldScope && isHovered && placement !== null && !placement.showTag
    const showTag = hoverReveal ? true : placement ? placement.showTag : true
    const pillW = worldTagScreenWidth(node.name) * u
    const pillH = 23 * u
    const pillCx = hoverReveal ? baseRect.cx : placement ? placement.cx : baseRect.cx
    const pillCy = hoverReveal ? baseRect.cy - 20.5 * u : placement ? placement.cy : baseRect.cy
    const rect: CanvasRect = placement
      ? {
          x: pillCx - pillW / 2,
          y: pillCy - pillH / 2,
          w: placement.showTag || hoverReveal ? pillW : placement.w,
          h: placement.showTag || hoverReveal ? pillH : placement.h,
          cx: pillCx,
          cy: pillCy,
        }
      : baseRect
    const leaderD =
      placement?.leaderFrom && placement?.leaderTo
        ? `M ${round6(placement.leaderFrom.x)} ${round6(placement.leaderFrom.y)} L ${round6(placement.leaderTo.x)} ${round6(placement.leaderTo.y)}`
        : hoverReveal
          ? `M ${round6(baseRect.cx)} ${round6(baseRect.cy)} L ${round6(pillCx)} ${round6(pillCy + pillH / 2)}`
          : null
    const compact = worldScope ? false : rect.w < 130 || rect.h < 48
    const condition = conditionFor(node)
    const defaultEntryName = node.isAggregate ? defaultEntryNameFor(node) : null
    const badges = worldScope && !showTag ? [] : layoutNodeBadges(rect, node, condition, worldScope, u)
    const ariaParts: string[] = [node.kind === 'region' ? '区域' : '地点', node.name]
    const titleParts: string[] = [...ariaParts]
    if (node.isAggregate) {
      const entryLabel = `默认入口：${defaultEntryName ?? '未设置'}`
      ariaParts.push(entryLabel)
      titleParts.push(entryLabel)
      const countLabel = `共 ${node.internalPlaceCount ?? 0} 个地点（含下级）`
      ariaParts.push(countLabel)
      titleParts.push(countLabel)
    }
    if (node.type) {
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
    if (worldScope) {
      displayName = node.name
    } else if (compact) {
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
    if (!worldScope && node.isExternal && compact) metaLine = null

    let titleFontSize: number
    let titleY: number
    let metaY: number
    let secondaryY: number
    if (worldScope) {
      titleFontSize = showTag ? 11.5 * u : 0
      const minTitleY = rect.y + titleFontSize * 0.75
      const maxTitleY = Math.max(minTitleY, rect.y + rect.h - 1)
      titleY = clamp(rect.cy + titleFontSize * 0.35, minTitleY, maxTitleY)
      metaY = titleY
      secondaryY = titleY
    } else {
      // Below 4 canvas units a box cannot contain readable text with its ascent inside;
      // omit labels (full name remains in <title>) instead of overflowing sub-pixel boxes.
      const canRenderTitle = rect.h >= 4
      const desiredTitleFontSize = Math.min(13, Math.max(6, rect.h * 0.48))
      const fittingTitleFontSize = Math.max(1, (rect.h - 1) / 0.75)
      titleFontSize = canRenderTitle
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
      titleY = clamp(rect.y + idealTitleOffset, minTitleY, maxTitleY)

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
      metaY = hasMetaRoom
        ? clamp(rect.y + metaOffset, rect.y + 1, rect.y + Math.max(1, rect.h - 2))
        : titleY
      secondaryY =
        secondaryLine !== null
          ? clamp(rect.y + rect.h - 6, rect.y + 1, rect.y + Math.max(1, rect.h - 2))
          : metaY
    }

    return {
      zRank: worldScope ? worldZRank(category, isSelected, isRoute, isHovered) : 0,
      item: {
        node,
        rect,
        isSelected,
        isRoute,
        condition,
        defaultEntryName,
        compact,
        category,
        displayName,
        metaLine,
        secondaryLine,
        titleFontSize,
        titleY,
        metaY,
        secondaryY,
        badges,
        titleX: worldScope ? rect.x + 16 * u : rect.x + 12,
        markerX: rect.x + 8.5 * u,
        markerScale: u,
        anchorX: baseRect.cx,
        anchorY: baseRect.cy,
        showTag,
        leaderD,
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
          'tag-collapsed': worldScope && !showTag,
          'is-hovered': isHovered,
        },
      },
    }
  })
  entries.sort((a, b) => a.zRank - b.zRank)
  return entries.map((entry) => entry.item)
})

interface RenderEdge {
  edge: GraphEdgeView
  pathD: string
  midX: number
  midY: number
  interactive: boolean
  ariaLabel: string | null
  classes: Record<string, boolean>
  dataRouteEdge: boolean
  dataRouteObstacle: boolean
}

function isInteractiveEdge(edge: GraphEdgeView): boolean {
  return edge.editable
}

const nodeNameById = computed(() => {
  const map = new Map<string, string>()
  for (const node of props.view.nodes) map.set(node.id, node.name)
  return map
})

const declarationIdByEdgeId = computed(() => {
  const map = new Map<string, string>()
  for (const edge of props.workspace.compiled.edges) map.set(edge.id, edge.declarationId)
  return map
})

function edgeEndpointLabel(id: string): string {
  const name = nodeNameById.value.get(id)
  return name && name !== id ? `${name}（${id}）` : id
}

function edgeSummaryParts(edge: GraphEdgeView): string[] {
  const parts = [`通道 ${edgeEndpointLabel(edge.from)} → ${edgeEndpointLabel(edge.to)}`]
  const cost = edge.kind === 'shortcut' ? `${edge.timeCost} 分·密道` : `${edge.timeCost} 分`
  parts.push(cost)
  if (edge.kind === 'shortcut') parts.push('（秘密捷径/跨区支线）')
  if (edge.condition) parts.push(`通行条件：${edge.condition}`)
  return parts
}

function edgeAriaLabel(edge: GraphEdgeView): string {
  return edgeSummaryParts(edge).join('，')
}

function shortcutPairKey(edge: GraphEdgeView): string {
  return edge.from < edge.to ? `${edge.from}\u0000${edge.to}` : `${edge.to}\u0000${edge.from}`
}

const renderEdges = computed<RenderEdge[]>(() => {
  const rectById = new Map<string, CanvasRect>()
  const worldScope = isWorldScope.value
  const worldU = worldScope ? worldTagUnitsPerPx.value : 1
  const renderedById = new Map(renderNodes.value.map((item) => [item.node.id, item]))
  props.view.nodes.forEach((node, index) => {
    const rendered = renderedById.get(node.id)
    if (worldScope && rendered) {
      // Connect to visible tag border when shown, or to the anchor dot center when collapsed.
      rectById.set(
        node.id,
        rendered.showTag
          ? rendered.rect
          : { x: rendered.anchorX, y: rendered.anchorY, w: 0, h: 0, cx: rendered.anchorX, cy: rendered.anchorY },
      )
      return
    }
    rectById.set(node.id, toRect(boxFor(node.id, index)))
  })
  const routeEdges = new Set(props.highlight?.highlightedEdgeIds ?? [])
  const obstacleEdges = new Set(props.highlight?.obstacleEdgeIds ?? [])
  const declarationIdMap = declarationIdByEdgeId.value
  const routeDeclarations = new Set<string>()
  for (const id of routeEdges) {
    const declarationId = declarationIdMap.get(id)
    if (declarationId) routeDeclarations.add(declarationId)
  }
  const obstacleDeclarations = new Set<string>()
  for (const id of obstacleEdges) {
    const declarationId = declarationIdMap.get(id)
    if (declarationId) obstacleDeclarations.add(declarationId)
  }

  const shortcutGroups = new Map<string, GraphEdgeView[]>()
  for (const edge of props.view.edges) {
    if (edge.kind !== 'shortcut') continue
    const key = shortcutPairKey(edge)
    const group = shortcutGroups.get(key)
    if (group) group.push(edge)
    else shortcutGroups.set(key, [edge])
  }
  for (const group of shortcutGroups.values()) {
    group.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  }

  const edges: RenderEdge[] = []
  for (const edge of props.view.edges) {
    const from = rectById.get(edge.from)
    const to = rectById.get(edge.to)
    if (!from || !to) continue
    const isSelected =
      props.selection !== null &&
      props.selection.kind === 'edge' &&
      (props.selection.id === edge.id || declarationIdMap.get(props.selection.id) === edge.baseId)
    const isRoute = routeEdges.has(edge.id) || routeDeclarations.has(edge.baseId)
    const isObstacle = obstacleEdges.has(edge.id) || obstacleDeclarations.has(edge.baseId)
    const interactive = isInteractiveEdge(edge)

    let offset = 0
    if (edge.kind === 'shortcut') {
      const group = shortcutGroups.get(shortcutPairKey(edge))
      if (group && group.length > 1) {
        const index = group.findIndex((item) => item.id === edge.id)
        offset = (index - (group.length - 1) / 2) * 22
        // Keep the perpendicular offset consistent for the unordered card pair even
        // when parallel shortcut edges are declared in opposite directions.
        if (edge.from > edge.to) offset = -offset
        offset *= worldU
      }
    }

    const p1 = borderAnchor(from, to.cx, to.cy)
    const p2 = borderAnchor(to, from.cx, from.cy)
    let pathD: string
    let midX: number
    let midY: number
    if (offset !== 0) {
      const mx = (p1.x + p2.x) / 2
      const my = (p1.y + p2.y) / 2
      const dx = p2.x - p1.x
      const dy = p2.y - p1.y
      const len = Math.hypot(dx, dy)
      const nx = len > 0 ? -dy / len : 0
      const ny = len > 0 ? dx / len : 0
      const cx = mx + nx * offset
      const cy = my + ny * offset
      pathD = `M ${round6(p1.x)} ${round6(p1.y)} Q ${round6(cx)} ${round6(cy)} ${round6(p2.x)} ${round6(p2.y)}`
      midX = 0.25 * p1.x + 0.5 * cx + 0.25 * p2.x
      midY = 0.25 * p1.y + 0.5 * cy + 0.25 * p2.y
    } else {
      pathD = `M ${round6(p1.x)} ${round6(p1.y)} L ${round6(p2.x)} ${round6(p2.y)}`
      midX = (p1.x + p2.x) / 2
      midY = (p1.y + p2.y) / 2
    }

    edges.push({
      edge,
      pathD,
      midX,
      midY,
      interactive,
      ariaLabel: interactive ? edgeAriaLabel(edge) : null,
      classes: {
        'edge-group': true,
        'edge-real': edge.kind === 'real',
        'shortcut-edge': edge.kind === 'shortcut',
        'is-selected': isSelected,
        'route-edge': isRoute,
        'route-obstacle': isObstacle,
      },
      dataRouteEdge: isRoute,
      dataRouteObstacle: isObstacle,
    })
  }
  // Draw highlighted route / selected edges last so plain trunk lines never paint over them.
  const drawWeight = (e: RenderEdge): number =>
    (e.classes['route-edge'] ? 2 : 0) +
    (e.classes['is-selected'] ? 4 : 0) +
    (e.classes['route-obstacle'] ? 1 : 0)
  edges.sort((a, b) => drawWeight(a) - drawWeight(b))
  return edges
})

const visibleEdges = computed<RenderEdge[]>(() =>
  renderEdges.value.filter((item) => {
    if (item.edge.kind !== 'shortcut') return true
    return (
      showShortcuts.value ||
      Boolean(
        item.classes['is-selected'] ||
          item.classes['route-edge'] ||
          item.classes['route-obstacle'],
      )
    )
  }),
)

function edgeLabelText(edge: GraphEdgeView): string {
  return edge.kind === 'shortcut' ? `${edge.timeCost} 分·密道` : `${edge.timeCost} 分`
}

function edgeLabelWidth(edge: GraphEdgeView): number {
  return edge.kind === 'shortcut' ? 68 : 56
}

function edgeTitle(edge: GraphEdgeView): string {
  return edgeSummaryParts(edge).join('，')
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
    canvasMessage.value = '该连线不可直接编辑，进入区域查看真实通道。'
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
  layoutPlace: string
  startX: number
  startY: number
  box: CanvasBox
  moved: boolean
}

let dragState: DragState | null = null

function onNodePointerDown(node: GraphNodeView, event: PointerEvent): void {
  if (!props.canDrag) return
  const draggable = isWorldScope.value || (node.kind === 'place' && !node.isAggregate)
  if (!draggable) return
  if (typeof event.button === 'number' && event.button !== 0) return
  const box = effectivePositions.value[node.id]
  if (!box) return
  dragState = {
    place: node.id,
    layoutPlace: node.layoutPlaceId,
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
  const delta = clientDeltaToNormalized(
    clientDx,
    clientDy,
    rect,
    viewport.value,
    isWorldScope.value ? mapVbWidth.value : VIEW_W,
    VIEW_H,
  )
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
      place: state.layoutPlace,
      x: round6(box.x),
      y: round6(box.y),
      w: round6(box.w),
      h: round6(box.h),
    })
  }
}

function onNodePointerEnter(node: GraphNodeView): void {
  if (isWorldScope.value) hoveredNodeId.value = node.id
}

function onNodePointerLeave(node: GraphNodeView): void {
  if (hoveredNodeId.value === node.id) hoveredNodeId.value = null
}

function onAutoArrangeClick(): void {
  emit('auto-arrange')
  nextTick(() => {
    if (!isWorldScope.value) fitView()
  })
}

watch(
  () => props.subgraphMode,
  () => {
    if (!isWorldScope.value) {
      nextTick(() => {
        if (!isWorldScope.value) fitView()
      })
    }
  },
)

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
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('[data-node-id], [data-edge-id]')) return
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
  resizeObserver?.disconnect()
  resizeObserver = null
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerUp)
  window.removeEventListener('pointermove', onWindowPanMove)
  window.removeEventListener('pointerup', onWindowPanEnd)
  window.removeEventListener('pointercancel', onWindowPanEnd)
})
</script>

<template>
  <div class="map-canvas-shell" :class="{ 'has-world-bg': showWorldBackground }">
    <svg
      ref="svgRef"
      class="map-canvas"
      :class="{ 'is-panning': panning }"
      :viewBox="viewBoxAttr"
      preserveAspectRatio="xMidYMid meet"
      role="group"
      :aria-label="`地图画布：${workspace.displayLabel}`"
      @pointerdown="onBackgroundPointerDown"
      @pointermove="onSvgPointerMove"
      @pointerup="onSvgPointerUp"
      @pointercancel="onSvgPointerUp"
      @wheel.prevent="onWheel"
    >
      <image
        v-if="showWorldBackground"
        class="world-map-bg"
        x="0"
        y="0"
        :width="mapVbWidth"
        :height="VIEW_H"
        preserveAspectRatio="none"
        :href="backgroundUrl ?? undefined"
        aria-hidden="true"
      />
      <desc>
        地图画布：实线框为地点，虚线框为区域聚合卡或外部地点，蓝色描边表示选中，紫色表示试算路线；朱砂虚线为密道捷径。
      </desc>
      <text v-if="renderNodes.length === 0" x="500" y="310" text-anchor="middle" class="canvas-empty-text">
        这个模组还没有地图数据
      </text>

      <g class="edge-casing-layer" aria-hidden="true">
        <path
          v-for="edge in visibleEdges"
          :key="`casing-${edge.edge.id}`"
          class="edge-casing"
          :class="{ 'route-casing': edge.classes['route-edge'] || edge.classes['is-selected'] }"
          :d="edge.pathD"
        />
      </g>

      <g
        v-for="edge in visibleEdges"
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
        <path
          class="edge-line"
          :d="edge.pathD"
          @click.stop="onEdgeClick(edge.edge)"
        />
        <path
          class="edge-hit"
          :d="edge.pathD"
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
          v-if="edge.edge.condition"
          class="edge-condition"
          :transform="`translate(${edge.midX} ${edge.midY + 18})`"
        >
          <title>{{ `通行条件：${edge.edge.condition}` }}</title>
          <rect x="-17" y="-8" width="34" height="16" rx="4" />
          <text text-anchor="middle" y="3">条件</text>
        </g>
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
        @pointerenter="onNodePointerEnter(item.node)"
        @pointerleave="onNodePointerLeave(item.node)"
      >
        <title>{{ item.title }}</title>
        <rect
          v-if="isWorldScope && item.showTag"
          class="node-box world-tag-box"
          :x="item.rect.x"
          :y="item.rect.y"
          :width="item.rect.w"
          :height="item.rect.h"
          :rx="5 * item.markerScale"
          :stroke-dasharray="
            item.node.kind === 'region'
              ? `${4 * item.markerScale} ${2 * item.markerScale}`
              : undefined
          "
          @click.stop="onNodeClick(item.node)"
          @dblclick.stop="onNodeDoubleClick(item.node)"
        />
        <rect
          v-if="!isWorldScope"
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
          v-if="item.isSelected && item.isRoute && (!isWorldScope || item.showTag)"
          class="node-route-marker"
          :x="item.rect.x"
          :y="item.rect.y + 8"
          width="4"
          :height="Math.max(8, item.rect.h - 16)"
          rx="2"
        />
        <template v-if="isWorldScope">
          <path v-if="item.leaderD" class="world-tag-leader" :d="item.leaderD" />
          <g
            class="world-anchor-marker"
            :data-category="item.category"
            :transform="`translate(${item.anchorX} ${item.anchorY}) scale(${item.markerScale})`"
          >
            <circle class="world-anchor-hit" r="10" />
            <circle class="world-anchor-halo" r="6.4" />
            <rect
              v-if="item.category === 'city'"
              x="-4.5"
              y="-4.5"
              width="9"
              height="9"
              rx="1.2"
              fill="#b54534"
            />
            <polygon
              v-else-if="item.category === 'mountain'"
              points="0,-5.8 5.6,4.6 -5.6,4.6"
              fill="#3d5a5b"
            />
            <polygon
              v-else-if="item.category === 'water-road'"
              points="0,-6 5,0 0,6 -5,0"
              fill="#4d7a6e"
            />
            <circle v-else-if="item.category === 'sect'" r="4.8" fill="#2f4858" />
            <rect v-else x="-4" y="-4" width="8" height="8" fill="#8a6b45" />
          </g>
          <template v-if="item.showTag">
            <g
              class="world-tag-marker"
              :data-category="item.category"
              :transform="`translate(${item.markerX} ${item.rect.cy}) scale(${item.markerScale * 0.8})`"
            >
              <rect
                v-if="item.category === 'city'"
                x="-4"
                y="-4"
                width="8"
                height="8"
                rx="1"
                fill="#b54534"
              />
              <polygon
                v-else-if="item.category === 'mountain'"
                points="0,-5 5,4 -5,4"
                fill="#3d5a5b"
              />
              <polygon
                v-else-if="item.category === 'water-road'"
                points="0,-5.5 4.5,0 0,5.5 -4.5,0"
                fill="#4d7a6e"
              />
              <circle v-else-if="item.category === 'sect'" r="4.5" fill="#2f4858" />
              <rect v-else x="-3.5" y="-3.5" width="7" height="7" fill="#8a6b45" />
            </g>
            <text
              v-if="item.titleFontSize > 0"
              class="node-name node-title world-tag-title"
              :x="item.titleX"
              :y="item.titleY"
              :font-size="item.titleFontSize"
              :style="{ fontSize: `${item.titleFontSize}px` }"
            >
              {{ item.displayName }}
            </text>
          </template>
          <g
            v-for="badge in item.badges"
            :key="badge.kind"
            class="node-badge world-tag-badge"
            :class="`node-badge-${badge.kind}`"
            :data-badge="badge.kind"
            :transform="`translate(${badge.x} ${badge.y})`"
            :aria-label="badge.label"
          >
            <title v-if="badge.title">{{ badge.title }}</title>
            <rect :width="badge.width" :height="badge.height" :rx="badge.rx" />
            <text
              :x="badge.width / 2"
              :y="badge.textY"
              :font-size="badge.fontSize ?? undefined"
              text-anchor="middle"
            >
              {{ badge.label }}
            </text>
          </g>
        </template>
        <template v-else>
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
            <rect :width="badge.width" :height="badge.height" :rx="badge.rx" />
            <text
              :x="badge.width / 2"
              :y="badge.textY"
              :font-size="badge.fontSize ?? undefined"
              text-anchor="middle"
            >
              {{ badge.label }}
            </text>
          </g>
        </template>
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
      <template v-if="isWorldScope">
        <button
          type="button"
          class="canvas-button"
          :class="{ 'is-active': showBackground }"
          aria-label="古风底图"
          title="古风底图"
          :aria-pressed="showBackground"
          :disabled="!backgroundUrl"
          @click="showBackground = !showBackground"
        >
          古风底图
        </button>
        <button
          type="button"
          class="canvas-button"
          :class="{ 'is-active': showShortcuts }"
          aria-label="密道捷径"
          title="显示或隐藏跨区秘密捷径"
          :aria-pressed="showShortcuts"
          @click="showShortcuts = !showShortcuts"
        >
          密道捷径
        </button>
        <button
          type="button"
          role="switch"
          class="canvas-button tag-mode-switch"
          :class="{ 'is-active': anchorTagMode }"
          :aria-checked="anchorTagMode ? 'true' : 'false'"
          aria-label="标签原位模式开关"
          :title="
            anchorTagMode
              ? '当前：标签原位（所有小签钉在真实地理锚点上，鼠标悬停可置顶查看被遮住的标签）。点击切换为标签避让。'
              : '当前：标签避让（自动防叠字与引线排布，便于观察）。点击切换为标签原位（所有小签固定在真实锚点，便于对照相对位置）。'
          "
          @click="anchorTagMode = !anchorTagMode"
        >
          <span class="tag-switch-track" aria-hidden="true">
            <span class="tag-switch-thumb" />
          </span>
          <span>{{ anchorTagMode ? '标签原位' : '标签避让' }}</span>
        </button>
      </template>
      <template v-else>
        <button
          type="button"
          role="switch"
          class="canvas-button tag-mode-switch"
          :class="{ 'is-active': subgraphMode === 'radial' }"
          :aria-checked="subgraphMode === 'radial' ? 'true' : 'false'"
          aria-label="年轮放射布局开关"
          :title="
            subgraphMode === 'radial'
              ? '当前：年轮放射（默认入口居中，子地点按层一圈圈向外展开）。点击切换为网络力导向（保留已保存与手动拖动的位置）。'
              : '当前：网络力导向（按连接拓扑聚簇自然生长）。点击切换为年轮放射（保留已保存与手动拖动的位置；点「自动重排」可全量按新模式重排）。'
          "
          @click="emit('change-subgraph-mode', props.subgraphMode === 'radial' ? 'network' : 'radial')"
        >
          <span class="tag-switch-track" aria-hidden="true">
            <span class="tag-switch-thumb" />
          </span>
          <span>{{ subgraphMode === 'radial' ? '年轮放射' : '网络力导向' }}</span>
        </button>
        <button
          type="button"
          class="canvas-button"
          aria-label="自动重排"
          :disabled="!canAutoArrange"
          title="按当前模式重排当前子图全部节点（含已保存位置）。可点「撤销」恢复，预览保存后写入布局文件。"
          @click="onAutoArrangeClick"
        >
          自动重排
        </button>
      </template>
    </div>

    <details v-if="isWorldScope" class="world-legend" open>
      <summary>图例</summary>
      <ul class="world-legend-list">
        <li>
          <svg class="world-legend-swatch" viewBox="-6 -6 12 12" width="12" height="12" aria-hidden="true">
            <rect x="-4" y="-4" width="8" height="8" rx="1" fill="#b54534" />
          </svg>
          城池
        </li>
        <li>
          <svg class="world-legend-swatch" viewBox="-6 -6 12 12" width="12" height="12" aria-hidden="true">
            <polygon points="0,-5 5,4 -5,4" fill="#3d5a5b" />
          </svg>
          山岳
        </li>
        <li>
          <svg class="world-legend-swatch" viewBox="-6 -6 12 12" width="12" height="12" aria-hidden="true">
            <circle r="4.5" fill="#2f4858" />
          </svg>
          门派势力
        </li>
        <li>
          <svg class="world-legend-swatch" viewBox="-6 -6 12 12" width="12" height="12" aria-hidden="true">
            <polygon points="0,-5.5 4.5,0 0,5.5 -4.5,0" fill="#4d7a6e" />
          </svg>
          湖泽道路
        </li>
        <li>
          <svg class="world-legend-swatch" viewBox="-6 -6 12 12" width="12" height="12" aria-hidden="true">
            <rect x="-3.5" y="-3.5" width="7" height="7" fill="#8a6b45" />
          </svg>
          庄园地界
        </li>
      </ul>
      <p class="world-legend-note">虚线框＝区域可下钻；朱砂虚线＝密道捷径</p>
    </details>

    <div v-if="canvasMessage" class="canvas-toast" role="status">{{ canvasMessage }}</div>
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

.map-canvas-shell.has-world-bg {
  background-color: #efe6d2;
  background-image: none;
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
  fill: none;
  pointer-events: stroke;
  vector-effect: non-scaling-stroke;
}

.edge-casing {
  fill: none;
  stroke: rgba(250, 244, 228, 0.85);
  stroke-width: 5.5;
  vector-effect: non-scaling-stroke;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.edge-casing.route-casing {
  stroke: rgba(244, 240, 255, 0.94);
  stroke-width: 7;
}

.edge-line {
  fill: none;
  stroke: #382d23;
  stroke-width: 2.2;
  vector-effect: non-scaling-stroke;
  opacity: 0.95;
  transition:
    stroke var(--dur-fast) var(--ease-standard),
    stroke-width var(--dur-fast) var(--ease-standard);
}

.edge-real .edge-line {
  stroke: #382d23;
  stroke-width: 2.2;
  opacity: 0.95;
}

.shortcut-edge .edge-line {
  stroke: #a84836;
  stroke-width: 2;
  stroke-dasharray: 6 4;
  opacity: 0.98;
}

.edge-group:hover .edge-line {
  stroke: #241c14;
  stroke-width: 3;
  opacity: 1;
}

/* Route highlight is painted before selection so the active blue selection outline always wins. */
.edge-group.route-edge .edge-line {
  stroke: var(--color-route);
  stroke-width: 3.2;
  stroke-dasharray: none;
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
  stroke-width: 3.2;
  stroke-dasharray: none;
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

.node-group .node-box.world-tag-box {
  fill: rgba(250, 246, 235, 0.93);
  stroke: #6b5d4f;
  stroke-width: 1;
}

.node-group:hover .node-box.world-tag-box {
  stroke: var(--color-edge-strong);
}

.node-group.route-node .node-box.world-tag-box {
  fill: var(--color-route-bg);
  stroke: var(--color-route);
  stroke-width: 2.5;
}

.node-group.is-selected .node-box.world-tag-box,
.node-group.is-selected.route-node .node-box.world-tag-box {
  fill: var(--color-primary-soft);
  stroke: var(--color-primary);
  stroke-width: 2.5;
}

.node-group.is-dragging .node-box.world-tag-box {
  stroke: var(--color-primary);
}

.node-group:focus-visible .node-box.world-tag-box {
  stroke: var(--color-primary);
}

.world-map-bg {
  pointer-events: none;
}

.world-tag-leader {
  fill: none;
  stroke: rgba(74, 58, 42, 0.5);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
  pointer-events: none;
}

.world-anchor-hit {
  fill: transparent;
  stroke: none;
  pointer-events: all;
  cursor: pointer;
}

.world-anchor-halo {
  fill: #fbf5e8;
  stroke: rgba(58, 45, 32, 0.45);
  stroke-width: 0.8;
  vector-effect: non-scaling-stroke;
}

.node-group:hover .world-anchor-halo {
  fill: var(--color-primary-soft);
  stroke: var(--color-primary);
}

.world-anchor-marker > rect:not(.world-anchor-halo),
.world-anchor-marker > polygon,
.world-anchor-marker > circle:not(.world-anchor-halo):not(.world-anchor-hit) {
  stroke: rgba(43, 35, 27, 0.35);
  stroke-width: 0.6;
  vector-effect: non-scaling-stroke;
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

.node-group .world-tag-title {
  fill: #2b2520;
  font-family: var(--font-sans);
  font-weight: 600;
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

.node-badge.world-tag-badge text {
  font-size: 9.5px;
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

.canvas-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.tag-mode-switch {
  gap: 5px;
}

.tag-switch-track {
  position: relative;
  display: inline-block;
  width: 22px;
  height: 12px;
  border-radius: 999px;
  background: var(--color-border-strong, #c4b9a8);
  transition: background var(--dur-fast) var(--ease-standard);
}

.tag-switch-thumb {
  position: absolute;
  top: 1.5px;
  left: 1.5px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  transition: transform var(--dur-fast) var(--ease-standard);
}

.tag-mode-switch[aria-checked='true'] .tag-switch-track {
  background: var(--color-primary);
}

.tag-mode-switch[aria-checked='true'] .tag-switch-thumb {
  transform: translateX(10px);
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

.world-legend {
  position: absolute;
  left: 12px;
  bottom: 12px;
  z-index: 5;
  padding: 4px 10px;
  border: 1px solid #d8ccb8;
  border-radius: 6px;
  background: rgba(250, 246, 235, 0.92);
  color: var(--color-text-secondary);
  font-size: 11px;
}

.world-legend summary {
  cursor: pointer;
  font-weight: 600;
}

.world-legend-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 4px 0;
  padding: 0;
  list-style: none;
}

.world-legend-list li {
  display: flex;
  align-items: center;
  gap: 6px;
}

.world-legend-swatch {
  flex: none;
  overflow: visible;
}

.world-legend-note {
  margin: 2px 0 0;
  color: var(--color-text-muted);
  font-size: 10px;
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
