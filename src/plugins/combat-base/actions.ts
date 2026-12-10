// combat-base 内建战斗动作注册（2026-12-10 从 index.ts 拆出）。
// 每个动作都是一个"效果区条目 → 战斗本地状态"的小适配器；数值一律经 effValue（层数缩放）。
// 需要伤害/统计聚合的动作通过 deps 注入，避免与组合根成环。
import { eventBus } from '../../core/event-bus'
import { errorReporter } from '../../core/error-reporter'
import { narrativeLog } from '../../core/narrative-log'
import { getAbilities } from '../ability-progression/load'
import {
  accumulateChannelValue, accumulateStat, effAmount, effValue,
  type EffectParams, type SkillEffectEntry,
} from './effect-instance'
import { MOUNT_ACTION } from './effect-entry'
import {
  getApplyHandler, getCharName, registerCombatRuleSet, resolveSkillCost, runChainHooks,
} from './runtime'
import type { ApplyHandler, BattleActionHandler, Combatant } from './types'

export interface CombatActionDeps {
  applyDamageTo: (combat: any, target: Combatant, damage: number, opts: { source: string; kind: 'hit' | 'periodic' | 'reflect' | 'external'; triggerTakenPhase?: boolean }) => Promise<number>
  recalcStats: (c: Combatant) => void
  /** 缺省 zone 施加器（mount）由组合根提供（它依赖 mountInstance） */
  mountApply: ApplyHandler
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
    const targetCombatant = entry.target === 'self' ? actCtx.self : (actCtx.target ?? actCtx.self)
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
  action('periodic_damage', async (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const owner = actCtx.self as Combatant
    const dmg = Math.max(0, Math.round(effAmount(inst, owner.maxHp)))
    if (dmg <= 0) return
    await deps.applyDamageTo(actCtx.combat, owner, dmg, { source: inst.sourceId, kind: 'periodic' })
  })

  // heal_hp / heal_mp：回复（封顶）；value.percent 的基准 = 自身最大气血/内力
  action('heal_hp', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const self = actCtx.self as Combatant
    const amount = Math.max(0, Math.round(effAmount(inst, self.maxHp)))
    if (amount <= 0) return
    const before = self.hp
    self.hp = Math.min(self.maxHp, self.hp + amount)
    const healed = self.hp - before
    narrativeLog.write(`${getCharName(self.entityId)} 回复了 ${healed} 点气血`, 'combat', 'combat-base')
  })

  action('heal_mp', (actCtx: any) => {
    const inst = actCtx.effect as EffectParams
    const self = actCtx.self as Combatant
    const amount = Math.max(0, Math.round(effAmount(inst, self.maxMp)))
    if (amount <= 0) return
    const before = self.mp
    self.mp = Math.min(self.maxMp, self.mp + amount)
    const healed = self.mp - before
    narrativeLog.write(`${getCharName(self.entityId)} 回复了 ${healed} 点内力`, 'combat', 'combat-base')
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
  action('counter', (actCtx: any) => {
    const job = actCtx.job
    const inst = actCtx.effect
    if (!job || job.isCounter) return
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

  // repeat：复读整招（递归；chance<1 加载校验；再扣消耗；深度预算防护）
  action('repeat', (actCtx: any) => {
    const job = actCtx.job
    if (!job || !job.isOriginal || !job.skillId) return
    const def = getAbilities()[job.skillId]
    const cost = resolveSkillCost(job.source, job.skillId, def)
    const src = actCtx.combat.combatants.get(job.source)
    if (!src) return
    if (src.mp < cost) {
      narrativeLog.write(`${getCharName(job.source)} 内力不足，无法复读`, 'combat', 'combat-base')
      return
    }
    if (cost > 0) src.mp -= cost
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

  // apply_effect 已并入 zone 型引用（mount_effect + 库条目的 apply 施加器）——不再单独注册动作
  registerCombatRuleSet({ id: 'combat-base', actions, appliers: { mount: deps.mountApply } })
}
