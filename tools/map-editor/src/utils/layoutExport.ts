import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'
import type { LayoutLinkDef, LayoutNodeDef, LayoutTomlFile } from '../types/layout'

const ZOOM_LEVELS = 3
const toProp = (px: number, max: number): number => (max > 0 ? px / max : 0)
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export function collectLayoutNodes(
  nodes: MapNode[],
  parentId: string | null,
  positions: Record<string, { x: number; y: number }> = {},
): MapNode[] {
  return nodes
    .filter((node) => node.parent === parentId && node.kind === 'place')
    .map((node) => ({ ...node, position: positions[node.id] ?? node.position }))
}

export async function exportLayoutToml(
  nodes: MapNode[],
  edges: MapEdge[],
  bgWidth: number,
  bgHeight: number,
  background?: string,
): Promise<string> {
  const { default: stringify } = await import('@iarna/toml/stringify.js')
  const sortedNodes = [...nodes].sort((a, b) => compareText(a.id, b.id))
  const idSet = new Set(sortedNodes.map((node) => node.id))
  const layoutNodes: LayoutNodeDef[] = sortedNodes.map((node) => ({
    place: node.id,
    x: toProp(node.position.x, bgWidth),
    y: toProp(node.position.y, bgHeight),
    w: 0.08,
    h: 0.06,
    ...(node.zoom ? { zoom: [node.zoom[0], node.zoom[1]] as [number, number] } : {}),
  }))
  const layoutLinks: LayoutLinkDef[] = []
  for (const edge of [...edges].sort((a, b) => compareText(a.id, b.id))) {
    if (!idSet.has(edge.from) || !idSet.has(edge.to)) continue
    if (!edge.points || edge.points.length < 2) continue
    const reversePoints = edge.direction === 'reverse'
    const points = (reversePoints ? [...edge.points].reverse() : edge.points).map((point) => ({ x: point.x, y: point.y }))
    const edgeId = edge.direction === 'bidirectional' ? `${edge.id}:forward` : edge.id
    layoutLinks.push({
      edge: edgeId,
      points,
      ...(edge.zoom ? { zoom: [edge.zoom[0], edge.zoom[1]] as [number, number] } : {}),
    })
  }
  const layout: LayoutTomlFile = {
    ...(background ? { background } : {}),
    zoom_levels: ZOOM_LEVELS,
    nodes: layoutNodes,
    ...(layoutLinks.length > 0 ? { links: layoutLinks } : {}),
  }
  return stringify({ layout } as any)
}
