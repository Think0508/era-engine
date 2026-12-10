// 交互式对话树运行时（2026-12-10 从 index.ts 拆出）。
// 职责：当前对话状态、节点渲染、选项过滤/推进、效果执行、模式栈收尾。
import { conditionEngine } from '../../core/condition-engine'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { errorReporter } from '../../core/error-reporter'
import { gameContext } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { modLoader } from '../../core/mod-loader'
import { apiSystem } from '../../core/api'
import type { ConversationNode, ConversationRef } from '../../core/mod-types'
import { resolveConversation } from '../../core/mod-types'
import { getStyles } from '../narrative-system/styles'
import { resolveLineDisplay } from '../narrative-system/display'
import { getConversations, normalizeConversationLine } from './conversation-load'

// 注释：M5（audit-h）——对话效果执行上下文统一构造（node/choice 两处共用）。
// 语义：sourceId = 玩家；targetIds = 对话对象角色（character 型对话取 ref.character，
// scene/quest 型对话无固定角色 → 回退当前 UI 选中）；uiStore 供 effect 显式写
// target='selected' 时解析（effect-system resolveTarget 读 ctx.uiStore?.selectedCharacterId）
function buildDialogueExecCtx(charId: string | null | undefined): { sourceId: string | null; _targetIds: string[]; uiStore: { selectedCharacterId: string | null } } {
  const gc = gameContext.getContext()
  const dialogCharId = charId ?? gc.selectedCharacterId ?? null
  return {
    sourceId: gc.player?.id ?? null,
    _targetIds: dialogCharId ? [dialogCharId] : [],
    uiStore: { selectedCharacterId: dialogCharId },
  }
}

// 注释：对话行插值统一走 narrative-system（短语变量 + 上下文角色/实体路径）。
// 解析的变量：{actor.*} = 对话角色；{target.*} = 玩家（对话角色是玩家时 = 玩家当前交互对象）；
// {player.*} / {location.*} / {time.*} 来自全局上下文。旧 {character.*} 写法已退役。
async function interpolateLine(text: string, charId?: string): Promise<string> {
  const player = gameContext.getContext().player as any
  const targetId = charId
    ? (charId === player?.id ? player?.target_character_id ?? undefined : player?.id)
    : undefined
  return await apiSystem.call('narrative', 'interpolate', text, { actor: charId, target: targetId }) as string
}

// 注释：对话运行时状态——当前在哪个 node
interface ConversationRuntime {
  ref: ConversationRef     // 引用方式
  convId: string
  nodeId: string
  nodes: Map<string, ConversationNode>
  // 注释：当前可选项（2026-08-13 审计——原选择依赖 narrativeLog 按 entryId 查找，
  // core 日志淘汰（1000 条）后选择静默失效；运行时持有，选择直接按索引取）
  pendingChoices?: { text: string; next?: string; effects?: any[] }[]
}

let currentConversation: ConversationRuntime | null = null

/** 读档后清理进行中对话（存档只在非对话模式创建；防御性清空旧实体引用）。 */
export function resetConversation(): void {
  currentConversation = null
}

/** dialogue:select 事件通道（UI 选择推进）。 */
export async function handleDialogueSelect(payload: any): Promise<void> {
  const index = Number(payload?.index ?? 0)
  if (!currentConversation) return
  const choice = currentConversation.pendingChoices?.[index]
  // 注释：G1-M-2——无 next 的选项按终端处理：先执行 effects 再结束对话
  //（原提前 return：effects 不执行 + 对话永久卡死零诊断；B-I-2 加载期校验
  // 拦不住 registerScene 运行时注册的坏对话数据）
  if (!choice) return
  await executeChoiceEffects(choice)
  if (choice.next) {
    await renderNode(choice.next)
  } else {
    await endConversation()
  }
}

// 注释：startConversation 内部实现（新版——使用 ConversationRef）
export async function startConversationInternal(ref: ConversationRef, speaker?: string): Promise<void> {
  if (!modLoader.getMod()) return

  const selected = resolveConversation(getConversations(), ref)
  if (!selected) {
    // 注释：对话引用不存在 = 数据错误（2026-08-13 审计补上报——原仅用户提示，
    // mod 引用了未定义的对话时静默无痕迹）
    errorReporter.report({
      source: 'dialogue-system',
      severity: 'warning',
      message: `对话不存在：${JSON.stringify(ref)}`,
      suggestion: '检查对话引用（conversations/ 目录是否定义了该对话，或 quest/conversation 引用的 id 是否拼写正确）',
    })
    narrativeLog.write('对话不存在', 'system', 'dialogue-system')
    return
  }

  // 注释：构建 node map
  const nodes = new Map<string, ConversationNode>()
  for (const node of selected.nodes) {
    nodes.set(node.id, node)
  }

  // 注释：存说话者信息到运行时
  const defaultSpeaker = speaker ?? (ref.type === 'character' ? ref.character : undefined)

  currentConversation = {
    ref,
    convId: selected.id,
    nodeId: 'start',
    nodes,
  }
  gameContext.enterMode('dialogue')
  eventBus.emit('dialogue:start', { ref, conversationId: selected.id })

  // 注释：渲染 start node
  await renderNode('start', defaultSpeaker)
}

// 注释：渲染当前 node——外层兜底（audit-e C1）：renderNodeInner 内任何意外抛错
//（对话数据损坏/管线错误）都会穿过对话模式 → 玩家永久卡 dialogue 模式（软死锁，
// 无任何 exitMode/currentConversation 清理）。上报（含 conversationId+nodeId）后
// endConversation 强制结束（endConversation 对已结束状态幂等）
async function renderNode(nodeId: string, speakerOverride?: string): Promise<void> {
  if (!currentConversation) return
  try {
    await renderNodeInner(nodeId, speakerOverride)
  } catch (err) {
    errorReporter.report({
      source: 'dialogue-system',
      severity: 'error',
      message: `对话 '${currentConversation?.convId ?? '?'}' 渲染节点 '${nodeId}' 失败（对话已强制结束）：${err instanceof Error ? err.message : String(err)}`,
      suggestion: '检查对话数据（节点字段类型/lines 格式/effects 引用）——加载期校验外的运行期数据需自查',
    })
    await endConversation()
  }
}

async function renderNodeInner(nodeId: string, speakerOverride?: string): Promise<void> {
  if (!currentConversation) return
  const node = currentConversation.nodes.get(nodeId)
  if (!node) {
    // 注释：B-I-2 配套（audit-b I-2）——缺失节点兜底——原静默 return：玩家点击坏
    // 选项后对话无输出、currentConversation 永不清空、dialogue 模式永不退出——
    // 永久卡死且零诊断。加载期校验（mod-loader）拦不住运行期构造的对话数据，
    // 此处上报 error + endConversation（防卡死双保险）
    errorReporter.report({
      source: 'dialogue-system',
      severity: 'error',
      message: `对话 '${currentConversation.convId}' 引用了不存在的节点 '${nodeId}'（对话已强制结束）`,
      suggestion: '检查对话树的 choices[].next / next 是否指向已定义节点（加载期校验应已拦截，运行期数据需自查）',
    })
    await endConversation()
    return
  }
  currentConversation.nodeId = nodeId

  // 注释：节点级默认说话者——speakerOverride（调用方指定），否则 ref.character 的实体名
  const charId = currentConversation.ref.type === 'character' ? currentConversation.ref.character : undefined
  const nodeSpeakerName = speakerOverride ?? (charId ? (entitySystem.get('character', charId) as any)?.name ?? charId : undefined)

  // 注释：查找节点级 speaker style（[styles.speaker.角色名]）
  const nodeSpeakerStyle = nodeSpeakerName ? getStyles().speaker?.[nodeSpeakerName] : undefined

  // 注释：渲染 lines——speaker 作为元数据，不自动加前缀
  // speaker 由 UI 消费（样式/头像），mod 作者决定是否写在文字里
  // audit-e C1/M5：缺 lines 或 lines 为字符串 → 去重上报 + 兜底渲染（原缺 lines
  // 抛裸 TypeError 软死锁、字符串逐字符输出零报错）
  const rawLines = node.lines
  if (rawLines == null) {
    const key = `lines-missing|${currentConversation.convId}|${nodeId}`
    errorReporter.reportDedup(key, {
        source: 'dialogue-system',
        severity: 'warning',
        message: `对话 '${currentConversation.convId}' 节点 '${nodeId}' 缺少 lines 字段（按空行处理）`,
        suggestion: '对话节点声明 lines = ["一句台词"]（纯选择节点也建议至少一行空台词）',
      })

  } else if (!Array.isArray(rawLines)) {
    const key = `lines-type|${currentConversation.convId}|${nodeId}`
    errorReporter.reportDedup(key, {
        source: 'dialogue-system',
        severity: 'warning',
        message: `对话 '${currentConversation.convId}' 节点 '${nodeId}' 的 lines 必须是数组（当前是 ${typeof rawLines}，按单行处理）`,
        suggestion: 'lines 用表数组写法：lines = ["一句台词"]（单字符串会被逐字符输出）',
      })

  }
  const lines = Array.isArray(rawLines) ? rawLines : (rawLines == null ? [] : [rawLines])
  for (const rawLine of lines) {
    // 注释：行支持 string | { speaker?; text; style?; display?; … }（统一归一化后插值/展示）
    const line = normalizeConversationLine(rawLine)
    const interpolated = await interpolateLine(line.text, charId)
    // 行级 speaker 优先（角色 id → 实体名，查不到保留原字符串）；narrator/缺省回退节点级
    const lineSpeakerName = line.speaker && line.speaker !== 'narrator'
      ? (entitySystem.get('character', line.speaker) as any)?.name ?? line.speaker
      : undefined
    const effectiveSpeaker = lineSpeakerName ?? nodeSpeakerName
    const effectiveSpeakerStyle = (lineSpeakerName ? getStyles().speaker?.[lineSpeakerName] : undefined) ?? nodeSpeakerStyle
    eventBus.emit('dialogue:line', { speaker: effectiveSpeaker ?? null, text: interpolated, style: effectiveSpeakerStyle })
    // 展示参数 = 行级 speaker 命名样式（回退节点级）+ 行级展示字段（行级覆盖说话者级）
    const lineDisplay = resolveLineDisplay(line)
    const display = { ...(effectiveSpeakerStyle ?? {}), ...(lineDisplay ?? {}) }
    narrativeLog.write(
      interpolated, 'dialogue', 'dialogue-system', undefined, undefined,
      Object.keys(display).length ? display as any : undefined,
    )
  }

  // 注释：执行 node effects
  if (node.effects?.length) {
    try {
      // 注释：链路修复（2026-08-15）——原 execCtx 空 {}：effect target='selected'
      // 解析读 uiStore、h_start_h 等依赖 sourceId 的 effect 直接失效——补对话上下文
      await apiSystem.call('effect-system', 'execute', node.effects, buildDialogueExecCtx(charId))
    } catch (err) {
      // 注释：audit-e I2——外层 catch 吞掉的是 API 管线错误（effect-system 未启用等，
      // effect-system 内部不会上报这类错误）→ 去重上报 warning，保留"不阻断对话"语义
      const key = `node-effects|${currentConversation.convId}|${nodeId}|${JSON.stringify(node.effects)}`
      errorReporter.reportDedup(key, {
          source: 'dialogue-system',
          severity: 'warning',
          message: `对话 '${currentConversation.convId}' 节点 '${nodeId}' 的效果执行失败（已跳过，不阻断对话）：${err instanceof Error ? err.message : String(err)}`,
          suggestion: '检查 effect-system 插件是否启用、effects 数据类型是否正确',
        })

    }
  }

  // 注释：渲染 choices（如果有）
  if (node.choices && node.choices.length > 0) {
    // 注释：choices condition 过滤（2026-08-13 审计修复——原 condition 字段从未求值，
    // UI 直接渲染全部选项，不满足条件的选项可被点击绕过；selected = 对话角色）
    const gc = { ...gameContext.getContext(), selectedCharacterId: charId ?? undefined }
    const convId = currentConversation.convId
    const convNodeId = currentConversation.nodeId
    const visible = node.choices.filter(c => {
      if (!c.condition) return true
      try {
        return conditionEngine.evaluate(c.condition.replace(/\{id\}/g, charId ?? ''), gc)
      } catch (err) {
        // 注释：audit-e I1——选项 condition 求值失败静默淘汰该选项（玩家永远看不到、
        // 零上报）→ 镜像口上条件（reportedLineConditionErrors）的去重上报模式
        const key = `choice-cond|${convId}|${convNodeId}|${c.condition}`
        errorReporter.reportDedup(key, {
            source: 'dialogue-system',
            severity: 'warning',
            message: `对话 '${convId}' 节点 '${convNodeId}' 的选项条件求值失败（该选项被隐藏）：${err instanceof Error ? err.message : String(err)}`,
            suggestion: '检查选项 condition 表达式（字段路径/前提拼写）',
          })

        return false
      }
    })
    if (visible.length === 0) {
      // 注释：全部选项被条件隐藏——视为终端节点（避免死对话）
      if (node.next) {
        // 注释：G2-M-2——补 await（原缺 await：链式渲染与调用方推进竞态）
        await renderNode(node.next)
      } else {
        await endConversation()
      }
      return
    }
    // 注释：写入 interactive entry 供玩家选择（运行时同时持有——选择推进不依赖日志条目）
    currentConversation.pendingChoices = visible
    narrativeLog.write('选择', 'dialogue_choice', 'dialogue-system', true, {
      choices: visible,
      conversationRuntime: currentConversation,
    })
  } else if (node.next) {
    // 注释：单选项自动跳转（await——链式渲染完成后再返回，保证行写入时序）
    await renderNode(node.next)
  } else {
    // 注释：终端节点——对话结束
    await endConversation()
  }
}

// 注释：执行 choice 级 effects（链路修复 2026-08-15——原 choice.effects 死功能：
// 两个选择通道（dialogue:select 事件 / selectChoice）都只跳 node，choice 级 effects
// 从未执行。执行上下文与 node/line effects 统一（buildDialogueExecCtx））
async function executeChoiceEffects(choice: { effects?: any[] }): Promise<void> {
  if (!currentConversation || !choice.effects?.length) return
  const charId = currentConversation.ref.type === 'character' ? currentConversation.ref.character : undefined
  try {
    await apiSystem.call('effect-system', 'execute', choice.effects, buildDialogueExecCtx(charId))
  } catch (err) {
    const key = `choice-effects|${currentConversation.convId}|${currentConversation.nodeId}|${JSON.stringify(choice.effects)}`
    errorReporter.reportDedup(key, {
        source: 'dialogue-system',
        severity: 'warning',
        message: `对话 '${currentConversation.convId}' 节点 '${currentConversation.nodeId}' 的选项效果执行失败（已跳过，不阻断对话）：${err instanceof Error ? err.message : String(err)}`,
        suggestion: '检查 effect-system 插件是否启用、effects 数据类型是否正确',
      })

  }
}

// 注释：玩家选择 choice——生产 UI 走 dialogue:select 事件通道（本函数保留供
// 测试/脚本化调用，行为与事件通道一致：过滤后索引 + choice effects + 终端处理）
export async function selectChoice(entryId: string, choiceIndex: number): Promise<void> {
  if (!currentConversation) return
  // 注释：G1-I-3——改从 pendingChoices（condition 过滤后的可见列表）取值——
  // 原按原始 node.choices 索引：某选项被 condition 隐藏时下标错位，会选中
  // 不可见选项（配合 choice effects 管线 = 执行了本不该可见的 effects）。
  // 与 dialogue:select 事件通道同源，行为一致
  const choices = currentConversation.pendingChoices
  const choice = choices?.[choiceIndex]
  if (!choice) return
  // 注释：标记当前 choice entry consumed
  narrativeLog.markConsumed(entryId)
  // 注释：链路修复（2026-08-15）——choice.effects 死功能：原只跳 node，
  // choice 级 effects 从未执行——先执行 effects 再渲染
  await executeChoiceEffects(choice)
  // 注释：跳转到 choice.next（无 next = 终端选项：结束对话，与 dialogue:select 一致）
  if (choice.next) {
    await renderNode(choice.next)
  } else {
    await endConversation()
  }
}

// 注释：结束对话
export async function endConversation(): Promise<void> {
  if (!currentConversation) return
  const charId = currentConversation.ref.type === 'character' ? currentConversation.ref.character : undefined
  const convId = currentConversation.convId
  currentConversation = null
  // 注释：链路修复（2026-08-15）——只弹 dialogue 模式，保留其上的嵌套模式：
  // 原无条件 exitMode() 弹栈顶——对话内 choice effect 推入的新模式（如 h_start_h
  // 进入的 h_scene）会被对话收尾一并弹掉（玩家选择"好"开始 H 后对话结束 → H 被
  // 意外退出）。弹出 dialogue 后把其上的模式按原序推回
  const above: string[] = []
  while (gameContext.getCurrentMode() !== 'exploration' && gameContext.getCurrentMode() !== 'dialogue') {
    above.push(gameContext.getCurrentMode())
    await gameContext.exitMode()
  }
  if (gameContext.getCurrentMode() === 'dialogue') {
    await gameContext.exitMode()
  }
  for (const m of above.reverse()) {
    await gameContext.enterMode(m)
  }
  eventBus.emit('dialogue:end', { character: charId ?? null, conversationId: convId })
}
