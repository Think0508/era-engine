// 服装派生查询（owner: clothing-system）：部位状态、着装汇总、参数档位、条件路径。
import { assembleCharacter } from './assemble'
import { getRegion, getScale, getTuning } from './catalog'
import { summarizeOutfit } from './compute/outfit'
import { composeRegion } from './compute/region'
import { tierOf } from './compute/scale'
import { getPart } from './state'
import type { OutfitSummary, RegionState, Tier } from './types'

export function getRegionState(charId: string, regionId: string): RegionState {
  const region = getRegion(regionId)
  if (!region) return { visibility: 1, skinExposure: 0, silhouette: 0, exposure: 0 }
  const assembled = assembleCharacter(charId)
  const entry = assembled.regions.find(r => r.region.key === regionId)
  return composeRegion(entry?.layers ?? [], region, getTuning())
}

export function getOutfitSummary(charId: string): OutfitSummary {
  const assembled = assembleCharacter(charId)
  return summarizeOutfit(assembled.views, assembled.regions, getTuning())
}

/**
 * 条件代理域 clothing.* 的路径解析：
 *   clothing.{id|selected}.region.{region}.{visibility|silhouette|exposure}
 *   clothing.{id|selected}.outfit.{visible_serious|true_erotic|true_contrast|visible_erotic|visible_contrast}
 */
/** 部件字段 → 可查询的刻度 id（scale id 与字段同名，外加 wetness）。 */
const PART_SCALE_FIELDS: Record<string, 'durability' | 'thickness' | 'fit' | 'wetness'> = {
  durability: 'durability',
  thickness: 'thickness',
  fit: 'fit',
  wetness: 'wetness',
}

export function getPartTier(partId: string, scaleId: string): Tier | null {
  const part = getPart(partId)
  const scale = getScale(scaleId)
  const field = PART_SCALE_FIELDS[scaleId]
  if (!part || !scale || !field) return null
  const value = part[field]
  return typeof value === 'number' ? tierOf(scale, value) : null
}

const OUTFIT_FIELDS: Record<string, keyof OutfitSummary> = {
  visible_serious: 'visibleSerious',
  true_erotic: 'trueErotic',
  true_contrast: 'trueContrast',
  visible_erotic: 'visibleErotic',
  visible_contrast: 'visibleContrast',
}

export function resolvePath(segments: string[], ctx: any): any {
  const charKey = segments[0]
  if (!charKey) return undefined
  const charId = charKey === 'selected' ? (ctx?.selectedCharacterId ?? null) : charKey
  if (!charId) return undefined
  if (segments[1] === 'region' && segments[2]) {
    const state = getRegionState(charId, segments[2]) as any
    return segments[3] ? state[segments[3]] : state
  }
  if (segments[1] === 'outfit') {
    const summary = getOutfitSummary(charId)
    const field = segments[2]
    if (!field) return summary
    const key = OUTFIT_FIELDS[field]
    return key ? summary[key] : undefined
  }
  return undefined
}
