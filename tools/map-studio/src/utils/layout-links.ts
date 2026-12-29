import type { LayoutLinkPatch, LayoutNodePatch, LayoutPatch } from '../../shared/contracts'
import type { LayoutBox } from './graph-layout'

/**
 * Merges a layout patch (`next`) into an earlier layout patch (`base`) following the server's
 * applyUpdateLayout order: remove first, then field-wise upsert, for both nodes and links.
 * Used so link/node snapshot sync merges into an already queued update_layout without
 * adding extra queue entries that would shift the user's undo target.
 */
export function mergeLayoutPatches(base: LayoutPatch, next: LayoutPatch): LayoutPatch {
  const merged: LayoutPatch = { ...base, ...next }

  // Nodes: apply base.remove, then base.nodes, then next.remove, then next.nodes
  const removePlaces = new Set<string>([...(base.removeNodePlaces ?? []), ...(next.removeNodePlaces ?? [])])
  for (const np of next.nodes ?? []) removePlaces.delete(np.place)
  const nodeMap = new Map<string, LayoutNodePatch>()
  for (const np of base.nodes ?? []) {
    if (!removePlaces.has(np.place)) nodeMap.set(np.place, { ...np })
  }
  for (const place of removePlaces) nodeMap.delete(place)
  for (const np of next.nodes ?? []) {
    const cur = nodeMap.get(np.place)
    nodeMap.set(np.place, cur ? { ...cur, ...np } : { ...np })
  }
  const nodes = [...nodeMap.values()].sort((a, b) => (a.place < b.place ? -1 : a.place > b.place ? 1 : 0))
  if (base.nodes !== undefined || next.nodes !== undefined || nodes.length > 0) merged.nodes = nodes
  if (removePlaces.size > 0) merged.removeNodePlaces = [...removePlaces].sort()
  else delete merged.removeNodePlaces

  // Links: apply base.remove, then base.links, then next.remove, then next.links
  const removeEdges = new Set<string>([...(base.removeLinkEdges ?? []), ...(next.removeLinkEdges ?? [])])
  for (const lp of next.links ?? []) removeEdges.delete(lp.edge)
  const linkMap = new Map<string, LayoutLinkPatch>()
  for (const lp of base.links ?? []) {
    if (!removeEdges.has(lp.edge)) linkMap.set(lp.edge, { ...lp })
  }
  for (const edge of removeEdges) linkMap.delete(edge)
  for (const lp of next.links ?? []) {
    const cur = linkMap.get(lp.edge)
    linkMap.set(lp.edge, cur ? { ...cur, ...lp } : { ...lp })
  }
  const links = [...linkMap.values()].sort(compareByEdge)
  if (base.links !== undefined || next.links !== undefined || links.length > 0) merged.links = links
  if (removeEdges.size > 0) merged.removeLinkEdges = [...removeEdges].sort()
  else delete merged.removeLinkEdges

  return merged
}

export interface ScopeLayoutLinkItem {
  edge: string
  fromPlace: string
  toPlace: string
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function borderAnchor(
  rect: LayoutBox,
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

function normalizePoint(point: { x: number; y: number }): { x: number; y: number } {
  return {
    x: clamp01(round6(point.x)),
    y: clamp01(round6(point.y)),
  }
}

function compareByEdge(left: LayoutLinkPatch, right: LayoutLinkPatch): number {
  return left.edge < right.edge ? -1 : left.edge > right.edge ? 1 : 0
}

export function computeScopeLayoutLinks(
  items: readonly ScopeLayoutLinkItem[],
  boxesByPlace: ReadonlyMap<string, LayoutBox>,
): LayoutLinkPatch[] {
  const links: LayoutLinkPatch[] = []
  for (const item of items) {
    const from = boxesByPlace.get(item.fromPlace)
    const to = boxesByPlace.get(item.toPlace)
    if (!from || !to) continue
    const fromCenter = { x: from.x + from.w / 2, y: from.y + from.h / 2 }
    const toCenter = { x: to.x + to.w / 2, y: to.y + to.h / 2 }
    const start = borderAnchor(from, toCenter.x, toCenter.y)
    const end = borderAnchor(to, fromCenter.x, fromCenter.y)
    links.push({
      edge: item.edge,
      points: [normalizePoint(start), normalizePoint(end)],
    })
  }
  links.sort(compareByEdge)
  return links
}

export function normalizeLayoutLinksJson(links: readonly LayoutLinkPatch[] | undefined): string {
  const sorted = [...(links ?? [])].sort(compareByEdge)
  return JSON.stringify(
    sorted.map((link) => ({
      edge: link.edge,
      points: (link.points ?? []).map((point) => ({ x: point.x, y: point.y })),
      ...(link.zoom !== undefined ? { zoom: link.zoom } : {}),
    })),
  )
}
