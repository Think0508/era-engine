// 反应式口上演出管线（2026-12-10 从 index.ts 拆出）。
// 职责：场景触发 → 候选池（场景通用/角色专属/角色通用/原生兜底）→ 加权选择 →
// 混合率/行为地文替换 → 插值与输出 → 行 effects；以及 {var} 插值。
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { gameContext } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { modLoader } from '../../core/mod-loader'
import { apiSystem } from '../../core/api'
import type { ReactiveLine } from '../../core/mod-types'
import { getDialogueLineDefinitions } from './dialogue-load'
import { pickWeightedLine, readTalkBehaviorConfig } from './talk-selection'
import { resolveLineDisplay } from '../narrative-system/display'

// 注释：场景角色过滤器（2026-08-10）——按 scene 分组注册，触发某场景的某角色时
// 任一过滤器返回 true 即跳过整段输出（口上 + talk-common 兜底）。
// follow-system 用它实现"跟随者到达不打招呼"（erArk talk.py:56 NOT_FOLLOW 过滤）。
// 通用机制：未来送别/移动场景、其他插件（隐奸隐藏等）均可注册。
const sceneCharFilters = new Map<string, Array<(charId: string) => boolean>>()

/** 注册场景角色过滤器；返回注销函数。 */
/** 测试/重启用：清空场景角色过滤器（插件在下一次启动重新注册）。 */
export function resetTalkSceneFilters(): void {
  sceneCharFilters.clear()
}

export function registerSceneCharFilter(scene: string, filter: (charId: string) => boolean): () => void {
  const list = sceneCharFilters.get(scene) ?? []
  list.push(filter)
  sceneCharFilters.set(scene, list)
  return () => {
    const cur = sceneCharFilters.get(scene)
    if (!cur) return
    const idx = cur.indexOf(filter)
    if (idx >= 0) cur.splice(idx, 1)
  }
}

// 注释：M5（audit-h）——对话效果执行上下文统一构造（node/choice/line 三处共用）。
// 语义：sourceId = 玩家；targetIds = 对话对象角色（character 型对话取 ref.character，
// scene/quest 型对话无固定角色 → 回退当前 UI 选中）；uiStore 供 effect 显式写
// target='selected' 时解析（effect-system resolveTarget 读 ctx.uiStore?.selectedCharacterId）
export function buildDialogueExecCtx(charId: string | null | undefined): { sourceId: string | null; _targetIds: string[]; uiStore: { selectedCharacterId: string | null } } {
  const gc = gameContext.getContext()
  const dialogCharId = charId ?? gc.selectedCharacterId ?? null
  return {
    sourceId: gc.player?.id ?? null,
    _targetIds: dialogCharId ? [dialogCharId] : [],
    uiStore: { selectedCharacterId: dialogCharId },
  }
}

async function executeLineEffects(line: ReactiveLine | null, charId?: string | null): Promise<void> {
  if (!line?.effects?.length) return
  try {
    // 注释：G2-I-1——补口上执行上下文（原空 {}：effect target='selected'/'self'
    // 全部解析失败 → 口上行 effects 文档承诺功能实际失效）
    await apiSystem.call('effect-system', 'execute', line.effects, buildDialogueExecCtx(charId ?? null))
  } catch (err) {
    // 注释：audit-e I2——外层 catch 吞掉的是 API 管线错误（effect-system 未启用等，
    // effect-system 内部不会上报这类错误）→ 去重上报 warning，保留"不阻断口上输出"语义
    const key = `line-effects|${JSON.stringify(line.effects)}`
    errorReporter.reportDedup(key, {
        source: 'dialogue-system',
        severity: 'warning',
        message: `口上效果执行失败（已跳过，不阻断输出）：${err instanceof Error ? err.message : String(err)}`,
        suggestion: '检查 effect-system 插件是否启用、effects 数据类型是否正确',
      })

  }
}

// 注释：triggerScene 内部实现——三层口上匹配 + 纸娃娃兜底
export async function triggerSceneInternal(scene: string, charId?: string): Promise<void> {
  if (!modLoader.getMod()) return

  let hasOutput = false

  // 注释：0. 事件 condition 自动启动——统一委托 quest-system（M3 收敛：原 step-0
  // 在此复制"求值 condition + start"实现（借 checkTriggerConditions API，条件源
  // 还不一致）——quest 侧 checkAutoStart 是唯一实现，本处仅转发；时机语义由
  // quest 侧监听（location:enter/dialogue:end/combat:end）决定
  try {
    await apiSystem.call('quest', 'checkAutoStart')
  } catch {
    // 注释：quest API 未就绪（quest-system 插件未加载）→ 场景级自动触发整体降级跳过，
    // 属有意降级（无 quest 插件 = 无任务系统），不阻断口上输出
  }

  // 注释：场景角色过滤（2026-08-10）——命中任一过滤器 → 跳过该角色的口上输出
  // 放在 quest 自动触发之后、口上选择之前：场景级任务触发不被抑制，角色说话被抑制
  if (charId && sceneCharFilters.get(scene)?.some((f) => f(charId))) return

  // 注释：1+2. 口上选择——同池权重竞争（erArk handle_talk_sub：通用 + 角色专属合并候选池，
  // 专属权重 ×draw_setting[14]（默认10）；pickWeightedLine 按权重区间随机选一）
  // T4 版本化：角色层口上按 character_text_version 过滤（erArk character_text_version，
  // 0=不启用角色口上；行 version 缺省=1）；场景通用恒参与
  // T5 无意识屏蔽：目标无意识（时停/睡眠/催眠）时，非 unconscious 前提的口上淘汰（erArk :224-237）
  // round 14 修复：原 `=== 3` 只匹配深度睡眠——sleep-system 无意识 H 用 1-2 级（浅睡/熟睡）
  // 时角色仍会出无前提口上（口径与 talk-common `>= 1` 不一致）。unconscious_h 值域：
  // 0=清醒，1-3=睡眠/无意识，4-7=催眠（时停）
  const char = charId ? entitySystem.get('character', charId) as any : null
  const charTextVersion = char?.character_text_version ?? 1
  const isUnconscious = (char?.sp_flag?.unconscious_h ?? 0) >= 1
  // 注释：无意识时所有口上（含场景通用）若无 unconscious 前提都淘汰（erArk :224-237）
  const keepConscious = (line: ReactiveLine): boolean => !isUnconscious || /unconscious/i.test(line.condition ?? '')
  const pool: { line: ReactiveLine; source: 'scene' | 'character'; multiplier: number }[] = []
  const dialogueLines = getDialogueLineDefinitions()
  for (const l of dialogueLines.sceneLines) {
    if (l.scene === scene && keepConscious(l)) pool.push({ line: l, source: 'scene', multiplier: 1 })
  }
  const playerId = gameContext.getContext().player?.id
  // 注释：纸娃娃地文配置（ADR 0017，T3 扩展）——hConfig [talk]：
  //   common_mix_rate：混合率（默认 30；0 = 只关混合、留兜底）
  //   behavior_text_enabled：总开关（默认 true；false = 混合 + 空池兜底全关）
  //   非法值由 readTalkBehaviorConfig 钳制/告警（防静默越界）
  const { mixRate, behaviorTextEnabled } = readTalkBehaviorConfig()
  if (charId) {
    const keepVersion = (line: ReactiveLine): boolean => (line.version ?? 1) === charTextVersion
    const specificLines = dialogueLines.characterSpecific.get(charId) ?? []
    for (const l of specificLines) {
      if (l.scene === scene && keepVersion(l) && keepConscious(l)) pool.push({ line: l, source: 'character', multiplier: 10 })
    }
    const genericLines = dialogueLines.characterLines.filter(l => l.scene === scene && keepVersion(l) && keepConscious(l))
    if (genericLines.length > 0) {
      for (const l of genericLines) pool.push({ line: l, source: 'character', multiplier: 1 })
    } else {
      // 注释：原生通用口上（2026-08-17）——角色通用口上（characterDialogue）的插件默认层：
      // mod 未写该 scene 的角色通用口上时，用 talk-common 默认词条（Layer 1）兜底，mod 可经
      // definitions/talk-common/ 覆盖。词条内部已完成加权随机（high_N 等前提），作为单条
      // 普通权重候选参与同池竞争（= erArk 通用口上 + 角色专属口上合并候选池语义，专属×10
      // 优先；不设 weight 字段 = 前提权重 1，与 mod 角色通用口上行同级）。
      // 混合率：低权重行可被替换为行为地文——chat 等无行为地文数据时替换空转无害
      // （getBehaviorText 返回 null 不替换），与 erArk 低权重口上参与混合率语义一致。
      // 无意识时 keepConscious 自然淘汰（补入行无 condition，与无条件场景口上同语义）——
      // 故无意识时直接跳过补位（getText 对非 action_ 词条 unconsciousPass=true 会返回文本，
      // 但 pool 的 keepConscious 不覆盖补入行，需在此拦截）。
      // charTextVersion=0（不启用角色口上，erArk character_text_version）→ 补位同步禁用
      if (!isUnconscious && charTextVersion > 0) {
        try {
          // 注释：ADR 0018——用 getTextEntry 取文本 + 整体修饰字段；词条 style/
          // display/trigger/… 展开到 line 上，resolveLineDisplay 自然生效
          // （[styles] 注册表查 active mod，行为轨整体修饰与行轨同语义）
          const defaultTalk = await apiSystem.call('talk-common', 'getTextEntry', scene, charId, playerId) as { text: string; display?: Record<string, unknown> } | null
          if (defaultTalk?.text) {
            pool.push({ line: { scene, text: defaultTalk.text, ...defaultTalk.display }, source: 'character', multiplier: 1 })
          }
        } catch {
          // 注释：talk-common 未就绪或无此场景词条 → 无原生默认口上（保持既有行为）
        }
      }
    }
  }
// 注释：场景级默认口上兜底（2026-08-xx）——无 charId（无目标/单人行动）且 mod 未写该
  // scene 的场景口上时，用 talk-common 默认词条兜底；与角色级兜底同语义，仅少一层角色轨。
  if (!charId) {
    const hasSceneLine = pool.some(p => p.source === 'scene')
    if (!hasSceneLine) {
      try {
        // 注释：ADR 0018——同角色级补位：getTextEntry 带整体修饰字段
        const defaultTalk = await apiSystem.call('talk-common', 'getTextEntry', scene, null, playerId) as { text: string; display?: Record<string, unknown> } | null
        if (defaultTalk?.text) {
          pool.push({ line: { scene, text: defaultTalk.text, ...defaultTalk.display }, source: 'scene', multiplier: 1 })
        }
      } catch {
        // talk-common 未就绪或无此场景词条 → 无原生默认口上（保持既有行为）
      }
    }
  }
  const matched = pickWeightedLine(pool, charId)
  if (matched) {
    const entry = pool.find(p => p.line === matched.line)
    // 注释：T3 混合率——权重<100 的角色口上按 hConfig talk.common_mix_rate（默认30，对齐
    // erArk draw_setting[13]×10）随机替换为行为地文（erArk talk.py:244-254：not unusual_talk_flag
    // or talk_weight < 100）。范围守卫（2026-08 定稿，ADR 0017）：
    //   · entry.source==='character'——场景旁白层不参与混合替换（旁白是环境叙述，换成角色
    //     身体地文语义断裂；erArk 池中无旁白层，本层为我们自有决策）
    //   · behaviorTextEnabled（talk.behavior_text_enabled，默认 true）——总开关：false 时混合
    //     与空池兜底两条纸娃娃路径全关（对齐 erArk draw_setting[2]=0 的纸娃娃一侧）
    //   · matched.weight < 100——任意来源（场景/通用/专属）权重≥100 一律保护（有意的偏离：
    //     erArk 只保角色专属高权重；我们通用层是 mod 世界观内容层，与专属同权保护）
    let outputText: string | null = null
    let outputIsChar = entry?.source === 'character'
    // 注释：行为地文替换标记（审计修复 2026-08）——被替换的行 ≈ "没被说出"，其 effects 不执行
    // （与 erArk 置空 talk_id 语义一致）；且带 effects 的角色行明确排除出混合池（下方守卫），
    // 杜绝"作者写了 effects 却没触发"的静默丢失
    let replacedByBehavior = false
    if (charId && entry?.source === 'character' && !matched.line.effects?.length && matched.weight < 100 && mixRate > 0 && behaviorTextEnabled) {
      try {
        const behaviorText = await apiSystem.call('talk-common', 'getBehaviorText', scene, charId, playerId)
        if (behaviorText && Math.random() * 100 < mixRate) {
          // 注释：行为地文含 {penis}/{target.name} 等占位符，必须与口上同路径插值
          // （漏插值会原样显示——2026-08-08 审查发现）
          outputText = await interpolateLine(behaviorText, charId)
          outputIsChar = false // 地文为叙述视角（erArk common_talk_flag）
          replacedByBehavior = true
        }
      } catch { /* talk-common 未就绪，走口上 */ }
    }
    if (outputText === null) {
      outputText = await interpolateLine(matched.line.text, charId)
    }
    // 审计修复（2026-08-23）：被行为地文替换的行 ≈ "没被说出"——展示参数不沿用旧行
    //（地文为叙述视角纯文本，沿用原行 style/color 属边缘不一致）
    const display = replacedByBehavior ? undefined : resolveLineDisplay(matched.line)
    if (outputIsChar && charId) {
      const char = entitySystem.get('character', charId) as any
      const speakerName = char?.name ?? charId
      narrativeLog.write(`${speakerName}：${outputText}`, 'dialogue', 'dialogue-system', undefined, undefined, display as any)
    } else {
      narrativeLog.write(outputText, 'dialogue', 'dialogue-system', undefined, undefined, display as any)
    }
    // 注释：口上 effects 执行（审计修复 2026-08）——原按 outputIsChar 门控：场景旁白行
    // （source==='scene'）outputIsChar=false → 场景口上 effects 静默从不执行（文档承诺的
    // start_conversation/start_quest 等全失效）。改为：任何来源的命中行，只要未被行为地文
    // 替换且带 effects，都执行（替换后 = 该行没被说出 → 不跑）
    if (!replacedByBehavior && matched.line.effects?.length) {
      await executeLineEffects(matched.line, charId)
    }
    hasOutput = true
  }

  // 注释：3. 行为地文兜底——无对口上时用行为地文（T3，H 行为专用 A+B+C 组合），
  // 再退 talk-common 变量兜底。行为级默认口上（原生通用口上）由上方角色通用轨补位负责
  // （getText），此处不再重复查询（2026-08-17 收敛——原 getText 分支为死代码）。
  // 总开关（talk.behavior_text_enabled=false）时兜底一并关闭 → 池空即静默（ADR 0017）
  if (!hasOutput && behaviorTextEnabled) {
    try {
      const playerId = gameContext.getContext().player?.id
      const fallback = await apiSystem.call('talk-common', 'getBehaviorText', scene, charId ?? null, playerId)
      if (fallback) {
        const interpolated = await interpolateLine(fallback, charId)
        if (charId) {
          const char = entitySystem.get('character', charId) as any
          const speakerName = char?.name ?? charId
          narrativeLog.write(`${speakerName}：${interpolated}`, 'dialogue', 'dialogue-system')
        } else {
          narrativeLog.write(interpolated, 'dialogue', 'dialogue-system')
        }
      }
    } catch {
      // 注释：talk-common 未就绪或无此场景文本，静默跳过
    }
  }
}

// 注释：{var} 插值
// {player.name} → player entity 的 name
// {character.name} → 当前触发口上的角色名
// {location.name} → 当前地点名
// {time.hour} → 当前时间
// 未找到保留原样 {xxx}
export async function interpolateLine(text: string, charId?: string): Promise<string> {
  const ctx = gameContext.getContext()
  const targetId = charId ?? ctx.player?.id ?? null

  // 注释：第1层——talk_common 替换 {vagina_s} {penis} 等
  const commonReplaced = await apiSystem.call('talk-common', 'replace', text, targetId) as string

  // 注释：第2层——标准插值 {player.name} {character.name} 等
  const context: any = {
    player: ctx.player,
    location: ctx.location,
    time: ctx.time,
  }
  if (charId) {
    const charData = entitySystem.get('character', charId) as any
    context.character = charData

    // 注释：target = 当前对话的交互对象（NPC说话时 = 玩家，玩家说话时 = 选中角色）
    const playerData = ctx.player as any
    const isPlayer = charId === playerData?.id
    const targetId = isPlayer
      ? (playerData as any)?.target_character_id ?? null
      : playerData?.id ?? null
    const targetData = targetId ? entitySystem.get('character', targetId) as any : null
    context.target = targetData ? {
      name: targetData.name ?? '',
      nickname: targetData.nick_name ?? targetData.name ?? '',
    } : playerData ? {
      name: playerData.name ?? '',
      nickname: playerData.name ?? '',
    } : undefined
  }
  return interpolateText(commonReplaced, context)
}

// 注释：通用插值函数——正则匹配 {xxx} 替换
export function interpolateText(text: string, context: any): string {
  return text.replace(/\{(\w+)\.(\w+)\}/g, (match, objName, propName) => {
    const obj = context[objName]
    if (obj && obj[propName] !== undefined) {
      return String(obj[propName])
    }
    // 注释：未找到保留原样
    return match
  })
}
