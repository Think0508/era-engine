// 注释：body-shape-system 插件——身体特征数值库。
//   - 胸/臀/身高：canonical 数值 + 区间判定（无档位/天赋；身高档纯派生标签）。
//   - 阴茎：authored 五个初始量「成年基准长度/围度(S=83) + 膨胀系数 + 最大硬度」+ 角色级「性兴奋度 S」；
//     当前值 = 成年潜在值 × 年龄因子（base.年龄；1–11 慢 / 11–16 快 / 16+=1），
//     派生疲软(S=0)/正常最大(S=91)/超常最大(S=100)/当前尺寸/当前硬度；档位以**当前**正常最大长度为基座，
//     jj_0~3 前提由本插件注册（读 getSizeRank，无 base.阴茎大小 镜像）。
//   - 通信：ctx.api.register('body-shape', ...)；尺寸写发 character:changed，S 写发
//     body-shape:excitement_changed；条件走代理域 body_shape.*（读时 reconcile）。
//   - 2026-10：body_shape 从 L3 降为 L1（authored 初值可写）；派生字段仍由本系统独占。

import type { PluginContext, GameContext } from '../../core/types'
import { entitySystem } from '../../core/entity-system'
import { ATTR } from '../../core/entity-utils'
import { eventBus } from '../../core/event-bus'
import { modLoader } from '../../core/mod-loader'
import { errorReporter } from '../../core/error-reporter'
import { conditionEngine, registerProxyDomain } from '../../core/condition-engine'
import type { BodyShapeAcgDef, BodyShapeBodyFatDef, BodyShapeCircumferenceDef, BodyShapeDef, BodyShapeHeightDef, BodyShapeLegDef, BodyShapeMaleDef, BodyShapePenisDimDef, BodyShapeShoulderDef, BodyShapeVaginaDef, BodyShapeWeightDef } from '../../core/mod-types'
import { tierRank } from './tiers'
import type { FeatureStateModel } from './formula'
import * as penis from './penis'
import * as vagina from './vagina'
import * as height from './height'
import * as weight from './weight'
import * as bodyFat from './body-fat'
import * as shoulder from './shoulder'
import * as circumference from './circumference'
import * as leg from './leg'
import * as generate from './generate'
import * as acg from './acg'

const BUST = '胸围'
const HIP = '臀围'
const HEIGHT = '身高'
const FEMALE = 2
const MALE = 1

let built = false
let penisRuntime: penis.PenisRuntime | null = null
let vaginaRuntime: vagina.VaginaRuntime | null = null
let heightRuntime: height.HeightRuntime | null = null
let weightRuntime: weight.WeightRuntime | null = null
let bodyFatRuntime: bodyFat.BodyFatRuntime | null = null
let shoulderRuntime: shoulder.ShoulderRuntime | null = null
let circumferenceRuntime: circumference.CircumferenceRuntime | null = null
let legRuntime: leg.LegRuntime | null = null
// 男性四量（独立段；按角色性别分派；女性段零改动）
let maleHeightRuntime: height.HeightRuntime | null = null
let maleWeightRuntime: weight.WeightRuntime | null = null
let maleBodyFatRuntime: bodyFat.BodyFatRuntime | null = null
let maleShoulderRuntime: shoulder.ShoulderRuntime | null = null
// ACG 女角色（独立段；按模式分派；写实段零改动；阴道复用女性 runtime）
let acgDef: BodyShapeAcgDef | null = null
let defaultMode: '写实' | 'ACG' = '写实'
let acgHeightRuntime: height.HeightRuntime | null = null
let acgWeightRuntime: weight.WeightRuntime | null = null
let acgBodyFatRuntime: bodyFat.BodyFatRuntime | null = null
let acgShoulderRuntime: shoulder.ShoulderRuntime | null = null
let acgCircumferenceRuntime: circumference.CircumferenceRuntime | null = null
let acgLegRuntime: leg.LegRuntime | null = null
let rootSexValue: number = FEMALE

function buildDims(): void {
  const def: BodyShapeDef | undefined = modLoader.getMod()?.bodyShape
  rootSexValue = def?.sex_to_apply === 'male' ? MALE : FEMALE
  acgDef = def?.acg ?? null
  defaultMode = def?.default_mode === 'ACG' ? 'ACG' : '写实'

  // 注释：女性身高——成年基准 + 随机/成长；与阴茎/阴道独立 runtime。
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
      fallback: h.fallback.成年基准身高,
      generation: h.generation,
      growth: h.growth,
      names,
      tierBy,
      defaultTier: h.default && h.tiers[h.default] ? h.default : (names[0] ?? ''),
    }
  }

  // 注释：女性体重——成年基准 + 随机/成长；不耦合身高/BMI/体脂率。
  const wt: BodyShapeWeightDef | undefined = def?.weight
  if (!wt?.fallback) {
    weightRuntime = null
  } else {
    weightRuntime = {
      sexValue: wt.sex === 'male' ? MALE : FEMALE,
      fallback: wt.fallback.成年基准体重,
      generation: wt.generation,
      growth: wt.growth,
    }
  }

  // 注释：女性体脂率——成年基准 + 随机/成长；独立于身高/体重。
  const bf: BodyShapeBodyFatDef | undefined = def?.body_fat
  if (!bf?.fallback) {
    bodyFatRuntime = null
  } else {
    bodyFatRuntime = {
      sexValue: bf.sex === 'male' ? MALE : FEMALE,
      fallback: bf.fallback.成年基准体脂率,
      generation: bf.generation,
      growth: bf.growth,
    }
  }

  // 注释：女性肩宽——成年基准 + 随机/成长；独立生成，肩宽比派生。
  const sh: BodyShapeShoulderDef | undefined = def?.shoulder
  if (!sh?.fallback) {
    shoulderRuntime = null
  } else {
    shoulderRuntime = {
      sexValue: sh.sex === 'male' ? MALE : FEMALE,
      fallback: sh.fallback.成年基准肩宽,
      generation: sh.generation,
      growth: sh.growth,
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
    }
  }

  // 注释：女性腿长——身高锚点 × 腿身比；与四量/围度独立。
  const lg: BodyShapeLegDef | undefined = def?.leg
  if (!lg?.fallback) {
    legRuntime = null
  } else {
    legRuntime = {
      sexValue: lg.sex === 'male' ? MALE : lg.sex === 'female' ? FEMALE : rootSexValue,
      fallback: lg.fallback.成年基准腿长,
      generation: lg.generation,
      growth: lg.growth,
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
        fallback: mh.fallback.成年基准身高,
        generation: mh.generation,
        growth: mh.growth,
        names: heightRuntime?.names ?? [],
        tierBy,
        defaultTier: heightRuntime?.defaultTier ?? '',
      }
    }
    const mw: any = male.weight
    if (mw?.fallback) {
      maleWeightRuntime = {
        sexValue: MALE,
        fallback: mw.fallback.成年基准体重,
        generation: mw.generation,
        growth: mw.growth,
      }
    }
    const mb: any = male.body_fat
    if (mb?.fallback) {
      maleBodyFatRuntime = {
        sexValue: MALE,
        fallback: mb.fallback.成年基准体脂率,
        generation: mb.generation,
        growth: mb.growth,
      }
    }
    const ms: any = male.shoulder
    if (ms?.fallback) {
      maleShoulderRuntime = {
        sexValue: MALE,
        fallback: ms.fallback.成年基准肩宽,
        generation: ms.generation,
        growth: ms.growth,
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
        fallback: ah.fallback.成年基准身高,
        generation: ah.generation,
        growth: ah.growth,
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
        fallback: aw.fallback.成年基准体重,
        growth: aw.growth,
      }
    }
    const af: any = a.body_fat
    if (af?.fallback) {
      acgBodyFatRuntime = {
        sexValue: FEMALE,
        mode: 'ACG',
        fallback: af.fallback.成年基准体脂率,
        growth: af.growth,
      }
    }
    const as: any = a.shoulder
    if (as?.fallback) {
      acgShoulderRuntime = {
        sexValue: FEMALE,
        mode: 'ACG',
        fallback: as.fallback.成年基准肩宽,
        generation: as.generation,
        growth: as.growth,
      }
    }
    const ac: any = a.circumference
    if (ac?.fallback && ac.child) {
      acgCircumferenceRuntime = {
        sexValue: FEMALE,
        mode: 'ACG',
        fallback: { ...ac.fallback },
        child: ac.child,
      }
    }
    const al: any = a.leg
    if (al?.fallback) {
      acgLegRuntime = {
        sexValue: FEMALE,
        mode: 'ACG',
        fallback: al.fallback.成年基准腿长,
        generation: al.generation,
        growth: al.growth,
      }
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
    }
  }
  built = true
}

function getHeight(): height.HeightRuntime | null {
  if (!built) buildDims()
  return heightRuntime
}

function getCircumference(): circumference.CircumferenceRuntime | null {
  if (!built) buildDims()
  return circumferenceRuntime
}

function getLeg(): leg.LegRuntime | null {
  if (!built) buildDims()
  return legRuntime
}

// 男/女分派：角色 性别 1=男 2=女；男段缺失时回退女性（默认装配下男段存在）。
function sexOf(char: any): number | null {
  const s = char?.base?.['性别']
  return typeof s === 'number' ? s : null
}

// 写实/ACG 分派：角色 body_shape.模式 覆盖 mod default_mode；缺省写实。
function modeOf(char: any): '写实' | 'ACG' {
  if (!built) buildDims()
  const m = char?.body_shape?.模式
  if (m === '写实' || m === 'ACG') return m
  return defaultMode
}

function isAcgFemale(char: any): boolean {
  return sexOf(char) === FEMALE && modeOf(char) === 'ACG'
}

function readBaseAge(char: any): number | null {
  const raw = char?.base?.['年龄'] ?? char?.base?.age
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

function getMaleHeight(): height.HeightRuntime | null {
  if (!built) buildDims()
  return maleHeightRuntime
}

function getMaleWeight(): weight.WeightRuntime | null {
  if (!built) buildDims()
  return maleWeightRuntime
}

function getMaleBodyFat(): bodyFat.BodyFatRuntime | null {
  if (!built) buildDims()
  return maleBodyFatRuntime
}

function getMaleShoulder(): shoulder.ShoulderRuntime | null {
  if (!built) buildDims()
  return maleShoulderRuntime
}

function heightFor(char: any): height.HeightRuntime | null {
  if (!built) buildDims()
  if (sexOf(char) === MALE) return maleHeightRuntime
  if (modeOf(char) === 'ACG' && acgHeightRuntime) return acgHeightRuntime
  return heightRuntime
}

function weightFor(char: any): weight.WeightRuntime | null {
  if (!built) buildDims()
  if (sexOf(char) === MALE) return maleWeightRuntime
  if (modeOf(char) === 'ACG' && acgWeightRuntime) return acgWeightRuntime
  return weightRuntime
}

function bodyFatFor(char: any): bodyFat.BodyFatRuntime | null {
  if (!built) buildDims()
  if (sexOf(char) === MALE) return maleBodyFatRuntime
  if (modeOf(char) === 'ACG' && acgBodyFatRuntime) return acgBodyFatRuntime
  return bodyFatRuntime
}

function shoulderFor(char: any): shoulder.ShoulderRuntime | null {
  if (!built) buildDims()
  if (sexOf(char) === MALE) return maleShoulderRuntime
  if (modeOf(char) === 'ACG' && acgShoulderRuntime) return acgShoulderRuntime
  return shoulderRuntime
}

function circumferenceFor(char: any): circumference.CircumferenceRuntime | null {
  if (!built) buildDims()
  if (modeOf(char) === 'ACG' && acgCircumferenceRuntime) return acgCircumferenceRuntime
  return circumferenceRuntime
}

function legFor(char: any): leg.LegRuntime | null {
  if (!built) buildDims()
  if (modeOf(char) === 'ACG' && acgLegRuntime) return acgLegRuntime
  return legRuntime
}

function heightRuntimeBySex(sex?: 'female' | 'male', mode?: '写实' | 'ACG'): height.HeightRuntime | null {
  if (!built) buildDims()
  if (mode === 'ACG') return sex === 'male' ? null : acgHeightRuntime
  return sex === 'male' ? maleHeightRuntime : heightRuntime
}

function weightRuntimeBySex(sex?: 'female' | 'male', mode?: '写实' | 'ACG'): weight.WeightRuntime | null {
  if (!built) buildDims()
  if (mode === 'ACG') return sex === 'male' ? null : acgWeightRuntime
  return sex === 'male' ? maleWeightRuntime : weightRuntime
}

function bodyFatRuntimeBySex(sex?: 'female' | 'male', mode?: '写实' | 'ACG'): bodyFat.BodyFatRuntime | null {
  if (!built) buildDims()
  if (mode === 'ACG') return sex === 'male' ? null : acgBodyFatRuntime
  return sex === 'male' ? maleBodyFatRuntime : bodyFatRuntime
}

function shoulderRuntimeBySex(sex?: 'female' | 'male', mode?: '写实' | 'ACG'): shoulder.ShoulderRuntime | null {
  if (!built) buildDims()
  if (mode === 'ACG') return sex === 'male' ? null : acgShoulderRuntime
  return sex === 'male' ? maleShoulderRuntime : shoulderRuntime
}

function getPenis(): penis.PenisRuntime | null {
  if (!built) buildDims()
  return penisRuntime
}

function getVagina(): vagina.VaginaRuntime | null {
  if (!built) buildDims()
  return vaginaRuntime
}

function canonicalMetrics(char: any): circumference.CircumferenceMetrics | null {
  const r = circumferenceFor(char)
  if (!r || !circumference.isApplicable(char, r)) return null
  return circumference.getMetrics(char, r)
}

// 注释：胸/臀数值唯一来源 = body_shape.围度.胸围/臀围 当前值；不再派生/写旧天赋档位。
function getBustValue(charId: string): number | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  const m = canonicalMetrics(char)
  if (!m) return null
  return m.胸围.当前
}

function getHipValue(charId: string): number | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  const m = canonicalMetrics(char)
  if (!m) return null
  return m.臀围.当前
}

function setBustValue(charId: string, cm: number): number | null {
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

function setHipValue(charId: string, cm: number): number | null {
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
function adjustBustHip(charId: string, dimKey: 'bust' | 'hip', delta: number): number | null {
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

function sampleGeneratedPenis(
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

function sampleGeneratedVagina(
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

// 注释：围度生成——读该角色的四量成年基准（身高/体重/体脂率%/肩宽 cm）→ 独立围度算法库。
function sampleGeneratedCircumference(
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
const CIRC_ADJUST: Record<string, circumference.CircumferenceField> = {
  circumference_under: '下胸围',
  circumference_cup: '罩杯差',
  circumference_waist: '腰围',
  circumference_hip: '臀围',
  circumference_thigh: '大腿围',
  circumference_proj: '臀凸比',
}

// 注释：腿长生成——读该角色的身高成年基准；D_leg/腿身比在 leg.generate 内。
function sampleGeneratedLeg(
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
  成年基准身高: number
  成年基准体重: number
  成年基准体脂率: number
  成年基准肩宽: number
  rejected?: MaleCompositionVerdict
}

// 注释：男性四量组合生成——身高/体重/体脂率联合抽，肩宽独立抽一次；
// BMI/BFP 违规时重抽身高/体重/体脂率（最多 20 次），最终写四个成年基准。
function generateMaleInitialsImpl(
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
    h = gh.成年基准身高
    w = gw.成年基准体重
    b = gb.成年基准体脂率
    rejected = checkMaleComposition(h, w, b)
    if (rejected === 'ok') break
  }
  const mh = height.setBase(char, rh, h)
  const mw = weight.setBase(char, rw, w)
  const mb = bodyFat.setBase(char, rb, b)
  const ms = shoulder.setBase(char, rs, gs.成年基准肩宽, heightFor(char))
  if (!mh || !mw || !mb || !ms) return null
  eventBus.emit('character:changed', { id: charId })
  return {
    成年基准身高: h,
    成年基准体重: w,
    成年基准体脂率: b,
    成年基准肩宽: gs.成年基准肩宽,
    rejected: rejected === 'ok' ? undefined : rejected,
  }
}

export interface GeneratedAcgInitials extends acg.GeneratedAcgInitials {
  模式: 'ACG'
}

function readAcgTiming(char: any): acg.AcgTimingValues {
  const g = char?.body_shape?.发育偏移
  const b = char?.body_shape?.胸臀偏移
  return {
    发育偏移: typeof g === 'number' && Number.isFinite(g) ? Math.max(0, g) : 0,
    胸臀偏移: typeof b === 'number' && Number.isFinite(b) ? Math.max(0, b) : 0,
  }
}

function getShapeModeValue(charId: string): '写实' | 'ACG' | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  return modeOf(char)
}

function setShapeModeValue(charId: string, mode: '写实' | 'ACG'): '写实' | 'ACG' | null {
  if (mode !== '写实' && mode !== 'ACG') return null
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  if (!char.body_shape || typeof char.body_shape !== 'object') char.body_shape = {}
  char.body_shape.模式 = mode
  eventBus.emit('character:changed', { id: charId })
  return mode
}

function getGrowthTimingValue(charId: string): acg.AcgTimingValues | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  return readAcgTiming(char)
}

function setGrowthTimingValue(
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

// 注释：ACG 联合生成——抽成年基准 + 两偏移，写 canonical 字段，发一次 character:changed。
function generateAcgInitialsImpl(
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
  height.setBase(char, acgHeightRuntime, g.成年基准身高)
  weight.setBase(char, acgWeightRuntime, g.成年基准体重)
  bodyFat.setBase(char, acgBodyFatRuntime, g.成年基准体脂率)
  shoulder.setBase(char, acgShoulderRuntime, g.成年基准肩宽, acgHeightRuntime)
  circumference.writeBase(char, g.围度)
  leg.setBase(char, acgLegRuntime, g.成年基准腿长, acgHeightRuntime)
  const vr = getVagina()
  if (vr?.generation) {
    const vg = generate.sampleVagina(vr.generation, vr.growth, { inner: vr.innerRatio, outer: vr.outerRatio })
    vagina.setBase(char, vr, {
      成年基准静息深度: vg.成年基准静息深度,
      成年基准静息腔径: vg.成年基准静息腔径,
      深度膨胀系数: vg.深度膨胀系数,
      内段膨胀系数: vg.内段膨胀系数,
      外段收缩系数: vg.外段收缩系数,
    })
  }
  eventBus.emit('character:changed', { id: charId })
  return { ...g, 模式: 'ACG' }
}

// ── ACG 单特征生成结果（无角色 / apply 共用）──
function acgGeneratedWeightResult(options?: {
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
  return { 成年基准体重: base, 年龄: age, 阶段: stage, 是否成年: stage === '成人', 当前体重: base * factor, 成长因子: factor }
}

function acgGeneratedBodyFatResult(options?: { age?: number | null }): bodyFat.GeneratedBodyFat | null {
  if (!acgBodyFatRuntime || !acgDef?.body_fat?.generation) return null
  const base = acg.sampleAcgBodyFat(acgDef.body_fat.generation)
  const age = options?.age ?? null
  const factor = generate.growthFactor(age, acgBodyFatRuntime.growth, 'body_fat')
  const stage = generate.growthStage(age, acgBodyFatRuntime.growth)
  return { 成年基准体脂率: base, 年龄: age, 阶段: stage, 是否成年: stage === '成人', 当前体脂率: base * factor, 成长因子: factor }
}

function acgGeneratedShoulderResult(options?: {
  age?: number | null
  heightBase?: number
}): shoulder.GeneratedShoulder | null {
  if (!acgShoulderRuntime || !acgDef?.shoulder?.generation) return null
  const H = options?.heightBase ?? (acgHeightRuntime?.generation ? generate.sampleHeight(acgHeightRuntime.generation) : 156.5)
  const base = acg.sampleAcgShoulder(acgDef.shoulder.generation, H)
  const age = options?.age ?? null
  const factor = generate.growthFactor(age, acgShoulderRuntime.growth, 'shoulder')
  const stage = generate.growthStage(age, acgShoulderRuntime.growth)
  return { 成年基准肩宽: base, 年龄: age, 阶段: stage, 是否成年: stage === '成人', 当前肩宽: base * factor, 成长因子: factor }
}

// 注释：已知角色反推——写 canonical 成年基准；current=true 时输入是当前年龄的身材。
function applyAcgDesignImpl(charId: string, input: acg.AcgDesignInput): acg.AcgDesignResult | null {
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
  height.setBase(char, acgHeightRuntime, res.成年基准身高)
  weight.setBase(char, acgWeightRuntime, res.成年基准体重)
  bodyFat.setBase(char, acgBodyFatRuntime, res.成年基准体脂率)
  shoulder.setBase(char, acgShoulderRuntime, res.成年基准肩宽, acgHeightRuntime)
  circumference.writeBase(char, res.围度)
  leg.setBase(char, acgLegRuntime, res.成年基准腿长, acgHeightRuntime)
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
}

function getBodyAtAgeImpl(charId: string, age: number): BodySnapshotAtAge | null {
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
  }
}

// ============ 条件引擎代理域（counter-system 先例）============
// 条件写法：body_shape.selected.胸围 / body_shape.{charId}.身高 /
//           body_shape.{charId}.性兴奋度 / body_shape.{charId}.阴茎.当前长度|当前直径|当前硬度 /
//           body_shape.{charId}.阴道.当前深度|当前内段腔径|状态|兴奋
// 读时先 reconcile（懒物化正确——未消费的 [巨乳] 女孩也能 query 到 90）
export function resolvePath(segments: string[], ctx: any): any {
  const charKey = segments?.[0]
  if (!charKey) return undefined
  const charId = charKey === 'selected' ? (ctx?.selectedCharacterId ?? null) : charKey
  if (!charId) return undefined
  const field = segments?.[1]
  const r = getPenis()

  if (field === '性兴奋度') {
    if (!r) return undefined
    const char = entitySystem.get('character', charId) as any
    if (!char) return undefined
    return penis.readExcitement(char, r)
  }
  if (field === '阴茎') {
    if (!r) return undefined
    const char = entitySystem.get('character', charId) as any
    if (!char) return undefined
    const sub = segments?.[2]
    if (!sub) return undefined
    const m = penis.getMetrics(char, r)
    if (!m) return undefined
    return Object.prototype.hasOwnProperty.call(m, sub) ? (m as any)[sub] : undefined
  }
  if (field === '阴道') {
    const rv = getVagina()
    if (!rv) return undefined
    const char = entitySystem.get('character', charId) as any
    if (!char) return undefined
    const sub = segments?.[2]
    if (!sub) return undefined
    const m = vagina.getMetrics(char, rv)
    if (!m) return undefined
    return Object.prototype.hasOwnProperty.call(m, sub) ? (m as any)[sub] : undefined
  }
  if (field === HEIGHT) {
    const char = entitySystem.get('character', charId) as any
    const rh = heightFor(char)
    if (!rh || !char) return undefined
    return height.getMetrics(char, rh)?.当前身高
  }
  if (field === '成年基准身高') {
    const char = entitySystem.get('character', charId) as any
    const rh = heightFor(char)
    if (!rh || !char) return undefined
    return height.getMetrics(char, rh)?.成年基准身高
  }
  if (field === '基准身高档') {
    const char = entitySystem.get('character', charId) as any
    const rh = heightFor(char)
    if (!rh || !char) return undefined
    return height.getMetrics(char, rh)?.基准身高档
  }
  if (field === '身高阶段') {
    const char = entitySystem.get('character', charId) as any
    const rh = heightFor(char)
    if (!rh || !char) return undefined
    return height.getMetrics(char, rh)?.阶段
  }
  if (field === '身高是否成年') {
    const char = entitySystem.get('character', charId) as any
    const rh = heightFor(char)
    if (!rh || !char) return undefined
    return height.getMetrics(char, rh)?.是否成年
  }
  if (field === '体重') {
    const char = entitySystem.get('character', charId) as any
    const rw = weightFor(char)
    if (!rw || !char) return undefined
    return weight.getMetrics(char, rw)?.当前体重
  }
  if (field === '成年基准体重') {
    const char = entitySystem.get('character', charId) as any
    const rw = weightFor(char)
    if (!rw || !char) return undefined
    return weight.getMetrics(char, rw)?.成年基准体重
  }
  if (field === '体重阶段') {
    const char = entitySystem.get('character', charId) as any
    const rw = weightFor(char)
    if (!rw || !char) return undefined
    return weight.getMetrics(char, rw)?.阶段
  }
  if (field === '体重是否成年') {
    const char = entitySystem.get('character', charId) as any
    const rw = weightFor(char)
    if (!rw || !char) return undefined
    return weight.getMetrics(char, rw)?.是否成年
  }
  if (field === '体脂率') {
    const char = entitySystem.get('character', charId) as any
    const rb = bodyFatFor(char)
    if (!rb || !char) return undefined
    return bodyFat.getMetrics(char, rb)?.当前体脂率
  }
  if (field === '成年基准体脂率') {
    const char = entitySystem.get('character', charId) as any
    const rb = bodyFatFor(char)
    if (!rb || !char) return undefined
    return bodyFat.getMetrics(char, rb)?.成年基准体脂率
  }
  if (field === '体脂率阶段') {
    const char = entitySystem.get('character', charId) as any
    const rb = bodyFatFor(char)
    if (!rb || !char) return undefined
    return bodyFat.getMetrics(char, rb)?.阶段
  }
  if (field === '体脂率是否成年') {
    const char = entitySystem.get('character', charId) as any
    const rb = bodyFatFor(char)
    if (!rb || !char) return undefined
    return bodyFat.getMetrics(char, rb)?.是否成年
  }
  if (field === '肩宽') {
    const char = entitySystem.get('character', charId) as any
    const rs = shoulderFor(char)
    if (!rs || !char) return undefined
    return shoulder.getMetrics(char, rs, heightFor(char))?.当前肩宽
  }
  if (field === '成年基准肩宽') {
    const char = entitySystem.get('character', charId) as any
    const rs = shoulderFor(char)
    if (!rs || !char) return undefined
    return shoulder.getMetrics(char, rs, heightFor(char))?.成年基准肩宽
  }
  if (field === '肩宽阶段') {
    const char = entitySystem.get('character', charId) as any
    const rs = shoulderFor(char)
    if (!rs || !char) return undefined
    return shoulder.getMetrics(char, rs, heightFor(char))?.阶段
  }
  if (field === '肩宽是否成年') {
    const char = entitySystem.get('character', charId) as any
    const rs = shoulderFor(char)
    if (!rs || !char) return undefined
    return shoulder.getMetrics(char, rs, heightFor(char))?.是否成年
  }
  if (field === '肩宽比') {
    const char = entitySystem.get('character', charId) as any
    const rs = shoulderFor(char)
    if (!rs || !char) return undefined
    return shoulder.getMetrics(char, rs, heightFor(char))?.肩宽比
  }
  if (field === '基准肩宽比') {
    const char = entitySystem.get('character', charId) as any
    const rs = shoulderFor(char)
    if (!rs || !char) return undefined
    return shoulder.getMetrics(char, rs, heightFor(char))?.基准肩宽比
  }
  // 独立围度算法库：body_shape.围度.{下胸围|罩杯差|胸围|腰围|臀围|大腿围|臀凸比}[.基准|阶段|是否成年|因子]
  if (field === '围度') {
    const rc = getCircumference()
    const char = entitySystem.get('character', charId) as any
    if (!rc || !char) return undefined
    const sub = segments?.[2]
    if (!sub || (sub !== '胸围' && !(circumference.CIR_FIELDS as readonly string[]).includes(sub))) return undefined
    const f = sub as circumference.CircumferenceCurrentField
    const m = circumference.getMetrics(char, rc)
    if (!m) return undefined
    const extra = segments?.[3]
    if (f === '臀凸比') {
      if (!extra) return m.臀凸比
      if (extra === '基准' || extra === '当前') return m.臀凸比
      if (extra === '阶段') return '成人'
      if (extra === '是否成年') return true
      if (extra === '因子') return 1
      return undefined
    }
    const part = (m as any)[f] as circumference.CircumferencePart
    if (!extra) return part.当前
    switch (extra) {
      case '基准': return part.基准
      case '当前': return part.当前
      case '阶段': return part.阶段
      case '是否成年': return part.是否成年
      case '因子': return part.成长因子
      case '年龄': return part.年龄
      default: return undefined
    }
  }
  if (field === '腿长') {
    const rl = getLeg()
    const char = entitySystem.get('character', charId) as any
    if (!rl || !char) return undefined
    return leg.getLegLength(char, rl, getHeight())
  }
  if (field === '成年基准腿长') {
    const rl = getLeg()
    const char = entitySystem.get('character', charId) as any
    if (!rl || !char) return undefined
    return leg.getLegLengthBase(char, rl, getHeight())
  }
  if (field === '腿长阶段') {
    const rl = getLeg()
    const char = entitySystem.get('character', charId) as any
    if (!rl || !char) return undefined
    return leg.getLegLengthStage(char, rl, getHeight())
  }
  if (field === '腿长是否成年') {
    const rl = getLeg()
    const char = entitySystem.get('character', charId) as any
    if (!rl || !char) return undefined
    return leg.getLegLengthAdult(char, rl, getHeight())
  }
  if (field === '腿长比') {
    const rl = getLeg()
    const char = entitySystem.get('character', charId) as any
    if (!rl || !char) return undefined
    return leg.getLegLengthRatio(char, rl, getHeight())
  }
  if (field === '基准腿长比') {
    const rl = getLeg()
    const char = entitySystem.get('character', charId) as any
    if (!rl || !char) return undefined
    return leg.getLegLengthBaseRatio(char, rl, getHeight())
  }
  // ACG 算法条件：模式 + 两偏移；身体判定直接用 canonical 数值区间（胸围/罩杯差/身高/臀围），不设档位。
  if (field === '体态模式' || field === '发育偏移' || field === '胸臀偏移') {
    const char = entitySystem.get('character', charId) as any
    if (!char) return undefined
    if (field === '体态模式') return modeOf(char)
    const timing = readAcgTiming(char)
    return field === '发育偏移' ? timing.发育偏移 : timing.胸臀偏移
  }
  if (field === BUST) return getBustValue(charId) ?? undefined
  if (field === HIP) return getHipValue(charId) ?? undefined
  return undefined
}

export function onLoad(_ctx: PluginContext): void {
  // 无指令注册；逻辑在 onEnable
}

export function onEnable(ctx: PluginContext): void {
  buildDims()

  // 注释：mod 切换/热更新后重建档位表（对齐 gain-rule-system 重载惯例），并重扫镜像
  ctx.events.on('game:mod_loaded', () => {
    built = false
    penisRuntime = null
    vaginaRuntime = null
    heightRuntime = null
    weightRuntime = null
    bodyFatRuntime = null
    shoulderRuntime = null
    circumferenceRuntime = null
    legRuntime = null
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
    buildDims()
    penis.clearPenisWarnings()
    vagina.clearVaginaWarnings()
    height.clearHeightWarnings()
    weight.clearWeightWarnings()
    bodyFat.clearBodyFatWarnings()
    shoulder.clearShoulderWarnings()
    circumference.clearCircumferenceWarnings()
    leg.clearLegWarnings()
  })

  // 注释：条件代理域 body_shape.* —— 与 counter-system 同型（root 段转发）
  registerProxyDomain('body_shape', 'body-shape', 'resolvePath')

  // 注释：身高档前提 hgt_0..N-1（复刻 jj_0~3 的形态）——查 actor（sourceId）的当前身高档 rank。
  {
    const count = Math.max(1, getHeight()?.names.length ?? 0)
    for (let i = 0; i < count; i++) {
      const idx = i
      conditionEngine.registerPremise(`hgt_${idx}`, (pctx: GameContext) => {
        const actorId = pctx.sourceId ?? pctx.player?.id ?? null
        const actor = actorId ? entitySystem.get('character', actorId) as any : null
        if (!actor) return false
        const r = heightFor(actor)
        if (!r || !height.isApplicable(actor, r)) return false
        const m = height.getMetrics(actor, r)
        if (!m || !m.身高档) return false
        return tierRank(r, m.当前身高) === idx
      })
    }
  }

  // 注释：阴茎档位前提 jj_0~3（复刻 hgt_ 的形态）——查 actor（sourceId）的当前正常最大长度档 rank。
  // 唯一数据源 = body_shape canonical 五数；不再写/读 base.阴茎大小 镜像。
  {
    const count = Math.max(1, getPenis()?.tier.names.length ?? 0)
    for (let i = 0; i < count; i++) {
      const idx = i
      conditionEngine.registerPremise(`jj_${idx}`, (pctx: GameContext) => {
        const actorId = pctx.sourceId ?? pctx.player?.id ?? null
        const actor = actorId ? entitySystem.get('character', actorId) as any : null
        if (!actor) return false
        const r = getPenis()
        if (!r || !penis.isApplicable(actor, r)) return false
        return penis.getSizeRank(actor, r) === idx
      })
    }
  }

  ctx.api.register('body-shape', {
    // ── 胸/臀（canonical = 围度.胸围/臀围 当前值；无旧档位/天赋）──
    getBust: getBustValue,
    getHip: getHipValue,
    setBust: setBustValue,
    setHip: setHipValue,

    // ── 模式 / 早熟时间轴 / ACG 联合生成 ──
    getShapeMode: getShapeModeValue,
    setShapeMode: setShapeModeValue,
    getGrowthTiming: getGrowthTimingValue,
    setGrowthTiming: setGrowthTimingValue,
    generateAcgInitials: generateAcgInitialsImpl,
    applyAcgDesign: applyAcgDesignImpl,
    getBodyAtAge: getBodyAtAgeImpl,

    // ── 身高（成年基准 + 当前/阶段/档位；男/女分派）──
    getHeight: (charId: string): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = heightFor(char)
      if (!r || !char) return null
      return height.getHeight(char, r)
    },
    getHeightBase: (charId: string): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = heightFor(char)
      if (!r || !char) return null
      return height.getHeightBase(char, r)
    },
    getHeightTier: (charId: string): string | null => {
      const char = entitySystem.get('character', charId) as any
      const r = heightFor(char)
      if (!r || !char) return null
      return height.getHeightTier(char, r)
    },
    getHeightBaseTier: (charId: string): string | null => {
      const char = entitySystem.get('character', charId) as any
      const r = heightFor(char)
      if (!r || !char) return null
      return height.getHeightBaseTier(char, r)
    },
    getHeightStage: (charId: string): '成人' | '儿童' | null => {
      const char = entitySystem.get('character', charId) as any
      const r = heightFor(char)
      if (!r || !char) return null
      return height.getHeightStage(char, r)
    },
    getHeightAdult: (charId: string): boolean | null => {
      const char = entitySystem.get('character', charId) as any
      const r = heightFor(char)
      if (!r || !char) return null
      return height.getHeightAdult(char, r)
    },
    getHeightMetrics: (charId: string): height.HeightMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = heightFor(char)
      if (!r || !char) return null
      return height.getMetrics(char, r)
    },
    setHeight: (charId: string, cm: number): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = heightFor(char)
      if (!r || !char) return null
      const m = height.setBase(char, r, cm)
      if (!m) return null
      eventBus.emit('character:changed', { id: charId })
      return m.当前身高
    },
    setHeightCurrent: (
      charId: string,
      patch: { 当前身高?: number; age?: number },
    ): height.HeightMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = heightFor(char)
      if (!r || !char) return null
      const m = height.setCurrent(char, r, patch)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },
    generateHeight: (options?: { age?: number | null; sex?: 'female' | 'male'; mode?: '写实' | 'ACG' }): height.GeneratedHeight | null => {
      const r = heightRuntimeBySex(options?.sex, options?.mode)
      if (!r) return null
      if (!r.generation) {
        errorReporter.report({
          source: 'body-shape-system',
          severity: 'warning',
          message: 'generateHeight: 未配置 [body_shape.height.generation]',
        })
        return null
      }
      return height.generate(r, { age: options?.age })
    },
    applyGeneratedHeight: (
      charId: string,
      options?: { age?: number | null },
    ): height.HeightMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = heightFor(char)
      if (!r || !char) return null
      const g = height.generate(r, { age: options?.age })
      if (!g) return null
      const m = height.setBase(char, r, g.成年基准身高)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },

    // ── 体重（成年基准 + 当前/阶段；无档位）──
    getWeight: (charId: string): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = weightFor(char)
      if (!r || !char) return null
      return weight.getWeight(char, r)
    },
    getWeightBase: (charId: string): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = weightFor(char)
      if (!r || !char) return null
      return weight.getWeightBase(char, r)
    },
    getWeightStage: (charId: string): '成人' | '儿童' | null => {
      const char = entitySystem.get('character', charId) as any
      const r = weightFor(char)
      if (!r || !char) return null
      return weight.getWeightStage(char, r)
    },
    getWeightAdult: (charId: string): boolean | null => {
      const char = entitySystem.get('character', charId) as any
      const r = weightFor(char)
      if (!r || !char) return null
      return weight.getWeightAdult(char, r)
    },
    getWeightMetrics: (charId: string): weight.WeightMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = weightFor(char)
      if (!r || !char) return null
      return weight.getMetrics(char, r)
    },
    setWeight: (charId: string, kg: number): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = weightFor(char)
      if (!r || !char) return null
      const m = weight.setBase(char, r, kg)
      if (!m) return null
      eventBus.emit('character:changed', { id: charId })
      return m.当前体重
    },
    setWeightCurrent: (
      charId: string,
      patch: { 当前体重?: number; age?: number },
    ): weight.WeightMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = weightFor(char)
      if (!r || !char) return null
      const m = weight.setCurrent(char, r, patch)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },
    generateWeight: (options?: { age?: number | null; sex?: 'female' | 'male'; mode?: '写实' | 'ACG'; heightBase?: number; bfpBase?: number }): weight.GeneratedWeight | null => {
      if (options?.mode === 'ACG') return acgGeneratedWeightResult(options)
      const r = weightRuntimeBySex(options?.sex)
      if (!r) return null
      if (!r.generation) {
        errorReporter.report({
          source: 'body-shape-system',
          severity: 'warning',
          message: 'generateWeight: 未配置 [body_shape.weight.generation]',
        })
        return null
      }
      return weight.generate(r, { age: options?.age })
    },
    applyGeneratedWeight: (
      charId: string,
      options?: { age?: number | null },
    ): weight.WeightMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = weightFor(char)
      if (!r || !char) return null
      let g: weight.GeneratedWeight | null
      if (isAcgFemale(char)) {
        const rh = heightFor(char)
        const rb = bodyFatFor(char)
        const H = rh ? height.getHeightBase(char, rh) : null
        const B = rb ? bodyFat.getBodyFatBase(char, rb) : null
        if (H === null || B === null) return null
        g = acgGeneratedWeightResult({ age: options?.age, heightBase: H, bfpBase: B })
      } else {
        g = weight.generate(r, options ?? {})
      }
      if (!g) return null
      const m = weight.setBase(char, r, g.成年基准体重)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },

    // ── 体脂率（成年基准 + 当前/阶段；无档位）──
    getBodyFat: (charId: string): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = bodyFatFor(char)
      if (!r || !char) return null
      return bodyFat.getBodyFat(char, r)
    },
    getBodyFatBase: (charId: string): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = bodyFatFor(char)
      if (!r || !char) return null
      return bodyFat.getBodyFatBase(char, r)
    },
    getBodyFatStage: (charId: string): '成人' | '儿童' | null => {
      const char = entitySystem.get('character', charId) as any
      const r = bodyFatFor(char)
      if (!r || !char) return null
      return bodyFat.getBodyFatStage(char, r)
    },
    getBodyFatAdult: (charId: string): boolean | null => {
      const char = entitySystem.get('character', charId) as any
      const r = bodyFatFor(char)
      if (!r || !char) return null
      return bodyFat.getBodyFatAdult(char, r)
    },
    getBodyFatMetrics: (charId: string): bodyFat.BodyFatMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = bodyFatFor(char)
      if (!r || !char) return null
      return bodyFat.getMetrics(char, r)
    },
    setBodyFat: (charId: string, pct: number): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = bodyFatFor(char)
      if (!r || !char) return null
      const m = bodyFat.setBase(char, r, pct)
      if (!m) return null
      eventBus.emit('character:changed', { id: charId })
      return m.当前体脂率
    },
    setBodyFatCurrent: (
      charId: string,
      patch: { 当前体脂率?: number; age?: number },
    ): bodyFat.BodyFatMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = bodyFatFor(char)
      if (!r || !char) return null
      const m = bodyFat.setCurrent(char, r, patch)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },
    generateBodyFat: (options?: { age?: number | null; sex?: 'female' | 'male'; mode?: '写实' | 'ACG' }): bodyFat.GeneratedBodyFat | null => {
      if (options?.mode === 'ACG') return acgGeneratedBodyFatResult(options)
      const r = bodyFatRuntimeBySex(options?.sex)
      if (!r) return null
      if (!r.generation) {
        errorReporter.report({
          source: 'body-shape-system',
          severity: 'warning',
          message: 'generateBodyFat: 未配置 [body_shape.body_fat.generation]',
        })
        return null
      }
      return bodyFat.generate(r, { age: options?.age })
    },
    applyGeneratedBodyFat: (
      charId: string,
      options?: { age?: number | null },
    ): bodyFat.BodyFatMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = bodyFatFor(char)
      if (!r || !char) return null
      const g = isAcgFemale(char) ? acgGeneratedBodyFatResult({ age: options?.age }) : bodyFat.generate(r, { age: options?.age })
      if (!g) return null
      const m = bodyFat.setBase(char, r, g.成年基准体脂率)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },

    // ── 肩宽（成年基准 + 当前/阶段/比值；无档位）──
    getShoulder: (charId: string): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = shoulderFor(char)
      if (!r || !char) return null
      return shoulder.getShoulder(char, r, heightFor(char))
    },
    getShoulderBase: (charId: string): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = shoulderFor(char)
      if (!r || !char) return null
      return shoulder.getShoulderBase(char, r, heightFor(char))
    },
    getShoulderStage: (charId: string): '成人' | '儿童' | null => {
      const char = entitySystem.get('character', charId) as any
      const r = shoulderFor(char)
      if (!r || !char) return null
      return shoulder.getShoulderStage(char, r)
    },
    getShoulderAdult: (charId: string): boolean | null => {
      const char = entitySystem.get('character', charId) as any
      const r = shoulderFor(char)
      if (!r || !char) return null
      return shoulder.getShoulderAdult(char, r)
    },
    getShoulderMetrics: (charId: string): shoulder.ShoulderMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = shoulderFor(char)
      if (!r || !char) return null
      return shoulder.getMetrics(char, r, heightFor(char))
    },
    setShoulder: (charId: string, cm: number): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = shoulderFor(char)
      if (!r || !char) return null
      const m = shoulder.setBase(char, r, cm, heightFor(char))
      if (!m) return null
      eventBus.emit('character:changed', { id: charId })
      return m.当前肩宽
    },
    setShoulderCurrent: (
      charId: string,
      patch: { 当前肩宽?: number; age?: number },
    ): shoulder.ShoulderMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = shoulderFor(char)
      if (!r || !char) return null
      const m = shoulder.setCurrent(char, r, patch, heightFor(char))
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },
    generateShoulder: (options?: { age?: number | null; sex?: 'female' | 'male'; mode?: '写实' | 'ACG'; heightBase?: number }): shoulder.GeneratedShoulder | null => {
      if (options?.mode === 'ACG') return acgGeneratedShoulderResult(options)
      const r = shoulderRuntimeBySex(options?.sex)
      if (!r) return null
      if (!r.generation) {
        errorReporter.report({
          source: 'body-shape-system',
          severity: 'warning',
          message: 'generateShoulder: 未配置 [body_shape.shoulder.generation]',
        })
        return null
      }
      return shoulder.generate(r, { age: options?.age })
    },
    applyGeneratedShoulder: (
      charId: string,
      options?: { age?: number | null },
    ): shoulder.ShoulderMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = shoulderFor(char)
      if (!r || !char) return null
      let g: shoulder.GeneratedShoulder | null
      if (isAcgFemale(char)) {
        const rh = heightFor(char)
        const H = rh ? height.getHeightBase(char, rh) : null
        g = acgGeneratedShoulderResult({ age: options?.age, heightBase: H ?? undefined })
      } else {
        g = shoulder.generate(r, { age: options?.age })
      }
      if (!g) return null
      const m = shoulder.setBase(char, r, g.成年基准肩宽, heightFor(char))
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },

    // ── 男性四量组合生成 / BMI-BFP 软校验 ──
    checkMaleComposition: (height: number, weight: number, bfpPercent: number): MaleCompositionVerdict =>
      checkMaleComposition(height, weight, bfpPercent),
    generateMaleInitials: (charId: string, options?: { age?: number | null }): GeneratedMaleInitials | null =>
      generateMaleInitialsImpl(charId, options),

    // ── 女性围度（独立算法库；不影响旧胸/臀静态维度链路）──
    getCircumferenceMetrics: (charId: string): circumference.CircumferenceMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = circumferenceFor(char)
      if (!r || !char) return null
      return circumference.getMetrics(char, r)
    },
    getCircumference: (charId: string, field: circumference.CircumferenceCurrentField): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = circumferenceFor(char)
      if (!r || !char) return null
      return circumference.getCurrent(char, field, r)
    },
    getCircumferenceBase: (charId: string, field: circumference.CircumferenceCurrentField): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = circumferenceFor(char)
      if (!r || !char) return null
      return circumference.getCurrentBase(char, field, r)
    },
    getCircumferenceStage: (charId: string, field: circumference.CircumferenceCurrentField): '成人' | '儿童' | null => {
      const char = entitySystem.get('character', charId) as any
      const r = circumferenceFor(char)
      if (!r || !char) return null
      return circumference.getStage(char, field, r)
    },
    getCircumferenceAdult: (charId: string, field: circumference.CircumferenceCurrentField): boolean | null => {
      const char = entitySystem.get('character', charId) as any
      const r = circumferenceFor(char)
      if (!r || !char) return null
      return circumference.getAdult(char, field, r)
    },
    generateCircumference: (charId: string, options?: { age?: number | null }): circumference.GeneratedCircumference | null => {
      const char = entitySystem.get('character', charId) as any
      const r = circumferenceFor(char)
      if (!r || !char) return null
      return sampleGeneratedCircumference(char, r, options)
    },
    applyGeneratedCircumference: (charId: string, options?: { age?: number | null }): circumference.CircumferenceMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = circumferenceFor(char)
      if (!r || !char) return null
      const g = sampleGeneratedCircumference(char, r, options)
      if (!g) return null
      circumference.applyGenerated(char, g)
      eventBus.emit('character:changed', { id: charId })
      return circumference.getMetrics(char, r)
    },
    setCircumferenceBase: (
      charId: string,
      patch: Partial<circumference.CircumferenceBase>,
    ): circumference.CircumferenceMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = circumferenceFor(char)
      if (!r || !char) return null
      const base = circumference.setBase(char, patch, r)
      if (!base) return null
      eventBus.emit('character:changed', { id: charId })
      return circumference.getMetrics(char, r)
    },
    setCircumferenceCurrent: (
      charId: string,
      patch: Partial<circumference.CircumferenceBase>,
      age?: number,
    ): circumference.CircumferenceMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = circumferenceFor(char)
      if (!r || !char) return null
      const base = circumference.setCurrent(char, patch, age ?? null, r)
      if (!base) return null
      eventBus.emit('character:changed', { id: charId })
      return circumference.getMetrics(char, r)
    },

    // ── 女性腿长（身高锚点 × 腿身比；15 岁成熟）──
    getLegLength: (charId: string): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = legFor(char)
      if (!r || !char) return null
      return leg.getLegLength(char, r, heightFor(char))
    },
    getLegLengthBase: (charId: string): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = legFor(char)
      if (!r || !char) return null
      return leg.getLegLengthBase(char, r, heightFor(char))
    },
    getLegLengthStage: (charId: string): '成人' | '儿童' | null => {
      const char = entitySystem.get('character', charId) as any
      const r = legFor(char)
      if (!r || !char) return null
      return leg.getLegLengthStage(char, r, heightFor(char))
    },
    getLegLengthAdult: (charId: string): boolean | null => {
      const char = entitySystem.get('character', charId) as any
      const r = legFor(char)
      if (!r || !char) return null
      return leg.getLegLengthAdult(char, r, heightFor(char))
    },
    getLegLengthMetrics: (charId: string): leg.LegMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = legFor(char)
      if (!r || !char) return null
      return leg.getMetrics(char, r, heightFor(char))
    },
    getLegLengthRatio: (charId: string): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = legFor(char)
      if (!r || !char) return null
      return leg.getLegLengthRatio(char, r, heightFor(char))
    },
    getLegLengthBaseRatio: (charId: string): number | null => {
      const char = entitySystem.get('character', charId) as any
      const r = legFor(char)
      if (!r || !char) return null
      return leg.getLegLengthBaseRatio(char, r, heightFor(char))
    },
    setLegLength: (charId: string, cm: number): leg.LegMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = legFor(char)
      if (!r || !char) return null
      const m = leg.setBase(char, r, cm, heightFor(char))
      if (!m) return null
      eventBus.emit('character:changed', { id: charId })
      return m
    },
    setLegLengthCurrent: (
      charId: string,
      patch: { 当前腿长?: number; age?: number },
    ): leg.LegMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = legFor(char)
      if (!r || !char) return null
      const m = leg.setCurrent(char, r, heightFor(char), patch)
      if (!m) return null
      eventBus.emit('character:changed', { id: charId })
      return m
    },
    generateLegLength: (charId: string, options?: { age?: number | null }): leg.GeneratedLeg | null => {
      const char = entitySystem.get('character', charId) as any
      const r = legFor(char)
      if (!r || !char) return null
      return sampleGeneratedLeg(char, r, options)
    },
    applyGeneratedLegLength: (charId: string, options?: { age?: number | null }): leg.LegMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = legFor(char)
      if (!r || !char) return null
      const g = sampleGeneratedLeg(char, r, options)
      if (!g) return null
      const m = leg.setBase(char, r, g.成年基准腿长, heightFor(char))
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },

    // ── 阴茎 ──
    getPenisMetrics: (charId: string): penis.PenisMetrics | null => {
      const r = getPenis()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      return penis.getMetrics(char, r)
    },
    resolvePenis: (charId: string, sOverride?: number): penis.PenisMetrics | null => {
      const r = getPenis()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      return penis.resolve(char, r, sOverride)
    },
    setPenisBase: (charId: string, patch: any): penis.PenisMetrics | null => {
      const r = getPenis()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      const m = penis.setBase(char, r, patch)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },
    generatePenis: (options?: generate.GeneratePenisOptions): generate.GeneratedPenis | null =>
      sampleGeneratedPenis(getPenis(), options),
    applyGeneratedPenis: (charId: string, options?: generate.GeneratePenisOptions): penis.PenisMetrics | null => {
      const r = getPenis()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      const g = sampleGeneratedPenis(r, options)
      if (!g) return null
      const m = penis.setBase(char, r, {
        成年基准长度: g.成年基准长度,
        成年基准围度: g.成年基准围度,
        长度膨胀系数: g.长度膨胀系数,
        围度膨胀系数: g.围度膨胀系数,
        最大硬度: g.最大硬度,
      })
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },
    setPenisFlaccid: (
      charId: string,
      patch: { 疲软长度?: number; 疲软围度?: number; 疲软直径?: number; age?: number },
    ): penis.PenisMetrics | null => {
      const r = getPenis()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      const m = penis.setFlaccid(char, r, patch)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },
    getPenisTier: (charId: string): string | null => {
      const r = getPenis()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      return penis.getTier(char, r)
    },
    getPenisSizeRank: (charId: string): number | null => {
      const r = getPenis()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      return penis.getSizeRank(char, r)
    },
    getExcitement: (charId: string): number | null => {
      const r = getPenis()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      return penis.readExcitement(char, r)
    },
    setExcitement: (charId: string, s: number): number | null => {
      const r = getPenis()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      const v = penis.writeExcitement(char, r, s)
      if (v === null) return null
      const m = penis.getMetrics(char, r)
      eventBus.emit('body-shape:excitement_changed', {
        id: charId,
        s: v,
        当前长度: m?.当前长度,
        当前围度: m?.当前围度,
        当前直径: m?.当前直径,
        当前硬度: m?.当前硬度,
      })
      return v
    },

    // ── 阴道（女性；静息/兴奋双状态，无 S/Hill）──
    getVaginaMetrics: (charId: string, state?: vagina.VaginaState): vagina.VaginaMetrics | null => {
      const r = getVagina()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      return vagina.getMetrics(char, r, state)
    },
    resolveVagina: (charId: string, state?: vagina.VaginaState, age?: number): vagina.VaginaMetrics | null => {
      const r = getVagina()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      return vagina.resolve(char, r, state, age)
    },
    setVaginaBase: (charId: string, patch: any): vagina.VaginaMetrics | null => {
      const r = getVagina()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      const m = vagina.setBase(char, r, patch)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },
    setVaginaResting: (
      charId: string,
      patch: { 当前静息深度?: number; 当前静息腔径?: number; age?: number },
    ): vagina.VaginaMetrics | null => {
      const r = getVagina()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      const m = vagina.setResting(char, r, patch)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },
    setVaginaState: (charId: string, state: vagina.VaginaState): vagina.VaginaMetrics | null => {
      const r = getVagina()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      const m = vagina.setState(char, r, state)
      if (!m) return null
      eventBus.emit('body-shape:vagina_state_changed', {
        id: charId,
        状态: m.状态,
        兴奋: m.兴奋,
        当前深度: m.当前深度,
        当前静息腔径: m.当前静息腔径,
        当前内段腔径: m.当前内段腔径,
        当前外段腔径: m.当前外段腔径,
      })
      return m
    },
    getVaginaState: (charId: string): vagina.VaginaState | null => {
      const r = getVagina()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      return vagina.getState(char, r)
    },
    generateVagina: (options?: generate.GenerateVaginaOptions): generate.GeneratedVagina | null =>
      sampleGeneratedVagina(getVagina(), options),
    applyGeneratedVagina: (charId: string, options?: generate.GenerateVaginaOptions): vagina.VaginaMetrics | null => {
      const r = getVagina()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      const g = sampleGeneratedVagina(r, options)
      if (!g) return null
      const m = vagina.setBase(char, r, {
        成年基准静息深度: g.成年基准静息深度,
        成年基准静息腔径: g.成年基准静息腔径,
        深度膨胀系数: g.深度膨胀系数,
        内段膨胀系数: g.内段膨胀系数,
        外段收缩系数: g.外段收缩系数,
      })
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },

    // ── 增量写 ──
    // dim: bust/hip（胸/臀）| height（身高成年基准）| weight（体重成年基准）| body_fat（体脂率成年基准）| shoulder（肩宽成年基准）| penis_length/penis_diameter（阴茎，内容面单位）
    adjust: (charId: string, dimKey: string, delta: number): number | null => {
      if (dimKey === 'height') {
        const char = entitySystem.get('character', charId) as any
        const r = heightFor(char)
        if (!r || !char) return null
        const res = height.adjustBase(char, r, delta)
        if (!res) return null
        if (res.value === res.old) return res.value
        eventBus.emit('character:changed', { id: charId })
        eventBus.emit('body-shape:adjusted', {
          id: charId,
          dim: dimKey,
          delta: res.value - res.old,
          old: res.old,
          value: res.value,
          tier: res.tier,
        })
        return res.value
      }
      if (dimKey === 'weight') {
        const char = entitySystem.get('character', charId) as any
        const r = weightFor(char)
        if (!r || !char) return null
        const res = weight.adjustBase(char, r, delta)
        if (!res) return null
        if (res.value === res.old) return res.value
        eventBus.emit('character:changed', { id: charId })
        eventBus.emit('body-shape:adjusted', {
          id: charId,
          dim: dimKey,
          delta: res.value - res.old,
          old: res.old,
          value: res.value,
        })
        return res.value
      }
      if (dimKey === 'body_fat') {
        const char = entitySystem.get('character', charId) as any
        const r = bodyFatFor(char)
        if (!r || !char) return null
        const res = bodyFat.adjustBase(char, r, delta)
        if (!res) return null
        if (res.value === res.old) return res.value
        eventBus.emit('character:changed', { id: charId })
        eventBus.emit('body-shape:adjusted', {
          id: charId,
          dim: dimKey,
          delta: res.value - res.old,
          old: res.old,
          value: res.value,
        })
        return res.value
      }
      if (dimKey === 'shoulder') {
        const char = entitySystem.get('character', charId) as any
        const r = shoulderFor(char)
        if (!r || !char) return null
        const res = shoulder.adjustBase(char, r, delta)
        if (!res) return null
        if (res.value === res.old) return res.value
        eventBus.emit('character:changed', { id: charId })
        eventBus.emit('body-shape:adjusted', {
          id: charId,
          dim: dimKey,
          delta: res.value - res.old,
          old: res.old,
          value: res.value,
        })
        return res.value
      }
      if (dimKey === 'penis_length' || dimKey === 'penis_diameter') {
        const r = getPenis()
        const char = entitySystem.get('character', charId) as any
        if (!r || !char) return null
        const res = penis.adjustBase(char, r, dimKey, delta)
        if (!res) return null
        if (res.value === res.old) return res.value
        const m = penis.getMetrics(char, r)
        eventBus.emit('character:changed', { id: charId })
        eventBus.emit('body-shape:adjusted', {
          id: charId,
          dim: dimKey,
          delta: res.value - res.old,
          old: res.old,
          value: res.value,
          tier: res.tier,
          年龄: m?.年龄,
          成长因子长度: m?.成长因子长度,
          成长因子围度: m?.成长因子围度,
        })
        return res.value
      }
      const circField = CIRC_ADJUST[dimKey]
      if (circField) {
        const char = entitySystem.get('character', charId) as any
        const r = circumferenceFor(char)
        if (!r || !char) return null
        const old = circumference.getCurrentBase(char, circField, r)
        if (old === null) return null
        const base = circumference.adjustBase(char, circField, delta, r)
        if (!base) return null
        const value = base[circField]
        if (value === old) return value
        eventBus.emit('character:changed', { id: charId })
        eventBus.emit('body-shape:adjusted', {
          id: charId,
          dim: dimKey,
          delta: value - old,
          old,
          value,
        })
        return value
      }
      if (dimKey === 'leg_length') {
        const r = getLeg()
        const char = entitySystem.get('character', charId) as any
        if (!r || !char) return null
        const res = leg.adjustBase(char, r, delta)
        if (!res) return null
        if (res.value === res.old) return res.value
        eventBus.emit('character:changed', { id: charId })
        eventBus.emit('body-shape:adjusted', {
          id: charId,
          dim: dimKey,
          delta: res.value - res.old,
          old: res.old,
          value: res.value,
        })
        return res.value
      }
      if (dimKey === 'bust' || dimKey === 'hip') {
        return adjustBustHip(charId, dimKey, delta)
      }
      return null
    },

    // 条件代理域转发目标
    resolvePath,
  })
}






