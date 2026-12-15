import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearDefinitionData } from '../../core/definition-registry'
import type { EvaluationDefinitions } from '../evaluation-system/types'
import type { TraitDefinitions } from '../trait-system/types'
import {
  loadInteractionDefinitions,
  validateInteractionCrossReferences,
  validateInteractionRuntimeReferences,
} from './load'
import {
  clearPending,
  getPending,
  listPending,
  nextPendingId,
  putPending,
  removePending,
  restorePending,
  serializePending,
} from './state'
import type { InteractionDefinitions, PendingReaction } from './types'

const PATH = '/test/interaction.toml'
const DEFAULT_PATH = '/src/plugins/interaction-system/data/default/interaction.toml'

function load(raw: string, path = PATH): InteractionDefinitions {
  return loadInteractionDefinitions({ [path]: `schema_version = 3\n${raw}` }, 'test')
}

function readDefault(plugin: string, rel = 'interaction.toml'): string {
  return readFileSync(`src/plugins/${plugin}/data/default/${rel}`, 'utf8')
}

describe('interaction-system schema v3 加载与多默认层', () => {
  beforeEach(() => {
    clearDefinitionData()
    clearPending()
  })
  afterEach(() => {
    clearDefinitionData()
    clearPending()
  })

  it('默认规则包（interaction-system 默认层）：schemaVersion=3，default + offer 包', () => {
    const defs = loadInteractionDefinitions({
      [DEFAULT_PATH]: readFileSync('src/plugins/interaction-system/data/default/interaction.toml', 'utf8'),
    }, 'test-mod')
    expect(defs.schemaVersion).toBe(3)
    expect(Object.keys(defs.rulePacks)).toEqual(['default', 'offer'])
    const defaultPack = defs.rulePacks.default
    expect(defaultPack.situations).toEqual(['event'])
    expect(Object.keys(defaultPack.actions)).toEqual(['confront', 'gossip'])
    expect(defaultPack.actions.confront.dimensions).toEqual({
      social_face: 0.35,
      threat_loss: 0.25,
      norm_conflict: 0.2,
      attachment_love: 0.1,
    })
    expect(defaultPack.actions.confront.resultKeys).toEqual(['confrontation'])
    expect(defaultPack.actions.confront.narrativeEvent).toBe('interaction:reaction')
    expect(defaultPack.actions.gossip.executor).toBe('share_information')
    const offerPack = defs.rulePacks.offer
    expect(offerPack.situations).toEqual(['offer'])
    expect(Object.keys(offerPack.actions)).toEqual(['offer_accept', 'offer_decline', 'offer_negotiate'])
  })

  it('schema_version 缺失/非法/旧版本明确报迁移错误；旧顶层结构与旧 pack 字段报错', () => {
    expect(() => loadInteractionDefinitions({ [PATH]: '[rule_packs.p]\nsituations = ["event"]\nactions = { a = { executor = "e" } }\n' }, 'test'))
      .toThrow('缺少 schema_version')
    expect(() => loadInteractionDefinitions({ [PATH]: 'schema_version = "3"\n[rule_packs.p]\nactions = { a = { executor = "e" } }\n' }, 'test'))
      .toThrow('schema_version 必须是整数')
    expect(() => loadInteractionDefinitions({ [PATH]: 'schema_version = 2\n[rule_packs.p]\n' }, 'test'))
      .toThrow('v2 规则包格式已移除')
    expect(() => loadInteractionDefinitions({ [PATH]: 'schema_version = 1\n[rule_packs.p]\n' }, 'test'))
      .toThrow('v1 规则包格式已移除')
    expect(() => loadInteractionDefinitions({ [PATH]: 'schema_version = 9\n' }, 'test'))
      .toThrow('不支持的 schema_version 9')
    expect(() => load('foo = 1\n')).toThrow("含未知顶层字段 'foo'")
    expect(() => loadInteractionDefinitions({ [PATH]: 'schema_version = 3\n[actions.x]\nexecutor = "e"\n' }, 'test'))
      .toThrow("含未知顶层字段 'actions'")
    expect(() => load('')).toThrow('rule_packs 必须是非空表')
    expect(() => load('[rule_packs.p]\nsituation = "event"\nactions = { a = { executor = "e" } }\n'))
      .toThrow("含旧字段 'situation'")
    expect(() => load('[rule_packs.p]\nsituations = ["event"]\nactions = { a = { executor = "e" } }\n').rulePacks.p.situations)
      .toBeDefined()
    expect(() => load('[rule_packs.p]\nsituations = "event"\nactions = { a = { executor = "e" } }\n'))
      .toThrow('situations 必须是非空字符串数组')
    expect(() => load('[rule_packs.p]\nsituations = []\nactions = { a = { executor = "e" } }\n'))
      .toThrow('situations 必须是非空字符串数组')
    expect(() => load('[rule_packs.p]\nsituations = ["bogus"]\nactions = { a = { executor = "e" } }\n'))
      .toThrow("'bogus' 不支持")
    expect(() => load('[rule_packs.p]\nsituations = ["event"]\nfoo = 1\nactions = { a = { executor = "e" } }\n'))
      .toThrow("含未知字段 'foo'")
    expect(() => load('[rule_packs.p]\nsituations = ["event"]\nactions = {}\n'))
      .toThrow('actions 必须是非空表')
  })

  it('match/situations/targeting/outcome 解析与校验', () => {
    const defs = load(`
[rule_packs.p]
situations = ["event", "threat"]
match = { kinds = [" threat "], facets_all = ["a"], facets_any = ["b"], intents = ["intentional"], roles = ["actor"], claim_truths = ["false"] }

[rule_packs.p.actions.a]
executor = "e"
targeting = { mode = "all", aggregate = "mean", when = "situation.other.constraint.coerced == 1" }
outcome = { kind = "kiss", facets = ["action", "kiss"], visibility = "present", perception = { difficulty = 70 }, payload = { key = "v" }, results = { ok = true } }
`)
    const pack = defs.rulePacks.p
    expect(pack.situations).toEqual(['event', 'threat'])
    expect(pack.match).toEqual({
      kinds: ['threat'],
      facetsAll: ['a'],
      facetsAny: ['b'],
      intents: ['intentional'],
      roles: ['actor'],
      claimTruths: ['false'],
    })
    expect(pack.actions.a.targeting).toEqual({
      mode: 'all',
      aggregate: 'mean',
      when: 'situation.other.constraint.coerced == 1',
    })
    expect(pack.actions.a.outcome).toEqual({
      kind: 'kiss',
      facets: ['action', 'kiss'],
      visibility: 'present',
      perception: { difficulty: 70 },
      payload: { key: 'v' },
      results: { ok: true },
    })

    const base = '[rule_packs.p]\nsituations = ["event"]\nactions = { a = { executor = "e", '
    expect(() => load(`${base}targeting = { mode = "bad" } } }\n`)).toThrow("mode 'bad' 非法")
    expect(() => load(`${base}targeting = { mode = "single", aggregate = "max" } } }\n`)).toThrow('aggregate 仅支持 mode = "all"')
    expect(() => load(`${base}targeting = { mode = "all", aggregate = "bad" } } }\n`)).toThrow("aggregate 'bad' 非法")
    expect(() => load(`${base}targeting = { mode = "all", foo = 1 } } }\n`)).toThrow("含未知字段 'foo'")
    expect(() => load(`${base}outcome = { visibility = "bad" } } }\n`)).toThrow("visibility 'bad' 非法")
    expect(() => load(`${base}outcome = { perception = { difficulty = 101 } } } }\n`)).toThrow('perception.difficulty 必须是 0..100')
    expect(() => load(`${base}outcome = { perception = { foo = 1 } } } }\n`)).toThrow("perception 含未知字段 'foo'")
    expect(() => load(`${base}outcome = { payload = 1 } } }\n`)).toThrow('payload 必须是表')
    expect(() => load(`${base}outcome = { foo = 1 } } }\n`)).toThrow("含未知字段 'foo'")
    expect(() => load(`${base}targeting = { mode = "all", when = "trait.x >=" } } }\n`)).toThrow('when 非法')
    expect(() => load(`${base}considerations = [{ source = "trait.shame", weight = 1, range = { from = 10, to = 5 } }] } }\n`)).toThrow('from < to')
    expect(() => load(`${base}modifiers = [{ add = 1, when = "trait.x >=" }] } }\n`)).toThrow('when 非法')
  })

  it('多默认层加载：interaction-system → 域插件默认层 → mod 层；mod 可覆盖默认字段与新增加行动', () => {
    const defs = loadInteractionDefinitions({
      '/mods/test-mod/definitions/interaction.toml': `
schema_version = 3
[rule_packs.ntr.actions.ntr_confront]
label = "MOD 对质"
base = 15
[rule_packs.custom]
situations = ["event"]
[rule_packs.custom.actions.custom_act]
executor = "wait_for_target"
base = 3
`,
      '/src/plugins/evidence-system/data/default/interaction.toml': readDefault('evidence-system'),
      '/src/plugins/h-exposure/data/default/interaction.toml': readDefault('h-exposure'),
      [DEFAULT_PATH]: readFileSync('src/plugins/interaction-system/data/default/interaction.toml', 'utf8'),
      '/src/plugins/ntr-system/data/default/interaction.toml': readDefault('ntr-system'),
    }, 'test-mod')
    expect(Object.keys(defs.rulePacks)).toEqual(expect.arrayContaining([
      'default', 'offer', 'exposure', 'ntr', 'threat', 'leverage', 'deception', 'custom',
    ]))
    // mod 覆盖 label/base，但继承 executor/dimensions/threshold
    expect(defs.rulePacks.ntr.actions.ntr_confront.label).toBe('MOD 对质')
    expect(defs.rulePacks.ntr.actions.ntr_confront.base).toBe(15)
    expect(defs.rulePacks.ntr.actions.ntr_confront.executor).toBe('wait_for_target')
    expect(defs.rulePacks.ntr.actions.ntr_confront.threshold).toBe(35)
    expect(defs.rulePacks.custom.actions.custom_act.base).toBe(3)
    // 跨层行动前缀：ntr_* / exposure_* / threat_* / leverage_* / deception_*
    expect(defs.rulePacks.ntr.actions.ntr_hide_deny).toBeDefined()
    expect(defs.rulePacks.exposure.actions.exposure_confront).toBeDefined()
    expect(defs.rulePacks.leverage.actions.leverage_comply).toBeDefined()
    expect(defs.rulePacks.deception.actions.deception_verify).toBeDefined()
  })

  it('跨默认层规则包/行动 id 冲突明确报错', () => {
    const layerA = 'schema_version = 3\n[rule_packs.a]\nsituations = ["event"]\nactions = { x = { executor = "e" } }\n'
    const layerB = 'schema_version = 3\n[rule_packs.b]\nsituations = ["event"]\nactions = { x = { executor = "e" } }\n'
    expect(() => loadInteractionDefinitions({
      '/src/plugins/a/data/default/interaction.toml': layerA,
      '/src/plugins/b/data/default/interaction.toml': layerB,
    }, 'm')).toThrow("行动 id 'x' 在规则包 'a'")
    const packDup = 'schema_version = 3\n[rule_packs.a]\nsituations = ["event"]\nactions = { y = { executor = "e" } }\n'
    expect(() => loadInteractionDefinitions({
      '/src/plugins/a/data/default/interaction.toml': layerA,
      '/src/plugins/b/data/default/interaction.toml': packDup,
    }, 'm')).toThrow("规则包 'a' 在默认层")
  })

  it('跨定义校验：新 situation.* 字段目录与旧字段移除；dim/trait/source 校验', () => {
    const evaluation: EvaluationDefinitions = { dimensions: { norm_conflict: {} } }
    const trait: TraitDefinitions = { roles: { shame: { min: -100, max: 100 } } } as never
    const badModifier = load(`
[rule_packs.p]
situations = ["event"]
when = "trait.shame >= 55 && situation.other.constraint.coerced == 0"
[rule_packs.p.actions.a]
executor = "e"
when = "situation.self.intent == 'intentional' && situation.facets.exposure == 1 && dim.norm_conflict >= 20"
considerations = [
  { source = "trait.shame", weight = 10, range = { from = 55, to = 100 } },
  { source = "situation.self.constraint.preventionCost", weight = 10 },
]
modifiers = [{ when = "situation.perception.difficulty >= 50 && situation.self.constraint.coercion == 1", mul = 0.5 }]
`)
    expect(() => validateInteractionCrossReferences(badModifier, evaluation, trait)).toThrow("未知情境字段 'situation.self.constraint.coercion'")
    const validModifier = load(`
[rule_packs.p]
situations = ["event"]
[rule_packs.p.actions.a]
executor = "e"
when = "situation.self.intent == 'intentional' && situation.facets.exposure == 1 && dim.norm_conflict >= 20"
targeting = { mode = "single", when = "situation.other.constraint.coerced == 0" }
considerations = [
  { source = "trait.shame", weight = 10, range = { from = 55, to = 100 } },
  { source = "situation.self.constraint.preventionCost", weight = 10 },
]
modifiers = [{ when = "situation.perception.difficulty >= 50", mul = 0.5 }]
`)
    expect(() => validateInteractionCrossReferences(validModifier, evaluation, trait)).not.toThrow()
    expect(() => validateInteractionCrossReferences(load('[rule_packs.p]\nsituations=["event"]\nwhen="situation.intent == \\"x\\""\nactions={a={executor="e"}}\n'), evaluation, trait))
      .toThrow("未知情境字段 'situation.intent'")
    expect(() => validateInteractionCrossReferences(load('[rule_packs.p]\nsituations=["event"]\nactions={a={executor="e", targeting={mode="single", when="situation.agency.coerced == 1"}}}\n'), evaluation, trait))
      .toThrow("未知情境字段 'situation.agency.coerced'")
    expect(() => validateInteractionCrossReferences(load('[rule_packs.p]\nsituations=["event"]\nactions={a={executor="e", when="situation.facet.exposure == 1"}}\n'), evaluation, trait))
      .toThrow("未知情境字段 'situation.facet.exposure'")
    expect(() => validateInteractionCrossReferences(load('[rule_packs.p]\nsituations=["event"]\nactions={a={executor="e", when="dim.missing >= 1"}}\n'), evaluation, trait))
      .toThrow("未定义的评价维度 'dim.missing'")
    expect(() => validateInteractionCrossReferences(load('[rule_packs.p]\nsituations=["event"]\nactions={a={executor="e", considerations=[{source="trait.missing", weight=1, range={from=0,to=1}}]}}\n'), evaluation, trait))
      .toThrow("未定义的语义角色 'trait.missing'")
    expect(() => validateInteractionCrossReferences(load('[rule_packs.p]\nsituations=["event"]\nactions={a={executor="e", considerations=[{source="situation.kind", weight=1}]}}\n'), evaluation, trait))
      .toThrow('不是数值字段')
    expect(() => validateInteractionCrossReferences(load('[rule_packs.p]\nsituations=["event"]\nactions={a={executor="e", considerations=[{source="situation.payload.x", weight=1, range={from=0,to=10}}]}}\n'), evaluation, trait))
      .not.toThrow()
  })

  it('运行期引用校验：执行器/叙事事件/provider/字段/范围元数据', () => {
    const defs = load(`
[rule_packs.p]
situations = ["event"]
[rule_packs.p.actions.a]
executor = "missing_exec"
when = "leverage.total >= 1 && evidence.nope >= 1"
considerations = [{ source = "leverage.total", weight = 10 }]
`)
    const issues = validateInteractionRuntimeReferences(defs, {
      hasExecutor: () => false,
      narrativeEventIds: new Set(['interaction:reaction']),
      hasContextProvider: id => id === 'leverage' || id === 'evidence',
      hasContextField: (provider, field) => provider === 'leverage' && field === 'total',
      hasFieldRange: (provider, field) => provider === 'leverage' && field === 'total',
    })
    expect(issues.map(i => i.kind).sort()).toEqual(['context_field', 'executor'])
    const noRange = validateInteractionRuntimeReferences(defs, {
      hasExecutor: () => true,
      narrativeEventIds: new Set(['interaction:reaction']),
      hasContextProvider: () => true,
      hasContextField: () => true,
      hasFieldRange: () => false,
    })
    expect(noRange.some(i => i.kind === 'range' && i.ref === 'leverage.total')).toBe(true)
    const noNarrative = validateInteractionRuntimeReferences(load(`
[rule_packs.p]
situations = ["event"]
[rule_packs.p.actions.a]
executor = "e"
narrative_event = "nope:event"
`), {
      hasExecutor: () => true,
      narrativeEventIds: new Set(['interaction:reaction']),
      hasContextProvider: () => true,
    })
    expect(noNarrative[0]).toMatchObject({ kind: 'narrative_event', ref: 'nope:event' })
  })
})

describe('interaction-system pending 状态（多目标 + 因果链）', () => {
  beforeEach(() => clearPending())
  afterEach(() => clearPending())

  function pending(overrides: Partial<PendingReaction> = {}): PendingReaction {
    return {
      id: 'reaction:1',
      characterId: 'girl',
      sourceEventId: 'exposure:1',
      targetIds: ['player'],
      situationType: 'event',
      dueAt: 500,
      reactionDelayMinutes: 30,
      actionId: null,
      rootEventId: 'exposure:1',
      causalDepth: 0,
      createdAt: 470,
      ...overrides,
    }
  }

  it('nextPendingId / put / get / list / remove / serialize / restore', () => {
    expect(nextPendingId()).toBe('reaction:1')
    const stored = putPending(pending())
    expect(stored).toEqual(pending())
    expect(getPending(' reaction:1 ')).toEqual(pending())
    expect(getPending('')).toBeNull()
    putPending(pending({ id: 'reaction:2', characterId: 'guard', targetIds: ['player', 'inn'], situationType: 'threat', rootEventId: 'exposure:1', causalDepth: 2 }))
    expect(nextPendingId()).toBe('reaction:3')
    expect(listPending()).toHaveLength(2)
    expect(listPending({ characterId: 'girl' })).toHaveLength(1)
    expect(listPending({ sourceEventId: 'exposure:1' })).toHaveLength(2)
    expect(listPending({ characterId: 'none' })).toEqual([])
    expect(removePending(' reaction:1 ')).toBe(true)
    expect(removePending('reaction:1')).toBe(false)
    const serialized = serializePending()
    clearPending()
    expect(serializePending()).toEqual([])
    restorePending(serialized)
    expect(getPending('reaction:2')!.targetIds).toEqual(['player', 'inn'])
    expect(getPending('reaction:2')!.situationType).toBe('threat')
    expect(() => restorePending('x')).toThrow('restore 数据必须是数组')
    expect(() => restorePending([serialized[0], serialized[0]])).toThrow('重复 pending')
    expect(() => restorePending([{ ...serialized[0], counterpartId: 'player' }])).toThrow('旧字段 counterpartId')
  })

  it('pending 保留 contextValues 并随存档恢复', () => {
    const stored = putPending(pending({ contextValues: { 'intimacy.stake.bonded.other.sexual': 60 } }))
    expect(stored.contextValues).toEqual({ 'intimacy.stake.bonded.other.sexual': 60 })
    const serialized = serializePending()
    clearPending()
    restorePending(serialized)
    expect(getPending('reaction:1')?.contextValues).toEqual({ 'intimacy.stake.bonded.other.sexual': 60 })
    expect(() => putPending(pending({
      id: 'reaction:2',
      contextValues: { 'x.y': 'bad' as never },
    }))).toThrow("contextValues['x.y'] 必须是有限数字")
  })

  it('normalizePending 校验与默认值', () => {
    expect(() => putPending({ ...pending(), id: '' })).toThrow('pending.id')
    expect(() => putPending({ ...pending(), targetIds: 'x' as never })).toThrow('targetIds 必须是字符串数组')
    expect(() => putPending({ ...pending(), targetIds: [' '] })).toThrow('targetIds[0]')
    expect(() => putPending({ ...pending(), situationType: 'bad' as never })).toThrow('situationType')
    expect(() => putPending({ ...pending(), reactionDelayMinutes: -1 })).toThrow('不能为负数')
    expect(() => putPending({ ...pending(), causalDepth: 1.5 })).toThrow('causalDepth 必须是非负整数')
    const minimal = putPending({
      id: 'reaction:9',
      characterId: 'a',
      sourceEventId: 'ev1',
      targetIds: [],
      dueAt: 1,
      reactionDelayMinutes: 0,
      actionId: null,
      createdAt: 0,
    } as unknown as PendingReaction)
    expect(minimal.situationType).toBe('event')
    expect(minimal.rootEventId).toBe('ev1')
    expect(minimal.causalDepth).toBe(0)
  })
})
