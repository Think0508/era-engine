// 状态效果定义 schema（owner: status-system）。
// 2026-12-10 从 src/core/mod-types.ts 迁出。
import type { AttributeModSource } from '../../core/attribute-eval'

// 注释：状态效果定义
export interface StatusEffectDef {
  id: string
  name: string
  description: string
  category: string      // debuff/buff/neutral
  duration: number      // 分钟，-1=永久
  tick_interval: number // 分钟，0=不 tick
  stackable: boolean
  max_stack: number
  tick_effects?: any[]
  on_apply_effects?: any[]
  on_remove_effects?: any[]
  // 注释：计划三（运行时属性修正 + 层数三层模型）——三个字段全部可选，既有 mod 数据零影响。
  /** 生效期间对该角色属性的临时修正（属性有效值层运行时来源） */
  attribute_mods?: AttributeModSource[]
  /** 对其他状态层数的修正（如护体：破绽 −1） */
  stack_mods?: { status: string; value: number }[]
  /** 层数随时间衰减：每 every 分钟 −amount 层 */
  stack_decay?: { every: number; amount: number }
}

// 注释：状态「层数」判据（**全项目唯一一份**，2026-09-22 终审 Fix 2）——
//   此前 status-system 的叠加分支（`stackable && base_stack < max_stack`）与强度判定
//   （`stackable || max_stack > 1 || stack_decay`）各写一份判据，两处可以互相矛盾。
//   现在拆成两个**意图明确**的谓词，由 status-system 与加载期校验共用：
/** 「可叠层」：再施加一次会 +1 层（上限 max_stack）。`stackable = true` 与 `max_stack > 1`
 *  必须**同时**成立——只写 `stackable = true` 而 `max_stack <= 1` 是自相矛盾的声明，
 *  加载期报 error（不在这里悄悄放行成"其实不可叠"）。 */
export function isStackable(def: { stackable?: boolean; max_stack?: number } | undefined | null): boolean {
  return !!def && def.stackable === true && typeof def.max_stack === 'number' && def.max_stack > 1
}

/** 「有层数概念」：强度判定取**有效层数**（层数就是"这条状态多强"）而非条目自身数值。
 *  可叠 **或** 会随时间衰减都算——与 isStackable 分开是刻意的：可叠决定"再施加会不会 +1 层"，
 *  衰减只决定"层数会不会随时间变"，两者不是同一件事。 */
export function hasStackLevelConcept(
  def: { stackable?: boolean; max_stack?: number; stack_decay?: unknown } | undefined | null,
): boolean {
  return isStackable(def) || def?.stack_decay !== undefined
}
