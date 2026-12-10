// 叙事数据加载期校验（owner: narrative-system）。
// 职责：catalog 加载完成后统一 lint——when 表达式字段、文本中的角色/参数引用、
// 样式注册、effect 类型；结果走 errorReporter（error/warning 分级）并返回统计。
import { conditionRegistry } from '../../core/condition-registry'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { errorReporter } from '../../core/error-reporter'
import { getNarrativeCatalog } from './runtime'
import { getStyles } from './styles'

const ROLE_RE = /\{([a-zA-Z_][\w]*)\./g
// 已注册的条件根（resolvePath 内建）——其余事件角色根校验前归一化为 target.（= character.{id}）
const CONTEXT_ROOTS = new Set(['player', 'location', 'time', 'game', 'character', 'params', 'selected', 'target'])

/** 把事件角色根（actor/source/speaker/…）归一化为已注册的 target. 根，再交给条件注册表校验。 */
function normalizeRoleRoots(expr: string, roles: string[]): string {
  let out = expr
  for (const role of new Set([...roles, 'target', 'speaker'])) {
    if (CONTEXT_ROOTS.has(role)) continue
    const escaped = role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    out = out.replace(new RegExp(`\\b${escaped}\\.`, 'g'), 'target.')
  }
  return out
}

export interface NarrativeLintStats { errors: number; warnings: number }

export function validateNarrativeData(): NarrativeLintStats {
  const catalog = getNarrativeCatalog()
  let errors = 0
  let warnings = 0
  if (!catalog) return { errors, warnings }
  const styles = getStyles() as Record<string, unknown>

  for (const [eventId, blocks] of catalog.blocks) {
    const decl = catalog.events.get(eventId)
    const roles = new Set(decl?.roles ?? [])
    const params = new Set(decl?.params ?? [])
    for (const block of blocks) {
      if (block.when) {
        const { ok, unknown } = conditionRegistry.validateExpression(normalizeRoleRoots(block.when, decl?.roles ?? []))
        if (!ok) {
          errorReporter.reportDedup(`narrative-lint|${block.file}|when`, {
            source: 'narrative-system', severity: 'error', file: block.file,
            message: `叙事块 when 无法校验：${block.when} → ${unknown.join(', ')}`,
            suggestion: '检查字段路径拼写，或确认提供该字段的插件已启用',
          })
          errors++
        }
      }
      block.lines.forEach((line, i) => {
        const roots = new Set([...line.text.matchAll(ROLE_RE)].map(m => m[1]))
        for (const root of roots) {
          if (['player', 'location', 'time', 'game', 'character', 'params'].includes(root)) continue
          if (!roles.has(root)) {
            errorReporter.reportDedup(`narrative-lint|${block.file}|role|${root}`, {
              source: 'narrative-system', severity: 'warning', file: block.file,
              message: `第 ${i + 1} 行引用了事件 '${eventId}' 未声明的角色 '${root}'`,
              suggestion: `在 events.toml 的 roles 中加入 "${root}"，或修正文本`,
            })
            warnings++
          }
        }
        for (const match of line.text.matchAll(/\{params\.([\w\u4e00-\u9fa5]+)/g)) {
          if (params.has(match[1])) continue
          errorReporter.reportDedup(`narrative-lint|${block.file}|param|${match[1]}`, {
            source: 'narrative-system', severity: 'warning', file: block.file,
            message: `第 ${i + 1} 行引用了事件 '${eventId}' 未声明的参数 '${match[1]}'`,
            suggestion: `在 events.toml 的 params 中加入 "${match[1]}"，或修正文本`,
          })
          warnings++
        }
        if (line.style && !styles[line.style]) {
          errorReporter.reportDedup(`narrative-lint|${block.file}|style|${line.style}`, {
            source: 'narrative-system', severity: 'warning', file: block.file,
            message: `引用了未注册样式 style="${line.style}"`,
            suggestion: '在 narrative/styles.toml 注册，或删除 style 字段',
          })
          warnings++
        }
      })
      for (const effect of block.effects ?? []) {
        if (effect?.type && !effectTypeRegistry.has(effect.type)) {
          errorReporter.reportDedup(`narrative-lint|${block.file}|effect|${effect.type}`, {
            source: 'narrative-system', severity: 'warning', file: block.file,
            message: `effect 类型未注册：'${effect.type}'（执行时会被跳过）`,
            suggestion: '检查 effect type 拼写，或确认提供该效果的插件已启用',
          })
          warnings++
        }
      }
    }
  }
  return { errors, warnings }
}
