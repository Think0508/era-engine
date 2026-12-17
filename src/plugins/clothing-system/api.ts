// 服装公共 API（owner: clothing-system）。所有方法同步，条件引擎可 callSync。
import { apiSystem } from '../../core/api'
import { registerProxyDomain } from '../../core/condition-engine'
import type { PluginContext } from '../../core/types'
import { assembleCharacter } from './assemble'
import {
  filterStyles, getCatalog, getMaterials, getRegions, getScale, getScales, getStyle,
} from './catalog'
import type { StyleFilter } from './catalog'
import {
  derivePreferenceWeights, rankStyles as rankStylesImpl, scoreStyle as scoreStyleImpl,
} from './compute/preference'
import { tierOf } from './compute/scale'
import {
  addToWardrobe, createPart, removePart, stashFiltered, takeOff, unstashAll, wear,
} from './instance'
import { getOutfitSummary, getPartTier, getRegionState, resolvePath } from './query'
import { bumpRevision, getOutfit, getPart } from './state'
import type { ClothingPart, StyleDef, Tier } from './types'

/** 从 trait 语义角色派生偏好权重；trait-system 未启用时返回空表。 */
function deriveFor(charId: string): Record<string, number> {
  if (!apiSystem.has('trait', 'getAll')) return {}
  const traits = apiSystem.callSync('trait', 'getAll', charId) as Record<string, number | null>
  return derivePreferenceWeights(traits)
}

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
    // ── 装饰文字 ──────────────────────────────────────────
    getDecorationText: (partId: string, vars: Record<string, string | number> = {}): string | null => {
      const part = getPart(partId)
      const style = part ? getStyle(part.styleId) : undefined
      if (!style?.textTemplate) return null
      return style.textTemplate.replace(/\{(\w+)\}/g, (_match, key: string) => {
        const value = vars[key]
        return value === undefined ? `{${key}}` : String(value)
      })
    },
    // ── 风格偏好 ──────────────────────────────────────────
    getAxes: () => [...getCatalog().preference.axes.values()],
    getDerivations: () => getCatalog().preference.derivations,
    getPreferences: (charId: string) => ({ ...getOutfit(charId).preferences }),
    setPreferences: (charId: string, profile: Record<string, number>) => {
      getOutfit(charId).preferences = { ...profile }
      bumpRevision(charId)
    },
    derivePreferences: deriveFor,
    scoreStyle: (styleId: string, weights: Record<string, number>, context?: Record<string, number>) => {
      const style = getStyle(styleId)
      return style ? scoreStyleImpl(style, weights, context) : null
    },
    rankStyles: (weights: Record<string, number>, filter?: StyleFilter, context?: Record<string, number>) =>
      rankStylesImpl(weights, filter, context),
    suggestStyle: (charId: string, filter?: StyleFilter, context?: Record<string, number>): StyleDef | null => {
      const outfit = getOutfit(charId)
      const weights = Object.keys(outfit.preferences).length
        ? outfit.preferences
        : deriveFor(charId)
      const owned = new Set(
        [...outfit.worn, ...outfit.wardrobe]
          .map(id => getPart(id)?.styleId)
          .filter((v): v is string => typeof v === 'string'),
      )
      const stickiness = outfit.stickiness ?? 0.5
      return rankStylesImpl(weights, filter, context, style => (owned.has(style.id) ? stickiness : 0))[0] ?? null
    },
    getStickiness: (charId: string): number => getOutfit(charId).stickiness,
    setStickiness: (charId: string, value: number): void => {
      getOutfit(charId).stickiness = Math.max(0, Math.min(1, value))
      bumpRevision(charId)
    },
    createPart,
    wear,
    takeOff,
    stashFiltered,
    unstashAll,
    addToWardrobe,
    removePart,
  })
}
