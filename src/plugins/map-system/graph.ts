// 编译后的只读导航图（owner: map-system）。
// 图只包含显式 edge；parent 不产生通行边。所有查询按 edge id 稳定排序。
import type { EdgeDef } from './model'

const EMPTY_EDGES: readonly EdgeDef[] = Object.freeze([])

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export class NavigationGraph {
  readonly #byId: Map<string, EdgeDef>
  readonly #outgoing: Map<string, readonly EdgeDef[]>
  readonly #edges: readonly EdgeDef[]

  constructor(edges: Iterable<EdgeDef>) {
    const sorted = [...edges].sort((a, b) => compareIds(a.id, b.id))
    this.#edges = Object.freeze(sorted)
    this.#byId = new Map()
    const outgoing = new Map<string, EdgeDef[]>()
    for (const edge of sorted) {
      this.#byId.set(edge.id, edge)
      const list = outgoing.get(edge.from)
      if (list) list.push(edge)
      else outgoing.set(edge.from, [edge])
    }
    this.#outgoing = new Map()
    for (const [from, list] of outgoing) {
      this.#outgoing.set(from, Object.freeze(list))
    }
  }

  getEdge(id: string): EdgeDef | null {
    return this.#byId.get(id) ?? null
  }

  outgoing(placeId: string): readonly EdgeDef[] {
    return this.#outgoing.get(placeId) ?? EMPTY_EDGES
  }

  edges(): readonly EdgeDef[] {
    return this.#edges
  }
}
