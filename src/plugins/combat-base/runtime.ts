// combat-base 运行时服务（2026-12-10 从 index.ts 拆出）。
// 拥有：钩子表、战斗动作表、施加器表、技能蓝耗提供者、公式明细环形缓冲。
// 不拥有：当前战斗场景（见 combat-state.ts）、回合循环、伤害管线。
import { bindingResolver } from '../../core/binding-resolver'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { narrativeLog } from '../../core/narrative-log'
import {
  clearChannels, formatChannelBag, formatParts, mergeChannelBags,
  normalizeFormulaResult, zeroChannelBag,
} from './formula-channels'
import type { ChannelBag, FormulaRecord } from './formula-channels'
import type { CombatStats, StatOverlay } from './effect-instance'
import type { ApplyHandler, BattleActionHandler, CombatRuleSet, HookHandler, SkillCostProvider } from './types'

/** 效果/反击链递归深度上限（合同：64 层强制断链；CombatScene.depthBudget 的初值） */
export const MAX_JOB_DEPTH = 64

// ── 钩子系统 ────────────────────────────────────────────────────────────
// 覆盖型（子插件独占）：initiative / hit_rate / base_damage / crit_rate / crit_mul / float_mul / defense_value
// 链式（多 handler 依次执行）：battle_start / combatant_init / turn_start / turn_end
const hooks = new Map<string, HookHandler[]>()
const overrideHooks = new Map<string, HookHandler>()

const OVERRIDE_HOOK_NAMES = new Set([
  'initiative', 'hit_rate', 'base_damage', 'crit_rate', 'crit_mul', 'float_mul', 'defense_value',
  'final_damage', 'is_attack_skill',
])

/** 注册钩子：覆盖型独占，其余按注册顺序链式执行。 */
export function registerHook(hookName: string, handler: HookHandler): void {
  if (OVERRIDE_HOOK_NAMES.has(hookName)) {
    overrideHooks.set(hookName, handler)
  } else {
    const list = hooks.get(hookName) ?? []
    list.push(handler)
    hooks.set(hookName, list)
  }
}

// ── 战斗动作注册表 ──────────────────────────────────────────────────────
// 动作 handler 签名：(actCtx) => void | Promise<void>
// actCtx = { combat, job, self, target, effect, pendingDamage, overlay, canceledRef }
const battleActions = new Map<string, BattleActionHandler>()

export function registerBattleAction(name: string, handler: BattleActionHandler): void {
  if (battleActions.has(name)) throw new Error(`战斗动作 '${name}' 重复注册`)
  battleActions.set(name, handler)
}

export function getBattleActionNames(): string[] {
  return [...battleActions.keys()]
}

export function getBattleAction(name: string): BattleActionHandler | undefined {
  return battleActions.get(name)
}

/** API 路径：允许覆盖（子插件热重载安全）；内部注册仍走 registerBattleAction 的重复保护。 */
export function setBattleAction(name: string, handler: BattleActionHandler): void {
  battleActions.set(name, handler)
}

/**
 * 规则集统一入口（2026-12-10）：一次注册钩子/动作/施加器。
 * 动作与施加器按名字覆盖（幂等，热重载安全）；链式钩子会追加（由 reset 清理）。
 */
export function registerCombatRuleSet(rules: CombatRuleSet): void {
  for (const [name, handler] of Object.entries(rules.hooks ?? {})) registerHook(name, handler)
  for (const [name, handler] of Object.entries(rules.actions ?? {})) setBattleAction(name, handler)
  for (const [name, handler] of Object.entries(rules.appliers ?? {})) registerApplyHandler(name, handler)
}

// ── 施加器注册表（zone 型条目的"怎么挂"）────────────────────────────────
// 缺省施加器 'mount' = 直接挂载（含 merge/层数/时长）；插件可注册专用施加器
// （如上层规则集的 apply_poison 先算 M 再挂、apply_element 处理冰火相消）。
// ctx: { combat, caster, target, entry: ResolvedEffect, inst, sourceId }
const applyHandlers = new Map<string, ApplyHandler>()

export function registerApplyHandler(name: string, handler: ApplyHandler): void {
  applyHandlers.set(name, handler)
}

export function getApplyHandlerNames(): string[] {
  return [...applyHandlers.keys()]
}

export function getApplyHandler(name: string): ApplyHandler | undefined {
  return applyHandlers.get(name)
}

// ── 技能蓝耗提供者（2026-09-23 秘籍-技能系统）────────────────────────────
// 技能定义**没写 `cost`** 时，由外部（manual-system 按秘籍品级表）给蓝耗；
// 技能显式写 cost → 显式值优先，提供者不参与。
const skillCostProviders: SkillCostProvider[] = []

/** 注册技能蓝耗提供者（幂等：同一函数重复注册忽略） */
export function registerSkillCostProvider(fn: SkillCostProvider): void {
  if (typeof fn === 'function' && !skillCostProviders.includes(fn)) skillCostProviders.push(fn)
}

/** 测试/重载用：清空提供者 */
export function __resetSkillCostProviders(): void {
  skillCostProviders.length = 0
}

/** 解析技能蓝耗：显式 `cost` 优先 → 各提供者（首个有效值）→ 0。
 *  提供者抛错 → 忽略该提供者 + 去重上报（不阻断战斗结算）。 */
export function resolveSkillCost(charId: string, skillId: string | null, def: any): number {
  if (typeof def?.cost === 'number' && Number.isFinite(def.cost) && def.cost >= 0) return def.cost
  if (!skillId || skillCostProviders.length === 0) return 0
  for (const fn of skillCostProviders) {
    try {
      const v = fn(charId, skillId, def)
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v
    } catch (err) {
      errorReporter.reportDedup(`combat.skill-cost-provider:${skillId}`, {
        source: 'combat-base', severity: 'error',
        message: `技能蓝耗提供者抛错（技能 '${skillId}'）：${err instanceof Error ? err.message : String(err)}——已忽略该提供者`,
      })
    }
  }
  return 0
}

// ── 公式明细（调参/调试；战斗结束不清，便于战后查看）────────────────────
const FORMULA_LOG_LIMIT = 50
const formulaLog: FormulaRecord[] = []
let formulaDetail = false

export function setFormulaDetail(on: boolean): void {
  formulaDetail = !!on
}

export function getFormulaDetail(): boolean {
  return formulaDetail
}

export function getLastFormula(): FormulaRecord | null {
  return formulaLog.length > 0 ? formulaLog[formulaLog.length - 1] : null
}

export function getFormulaHistory(limit?: number): FormulaRecord[] {
  if (typeof limit !== 'number' || limit <= 0) return [...formulaLog]
  return formulaLog.slice(-limit)
}

export function clearFormulaHistory(): void {
  formulaLog.length = 0
}

export function getFormulaCount(): number {
  return formulaLog.length
}

/** 取某次记录之后的公式明细（行动开始记下标 → 结束时切片） */
export function getFormulasSince(start: number): FormulaRecord[] {
  return formulaLog.slice(start)
}

/** 记录一次公式计算（中间量明细）；formulaDetail 开启时同时写入叙事日志 */
export function recordFormula(rec: {
  hook: string
  sourceId?: string
  targetId?: string
  skillId?: string | null
  hitIdx?: number
  parts?: Record<string, number>
  channels?: { source: ChannelBag; target: ChannelBag }
  value: number
}): void {
  const record: FormulaRecord = {
    hook: rec.hook,
    sourceId: rec.sourceId,
    targetId: rec.targetId,
    skillId: rec.skillId ?? null,
    hitIdx: rec.hitIdx,
    parts: rec.parts ?? {},
    channels: rec.channels ?? { source: zeroChannelBag(), target: zeroChannelBag() },
    value: rec.value,
  }
  formulaLog.push(record)
  if (formulaLog.length > FORMULA_LOG_LIMIT) formulaLog.splice(0, formulaLog.length - FORMULA_LOG_LIMIT)
  if (!formulaDetail) return
  const who = rec.sourceId ? `${getCharName(rec.sourceId)}${rec.targetId ? `→${getCharName(rec.targetId)}` : ''}` : ''
  const bits = [
    `【公式·${rec.hook}】${who}`,
    rec.skillId ? `技能 ${rec.skillId}` : '',
    rec.hitIdx !== undefined ? `第 ${rec.hitIdx + 1} 段` : '',
    `= ${Math.round(rec.value * 100) / 100}`,
  ].filter(Boolean)
  const lines = [bits.join(' ')]
  const partsText = formatParts(record.parts)
  if (partsText) lines.push(`\u3000中间量：${partsText}`)
  const srcText = formatChannelBag(record.channels.source)
  const tgtText = formatChannelBag(record.channels.target)
  if (srcText) lines.push(`\u3000攻方通道：${srcText}`)
  if (tgtText) lines.push(`\u3000守方通道：${tgtText}`)
  narrativeLog.write(lines.join('\n'), 'combat', 'combat-base')
}

// ── 统计/通道聚合 ────────────────────────────────────────────────────────

/** 战斗内所有单位 → 通道包的合并（常驻 + 若干相位 overlay） */
export function channelBagOf(combatant: { channels: ChannelBag } | undefined, ...overlays: (StatOverlay | undefined)[]): ChannelBag {
  if (!combatant) return zeroChannelBag()
  return mergeChannelBags(combatant.channels, ...overlays.map(o => o?.channels))
}

/** 常驻统计 + 若干相位 overlay 统计（不修改原对象） */
export function addOverlays(base: CombatStats, ...overlays: (StatOverlay | undefined)[]): CombatStats {
  const s = { ...base }
  for (const o of overlays) {
    if (!o) continue
    s.hit_bonus += o.hit_bonus
    s.dodge_bonus += o.dodge_bonus
    s.crit_rate += o.crit_rate
    s.crit_mul += o.crit_mul
    s.damage_out += o.damage_out
    s.damage_in += o.damage_in
    s.defense_mult += o.defense_mult
  }
  return s
}

// ── 钩子调用工具 ─────────────────────────────────────────────────────────

export function callHook(hookName: string, ctx: any): any {
  const handler = overrideHooks.get(hookName)
  if (!handler) {
    switch (hookName) {
      case 'initiative': return bindingResolver.get(ctx.sourceId, 'speed') ?? 0
      case 'hit_rate': return 100
      case 'base_damage': {
        const atk = bindingResolver.get(ctx.source.entityId, 'attack') ?? 10
        const def = bindingResolver.get(ctx.target.entityId, 'defense') ?? 0
        return Math.max(1, atk - def * 2)
      }
      case 'crit_rate': return 0
      case 'crit_mul': return 1.5
      case 'float_mul': return 0.9 + (ctx.combat?.rng ?? Math.random)() * 0.2
      case 'defense_value': return bindingResolver.get(ctx.target.entityId, 'defense') ?? 0
      case 'is_attack_skill': return typeof ctx.skill?.power === 'number'
    }
    return null
  }
  try {
    return handler(ctx)
  } catch (err) {
    errorReporter.report({
      source: 'combat-base', severity: 'warning',
      message: `钩子 '${hookName}' 抛错：${err instanceof Error ? err.message : String(err)}（已回退默认）`,
    })
    return null
  }
}

export async function callHookAsync(hookName: string, ctx: any): Promise<any> {
  const handler = overrideHooks.get(hookName)
  if (!handler) return callHook(hookName, ctx)
  try {
    return await handler(ctx)
  } catch (err) {
    errorReporter.report({
      source: 'combat-base', severity: 'warning',
      message: `钩子 '${hookName}' 抛错：${err instanceof Error ? err.message : String(err)}（已回退默认）`,
    })
    return callHook(hookName, ctx)
  }
}

export async function runChainHooks(hookName: string, ctx: any): Promise<void> {
  const list = hooks.get(hookName)
  if (!list) return
  for (const handler of list) {
    try {
      await handler(ctx)
    } catch (err) {
      errorReporter.report({
        source: 'combat-base', severity: 'warning',
        message: `combat hook '${hookName}' 抛错：${err instanceof Error ? err.message : String(err)}（异常已隔离）`,
      })
    }
  }
}

/** 覆盖型公式钩子调用（归一化 + null/undefined 回退默认值） */
export async function runFormulaHook(
  hookName: string, ctx: any, fallback: number,
): Promise<{ value: number; parts: Record<string, number> }> {
  const raw = await callHookAsync(hookName, ctx)
  if (raw === null || raw === undefined) return { value: fallback, parts: {} }
  return normalizeFormulaResult(raw)
}

// ── 杂项 ────────────────────────────────────────────────────────────────

export function getCharName(charId: string): string {
  const char = entitySystem.get('character', charId) as any
  return char?.name ?? charId
}

/** 测试/重载用：清空本模块拥有的全部运行时状态（当前战斗与挂载默认施加器由调用方处理）。 */
export function resetCombatRuntime(): void {
  hooks.clear()
  overrideHooks.clear()
  battleActions.clear()
  applyHandlers.clear()
  skillCostProviders.length = 0
  formulaLog.length = 0
  formulaDetail = false
  clearChannels()
}
