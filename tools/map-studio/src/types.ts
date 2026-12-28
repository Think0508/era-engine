export type * from '../shared/contracts'

export interface Selection {
  kind: 'place' | 'region' | 'edge'
  id: string
  sourceFile?: string
}
