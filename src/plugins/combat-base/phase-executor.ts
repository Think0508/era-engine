// 战斗相位执行器：收集效果 → 概率/条件/次数过滤 → 动作分发给已注册的 battle action。
// 单向依赖：只读 combat-state 与运行时注册表，不依赖回合循环 / 行动管线 / 生命周期。
import { errorReporter } from '../../core/error-reporter'
import { getAbilities } from '../ability-progression/load'
import { getBattleEffects } from './load'
import { resolveEffectRef } from './effect-entry'
import {
  instantiateSkill, zeroOverlay,
  type BattleTrigger, type PhaseEffect, type StatOverlay, type ZoneEffect,
} from './effect-instance'
import { channelBagOf, getBattleAction } from './runtime'
import { getSkillLevel, recalcStats } from './combatant'
import { evalBattleCondition } from './battle-conditions'
import type { BattleEffectDef } from './def-types'
import type { AttackJob, Combatant, CombatScene } from './types'
import { getCurrentCombat } from './combat-state'

export interface PhaseCtx {
  combat: CombatScene
  job: AttackJob | null
  attacker: Combatant
  defender: Combatant
  pendingDamage: number
  includeSkillEffects: boolean   // 攻击方相位：技能自带效果条目参与
  skillDef?: any
  skillLevel?: number
  canceledRef?: { canceled: boolean }
  blockedRef?: { blocked: boolean }   // action_pre：禁止本次行动（禁技）
}

export function makePhaseCtx(
  combat: CombatScene, job: AttackJob | null, attacker: Combatant, defender: Combatant,
  extra?: Partial<PhaseCtx>,
): PhaseCtx {
  return {
    combat, job, attacker, defender, pendingDamage: 0,
    includeSkillEffects: true, ...extra,
  }
}

// 相位（收集效果 + 概率/条件/次数 + 动作分发）
// overlay 存在时：本相位的统计/通道修正写进该叠加包（attack_pre 等）；
// 不存在时：动作照常执行，actCtx.overlay = null（回合级相位）。
export async function runPhase(
  combat: CombatScene, phase: BattleTrigger, owner: Combatant, ctx: PhaseCtx, overlay?: StatOverlay,
): Promise<void> {
  if (getCurrentCombat() !== combat) return
  const candidates = collectPhaseEffects(owner, phase, ctx)
  for (const effect of candidates) {
    if (getCurrentCombat() !== combat) break
    const usesLeft = effect.kind === 'zone'
      ? effect.usesLeft
      : (typeof effect.resolved.spec.uses === 'number' ? effect.resolved.spec.uses : null)
    if (usesLeft !== null && usesLeft <= 0) continue
    const chance = effect.kind === 'skill' ? effect.chance : 1
    // 多目标条目（all_enemies / all_allies / ally）按目标逐个执行；单目标 = 一项。
    // chance 按目标各掷一次（多段技按段掷的同一原则）；uses 在整个条目执行后只扣一次。
    const targets = resolveEffectTargets(combat, owner, effect.target, ctx)
    let executed = false
    for (const targetCombatant of targets) {
      if (getCurrentCombat() !== combat) break
      if (chance < 1 && combat.rng() >= chance) continue
      if (effect.condition && !evalBattleCondition(effect.condition, ctx, owner, targetCombatant)) continue
      executed = true
      const actCtx: any = {
        combat, job: ctx.job, self: owner,
        // target 保持既有语义：当前作业的打点（反击/吸血等动作依赖它）
        target: ctx.job ? combat.combatants.get(ctx.job.target) ?? owner : ctx.defender,
        // effectTarget：本条效果解析出的作用对象（多目标时逐个执行；挂载/治疗等按它落地）
        effectTarget: targetCombatant,
        effect,
        pendingDamage: ctx.pendingDamage,
        overlay: overlay ?? null,
        canceledRef: ctx.canceledRef,
        blockedRef: ctx.blockedRef,
        // 通道包（v1.2）：插件自定义动作（如毒 DoT 的「毒伤害」减免）需要读修正
        channels: {
          self: channelBagOf(owner, ...(overlay ? [overlay] : [])),
          target: channelBagOf(targetCombatant),
        },
        skillLevel: ctx.skillLevel,
      }
      try {
        const handler = getBattleAction(effect.action)
        if (!handler) {
          errorReporter.reportDedup(`battle-action:${effect.action}`, {
            source: 'combat-base', severity: 'warning',
            message: `战斗动作 '${effect.action}' 未注册，跳过`,
          })
          break
        }
        await handler(actCtx)
      } catch (err) {
        errorReporter.report({
          source: 'combat-base', severity: 'error',
          message: `战斗效果 '${effect.id}' (${effect.action}) 执行抛错：${err instanceof Error ? err.message : String(err)}`,
        })
      }
      if (ctx.canceledRef?.canceled) break
    }
    if (ctx.canceledRef?.canceled) break
    if (executed && effect.kind === 'zone' && effect.usesLeft !== null && effect.usesLeft > 0) {
      effect.usesLeft--
      if (effect.usesLeft <= 0) {
        const idx = owner.zone.indexOf(effect)
        if (idx >= 0) owner.zone.splice(idx, 1)
        recalcStats(owner)
      }
    }
  }
}

// 统计叠加相位（modify_stat 类 → overlay 临时统计）
export async function runPhaseStats(combat: CombatScene, phase: BattleTrigger, owner: Combatant, ctx: PhaseCtx): Promise<StatOverlay> {
  const overlay = zeroOverlay()
  await runPhase(combat, phase, owner, ctx, overlay)
  return overlay
}

// 收集相位候选：效果区 + 攻击方技能自带效果条目（min_level / when_* 过滤）
function collectPhaseEffects(owner: Combatant, phase: BattleTrigger, ctx: PhaseCtx): PhaseEffect[] {
  // 技能 id 优先取作业，on_use 等行动前相位未建作业时回退 ctx.skillDef
  const skillId = ctx.job?.skillId ?? (ctx.skillDef as any)?.id ?? null
  const actSkill: any = skillId ? getAbilities()[skillId] : undefined
  // when_tag / when_category：只在“正在施展的技能”有对应标签/系别时参与。
  // 没有技能上下文（回合级相位、常驻聚合）时，带 when_* 的条目一律不参与。
  const matchesWhen = (e: { whenTag?: string; whenCategory?: string; whenCategories?: string[] }): boolean => {
    if (e.whenTag && !actSkill?.tags?.includes(e.whenTag)) return false
    if (e.whenCategory && actSkill?.category !== e.whenCategory) return false
    if (e.whenCategories && !e.whenCategories.includes(actSkill?.category)) return false
    return true
  }
  const list: ZoneEffect[] = owner.zone.filter(z => z.trigger === phase && matchesWhen(z))
  // whenSkill：条目只在施展该技能时参与（不改变 skill 字段原有的"反击用技能"语义）
  const applicable = skillId ? list : list.filter(z => !z.whenSkill)
  const filtered: PhaseEffect[] = applicable.filter(z => !z.whenSkill || z.whenSkill === skillId)
  if (ctx.includeSkillEffects && skillId && ctx.attacker.entityId === owner.entityId) {
    const def = actSkill
    const effects = def?.battle_effects as BattleEffectDef[] | undefined
    if (Array.isArray(effects)) {
      const level = getSkillLevel(owner.entityId, skillId)
      for (const rawEntry of effects) {
        if (!rawEntry) continue
        const r = resolveEffectRef(rawEntry, getBattleEffects())
        if (!r.ok) {
          errorReporter.reportDedup(`battle-ref:${skillId}:${JSON.stringify(rawEntry)}`, {
            source: 'combat-base', severity: 'error',
            message: `技能 '${skillId}' 的战斗效果引用无效：${r.error}`,
            suggestion: '检查 definitions/battle-effects.toml 的 [effects] 表',
          })
          continue
        }
        const e = r.entry
        if (e.at !== phase) continue
        if (typeof e.spec.minLevel === 'number' && level < e.spec.minLevel) continue
        if (!matchesWhen({ whenTag: e.spec.whenTag, whenCategory: e.spec.whenCategory, whenCategories: e.spec.whenCategories })) continue
        filtered.push(instantiateSkill(e, {
          id: `${skillId}#${e.id}`,
          trigger: phase,
          chance: e.chance,
          resolved: e,
          origin: 'skill',
          originId: skillId,
          sourceId: owner.entityId,
        }))
      }
    }
  }
  // 反击链一层：反击产生的攻击，对方反击类效果（取消/反震/反击）不参与结算
  if (ctx.job?.isCounter && (phase === 'damage_on_target' || phase === 'damage_mitigate')) {
    return filtered.filter(z => z.action !== 'cancel' && z.action !== 'counter' && z.action !== 'reflect')
      .sort((a, b) => b.priority - a.priority)
  }
  return filtered.sort((a, b) => b.priority - a.priority)
}

// 战斗条件求值在 ./battle-conditions.ts（内置字面量 + 参数化词表；本文件只负责调用）。

// 效果目标解析：单目标 → 一项；多目标 → 存活者列表。
// 敌我按 combat.allies 判定（与回合循环同一口径）；target = 当前效果的作用对象，
// 与“当前作业的打点”不同（例如吸血：self = 施术者、target = 被吸者）。
function resolveEffectTargets(
  combat: CombatScene, owner: Combatant, kind: string, ctx: PhaseCtx,
): Combatant[] {
  const ownerIsAlly = combat.allies.includes(owner.entityId)
  const ownSide = ownerIsAlly ? combat.allies : combat.enemies
  const foeSide = ownerIsAlly ? combat.enemies : combat.allies
  const isAlive = (c: Combatant | undefined): c is Combatant => !!c && !c.dead && c.hp > 0
  const jobTarget = ctx.job ? combat.combatants.get(ctx.job.target) : undefined
  const defender = isAlive(ctx.defender) ? ctx.defender : undefined
  const listOf = (ids: string[]): Combatant[] => ids.map(id => combat.combatants.get(id)).filter(isAlive)
  const firstFoe = (isAlive(jobTarget) ? jobTarget : undefined) ?? defender ?? listOf(foeSide)[0]

  switch (kind) {
    case 'self':
      return [owner]
    case 'ally': {
      const chosen = isAlive(jobTarget) && ownSide.includes(jobTarget.entityId)
        ? jobTarget
        : (defender && ownSide.includes(defender.entityId) ? defender : undefined)
      return [chosen ?? listOf(ownSide)[0] ?? owner]
    }
    case 'all_allies':
      return listOf(ownSide)
    case 'all_enemies':
      return listOf(foeSide)
    case 'enemy':
    default:
      return [firstFoe ?? owner]
  }
}
