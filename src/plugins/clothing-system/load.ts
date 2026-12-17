// 服装定义加载（owner: clothing-system）
// 插件默认层 data/default/ + mod 定义层 definitions/，按文件 key 合并。
import { errorReporter } from '../../core/error-reporter'
import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import { deepMerge } from '../../core/template'
import type { RawTomlMap } from '../../core/mod-types'
import type { ClothingCatalog, CoverDef, MaterialDef, RegionDef, StyleDef, Tuning } from './types'

const REGION_FILE = 'clothing-regions.toml'

export const DEFAULT_TUNING: Tuning = {
  shapeWeight: 0.5,
  fitSilhouette: 0.3,
  thicknessSilhouette: -0.25,
  thicknessTransparency: -0.2,
  wetSilhouette: 0.1,
  damageTransparency: 0.4,
  damageSilhouette: 0.2,
  eroticTransparency: 30,
  eroticSilhouette: 20,
  eroticTransparencyRef: 0.3,
  eroticSilhouetteRef: 0.5,
  eroticAggregate: 'average',
  secondaryVisualWeight: 0.2,
}

export function report(file: string, message: string, suggestion: string): void {
  errorReporter.report({ source: 'clothing-system', severity: 'error', file, message, suggestion })
}

function readBool(value: unknown, field: string, file: string, fallback = false): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') {
    report(file, `${field} 必须是布尔值（实际 ${String(value)}）`, '写 true 或 false')
    return fallback
  }
  return value
}

export function loadRegions(rawTomlMap: RawTomlMap, modName: string): Map<string, RegionDef> {
  const merged = createLoadMerged(rawTomlMap, modName)<Record<string, any>>(REGION_FILE, 'regions') ?? {}
  const out = new Map<string, RegionDef>()
  for (const [key, raw] of Object.entries(merged)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      report(REGION_FILE, `部位 '${key}' 的定义必须是表`, `用 [regions.${key}] 写字段`)
      continue
    }
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (!name) {
      report(REGION_FILE, `部位 '${key}' 缺少 name`, '每个部位必须有中文显示名')
      continue
    }
    const weight = raw.weight === undefined ? 1 : raw.weight
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0) {
      report(REGION_FILE, `部位 '${key}' 的 weight 必须是正数`, '汇总权重，默认 1')
      continue
    }
    const hParts = raw.h_parts === undefined ? [] : raw.h_parts
    if (!Array.isArray(hParts) || hParts.some(v => typeof v !== 'string')) {
      report(REGION_FILE, `部位 '${key}' 的 h_parts 必须是字符串数组`, '例如 h_parts = ["vagina", "clit"]')
      continue
    }
    out.set(key, {
      key,
      name,
      exposure: readBool(raw.exposure, `部位 '${key}' 的 exposure`, REGION_FILE),
      silhouette: readBool(raw.silhouette, `部位 '${key}' 的 silhouette`, REGION_FILE),
      weight,
      parent: typeof raw.parent === 'string' ? raw.parent : undefined,
      hParts,
    })
  }
  return out
}

const MATERIAL_FILE = 'clothing-materials.toml'
const STYLE_FILE_LABEL = 'clothing-styles'

const CATEGORIES = new Set([
  'underwear_top', 'underwear_bottom', 'underwear_full',
  'outer_top', 'outer_bottom', 'outer_full',
  'coat', 'socks', 'shoes', 'decoration',
])
const GENDERS = new Set(['male', 'female', 'unisex'])

function readUnit(value: unknown, field: string, file: string): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    report(file, `${field} 必须是 0-1 的数（实际 ${String(value)}）`, '透明度/轮廓度/覆盖/厚度/湿润都用 0-1')
    return undefined
  }
  return value
}

/** 差值字段（材质修正）：可为负，缺省 0；返回 null 表示非法。 */
function readDelta(value: unknown, field: string): number | null {
  if (value === undefined) return 0
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    report(MATERIAL_FILE, `${field} 必须是数字（实际 ${String(value)}）`, '材质修正是差值，可为负')
    return null
  }
  return value
}

export function loadMaterials(rawTomlMap: RawTomlMap, modName: string): Map<string, MaterialDef> {
  const merged = createLoadMerged(rawTomlMap, modName)<Record<string, any>>(MATERIAL_FILE, 'materials') ?? {}
  const out = new Map<string, MaterialDef>()
  for (const [key, raw] of Object.entries(merged)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      report(MATERIAL_FILE, `材质 '${key}' 的定义必须是表`, `用 [materials."${key}"] 写字段`)
      continue
    }
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : key
    // 材质修正是“差值”，可为负（更透明/更不显形的材质），只要求有限数字。
    const transparency = readDelta(raw.transparency, `材质 '${key}' 的 transparency`)
    if (transparency === null) continue
    const thicknessTransparency = readDelta(raw.thickness_transparency, `材质 '${key}' 的 thickness_transparency`)
    if (thicknessTransparency === null) continue
    const silhouette = readDelta(raw.silhouette, `材质 '${key}' 的 silhouette`)
    if (silhouette === null) continue
    const wetTransparency = readUnit(raw.wet_transparency, `材质 '${key}' 的 wet_transparency`, MATERIAL_FILE)
    if (raw.wet_transparency !== undefined && wetTransparency === undefined) continue
    const durabilityFactor = raw.durability_factor === undefined ? 1 : raw.durability_factor
    if (typeof durabilityFactor !== 'number' || !Number.isFinite(durabilityFactor) || durabilityFactor <= 0) {
      report(MATERIAL_FILE, `材质 '${key}' 的 durability_factor 必须是正数`, '默认 1')
      continue
    }
    out.set(key, {
      key,
      name,
      transparency,
      silhouette,
      thicknessTransparency,
      wetTransparency: wetTransparency ?? 0,
      durabilityFactor,
    })
  }
  return out
}

export function loadStyles(
  rawTomlMap: RawTomlMap,
  modName: string,
  regions: Map<string, RegionDef>,
  materials: Map<string, MaterialDef>,
): Map<string, StyleDef> {
  const isStyleFile = (path: string) =>
    (path.includes('/data/default/') || path.startsWith(`/mods/${modName}/definitions/`))
    && (path.endsWith('/clothing-styles.toml') || path.includes('/clothing-styles/'))

  const merged: Record<string, any> = {}
  const modIds = new Set<string>()
  for (const [path, text] of Object.entries(rawTomlMap)) {
    if (!isStyleFile(path)) continue
    const isModLayer = path.startsWith(`/mods/${modName}/definitions/`)
    const data = parseFile(path, text) as any
    for (const [id, def] of Object.entries((data.styles ?? {}) as Record<string, any>)) {
      if (isModLayer && modIds.has(id)) {
        report(path, `样式 '${id}' 在 mod 层重复定义`, '同一样式只在一个文件里定义；插件默认层可被 mod 覆盖一次')
        continue
      }
      if (isModLayer) modIds.add(id)
      merged[id] = deepMerge(merged[id] ?? {}, def)
    }
  }

  const out = new Map<string, StyleDef>()
  for (const [id, raw] of Object.entries(merged)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      report(STYLE_FILE_LABEL, `样式 '${id}' 的定义必须是表`, `用 [styles."${id}"] 写字段`)
      continue
    }
    const category = raw.category
    if (typeof category !== 'string' || !CATEGORIES.has(category)) {
      report(STYLE_FILE_LABEL, `样式 '${id}' 的 category 无效（${String(category)}）`, `可选：${[...CATEGORIES].join(' / ')}`)
      continue
    }
    const gender = raw.gender
    if (typeof gender !== 'string' || !GENDERS.has(gender)) {
      report(STYLE_FILE_LABEL, `样式 '${id}' 的 gender 无效（${String(gender)}）`, '可选：male / female / unisex')
      continue
    }
    const serious = raw.serious
    const erotic = raw.erotic
    if (typeof serious !== 'number' || serious < 0 || serious > 100
      || typeof erotic !== 'number' || erotic < 0 || erotic > 100) {
      report(STYLE_FILE_LABEL, `样式 '${id}' 的 serious/erotic 必须是 0-100 的数`, '正经值/色情值都用 0-100')
      continue
    }
    const transparency = readUnit(raw.transparency, `样式 '${id}' 的 transparency`, STYLE_FILE_LABEL)
    if (raw.transparency !== undefined && transparency === undefined) continue
    const silhouette = readUnit(raw.silhouette, `样式 '${id}' 的 silhouette`, STYLE_FILE_LABEL)
    if (raw.silhouette !== undefined && silhouette === undefined) continue

    const materialList = raw.materials
    if (materialList !== undefined
      && (!Array.isArray(materialList) || materialList.some((m: unknown) => typeof m !== 'string'))) {
      report(STYLE_FILE_LABEL, `样式 '${id}' 的 materials 必须是字符串数组`, '省略 = 不限材质')
      continue
    }
    const missingMaterial = (materialList ?? []).find((m: string) => !materials.has(m))
    if (missingMaterial) {
      report(STYLE_FILE_LABEL, `样式 '${id}' 引用了不存在的材质 '${missingMaterial}'`, '先在 clothing-materials.toml 定义该材质')
      continue
    }

    const cover = readCover(id, raw.cover, regions)
    if (cover === null) continue

    const tags = raw.tags === undefined ? [] : raw.tags
    if (!Array.isArray(tags) || tags.some((t: unknown) => typeof t !== 'string')) {
      report(STYLE_FILE_LABEL, `样式 '${id}' 的 tags 必须是字符串数组`, '例如 tags = ["bra", "sexy"]')
      continue
    }
    const defaultLayer = raw.default_layer
    if (defaultLayer !== undefined && (typeof defaultLayer !== 'number' || !Number.isFinite(defaultLayer))) {
      report(STYLE_FILE_LABEL, `样式 '${id}' 的 default_layer 必须是数字`, '层序 0-100，越大越外')
      continue
    }
    const visualWeight = raw.visual_weight
    if (visualWeight !== undefined && (typeof visualWeight !== 'number' || !Number.isFinite(visualWeight) || visualWeight < 0)) {
      report(STYLE_FILE_LABEL, `样式 '${id}' 的 visual_weight 必须是非负数`, '无覆盖时的汇总权重兜底')
      continue
    }

    out.set(id, {
      id,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
      category: category as StyleDef['category'],
      gender: gender as StyleDef['gender'],
      materials: materialList ? [...materialList] : null,
      serious,
      erotic,
      transparency: transparency ?? 0,
      silhouette: silhouette ?? 0,
      tags: [...tags],
      defaultLayer,
      visualWeight,
      cover,
    })
  }
  return out
}

function readCover(
  styleId: string,
  rawCover: unknown,
  regions: Map<string, RegionDef>,
): CoverDef[] | null {
  if (rawCover === undefined) return []
  if (!rawCover || typeof rawCover !== 'object' || Array.isArray(rawCover)) {
    report(STYLE_FILE_LABEL, `样式 '${styleId}' 的 cover 必须是表`, '在 cover 下按部位写 coverage = 0.9 等字段')
    return null
  }
  const out: CoverDef[] = []
  for (const [region, value] of Object.entries(rawCover as Record<string, any>)) {
    if (!regions.has(region)) {
      report(STYLE_FILE_LABEL, `样式 '${styleId}' 覆盖了不存在的部位 '${region}'`, '先在 clothing-regions.toml 定义该部位')
      return null
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      report(STYLE_FILE_LABEL, `样式 '${styleId}' 的 cover.${region} 必须是表`, '写 coverage = 0.9 等字段')
      return null
    }
    const coverage = value.coverage === undefined
      ? 1
      : readUnit(value.coverage, `样式 '${styleId}' 的 cover.${region}.coverage`, STYLE_FILE_LABEL)
    if (coverage === undefined) return null
    const transparency = readUnit(value.transparency, `样式 '${styleId}' 的 cover.${region}.transparency`, STYLE_FILE_LABEL)
    if (value.transparency !== undefined && transparency === undefined) return null
    const silhouette = readUnit(value.silhouette, `样式 '${styleId}' 的 cover.${region}.silhouette`, STYLE_FILE_LABEL)
    if (value.silhouette !== undefined && silhouette === undefined) return null
    if (value.layer !== undefined && (typeof value.layer !== 'number' || !Number.isFinite(value.layer))) {
      report(STYLE_FILE_LABEL, `样式 '${styleId}' 的 cover.${region}.layer 必须是数字`, '层序 0-100，越大越外')
      return null
    }
    out.push({
      region,
      coverage,
      transparency,
      silhouette,
      layer: value.layer,
    })
  }
  return out
}

const TUNING_FILE = 'clothing-tuning.toml'

const TUNING_KINDS: Record<keyof Tuning, 'number' | 'aggregate'> = {
  shapeWeight: 'number',
  fitSilhouette: 'number',
  thicknessSilhouette: 'number',
  thicknessTransparency: 'number',
  wetSilhouette: 'number',
  damageTransparency: 'number',
  damageSilhouette: 'number',
  eroticTransparency: 'number',
  eroticSilhouette: 'number',
  eroticTransparencyRef: 'number',
  eroticSilhouetteRef: 'number',
  eroticAggregate: 'aggregate',
  secondaryVisualWeight: 'number',
}

export function loadTuning(rawTomlMap: RawTomlMap, modName: string): Tuning {
  const merged = createLoadMerged(rawTomlMap, modName)<Record<string, any>>(TUNING_FILE, 'tuning') ?? {}
  const out: Tuning = { ...DEFAULT_TUNING }
  for (const [key, kind] of Object.entries(TUNING_KINDS) as [keyof Tuning, 'number' | 'aggregate'][]) {
    const value = merged[key]
    if (value === undefined) continue
    if (kind === 'aggregate') {
      if (value !== 'average' && value !== 'soft_or') {
        report(TUNING_FILE, `tuning.${key} 必须是 average 或 soft_or（实际 ${String(value)}）`, '默认 average')
        continue
      }
      out.eroticAggregate = value
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      (out as any)[key] = value
    } else {
      report(TUNING_FILE, `tuning.${key} 必须是数字（实际 ${String(value)}）`, '保留默认值即可')
    }
  }
  return out
}

export function loadClothingCatalog(rawTomlMap: RawTomlMap, modName: string): ClothingCatalog {
  const regions = loadRegions(rawTomlMap, modName)
  const materials = loadMaterials(rawTomlMap, modName)
  const styles = loadStyles(rawTomlMap, modName, regions, materials)
  return {
    regions,
    materials,
    styles,
    tuning: loadTuning(rawTomlMap, modName),
  }
}
