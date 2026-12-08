// 注释：h-group-sex 插件——群交系统，完全对齐 erArk
// 全局模式开关 + 5 槽位身体部位模板（口/左手/右手/阴茎/肛）+ 阴茎侍奉（最多4 NPC）
// 16 前提 + 10 效果 + HPMP 消耗减少 + 观众加成 + 结束结算

import type { PluginContext } from '../../core/types'
import { entitySystem } from '../../core/entity-system'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { narrativeLog } from '../../core/narrative-log'
import { apiSystem } from '../../core/api'
import { commandRegistry, type CommandDef } from '../../core/command-registry'
import { eventBus } from '../../core/event-bus'
import { gameContext, isPlayerChar } from '../../core/game-context'
import { errorReporter } from '../../core/error-reporter'
import { ATTR } from '../../core/entity-utils'

// 注释：群交模板——5 个单目标槽位 + 1 个多目标侍奉槽
// 槽位行为标识 = 指令 id（string，2026-08-11 grill Q10 定案——取代 erArk 数字 behaviorId，
// 废弃未注册的 h_execute_behavior 效果；模板执行 = 取指令 effects 走 effect-system 结算）
interface GroupSexSlot {
  targetId: string | null
  behaviorId: string | null
}

interface GroupSexTemplate {
  mouth: GroupSexSlot
  L_hand: GroupSexSlot
  R_hand: GroupSexSlot
  penis: GroupSexSlot
  anal: GroupSexSlot
  worship: { targetIds: string[]; behaviorId: string | null }
}

// 注释：全局模式
let groupSexMode = false

// 注释：NPC AI 类型名称
const NPC_AI_NAMES = ['什么都不做', '自慰', '自动补位', '随机竞争']

function getSelfId(ctx: any): string | null {
  return ctx.gameStore?.player?.id ?? ctx.sourceId ?? null
}

function getTargetId(ctx: any): string | null {
  return ctx.selectedCharacterId ?? ctx.uiStore?.selectedCharacterId ?? null
}

// 注释：保留引用，供后续任务使用
void getTargetId
void applyGroupSexCostReduction
void applyGroupSexAudienceBonus
void applyGroupSexRealtimeTick

interface GroupSexTemplateState {
  A: GroupSexTemplate
  B: GroupSexTemplate
  lock: boolean
  dualRun: boolean
  npcAiType: number
  _lastUsedB?: boolean
}

// 纯读取：缺失时返回默认模板，不写实体——前提/条件求值绝不能产生持久化副作用
function readTemplate(charId: string): GroupSexTemplateState {
  const ch = entitySystem.get('character', charId) as any
  return ch?.h_state?.group_sex_body_template ?? defaultTemplate()
}

// 写入路径专用：h_state 的生命周期归 h-core，这里只在它已存在时落盘
function writableTemplate(charId: string): GroupSexTemplateState | null {
  const ch = entitySystem.get('character', charId) as any
  if (!ch?.h_state) return null
  if (!ch.h_state.group_sex_body_template) ch.h_state.group_sex_body_template = defaultTemplate()
  return ch.h_state.group_sex_body_template
}

function defaultTemplate() {
  const emptySlot = (): GroupSexSlot => ({ targetId: null, behaviorId: null })
  return {
    A: { mouth: emptySlot(), L_hand: emptySlot(), R_hand: emptySlot(), penis: emptySlot(), anal: emptySlot(), worship: { targetIds: [], behaviorId: null } },
    B: { mouth: emptySlot(), L_hand: emptySlot(), R_hand: emptySlot(), penis: emptySlot(), anal: emptySlot(), worship: { targetIds: [], behaviorId: null } },
    lock: false,
    dualRun: false,
    npcAiType: 0,
  }
}

async function executeGroupSexTemplate(charId: string, useTemplateB: boolean): Promise<void> {
  const tmpl = readTemplate(charId)

  // 注释：模板执行前通知 h-npc-ai（type 3 抢占 AI 响应——抢占改的是模板引用，
  // 结算前触发保证本轮执行用最新分配；单向依赖：本插件只发事件，不依赖 h-npc-ai）
  await eventBus.emit('group_sex:template_execute', { charId, useTemplateB })

  const template = useTemplateB ? tmpl.B : tmpl.A
  const slots = [template.mouth, template.L_hand, template.R_hand, template.penis, template.anal]

  // 注释：每个槽位取指令 effects 结算（时间推进由调用指令 run_group_sex_template 的
  // time_cost 统一完成——本函数不重复 advanceTime；erArk 群P结算同语义）
  for (const slot of slots) {
    if (!slot.targetId || !slot.behaviorId) continue
    const cmd = commandRegistry.getById(slot.behaviorId)
    if (!cmd) {
      // 注释：槽位指令不存在 = 数据错误（2026-08-13 审计补上报——原仅用户提示）
      errorReporter.report({
        source: 'h-group-sex',
        severity: 'warning',
        message: `群交槽位引用了不存在的指令 '${slot.behaviorId}'（槽位结算跳过）`,
        suggestion: '检查群交模板的 behaviorId 引用（指令 id 拼写或该指令是否已注册）',
      })
      narrativeLog.write(`群交槽位引用了不存在的指令 '${slot.behaviorId}'`, 'system', 'h-group-sex')
      continue
    }
    const target = entitySystem.get('character', slot.targetId) as any
    if (!target) continue
    if (cmd.effects && cmd.effects.length > 0) {
      await apiSystem.call('effect-system', 'execute', cmd.effects, {
        sourceId: charId,
        uiStore: { selectedCharacterId: slot.targetId },
        _targetIds: [slot.targetId],
        _timeCost: 10,
      })
    }
  }

  if (template.worship.targetIds.length > 0 && template.worship.behaviorId) {
    const cmd = commandRegistry.getById(template.worship.behaviorId)
    for (const worshipId of template.worship.targetIds) {
      const target = entitySystem.get('character', worshipId) as any
      if (!target) continue
      if (cmd?.effects && cmd.effects.length > 0) {
        await apiSystem.call('effect-system', 'execute', cmd.effects, {
          sourceId: charId,
          uiStore: { selectedCharacterId: worshipId },
          _targetIds: [worshipId],
          _timeCost: 10,
        })
      }
    }
  }

  if (tmpl.dualRun) {
    tmpl._lastUsedB = !tmpl._lastUsedB
  }
}

function applyGroupSexCostReduction(charId: string, hpCost: number, mpCost: number): { hp: number; mp: number } {
  const ch = entitySystem.get('character', charId) as any
  if (!groupSexMode || !ch?.h_state?.is_h) return { hp: hpCost, mp: mpCost }
  if (isPlayerChar(charId)) {
    return { hp: Math.ceil(hpCost / 3), mp: Math.ceil(mpCost / 3) }
  }
  return { hp: Math.ceil(hpCost / 2), mp: Math.ceil(mpCost / 2) }
}

function applyGroupSexAudienceBonus(charId: string, baseAdjust: number): number {
  const ch = entitySystem.get('character', charId) as any
  if (!groupSexMode || !ch?.h_state?.is_h) return baseAdjust
  const sceneCount = entitySystem.getAll('character').length
  const otherNpcNum = Math.min(10, Math.max(0, sceneCount - 2))
  return baseAdjust + otherNpcNum * 0.02
}

function applyGroupSexRealtimeTick(charId: string, addTime: number): void {
  const ch = entitySystem.get('character', charId) as any
  if (!groupSexMode || !ch?.h_state?.is_h) return
  const sceneCount = entitySystem.getAll('character').length
  const othersCount = Math.max(0, sceneCount - 2)
  const adjust = Math.min(othersCount * 0.1, 2)
  if (!ch?.base) return
  ch.base[ATTR.SHAME] = Math.min(99999, (ch.base[ATTR.SHAME] ?? 0) + Math.floor(addTime * adjust))
  ch.base[ATTR.MIND] = Math.min(99999, (ch.base[ATTR.MIND] ?? 0) + Math.floor(addTime * adjust))
}

export function onLoad(_ctx: PluginContext): void {
  // 注释：group_sex_mode_on — 启用群交模式（erArk 10010）
  effectTypeRegistry.register('group_sex_mode_on', (_p: any, execCtx: any) => {
    groupSexMode = true
    for (const id of execCtx._targetIds as string[]) {
      const ch = entitySystem.get('character', id) as any
      if (ch) {
        if (!ch.achievement) ch.achievement = {}
        if (!ch.achievement.group_sex_record) ch.achievement.group_sex_record = {}
      }
    }
    narrativeLog.write('进入群交模式', 'system', 'h-group-sex')
    return true
  })

  // 注释：group_sex_mode_off — 关闭群交模式（erArk 10011）
  effectTypeRegistry.register('group_sex_mode_off', (_p: any, _execCtx: any) => {
    groupSexMode = false
    narrativeLog.write('退出群交模式', 'system', 'h-group-sex')
    return true
  })

  // 注释：group_sex_end_add_hpmp_max — 全体参与者HPMP上限增长（erArk 529）
  // 对应 default.py:6755-6814
  // orgasm_count = 所有身体部位 h_state.orgasm_count[state_id][0] 的总和
  effectTypeRegistry.register('group_sex_end_add_hpmp_max', (_p: any, _execCtx: any) => {
    for (const ch of entitySystem.getAll('character')) {
      const c = ch as any
      if (!c?.h_state?.is_h) continue
      // 注释：erArk: 遍历所有快感状态，sum orgasm_count[state_id][0]
      const oc = c.h_state.orgasm_count as Record<string, number[]> ?? {}
      let orgasmCount = 0
      for (const arr of Object.values(oc)) { if (Array.isArray(arr) && arr.length > 0) orgasmCount += arr[0] }
      if (orgasmCount <= 0) continue
      if (!c.base) c.base = {}
      c.base[ATTR.HP_MAX] = Math.min(99999, (c.base[ATTR.HP_MAX] ?? 0) + orgasmCount * 2)
      c.base[ATTR.MP_MAX] = Math.min(99999, (c.base[ATTR.MP_MAX] ?? 0) + orgasmCount * 3)
      c.base[ATTR.DESIRE] = Math.max(0, (c.base[ATTR.DESIRE] ?? 0) - orgasmCount * 20)
      if (isPlayerChar(c.id)) {
        c.base[ATTR.SEMEN_MAX] = Math.min(999, (c.base[ATTR.SEMEN_MAX] ?? 0) + orgasmCount)
      }
    }
    return true
  })

  // 注释：group_sex_fail_add_just — 群交失败结算（erArk 530）
  effectTypeRegistry.register('group_sex_fail_add_just', (_p: any, _execCtx: any) => {
    for (const ch of entitySystem.getAll('character')) {
      const c = ch as any
      if (!c?.h_state?.is_h) continue
      if (!c.base) c.base = {}
      c.base[ATTR.HP] = Math.max(1, (c.base[ATTR.HP] ?? 0) - 10)
      c.base[ATTR.MP] = Math.max(1, (c.base[ATTR.MP] ?? 0) - 10)
    }
    const refused = entitySystem.getAll('character').filter((c: any) =>
      c?.action_info?.ask_group_sex_refuse_chara_id_list?.length
    )
    for (const c of refused) {
      narrativeLog.write(`${c.name ?? c.id} 拒绝了群交邀请`, 'system', 'h-group-sex')
    }
    return true
  })

  // 注释：all_group_sex_temple_on — 启用A/B轮换（erArk 1415）
  effectTypeRegistry.register('all_group_sex_temple_on', (_params: any, execCtx: any) => {
    for (const id of execCtx._targetIds as string[]) {
      const t = writableTemplate(id)
      if (t) t.dualRun = true
    }
    return true
  })

  // 注释：all_group_sex_temple_off — 关闭A/B轮换（erArk 1416）
  effectTypeRegistry.register('all_group_sex_temple_off', (_params: any, execCtx: any) => {
    for (const id of execCtx._targetIds as string[]) {
      const t = writableTemplate(id)
      if (t) t.dualRun = false
    }
    return true
  })

  // 注释：self_join_group_sex_on — NPC开始前往加入群交（erArk 1417）
  effectTypeRegistry.register('self_join_group_sex_on', (params: any, execCtx: any) => {
    const charId = params.characterId ?? execCtx.sourceId
    if (!charId) return true
    const ch = entitySystem.get('character', charId) as any
    if (!ch) return true
    if (!ch.sp_flag) ch.sp_flag = {}
    ch.sp_flag.go_to_join_group_sex = true
    narrativeLog.write(`${ch.name ?? charId} 正在前往加入群交`, 'system', 'h-group-sex')
    return true
  })

  // 注释：self_join_group_sex_off — NPC停止前往加入（erArk 1418）
  effectTypeRegistry.register('self_join_group_sex_off', (params: any, execCtx: any) => {
    const charId = params.characterId ?? execCtx.sourceId
    if (!charId) return true
    const ch = entitySystem.get('character', charId) as any
    if (!ch) return true
    if (ch.sp_flag) ch.sp_flag.go_to_join_group_sex = false
    return true
  })

  // 注释：clear_group_sex_template — 清除群交模板（erArk 1419）
  effectTypeRegistry.register('clear_group_sex_template', (params: any, execCtx: any) => {
    const target = params.target ?? 'self'
    const ids = target === 'self' ? [execCtx.sourceId] : execCtx._targetIds as string[]
    for (const id of ids) {
      const ch = entitySystem.get('character', id) as any
      if (ch?.h_state) ch.h_state.group_sex_body_template = defaultTemplate()
    }
    return true
  })

  // 注释：all_chara_masturebate_in_group_sex_flag_0 — 重置群交自慰标志（erArk 460）
  effectTypeRegistry.register('all_chara_masturebate_in_group_sex_flag_0', (_p: any, _execCtx: any) => {
    for (const ch of entitySystem.getAll('character')) {
      const c = ch as any
      if (c?.sp_flag) c.sp_flag.masturebate = 0
    }
    return true
  })
}

export async function onEnable(ctx: PluginContext): Promise<void> {
  // 注释：helper — 注册前提
  let premiseRegWarned = false
  const reg = async (id: string, fn: (c: any) => boolean) => {
    try { await ctx.api.call('engine', 'premises.register', id, fn) } catch (err) {
      if (!premiseRegWarned) {
        premiseRegWarned = true
        errorReporter.report({
          source: 'h-group-sex',
          severity: 'warning',
          message: "前提注册失败（h-core 未就绪？）：" + (err instanceof Error ? err.message : String(err)),
          suggestion: 'h-core plugin may not be loaded (registerPremise API) - this plugin premises will be unavailable',
        })
      }
    }
  }

  // 注释：Step 2 — 全局模式前提
  reg('GROUP_SEX_MODE_ON', () => groupSexMode)
  reg('GROUP_SEX_MODE_OFF', () => !groupSexMode)

  // 注释：Step 3 — 模板前提
  reg('HAVE_ONE_GRUOP_SEX_TEMPLE', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    const tmpl = readTemplate(id).A
    return [tmpl.mouth, tmpl.L_hand, tmpl.R_hand, tmpl.penis, tmpl.anal]
      .some(s => s.targetId !== null) || tmpl.worship.targetIds.length > 0
  })
  reg('HAVE_OVER_ONE_GRUOP_SEX_TEMPLE', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    const t = readTemplate(id)
    const hasA = [t.A.mouth, t.A.L_hand, t.A.R_hand, t.A.penis, t.A.anal].some(s => s.targetId !== null) || t.A.worship.targetIds.length > 0
    const hasB = [t.B.mouth, t.B.L_hand, t.B.R_hand, t.B.penis, t.B.anal].some(s => s.targetId !== null) || t.B.worship.targetIds.length > 0
    return hasA && hasB
  })
  reg('ALL_GROUP_SEX_TEMPLE_RUN_ON', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    return readTemplate(id).dualRun
  })
  reg('ALL_GROUP_SEX_TEMPLE_RUN_OFF', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    return !readTemplate(id).dualRun
  })

  // 注释：Step 4 — NPC AI 前提
  reg('NPC_AI_TYPE_0_IN_GROUP_SEX', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    return readTemplate(id).npcAiType === 0
  })
  reg('NPC_AI_TYPE_1_IN_GROUP_SEX', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    return readTemplate(id).npcAiType === 1
  })
  reg('NPC_AI_TYPE_2_IN_GROUP_SEX', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    return readTemplate(id).npcAiType === 2
  })
  reg('NPC_AI_TYPE_3_IN_GROUP_SEX', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    return readTemplate(id).npcAiType === 3
  })

  // 注释：Step 5 — 场景前提（B7 修复，audit-b I6——原全图扫描：500 NPC mod 下
  // SCENE_ALL_NOT_TIRED 恒 false（总有人疲劳）、SCENE_OVER_TWO 恒 true；
  // erArk scene_data.character_list = 同场景，按当前地点过滤（h-hidden 同款修复模式））
  const sceneCharacters = (): any[] => {
    const locId = gameContext.getContext().location?.id
    return locId
      ? entitySystem.getAll('character').filter((c: any) => c.current_location === locId)
      : []
  }
  reg('SCENE_OVER_TWO', () => sceneCharacters().length > 2)
  reg('SCENE_ALL_NOT_H', () => {
    return !sceneCharacters().some((c: any) => c?.h_state?.is_h)
  })
  reg('SCENE_ALL_NOT_TIRED', () => {
    return !sceneCharacters().some((c: any) => (c?.base?.[ATTR.FATIGUE] ?? 0) > 74)
  })

  // 注释：Step 6 — 流程前提
  reg('SELF_NOW_GO_TO_JOIN_GROUP_SEX', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    const ch = entitySystem.get('character', id) as any
    return ch?.sp_flag?.go_to_join_group_sex === true
  })
  reg('SELF_NOT_GO_TO_JOIN_GROUP_SEX', (ctx2: any) => {
    const id = getSelfId(ctx2); if (!id) return false
    const ch = entitySystem.get('character', id) as any
    return ch?.sp_flag?.go_to_join_group_sex !== true
  })
  reg('INSTRUCT_JUDGE_GROUP_SEX', () => groupSexMode)
  reg('INSTRUCT_NOT_JUDGE_GROUP_SEX', () => !groupSexMode)

  // 注释：Step 8 — 注册公共 API
  ctx.api.register('h-group-sex', {
    isActive: () => groupSexMode,
    // 对外 API 返回可写的已存模板（H 中调用方会就地修改）；h_state 不存在时只给临时默认值
    getTemplate: (charId: string) => writableTemplate(charId) ?? defaultTemplate(),
    setTemplate: (charId: string, template: any) => {
      const ch = entitySystem.get('character', charId) as any
      if (ch?.h_state) ch.h_state.group_sex_body_template = template
    },
    setNpcAiType: (charId: string, type: number) => {
      const t = writableTemplate(charId)
      if (t) t.npcAiType = Math.max(0, Math.min(3, type))
    },
    getNpcAiType: (charId: string): number => readTemplate(charId).npcAiType,
    getNpcAiName: (type: number): string => NPC_AI_NAMES[type] ?? '未知',
  })

  // 注释：Step 9 — 注册事件监听

  // 每次 H 行动后，群交模式中应用观众加成
  ctx.events.on('game:execution_end', (payload: any) => {
    if (!groupSexMode) return
    const addTime = payload?.timeCost ?? 10
    for (const ch of entitySystem.getAll('character')) {
      const c = ch as any
      if (!c?.h_state?.is_h) continue
      applyGroupSexRealtimeTick(c.id, addTime)
    }
  })

  // 群交中检查角色疲劳退出——已由 h-npc-ai 实现（per-tick 每时间片检查，2026-08-11）：
  //   NPC 体力≤1 → 移出模板 → 剩余 1 转单人 H / 剩余 0 结束群交（erArk handle_npc_ai.py:55-94）
  ctx.events.on('game:mode_changed', (payload: any) => {
    if (!groupSexMode || payload?.mode !== 'h_scene') return
    // TODO: 玩家体力≤1 的群交退出检查由 h-npc-ai checkPlayerFatigueExit 覆盖（含群交关模式）
  })

  // 注释：Step 10 — 指令注册
  // 注释：run_group_sex_template——执行一次群交模板（erArk run_group_sex_temple，08-指令集-H内.md:218-232）
  // 2026-08-11 接线：此前 executeGroupSexTemplate 无调用者（h_execute_behavior 未注册 +
  // 指令 TODO）→ 模板执行/type 3 抢占链路实际断着；注册后链路通（时间推进 10 分钟由
  // timeCost 统一，槽位 effects 不重复推进；事件 group_sex:template_execute 触发 h-npc-ai type 3）
  const runGroupSexCmd: CommandDef = {
    id: 'run_group_sex_template', label: '进行一次群交', group: 'character_commands',
    modes: ['h_scene'], priority: 30, timeCost: 10, source: 'plugin:h-group-sex',
    premises: ['HAVE_TARGET', 'TARGET_IS_H', 'GROUP_SEX_MODE_ON', 'T_NPC_NOT_ACTIVE_H', 'TIME_STOP_OFF', 'ALL_GROUP_SEX_TEMPLE_RUN_OFF'],
    handler: async (execCtx: any) => {
      const p = execCtx?.gameStore?.player?.id ?? execCtx?.sourceId
      if (!p) return
      // 注释：handler 类指令不自动推进时间（command-executor 仅 effects 类推进）——
      // 手动推进 10 分钟（erArk run_group_sex_temple 一次模板执行 = 10 分钟）
      await gameContext.advanceTime(10)
      await executeGroupSexTemplate(p, false)
    },
  }
  ctx.commands.register(runGroupSexCmd)
  // TODO: 注册 ask_group_sex 指令（前提+效果链）
  // TODO: 注册 group_sex_end 指令（前提+效果链）
  // TODO: 注册 run_all_group_sex_template 指令（A/B 轮流）
  // TODO: 注册 edit_group_sex_template 指令（打开模板编辑器面板）

  // 注释：Step 11 — 注册 UI 插槽 — 群交状态标签
  try {
    ctx.ui.registerSlot('character-tag', {
      id: 'group-sex-tag',
      component: 'GroupSexTag' as any,
      priority: 45,
      condition: () => groupSexMode,
    })
  } catch { /* UI 未就绪 */ }

  // 注释：注册 UI 插槽 — 模板编辑器面板
  // TODO: 编辑群交模板面板（槽位分配 + NPC 邀请 + AI 类型选择）

  // 注释：读档后清理群交模式开关（2026-08-14 存档复刻）——groupSexMode 为模块级瞬态，
  // H 中不可存档（h_scene noSave），读档必回到非 H 状态 → 重置为 false
  ctx.events.on('game:load', () => {
    groupSexMode = false
  })
}
