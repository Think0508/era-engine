export type MapNodeKind = 'place' | 'region'

export interface MapNode {
  id: string
  name: string
  kind: MapNodeKind
  type: string
  parent: string | null
  tags: string[]
  accessCondition?: string
  defaultEntry?: string
  position: { x: number; y: number }
  collapsed: boolean
  zoom?: [number, number]
}
