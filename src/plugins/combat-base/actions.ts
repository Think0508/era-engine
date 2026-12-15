// combat-base 内建战斗动作注册（2026-12-10 从 index.ts 拆出）。
// 每个动作都是一个"效果区条目 → 战斗本地状态"的小适配器；数值一律经 effValue（层数缩放）。
// 需要伤害/统计聚合的动作通过 deps 注入，避免与组合根成环。
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { errorReporter } from '../../core/error-reporter'
import { narrativeLog } from '../../core/narrative-log'
import { getAbilities } from '../ability-progression/load'
import {
  accumulateChannelValue, accumulateStat, effAmount, effValue, makeZoneEffect,
  type CombatStatKey, type EffectParams, type SkillEffectEntry,
} from './effect-instance'
import { MOUNT_ACTION, POINT_STATS, displayNameOf, normalizeValue, resolveEffectRef, type EffectOrigin, type ResolvedEffect } from './effect-entry'
import { getBattleEffects } from './load'
import {
  getApplyHandler, getCharName, registerCombatRuleSet, resolveSkillCost, runChainHooks,
} from './runtime'
import { buildCombatant } from './combatant'
import type { ApplyHandler, BattleActionHandler, Combatant } from './types'

/** 每轮额外行动上限（extra_action；防止“额外行动 → 再触发额外行动”的无限链） */
export const EXTRA_ACTION_CAP = 2

export interface CombatActionDeps {
  applyDamageTo: (combat: any, target: Combatant, damage: number, opts: { source: string; kind: 'hit' | 'periodic' | 'reflect' | 'external'; triggerTakenPhase?: boolean }) => Promise<number>
  recalcStats: (c: Combatant) => void
  /** 缺省 zone 施加器（mount）由组合根提供（它依赖 mountInstance） */
  mountApply: ApplyHandler
  /** 按已解析条目挂载（mount_by_id 用；实现 = 组合根的 mountInstance） */
  mountEntry: (
    combat: any, owner: Combatant, entry: ResolvedEffect,
    opts: { sourceId: string; origin?: EffectOrigin; originId?: string; turns?: number },
  ) => Promise<unknown>
}

/** 注册全部内建战斗动作（onLoad 调用一次）。 */
export function registerCombatActions(deps: CombatActionDeps): void {
  const actions: Record<string, BattleActionHandler> = {}
  const action = (name: string, handler: BattleActionHandler): void => { actions[name] = handler }

  // ── 通用战斗动作（本场语义，全部走效果区管线）──
  // 数值一律经 effValue（层数缩放）→ 每个动作声明 percent 的基准（见各动作注释）
  //
  // modify_stat：常驻/瞬态统计修正（无 trigger = 常驻；有 trigger = 该相位临时叠加）
  //   点数组 stat（hit_bonus/dodge_bonus/crit_rate）吃 value.flat；倍率组吃 value.percent
  action('modify_stat', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    if (!inst.stat) return
    if (inst.trigger && actCtx.overlay) {
      accumulateStat(actCtx.overlay, inst.stat, effValue(inst))
    }
  })

  // modify_channel：公式中间量通道修正（无 trigger = 常驻；有 trigger = 该相位临时叠加）
  // 通道名是不透明字符串（语义由注册它的插件解释，如上层规则集的 风格系数/准头/防御）
  action('modify_channel', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    if (!inst.channel) return
    if (inst.trigger && actCtx.overlay) {
      accumulateChannelValue(actCtx.overlay.channels, inst.channel, effValue(inst))
    }
    // 常驻型（无 trigger）由 recalcStats 统一聚合
  })

  // modify_attribute：属性有效值层的临时修正（落点 = **角色实体**的运行时清单 attr_mods）
  // 与 modify_stat/modify_channel 不同：那两者的落点是战斗本地聚合（combatant.stats/channels，
  // 战斗结束随战斗一起消失）；本动作要写进实体（随存档往返），故**不能**按相位临时叠加——
  // 常驻型（无 trigger）在 recalcStats 的增量同步里统一写入/撤销，本 handler 不做事。
  // 有了 trigger 的条目无处落地（运行时清单没有"相位"概念）→ 明确报一次，不静默无效。
  action('modify_attribute', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    if (!inst.trigger) return
    errorReporter.reportDedup(`battle-attr-triggered:${inst.id}`, {
      source: 'combat-base', severity: 'warning',
      message: `战斗效果 '${inst.id}'（modify_attribute）带 trigger '${inst.trigger}'，本条不生效——属性修正只支持常驻形态（无 trigger / 无 settle）`,
      suggestion: '删掉库条目的 trigger/settle（或在技能行不写 turns），让它作为常驻修正挂到战斗结束',
    })
  })

  // mount_effect：zone 型引用的统一入口——把库条目按 apply 施加器挂到目标身上（BUFF/DEBUFF 通用）
  // 时机（on_hit/on_use）与目标（self/enemy）由库条目的 target/apply_at 决定，技能行只传参数
  action(MOUNT_ACTION, async (actCtx: any) => {
    const inst = actCtx.effect as SkillEffectEntry
    const entry = inst.resolved
    if (!entry) return
    // 目标已由相位执行器解析（self/ally/all_allies/enemy/all_enemies → 单个战斗单位，逐个执行）
    const targetCombatant = (actCtx.effectTarget ?? actCtx.target ?? actCtx.self) as Combatant
    if (!targetCombatant) return
    const applierName = entry.apply ?? 'mount'
    const applier = getApplyHandler(applierName)
    if (!applier) {
      errorReporter.reportDedup(`battle-apply:${applierName}`, {
        source: 'combat-base', severity: 'error',
        message: `效果 '${inst.id}' 的施加器 '${applierName}' 未注册，挂载被跳过`,
        suggestion: '检查库条目的 apply 字段拼写，或由插件用 registerApply 注册',
      })
      return
    }
    await applier({
      combat: actCtx.combat, caster: actCtx.self, target: targetCombatant,
      entry, inst, sourceId: actCtx.self.entityId,
      job: actCtx.job, skillLevel: actCtx.skillLevel,
      origin: inst.origin, originId: inst.originId,
    })
  })

  // action_block：禁止本次行动（action_pre 相位用；封穴类）
  // 玩家与 NPC 一致：该次行动作废、轮到下一位（玩家不再"回 IDLE 改选"）
  action('action_block', (actCtx: any) => {
    if (actCtx.blockedRef) actCtx.blockedRef.blocked = true
    narrativeLog.write(`${getCharName(actCtx.self.entityId)} 无法行动！`, 'combat', 'combat-base')
  })

  // periodic_damage：周期伤害（按层缩放）；value.percent 的基准 = 受方最大气血
  // zone 型：效果区挂在谁身上就结算谁（self）；instant 型：结算本效果的目标（enemy/ally）
  action('periodic_damage', async (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const victim = (actCtx.effect.kind === 'skill' ? (actCtx.effectTarget ?? actCtx.target ?? actCtx.self) : actCtx.self) as Combatant
    if (!victim || victim.dead) return
    const dmg = Math.max(0, Math.round(effAmount(inst, victim.maxHp)))
    if (dmg <= 0) return
    await deps.applyDamageTo(actCtx.combat, victim, dmg, { source: inst.sourceId, kind: 'periodic' })
  })

  // heal_hp / heal_mp：回复（封顶）；value.percent 的基准 = 受方最大气血/内力
  // 受方 = 本效果的目标（self 型 = 自己；ally 型 = 指定/首个存活队友）
  action('heal_hp', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const receiver = (actCtx.effectTarget ?? actCtx.self) as Combatant
    const amount = Math.max(0, Math.round(effAmount(inst, receiver.maxHp)))
    if (amount <= 0) return
    const before = receiver.hp
    receiver.hp = Math.min(receiver.maxHp, receiver.hp + amount)
    const healed = receiver.hp - before
    narrativeLog.write(`${getCharName(receiver.entityId)} 回复了 ${healed} 点气血`, 'combat', 'combat-base')
  })

  action('heal_mp', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const receiver = (actCtx.effectTarget ?? actCtx.self) as Combatant
    const amount = Math.max(0, Math.round(effAmount(inst, receiver.maxMp)))
    if (amount <= 0) return
    const before = receiver.mp
    receiver.mp = Math.min(receiver.maxMp, receiver.mp + amount)
    const healed = receiver.mp - before
    narrativeLog.write(`${getCharName(receiver.entityId)} 回复了 ${healed} 点内力`, 'combat', 'combat-base')
  })

  // leech_hp / leech_mp：吸取转移给自己（value.percent 基准 = 对方最大气血/内力）
  action('leech_hp', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const self = actCtx.self as Combatant, target = actCtx.target as Combatant
    if (!target || target.dead) return
    const amount = Math.max(0, Math.round(effAmount(inst, target.maxHp)))
    if (amount <= 0) return
    const actual = Math.min(amount, target.hp)
    target.hp = Math.max(0, target.hp - actual)
    self.hp = Math.min(self.maxHp, self.hp + actual)
    narrativeLog.write(`${getCharName(self.entityId)} 吸收了 ${actual} 点气血`, 'combat', 'combat-base')
  })

  action('leech_mp', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const self = actCtx.self as Combatant, target = actCtx.target as Combatant
    if (!target || target.dead) return
    const amount = Math.max(0, Math.round(effAmount(inst, target.maxMp)))
    if (amount <= 0) return
    const actual = Math.min(amount, target.mp)
    target.mp = Math.max(0, target.mp - actual)
    self.mp = Math.min(self.maxMp, self.mp + actual)
    narrativeLog.write(`${getCharName(self.entityId)} 吸收了 ${actual} 点内力`, 'combat', 'combat-base')
  })

  // leech_hp_from_damage（饮血）：按**本次实际扣掉的血量**回血给自己；value.percent 基准 = 本次实际伤害
  action('leech_hp_from_damage', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const self = actCtx.self as Combatant
    const dealt = typeof actCtx.pendingDamage === 'number' ? actCtx.pendingDamage : 0
    const amount = Math.max(0, Math.round(effAmount(inst, dealt)))
    if (amount <= 0) return
    const before = self.hp
    self.hp = Math.min(self.maxHp, self.hp + amount)
    narrativeLog.write(`${getCharName(self.entityId)} 饮血回复 ${self.hp - before} 点气血`, 'combat', 'combat-base')
  })

  // extra_attack（追击）：命中后再打一次**同一招**；不递归（作业 isOriginal=false）、照常扣内力
  // 每次行动的次数上限 = 库条目 max_per_action（缺省 1；写 0 = 不限）
  action('extra_attack', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const job = actCtx.job
    if (!job || !job.isOriginal || !job.skillId) return
    const limit = typeof inst.maxPerAction === 'number' ? inst.maxPerAction : 1
    if (limit > 0 && actCtx.combat.extraAttacksLeft <= 0) return
    const def = getAbilities()[job.skillId]
    const cost = resolveSkillCost(job.source, job.skillId, def)
    const src = actCtx.combat.combatants.get(job.source)
    if (!src) return
    if (src.mp < cost) {
      narrativeLog.write(`${getCharName(job.source)} 内力不足，追击落空`, 'combat', 'combat-base')
      return
    }
    if (cost > 0) src.mp -= cost
    if (limit > 0) actCtx.combat.extraAttacksLeft--
    actCtx.combat.pendingJobs.push({ ...job, isOriginal: false })
    narrativeLog.write(`${getCharName(job.source)} 乘胜追击，再出一招！`, 'combat', 'combat-base')
  })

  action('leech_mp_max', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const self = actCtx.self as Combatant, target = actCtx.target as Combatant
    if (!target || target.dead) return
    const amount = Math.max(0, Math.round(effAmount(inst, target.maxMp)))
    if (amount <= 0) return
    self.maxMp += amount
    self.absorbedMaxMp += amount
    // 目标侧上限削减（钳制：不能低于当前内力；实际削减量记账，结束回写 → NPC 缩水持久化）
    const oldMax = target.maxMp
    target.maxMp = Math.max(target.mp, oldMax - amount)
    target.mp = Math.min(target.mp, target.maxMp)
    const reduction = oldMax - target.maxMp
    target.absorbedMaxMp -= reduction
    narrativeLog.write(`${getCharName(self.entityId)} 吸收了 ${amount} 点内力上限（对方上限 ${oldMax}→${target.maxMp}）`, 'combat', 'combat-base')
  })

  action('mp_drain', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const target = actCtx.target as Combatant
    if (!target || target.dead) return
    const amount = Math.max(0, Math.round(effAmount(inst, target.maxMp)))
    if (amount <= 0) return
    target.mp = Math.max(0, target.mp - amount)
  })

  // reflect：反震（value.percent 基准 = 受击前的待结算伤害；扣防前）
  action('reflect', async (actCtx: any) => {
    const job = actCtx.job
    const inst = actCtx.effect as EffectParams
    if (!job) return
    const raw = Math.round(effAmount(inst, actCtx.pendingDamage))
    if (raw <= 0) return
    const attacker = actCtx.combat.combatants.get(job.source)
    if (!attacker) return
    const reduced = Math.max(0, Math.round(raw * (1 - attacker.stats.damage_in)))
    narrativeLog.write(`${getCharName(actCtx.self.entityId)} 反震出 ${reduced} 点伤害！`, 'combat', 'combat-base')
    await deps.applyDamageTo(actCtx.combat, attacker, reduced, { source: actCtx.self.entityId, kind: 'reflect' })
  })

  // counter：反击（spawn 反击作业——反击链一层：反击作业本身跳过对方反击类效果）
  // action_args.chance：反击概率（缺省 1）；action_args 来自库条目/技能引用
  action('counter', (actCtx: any) => {
    const job = actCtx.job
    const inst = actCtx.effect
    if (!job || job.isCounter) return
    const chance = typeof inst.actionArgs?.chance === 'number' ? inst.actionArgs.chance : 1
    if (chance < 1 && actCtx.combat.rng() >= chance) return
    const skillId = inst.skill ?? null
    actCtx.combat.pendingJobs.push({
      source: actCtx.self.entityId,
      target: job.source,
      skillId,
      isCounter: true,
      isOriginal: false,
    })
    narrativeLog.write(`${getCharName(actCtx.self.entityId)} 发动反击！`, 'combat', 'combat-base')
  })

  // cancel：取消伤害（可附带反击，如以柔克刚）——priority 必须高于其他 mitigate 类
  action('cancel', (actCtx: any) => {
    const job = actCtx.job
    const inst = actCtx.effect
    if (!job) return
    if (actCtx.canceledRef) actCtx.canceledRef.canceled = true
    narrativeLog.write(`${getCharName(actCtx.self.entityId)} 化解了攻击，伤害被取消！`, 'combat', 'combat-base')
    const skillId = inst.skill ?? null
    if (skillId && !job.isCounter) {
      actCtx.combat.pendingJobs.push({
        source: actCtx.self.entityId,
        target: job.source,
        skillId,
        isCounter: true,
        isOriginal: false,
      })
    }
  })

  // repeat：复读整招（递归；chance<1 加载校验；再扣消耗）
  // action_args.chance：额外掷一次概率（zone 型不经过词条 chance）；action_args.free = true：复读不扣内力
  action('repeat', (actCtx: any) => {
    const job = actCtx.job
    if (!job || !job.isOriginal || !job.skillId) return
    const inst = actCtx.effect as EffectParams
    const args = inst.actionArgs ?? {}
    const chance = typeof args.chance === 'number' ? args.chance : 1
    if (chance < 1 && actCtx.combat.rng() >= chance) return
    const free = args.free === true
    const def = getAbilities()[job.skillId]
    const src = actCtx.combat.combatants.get(job.source)
    if (!src) return
    if (!free) {
      const cost = resolveSkillCost(job.source, job.skillId, def)
      if (src.mp < cost) {
        narrativeLog.write(`${getCharName(job.source)} 内力不足，无法复读`, 'combat', 'combat-base')
        return
      }
      if (cost > 0) src.mp -= cost
    }
    actCtx.combat.pendingJobs.push({ ...job, isOriginal: true })
    narrativeLog.write(`${getCharName(job.source)} 连绵不绝，复读整招！`, 'combat', 'combat-base')
  })

  // revive：死亡时复活一次（uses 消耗；满状态 + 效果区重建；一次性效果记录已消耗）
  action('revive', async (actCtx: any) => {
    const combatant = actCtx.self
    if (!combatant.dead) return
    combatant.hp = combatant.maxHp
    combatant.mp = combatant.maxMp
    combatant.dead = false
    // 一次性效果记录（神照经类：重建跳过，一场战斗仅一次）
    if (!combatant.consumedEffects.includes(actCtx.effect.id)) {
      combatant.consumedEffects.push(actCtx.effect.id)
    }
    // 效果区清空 + 常驻重建（就像刚以满状态进入战斗）
    combatant.zone = []
    deps.recalcStats(combatant)
    await runChainHooks('combatant_init', { combat: actCtx.combat, combatant })
    deps.recalcStats(combatant)
    narrativeLog.write(`【${getCharName(combatant.entityId)}】满状态复活！`, 'combat', 'combat-base')
    await eventBus.emit('character:changed', { id: combatant.entityId })
  })

  // ── 效果区的通用操作类动作（2026-12 增补）─────────────────────────────

  // dispel：清除效果区里的状态。
  //   默认：target = 自己 → 清负面（debuff）；target = 敌人 → 清增益（buff）。
  //   action_args 可改：{ category = "buff"|"debuff"|"neutral", effect_ids = ["封穴", …],
  //                       include_persistent = true }（默认只清技能挂的，被动/天赋常驻不动）
  //   value.flat = 最多清除几条（0/缺省 = 不限）。
  action('dispel', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const receiver = (actCtx.effectTarget ?? actCtx.self) as Combatant
    const args = inst.actionArgs ?? {}
    const category: string = typeof args.category === 'string'
      ? args.category
      : (receiver.entityId === actCtx.self.entityId ? 'debuff' : 'buff')
    const ids: string[] | undefined = Array.isArray(args.effect_ids) ? args.effect_ids : undefined
    const includePersistent = args.include_persistent === true
    const max = Math.max(0, Math.round(inst.value.flat ?? 0))
    let removed = 0
    for (let i = receiver.zone.length - 1; i >= 0; i--) {
      const z = receiver.zone[i]
      if (z.category !== category) continue
      if (!includePersistent && z.origin !== 'skill') continue
      if (ids && !ids.includes(z.id)) continue
      receiver.zone.splice(i, 1)
      removed++
      if (max > 0 && removed >= max) break
    }
    if (removed > 0) {
      deps.recalcStats(receiver)
      narrativeLog.write(`${getCharName(receiver.entityId)} 的 ${removed} 个【${category === 'debuff' ? '负面' : '正面'}】状态被清除`, 'combat', 'combat-base')
    }
  })

  // self_damage：反噬/自损（value.percent 基准 = 自身最大气血）
  action('self_damage', async (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const self = actCtx.self as Combatant
    const dmg = Math.max(0, Math.round(effAmount(inst, self.maxHp)))
    if (dmg <= 0 || self.dead) return
    narrativeLog.write(`${getCharName(self.entityId)} 遭到反噬，自损 ${dmg} 点气血`, 'combat', 'combat-base')
    await deps.applyDamageTo(actCtx.combat, self, dmg, { source: self.entityId, kind: 'external' })
  })

  // extra_action：本回合行动结束后额外再行动一次（插到当前行动者之后；每轮有上限）
  // 只在自己的行动里生效；上限防止“额外行动 → 再触发额外行动”的无限链。
  action('extra_action', (actCtx: any) => {
    const combat = actCtx.combat
    if (combat.order[combat.orderIndex] !== actCtx.self.entityId) return
    if (combat.extraActionsUsed >= EXTRA_ACTION_CAP) {
      narrativeLog.write(`${getCharName(actCtx.self.entityId)} 的额外行动已达本轮上限`, 'combat', 'combat-base')
      return
    }
    combat.extraActionsUsed++
    combat.order.splice(combat.orderIndex + 1, 0, actCtx.self.entityId)
    narrativeLog.write(`${getCharName(actCtx.self.entityId)} 获得一次额外行动！`, 'combat', 'combat-base')
  })

  // trigger_skill：命中/使用后追加施展另一招（组合技；不递归触发组合技、照常扣内力）
  action('trigger_skill', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const job = actCtx.job
    if (!job || !job.isOriginal || !inst.skill) return
    const skillId = inst.skill
    const def = getAbilities()[skillId]
    if (!def) {
      errorReporter.reportDedup(`battle-trigger-skill:${skillId}`, {
        source: 'combat-base', severity: 'error',
        message: `组合技引用的技能 '${skillId}' 不存在，跳过`,
      })
      return
    }
    const src = actCtx.combat.combatants.get(job.source)
    if (!src) return
    const cost = resolveSkillCost(job.source, skillId, def)
    if (src.mp < cost) {
      narrativeLog.write(`${getCharName(job.source)} 内力不足，无法接续【${def.name ?? skillId}】`, 'combat', 'combat-base')
      return
    }
    if (cost > 0) src.mp -= cost
    actCtx.combat.pendingJobs.push({
      source: job.source,
      target: (actCtx.target as Combatant | undefined)?.entityId ?? job.target,
      skillId,
      isCounter: false,
      isOriginal: false,
    })
    narrativeLog.write(`${getCharName(job.source)} 顺势接续【${def.name ?? skillId}】！`, 'combat', 'combat-base')
  })

  // summon：把一名角色拉进战斗（召唤/阵法/援军）。action_args = { entity, side = "ally"|"enemy" }
  action('summon', async (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const args = inst.actionArgs ?? {}
    const entityId = typeof args.entity === 'string' ? args.entity : ''
    if (!entityId) return
    const combat = actCtx.combat
    if (combat.combatants.has(entityId)) return
    const summoned = buildCombatant(entityId)
    if (!summoned) {
      errorReporter.reportDedup(`battle-summon:${entityId}`, {
        source: 'combat-base', severity: 'error',
        message: `召唤目标 '${entityId}' 不是有效角色，跳过`,
      })
      return
    }
    const side: string = args.side === 'enemy' ? 'enemy' : 'ally'
    combat.combatants.set(entityId, summoned)
    combat.participants.push(entityId)
    if (side === 'enemy') combat.enemies.push(entityId)
    else combat.allies.push(entityId)
    await runChainHooks('combatant_init', { combat, combatant: summoned })
    deps.recalcStats(summoned)
    combat.order.splice(combat.orderIndex + 1, 0, entityId)
    narrativeLog.write(`【${getCharName(entityId)}】加入了战斗（${side === 'enemy' ? '敌方' : '我方'}）！`, 'combat', 'combat-base')
  })

  // shield：护盾。吸收量在 mountInstance 初始化到 ZoneEffect.pool，由 applyDamageTo 消耗；
  // 条目必须写成 zone 型（驻留、按回合到期），instant 型没有承载池。
  action('shield', (actCtx: any) => {
    if (actCtx.effect.kind === 'skill') {
      errorReporter.reportDedup('battle-shield-instant', {
        source: 'combat-base', severity: 'warning',
        message: `护盾 '${actCtx.effect.id}' 是 instant 型，没有承载吸收量的驻留池——请写成 zone 型（delivery = "zone"）`,
      })
    }
  })

  // grow_effect：成长类计数器——把目标身上某个效果（action_args.effect_id）的层数 +N。
  // 层数再由该效果的 growth 放大数值（如“越用越强”的武功）。上限 = 该效果的 maxStack。
  action('grow_effect', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const args = inst.actionArgs ?? {}
    const effectId = typeof args.effect_id === 'string' ? args.effect_id : ''
    if (!effectId) return
    const receiver = (actCtx.effectTarget ?? actCtx.self) as Combatant
    const target = receiver.zone.find(z => z.id === effectId)
    if (!target) return
    const amount = Math.max(1, Math.round(inst.value.flat || 1))
    const before = target.stack
    target.stack = Math.min(target.maxStack, target.stack + amount)
    if (target.stack === before) return
    target.displayName = displayNameOf(target.name ?? target.id, target.levelNames, target.stack)
    deps.recalcStats(receiver)
    narrativeLog.write(`【${target.displayName}】层数提升（${before}→${target.stack}）`, 'combat', 'combat-base')
  })

  // blood_pact（燃血）：以自身气血换本次攻击的基础伤害（value.percent 基准 = 自身最大气血）
  // 换来的等额伤害写进「其他加成」通道（本段生效）；至少留 1 点气血，不会自杀。
  action('blood_pact', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const self = actCtx.self as Combatant
    if (!actCtx.overlay) {
      errorReporter.reportDedup(`battle-blood-pact:${inst.id}`, {
        source: 'combat-base', severity: 'warning',
        message: `燃血 '${inst.id}' 需要在有叠加包的相位（attack_pre 等）执行`,
      })
      return
    }
    const cost = Math.max(0, Math.round(effAmount(inst, self.maxHp)))
    const actual = Math.min(cost, Math.max(0, self.hp - 1))
    if (actual <= 0) return
    const channel = typeof inst.actionArgs?.channel === 'string' ? inst.actionArgs.channel : ''
    if (!channel) return
    self.hp -= actual
    accumulateChannelValue(actCtx.overlay.channels, channel, { flat: actual, percent: 0 })
    narrativeLog.write(`${getCharName(self.entityId)} 燃血 ${actual} 点，化作掌力！`, 'combat', 'combat-base')
  })

  // random_channel：把一个公式通道或统计键设成随机值（混沌 / 暴击倍率分布）
  // action_args = { channel | stat, min?, max?, values? = [{ value, weight }, …] }
  //   · 有 values → 按权重抽取；否则在 [min, max] 均匀
  //   · stat 走统计键（点数组用 flat，倍率组用 percent）；channel 走通道 set
  action('random_channel', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const args = inst.actionArgs ?? {}
    const channel = typeof args.channel === 'string' ? args.channel : ''
    const stat = typeof args.stat === 'string' ? args.stat : ''
    if ((!channel && !stat) || !actCtx.overlay) {
      errorReporter.reportDedup(`battle-random-channel:${inst.id}`, {
        source: 'combat-base', severity: 'warning',
        message: `随机通道 '${inst.id}' 缺少 channel/stat 或不在有叠加包的相位`,
      })
      return
    }
    let v: number
    if (Array.isArray(args.values) && args.values.length > 0) {
      const total = args.values.reduce((n: number, x: any) => n + Math.max(0, Number(x?.weight ?? 0)), 0)
      let roll = actCtx.combat.rng() * total
      v = Number(args.values[0]?.value ?? 0)
      for (const x of args.values) {
        roll -= Math.max(0, Number(x?.weight ?? 0))
        if (roll <= 0) { v = Number(x?.value ?? 0); break }
      }
    } else {
      const min = typeof args.min === 'number' ? args.min : 0
      const max = typeof args.max === 'number' ? args.max : 1
      v = min + actCtx.combat.rng() * (max - min)
    }
    if (stat) {
      const val = POINT_STATS.has(stat) ? { flat: v, percent: 0 } : { flat: 0, percent: v }
      accumulateStat(actCtx.overlay, stat as CombatStatKey, val)
    } else {
      accumulateChannelValue(actCtx.overlay.channels, channel, { flat: 0, percent: 0, set: v })
    }
    narrativeLog.write(`【${stat || channel}】随天意变为 ${Math.round(v * 100) / 100}`, 'combat', 'combat-base')
  })

  // disable_skill：封住目标的一个主动技能（marker 驻留在效果区，行动前检查）
  // action_args = { skill_id?（缺省随机一个已学技能）, turns?（缺省 5） }
  action('disable_skill', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const target = (actCtx.effectTarget ?? actCtx.target) as Combatant
    if (!target || target.dead) return
    const entity = entitySystem.get('character', target.entityId) as any
    const known = Object.keys(entity?.abilities ?? {}).filter(id => getAbilities()[id]?.type === 'active')
    if (known.length === 0) return
    const args = inst.actionArgs ?? {}
    const skillId = typeof args.skill_id === 'string' && known.includes(args.skill_id)
      ? args.skill_id
      : known[Math.floor(actCtx.combat.rng() * known.length)]
    const turns = typeof args.turns === 'number' ? Math.max(1, Math.round(args.turns)) : 5
    const existing = target.zone.find(z => z.action === 'disable_skill' && z.actionArgs?.skill_id === skillId)
    if (existing) {
      existing.remainingTurns = turns
      existing.duration = { turns }
      return
    }
    target.zone.push(makeZoneEffect({
      id: `封招:${skillId}`, name: '封招',
      action: 'disable_skill', actionArgs: { skill_id: skillId },
      duration: { turns }, category: 'debuff',
      origin: inst.origin, originId: inst.originId, sourceId: inst.sourceId,
    }))
    deps.recalcStats(target)
    narrativeLog.write(`${getCharName(target.entityId)} 的【${skillId}】被封住了（${turns} 回合）`, 'combat', 'combat-base')
  })

  // mount_by_id：按库条目 id 挂载到本效果的目标（天赋“触发后获得某状态”用）
  // action_args = { effect_id | effect_ids = [...], turns? }
  action('mount_by_id', async (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const args = inst.actionArgs ?? {}
    const ids: string[] = Array.isArray(args.effect_ids)
      ? args.effect_ids.filter((x: any) => typeof x === 'string')
      : (typeof args.effect_id === 'string' ? [args.effect_id] : [])
    if (ids.length === 0) return
    const target = (actCtx.effectTarget ?? actCtx.self) as Combatant
    const defs = getBattleEffects()
    for (const id of ids) {
      const r = resolveEffectRef({ effect: id }, defs)
      if (!r.ok) {
        errorReporter.reportDedup(`battle-mount-by-id:${id}`, {
          source: 'combat-base', severity: 'error',
          message: `mount_by_id 引用了无效效果 '${id}'：${r.error}`,
        })
        continue
      }
      await deps.mountEntry(actCtx.combat, target, r.entry, {
        sourceId: inst.sourceId || actCtx.self.entityId,
        origin: inst.origin,
        originId: inst.originId,
        turns: typeof args.turns === 'number' ? args.turns : undefined,
      })
    }
  })

  // seal_attack：marker 型动作。条目驻留在效果区时，performAction 禁止攻击类行动
  // （增益/道具不受影响）；handler 本身不做事。
  action('seal_attack', () => { /* marker：由 action-pipeline 检查 */ })

  // convert_damage：受击时把本次伤害化为治疗（先取消伤害，再回血，有上限）
  // value.percent 基准 = 自身最大气血；用于“回光返照”类状态。
  action('convert_damage', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const self = actCtx.self as Combatant
    const incoming = Math.max(0, Math.round(actCtx.pendingDamage ?? 0))
    if (incoming <= 0 || self.dead) return
    if (actCtx.canceledRef) actCtx.canceledRef.canceled = true
    const cap = Math.max(0, Math.round(effAmount(inst, self.maxHp)))
    const heal = Math.min(incoming, cap)
    if (heal <= 0) return
    const before = self.hp
    self.hp = Math.min(self.maxHp, self.hp + heal)
    narrativeLog.write(`${getCharName(self.entityId)} 回光返照，化伤为疗（+${self.hp - before}）`, 'combat', 'combat-base')
  })

  // form：形态类属性加成（同一持续时间的一组 modify_attribute）
  // action_args = { attrs = ["力道", …], percent, turns }
  action('form', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const args = inst.actionArgs ?? {}
    const attrs: string[] = Array.isArray(args.attrs) ? args.attrs.filter((x: any) => typeof x === 'string') : []
    if (attrs.length === 0) return
    const percent = typeof args.percent === 'number' ? args.percent : 0
    const turns = typeof args.turns === 'number' ? Math.max(1, Math.round(args.turns)) : 5
    const self = actCtx.self as Combatant
    for (const attr of attrs) {
      self.zone.push(makeZoneEffect({
        id: `形态:${attr}`, name: inst.name ?? '形态',
        action: 'modify_attribute', attr, value: { percent },
        duration: { turns }, category: 'buff',
        origin: inst.origin, originId: inst.originId, sourceId: inst.sourceId,
      }))
    }
    deps.recalcStats(self)
    narrativeLog.write(`${getCharName(self.entityId)} 运功变身，气劲暴涨！`, 'combat', 'combat-base')
  })

  // combo：连击计数器。每次触发 +1；每满 threshold 次，本次叠加一次加成并归零。
  // action_args = { key, threshold, stat? | channel?, value? }
  action('combo', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const args = inst.actionArgs ?? {}
    if (!actCtx.overlay) return
    const key = typeof args.key === 'string' ? args.key : 'combo'
    const threshold = Math.max(1, Math.round(typeof args.threshold === 'number' ? args.threshold : 3))
    const n = (actCtx.self.counters[key] ?? 0) + 1
    actCtx.self.counters[key] = n % threshold
    if (n % threshold !== 0) return
    const v = normalizeValue(args.value ?? 0.2)
    const stat = typeof args.stat === 'string' ? args.stat : ''
    if (stat) accumulateStat(actCtx.overlay, stat as CombatStatKey, v)
    const channel = typeof args.channel === 'string' ? args.channel : ''
    if (channel) accumulateChannelValue(actCtx.overlay.channels, channel, v)
    narrativeLog.write(`${getCharName(actCtx.self.entityId)} 势成三叠，威力爆发！`, 'combat', 'combat-base')
  })

  // category_streak：博采众长——连续使用不同类别的武功叠层，重复类别清空。
  // action_args = { max, per_stack, stat? }
  action('category_streak', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const args = inst.actionArgs ?? {}
    if (!actCtx.overlay) return
    const skillId = actCtx.job?.skillId ?? null
    const category = skillId ? getAbilities()[skillId]?.category : undefined
    if (!category) return
    const self = actCtx.self as Combatant
    const max = Math.max(1, Math.round(typeof args.max === 'number' ? args.max : 6))
    const per = typeof args.per_stack === 'number' ? args.per_stack : 0.1
    const history = self.categoryHistory
    if (self.lastSkillCategory === undefined) {
      history.push(category)
      self.lastSkillCategory = category
      return
    }
    if (self.lastSkillCategory === category || history.includes(category)) {
      history.length = 0
    } else {
      history.push(category)
    }
    self.lastSkillCategory = category
    // 层数 = 连续不同类别的“变化次数”（2 个类别 = 1 层）
    const stacks = Math.min(Math.max(0, history.length - 1), max)
    if (stacks <= 0) return
    const stat = typeof args.stat === 'string' ? args.stat : 'damage_out'
    accumulateStat(actCtx.overlay, stat as CombatStatKey, { flat: 0, percent: per * stacks })
    narrativeLog.write(`博采众长：连用 ${stacks} 种类别，伤害 +${Math.round(per * stacks * 100)}%`, 'combat', 'combat-base')
  })

  // mana_shield：化气为盾。消耗内力凝成护盾池（1 点池抵 2 点伤害），由 applyDamageTo 消耗。
  // action_args = { mp_percent, hp_cap, turns }
  action('mana_shield', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const self = actCtx.self as Combatant
    const args = inst.actionArgs ?? {}
    const mpPct = typeof args.mp_percent === 'number' ? args.mp_percent : 0.25
    const hpCap = typeof args.hp_cap === 'number' ? args.hp_cap : 0.2
    const turns = typeof args.turns === 'number' ? Math.max(1, Math.round(args.turns)) : 3
    const pool = Math.min(
      Math.round(self.maxMp * mpPct),
      Math.round(self.maxHp * hpCap),
      self.mp,
    )
    if (pool <= 0) return
    self.mp -= pool
    const existing = self.zone.find(z => z.action === 'mana_shield')
    if (existing) {
      existing.pool = (existing.pool ?? 0) + pool
      existing.remainingTurns = turns
      existing.duration = { turns }
    } else {
      const z = makeZoneEffect({
        id: '化气为盾', name: '化气为盾', action: 'mana_shield',
        duration: { turns }, category: 'buff',
        origin: inst.origin, originId: inst.originId, sourceId: inst.sourceId,
      })
      z.pool = pool
      self.zone.push(z)
    }
    deps.recalcStats(self)
    narrativeLog.write(`${getCharName(self.entityId)} 化内力为盾（${pool} 点）`, 'combat', 'combat-base')
  })

  // copy_skill：移花接木——从目标处复制一个主动技能（本场可用，等级沿用目标）
  action('copy_skill', (actCtx: any) => {
    const self = actCtx.self as Combatant
    const target = (actCtx.effectTarget ?? actCtx.target) as Combatant
    if (!target || target.dead || !self.copiedSkills) return
    const entity = entitySystem.get('character', target.entityId) as any
    const known = Object.keys(entity?.abilities ?? {}).filter(id => getAbilities()[id]?.type === 'active')
    const pool = known.filter(id => !(id in self.copiedSkills))
    if (pool.length === 0) return
    const skillId = pool[Math.floor(actCtx.combat.rng() * pool.length)]
    const lv = typeof entity.abilities?.[skillId]?.level === 'number' ? entity.abilities[skillId].level : 1
    self.copiedSkills[skillId] = lv
    narrativeLog.write(
      `${getCharName(self.entityId)} 以移花接木学会了【${getAbilities()[skillId]?.name ?? skillId}】！`,
      'combat', 'combat-base',
    )
  })

  // phoenix_egg：浴火重生。首次死亡时化为蛋（15% 气血，持续 3 回合）；
  // 蛋期间再死 = 真死（移除涅槃）。
  action('phoenix_egg', (actCtx: any) => {
    const self = actCtx.self as Combatant
    const egg = self.zone.find(z => z.action === 'phoenix_hatch')
    if (egg) {
      self.zone.splice(self.zone.indexOf(egg), 1)
      deps.recalcStats(self)
      narrativeLog.write(`${getCharName(self.entityId)} 的蛋壳破碎，浴火重生失败……`, 'combat', 'combat-base')
      return
    }
    if (self.phoenixUsed) return
    self.phoenixUsed = true
    self.dead = false
    self.hp = Math.max(1, Math.round(self.maxHp * 0.15))
    self.mp = 0
    self.zone.push(makeZoneEffect({
      id: '涅槃', name: '涅槃', action: 'phoenix_hatch', trigger: 'turn_start',
      duration: { turns: 3 }, category: 'neutral',
      origin: actCtx.effect.origin, originId: actCtx.effect.originId, sourceId: actCtx.effect.sourceId,
    }))
    deps.recalcStats(self)
    narrativeLog.write(`${getCharName(self.entityId)} 化作一枚涅槃之蛋……（3 回合后重生，蛋破则真死）`, 'combat', 'combat-base')
  })

  // phoenix_hatch：涅槃之蛋在最后一回合孵化（蛋期行动由回合循环/行动管线封住）
  action('phoenix_hatch', (actCtx: any) => {
    const inst = actCtx.effect
    if (typeof inst.remainingTurns === 'number' && inst.remainingTurns > 1) return
    const self = actCtx.self as Combatant
    self.dead = false
    self.hp = Math.max(self.hp, Math.round(self.maxHp * 0.5))
    const idx = self.zone.indexOf(inst)
    if (idx >= 0) self.zone.splice(idx, 1)
    self.zone.push(makeZoneEffect({
      id: '浴火', name: '浴火', action: 'modify_stat', stat: 'damage_out',
      value: { percent: 0.3 }, duration: { turns: 3 }, category: 'buff',
      origin: inst.origin, originId: inst.originId, sourceId: inst.sourceId,
    }))
    deps.recalcStats(self)
    narrativeLog.write(`${getCharName(self.entityId)} 破壳而出，浴火重生！`, 'combat', 'combat-base')
  })

  // apply_effect 已并入 zone 型引用（mount_effect + 库条目的 apply 施加器）——不再单独注册动作
  registerCombatRuleSet({ id: 'combat-base', actions, appliers: { mount: deps.mountApply } })
}
