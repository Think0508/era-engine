// body-shape-system 运行时数值库（2026-12-10 从 index.ts 拆出）。
// 拥有：定义构建后的各维度 runtime、按性别/模式分派、生成与读取辅助。
// 不拥有：条件代理路径（resolve-path.ts）与插件 API 注册（index.ts）。

import { entitySystem } from '../../core/entity-system'
import { ATTR } from '../../core/entity-utils'
import { eventBus } from '../../core/event-bus'
import { errorReporter } from '../../core/error-reporter'
import { getDefinition } from '../../core/definition-registry'
import type { BodyShapeAcgDef, BodyShapeBodyFatDef, BodyShapeCircumferenceDef, BodyShapeDef, BodyShapeHeightDef, BodyShapeLegDef, BodyShapeMaleDef, BodyShapePenisDimDef, BodyShapeShapeDef, BodyShapeShoulderDef, BodyShapeVaginaDef, BodyShapeWeightDef, FeatureGrowthDef } from './types'
import type { FeatureStateModel } from './formula'
import * as penis from './penis'
import * as vagina from './vagina'
import * as shape from './shape'
import * as height from './height'
import * as weight from './weight'
import * as bodyFat from './body-fat'
import * as shoulder from './shoulder'
import * as circumference from './circumference'
import * as leg from './leg'
import * as generate from './generate'
import * as acg from './acg'
import { projectFeature, readAnchorAge, readCeiling, readGrowthMode, type GrowthMode, type GrowthPolicyConfig } from './growth-policy'
import { diagnoseBodyShape, snapshotValues, type ProjectionDiagnostic } from './diagnostics'

export const BUST = '胸围'
export const HIP = '臀围'
export const HEIGHT = '身高'
export const FEMALE = 2
export const MALE = 1

let built = false
let penisRuntime: penis.PenisRuntime | null = null
let vaginaRuntime: vagina.VaginaRuntime | null = null
let heightRuntime: height.HeightRuntime | null = null
let weightRuntime: weight.WeightRuntime | null = null
let bodyFatRuntime: bodyFat.BodyFatRuntime | null = null
let shoulderRuntime: shoulder.ShoulderRuntime | null = null
let circumferenceRuntime: circumference.CircumferenceRuntime | null = null
let legRuntime: leg.LegRuntime | null = null
// 女性形状分类（胸型/八字奶/阴唇形状）——写实/ACG 共用；无成长
let shapeRuntime: shape.ShapeRuntime | null = null
// 男性四量（独立段；按角色性别分派；女性段零改动）
let maleHeightRuntime: height.HeightRuntime | null = null
let maleWeightRuntime: weight.WeightRuntime | null = null
let maleBodyFatRuntime: bodyFat.BodyFatRuntime | null = null
let maleShoulderRuntime: shoulder.ShoulderRuntime | null = null
// ACG 女角色（独立段；按模式分派；写实段零改动；阴道复用女性 runtime）
let acgDef: BodyShapeAcgDef | null = null
let defaultMode: '写实' | 'ACG' = '写实'
let growthPolicyConfig: GrowthPolicyConfig = { defaultAnchorAge: 18, limits: {} }
let acgHeightRuntime: height.HeightRuntime | null = null
let acgWeightRuntime: weight.WeightRuntime | null = null
let acgBodyFatRuntime: bodyFat.BodyFatRuntime | null = null
let acgShoulderRuntime: shoulder.ShoulderRuntime | null = null
let acgCircumferenceRuntime: circumference.CircumferenceRuntime | null = null
let acgLegRuntime: leg.LegRuntime | null = null
let rootSexValue: number = FEMALE

export function buildDims(): void {
  const def: BodyShapeDef | undefined = getDefinition<BodyShapeDef>('body_shape')
  rootSexValue = def?.sex_to_apply === 'male' ? MALE : FEMALE
  acgDef = def?.acg ?? null
  defaultMode = def?.default_mode === 'ACG' ? 'ACG' : '写实'
  const anchor = def?.default_anchor_age
  growthPolicyConfig = {
    defaultAnchorAge: typeof anchor === 'number' && Number.isFinite(anchor) && anchor >= 0 ? anchor : 18,
    limits: Object.fromEntries(
      Object.entries(def?.projection?.limits ?? {}).map(([channel, l]) => [
        channel,
        { plausibleMax: l?.plausible_max, warnAt: l?.warn_at },
      ]),
    ),
    correlationBustHeightMax: def?.projection?.correlation_bust_height_max,
    correlationBmi: def?.projection?.correlation_bmi,
  }

  // 注释：女性身高——定型基准 + 随机/成长；与阴茎/阴道独立 runtime。
  const h: BodyShapeHeightDef | undefined = def?.height
  if (!h?.tiers || !h.fallback) {
    heightRuntime = null
  } else {
    const entries = (Object.entries(h.tiers) as [string, { min: number; max: number }][])
      .filter(([, t]) => !!t && typeof t.min === 'number' && typeof t.max === 'number')
      .sort((a, b) => a[1].min - b[1].min)
    const tierBy = new Map<string, { min: number; max: number }>()
    for (const [name, t] of entries) tierBy.set(name, { min: t.min, max: t.max })
    const names = entries.map(([name]) => name)
    heightRuntime = {
      sexValue: h.sex === 'male' ? MALE : h.sex === 'female' ? FEMALE : rootSexValue,
      fallback: h.fallback.定型基准身高,
      generation: h.generation,
      growth: h.growth,
      growthPolicy: growthPolicyConfig,
      names,
      tierBy,
      defaultTier: h.default && h.tiers[h.default] ? h.default : (names[0] ?? ''),
    }
  }

  // 注释：女性体重——定型基准 + 随机/成长；不耦合身高/BMI/体脂率。
  const wt: BodyShapeWeightDef | undefined = def?.weight
  if (!wt?.fallback) {
    weightRuntime = null
  } else {
    weightRuntime = {
      sexValue: wt.sex === 'male' ? MALE : FEMALE,
      fallback: wt.fallback.定型基准体重,
      generation: wt.generation,
      growth: wt.growth,
      growthPolicy: growthPolicyConfig,
    }
  }

  // 注释：女性体脂率——定型基准 + 随机/成长；独立于身高/体重。
  const bf: BodyShapeBodyFatDef | undefined = def?.body_fat
  if (!bf?.fallback) {
    bodyFatRuntime = null
  } else {
    bodyFatRuntime = {
      sexValue: bf.sex === 'male' ? MALE : FEMALE,
      fallback: bf.fallback.定型基准体脂率,
      generation: bf.generation,
      growth: bf.growth,
      growthPolicy: growthPolicyConfig,
    }
  }

  // 注释：女性肩宽——定型基准 + 随机/成长；独立生成，肩宽比派生。
  const sh: BodyShapeShoulderDef | undefined = def?.shoulder
  if (!sh?.fallback) {
    shoulderRuntime = null
  } else {
    shoulderRuntime = {
      sexValue: sh.sex === 'male' ? MALE : FEMALE,
      fallback: sh.fallback.定型基准肩宽,
      generation: sh.generation,
      growth: sh.growth,
      growthPolicy: growthPolicyConfig,
    }
  }

  // 注释：女性围度（独立算法库）——不影响旧 chest/hip 静态维度链路。
  const ci: BodyShapeCircumferenceDef | undefined = def?.circumference
  if (!ci?.fallback || !ci.generation || !ci.d || !ci.child) {
    circumferenceRuntime = null
  } else {
    circumferenceRuntime = {
      sexValue: ci.sex === 'male' ? MALE : ci.sex === 'female' ? FEMALE : rootSexValue,
      fallback: { ...ci.fallback },
      generation: ci.generation,
      d: ci.d,
      child: ci.child,
      growthPolicy: growthPolicyConfig,
    }
  }

  // 注释：女性腿长——身高锚点 × 腿身比；与四量/围度独立。
  const lg: BodyShapeLegDef | undefined = def?.leg
  if (!lg?.fallback) {
    legRuntime = null
  } else {
    legRuntime = {
      sexValue: lg.sex === 'male' ? MALE : lg.sex === 'female' ? FEMALE : rootSexValue,
      fallback: lg.fallback.定型基准腿长,
      generation: lg.generation,
      growth: lg.growth,
      growthPolicy: growthPolicyConfig,
    }
  }

  // 注释：男性四量——独立段；按角色性别分派；身高档位沿用女性共享 tier 表。
  maleHeightRuntime = null
  maleWeightRuntime = null
  maleBodyFatRuntime = null
  maleShoulderRuntime = null
  const male: BodyShapeMaleDef | undefined = def?.male
  if (male) {
    const mh: any = male.height
    if (mh?.fallback) {
      const tierBy = new Map<string, { min: number; max: number }>()
      if (heightRuntime) {
        for (const [name, t] of heightRuntime.tierBy) tierBy.set(name, t)
      }
      maleHeightRuntime = {
        sexValue: MALE,
        fallback: mh.fallback.定型基准身高,
        generation: mh.generation,
        growth: mh.growth,
        growthPolicy: growthPolicyConfig,
        names: heightRuntime?.names ?? [],
        tierBy,
        defaultTier: heightRuntime?.defaultTier ?? '',
      }
    }
    const mw: any = male.weight
    if (mw?.fallback) {
      maleWeightRuntime = {
        sexValue: MALE,
        fallback: mw.fallback.定型基准体重,
        generation: mw.generation,
        growth: mw.growth,
        growthPolicy: growthPolicyConfig,
      }
    }
    const mb: any = male.body_fat
    if (mb?.fallback) {
      maleBodyFatRuntime = {
        sexValue: MALE,
        fallback: mb.fallback.定型基准体脂率,
        generation: mb.generation,
        growth: mb.growth,
        growthPolicy: growthPolicyConfig,
      }
    }
    const ms: any = male.shoulder
    if (ms?.fallback) {
      maleShoulderRuntime = {
        sexValue: MALE,
        fallback: ms.fallback.定型基准肩宽,
        generation: ms.generation,
        growth: ms.growth,
        growthPolicy: growthPolicyConfig,
      }
    }
  }

  // 注释：ACG 女角色——独立段；按模式分派；写实段零改动；阴道复用女性 runtime。
  acgHeightRuntime = null
  acgWeightRuntime = null
  acgBodyFatRuntime = null
  acgShoulderRuntime = null
  acgCircumferenceRuntime = null
  acgLegRuntime = null
  const a = def?.acg
  if (a) {
    const ah: any = a.height
    if (ah?.tiers && ah.fallback) {
      const entries = (Object.entries(ah.tiers) as [string, { min: number; max: number }][])
        .filter(([, t]) => !!t && typeof t.min === 'number' && typeof t.max === 'number')
        .sort((x, y) => x[1].min - y[1].min)
      const tierBy = new Map<string, { min: number; max: number }>()
      for (const [name, t] of entries) tierBy.set(name, { min: t.min, max: t.max })
      const names = entries.map(([name]) => name)
      acgHeightRuntime = {
        sexValue: FEMALE,
        mode: 'ACG',
        fallback: ah.fallback.定型基准身高,
        generation: ah.generation,
        growth: ah.growth,
        growthPolicy: growthPolicyConfig,
        names,
        tierBy,
        defaultTier: ah.default && ah.tiers[ah.default] ? ah.default : (names[0] ?? ''),
      }
    }
    const aw: any = a.weight
    if (aw?.fallback) {
      acgWeightRuntime = {
        sexValue: FEMALE,
        mode: 'ACG',
        fallback: aw.fallback.定型基准体重,
        growth: aw.growth,
        growthPolicy: growthPolicyConfig,
      }
    }
    const af: any = a.body_fat
    if (af?.fallback) {
      acgBodyFatRuntime = {
        sexValue: FEMALE,
        mode: 'ACG',
        fallback: af.fallback.定型基准体脂率,
        growth: af.growth,
        growthPolicy: growthPolicyConfig,
      }
    }
    const as: any = a.shoulder
    if (as?.fallback) {
      acgShoulderRuntime = {
        sexValue: FEMALE,
        mode: 'ACG',
        fallback: as.fallback.定型基准肩宽,
        generation: as.generation,
        growth: as.growth,
        growthPolicy: growthPolicyConfig,
      }
    }
    const ac: any = a.circumference
    if (ac?.fallback && ac.child) {
      acgCircumferenceRuntime = {
        sexValue: FEMALE,
        mode: 'ACG',
        fallback: { ...ac.fallback },
        child: ac.child,
        growthPolicy: growthPolicyConfig,
      }
    }
    const al: any = a.leg
    if (al?.fallback) {
      acgLegRuntime = {
        sexValue: FEMALE,
        mode: 'ACG',
        fallback: al.fallback.定型基准腿长,
        generation: al.generation,
        growth: al.growth,
        growthPolicy: growthPolicyConfig,
      }
    }
  }

  // 注释：女性形状分类（胸型/八字奶/阴唇形状）——写实/ACG 共用同一 runtime，不复制到 ACG 段。
  // 出生或生成即定，无 growth 段：任意年龄都等于 authored 值。
  const shp: BodyShapeShapeDef | undefined = def?.shape
  if (!shp?.fallback) {
    shapeRuntime = null
  } else {
    shapeRuntime = {
      sexValue: shp.sex === 'male' ? MALE : FEMALE,
      fallback: { ...shp.fallback },
      generation: shp.generation,
    }
  }

  const p: BodyShapePenisDimDef | undefined = def?.penis
  if (!p?.tiers || !p.model || !p.fallback) {
    penisRuntime = null
  } else {
    const entries = (Object.entries(p.tiers) as [string, { min: number; max: number }][])
      .filter(([, t]) => !!t && typeof t.min === 'number' && typeof t.max === 'number')
      .sort((a, b) => a[1].min - b[1].min)
    const tierBy = new Map<string, { min: number; max: number }>()
    for (const [name, t] of entries) tierBy.set(name, { min: t.min, max: t.max })
    const names = entries.map(([name]) => name)
    const model: FeatureStateModel = {
      reference: p.model.reference_state,
      anchor: p.model.anchor_normal_max,
      theory: p.model.theoretical_max,
      length: {
        s0: p.model.length.s0,
        k: p.model.length.k,
        n: p.model.length.n,
        superDelta: p.model.length.super_delta,
      },
      girth: {
        s0: p.model.girth.s0,
        k: p.model.girth.k,
        n: p.model.girth.n,
        superDelta: p.model.girth.super_delta,
      },
    }
    penisRuntime = {
      sexValue: p.sex === 'female' ? FEMALE : MALE,
      tier: {
        names,
        tierBy,
        defaultTier: p.default && p.tiers[p.default] ? p.default : (names[0] ?? ''),
      },
      model,
      fallback: { ...p.fallback },
      growth: p.growth,
      generation: p.generation,
      growthPolicy: growthPolicyConfig,
    }
  }

  // 注释：女性阴道——与阴茎独立 runtime；成长阈值只读自己的 vagina.growth（12 岁）。
  const v: BodyShapeVaginaDef | undefined = def?.vagina
  if (!v?.fallback) {
    vaginaRuntime = null
  } else {
    vaginaRuntime = {
      sexValue: v.sex === 'male' ? MALE : FEMALE,
      fallback: { ...v.fallback },
      generation: v.generation,
      growth: v.growth,
      innerRatio: v.inner_ratio ?? 1.08,
      outerRatio: v.outer_ratio ?? 0.87,
      growthPolicy: growthPolicyConfig,
    }
  }
  built = true
}

export function getHeight(): height.HeightRuntime | null {
  if (!built) buildDims()
  return heightRuntime
}

export function getCircumference(): circumference.CircumferenceRuntime | null {
  if (!built) buildDims()
  return circumferenceRuntime
}

export function getLeg(): leg.LegRuntime | null {
  if (!built) buildDims()
  return legRuntime
}

// 男/女分派：角色 性别 1=男 2=女；男段缺失时回退女性（默认装配下男段存在）。
export function sexOf(char: any): number | null {
  const s = char?.base?.['性别']
  return typeof s === 'number' ? s : null
}

// 写实/ACG 分派：角色 body_shape.模式 覆盖 mod default_mode；缺省写实。
export function modeOf(char: any): '写实' | 'ACG' {
  if (!built) buildDims()
  const m = char?.body_shape?.模式
  if (m === '写实' || m === 'ACG') return m
  return defaultMode
}

export function isAcgFemale(char: any): boolean {
  return sexOf(char) === FEMALE && modeOf(char) === 'ACG'
}

export function readBaseAge(char: any): number | null {
  const raw = char?.base?.['年龄'] ?? char?.base?.age
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

export function getMaleHeight(): height.HeightRuntime | null {
  if (!built) buildDims()
  return maleHeightRuntime
}

export function getMaleWeight(): weight.WeightRuntime | null {
  if (!built) buildDims()
  return maleWeightRuntime
}

export function getMaleBodyFat(): bodyFat.BodyFatRuntime | null {
  if (!built) buildDims()
  return maleBodyFatRuntime
}

export function getMaleShoulder(): shoulder.ShoulderRuntime | null {
  if (!built) buildDims()
  return maleShoulderRuntime
}

export function heightFor(char: any): height.HeightRuntime | null {
  if (!built) buildDims()
  if (sexOf(char) === MALE) return maleHeightRuntime
  if (modeOf(char) === 'ACG' && acgHeightRuntime) return acgHeightRuntime
  return heightRuntime
}

export function weightFor(char: any): weight.WeightRuntime | null {
  if (!built) buildDims()
  if (sexOf(char) === MALE) return maleWeightRuntime
  if (modeOf(char) === 'ACG' && acgWeightRuntime) return acgWeightRuntime
  return weightRuntime
}

export function bodyFatFor(char: any): bodyFat.BodyFatRuntime | null {
  if (!built) buildDims()
  if (sexOf(char) === MALE) return maleBodyFatRuntime
  if (modeOf(char) === 'ACG' && acgBodyFatRuntime) return acgBodyFatRuntime
  return bodyFatRuntime
}

export function shoulderFor(char: any): shoulder.ShoulderRuntime | null {
  if (!built) buildDims()
  if (sexOf(char) === MALE) return maleShoulderRuntime
  if (modeOf(char) === 'ACG' && acgShoulderRuntime) return acgShoulderRuntime
  return shoulderRuntime
}

export function circumferenceFor(char: any): circumference.CircumferenceRuntime | null {
  if (!built) buildDims()
  if (modeOf(char) === 'ACG' && acgCircumferenceRuntime) return acgCircumferenceRuntime
  return circumferenceRuntime
}

export function legFor(char: any): leg.LegRuntime | null {
  if (!built) buildDims()
  if (modeOf(char) === 'ACG' && acgLegRuntime) return acgLegRuntime
  return legRuntime
}

export function heightRuntimeBySex(sex?: 'female' | 'male', mode?: '写实' | 'ACG'): height.HeightRuntime | null {
  if (!built) buildDims()
  if (mode === 'ACG') return sex === 'male' ? null : acgHeightRuntime
  return sex === 'male' ? maleHeightRuntime : heightRuntime
}

export function weightRuntimeBySex(sex?: 'female' | 'male', mode?: '写实' | 'ACG'): weight.WeightRuntime | null {
  if (!built) buildDims()
  if (mode === 'ACG') return sex === 'male' ? null : acgWeightRuntime
  return sex === 'male' ? maleWeightRuntime : weightRuntime
}

export function bodyFatRuntimeBySex(sex?: 'female' | 'male', mode?: '写实' | 'ACG'): bodyFat.BodyFatRuntime | null {
  if (!built) buildDims()
  if (mode === 'ACG') return sex === 'male' ? null : acgBodyFatRuntime
  return sex === 'male' ? maleBodyFatRuntime : bodyFatRuntime
}

export function shoulderRuntimeBySex(sex?: 'female' | 'male', mode?: '写实' | 'ACG'): shoulder.ShoulderRuntime | null {
  if (!built) buildDims()
  if (mode === 'ACG') return sex === 'male' ? null : acgShoulderRuntime
  return sex === 'male' ? maleShoulderRuntime : shoulderRuntime
}

export function getPenis(): penis.PenisRuntime | null {
  if (!built) buildDims()
  return penisRuntime
}

export function getVagina(): vagina.VaginaRuntime | null {
  if (!built) buildDims()
  return vaginaRuntime
}

export function getShape(): shape.ShapeRuntime | null {
  if (!built) buildDims()
  return shapeRuntime
}

// 形状分类按角色性别分派（默认女）；写实/ACG 同一 runtime。
export function shapeFor(char: any): shape.ShapeRuntime | null {
  if (!built) buildDims()
  if (!shapeRuntime || !shape.isApplicable(char, shapeRuntime)) return null
  return shapeRuntime
}

export function canonicalMetrics(char: any): circumference.CircumferenceMetrics | null {
  const r = circumferenceFor(char)
  if (!r || !circumference.isApplicable(char, r)) return null
  return circumference.getMetrics(char, r)
}

// 注释：胸/臀数值唯一来源 = body_shape.围度.胸围/臀围 当前值；不再派生/写旧天赋档位。
export function getBustValue(charId: string): number | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  const m = canonicalMetrics(char)
  if (!m) return null
  return m.胸围.当前
}

export function getHipValue(charId: string): number | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  const m = canonicalMetrics(char)
  if (!m) return null
  return m.臀围.当前
}

export function setBustValue(charId: string, cm: number): number | null {
  if (typeof cm !== 'number' || !Number.isFinite(cm) || cm <= 0) return null
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  const r = circumferenceFor(char)
  if (!r || !circumference.isApplicable(char, r)) return null
  const m = circumference.getMetrics(char, r)
  if (!m) return null
  const cup = Math.max(0, cm - m.下胸围.当前)
  const age = generate.effectiveAgeFor(char, modeOf(char), 'cup')
  const base = circumference.setCurrent(char, { 罩杯差: cup }, age, r)
  if (!base) return null
  eventBus.emit('character:changed', { id: charId })
  return circumference.getCurrent(char, '胸围', r)
}

export function setHipValue(charId: string, cm: number): number | null {
  if (typeof cm !== 'number' || !Number.isFinite(cm) || cm <= 0) return null
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  const r = circumferenceFor(char)
  if (!r || !circumference.isApplicable(char, r)) return null
  const m = circumference.getMetrics(char, r)
  if (!m) return null
  const age = generate.effectiveAgeFor(char, modeOf(char), 'hip')
  const base = circumference.setCurrent(char, { 臀围: cm }, age, r)
  if (!base) return null
  eventBus.emit('character:changed', { id: charId })
  return circumference.getCurrent(char, '臀围', r)
}

// 长大/缩小原语（胸/臀）——canonical 增量写入口
export function adjustBustHip(charId: string, dimKey: 'bust' | 'hip', delta: number): number | null {
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return null
  const old = dimKey === 'bust' ? getBustValue(charId) : getHipValue(charId)
  if (old === null) return null
  const next = Math.max(0, old + delta)
  if (next === old) return old
  const value = dimKey === 'bust' ? setBustValue(charId, next) : setHipValue(charId, next)
  if (value === null) return null
  if (value === old) return old
  eventBus.emit('body-shape:adjusted', {
    id: charId,
    dim: dimKey,
    delta: value - old,
    old,
    value,
  })
  return value
}

export function sampleGeneratedPenis(
  r: penis.PenisRuntime | null,
  options?: generate.GeneratePenisOptions,
): generate.GeneratedPenis | null {
  if (!r?.generation) {
    errorReporter.report({
      source: 'body-shape-system',
      severity: 'warning',
      message: 'generatePenis: 未配置 [body_shape.penis.generation]',
    })
    return null
  }
  try {
    return generate.samplePenis(r.generation, r.model, r.growth, options ?? {})
  } catch (err) {
    errorReporter.report({
      source: 'body-shape-system',
      severity: 'warning',
      message: `generatePenis 失败：${err instanceof Error ? err.message : String(err)}`,
    })
    return null
  }
}

export function sampleGeneratedVagina(
  r: vagina.VaginaRuntime | null,
  options?: generate.GenerateVaginaOptions,
): generate.GeneratedVagina | null {
  if (!r?.generation) {
    errorReporter.report({
      source: 'body-shape-system',
      severity: 'warning',
      message: 'generateVagina: 未配置 [body_shape.vagina.generation]',
    })
    return null
  }
  try {
    return generate.sampleVagina(r.generation, r.growth, { inner: r.innerRatio, outer: r.outerRatio }, options ?? {})
  } catch (err) {
    errorReporter.report({
      source: 'body-shape-system',
      severity: 'warning',
      message: `generateVagina 失败：${err instanceof Error ? err.message : String(err)}`,
    })
    return null
  }
}

// 注释：形状分类生成（胸型/八字奶/阴唇形状）——无年龄输入：不参与成长。
export function sampleShapeFor(
  options?: { only?: readonly shape.ShapeKey[]; rng?: () => number },
): Partial<shape.ShapeAuthored> | null {
  const r = getShape()
  if (!r) {
    errorReporter.report({
      source: 'body-shape-system',
      severity: 'warning',
      message: 'generateShape: 未配置 [body_shape.shape]',
    })
    return null
  }
  return shape.sampleShapeKeys(r.generation, r.fallback, options?.only, options?.rng)
}

// 注释：把随机形状写入角色；only 只写指定键（避免局部生成覆盖其他已定值）。
export function applyGeneratedShapeImpl(
  charId: string,
  options?: { only?: readonly shape.ShapeKey[]; emit?: boolean },
): shape.ShapeMetrics | null {
  const char = entitySystem.get('character', charId) as any
  const r = shapeFor(char)
  if (!char || !r) return null
  const generated = shape.sampleShapeKeys(r.generation, r.fallback, options?.only)
  const m = shape.setBase(char, r, generated)
  if (m && options?.emit !== false) eventBus.emit('character:changed', { id: charId })
  return m
}

// 注释：围度生成——读该角色的四量定型基准（身高/体重/体脂率%/肩宽 cm）→ 独立围度算法库。
export function sampleGeneratedCircumference(
  char: any,
  r: circumference.CircumferenceRuntime,
  options?: { age?: number | null },
): circumference.GeneratedCircumference | null {
  if (!circumference.isApplicable(char, r)) return null
  const rh = heightFor(char)
  const rw = weightFor(char)
  const rb = bodyFatFor(char)
  const rs = shoulderFor(char)
  if (!rh || !rw || !rb || !rs) {
    errorReporter.report({
      source: 'body-shape-system',
      severity: 'warning',
      message: 'generateCircumference: 缺少四量 runtime（身高/体重/体脂率/肩宽）',
    })
    return null
  }
  const H = height.getHeightBase(char, rh)
  const W = weight.getWeightBase(char, rw)
  const B = bodyFat.getBodyFatBase(char, rb)
  const S = shoulder.getShoulderBase(char, rs, rh)
  if (H === null || W === null || B === null || S === null) return null
  if (modeOf(char) === 'ACG' && acgDef?.circumference?.generation && acgDef.circumference.d) {
    const res = acg.sampleAcgCircumference(
      acgDef.circumference.generation,
      acgDef.circumference.d,
      { height: H, weight: W, bfpPercent: B, shoulder: S },
    )
    return {
      年龄: options?.age ?? null,
      ...res.base,
      胸围: res.base.下胸围 + Math.max(res.base.罩杯差, 0),
      rejected: res.rejected,
    }
  }
  return circumference.generateCircumference(
    r,
    { height: H, weight: W, bfpPercent: B, shoulder: S },
    options ?? {},
  )
}

// 围度 adjust 的 dimKey → 字段。
/** mod 切换/热更新后清空维度运行时（下次 buildDims 重建）。 */
export function resetDims(): void {
  built = false
  penisRuntime = null
  vaginaRuntime = null
  heightRuntime = null
  weightRuntime = null
  bodyFatRuntime = null
  shoulderRuntime = null
  circumferenceRuntime = null
  legRuntime = null
  shapeRuntime = null
  maleHeightRuntime = null
  maleWeightRuntime = null
  maleBodyFatRuntime = null
  maleShoulderRuntime = null
  acgDef = null
  acgHeightRuntime = null
  acgWeightRuntime = null
  acgBodyFatRuntime = null
  acgShoulderRuntime = null
  acgCircumferenceRuntime = null
  acgLegRuntime = null
}

export const CIRC_ADJUST: Record<string, circumference.CircumferenceField> = {
  circumference_under: '下胸围',
  circumference_cup: '罩杯差',
  circumference_waist: '腰围',
  circumference_hip: '臀围',
  circumference_thigh: '大腿围',
  circumference_proj: '臀凸比',
}

// 注释：腿长生成——读该角色的身高定型基准；D_leg/腿身比在 leg.generate 内。
export function sampleGeneratedLeg(
  char: any,
  r: leg.LegRuntime,
  options?: { age?: number | null },
): leg.GeneratedLeg | null {
  const rh = heightFor(char)
  if (!rh) return null
  const H = height.getHeightBase(char, rh)
  if (H === null) return null
  return leg.generate(r, H, options ?? {})
}

// 注释：男性 BMI/BFP 软联合校验（工程性约束，不是生理定律）。
// BMI<18.5 且 BFP>30 → 低体重高体脂；BMI>30 且 BFP<15 → 高体重极低体脂。
export type MaleCompositionVerdict = 'ok' | 'low-bmi-high-bfp' | 'high-bmi-low-bfp'

export function checkMaleComposition(height: number, weight: number, bfpPercent: number): MaleCompositionVerdict {
  if (!Number.isFinite(height) || !Number.isFinite(weight) || !Number.isFinite(bfpPercent)) return 'ok'
  if (!(height > 0) || !(weight > 0)) return 'ok'
  const bmi = weight / Math.pow(height / 100, 2)
  if (bmi < 18.5 && bfpPercent > 30) return 'low-bmi-high-bfp'
  if (bmi > 30 && bfpPercent < 15) return 'high-bmi-low-bfp'
  return 'ok'
}

export interface GeneratedMaleInitials {
  定型基准身高: number
  定型基准体重: number
  定型基准体脂率: number
  定型基准肩宽: number
  rejected?: MaleCompositionVerdict
}

// 注释：男性四量组合生成——身高/体重/体脂率联合抽，肩宽独立抽一次；
// BMI/BFP 违规时重抽身高/体重/体脂率（最多 20 次），最终写四个定型基准。
export function generateMaleInitialsImpl(
  charId: string,
  options?: { age?: number | null },
): GeneratedMaleInitials | null {
  const char = entitySystem.get('character', charId) as any
  const rh = getMaleHeight()
  const rw = getMaleWeight()
  const rb = getMaleBodyFat()
  const rs = getMaleShoulder()
  if (!char || sexOf(char) !== MALE || !rh || !rw || !rb || !rs) return null
  const age = options?.age
  const gs = shoulder.generate(rs, { age })
  if (!gs) return null
  let h = 0
  let w = 0
  let b = 0
  let rejected: MaleCompositionVerdict | undefined
  for (let i = 0; i < 20; i++) {
    const gh = height.generate(rh, { age })
    const gw = weight.generate(rw, { age })
    const gb = bodyFat.generate(rb, { age })
    if (!gh || !gw || !gb) return null
    h = gh.定型基准身高
    w = gw.定型基准体重
    b = gb.定型基准体脂率
    rejected = checkMaleComposition(h, w, b)
    if (rejected === 'ok') break
  }
  const mh = height.setBase(char, rh, h)
  const mw = weight.setBase(char, rw, w)
  const mb = bodyFat.setBase(char, rb, b)
  const ms = shoulder.setBase(char, rs, gs.定型基准肩宽, heightFor(char))
  if (!mh || !mw || !mb || !ms) return null
  eventBus.emit('character:changed', { id: charId })
  return {
    定型基准身高: h,
    定型基准体重: w,
    定型基准体脂率: b,
    定型基准肩宽: gs.定型基准肩宽,
    rejected: rejected === 'ok' ? undefined : rejected,
  }
}

export interface GeneratedAcgInitials extends acg.GeneratedAcgInitials {
  模式: 'ACG'
}

export function readAcgTiming(char: any): acg.AcgTimingValues {
  const g = char?.body_shape?.发育偏移
  const b = char?.body_shape?.胸臀偏移
  return {
    发育偏移: typeof g === 'number' && Number.isFinite(g) ? Math.max(0, g) : 0,
    胸臀偏移: typeof b === 'number' && Number.isFinite(b) ? Math.max(0, b) : 0,
  }
}

export function getShapeModeValue(charId: string): '写实' | 'ACG' | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  return modeOf(char)
}

export function setShapeModeValue(charId: string, mode: '写实' | 'ACG'): '写实' | 'ACG' | null {
  if (mode !== '写实' && mode !== 'ACG') return null
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  if (!char.body_shape || typeof char.body_shape !== 'object') char.body_shape = {}
  char.body_shape.模式 = mode
  eventBus.emit('character:changed', { id: charId })
  return mode
}

// ── 定型锚点 / 成长模式（配置来自 [body_shape] default_anchor_age + projection）──
export function getGrowthPolicyConfig(): GrowthPolicyConfig {
  return growthPolicyConfig
}

// 通道 → 该角色实际使用的成长表（与各 feature 投影时的通道名一致）。
function growthLookup(char: any): (channel: string) => FeatureGrowthDef | undefined {
  const rh = heightFor(char)
  const rw = weightFor(char)
  const rb = bodyFatFor(char)
  const rs = shoulderFor(char)
  const rl = legFor(char)
  const rc = circumferenceFor(char)
  const rp = getPenis()
  const rv = getVagina()
  return (channel) => {
    switch (channel) {
      case 'height': return rh?.growth
      case 'weight': return rw?.growth
      case 'body_fat': return rb?.growth
      case 'shoulder': return rs?.growth
      case 'leg': return rl?.growth
      case 'under': return rc?.child?.under
      case 'cup': return rc?.child?.cup
      case 'waist': return rc?.child?.waist
      case 'hip': return rc?.child?.hip
      case 'thigh': return rc?.child?.thigh
      case 'length':
      case 'girth': return rp?.growth
      case 'depth':
      case 'width': return rv?.growth
      default: return undefined
    }
  }
}

// ── 成年投影（只读）──
// 每个可投影通道：快照 × f(该通道成熟年龄) / f(定型年龄)；无 growth 的通道比值为 1。
// 不做 clamp：值照实给，clamped 只标记是否超过可信上限。
export interface AdultProjectionEntry {
  value: number
  clamped: boolean
  ceiling: number
}

export function getAdultProjection(charId: string): Record<string, AdultProjectionEntry> | null {
  if (!built) buildDims()
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  const growthOf = growthLookup(char)
  const out: Record<string, AdultProjectionEntry> = {}
  for (const [channel, v] of Object.entries(snapshotValues(char))) {
    if (v === null) continue
    const growth = growthOf(channel)
    const p = projectFeature(char, modeOf(char), growth, channel, v, growthPolicyConfig, growth?.age_mature)
    const ceiling = readCeiling(char, channel, growthPolicyConfig)
    out[channel] = { value: p.projected, clamped: p.projected > ceiling, ceiling }
  }
  return out
}

// 只读诊断入口：算投影/相关性并逐条告警；绝不写实体或改身材数值。
export function diagnoseImpl(charId: string): ProjectionDiagnostic[] {
  if (!built) buildDims()
  const char = entitySystem.get('character', charId) as any
  if (!char) return []
  const ds = diagnoseBodyShape(char, growthPolicyConfig, growthLookup(char), modeOf(char))
  for (const d of ds) {
    const bound = d.reason === 'warn' ? (d.warnAt ?? d.ceiling) : d.ceiling
    const label = d.reason === 'correlation' ? '相关性' : d.reason === 'bmi' ? 'BMI 区间' : d.reason === 'constraint' ? '联合约束' : d.reason === 'warn' ? '告警线' : '可信'
    errorReporter.report({
      source: 'body-shape-system',
      severity: 'warning',
      message: `角色 '${charId}' 通道 '${d.channel}' 投影 ${d.projected.toFixed(2)} 超过${label} ${bound.toFixed(2)}`,
      suggestion: d.reason === 'ceiling'
        ? '可覆盖 body_shape.成年上限，或调整定型数据'
        : '这是联合分布极尾；确认人设后可忽略，或在 [body_shape.projection] 调整阈值',
    })
  }
  return ds
}

export function getAnchorAgeValue(charId: string): number | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  return readAnchorAge(char, growthPolicyConfig.defaultAnchorAge)
}

export function setAnchorAgeValue(charId: string, age: number): number | null {
  if (typeof age !== 'number' || !Number.isFinite(age) || age < 0) return null
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  if (!char.body_shape || typeof char.body_shape !== 'object') char.body_shape = {}
  char.body_shape.定型年龄 = age
  eventBus.emit('character:changed', { id: charId })
  return age
}

export function getGrowthModeValue(charId: string): GrowthMode | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  return readGrowthMode(char)
}

export function setGrowthModeValue(charId: string, mode: GrowthMode): GrowthMode | null {
  if (mode !== '跟随' && mode !== '封顶' && mode !== '定格') return null
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  if (!char.body_shape || typeof char.body_shape !== 'object') char.body_shape = {}
  char.body_shape.成长模式 = mode
  eventBus.emit('character:changed', { id: charId })
  return mode
}

export function getGrowthTimingValue(charId: string): acg.AcgTimingValues | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  return readAcgTiming(char)
}

export function setGrowthTimingValue(
  charId: string,
  patch: { 发育偏移?: number; 胸臀偏移?: number },
): acg.AcgTimingValues | null {
  const char = entitySystem.get('character', charId) as any
  if (!char || !patch) return null
  if (!char.body_shape || typeof char.body_shape !== 'object') char.body_shape = {}
  if (patch.发育偏移 !== undefined) {
    if (typeof patch.发育偏移 !== 'number' || !Number.isFinite(patch.发育偏移) || patch.发育偏移 < 0) return null
    char.body_shape.发育偏移 = Math.min(3, patch.发育偏移)
  }
  if (patch.胸臀偏移 !== undefined) {
    if (typeof patch.胸臀偏移 !== 'number' || !Number.isFinite(patch.胸臀偏移) || patch.胸臀偏移 < 0) return null
    char.body_shape.胸臀偏移 = Math.min(9, patch.胸臀偏移)
  }
  eventBus.emit('character:changed', { id: charId })
  return readAcgTiming(char)
}

// 注释：ACG 联合生成——抽定型基准 + 两偏移，写 canonical 字段，发一次 character:changed。
export function generateAcgInitialsImpl(
  charId: string,
  options?: { 人设?: string; extraBias?: acg.AcgBiasDef; archetypeWeights?: Record<string, number> },
): GeneratedAcgInitials | null {
  const char = entitySystem.get('character', charId) as any
  if (!char || sexOf(char) !== FEMALE) return null
  if (!acgDef || !acgHeightRuntime || !acgWeightRuntime || !acgBodyFatRuntime || !acgShoulderRuntime || !acgCircumferenceRuntime || !acgLegRuntime) return null
  if (options?.人设 !== undefined && !acgDef.archetypes?.[options.人设]) {
    errorReporter.report({
      source: 'body-shape-system',
      severity: 'warning',
      message: `generateAcgInitials: 未知人设 '${options.人设}'`,
    })
    return null
  }
  const g = acg.generateAcgInitials(acgDef, options ?? {})
  if (!g) return null
  if (!char.body_shape || typeof char.body_shape !== 'object') char.body_shape = {}
  char.body_shape.模式 = 'ACG'
  char.body_shape.发育偏移 = g.发育偏移
  char.body_shape.胸臀偏移 = g.胸臀偏移
  height.setBase(char, acgHeightRuntime, g.定型基准身高)
  weight.setBase(char, acgWeightRuntime, g.定型基准体重)
  bodyFat.setBase(char, acgBodyFatRuntime, g.定型基准体脂率)
  shoulder.setBase(char, acgShoulderRuntime, g.定型基准肩宽, acgHeightRuntime)
  circumference.writeBase(char, g.围度)
  leg.setBase(char, acgLegRuntime, g.定型基准腿长, acgHeightRuntime)
  const vr = getVagina()
  if (vr?.generation) {
    const vg = generate.sampleVagina(vr.generation, vr.growth, { inner: vr.innerRatio, outer: vr.outerRatio })
    vagina.setBase(char, vr, {
      定型基准静息深度: vg.定型基准静息深度,
      定型基准静息腔径: vg.定型基准静息腔径,
      深度膨胀系数: vg.深度膨胀系数,
      内段膨胀系数: vg.内段膨胀系数,
      外段收缩系数: vg.外段收缩系数,
    })
  }
  // 形状分类与数值算法无关：胸型/八字奶/阴唇形状一次生成（无成长），随后只发一次 changed。
  applyGeneratedShapeImpl(charId, { emit: false })
  eventBus.emit('character:changed', { id: charId })
  return { ...g, 模式: 'ACG' }
}

// ── ACG 单特征生成结果（无角色 / apply 共用）──
export function acgGeneratedWeightResult(options?: {
  age?: number | null
  heightBase?: number
  bfpBase?: number
}): weight.GeneratedWeight | null {
  if (!acgWeightRuntime || !acgDef?.weight?.generation) return null
  const H = options?.heightBase ?? (acgHeightRuntime?.generation ? generate.sampleHeight(acgHeightRuntime.generation) : 156.5)
  const B = options?.bfpBase ?? (acgDef.body_fat?.generation ? acg.sampleAcgBodyFat(acgDef.body_fat.generation) : 20)
  const base = acg.sampleAcgWeight(acgDef.weight.generation, H, B)
  const age = options?.age ?? null
  const factor = generate.growthFactor(age, acgWeightRuntime.growth, 'weight')
  const stage = generate.growthStage(age, acgWeightRuntime.growth)
  return { 定型基准体重: base, 年龄: age, 阶段: stage, 是否成年: stage === '成人', 当前体重: base * factor, 成长因子: factor }
}

export function acgGeneratedBodyFatResult(options?: { age?: number | null }): bodyFat.GeneratedBodyFat | null {
  if (!acgBodyFatRuntime || !acgDef?.body_fat?.generation) return null
  const base = acg.sampleAcgBodyFat(acgDef.body_fat.generation)
  const age = options?.age ?? null
  const factor = generate.growthFactor(age, acgBodyFatRuntime.growth, 'body_fat')
  const stage = generate.growthStage(age, acgBodyFatRuntime.growth)
  return { 定型基准体脂率: base, 年龄: age, 阶段: stage, 是否成年: stage === '成人', 当前体脂率: base * factor, 成长因子: factor }
}

export function acgGeneratedShoulderResult(options?: {
  age?: number | null
  heightBase?: number
}): shoulder.GeneratedShoulder | null {
  if (!acgShoulderRuntime || !acgDef?.shoulder?.generation) return null
  const H = options?.heightBase ?? (acgHeightRuntime?.generation ? generate.sampleHeight(acgHeightRuntime.generation) : 156.5)
  const base = acg.sampleAcgShoulder(acgDef.shoulder.generation, H)
  const age = options?.age ?? null
  const factor = generate.growthFactor(age, acgShoulderRuntime.growth, 'shoulder')
  const stage = generate.growthStage(age, acgShoulderRuntime.growth)
  return { 定型基准肩宽: base, 年龄: age, 阶段: stage, 是否成年: stage === '成人', 当前肩宽: base * factor, 成长因子: factor }
}

// 注释：已知角色反推——写 canonical 定型基准；current=true 时输入是当前年龄的身材。
export function applyAcgDesignImpl(charId: string, input: acg.AcgDesignInput): acg.AcgDesignResult | null {
  const char = entitySystem.get('character', charId) as any
  if (!char || sexOf(char) !== FEMALE || !acgDef) return null
  if (!acgHeightRuntime || !acgWeightRuntime || !acgBodyFatRuntime || !acgShoulderRuntime || !acgCircumferenceRuntime || !acgLegRuntime) return null
  if (!input || typeof input !== 'object') return null
  const res = acg.deriveAcgDesign(acgDef, input, readBaseAge(char))
  if (!res) return null
  if (!char.body_shape || typeof char.body_shape !== 'object') char.body_shape = {}
  char.body_shape.模式 = 'ACG'
  char.body_shape.发育偏移 = res.发育偏移
  char.body_shape.胸臀偏移 = res.胸臀偏移
  char.body_shape.定型年龄 = res.定型年龄 ?? growthPolicyConfig.defaultAnchorAge
  height.setBase(char, acgHeightRuntime, res.定型基准身高)
  weight.setBase(char, acgWeightRuntime, res.定型基准体重)
  bodyFat.setBase(char, acgBodyFatRuntime, res.定型基准体脂率)
  shoulder.setBase(char, acgShoulderRuntime, res.定型基准肩宽, acgHeightRuntime)
  circumference.writeBase(char, res.围度)
  leg.setBase(char, acgLegRuntime, res.定型基准腿长, acgHeightRuntime)
  diagnoseImpl(charId)
  eventBus.emit('character:changed', { id: charId })
  return res
}

// 注释：任意年龄只读快照——对「base.年龄=age 的实体副本」求值，绝不改原实体。
// 返回每个维度的完整 metrics（含当前/基准/阶段/是否成年/成长因子），按性别自然为 null。
export interface BodySnapshotAtAge {
  年龄: number
  模式: '写实' | 'ACG'
  身高: height.HeightMetrics | null
  体重: weight.WeightMetrics | null
  体脂率: bodyFat.BodyFatMetrics | null
  肩宽: shoulder.ShoulderMetrics | null
  腿长: leg.LegMetrics | null
  围度: circumference.CircumferenceMetrics | null
  阴茎: penis.PenisMetrics | null
  阴道: vagina.VaginaMetrics | null
  形状: shape.ShapeMetrics | null
}

export function getBodyAtAgeImpl(charId: string, age: number): BodySnapshotAtAge | null {
  const char = entitySystem.get('character', charId) as any
  if (!char || typeof age !== 'number' || !Number.isFinite(age) || age < 0) return null
  // 只深拷贝会被 reconcile 写入的 body_shape；base 覆盖年龄。其余字段只读，浅共享即可。
  const probe = {
    ...char,
    base: { ...(char.base ?? {}), [ATTR.AGE]: age },
    body_shape: structuredClone(char.body_shape ?? {}),
  }
  const rh = heightFor(probe)
  const rw = weightFor(probe)
  const rb = bodyFatFor(probe)
  const rs = shoulderFor(probe)
  const rc = getCircumference()
  const rl = getLeg()
  const rp = getPenis()
  const rv = getVagina()
  const rshape = shapeFor(probe)
  return {
    年龄: age,
    模式: modeOf(probe),
    身高: rh ? height.getMetrics(probe, rh) : null,
    体重: rw ? weight.getMetrics(probe, rw) : null,
    体脂率: rb ? bodyFat.getMetrics(probe, rb) : null,
    肩宽: rs ? shoulder.getMetrics(probe, rs, rh) : null,
    腿长: rl ? leg.getMetrics(probe, rl, rh) : null,
    围度: rc ? circumference.getMetrics(probe, rc) : null,
    阴茎: rp ? penis.getMetrics(probe, rp) : null,
    阴道: rv ? vagina.getMetrics(probe, rv) : null,
    形状: rshape ? shape.getMetrics(probe, rshape) : null,
  }
}

