// 当前战斗的唯一读写点。
// 拆分出的模块（相位执行器/行动管线/回合循环/生命周期）共享同一场战斗，
// 不各自持有副本；判断"战斗是否已被结束/替换"一律比较这里的引用。
import type { CombatScene } from './types'

let currentCombat: CombatScene | null = null

export function getCurrentCombat(): CombatScene | null {
  return currentCombat
}

export function setCurrentCombat(combat: CombatScene | null): void {
  currentCombat = combat
}
