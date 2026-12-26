// combat-base 公共类型（2026-12-10 从 index.ts 拆出）。
import type { ChannelBag } from './formula-channels'
import type { CombatStats, StatOverlay, ZoneEffect } from './effect-instance'

export interface Combatant {
  entityId: string
  hp: number
  maxHp: number
  /** 入场时的 hp **有效值**快照（战斗内可见性基准）。
   *
   *  结算回写用 `c.hp - initialHp` 的**增量**落基础值——绝不把 `c.hp` 整值写回基础值。
   *  若整值回写，入场时生效的临时修正（如 `{attr:'hp',flat:-50}`，base 100 → 入场 50）会被
   *  烘进 base：战斗后 raw = 50，修正撤掉仍是 50，第二场再读到 50 → raw 0（**逐场复利**）。
   *  见 writeBackCombatant。 */
  initialHp: number
  mp: number
  maxMp: number
  /** 入场时的 mp **有效值**快照（同上，供增量结算用） */
  initialMp: number
  absorbedMaxMp: number    // 永久吸收（上限），结束回写实体
  dead: boolean
  stats: CombatStats       // 聚合统计（常驻修正）
  channels: ChannelBag     // 聚合中间量通道（常驻修正；相位叠加走 StatOverlay.channels）
  zone: ZoneEffect[]     // 效果区
  talentDamageMods: any[]  // 天赋伤害修正（当次攻击按技能过滤求值，wuxia 填充）
  talentChannelMods: any[] // 天赋通道修正（当次攻击按技能过滤求值，wuxia 填充）
  consumedEffects: string[] // 一次性效果已消耗记录（复活重建时跳过，如神照经）
  /** 战斗内计数器（combo 等动作读写；随战斗结束丢弃） */
  counters: Record<string, number>
  /** 博采众长：上一次使用的技能类别与连续不同类别的历史（随战斗结束丢弃） */
  lastSkillCategory?: string
  categoryHistory: string[]
  /** 移花接木：本场复制来的技能（id → 等级） */
  copiedSkills: Record<string, number>
  /** 浴火重生：本场是否已经变过蛋 */
  phoenixUsed?: boolean
  /** modify_attribute 同步签名（效果区 → 实体运行时清单的增量同步守卫；签名未变则完全不碰实体） */
  attrModSig?: string
}

export interface AttackJob {
  source: string
  target: string
  skillId: string | null
  isCounter: boolean
  isOriginal: boolean       // 只有原发行动允许复读
}

export interface CombatScene {
  participants: string[]
  enemies: string[]
  allies: string[]
  combatants: Map<string, Combatant>
  round: number
  order: string[]
  orderIndex: number
  /** 本轮每人额外行动次数（先攻期望连动的整数部分；轮初冻结，与 order 的重复项对应） */
  extraTurns: Map<string, number>
  /** 先攻期望连动的小数余数（跨轮累进，实现连续行动条） */
  extraTurnCarry: Map<string, number>
  rng: () => number
  pendingJobs: AttackJob[]
  depthBudget: number       // 递归/反击防护预算（每次行动重置）
  /** 追击（extra_attack）本行动的剩余次数（每次行动开始时重置为条目声明的上限） */
  extraAttacksLeft: number
  /** 本轮已用掉的额外行动次数（extra_action；每轮开始时归零） */
  extraActionsUsed: number
  target: string | null
  /** action_pre 相位产生的叠加（统计+通道）：作用于本次行动的后续全部段，行动开始时重置 */
  actionOverlay: StatOverlay
  /** actionOverlay 的归属者（防止反击/复读作业误用他人行动前叠加） */
  actionOverlayOwner: string | null
}

export interface HitResult { damage: number; crit: boolean }

export type HookHandler = (ctx: any) => any
export type BattleActionHandler = (actCtx: any) => void | Promise<void>
export type ApplyHandler = (ctx: any) => void | Promise<void>
export type SkillCostProvider = (charId: string, skillId: string, def: any) => number | null

/**
 * 战斗规则集：子插件注册公式钩子/战斗动作/施加器的**唯一入口**。
 * 名字仍是不透明字符串（语义由规则集解释），但三类扩展一次注册、统一归属。
 */
export interface CombatRuleSet {
  /** 归属/诊断用（不参与查重） */
  id: string
  /** 公式与生命周期钩子：覆盖型同名后者胜；链式按注册顺序执行 */
  hooks?: Record<string, HookHandler>
  /** 效果区条目的 action */
  actions?: Record<string, BattleActionHandler>
  /** zone 型条目的 apply 施加器 */
  appliers?: Record<string, ApplyHandler>
}
