// 注释：全模组条件运行时求值冒烟（2026-08-13 条件引擎统一后新增）
// 目的：抓"校验通过但运行时求值抛错"的静默错误——conditionRegistry.validateExpression 只查
// 字段存在不查语法；新引擎解析失败的表达式在调用方被 catch → 数据静默不可用。
// 遍历 mod 数据全部 condition/premises 字段（指令/口上/对话树/任务/地图/天赋/状态/目标/事件/判定修正），
// 用真实上下文 evaluate 不抛 + 返回 boolean。

import { describe, it, expect, beforeAll } from 'vitest'
import { modLoader } from '../core/mod-loader'
import { getAiTargets } from './npc-ai-system/load'
import { getTalents, getAbilities } from './ability-progression/load'
import type { LoadedMod } from '../core/mod-types'
import { gameContext, gameTimeToTotalMinutes } from '../core/game-context'
import { getDefinition } from '../core/definition-registry'
import { conditionEngine } from '../core/condition-engine'
import type { GameContext } from '../core/types'
import { bootTestPlugins } from '../utils/test-helpers'
import { getHConfig } from './h-core/load-config'
import { getInstructions } from './h-core/instruction-load'
import { getConversations } from './dialogue-system/conversation-load'
import { getQuests } from './quest-system/quest-load'
import type { CompiledMap } from './map-system/model'
import { createNavigationConditionContext } from './map-system/conditions'
import { createNavigationRuntime } from './map-system/navigation'

describe('全模组条件运行时求值冒烟', () => {
  let mod: LoadedMod
  let gc: GameContext

  beforeAll(async () => {
    await bootTestPlugins('test-mod')
    mod = modLoader.getMod() as LoadedMod
    gc = gameContext.getContext()
    // 玩家实体存在性（resolveValue 的 player 根）
    if (!gc.player) gameContext.setPlayer('player')
    gc = gameContext.getContext()
  })

  // 注释：求值一条条件——不抛 + boolean 结果
  function evalCond(expr: string, where: string, bad: string[]): void {
    try {
      const r = conditionEngine.evaluate(expr, gc)
      if (typeof r !== 'boolean') bad.push(`${where}: ${expr} -> 非布尔 ${typeof r}`)
    } catch (err) {
      bad.push(`${where}: ${expr} -> ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  function evalPremises(premises: string[] | undefined, where: string, bad: string[]): void {
    if (!premises || premises.length === 0) return
    try {
      conditionEngine.evaluatePremises(premises, gc)
    } catch (err) {
      bad.push(`${where}: premises ${premises.join(',')} -> ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  it('指令 condition/premises 全部可求值', () => {
    const bad: string[] = []
    for (const inst of getInstructions()) {
      if (inst.condition) evalCond(inst.condition, `指令 ${inst.id}`, bad)
      evalPremises(inst.premises, `指令 ${inst.id}`, bad)
    }
    expect(bad.slice(0, 20)).toEqual([])
  })

  it('对话树 condition/选项 condition 全部可求值', () => {
    const bad: string[] = []
    const convs = getConversations()
    for (const group of [convs?.character?.values(), convs?.global?.values(), convs?.quest?.values(), convs?.event?.values()]) {
      if (!group) continue
      for (const conv of group) {
        if (!conv) continue
        const entries = conv instanceof Map ? conv.values() : [conv]
        for (const c of entries) {
          if (c?.condition) evalCond(c.condition, `对话树 ${c.id}`, bad)
          for (const n of c?.nodes ?? []) {
            for (const ch of n.choices ?? []) {
              if (ch.condition) evalCond(ch.condition, `对话树 ${c.id}.${n.id}.choice:${ch.text}`, bad)
            }
          }
        }
      }
    }
    expect(bad.slice(0, 20)).toEqual([])
  })

  it('任务 condition 全部可求值（auto_start/steps）', () => {
    const bad: string[] = []
    for (const quest of getQuests().values()) {
      if (quest.auto_start_condition) evalCond(quest.auto_start_condition, `任务 ${quest.id} auto_start`, bad)
      for (const step of quest.steps ?? []) {
        if (step.condition) evalCond(step.condition, `任务 ${quest.id}.${step.id}`, bad)
      }
    }
    expect(bad.slice(0, 20)).toEqual([])
  })

  it('地图 edge / place access condition 全部可求值（导航条件上下文）', () => {
    const bad: string[] = []
    const map = getDefinition<CompiledMap>('map_world')
    if (map) {
      const runtime = createNavigationRuntime()
      const base = runtime.getBaseContext()
      const atMinutes = gameTimeToTotalMinutes(base.time)
      const traveler = runtime.getTraveler(base.player?.id ?? '')
      const evalNavigation = (expr: string, where: string, originId: string, destinationId: string): void => {
        const origin = map.catalog.getPlace(originId)
        const destination = map.catalog.getPlace(destinationId)
        if (!origin || !destination) {
          bad.push(`${where}: 无法解析 origin/destination place`)
          return
        }
        try {
          const ctx = createNavigationConditionContext({
            base,
            traveler,
            origin,
            destination,
            atMinutes,
          })
          const r = conditionEngine.evaluate(expr, ctx)
          if (typeof r !== 'boolean') bad.push(`${where}: ${expr} -> 非布尔 ${typeof r}`)
        } catch (err) {
          bad.push(`${where}: ${expr} -> ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      for (const e of map.graph.edges()) {
        if (e.condition) evalNavigation(e.condition, `地图边 ${e.id}`, e.from, e.to)
      }
      for (const place of map.catalog.placeMap.values()) {
        if (!place.accessCondition) continue
        const incoming = map.graph.edges().find(edge => edge.to === place.id)
        evalNavigation(place.accessCondition, `地点 ${place.id}.access_condition`, incoming?.from ?? place.id, place.id)
      }
    }
    expect(bad.slice(0, 20)).toEqual([])
  })

  it('天赋/状态效果/能力 condition 全部可求值', () => {
    const bad: string[] = []
    for (const [id, def] of Object.entries(getTalents())) {
      if (def.gain?.condition) evalCond(def.gain.condition, `天赋 ${id}.gain`, bad)
      for (const m of def.modifiers ?? []) {
        if (m.condition) evalCond(m.condition, `天赋 ${id}.modifier`, bad)
      }
    }
    for (const [id, def] of Object.entries(getAbilities() ?? {})) {
      if (def.condition) evalCond(def.condition, `能力 ${id}`, bad)
    }
    expect(bad.slice(0, 20)).toEqual([])
  })

  it('NPC AI 目标 condition/premises 全部可求值', () => {
    const bad: string[] = []
    for (const t of getAiTargets()) {
      if (t.condition) evalCond(t.condition, `AI 目标 ${t.id}`, bad)
      evalPremises(t.premises, `AI 目标 ${t.id}`, bad)
    }
    expect(bad.slice(0, 20)).toEqual([])
  })

  it('随机事件 condition/premises 全部可求值', () => {
    const bad: string[] = []
    for (const ev of mod.events ?? []) {
      if (ev.condition) evalCond(ev.condition, `事件 ${ev.id}`, bad)
      evalPremises(ev.premises, `事件 ${ev.id}`, bad)
    }
    expect(bad.slice(0, 20)).toEqual([])
  })

  it('判定修正 condition 全部可求值', () => {
    const bad: string[] = []
    const adjustments = getHConfig()?.judge?.adjustments as Record<string, { condition: string }[]> | undefined
    if (adjustments) {
      for (const [judgeClass, entries] of Object.entries(adjustments)) {
        for (const entry of entries) {
          if (entry.condition) evalCond(entry.condition, `判定修正 ${judgeClass}`, bad)
        }
      }
    }
    expect(bad.slice(0, 20)).toEqual([])
  })

  it('待激活角色 spawn_condition 全部可求值', () => {
    const bad: string[] = []
    for (const s of mod.pendingSpawns ?? []) {
      if (s.condition) evalCond(s.condition, `待激活角色 ${s.id}`, bad)
    }
    expect(bad.slice(0, 20)).toEqual([])
  })
})
