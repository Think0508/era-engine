// body-shape 低层查询库面（2026-12-10 从 index.ts 拆出）。
// 运行时公共 API 只暴露 getSnapshot / resolvePath（index.ts 注册）；
// 本文件保留逐字段 getter/setter 供算法测试与插件内部使用，不是跨插件稳定契约。

import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { errorReporter } from '../../core/error-reporter'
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
import {
  CIRC_ADJUST, adjustBustHip, acgGeneratedBodyFatResult, acgGeneratedShoulderResult,
  acgGeneratedWeightResult, applyAcgDesignImpl, applyGeneratedShapeImpl, bodyFatFor, bodyFatRuntimeBySex,
  checkMaleComposition, circumferenceFor, diagnoseImpl, generateAcgInitialsImpl, generateMaleInitialsImpl,
  getAdultProjection, getAnchorAgeValue, getBustValue, getBodyAtAgeImpl, getGrowthModeValue, getGrowthTimingValue, getHipValue, getLeg,
  type GeneratedMaleInitials, type MaleCompositionVerdict,
  getPenis, getShapeModeValue, getVagina, heightFor, heightRuntimeBySex, isAcgFemale,
  modeOf, readBaseAge, sampleShapeFor, sexOf,
  legFor, sampleGeneratedCircumference, sampleGeneratedLeg, sampleGeneratedPenis,
  sampleGeneratedVagina, setAnchorAgeValue, setBustValue, setGrowthModeValue, setGrowthTimingValue, setHipValue, setShapeModeValue,
  shoulderFor, shoulderRuntimeBySex, weightFor, weightRuntimeBySex, shapeFor,
} from './runtime'
import * as shape from './shape'
import { resolvePath } from './resolve-path'

export const bodyShapeQuery: any = {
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

    // ── 定型锚点 / 成长模式 ──
    getAnchorAge: getAnchorAgeValue,
    setAnchorAge: setAnchorAgeValue,
    getGrowthMode: getGrowthModeValue,
    setGrowthMode: setGrowthModeValue,
    getAdultProjection,
    diagnose: diagnoseImpl,

    // ── 身高（定型基准 + 当前/阶段/档位；男/女分派）──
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
      const m = height.setBase(char, r, g.定型基准身高)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },

    // ── 体重（定型基准 + 当前/阶段；无档位）──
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
      const m = weight.setBase(char, r, g.定型基准体重)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },

    // ── 体脂率（定型基准 + 当前/阶段；无档位）──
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
      const m = bodyFat.setBase(char, r, g.定型基准体脂率)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },

    // ── 肩宽（定型基准 + 当前/阶段/比值；无档位）──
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
      const m = shoulder.setBase(char, r, g.定型基准肩宽, heightFor(char))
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
      // 胸型/八字奶属于形状分类（无成长）；与胸围数值一起随机生成。
      applyGeneratedShapeImpl(charId, { only: ['胸型', '八字奶'], emit: false })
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
      const m = leg.setBase(char, r, g.定型基准腿长, heightFor(char))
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
        定型基准长度: g.定型基准长度,
        定型基准围度: g.定型基准围度,
        长度膨胀系数: g.长度膨胀系数,
        围度膨胀系数: g.围度膨胀系数,
        最大硬度: g.最大硬度,
        持久度: g.持久度,
        恢复力: g.恢复力,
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
    getRelativeHardness: (charId: string): number | null => {
      const r = getPenis()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      return penis.readRelativeHardness(char, r)
    },
    setRelativeHardness: (charId: string, s: number): number | null => {
      const r = getPenis()
      const char = entitySystem.get('character', charId) as any
      if (!r || !char) return null
      const v = penis.writeRelativeHardness(char, r, s)
      if (v === null) return null
      const m = penis.getMetrics(char, r)
      eventBus.emit('body-shape:relative_hardness_changed', {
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
        定型基准静息深度: g.定型基准静息深度,
        定型基准静息腔径: g.定型基准静息腔径,
        深度膨胀系数: g.深度膨胀系数,
        内段膨胀系数: g.内段膨胀系数,
        外段收缩系数: g.外段收缩系数,
      })
      if (m) {
        // 阴唇形状属于形状分类（无成长）；与阴道数值一起随机生成。
        applyGeneratedShapeImpl(charId, { only: ['阴唇形状'], emit: false })
        eventBus.emit('character:changed', { id: charId })
      }
      return m
    },

    // ── 女性形状分类（胸型/八字奶/阴唇形状；生成即定，不参与成长；写实/ACG 共用）──
    getShapeMetrics: (charId: string): shape.ShapeMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = shapeFor(char)
      if (!r || !char) return null
      return shape.getMetrics(char, r)
    },
    setShapeBase: (charId: string, patch: Partial<shape.ShapeAuthored>): shape.ShapeMetrics | null => {
      const char = entitySystem.get('character', charId) as any
      const r = shapeFor(char)
      if (!r || !char) return null
      const m = shape.setBase(char, r, patch)
      if (m) eventBus.emit('character:changed', { id: charId })
      return m
    },
    generateShape: (options?: { only?: readonly shape.ShapeKey[] }): Partial<shape.ShapeAuthored> | null =>
      sampleShapeFor(options),
    applyGeneratedShape: (
      charId: string,
      options?: { only?: readonly shape.ShapeKey[] },
    ): shape.ShapeMetrics | null => applyGeneratedShapeImpl(charId, options),

    // ── 增量写 ──
    // dim: bust/hip（胸/臀）| height（身高定型基准）| weight（体重定型基准）| body_fat（体脂率定型基准）| shoulder（肩宽定型基准）| penis_length/penis_diameter（阴茎，内容面单位）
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
}

/** 一次取全身体快照（公共 API 的深入口）。 */
export interface BodySnapshot {
  id: string
  mode: '写实' | 'ACG'
  sex: 'female' | 'male' | null
  age: number | null
  height: height.HeightMetrics | null
  weight: weight.WeightMetrics | null
  bodyFat: bodyFat.BodyFatMetrics | null
  shoulder: shoulder.ShoulderMetrics | null
  circumference: circumference.CircumferenceMetrics | null
  leg: leg.LegMetrics | null
  penis: penis.PenisMetrics | null
  penisSizeRank: number | null
  vagina: vagina.VaginaMetrics | null
  shape: shape.ShapeMetrics | null
  relativeHardness: number | null
  bust: number | null
  hip: number | null
  growthTiming: acg.AcgTimingValues | null
}

export interface SnapshotOptions {
  /** 只计算这些字段（其余返回 null）；缺省 = 全部。热路径只读单项时用，避免全维度计算。 */
  only?: readonly (keyof BodySnapshot)[]
}

export function getSnapshot(charId: string, options?: SnapshotOptions): BodySnapshot | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  const only = options?.only
  const want = (key: keyof BodySnapshot): boolean => !only || only.includes(key)
  const rh = heightFor(char)
  const rw = weightFor(char)
  const rb = bodyFatFor(char)
  const rs = shoulderFor(char)
  const rc = circumferenceFor(char)
  const rl = legFor(char)
  const rp = getPenis()
  const rv = getVagina()
  const rshape = shapeFor(char)
  const sex = sexOf(char)
  return {
    id: charId,
    mode: modeOf(char),
    sex: sex === 2 ? 'female' : sex === 1 ? 'male' : null,
    age: readBaseAge(char),
    height: want('height') && rh ? height.getMetrics(char, rh) : null,
    weight: want('weight') && rw ? weight.getMetrics(char, rw) : null,
    bodyFat: want('bodyFat') && rb ? bodyFat.getMetrics(char, rb) : null,
    shoulder: want('shoulder') && rs ? shoulder.getMetrics(char, rs, rh) : null,
    circumference: want('circumference') && rc ? circumference.getMetrics(char, rc) : null,
    leg: want('leg') && rl ? leg.getMetrics(char, rl, rh) : null,
    penis: want('penis') && rp ? penis.getMetrics(char, rp) : null,
    penisSizeRank: want('penisSizeRank') && rp ? penis.getSizeRank(char, rp) : null,
    vagina: want('vagina') && rv ? vagina.getMetrics(char, rv) : null,
    shape: want('shape') && rshape ? shape.getMetrics(char, rshape) : null,
    relativeHardness: want('relativeHardness') && rp ? penis.readRelativeHardness(char, rp) : null,
    bust: want('bust') ? getBustValue(charId) : null,
    hip: want('hip') ? getHipValue(charId) : null,
    growthTiming: want('growthTiming') ? getGrowthTimingValue(charId) : null,
  }
}
