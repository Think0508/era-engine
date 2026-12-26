// 注释：dialogue-system 插件——交互式对话树运行时（组合根）。
// 反应式口上/叙事文本由 narrative-system 拥有（事件/块/短语/插值/样式）；
// 本插件只保留对话树：加载、节点渲染、选项推进、模式栈收尾。
//
// 职责拆分：
//   - conversation-load.ts     对话树定义加载（角色/全局/任务/事件/场景内嵌）
//   - conversation-runtime.ts  对话树运行时、选项推进、模式栈收尾
//   - validate.ts              对话树加载期数据校验
//   - 本文件                   插件注册：定义 loader / API / 指令 / 事件监听

import type { PluginContext } from '../../core/types'
import type { Conversation, ConversationNode, ConversationRef } from '../../core/mod-types'
import { entitySystem } from '../../core/entity-system'
import { gameContext } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { commandRegistry } from '../../core/command-registry'
import type { CommandDef } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { errorReporter } from '../../core/error-reporter'
import { registerDefinitionLoader, registerPostDefinitionValidator } from '../../core/definition-registry'
import { parseConversationRef, resolveConversation } from '../../core/mod-types'
import { validateDialogueData } from './validate'
import { getConversations, loadConversations, registerSceneConversations, validateConversationRefs } from './conversation-load'
import { registerResettable } from '../../core/runtime-registry'
import {
  handleDialogueSelect,
  startConversationInternal,
  resetConversation,
} from './conversation-runtime'

export { selectChoice } from './conversation-runtime'

// 注释：game:plugins_loaded 校验监听只注册一次（onEnable 在测试/重载中会重复执行）
let dialogueLintListener = false

// 注释：onLoad——注册对话树定义 loader
export function onLoad(_ctx: PluginContext): void {
  // 测试/重启用：一次性监听标志 + 进行中对话
  registerResettable({
    id: 'plugin:dialogue-system',
    scopes: ['test'],
    reset: () => {
      dialogueLintListener = false
      resetConversation()
    },
  })
  // 注释：交互式对话树定义（含任务内嵌对话汇总）
  registerDefinitionLoader({
    type: 'conversation',
    owner: 'dialogue-system',
    load: (raw, _mod, modName) => loadConversations(raw, modName),
  })
  // 注释：对话引用存在性校验依赖全部对话定义就绪（原 core scenes.ts 的校验）
  registerPostDefinitionValidator({
    owner: 'dialogue-system',
    run: () => validateConversationRefs(),
  })
}

// 注释：onEnable——注册 dialogue API + talk 指令 + 监听 map:arrived
export function onEnable(ctx: PluginContext): void {
  // 注释：口上/对话数据全量校验延迟到 game:plugins_loaded（premise / condition field /
  // effect type 由各插件 onEnable 注册完毕）——否则会把合法前提误报为未注册。
  if (!dialogueLintListener) {
    dialogueLintListener = true
    ctx.events.on('game:plugins_loaded', () => { validateDialogueData() })
  }

  // 注释：对话选项选择推进（2026-08-13 审计修复——原 UI selectChoice 只有 TODO，
  // 玩家选择后对话树卡死；UI 发 dialogue:select，这里渲染下一节点）
  ctx.events.on('dialogue:select', (payload: any) => handleDialogueSelect(payload))

  // 注释：注册 dialogue API
  ctx.api.register('dialogue', {
    // 注释：运行时注册场景内嵌对话（quest-system registerScene；不直写 owner 数据）
    registerSceneConversations: (sceneId: string, dialogues: { id: string; nodes?: ConversationNode[] }[]): void => {
      registerSceneConversations(sceneId, dialogues)
    },
    // 注释：开始交互式对话——接受 ConversationRef 或字符串简写
    // ref: "character:令狐冲/teach_sword" 或 { type, ... } 对象
    // speaker: 可选默认说话者
    startConversation: async (ref: ConversationRef | string, speaker?: string | null): Promise<void> => {
      const parsed = typeof ref === 'string' ? parseConversationRef(ref) : ref
      await startConversationInternal(parsed, speaker ?? undefined)
    },
    // 注释：查找对话数据
    getConversation: (type: string, key: string, name?: string): Conversation | undefined => {
      return resolveConversation(getConversations(), {
        type: type as ConversationRef['type'],
        character: type === 'character' ? key : undefined,
        // 注释：C2-3.2（audit-c2 3.2）——type=scene 时 key 映射到 scene 字段、
        // name 传对话树 id（原实现缺 scene 字段 → resolveConversation 恒 undefined）
        name: (type === 'character' || type === 'global' || type === 'scene') ? name ?? key : undefined,
        path: (type === 'quest' || type === 'event') ? key : undefined,
        scene: type === 'scene' ? key : undefined,
      })
    },
  })

  // 注释：注册 talk 指令（从 native-commands 移除占位）
  commandRegistry.unregister('talk')
  const talkCmd: CommandDef = {
    id: 'talk',
    label: '交谈',
    group: 'character_commands',
    modes: ['exploration'],
    priority: 10,
    condition: 'selected != null',
    source: 'plugin:dialogue-system',
    handler: async (execCtx: any) => {
      const selectedId = execCtx?.uiStore?.selectedCharacterId
      if (!selectedId) return
      execCtx.uiStore.selectCharacter(selectedId)
      // 注释：用角色的第一个 conversation
      const charConvs = getConversations().character.get(selectedId)
      const firstName = charConvs ? Array.from(charConvs.keys())[0] : undefined
      if (firstName) {
        await startConversationInternal({ type: 'character', character: selectedId, name: firstName })
      } else {
        narrativeLog.write('（无话可说）', 'system', 'dialogue-system')
      }
    },
  }
  ctx.commands.register(talkCmd)

  // 注释：监听 map:arrived → 发出 enter/greet 叙事事件
  // 2026-08-15 复查 I-2：时停中瞬移（含自动时停移动循环）跳过 enter/greet 口上——
  // ① 自动移动的"完全静默"承诺（enter 场景 charId=null 不受 T5 无意识屏蔽，会泄漏文本）
  // ② 时停中世界冻结，进入地点的场景描述与冻结角色的 greet 均无意义。
  // 同事件上 random-event/npc-ai 已守卫，此处对齐（可选集成：插件缺失 → 正常触发）。
  ctx.events.on('map:arrived', async (payload: any) => {
    const playerId = gameContext.getContext().player?.id
    if (payload?.actorId !== playerId) return
    if (payload?.method !== 'travel') return
    let tsActive = false
    try { tsActive = !!apiSystem.callSync('h-time-stop', 'isActive') } catch { /* 插件缺失 */ }
    if (tsActive) return
    const locationId = payload?.to
    if (!locationId) return
    // 注释：场景通用口上（event="map:arrived"）
    await apiSystem.call('narrative', 'emit', 'map:arrived', { params: { locationId } })
    // 注释：遍历在场角色 → 对每个发 character:greet
    // 保留旧 talk 管线策略：无意识（时停/睡眠/催眠）与 character_text_version=0 的角色不打招呼
    for (const char of entitySystem.getAll('character')) {
      const c = char as any
      if (c.id === gameContext.getContext().player?.id) continue // 注释：跳过玩家
      if (c.current_location !== locationId) continue
      if ((c.sp_flag?.unconscious_h ?? 0) >= 1) continue
      if ((c.character_text_version ?? 1) === 0) continue
      // 注释：逐角色隔离——单个过滤器/监听器抛错不中止其余角色的 greet
      try {
        await apiSystem.call('narrative', 'emit', 'character:greet', { target: c.id })
      } catch (err) {
        errorReporter.reportDedup(`greet|${c.id}`, {
          source: 'dialogue-system', severity: 'warning',
          message: `character:greet 发送失败（已跳过该角色）：${err instanceof Error ? err.message : String(err)}`,
          suggestion: '检查 narrative-system 是否启用、character:greet 事件过滤器是否抛错',
        })
      }
    }
  })

  // 注释：读档后清理进行中对话（2026-08-14 存档复刻）——存档只在非对话模式创建，
  // 防御性清空 currentConversation，防止残留引用指向读档前的旧实体
  ctx.events.on('game:load', () => {
    resetConversation()
  })
}
