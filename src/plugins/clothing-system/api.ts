// 服装公共 API（owner: clothing-system）。所有方法同步，条件引擎可 callSync。
import { apiSystem } from '../../core/api'
import { registerProxyDomain } from '../../core/condition-engine'
import type { PluginContext } from '../../core/types'
import { assembleCharacter } from './assemble'
import { getMaterials, getRegions, getStyle, getStyles } from './catalog'
import {
  addToWardrobe, createPart, removePart, stashFiltered, takeOff, unstashAll, wear,
} from './instance'
import { getOutfitSummary, getRegionState, resolvePath } from './query'
import { getOutfit, getPart } from './state'
import type { ClothingPart } from './types'

export function registerClothingApi(ctx: PluginContext): void {
  if (apiSystem.has('clothing', 'getRegionState')) return
  registerProxyDomain('clothing', 'clothing', 'resolvePath')
  ctx.api.register('clothing', {
    getRegionState,
    getOutfitSummary,
    resolvePath,
    assemble: assembleCharacter,
    getWornParts: (charId: string): ClothingPart[] =>
      getOutfit(charId).worn.map(getPart).filter((p): p is ClothingPart => !!p),
    getPart,
    getStyle,
    getStyleTags: (styleId: string): string[] => getStyle(styleId)?.tags ?? [],
    listStyles: () => getStyles(),
    listMaterials: () => getMaterials(),
    listRegions: () => getRegions(),
    createPart,
    wear,
    takeOff,
    stashFiltered,
    unstashAll,
    addToWardrobe,
    removePart,
  })
}
