// clothing-system 插件入口
import { registerDefinitionLoader } from '../../core/definition-registry'
import type { PluginContext } from '../../core/types'
import { registerClothingApi } from './api'
import { clearAssembleCache } from './assemble'
import { registerClothingEffects } from './effects'
import { applyStartingClothing } from './instance'
import { loadClothingCatalog } from './load'
import { registerClothingPremises } from './premise'
import { registerClothingSave } from './state'

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'clothing',
    owner: 'clothing-system',
    load: (raw, _mod, modName) => loadClothingCatalog(raw, modName),
  })
}

export function onEnable(ctx: PluginContext): void {
  registerClothingApi(ctx)
  registerClothingPremises()
  registerClothingEffects()
  registerClothingSave()
  applyStartingClothing()
  ctx.events.on('game:load', () => clearAssembleCache())
  ctx.events.on('game:mod_loaded', () => clearAssembleCache())
}
