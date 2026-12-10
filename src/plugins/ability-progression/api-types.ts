// abilities API 的纯类型契约（owner: ability-progression）。
// 消费方写法：`import type { AbilityApi } from '.../api-types'` +
// `const abilities = apiSystem.bindSync<AbilityApi>('abilities')`。
// 类型 import 运行时被擦除，不构成跨插件依赖。
import type { AbilityDef } from './types'

/** 外部层数上限提供者：返回该角色该能力的附加层数上限；null = 本提供者不表态。 */
export type LevelCapProvider = (charId: string, abilityId: string, def: AbilityDef) => number | null

/** 外部经验曲线提供者：返回升到下一级所需经验；null = 用 def 自己的曲线。 */
export type XpCurveProvider = (
  charId: string,
  abilityId: string,
  def: AbilityDef,
  currentLevel: number,
) => number | null

/** `apiSystem.bindSync<AbilityApi>('abilities')` 的类型。全部方法当前为同步实现。 */
export interface AbilityApi {
  getDefinitions(): Record<string, AbilityDef>
  getByTag(charId: string, tag: string): { id: string; level: number; xp: number }[]
  hasTag(charId: string, tag: string): boolean
  getLevel(charId: string, abilityId: string): number
  gainXp(charId: string, abilityId: string, xp: number): void
  checkUpgrade(charId: string): void
  settleJuel(charId: string): string[]
  registerLevelCapProvider(fn: LevelCapProvider): void
  registerXpCurveProvider(fn: XpCurveProvider): void
  recheck(charId: string, abilityId?: string): void
  getMaxLevel(charId: string, abilityId: string): number
}
