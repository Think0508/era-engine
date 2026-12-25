// 服装定义只读访问（owner: clothing-system）
import { getDefinition } from '../../core/definition-registry'
import { DEFAULT_TUNING } from './load'
import type {
  ClothCategory, ClothingCatalog, Gender, MaterialDef, RegionDef, ScaleDef, StyleDef, Tuning,
} from './types'

const EMPTY: ClothingCatalog = {
  regions: new Map(),
  materials: new Map(),
  styles: new Map(),
  scales: new Map(),
  preference: {
    axes: new Map(),
    derivations: [],
    archetypes: new Map(),
    model: { archetypeTemperature: 0.2, softThreshold: 0.05 },
    stickiness: { base: 0.2, gain: 0.6, coefficients: {} },
    bipolarTraits: new Set(),
  },
  tuning: { ...DEFAULT_TUNING },
}

export function getCatalog(): ClothingCatalog {
  return getDefinition<ClothingCatalog>('clothing') ?? EMPTY
}

export function getRegions(): RegionDef[] {
  return [...getCatalog().regions.values()]
}

export function getRegion(key: string): RegionDef | undefined {
  return getCatalog().regions.get(key)
}

export function getMaterials(): MaterialDef[] {
  return [...getCatalog().materials.values()]
}

export function getMaterial(key: string): MaterialDef | undefined {
  return getCatalog().materials.get(key)
}

export function getStyles(): StyleDef[] {
  return [...getCatalog().styles.values()]
}

export function getStyle(id: string): StyleDef | undefined {
  return getCatalog().styles.get(id)
}

/** 样式查询过滤：category 精确；gender 按“可穿者”（unisex 总匹配）；tag 包含；material 可用。 */
export interface StyleFilter {
  category?: ClothCategory
  gender?: Gender
  tag?: string
  material?: string
}

export function filterStyles(filter: StyleFilter = {}): StyleDef[] {
  return getStyles().filter(style => {
    if (filter.category && style.category !== filter.category) return false
    if (filter.gender && style.gender !== 'unisex' && style.gender !== filter.gender) return false
    if (filter.tag && !style.tags.includes(filter.tag)) return false
    if (filter.material) {
      const usable = style.fixedMaterial === filter.material
        || (style.fixedMaterial === undefined
          && (style.materials === null || style.materials.includes(filter.material)))
      if (!usable) return false
    }
    return true
  })
}

export function getScales(): ScaleDef[] {
  return [...getCatalog().scales.values()]
}

export function getScale(id: string): ScaleDef | undefined {
  return getCatalog().scales.get(id)
}

export function getTuning(): Tuning {
  return getCatalog().tuning
}
