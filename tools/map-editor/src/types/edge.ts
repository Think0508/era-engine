import type { LayoutPoint } from './layout'

export type EdgeDirection = 'directed' | 'reverse' | 'bidirectional'

export interface MapEdge {
  id: string
  from: string
  to: string
  timeCost: number
  direction: EdgeDirection
  condition?: string
  blockedMessage?: string
  points?: LayoutPoint[]
  zoom?: [number, number]
}
