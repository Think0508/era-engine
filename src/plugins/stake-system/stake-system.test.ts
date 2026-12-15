import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { hasContextProvider, resolveContextProvider } from '../../core/context-registry'
import { putDefinition } from '../../core/definition-registry'
import { deriveStake } from './derive'
import { loadStakeDefinitions } from './load'
import { onEnable } from './index'
import type { StakeDefinitions } from './types'

function loadDefaults(): StakeDefinitions {
  const raw = readFileSync('src/plugins/stake-system/data/default/stake.toml', 'utf8')
  return loadStakeDefinitions({
    '/src/plugins/stake-system/data/default/stake.toml': raw,
  }, 'x')
}

const BASE_TOML = `
[values]
affection = "好感度"
desire = "情欲度"

[thresholds]
affection = 40
desire = 40
`

function loadRaw(raw: string): StakeDefinitions {
  return loadStakeDefinitions({
    '/src/plugins/stake-system/data/default/stake.toml': raw,
  }, 'x')
}

describe('stake-system', () => {
  let defs: StakeDefinitions

  beforeEach(() => {
    defs = loadDefaults()
    putDefinition('stake', defs)
  })

  it('夫妻：低好感/低情欲仍有 partner 与排他期待', () => {
    const p = deriveStake({ '好感度': 50, '情欲度': 10, '夫妻': 1 }, defs)
    expect(p.partner).toBe(100)
    expect(p.exclusiveExpectation).toBe(100)
    expect(p.romantic).toBe(40)
    expect(p.sexual).toBe(0)
    expect(p.confidence).toBe(100)
  })

  it('炮友：sexual stake, no partner/exclusive', () => {
    const p = deriveStake({ '好感度': 60, '情欲度': 70, '炮友': 1 }, defs)
    expect(p.partner).toBe(0)
    expect(p.exclusiveExpectation).toBe(0)
    expect(p.sexual).toBe(70)
  })

  it('高好感低情欲且无关系类型：不产生浪漫/性 stake', () => {
    const p = deriveStake({ '好感度': 80, '情欲度': 10 }, defs)
    expect(p.romantic).toBe(0)
    expect(p.sexual).toBe(0)
    expect(p.partner).toBe(0)
    expect(p.confidence).toBe(60)
  })

  it('好感与情欲都到位、无关系类型：产生浪漫/性 stake', () => {
    const p = deriveStake({ '好感度': 70, '情欲度': 60 }, defs)
    expect(p.romantic).toBe(65)
    expect(p.sexual).toBe(60)
    expect(p.confidence).toBe(80)
  })

  it('orientationFactor 缩放无类型推断 base；显式夫妻下限不变', () => {
    const inferred = deriveStake({ '好感度': 70, '情欲度': 60 }, defs, { orientationFactor: 50 })
    expect(inferred.romantic).toBe(33)
    expect(inferred.sexual).toBe(30)
    expect(inferred.evidence).toContain('orientation:50')

    const spouse = deriveStake({ '好感度': 50, '情欲度': 10, '夫妻': 1 }, defs, { orientationFactor: 0 })
    expect(spouse.partner).toBe(100)
    expect(spouse.romantic).toBe(40)
  })

  it('API 读取 character.getRelations 与 orientation 因子', () => {
    let api: any
    const enable = (options: { sex: (id: string) => number; orientation: number | null }) => {
      onEnable({
        api: {
          bindSync: (ns: string) => ns === 'character'
            ? {
                getRelations: () => ({ '好感度': 70, '情欲度': 60 }),
                getSex: options.sex,
              }
            : { get: () => options.orientation },
          register: (ns: string, methods: any) => { if (ns === 'stake') api = methods },
        },
      } as any)
    }

    enable({ sex: () => 1, orientation: 20 })
    expect(api.get('a', 'b').romantic).toBe(13)

    enable({ sex: (id: string) => id === 'a' ? 1 : 2, orientation: 20 })
    expect(api.get('a', 'b').romantic).toBe(52)

    enable({ sex: () => 1, orientation: null })
    expect(api.get('a', 'b').romantic).toBe(65)

    enable({ sex: id => id === 'a' ? 1 : 0, orientation: 20 })
    expect(api.get('a', 'b').romantic).toBe(65)
  })

  it('API 读取 character.getRelations', () => {
    let api: any
    onEnable({
      api: {
        bindSync: (ns: string) => ns === 'character'
          ? { getRelations: () => ({ '好感度': 50, '情欲度': 10, '夫妻': 1 }), getSex: () => 0 }
          : { get: () => 20 },
        register: (ns: string, methods: any) => { if (ns === 'stake') api = methods },
      },
    } as any)
    expect(api.get('a', 'b').partner).toBe(100)
  })

  it('onEnable 向 core context-registry 注册 stake 上下文提供者（无 counterpart 返回 null）', () => {
    onEnable({
      api: {
        bindSync: (ns: string) => ns === 'character'
          ? { getRelations: () => ({ '好感度': 50, '情欲度': 10, '夫妻': 1 }), getSex: () => 0 }
          : { get: () => 20 },
        register: () => {},
      },
    } as any)
    expect(hasContextProvider('stake')).toBe(true)
    expect(resolveContextProvider('stake', { subjectId: 'a', otherId: 'b' })).toMatchObject({
      partner: 100,
      exclusiveExpectation: 100,
      romantic: 40,
      sexual: 0,
      confidence: 100,
    })
    expect(resolveContextProvider('stake', { subjectId: 'a', otherId: null })).toBeNull()
  })

  it('拒绝非对象的 relation_types（标量或数组）', () => {
    expect(() => loadRaw(`relation_types = "bad"\n${BASE_TOML}`)).toThrow('relation_types 必须是表')
    expect(() => loadRaw(`relation_types = ["夫妻"]\n${BASE_TOML}`)).toThrow('relation_types 必须是表')
  })

  it('拒绝非对象的规则条目', () => {
    expect(() => loadRaw(`${BASE_TOML}\n[relation_types]\n"夫妻" = "partner"\n`)).toThrow(
      'relation_types."夫妻" 必须是表',
    )
    expect(() => loadRaw(`${BASE_TOML}\n[relation_types]\n"炮友" = ["sexual"]\n`)).toThrow(
      'relation_types."炮友" 必须是表',
    )
  })

  it('拒绝未知规则字段', () => {
    expect(() => loadRaw(`${BASE_TOML}\n[relation_types."夫妻"]\npartner = true\nlover = true\n`)).toThrow(
      "未知字段 'lover'",
    )
  })
})
