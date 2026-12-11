import { describe, expect, it } from 'vitest'
import type { FeatureGrowthDef } from './types'
import type { GrowthPolicyConfig } from './growth-policy'
import { diagnoseBodyShape } from './diagnostics'

const GROWTH: FeatureGrowthDef = {
  age_start: 0,
  age_mature: 16,
  factors: {
    height: { '1': 0.58, '10': 0.855, '14': 0.978, '16': 1 },
    weight: { '1': 0.30, '10': 0.65, '14': 0.91, '16': 1 },
    under: { '1': 0.66, '10': 0.85, '14': 0.95, '16': 1 },
    cup: { '1': 0.03, '10': 0.15, '14': 0.85, '16': 1 },
    hip: { '1': 0.60, '10': 0.82, '14': 0.95, '16': 1 },
    thigh: { '1': 0.70, '10': 0.82, '14': 0.94, '16': 1 },
    waist: { '1': 0.78, '10': 0.90, '14': 0.98, '16': 1 },
  },
}
const CFG: GrowthPolicyConfig = {
  defaultAnchorAge: 18,
  limits: { cup: { plausibleMax: 36, warnAt: 28 } },
  correlationBustHeightMax: 0.68,
  correlationBmi: [14, 32],
}
const growthOf = () => GROWTH
const mk = (over: any = {}) => ({
  id: 'd1',
  base: { 性别: 2, 年龄: 16 },
  body_shape: { 定型年龄: 16, 成年基准身高: 156, 成年基准体重: 43, 围度: { 成年基准: { 下胸围: 70, 罩杯差: 11, 腰围: 57, 臀围: 82, 大腿围: 46 } } },
  ...over,
})

describe('diagnostics', () => {
  it('正常数据：无诊断', () => {
    expect(diagnoseBodyShape(mk(), CFG, growthOf, '写实')).toEqual([])
  })

  it('投影超过支持上界：ceiling', () => {
    const char = mk({ body_shape: { 定型年龄: 10, 成年基准身高: 156, 围度: { 成年基准: { 下胸围: 70, 罩杯差: 10 } } } })
    char.base.年龄 = 14
    const ds = diagnoseBodyShape(char, CFG, growthOf, '写实')
    expect(ds.some(d => d.channel === 'cup' && d.reason === 'ceiling')).toBe(true)
  })

  it('135cm + 36 罩杯：相关性只告警、不改值', () => {
    const char = mk({ body_shape: { 定型年龄: 16, 成年基准身高: 135, 围度: { 成年基准: { 下胸围: 66, 罩杯差: 36 } } } })
    const ds = diagnoseBodyShape(char, CFG, growthOf, '写实')
    expect(ds.some(d => d.reason === 'correlation')).toBe(true)
    expect(char.body_shape.围度.成年基准.罩杯差).toBe(36)
  })

  it('BMI 越界', () => {
    const char = mk({ body_shape: { 定型年龄: 16, 成年基准身高: 135, 成年基准体重: 60, 围度: { 成年基准: { 下胸围: 60, 罩杯差: 5 } } } })
    expect(diagnoseBodyShape(char, CFG, growthOf, '写实').some(d => d.reason === 'bmi')).toBe(true)
  })
})
