import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import {
  clearContextProviders,
  getContextFieldMeta,
  getContextProviderFields,
  hasContextField,
  hasContextProvider,
  resolveContextProvider,
} from '../../core/context-registry'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import type { PluginContext } from '../../core/types'
import { clearGameStateProviders, getGameStateProviders } from '../../core/save-system'
import type { EvaluationProfile, EvaluationResult } from '../evaluation-system/types'
import { encodeResponseStateForContext, RESPONSE_CONTEXT_FIELDS } from './derive'
import * as responseSystem from './index'
import { loadResponseDefinitions } from './load'
import {
  clearResponseStates,
  getResponseState,
  listResponseStates,
  serializeResponseStates,
} from './state'
import type { ResponseState, ResponseStateInput } from './types'

const registerRaw = (ns: string, methods: Record<string, any>): void => {
  apiSystem.register(ns, methods as never)
}


interface ResponseApi {
  deriveState: (subject: Record<string, unknown>) => ResponseState
  setState: (input: ResponseStateInput) => ResponseState
  getState: (characterId: string, targetId?: string | null) => ResponseState | null
  listStates: (characterId?: string) => ResponseState[]
}

const STATE_TOML = `
[state]
pain = { threat_loss = 0.4, norm_conflict = 0.4, social_face = 0.2 }
comfort = { attachment_love = 0.5, agency = 0.3, curiosity_opportunity = 0.2 }
arousal = { arousal = 1.0 }
[state.acceptance]
encourage = 50
accept = 20
endure = -10
`

let evaluationCalls: unknown[] = []

function profile(dimensions: Record<string, number>, counterpartId: string | null = 'player'): EvaluationProfile {
  return {
    situationId: 'ev1',
    situationType: 'event',
    characterId: 'girl',
    counterpartId,
    dimensions,
    missingTraits: [],
    missingContexts: [],
    evidence: [],
  }
}

function enable(options: {
  definitions?: string
  evaluation?: (subject: unknown) => EvaluationResult
} = {}): void {
  apiSystem.clear()
  clearContextProviders()
  clearGameStateProviders()
  clearResponseStates()
  evaluationCalls = []
  const raw = options.definitions ?? STATE_TOML
  putDefinition('response', loadResponseDefinitions({ '/test/response.toml': raw }, 'test-mod'))
  registerRaw('evaluation', {
    evaluate: (subject: unknown) => {
      evaluationCalls.push(subject)
      if (options.evaluation) return options.evaluation(subject)
      return {
        situation: (subject as any).situation,
        characterId: (subject as any).characterId,
        profiles: [
          profile({ threat_loss: 45, norm_conflict: 5, social_face: 21, attachment_love: 58, agency: 57, curiosity_opportunity: 80, arousal: 58 }),
        ],
      }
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
  responseSystem.onLoad(ctx)
  responseSystem.onEnable(ctx)
}

describe('response-system 收敛（状态存储 + 状态规则服务 + context provider）', () => {
  beforeEach(() => {
    apiSystem.clear()
    clearContextProviders()
    clearGameStateProviders()
    clearDefinitionData()
    clearResponseStates()
  })
  afterEach(() => {
    clearContextProviders()
    clearGameStateProviders()
    clearDefinitionData()
    clearResponseStates()
    apiSystem.clear()
  })

  it('API 仅注册 deriveState/setState/getState/listStates（无 getOptions/choose）', () => {
    enable()
    const entry = apiSystem.list().find(item => item.namespace === 'response')
    expect(entry?.methods).toEqual(['deriveState', 'getState', 'listStates', 'setState'])
    expect(apiSystem.has('response', 'getOptions')).toBe(false)
    expect(apiSystem.has('response', 'choose')).toBe(false)
  })

  it('定义 loader 只保留 [state]，旧 families 明确报迁移错误', () => {
    expect(() => loadResponseDefinitions({ '/test/response.toml': `[families.x]\nbase=1\n[state]\npain={}\ncomfort={}\narousal={}\n[state.acceptance]\nencourage=50\naccept=20\nendure=-10\n` }, 'test-mod'))
      .toThrow("含已移除字段 'families'")
    expect(() => loadResponseDefinitions({ '/test/response.toml': 'foo = 1\n' }, 'test-mod'))
      .toThrow("含未知顶层字段 'foo'")
    expect(() => loadResponseDefinitions({ '/test/response.toml': 'state = 1\n' }, 'test-mod'))
      .toThrow('state 必须是表')
    const defs = loadResponseDefinitions({ '/test/response.toml': STATE_TOML }, 'test-mod')
    expect(defs.state.acceptance).toEqual({ encourage: 50, accept: 20, endure: -10 })
  })

  it('deriveState 使用 EvaluationSubject 调 evaluation.evaluate 并按 [state] 规则推导（不写 store）', () => {
    enable()
    const api = apiSystem.bindSync<ResponseApi>('response')
    const input = {
      situation: { type: 'event', eventId: 'ev1' },
      characterId: 'girl',
      counterpartIds: ['player'],
    }
    const state = api.deriveState(input)
    // pain = .4*45 + .4*5 + .2*21 = 24；comfort = .5*58 + .3*57 + .2*80 = 62.1 → 62；arousal = 58
    // acceptance: 62-24=38 → accept (>=20, <50)
    expect(state).toEqual({
      characterId: 'girl',
      targetId: 'player',
      sourceEventId: 'ev1',
      pain: 24,
      comfort: 62,
      arousal: 58,
      acceptance: 'accept',
      selfAwareness: 'unknown',
      externalDisplay: 'unspoken',
    })
    expect(evaluationCalls).toEqual([input])
    expect(api.getState('girl', 'player')).toBeNull()

    expect(() => api.deriveState(null as never)).toThrow('response.deriveState: input 必须是对象')
    expect(() => api.deriveState({ situation: {}, characterId: '' })).toThrow('response.deriveState: characterId 必须是非空字符串')
    expect(() => api.deriveState({ situation: 1, characterId: 'girl' })).toThrow('response.deriveState: situation 必须是对象')
  })

  it('deriveState 优先选择非 null counterpart 画像', () => {
    enable({
      evaluation: subject => ({
        situation: (subject as any).situation,
        characterId: 'girl',
        profiles: [
          profile({ threat_loss: 0, norm_conflict: 0, social_face: 0, attachment_love: 100, agency: 0, curiosity_opportunity: 0, arousal: 0 }, null),
          profile({ threat_loss: 100, norm_conflict: 0, social_face: 0, attachment_love: 0, agency: 0, curiosity_opportunity: 0, arousal: 0 }, 'player'),
        ],
      }),
    })
    const api = apiSystem.bindSync<ResponseApi>('response')
    const state = api.deriveState({ situation: { type: 'event', eventId: 'ev1' }, characterId: 'girl' })
    expect(state.targetId).toBe('player')
    expect(state.pain).toBe(40)
    expect(state.comfort).toBe(0)
    expect(state.acceptance).toBe('oppose')
  })

  it('setState/getState/listStates：校验、覆盖、深拷贝与按角色过滤', () => {
    enable()
    const api = apiSystem.bindSync<ResponseApi>('response')
    const input: ResponseStateInput = {
      characterId: ' girl ',
      targetId: ' player ',
      sourceEventId: ' ev1 ',
      pain: 10,
      comfort: 30,
      arousal: 20,
      acceptance: 'endure',
      selfAwareness: 'recognized',
      externalDisplay: 'hint',
    }
    const saved = api.setState(input)
    expect(saved).toEqual({
      characterId: 'girl',
      targetId: 'player',
      sourceEventId: 'ev1',
      pain: 10,
      comfort: 30,
      arousal: 20,
      acceptance: 'endure',
      selfAwareness: 'recognized',
      externalDisplay: 'hint',
    })
    expect(saved).not.toBe(input)
    expect(api.getState('girl', 'player')).toEqual(saved)
    expect(api.getState('girl')).toBeNull()
    expect(api.getState('girl', 'player')).not.toBe(saved)
    expect(api.setState({ ...input, targetId: null, sourceEventId: null, pain: 50 })).toMatchObject({
      targetId: null,
      sourceEventId: null,
      pain: 50,
    })
    expect(api.getState('girl', null)!.pain).toBe(50)
    const other = api.setState({ ...input, characterId: 'boy', targetId: 'player' })
    expect(api.listStates().map(s => `${s.characterId}:${s.targetId}`)).toEqual(['girl:player', 'girl:null', 'boy:player'])
    expect(api.listStates('girl')).toHaveLength(2)
    expect(() => api.getState('', null)).toThrow('response.getState: characterId 必须是非空字符串')
    expect(() => api.listStates('')).toThrow('response.listStates: characterId 必须是非空字符串')
    expect(() => api.setState({ ...input, pain: 101 })).toThrow('pain 必须是 0..100')
    expect(() => api.setState({ ...input, acceptance: 'bad' as never })).toThrow("acceptance 'bad' 非法")
    expect(other.characterId).toBe('boy')
  })

  it('response context provider：字段元数据/数值编码/动态校验/按 (subject,other) 读取状态', () => {
    enable()
    const api = apiSystem.bindSync<ResponseApi>('response')
    api.setState({
      characterId: 'girl',
      targetId: 'player',
      sourceEventId: 'ev1',
      pain: 10,
      comfort: 80,
      arousal: 55,
      acceptance: 'encourage',
      selfAwareness: 'denied',
      externalDisplay: 'state',
    })
    expect(hasContextProvider('response')).toBe(true)
    expect(hasContextField('response', 'pain')).toBe(true)
    expect(hasContextField('response', 'acceptance')).toBe(true)
    expect(hasContextField('response', 'nope')).toBe(false)
    expect(getContextProviderFields('response')).toEqual(RESPONSE_CONTEXT_FIELDS)
    expect(getContextFieldMeta('response', 'acceptance')).toMatchObject({ min: 0, max: 3 })
    expect(getContextFieldMeta('response', 'nope')).toBeNull()

    expect(encodeResponseStateForContext({
      pain: 10, comfort: 80, arousal: 55,
      acceptance: 'encourage', selfAwareness: 'denied', externalDisplay: 'state',
    })).toEqual({
      pain: 10, comfort: 80, arousal: 55,
      acceptance: 3, selfAwareness: 2, externalDisplay: 3,
    })

    const request = { subjectId: 'girl', otherId: 'player', situation: undefined }
    expect(resolveContextProvider('response', request)).toEqual({
      pain: 10, comfort: 80, arousal: 55,
      acceptance: 3, selfAwareness: 2, externalDisplay: 3,
    })
    expect(resolveContextProvider('response', { subjectId: 'girl', otherId: null, situation: undefined })).toBeNull()
    expect(resolveContextProvider('response', { subjectId: 'girl', otherId: 'nobody', situation: undefined })).toBeNull()
  })

  it('save provider 序列化/恢复/重置', () => {
    enable()
    const api = apiSystem.bindSync<ResponseApi>('response')
    api.setState({
      characterId: 'girl', targetId: 'player',
      pain: 10, comfort: 30, arousal: 20,
      acceptance: 'endure', selfAwareness: 'unknown', externalDisplay: 'unspoken',
    })
    const provider = getGameStateProviders().find(p => p.id === 'response-system')!
    const payload = provider.serialize()
    expect(serializeResponseStates()).toEqual(payload.states)
    clearResponseStates()
    expect(getResponseState('girl', 'player')).toBeNull()
    provider.restore(payload)
    expect(getResponseState('girl', 'player')).toEqual(payload.states[0])
    expect(listResponseStates()).toHaveLength(1)
    expect(() => provider.restore({ states: [payload.states[0], payload.states[0]] }))
      .toThrow('response: restore 数据包含重复状态')
    provider.restore(undefined as never)
    expect(listResponseStates()).toEqual([])
  })
})
