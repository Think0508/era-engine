// 服装公共 API（owner: clothing-system）。所有方法同步，条件引擎可 callSync。
import { apiSystem } from '../../core/api'
import { registerProxyDomain } from '../../core/condition-engine'
import type { PluginContext } from '../../core/types'
import { assembleCharacter } from './assemble'
import { filterStyles, getMaterials, getRegions, getScale, getScales, getStyle } from './catalog'
import type { StyleFilter } from './catalog'
import { tierOf } from './compute/scale'
import {
  addToWardrobe, createPart, removePart, stashFiltered, takeOff, unstashAll, wear,
} from './instance'
import { getOutfitSummary, getPartTier, getRegionState, resolvePath } from './query'
import { getOutfit, getPart } from './state'
import type { ClothingPart, Tier } from './types'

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
    listStyles: (filter?: StyleFilter) => filterStyles(filter),
    listMaterials: () => getMaterials(),
    listRegions: () => getRegions(),
    listScales: () => getScales(),
    getTier: (scaleId: string, value: number): Tier | null => {
      const scale = getScale(scaleId)
      return scale ? tierOf(scale, value) : null
    },
    getPartTier,
    createPart,
    wear,
    takeOff,
    stashFiltered,
    unstashAll,
    addToWardrobe,
    removePart,
  })
}
