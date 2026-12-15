import { beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { onEnable } from './index'
import type { KnowerState } from '../proposition-system/types'

interface EventFixture {
  known?: Record<string, KnowerState>
}

interface PropositionFixture {
  known?: Record<string, KnowerState>
}

function enable(fixture: {
  events?: Record<string, EventFixture>
  propositions?: Record<string, PropositionFixture>
  evaluation?: { evaluate: (subject: any) => any }
  interaction?: { decide: (input: any, options?: any) => any; execute: (input: any) => Promise<any> }
  relationship?: {
    get: (actorId: string, targetId: string) => any
    listAgreements?: (filter?: { status?: string }) => any[]
  }
  stake?: { get: (charId: string, targetId: string) => any }
} = {}): any {
  const events = fixture.events ?? {}
  const propositions = fixture.propositions ?? {}

  apiSystem.register('event-fact', {
    get: (id: string) => (Object.prototype.hasOwnProperty.call(events, id) ? { id } : null),
  } as any)
  apiSystem.register('proposition', {
    get: (id: string) => (Object.prototype.hasOwnProperty.call(propositions, id) ? { id } : null),
    getKnower: (id: string, charId: string) => propositions[id]?.known?.[charId] ?? null,
  } as any)
  apiSystem.register('observation', {
    getEventKnowledge: (eventId: string, charId: string) => events[eventId]?.known?.[charId] ?? null,
  } as any)
  apiSystem.register('relationship', {
    get: fixture.relationship?.get ?? ((actorId: string, targetId: string) => ({
      actorId,
      targetId,
      values: {},
      roles: [],
      consents: [],
    })),
    listAgreements: fixture.relationship?.listAgreements ?? (() => []),
  } as any)
  apiSystem.register('stake', {
    get: fixture.stake?.get ?? (() => ({
      romantic: 0,
      sexual: 0,
      partner: 0,
      exclusiveExpectation: 0,
      investment: 0,
      confidence: 0,
      evidence: [],
      roles: [],
    })),
  } as any)
  apiSystem.register('evaluation', {
    evaluate: fixture.evaluation?.evaluate ?? ((subject: any) => ({
      situation: subject.situation,
      characterId: subject.characterId,
      profiles: [],
    })),
  } as any)
  apiSystem.register('interaction', {
    decide: fixture.interaction?.decide ?? (() => ({
      appraisal: {},
      options: [],
      recommended: null,
      trace: { missingContexts: [], rejectedPacks: [], rejectedActions: [], detail: 'summary' },
    })),
    execute: fixture.interaction?.execute ?? (async (input: any) => ({
      status: 'cancelled',
      actionId: input.actionId,
      targetIds: input.targetIds ?? [],
    })),
  } as any)

  let intimacyApi: any
  onEnable({
    api: {
      register: (ns: string, methods: any) => {
        if (ns === 'intimacy') {
          intimacyApi = methods
          apiSystem.register(ns, methods)
        }
      },
      bindSync: (ns: string) => apiSystem.bindSync<any>(ns),
      call: (ns: string, method: string, ...args: any[]) => apiSystem.call(ns, method, ...args),
    },
  } as any)
  return intimacyApi
}

const witness: KnowerState = { level: 'certain', basis: 'witness', source: 'e_see' }
const told: KnowerState = { level: 'believe', basis: 'told', source: 'b' }

describe('intimacy-situation 情境帧与焦点视角', () => {
  beforeEach(() => {
    apiSystem.clear()
  })

  it('同一条 compose 入口接受 1 人、2 人、3 人及未绑定角色位', () => {
    const api = enable()
    const solo = api.compose({ roles: { subject: ['a'] } })
    const pair = api.compose({ roles: { left: ['a'], right: ['b'] } })
    const group = api.compose({ roles: { wearer: ['a'], observer: ['b'], audience: [] } })

    expect(solo.roles).toEqual({ subject: ['a'] })
    expect(pair.roles).toEqual({ left: ['a'], right: ['b'] })
    expect(group.roles.audience).toEqual([])
    expect(group.occurrences).toEqual([])
  })

  it('一对一事件：双方各自视角包含该事件，未参与角色不包含', () => {
    const api = enable({
      events: { e_pair: { known: { a: witness, b: { level: 'certain', basis: 'witness' } } } },
    })
    const frame = api.compose({
      roles: { left: ['a'], right: ['b'] },
      occurrences: [{ kind: 'event', eventId: 'e_pair' }],
    })

    const a = api.getPerspective(frame, 'a')
    const c = api.getPerspective(frame, 'c')
    expect(a.events).toHaveLength(1)
    expect(a.events[0].eventId).toBe('e_pair')
    expect(a.events[0].knowledge.level).toBe('certain')
    expect(c.events).toEqual([])
  })

  it('NTR：缺席的伴侣只有在自己知道命题时才有该情境视角', () => {
    const api = enable({
      events: { e_affair: { known: { b: witness, c: witness } } },
      propositions: { p_affair: { known: { a: told } } },
    })
    const frame = api.compose({
      roles: { stakeholder: ['a'], bonded: ['b'], other: ['c'], audience: [] },
      occurrences: [{ kind: 'proposition', propositionId: 'p_affair' }],
    })

    const aView = api.getPerspective(frame, 'a')
    const bView = api.getPerspective(frame, 'b')
    expect(aView.propositions).toHaveLength(1)
    expect(aView.propositions[0].knowledge).toEqual(told)
    expect(bView.propositions).toEqual([])
  })

  it('服装暴露：持续状态可由事件揭示，但只有实际知情者获得它；主体知道自己穿着', () => {
    const api = enable({
      events: { e_see: { known: { b: witness } } },
    })
    const frame = api.compose({
      roles: { wearer: ['a'], observer: ['b'], bystander: ['c'], audience: [] },
      occurrences: [
        { kind: 'event', eventId: 'e_see' },
        {
          kind: 'state',
          id: 'outfit',
          domain: 'clothing',
          subjectId: 'a',
          summary: '衣料滑落',
          revealedByEventIds: ['e_see'],
        },
      ],
    })

    const wearer = api.getPerspective(frame, 'a')
    const observer = api.getPerspective(frame, 'b')
    const bystander = api.getPerspective(frame, 'c')

    expect(wearer.events).toEqual([])
    expect(wearer.states).toEqual([
      expect.objectContaining({
        kind: 'state',
        sources: ['self'],
        state: expect.objectContaining({ id: 'outfit', domain: 'clothing' }),
      }),
    ])
    expect(observer.events.map((item: any) => item.eventId)).toEqual(['e_see'])
    expect(observer.states[0].sources).toEqual(['event:e_see'])
    expect(bystander.events).toEqual([])
    expect(bystander.states).toEqual([])
  })

  it('主体后来得知被看到：同一状态有两个来源，但不凭空获得他人视角', () => {
    const api = enable({
      events: { e_see: { known: { a: told, b: witness } } },
    })
    const frame = api.compose({
      roles: { wearer: ['a'], observer: ['b'] },
      occurrences: [
        { kind: 'event', eventId: 'e_see' },
        {
          kind: 'state',
          id: 'outfit',
          domain: 'clothing',
          subjectId: 'a',
          revealedByEventIds: ['e_see'],
        },
      ],
    })

    const wearer = api.getPerspective(frame, 'a')
    expect(wearer.events.map((item: any) => item.eventId)).toEqual(['e_see'])
    expect(wearer.states[0].sources).toEqual(['self', 'event:e_see'])
  })

  it('状态可通过命题得知；knownBySubject=false 的主体不因身份自动获得它', () => {
    const api = enable({
      propositions: { p_told: { known: { a: told, d: told } } },
    })
    const frame = api.compose({
      roles: { subject: ['a'], hearer: ['d'] },
      occurrences: [{
        kind: 'state',
        id: 'private_state',
        domain: 'test',
        subjectId: 'a',
        knownBySubject: false,
        revealedByPropositionIds: ['p_told'],
      }],
    })

    expect(api.getPerspective(frame, 'a').states[0].sources).toEqual(['proposition:p_told'])
    expect(api.getPerspective(frame, 'd').states[0].sources).toEqual(['proposition:p_told'])
  })

  it('角色位知情：self/public/揭示证据分别生效，未知名不泄露持有人', () => {
    const api = enable({
      events: { e_affair: { known: { a: witness, b: witness } } },
    })
    const frame = api.compose({
      roles: { stakeholder: ['a'], bonded: ['b'], other: ['c'], audience: [] },
      occurrences: [{ kind: 'event', eventId: 'e_affair' }],
      focusEventId: 'e_affair',
      roleAwareness: {
        bonded: { public: true },
        other: { revealedByEventIds: ['e_affair'] },
      },
    })

    const aRoles = Object.fromEntries(api.getPerspective(frame, 'a').roles.map((r: any) => [r.role, r]))
    expect(aRoles.stakeholder).toMatchObject({ known: true, holders: ['a'], sources: ['self'] })
    expect(aRoles.bonded).toMatchObject({ known: true, holders: ['b'], sources: ['public'] })
    expect(aRoles.other).toMatchObject({ known: true, holders: ['c'], sources: ['event:e_affair'] })
    expect(aRoles.audience).toMatchObject({ known: false, holders: [] })

    const cRoles = Object.fromEntries(api.getPerspective(frame, 'c').roles.map((r: any) => [r.role, r]))
    expect(cRoles.other).toMatchObject({ known: true, holders: ['c'], sources: ['self'] })
    expect(cRoles.bonded).toMatchObject({ known: true, holders: ['b'], sources: ['public'] })
    expect(cRoles.stakeholder).toMatchObject({ known: false, holders: [] })
  })

  it('意图归因按角色裁剪，并可与事件中的客观意图不同', () => {
    const api = enable({ events: { e1: { known: { a: witness } } } })
    const frame = api.compose({
      roles: { actor: ['b'], observer: ['a'] },
      occurrences: [{ kind: 'event', eventId: 'e1' }],
      intentAttributions: [
        { eventId: 'e1', actorId: 'b', byCharacterId: 'a', intent: 'intentional', source: 'told' },
        { eventId: 'e1', actorId: 'b', byCharacterId: 'c', intent: 'accidental' },
      ],
    })

    expect(api.getPerspective(frame, 'a').intentAttributions).toEqual([{
      eventId: 'e1',
      actorId: 'b',
      byCharacterId: 'a',
      intent: 'intentional',
      source: 'told',
    }])
    expect(api.getPerspective(frame, 'c').intentAttributions[0].intent).toBe('accidental')
    expect(api.getPerspective(frame, 'b').intentAttributions).toEqual([])
  })

  it('focusEventId 必须是 occurrences 中的事件；roleAwareness 只引用已有角色位', () => {
    const api = enable({ events: { e1: {} } })
    expect(() => api.compose({
      roles: { a: ['x'] },
      occurrences: [],
      focusEventId: 'e1',
    })).toThrow("focusEventId 'e1' 必须是 occurrences 中的事件发生项")
    expect(() => api.compose({
      roles: { a: ['x'] },
      roleAwareness: { missing: { public: true } },
    })).toThrow("roleAwareness 引用了不存在的角色位 'missing'")
    expect(() => api.compose({
      roles: { a: ['x'] },
      roleAwareness: { a: { public: 'yes' } },
    })).toThrow('roleAwareness.a.public 必须是布尔值')
    expect(() => api.compose({
      roles: { a: ['x'] },
      occurrences: [{ kind: 'event', eventId: 'e1' }],
      intentAttributions: [{ eventId: 'e1', actorId: 'x', byCharacterId: 'a', intent: 'bad' }],
    })).toThrow("intent 'bad' 不支持")
  })

  it('evaluate：按已知角色位解析 counterpart，未知情时不评价', () => {
    const calls: any[] = []
    const api = enable({
      events: { e_affair: { known: { a: witness } } },
      evaluation: {
        evaluate: (subject: any) => {
          calls.push(subject)
          return { situation: subject.situation, characterId: subject.characterId, profiles: [] }
        },
      },
      relationship: {
        get: (actorId: string, targetId: string) => ({
          actorId,
          targetId,
          values: { affection: actorId === 'a' && targetId === 'b' ? 70 : 30 },
          roles: [],
          consents: actorId === 'a' && targetId === 'b'
            ? [{ act: 'sex', policy: 'allow', since: 0, origin: 'test' }]
            : [],
        }),
        listAgreements: () => [{
          type: 'exclusive',
          parties: ['a', 'b'],
          status: 'active',
        }],
      },
      stake: {
        get: (charId: string, targetId: string) => ({
          romantic: 0,
          sexual: charId === 'b' && targetId === 'c' ? 50 : 0,
          partner: 0,
          exclusiveExpectation: 0,
          investment: 0,
          confidence: 0,
          evidence: [],
          roles: [],
        }),
      },
    })
    const frame = api.compose({
      roles: { stakeholder: ['a'], bonded: ['b'], other: ['c'], audience: [] },
      occurrences: [{ kind: 'event', eventId: 'e_affair' }],
      focusEventId: 'e_affair',
      roleAwareness: {
        bonded: { public: true },
        other: { public: true },
      },
    })

    const result = api.evaluate({ frame, characterId: 'a' })
    expect(result.known).toBe(true)
    expect(result.counterpartIds).toEqual(['b', 'c'])
    expect(result.contextValues).toMatchObject({
      'intimacy.relation.stakeholder.bonded.affection': 70,
      'intimacy.relation.stakeholder.other.affection': 30,
      'intimacy.consent.stakeholder.bonded.sex': 1,
      'intimacy.agreement.stakeholder.bonded.exclusive': 1,
      'intimacy.stake.bonded.other.sexual': 50,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      situation: { type: 'event', eventId: 'e_affair' },
      characterId: 'a',
      counterpartIds: ['b', 'c'],
    })
    expect(calls[0].contextValues).toEqual(result.contextValues)

    const onlyBonded = api.evaluate({ frame, characterId: 'a', counterpartRoles: ['bonded'] })
    expect(onlyBonded.counterpartIds).toEqual(['b'])

    const unknown = api.evaluate({ frame, characterId: 'c' })
    expect(unknown.known).toBe(false)
    expect(unknown.evaluation).toBeNull()
    expect(unknown.counterpartIds).toEqual(['b'])
    expect(calls).toHaveLength(2)

    const noFocus = api.compose({ roles: { a: ['a'] }, occurrences: [] })
    expect(() => api.evaluate({ frame: noFocus, characterId: 'a' }))
      .toThrow('情境帧缺少 focusEventId')
    expect(() => api.evaluate({ frame, characterId: 'a', counterpartRoles: ['missing'] }))
      .toThrow("不存在的角色位 'missing'")
  })

  it('decide：只对知情焦点调用交互决策，并传递角色位过滤与 detail', () => {
    const decisions: Array<{ input: any; options: any }> = []
    const decision = { options: [], recommended: null }
    const api = enable({
      events: { e_affair: { known: { a: witness } } },
      interaction: {
        decide: (input: any, options?: any) => {
          decisions.push({ input, options })
          return decision
        },
        execute: async () => ({ status: 'cancelled', actionId: 'x', targetIds: [] }),
      },
    })
    const frame = api.compose({
      roles: { stakeholder: ['a'], bonded: ['b'], other: ['c'] },
      occurrences: [{ kind: 'event', eventId: 'e_affair' }],
      focusEventId: 'e_affair',
      roleAwareness: { bonded: { public: true } },
    })

    const known = api.decide({ frame, characterId: 'a', counterpartRoles: ['bonded'], detail: 'summary' })
    expect(known.decision).toBe(decision)
    expect(known.counterpartIds).toEqual(['b'])
    expect(decisions).toHaveLength(1)
    expect(decisions[0].input).toMatchObject({
      situation: { type: 'event', eventId: 'e_affair' },
      characterId: 'a',
      counterpartIds: ['b'],
    })
    expect(decisions[0].input.contextValues).toEqual(known.contextValues)
    expect(decisions[0].options).toEqual({ detail: 'summary' })

    const unknown = api.decide({ frame, characterId: 'b' })
    expect(unknown.decision).toBeNull()
    expect(decisions).toHaveLength(1)
    expect(() => api.decide({ frame, characterId: 'a', detail: 'verbose' }))
      .toThrow("detail 必须是 'summary' 或 'full'")
  })

  it('多持有人角色位：作为目标时全部解析，角色相对上下文不生成歧义字段', () => {
    const api = enable({ events: { e_group: { known: { a: witness } } } })
    const frame = api.compose({
      roles: { partner: ['b'], participants: ['b', 'c', 'd'], observer: ['a'] },
      occurrences: [{ kind: 'event', eventId: 'e_group' }],
      focusEventId: 'e_group',
      roleAwareness: {
        participants: { revealedByEventIds: ['e_group'] },
      },
    })

    const result = api.evaluate({ frame, characterId: 'a', counterpartRoles: ['participants'] })
    expect(result.known).toBe(true)
    expect(result.counterpartIds).toEqual(['b', 'c', 'd'])
    expect(result.contextValues).toEqual({})
  })

  it('execute：按角色位限制候选目标，交给 interaction 执行并写回结果', async () => {
    const decideCalls: any[] = []
    const executeCalls: any[] = []
    const api = enable({
      events: { e_affair: { known: { a: witness } } },
      interaction: {
        decide: (input: any) => {
          decideCalls.push(input)
          return {
            options: [{ actionId: 'ntr_confront', available: true, score: 70, threshold: 35, targetIds: ['b'] }],
            recommended: { actionId: 'ntr_confront', targetIds: ['b'] },
          }
        },
        execute: async (input: any) => {
          executeCalls.push(input)
          return { status: 'done', actionId: input.actionId, targetIds: input.targetIds, actionEvent: {} }
        },
      },
    })
    const frame = api.compose({
      roles: { stakeholder: ['a'], bonded: ['b'], other: ['c'] },
      occurrences: [{ kind: 'event', eventId: 'e_affair' }],
      focusEventId: 'e_affair',
      roleAwareness: { bonded: { public: true }, other: { public: true } },
    })

    const result = await api.execute({
      frame,
      characterId: 'a',
      actionId: 'ntr_confront',
      targetRoles: ['bonded'],
    })
    expect(result.status).toBe('done')
    expect(decideCalls[0].counterpartIds).toEqual(['b'])
    expect(executeCalls).toHaveLength(1)
    expect(executeCalls[0]).toMatchObject({
      situation: { type: 'event', eventId: 'e_affair' },
      characterId: 'a',
      actionId: 'ntr_confront',
      targetIds: ['b'],
    })
    expect(executeCalls[0].contextValues).toEqual(decideCalls[0].contextValues)

    await expect(api.execute({ frame, characterId: 'a', actionId: 'missing' }))
      .rejects.toThrow("行动 'missing' 不在情境事件 'e_affair' 的可选行动中")
    await expect(api.execute({ frame, characterId: 'b', actionId: 'ntr_confront' }))
      .rejects.toThrow("尚未知晓情境事件 'e_affair'")
    expect(decideCalls).toHaveLength(2)
  })

  it('不修改调用方输入；返回值可安全修改', () => {
    const api = enable()
    const input = { roles: { a: ['x'] }, occurrences: [] }
    const frame = api.compose(input)
    expect(frame).not.toBe(input)
    expect(frame.roles).not.toBe(input.roles)
    frame.roles.a.push('y')
    expect(input.roles.a).toEqual(['x'])
  })

  it('校验角色位、引用与状态断言，错误带 API 前缀', () => {
    const api = enable({ events: { e1: {} }, propositions: { p1: {} } })

    expect(() => api.compose({ roles: {} })).toThrow('intimacy.compose: roles 至少需要一个角色位')
    expect(() => api.compose({ roles: { a: 'x' } })).toThrow('roles.a 必须是角色 ID 数组')
    expect(() => api.compose({ roles: { a: ['x', 'x'] } })).toThrow("持有人 'x' 重复")
    expect(() => api.compose({ roles: { a: ['x'] }, occurrences: [{ kind: 'event', eventId: 'missing' }] }))
      .toThrow("事件 'missing' 不存在")
    expect(() => api.compose({ roles: { a: ['x'] }, occurrences: [{ kind: 'proposition', propositionId: 'missing' }] }))
      .toThrow("命题 'missing' 不存在")
    expect(() => api.compose({
      roles: { a: ['x'] },
      occurrences: [{
        kind: 'state', id: 's', domain: 'clothing', subjectId: 'x', revealedByEventIds: ['missing'],
      }],
    })).toThrow("引用的事件 'missing' 不存在")
    expect(() => api.compose({
      roles: { a: ['x'] },
      occurrences: [
        { kind: 'state', id: 's', domain: 'clothing', subjectId: 'x' },
        { kind: 'state', id: 's', domain: 'clothing', subjectId: 'y' },
      ],
    })).toThrow("状态断言 's' 在 occurrences 中重复")
    expect(() => api.compose({ roles: { a: ['x'] }, occurrences: [{ kind: 'unknown' }] }))
      .toThrow("kind 'unknown' 不支持")
    expect(() => api.getPerspective({ roles: { a: ['x'] }, occurrences: [] }, ' '))
      .toThrow('intimacy.getPerspective: characterId 必须是非空字符串')
  })
})
