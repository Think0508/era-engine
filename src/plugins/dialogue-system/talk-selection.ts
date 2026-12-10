// 口上选择与展示参数（2026-12-10 从 index.ts 拆出）。
// 职责：候选池加权随机、权重来源（前提权重/静态权重/情境加权）、样式解析、hConfig [talk] 读取。
import { conditionEngine, weightAllToOne, extractPremiseRefs } from '../../core/condition-engine'
import { errorReporter } from '../../core/error-reporter'
import { gameContext } from '../../core/game-context'
import { weightedRandom } from '../../utils/weighted-random'
import type { ReactiveLine } from '../../core/mod-types'
import { getHConfig } from '../h-core/load-config'
import { getStyles } from './styles'

export function resolveLineDisplay(line: ReactiveLine): Record<string, any> | undefined {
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
  if (line.style && styles[line.style]) {
    for (const [k, v] of Object.entries(styles[line.style])) {
      if (DISPLAY_KEYS.has(k) && v !== undefined) resolved[k] = v
    }
  } else if (line.style) {
    // 诊断对齐工具 hint（2026-08-23）：未注册 style 去重 warning，不阻断渲染
    errorReporter.reportDedup(`talk-style|${line.style}`, {
      source: 'dialogue-system',
      severity: 'warning',
      message: `口上引用了未注册样式 style="${line.style}"（默认基座与当前 mod 均无此键），将按默认外观渲染`,
      suggestion: '在 mods/{mod}/definitions/talk/styles.toml 注册该样式，或删除 style 字段',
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

// 注释：纸娃娃地文配置解析（ADR 0017）——防静默越界/类型错误：
//   common_mix_rate      应为 0-100 数值（越界/非数值 → 去重 warning + 钳制回 [0,100]/默认 30，不崩口上）
//   behavior_text_enabled 应为布尔（TOML 写字符串 "false" 属常见脚枪 → warning + 按 true 处理）
// 返回钳制后的值供 triggerScene 使用；配置错误只报一次（reportDedup 按 key 去重）。
export function readTalkBehaviorConfig(): { mixRate: number; behaviorTextEnabled: boolean } {
  const talk = getHConfig()?.talk ?? {}
  let mixRate: unknown = talk.common_mix_rate
  if (mixRate === undefined) mixRate = 30
  if (typeof mixRate !== 'number' || !Number.isFinite(mixRate) || (mixRate as number) < 0 || (mixRate as number) > 100) {
    const clamped = typeof mixRate === 'number' && Number.isFinite(mixRate) ? Math.max(0, Math.min(100, mixRate as number)) : 30
    errorReporter.reportDedup('talk.common_mix_rate', {
        source: 'dialogue-system',
        severity: 'warning',
        message: `hConfig talk.common_mix_rate 非法（${String(mixRate)}）——应为 0-100 数值，已钳制回 ${clamped}`,
        suggestion: '检查 mod h-config 中 [talk] common_mix_rate 配置',
      })
    mixRate = clamped
  }
  let behaviorTextEnabled = true
  const raw: unknown = talk.behavior_text_enabled
  if (raw !== undefined) {
    if (typeof raw === 'boolean') {
      behaviorTextEnabled = raw
    } else {
      errorReporter.reportDedup('talk.behavior_text_enabled', {
          source: 'dialogue-system',
          severity: 'warning',
          message: `hConfig talk.behavior_text_enabled 非法（${String(raw)}）——应为布尔值，已按 true 处理`,
          suggestion: '检查 mod h-config 中 [talk] behavior_text_enabled 配置（TOML 布尔不要加引号）',
        })
    }
  }
  return { mixRate: mixRate as number, behaviorTextEnabled }
}

// 注释：从匹配的候选池中按权重区间随机选一条（erArk choice_talk_from_talk_data + get_rand_value_for_value_region）
// 权重 = 前提权重（high_N 累加 + 满足前提数，weightAllToOne）× multiplier（角色专属×10）
// 静态 weight 字段优先（等价 erArk CVP_Weight|0 固定权重，固定后仍乘 multiplier——erArk talk.py:159 同）
// premiseTargetId — 触发口上的目标角色（用于 premise 求值，如 high_1 查谁的状态）
export interface WeightedCandidate {
  line: ReactiveLine
  source: 'scene' | 'character'
  multiplier: number
}

export function pickWeightedLine(pool: WeightedCandidate[], premiseTargetId?: string): { line: ReactiveLine; weight: number } | null {
  if (pool.length === 0) return null
  const gc = gameContext.getContext()
  const selectedId = premiseTargetId ?? gc.player?.id ?? null
  const premiseCtx = { ...gc, selectedCharacterId: selectedId ?? undefined, sourceId: gc.player?.id ?? null }
  // 注释：{id} 占位符 = 当前角色（角色口上惯例，如 character.{id}.好感度）——
  // 不求值替换会变成查找角色 '{id}'（恒不存在 → 条件恒 true，静默失效）
  const substituteId = (cond: string) => cond.replace(/\{id\}/g, selectedId ?? '')

  const candidates: { line: ReactiveLine; weight: number }[] = []
  // 注释：T6 特殊情境加权（erArk handle_special_talk_weight，talk.py:168-223）——
  // 候选前提集与某情境 premises 有交集 → weight ×multiplier（每类最多一次，多类累计）
  const situations = getHConfig()?.talk?.situations as { premises?: string[]; multiplier?: number }[] | undefined
  const applySituation = (premiseList: string[], weight: number): number => {
    if (!situations || premiseList.length === 0) return weight
    const has = new Set(premiseList.map(p => p.toLowerCase()))
    let w = weight
    for (const s of situations) {
      const mult = s.multiplier ?? 5
      const hit = (s.premises ?? []).some(p => has.has(p.toLowerCase()))
      if (hit) w *= mult
    }
    return w
  }
  for (const c of pool) {
    const line = c.line
    if (line.condition) {
      const cond = substituteId(line.condition)
      // 注释：条件 = 完整表达式（premise(X) 命名引用内联）；未知前提（校验层拦截漏网）
      // 或语法错误 → 跳过该候选，不崩口上（去重上报——2026-08-13 审计：原静默淘汰口上行，
      // 表达式错误时行永远不出且无痕迹）；求值上下文 = premiseCtx（selected 指向口上目标）
      try {
        if (!conditionEngine.evaluate(cond, premiseCtx)) continue
      } catch (err) {
        errorReporter.reportDedup(cond, {
            source: 'dialogue-system',
            severity: 'warning',
            message: `口上条件求值失败（该行被跳过）：${err instanceof Error ? err.message : String(err)}`,
            suggestion: '检查口上 condition 表达式（字段路径/前提拼写）',
          })

        continue
      }
      // 注释：前提权重（premise(X) 引用提取 → weightAllToOne；无条件/无前提引用 → 静态权重）
      const premiseList = extractPremiseRefs(cond)
      const w = premiseList.length > 0 ? weightAllToOne(premiseList, premiseCtx) : Math.max(1, line.weight ?? 1)
      const base = Math.max(1, line.weight ?? w) * c.multiplier
      candidates.push({ line, weight: applySituation(premiseList, base) })
    } else {
      candidates.push({ line, weight: Math.max(1, line.weight ?? 1) * c.multiplier })
    }
  }
  if (candidates.length === 0) return null
  // 权重区间随机（等价 erArk random.choices）
  const picked = weightedRandom(candidates.map(c => ({ item: c, weight: c.weight })))
  return { line: picked.line, weight: picked.weight }
}
