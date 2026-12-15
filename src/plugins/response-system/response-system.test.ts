import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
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
import type { EvaluationProfile } from '../evaluation-system/types'
import { deriveResponseOptions } from './derive'
import { getResponseDefinitions, loadResponseDefinitions } from './load'
import { onEnable, onLoad } from './index'
import { clearResponseStates } from './state'
import type {
  ActionFamilyRule,
  ResponseDefinitions,
  ResponseOptions,
  ResponseStateRules,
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

function expectLoadError(raw: string, ...fragments: string[]): void {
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

const DEFAULT_STATE: ResponseStateRules = {
  pain: { threat_loss: 0.4, norm_conflict: 0.4, social_face: 0.2 },
  comfort: { attachment_love: 0.5, agency: 0.3, curiosity_opportunity: 0.2 },
  arousal: { arousal: 1 },
  acceptance: { encourage: 50, accept: 20, endure: -10 },
}

const DEFAULT_DEFINITIONS: ResponseDefinitions = {
  families: {
    hide_deny: {
      label: '隐藏、否认、装不知道',
      base: 5,
      threshold: 30,
      dimensions: { norm_conflict: 0.4, social_face: 0.3, threat_loss: 0.2, arousal: -0.1 },
      traits: { self_esteem: 0.15, shame: 0.1 },
    },
    observe_probe: {
      label: '观察、试探、求证',
      base: 10,
      threshold: 30,
      dimensions: { curiosity_opportunity: 0.5, threat_loss: 0.1 },
      traits: { observation: 0.3, playfulness: 0.15 },
    },
    tease: {
      label: '挑逗、试探性满足',
      base: 5,
      threshold: 35,
      dimensions: { curiosity_opportunity: 0.3, arousal: 0.3, attachment_love: 0.1 },
      traits: { playfulness: 0.25, perversion: 0.25 },
    },
    confront: {
      label: '对质、摊牌',
      base: 5,
      threshold: 35,
      dimensions: { norm_conflict: 0.3, threat_loss: 0.25, social_face: 0.15 },
      traits: { resolve: 0.3, morality: 0.2 },
    },
    arrange_encourage: {
      label: '安排、鼓励、参与',
      base: 0,
      threshold: 40,
      dimensions: {
        curiosity_opportunity: 0.2,
        arousal: 0.25,
        attachment_love: 0.15,
        threat_loss: -0.1,
      },
      traits: { perversion: 0.3, playfulness: 0.2, self_esteem: 0.05 },
    },
    leave: {
      label: '回避、离开',
      base: 5,
      threshold: 35,
      dimensions: { threat_loss: 0.3, norm_conflict: 0.2, attachment_love: -0.2 },
      traits: { resolve: 0.1 },
    },
  },
  state: DEFAULT_STATE,
}

function defs(families: Record<string, ActionFamilyRule>): ResponseDefinitions {
  return { families, state: DEFAULT_STATE }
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

interface ResponseApi {
  getOptions: (characterId: string, eventId: string, counterpartId?: string) => ResponseOptions
}

interface EnabledApi {
  api: ResponseApi
  calls: {
    namespaces: string[]
    evaluate: Array<[string, string, string | undefined]>
    traitGet: Array<[string, string]>
  }
}

function enablePlugin(options: {
  evaluate?: (eventId: string, characterId: string, counterpartId?: string) => EvaluationProfile
  traitGet?: (charId: string, role: string) => number | null
} = {}): EnabledApi {
  const calls: EnabledApi['calls'] = {
    namespaces: [],
    evaluate: [],
    traitGet: [],
  }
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
              return profile({
                eventId,
                characterId,
                counterpartId: counterpartId ?? null,
              })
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
  return { api: registered as unknown as ResponseApi, calls }
}

describe('response-system', () => {
  beforeEach(() => {
    clearDefinitionData()
    clearResponseStates()
    putDefinition('response', loadDefaults())
  })

  describe('load', () => {
    it('默认 response.toml 加载全部 6 个家族与 state 规则且数值与默认规则一致', () => {
      const loaded = loadDefaults()
      expect(loaded).toEqual(DEFAULT_DEFINITIONS)
      expect(loaded.state).toEqual(DEFAULT_STATE)
      expect(Object.keys(loaded.families)).toEqual([
        'hide_deny',
        'observe_probe',
        'tease',
        'confront',
        'arrange_encourage',
        'leave',
      ])
    })

    it('同时加载全部字段的合法定义并接受 threshold 边界 0/100', () => {
      const loaded = loadRaw(`
[families.combo]
label = "组合"
base = 10
threshold = 0
dimensions = { a = 0.5, b = -0.25 }
traits = { resolve = 0.3 }

[families.empty]

[families.max]
threshold = 100

[state]
pain = { a = 1 }
comfort = { b = 2 }
arousal = { c = 3 }

[state.acceptance]
encourage = 40
accept = 10
endure = -20
`)
      expect(loaded).toEqual({
        families: {
          combo: {
            label: '组合',
            base: 10,
            threshold: 0,
            dimensions: { a: 0.5, b: -0.25 },
            traits: { resolve: 0.3 },
          },
          empty: {},
          max: { threshold: 100 },
        },
        state: {
          pain: { a: 1 },
          comfort: { b: 2 },
          arousal: { c: 3 },
          acceptance: { encourage: 40, accept: 10, endure: -20 },
        },
      })
    })

    it('mod 定义层按家族与子表深合并覆盖默认值', () => {
      const modRaw = `
[families.hide_deny]
base = 15

[families.hide_deny.dimensions]
norm_conflict = 0.8

[families.custom]
label = "自定义"
base = 12
threshold = 20
`
      const loaded = loadResponseDefinitions({
        [DEFAULT_PATH]: defaultRaw(),
        '/mods/my-mod/definitions/response.toml': modRaw,
      }, 'my-mod')
      expect(Object.keys(loaded.families)).toEqual([
        'hide_deny',
        'observe_probe',
        'tease',
        'confront',
        'arrange_encourage',
        'leave',
        'custom',
      ])
      expect(loaded.families.hide_deny.base).toBe(15)
      expect(loaded.families.hide_deny.threshold).toBe(30)
      expect(loaded.families.hide_deny.dimensions).toEqual({
        norm_conflict: 0.8,
        social_face: 0.3,
        threat_loss: 0.2,
        arousal: -0.1,
      })
      expect(loaded.families.hide_deny.traits).toEqual({ self_esteem: 0.15, shame: 0.1 })
      expect(loaded.families.custom).toEqual({ label: '自定义', base: 12, threshold: 20 })
    })

    it('getResponseDefinitions 未加载时抛精确错误，已加载返回定义', () => {
      clearDefinitionData()
      expect(() => getResponseDefinitions())
        .toThrow('response 定义尚未加载（缺少 response.toml）')
      const loaded = loadDefaults()
      putDefinition('response', loaded)
      expect(getResponseDefinitions()).toBe(loaded)
    })

    it('onLoad 注册 response 定义 loader（owner response-system），可经管线加载默认定义', () => {
      clearDefinitionData()
      onLoad({} as unknown as PluginContext)
      runDefinitionLoaders({ [DEFAULT_PATH]: defaultRaw() }, {} as unknown as LoadedMod, 'x')
      expect(getDefinition<ResponseDefinitions>('response')).toEqual(DEFAULT_DEFINITIONS)
    })

    it('加载校验：families 必须为非空表', () => {
      expectLoadError('', 'families 必须是非空表')
      expectLoadError('[other]\nx = 1\n', 'families 必须是非空表')
      expectLoadError('families = []\n', 'families 必须是表')
      expectLoadError('families = "bad"\n', 'families 必须是表')
      expectLoadError('[families]\n', 'families 必须是非空表')
      expectLoadError('[families]\nx = "bad"\n', 'families."x" 必须是表')
      expectLoadError('[families.""]\nbase = 1\n', 'families 含空家族名')
      expectLoadError('[families."   "]\nbase = 1\n', 'families 含空家族名')
    })

    it('加载校验：家族只允许规定字段', () => {
      expectLoadError(
        '[families.d]\nbase = 1\nunknown = 2\n',
        "families.\"d\" 含未知字段 'unknown'",
        'label/base/threshold/dimensions/traits',
      )
    })

    it('加载校验：label/base/threshold 类型、有限数字与 threshold 范围', () => {
      expectLoadError('[families.d]\nlabel = 3\n', 'families."d" 的 label 必须是字符串')
      expectLoadError('[families.d]\nbase = "5"\n', 'families."d" 的 base 必须是有限数字')
      expectLoadError('[families.d]\nbase = inf\n', 'families."d" 的 base 必须是有限数字')
      expectLoadError('[families.d]\nbase = nan\n', 'families."d" 的 base 必须是有限数字')
      expectLoadError(
        '[families.d]\nthreshold = "35"\n',
        'families."d" 的 threshold 必须是 0-100 的有限数字',
      )
      expectLoadError(
        '[families.d]\nthreshold = inf\n',
        'families."d" 的 threshold 必须是 0-100 的有限数字',
      )
      expectLoadError(
        '[families.d]\nthreshold = nan\n',
        'families."d" 的 threshold 必须是 0-100 的有限数字',
      )
      expectLoadError(
        '[families.d]\nthreshold = -1\n',
        'families."d" 的 threshold 必须是 0-100 的有限数字',
      )
      expectLoadError(
        '[families.d]\nthreshold = 100.1\n',
        'families."d" 的 threshold 必须是 0-100 的有限数字',
      )
    })

    it('加载校验：dimensions/traits 为表且值必须为有限数字', () => {
      expectLoadError('[families.d]\ndimensions = 5\n', 'families."d" 的 dimensions 必须是表')
      expectLoadError('[families.d]\ndimensions = [1, 2]\n', 'families."d" 的 dimensions 必须是表')
      expectLoadError(
        '[families.d]\ndimensions = { norm_conflict = "0.4" }\n',
        'families."d".dimensions."norm_conflict" 必须是有限数字',
      )
      expectLoadError(
        '[families.d]\ndimensions = { norm_conflict = inf }\n',
        'families."d".dimensions."norm_conflict" 必须是有限数字',
      )
      expectLoadError(
        '[families.d]\ndimensions = { norm_conflict = nan }\n',
        'families."d".dimensions."norm_conflict" 必须是有限数字',
      )
      expectLoadError('[families.d]\ntraits = "bad"\n', 'families."d" 的 traits 必须是表')
      expectLoadError(
        '[families.d]\ntraits = { resolve = "0.3" }\n',
        'families."d".traits."resolve" 必须是有限数字',
      )
      expectLoadError(
        '[families.d]\ntraits = { resolve = inf }\n',
        'families."d".traits."resolve" 必须是有限数字',
      )
      expectLoadError(
        '[families.d]\ntraits = { resolve = nan }\n',
        'families."d".traits."resolve" 必须是有限数字',
      )
    })
  })

  describe('deriveResponseOptions', () => {
    it('按公式求和、clamp 0..100 并四舍五入，返回全部家族按 score 降序稳定排序', () => {
      const definitions = defs({
        top: { label: 'Top', base: 90, threshold: 50, dimensions: { a: 0.5 }, traits: { t: 0.2 } },
        tie_a: { base: 20, threshold: 10, dimensions: { a: 0.5 } },
        tie_b: { base: 20, threshold: 10, dimensions: { a: 0.5 } },
        boundary: { base: 5, threshold: 45, dimensions: { b: 1 }, traits: { zero: 1 } },
        round_up_edge: { base: 29.6, threshold: 30 },
        round_down: { base: 29.4, threshold: 30 },
        low: { base: 10, threshold: 1, dimensions: { a: 1 }, traits: { t: -2 } },
      })
      const evaluation = profile({
        dimensions: { a: 80, b: 40 },
        missingTraits: ['missing'],
        evidence: ['x:facet:y'],
      })
      const traits: Record<string, number> = { t: 50, zero: 0 }
      const result = deriveResponseOptions(
        evaluation,
        definitions,
        (_charId, role) => traits[role] ?? null,
      )

      expect(result.characterId).toBe('a')
      expect(result.eventId).toBe('ev1')
      expect(result.counterpartId).toBe('b')
      expect(result.evaluation).toEqual(evaluation)
      expect(result.options).toEqual([
        {
          family: 'top',
          label: 'Top',
          score: 100,
          threshold: 50,
          available: true,
          evidence: ['top:dimension:a=80', 'top:trait:t=50'],
        },
        {
          family: 'tie_a',
          label: 'tie_a',
          score: 60,
          threshold: 10,
          available: true,
          evidence: ['tie_a:dimension:a=80'],
        },
        {
          family: 'tie_b',
          label: 'tie_b',
          score: 60,
          threshold: 10,
          available: true,
          evidence: ['tie_b:dimension:a=80'],
        },
        {
          family: 'boundary',
          label: 'boundary',
          score: 45,
          threshold: 45,
          available: true,
          evidence: ['boundary:dimension:b=40', 'boundary:trait:zero=0'],
        },
        {
          family: 'round_up_edge',
          label: 'round_up_edge',
          score: 30,
          threshold: 30,
          available: true,
          evidence: [],
        },
        {
          family: 'round_down',
          label: 'round_down',
          score: 29,
          threshold: 30,
          available: false,
          evidence: [],
        },
        {
          family: 'low',
          label: 'low',
          score: 0,
          threshold: 1,
          available: false,
          evidence: ['low:dimension:a=80', 'low:trait:t=50'],
        },
      ])
      for (const option of result.options) {
        expect(Number.isInteger(option.score)).toBe(true)
      }
    })

    it('缺省字段兜底：label=家族 id、base=0、threshold=50', () => {
      const definitions = defs({
        bare: {},
        gate: { threshold: 10 },
        open: { threshold: 0 },
      })
      const result = deriveResponseOptions(profile(), definitions, () => null)
      expect(result.options).toEqual([
        {
          family: 'bare',
          label: 'bare',
          score: 0,
          threshold: 50,
          available: false,
          evidence: [],
        },
        {
          family: 'gate',
          label: 'gate',
          score: 0,
          threshold: 10,
          available: false,
          evidence: [],
        },
        {
          family: 'open',
          label: 'open',
          score: 0,
          threshold: 0,
          available: true,
          evidence: [],
        },
      ])
    })

    it('缺失 trait 贡献 0 且不写 evidence；零权重不读取；已读出 0 值写 evidence；同角色只读一次', () => {
      const definitions = defs({
        d: {
          base: 0,
          threshold: 0,
          dimensions: { zero_weight: 0, real: 1 },
          traits: { missing: 1, zero_valued: 2, zero_weight_trait: 0 },
        },
        d2: {
          base: 1,
          threshold: 0,
          traits: { zero_valued: 0.5 },
        },
      })
      const reads: Array<[string, string]> = []
      const result = deriveResponseOptions(
        profile({ characterId: 'hero', dimensions: { zero_weight: 100, real: 10 } }),
        definitions,
        (charId, role) => {
          reads.push([charId, role])
          if (role === 'missing') return null
          if (role === 'zero_valued') return 0
          return 100
        },
      )
      expect(result.options).toEqual([
        {
          family: 'd',
          label: 'd',
          score: 10,
          threshold: 0,
          available: true,
          evidence: ['d:dimension:real=10', 'd:trait:zero_valued=0'],
        },
        {
          family: 'd2',
          label: 'd2',
          score: 1,
          threshold: 0,
          available: true,
          evidence: ['d2:trait:zero_valued=0'],
        },
      ])
      expect(reads).toEqual([['hero', 'missing'], ['hero', 'zero_valued']])
    })

    it('评价结果缺少规则引用的维度时显式抛错且不读 trait', () => {
      const definitions = defs({
        d: { dimensions: { absent_dim: 1 }, traits: { t: 1 } },
      })
      const reads: Array<[string, string]> = []
      expect(() =>
        deriveResponseOptions(
          profile({ dimensions: { present_dim: 10 } }),
          definitions,
          (charId, role) => {
            reads.push([charId, role])
            return null
          },
        ),
      ).toThrow("response: 家族 'd' 引用的评价维度 'absent_dim' 不存在")
      expect(reads).toEqual([])
    })

    it('非有限维度值或非有限 trait 读取值明确抛错', () => {
      expect(() =>
        deriveResponseOptions(
          profile({ dimensions: { a: Number.NaN } }),
          defs({ d: { dimensions: { a: 1 } } }),
          () => null,
        ),
      ).toThrow("response: 评价维度 'a' 的值不是有限数字")
      expect(() =>
        deriveResponseOptions(
          profile({ dimensions: { a: Number.POSITIVE_INFINITY } }),
          defs({ d: { dimensions: { a: 1 } } }),
          () => null,
        ),
      ).toThrow("response: 评价维度 'a' 的值不是有限数字")

      const traitDefs = defs({ d: { dimensions: { a: 1 }, traits: { t: 1 } } })
      const badProfile = profile({ dimensions: { a: 10 } })
      expect(() =>
        deriveResponseOptions(badProfile, traitDefs, () => Number.NaN),
      ).toThrow("response: 语义角色 't' 的读取值不是有限数字")
      expect(() =>
        deriveResponseOptions(badProfile, traitDefs, () => Number.POSITIVE_INFINITY),
      ).toThrow("response: 语义角色 't' 的读取值不是有限数字")
      expect(() =>
        deriveResponseOptions(badProfile, traitDefs, () => 'bad' as unknown as number),
      ).toThrow("response: 语义角色 't' 的读取值不是有限数字")
    })

    it('默认定义整表推导：6 家族按 score 降序，分数/available/evidence 精确', () => {
      const dims = {
        threat_loss: 40,
        norm_conflict: 60,
        arousal: 50,
        social_face: 30,
        curiosity_opportunity: 70,
        attachment_love: 20,
        agency: 65,
        self_destruction: 10,
      }
      const traits: Record<string, number> = {
        self_esteem: 50,
        shame: 40,
        observation: 80,
        playfulness: 70,
        perversion: 60,
        resolve: 65,
        morality: 55,
      }
      const result = deriveResponseOptions(
        profile({ dimensions: dims }),
        loadDefaults(),
        (_charId, role) => traits[role] ?? null,
      )
      expect(result.options.map(option => [option.family, option.score, option.available])).toEqual([
        ['observe_probe', 84, true],
        ['tease', 76, true],
        ['confront', 68, true],
        ['arrange_encourage', 60, true],
        ['hide_deny', 53, true],
        ['leave', 32, false],
      ])
      expect(result.options.find(option => option.family === 'observe_probe')).toEqual({
        family: 'observe_probe',
        label: '观察、试探、求证',
        score: 84,
        threshold: 30,
        available: true,
        evidence: [
          'observe_probe:dimension:curiosity_opportunity=70',
          'observe_probe:dimension:threat_loss=40',
          'observe_probe:trait:observation=80',
          'observe_probe:trait:playfulness=70',
        ],
      })
      expect(result.options.find(option => option.family === 'leave')).toEqual({
        family: 'leave',
        label: '回避、离开',
        score: 32,
        threshold: 35,
        available: false,
        evidence: [
          'leave:dimension:threat_loss=40',
          'leave:dimension:norm_conflict=60',
          'leave:dimension:attachment_love=20',
          'leave:trait:resolve=65',
        ],
      })
    })

    it('不修改输入且每次返回独立深拷贝对象', () => {
      const definitions = defs({
        d: { label: 'D', base: 1, threshold: 0, dimensions: { a: 2 }, traits: { t: 0.5 } },
      })
      const evaluation = profile({
        dimensions: { a: 10 },
        missingTraits: ['x'],
        evidence: ['a:facet:y'],
      })
      const snapshot = JSON.parse(JSON.stringify({ definitions, evaluation }))
      const first = deriveResponseOptions(evaluation, definitions, () => 20)
      const second = deriveResponseOptions(evaluation, definitions, () => 20)

      expect(JSON.parse(JSON.stringify({ definitions, evaluation }))).toEqual(snapshot)
      expect(first).not.toBe(second)
      expect(first.options).not.toBe(second.options)
      expect(first.options[0]).not.toBe(second.options[0])
      expect(first.options[0].evidence).not.toBe(second.options[0].evidence)
      expect(first.evaluation).not.toBe(second.evaluation)
      expect(first.evaluation).not.toBe(evaluation)

      first.options[0].score = 999
      first.options[0].evidence.push('mutated')
      first.options[0].available = false
      first.options.push({ ...first.options[0] })
      first.evaluation.dimensions.a = 999
      first.evaluation.missingTraits.push('mutated')
      first.evaluation.evidence.push('mutated')

      expect(second).toEqual({
        characterId: 'a',
        eventId: 'ev1',
        counterpartId: 'b',
        evaluation,
        options: [
          {
            family: 'd',
            label: 'D',
            score: 31,
            threshold: 0,
            available: true,
            evidence: ['d:dimension:a=10', 'd:trait:t=20'],
          },
        ],
      })
      expect(second.evaluation).not.toBe(evaluation)
      expect(JSON.parse(JSON.stringify(evaluation))).toEqual(snapshot.evaluation)
      expect(JSON.parse(JSON.stringify(definitions))).toEqual(snapshot.definitions)
    })
  })

  describe('API', () => {
    it('onEnable 注册 response API（getOptions/choose/deriveState/setState/getState/listStates）并绑定 evaluation/event-fact/trait', () => {
      const { api, calls } = enablePlugin()
      expect(Object.keys(api)).toEqual([
        'getOptions',
        'choose',
        'deriveState',
        'setState',
        'getState',
        'listStates',
      ])
      for (const method of Object.values(api)) {
        expect(typeof method).toBe('function')
      }
      expect([...calls.namespaces].sort()).toEqual(['evaluation', 'event-fact', 'trait'])
    })

    it('getOptions 调用 evaluation.evaluate(eventId, characterId, counterpartId) 与 trait.get 并返回完整选项', () => {
      putDefinition('response', defs({
        probe: {
          label: '试探',
          base: 10,
          threshold: 30,
          dimensions: { curiosity: 0.5 },
          traits: { observation: 0.3 },
        },
      }))
      const evaluation = profile({
        eventId: 'ev9',
        characterId: 'wife',
        counterpartId: 'husband',
        dimensions: { curiosity: 70 },
        missingTraits: ['m'],
        evidence: ['curiosity:facet:opportunity'],
      })
      const { api, calls } = enablePlugin({
        evaluate: () => evaluation,
        traitGet: (charId, role) =>
          charId === 'wife' && role === 'observation' ? 80 : null,
      })
      const result = api.getOptions('wife', 'ev9', 'husband')
      expect(result).toEqual({
        characterId: 'wife',
        eventId: 'ev9',
        counterpartId: 'husband',
        evaluation,
        options: [
          {
            family: 'probe',
            label: '试探',
            score: 69,
            threshold: 30,
            available: true,
            evidence: ['probe:dimension:curiosity=70', 'probe:trait:observation=80'],
          },
        ],
      })
      expect(calls.evaluate).toEqual([['ev9', 'wife', 'husband']])
      expect(calls.traitGet).toEqual([['wife', 'observation']])
    })

    it('counterpartId 缺省时不传第三参，结果 counterpartId 取评价 profile', () => {
      putDefinition('response', defs({ d: { base: 1, threshold: 0 } }))
      const { api, calls } = enablePlugin({
        evaluate: () => profile({
          eventId: 'ev1',
          characterId: 'a',
          counterpartId: null,
          dimensions: {},
        }),
      })
      const result = api.getOptions('a', 'ev1')
      expect(calls.evaluate).toEqual([['ev1', 'a', undefined]])
      expect(result.counterpartId).toBeNull()
      expect(result.evaluation.counterpartId).toBeNull()
      expect(result.options[0].score).toBe(1)
    })

    it('规范化 id 空白并把 trim 后 id 传给 evaluation、trait 与结果', () => {
      putDefinition('response', defs({
        d: { base: 5, threshold: 0, traits: { t: 0.1 } },
      }))
      const { api, calls } = enablePlugin({
        evaluate: (eventId, characterId, counterpartId) => profile({
          eventId,
          characterId,
          counterpartId: counterpartId ?? null,
          dimensions: {},
        }),
        traitGet: () => 100,
      })
      const result = api.getOptions('  a  ', '  ev1  ', '  b  ')
      expect(result).toMatchObject({
        characterId: 'a',
        eventId: 'ev1',
        counterpartId: 'b',
      })
      expect(result.options[0]).toMatchObject({
        score: 15,
        evidence: ['d:trait:t=100'],
      })
      expect(calls.evaluate).toEqual([['ev1', 'a', 'b']])
      expect(calls.traitGet).toEqual([['a', 't']])
    })

    it('参数校验：空 id、非字符串、self counterpart 均明确抛错且不触发下游', () => {
      const { api, calls } = enablePlugin()
      expect(() => api.getOptions('', 'ev1'))
        .toThrow('response.getOptions: characterId 必须是非空字符串')
      expect(() => api.getOptions('   ', 'ev1'))
        .toThrow('response.getOptions: characterId 必须是非空字符串')
      expect(() => api.getOptions(undefined as unknown as string, 'ev1'))
        .toThrow('response.getOptions: characterId 必须是非空字符串')
      expect(() => api.getOptions(123 as unknown as string, 'ev1'))
        .toThrow('response.getOptions: characterId 必须是非空字符串')
      expect(() => api.getOptions('a', ''))
        .toThrow('response.getOptions: eventId 必须是非空字符串')
      expect(() => api.getOptions('a', '   '))
        .toThrow('response.getOptions: eventId 必须是非空字符串')
      expect(() => api.getOptions('a', null as unknown as string))
        .toThrow('response.getOptions: eventId 必须是非空字符串')
      expect(() => api.getOptions('a', 'ev1', ''))
        .toThrow('response.getOptions: counterpartId 必须是非空字符串')
      expect(() => api.getOptions('a', 'ev1', '   '))
        .toThrow('response.getOptions: counterpartId 必须是非空字符串')
      expect(() => api.getOptions('a', 'ev1', null as unknown as string))
        .toThrow('response.getOptions: counterpartId 必须是非空字符串')
      expect(() => api.getOptions('a', 'ev1', 123 as unknown as string))
        .toThrow('response.getOptions: counterpartId 必须是非空字符串')
      expect(() => api.getOptions('a', 'ev1', 'a'))
        .toThrow('response.getOptions: counterpartId 不能与 characterId 相同')
      expect(() => api.getOptions('a', 'ev1', ' a '))
        .toThrow('response.getOptions: counterpartId 不能与 characterId 相同')
      expect(calls.evaluate).toEqual([])
      expect(calls.traitGet).toEqual([])
    })

    it('评价 API 与 trait API 的错误原样传播', () => {
      putDefinition('response', defs({
        d: { base: 1, threshold: 0, traits: { unknown_role: 1 } },
      }))
      const missingEvent = enablePlugin({
        evaluate: () => {
          throw new Error("evaluation.evaluate: 事件 'missing' 不存在")
        },
      })
      expect(() => missingEvent.api.getOptions('a', 'missing'))
        .toThrow("evaluation.evaluate: 事件 'missing' 不存在")
      expect(missingEvent.calls.traitGet).toEqual([])

      const unknownTrait = enablePlugin({
        evaluate: () => profile(),
        traitGet: (_charId, role) => {
          throw new Error(`trait: 未定义语义角色 '${role}'`)
        },
      })
      expect(() => unknownTrait.api.getOptions('a', 'ev1'))
        .toThrow("trait: 未定义语义角色 'unknown_role'")
    })

    it('定义未加载时先抛精确错误且不调用评价/trait', () => {
      clearDefinitionData()
      const { api, calls } = enablePlugin({ evaluate: () => profile() })
      expect(() => api.getOptions('a', 'ev1'))
        .toThrow('response 定义尚未加载（缺少 response.toml）')
      expect(calls.evaluate).toEqual([])
      expect(calls.traitGet).toEqual([])
    })

    it('getOptions 重复调用结果一致且互不共享；不写入响应状态；注册 provider/resettable', () => {
      putDefinition('response', defs({
        d: { base: 1, threshold: 0, traits: { t: 0.1 } },
      }))
      onLoad({} as unknown as PluginContext)
      const shared = profile({ eventId: 'ev1', characterId: 'a', counterpartId: 'b' })
      const { api } = enablePlugin({
        evaluate: () => shared,
        traitGet: () => 100,
      })
      const first = api.getOptions('a', 'ev1', 'b')
      first.options[0].evidence.push('mutated')
      first.evaluation.dimensions.d = 999
      const second = api.getOptions('a', 'ev1', 'b')
      expect(second.options).toEqual([
        {
          family: 'd',
          label: 'd',
          score: 11,
          threshold: 0,
          available: true,
          evidence: ['d:trait:t=100'],
        },
      ])
      expect(second.evaluation.dimensions).toEqual({})
      expect(shared.dimensions).toEqual({})
      expect(getGameStateProviders().some(p => p.id === 'response-system')).toBe(true)
      expect(listResettables()).toContainEqual({ id: 'plugin:response-system', scopes: ['test'] })
    })
  })
})
