// 地图 UI 的纯展示辅助函数：布局节点/连线经目录净化，文本出口经路线规划分类。
// 只消费 map 公共 API 的形状，不访问引擎状态；条件表达式绝不进入呈现结果。
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const roundCoord = (value: number): number => Math.round(value * 1000) / 1000

export interface MapPlaceSummary {
  id: string
  name: string
  type: string
  tags: readonly string[]
}

export interface MapLayoutNodeLike {
  place: string
  name?: string
  x: number
  y: number
  w: number
  h: number
  zoom?: readonly [number, number]
}

export interface MapLayoutLinkLike {
  edgeId: string
  from: string
  to: string
  points: readonly { x: number; y: number }[]
  zoom?: readonly [number, number]
}

export interface MapLayoutLike {
  id: string
  background?: string
  zoomLevels: number
  nodes: readonly MapLayoutNodeLike[]
  links: readonly MapLayoutLinkLike[]
}

export interface PresentedLayoutNode {
  place: string
  name: string
  type: string
  tags: string[]
  x: number
  y: number
  w: number
  h: number
  zoom: [number, number]
}

export interface PresentedLayoutLink {
  edgeId: string
  from: string
  to: string
  points: { x: number; y: number }[]
  zoom: [number, number]
}

export interface PresentedLayout {
  id: string
  background?: string
  zoomLevels: number
  nodes: PresentedLayoutNode[]
  links: PresentedLayoutLink[]
}

export interface MapExitEdgeLike {
  id: string
  from?: string
  to: string
  timeCost: number
  blockedMessage?: string
}

export interface MapRoutePlanLike {
  ok: boolean
  destination?: string
  legs?: readonly { edgeId: string; from?: string; to?: string; timeCost: number }[]
  totalMinutes?: number
  reason?: 'invalid_origin' | 'invalid_target' | 'no_route'
  obstacles?: readonly { edgeId: string; destination: string; condition?: string; message?: string }[]
}

export interface TextMapExit {
  edgeId: string
  targetId: string
  targetName: string
  targetType: string
  status: 'open' | 'blocked' | 'detour'
  timeCost: number
  blockedReason?: string
  detourMinutes?: number
  clickable: boolean
}

export interface TextMapView {
  placeId: string
  placeName: string
  exits: TextMapExit[]
}

function normalizeZoom(zoom: readonly [number, number] | undefined, zoomLevels: number): [number, number] {
  if (!zoom) return [1, zoomLevels]
  return [zoom[0], zoom[1]]
}

export function presentLayout(
  layout: MapLayoutLike,
  lookupPlace: (id: string) => MapPlaceSummary | null,
): PresentedLayout | null {
  const zoomLevels = Number.isInteger(layout.zoomLevels) && layout.zoomLevels >= 1 ? layout.zoomLevels : 1
  const nodes: PresentedLayoutNode[] = []
  const resolved = new Map<string, MapPlaceSummary | null>()
  const resolvePlace = (id: string): MapPlaceSummary | null => {
    if (resolved.has(id)) return resolved.get(id) ?? null
    const place = lookupPlace(id)
    resolved.set(id, place)
    return place
  }
  for (const node of layout.nodes ?? []) {
    const place = resolvePlace(node.place)
    if (!place) continue
    nodes.push({
      place: node.place,
      name: place.name,
      type: place.type,
      tags: [...place.tags],
      x: node.x,
      y: node.y,
      w: node.w,
      h: node.h,
      zoom: normalizeZoom(node.zoom, zoomLevels),
    })
  }
  if (nodes.length === 0) return null
  const nodeIds = new Set(nodes.map((node) => node.place))
  const links: PresentedLayoutLink[] = []
  for (const link of layout.links ?? []) {
    // 不变量：呈现后的连线两端必须都存在于已解析节点集，不引用被过滤/未布置的节点
    if (!nodeIds.has(link.from) || !nodeIds.has(link.to)) continue
    if (!Array.isArray(link.points) || link.points.length < 2) continue
    links.push({
      edgeId: link.edgeId,
      from: link.from,
      to: link.to,
      points: link.points.map((point) => ({ x: point.x, y: point.y })),
      zoom: normalizeZoom(link.zoom, zoomLevels),
    })
  }
  return {
    id: layout.id,
    ...(layout.background ? { background: layout.background } : {}),
    zoomLevels,
    nodes,
    links,
  }
}

export function buildTextMapView(input: {
  from: { id: string; name: string }
  edges: readonly MapExitEdgeLike[]
  places: Readonly<Record<string, MapPlaceSummary | null | undefined>>
  plans: Readonly<Record<string, MapRoutePlanLike | null | undefined>>
}): TextMapView {
  const sorted = [...input.edges].sort(
    (a, b) => a.timeCost - b.timeCost || compareText(a.to, b.to) || compareText(a.id, b.id),
  )
  const exits: TextMapExit[] = []
  for (const edge of sorted) {
    const place = input.places[edge.to]
    if (!place) continue
    const plan = input.plans[edge.to]
    if (plan?.ok) {
      const legs = plan.legs ?? []
      if (legs.length === 1 && legs[0].edgeId === edge.id) {
        exits.push({
          edgeId: edge.id,
          targetId: edge.to,
          targetName: place.name,
          targetType: place.type,
          status: 'open',
          timeCost: legs[0].timeCost,
          clickable: true,
        })
      } else {
        exits.push({
          edgeId: edge.id,
          targetId: edge.to,
          targetName: place.name,
          targetType: place.type,
          status: 'detour',
          timeCost: edge.timeCost,
          detourMinutes: plan.totalMinutes ?? edge.timeCost,
          clickable: false,
        })
      }
      continue
    }
    let blockedReason = '暂不可通行'
    if (plan && !plan.ok && plan.reason === 'no_route') {
      const obstacles = plan.obstacles ?? []
      const hit = obstacles.find((item) => item.edgeId === edge.id)
        ?? obstacles.find((item) => item.destination === edge.to)
      const message = hit?.message?.trim() || edge.blockedMessage?.trim()
      if (message) blockedReason = message
    }
    exits.push({
      edgeId: edge.id,
      targetId: edge.to,
      targetName: place.name,
      targetType: place.type,
      status: 'blocked',
      timeCost: edge.timeCost,
      blockedReason,
      clickable: false,
    })
  }
  return { placeId: input.from.id, placeName: input.from.name, exits }
}

export function toPolylinePoints(points: readonly { x: number; y: number }[]): string {
  return points.map((point) => `${roundCoord(point.x * 100)},${roundCoord(point.y * 100)}`).join(' ')
}
