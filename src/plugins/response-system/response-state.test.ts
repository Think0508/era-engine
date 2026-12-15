import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { __clearResettables, listResettables, resetRuntime } from '../../core/runtime-registry'
import {
  clearGameStateProviders,
  getGameStateProviders,
  type GameStateProvider,
} from '../../core/save-system'
import type { PluginContext } from '../../core/types'
import type { EvaluationProfile } from '../evaluation-system/types'
import { deriveResponseStateValues } from './derive'
import { onEnable, onLoad } from './index'
import { loadResponseDefinitions } from './load'
import {
  clearResponseStates,
  getResponseState,
  listResponseStates,
  normalizeResponseState,
  restoreResponseStates,
  serializeResponseStates,
  setResponseState,
} from './state'
import type {
  AcceptanceLevel,
  ExternalDisplay,
  ResponseDefinitions,
  ResponseState,
  ResponseStateInput,
  ResponseStateRules,
  ResponseStateValues,
  SelfAwarenessLevel,
} from './types'

const DEFAULT_PATH = '/src/plugins/response-system/data/default/response.toml'

function defaultRaw(): string {
  return readFileSync('src/plugins/response-system/data/default/response.toml', 'utf8')
}

function loadDefaults(): ResponseDefinitions {
  return loadResponseDefinitions({ [DEFAULT_PATH]: defaultRaw() }, 'x')
}

function loadRaw(raw: string): ResponseDefinitions {
  return loadResponseDefinitions({ [DEFAULT_PATH]: raw }, 'x')
}

const DEFAULT_STATE: ResponseStateRules = {
  pain: { threat_loss: 0.4, norm_conflict: 0.4, social_face: 0.2 },
  comfort: { attachment_love: 0.5, agency: 0.3, curiosity_opportunity: 0.2 },
  arousal: { arousal: 1 },
  acceptance: { encourage: 50, accept: 20, endure: -10 },
}

const VALID_FAMILIES = `[families.tease]
base = 1
threshold = 10
`

const VALID_STATE_BODY = `pain = { a = 1 }
comfort = { b = 2 }
arousal = { c = 3 }`

const VALID_ACCEPTANCE_BODY = `encourage = 50
accept = 20
endure = -10`

function stateRaw(
  stateBody = VALID_STATE_BODY,
  acceptanceBody: string | null = VALID_ACCEPTANCE_BODY,
): string {
  const acceptance = acceptanceBody === null ? '' : `\n[state.acceptance]\n${acceptanceBody}\n`
  return `${VALID_FAMILIES}\n[state]\n${stateBody}\n${acceptance}`
}

function expectLoadErrorFor(raw: string, ...fragments: string[]): void {
  let message: string | undefined
  try {
    loadRaw(raw)
  } catch (err) {
    message = err instanceof Error ? err.message : String(err)
  }
  expect(message).toBeDefined()
  expect(message!.startsWith('response.toml: ')).toBe(true)
  for (const fragment of fragments) {
    expect(message).toContain(fragment)
  }
}

function expectStateLoadError(raw: string, ...fragments: string[]): void {
  expectLoadErrorFor(raw, ...fragments)
}

function expectStateError(input: unknown, ...fragments: string[]): void {
  let message: string | undefined
  try {
    normalizeResponseState(input)
  } catch (err) {
    message = err instanceof Error ? err.message : String(err)
  }
  expect(message).toBeDefined()
  expect(message!.startsWith('response: ')).toBe(true)
  for (const fragment of fragments) {
    expect(message).toContain(fragment)
  }
}

function profile(overrides: Partial<EvaluationProfile> = {}): EvaluationProfile {
  return {
    eventId: 'ev1',
    characterId: 'a',
    counterpartId: 'b',
    dimensions: {},
    missingTraits: [],
    missingContexts: [],
    evidence: [],
    ...overrides,
  }
}

function defaultDims(overrides: Record<string, number> = {}): Record<string, number> {
  return {
    threat_loss: 0,
    norm_conflict: 0,
    social_face: 0,
    attachment_love: 0,
    agency: 0,
    curiosity_opportunity: 0,
    arousal: 0,
    ...overrides,
  }
}

const TASK5_DIMS = {
  threat_loss: 45,
  norm_conflict: 5,
  social_face: 21,
  attachment_love: 58,
  agency: 57,
  curiosity_opportunity: 80,
  arousal: 58,
}

const SIMPLE_RULES: ResponseStateRules = {
  pain: { p: 1 },
  comfort: { c: 1 },
  arousal: { a: 1 },
  acceptance: { encourage: 50, accept: 20, endure: -10 },
}

function simpleProfile(p: number, c: number, a: number): EvaluationProfile {
  return profile({ dimensions: { p, c, a } })
}

function stateInput(overrides: Partial<ResponseStateInput> = {}): ResponseStateInput {
  return {
    characterId: 'wife',
    targetId: 'husband',
    sourceEventId: 'ev1',
    pain: 24,
    comfort: 62,
    arousal: 58,
    acceptance: 'accept',
    selfAwareness: 'recognized',
    externalDisplay: 'hint',
    ...overrides,
  }
}

function expectedState(overrides: Partial<ResponseState> = {}): ResponseState {
  return {
    characterId: 'wife',
    targetId: 'husband',
    sourceEventId: 'ev1',
    pain: 24,
    comfort: 62,
    arousal: 58,
    acceptance: 'accept',
    selfAwareness: 'recognized',
    externalDisplay: 'hint',
    ...overrides,
  }
}

interface Calls {
  namespaces: string[]
  evaluate: Array<[string, string, string | undefined]>
  traitGet: Array<[string, string]>
}

interface StateApi {
  getOptions: (characterId: string, eventId: string, counterpartId?: string) => unknown
  deriveState: (characterId: string, eventId: string, counterpartId?: string) => ResponseState
  setState: (input: ResponseStateInput) => ResponseState
  getState: (characterId: string, targetId?: string | null) => ResponseState | null
  listStates: (characterId?: string) => ResponseState[]
}

function enablePlugin(options: {
  evaluate?: (eventId: string, characterId: string, counterpartId?: string) => EvaluationProfile
  traitGet?: (charId: string, role: string) => number | null
} = {}): { api: StateApi; calls: Calls } {
  const calls: Calls = { namespaces: [], evaluate: [], traitGet: [] }
  let registered: Record<string, unknown> = {}
  const ctx = {
    api: {
      bindSync: (namespace: string) => {
        calls.namespaces.push(namespace)
        if (namespace === 'evaluation') {
          return {
            evaluate: (eventId: string, characterId: string, counterpartId?: string) => {
              calls.evaluate.push([eventId, characterId, counterpartId])
              if (options.evaluate) return options.evaluate(eventId, characterId, counterpartId)
              return profile({ eventId, characterId, counterpartId: counterpartId ?? null })
            },
          }
        }
        if (namespace === 'trait') {
          return {
            get: (charId: string, role: string) => {
              calls.traitGet.push([charId, role])
              return options.traitGet ? options.traitGet(charId, role) : null
            },
          }
        }
        if (namespace === 'event-fact') {
          return {
            record: () => {
              throw new Error('测试未预期 event-fact.record')
            },
            nextId: () => {
              throw new Error('测试未预期 event-fact.nextId')
            },
          }
        }
        throw new Error(`测试未预期的 namespace '${namespace}'`)
      },
      register: (namespace: string, methods: Record<string, unknown>) => {
        if (namespace === 'response') registered = methods
      },
    },
  } as unknown as PluginContext
  onEnable(ctx)
  return { api: registered as unknown as StateApi, calls }
}

function getProvider(): GameStateProvider {
  const provider = getGameStateProviders().find(item => item.id === 'response-system')
  if (!provider) throw new Error('测试前置失败：缺少 response-system provider')
  return provider
}

describe('response-system state', () => {
  beforeEach(() => {
    clearResponseStates()
  })

  describe('load [state]', () => {
    it('默认 response.toml 加载完整 state 规则', () => {
      const loaded = loadDefaults()
      expect(loaded.state).toEqual(DEFAULT_STATE)
    })

    it('自定义最小 [state] 加载成功', () => {
      const loaded = loadRaw(stateRaw())
      expect(loaded.state).toEqual({
        pain: { a: 1 },
        comfort: { b: 2 },
        arousal: { c: 3 },
        acceptance: { encourage: 50, accept: 20, endure: -10 },
      })
    })

    it('mod 层 [state] 按子表深合并覆盖默认规则', () => {
      const loaded = loadResponseDefinitions({
        [DEFAULT_PATH]: defaultRaw(),
        '/mods/my-mod/definitions/response.toml': `[state.pain]
threat_loss = 0.9

[state.acceptance]
encourage = 60
`,
      }, 'my-mod')
      expect(loaded.state).toEqual({
        pain: { threat_loss: 0.9, norm_conflict: 0.4, social_face: 0.2 },
        comfort: { attachment_love: 0.5, agency: 0.3, curiosity_opportunity: 0.2 },
        arousal: { arousal: 1 },
        acceptance: { encourage: 60, accept: 20, endure: -10 },
      })
    })

    it('[state] 必填且必须为对象', () => {
      expectStateLoadError(VALID_FAMILIES, 'state 必须是表（对象）')
      expectStateLoadError(`state = "bad"\n${VALID_FAMILIES}`, 'state 必须是表（对象）')
      expectStateLoadError(`state = []\n${VALID_FAMILIES}`, 'state 必须是表（对象）')
      expectStateLoadError(`state = 5\n${VALID_FAMILIES}`, 'state 必须是表（对象）')
    })

    it('[state] 只允许 pain/comfort/arousal/acceptance 字段', () => {
      expectStateLoadError(
        stateRaw(`foo = 1\n${VALID_STATE_BODY}`),
        "state 含未知字段 'foo'",
        'pain/comfort/arousal/acceptance',
      )
    })

    it('pain/comfort/arousal 必须为对象且值为有限数字', () => {
      expectStateLoadError(
        stateRaw(`pain = 5\ncomfort = { b = 2 }\narousal = { c = 3 }`),
        'state.pain 必须是表（对象）',
      )
      expectStateLoadError(
        stateRaw(`pain = [1, 2]\ncomfort = { b = 2 }\narousal = { c = 3 }`),
        'state.pain 必须是表（对象）',
      )
      expectStateLoadError(
        stateRaw(`pain = { a = "1" }\ncomfort = { b = 2 }\narousal = { c = 3 }`),
        'state.pain."a" 必须是有限数字',
      )
      expectStateLoadError(
        stateRaw(`pain = { a = inf }\ncomfort = { b = 2 }\narousal = { c = 3 }`),
        'state.pain."a" 必须是有限数字',
      )
      expectStateLoadError(
        stateRaw(`pain = { a = nan }\ncomfort = { b = 2 }\narousal = { c = 3 }`),
        'state.pain."a" 必须是有限数字',
      )
      expectStateLoadError(
        stateRaw(`pain = { a = 1 }\ncomfort = { b = "2" }\narousal = { c = 3 }`),
        'state.comfort."b" 必须是有限数字',
      )
      expectStateLoadError(
        stateRaw(`pain = { a = 1 }\ncomfort = { b = 2 }\narousal = { c = nan }`),
        'state.arousal."c" 必须是有限数字',
      )
      expectStateLoadError(
        stateRaw(`comfort = { b = 2 }\narousal = { c = 3 }`),
        'state.pain 必须是表（对象）',
      )
      expectStateLoadError(
        stateRaw(`pain = { a = 1 }\narousal = { c = 3 }`),
        'state.comfort 必须是表（对象）',
      )
      expectStateLoadError(
        stateRaw(`pain = { a = 1 }\ncomfort = { b = 2 }`),
        'state.arousal 必须是表（对象）',
      )
    })

    it('state.acceptance 必须为对象，只允许 encourage/accept/endure 有限数字', () => {
      expectStateLoadError(
        stateRaw(VALID_STATE_BODY, null),
        'state.acceptance 必须是表（对象）',
      )
      expectStateLoadError(
        stateRaw(`${VALID_STATE_BODY}\nacceptance = 5`, null),
        'state.acceptance 必须是表（对象）',
      )
      expectStateLoadError(
        stateRaw(`${VALID_STATE_BODY}\nacceptance = []`, null),
        'state.acceptance 必须是表（对象）',
      )
      expectStateLoadError(
        stateRaw(VALID_STATE_BODY, `${VALID_ACCEPTANCE_BODY}\nfoo = 1`),
        "state.acceptance 含未知字段 'foo'",
        'encourage/accept/endure',
      )
      expectStateLoadError(
        stateRaw(VALID_STATE_BODY, 'encourage = 50\naccept = 20'),
        'state.acceptance.endure 必须是有限数字',
      )
      expectStateLoadError(
        stateRaw(VALID_STATE_BODY, 'accept = 20\nendure = -10'),
        'state.acceptance.encourage 必须是有限数字',
      )
      expectStateLoadError(
        stateRaw(VALID_STATE_BODY, 'encourage = 50\nendure = -10'),
        'state.acceptance.accept 必须是有限数字',
      )
      expectStateLoadError(
        stateRaw(VALID_STATE_BODY, 'encourage = inf\naccept = 20\nendure = -10'),
        'state.acceptance.encourage 必须是有限数字',
      )
      expectStateLoadError(
        stateRaw(VALID_STATE_BODY, 'encourage = 50\naccept = nan\nendure = -10'),
        'state.acceptance.accept 必须是有限数字',
      )
      expectStateLoadError(
        stateRaw(VALID_STATE_BODY, 'encourage = 50\naccept = 20\nendure = "x"'),
        'state.acceptance.endure 必须是有限数字',
      )
    })

    it('state.acceptance 阈值必须严格递减 encourage > accept > endure', () => {
      const fragment = 'encourage > accept > endure'
      expectStateLoadError(
        stateRaw(VALID_STATE_BODY, 'encourage = 20\naccept = 20\nendure = -10'),
        fragment,
      )
      expectStateLoadError(
        stateRaw(VALID_STATE_BODY, 'encourage = 50\naccept = 20\nendure = 20'),
        fragment,
      )
      expectStateLoadError(
        stateRaw(VALID_STATE_BODY, 'encourage = 10\naccept = 20\nendure = -10'),
        fragment,
      )
      expectStateLoadError(
        stateRaw(VALID_STATE_BODY, 'encourage = 50\naccept = -20\nendure = -10'),
        fragment,
      )
    })
  })

  describe('deriveResponseStateValues', () => {
    it('默认规则：精确求和、四舍五入、clamp 与阈值', () => {
      const result = deriveResponseStateValues(
        profile({ dimensions: TASK5_DIMS }),
        loadDefaults().state,
      )
      expect(result).toEqual({
        pain: 24,
        comfort: 62,
        arousal: 58,
        acceptance: 'accept',
        selfAwareness: 'unknown',
        externalDisplay: 'unspoken',
      })
    })

    it('四舍五入与 clamp 0..100', () => {
      expect(deriveResponseStateValues(simpleProfile(24.4, 0, 0), SIMPLE_RULES).pain).toBe(24)
      expect(deriveResponseStateValues(simpleProfile(24.5, 0, 0), SIMPLE_RULES).pain).toBe(25)
      expect(deriveResponseStateValues(simpleProfile(24.6, 0, 0), SIMPLE_RULES).pain).toBe(25)
      expect(deriveResponseStateValues(simpleProfile(-5, 0, 0), SIMPLE_RULES).pain).toBe(0)
      expect(deriveResponseStateValues(simpleProfile(0, 120, 0), SIMPLE_RULES).comfort).toBe(100)
      expect(deriveResponseStateValues(simpleProfile(0, 100, 0), SIMPLE_RULES).comfort).toBe(100)
      expect(deriveResponseStateValues(simpleProfile(0, 0, 100.4), SIMPLE_RULES).arousal).toBe(100)
    })

    it('acceptance 阈值边界：50/20/-10/-11 与差一值', () => {
      const rules = DEFAULT_STATE

      const encourage = deriveResponseStateValues(
        profile({ dimensions: defaultDims({ attachment_love: 100 }) }),
        rules,
      )
      expect(encourage).toMatchObject({ pain: 0, comfort: 50, acceptance: 'encourage' })

      const justBelowEncourage = deriveResponseStateValues(
        profile({ dimensions: defaultDims({ attachment_love: 98 }) }),
        rules,
      )
      expect(justBelowEncourage).toMatchObject({ pain: 0, comfort: 49, acceptance: 'accept' })

      const accept = deriveResponseStateValues(
        profile({ dimensions: defaultDims({ attachment_love: 40 }) }),
        rules,
      )
      expect(accept).toMatchObject({ pain: 0, comfort: 20, acceptance: 'accept' })

      const justBelowAccept = deriveResponseStateValues(
        profile({ dimensions: defaultDims({ attachment_love: 38 }) }),
        rules,
      )
      expect(justBelowAccept).toMatchObject({ pain: 0, comfort: 19, acceptance: 'endure' })

      const endure = deriveResponseStateValues(
        profile({ dimensions: defaultDims({ threat_loss: 25 }) }),
        rules,
      )
      expect(endure).toMatchObject({ pain: 10, comfort: 0, acceptance: 'endure' })

      const oppose = deriveResponseStateValues(
        profile({ dimensions: defaultDims({ threat_loss: 27.5 }) }),
        rules,
      )
      expect(oppose).toMatchObject({ pain: 11, comfort: 0, acceptance: 'oppose' })
    })

    it('缺失或非法评价维度抛精确错误', () => {
      const rules: ResponseStateRules = {
        pain: { absent: 1 },
        comfort: {},
        arousal: {},
        acceptance: { encourage: 50, accept: 20, endure: -10 },
      }
      expect(() => deriveResponseStateValues(profile({ dimensions: {} }), rules))
        .toThrow("response: 响应状态 'pain' 引用的评价维度 'absent' 不存在/非法")

      const badValues: unknown[] = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '10']
      for (const bad of badValues) {
        const comfortRules: ResponseStateRules = {
          pain: {},
          comfort: { bad_dim: 1 },
          arousal: {},
          acceptance: { encourage: 50, accept: 20, endure: -10 },
        }
        expect(() =>
          deriveResponseStateValues(
            profile({ dimensions: { bad_dim: bad as number } }),
            comfortRules,
          ),
        ).toThrow("response: 响应状态 'comfort' 引用的评价维度 'bad_dim' 不存在/非法")
      }

      const arousalRules: ResponseStateRules = {
        pain: {},
        comfort: {},
        arousal: { missing_arousal: 1 },
        acceptance: { encourage: 50, accept: 20, endure: -10 },
      }
      expect(() => deriveResponseStateValues(profile({ dimensions: {} }), arousalRules))
        .toThrow("response: 响应状态 'arousal' 引用的评价维度 'missing_arousal' 不存在/非法")
    })

    it('权重 0 跳过有效维度，但缺失或非法维度仍抛错', () => {
      const rules: ResponseStateRules = {
        pain: { zero_weight: 0, threat_loss: 0.4 },
        comfort: { attachment_love: 1 },
        arousal: {},
        acceptance: { encourage: 50, accept: 20, endure: -10 },
      }
      const result = deriveResponseStateValues(
        profile({
          dimensions: {
            zero_weight: 100,
            threat_loss: 25,
            attachment_love: 30,
          },
        }),
        rules,
      )
      expect(result).toEqual({
        pain: 10,
        comfort: 30,
        arousal: 0,
        acceptance: 'accept',
        selfAwareness: 'unknown',
        externalDisplay: 'unspoken',
      })

      const missingRules: ResponseStateRules = {
        pain: { missing_zero: 0 },
        comfort: {},
        arousal: {},
        acceptance: { encourage: 50, accept: 20, endure: -10 },
      }
      expect(() => deriveResponseStateValues(profile({ dimensions: {} }), missingRules))
        .toThrow("response: 响应状态 'pain' 引用的评价维度 'missing_zero' 不存在/非法")

      const invalidRules: ResponseStateRules = {
        pain: { invalid_zero: 0 },
        comfort: {},
        arousal: {},
        acceptance: { encourage: 50, accept: 20, endure: -10 },
      }
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '10']) {
        expect(() =>
          deriveResponseStateValues(
            profile({ dimensions: { invalid_zero: bad as number } }),
            invalidRules,
          ),
        ).toThrow("response: 响应状态 'pain' 引用的评价维度 'invalid_zero' 不存在/非法")
      }
    })

    it('overrides 合并并校验枚举/范围，不修改输入', () => {
      const evaluation = profile({ dimensions: TASK5_DIMS })
      const rules = loadDefaults().state
      const rulesSnapshot = JSON.parse(JSON.stringify(rules))
      const evaluationSnapshot = JSON.parse(JSON.stringify(evaluation))

      const overridden = deriveResponseStateValues(evaluation, rules, {
        selfAwareness: 'recognized',
        externalDisplay: 'hint',
      })
      expect(overridden).toEqual({
        pain: 24,
        comfort: 62,
        arousal: 58,
        acceptance: 'accept',
        selfAwareness: 'recognized',
        externalDisplay: 'hint',
      })

      const numericAndAcceptance = deriveResponseStateValues(evaluation, rules, {
        pain: 30,
        acceptance: 'encourage',
      })
      expect(numericAndAcceptance).toEqual({
        pain: 30,
        comfort: 62,
        arousal: 58,
        acceptance: 'encourage',
        selfAwareness: 'unknown',
        externalDisplay: 'unspoken',
      })

      const painOnly = deriveResponseStateValues(evaluation, rules, { pain: 30 })
      expect(painOnly.acceptance).toBe('accept')
      expect(painOnly.pain).toBe(30)

      const painful = deriveResponseStateValues(evaluation, rules, { pain: 80 })
      expect(painful).toEqual({
        pain: 80,
        comfort: 62,
        arousal: 58,
        acceptance: 'oppose',
        selfAwareness: 'unknown',
        externalDisplay: 'unspoken',
      })

      const explicitAcceptance = deriveResponseStateValues(evaluation, rules, {
        pain: 80,
        acceptance: 'encourage',
      })
      expect(explicitAcceptance).toEqual({
        pain: 80,
        comfort: 62,
        arousal: 58,
        acceptance: 'encourage',
        selfAwareness: 'unknown',
        externalDisplay: 'unspoken',
      })

      expect(JSON.parse(JSON.stringify(rules))).toEqual(rulesSnapshot)
      expect(JSON.parse(JSON.stringify(evaluation))).toEqual(evaluationSnapshot)
      expect(overridden).not.toBe(numericAndAcceptance)
      expect(deriveResponseStateValues(evaluation, rules)).not.toBe(
        deriveResponseStateValues(evaluation, rules),
      )
    })

    it('overrides 非对象或未知键抛错', () => {
      const evaluation = profile({ dimensions: TASK5_DIMS })
      const rules = DEFAULT_STATE
      for (const bad of [null, [], 'x', 42]) {
        expect(() =>
          deriveResponseStateValues(evaluation, rules, bad as unknown as Partial<ResponseStateValues>),
        ).toThrow('response: 状态覆盖必须是对象')
      }
      expect(() =>
        deriveResponseStateValues(evaluation, rules, { foo: 1 } as unknown as Partial<ResponseStateValues>),
      ).toThrow("response: 状态覆盖含未知字段 'foo'")
      expect(() =>
        deriveResponseStateValues(evaluation, rules, { extra: undefined } as unknown as Partial<ResponseStateValues>),
      ).toThrow("response: 状态覆盖含未知字段 'extra'")
    })

    it('overrides 非法数值或枚举抛明确错误', () => {
      const evaluation = profile({ dimensions: TASK5_DIMS })
      const rules = DEFAULT_STATE
      const numericFields = ['pain', 'comfort', 'arousal'] as const
      const badNumbers: unknown[] = [-1, 100.1, 101, Number.NaN, Number.POSITIVE_INFINITY, '30', null]
      for (const field of numericFields) {
        for (const bad of badNumbers) {
          expect(() =>
            deriveResponseStateValues(evaluation, rules, {
              [field]: bad,
            } as unknown as Partial<ResponseStateValues>),
          ).toThrow(`response: 状态覆盖 ${field} 必须是 0..100 的有限数字`)
        }
      }

      const acceptanceValues: unknown[] = ['maybe', '', undefined, null, 123]
      for (const bad of acceptanceValues) {
        expect(() =>
          deriveResponseStateValues(evaluation, rules, {
            acceptance: bad,
          } as unknown as Partial<ResponseStateValues>),
        ).toThrow(`response: 状态覆盖 acceptance '${String(bad)}' 非法`)
      }

      const selfAwarenessValues: unknown[] = ['aware', '', undefined, null, 1]
      for (const bad of selfAwarenessValues) {
        expect(() =>
          deriveResponseStateValues(evaluation, rules, {
            selfAwareness: bad,
          } as unknown as Partial<ResponseStateValues>),
        ).toThrow(`response: 状态覆盖 selfAwareness '${String(bad)}' 非法`)
      }

      const externalValues: unknown[] = ['shown', '', undefined, null, 1]
      for (const bad of externalValues) {
        expect(() =>
          deriveResponseStateValues(evaluation, rules, {
            externalDisplay: bad,
          } as unknown as Partial<ResponseStateValues>),
        ).toThrow(`response: 状态覆盖 externalDisplay '${String(bad)}' 非法`)
      }
    })
  })

  describe('normalizeResponseState', () => {
    it('规范化字符串 trim、缺省为 null 并忽略额外字段', () => {
      const normalized = normalizeResponseState({
        characterId: '  wife  ',
        targetId: '  husband ',
        sourceEventId: ' action:1 ',
        pain: 0,
        comfort: 100,
        arousal: 50.5,
        acceptance: 'encourage' as AcceptanceLevel,
        selfAwareness: 'denied' as SelfAwarenessLevel,
        externalDisplay: 'state' as ExternalDisplay,
        extra: 'ignored',
      })
      expect(normalized).toEqual({
        characterId: 'wife',
        targetId: 'husband',
        sourceEventId: 'action:1',
        pain: 0,
        comfort: 100,
        arousal: 50.5,
        acceptance: 'encourage',
        selfAwareness: 'denied',
        externalDisplay: 'state',
      })

      const minimal = normalizeResponseState({
        characterId: ' a ',
        pain: 1,
        comfort: 2,
        arousal: 3,
        acceptance: 'oppose',
        selfAwareness: 'unknown',
        externalDisplay: 'unspoken',
      })
      expect(minimal).toEqual({
        characterId: 'a',
        targetId: null,
        sourceEventId: null,
        pain: 1,
        comfort: 2,
        arousal: 3,
        acceptance: 'oppose',
        selfAwareness: 'unknown',
        externalDisplay: 'unspoken',
      })

      const withNull = normalizeResponseState(stateInput({
        targetId: null,
        sourceEventId: null,
      }))
      expect(withNull.targetId).toBeNull()
      expect(withNull.sourceEventId).toBeNull()
      expect(minimal).not.toBe(withNull)
    })

    it('输入非对象或字段缺失/类型错误抛 response: 前缀错误', () => {
      for (const bad of [undefined, null, 'x', 123, []]) {
        expectStateError(bad, '响应状态必须是对象')
      }
      const base = stateInput()
      for (const bad of [undefined, '', '   ', 123, null]) {
        expectStateError({ ...base, characterId: bad }, 'characterId 必须是非空字符串')
      }
      for (const bad of ['', '   ', 123, {}, true]) {
        expectStateError({ ...base, targetId: bad }, 'targetId 必须是非空字符串或 null')
        expectStateError({ ...base, sourceEventId: bad }, 'sourceEventId 必须是非空字符串或 null')
      }
    })

    it('数值必须为 0..100 有限数字，枚举必须合法', () => {
      const base = stateInput()
      for (const field of ['pain', 'comfort', 'arousal'] as const) {
        const badValues: unknown[] = [undefined, -1, 100.1, 101, Number.NaN, Number.POSITIVE_INFINITY, '50', null]
        for (const bad of badValues) {
          expectStateError({ ...base, [field]: bad }, `${field} 必须是 0..100 的有限数字`)
        }
      }

      for (const bad of ['maybe', '', 'ACCEPT', undefined, null, 1]) {
        expectStateError({ ...base, acceptance: bad }, `acceptance '${String(bad)}' 非法`)
      }
      for (const bad of ['aware', '', 'UNKNOWN', undefined, null, 1]) {
        expectStateError({ ...base, selfAwareness: bad }, `selfAwareness '${String(bad)}' 非法`)
      }
      for (const bad of ['shown', '', 'HINT', undefined, null, 1]) {
        expectStateError({ ...base, externalDisplay: bad }, `externalDisplay '${String(bad)}' 非法`)
      }
    })
  })

  describe('state store', () => {
    it('set/get/list 按 (characterId, targetId) 分键并覆盖', () => {
      const untargetedA = setResponseState(stateInput({
        characterId: 'a',
        targetId: undefined,
        sourceEventId: null,
      }))
      expect(untargetedA).toEqual(expectedState({
        characterId: 'a',
        targetId: null,
        sourceEventId: null,
      }))
      const aToB = setResponseState(stateInput({ characterId: 'a', targetId: 'b', pain: 1 }))
      const aToC = setResponseState(stateInput({ characterId: 'a', targetId: 'c', pain: 2 }))
      const untargetedB = setResponseState(stateInput({ characterId: 'b', targetId: undefined, pain: 3 }))

      expect(getResponseState('a')).toEqual(untargetedA)
      expect(getResponseState('a', 'zzz')).toBeNull()
      expect(getResponseState('a', null)).toEqual(untargetedA)
      expect(getResponseState('a', 'b')).toEqual(aToB)
      expect(getResponseState(' a ', ' b ')).toEqual(aToB)
      expect(getResponseState('a', 'c')).toEqual(aToC)
      expect(getResponseState('b', undefined)).toEqual(untargetedB)
      expect(getResponseState('  b  ')).toEqual(untargetedB)

      expect(listResponseStates().map(item => [item.characterId, item.targetId])).toEqual([
        ['a', null],
        ['a', 'b'],
        ['a', 'c'],
        ['b', null],
      ])
      expect(listResponseStates('a')).toHaveLength(3)
      expect(listResponseStates(' a ')).toHaveLength(3)
      expect(listResponseStates('b')).toHaveLength(1)
      expect(listResponseStates('missing')).toEqual([])

      const overwritten = setResponseState(stateInput({
        characterId: 'a',
        targetId: 'b',
        pain: 99,
      }))
      expect(overwritten.pain).toBe(99)
      expect(getResponseState('a', 'b')?.pain).toBe(99)
      expect(listResponseStates('a')).toHaveLength(3)

      setResponseState(stateInput({ characterId: '  a  ', targetId: '  d  ', pain: 4 }))
      expect(getResponseState('a', 'd')?.pain).toBe(4)
    })

    it('所有返回为深拷贝，输入不被共享', () => {
      const input = stateInput()
      const created = setResponseState(input)
      expect(created).toEqual(expectedState())
      expect(created).not.toBe(input)

      const fetched = getResponseState('wife', 'husband')
      expect(fetched).toEqual(created)
      expect(fetched).not.toBe(created)

      const listed = listResponseStates('wife')
      expect(listed).toHaveLength(1)
      expect(listed[0]).not.toBe(created)
      const serialized = serializeResponseStates()
      expect(serialized).toEqual(listed)
      expect(serialized[0]).not.toBe(listed[0])

      created.pain = 1
      fetched!.comfort = 2
      listed[0].arousal = 3
      serialized[0].acceptance = 'oppose'
      expect(getResponseState('wife', 'husband')).toEqual(expectedState())
    })

    it('list/get 校验参数', () => {
      expect(() => getResponseState('', 'b')).toThrow('response: characterId 必须是非空字符串')
      expect(() => getResponseState('   ', 'b')).toThrow('response: characterId 必须是非空字符串')
      expect(() => getResponseState(null as unknown as string, 'b'))
        .toThrow('response: characterId 必须是非空字符串')
      expect(() => getResponseState('a', '')).toThrow('response: targetId 必须是非空字符串或 null')
      expect(() => getResponseState('a', '  ')).toThrow('response: targetId 必须是非空字符串或 null')
      expect(() => getResponseState('a', 123 as unknown as string))
        .toThrow('response: targetId 必须是非空字符串或 null')
      expect(() => listResponseStates('')).toThrow('response: characterId 必须是非空字符串')
      expect(() => listResponseStates('   ')).toThrow('response: characterId 必须是非空字符串')
      expect(() => listResponseStates(null as unknown as string))
        .toThrow('response: characterId 必须是非空字符串')
    })

    it('clear 清空全部状态', () => {
      setResponseState(stateInput())
      setResponseState(stateInput({ characterId: 'a', targetId: null }))
      expect(listResponseStates()).toHaveLength(2)
      clearResponseStates()
      expect(listResponseStates()).toEqual([])
      expect(getResponseState('wife', 'husband')).toBeNull()
    })

    it('serialize/restore 往返、替换旧状态且隔离输入', () => {
      setResponseState(stateInput())
      setResponseState(stateInput({ characterId: 'a', targetId: null, sourceEventId: null }))
      const snapshot = serializeResponseStates()

      clearResponseStates()
      expect(listResponseStates()).toEqual([])
      restoreResponseStates(snapshot)
      expect(listResponseStates()).toEqual(snapshot)

      snapshot[0].pain = 88
      expect(getResponseState('wife', 'husband')?.pain).toBe(24)

      restoreResponseStates([stateInput({ characterId: 'fresh', targetId: 'x' })])
      expect(getResponseState('wife', 'husband')).toBeNull()
      expect(getResponseState('fresh', 'x')).not.toBeNull()
      expect(listResponseStates()).toHaveLength(1)
    })

    it('restore 非数组抛错且保留旧状态', () => {
      setResponseState(stateInput({ characterId: 'keep', targetId: 'old' }))

      for (const bad of [undefined, null, 'bad', 123, {}]) {
        expect(() => restoreResponseStates(bad)).toThrow('response: restore 数据必须是数组')
      }
      expect(getResponseState('keep', 'old')).not.toBeNull()
      expect(listResponseStates()).toHaveLength(1)
    })

    it('restore 非法条目与重复键原子失败保留旧状态', () => {
      setResponseState(stateInput({ characterId: 'keep', targetId: 'old' }))

      expect(() =>
        restoreResponseStates([
          stateInput({ characterId: 'new', targetId: 'x' }),
          stateInput({ characterId: '', targetId: 'x' }),
        ]),
      ).toThrow('response: characterId 必须是非空字符串')
      expect(getResponseState('keep', 'old')).not.toBeNull()
      expect(getResponseState('new', 'x')).toBeNull()
      expect(listResponseStates()).toHaveLength(1)

      expect(() => restoreResponseStates([null]))
        .toThrow('response: 响应状态必须是对象')
      expect(getResponseState('keep', 'old')).not.toBeNull()

      expect(() =>
        restoreResponseStates([
          stateInput({ characterId: 'a', targetId: 'b', pain: 1 }),
          stateInput({ characterId: ' a ', targetId: ' b ', pain: 2 }),
        ]),
      ).toThrow("response: restore 数据包含重复状态 'a:b'")
      expect(getResponseState('keep', 'old')).not.toBeNull()
      expect(getResponseState('a', 'b')).toBeNull()
      expect(listResponseStates()).toHaveLength(1)

      expect(() =>
        restoreResponseStates([
          stateInput({ characterId: 'a', targetId: null, pain: 1 }),
          stateInput({ characterId: 'a', targetId: null, pain: 2 }),
        ]),
      ).toThrow("response: restore 数据包含重复状态 'a:'")
      expect(getResponseState('keep', 'old')).not.toBeNull()
    })
  })

  describe('API, provider and resettable', () => {
    beforeEach(() => {
      clearDefinitionData()
      putDefinition('response', loadDefaults())
      clearGameStateProviders()
      __clearResettables()
    })

    it('onLoad 注册 plugin:response-system resettable（test 域）并清空状态', () => {
      onLoad({} as unknown as PluginContext)
      expect(listResettables()).toContainEqual({ id: 'plugin:response-system', scopes: ['test'] })

      setResponseState(stateInput())
      expect(listResponseStates()).toHaveLength(1)
      resetRuntime('test')
      expect(listResponseStates()).toEqual([])
    })

    it('onEnable 注册响应状态 API 与 response-system 存档提供器', () => {
      const { api, calls } = enablePlugin()
      expect(Object.keys(api).sort()).toEqual([
        'choose',
        'deriveState',
        'getOptions',
        'getState',
        'listStates',
        'setState',
      ])
      for (const method of Object.values(api)) {
        expect(typeof method).toBe('function')
      }
      expect([...calls.namespaces].sort()).toEqual(['evaluation', 'event-fact', 'trait'])
      expect(getGameStateProviders().some(item => item.id === 'response-system')).toBe(true)
    })

    it('deriveState 调用 evaluation 推导状态、不写 store、不读 trait', () => {
      const { api, calls } = enablePlugin({
        evaluate: (eventId, characterId, counterpartId) =>
          profile({
            eventId,
            characterId,
            counterpartId: counterpartId ?? null,
            dimensions: TASK5_DIMS,
          }),
      })
      const result = api.deriveState('wife', 'ev_discovery', 'husband')
      expect(result).toEqual({
        characterId: 'wife',
        targetId: 'husband',
        sourceEventId: 'ev_discovery',
        pain: 24,
        comfort: 62,
        arousal: 58,
        acceptance: 'accept',
        selfAwareness: 'unknown',
        externalDisplay: 'unspoken',
      })
      expect(calls.evaluate).toEqual([['ev_discovery', 'wife', 'husband']])
      expect(calls.traitGet).toEqual([])
      expect(listResponseStates()).toEqual([])
      expect(getResponseState('wife', 'husband')).toBeNull()

      const second = api.deriveState('wife', 'ev_discovery', 'husband')
      expect(second).toEqual(result)
      expect(second).not.toBe(result)
    })

    it('deriveState 使用 profile.counterpartId 作为 targetId 且规范化 id', () => {
      const { api, calls } = enablePlugin({
        evaluate: (eventId, characterId) =>
          profile({
            eventId,
            characterId,
            counterpartId: 'husband',
            dimensions: TASK5_DIMS,
          }),
      })
      const result = api.deriveState('  wife  ', '  ev_discovery  ')
      expect(result).toEqual({
        characterId: 'wife',
        targetId: 'husband',
        sourceEventId: 'ev_discovery',
        pain: 24,
        comfort: 62,
        arousal: 58,
        acceptance: 'accept',
        selfAwareness: 'unknown',
        externalDisplay: 'unspoken',
      })
      expect(calls.evaluate).toEqual([['ev_discovery', 'wife', undefined]])

      const noCounterpart = enablePlugin({
        evaluate: (eventId, characterId) =>
          profile({
            eventId,
            characterId,
            counterpartId: null,
            dimensions: TASK5_DIMS,
          }),
      })
      const untargeted = noCounterpart.api.deriveState('wife', 'ev1')
      expect(untargeted.targetId).toBeNull()
      expect(untargeted.sourceEventId).toBe('ev1')
    })

    it('deriveState 参数校验与错误前缀 response.deriveState:', () => {
      const { api, calls } = enablePlugin({
        evaluate: () => profile({ dimensions: TASK5_DIMS }),
      })
      for (const bad of ['', '   ', undefined, 123]) {
        expect(() => api.deriveState(bad as unknown as string, 'ev1'))
          .toThrow('response.deriveState: characterId 必须是非空字符串')
      }
      for (const bad of ['', '   ', null, 123]) {
        expect(() => api.deriveState('a', bad as unknown as string))
          .toThrow('response.deriveState: eventId 必须是非空字符串')
      }
      for (const bad of ['', '   ', null, 123]) {
        expect(() => api.deriveState('a', 'ev1', bad as unknown as string))
          .toThrow('response.deriveState: counterpartId 必须是非空字符串')
      }
      expect(() => api.deriveState('a', 'ev1', 'a'))
        .toThrow('response.deriveState: counterpartId 不能与 characterId 相同')
      expect(() => api.deriveState(' a ', 'ev1', ' a '))
        .toThrow('response.deriveState: counterpartId 不能与 characterId 相同')
      expect(calls.evaluate).toEqual([])
    })

    it('deriveState 定义未加载或评价维度缺失时传播精确错误', () => {
      clearDefinitionData()
      const missingDefs = enablePlugin({
        evaluate: () => profile({ dimensions: TASK5_DIMS }),
      })
      expect(() => missingDefs.api.deriveState('a', 'ev1'))
        .toThrow('response 定义尚未加载（缺少 response.toml）')
      expect(missingDefs.calls.evaluate).toEqual([])

      putDefinition('response', loadDefaults())
      const missingDim = enablePlugin({
        evaluate: () => profile({ dimensions: {} }),
      })
      expect(() => missingDim.api.deriveState('a', 'ev1'))
        .toThrow("response: 响应状态 'pain' 引用的评价维度 'threat_loss' 不存在/非法")
    })

    it('setState/getState/listStates 读写副本、校验参数', () => {
      const { api } = enablePlugin()
      const input = stateInput()
      const created = api.setState(input)
      expect(created).toEqual(expectedState())
      expect(created).not.toBe(input)
      input.pain = 91
      expect(created.pain).toBe(24)
      expect(api.getState('wife', 'husband')?.pain).toBe(24)

      const fetched = api.getState('wife', 'husband')
      expect(fetched).toEqual(created)
      expect(fetched).not.toBe(created)
      expect(api.getState('  wife  ', '  husband  ')).toEqual(created)
      expect(api.getState('wife')).toBeNull()
      expect(api.getState('missing', 'husband')).toBeNull()
      expect(api.listStates()).toEqual([created])
      expect(api.listStates('wife')).toEqual([created])
      expect(api.listStates('wife')).not.toBe(api.listStates('wife'))
      expect(api.listStates('other')).toEqual([])

      const untargeted = api.setState(stateInput({
        characterId: 'a',
        targetId: undefined,
        sourceEventId: undefined,
      }))
      expect(untargeted.targetId).toBeNull()
      expect(untargeted.sourceEventId).toBeNull()
      expect(api.getState('a')).toEqual(untargeted)
      expect(api.getState('a', null)).toEqual(untargeted)
      expect(api.listStates()).toHaveLength(2)

      created.pain = 1
      fetched!.comfort = 2
      expect(api.getState('wife', 'husband')).toEqual(expectedState())

      const overwritten = api.setState(stateInput({ pain: 77 }))
      expect(overwritten.pain).toBe(77)
      expect(api.getState('wife', 'husband')?.pain).toBe(77)
      expect(api.listStates()).toHaveLength(2)

      for (const bad of ['', '   ', undefined, null, 123]) {
        expect(() => api.getState(bad as unknown as string, 'b'))
          .toThrow('response.getState: characterId 必须是非空字符串')
      }
      for (const bad of ['', '   ', 123]) {
        expect(() => api.getState('a', bad as unknown as string))
          .toThrow('response.getState: targetId 必须是非空字符串')
      }
      for (const bad of ['', '   ', null, 123]) {
        expect(() => api.listStates(bad as unknown as string))
          .toThrow('response.listStates: characterId 必须是非空字符串')
      }
    })

    it('setState 非法输入抛错且不改变既有状态', () => {
      const { api } = enablePlugin()
      api.setState(stateInput({ characterId: 'keep', targetId: 'old' }))

      expect(() => api.setState(undefined as unknown as ResponseStateInput))
        .toThrow('response: 响应状态必须是对象')
      expect(() => api.setState(stateInput({ characterId: '' })))
        .toThrow('response: characterId 必须是非空字符串')
      expect(() => api.setState(stateInput({ pain: 101 })))
        .toThrow('response: pain 必须是 0..100 的有限数字')
      expect(() => api.setState(stateInput({ acceptance: 'bad' as AcceptanceLevel })))
        .toThrow("response: acceptance 'bad' 非法")
      expect(() => api.setState(stateInput({ targetId: '   ' })))
        .toThrow('response: targetId 必须是非空字符串或 null')

      expect(api.listStates()).toHaveLength(1)
      expect(api.getState('keep', 'old')).toEqual(expectedState({ characterId: 'keep', targetId: 'old' }))
    })

    it('provider serialize 返回 { states }，restore 缺失清空、有效恢复、非法抛错且保留旧状态', () => {
      enablePlugin()
      const provider = getProvider()
      const expected = expectedState()
      setResponseState(stateInput())
      const serialized = provider.serialize()
      expect(serialized).toEqual({ states: serializeResponseStates() })
      expect(serialized.states).toEqual([expected])

      provider.restore(undefined as never)
      expect(listResponseStates()).toEqual([])
      setResponseState(stateInput())
      provider.restore({} as never)
      expect(listResponseStates()).toEqual([])
      setResponseState(stateInput())
      provider.restore(null as never)
      expect(listResponseStates()).toEqual([])

      setResponseState(stateInput())
      provider.restore(serialized as never)
      expect(listResponseStates()).toEqual([expected])

      provider.restore({} as never)
      setResponseState(stateInput())
      expect(() => provider.restore({ states: 'bad' } as never))
        .toThrow('response: restore 数据必须是数组')
      expect(listResponseStates()).toEqual([expected])

      expect(() => provider.restore({ states: [{ characterId: 'bad' }] } as never))
        .toThrow('response: pain 必须是 0..100 的有限数字')
      expect(listResponseStates()).toEqual([expected])
    })
  })
})
