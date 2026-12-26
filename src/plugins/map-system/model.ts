// 地点图与导航定义模型（owner: map-system）。
// 纯数据类型：加载解析、编译目录与导航图共享的只读视图。
import type { MapCatalog } from './catalog'
import type { NavigationGraph } from './graph'

export interface PlaceDef {
  kind: 'place'
  id: string
  name: string
  type: string
  tags: readonly string[]
  parent: string | null
  accessCondition?: string
  file: string
}

export interface RegionDef {
  kind: 'region'
  id: string
  name: string
  type?: string
  tags: readonly string[]
  parent: string | null
  defaultEntry: string
  file: string
}

export type MapNodeDef = PlaceDef | RegionDef

export interface EdgeDef {
  id: string
  from: string
  to: string
  timeCost: number
  condition?: string
  blockedMessage?: string
  file: string
}

export interface MapLayoutNodeDef {
  place: string
  x: number
  y: number
  w: number
  h: number
  zoom?: readonly [number, number]
}

export interface MapLayoutLinkDef {
  edge: string
  points: readonly { x: number; y: number }[]
  zoom?: readonly [number, number]
}

export interface MapLayoutDef {
  id: string
  background?: string
  zoomLevels: number
  nodes: readonly MapLayoutNodeDef[]
  links: readonly MapLayoutLinkDef[]
  file: string
}

export interface MapDiagnostic {
  severity: 'error' | 'warning'
  file: string
  path: string
  message: string
  suggestion: string
}

export interface CompileMapOptions {
  defaultEdgeTimeCost?: number
  validateCondition?: (expression: string) => { ok: boolean; message?: string; suggestion?: string }
}

export interface CompileResult {
  map: CompiledMap
  diagnostics: MapDiagnostic[]
}

export interface CompiledMap {
  readonly catalog: MapCatalog
  readonly graph: NavigationGraph
  readonly layouts: ReadonlyMap<string, MapLayoutDef>
}
