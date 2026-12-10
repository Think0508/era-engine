import type { NarrativeLayer } from './types'
import { modNamedCharactersPrefix as coreNamedCharactersPrefix } from '../../core/data-paths'

export const NARRATIVE_DEFAULT_RE = /^\/src\/plugins\/([^/]+)\/data\/default\/narrative\//

export function modNarrativePrefix(modName: string): string {
  return `/mods/${modName}/definitions/narrative/`
}

export function modNamedCharactersPrefix(modName: string): string {
  return coreNamedCharactersPrefix(modName)
}

/** 路径 → 层；非叙事路径返回 null。 */
export function classifyNarrativePath(path: string, modName: string): NarrativeLayer | null {
  if (NARRATIVE_DEFAULT_RE.test(path)) return 'default'
  if (path.startsWith(modNarrativePrefix(modName))) return 'mod'
  if (path.startsWith(modNamedCharactersPrefix(modName)) && path.includes('/narrative/')) return 'character'
  return null
}
