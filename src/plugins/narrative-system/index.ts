import type { PluginContext } from '../../core/types'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { loadNarrativeCatalog } from './load'

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'narrative_catalog',
    owner: 'narrative-system',
    load: (raw, mod, modName) => loadNarrativeCatalog(raw, mod, modName),
  })
}

export function onEnable(_ctx: PluginContext): void {}
