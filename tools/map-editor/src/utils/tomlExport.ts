import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export interface ExportResult {
  files: Record<string, string>
  placeCount: number
  regionCount: number
  edgeCount: number
}

export async function exportToToml(nodes: MapNode[], edges: MapEdge[]): Promise<ExportResult> {
  const { default: stringify } = await import('@iarna/toml/stringify.js')
  const sortedNodes = [...nodes].sort((a, b) => compareText(a.id, b.id))
  const places = sortedNodes.filter((node) => node.kind === 'place').map((node) => ({
    id: node.id,
    name: node.name,
    type: node.type,
    ...(node.parent ? { parent: node.parent } : {}),
    tags: [...node.tags],
    ...(node.accessCondition?.trim() ? { access_condition: node.accessCondition } : {}),
  }))
  const regions = sortedNodes.filter((node) => node.kind === 'region').map((node) => ({
    id: node.id,
    name: node.name,
    ...(node.type.trim() ? { type: node.type } : {}),
    ...(node.parent ? { parent: node.parent } : {}),
    tags: [...node.tags],
    ...(node.defaultEntry?.trim() ? { default_entry: node.defaultEntry } : {}),
  }))
  const edgeEntries = [...edges].sort((a, b) => compareText(a.id, b.id)).map((edge) => {
    const reverse = edge.direction === 'reverse'
    return {
      id: edge.id,
      from: reverse ? edge.to : edge.from,
      to: reverse ? edge.from : edge.to,
      time_cost: edge.timeCost,
      ...(edge.direction === 'bidirectional' ? { bidirectional: true } : {}),
      ...(edge.condition?.trim() ? { condition: edge.condition } : {}),
      ...(edge.blockedMessage?.trim() ? { blocked_message: edge.blockedMessage } : {}),
    }
  })
  const files: Record<string, string> = {}
  if (places.length > 0) files['maps/places/exported.toml'] = stringify({ places } as any)
  if (regions.length > 0) files['maps/regions/exported.toml'] = stringify({ regions } as any)
  if (edgeEntries.length > 0) files['maps/edges/exported.toml'] = stringify({ edges: edgeEntries } as any)
  return { files, placeCount: places.length, regionCount: regions.length, edgeCount: edgeEntries.length }
}
