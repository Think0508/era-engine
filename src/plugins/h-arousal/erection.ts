// h-arousal 勃起层：兴奋度 → 勃起百分比 E → 绝对硬度 gf → 插入三档。
// E = S × 疲软因子（v1 线性）；硬度 gf = body-shape 最大硬度 × E / 100。
// 不应期只压勃起换算（疲软因子 < 1 并线性回升），不改兴奋度、不阻止射精。
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { getEntityAttr, ATTR } from '../../core/entity-utils'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { getDefinition } from '../../core/definition-registry'
import { errorReporter } from '../../core/error-reporter'
import type { ArousalParams } from './types'

export type InsertionTier = 'normal' | 'assisted' | 'none'

/** 本文件消费的 body-shape 阴茎指标子集（完整形状见 body-shape-system/penis.ts）。 */
interface PenisMetricsLike {
  最大硬度?: number
  当前硬度?: number
  持久度?: number
  恢复力?: number
}

/** 插入三档（判绝对硬度 gf）：>550 正常；400–550 需辅助（含 500–550 未定义区间，取保守值）；<400 不可插入。 */
export function tierOfHardness(gf: number): InsertionTier {
  if (gf > 550) return 'normal'
  if (gf >= 400) return 'assisted'
  return 'none'
}

function now(): number {
  return gameTimeToTotalMinutes(gameContext.getContext().time)
}

function params(): Partial<ArousalParams> {
  return (getDefinition('arousal_parameters') as Partial<ArousalParams>) ?? {}
}

/** 读阴茎指标：body-shape 未启用（无该 API）→ 无阴茎概念，返回 null；
 *  已启用但读取抛错 → 照报，不静默吞。
 *  传 s 时走 `resolvePenis`（纯查询、假想相对硬度），由 body-shape 的公式派生当前尺寸/硬度。 */
function penisMetrics(charId: string, s?: number): PenisMetricsLike | null {
  const canResolve = apiSystem.has('body-shape', 'resolvePenis')
  if (!canResolve && !apiSystem.has('body-shape', 'getSnapshot')) return null
  try {
    return canResolve
      ? apiSystem.callSync('body-shape', 'resolvePenis', charId, s) ?? null
      : apiSystem.callSync('body-shape', 'getSnapshot', charId, { only: ['penis'] })?.penis ?? null
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    errorReporter.report({
      source: 'h-arousal',
      severity: 'error',
      message: `读取阴茎指标失败（${charId}）：${msg}`,
      suggestion: '检查 body-shape-system 的 resolvePenis/getSnapshot 实现与数据',
    })
    return null
  }
}

/** 是否有阴茎（body-shape 有该角色的阴茎数据）；body-shape 未启用 = 无阴茎概念。 */
export function hasPenis(charId: string): boolean {
  return penisMetrics(charId) !== null
}

/** 不应期疲软因子：不应期内从 refractory_flaccid_start 线性回升到 1；无不应期（或已到期）= 1。 */
export function flaccidFactor(charId: string): number {
  const c = entitySystem.get('character', charId) as any
  const start = c?.action_info?.refractory_start
  const until = c?.action_info?.refractory_until
  if (typeof start !== 'number' || typeof until !== 'number') return 1
  const t = now()
  if (t >= until) return 1
  const p0 = params().refractory_flaccid_start ?? 0.1
  if (t <= start) return p0
  // 不应期不足 1 分钟时也至少按 1 分钟计，避免除以 0/负跨度
  const progress = (t - start) / Math.max(1, until - start)
  return p0 + (1 - p0) * progress
}

export interface Erection {
  excitement: number
  erectionPercent: number
  hardnessGf: number
  insertionTier: InsertionTier
}

/** 兴奋度（0–100，有效值）→ E = S × 疲软因子 → gf = 最大硬度 × E / 100 → 档。无阴茎（女性/未启用）= 硬度 0、none。 */
export function getErection(charId: string): Erection {
  const c = entitySystem.get('character', charId) as any
  const excitement = Math.max(0, Math.min(params().arousal_max ?? 100, Number(getEntityAttr(c, ATTR.AROUSAL_STATE) ?? 0)))
  const erectionPercent = excitement * flaccidFactor(charId)
  // 相对硬度 E 传给 body-shape，由其实例公式派生当前硬度；API 缺失时退化为同一线性式
  const metrics = penisMetrics(charId, erectionPercent)
  const hardnessGf = metrics?.当前硬度 ?? Number(metrics?.最大硬度 ?? 0) * erectionPercent / 100
  return { excitement, erectionPercent, hardnessGf, insertionTier: tierOfHardness(hardnessGf) }
}

export function getInsertionTier(charId: string): InsertionTier {
  return getErection(charId).insertionTier
}

/** 有效射精欲上限 = 基准上限 × (0.5 + 持久度/100)：持久度越高，越能忍。
 *  body-shape 未启用（无阴茎概念）→ 持久度按 50，即不修正。 */
export function getEjaculationLimit(charId: string): number {
  const c = entitySystem.get('character', charId) as any
  const baseMax = Number(c?.base?.[ATTR.EJA_GAUGE_MAX] ?? 1000)
  const persistence = Math.max(0, Math.min(100, Number(penisMetrics(charId)?.持久度 ?? 50)))
  return baseMax * (0.5 + persistence / 100)
}

export function isRefractory(charId: string): boolean {
  const c = entitySystem.get('character', charId) as any
  const until = c?.action_info?.refractory_until
  return typeof until === 'number' && now() < until
}

/** 进入不应期：时长 = refractory_base_minutes + (1 − 恢复力/100) × refractory_range_minutes。
 *  只写 action_info 时间记录，不碰兴奋度。 */
export function startRefractory(charId: string): void {
  const c = entitySystem.get('character', charId) as any
  if (!c) return
  const recovery = Math.max(0, Math.min(100, Number(penisMetrics(charId)?.恢复力 ?? 50)))
  const p = params()
  const duration = (p.refractory_base_minutes ?? 10) + (1 - recovery / 100) * (p.refractory_range_minutes ?? 50)
  if (!c.action_info) c.action_info = {}
  const t = now()
  c.action_info.refractory_start = t
  c.action_info.refractory_until = t + duration
}
