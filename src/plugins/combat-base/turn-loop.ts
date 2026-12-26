// 战斗回合循环：每轮重排行动序（先攻期望连动）、回合初/末相位与时长扣减、推进到下一个行动者。
// 单向依赖：combat-state + phase-executor + action-pipeline（NPC 自动行动）+ lifecycle（胜负检查）。
import { narrativeLog } from '../../core/narrative-log'
import {
  callHook, channelBagOf, getCharName, recordFormula, runChainHooks,
} from './runtime'
import { normalizeFormulaResult, zeroChannelBag } from './formula-channels'
import { recalcStats } from './combatant'
import { getCurrentCombat } from './combat-state'
import { checkBattleEnd } from './lifecycle'
import { npcAutoAction } from './action-pipeline'
import { makePhaseCtx, runPhase } from './phase-executor'
import type { CombatScene, Combatant } from './types'

function aliveActors(combat: CombatScene): string[] {
  return combat.participants.filter(id => {
    const c = combat.combatants.get(id)
    return c && !c.dead && c.hp > 0
  })
}

// 轻功碾压连动（2026-12-26 连续化）：
//   期望连动次数 = clamp(log2(先攻 / 对方最快者先攻), 0, 3)（2 倍 = 1、4 倍 = 2、8 倍 = 3）
//   每轮把期望值累进自身的「余数」；整数部分本轮兑现，小数部分留到下一轮（行动条式连续化）。
//   这样 1.99× 与 2.00× 之间不再出现「0 → 1 整次行动」的断崖；封顶后快方每轮最多 1+3 = 4 次行动。
// 调平衡改这里的分段/上限即可（刻意不做数据配置/API——避免新增数据桶）。
const EXTRA_TURN_CAP = 3

/** 轮初计算某角色本轮额外行动次数（累进余数；采样时机 = 轮初，与「缓慢下一轮生效」同源） */
function extraTurnsFor(combat: CombatScene, actorId: string, own: number, bestOpponent: number): number {
  if (!(own > 0)) return 0                        // 自己没先攻（含 NaN/负）→ 谈不上碾压
  if (!(bestOpponent > 0)) {
    combat.extraTurnCarry.delete(actorId)
    return EXTRA_TURN_CAP                         // 对方先攻 ≤ 0 → 比值无穷 = 满档
  }
  const expected = Math.min(EXTRA_TURN_CAP, Math.max(0, Math.log2(own / bestOpponent)))
  if (expected <= 0) {
    combat.extraTurnCarry.delete(actorId)
    return 0
  }
  const carry = (combat.extraTurnCarry.get(actorId) ?? 0) + expected
  const extra = Math.min(EXTRA_TURN_CAP, Math.floor(carry + 1e-9))
  combat.extraTurnCarry.set(actorId, Math.max(0, carry - extra))
  return extra
}

// 每轮重排行动序（initiative 钩子；平速 rng）+ 先攻期望连动（按展开后的行动序连续行动）
// 每个参战者只求值一次（排序比较器内多次调用会重复触发钩子/明细记录，且带状态钩子结果不稳定）
function buildRound(combat: CombatScene): void {
  const alive = aliveActors(combat)
  const initiative = new Map<string, number>()
  for (const id of alive) {
    const c = combat.combatants.get(id)
    const channels = { source: channelBagOf(c), target: zeroChannelBag() }
    const norm = normalizeFormulaResult(callHook('initiative', { sourceId: id, combat, source: c, channels }))
    initiative.set(id, norm.value)
    recordFormula({ hook: 'initiative', sourceId: id, parts: norm.parts, channels, value: norm.value })
  }
  const order = alive.slice().sort((a, b) => {
    const ia = initiative.get(a) ?? 0
    const ib = initiative.get(b) ?? 0
    if (ia === ib) return combat.rng() < 0.5 ? -1 : 1
    return ib - ia
  })
  // 碾压连动：跟**对方存活者中最快的先攻**比（必须碾过对方全员）；档位轮初冻结，轮中先攻变化下一轮生效
  const isFoe = (a: string, b: string): boolean => combat.allies.includes(a) !== combat.allies.includes(b)
  const extras = new Map<string, number>()
  const expanded: string[] = []
  for (const id of order) {
    const foes = alive.filter(o => o !== id && isFoe(id, o))
    const extra = foes.length
      ? extraTurnsFor(combat, id, initiative.get(id) ?? 0, Math.max(...foes.map(o => initiative.get(o) ?? 0)))
      : 0
    extras.set(id, extra)
    for (let i = 0; i <= extra; i++) expanded.push(id)
  }
  combat.round++
  combat.order = expanded
  combat.extraTurns = extras
  combat.orderIndex = 0
  combat.extraActionsUsed = 0
  narrativeLog.write(`—— 第 ${combat.round} 轮 ——`, 'combat', 'combat-base')
  for (const [id, extra] of extras) {
    if (extra > 0) {
      narrativeLog.write(`轻功碾压——${getCharName(id)} 本轮连动 ${extra} 次（共 ${extra + 1} 次行动）`, 'combat', 'combat-base')
    }
  }
}

export async function nextTurn(): Promise<void> {
  const combat = getCurrentCombat()
  if (!combat) return
  if (await checkBattleEnd()) return

  if (combat.orderIndex >= combat.order.length) {
    buildRound(combat)
  }
  // 防御性跳死（复活时序等边界）
  let guard = 0
  while (combat.orderIndex < combat.order.length) {
    const c = combat.combatants.get(combat.order[combat.orderIndex])
    if (c && !c.dead && c.hp > 0) break
    combat.orderIndex++
    if (++guard > combat.participants.length * 3 + 1) break
  }
  if (combat.orderIndex >= combat.order.length) {
    if (await checkBattleEnd()) return
    buildRound(combat)
  }
  const actorId = combat.order[combat.orderIndex]
  const actor = combat.combatants.get(actorId)!
  if (actor.dead || actor.hp <= 0) { await advanceTurn(); return }

  // 回合初相位（毒结算/到期削减在相位后）
  await runPhase(combat, 'turn_start', actor, makePhaseCtx(combat, null, actor, actor))
  tickDurations(actor, 'turn_start')
  if (!getCurrentCombat()) return
  if (await checkBattleEnd()) return
  if (actor.dead || actor.hp <= 0) { await advanceTurn(); return }
  // 涅槃之蛋：本回合只结算 turn_start（孵化/倒计时），然后直接跳过行动
  if (actor.zone.some(z => z.action === 'phoenix_hatch')) { await advanceTurn(); return }

  await runChainHooks('turn_start', { actorId, combat })

  // 玩家或玩家控制的队友 → 回 IDLE 等指令
  if (combat.allies.includes(actorId)) {
    narrativeLog.write(`轮到 ${getCharName(actorId)} 行动。`, 'combat', 'combat-base')
    return
  }
  // NPC 自动行动
  await npcAutoAction(actorId)
  if (!getCurrentCombat()) return
  await advanceTurn()
}

export async function advanceTurn(): Promise<void> {
  const combat = getCurrentCombat()
  if (!combat) return
  const actorId = combat.order[combat.orderIndex]
  const actor = combat.combatants.get(actorId)
  if (actor) {
    await runPhase(combat, 'turn_end', actor, makePhaseCtx(combat, null, actor, actor))
    await runChainHooks('turn_end', { actorId, combat })
    // turn_end 结算的条目在相位之后再扣时长（turns = N 恰好结算 N 次）
    if (getCurrentCombat() === combat) tickDurations(actor, 'turn_end')
  }
  combat.orderIndex++
  await nextTurn()
}

// 回合初/回合末的 duration 扣减（相位结算之后）
// 分桶规则：settle === 'turn_end' 的条目在 turn_end 相位之后扣，其余在 turn_start 相位之后扣
// ——保证 turns = N 对两种结算相位都恰好结算 N 次（与施加时机无关）
function tickDurations(c: Combatant, phase: 'turn_start' | 'turn_end'): void {
  let changed = false
  for (let i = c.zone.length - 1; i >= 0; i--) {
    const inst = c.zone[i]
    if (typeof inst.duration !== 'object') continue
    const bucket = inst.trigger === 'turn_end' ? 'turn_end' : 'turn_start'
    if (bucket !== phase) continue
    inst.remainingTurns--
    if (inst.remainingTurns <= 0) {
      c.zone.splice(i, 1)
      changed = true
    }
  }
  if (changed) recalcStats(c)
}
