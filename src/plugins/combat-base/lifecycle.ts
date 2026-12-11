// 战斗生命周期收尾：胜负判定与结束回写。
// 只依赖 combat-state / 战斗单位回写 / core 事件，不依赖回合循环或行动管线。
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { gameContext } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { removeRuntimeModsByPrefix } from '../../core/attribute-eval'
import { writeBackCombatant } from './combatant'
import { getCurrentCombat, setCurrentCombat } from './combat-state'

export async function checkBattleEnd(): Promise<boolean> {
  const currentCombat = getCurrentCombat()
  if (!currentCombat) return false
  const combat = currentCombat
  const enemyAlive = combat.enemies.some(id => {
    const c = combat.combatants.get(id)
    return c && c.hp > 0 && !c.dead
  })
  const allyAlive = combat.allies.some(id => {
    const c = combat.combatants.get(id)
    return c && c.hp > 0 && !c.dead
  })

  if (!allyAlive && !enemyAlive) {
    await endCombat('enemies', 'lose') // 同归于尽 → 判败
    return true
  }
  if (!enemyAlive) {
    await endCombat('allies', 'win')
    return true
  }
  if (!allyAlive) {
    await endCombat('enemies', 'lose')
    return true
  }
  return false
}

// 结束战斗：效果区全清不回写（本场限定）；hp/mp/permanent 吸收回写实体
export async function endCombat(winner: string, outcome: string): Promise<void> {
  const currentCombat = getCurrentCombat()
  if (!currentCombat) return
  const combat = currentCombat
  const participants = combat.participants
  setCurrentCombat(null)

  for (const c of combat.combatants.values()) {
    await writeBackCombatant(c)
    // 临时属性修正整批撤销（本场限定）：放在回写**之后**、且刻意不放进 writeBackCombatant——
    // 那个函数的职责是 hp/mp 与 permanent 吸收的**基础值域**读-改-写，与"清临时修正"是两件事；
    // 混在一起以后容易再引入基础值污染。按前缀清（而非逐条）确保效果区已不可考时也能清干净。
    const entity = entitySystem.get('character', c.entityId)
    if (entity) removeRuntimeModsByPrefix(entity, 'combat:')
  }

  await gameContext.exitMode()
  // 注释：payload 增 `enemies`（2026-09-23 秘籍-经验经济）——胜负经验的结算需要"打败了谁"
  // （数值取各敌方的血量上限）。participants 保持原样；enemies = 本场敌方实体 ID（含已阵亡者）。
  await eventBus.emit('combat:end', { winner, outcome, participants, enemies: combat.enemies.slice() })
  narrativeLog.write(`战斗结束（${outcome}）`, 'combat', 'combat-base')
}
