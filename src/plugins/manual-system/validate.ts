// 秘籍定义校验（owner: manual-system）。
// 2026-12-10 从 core/mod-validate.ts 与 index.ts 迁出：定义 schema 归本插件，校验随 owner。
import { conditionRegistry } from '../../core/condition-registry'
import { errorReporter } from '../../core/error-reporter'
import type { LoadedMod } from '../../core/mod-types'
import { getItems } from '../inventory-system/load'
import { getAbilities, getTalents } from '../ability-progression/load'
import { getManualTiers, getManuals } from './load'

// 注释：秘籍定义校验（2026-09-23 秘籍-技能系统）——manual-system 消费的那份数据。
// 逐条判 error 的理由：这些字段写错的结局都是**静默错值**（练不了层、成长发到不存在的属性、
// 层奖励永远拿不到），且没有任何运行时信号。
//   ① 品级不存在 → 经验公式算不出（成本 0 = 白练）
//   ② kind=skill 缺 category / category 无映射 → 每层系数成长发不出去
//   ③ layer 越界/非正 → 该层奖励永不触发（或写出超上限的层）
//   ④ 目标属性未定义 → applyAttrDelta 写进不存在的键（默认值 0 的命名空间里凭空多一个键）
//   ⑤ 引用的 ability/talent 不存在 → 授予静默跳过
//   ⑥ requires / layer_requires.condition 字段路径未注册 → 条件恒假（永远练不了）
//   ⑦ 物品 manual_access.manual 不存在 / cap 非法
export function validateManualDefs(mod: LoadedMod): void {
  const tiers = getManualTiers().tiers ?? {}
  const categoryAttrs = getManualTiers().category_attrs ?? {}
  // 系别 → 系数属性的映射目标也必须是已定义属性：写错了就是"每层成长静默写进一个无人读的键"
  for (const [category, attr] of Object.entries(categoryAttrs)) {
    if (typeof attr !== 'string' || !mod.attributes?.[attr]) {
      errorReporter.report({
        source: 'manual-system', severity: 'error',
        message: `manual-tiers.toml 的 category_attrs['${category}'] 指向未定义属性 '${String(attr)}'`,
        suggestion: '该秘籍品级表把系别映射到系数属性，映射目标必须先在此 mod 的 attributes.toml（或某插件默认层）定义',
      })
    }
  }
  const checkAttr = (owner: string, attr: unknown, where: string): void => {
    if (typeof attr !== 'string' || !attr) {
      errorReporter.report({
        source: 'manual-system', severity: 'error',
        message: `${owner} 的 ${where} 缺少 attr（目标属性名）`,
      })
      return
    }
    if (!mod.attributes?.[attr]) {
      errorReporter.report({
        source: 'manual-system', severity: 'error',
        message: `${owner} 的 ${where} 引用了未定义属性 '${attr}'`,
        suggestion: '该属性需先在 attributes.toml 定义（未定义 = 成长静默写进一个无人读的键）',
      })
    }
  }

  for (const [manualId, def] of Object.entries(getManuals())) {
    const owner = `秘籍 '${manualId}'`
    const maxLayer = typeof def?.max_layer === 'number' ? def.max_layer : 10
    if (!tiers[def?.tier]) {
      errorReporter.report({
        source: 'manual-system', severity: 'error',
        message: `${owner} 的品级 '${String(def?.tier)}' 在 manual-tiers.toml 中不存在`,
        suggestion: `可用品级：${Object.keys(tiers).join(' / ') || '（该 mod 尚未定义任何品级）'}`,
      })
    }
    const kind = def?.kind ?? 'skill'
    if (kind === 'skill') {
      if (!def?.category) {
        errorReporter.report({
          source: 'manual-system', severity: 'error',
          message: `${owner} 是技能秘籍（kind 缺省/"skill"）但没有 category（武功类别）——每层系数成长无法决定落到哪个属性`,
          suggestion: `补 category = "拳法" 之类，或显式写 kind = "internal"/"passive"（那两类不做自动系数成长）`,
        })
      } else if (!categoryAttrs[def.category]) {
        errorReporter.report({
          source: 'manual-system', severity: 'error',
          message: `${owner} 的 category '${def.category}' 在 manual-tiers.toml 的 [manual-tiers.category_attrs] 中没有映射`,
          suggestion: `补映射（如 ${def.category} = "拳法系数"），或改用 kind = "internal"/"passive"`,
        })
      }
    }
    for (const g of def?.layer_growth ?? []) {
      checkAttr(owner, (g as any)?.attr, 'layer_growth')
      const rg = (g as any)?.range
      if (rg !== undefined) {
        if (!Array.isArray(rg) || rg.length !== 2 || rg.some((v: unknown) => typeof v !== 'number' || !Number.isFinite(v))) {
          errorReporter.report({
            source: 'manual-system', severity: 'error',
            message: `${owner} 的 layer_growth['${String((g as any)?.attr)}'] 的 range 必须是 [下界, 上界] 两个有限数字`,
          })
        }
      }
    }
    for (const r of def?.layer_rewards ?? []) {
      const layer = (r as any)?.layer
      if (typeof layer !== 'number' || !Number.isInteger(layer) || layer < 1 || layer > maxLayer) {
        errorReporter.report({
          source: 'manual-system', severity: 'error',
          message: `${owner} 的 layer_rewards 层号非法（收到 ${String(layer)}）——必须在 1..${maxLayer}（max_layer）之间`,
          suggestion: '层号越界的奖励永远不会发放',
        })
      }
      const rAbility = (r as any)?.ability
      if (rAbility !== undefined && !getAbilities()[rAbility]) {
        errorReporter.report({
          source: 'manual-system', severity: 'error',
          message: `${owner} 第 ${String(layer)} 层的奖励引用了不存在的能力 '${String(rAbility)}'`,
          suggestion: `检查 abilities.toml（可用：${Object.keys(getAbilities()).slice(0, 8).join('、')}）`,
        })
      }
      const rTalent = (r as any)?.talent
      if (rTalent !== undefined && !getTalents()[rTalent]) {
        errorReporter.report({
          source: 'manual-system', severity: 'error',
          message: `${owner} 第 ${String(layer)} 层的奖励引用了不存在的天赋 '${String(rTalent)}'`,
        })
      }
      for (const a of ((r as any)?.attributes ?? []) as any[]) {
        checkAttr(owner, a?.attr, `第 ${String(layer)} 层的 attributes`)
        if (typeof a?.flat !== 'number' || !Number.isFinite(a.flat)) {
          errorReporter.report({
            source: 'manual-system', severity: 'error',
            message: `${owner} 第 ${String(layer)} 层的属性奖励 '${String(a?.attr)}' 的 flat 不是有限数字`,
          })
        }
      }
    }
    for (const lr of def?.layer_requires ?? []) {
      const layer = (lr as any)?.layer
      if (typeof layer !== 'number' || !Number.isInteger(layer) || layer < 1 || layer > maxLayer) {
        errorReporter.report({
          source: 'manual-system', severity: 'error',
          message: `${owner} 的 layer_requires 层号非法（收到 ${String(layer)}）——必须在 1..${maxLayer} 之间`,
        })
      }
      const cond = (lr as any)?.condition
      if (typeof cond !== 'string' || !cond.trim()) {
        errorReporter.report({
          source: 'manual-system', severity: 'error',
          message: `${owner} 第 ${String(layer)} 层的 layer_requires 缺少 condition`,
        })
      } else {
        const { ok, unknown } = conditionRegistry.validateExpression(cond)
        if (!ok) {
          errorReporter.report({
            source: 'manual-system', severity: 'error',
            message: `${owner} 第 ${String(layer)} 层的修炼门槛引用了未注册字段/前提：${unknown.join(', ')}（条件：${cond}）`,
            suggestion: '门槛条件恒假 = 这一层永远练不上去；selected. 指修炼者本人',
          })
        }
      }
    }
    if (def?.requires !== undefined) {
      const cond = def.requires
      if (typeof cond !== 'string' || !cond.trim()) {
        errorReporter.report({
          source: 'manual-system', severity: 'error',
          message: `${owner} 的 requires 必须是非空 condition 表达式`,
        })
      } else {
        const { ok, unknown } = conditionRegistry.validateExpression(cond)
        if (!ok) {
          errorReporter.report({
            source: 'manual-system', severity: 'error',
            message: `${owner} 的 requires 引用了未注册字段/前提：${unknown.join(', ')}（条件：${cond}）`,
            suggestion: '门槛条件恒假 = 这本秘籍永远练不了；selected. 指修炼者本人',
          })
        }
      }
    }
  }
}

/** 卷册物品（manual_access）的引用与 cap 校验：跨 item × manual 两个定义类型。 */
export function validateManualAccess(): void {
  const manuals = getManuals()
  for (const [itemId, def] of Object.entries(getItems())) {
    const access = (def as any)?.manual_access
    if (!access) continue
    if (!manuals[access.manual]) {
      errorReporter.report({
        source: 'manual-system', severity: 'error',
        message: `物品 '${itemId}' 的 manual_access.manual '${String(access.manual)}' 不存在`,
        suggestion: `检查 manuals.toml（可用：${Object.keys(manuals).slice(0, 8).join('、')}）`,
      })
      continue
    }
    if (access.cap !== undefined) {
      const cap = access.cap
      const manualDef = manuals[access.manual]
      const maxLayer = typeof manualDef.max_layer === 'number' ? manualDef.max_layer : 10
      if (typeof cap !== 'number' || !Number.isInteger(cap) || cap < 1) {
        errorReporter.report({
          source: 'manual-system', severity: 'error',
          message: `物品 '${itemId}' 的 manual_access.cap 必须是 ≥1 的整数（收到 ${String(cap)}）`,
        })
      } else if (cap > maxLayer) {
        errorReporter.report({
          source: 'manual-system', severity: 'error',
          message: `物品 '${itemId}' 的 manual_access.cap=${cap} 超过秘籍 '${access.manual}' 的 max_layer=${maxLayer}`,
          suggestion: '残本的 cap 必须 ≤ 秘籍知识上限（否则该值会被 min 静默吃掉，看起来"没生效"）',
        })
      }
    }
  }
}
