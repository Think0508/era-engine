// h_state 生命周期与字段写入的唯一实现。
// h-core 是 owner；其他插件直接 import 这些类型化函数（而不是运行时字符串 API），
// 既保留所有权，也保留 TypeScript 的字段检查。
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { createHState, type H_STATE } from './types'

/** 只读；缺失返回 null（不创建） */
export function getHState(charId: string): H_STATE | null {
  const ch = entitySystem.get('character', charId) as any
  return ch?.h_state ?? null
}

/** 缺失时创建（可带初始字段），返回实例 */
export function ensureHState(charId: string, init?: Partial<H_STATE>): H_STATE | null {
  const ch = entitySystem.get('character', charId) as any
  if (!ch) return null
  if (!ch.h_state) ch.h_state = createHState()
  if (init) Object.assign(ch.h_state, init)
  return ch.h_state
}

/** 仅已存在时合并字段，返回是否写入 */
export function patchHState(charId: string, patch: Partial<H_STATE>): boolean {
  const ch = entitySystem.get('character', charId) as any
  if (!ch?.h_state) return false
  Object.assign(ch.h_state, patch)
  return true
}

/** 清除单个角色的 H 状态（完整收尾仍走 endHScene） */
export function clearHState(charId: string): boolean {
  const ch = entitySystem.get('character', charId) as any
  if (!ch?.h_state) return false
  ch.h_state = undefined
  void eventBus.emit('character:changed', { id: charId })
  return true
}
