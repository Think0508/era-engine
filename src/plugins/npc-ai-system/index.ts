// 注释：npc-ai-system 插件——NPC 行为系统（复刻 erArk handle_npc_ai + character_behavior）
// 职责：行为块时间模型 / 前提权重目标搜索 / 行为状态机（9 种日常处理器）/
//       工作娱乐排班 / 前置门控 / 带耗时移动 / 行为完成结算 / NPC 每日结算
// 不注册任何指令——纯服务插件（数据在 data/default/，mod 可覆盖）

import type { PluginContext } from '../../core/types'
import { eventBus } from '../../core/event-bus'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { gameContext } from '../../core/game-context'
import { registerDefinitionLoader } from '../../core/definition-registry'
import {
  getAiTargets, loadAiTargets, loadAiBehaviors, loadAiWorkTypes, loadAiEntertainmentTypes,
  getAiBehaviors, getAiWorkTypes, getAiEntertainmentTypes, loadNpcSpawns,
} from './load'
import { entitySystem } from '../../core/entity-system'
import { applyAttrDelta, ATTR } from '../../core/entity-utils'
import { errorReporter } from '../../core/error-reporter'
import { registerBuiltinPreChecks, resetPreChecks } from './pre-check'
import { registerBuiltinHandlers, resetBehaviorHandlers } from './behavior-handlers'
import { resetTargetSearchDiagnostics } from './target-search'
import { registerResettable } from '../../core/runtime-registry'
import { registerAiPremises } from './premise/ai'
import { runSettlePass, resetPendingQueue } from './settle-pass'
import { handleNpcSpawns } from './spawns'
import { initBehaviorBlock, nowMinutes } from './behavior-block'
import { cancelActiveTravelForOverride, commitBehaviorBlock, completeDeferredTravel } from './behavior-commit'
import { registerBehaviorHandler, getBehaviorHandler, type HandlerContext } from './behavior-handlers'
import { registerPreCheck } from './pre-check'
import { getBehaviorSpec, narrateBehaviorStart } from './narrative'
import { registerSkipRule, isSkipped } from '../../core/skip-registry'
import type { BehaviorBlock } from './types'

// 注释：onLoad——注册门控/处理器/前提/跳过谓词 + 校验 AI 数据
export function onLoad(_ctx: PluginContext): void {
  // 测试/重启用：处理器/门控表与诊断去重是模块级状态，二次启动前必须清空
  // （否则覆盖注册会刷“重复注册”警告，且旧处理器可能闭包住旧数据）。
  registerResettable({
    id: 'plugin:npc-ai-system',
    scopes: ['test'],
    reset: () => {
      resetBehaviorHandlers()
      resetPreChecks()
      resetTargetSearchDiagnostics()
      resetPendingQueue()
    },
  })
  registerDefinitionLoader({
    type: 'ai_target',
    owner: 'npc-ai-system',
    load: (raw) => loadAiTargets(raw),
  })
  registerDefinitionLoader({
    type: 'ai_behavior',
    owner: 'npc-ai-system',
    load: (raw, _mod, modName) => loadAiBehaviors(raw, modName),
  })
  registerDefinitionLoader({
    type: 'ai_work_type',
    owner: 'npc-ai-system',
    load: (raw, _mod, modName) => loadAiWorkTypes(raw, modName),
  })
  registerDefinitionLoader({
    type: 'ai_entertainment_type',
    owner: 'npc-ai-system',
    load: (raw, _mod, modName) => loadAiEntertainmentTypes(raw, modName),
  })
  registerDefinitionLoader({
    type: 'npc_spawn',
    owner: 'npc-ai-system',
    load: (raw, _mod, modName) => loadNpcSpawns(raw, modName),
  })
  registerBuiltinPreChecks()
  registerBuiltinHandlers()
  registerAiPremises()
  // 注释：内建跳过谓词（core 注册表是通用机制，具体判定在插件层声明——
  // erArk 对应：character_behavior.py dead 跳过 / 离线生命周期 / settle-gate 无意识）
  registerSkipRule('dead', (_id, entity) => !!entity?.dead)
  registerSkipRule('offline', (_id, entity) => !!entity?.sp_flag?.offline)
  // ★4 修复（第六轮）：睡眠猥亵标记的睡眠者（unconscious_h===1 && sleeping）**不跳过**——
  // erArk 中该标记只表示"睡奸可发起"，NPC 睡眠行为照常结算（6:00 自然醒）；
  // 原规则冻结其行为块 → 永不醒（要等玩家睡觉 updateSleepAll 兜底，NPC 可能睡数天）。
  // 睡奸中（H 内）由 in_h 规则冻结；时停(3)/催眠(4-7)/醉酒(2) 照常跳过
  registerSkipRule('unconscious', (_id, entity) => {
    const u = entity?.sp_flag?.unconscious_h ?? 0
    if (u >= 1 && u !== 1) return true
    if (u === 1 && !entity?.sp_flag?.sleeping) return true
    return false
  })
  // 注释：H 中的 NPC 不跑日常 AI（erArk：H 中 NPC 进 over_behavior_character 跳过；
  // H 内 AI 后置——日常决策不与该会话竞争；交互 pin 已覆盖选中者，此谓词兜底全员。
  // 2026-08-10 排查修复：H 标志在 h_state.is_h（h-core 写入）——此前误用 erArk 的
  // sp_flag.is_h（本引擎无此字段），谓词永不触发）
  registerSkipRule('in_h', (_id, entity) => entity?.h_state?.is_h === true)
}

// 注释：onEnable——初始化行为块 + 注册 npc-ai API + 监听结算/每日事件
export function onEnable(ctx: PluginContext): void {
  // 注释：1. 初始化所有 NPC 行为块（无块 → 首个结算 pass 决策）
  const playerId = modLoader.getMod()?.playerCharacter
  for (const char of entitySystem.getAll('character')) {
    const c = char as any
    if (c?.id && c.id !== playerId) initBehaviorBlock(c)
  }

  // 注释：2. 注册 npc-ai API
  ctx.api.register('npc-ai', {
    // 注释：获取角色当前行为块（null = 无）
    getBehavior: (charId: string): BehaviorBlock | null => {
      const char = entitySystem.get('character', charId) as any
      return char?.ai_behavior ?? null
    },
    // 注释：获取角色当前行为状态（wait/move/rest/...；null = 无）
    getState: (charId: string): string | null => {
      const char = entitySystem.get('character', charId) as any
      return char?.ai_behavior?.type ?? null
    },
    // 注释：强制设定行为（脚本/指令用）——按行为规格 + 处理器生成行为块
    // params：行为规格 ID；行为规格 type 的处理器 + 可选参数
    setBehavior: async (charId: string, specId: string, params?: Record<string, any>): Promise<boolean> => {
      const char = entitySystem.get('character', charId) as any
      if (!char) return false
      const spec = getBehaviorSpec(specId)
      if (!spec) {
        errorReporter.report({
          source: 'npc-ai-system',
          severity: 'warning',
          message: `setBehavior：未定义的行为规格 '${specId}'`,
          suggestion: '检查 ai-behaviors.toml',
        })
        return false
      }
      const handler = getBehaviorHandler(spec.type)
      if (!handler) {
        errorReporter.report({
          source: 'npc-ai-system',
          severity: 'warning',
          message: `setBehavior：行为规格 '${specId}' 类型 '${spec.type}' 未注册处理器`,
        })
        return false
      }
      const now = nowMinutes()
      // 注释：出发地必须在取消旅行之前捕获（旅行中 current_location=null，取 travel.origin）
      const fromLocation = char.travel?.origin ?? (typeof char.current_location === 'string' ? char.current_location : null)
      await cancelActiveTravelForOverride(char, 'behavior_override')
      // 注释：强制设定 = 从现在开始（覆盖旧行为，不接续旧块的时间线）
      const ctx: HandlerContext = {
        charId, char, spec,
        params: params ?? {},
        start_time: now,
        now,
      }
      try {
        const block = await handler(ctx)
        const committed = await commitBehaviorBlock(char, block)
        // 注释：行为变更对外宣告（与结算通道一致——npc:behavior_started + 同地叙事）
        await eventBus.emit('npc:behavior_started', {
          character: charId,
          behavior_id: committed.block.id,
          type: committed.block.type,
          duration: committed.block.duration,
          target: committed.block.target,
          ...(typeof fromLocation === 'string' ? { fromLocation } : {}),
        })
        narrateBehaviorStart(char, committed.block, fromLocation)
        eventBus.emit('character:changed', { id: charId })
        if (committed.deferredTravel) await completeDeferredTravel(char, now)
        return true
      } catch (e) {
        errorReporter.report({
          source: 'npc-ai-system',
          severity: 'warning',
          message: `setBehavior '${specId}' 执行失败：${e instanceof Error ? e.message : String(e)}`,
        })
        return false
      }
    },
    // 注释：查询角色是否被 AI 跳过（dead/离线/无意识/插件谓词）
    isSkipped: (charId: string): boolean => {
      const char = entitySystem.get('character', charId) as any
      return isSkipped(charId, char)
    },
    // 注释：注册行为类型处理器（mod 插件扩展新行为类型；H 期在同一注册表扩展 h_*）
    registerBehaviorHandler: (type: string, handler: (ctx: HandlerContext) => BehaviorBlock | Promise<BehaviorBlock>): void => {
      registerBehaviorHandler(type, handler)
    },
    // 注释：注册前置门控（mod 插件扩展禁移动等判定）
    registerPreCheck: (id: string, fn: (charId: string, char: any, now: number) => { handled: boolean }): void => {
      registerPreCheck(id, fn)
    },
  })

  // 注释：3. 监听 game:time_advanced → NPC 结算通道
  ctx.events.on('game:time_advanced', async (payload: any) => {
    await runSettlePass(payload?.minutes ?? 0)
  })

  // 注释：4. 监听 game:new_day → NPC 每日结算（原 core newday-settle 归位）
  ctx.events.on('game:new_day', () => {
    dailySettle()
  })

  // 注释：5. 监听 map:arrived → NPC spawns（npc.toml 路人生成，原 character-system 归位）
  // 2026-08-15 审计 B-I-1：时停中瞬移进入新地点会 spawn 清醒 NPC（unconscious_h=0 不在
  // prevUnconscious 快照）——破坏"世界冻结"不变量且该路人随 time_advanced 在冻结世界走动。
  // 守卫：时停激活时不生成（世界静止无新人；spawn 留待时停解除后的下一次进入）。
  ctx.events.on('map:arrived', async (payload: any) => {
    const playerId = gameContext.getContext().player?.id
    if (payload?.actorId !== playerId) return
    if (payload?.method !== 'travel' && payload?.method !== 'teleport') return
    let tsActive = false
    try {
      tsActive = !!apiSystem.callSync('h-time-stop', 'isActive')
    } catch { /* 插件缺失按未启用 */ }
    if (tsActive) return
    if (!payload?.to) return
    await handleNpcSpawns(payload.to)
  })

  // 注释：6. 监听 game:load → 清空分帧队列（2026-08-14 存档复刻审查）——
  // pendingQueue 残留读档前的旧实体引用：restore 后实体整体重建，旧引用是死对象，
  // 结算写死对象（数据丢失）+ 可能产生噪音 warning。读档后队列无意义（下一 pass
  // fresh 全量重建），直接清空
  ctx.events.on('game:load', () => {
    resetPendingQueue()
  })

  // 注释：AI 数据校验放在 onEnable——定义 loader 在 onLoad 之后、onEnable 之前运行
  validateAiData()
}

// 注释：NPC 每日结算（对齐 erArk past_day_settle.py:76 `if character_id:` 排除玩家；
// 欲望积累 random(ability[33] ~ ability[33]*2)——33=欲望，abilities 按名存）
// 导出供测试（原 core newday-settle.ts 归位，G2 决策 2026-08-09）
export function dailySettle(): void {
  const playerId = modLoader.getMod()?.playerCharacter
  for (const char of entitySystem.getAll('character')) {
    const c = char as any
    if (!c?.id || c.id === playerId) continue
    if (isSkipped(c.id, c)) continue
    const abl33 = c.abilities?.[ATTR.LUST]?.level ?? 0
      if (abl33 > 0) {
        const add = abl33 + Math.floor(Math.random() * (abl33 + 1))
        // 增量写**基础值域**（2026-09-23「读-加-写回」型清扫）：原写法
        // `getEntityAttr(DESIRE) → setEntityAttr(min(100, desire + add))` 把欲望值上的临时修正
        // 烘进 base（探针：raw 20 + {attr:'欲望值',flat:+20} → 结算后 raw 43，应约 21-24）。
        // applyAttrDelta = 读裸值 → 加增量 → 按 ATTR_CAPS 钳制（欲望上限 100）→ 写裸值，
        // 与原来的 `Math.min(100, …)` 同义（多一个 0 下钳，而本处 add > 0 恒不触底）。
        applyAttrDelta(c, ATTR.DESIRE, add, { clamp: true })
      }
  }
}

// 注释：AI 数据校验（加载时 warning——不阻止启动，但显式暴露数据错误）
function validateAiData(): void {
  const mod = modLoader.getMod() as any
  if (!mod) return
  const aiBehaviors = getAiBehaviors()
  const aiWorkTypes = getAiWorkTypes()
  const aiEntertainmentTypes = getAiEntertainmentTypes()
  const hasPlace = (id: unknown): boolean =>
    typeof id === 'string' && apiSystem.has('map', 'getPlace') && !!apiSystem.callSync('map', 'getPlace', id)
  // 目标引用的行为规格存在性
  for (const target of getAiTargets() as any[]) {
    if (!aiBehaviors?.[target.behavior?.type]) {
      errorReporter.report({
        source: 'npc-ai-system',
        severity: 'warning',
        message: `AI 目标 '${target.id}' 引用未定义的行为规格 '${target.behavior?.type}'`,
        suggestion: '检查 ai-behaviors.toml（插件默认层或 mod definitions/）',
      })
    }
  }
  // 行为规格的类型处理器存在性
  for (const [specId, spec] of Object.entries(aiBehaviors) as [string, any][]) {
    if (!getBehaviorHandler(spec?.type)) {
      errorReporter.report({
        source: 'npc-ai-system',
        severity: 'warning',
        message: `行为规格 '${specId}' 的类型 '${spec?.type}' 未注册处理器`,
        suggestion: '内置类型：wait/stay/move/rest/sleep/work/entertainment/socialize/wander；扩展需 mod 插件注册',
      })
    }
  }
  // 工种地点存在性
  for (const [workId, def] of Object.entries(aiWorkTypes) as [string, any][]) {
    if (!hasPlace(def?.place)) {
      errorReporter.report({
        source: 'npc-ai-system',
        severity: 'warning',
        message: `工种 '${workId}' 的工作地点 '${def?.place}' 不存在`,
        suggestion: '检查 map-system 的 places/regions/edges 定义与 ai-work.toml 的 place 字段',
      })
    }
  }
  // 娱乐类型地点存在性
  for (const [entId, def] of Object.entries(aiEntertainmentTypes) as [string, any][]) {
    if (!hasPlace(def?.place)) {
      errorReporter.report({
        source: 'npc-ai-system',
        severity: 'warning',
        message: `娱乐类型 '${entId}' 的地点 '${def?.place}' 不存在`,
        suggestion: '检查 map-system 的 places/regions/edges 定义与 ai-entertainment.toml 的 place 字段',
      })
    }
  }
  // 工种时段格式（半开 [start, end)，0-23）——非法时段静默失效（2026-08-10 排查补缺）
  for (const [workId, def] of Object.entries(aiWorkTypes) as [string, any][]) {
    for (const slot of (def?.time_slots ?? []) as any[]) {
      if (!Array.isArray(slot) || slot.length !== 2 || typeof slot[0] !== 'number' || typeof slot[1] !== 'number'
        || slot[0] < 0 || slot[0] > 23 || slot[1] < 0 || slot[1] > 23 || slot[0] >= slot[1]) {
        errorReporter.report({
          source: 'npc-ai-system',
          severity: 'warning',
          message: `工种 '${workId}' 的时段 [${String(slot)}] 非法`,
          suggestion: '时段须为 [开始小时, 结束小时) 闭数组，如 [8, 12]（8:00-11:59）；结束须大于开始',
        })
      }
    }
  }
  // 角色引用存在性：work_type / entertainment 类型 / time_rules 目标地点
  for (const [charId, char] of mod.entities.get('character') ?? []) {
    const behavior = (char as any)?.behavior
    if (!behavior) continue
    const workTypeId = behavior.work?.work_type as string | undefined
    if (workTypeId && !aiWorkTypes?.[workTypeId]) {
      errorReporter.report({
        source: 'npc-ai-system',
        severity: 'warning',
        message: `角色 '${charId}' 引用了未定义的工种 '${workTypeId}'`,
        suggestion: '检查 ai-work.toml 是否定义了该工种，或删除角色数据中的 work 字段',
      })
    }
    const entTypes = behavior.entertainment?.types as Record<string, string> | undefined
    if (entTypes) {
      for (const [period, entId] of Object.entries(entTypes)) {
        if (!aiEntertainmentTypes?.[entId]) {
          errorReporter.report({
            source: 'npc-ai-system',
            severity: 'warning',
            message: `角色 '${charId}' 的 ${period} 娱乐引用了未定义的类型 '${entId}'`,
            suggestion: '检查 ai-entertainment.toml 是否定义了该类型，或删除该槽位',
          })
        }
      }
    }
    for (const rule of (behavior.time_rules ?? []) as any[]) {
      if (!Array.isArray(rule?.hour_range) || rule.hour_range.length !== 2
        || typeof rule.hour_range[0] !== 'number' || typeof rule.hour_range[1] !== 'number'
        || rule.hour_range[0] < 0 || rule.hour_range[0] > 23 || rule.hour_range[1] < 0 || rule.hour_range[1] > 23
        || rule.hour_range[0] >= rule.hour_range[1]) {
        errorReporter.report({
          source: 'npc-ai-system',
          severity: 'warning',
          message: `角色 '${charId}' 的时间规律时段非法：${JSON.stringify(rule?.hour_range)}`,
          suggestion: 'hour_range 须为 [开始小时, 结束小时) 闭数组（如 [20, 23]）；结束须大于开始',
        })
        continue
      }
      if (!hasPlace(rule?.target)) {
        errorReporter.report({
          source: 'npc-ai-system',
          severity: 'warning',
          message: `角色 '${charId}' 的时间规律目标地点 '${rule?.target}' 不存在`,
          suggestion: '检查 map-system 的 places/regions/edges 定义与 time_rules 的 target 字段',
        })
      }
    }
  }
}

// 注释：供测试/重载清空
export function _resetForTest(): void {
  resetPendingQueue()
}
