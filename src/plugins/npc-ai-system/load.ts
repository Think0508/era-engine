// AI 定义加载（owner: npc-ai-system）：ai-targets / ai-behaviors / ai-work / ai-entertainment / npc spawns。
// 2026-12-10：行为/工种/娱乐定义从 core/mod-parse/runtime-data.ts 迁入；npc.toml spawns 从 core/mod-parse/characters.ts 迁入。
import { errorReporter } from '../../core/error-reporter'
import { getDefinition } from '../../core/definition-registry'
import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'
import type { AITargetDef, BehaviorSpec, EntertainmentTypeDef, NpcSpawn, WorkTypeDef } from './types'

export function loadAiTargets(rawTomlMap: RawTomlMap): AITargetDef[] {
  const aiTargets: AITargetDef[] = []
  for (const path of Object.keys(rawTomlMap)) {
    if (!path.endsWith('/ai-targets.toml')) continue
    const data = parseFile(path, rawTomlMap[path])
    const targets = (data.targets as AITargetDef[]) ?? []
    for (const t of targets) {
      if (!t?.id) {
        errorReporter.report({ source: 'npc-ai-system', severity: 'error', file: path, message: 'ai-targets.toml 目标缺少 id 字段，跳过' })
        continue
      }
      if (aiTargets.some(existing => existing.id === t.id)) {
        errorReporter.report({ source: 'npc-ai-system', severity: 'warning', file: path, message: `AI 目标 id '${t.id}' 重复，后者覆盖` })
        aiTargets.splice(aiTargets.findIndex(e => e.id === t.id), 1)
      }
      aiTargets.push(t)
    }
  }
  return aiTargets
}

/** 当前 mod 的 AI 目标表（注册表单一来源）。 */
export function getAiTargets(): AITargetDef[] {
  return getDefinition<AITargetDef[]>('ai_target') ?? []
}

export function loadAiBehaviors(rawTomlMap: RawTomlMap, modName: string): Record<string, BehaviorSpec> {
  return createLoadMerged(rawTomlMap, modName)<Record<string, BehaviorSpec>>('ai-behaviors.toml', 'behaviors') ?? {}
}

export function loadAiWorkTypes(rawTomlMap: RawTomlMap, modName: string): Record<string, WorkTypeDef> {
  return createLoadMerged(rawTomlMap, modName)<Record<string, WorkTypeDef>>('ai-work.toml', 'work_types') ?? {}
}

export function loadAiEntertainmentTypes(rawTomlMap: RawTomlMap, modName: string): Record<string, EntertainmentTypeDef> {
  return createLoadMerged(rawTomlMap, modName)<Record<string, EntertainmentTypeDef>>('ai-entertainment.toml', 'entertainment_types') ?? {}
}

export function getAiBehaviors(): Record<string, BehaviorSpec> {
  return getDefinition<Record<string, BehaviorSpec>>('ai_behavior') ?? {}
}

export function getAiWorkTypes(): Record<string, WorkTypeDef> {
  return getDefinition<Record<string, WorkTypeDef>>('ai_work_type') ?? {}
}

export function getAiEntertainmentTypes(): Record<string, EntertainmentTypeDef> {
  return getDefinition<Record<string, EntertainmentTypeDef>>('ai_entertainment_type') ?? {}
}

/** npc.toml [[spawns]]（路人模板）——当前 mod 的 spawn 定义。 */
export function loadNpcSpawns(rawTomlMap: RawTomlMap, modName: string): NpcSpawn[] {
  const npcPath = `/mods/${modName}/characters/npc.toml`
  if (!(npcPath in rawTomlMap)) return []
  const data = parseFile(npcPath, rawTomlMap[npcPath])
  return (data.spawns as NpcSpawn[]) ?? []
}

export function getNpcSpawns(): NpcSpawn[] {
  return getDefinition<NpcSpawn[]>('npc_spawn') ?? []
}
