export interface LayoutPoint {
  x: number
  y: number
}

export interface LayoutNodeDef {
  place: string
  x: number
  y: number
  w: number
  h: number
  zoom?: [number, number]
}

export interface LayoutLinkDef {
  edge: string
  points: LayoutPoint[]
  zoom?: [number, number]
}

export interface LayoutTomlFile {
  background?: string
  zoom_levels: number
  nodes: LayoutNodeDef[]
  links?: LayoutLinkDef[]
}
