import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { clearContextProviders, registerContextProvider } from '../../core/context-registry'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import type { PluginContext } from '../../core/types'
import { clearEventFacts, getEventFact, recordEventFact } from '../event-fact-system/store'
import type { EventFactInput } from '../event-fact-system/types'
import * as evaluationSystem from './index'
import { loadEvaluationDefinitions } from './load'
import type { EvaluationResult } from './types'

const registerRaw = (ns: string, methods: Record<string, any>): void => {
  apiSystem.register(ns, methods as never)
}


let traitValues: Record<string, Record<string, number>> = {}

function eventInput(overrides: Partial<EventFactInput> = {}): EventFactInput {
  return {
    id: 'ev1',
    kind: 'exposure',
    summary: '事件',
    actors: [
      { characterId: 'player', role: 'actor', intent: 'accidental' },
      { characterId: 'girl', role: 'target', intent: 'intentional' },
      { characterId: 'guard', role: 'present' },
    ],
    perception: { visibility: { type: 'witnessed', witnessIds: ['girl', 'guard'] }, difficulty: 60 },
    facets: ['exposure', 'sexual'],
    constraints: { girl: { coerced: true } },
    ...overrides,
  }
}

function enableWith(rawBody: string): void {
  apiSystem.clear()
  clearEventFacts()
  clearContextProviders()
  putDefinition('evaluation', loadEvaluationDefinitions({ '/test/evaluation.toml': rawBody }, 'test-mod'))
  registerRaw('event-fact', { get: (id: string) => getEventFact(id) })
  registerRaw('trait', {
    get: (charId: string, role: string) => {
      const value = traitValues[charId]?.[role]
      return value === undefined ? null : value
    },
  })
  const ctx: PluginContext = {
    api: {
      register: (namespace, methods) =>
        apiSystem.register(namespace, methods as unknown as Parameters<typeof apiSystem.register>[1]),
      call: (namespace, method, ...args) => apiSystem.call(namespace, method, ...args),
      bind: <T extends object>(namespace: string) => apiSystem.bind<T>(namespace),
      bindSync: <T extends object>(namespace: string) => apiSystem.bindSync<T>(namespace),
    },
    commands: commandRegistry as unknown as PluginContext['commands'],
    parent: null,
    events: eventBus as unknown as PluginContext['events'],
  }
  evaluationSystem.onEnable(ctx)
}

function evalGirl(counterpartId = 'player', eventId = 'ev1'): EvaluationResult {
  return apiSystem.callSync('evaluation', 'evaluate', {
    situation: { type: 'event', eventId },
    characterId: 'girl',
    counterpartIds: [counterpartId],
  }) as EvaluationResult
}

describe('evaluation-system 维度 modifiers 与天赋公式点（v4）', () => {
  beforeEach(() => {
    traitValues = {}
    clearDefinitionData()
  })
  afterEach(() => {
    clearDefinitionData()
    clearContextProviders()
    clearEventFacts()
    apiSystem.clear()
  })

  it('modifiers：满足 when 时先 add 再 mul；条件可读 situation.self/other/facets/perception 与 trait/context', () => {
    traitValues.girl = { shame: 80, self_control: 40 }
    enableWith(`
[dimensions.norm]
base = 10
facets = { exposure = 10, sexual = 5 }
traits = { shame = 0.2 }
context = { "stake.partner" = 0.1 }
modifiers = [
  { when = "trait.shame >= 60", add = 15 },
  { when = "situation.other.intent == \\"accidental\\" && situation.facets.exposure == 1", mul = 2 },
  { when = "situation.self.constraint.coerced == 1", add = 100 },
  { when = "situation.perception.difficulty >= 50", add = 5 },
  { when = "situation.other.constraint.coerced == 1", add = 100 },
]
`)
    registerContextProvider('stake', () => ({ partner: 100 }))
    recordEventFact(eventInput())
    const profile = evalGirl().profiles[0]
    // base 10 + facets 15 + trait 16 + context 10 = 51；+15+100+5 = 171；×2 = 342 → clamp 100
    expect(profile.dimensions.norm).toBe(100)
    expect(profile.evidence).toEqual([
      'norm:facet:exposure',
      'norm:facet:sexual',
      'norm:trait:shame=80',
      'norm:context:stake.partner=100',
      'norm:modifier[0]:add=15:mul=1:applied=true',
      'norm:modifier[1]:add=0:mul=2:applied=true',
      'norm:modifier[2]:add=100:mul=1:applied=true',
      'norm:modifier[3]:add=5:mul=1:applied=true',
      'norm:modifier[4]:add=100:mul=1:applied=false',
    ])

    // 改场景使部分条件不满足：other.intent 非 accidental、difficulty 40
    recordEventFact(eventInput({
      id: 'ev2',
      actors: [
        { characterId: 'player', role: 'actor', intent: 'intentional' },
        { characterId: 'girl', role: 'target', intent: 'intentional' },
        { characterId: 'guard', role: 'present' },
      ],
      constraints: {},
      perception: { visibility: { type: 'witnessed', witnessIds: ['girl'] }, difficulty: 40 },
    }))
    const p2 = evalGirl('player', 'ev2').profiles[0]
    // 51 +15 = 66
    expect(p2.dimensions.norm).toBe(66)
    const modifierLines = p2.evidence.filter(line => line.startsWith('norm:modifier'))
    expect(modifierLines[1]).toBe('norm:modifier[1]:add=0:mul=2:applied=false')
    expect(modifierLines[2]).toBe('norm:modifier[2]:add=100:mul=1:applied=false')
    expect(modifierLines[3]).toBe('norm:modifier[3]:add=5:mul=1:applied=false')
  })

  it('modifier 缺字段 fail-closed（带 ! 也不反转），并记录缺失输入', () => {
    enableWith(`
[dimensions.d]
base = 20
modifiers = [
  { when = "!(trait.nope >= 1)", add = 100 },
  { when = "trait.shame >= 1", add = 5 },
]
`)
    traitValues.girl = { shame: 10 }
    recordEventFact(eventInput())
    const profile = evalGirl().profiles[0]
    expect(profile.dimensions.d).toBe(25)
    expect(profile.missingContexts).toEqual(['trait.nope'])
    expect(profile.evidence).toContain('d:modifier[0]:add=100:mul=1:applied=false')
  })

  it('天赋公式点 evaluation.<dim>：保留 modifiers 后应用 plus/multiply（含 facets 过滤）', () => {
    traitValues.girl = { shame: 50 }
    enableWith(`
[dimensions.d]
base = 20
facets = { exposure = 10 }
modifiers = [
  { add = 10 },
]
`)
    recordEventFact(eventInput())
    registerRaw('talents', {
      getModifiers: (charId: string, formula: string, opts: { facets: string[] }) => {
        expect(charId).toBe('girl')
        if (formula !== 'evaluation.d') return []
        if (!opts.facets.includes('exposure')) return []
        return [{ plus: 5 }, { multiply: 0.5 }, { plus: 2, multiply: 0.25 }]
      },
    })
    const profile = evalGirl().profiles[0]
    // base 20 + facet 10 + modifier add 10 = 40；talent (40 + 7) × (1 + 0.75) = 82.25 → 82
    expect(profile.dimensions.d).toBe(82)
    expect(profile.evidence).toContain('d:talent:plus=7:multiply=0.75')

    // 没有 exposure facet → 天赋过滤为空
    recordEventFact(eventInput({ id: 'ev2', facets: ['sexual'] }))
    const p2 = evalGirl('player', 'ev2').profiles[0]
    expect(p2.dimensions.d).toBe(30)
  })

  it('loader 接受新 situation.facets.* 条件写法', () => {
    enableWith(`[dimensions.d]\nbase = 10\nmodifiers = [{ when = "situation.facets.exposure == 1", add = 10 }]\n`)
    traitValues.girl = {}
    recordEventFact(eventInput())
    expect(evalGirl().profiles[0].dimensions.d).toBe(20)
  })
})
