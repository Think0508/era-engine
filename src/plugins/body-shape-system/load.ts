// body-shape.toml 合并 + 结构/语义校验（owner: body-shape-system）。
import { errorReporter } from '../../core/error-reporter'
import type { LoadedMod, RawTomlMap } from '../../core/mod-types'
import { parseFile } from '../../core/mod-parse/shared'
import type { BodyShapeDef, BodyShapeTierDef } from './types'
import {
  deepMergePenis, mergeAcg, mergeBodyFat, mergeCircumference, mergeHeightFallback,
  mergeLeg, mergeMale, mergePenisFallback, mergePenisGeneration, mergePenisGrowth,
  mergePenisModel, mergeShape, mergeShoulder, mergeVagina, mergeWeight,
} from './merge'
import {
  PENIS_FALLBACK_NUM_KEYS, PENIS_TRAIT_KEYS, validateAcg, validateBodyFat, validateCircumference,
  validateFeatureGrowth, validateGeneration, validateHeight, validateLeg, validateMale,
  validateShape, validateShoulder, validateVagina, validateWeight,
} from './validate'

export function loadBodyShape(rawTomlMap: RawTomlMap, _mod: LoadedMod, modName: string): BodyShapeDef {
    const result: BodyShapeDef = {}
    let penisPath = 'body-shape.toml'
    let vaginaPath = 'body-shape.toml'
    let heightPath = 'body-shape.toml'
    let weightPath = 'body-shape.toml'
    let bodyFatPath = 'body-shape.toml'
    let shoulderPath = 'body-shape.toml'
    let circumferencePath = 'body-shape.toml'
    let legPath = 'body-shape.toml'
    let malePath = 'body-shape.toml'
    let acgPath = 'body-shape.toml'
    let shapePath = 'body-shape.toml'

    // 注释：收集 body-shape.toml 层（插件默认层 + mod 层），逐文件字段级合并。
    const paths = Object.keys(rawTomlMap).filter(p =>
      p.endsWith('/body-shape.toml') || p === `/mods/${modName}/definitions/body-shape.toml`)
    for (const path of paths) {
      const data = parseFile(path, rawTomlMap[path])
      const raw = data.body_shape
      if (raw === undefined) continue
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${path}: body-shape.toml 缺少 [body_shape] 段（或不是表）`)
      }
      if (raw.default_mode !== undefined) {
        if (raw.default_mode !== '写实' && raw.default_mode !== 'ACG') {
          throw new Error(`${path}: [body_shape] default_mode 仅支持 写实/ACG`)
        }
        result.default_mode = raw.default_mode
      }
      if (raw.sex_to_apply !== undefined) {
        if (raw.sex_to_apply !== 'female' && raw.sex_to_apply !== 'male') {
          throw new Error(`${path}: [body_shape] sex_to_apply 仅支持 female/male`)
        }
        result.sex_to_apply = raw.sex_to_apply
      }
      if (raw.default_anchor_age !== undefined) {
        if (typeof raw.default_anchor_age !== 'number' || !Number.isFinite(raw.default_anchor_age) || raw.default_anchor_age < 0) {
          throw new Error(`${path}: [body_shape] default_anchor_age 必须是 ≥ 0 的有限数字`)
        }
        result.default_anchor_age = raw.default_anchor_age
      }
      const projRaw = raw.projection
      if (projRaw !== undefined) {
        if (!projRaw || typeof projRaw !== 'object' || Array.isArray(projRaw)) {
          throw new Error(`${path}: [body_shape.projection] 必须是表`)
        }
        const prev: any = result.projection ?? {}
        const next: any = { ...prev }
        if (projRaw.support_ceiling !== undefined) {
          if (!['clamp', 'warn', 'off'].includes(projRaw.support_ceiling)) {
            throw new Error(`${path}: [body_shape.projection] support_ceiling 仅支持 clamp/warn/off`)
          }
          next.support_ceiling = projRaw.support_ceiling
        }
        if (projRaw.correlation !== undefined) {
          if (!['warn', 'clamp', 'off'].includes(projRaw.correlation)) {
            throw new Error(`${path}: [body_shape.projection] correlation 仅支持 warn/clamp/off`)
          }
          next.correlation = projRaw.correlation
        }
        if (projRaw.correlation_bust_height_max !== undefined) {
          if (typeof projRaw.correlation_bust_height_max !== 'number' || !Number.isFinite(projRaw.correlation_bust_height_max) || !(projRaw.correlation_bust_height_max > 0)) {
            throw new Error(`${path}: [body_shape.projection] correlation_bust_height_max 必须 > 0`)
          }
          next.correlation_bust_height_max = projRaw.correlation_bust_height_max
        }
        if (projRaw.correlation_bmi !== undefined) {
          const b = projRaw.correlation_bmi
          if (!Array.isArray(b) || b.length !== 2 || typeof b[0] !== 'number' || typeof b[1] !== 'number' || !(b[0] > 0 && b[0] < b[1])) {
            throw new Error(`${path}: [body_shape.projection] correlation_bmi 必须是 [lo, hi] 且 0 < lo < hi`)
          }
          next.correlation_bmi = [b[0], b[1]]
        }
        if (projRaw.limits !== undefined) {
          if (!projRaw.limits || typeof projRaw.limits !== 'object' || Array.isArray(projRaw.limits)) {
            throw new Error(`${path}: [body_shape.projection.limits] 必须是表`)
          }
          next.limits = { ...(prev.limits ?? {}) }
          for (const [channel, l] of Object.entries(projRaw.limits as Record<string, any>)) {
            if (!l || typeof l !== 'object' || Array.isArray(l)) {
              throw new Error(`${path}: [body_shape.projection.limits.${channel}] 必须是表`)
            }
            const merged = { ...(next.limits[channel] ?? {}) }
            if (l.plausible_max !== undefined) {
              if (typeof l.plausible_max !== 'number' || !Number.isFinite(l.plausible_max) || !(l.plausible_max > 0)) {
                throw new Error(`${path}: [body_shape.projection.limits.${channel}] plausible_max 必须 > 0`)
              }
              merged.plausible_max = l.plausible_max
            }
            if (l.warn_at !== undefined) {
              if (typeof l.warn_at !== 'number' || !Number.isFinite(l.warn_at) || l.warn_at < 0) {
                throw new Error(`${path}: [body_shape.projection.limits.${channel}] warn_at 必须 ≥ 0`)
              }
              merged.warn_at = l.warn_at
            }
            if (merged.plausible_max !== undefined && merged.warn_at !== undefined && !(merged.warn_at <= merged.plausible_max)) {
              throw new Error(`${path}: [body_shape.projection.limits.${channel}] 需满足 warn_at ≤ plausible_max`)
            }
            next.limits[channel] = merged
          }
        }
        result.projection = next
      }
      for (const dim of ['height', 'penis'] as const) {
        const dimRaw = raw[dim]
        if (dimRaw === undefined) continue
        if (!dimRaw || typeof dimRaw !== 'object' || Array.isArray(dimRaw)) {
          throw new Error(`${path}: [body_shape.${dim}] 必须是表`)
        }
        if (!dimRaw.tiers || typeof dimRaw.tiers !== 'object' || Array.isArray(dimRaw.tiers)) {
          throw new Error(`${path}: [body_shape.${dim}.tiers] 必须是表（档位名 → {min,max}）`)
        }
        if (dimRaw.sex !== undefined && dimRaw.sex !== 'female' && dimRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.${dim}] 的 sex 仅支持 female/male`)
        }
        const prev = result[dim] as any
        const tiers: Record<string, BodyShapeTierDef> = {}
        for (const [tierName, tierRaw] of Object.entries(dimRaw.tiers as Record<string, any>)) {
          if (!tierRaw || typeof tierRaw !== 'object' || Array.isArray(tierRaw) ||
              typeof tierRaw.min !== 'number' || typeof tierRaw.max !== 'number' ||
              !(tierRaw.min < tierRaw.max)) {
            throw new Error(`${path}: [body_shape.${dim}.tiers] 档 '${tierName}' 需含数字 min<max`)
          }
          tiers[tierName] = { min: tierRaw.min, max: tierRaw.max }
        }
        const merged: any = {
          ...(prev ?? {}),
          default: dimRaw.default !== undefined ? dimRaw.default : (prev?.default ?? ''),
          sex: dimRaw.sex !== undefined ? dimRaw.sex : prev?.sex,
          tiers: { ...(prev?.tiers ?? {}), ...tiers },
        }
        if (dim === 'penis') {
          if (dimRaw.model !== undefined) {
            merged.model = mergePenisModel(prev?.model, dimRaw.model, path)
            penisPath = path
          }
          if (dimRaw.fallback !== undefined) {
            merged.fallback = mergePenisFallback(prev?.fallback, dimRaw.fallback, path)
            penisPath = path
          }
          if (dimRaw.generation !== undefined) {
            merged.generation = mergePenisGeneration(prev?.generation, dimRaw.generation, path)
            penisPath = path
          }
          if (dimRaw.growth !== undefined) {
            merged.growth = mergePenisGrowth(prev?.growth, dimRaw.growth, path)
            penisPath = path
          }
        }
        if (dim === 'height') {
          if (dimRaw.fallback !== undefined) {
            merged.fallback = mergeHeightFallback(prev?.fallback, dimRaw.fallback, path)
            heightPath = path
          }
          if (dimRaw.generation !== undefined) {
            merged.generation = deepMergePenis(prev?.generation, dimRaw.generation)
            heightPath = path
          }
          if (dimRaw.growth !== undefined) {
            merged.growth = deepMergePenis(prev?.growth, dimRaw.growth)
            heightPath = path
          }
        }
        result[dim] = merged
      }

      // 注释：女性阴道（无 tiers）——独立段，不进入上面的档位循环。
      const vaginaRaw = raw.vagina
      if (vaginaRaw !== undefined) {
        if (!vaginaRaw || typeof vaginaRaw !== 'object' || Array.isArray(vaginaRaw)) {
          throw new Error(`${path}: [body_shape.vagina] 必须是表`)
        }
        if (vaginaRaw.sex !== undefined && vaginaRaw.sex !== 'female' && vaginaRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.vagina] 的 sex 仅支持 female/male`)
        }
        result.vagina = mergeVagina(result.vagina as any, vaginaRaw, path)
        vaginaPath = path
      }
      // 注释：女性体重（无 tiers）——独立段，不进入档位循环。
      const weightRaw = raw.weight
      if (weightRaw !== undefined) {
        if (!weightRaw || typeof weightRaw !== 'object' || Array.isArray(weightRaw)) {
          throw new Error(`${path}: [body_shape.weight] 必须是表`)
        }
        if (weightRaw.sex !== undefined && weightRaw.sex !== 'female' && weightRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.weight] 的 sex 仅支持 female/male`)
        }
        result.weight = mergeWeight(result.weight as any, weightRaw, path)
        weightPath = path
      }
      // 注释：女性体脂率（无 tiers）——独立段，不进入档位循环。
      const bodyFatRaw = raw.body_fat
      if (bodyFatRaw !== undefined) {
        if (!bodyFatRaw || typeof bodyFatRaw !== 'object' || Array.isArray(bodyFatRaw)) {
          throw new Error(`${path}: [body_shape.body_fat] 必须是表`)
        }
        if (bodyFatRaw.sex !== undefined && bodyFatRaw.sex !== 'female' && bodyFatRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.body_fat] 的 sex 仅支持 female/male`)
        }
        result.body_fat = mergeBodyFat(result.body_fat as any, bodyFatRaw, path)
        bodyFatPath = path
      }
      // 注释：女性肩宽（无 tiers）——独立段，不进入档位循环。
      const shoulderRaw = raw.shoulder
      if (shoulderRaw !== undefined) {
        if (!shoulderRaw || typeof shoulderRaw !== 'object' || Array.isArray(shoulderRaw)) {
          throw new Error(`${path}: [body_shape.shoulder] 必须是表`)
        }
        if (shoulderRaw.sex !== undefined && shoulderRaw.sex !== 'female' && shoulderRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.shoulder] 的 sex 仅支持 female/male`)
        }
        result.shoulder = mergeShoulder(result.shoulder as any, shoulderRaw, path)
        shoulderPath = path
      }

      const circumferenceRaw = raw.circumference
      if (circumferenceRaw !== undefined) {
        if (!circumferenceRaw || typeof circumferenceRaw !== 'object' || Array.isArray(circumferenceRaw)) {
          throw new Error(`${path}: [body_shape.circumference] 必须是表`)
        }
        if (circumferenceRaw.sex !== undefined && circumferenceRaw.sex !== 'female' && circumferenceRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.circumference] 的 sex 仅支持 female/male`)
        }
        result.circumference = mergeCircumference(result.circumference as any, circumferenceRaw, path)
        circumferencePath = path
      }

      const legRaw = raw.leg
      if (legRaw !== undefined) {
        if (!legRaw || typeof legRaw !== 'object' || Array.isArray(legRaw)) {
          throw new Error(`${path}: [body_shape.leg] 必须是表`)
        }
        if (legRaw.sex !== undefined && legRaw.sex !== 'female' && legRaw.sex !== 'male') {
          throw new Error(`${path}: [body_shape.leg] 的 sex 仅支持 female/male`)
        }
        result.leg = mergeLeg(result.leg as any, legRaw, path)
        legPath = path
      }

      const maleRaw = raw.male
      if (maleRaw !== undefined) {
        if (!maleRaw || typeof maleRaw !== 'object' || Array.isArray(maleRaw)) {
          throw new Error(`${path}: [body_shape.male] 必须是表`)
        }
        result.male = mergeMale(result.male as any, maleRaw, path)
        malePath = path
      }

      const acgRaw = raw.acg
      if (acgRaw !== undefined) {
        if (!acgRaw || typeof acgRaw !== 'object' || Array.isArray(acgRaw)) {
          throw new Error(`${path}: [body_shape.acg] 必须是表`)
        }
        result.acg = mergeAcg(result.acg as any, acgRaw, path)
        acgPath = path
      }

      const shapeRaw = raw.shape
      if (shapeRaw !== undefined) {
        if (!shapeRaw || typeof shapeRaw !== 'object' || Array.isArray(shapeRaw)) {
          throw new Error(`${path}: [body_shape.shape] 必须是表`)
        }
        result.shape = mergeShape(result.shape as any, shapeRaw, path)
        shapePath = path
      }
    }
    // 注释：阴茎 model/fallback 语义校验（合并后；结构类型已按文件校验）。
    const penis = result.penis
    if (penis) {
      const model: any = penis.model
      if (!model) {
        throw new Error(`${penisPath}: [body_shape.penis] 缺少 model 段（reference_state/anchor_normal_max/theoretical_max/length/girth）`)
      }
      for (const key of ['reference_state', 'anchor_normal_max', 'theoretical_max']) {
        if (typeof model[key] !== 'number' || !Number.isFinite(model[key])) {
          throw new Error(`${penisPath}: [body_shape.penis.model] ${key} 必须是有限数字`)
        }
      }
      if (!(model.reference_state > 0 && model.reference_state < model.anchor_normal_max && model.anchor_normal_max < model.theoretical_max)) {
        throw new Error(`${penisPath}: [body_shape.penis.model] 需满足 0 < reference_state(${model.reference_state}) < anchor_normal_max(${model.anchor_normal_max}) < theoretical_max(${model.theoretical_max})`)
      }
      for (const ch of ['length', 'girth']) {
        const c: any = model[ch]
        if (!c || typeof c !== 'object' || Array.isArray(c)) {
          throw new Error(`${penisPath}: [body_shape.penis.model.${ch}] 必须是表`)
        }
        for (const key of ['s0', 'k', 'n', 'super_delta']) {
          if (typeof c[key] !== 'number' || !Number.isFinite(c[key])) {
            throw new Error(`${penisPath}: [body_shape.penis.model.${ch}] ${key} 必须是有限数字`)
          }
        }
        if (!(c.s0 >= 0 && c.s0 < model.anchor_normal_max)) {
          throw new Error(`${penisPath}: [body_shape.penis.model.${ch}] s0 需满足 0 ≤ s0 < anchor_normal_max`)
        }
        if (!(c.k > 0)) throw new Error(`${penisPath}: [body_shape.penis.model.${ch}] k 必须 > 0`)
        if (!(c.n > 0)) throw new Error(`${penisPath}: [body_shape.penis.model.${ch}] n 必须 > 0`)
        if (!(c.super_delta >= 0)) throw new Error(`${penisPath}: [body_shape.penis.model.${ch}] super_delta 必须 ≥ 0`)
      }
      const fb: any = penis.fallback
      if (!fb) {
        throw new Error(`${penisPath}: [body_shape.penis] 缺少 fallback 段（定型基准长度/围度、两系数、最大硬度）`)
      }
      for (const key of PENIS_FALLBACK_NUM_KEYS) {
        if (typeof fb[key] !== 'number' || !Number.isFinite(fb[key])) {
          throw new Error(`${penisPath}: [body_shape.penis.fallback] ${key} 必须是有限数字`)
        }
      }
      if (!(fb.定型基准长度 > 0)) throw new Error(`${penisPath}: [body_shape.penis.fallback] 定型基准长度 必须 > 0`)
      if (!(fb.定型基准围度 > 0)) throw new Error(`${penisPath}: [body_shape.penis.fallback] 定型基准围度 必须 > 0`)
      if (!(fb.长度膨胀系数 >= 1)) throw new Error(`${penisPath}: [body_shape.penis.fallback] 长度膨胀系数 必须 ≥ 1`)
      if (!(fb.围度膨胀系数 >= 1)) throw new Error(`${penisPath}: [body_shape.penis.fallback] 围度膨胀系数 必须 ≥ 1`)
      if (!(fb.最大硬度 > 0)) throw new Error(`${penisPath}: [body_shape.penis.fallback] 最大硬度 必须 > 0`)
      for (const key of PENIS_TRAIT_KEYS) {
        if (!(fb[key] >= 0 && fb[key] <= 100)) {
          throw new Error(`${penisPath}: [body_shape.penis.fallback] ${key} 需在 [0, 100]`)
        }
      }
      if (penis.generation) validateGeneration(penis.generation, penisPath)
      if (penis.growth) validateFeatureGrowth(penis.growth, penisPath, 'penis', ['length', 'girth'])
    }

    const vagina = result.vagina
    if (vagina) validateVagina(vagina, vaginaPath)

    const height = result.height
    if (height) validateHeight(height, heightPath)

    const weight = result.weight
    if (weight) validateWeight(weight, weightPath)

    const bodyFat = result.body_fat
    if (bodyFat) validateBodyFat(bodyFat, bodyFatPath)

    const shoulder = result.shoulder
    if (shoulder) validateShoulder(shoulder, shoulderPath)

    const circumference = result.circumference
    if (circumference) validateCircumference(circumference, circumferencePath)

    const leg = result.leg
    if (leg) validateLeg(leg, legPath)

    const male = result.male
    if (male) validateMale(male, malePath)

    const acg = result.acg
    if (acg) validateAcg(acg, acgPath)
    if (result.default_mode === 'ACG' && !acg) {
      throw new Error(`${acgPath}: [body_shape] default_mode="ACG" 但缺少 [body_shape.acg] 段`)
    }

    const shape = result.shape
    if (shape) validateShape(shape, shapePath)

    // 注释：默认锚点年龄应 ≥ 所有 feature 的成熟年龄；否则缺省定型行为会与旧公式不同。
    if (result.default_anchor_age !== undefined) {
      const maturities: number[] = []
      const push = (g: any) => { if (g && typeof g.age_mature === 'number') maturities.push(g.age_mature) }
      push(result.height?.growth)
      push(result.weight?.growth)
      push(result.body_fat?.growth)
      push(result.shoulder?.growth)
      push(result.leg?.growth)
      push(result.penis?.growth)
      push(result.vagina?.growth)
      const acg: any = result.acg ?? {}
      push(acg.height?.growth)
      push(acg.weight?.growth)
      push(acg.body_fat?.growth)
      push(acg.shoulder?.growth)
      push(acg.leg?.growth)
      const maxMature = maturities.length ? Math.max(...maturities) : 0
      if (result.default_anchor_age < maxMature) {
        errorReporter.report({
          source: 'body-shape-system',
          severity: 'warning',
          message: `body-shape.toml default_anchor_age=${result.default_anchor_age} 小于最大 age_mature=${maxMature}；缺省行为将与旧公式不同`,
          suggestion: '把 default_anchor_age 设为 ≥ 最大成熟年龄，或显式给角色写定型年龄',
        })
      }
    }

    for (const dim of ['height', 'penis'] as const) {
      const dimDef = result[dim]
      if (!dimDef) continue
      const sorted = Object.entries(dimDef.tiers).sort((a, b) => a[1].min - b[1].min)
      // 默认档校验：缺失 → warning + 取最小下界档兜底
      if (!dimDef.default || !dimDef.tiers[dimDef.default]) {
        dimDef.default = sorted[0]?.[0] ?? ''
      }
      // 单调性校验：乱序 → warning（运行时仍按 min 排序，行为确定）
      for (let i = 1; i < sorted.length; i++) {
        if (!(sorted[i - 1][1].min < sorted[i][1].min)) {
          errorReporter.report({
            source: 'body-shape-system',
            severity: 'warning',
            message: `body-shape.toml [body_shape.${dim}] 档位区间非严格递增（${sorted[i - 1][0]}→${sorted[i][0]}），已按 min 排序处理`,
          })
          break
        }
      }
      // 连续性校验：相邻档区间出现空隙（上一档 max < 下一档 min）→ warning。
      // 空隙内的数值没有档归属，tierOf 会静默收边到末档——作者应保持区间连续。
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i - 1][1].max < sorted[i][1].min) {
          errorReporter.report({
            source: 'body-shape-system',
            severity: 'warning',
            message: `body-shape.toml [body_shape.${dim}] 档位区间存在空隙（${sorted[i - 1][0]} max=${sorted[i - 1][1].max} < ${sorted[i][0]} min=${sorted[i][1].min}），空隙内数值将静默收边到末档，建议区间连续`,
          })
        }
      }
    }
    return result
}
