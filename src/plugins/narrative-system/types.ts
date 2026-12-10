import type { Effect } from '../../core/effect-type-registry'
import type { StyledTalkDisplay } from '../../core/talk-display'

export type NarrativeLayer = 'default' | 'mod' | 'character'

export interface NarrativeLine extends StyledTalkDisplay {
  speaker?: string
  text: string
}

export interface NarrativeBlock {
  event: string
  when?: string
  priority?: number
  weight?: number
  lines: NarrativeLine[]
  effects?: Effect[]
  file: string
  layer: NarrativeLayer
}

export interface NarrativeEventDecl {
  id: string
  owner: string
  description?: string
  roles: string[]
  params: string[]
  source?: string
  file: string
}

export interface NarrativePhraseEntry {
  when?: string
  weight?: number
  value: string
  file: string
}

export interface NarrativePhrase {
  variable: string
  entries: NarrativePhraseEntry[]
  file: string
  layer: NarrativeLayer
}

export interface NarrativeCatalog {
  events: Map<string, NarrativeEventDecl>
  blocks: Map<string, NarrativeBlock[]>
  phrases: Map<string, NarrativePhrase>
}
