// 服装定义加载（owner: clothing-system）
// 插件默认层 data/default/ + mod 定义层 definitions/，按文件 key 合并。
import { errorReporter } from '../../core/error-reporter'
import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import { deepMerge } from '../../core/template'
import type { RawTomlMap } from '../../core/mod-types'
import type {
  ArchetypeDef, AxisDef, AxisSource, CenteredScale, ClothingCatalog, CoverDef, DerivationRule,
  InteractionTermDef, LinearAxisRule, LinearFeatureDef, LinearPreferenceModel, MaterialDef,
  OrderedBracket, PreferenceCatalog, PreferenceModel, RegionDef, ScaleDef, StickinessRule, StyleDef, Tuning,
} from './types'

const REGION_FILE = 'clothing-regions.toml'

export const DEFAULT_TUNING: Tuning = {
  shapeWeight: 0.5,
  fitSilhouette: 0.3,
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
    if (raw.display !== undefined && typeof raw.display !== 'boolean') {
      report(MATERIAL_FILE, `材质 '${key}' 的 display 必须是布尔值`, '默认 true；兜底材质可写 false（UI 不显示）')
      continue
    }
    // 材质修正是“差值”，可为负（更透明/更不显形的材质），只要求有限数字。
    const transparency = readDelta(raw.transparency, `材质 '${key}' 的 transparency`)
    if (transparency === null) continue
    const thicknessTransparency = readDelta(raw.thickness_transparency, `材质 '${key}' 的 thickness_transparency`)
    if (thicknessTransparency === null) continue
    const thicknessSilhouette = readDelta(raw.thickness_silhouette, `材质 '${key}' 的 thickness_silhouette`)
    if (thicknessSilhouette === null) continue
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
      display: raw.display === undefined ? true : raw.display,
      transparency,
      silhouette,
      thicknessTransparency,
      thicknessSilhouette,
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
    const fixedMaterial = raw.fixed_material
    if (fixedMaterial !== undefined) {
      if (typeof fixedMaterial !== 'string' || !materials.has(fixedMaterial)) {
        report(STYLE_FILE_LABEL, `样式 '${id}' 的 fixed_material 无效（${String(fixedMaterial)}）`, '必须是 clothing-materials.toml 已定义的材质')
        continue
      }
      if (materialList && !materialList.includes(fixedMaterial)) {
        report(STYLE_FILE_LABEL, `样式 '${id}' 的 fixed_material '${fixedMaterial}' 不在 materials 白名单里`, '把固定材质加进白名单，或删掉白名单')
        continue
      }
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

    let placeableOn: string[] | undefined
    if (raw.placeable_on !== undefined) {
      if (category !== 'decoration') {
        report(STYLE_FILE_LABEL, `样式 '${id}' 不是装饰，不能写 placeable_on`, '装饰用 placeable_on 声明可放置部位')
        continue
      }
      if (!Array.isArray(raw.placeable_on)
        || raw.placeable_on.some((r: unknown) => typeof r !== 'string')) {
        report(STYLE_FILE_LABEL, `样式 '${id}' 的 placeable_on 必须是字符串数组`, '例如 ["face", "abdomen"]')
        continue
      }
      const missingRegion = (raw.placeable_on as string[]).find(r => !regions.has(r))
      if (missingRegion) {
        report(STYLE_FILE_LABEL, `样式 '${id}' 的 placeable_on 引用了不存在的部位 '${missingRegion}'`, '先在 clothing-regions.toml 定义该部位')
        continue
      }
      placeableOn = [...raw.placeable_on]
    }
    const textTemplate = raw.text_template
    if (textTemplate !== undefined) {
      if (category !== 'decoration') {
        report(STYLE_FILE_LABEL, `样式 '${id}' 不是装饰，不能写 text_template`, '装饰可用 {key} 模板做动态文字')
        continue
      }
      if (typeof textTemplate !== 'string' || !textTemplate.trim()) {
        report(STYLE_FILE_LABEL, `样式 '${id}' 的 text_template 必须是非空字符串`, '例如 "插入 {value} 次"')
        continue
      }
    }

    out.set(id, {
      id,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
      category: category as StyleDef['category'],
      gender: gender as StyleDef['gender'],
      materials: materialList ? [...materialList] : null,
      fixedMaterial,
      serious,
      erotic,
      transparency: transparency ?? 0,
      silhouette: silhouette ?? 0,
      tags: [...tags],
      defaultLayer,
      visualWeight,
      cover,
      placeableOn,
      textTemplate,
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

const PREFERENCE_FILE = 'clothing-preference.toml'
const PREFERENCE_LINEAR_FILE = 'clothing-preference-linear.toml'
const AXIS_KINDS = new Set(['tag', 'numeric'])
const AXIS_SOURCES = new Set(['region_exposure', 'style_serious', 'style_erotic'])

function readOptionalNumber(raw: unknown, fallback: number): number | null {
  if (raw === undefined) return fallback
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

function loadLinearModel(
  loadMerged: <T>(file: string, key: string, skipDeepMerge?: boolean) => T | undefined,
  axes: Map<string, AxisDef>,
): LinearPreferenceModel | undefined {
  const raw = loadMerged<Record<string, any>>(PREFERENCE_LINEAR_FILE, 'linear_model')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const featuresRaw = raw.features
  if (!featuresRaw || typeof featuresRaw !== 'object' || Array.isArray(featuresRaw)) {
    report(PREFERENCE_LINEAR_FILE, 'linear_model 缺少 features 表', '用 [linear_model.features.<id>] 定义特征源')
    return undefined
  }
  const features = new Map<string, LinearFeatureDef>()
  for (const [id, value] of Object.entries(featuresRaw as Record<string, any>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      report(PREFERENCE_LINEAR_FILE, `linear_model.features.${id} 必须是表`, '写 kind 与对应字段')
      continue
    }
    const kind = value.kind
    if (kind === 'trait') {
      const role = typeof value.role === 'string' ? value.role.trim() : ''
      if (!role) {
        report(PREFERENCE_LINEAR_FILE, `特征 '${id}' 缺少 role`, '写个体值语义角色，例如 self_confidence')
        continue
      }
      const def = readOptionalNumber(value.default, 50)
      if (def === null) {
        report(PREFERENCE_LINEAR_FILE, `特征 '${id}' 的 default 必须是数字`, '缺省 50')
        continue
      }
      features.set(id, { id, kind, role, defaultValue: def })
    } else if (kind === 'ability') {
      const abilityId = typeof value.id === 'string' ? value.id.trim() : ''
      if (!abilityId) {
        report(PREFERENCE_LINEAR_FILE, `特征 '${id}' 缺少 id`, '写能力名，例如 欲望')
        continue
      }
      const scale = readOptionalNumber(value.scale, 10)
      if (scale === null || scale <= 0) {
        report(PREFERENCE_LINEAR_FILE, `特征 '${id}' 的 scale 必须是正数`, '缺省 10')
        continue
      }
      features.set(id, { id, kind, abilityId, scale })
    } else if (kind === 'body') {
      const field = typeof value.field === 'string' ? value.field.trim() : ''
      if (!field) {
        report(PREFERENCE_LINEAR_FILE, `特征 '${id}' 缺少 field`, '写 body-shape 围度字段，例如 臀凸比')
        continue
      }
      const def = readOptionalNumber(value.default, 0)
      if (def === null) {
        report(PREFERENCE_LINEAR_FILE, `特征 '${id}' 的 default 必须是数字`, '写缺省值')
        continue
      }
      features.set(id, { id, kind, field, defaultValue: def })
    } else if (kind === 'age') {
      const attribute = typeof value.attribute === 'string' ? value.attribute.trim() : ''
      if (!attribute) {
        report(PREFERENCE_LINEAR_FILE, `特征 '${id}' 缺少 attribute`, '写年龄属性名，例如 外表年龄')
        continue
      }
      const fallback = typeof value.fallback === 'string' && value.fallback.trim() ? value.fallback.trim() : undefined
      const def = readOptionalNumber(value.default, 18)
      if (def === null) {
        report(PREFERENCE_LINEAR_FILE, `特征 '${id}' 的 default 必须是数字`, '缺省 18')
        continue
      }
      features.set(id, { id, kind, attribute, fallback, defaultValue: def })
    } else if (kind === 'setting') {
      const val = typeof value.value === 'string' ? value.value.trim() : ''
      if (!val) {
        report(PREFERENCE_LINEAR_FILE, `特征 '${id}' 缺少 value`, '写题材名，例如 wuxia')
        continue
      }
      features.set(id, { id, kind, value: val })
    } else {
      report(PREFERENCE_LINEAR_FILE, `特征 '${id}' 的 kind 无效（${String(kind)}）`, '可选：trait / ability / body / age / setting')
    }
  }
  if (!features.size) return undefined
  const readGenderAxes = (gender: 'female' | 'male'): Map<string, LinearAxisRule> => {
    const out = new Map<string, LinearAxisRule>()
    const section = raw[gender]?.axes
    if (!section || typeof section !== 'object' || Array.isArray(section)) return out
    for (const [axis, rule] of Object.entries(section as Record<string, any>)) {
      if (!axes.has(axis)) {
        report(PREFERENCE_LINEAR_FILE, `linear_model.${gender}.axes.${axis} 没有对应的偏好轴`, '先在 clothing-preference.toml [axes] 定义该轴')
        continue
      }
      if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
        report(PREFERENCE_LINEAR_FILE, `linear_model.${gender}.axes.${axis} 必须是表`, '写 bias 与 coefficients')
        continue
      }
      const bias = readOptionalNumber(rule.bias, 0)
      if (bias === null) {
        report(PREFERENCE_LINEAR_FILE, `linear_model.${gender}.axes.${axis}.bias 必须是数字`, '缺省 0')
        continue
      }
      const rawCoeffs = rule.coefficients
      if (!rawCoeffs || typeof rawCoeffs !== 'object' || Array.isArray(rawCoeffs)) {
        report(PREFERENCE_LINEAR_FILE, `linear_model.${gender}.axes.${axis}.coefficients 必须是数字表`, '例如 { "trait.shame" = -0.2 }')
        continue
      }
      const coefficients: Record<string, number> = {}
      let ok = true
      for (const [fid, c] of Object.entries(rawCoeffs as Record<string, unknown>)) {
        if (typeof c !== 'number' || !Number.isFinite(c)) {
          report(PREFERENCE_LINEAR_FILE, `linear_model.${gender}.axes.${axis}.coefficients.${fid} 必须是有限数字`, '检查系数值')
          ok = false
          continue
        }
        if (!features.has(fid)) {
          report(PREFERENCE_LINEAR_FILE, `linear_model.${gender}.axes.${axis} 引用了未定义特征 '${fid}'`, '先在 [linear_model.features] 定义该特征')
          ok = false
          continue
        }
        coefficients[fid] = c
      }
      if (ok) out.set(axis, { axis, bias, coefficients })
    }
    return out
  }
  const female = readGenderAxes('female')
  const male = readGenderAxes('male')
  if (!female.size && !male.size) return undefined
  const softThreshold = readOptionalNumber(raw.soft_threshold, 0)
  if (softThreshold === null || softThreshold < 0) {
    report(PREFERENCE_LINEAR_FILE, 'linear_model.soft_threshold 必须是非负数字', '缺省 0')
    return undefined
  }
  const defaultSetting = typeof raw.default_setting === 'string' && raw.default_setting.trim()
    ? raw.default_setting.trim()
    : 'wuxia'
  return { softThreshold, defaultSetting, features, female, male }
}

export function loadPreferenceCatalog(rawTomlMap: RawTomlMap, modName: string): PreferenceCatalog {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const axesRaw = loadMerged<Record<string, any>>(PREFERENCE_FILE, 'axes') ?? {}
  const axes = new Map<string, AxisDef>()
  for (const [id, raw] of Object.entries(axesRaw)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      report(PREFERENCE_FILE, `偏好轴 '${id}' 的定义必须是表`, `用 [axes."${id}"] 写 kind/group`)
      continue
    }
    const kind = raw.kind
    if (typeof kind !== 'string' || !AXIS_KINDS.has(kind)) {
      report(PREFERENCE_FILE, `偏好轴 '${id}' 的 kind 无效（${String(kind)}）`, '可选：tag / numeric')
      continue
    }
    const group = typeof raw.group === 'string' && raw.group.trim() ? raw.group.trim() : ''
    if (!group) {
      report(PREFERENCE_FILE, `偏好轴 '${id}' 缺少 group`, '例如 vibe / modesty / formality / theme')
      continue
    }
    if (kind === 'tag') {
      if (raw.source !== undefined) {
        report(PREFERENCE_FILE, `偏好轴 '${id}' 是 tag 轴，不能写 source`, 'tag 轴的取值来自样式 tags')
        continue
      }
      const fromTagsRaw = raw.from_tags
      if (fromTagsRaw !== undefined
        && (!Array.isArray(fromTagsRaw) || fromTagsRaw.some((t: unknown) => typeof t !== 'string'))) {
        report(PREFERENCE_FILE, `偏好轴 '${id}' 的 from_tags 必须是字符串数组`, '例如 from_tags = ["traditional", "formal"]')
        continue
      }
      axes.set(id, {
        id, kind: 'tag', group,
        fromTags: fromTagsRaw === undefined ? undefined : [...fromTagsRaw],
      })
    } else {
      const source = raw.source
      if (typeof source !== 'string' || !AXIS_SOURCES.has(source)) {
        report(PREFERENCE_FILE, `偏好轴 '${id}' 的 source 无效（${String(source)}）`, `可选：${[...AXIS_SOURCES].join(' / ')}`)
        continue
      }
      axes.set(id, { id, kind: 'numeric', group, source: source as AxisSource })
    }
  }

  // ── 个体值刻度：bipolar = −100..100（50 为中性），其余按 0..100 ──
  const bipolarTraits = new Set<string>()
  const scaleRaw = loadMerged<Record<string, any>>(PREFERENCE_FILE, 'trait_scales') ?? {}
  for (const [role, scale] of Object.entries(scaleRaw)) {
    if (scale === 'bipolar') bipolarTraits.add(role)
    else if (scale !== 'unipolar') {
      report(PREFERENCE_FILE, `trait_scales.${role} 的值无效（${String(scale)}）`, '可选：unipolar / bipolar')
    }
  }

  // ── 生成模型参数 ──
  const modelRaw = loadMerged<Record<string, any>>(PREFERENCE_FILE, 'model') ?? {}
  const readNumber = (raw: unknown, fallback: number, label: string): number => {
    if (raw === undefined) return fallback
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      report(PREFERENCE_FILE, `model.${label} 必须是有限数字`, `当前：${String(raw)}`)
      return fallback
    }
    return raw
  }
  const model: PreferenceModel = {
    archetypeTemperature: Math.max(1e-6, readNumber(modelRaw.archetype_temperature, 0.2, 'archetype_temperature')),
    softThreshold: Math.max(0, readNumber(modelRaw.soft_threshold, 0.05, 'soft_threshold')),
  }

  const numberTable = (raw: unknown, label: string): Record<string, number> => {
    const out: Record<string, number> = {}
    if (raw === undefined) return out
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      report(PREFERENCE_FILE, `${label} 必须是数字表`, '例如 { shame = -0.3, perversion = 0.2 }')
      return out
    }
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        report(PREFERENCE_FILE, `${label}.${key} 必须是有限数字`, `当前：${String(value)}`)
        continue
      }
      out[key] = value
    }
    return out
  }

  // ── 原型 ──
  const archetypes = new Map<string, ArchetypeDef>()
  const archetypesRaw = loadMerged<Record<string, any>>(PREFERENCE_FILE, 'archetypes') ?? {}
  for (const [id, raw] of Object.entries(archetypesRaw)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      report(PREFERENCE_FILE, `原型 '${id}' 的定义必须是表`, `用 [archetypes."${id}"] 写 centroid/preferences`)
      continue
    }
    const centroid = numberTable(raw.centroid, `archetypes.${id}.centroid`)
    if (!Object.keys(centroid).length) {
      report(PREFERENCE_FILE, `原型 '${id}' 缺少 centroid`, '至少写一个个体值角色')
      continue
    }
    const preferences = numberTable(raw.preferences, `archetypes.${id}.preferences`)
    const malePreferences = numberTable(raw.preferences_male, `archetypes.${id}.preferences_male`)
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id
    archetypes.set(id, { id, name, centroid, preferences,
      ...(Object.keys(malePreferences).length ? { malePreferences } : {}) })
  }

  // ── 派生规则 ──
  const deriveRaw = loadMerged<Record<string, any>>(PREFERENCE_FILE, 'derive') ?? {}
  const derivations: DerivationRule[] = []
  for (const [axis, raw] of Object.entries(deriveRaw)) {
    if (!axes.has(axis)) {
      report(PREFERENCE_FILE, `derive '${axis}' 没有对应的偏好轴`, '先在 [axes] 里定义该轴')
      continue
    }
    const coefficients = numberTable(raw?.trait, `derive '${axis}' 的 trait`)
    const interactions: InteractionTermDef[] = []
    if (raw?.interaction !== undefined) {
      if (!Array.isArray(raw.interaction)) {
        report(PREFERENCE_FILE, `derive '${axis}' 的 interaction 必须是数组`, '例如 [{ traits = ["shame","perversion"], coeff = 0.15 }]')
      } else {
        for (const item of raw.interaction) {
          const pair = item?.traits
          const coeff = item?.coeff
          if (!Array.isArray(pair) || pair.length !== 2 || pair.some((t: unknown) => typeof t !== 'string')
            || typeof coeff !== 'number' || !Number.isFinite(coeff)) {
            report(PREFERENCE_FILE, `derive '${axis}' 的 interaction 条目无效`, '需要 traits = ["a","b"] 与数字 coeff')
            continue
          }
          interactions.push({ traits: [pair[0], pair[1]], coefficient: coeff })
        }
      }
    }
    const archetypeCoefficients = numberTable(raw?.archetype, `derive '${axis}' 的 archetype`)
    for (const id of Object.keys(archetypeCoefficients)) {
      if (!archetypes.has(id)) {
        report(PREFERENCE_FILE, `derive '${axis}' 引用了不存在的原型 '${id}'`, '先在 [archetypes] 里定义')
      }
    }
    const maleCoefficients = numberTable(raw?.trait_male, `derive '${axis}' 的 trait_male`)
    const maleArchetypeCoefficients = numberTable(raw?.archetype_male, `derive '${axis}' 的 archetype_male`)
    for (const id of Object.keys(maleArchetypeCoefficients)) {
      if (!archetypes.has(id)) {
        report(PREFERENCE_FILE, `derive '${axis}' 的 archetype_male 引用了不存在的原型 '${id}'`, '先在 [archetypes] 里定义')
      }
    }
    let appliesTo: 'all' | 'female' | 'male' = 'all'
    if (raw?.applies_to !== undefined) {
      if (raw.applies_to !== 'all' && raw.applies_to !== 'female' && raw.applies_to !== 'male') {
        report(PREFERENCE_FILE, `derive '${axis}' 的 applies_to 无效（${String(raw.applies_to)}）`, '可选：all / female / male')
      } else {
        appliesTo = raw.applies_to
      }
    }
    if (!Object.keys(coefficients).length && !interactions.length && !Object.keys(archetypeCoefficients).length) {
      report(PREFERENCE_FILE, `derive '${axis}' 没有任何系数`, '至少写一个 trait 角色')
      continue
    }
    const bias = typeof raw?.bias === 'number' && Number.isFinite(raw.bias) ? raw.bias : 0
    const gain = typeof raw?.gain === 'number' && Number.isFinite(raw.gain) ? raw.gain : 1
    derivations.push({ axis, coefficients, interactions, archetypeCoefficients, appliesTo,
      ...(Object.keys(maleCoefficients).length ? { maleCoefficients } : {}),
      ...(Object.keys(maleArchetypeCoefficients).length ? { maleArchetypeCoefficients } : {}),
      bias, gain })
  }

  // ── 粘性 ──
  const stickinessRaw = loadMerged<Record<string, any>>(PREFERENCE_FILE, 'stickiness') ?? {}
  const stickiness: StickinessRule = {
    base: typeof stickinessRaw.base === 'number' ? stickinessRaw.base : 0.2,
    gain: typeof stickinessRaw.gain === 'number' ? stickinessRaw.gain : 0.6,
    coefficients: numberTable(stickinessRaw.trait, 'stickiness.trait'),
  }

  const linearModel = loadLinearModel(loadMerged, axes)
  return { axes, derivations, archetypes, model, stickiness, bipolarTraits,
    ...(linearModel ? { linearModel } : {}) }
}

const SCALE_FILE = 'clothing-scales.toml'

export function loadScales(rawTomlMap: RawTomlMap, modName: string): Map<string, ScaleDef> {
  const merged = createLoadMerged(rawTomlMap, modName)<Record<string, any>>(SCALE_FILE, 'scales') ?? {}
  const out = new Map<string, ScaleDef>()
  for (const [id, raw] of Object.entries(merged)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      report(SCALE_FILE, `刻度 '${id}' 的定义必须是表`, `用 [scales.${id}] 写字段`)
      continue
    }
    const kind = raw.kind
    if (kind !== 'ordered' && kind !== 'centered') {
      report(SCALE_FILE, `刻度 '${id}' 的 kind 无效（${String(kind)}）`, '可选：ordered（质量轴）/ centered（中性描述轴）')
      continue
    }
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id
    const min = raw.min
    const max = raw.max
    if (typeof min !== 'number' || typeof max !== 'number'
      || !Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
      report(SCALE_FILE, `刻度 '${id}' 的 min/max 必须是数字且 min < max`, '例如 min = 0, max = 100')
      continue
    }
    if (kind === 'ordered') {
      const brackets = readOrderedBrackets(id, raw.brackets, min, max)
      if (brackets) out.set(id, { kind, id, name, min, max, brackets })
    } else {
      const scale = readCenteredScale(id, name, raw, min, max)
      if (scale) out.set(id, scale)
    }
  }
  return out
}

function readOrderedBrackets(
  scaleId: string,
  rawBrackets: unknown,
  scaleMin: number,
  scaleMax: number,
): OrderedBracket[] | null {
  if (!rawBrackets || typeof rawBrackets !== 'object' || Array.isArray(rawBrackets)) {
    report(SCALE_FILE, `刻度 '${scaleId}' 缺少 brackets 表`, '用 [scales.xxx.brackets.档id] 定义每档')
    return null
  }
  const list: OrderedBracket[] = []
  for (const [bracketId, value] of Object.entries(rawBrackets as Record<string, any>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      report(SCALE_FILE, `刻度 '${scaleId}' 的档 '${bracketId}' 必须是表`, '写 label/min/max')
      return null
    }
    const label = typeof value.label === 'string' && value.label.trim() ? value.label.trim() : ''
    if (!label) {
      report(SCALE_FILE, `刻度 '${scaleId}' 的档 '${bracketId}' 缺少 label`, '每档必须有显示名')
      return null
    }
    const min = value.min
    const max = value.max
    if (typeof min !== 'number' || typeof max !== 'number'
      || !Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
      report(SCALE_FILE, `刻度 '${scaleId}' 的档 '${bracketId}' min/max 必须是数字且 min < max`, 'min 闭 max 开')
      return null
    }
    list.push({ id: bracketId, label, min, max })
  }
  if (!list.length) {
    report(SCALE_FILE, `刻度 '${scaleId}' 没有任何档位`, '至少定义一档')
    return null
  }
  list.sort((a, b) => a.min - b.min)
  if (list[0].min > scaleMin) {
    report(SCALE_FILE, `刻度 '${scaleId}' 首档从 ${list[0].min} 开始，未覆盖到 ${scaleMin}`, '首档 min 应 ≤ scale.min（更低的值收边到首档）')
    return null
  }
  const last = list[list.length - 1]
  if (last.max < scaleMax) {
    report(SCALE_FILE, `刻度 '${scaleId}' 末档到 ${last.max} 结束，未覆盖到 ${scaleMax}`, '末档 max 应 ≥ scale.max（更高的值收边到末档）')
    return null
  }
  for (let i = 1; i < list.length; i++) {
    if (list[i].min !== list[i - 1].max) {
      report(
        SCALE_FILE,
        `刻度 '${scaleId}' 的档 '${list[i - 1].id}' 与 '${list[i].id}' 不连续（${list[i - 1].max} vs ${list[i].min}）`,
        '相邻档位必须首尾相接：不能有缺口，也不能重叠',
      )
      return null
    }
  }
  return list
}

function readCenteredScale(
  id: string,
  name: string,
  raw: Record<string, any>,
  min: number,
  max: number,
): CenteredScale | null {
  const center = raw.center
  if (typeof center !== 'number' || !Number.isFinite(center) || center < min || center > max) {
    report(SCALE_FILE, `刻度 '${id}' 的 center 必须是 ${min}-${max} 内的数字`, '中性值，例如 50 或 0.5')
    return null
  }
  const maxDistance = Math.max(center - min, max - center)
  const neutralRadius = raw.neutral_radius
  if (typeof neutralRadius !== 'number' || !Number.isFinite(neutralRadius)
    || neutralRadius <= 0 || neutralRadius >= maxDistance) {
    report(SCALE_FILE, `刻度 '${id}' 的 neutral_radius 必须是 (0, ${maxDistance}) 内的数字`, '中性带半宽；必须小于到端点的最大距离')
    return null
  }
  const neutralLabel = typeof raw.neutral_label === 'string' && raw.neutral_label.trim()
    ? raw.neutral_label.trim()
    : ''
  if (!neutralLabel) {
    report(SCALE_FILE, `刻度 '${id}' 缺少 neutral_label`, '中性档的显示名（UI 可隐藏）')
    return null
  }
  const distances = raw.distances
  if (!Array.isArray(distances) || !distances.length
    || distances.some((v: unknown) => typeof v !== 'number' || !Number.isFinite(v))) {
    report(SCALE_FILE, `刻度 '${id}' 的 distances 必须是非空数字数组`, '例如 distances = [30, 50]')
    return null
  }
  for (let i = 0; i < distances.length; i++) {
    if (distances[i] <= neutralRadius) {
      report(SCALE_FILE, `刻度 '${id}' 的 distances[${i}] 必须大于 neutral_radius`, '距离从 neutral_radius 之后开始')
      return null
    }
    if (i > 0 && distances[i] <= distances[i - 1]) {
      report(SCALE_FILE, `刻度 '${id}' 的 distances 必须严格递增`, '低距离在前，高距离在后')
      return null
    }
  }
  if (distances[distances.length - 1] < maxDistance) {
    report(
      SCALE_FILE,
      `刻度 '${id}' 的最后一个距离 ${distances[distances.length - 1]} 未覆盖到端点距离 ${maxDistance}`,
      '最后一段距离必须 ≥ max(center-min, max-center)',
    )
    return null
  }
  const readLabels = (field: string): string[] | null => {
    const value = raw[field]
    if (!Array.isArray(value) || !value.length
      || value.some((l: unknown) => typeof l !== 'string' || !l.trim())) {
      report(SCALE_FILE, `刻度 '${id}' 的 ${field} 必须是非空字符串数组`, '每档一个标签；不足时沿用最后一个')
      return null
    }
    return value.map((l: string) => l.trim())
  }
  const lowLabels = readLabels('low_labels')
  if (!lowLabels) return null
  const highLabels = readLabels('high_labels')
  if (!highLabels) return null
  return {
    kind: 'centered',
    id,
    name,
    min,
    max,
    center,
    neutralLabel,
    neutralRadius,
    distances: [...distances] as number[],
    lowLabels,
    highLabels,
  }
}

const TUNING_FILE = 'clothing-tuning.toml'

const TUNING_KINDS: Record<keyof Tuning, 'number' | 'aggregate'> = {
  shapeWeight: 'number',
  fitSilhouette: 'number',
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
    scales: loadScales(rawTomlMap, modName),
    preference: loadPreferenceCatalog(rawTomlMap, modName),
    tuning: loadTuning(rawTomlMap, modName),
  }
}
