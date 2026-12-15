import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearContextProviders,
  registerContextProvider,
  type ContextProviderRequest,
} from '../../core/context-registry'
import {
  clearDefinitionData,
  getDefinition,
  putDefinition,
  runDefinitionLoaders,
} from '../../core/definition-registry'
import { listResettables } from '../../core/runtime-registry'
import { getGameStateProviders } from '../../core/save-system'
import type { LoadedMod } from '../../core/mod-types'
import type { PluginContext } from '../../core/types'
import type { EventFact } from '../event-fact-system/types'
import { deriveEvaluation } from './derive'
import { getEvaluationDefinitions, loadEvaluationDefinitions } from './load'
import { onEnable, onLoad } from './index'
import type {
  DimensionRule,
  EvaluationDefinitions,
  EvaluationProfile,
} from './types'

const DEFAULT_PATH = '/src/plugins/evaluation-system/data/default/evaluation.toml'

function defaultRaw(): string {
  return readFileSync('src/plugins/evaluation-system/data/default/evaluation.toml', 'utf8')
}

function loadDefaults(): EvaluationDefinitions {
  return loadEvaluationDefinitions({ [DEFAULT_PATH]: defaultRaw() }, 'x')
}

function loadRaw(raw: string): EvaluationDefinitions {
  return loadEvaluationDefinitions({ [DEFAULT_PATH]: raw }, 'x')
}

function expectLoadError(raw: string, ...fragments: string[]): void {
  let message: string | undefined
  try {
    loadRaw(raw)
  } catch (err) {
    message = err instanceof Error ? err.message : String(err)
  }
  expect(message).toBeDefined()
  expect(message!.startsWith('evaluation.toml: ')).toBe(true)
  for (const fragment of fragments) {
    expect(message).toContain(fragment)
  }
}

const DEFAULT_DIMENSIONS: EvaluationDefinitions = {
  dimensions: {
    threat_loss: {
      label: '威胁/损失',
      base: 0,
      facets: { exposure: 10, infidelity: 25, betrayal: 25, violation: 20, coercion: 20 },
      context: { 'stake.partner': 0.2, 'stake.exclusiveExpectation': 0.15, 'stake.investment': 0.15 },
    },
    norm_conflict: {
      label: '规范冲突',
      base: 0,
      facets: { sexual: 15, taboo: 20, infidelity: 20, exposure: 10, coercion: 15 },
      traits: { chastity: 0.3, morality: 0.25, shame: 0.15 },
    },
    arousal: {
      label: '性唤起',
      base: 0,
      facets: { sexual: 25, exposure: 10, taboo: 15, degradation: 15, humiliation: 10, partner_arousal: 15, opportunity: 5 },
      traits: { perversion: 0.5, playfulness: 0.1 },
    },
    social_face: {
      label: '社交面子',
      base: 0,
      facets: { public_exposure: 25, public: 15, humiliation: 20, exposure: 10 },
      traits: { self_esteem: 0.3, shame: 0.2 },
    },
    curiosity_opportunity: {
      label: '好奇/机会',
      base: 0,
      facets: { opportunity: 20, novelty: 15, partner_arousal: 15, exposure: 5, sexual: 5 },
      traits: { playfulness: 0.35, observation: 0.15, perversion: 0.1 },
    },
    attachment_love: {
      label: '依恋/爱欲',
      base: 0,
      facets: { infidelity: 15, partner_arousal: 15, intimacy: 15, exposure: 5 },
      context: { 'stake.romantic': 0.2, 'stake.sexual': 0.1, 'stake.partner': 0.15, 'stake.investment': 0.15 },
    },
    agency: {
      label: '能动性',
      base: 50,
      facets: { coercion: -20, forced: -20 },
      traits: { resolve: 0.1, self_control: 0.05 },
      agency: { couldPrevent: 10, couldLeave: 10, attemptedPrevent: 5, knewCouldPrevent: 5, coerced: -30, concealed: -20, restricted: -25 },
    },
    self_destruction: {
      label: '自毁/贬低',
      base: 0,
      facets: { humiliation: 15, degradation: 20, taboo: 10, exposure: 5 },
      traits: { self_destruction: 0.5, perversion: 0.2 },
    },
  },
}

function defs(dimensions: Record<string, DimensionRule>): EvaluationDefinitions {
  return { dimensions }
}

function event(overrides: Partial<EventFact> = {}): EventFact {
  return {
    id: 'ev1',
    kind: 'exposure',
    summary: '摘要',
    participants: [
      { characterId: 'a', role: 'actor' },
      { characterId: 'b', role: 'observer' },
    ],
    visibility: { type: 'private' },
    facets: [],
    intensity: 0,
    taboo: 0,
    agency: {},
    ...overrides,
  }
}

interface EvaluationApi {
  evaluate: (eventId: string, characterId: string, counterpartId?: string) => EvaluationProfile
}

interface EnabledApi {
  api: EvaluationApi
  calls: {
    namespaces: string[]
    eventGet: string[]
    traitGet: Array<[string, string]>
  }
}

function enablePlugin(options: {
  events?: Record<string, EventFact>
  traitGet?: (charId: string, role: string) => number | null
} = {}): EnabledApi {
  const calls: EnabledApi['calls'] = {
    namespaces: [],
    eventGet: [],
    traitGet: [],
  }
  let registered: Record<string, unknown> = {}
  const ctx = {
    api: {
      bindSync: (namespace: string) => {
        calls.namespaces.push(namespace)
        if (namespace === 'event-fact') {
          return {
            get: (id: string) => {
              calls.eventGet.push(id)
              return options.events?.[id] ?? null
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
        throw new Error(`测试未预期的 namespace '${namespace}'`)
      },
      register: (namespace: string, methods: Record<string, unknown>) => {
        if (namespace === 'evaluation') registered = methods
      },
    },
  } as unknown as PluginContext
  onEnable(ctx)
  return { api: registered as unknown as EvaluationApi, calls }
}

describe('evaluation-system', () => {
  beforeEach(() => {
    clearDefinitionData()
    clearContextProviders()
    putDefinition('evaluation', loadDefaults())
  })

  afterEach(() => {
    clearContextProviders()
  })

  describe('load', () => {
    it('默认 evaluation.toml 加载全部 8 个维度并引用名为 stake.* 的上下文键', () => {
      const loaded = loadDefaults()
      expect(loaded).toEqual(DEFAULT_DIMENSIONS)
      expect(Object.keys(loaded.dimensions)).toEqual([
        'threat_loss',
        'norm_conflict',
        'arousal',
        'social_face',
        'curiosity_opportunity',
        'attachment_love',
        'agency',
        'self_destruction',
      ])
    })

    it('同时加载全部可选字段的合法最小定义', () => {
      const loaded = loadRaw(`
[dimensions.d]
label = "D"
base = 10
facets = { exposure = 5 }
traits = { shame = 0.5 }
context = { "stake.partner" = 0.2 }
agency = { coerced = -10 }
`)
      expect(loaded).toEqual({
        dimensions: {
          d: {
            label: 'D',
            base: 10,
            facets: { exposure: 5 },
            traits: { shame: 0.5 },
            context: { 'stake.partner': 0.2 },
            agency: { coerced: -10 },
          },
        },
      })
    })

    it('mod 定义层按维度与子表深合并覆盖默认值（context 子表同样深合并）', () => {
      const modRaw = `
[dimensions.threat_loss]
base = 5

[dimensions.threat_loss.facets]
exposure = 30

[dimensions.threat_loss.context]
"stake.partner" = 0.5

[dimensions.custom]
label = "自定义"
base = 12
`
      const loaded = loadEvaluationDefinitions({
        [DEFAULT_PATH]: defaultRaw(),
        '/mods/my-mod/definitions/evaluation.toml': modRaw,
      }, 'my-mod')
      expect(Object.keys(loaded.dimensions)).toEqual([
        'threat_loss',
        'norm_conflict',
        'arousal',
        'social_face',
        'curiosity_opportunity',
        'attachment_love',
        'agency',
        'self_destruction',
        'custom',
      ])
      expect(loaded.dimensions.threat_loss.base).toBe(5)
      expect(loaded.dimensions.threat_loss.facets).toEqual({
        exposure: 30,
        infidelity: 25,
        betrayal: 25,
        violation: 20,
        coercion: 20,
      })
      expect(loaded.dimensions.threat_loss.context).toEqual({
        'stake.partner': 0.5,
        'stake.exclusiveExpectation': 0.15,
        'stake.investment': 0.15,
      })
      expect(loaded.dimensions.custom).toEqual({ label: '自定义', base: 12 })
    })

    it('getEvaluationDefinitions 未加载时抛精确错误，已加载返回定义', () => {
      clearDefinitionData()
      expect(() => getEvaluationDefinitions()).toThrow('evaluation 定义尚未加载（缺少 evaluation.toml）')
      const loaded = loadDefaults()
      putDefinition('evaluation', loaded)
      expect(getEvaluationDefinitions()).toBe(loaded)
    })

    it('onLoad 注册 evaluation 定义 loader（owner evaluation-system），可经管线加载默认定义', () => {
      clearDefinitionData()
      onLoad({} as unknown as PluginContext)
      runDefinitionLoaders({ [DEFAULT_PATH]: defaultRaw() }, {} as unknown as LoadedMod, 'x')
      expect(getDefinition<EvaluationDefinitions>('evaluation')).toEqual(DEFAULT_DIMENSIONS)
    })

    it('加载校验：dimensions 必须为非空表', () => {
      expectLoadError('', 'dimensions 必须是非空表')
      expectLoadError('[other]\nx = 1\n', 'dimensions 必须是非空表')
      expectLoadError('dimensions = []\n', 'dimensions 必须是表')
      expectLoadError('dimensions = "bad"\n', 'dimensions 必须是表')
      expectLoadError('[dimensions]\n', 'dimensions 必须是非空表')
      expectLoadError('[dimensions]\nx = "bad"\n', 'dimensions."x" 必须是表')
    })

    it('加载校验：维度只允许规定字段', () => {
      expectLoadError(
        '[dimensions.d]\nbase = 1\nunknown = 2\n',
        "dimensions.\"d\" 含未知字段 'unknown'",
        'label/base/facets/traits/context/agency',
      )
      expectLoadError(
        '[dimensions.d]\nstake = { partner = 0.2 }\n',
        "dimensions.\"d\" 含未知字段 'stake'",
      )
    })

    it('加载校验：label/base 类型与有限数字', () => {
      expectLoadError('[dimensions.d]\nlabel = 3\n', 'dimensions."d" 的 label 必须是字符串')
      expectLoadError('[dimensions.d]\nbase = "5"\n', 'dimensions."d" 的 base 必须是有限数字')
      expectLoadError('[dimensions.d]\nbase = inf\n', 'dimensions."d" 的 base 必须是有限数字')
      expectLoadError('[dimensions.d]\nbase = nan\n', 'dimensions."d" 的 base 必须是有限数字')
    })

    it('加载校验：facets/traits 为表且值必须为有限数字', () => {
      expectLoadError('[dimensions.d]\nfacets = 5\n', 'dimensions."d" 的 facets 必须是表')
      expectLoadError('[dimensions.d]\nfacets = [1, 2]\n', 'dimensions."d" 的 facets 必须是表')
      expectLoadError(
        '[dimensions.d]\nfacets = { exposure = "10" }\n',
        'dimensions."d".facets."exposure" 必须是有限数字',
      )
      expectLoadError(
        '[dimensions.d]\nfacets = { exposure = inf }\n',
        'dimensions."d".facets."exposure" 必须是有限数字',
      )
      expectLoadError('[dimensions.d]\ntraits = "bad"\n', 'dimensions."d" 的 traits 必须是表')
      expectLoadError(
        '[dimensions.d]\ntraits = { shame = "0.5" }\n',
        'dimensions."d".traits."shame" 必须是有限数字',
      )
      expectLoadError(
        '[dimensions.d]\ntraits = { shame = nan }\n',
        'dimensions."d".traits."shame" 必须是有限数字',
      )
    })

    it('加载校验：context 键必须为 <providerId>.<field> 且值为有限数字', () => {
      expectLoadError('[dimensions.d]\ncontext = 1\n', 'dimensions."d" 的 context 必须是表')
      expectLoadError('[dimensions.d]\ncontext = { partner = 0.2 }\n', '不是合法的 context 键')
      expectLoadError('[dimensions.d]\ncontext = { ".partner" = 0.2 }\n', '不是合法的 context 键')
      expectLoadError('[dimensions.d]\ncontext = { "stake." = 0.2 }\n', '不是合法的 context 键')
      expectLoadError(
        '[dimensions.d]\ncontext = { "stake.partner" = "0.2" }\n',
        'dimensions."d".context."stake.partner" 必须是有限数字',
      )
      expectLoadError(
        '[dimensions.d]\ncontext = { "stake.partner" = inf }\n',
        'dimensions."d".context."stake.partner" 必须是有限数字',
      )
      expect(loadRaw('[dimensions.d]\ncontext = { "custom.anyField" = 0.2 }\n').dimensions.d.context).toEqual({
        'custom.anyField': 0.2,
      })
    })

    it('加载校验：agency 键受 EventAgency 7 个布尔字段限制且值为有限数字', () => {
      expectLoadError('[dimensions.d]\nagency = 1\n', 'dimensions."d" 的 agency 必须是表')
      expectLoadError(
        '[dimensions.d]\nagency = { preventionCost = 5 }\n',
        "dimensions.\"d\".agency 含未知键 'preventionCost'",
        'couldPrevent/couldLeave/attemptedPrevent/knewCouldPrevent/coerced/concealed/restricted',
      )
      expectLoadError(
        '[dimensions.d]\nagency = { unknown = 1 }\n',
        "dimensions.\"d\".agency 含未知键 'unknown'",
      )
      expectLoadError(
        '[dimensions.d]\nagency = { coerced = "yes" }\n',
        'dimensions."d".agency."coerced" 必须是有限数字',
      )
      expectLoadError(
        '[dimensions.d]\nagency = { coerced = nan }\n',
        'dimensions."d".agency."coerced" 必须是有限数字',
      )
    })
  })

  describe('deriveEvaluation', () => {
    it('按公式求和：base + facets + traits×原始值 + context×值 + agency(true)，并 clamp/四舍五入', () => {
      const definitions = defs({
        combo: {
          base: 10,
          facets: { exposure: 20, sexual: 5 },
          traits: { shame: 0.5, resolve: 0.1 },
          context: { 'stake.partner': 0.2 },
          agency: { couldPrevent: 10, coerced: -30 },
        },
        high: { base: 90, facets: { exposure: 25 } },
        low: {
          base: 10,
          facets: { exposure: 20 },
          traits: { resolve: 0.1 },
          agency: { coerced: -50 },
        },
        round_up: { base: 10.4, facets: { exposure: 10.4 } },
        round_half: { base: 10.5 },
        negative: { base: -5 },
      })
      const ev = event({
        facets: ['exposure', 'sexual', 'unknown'],
        agency: { couldPrevent: true, coerced: true, concealed: true },
      })
      const traits: Record<string, number> = { shame: 100, resolve: -50 }
      const profile = deriveEvaluation(
        ev,
        'a',
        'b',
        definitions,
        (_charId, role) => traits[role] ?? null,
        { 'stake.partner': 100 },
      )
      expect(profile).toEqual({
        eventId: 'ev1',
        characterId: 'a',
        counterpartId: 'b',
        dimensions: {
          combo: 80,
          high: 100,
          low: 0,
          round_up: 21,
          round_half: 11,
          negative: 0,
        },
        missingTraits: [],
        missingContexts: [],
        evidence: [
          'combo:facet:exposure',
          'combo:facet:sexual',
          'combo:trait:shame=100',
          'combo:trait:resolve=-50',
          'combo:context:stake.partner=100',
          'combo:agency:couldPrevent',
          'combo:agency:coerced',
          'high:facet:exposure',
          'low:facet:exposure',
          'low:trait:resolve=-50',
          'low:agency:coerced',
          'round_up:facet:exposure',
        ],
      })
      for (const value of Object.values(profile.dimensions)) {
        expect(Number.isInteger(value)).toBe(true)
      }
    })

    it('evidence 精确格式与顺序：facet / trait / context / agency', () => {
      const definitions = defs({
        combo: {
          base: 5,
          facets: { exposure: 10, sexual: 20 },
          traits: { shame: 0.5, resolve: 0.1 },
          context: { 'stake.partner': 0.2, 'stake.romantic': 0.5 },
          agency: { couldPrevent: 10, coerced: -30 },
        },
      })
      const ev = event({
        facets: ['sexual', 'unrelated', 'exposure'],
        agency: { couldPrevent: true, coerced: false, concealed: true },
      })
      const traits: Record<string, number> = { shame: 80, resolve: -50 }
      const profile = deriveEvaluation(
        ev,
        'a',
        'b',
        definitions,
        (_charId, role) => traits[role] ?? null,
        { 'stake.partner': 100, 'stake.romantic': 40 },
      )
      expect(profile.dimensions.combo).toBe(100)
      expect(profile.evidence).toEqual([
        'combo:facet:sexual',
        'combo:facet:exposure',
        'combo:trait:shame=80',
        'combo:trait:resolve=-50',
        'combo:context:stake.partner=100',
        'combo:context:stake.romantic=40',
        'combo:agency:couldPrevent',
      ])
      expect(profile.missingTraits).toEqual([])
      expect(profile.missingContexts).toEqual([])
    })

    it('缺失 trait 贡献 0、不写 evidence，并去重收集到 missingTraits', () => {
      const definitions = defs({
        a: { base: 10, traits: { missing_one: 1, present: 0.5 } },
        b: { base: 5, traits: { missing_one: 0.2, missing_two: 2 } },
      })
      const profile = deriveEvaluation(
        event(),
        'a',
        null,
        definitions,
        (_charId, role) => (role === 'present' ? 100 : null),
        {},
      )
      expect(profile.dimensions).toEqual({ a: 60, b: 5 })
      expect(profile.missingTraits).toEqual(['missing_one', 'missing_two'])
      expect(profile.missingContexts).toEqual([])
      expect(profile.evidence).toEqual(['a:trait:present=100'])
      expect(profile.counterpartId).toBeNull()
    })

    it('context 贡献使用传入值；缺失上下文键贡献 0 并去重收入 missingContexts', () => {
      const definitions = defs({
        d: { base: 0, context: { 'stake.partner': 0.2, 'stake.investment': 0.1 } },
        e: { base: 3, context: { 'stake.partner': 1 } },
      })
      const withValue = deriveEvaluation(
        event(),
        'a',
        'b',
        definitions,
        () => null,
        { 'stake.partner': 50, 'stake.investment': 10 },
      )
      expect(withValue.dimensions).toEqual({ d: 11, e: 53 })
      expect(withValue.counterpartId).toBe('b')
      expect(withValue.evidence).toEqual([
        'd:context:stake.partner=50',
        'd:context:stake.investment=10',
        'e:context:stake.partner=50',
      ])
      expect(withValue.missingContexts).toEqual([])

      const withoutContext = deriveEvaluation(
        event(),
        'a',
        null,
        definitions,
        () => null,
        {},
      )
      expect(withoutContext.dimensions).toEqual({ d: 0, e: 3 })
      expect(withoutContext.counterpartId).toBeNull()
      expect(withoutContext.evidence).toEqual([])
      expect(withoutContext.missingContexts).toEqual(['stake.partner', 'stake.investment'])
    })

    it('默认定义 agency 维度：base 50 + facets + traits + 仅 true 的 agency 键', () => {
      const ev = event({
        facets: ['coercion'],
        agency: {
          couldPrevent: true,
          couldLeave: true,
          attemptedPrevent: true,
          knewCouldPrevent: false,
          coerced: false,
          concealed: false,
          restricted: false,
          preventionCost: 50,
        },
      })
      const traits: Record<string, number> = { resolve: 50, self_control: 60 }
      const profile = deriveEvaluation(
        ev,
        'a',
        null,
        loadDefaults(),
        (_charId, role) => traits[role] ?? 0,
        {},
      )
      expect(profile.dimensions.agency).toBe(63)
      expect(profile.evidence.filter(item => item.startsWith('agency:'))).toEqual([
        'agency:facet:coercion',
        'agency:trait:resolve=50',
        'agency:trait:self_control=60',
        'agency:agency:couldPrevent',
        'agency:agency:couldLeave',
        'agency:agency:attemptedPrevent',
      ])
    })

    it('对非有限 trait 读取值与上下文值明确抛错', () => {
      const traitDefs = defs({ d: { traits: { shame: 1 } } })
      expect(() =>
        deriveEvaluation(event(), 'a', null, traitDefs, () => Number.NaN, {}),
      ).toThrow("语义角色 'shame' 的读取值不是有限数字")
      expect(() =>
        deriveEvaluation(event(), 'a', null, traitDefs, () => 'bad' as unknown as number, {}),
      ).toThrow("语义角色 'shame' 的读取值不是有限数字")

      const contextDefs = defs({ d: { context: { 'custom.value': 1 } } })
      expect(() =>
        deriveEvaluation(event(), 'a', 'b', contextDefs, () => null, { 'custom.value': Number.POSITIVE_INFINITY }),
      ).toThrow("上下文键 'custom.value' 的值不是有限数字")
    })

    it('不修改输入且每次返回独立对象', () => {
      const definitions = defs({
        d: { base: 1, facets: { exposure: 2 }, traits: { shame: 0.5 } },
      })
      const ev = event({ facets: ['exposure'] })
      const snapshot = JSON.parse(JSON.stringify({ definitions, ev }))
      const first = deriveEvaluation(ev, 'a', null, definitions, () => 10, {})
      const second = deriveEvaluation(ev, 'a', null, definitions, () => 10, {})
      expect(JSON.parse(JSON.stringify({ definitions, ev }))).toEqual(snapshot)
      expect(first).not.toBe(second)
      first.dimensions.d = 999
      first.evidence.push('mutated')
      first.missingTraits.push('mutated')
      first.missingContexts.push('mutated')
      expect(second).toEqual({
        eventId: 'ev1',
        characterId: 'a',
        counterpartId: null,
        dimensions: { d: 8 },
        missingTraits: [],
        missingContexts: [],
        evidence: ['d:facet:exposure', 'd:trait:shame=10'],
      })
    })
  })

  describe('API', () => {
    it('onEnable 只绑定 event-fact/trait（不再依赖 stake），API 仅 evaluate', () => {
      const { api, calls } = enablePlugin()
      expect(Object.keys(api)).toEqual(['evaluate'])
      expect(typeof api.evaluate).toBe('function')
      expect([...calls.namespaces].sort()).toEqual(['event-fact', 'trait'])
    })

    it('evaluate 读取事件/特质并解析已注册上下文提供者；缺省推导 counterpart', () => {
      putDefinition('evaluation', defs({
        d: {
          base: 10,
          facets: { exposure: 10 },
          traits: { shame: 0.5 },
          context: { 'stake.partner': 0.2 },
          agency: { couldPrevent: 5 },
        },
      }))
      const events = {
        ev1: event({
          id: 'ev1',
          participants: [
            { characterId: 'a', role: 'actor' },
            { characterId: 'b', role: 'observer' },
            { characterId: 'c', role: 'witness' },
          ],
          facets: ['exposure'],
          agency: { couldPrevent: true },
        }),
      }
      const providerRequests: ContextProviderRequest[] = []
      registerContextProvider('stake', request => {
        providerRequests.push(request)
        expect(request.subjectId).toBe('a')
        expect(request.otherId).toBe('b')
        expect((request.situation as EventFact).id).toBe('ev1')
        return { partner: 100 }
      })
      const { api, calls } = enablePlugin({
        events,
        traitGet: (charId, role) => (charId === 'a' && role === 'shame' ? 40 : null),
      })
      const profile = api.evaluate('ev1', 'a')
      expect(profile).toEqual({
        eventId: 'ev1',
        characterId: 'a',
        counterpartId: 'b',
        dimensions: { d: 65 },
        missingTraits: [],
        missingContexts: [],
        evidence: [
          'd:facet:exposure',
          'd:trait:shame=40',
          'd:context:stake.partner=100',
          'd:agency:couldPrevent',
        ],
      })
      expect(calls.eventGet).toEqual(['ev1'])
      expect(calls.traitGet).toEqual([['a', 'shame']])
      expect(providerRequests).toHaveLength(1)
    })

    it('同一提供者在一次评价内只解析一次，即使多个键/维度引用它', () => {
      putDefinition('evaluation', defs({
        d1: { context: { 'stake.partner': 0.1, 'stake.investment': 0.1 } },
        d2: { context: { 'stake.partner': 0.2 } },
      }))
      const events = { ev1: event() }
      let calls = 0
      registerContextProvider('stake', () => {
        calls++
        return { partner: 50, investment: 20 }
      })
      const { api } = enablePlugin({ events })
      const profile = api.evaluate('ev1', 'a', 'b')
      expect(calls).toBe(1)
      expect(profile.dimensions).toEqual({ d1: 7, d2: 10 })
    })

    it('未注册提供者或提供者不返回字段时记入 missingContexts 且不计分', () => {
      putDefinition('evaluation', defs({
        d: { base: 10, context: { 'stake.partner': 0.5, 'custom.value': 1 } },
      }))
      const { api } = enablePlugin({ events: { ev1: event() } })
      const noProvider = api.evaluate('ev1', 'a')
      expect(noProvider.dimensions.d).toBe(10)
      expect(noProvider.missingContexts).toEqual(['stake.partner', 'custom.value'])

      registerContextProvider('stake', () => null)
      registerContextProvider('custom', () => ({ other: 1 }))
      const nullProvider = api.evaluate('ev1', 'a')
      expect(nullProvider.dimensions.d).toBe(10)
      expect(nullProvider.missingContexts).toEqual(['stake.partner', 'custom.value'])
    })

    it('提供者抛错或返回非法值时错误带 evaluation 前缀且不静默', () => {
      putDefinition('evaluation', defs({ d: { context: { 'bad.value': 1 } } }))
      const { api } = enablePlugin({ events: { ev1: event() } })
      registerContextProvider('bad', () => { throw new Error('boom') })
      expect(() => api.evaluate('ev1', 'a')).toThrow("evaluation: 上下文提供者 'bad' 执行失败：boom")

      registerContextProvider('bad', () => ({ value: Number.NaN }))
      expect(() => api.evaluate('ev1', 'a')).toThrow(
        "evaluation: 上下文提供者 'bad' 执行失败：context-registry: 上下文提供者 'bad' 的字段 'value' 必须是有限数字",
      )
    })

    it('显式 counterpartId 直接使用该角色并传给提供者', () => {
      putDefinition('evaluation', defs({ d: { base: 0, context: { 'stake.partner': 1 } } }))
      const events = {
        ev1: event({
          participants: [
            { characterId: 'a', role: 'actor' },
            { characterId: 'b', role: 'x' },
            { characterId: 'c', role: 'y' },
          ],
        }),
      }
      const seen: Array<string | null> = []
      registerContextProvider('stake', request => {
        seen.push(request.otherId)
        return { partner: request.otherId === 'c' ? 80 : 10 }
      })
      const { api } = enablePlugin({ events })
      const profile = api.evaluate('ev1', 'a', 'c')
      expect(profile.counterpartId).toBe('c')
      expect(profile.dimensions.d).toBe(80)
      expect(seen).toEqual(['c'])
    })

    it('参数校验：空 id、非字符串、self counterpart 均明确抛错且不触发下游', () => {
      const events = { ev1: event() }
      const { api, calls } = enablePlugin({ events })
      expect(() => api.evaluate('', 'a')).toThrow('evaluation.evaluate: eventId 必须是非空字符串')
      expect(() => api.evaluate('   ', 'a')).toThrow('evaluation.evaluate: eventId 必须是非空字符串')
      expect(() => api.evaluate(undefined as unknown as string, 'a'))
        .toThrow('evaluation.evaluate: eventId 必须是非空字符串')
      expect(() => api.evaluate('ev1', '')).toThrow('evaluation.evaluate: characterId 必须是非空字符串')
      expect(() => api.evaluate('ev1', '  ')).toThrow('evaluation.evaluate: characterId 必须是非空字符串')
      expect(() => api.evaluate('ev1', 123 as unknown as string))
        .toThrow('evaluation.evaluate: characterId 必须是非空字符串')
      expect(() => api.evaluate('ev1', 'a', '')).toThrow('evaluation.evaluate: counterpartId 必须是非空字符串')
      expect(() => api.evaluate('ev1', 'a', '   '))
        .toThrow('evaluation.evaluate: counterpartId 必须是非空字符串')
      expect(() => api.evaluate('ev1', 'a', null as unknown as string))
        .toThrow('evaluation.evaluate: counterpartId 必须是非空字符串')
      expect(() => api.evaluate('ev1', 'a', 123 as unknown as string))
        .toThrow('evaluation.evaluate: counterpartId 必须是非空字符串')
      expect(() => api.evaluate('ev1', 'a', 'a')).toThrow('evaluation.evaluate: counterpartId 不能与 characterId 相同')
      expect(() => api.evaluate('ev1', 'a', ' a ')).toThrow('evaluation.evaluate: counterpartId 不能与 characterId 相同')
      expect(calls.eventGet).toEqual([])
      expect(calls.traitGet).toEqual([])
    })

    it('缺失事件抛精确错误且不读特质/提供者', () => {
      let providerCalled = false
      registerContextProvider('stake', () => {
        providerCalled = true
        return { partner: 100 }
      })
      const { api, calls } = enablePlugin({ events: {} })
      expect(() => api.evaluate('missing', 'a')).toThrow("evaluation.evaluate: 事件 'missing' 不存在")
      expect(calls.eventGet).toEqual(['missing'])
      expect(calls.traitGet).toEqual([])
      expect(providerCalled).toBe(false)
    })

    it('定义未加载时抛精确错误', () => {
      clearDefinitionData()
      const events = { ev1: event() }
      const { api } = enablePlugin({ events })
      expect(() => api.evaluate('ev1', 'a')).toThrow('evaluation 定义尚未加载（缺少 evaluation.toml）')
    })

    it('默认定义无提供者时缺失上下文全部记录、维度按 base 计算', () => {
      clearDefinitionData()
      putDefinition('evaluation', loadDefaults())
      const events = {
        ev1: event({
          participants: [{ characterId: 'a', role: 'actor' }],
          facets: [],
        }),
      }
      const { api } = enablePlugin({
        events,
        traitGet: () => null,
      })
      const profile = api.evaluate('ev1', 'a')
      expect(profile.counterpartId).toBeNull()
      expect(profile.dimensions).toEqual({
        threat_loss: 0,
        norm_conflict: 0,
        arousal: 0,
        social_face: 0,
        curiosity_opportunity: 0,
        attachment_love: 0,
        agency: 50,
        self_destruction: 0,
      })
      expect(profile.missingTraits).toEqual([
        'chastity',
        'morality',
        'shame',
        'perversion',
        'playfulness',
        'self_esteem',
        'observation',
        'resolve',
        'self_control',
        'self_destruction',
      ])
      expect(profile.missingContexts).toEqual([
        'stake.partner',
        'stake.exclusiveExpectation',
        'stake.investment',
        'stake.romantic',
        'stake.sexual',
      ])
      expect(profile.evidence).toEqual([])
    })

    it('未知 trait 角色错误由 trait API 抛出并原样传播', () => {
      putDefinition('evaluation', defs({ d: { traits: { not_a_role: 1 } } }))
      const events = { ev1: event() }
      const { api } = enablePlugin({
        events,
        traitGet: (_charId, role) => {
          throw new Error(`trait: 未定义语义角色 '${role}'`)
        },
      })
      expect(() => api.evaluate('ev1', 'a')).toThrow("trait: 未定义语义角色 'not_a_role'")
    })

    it('规范化 id 两侧空白，并把 trim 后 id 传给下游与结果', () => {
      putDefinition('evaluation', defs({ d: { base: 1 } }))
      const events = { ev1: event({ id: 'ev1' }) }
      const { api, calls } = enablePlugin({ events })
      const profile = api.evaluate('  ev1  ', '  a  ', '  b  ')
      expect(profile).toMatchObject({ eventId: 'ev1', characterId: 'a', counterpartId: 'b' })
      expect(calls.eventGet).toEqual(['ev1'])
      expect(calls.traitGet).toEqual([])
    })

    it('无状态：重复调用结果一致且互不共享；不注册 provider/resettable', () => {
      putDefinition('evaluation', defs({ d: { base: 1 } }))
      const events = { ev1: event() }
      onLoad({} as unknown as PluginContext)
      const { api } = enablePlugin({ events })
      const first = api.evaluate('ev1', 'a', 'b')
      first.dimensions.d = 99
      first.evidence.push('mutated')
      first.missingContexts.push('mutated')
      const second = api.evaluate('ev1', 'a', 'b')
      expect(second).toEqual({
        eventId: 'ev1',
        characterId: 'a',
        counterpartId: 'b',
        dimensions: { d: 1 },
        missingTraits: [],
        missingContexts: [],
        evidence: [],
      })
      expect(getGameStateProviders().some(p => p.id === 'evaluation-system')).toBe(false)
      expect(listResettables().some(r => r.id.includes('evaluation-system'))).toBe(false)
    })
  })
})
