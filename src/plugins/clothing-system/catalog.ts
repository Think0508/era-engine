// 服装定义只读访问（owner: clothing-system）
import { getDefinition } from '../../core/definition-registry'
import { DEFAULT_TUNING } from './load'
import type { ClothingCatalog, MaterialDef, RegionDef, ScaleDef, StyleDef, Tuning } from './types'

const EMPTY: ClothingCatalog = {
  regions: new Map(),
  materials: new Map(),
  styles: new Map(),
  scales: new Map(),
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

export function getScales(): ScaleDef[] {
  return [...getCatalog().scales.values()]
}

export function getScale(id: string): ScaleDef | undefined {
  return getCatalog().scales.get(id)
}

export function getTuning(): Tuning {
  return getCatalog().tuning
}
