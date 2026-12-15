import { beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { deriveNtrView } from './derive'
import { onEnable } from './index'
import { onEnable as enableIntimacy } from '../intimacy-situation'
import type { StakeProfile } from '../stake-system/types'

function profile(patch: Partial<StakeProfile> = {}): StakeProfile {
  return {
    romantic: 0,
    sexual: 0,
    partner: 0,
    exclusiveExpectation: 0,
    investment: 0,
    confidence: 80,
    evidence: [],
    roles: [],
    ...patch,
  }
}

function enableWith(profiles: Record<string, StakeProfile>, awareness: 'unknown' | 'certain' = 'certain'): any {
  apiSystem.register('stake', {
    get: (a: string, b: string) => profiles[`${a}>${b}`] ?? profile(),
  } as any)
  apiSystem.register('intimacy', {
    compose: (input: any) => ({
      roles: input.roles,
      occurrences: input.occurrences ?? [],
    }),
    getPerspective: (frame: any, characterId: string) => ({
      characterId,
      events: [],
      states: [],
      propositions: awareness === 'unknown'
        ? []
        : frame.occurrences
          .filter((item: any) => item.kind === 'proposition')
          .map((item: any) => ({
            kind: 'proposition',
            propositionId: item.propositionId,
            knowledge: { level: awareness },
          })),
    }),
  } as any)
  let ntrApi: any
  onEnable({
    api: {
      register: (ns: string, methods: any) => {
        if (ns === 'ntr') {
          ntrApi = methods
          apiSystem.register(ns, methods)
        }
      },
      bindSync: (ns: string) => apiSystem.bindSync<any>(ns),
    },
  } as any)
  return ntrApi
}

describe('ntr-system 只读视图', () => {
  beforeEach(() => {
    apiSystem.clear()
  })

  it('夫妻 + 第三方 + 不知情：NTR 家族、违约、非主观', () => {
    const view = deriveNtrView({
      stakeholderStake: profile({ partner: 100, exclusiveExpectation: 100, romantic: 40, roles: ['spouse'] }),
      bondedStake: profile({ partner: 100, exclusiveExpectation: 100, romantic: 40, roles: ['spouse'] }),
      bondedToOther: profile({ romantic: 40, sexual: 40, roles: ['paramour'] }),
      awareness: 'unknown',
    })
    expect(view.ntrFamily).toBe(true)
    expect(view.bss).toBe(false)
    expect(view.breach).toBe(true)
    expect(view.subjective).toBe(false)
  })

  it('单向好感/情欲 + 第三方 + 无共同关系：BSS，不是违约', () => {
    const view = deriveNtrView({
      stakeholderStake: profile({ romantic: 65, sexual: 60 }),
      bondedStake: profile(),
      bondedToOther: profile({ romantic: 40, sexual: 40, roles: ['paramour'] }),
      awareness: 'certain',
    })
    expect(view.ntrFamily).toBe(true)
    expect(view.bss).toBe(true)
    expect(view.breach).toBe(false)
    expect(view.subjective).toBe(true)
  })

  it('单边声明关系（a→b 有、b→a 无）：视为未确认关系 → BSS', () => {
    const view = deriveNtrView({
      stakeholderStake: profile({ romantic: 40, roles: ['paramour'] }),
      bondedStake: profile({ romantic: 40 }),
      bondedToOther: profile({ romantic: 40, roles: ['paramour'] }),
      awareness: 'certain',
    })
    expect(view.ntrFamily).toBe(true)
    expect(view.bss).toBe(true)
  })

  it('ntrFamily 为 false 时，即使命题断言 certain，subjective 仍为 false', () => {
    const view = deriveNtrView({
      stakeholderStake: profile({ romantic: 65, sexual: 60 }),
      bondedStake: profile(),
      bondedToOther: profile(),
      awareness: 'certain',
    })
    expect(view.ntrFamily).toBe(false)
    expect(view.subjective).toBe(false)
  })

  it('API 读取 stake 与命题；非法角色组合抛错', async () => {
    const ntrApi = enableWith({
      'a>b': profile({ romantic: 65, sexual: 60 }),
      'b>a': profile(),
      'b>c': profile({ romantic: 40, sexual: 40, roles: ['paramour'] }),
      'c>b': profile({ romantic: 40, sexual: 40, roles: ['paramour'] }),
    })

    const view = await apiSystem.call('ntr', 'getView', 'a', 'b', 'c', 'p1')
    expect(view.bss).toBe(true)
    expect(view.subjective).toBe(true)
    expect(() => ntrApi.getView('a', 'b', 'a')).toThrow('三个不同角色')
    expect(() => ntrApi.getView(' ', 'b', 'c')).toThrow('不能为空')
  })

  it('API 忽略 c→b 的单向欲望：第三者的单相思不构成 NTR 家族/违约', async () => {
    enableWith({
      'a>b': profile({ partner: 100, exclusiveExpectation: 100, roles: ['spouse'] }),
      'b>a': profile({ partner: 100, exclusiveExpectation: 100, roles: ['spouse'] }),
      'b>c': profile(),
      'c>b': profile({ romantic: 90, sexual: 90, partner: 90, roles: ['paramour'] }),
    })

    const view = await apiSystem.call('ntr', 'getView', 'a', 'b', 'c', 'p1')
    expect(view.ntrFamily).toBe(false)
    expect(view.breach).toBe(false)
    expect(view.subjective).toBe(false)
    expect(view.involvement).toEqual({ romantic: 0, sexual: 0, partner: 0 })
  })

  it('与 intimacy-situation 真实接线：焦点视角决定 awareness，缺失命题报错', () => {
    apiSystem.register('stake', {
      get: (a: string, b: string) => ({
        'a>b': profile({ partner: 100, exclusiveExpectation: 100, roles: ['spouse'] }),
        'b>a': profile({ partner: 100, exclusiveExpectation: 100, roles: ['spouse'] }),
        'b>c': profile({ sexual: 40, roles: ['paramour'] }),
      } as Record<string, StakeProfile>)[`${a}>${b}`] ?? profile(),
    } as any)
    apiSystem.register('event-fact', { get: () => null } as any)
    apiSystem.register('proposition', {
      get: (id: string) => (id === 'p1' ? { id } : null),
      getKnower: (id: string, charId: string) =>
        id === 'p1' && charId === 'a' ? { level: 'believe', basis: 'told' } : null,
    } as any)
    apiSystem.register('observation', { getEventKnowledge: () => null } as any)

    enableIntimacy({
      api: {
        register: (ns: string, methods: any) => apiSystem.register(ns, methods),
        bindSync: (ns: string) => apiSystem.bindSync<any>(ns),
      },
    } as any)

    let ntrApi: any
    onEnable({
      api: {
        register: (ns: string, methods: any) => {
          ntrApi = methods
          apiSystem.register(ns, methods)
        },
        bindSync: (ns: string) => apiSystem.bindSync<any>(ns),
      },
    } as any)

    const view = ntrApi.getView('a', 'b', 'c', 'p1')
    expect(view.ntrFamily).toBe(true)
    expect(view.awareness).toBe('believe')
    expect(view.subjective).toBe(true)
    expect(() => ntrApi.getView('a', 'b', 'c', 'missing')).toThrow("命题 'missing' 不存在")
  })
})
