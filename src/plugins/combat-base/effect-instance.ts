// 战斗效果的运行时实例：驻留态（ZoneEffect）与词条态（SkillEffectEntry）分开。
// 静态定义解析在 effect-entry.ts；本文件是 spec → 实例的唯一字段拷贝点。
//
// 判据（见 docs/combat-system.md）：
//   · zone    = 真正挂在人身上、进效果区的战斗状态（有生命周期/层数/来源）
//   · instant = 技能词条，每个相位现造现弃（一次性执行参数）

import {
  displayNameOf,
  normalizeDuration,
  normalizeValue,
  scaleValue,
  valueAmount,
  POINT_STATS,
  RATIO_STATS,
  type EffectOrigin,
  type EffectTarget,
  type EffectValue,
  type ResolvedEffect,
} from './effect-entry'
import { accumulateChannel, zeroChannelBag, type ChannelBag } from './formula-channels'
import { errorReporter } from '../../core/error-reporter'

// ── 战斗相位与统计键词汇（运行时契约；静态条目解析只当字符串）──────────
export type BattleTrigger =
  | 'on_use' | 'turn_start' | 'action_pre' | 'attack_pre' | 'attack_launch'
  | 'hit_roll' | 'attack_miss' | 'on_hit' | 'damage_base' | 'damage_crit'
  | 'damage_output' | 'damage_on_target' | 'damage_mitigate' | 'damage_taken'
  | 'attack_end' | 'action_end' | 'turn_end' | 'death'

export const BATTLE_TRIGGERS: BattleTrigger[] = [
  'on_use', 'turn_start', 'action_pre', 'attack_pre', 'attack_launch', 'hit_roll',
  'attack_miss', 'on_hit', 'damage_base', 'damage_crit', 'damage_output',
  'damage_on_target', 'damage_mitigate', 'damage_taken', 'attack_end',
  'action_end', 'turn_end', 'death',
]

export type CombatStatKey =
  | 'hit_bonus' | 'dodge_bonus' | 'crit_rate' | 'crit_mul'
  | 'damage_out' | 'damage_in' | 'defense_mult'

export type EffectDuration = 'battle' | 'permanent' | { turns: number }

// ── 两类实例共有的执行参数 ──────────────────────────────────────────────
export interface EffectParams {
  id: string
  name?: string
  /** 本条条目自己发生的相位：zone = settle；skill = 发生相位 */
  trigger?: BattleTrigger
  action: string
  /** 作用对象（zone = 挂给谁；skill = 作用谁） */
  target: EffectTarget
  value: EffectValue
  growth: number
  /** 当前层数（zone = 驻留层数；skill = 本词条声明层数） */
  stack: number
  maxStack: number
  priority: number
  category: 'buff' | 'debuff' | 'neutral'
  condition?: string
  stat?: CombatStatKey
  channel?: string
  attr?: string
  whenSkill?: string
  whenTag?: string
  whenCategory?: string
  whenCategories?: string[]
  skill?: string
  levelNames?: string[]
  maxPerAction?: number
  /** 动作专用参数（不透明；由动作自己解释，如 dispel 的 effect_ids） */
  actionArgs?: Record<string, any>
  origin: EffectOrigin
  originId?: string
  sourceId: string
}

/** 驻留态：效果区里的战斗状态（生命周期/层数/来源） */
export interface ZoneEffect extends EffectParams {
  kind: 'zone'
  duration: EffectDuration
  remainingTurns: number
  usesLeft: number | null
  displayName: string
  /** 护盾剩余吸收量（action = shield 时由 mountInstance 初始化，applyDamageTo 消耗） */
  pool?: number
}

/** 词条态：相位里现造现弃的一次性执行参数 */
export interface SkillEffectEntry extends EffectParams {
  kind: 'skill'
  chance: number
  resolved: ResolvedEffect
}

export type PhaseEffect = ZoneEffect | SkillEffectEntry

// ── 工厂 ────────────────────────────────────────────────────────────────

export interface InstantiateOverrides {
  kind?: 'zone' | 'skill'
  id?: string
  trigger?: BattleTrigger
  chance?: number
  value?: EffectValue
  duration?: EffectDuration
  remainingTurns?: number
  stack?: number
  origin?: EffectOrigin
  originId?: string
  sourceId?: string
  resolved?: ResolvedEffect
}

/** spec → 两类实例共有的执行参数（唯一字段拷贝点） */
function baseParams(entry: ResolvedEffect, o: InstantiateOverrides): EffectParams {
  const s = entry.spec
  return {
    id: o.id ?? entry.id,
    name: entry.name,
    trigger: (o.trigger ?? s.trigger) as BattleTrigger | undefined,
    action: s.action,
    target: entry.target,
    value: o.value ?? s.value,
    growth: s.growth,
    stack: o.stack ?? s.stacks,
    maxStack: s.maxStack,
    priority: s.priority,
    category: s.category,
    condition: s.condition,
    stat: s.stat as CombatStatKey | undefined,
    channel: s.channel,
    attr: s.attr,
    whenSkill: s.whenSkill,
    whenTag: s.whenTag,
    whenCategory: s.whenCategory,
    whenCategories: s.whenCategories,
    skill: s.skill,
    levelNames: s.levelNames,
    maxPerAction: s.maxPerAction,
    actionArgs: s.actionArgs,
    origin: o.origin ?? 'system',
    originId: o.originId,
    sourceId: o.sourceId ?? '',
  }
}

function zoneFrom(params: EffectParams, entry: ResolvedEffect, o: InstantiateOverrides): ZoneEffect {
  const duration = o.duration ?? entry.spec.duration
  return {
    ...params,
    kind: 'zone',
    duration,
    remainingTurns: o.remainingTurns ?? (typeof duration === 'object' ? duration.turns : 0),
    usesLeft: typeof entry.spec.uses === 'number' ? entry.spec.uses : null,
    displayName: displayNameOf(params.name ?? params.id, params.levelNames, params.stack),
  }
}

function skillFrom(params: EffectParams, entry: ResolvedEffect, o: InstantiateOverrides): SkillEffectEntry {
  return {
    ...params,
    kind: 'skill',
    // 词条执行的是顶层动作：zone 条目被技能引用时 = mount_effect（spec.action 是挂上后的结算动作）
    action: entry.action,
    chance: o.chance ?? entry.chance,
    resolved: o.resolved ?? entry,
  }
}

/** 单一工厂：按 overrides.kind（缺省看库条目 delivery）产出对应实例 */
export function instantiate(entry: ResolvedEffect, overrides: InstantiateOverrides = {}): PhaseEffect {
  const kind = overrides.kind ?? (entry.delivery === 'zone' ? 'zone' : 'skill')
  const params = baseParams(entry, overrides)
  return kind === 'zone' ? zoneFrom(params, entry, overrides) : skillFrom(params, entry, overrides)
}

export function instantiateZone(entry: ResolvedEffect, overrides: InstantiateOverrides = {}): ZoneEffect {
  return zoneFrom(baseParams(entry, overrides), entry, overrides)
}

export function instantiateSkill(entry: ResolvedEffect, overrides: InstantiateOverrides = {}): SkillEffectEntry {
  return skillFrom(baseParams(entry, overrides), entry, overrides)
}

/**
 * 原始字段 → ZoneEffect（`combat.addZoneEffect` 的公共 API 入口）。
 * 只做归一化与默认值，不做库条目解析；spec 路径一律走 instantiate。
 */
export function makeZoneEffect(raw: any): ZoneEffect {
  const duration = normalizeDuration(raw.duration ?? 'battle', 'zone')
  const stack = typeof raw.stack === 'number' && Number.isFinite(raw.stack)
    ? raw.stack
    : (typeof raw.stacks === 'number' ? raw.stacks : 1)
  const effect: ZoneEffect = {
    kind: 'zone',
    id: raw.id,
    name: raw.name,
    trigger: raw.trigger as BattleTrigger | undefined,
    action: raw.action,
    target: raw.target ?? 'self',
    value: normalizeValue(raw.value),
    growth: typeof raw.growth === 'number' && Number.isFinite(raw.growth) ? raw.growth : 0,
    stack,
    maxStack: typeof raw.maxStack === 'number' && Number.isFinite(raw.maxStack)
      ? raw.maxStack
      : (typeof raw.max_stack === 'number' && Number.isFinite(raw.max_stack) ? raw.max_stack : 99),
    priority: typeof raw.priority === 'number' ? raw.priority : 0,
    category: raw.category ?? 'neutral',
    condition: raw.condition,
    stat: raw.stat as CombatStatKey | undefined,
    channel: raw.channel,
    attr: typeof raw.attr === 'string' && raw.attr.length > 0 ? raw.attr : undefined,
    whenSkill: raw.when_skill,
    whenTag: raw.whenTag,
    whenCategory: raw.whenCategory,
    whenCategories: raw.whenCategories,
    skill: raw.skill,
    levelNames: raw.levelNames,
    maxPerAction: typeof raw.maxPerAction === 'number' ? raw.maxPerAction : 1,
    actionArgs: raw.actionArgs,
    origin: (raw.origin ?? 'system') as EffectOrigin,
    originId: raw.originId,
    sourceId: raw.sourceId ?? '',
    duration,
    remainingTurns: typeof raw.remainingTurns === 'number'
      ? raw.remainingTurns
      : (typeof duration === 'object' ? duration.turns : 0),
    usesLeft: typeof raw.uses === 'number' ? raw.uses : null,
    displayName: '',
  }
  effect.displayName = displayNameOf(effect.name ?? effect.id, effect.levelNames, effect.stack)
  return effect
}

// ── 对外快照投影（getCombatState 的 effects[] 形状保持不变）──────────────

export interface CombatEffectSnapshot {
  id: string
  name: string
  stack: number
  remainingTurns: number
  category: ZoneEffect['category']
  trigger?: BattleTrigger
  action: string
  stat?: CombatStatKey
  channel?: string
  attr?: string
  value: EffectValue
  growth: number
  usesLeft: number | null
  origin: EffectOrigin
  originId?: string
  /** 动作专用参数（如封招的 skill_id；UI/规则集读取） */
  actionArgs?: Record<string, any>
  /** 护盾剩余吸收量（UI 显示） */
  pool?: number
}

export function toSnapshot(zone: ZoneEffect): CombatEffectSnapshot {
  const snap: CombatEffectSnapshot = {
    id: zone.id,
    name: zone.displayName ?? zone.name ?? zone.id,
    stack: zone.stack,
    remainingTurns: zone.remainingTurns,
    category: zone.category,
    trigger: zone.trigger,
    action: zone.action,
    stat: zone.stat,
    channel: zone.channel,
    attr: zone.attr,
    value: { ...zone.value },
    growth: zone.growth,
    usesLeft: zone.usesLeft,
    origin: zone.origin,
    originId: zone.originId,
  }
  if (zone.pool !== undefined) snap.pool = zone.pool
  if (zone.actionArgs !== undefined) snap.actionArgs = { ...zone.actionArgs }
  return snap
}

// ── 实例落点：统计/通道聚合 ──────────────────────────────────────────────

export interface CombatStats {
  hit_bonus: number      // 命中%点
  dodge_bonus: number    // 闪避%点（对方）
  crit_rate: number      // 暴击%点
  crit_mul: number       // 暴击倍率加成（加法倍率）
  damage_out: number     // 伤害输出加成（加法倍率）
  damage_in: number      // 减伤/易伤（加法倍率；正 = 减伤，负 = 易伤）
  defense_mult: number   // 防御加减（加法倍率；正 = 加防，负 = 破甲）
}

/** 相位叠加：当次结算的临时统计增量 + 临时通道修正 */
export interface StatOverlay extends CombatStats {
  channels: ChannelBag
}

export function zeroStats(): CombatStats {
  return { hit_bonus: 0, dodge_bonus: 0, crit_rate: 0, crit_mul: 0, damage_out: 0, damage_in: 0, defense_mult: 0 }
}

export function zeroOverlay(): StatOverlay {
  return { ...zeroStats(), channels: zeroChannelBag() }
}

/** 实例数值（已按层数乘性缩放）：value × (1 + growth×(层数−1)) */
export function effValue(inst: EffectParams): EffectValue {
  return scaleValue(inst.value, inst.growth, inst.stack)
}

/** 实例数值落到具体量：flat + percent × 基准（基准由各动作定义） */
export function effAmount(inst: EffectParams, basis: number): number {
  return valueAmount(effValue(inst), basis)
}

/**
 * 统计键累加——**不做单位换算**：点数组只认 value.flat，倍率组只认 value.percent。
 * 用错（点位给 percent / 倍率给 flat）时忽略并报一次 warning（不静默折算）。
 */
export function accumulateStat(target: CombatStats | StatOverlay, stat: CombatStatKey, v: EffectValue): void {
  if (POINT_STATS.has(stat)) {
    if (v.percent !== 0) {
      errorReporter.reportDedup(`battle-stat-unit:${stat}`, {
        source: 'combat-base', severity: 'warning',
        message: `统计键 '${stat}' 是点数制，只吃 value.flat；本条给了 percent（已忽略度数）`,
        suggestion: `改写 value = { flat = N }（N = 点数）`,
      })
    }
    target[stat] += v.flat
    return
  }
  if (v.flat !== 0 && RATIO_STATS.has(stat)) {
    errorReporter.reportDedup(`battle-stat-unit:${stat}`, {
      source: 'combat-base', severity: 'warning',
      message: `统计键 '${stat}' 是倍率制，只吃 value.percent；本条给了 flat（已忽略平值）`,
      suggestion: `改写 value = { percent = N }（N = 倍率，0.3 = 30%）`,
    })
  }
  target[stat] += v.percent
}

/** 通道累加：set / flat / percent 可同时给（语义见 formula-channels 的 applyChannel） */
export function accumulateChannelValue(bag: ChannelBag, channel: string, v: EffectValue): void {
  if (v.set !== undefined) accumulateChannel(bag, channel, 'set', v.set)
  if (v.flat !== 0) accumulateChannel(bag, channel, 'flat', v.flat)
  if (v.percent !== 0) accumulateChannel(bag, channel, 'percent', v.percent)
}

/** 合并数值：逐分量取大（merge = strongest） */
export function maxValue(a: EffectValue, b: EffectValue): EffectValue {
  const out: EffectValue = { flat: Math.max(a.flat, b.flat), percent: Math.max(a.percent, b.percent) }
  const set = b.set ?? a.set
  if (set !== undefined) out.set = set
  return out
}
