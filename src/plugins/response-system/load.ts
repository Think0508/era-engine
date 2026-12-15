import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import type { ResponseDefinitions, ResponseStateRules } from './types'

const TOP_LEVEL_KEYS = ['state'] as const
const STATE_KEYS = ['pain', 'comfort', 'arousal', 'acceptance'] as const
const ACCEPTANCE_KEYS = ['encourage', 'accept', 'endure'] as const

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function responseLayerPaths(rawTomlMap: RawTomlMap, modName: string): string[] {
  return Object.keys(rawTomlMap).filter(
    path => path.endsWith('/response.toml') || path === `/mods/${modName}/definitions/response.toml`,
  )
}

function validateRawLayers(rawTomlMap: RawTomlMap, modName: string): boolean {
  let hasState = false
  for (const path of responseLayerPaths(rawTomlMap, modName)) {
    const data = parseFile(path, rawTomlMap[path]) as unknown
    if (!isPlainObject(data)) {
      throw new Error(`response.toml: 顶层必须是表（对象）：${path}`)
    }
    for (const key of Object.keys(data)) {
      if (!(TOP_LEVEL_KEYS as readonly string[]).includes(key)) {
        if (key === 'families') {
          throw new Error(
            `response.toml: 含已移除字段 'families'（行动家族已迁入 interaction-system 域规则包 schema v3；response.toml 只保留 [state]）`,
          )
        }
        throw new Error(`response.toml: 含未知顶层字段 '${key}'（仅支持 ${TOP_LEVEL_KEYS.join('/')}）`)
      }
    }
    if (data.state === undefined) continue
    if (!isPlainObject(data.state)) {
      throw new Error('response.toml: state 必须是表（对象）')
    }
    hasState = true
  }
  return hasState
}

function parseStateNumberTable(value: unknown, fieldPath: string): Record<string, number> {
  if (!isPlainObject(value)) {
    throw new Error(`response.toml: ${fieldPath} 必须是表（对象）`)
  }
  const result: Record<string, number> = {}
  for (const [key, item] of Object.entries(value)) {
    if (!isFiniteNumber(item)) {
      throw new Error(`response.toml: ${fieldPath}."${key}" 必须是有限数字`)
    }
    result[key] = item
  }
  return result
}

function parseStateRules(rawState: Record<string, unknown>): ResponseStateRules {
  for (const key of Object.keys(rawState)) {
    if (!(STATE_KEYS as readonly string[]).includes(key)) {
      throw new Error(
        `response.toml: state 含未知字段 '${key}'（仅支持 pain/comfort/arousal/acceptance）`,
      )
    }
  }

  const pain = parseStateNumberTable(rawState.pain, 'state.pain')
  const comfort = parseStateNumberTable(rawState.comfort, 'state.comfort')
  const arousal = parseStateNumberTable(rawState.arousal, 'state.arousal')

  const rawAcceptance = rawState.acceptance
  if (!isPlainObject(rawAcceptance)) {
    throw new Error('response.toml: state.acceptance 必须是表（对象）')
  }
  for (const key of Object.keys(rawAcceptance)) {
    if (!(ACCEPTANCE_KEYS as readonly string[]).includes(key)) {
      throw new Error(
        `response.toml: state.acceptance 含未知字段 '${key}'（仅支持 encourage/accept/endure）`,
      )
    }
  }
  const acceptance = { encourage: 0, accept: 0, endure: 0 }
  for (const key of ACCEPTANCE_KEYS) {
    const value = rawAcceptance[key]
    if (!isFiniteNumber(value)) {
      throw new Error(`response.toml: state.acceptance.${key} 必须是有限数字`)
    }
    acceptance[key] = value
  }
  if (!(acceptance.encourage > acceptance.accept && acceptance.accept > acceptance.endure)) {
    throw new Error('response.toml: state.acceptance 阈值必须满足 encourage > accept > endure')
  }

  return { pain, comfort, arousal, acceptance }
}

export function loadResponseDefinitions(rawTomlMap: RawTomlMap, modName: string): ResponseDefinitions {
  const hasState = validateRawLayers(rawTomlMap, modName)
  if (!hasState) {
    throw new Error('response.toml: state 必须是表（对象）')
  }
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const rawState = loadMerged<unknown>('response.toml', 'state')
  if (!isPlainObject(rawState)) {
    throw new Error('response.toml: state 必须是表（对象）')
  }
  return { state: parseStateRules(rawState) }
}

export function getResponseDefinitions(): ResponseDefinitions {
  const defs = getDefinition<ResponseDefinitions>('response')
  if (!defs) throw new Error('response 定义尚未加载（缺少 response.toml）')
  return defs
}
