// 战斗行动管线：行动校验/扣费 → 攻击作业队列 → 单段攻击管线（命中/伤害/受击）。
// 单向依赖：combat-state + phase-executor + lifecycle（胜负检查）。
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { errorReporter } from '../../core/error-reporter'
import { narrativeLog } from '../../core/narrative-log'
import { getAbilities } from '../ability-progression/load'
import {
  addOverlays, callHookAsync, channelBagOf, getCharName, getFormulaCount, getFormulasSince,
  recordFormula, resolveSkillCost, runFormulaHook,
} from './runtime'
import { getSkillLevel, recalcStats } from './combatant'
import { zeroOverlay, zeroStats } from './effect-instance'
import { getCurrentCombat } from './combat-state'
import { checkBattleEnd, endCombat } from './lifecycle'
import { makePhaseCtx, runPhase, runPhaseStats } from './phase-executor'
import type { AttackJob, CombatScene, Combatant, HitResult } from './types'

// 递归深度上限（合同：64 层强制断链）
export const MAX_JOB_DEPTH = 64

// 玩家侧行动（指令/API 入口）
type ActionChoice =
  | { type: 'flee' }
  | { type: 'attack'; targetId: string }
  | { type: 'skill'; skillId: string | null; targetId: string }

type ActionOutcome = 'acted' | 'blocked' | 'retry' | 'fled'

interface PerformOptions {
  /** 玩家路径把选择的目标写回 combat.target（NPC 随机目标不写） */
  setTarget?: boolean
  /** NPC 路径在默认攻击时补一条日志（玩家路径不补） */
  announceDefaultAttack?: boolean
  /** combat:turn 的 action 归类沿用各自旧口径 */
  npcEventStyle?: boolean
}

// 行动主体：玩家与 NPC 共用（action_pre → 扣费 → on_use → 攻击 → 事件 → 胜负）
// 返回结果由调用方决定是否 advanceTurn（玩家命令与 nextTurn 的推进时机不同）。
async function performAction(
  actorId: string, choice: ActionChoice, opts: PerformOptions = {},
): Promise<ActionOutcome> {
  const combat = getCurrentCombat()
  if (!combat) return 'retry'
  const actor = combat.combatants.get(actorId)
  if (!actor || actor.dead) return 'retry'

  // 涅槃之蛋：蛋期间无法行动（回合循环会自动跳过；这里是保险）
  if (actor.zone.some(z => z.action === 'phoenix_hatch')) return 'retry'

  if (choice.type === 'flee') {
    await endCombat('', 'fled')
    return 'fled'
  }

  const targetId = choice.targetId
  if (!targetId || !combat.combatants.has(targetId)) {
    narrativeLog.write('没有攻击目标。', 'combat', 'combat-base')
    return 'retry'
  }
  if (opts.setTarget) combat.target = targetId

  // 技能校验（无 skillId = 默认攻击）
  const skillId = choice.type === 'skill' ? choice.skillId : null
  const skillDef = skillId ? getAbilities()[skillId] : null
  if (skillId && !skillDef) {
    errorReporter.reportDedup(`combat-skill:${skillId}`, {
      source: 'combat-base', severity: 'warning',
      message: `技能 '${skillId}' 不存在，行动被拒绝`,
    })
    return 'retry'
  }
  // 封招（disable_skill）：该技能被 marker 封住时不可施展（不扣内力）
  if (skillId && actor.zone.some(z => z.action === 'disable_skill' && z.actionArgs?.skill_id === skillId)) {
    narrativeLog.write(`${getCharName(actorId)} 的【${skillDef?.name ?? skillId}】被封住，无法施展`, 'combat', 'combat-base')
    return 'retry'
  }
  // 攻击技判定（在静守检查前求值；后续攻击分支复用同一个值，不重复调钩子）
  const isAttack = (await callHookAsync('is_attack_skill', { skill: skillDef }))
    ?? (typeof skillDef?.power === 'number')
  // 静守（seal_attack marker）：攻击类行动不可用（增益/道具不受影响）
  if ((!skillId || isAttack) && actor.zone.some(z => z.action === 'seal_attack')) {
    narrativeLog.write(`${getCharName(actorId)} 静守不出，无法攻击`, 'combat', 'combat-base')
    return 'retry'
  }
  // 消耗校验（默认攻击无消耗；技能未写 cost 时由蓝耗提供者按品级给）
  const cost = resolveSkillCost(actorId, skillId, skillDef)
  if (actor.mp < cost) {
    narrativeLog.write(`${getCharName(actorId)} 内力不足，无法使用 ${skillDef?.name ?? skillId}（需 ${cost}）`, 'combat', 'combat-base')
    return 'retry'
  }

  const skillLevel = getSkillLevel(actorId, skillId ?? '')
  const formulaStart = getFormulaCount()

  // action_pre 相位：用技能前生效的效果（禁技 action_block / 对该技能加成 modify_stat·modify_channel）
  // 注意在扣消耗之前——被禁则内力不扣、**该次行动作废（轮到下一位）**，玩家与 NPC 一致
  const blockedRef = { blocked: false }
  combat.actionOverlay = zeroOverlay()
  combat.actionOverlayOwner = actorId
  combat.extraAttacksLeft = 1
  await runPhase(combat, 'action_pre', actor, makePhaseCtx(combat, null, actor, combat.combatants.get(targetId) ?? actor, {
    skillDef, skillLevel, blockedRef,
  }), combat.actionOverlay)
  if (!getCurrentCombat()) return 'retry'
  if (blockedRef.blocked) return 'blocked'

  if (cost > 0) actor.mp -= cost
  if (skillDef) {
    narrativeLog.write(`${getCharName(actorId)} 使用 ${skillDef.name ?? skillId}！`, 'combat', 'combat-base')
  } else if (opts.announceDefaultAttack) {
    narrativeLog.write(`${getCharName(actorId)} 攻击了 ${getCharName(targetId)}！`, 'combat', 'combat-base')
  }

  const result: any = { damage: 0, hits: 0, crits: 0 }

  // on_use 效果（蓄势类：蛤蟆功）
  // defender 传本次选择的目标：ally 型增益（治疗）要落到队友而不是施术者自己。
  await runPhase(combat, 'on_use', actor, makePhaseCtx(combat, null, actor, combat.combatants.get(targetId) ?? actor, { skillDef, skillLevel }))
  if (!getCurrentCombat()) return 'retry'
  combat.depthBudget = MAX_JOB_DEPTH

  // 有 power（或子插件判定为攻击技）= 攻击技；否则 = 增益/架势技（本回合不攻击）
  if (skillDef && isAttack) {
    const totals = await battleRunAction(actorId, skillId, targetId, skillLevel)
    result.damage = totals.damage
    result.hits = totals.hits
    result.crits = totals.crits
  } else if (!skillDef) {
    const totals = await battleRunAction(actorId, null, targetId, skillLevel)
    result.damage = totals.damage
    result.hits = totals.hits
    result.crits = totals.crits
  } else {
    // 增益/架势技没有攻击作业，但整招结束相位仍应发生（extra_action 等挂在这里）
    await runPhase(combat, 'action_end', actor, makePhaseCtx(combat, null, actor, combat.combatants.get(targetId) ?? actor, { skillDef, skillLevel }))
  }
  result.formulas = getFormulasSince(formulaStart)

  // 注释：技能使用事件（2026-09-23 秘籍-技能系统）——"这一次真的用了这招"的**唯一**判定点：
  // 内力已扣、on_use 已跑完、行动未被 action_block 作废。**不论命中与否都发出**
  // （经验是"练招"的报酬，不是"打中"的报酬）；默认攻击（skillId=null）不发。
  // 谁积累技能经验由监听方（manual-system 的闸门：玩家/在队）决定，本插件不做判断。
  if (skillId) await emitSkillUsed(actorId, skillId, targetId, result, skillLevel)

  const actionKind = opts.npcEventStyle
    ? (skillDef ? 'skill' : 'attack')
    : (skillId ? (skillDef?.power !== undefined ? 'skill' : 'skill_buff') : 'attack')
  await eventBus.emit('combat:turn', {
    actor: actorId,
    action: actionKind,
    skillId,
    target: targetId,
    result,
  })
  await checkBattleEnd()
  return 'acted'
}

// 玩家侧行动（指令/API 入口）：回合校验 + 目标缺省 + 推进时机
export async function executePlayerAction(actorId: string, options: { type: string; skillId?: string | null; targetId?: string }, advanceTurn: () => Promise<void>): Promise<void> {
  const combat = getCurrentCombat()
  if (!combat) return
  const actor = combat.combatants.get(actorId)
  if (!actor || actor.dead) return
  // 必须是当前行动者（玩家或玩家控制的队友）
  if (combat.order[combat.orderIndex] !== actorId) {
    narrativeLog.write(`还没轮到 ${getCharName(actorId)}。`, 'combat', 'combat-base')
    return
  }
  if (options.type === 'flee') {
    await performAction(actorId, { type: 'flee' })
    return
  }
  const targetId = options.targetId ?? combat.target ?? combat.enemies[0] ?? null
  if (!targetId || !combat.combatants.has(targetId)) {
    narrativeLog.write('没有攻击目标。', 'combat', 'combat-base')
    return
  }
  const choice: ActionChoice = options.type === 'skill' || options.skillId
    ? { type: 'skill', skillId: options.skillId ?? null, targetId }
    : { type: 'attack', targetId }
  const outcome = await performAction(actorId, choice, { setTarget: true })
  if (outcome === 'acted' || outcome === 'blocked') await advanceTurn()
}

// NPC 自动行动——MVP 随机选可用主动技能（或默认攻击）打随机敌方
export async function npcAutoAction(actorId: string): Promise<void> {
  const combat = getCurrentCombat()
  if (!combat) return
  const actor = combat.combatants.get(actorId)
  if (!actor || actor.dead) return
  const aliveTargets = combat.allies.filter(id => {
    const c = combat.combatants.get(id)
    return c && c.hp > 0
  })
  if (aliveTargets.length === 0) return
  const targetId = aliveTargets[Math.floor(combat.rng() * aliveTargets.length)]

  const usable = getUsableSkills(actorId, actor.mp)
  const pick = usable.length > 0 ? usable[Math.floor(combat.rng() * usable.length)] : null
  const skillId = pick?.id ?? null
  await performAction(
    actorId,
    skillId ? { type: 'skill', skillId, targetId } : { type: 'attack', targetId },
    { announceDefaultAttack: true, npcEventStyle: true },
  )
}

/** 发 `combat:skill_used`（标准事件，战斗域）——payload：
 *  `{ actor, skillId, level, target, result }`。见 executePlayerAction 处的语义注释。 */
async function emitSkillUsed(
  actorId: string,
  skillId: string,
  targetId: string | null,
  result: any,
  level: number,
): Promise<void> {
  await eventBus.emit('combat:skill_used', {
    actor: actorId,
    skillId,
    level,
    target: targetId,
    result,
  })
}

// 可用技能列表（主动、有定义、内力足够）
function getUsableSkills(actorId: string, mp: number): { id: string; level: number }[] {
  const char = entitySystem.get('character', actorId) as any
  if (!char?.abilities) return []
  const result: { id: string; level: number }[] = []
  for (const [abilityId, entry] of Object.entries(char.abilities)) {
    const def = getAbilities()[abilityId]
    if (!def || def.type !== 'active') continue
    if (resolveSkillCost(actorId, abilityId, def) > mp) continue
    result.push({ id: abilityId, level: typeof (entry as any)?.level === 'number' ? (entry as any).level : 0 })
  }
  return result
}

// 行动执行主入口：主攻击作业 + 反击/复读作业队列（迭代执行 + 深度预算）
async function battleRunAction(
  actorId: string,
  skillId: string | null,
  targetId: string,
  skillLevel: number,
): Promise<{ damage: number; hits: number; crits: number }> {
  const combat = getCurrentCombat()
  if (!combat) return { damage: 0, hits: 0, crits: 0 }
  combat.depthBudget = MAX_JOB_DEPTH
  const skillDef = skillId ? getAbilities()[skillId] : null
  const totals = { damage: 0, hits: 0, crits: 0 }

  const mainJob: AttackJob = { source: actorId, target: targetId, skillId, isCounter: false, isOriginal: true }
  const mn = await executeJob(combat, mainJob, getJobHits(skillDef), skillLevel, skillDef)
  totals.damage += mn.damage
  totals.hits += mn.hits
  totals.crits += mn.crits
  // 注：action_end（复读触发）在 executeJob 内对原发行动结算（复读作业同样递归走它）
  return totals
}

function getJobHits(skillDef: any): number {
  return skillDef && typeof skillDef.hits === 'number' && skillDef.hits >= 1 ? skillDef.hits : 1
}

// 反击/复读作业队列（迭代，不递归）
async function drainJobs(combat: CombatScene): Promise<void> {
  while (combat.pendingJobs.length > 0) {
    if (combat.depthBudget <= 0) {
      combat.pendingJobs = []
      errorReporter.report({
        source: 'combat-base', severity: 'error',
        message: '战斗结算超过递归深度上限（64），已强制断链',
        suggestion: '检查联动效果（连绵/反击/反震等）是否构成循环触发',
      })
      return
    }
    combat.depthBudget--
    const job = combat.pendingJobs.shift()!
    if (getCurrentCombat() !== combat) return
    const target = combat.combatants.get(job.target)
    if (!target || target.dead || target.hp <= 0) continue
    const jobSkillDef = job.skillId ? getAbilities()[job.skillId] : null
    await executeJob(combat, job, getJobHits(jobSkillDef), getSkillLevel(job.source, job.skillId ?? ''), jobSkillDef)
    if (getCurrentCombat() !== combat) return
    await checkBattleEnd()
    if (!getCurrentCombat()) return
  }
}

// 单作业执行：hits 段 × 完整攻击管线
async function executeJob(
  combat: CombatScene,
  job: AttackJob,
  hits: number,
  skillLevel: number,
  skillDef: any,
): Promise<{ damage: number; hits: number; crits: number }> {
  const attacker = combat.combatants.get(job.source)
  const defender = combat.combatants.get(job.target)
  const out = { damage: 0, hits: 0, crits: 0 }
  if (!attacker || !defender) return out
  if (defender.dead || defender.hp <= 0) return out

  for (let hitIdx = 0; hitIdx < hits; hitIdx++) {
    if (getCurrentCombat() !== combat) return out
    if (defender.dead || defender.hp <= 0) {
      narrativeLog.write(`${getCharName(job.target)} 已倒下，后续 ${hits - hitIdx} 段落空`, 'combat', 'combat-base')
      break
    }
    const r = await executeHit(combat, job, hitIdx, hits, skillLevel, skillDef)
    out.damage += r.damage
    out.hits += 1
    if (r.crit) out.crits += 1
    await checkBattleEnd()
    if (!getCurrentCombat()) return out
  }
  // 作业结束后立即结算队列中的反击
  await drainJobs(combat)
  // 原发行动的整招结算完成（action_end：连绵复读递归入口——复读作业同样走这里）
  if (job.isOriginal && getCurrentCombat() === combat) {
    const atk = combat.combatants.get(job.source)
    const dfd = combat.combatants.get(job.target)
    if (atk && dfd) {
      await runPhase(combat, 'action_end', atk, makePhaseCtx(combat, job, atk, dfd, { skillDef, skillLevel }))
      await drainJobs(combat)
    }
  }
  return out
}

// 单段攻击管线（合同：attack_pre → attack_launch → hit_roll → [miss|命中链] → attack_end）
async function executeHit(
  combat: CombatScene,
  job: AttackJob,
  hitIdx: number,
  hits: number,
  skillLevel: number,
  skillDef: any,
): Promise<HitResult> {
  const attacker = combat.combatants.get(job.source)!
  const defender = combat.combatants.get(job.target)!
  const baseCtx = makePhaseCtx(combat, job, attacker, defender, { skillDef, skillLevel })

  // a. 出手前 b. 出手时（相位的统计/通道修正作用于本段的命中/暴击/伤害判定）
  // 起点 = action_pre 相位的叠加（本次行动全部段共享；仅归属者可享——反击/复读作业不得借用）
  const actionOverlay = combat.actionOverlayOwner === attacker.entityId ? combat.actionOverlay : zeroOverlay()
  const preOverlay = zeroOverlay()
  await runPhase(combat, 'attack_pre', attacker, baseCtx, preOverlay)
  await runPhase(combat, 'attack_launch', attacker, baseCtx, preOverlay)

  // c. 命中判定（命中公式钩子 + hit_roll 相位叠加；本层不额外 clamp，命中率范围由规则集决定）
  const hitOverlay = await runPhaseStats(combat, 'hit_roll', attacker, baseCtx)
  const hitChannels = {
    source: channelBagOf(attacker, actionOverlay, preOverlay, hitOverlay),
    target: channelBagOf(defender),
  }
  const hitNorm = await runFormulaHook('hit_rate', {
    source: attacker, target: defender, skill: skillDef, hits, hitIdx, combat, channels: hitChannels,
  }, 100)
  const hitRate = hitNorm.value + actionOverlay.hit_bonus + preOverlay.hit_bonus + hitOverlay.hit_bonus
  recordFormula({
    hook: 'hit_rate', sourceId: job.source, targetId: job.target, skillId: job.skillId, hitIdx,
    parts: hitNorm.parts, channels: hitChannels, value: hitRate,
  })
  const isHit = combat.rng() * 100 < hitRate

  if (!isHit) {
    // d. 未命中 → 出手结束
    await runPhase(combat, 'attack_miss', attacker, baseCtx)
    await runPhase(combat, 'attack_end', attacker, baseCtx)
    narrativeLog.write(`${getCharName(defender.entityId)} 闪避了攻击！`, 'combat', 'combat-base')
    return { damage: 0, crit: false }
  }

  // e1. 命中：on_hit（攻击方效果：吸收/施加/乘势/增伤——合同 e5 的"双方效果区"
  // 检查点是 damage_on_target（防御方相位），on_hit 只归攻击方）
  const onHitOverlay = await runPhaseStats(combat, 'on_hit', attacker, baseCtx)
  if (getCurrentCombat() !== combat) return { damage: 0, crit: false }
  const dmgOverlay = await runPhaseStats(combat, 'damage_base', attacker, baseCtx)
  // 出手前/出手时/命中后/基础伤害相位的统计一并作用于本次伤害（原先 attack_* 相位的修正被静默丢弃）
  const mergedStats = addOverlays(attacker.stats, actionOverlay, preOverlay, onHitOverlay, dmgOverlay)
  const baseDamageChannels = {
    source: channelBagOf(attacker, actionOverlay, preOverlay, onHitOverlay, dmgOverlay, hitOverlay),
    target: channelBagOf(defender),
  }
  const baseNorm = await runFormulaHook('base_damage', {
    source: attacker, target: defender, skill: skillDef, hits, hitIdx, combat,
    talentMods: attacker.talentDamageMods, skillLevel, channels: baseDamageChannels,
  }, 0)
  const base = Math.max(0, baseNorm.value * (1 + mergedStats.damage_out))
  recordFormula({
    hook: 'base_damage', sourceId: job.source, targetId: job.target, skillId: job.skillId, hitIdx,
    parts: { ...baseNorm.parts, 基础伤害: base, 伤害加成: mergedStats.damage_out },
    channels: baseDamageChannels, value: base,
  })

  // e2-e3. 暴击
  const critOverlay = await runPhaseStats(combat, 'damage_crit', attacker, baseCtx)
  const critChannels = {
    source: channelBagOf(attacker, actionOverlay, preOverlay, onHitOverlay, dmgOverlay, hitOverlay, critOverlay),
    target: channelBagOf(defender),
  }
  // 只叠加**相位** overlay——常驻统计值由公式钩子自己读 ctx.source.stats（与上面 hit_rate 对
  // hit_bonus/dodge_bonus 的处理一致）。此前把 attacker.stats 也并进来，导致常驻
  // crit_rate/crit_mul 被「钩子读一次 + 这里加一次」双重计费（实测 +50 点变 +100 点、
  // crit_mul +1.0 变 ×3.5）。damage_out/damage_in 不在此列：那两个键的常驻值由本文件自己应用。
  const critStats = addOverlays(zeroStats(), actionOverlay, preOverlay, onHitOverlay, dmgOverlay, critOverlay)
  const critRate = (await runFormulaHook('crit_rate', {
    source: attacker, target: defender, skill: skillDef, combat, channels: critChannels,
  }, 0)).value + critStats.crit_rate
  const isCrit = combat.rng() * 100 < clamp(critRate, 0, 100)
  const critMul = isCrit
    ? (await runFormulaHook('crit_mul', {
        source: attacker, target: defender, skill: skillDef, combat, channels: critChannels,
      }, 1.5)).value + critStats.crit_mul
    : 1

  // e4. 浮动（damage_output 相位的统计/通道作用于最终伤害）
  const outputOverlay = await runPhaseStats(combat, 'damage_output', attacker, baseCtx)
  const floatChannels = {
    source: channelBagOf(attacker, actionOverlay, preOverlay, onHitOverlay, dmgOverlay, hitOverlay, critOverlay, outputOverlay),
    target: channelBagOf(defender),
  }
  const floatNorm = await runFormulaHook('float_mul', {
    combat, source: attacker, target: defender, channels: floatChannels,
  }, 0.9 + combat.rng() * 0.2)
  const floatMul = floatNorm.value
  let pending = Math.max(0, Math.round(base * critMul * floatMul))
  recordFormula({
    hook: 'float_mul', sourceId: job.source, targetId: job.target, skillId: job.skillId, hitIdx,
    parts: { 伤害: base, 暴击率: critRate, 暴击倍率: critMul, 浮动系数: floatMul, 输出伤害: pending },
    channels: floatChannels, value: pending,
  })
  if (isCrit) narrativeLog.write(`**暴击！**`, 'combat', 'combat-base')
  if (outputOverlay.damage_out) {
    pending = Math.max(0, Math.round(pending * (1 + outputOverlay.damage_out)))
  }

  // e5. 伤害落在对方身上（取消类：以柔克刚——priority 最高）
  const canceledRef: any = { canceled: false }
  const onTargetCtx = { ...baseCtx, pendingDamage: pending, canceledRef }
  const onTargetOverlay = await runPhaseStats(combat, 'damage_on_target', defender, onTargetCtx)
  if (getCurrentCombat() !== combat) return { damage: 0, crit: false }
  if (canceledRef.canceled) pending = 0

  // e6. 真伤害前（护体减伤/反震/反击）
  const mitigateOverlay = await runPhaseStats(combat, 'damage_mitigate', defender, { ...onTargetCtx, includeSkillEffects: false })
  if (getCurrentCombat() !== combat) return { damage: 0, crit: false }
  const defenderStats = addOverlays(defender.stats, onTargetOverlay, mitigateOverlay)
  const dmgInReduction = defenderStats.damage_in
  // 减伤/易伤：正 = 减伤、负 = 易伤（破绽类）。**不截断**——易伤侧无上限（伤害加深可无限叠），
  // 数据层负责平衡；校验期对 |damage_in| > 3 的条目发 warning。
  pending = Math.max(0, Math.round(pending * (1 - dmgInReduction)))
  // e7. −防御（归 0 规则）
  const attackerFullBag = channelBagOf(attacker, actionOverlay, preOverlay, onHitOverlay, dmgOverlay, hitOverlay, critOverlay, outputOverlay)
  const defenderChannels = channelBagOf(defender, onTargetOverlay, mitigateOverlay)
  const defNorm = await runFormulaHook('defense_value', {
    source: attacker, target: defender, skill: skillDef, combat,
    channels: { source: attackerFullBag, target: defenderChannels },
  }, 0)
  const defVal = defNorm.value
  const afterDefense = Math.max(0, pending - defVal)
  // e7.5 最终伤害：**扣防御之后**的最后一道修正（数值链的⑨ → ⑩ 之间）。
  // 这是"最终伤害 ×0.5 / +N 点"的唯一落点——通道名与语义由上层插件解释（本文件不认识"最终伤害"）。
  const finalNorm = await runFormulaHook('final_damage', {
    source: attacker, target: defender, skill: skillDef, combat,
    channels: { source: attackerFullBag, target: defenderChannels },
    input: afterDefense,
  }, afterDefense)
  const final = Math.max(0, Math.round(finalNorm.value))
  recordFormula({
    hook: 'defense_value', sourceId: job.source, targetId: job.target, skillId: job.skillId, hitIdx,
    parts: {
      ...defNorm.parts, 减伤: dmgInReduction, 防御: defVal, 扣防前: pending,
      扣防御后: afterDefense,
      ...finalNorm.parts, 最终伤害: final,
    },
    channels: { source: attackerFullBag, target: defenderChannels }, value: defVal,
  })

  // e8. 扣血 + 受伤害后效果
  // dealt = **实际扣掉的血量**（溢出的过量伤害不计入）——饮血等按实际伤害结算的效果用它
  let dealt = 0
  if (final > 0) {
    dealt = await applyDamageTo(combat, defender, final, { source: job.source, kind: 'hit' })
  }
  if (getCurrentCombat() !== combat) return { damage: final, crit: isCrit }
  if (defender.dead || defender.hp <= 0) {
    narrativeLog.write(`${getCharName(defender.entityId)} 倒下了！`, 'combat', 'combat-base')
  } else {
    await runPhaseStats(combat, 'damage_taken', defender, { ...baseCtx, pendingDamage: dealt })
  }
  // 出手结束（命中路径）——pendingDamage = 本段实际扣血量（miss 路径为 0）
  await runPhase(combat, 'attack_end', attacker, { ...baseCtx, pendingDamage: dealt })
  return { damage: final, crit: isCrit }
}

// 扣血 + 死亡处理（检查点：死亡相位 → 复活 → 胜负检查由调用方）
// 返回**实际扣掉的血量**（0 = 没扣到，如已死亡/伤害为 0/被钳到 0）
export async function applyDamageTo(
  combat: CombatScene,
  target: Combatant,
  damage: number,
  opts: { source: string; kind: 'hit' | 'periodic' | 'reflect' | 'external'; triggerTakenPhase?: boolean },
): Promise<number> {
  void opts
  if (damage <= 0 || target.dead) return 0
  // 护盾先行吸收（zone 型条目 action = shield；pool 由 mountInstance 初始化）
  let incoming = Math.round(damage)
  for (let i = target.zone.length - 1; i >= 0 && incoming > 0; i--) {
    const z = target.zone[i]
    if (z.action !== 'shield' || !z.pool || z.pool <= 0) continue
    const absorbed = Math.min(z.pool, incoming)
    z.pool -= absorbed
    incoming -= absorbed
    narrativeLog.write(`【${z.displayName ?? z.id}】吸收了 ${absorbed} 点伤害（剩余 ${z.pool}）`, 'combat', 'combat-base')
    if (z.pool <= 0) target.zone.splice(i, 1)
  }
  // 化气为盾（action = mana_shield）：1 点池抵 2 点伤害
  if (incoming > 0) {
    const ms = target.zone.find(z => z.action === 'mana_shield' && (z.pool ?? 0) > 0)
    if (ms && ms.pool) {
      const poolCost = Math.ceil(incoming / 2)
      if (poolCost <= ms.pool) {
        ms.pool -= poolCost
        narrativeLog.write(`【化气为盾】以 ${poolCost} 点气盾化去 ${incoming} 点伤害（剩余 ${ms.pool}）`, 'combat', 'combat-base')
        incoming = 0
      } else {
        const absorbed = ms.pool * 2
        incoming = Math.max(0, incoming - absorbed)
        narrativeLog.write(`【化气为盾】破碎，化去 ${absorbed} 点伤害`, 'combat', 'combat-base')
        ms.pool = 0
      }
      if (ms.pool <= 0) target.zone.splice(target.zone.indexOf(ms), 1)
    }
  }
  if (incoming !== Math.round(damage)) recalcStats(target)
  if (incoming <= 0) return 0
  const prev = target.hp
  target.hp = Math.max(0, target.hp - incoming)
  const dealt = prev - target.hp
  narrativeLog.write(`${getCharName(target.entityId)} 受到 ${incoming} 点伤害（HP: ${prev}→${target.hp}）`, 'combat', 'combat-base')
  if (target.hp <= 0 && !target.dead) {
    target.dead = true
    // 死亡相位（神照经等复活，优先于一切）
    await runPhase(combat, 'death', target, makePhaseCtx(combat, null, target, target))
    if (target.dead) {
      narrativeLog.write(`${getCharName(target.entityId)} 力竭倒地。`, 'combat', 'combat-base')
    }
  }
  // 受伤害后相位（周期伤害/毒等"简化流程"的伤害也可声明触发——受伤害后效果照常生效）
  if (opts.triggerTakenPhase && getCurrentCombat() === combat && !target.dead) {
    await runPhase(combat, 'damage_taken', target, makePhaseCtx(combat, null, target, target, { pendingDamage: dealt }))
  }
  // 串行 await：避免多发 character:changed 在异步分发中互相 same-tick 覆盖
  await eventBus.emit('character:changed', { id: target.entityId })
  return dealt
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}
