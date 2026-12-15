import { beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { deriveNtrView } from './derive'
import { onEnable } from './index'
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
    relationTypes: [],
    ...patch,
  }
}

function enableWith(profiles: Record<string, StakeProfile>, awareness: 'unknown' | 'certain' = 'certain'): any {
  apiSystem.register('stake', {
    get: (a: string, b: string) => profiles[`${a}>${b}`] ?? profile(),
  } as any)
  apiSystem.register('proposition', {
    getKnower: () => ({ level: awareness }),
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
      stakeholderStake: profile({ partner: 100, exclusiveExpectation: 100, romantic: 40, relationTypes: ['夫妻'] }),
      bondedStake: profile({ partner: 100, exclusiveExpectation: 100, romantic: 40, relationTypes: ['夫妻'] }),
      bondedToOther: profile({ romantic: 40, sexual: 40, relationTypes: ['情人'] }),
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
      bondedToOther: profile({ romantic: 40, sexual: 40, relationTypes: ['情人'] }),
      awareness: 'certain',
    })
    expect(view.ntrFamily).toBe(true)
    expect(view.bss).toBe(true)
    expect(view.breach).toBe(false)
    expect(view.subjective).toBe(true)
  })

  it('单边声明关系（a→b 有、b→a 无）：视为未确认关系 → BSS', () => {
    const view = deriveNtrView({
      stakeholderStake: profile({ romantic: 40, relationTypes: ['情人'] }),
      bondedStake: profile({ romantic: 40 }),
      bondedToOther: profile({ romantic: 40, relationTypes: ['情人'] }),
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
      'b>c': profile({ romantic: 40, sexual: 40, relationTypes: ['情人'] }),
      'c>b': profile({ romantic: 40, sexual: 40, relationTypes: ['情人'] }),
    })

    const view = await apiSystem.call('ntr', 'getView', 'a', 'b', 'c', 'p1')
    expect(view.bss).toBe(true)
    expect(view.subjective).toBe(true)
    expect(() => ntrApi.getView('a', 'b', 'a')).toThrow('三个不同角色')
    expect(() => ntrApi.getView(' ', 'b', 'c')).toThrow('不能为空')
  })

  it('API 忽略 c→b 的单向欲望：第三者的单相思不构成 NTR 家族/违约', async () => {
    enableWith({
      'a>b': profile({ partner: 100, exclusiveExpectation: 100, relationTypes: ['夫妻'] }),
      'b>a': profile({ partner: 100, exclusiveExpectation: 100, relationTypes: ['夫妻'] }),
      'b>c': profile(),
      'c>b': profile({ romantic: 90, sexual: 90, partner: 90, relationTypes: ['情人'] }),
    })

    const view = await apiSystem.call('ntr', 'getView', 'a', 'b', 'c', 'p1')
    expect(view.ntrFamily).toBe(false)
    expect(view.breach).toBe(false)
    expect(view.subjective).toBe(false)
    expect(view.involvement).toEqual({ romantic: 0, sexual: 0, partner: 0 })
  })
})
