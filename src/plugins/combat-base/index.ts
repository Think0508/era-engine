// 注释：combat-base 插件——回合制战斗骨架（战斗本地管线版）
// 2026-08-31 全量重写（grill 合同 v1.0）：战斗孤立场景 + 相位管线 + 效果区 + 反击/递归防护 + 死亡/复活 + 隔离回写
// 2026-09-11 修订（合同 v1.1）：① 公式中间量通道（formula-channels）——效果/天赋可给公式的某一步加值
//   ② 补齐 action_pre（行动前相位：禁技/技能加成）③ 修正 attack_pre/attack_launch/damage_output/
//   命中率范围由规则集负责（combat-wuxia 夹 5–95）；combat-base 层不做 clamp
//   ⑤ 效果条目 when_skill 过滤（只在施展该技能时生效）
//   ⑥ 命中率范围由规则集负责（combat-wuxia 夹 5–95）；combat-base 层不再 clamp
// 通用战斗机制层：上层战斗规则集插件 extends 本插件，覆盖 initiative/hit_rate/base_damage/crit_rate/
// crit_mul/float_mul/defense_value 公式钩子 + combatant_init 编译钩子（被动/天赋→效果区）
//
// 回合循环：每轮重排行动序（initiative 钩子，平速 rng）→ 角色粒度回合（turn_start 相位 → 行动 → turn_end 相位）
// 行动：action_pre 相位（禁技判定 action_block / 技能加成）→ 扣消耗 → on_use → [攻击技] 攻击管线
// 攻击管线（每段一次）：attack_pre → attack_launch → hit_roll → (miss: attack_miss | on_hit →
//   damage_base → damage_crit → damage_output → damage_on_target → damage_mitigate → −防御 → damage_taken) → attack_end
// 整招结束：action_end（连绵复读挂此）
// 防护：递归深度上限 64 断链+上报；反击链一层（isCounter 跳过对方反击类效果）；0 血失去结算资格；死亡检查点立即生效
// 效果区：战斗隔离容器——常驻条目（被动/天赋编译）+ 瞬态效果；复活=清空+重建；战斗结束全清不回写（permanent 统计除外）
// 通道：常驻条目（无 trigger 的 modify_channel）聚合进 combatant.channels；相位条目写进该相位 overlay.channels；
//   公式钩子 ctx.channels = { source: 攻方包, target: 守方包 }，由上层规则集插件读取

import type { PluginContext } from '../../core/types'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { gameContext } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { bindingResolver } from '../../core/binding-resolver'
import { removeRuntimeModsByPrefix } from '../../core/attribute-eval'
import { errorReporter } from '../../core/error-reporter'
import { registerSkipRule } from '../../core/skip-registry'
import { apiSystem } from '../../core/api'
import { registerDefinitionLoader } from '../../core/definition-registry'
import type { CommandDef } from '../../core/command-registry'
import { loadBattleEffects, getBattleEffects } from './load'
import { registerCombatActions } from './actions'
import { buildCombatant, recalcStats } from './combatant'
import { getAbilities } from '../ability-progression/load'
import { getChannelDefs, registerChannel } from './formula-channels'
import {
  PARAM_VOCAB, displayNameOf,
  resolveEffectRef, toCatalogEntry, valueAmount,
} from './effect-entry'
import { validateBattleEffectDefs } from './effect-validate'
import type { EffectOrigin, EffectValue, ResolvedEffect } from './effect-entry'
import {
  instantiateZone,
  makeZoneEffect, maxValue, toSnapshot, zeroOverlay,
  type ZoneEffect,
} from './effect-instance'
import {
  MAX_JOB_DEPTH,
  clearFormulaHistory, getApplyHandlerNames, getBattleActionNames, getFormulaDetail,
  getFormulaHistory, getLastFormula, recordFormula, registerCombatRuleSet,
  registerSkillCostProvider, resetCombatRuntime, resolveSkillCost, runChainHooks,
  setFormulaDetail, getCharName,
} from './runtime'
import { getCurrentCombat, setCurrentCombat } from './combat-state'
import { endCombat } from './lifecycle'
import { applyDamageTo, executePlayerAction } from './action-pipeline'
import { advanceTurn, nextTurn } from './turn-loop'
import type { CombatRuleSet, CombatScene, Combatant, SkillCostProvider } from './types'

export type { AttackJob, Combatant, CombatScene, SkillCostProvider } from './types'
export { __resetSkillCostProviders } from './runtime'
export { checkBattleEnd, endCombat } from './lifecycle'
export { applyDamageTo } from './action-pipeline'

// ── 类型定义 ────────────────────────────────────────────────────────────

/** 缺省施加器：按条目规格直接挂载到目标（来源沿用"词条实例"的 origin） */
async function defaultMountApply(a: any): Promise<void> {
  await mountInstance(a.combat, a.target, a.entry, {
    sourceId: a.sourceId,
    origin: a.inst?.origin ?? 'system',
    originId: a.inst?.originId,
  })
}

/** 测试用：模块级状态重置（运行时服务 + 当前战斗 + 默认施加器） */
export function __resetCombatModule(): void {
  resetCombatRuntime()
  registerCombatRuleSet({ id: 'combat-base-mount', appliers: { mount: defaultMountApply } })
  setCurrentCombat(null)
}

// ── onLoad：effect type 注册 ─────────────────────────────────────────────

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'battle_effect',
    owner: 'combat-base',
    load: (raw, _mod, modName) => loadBattleEffects(raw, modName),
  })
  effectTypeRegistry.register('start_combat', async (params: any, execCtx: any) => {
    const sourceId = execCtx.sourceId ?? execCtx?._targetIds?.[0]
    await startCombat(params.enemies ?? [], params.allies ?? [sourceId], sourceId)
    return true
  })

  // damage effect type——通用伤害（战斗内：直扣 combatant hp；战斗外：直扣实体）
  effectTypeRegistry.register('damage', async (params: any, execCtx: any) => {
    const targetIds = execCtx._targetIds as string[]
    for (const targetId of targetIds) {
      const dmg = params?.value ?? params?.amount ?? 1
      const combat = getCurrentCombat()
      if (combat && combat.combatants.has(targetId)) {
        const tt = combat.combatants.get(targetId)!
        await applyDamageTo(combat, tt, dmg, {
          source: execCtx.sourceId ?? 'system', kind: 'external',
        })
      } else {
        // 战场外直扣实体：读**基础值**再加增量（2026-09-23「读-加-写回」型清扫）。
        // 原写法 `get('hp') → set(current - dmg)` 把 hp 上的临时修正烘进 base
        // （探针：base 100 + {attr:'hp',flat:-50}，挨 10 点 → raw 变 40，应为 90）。
        // 此处沿用**插件键域**（不引入模组属性名）故用 getRaw 而非 applyAttrDelta（后者要具体属性名）；
        // 不加有效上限判据——原语义只有 Math.max(0, …)，伤害也不该被上限反噬。
        const current = bindingResolver.getRaw(targetId, 'hp')
        if (typeof current === 'number') {
          bindingResolver.set(targetId, 'hp', Math.max(0, current - dmg))
          eventBus.emit('character:changed', { id: targetId })
        }
      }
    }
    return true
  })

  registerCombatActions({
    applyDamageTo, recalcStats, mountApply: defaultMountApply,
    mountEntry: (combat, owner, entry, opts) => mountInstance(combat, owner, entry, {
      sourceId: opts.sourceId,
      origin: opts.origin,
      originId: opts.originId,
      turnsOverride: opts.turns,
    }),
  })
}

// ── onEnable ─────────────────────────────────────────────────────────────

export function onEnable(ctx: PluginContext): void {
  registerSkipRule('in_combat', (charId: string) => {
    const combat = getCurrentCombat()
    return !!combat && combat.participants.includes(charId)
  })

  // 战斗效果库条目校验（加载期 + mod 热重载后；语义见 effect-validate.ts）
  validateBattleEffectDefs()
  ctx.events.on('game:mod_loaded', () => validateBattleEffectDefs())

  ctx.api.register('combat', {
    // 技能蓝耗（显式 cost 优先 → 外部提供者 → 0）：供其他战斗插件/UI 与战斗内一致地取用
    getSkillCost: (charId: string, skillId: string): number => {
      const def = getAbilities()[skillId]
      return resolveSkillCost(charId, skillId, def)
    },
    // 注册技能蓝耗提供者（如 manual-system 按秘籍品级表给蓝耗）
    registerSkillCostProvider: (fn: SkillCostProvider): void => {
      registerSkillCostProvider(fn)
    },
    getCombatContext: (): any => {
      const combat = getCurrentCombat()
      if (!combat) return null
      return {
        enemies: combat.enemies,
        allies: combat.allies,
        target: combat.target,
      }
    },
    // 战斗状态快照（UI/自定义脚本/子插件读取）
    getCombatState: (): any => {
      const combat = getCurrentCombat()
      if (!combat) return null
      const state: any = {
        round: combat.round,
        order: [...combat.order],
        orderIndex: combat.orderIndex,
        enemies: [...combat.enemies],
        allies: [...combat.allies],
        target: combat.target,
        combatants: {},
      }
      for (const [id, c] of combat.combatants) {
        state.combatants[id] = {
          entityId: id,
          hp: c.hp, maxHp: c.maxHp, mp: c.mp, maxMp: c.maxMp,
          absorbedMaxMp: c.absorbedMaxMp, dead: c.dead,
          extraTurns: combat.extraTurns.get(id) ?? 0,
          stats: { ...c.stats },
          channels: { ...c.channels },
          effects: c.zone.map(toSnapshot),
          copiedSkills: { ...c.copiedSkills },
        }
      }
      return state
    },
    /** 规则集统一入口（子插件）：公式钩子 / 战斗动作 / 施加器一次注册 */
    registerRuleSet: (rules: CombatRuleSet): void => {
      registerCombatRuleSet(rules)
    },
    // 效果区内部操作（combatant_init 编译钩子用——战斗进行中直接加效果条目）
    addZoneEffect: (entityId: string, partial: any): void => {
      const c = getCurrentCombat()?.combatants.get(entityId)
      if (!c) return
      c.zone.push(makeZoneEffect({ ...partial, sourceId: partial.sourceId ?? entityId }))
      recalcStats(c)
    },
    recalcStats: (entityId: string): void => {
      const c = getCurrentCombat()?.combatants.get(entityId)
      if (c) recalcStats(c)
    },
    // 已注册战斗动作名（数据校验用）
    getBattleActionNames: (): string[] => getBattleActionNames(),
    getApplyNames: (): string[] => getApplyHandlerNames(),
    /** 解析一条技能/天赋效果条目（含 { effect = "名", 参数… } 引用）→ { ok, entry } | { ok:false, error } */
    resolveEffect: (raw: any): any => {
      const r = resolveEffectRef(raw, getBattleEffects())
      return r.ok ? { ok: true, entry: r.entry } : { ok: false, error: r.error }
    },
    /**
     * 常驻编译（被动技/天赋）：把解析后的条目直接推进效果区。
     * duration 强制 'battle'（被动 = 会这个就整场常驻），其余参数尊重条目声明。
     * origin 决定 UI 里的来源分组（passive / talent）。
     */
    addResolvedEffect: (entityId: string, entry: ResolvedEffect, opts?: any): void => {
      const c = getCurrentCombat()?.combatants.get(entityId)
      if (!c || !entry) return
      c.zone.push(instantiateZone(entry, {
        id: opts?.id ?? entry.id,
        duration: opts?.duration ?? 'battle',
        origin: (opts?.origin ?? 'system') as EffectOrigin,
        originId: opts?.originId,
        sourceId: entityId,
      }))
      recalcStats(c)
    },
    /**
     * 挂载一个**已解析**的条目到指定战斗单位（施加器内部用；保留条目的层数/合并/时长规格）。
     * value/turns 可覆盖（如毒施加器算出的 M 快照）；origin 缺省沿用调用链的来源。
     */
    mountResolved: async (entityId: string, entry: ResolvedEffect, opts?: any): Promise<any> => {
      const combat = getCurrentCombat()
      if (!combat) return null
      const c = combat.combatants.get(entityId)
      if (!c || !entry) return null
      return mountInstance(combat, c, entry, {
        sourceId: opts?.sourceId ?? entityId,
        valueOverride: opts?.value,
        turnsOverride: opts?.turns,
        origin: opts?.origin,
        originId: opts?.originId,
      })
    },
    /**
     * 按库条目 id 挂载到指定战斗单位（缺省施加器/测试用）。
     * params 走参数白名单覆盖（stacks/value/merge…），value/turns 为便捷覆盖。
     */
    mountEffect: async (entityId: string, effectId: string, opts?: any): Promise<any> => {
      const combat = getCurrentCombat()
      if (!combat) return null
      const c = combat.combatants.get(entityId)
      if (!c) return null
      const r = resolveEffectRef(
        opts?.params ? { effect: effectId, ...opts.params } : { effect: effectId },
        getBattleEffects(),
      )
      if (!r.ok) {
        errorReporter.reportDedup(`battle-mount:${effectId}`, {
          source: 'combat-base', severity: 'warning',
          message: `挂载 '${effectId}' 失败：${r.error}`,
        })
        return null
      }
      return mountInstance(combat, c, r.entry, {
        sourceId: opts?.sourceId ?? entityId,
        valueOverride: opts?.value,
        turnsOverride: opts?.turns,
        origin: opts?.origin,
        originId: opts?.originId,
      })
    },
    /** 直接扣血（子插件自定义伤害阶段：毒 DoT 等）——走死亡相位/复活/(可选)受伤害后相位 */
    applyDamage: async (entityId: string, amount: number, opts?: any): Promise<void> => {
      const combat = getCurrentCombat()
      if (!combat) return
      const c = combat.combatants.get(entityId)
      if (!c) return
      await applyDamageTo(combat, c, amount, {
        source: opts?.source ?? 'system',
        kind: opts?.kind ?? 'periodic',
        triggerTakenPhase: !!opts?.triggerTakenPhase,
      })
    },
    // ── 公式中间量通道（上层插件注册通道名；mod 数据按名引用）──
    registerChannel: (def: any): void => { registerChannel(def) },
    getChannels: (): any[] => getChannelDefs(),
    // ── 公式明细（调参/调试/UI）──
    getLastFormula: () => getLastFormula(),
    getFormulaHistory: (limit?: number) => getFormulaHistory(limit),
    clearFormulaHistory: (): void => { clearFormulaHistory() },
    setFormulaDetail: (on: boolean): void => { setFormulaDetail(on) },
    getFormulaDetail: (): boolean => getFormulaDetail(),
    /** 插件自定义公式阶段（毒 DoT 等）记录明细——与内建钩子共用同一环形缓冲 */
    recordFormula: (rec: any): void => { recordFormula(rec) },
    // ── 效果库契约（手册 / 未来拖拽 UI 用）──
    /** 参数词汇表（技能行可覆盖的白名单：中文标签/类型/说明） */
    getParamVocab: (): any[] => PARAM_VOCAB.map(p => ({ ...p })),
    /** 效果库目录：每条库条目的分类、参数、默认值（UI 表单数据源） */
    getEffectCatalog: (): any[] => {
      const defs = getBattleEffects() ?? {}
      const out: any[] = []
      for (const id of Object.keys(defs)) {
        const r = resolveEffectRef(id, defs)
        if (!r.ok) { out.push({ id, error: r.error }); continue }
        out.push(toCatalogEntry(id, r.entry))
      }
      return out
    },
    // RNG 注入（测试确定性）
    setRng: (fn: () => number): void => {
      const combat = getCurrentCombat()
      if (combat) combat.rng = fn
    },
    start: async (enemies: string[], allies: string[]): Promise<void> => {
      await startCombat(enemies, allies, allies[0])
    },
    // 执行回合行动——兼容旧签名 executeAction(actor, 'attack'|'flee', target)
    // 新签名 executeAction(actor, { type:'skill', skillId?, targetId? })
    executeAction: async (actorId: string, actionOrOptions: any, targetId?: string): Promise<void> => {
      if (typeof actionOrOptions === 'object' && actionOrOptions !== null) {
        await executePlayerAction(actorId, actionOrOptions, advanceTurn)
      } else if (actionOrOptions === 'attack') {
        await executePlayerAction(actorId, { type: 'skill', skillId: null, targetId }, advanceTurn)
      } else if (actionOrOptions === 'flee') {
        await endCombat('', 'fled')
      }
    },
    end: async (winner: string, outcome: string): Promise<void> => {
      await endCombat(winner, outcome)
    },
  })

  // 通用攻击指令（默认攻击）
  const attackCmd: CommandDef = {
    id: 'combat_attack',
    label: '攻击',
    group: 'character_commands',
    modes: ['combat'],
    priority: 5,
    condition: "game.mode == 'combat'",
    source: 'plugin:combat-base',
    handler: async (execCtx: any) => {
      const actorId = execCtx?.gameStore?.player?.id
      const targetId = execCtx?.uiStore?.selectedCharacterId ?? firstAliveEnemy()
      const combat = getCurrentCombat()
      if (!actorId || !targetId || !combat) return
      if (!combat.enemies.includes(targetId)) {
        narrativeLog.write(`${getCharName(actorId)} 不能攻击 ${getCharName(targetId)}，不在战斗中`, 'combat', 'combat-base')
        return
      }
      await executePlayerAction(actorId, { type: 'skill', skillId: null, targetId }, advanceTurn)
    },
  }
  ctx.commands.register(attackCmd)

  const fleeCmd: CommandDef = {
    id: 'combat_flee',
    label: '逃跑',
    group: 'location_commands',
    modes: ['combat'],
    priority: 90,
    source: 'plugin:combat-base',
    handler: async () => {
      if (getCurrentCombat()) {
        await endCombat('', 'fled')
      }
    },
  }
  ctx.commands.register(fleeCmd)

  ctx.events.on('combat:request', async (payload: any) => {
    const player = gameContext.getContext().player
    if (!player) return
    await startCombat(payload?.enemies ?? [], [player.id], player.id)
  })

  ctx.events.on('game:load', () => {
    setCurrentCombat(null)
    // 读档清扫战斗期属性修正：读档会丢弃战斗（战斗状态不入档），但**修正条目是持久化字段**
    // （char.attr_mods 随存档整对象往返），而 combat: 条目没有 expiresAt——它的生命周期**只**由
    // endCombat 清理。于是"战斗中存档 → 读档"会让修正**活过它的来源**：pagehide 自动存档与崩溃
    // 存档在战斗中同样触发（模式门控只挡手动存档/退出标题），mod 脚本还能直调 saveGame →
    // 关掉标签页再进来，角色就带着战斗 buff 逛街，直到下一场战斗才自愈（而"下一场战斗"可能永远不来）。
    // 参战者表读档后已不存在（当前战斗已丢），故只能扫**角色池**整批清 combat: 前缀。
    for (const entity of entitySystem.getAll('character')) {
      removeRuntimeModsByPrefix(entity, 'combat:')
    }
  })
}

// ── 战斗生命周期 ─────────────────────────────────────────────────────────

async function startCombat(enemies: string[], allies: string[], _sourceId: string): Promise<void> {
  let tsActive = false
  try { tsActive = !!apiSystem.callSync('h-time-stop', 'isActive') } catch { /* 插件缺失 */ }
  if (tsActive) {
    narrativeLog.write('时停中无法开始战斗——时间尚未流动', 'system', 'combat-base')
    return
  }
  if (getCurrentCombat()) {
    await endCombat('', 'interrupted')
  }
  const participants = [...allies, ...enemies]

  // 公式明细：新战斗清空（保留上一场便于战后查看的语义由 clearFormulaHistory 显式调用）
  clearFormulaHistory()

  setCurrentCombat({
    participants,
    enemies: [...enemies],
    allies: [...allies],
    combatants: new Map(),
    round: 0,
    order: [],
    orderIndex: 0,
    extraTurns: new Map(),
    extraTurnCarry: new Map(),
    rng: Math.random,
    pendingJobs: [],
    depthBudget: MAX_JOB_DEPTH,
    extraAttacksLeft: 0,
    extraActionsUsed: 0,
    target: enemies[0] ?? null,
    actionOverlay: zeroOverlay(),
    actionOverlayOwner: null,
  })
  const scene = getCurrentCombat()!

  // 构建战斗实体（战斗隔离值 + 效果区初始化）
  for (const id of participants) {
    const c = buildCombatant(id)
    if (!c) {
      errorReporter.report({
        source: 'combat-base', severity: 'error',
        message: `战斗参与者 '${id}' 不是有效角色，战斗中止`,
      })
      setCurrentCombat(null)
      return
    }
    scene.combatants.set(id, c)
  }
  // 常驻编译（被动技能/战斗天赋 → 效果区；wuxia 的 combatant_init 钩子）
  for (const id of participants) {
    await runChainHooks('combatant_init', { combat: scene, combatant: scene.combatants.get(id) })
    recalcStats(scene.combatants.get(id)!)
  }
  await runChainHooks('battle_start', { combat: scene })

  await gameContext.enterMode('combat')
  await eventBus.emit('combat:start', { participants })
  narrativeLog.write('战斗开始！', 'combat', 'combat-base')

  await nextTurn()
}

// ── 挂载（zone 型条目的公共实现）────────────────────────────────────────
// 一个 zone 效果 = 库条目（时机/目标/结算动作/默认参数）+ 技能引用（参数覆盖，已由 resolveEffectRef 合并）。
// 生命周期：技能行 turns > 库条目 duration > zone 默认 5 回合（含本回合）。
// 重复施加按 merge 合并：
//   refresh（缺省）：按本次声明的数值/层数重新施加，只重置时长
//   stack         ：层数累加（受 max_stack 限制），基础数值不变（层数由 growth 放大）
//   strongest     ：本次层数 ≥ 现有层数才升级（数值取大），否则只重置时长——弱的一击不降级

export async function mountInstance(
  combat: CombatScene,
  owner: Combatant,
  entry: ResolvedEffect,
  opts: { sourceId: string; valueOverride?: EffectValue; turnsOverride?: number; origin?: EffectOrigin; originId?: string },
): Promise<ZoneEffect | null> {
  if (getCurrentCombat() !== combat) return null
  const spec = entry.spec
  const value = opts.valueOverride ?? spec.value
  const origin: EffectOrigin = opts.origin ?? 'system'
  const originId = opts.originId
  const turns = opts.turnsOverride ?? (typeof spec.duration === 'object' ? spec.duration.turns : undefined)
  const duration: ZoneEffect['duration'] = turns !== undefined
    ? { turns: Math.max(1, Math.round(turns)) }
    : spec.duration

  const existing = owner.zone.find(z => z.id === entry.id)
  if (existing) {
    if (existing.action === 'shield') {
      existing.pool = (existing.pool ?? 0) + Math.max(0, Math.round(valueAmount(value, owner.maxHp)))
    }
    if (typeof duration === 'object') {
      existing.remainingTurns = duration.turns
      existing.duration = duration
    }
    if (spec.merge === 'stack') {
      existing.stack = Math.min(existing.maxStack, existing.stack + spec.stacks)
    } else if (spec.merge === 'strongest') {
      if (spec.stacks >= existing.stack) {
        existing.stack = spec.stacks
        existing.value = maxValue(existing.value, value)
        existing.name = entry.name
        existing.levelNames = spec.levelNames
      }
    } else {
      existing.stack = spec.stacks
      existing.value = value
      existing.name = entry.name
      existing.levelNames = spec.levelNames
    }
    existing.growth = spec.growth
    existing.category = spec.category
    existing.origin = origin
    existing.originId = originId
    existing.displayName = displayNameOf(existing.name ?? existing.id, existing.levelNames, existing.stack)
    recalcStats(owner)
    if (!entry.apply) reportMount(owner, existing)
    return existing
  }

  const inst = instantiateZone(entry, {
    value,
    duration,
    origin,
    originId,
    sourceId: opts.sourceId,
  })
  if (inst.action === 'shield' && inst.pool === undefined) {
    inst.pool = Math.max(0, Math.round(valueAmount(inst.value, owner.maxHp)))
  }
  owner.zone.push(inst)
  recalcStats(owner)
  reportMount(owner, inst)
  return inst
}

/** 挂载日志（施加器自己写更具体日志时可以设 apply 跳过本条） */
function reportMount(owner: Combatant, inst: ZoneEffect): void {
  const turns = typeof inst.duration === 'object' ? `（${inst.remainingTurns} 回合）` : ''
  narrativeLog.write(`${getCharName(owner.entityId)} 被挂上【${inst.displayName ?? inst.id}】${turns}`, 'combat', 'combat-base')
}

function firstAliveEnemy(): string | null {
  const combat = getCurrentCombat()
  if (!combat) return null
  for (const id of combat.enemies) {
    const c = combat.combatants.get(id)
    if (c && c.hp > 0) return id
  }
  return null
}

