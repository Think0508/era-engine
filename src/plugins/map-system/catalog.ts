// 唯一只读地点目录（owner: map-system）。
// 构造后不再变更；parent 只表达包含关系，不产生可通行边。
import type { MapNodeDef, PlaceDef, RegionDef } from './model'

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export class MapCatalog {
  readonly placeMap: ReadonlyMap<string, PlaceDef>
  readonly nodeMap: ReadonlyMap<string, MapNodeDef>
  readonly #places: Map<string, PlaceDef>
  readonly #regions: Map<string, RegionDef>
  readonly #nodes: Map<string, MapNodeDef>

  constructor(nodes: Iterable<MapNodeDef>) {
    this.#places = new Map()
    this.#regions = new Map()
    this.#nodes = new Map()
    for (const node of nodes) {
      this.#nodes.set(node.id, node)
      if (node.kind === 'place') this.#places.set(node.id, node)
      else this.#regions.set(node.id, node)
    }
    this.placeMap = this.#places
    this.nodeMap = this.#nodes
  }

  getPlace(id: string): PlaceDef | null {
    return this.#places.get(id) ?? null
  }

  getRegion(id: string): RegionDef | null {
    return this.#regions.get(id) ?? null
  }

  getNode(id: string): MapNodeDef | null {
    return this.#nodes.get(id) ?? null
  }

  /** 目标为 place 时直接解析；为 region 时仅当 default_entry 是归属该区域的 place 才解析。 */
  resolvePlace(targetId: string): PlaceDef | null {
    const place = this.#places.get(targetId)
    if (place) return place
    const region = this.#regions.get(targetId)
    if (!region) return null
    const entry = this.#places.get(region.defaultEntry)
    if (!entry) return null
    for (const ancestor of this.ancestorsOf(entry.id)) {
      if (ancestor.id === region.id) return entry
    }
    return null
  }

  childrenOf(id: string): MapNodeDef[] {
    const children: MapNodeDef[] = []
    for (const node of this.#nodes.values()) {
      if (node.parent === id) children.push(node)
    }
    return children.sort((a, b) => compareIds(a.id, b.id))
  }

  ancestorsOf(id: string): MapNodeDef[] {
    const ancestors: MapNodeDef[] = []
    const seen = new Set<string>([id])
    let current = this.#nodes.get(id)
    while (current && current.parent !== null) {
      if (seen.has(current.parent)) break
      const parent = this.#nodes.get(current.parent)
      if (!parent) break
      ancestors.push(parent)
      seen.add(parent.id)
      current = parent
    }
    return ancestors
  }
}
