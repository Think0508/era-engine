// 注释：女性形状分类 feature 的存储/派生/生成逻辑（body-shape-system 内部模块）。
//
// 存储（char.body_shape.形状）：胸型 / 八字奶 / 阴唇形状。
//   胸型 = 基础三型（水滴型 / 圆润型 / 竹笋型）；大小只改变显示名（吊钟/荷包蛋/小荷包蛋…），
//   由内容按当前罩杯差自行映射，不另存显示名。
//   八字奶 = 基础三型之外都可能存在的外扩布尔值（独立于胸型）。
//   阴唇形状 = 蝴蝶型 / 馒头型 / 一线天 / 鲍鱼型 / 水滴型 / 柳叶型 / 船型。
// 这三个量出生或生成时一次定下，**不参与年龄成长**：任意年龄都等于 authored 值，无当前/基准之分。
// 写实与 ACG 共用同一套数据与算法（ACG 段不重复定义）。

import type { ShapeFallbackDef, ShapeGenerationDef } from './types'
import { createWarnOnce } from './warnings'
import { weightedChoice, type Rng } from './generate'

const PAYLOAD = 'body_shape'
const SECTION = '形状'

export const SHAPE_KEYS = ['胸型', '八字奶', '阴唇形状'] as const
export type ShapeKey = typeof SHAPE_KEYS[number]

export const BREAST_SHAPES = ['水滴型', '圆润型', '竹笋型'] as const
export type BreastShape = typeof BREAST_SHAPES[number]

export interface ShapeRuntime {
  sexValue: number
  fallback: ShapeFallbackDef
  generation?: ShapeGenerationDef
}

export interface ShapeAuthored {
  胸型: string
  八字奶: boolean
  阴唇形状: string
}

export type ShapeMetrics = ShapeAuthored

export type GeneratedShape = ShapeAuthored

const warnings = createWarnOnce('形状数据')
const warnOnce = warnings.warnOnce

export function clearShapeWarnings(): void {
  warnings.clear()
}

export function isApplicable(char: any, r: ShapeRuntime): boolean {
  return !!char?.base && char.base['性别'] === r.sexValue
}

function payloadOf(char: any): any {
  if (!char[PAYLOAD] || typeof char[PAYLOAD] !== 'object') char[PAYLOAD] = {}
  return char[PAYLOAD]
}

function shapeBlock(char: any): any {
  const bs = payloadOf(char)
  if (!bs[SECTION] || typeof bs[SECTION] !== 'object') bs[SECTION] = {}
  return bs[SECTION]
}

function knownValues(r: ShapeRuntime, key: ShapeKey): Record<string, number> | undefined {
  if (key === '胸型') return r.generation?.breast?.type_weights
  if (key === '阴唇形状') return r.generation?.labia?.weights
  return undefined
}

function isValid(key: ShapeKey, v: any, r: ShapeRuntime): boolean {
  if (key === '八字奶') return typeof v === 'boolean'
  if (typeof v !== 'string' || !v) return false
  const known = knownValues(r, key)
  return !known || Object.prototype.hasOwnProperty.call(known, v)
}

function reportInvalid(char: any, key: ShapeKey, v: any): void {
  const rule = key === '八字奶'
    ? '需为 boolean'
    : `需为非空字符串且属于 [body_shape.shape.generation] 生成权重表中的形状`
  warnOnce(char, `${key}=${String(v)} 非法（${rule}），使用 fallback`)
}

// 读三个分类值（payload → fallback；不写入）
export function readAuthored(char: any, r: ShapeRuntime): ShapeAuthored {
  const p = char?.[PAYLOAD]?.[SECTION]
  const out: any = {}
  for (const key of SHAPE_KEYS) {
    const v = p?.[key]
    if (isValid(key, v, r)) {
      out[key] = v
    } else {
      if (v !== undefined) reportInvalid(char, key, v)
      out[key] = r.fallback[key]
    }
  }
  return out as ShapeAuthored
}

// 一致化 + 懒物化：补齐缺失/非法分类值（fallback）
export function reconcile(char: any, r: ShapeRuntime): boolean {
  if (!isApplicable(char, r)) return false
  const p = shapeBlock(char)
  let changed = false
  for (const key of SHAPE_KEYS) {
    const v = p[key]
    if (!isValid(key, v, r)) {
      if (v !== undefined) reportInvalid(char, key, v)
      p[key] = r.fallback[key]
      changed = true
    }
  }
  return changed
}

export function getMetrics(char: any, r: ShapeRuntime): ShapeMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  return readAuthored(char, r)
}

// 纯查询（零写入）
export function resolve(char: any, r: ShapeRuntime): ShapeMetrics | null {
  if (!isApplicable(char, r)) return null
  return readAuthored(char, r)
}

export function setBase(char: any, r: ShapeRuntime, patch: any): ShapeMetrics | null {
  if (!isApplicable(char, r)) return null
  reconcile(char, r)
  const p = shapeBlock(char)
  for (const key of SHAPE_KEYS) {
    const v = patch?.[key]
    if (v === undefined) continue
    if (!isValid(key, v, r)) {
      reportInvalid(char, key, v)
      return null
    }
    p[key] = v
  }
  return getMetrics(char, r)
}

// 纯随机生成：按 keys 抽形状（缺省 = 全部）；只返回抽到的键。
export function sampleShapeKeys(
  generation: ShapeGenerationDef | undefined,
  fallback: ShapeFallbackDef,
  keys: readonly ShapeKey[] = SHAPE_KEYS,
  rng: Rng = Math.random,
): Partial<ShapeAuthored> {
  const breast = generation?.breast
  const labia = generation?.labia
  const out: Partial<ShapeAuthored> = {}
  for (const key of keys) {
    if (key === '胸型') out.胸型 = breast ? weightedChoice(breast.type_weights, rng) : fallback.胸型
    else if (key === '八字奶') out.八字奶 = breast ? rng() < breast.outer_prob : fallback.八字奶
    else out.阴唇形状 = labia ? weightedChoice(labia.weights, rng) : fallback.阴唇形状
  }
  return out
}

// 纯随机生成（全量）：胸型/八字奶/阴唇形状一次抽定。
export function sampleShape(
  generation: ShapeGenerationDef | undefined,
  fallback: ShapeFallbackDef,
  rng: Rng = Math.random,
): GeneratedShape {
  return sampleShapeKeys(generation, fallback, SHAPE_KEYS, rng) as GeneratedShape
}
