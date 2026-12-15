// 战斗条件求值（combat-base 内置词表）。
//
// 条件字符串来自库条目 / 技能引用的 `condition` 字段。基础字面量之外，
// 参数化词表统一为 `<scope>_<谓词>[:<参数>][<比较符><数字>]`：
//
//   scope = self | target          （target = 当前效果的作用对象；缺省回退到 owner）
//
//   <scope>_has_debuff                    身上有任意 DEBUFF（旧字面量，保留）
//   <scope>_has_buff                      身上有任意 BUFF（旧字面量，保留）
//   <scope>_has_effect:<效果id>            效果区里存在该 id（含被动/天赋常驻）
//   <scope>_effect_stack:<效果id>>=N       该效果的层数比较（>= <= > < == !=）
//   <scope>_hp_below:<0..1>                当前气血 / 上限 低于比例
//   <scope>_hp_above:<0..1>                同上，高于
//   <scope>_mp_below:<0..1>                当前内力 / 上限 低于比例
//   <scope>_mp_above:<0..1>                同上，高于
//   <scope>_attr:<属性名>>=N               读属性有效值并比较（属性名是不透明字符串，由 mod 定义）
//
// 例：condition = "self_hp_below:0.3"
//     condition = "target_effect_stack:破绽>=3"
//     condition = "self_attr:武器基础>=1"
//
// 语义边界：本模块只认识“战斗单位 / 效果区 / 属性有效值”这些通用概念，
// 不认识任何具体属性名或效果名（它们全部来自数据）。

import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { getEntityAttr } from '../../core/entity-utils'
import type { Combatant } from './types'

interface ConditionCtx {
  combat: { combatants: Map<string, Combatant>; job?: { target: string } | null; defender?: Combatant }
  job?: { target: string } | null
  defender?: Combatant
}

const KNOWN_PREDICATES = [
  'has_debuff', 'has_buff', 'has_effect', 'effect_stack',
  'hp_below', 'hp_above', 'mp_below', 'mp_above', 'attr',
]

/** 解析 `>=3` / `<0.5` 这类比较后缀；无比较符时返回 null。 */
function splitComparison(rest: string): { key: string; op: string; num: number } | null {
  const m = rest.match(/^(.*?)(>=|<=|==|!=|>|<)(-?\d+(?:\.\d+)?)$/)
  if (!m) return null
  return { key: m[1], op: m[2], num: Number(m[3]) }
}

function compare(a: number, op: string, b: number): boolean {
  switch (op) {
    case '>=': return a >= b
    case '<=': return a <= b
    case '>': return a > b
    case '<': return a < b
    case '==': return a === b
    case '!=': return a !== b
    default: return false
  }
}

function ratio(cur: number, max: number): number {
  return max > 0 ? cur / max : 0
}

function attrValue(entityId: string, attr: string): number {
  const entity = entitySystem.get('character', entityId)
  if (!entity) return 0
  const v = getEntityAttr(entity as any, attr)
  return typeof v === 'number' ? v : 0
}

/**
 * 求值一条战斗条件。
 * 未识别的条件：上报一次 warning 并按“通过”处理（与历史行为一致，不静默吞掉）。
 * @param explicitTarget 本次效果解析出的目标（多目标时每个目标各判一次）
 */
export function evalBattleCondition(
  condition: string,
  ctx: ConditionCtx,
  owner: Combatant,
  explicitTarget?: Combatant,
): boolean {
  const target = explicitTarget
    ?? (ctx.job ? ctx.combat.combatants.get(ctx.job.target) : undefined)
    ?? ctx.defender
    ?? owner
  const scopeOf = (scope: string): Combatant | undefined => {
    if (scope === 'self') return owner
    if (scope === 'target') return target
    return undefined
  }

  const cond = condition.trim()
  // 旧字面量（scope 前缀 + 固定谓词）
  for (const scope of ['self', 'target'] as const) {
    const who = scopeOf(scope)
    if (!who) continue
    if (cond === `${scope}_has_debuff`) return who.zone.some(z => z.category === 'debuff')
    if (cond === `${scope}_has_buff`) return who.zone.some(z => z.category === 'buff')
  }

  // 参数化词表：<scope>_<谓词>[:参数][比较符数字]
  const m = cond.match(/^(self|target)_([a-z_]+)(?::(.*))?$/)
  if (m) {
    const who = scopeOf(m[1])
    const predicate = m[2]
    const rest = m[3] ?? ''
    if (who && KNOWN_PREDICATES.includes(predicate)) {
      switch (predicate) {
        case 'has_effect':
          return rest.length > 0 && who.zone.some(z => z.id === rest)
        case 'effect_stack': {
          const cmp = splitComparison(rest)
          if (!cmp) return false
          const stack = who.zone
            .filter(z => z.id === cmp.key)
            .reduce((sum, z) => sum + z.stack, 0)
          return compare(stack, cmp.op, cmp.num)
        }
        case 'hp_below':
          return ratio(who.hp, who.maxHp) < Number(rest)
        case 'hp_above':
          return ratio(who.hp, who.maxHp) > Number(rest)
        case 'mp_below':
          return ratio(who.mp, who.maxMp) < Number(rest)
        case 'mp_above':
          return ratio(who.mp, who.maxMp) > Number(rest)
        case 'attr': {
          const cmp = splitComparison(rest)
          if (!cmp) return false
          return compare(attrValue(who.entityId, cmp.key), cmp.op, cmp.num)
        }
      }
    }
  }

  errorReporter.reportDedup(`battle-cond:${condition}`, {
    source: 'combat-base', severity: 'warning',
    message: `未识别的战斗条件 '${condition}'，按通过处理`,
    suggestion: `支持：<scope>_has_debuff / _has_buff / _has_effect:<id> / _effect_stack:<id>>=N / _hp_below:0.3 / _mp_below:0.3 / _attr:<属性名>>=N（scope = self|target）`,
  })
  return true
}
