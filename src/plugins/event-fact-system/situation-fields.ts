// 注释：把 SituationSnapshot 暴露为只读的 situation.* 字段，供条件作用域与考虑项引用。
// 归属 event-fact-system（情境语义所有者）；evaluation / interaction 只通过此适配器读取。
// EventFact v2：intent 属于具体行动者（situation.self.intent / situation.other.intent），
// 约束按角色归属（situation.self.constraint.* / situation.other.constraint.*），
// 可观察范围/难度在 perception 下（situation.perception.difficulty 等）。

import type { SituationSnapshot } from './situation'

export const SITUATION_CONSTRAINT_KEYS = [
  'couldPrevent',
  'couldLeave',
  'attemptedPrevent',
  'knewCouldPrevent',
  'coerced',
  'concealed',
  'restricted',
] as const

export type SituationFieldRange = { from: number; to: number }

export interface SituationFieldContext {
  subjectId?: string | null
  otherId?: string | null
}

export interface SituationFieldResolution {
  found: boolean
  value?: number | string
}

const CONSTRAINT_KEYS = SITUATION_CONSTRAINT_KEYS as readonly string[]
const DYNAMIC_PREFIXES = ['payload.', 'claim.', 'offer.', 'threat.', 'deception.'] as const

function resolveActorScoped(
  snapshot: SituationSnapshot,
  scope: 'self' | 'other',
  rest: string,
  ctx: SituationFieldContext,
): SituationFieldResolution {
  const charId = scope === 'self' ? ctx.subjectId : ctx.otherId
  if (typeof charId !== 'string' || charId.trim() === '') return { found: false }
  const actor = snapshot.actors.find(item => item.characterId === charId)
  if (rest === 'intent') {
    if (!actor || actor.intent === undefined) return { found: false }
    return { found: true, value: actor.intent }
  }
  if (rest === 'role') {
    if (!actor) return { found: false }
    return { found: true, value: actor.role }
  }
  if (rest.startsWith('constraint.')) {
    const key = rest.slice('constraint.'.length)
    const constraints = snapshot.constraints[charId] ?? {}
    if (key === 'preventionCost') {
      return { found: true, value: constraints.preventionCost ?? 0 }
    }
    if (!CONSTRAINT_KEYS.includes(key)) return { found: false }
    const value = (constraints as Record<string, unknown>)[key]
    return { found: true, value: value === true ? 1 : 0 }
  }
  return { found: false }
}

function readDynamicPath(root: unknown, path: string): SituationFieldResolution {
  if (!path) return { found: false }
  let current: unknown = root
  for (const segment of path.split('.')) {
    if (segment === '') return { found: false }
    if (Array.isArray(current)) {
      current = current.length
      if (segment === 'length') continue
      return { found: false }
    }
    if (typeof current !== 'object' || current === null) return { found: false }
    if (!Object.prototype.hasOwnProperty.call(current, segment)) return { found: false }
    current = (current as Record<string, unknown>)[segment]
  }
  if (typeof current === 'number' && Number.isFinite(current)) return { found: true, value: current }
  if (typeof current === 'boolean') return { found: true, value: current ? 1 : 0 }
  if (typeof current === 'string') return { found: true, value: current }
  return { found: false }
}

/**
 * 解析 situation.* 字段（去掉 `situation.` 前缀后的路径）：
 * - type / kind（字符串）
 * - intensity / taboo（0..100）
 * - perception.difficulty（0..100）、perception.visibility（字符串）
 * - facets.<name>（0/1）
 * - self.intent / other.intent（字符串；缺失 → found=false）
 * - self.role / other.role（字符串）
 * - self.constraint.<key> / other.constraint.<key>（布尔 0/1；preventionCost 0..100）
 * - payload.<path> / claim.<path> / offer.<path> / threat.<path> / deception.<path>（动态标量）
 */
export function resolveSituationField(
  snapshot: SituationSnapshot,
  fieldPath: string,
  context: SituationFieldContext = {},
): SituationFieldResolution {
  if (fieldPath === 'type') return { found: true, value: snapshot.type }
  if (fieldPath === 'kind') return { found: true, value: snapshot.kind }
  if (fieldPath === 'intensity') return { found: true, value: snapshot.intensity }
  if (fieldPath === 'taboo') return { found: true, value: snapshot.taboo }
  if (fieldPath === 'perception.difficulty') {
    return { found: true, value: snapshot.perception.difficulty }
  }
  if (fieldPath === 'perception.visibility') {
    return { found: true, value: snapshot.perception.visibility.type }
  }
  if (fieldPath.startsWith('facets.')) {
    const facet = fieldPath.slice('facets.'.length)
    if (facet === '') return { found: false }
    return { found: true, value: snapshot.facets.includes(facet) ? 1 : 0 }
  }
  if (fieldPath.startsWith('self.')) {
    return resolveActorScoped(snapshot, 'self', fieldPath.slice('self.'.length), context)
  }
  if (fieldPath.startsWith('other.')) {
    return resolveActorScoped(snapshot, 'other', fieldPath.slice('other.'.length), context)
  }
  if (fieldPath.startsWith('payload.')) {
    return readDynamicPath(snapshot.payload, fieldPath.slice('payload.'.length))
  }
  if (fieldPath.startsWith('claim.')) {
    return readDynamicPath(snapshot.claim, fieldPath.slice('claim.'.length))
  }
  if (fieldPath.startsWith('offer.')) {
    return readDynamicPath(snapshot.offer, fieldPath.slice('offer.'.length))
  }
  if (fieldPath.startsWith('threat.')) {
    return readDynamicPath(snapshot.threat, fieldPath.slice('threat.'.length))
  }
  if (fieldPath.startsWith('deception.')) {
    return readDynamicPath(snapshot.deception, fieldPath.slice('deception.'.length))
  }
  return { found: false }
}

/** 字段是否属于受支持的 situation.* 形态（用于加载/跨定义校验） */
export function isKnownSituationField(fieldPath: string): boolean {
  if (
    fieldPath === 'type' ||
    fieldPath === 'kind' ||
    fieldPath === 'intensity' ||
    fieldPath === 'taboo' ||
    fieldPath === 'perception.difficulty' ||
    fieldPath === 'perception.visibility'
  ) {
    return true
  }
  if (fieldPath.startsWith('facets.')) return fieldPath.length > 'facets.'.length
  for (const scope of ['self.', 'other.'] as const) {
    if (!fieldPath.startsWith(scope)) continue
    const rest = fieldPath.slice(scope.length)
    if (rest === 'intent' || rest === 'role') return true
    if (rest === 'constraint.preventionCost') return true
    if (rest.startsWith('constraint.')) {
      return CONSTRAINT_KEYS.includes(rest.slice('constraint.'.length))
    }
    return false
  }
  for (const prefix of DYNAMIC_PREFIXES) {
    if (fieldPath.startsWith(prefix)) return fieldPath.length > prefix.length
  }
  return false
}

/** situation.* 字段的数值归一化区间；非数值/未知/动态字段返回 undefined */
export function getSituationFieldRange(fieldPath: string): SituationFieldRange | undefined {
  if (
    fieldPath === 'intensity' ||
    fieldPath === 'taboo' ||
    fieldPath === 'perception.difficulty'
  ) {
    return { from: 0, to: 100 }
  }
  if (fieldPath.startsWith('facets.') && fieldPath.length > 'facets.'.length) {
    return { from: 0, to: 1 }
  }
  for (const scope of ['self.', 'other.'] as const) {
    if (!fieldPath.startsWith(scope)) continue
    const rest = fieldPath.slice(scope.length)
    if (rest === 'constraint.preventionCost') return { from: 0, to: 100 }
    if (rest.startsWith('constraint.')) {
      const key = rest.slice('constraint.'.length)
      if (CONSTRAINT_KEYS.includes(key)) return { from: 0, to: 1 }
    }
  }
  return undefined
}
