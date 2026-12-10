// 口上/叙事行展示参数解析（2026-12-11 从 dialogue-system/talk-selection.ts 迁入）。
// 职责：把行的命名样式（[styles] 注册表）+ 行级展示字段解析为渲染层 LogDisplay。
import { errorReporter } from '../../core/error-reporter'
import type { StyledTalkDisplay } from '../../core/talk-display'
import { getStyles } from './styles'

export function resolveLineDisplay(line: StyledTalkDisplay): Record<string, any> | undefined {
  // 审计修复（2026-08-23）：早退条件必须覆盖全部展示字段——原只查 style/display/trigger，
  // 仅写 color/size/font/pause/speed 的行或行为词条修饰会被整体丢弃（预览与游戏不一致）
  const hasAny =
    !!line.style ||
    !!line.display ||
    line.trigger !== undefined ||
    line.speed !== undefined ||
    line.pause !== undefined ||
    !!line.color ||
    !!line.size ||
    !!line.font
  if (!hasAny) return undefined
  const styles = getStyles()
  const resolved: Record<string, any> = {}
  // 注释：先查 [styles] 注册表（白名单过滤——注册表可能含任意键，只摊渲染字段，
  // 与 talk-common pickDisplayFields 同口径；speaker 子表对象也会被滤掉避免污染）
  if (line.style && Object.prototype.hasOwnProperty.call(styles, line.style)) {
    for (const [k, v] of Object.entries(styles[line.style])) {
      if (DISPLAY_KEYS.has(k) && v !== undefined) resolved[k] = v
    }
  } else if (line.style) {
    // 诊断对齐工具 hint（2026-08-23）：未注册 style 去重 warning，不阻断渲染
    errorReporter.reportDedup(`talk-style|${line.style}`, {
      source: 'narrative-system',
      severity: 'warning',
      message: `口上引用了未注册样式 style="${line.style}"（默认基座与当前 mod 均无此键），将按默认外观渲染`,
      suggestion: '在 mods/{mod}/definitions/narrative/styles.toml 注册该样式，或删除 style 字段',
    })
  }
  // 注释：行级字段覆盖 style
  if (line.display) resolved.display = line.display
  if (line.trigger !== undefined) resolved.trigger = line.trigger
  if (line.speed !== undefined) resolved.speed = line.speed
  if (line.pause !== undefined) resolved.pause = line.pause
  if (line.color) resolved.color = line.color
  if (line.size) resolved.size = line.size
  if (line.font) resolved.font = line.font
  return resolved
}

/** 展示字段白名单（styles 注册表摊入 LogDisplay 时过滤用） */
const DISPLAY_KEYS = new Set(['trigger', 'display', 'speed', 'pause', 'color', 'size', 'font'])
