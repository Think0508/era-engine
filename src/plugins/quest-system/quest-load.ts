// scenes（quests/ + events/）加载、内嵌对话收集与引用校验。
import { errorReporter } from '../error-reporter'
import { parseConversationRef, resolveConversation } from '../mod-types'
import type { Conversation, ConversationRef, LoadedMod, Quest, RawTomlMap } from '../mod-types'
import { validateSceneSteps } from '../mod-validate'
import { parseFile } from './shared'

export function loadScenes(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  // 注释：加载 scenes（quests/ + events/ 下所有 toml，子目录自动支持）
  // scene 是统一单位，type=main/side/event 只影响 UI 显示
  const scenePrefixes = [`/mods/${modName}/quests/`, `/mods/${modName}/events/`]
  // C5：任务内嵌对话 → conversations.scene（sceneId 全局唯一，冲突即报错）
  const sceneConversations = new Map<string, Map<string, Conversation>>()
  // B-I-1：scene 文件路径记录（后续引用校验报错带文件路径）
  const scenePaths = new Map<string, string>()
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.endsWith('.toml')) continue
    if (!scenePrefixes.some(p => path.startsWith(p))) continue
    const data = parseFile(path, raw) as any
    const scene = data as Quest
    if (!scene.id) {
      errorReporter.report({ source: 'mod-loader', severity: 'warning', file: path, message: 'Scene 缺少 id 字段，跳过' })
      continue
    }
    if (mod.quests.has(scene.id)) {
      errorReporter.report({ source: 'mod-loader', severity: 'error', file: path, message: `Scene ID '${scene.id}' 重复` })
      continue
    }
    // 注释：B-M-4（audit-b M-4）——scene id 含 '.' → error + 拒绝注册——条件路径
    // 以 '.' 分段（quest.{id}.status），含点 id 在加载期误报未知字段、运行期把
    // sceneId 解析成前半段（错误场景）
    if (typeof scene.id === 'string' && scene.id.includes('.')) {
      errorReporter.report({
        source: 'mod-loader', severity: 'error', file: path,
        message: `Scene ID '${scene.id}' 含 '.' 字符（会破坏 quest 条件路径，如 quest.${scene.id}.status）`,
        suggestion: '场景 id 避免使用点号——条件引擎以 "." 分段解析路径',
      })
      continue
    }
    mod.quests.set(scene.id, scene)
    scenePaths.set(scene.id, path)
    // 注释：C2-M（audit-c2 其他发现）——triggers/dialogues 非数组防护——作者误写
    // 单表（triggers = { ... }）时 for...of 抛裸 TypeError 崩溃 loadMod（无兜底 catch，
    // 非精准报错格式）→ error + 跳过该字段
    const triggersRaw = (scene as any).triggers
    if (triggersRaw !== undefined && !Array.isArray(triggersRaw)) {
      errorReporter.report({
        source: 'mod-loader', severity: 'error', file: path,
        message: `任务 '${scene.id}' 的 triggers 字段必须是数组（当前是 ${typeof triggersRaw}）`,
        suggestion: '触发声明用 [[triggers]] 表数组，不是 [triggers]',
      })
    }
    const dialoguesRaw = (scene as any).dialogues
    if (dialoguesRaw !== undefined && !Array.isArray(dialoguesRaw)) {
      errorReporter.report({
        source: 'mod-loader', severity: 'error', file: path,
        message: `任务 '${scene.id}' 的 dialogues 字段必须是数组（当前是 ${typeof dialoguesRaw}）`,
        suggestion: '内嵌对话声明用 [[dialogues]] 表数组，不是 [dialogues]',
      })
    }
    const triggers = Array.isArray(triggersRaw) ? triggersRaw : []
    // 注释：C6——trigger 声明校验（type 合法值）。非法 type → error；
    // 已定义但未实现（location_enter/item_used/time，Phase 2 计划）→ error——
    // 防止作者以为已生效而静默失效。含 scene id + 文件路径
    const VALID_TRIGGER_TYPES = ['command', 'dialogue_end', 'location_enter', 'item_used', 'time']
    const IMPLEMENTED_TRIGGER_TYPES = ['command', 'dialogue_end']
    for (const trig of triggers) {
      if (!trig || typeof trig !== 'object') {
        // 注释：B-I-3（audit-b M-8）——非法 trigger 条目（null/字符串）→ error
        //（原静默 continue：与 events/ai-targets 加载的报错风格对齐）
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 的 triggers 含有非法条目（非表对象，已跳过）`,
          suggestion: 'triggers 数组的每个条目必须是表（{ type, ... }）',
        })
        continue
      }
      if (!VALID_TRIGGER_TYPES.includes(trig.type)) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 的 trigger type '${String(trig.type)}' 非法（合法值：command/dialogue_end/location_enter/item_used/time）`,
          suggestion: '检查 triggers 声明拼写——非法 type 的任务不会触发',
        })
      } else if (!IMPLEMENTED_TRIGGER_TYPES.includes(trig.type)) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 的 trigger type '${trig.type}' 尚未实现，暂不生效`,
          suggestion: '请使用 command/dialogue_end，其余类型（location_enter/item_used/time）将在后续版本支持',
        })
      } else {
        // 注释：B-I-3（audit-b M-9）——按 type 校验必填字段（原 buildTriggerIndex
        // 静默跳过——触发器失效零诊断）→ 加载期 error
        if (trig.type === 'command' && !trig.command) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: path,
            message: `任务 '${scene.id}' 的 command 触发器缺少 command 字段（触发器不会触发）`,
            suggestion: 'triggers = [{ type = "command", command = "指令id", ... }]',
          })
        }
        if (trig.type === 'dialogue_end' && !trig.character) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: path,
            message: `任务 '${scene.id}' 的 dialogue_end 触发器缺少 character 字段（触发器不会触发）`,
            suggestion: 'triggers = [{ type = "dialogue_end", character = "角色ID" }]',
          })
        }
      }
    }
    // C5：任务内嵌对话树收集（[[dialogues]] 段，与独立 conversation 文件同格式）
    const inlineDialogues = Array.isArray(dialoguesRaw) ? dialoguesRaw : []
    for (const dlg of inlineDialogues) {
      if (!dlg?.id) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 的内嵌对话缺少 id 字段，跳过`,
          suggestion: '每个 [[dialogues]] 条目必须有唯一 id',
        })
        continue
      }
      // 注释：B-I-2（audit-b I-2）——内嵌对话结构校验——nodes 非空 + 每节点有 id +
      // 有 start 节点 + choices[].next 指向存在的节点（原零校验：坏引用运行期
      // renderNode 静默 return → 玩家点击后对话卡死且零诊断，违反 §37）
      const nodes = Array.isArray(dlg.nodes) ? dlg.nodes : []
      if (nodes.length === 0) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 内嵌对话 '${dlg.id}' 没有节点（nodes 为空）`,
          suggestion: '内嵌对话至少需要一个 start 节点',
        })
        continue
      }
      const nodeIds = new Set<string>()
      let hasStart = false
      for (const node of nodes) {
        if (!node?.id) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: path,
            message: `任务 '${scene.id}' 内嵌对话 '${dlg.id}' 存在缺 id 的节点`,
            suggestion: '对话树的每个 [[dialogues.nodes]] 必须有 id 字段',
          })
          continue
        }
        // 注释：audit-e M5——lines 为字符串时运行期逐字符输出（零报错）；
        // 加载期校验 lines 存在时必须为数组（含 scene+dialogue id 定位）
        if (node.lines !== undefined && !Array.isArray(node.lines)) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: path,
            message: `任务 '${scene.id}' 内嵌对话 '${dlg.id}' 节点 '${node.id}' 的 lines 必须是数组（当前是 ${typeof node.lines}）`,
            suggestion: 'lines 用表数组写法：lines = ["一句台词"]（单字符串会被逐字符输出）',
          })
        }
        nodeIds.add(node.id)
        if (node.id === 'start') hasStart = true
      }
      if (!hasStart) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 内嵌对话 '${dlg.id}' 缺少 'start' 节点`,
          suggestion: '对话树必须从 id = "start" 的节点开始渲染',
        })
      }
      for (const node of nodes) {
        for (const choice of node?.choices ?? []) {
          if (!choice?.next || !nodeIds.has(choice.next)) {
            errorReporter.report({
              source: 'mod-loader', severity: 'error', file: path,
              message: `任务 '${scene.id}' 内嵌对话 '${dlg.id}' 的选项 next 指向不存在的节点 '${String(choice?.next)}'`,
              suggestion: 'choices[].next 必须指向本对话树内已定义的节点 id',
            })
          }
        }
      }
      const conv: Conversation = { id: dlg.id, nodes }
      if (!sceneConversations.has(scene.id)) sceneConversations.set(scene.id, new Map())
      const map = sceneConversations.get(scene.id)!
      if (map.has(conv.id)) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: path,
          message: `任务 '${scene.id}' 内嵌对话 id '${conv.id}' 重复`,
          suggestion: '同任务内嵌对话 id 必须唯一',
        })
        continue
      }
      map.set(conv.id, conv)
    }
    // 注释：custom objective 结构校验（M2 重构：事件名白名单不属 core——
    // h:orgasm/h:end 是 h-core 插件领域事件，core 只做结构校验；
    // 事件名合法性由 quest-system 延迟校验（game:plugins_loaded 挂点，
    // 与条件字段校验同强度）。fail_event ≠ event 属结构问题（同名遮蔽主计数路径）
    for (const step of scene.steps ?? []) {
      const obj = step.objective
      if (step.type === 'objective' && obj?.type === 'custom') {
        if (typeof obj.event !== 'string' || !obj.event) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: path,
            message: `任务 '${scene.id}' 步骤 '${step.id}' 的 custom objective 缺少 event 字段（目标不会推进）`,
            suggestion: 'objective.event 声明监听的事件名（如 "h:orgasm"），由 quest-system 在插件就绪后校验合法性',
          })
        }
        if (obj.fail_event && obj.fail_event === obj.event) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: path,
            message: `任务 '${scene.id}' 步骤 '${step.id}' 的 custom objective 的 fail_event（'${obj.fail_event}'）与 event 相同（主计数路径被失败分支遮蔽）`,
            suggestion: 'fail_event 必须是与 event 不同的事件（如 event = "h:orgasm"、fail_event = "h:end"）',
          })
        }
      }
    }
  }
  // 解析完成后 conversations.scene = sceneConversations
  mod.conversations.scene = sceneConversations
  // 注释：校验 scene 引用（scene_id 必须存在）+ B-I-1：steps.conversation 引用存在性
  //（§37 铁律：加载时 error——原只校验 scene_id；conversation 坏引用只在运行期
  // dialogue-system 报 warning 后任务静默跳步，作者无感知）+ 步骤图拓扑校验（audit-e I3：
  // 步骤引用/必填字段——TOML 路径与 quest-system registerScene 运行时路径共用
  // validateSceneSteps；含 file 定位）
  for (const [id, scene] of mod.quests) {
    const filePath = scenePaths.get(id) ?? ''
    validateSceneSteps(scene, filePath)
    for (const step of scene.steps ?? []) {
      if (step.type === 'scene' && step.scene_id && !mod.quests.has(step.scene_id)) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file: filePath, message: `Scene '${id}' 的 step 引用了不存在的 scene_id '${step.scene_id}'`,
          suggestion: `检查 ${scenePrefixes.map(p => p.replace(`/mods/${modName}/`, '')).join(' 或 ')} 下是否有该 id 的文件`,
        })
      }
      if (step.conversation) {
        const ref = parseConversationRef(step.conversation as ConversationRef | string)
        if (!resolveConversation(mod.conversations, ref)) {
          errorReporter.report({
            source: 'mod-loader', severity: 'error', file: filePath,
            message: `任务 '${id}' 步骤 '${step.id}' 的对话引用不存在：${JSON.stringify(ref)}`,
            suggestion: '检查对话引用拼写（scene: 引用需任务内嵌对话已定义；character: 引用需角色对话文件存在）',
          })
        }
      }
    }
  }
}
