// 口上/对话数据加载期校验（owner: dialogue-system）。
// 运行时遇到坏数据是"跳过该行 + 去重 warning"——对作者来说太晚、也看不到是哪一行。
// 本校验在 game:plugins_loaded（全部 premise/condition_fields/effect type 注册完）后跑一次，
// 把同一批问题提前报出来：条件不可求值、前提未注册、样式不存在、effect 类型未注册、展示字段非法。
import { conditionRegistry } from '../../core/condition-registry'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { errorReporter } from '../../core/error-reporter'
import { modLoader } from '../../core/mod-loader'
import type { ReactiveLine } from '../../core/mod-types'
import { getDialogueLineDefinitions } from './dialogue-load'
import { getConversations } from './conversation-load'
import { getStyles } from '../narrative-system/styles'

export interface DialogueLintStats {
  errors: number
  warnings: number
}

const TRIGGERS = new Set(['auto', 'click'])
const DISPLAYS = new Set(['instant', 'typewriter'])
const COLOR_RE = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

function lineSource(modName: string, group: 'scene' | 'character', charId?: string): string {
  if (group === 'scene') return `mods/${modName}/definitions/scene-dialogue.toml`
  if (charId) return `mods/${modName}/characters/named/${charId}/dialogue.toml`
  return `mods/${modName}/definitions/character-dialogue.toml`
}

/** 校验一条口上/对话行；返回 [errors, warnings] 增量。 */
function lintLine(
  line: ReactiveLine,
  where: string,
  styles: Record<string, unknown>,
): [number, number] {
  let errors = 0
  let warnings = 0
  const key = (field: string) => `dialogue-lint|${where}|${field}`

  if (typeof line.text !== 'string' || line.text.length === 0) {
    errorReporter.reportDedup(key('text'), {
      source: 'dialogue-system', severity: 'error', file: where,
      message: '口上行缺少 text（空行永远不会显示）',
      suggestion: '补 text，或删除该行',
    })
    errors++
  }
  if (!line.scene) {
    errorReporter.reportDedup(key('scene'), {
      source: 'dialogue-system', severity: 'error', file: where,
      message: '口上行缺少 scene（没有触发场景，该行永远不会命中）',
      suggestion: '补 scene = "greet" 之类的场景名',
    })
    errors++
  }
  if (line.condition) {
    const { ok, unknown } = conditionRegistry.validateExpression(line.condition)
    if (!ok) {
      const premises = unknown.filter(u => u.startsWith('premise:')).map(u => u.slice('premise:'.length))
      const fields = unknown.filter(u => !u.startsWith('premise:'))
      if (fields.length > 0) {
        errorReporter.reportDedup(key('condition'), {
          source: 'dialogue-system', severity: 'error', file: where,
          message: `口上条件字段未注册：${line.condition} → ${fields.join(', ')}`,
          suggestion: '检查字段路径拼写；可用字段见 docs/attributes-system.md 与 docs/premises.md',
        })
        errors++
      }
      for (const premise of premises) {
        errorReporter.reportDedup(key(`premise:${premise}`), {
          source: 'dialogue-system', severity: 'error', file: where,
          message: `口上条件引用了未注册前提 '${premise}'：${line.condition}`,
          suggestion: '检查前提拼写，或确认提供该前提的插件已启用',
        })
        errors++
      }
    }
  }
  if (line.style && !styles[line.style]) {
    errorReporter.reportDedup(key(`style:${line.style}`), {
      source: 'dialogue-system', severity: 'warning', file: where,
      message: `口上引用了未注册样式 style="${line.style}"（将按默认外观渲染）`,
      suggestion: '在 definitions/narrative/styles.toml 注册该样式，或删除 style 字段',
    })
    warnings++
  }
  if (line.trigger !== undefined && !TRIGGERS.has(line.trigger)) {
    errorReporter.reportDedup(key('trigger'), {
      source: 'dialogue-system', severity: 'warning', file: where,
      message: `口上 trigger 非法：${String(line.trigger)}（只支持 auto / click）`,
      suggestion: '改为 auto 或 click',
    })
    warnings++
  }
  if (line.display !== undefined && !DISPLAYS.has(line.display)) {
    errorReporter.reportDedup(key('display'), {
      source: 'dialogue-system', severity: 'warning', file: where,
      message: `口上 display 非法：${String(line.display)}（只支持 instant / typewriter）`,
      suggestion: '改为 instant 或 typewriter',
    })
    warnings++
  }
  for (const field of ['speed', 'pause'] as const) {
    const v = line[field]
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < 0)) {
      errorReporter.reportDedup(key(field), {
        source: 'dialogue-system', severity: 'warning', file: where,
        message: `口上 ${field} 应为非负数字，收到 ${String(v)}`,
        suggestion: '改为非负数值（毫秒）',
      })
      warnings++
    }
  }
  if (line.color !== undefined && !COLOR_RE.test(line.color)) {
    errorReporter.reportDedup(key('color'), {
      source: 'dialogue-system', severity: 'warning', file: where,
      message: `口上 color 非法：${String(line.color)}（应为 #RRGGBB 或 #AARRGGBB）`,
      suggestion: '改为合法 hex 色值',
    })
    warnings++
  }
  for (const effect of line.effects ?? []) {
    const type = (effect as { type?: string })?.type
    if (type && !effectTypeRegistry.has(type)) {
      errorReporter.reportDedup(key(`effect:${type}`), {
        source: 'dialogue-system', severity: 'warning', file: where,
        message: `口上 effect 类型未注册：'${type}'（执行时会被跳过）`,
        suggestion: '检查 effect type 拼写，或确认提供该效果的插件已启用',
      })
      warnings++
    }
  }
  return [errors, warnings]
}

/**
 * 全量校验当前 mod 的口上/对话数据。返回错误/警告计数（测试可直接断言）。
 * 必须在 game:plugins_loaded 之后调用（premise / condition field / effect type 全部就绪）。
 */
export function validateDialogueData(): DialogueLintStats {
  const modName = modLoader.getMod()?.id ?? 'unknown'
  const styles = getStyles() as Record<string, unknown>
  const data = getDialogueLineDefinitions()
  let errors = 0
  let warnings = 0

  const lintAll = (lines: ReactiveLine[], where: string): void => {
    lines.forEach((line, i) => {
      const [e, w] = lintLine(line, `${where} 第 ${i + 1} 行`, styles)
      errors += e
      warnings += w
    })
  }

  lintAll(data.sceneLines, lineSource(modName, 'scene'))
  lintAll(data.characterLines, lineSource(modName, 'character'))
  for (const [charId, lines] of data.characterSpecific) {
    lintAll(lines, lineSource(modName, 'character', charId))
  }

  // 对话树：condition / 选项条件 / effects
  const conversations = getConversations()
  const lintConversation = (label: string, condition?: string): void => {
    if (!condition) return
    const { ok, unknown } = conditionRegistry.validateExpression(condition)
    if (ok) return
    errorReporter.reportDedup(`dialogue-lint|${label}|condition`, {
      source: 'dialogue-system', severity: 'error', file: label,
      message: `对话条件字段未注册：${condition} → ${unknown.join(', ')}`,
      suggestion: '检查字段路径拼写；可用字段见 docs/attributes-system.md 与 docs/premises.md',
    })
    errors++
  }
  for (const [name, conv] of conversations.global) {
    lintConversation(`conversations/${name}.toml`, conv.condition)
    conv.nodes.forEach((node, i) => {
      node.choices?.forEach((choice, j) => lintConversation(`conversations/${name}.toml node#${i} choice#${j}`, choice.condition))
    })
  }
  for (const [charId, byName] of conversations.character) {
    for (const [name, conv] of byName) {
      lintConversation(`character:${charId}/${name}`, conv.condition)
    }
  }
  for (const [kind, map] of [['quest', conversations.quest], ['event', conversations.event]] as const) {
    for (const [name, conv] of map) {
      lintConversation(`${kind}:${name}`, conv.condition)
    }
  }
  for (const [sceneId, byId] of conversations.scene) {
    for (const [id, conv] of byId) {
      lintConversation(`scene:${sceneId}/${id}`, conv.condition)
    }
  }

  return { errors, warnings }
}
