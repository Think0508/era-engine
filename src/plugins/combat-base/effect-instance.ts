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
  type EffectOrigin,
  type EffectValue,
  type ResolvedEffect,
} from './effect-entry'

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
  target: 'self' | 'enemy'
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
  skill?: string
  levelNames?: string[]
  maxPerAction?: number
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
    skill: s.skill,
    levelNames: s.levelNames,
    maxPerAction: s.maxPerAction,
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
    skill: raw.skill,
    levelNames: raw.levelNames,
    maxPerAction: typeof raw.maxPerAction === 'number' ? raw.maxPerAction : 1,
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
}

export function toSnapshot(zone: ZoneEffect): CombatEffectSnapshot {
  return {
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
}
