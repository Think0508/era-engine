// 服装公共 API（owner: clothing-system）。所有方法同步，条件引擎可 callSync。
import { apiSystem } from '../../core/api'
import { registerProxyDomain } from '../../core/condition-engine'
import { entitySystem } from '../../core/entity-system'
import { ATTR, getEntityAttr, hasEntityAttr } from '../../core/entity-utils'
import type { PluginContext } from '../../core/types'
import { assembleCharacter } from './assemble'
import {
  filterStyles, getCatalog, getMaterials, getRegions, getScale, getScales, getStyle,
} from './catalog'
import type { StyleFilter } from './catalog'
import {
  deriveLinearPreferenceProfile, derivePreferenceProfile, deriveStickiness,
  normalizeTrait, rankStyles as rankStylesImpl, scoreStyle as scoreStyleImpl,
} from './compute/preference'
import { tierOf } from './compute/scale'
import {
  addToWardrobe, createPart, removePart, stashFiltered, takeOff, unstashAll, wear,
} from './instance'
import { getOutfitSummary, getPartTier, getRegionState, resolvePath } from './query'
import { bumpRevision, getOutfit, getPart } from './state'
import type { ClothingPart, StyleDef, Tier, TraitGender } from './types'

/** 从角色实体读性别（属性名走 ATTR 常量）；未知返回 undefined。 */
function genderOf(charId: string): TraitGender | undefined {
  const entity = entitySystem.get('character', charId)
  if (!entity || !hasEntityAttr(entity, ATTR.SEX)) return undefined
  const value = getEntityAttr(entity, ATTR.SEX)
  if (value === '男' || value === 1 || value === 'male') return 'male'
  if (value === '女' || value === 2 || value === 0 || value === 'female') return 'female'
  return undefined
}

/** 从 trait 语义角色派生偏好权重；trait-system 未启用时返回空表。 */
function traitValues(charId: string): Record<string, number | null> | null {
  if (!apiSystem.has('trait', 'getAll')) return null
  return apiSystem.callSync('trait', 'getAll', charId) as Record<string, number | null>
}

const SETTING_ATTR = '题材'

function characterSetting(charId: string, fallback: string): string {
  const entity = entitySystem.get('character', charId)
  if (entity && hasEntityAttr(entity, SETTING_ATTR)) {
    const value = getEntityAttr(entity, SETTING_ATTR)
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return fallback
}

/** 线性偏好模型：从角色运行态解析所有已注册特征（trait / ability / body / age / setting）。 */
function linearFeatureValues(charId: string): Record<string, number> | null {
  const preference = getCatalog().preference
  const model = preference.linearModel
  if (!model) return null
  const traits = traitValues(charId)
  const entity = entitySystem.get('character', charId)
  const setting = characterSetting(charId, model.defaultSetting)
  const values: Record<string, number> = {}
  let bodySnapshot: any = null
  let bodyLoaded = false
  for (const [id, def] of model.features) {
    if (def.kind === 'trait') {
      const raw = traits?.[def.role]
      const v = typeof raw === 'number' && Number.isFinite(raw) ? raw : def.defaultValue
      values[id] = normalizeTrait(v, preference.bipolarTraits.has(def.role))
    } else if (def.kind === 'ability') {
      let level = 0
      if (apiSystem.has('abilities', 'getLevel')) {
        const v = apiSystem.callSync('abilities', 'getLevel', charId, def.abilityId)
        if (typeof v === 'number' && Number.isFinite(v)) level = v
      }
      values[id] = level / def.scale
    } else if (def.kind === 'body') {
      if (!bodyLoaded) {
        bodySnapshot = apiSystem.has('body-shape', 'getSnapshot')
          ? apiSystem.callSync('body-shape', 'getSnapshot', charId, { only: ['circumference'] })
          : null
        bodyLoaded = true
      }
      const circumference = bodySnapshot?.circumference
      const raw = circumference && typeof circumference === 'object' ? circumference[def.field] : undefined
      values[id] = typeof raw === 'number' && Number.isFinite(raw) ? raw : def.defaultValue
    } else if (def.kind === 'age') {
      let raw: unknown
      if (entity && hasEntityAttr(entity, def.attribute)) raw = getEntityAttr(entity, def.attribute)
      if ((typeof raw !== 'number' || !Number.isFinite(raw))
        && def.fallback && entity && hasEntityAttr(entity, def.fallback)) {
        raw = getEntityAttr(entity, def.fallback)
      }
      values[id] = typeof raw === 'number' && Number.isFinite(raw) ? raw : def.defaultValue
    } else if (def.kind === 'setting') {
      values[id] = setting === def.value ? 1 : 0
    }
  }
  return values
}

function profileFor(charId: string) {
  const preference = getCatalog().preference
  if (preference.linearModel) {
    const featureValues = linearFeatureValues(charId)
    if (featureValues) {
      return deriveLinearPreferenceProfile(featureValues, preference, genderOf(charId))
    }
  }
  const traits = traitValues(charId)
  return traits
    ? derivePreferenceProfile(traits, undefined, genderOf(charId))
    : { preferences: {}, archetypes: {} }
}

function deriveFor(charId: string): Record<string, number> {
  return profileFor(charId).preferences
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
    getLinearModel: () => getCatalog().preference.linearModel ?? null,
    getLinearFeatureValues: (charId: string) => linearFeatureValues(charId),
    getPreferences: (charId: string) => ({ ...getOutfit(charId).preferences }),
    setPreferences: (charId: string, profile: Record<string, number>) => {
      getOutfit(charId).preferences = { ...profile }
      bumpRevision(charId)
    },
    derivePreferences: deriveFor,
    derivePreferenceProfile: profileFor,
    getArchetypes: (charId: string) => ({ ...getOutfit(charId).archetypes }),
    setArchetypes: (charId: string, labels: Record<string, number>) => {
      getOutfit(charId).archetypes = { ...labels }
      bumpRevision(charId)
    },
    listArchetypes: () => [...getCatalog().preference.archetypes.values()],
    deriveArchetypes: (charId: string) => profileFor(charId).archetypes,
    deriveStickiness: (charId: string): number => {
      const traits = traitValues(charId)
      return traits ? deriveStickiness(traits) : 0.5
    },
    getPreferenceModel: () => getCatalog().preference.model,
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
