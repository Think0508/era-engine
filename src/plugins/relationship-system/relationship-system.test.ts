import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { putDefinition, clearDefinitionData } from '../../core/definition-registry'
import { loadRelationshipData, loadRelationshipDefinitions } from './load'
import {
  addRole,
  adjustValue,
  clearRelationshipStore,
  createAgreement,
  endAgreement,
  endRole,
  getAgreement,
  getConsent,
  getPair,
  getRoles,
  getStance,
  getValue,
  listAgreements,
  listTargets,
  recordPairFact,
  resetToInitial,
  restoreRelationshipStore,
  serializeRelationshipStore,
  setConsent,
  setValue,
  clearConsent,
} from './store'
import type { RelationshipData } from './types'

const DEFAULT_TOML = readFileSync(
  'src/plugins/relationship-system/data/default/relationship.toml',
  'utf8',
)

function fakeMod(ids: string[]): any {
  return {
    entities: new Map([['character', new Map(ids.map(id => [id, { id }]))]]),
  }
}

function loadData(
  extra: Record<string, string> = {},
  ids: string[] = ['a', 'b', 'c'],
): RelationshipData {
  return loadRelationshipData(
    {
      '/src/plugins/relationship-system/data/default/relationship.toml': DEFAULT_TOML,
      ...extra,
    },
    fakeMod(ids),
    'x',
  )
}

function putLoaded(data: RelationshipData): void {
  putDefinition('relationship', data)
}

describe('relationship-system definitions', () => {
  it('默认定义包含四轴、情爱角色、指标、acts、agreement types 与预设', () => {
    const data = loadData()
    expect(Object.keys(data.definitions.axes)).toEqual(
      expect.arrayContaining(['affection', 'desire', 'grudge', 'favor']),
    )
    expect(data.definitions.roles.spouse.name).toBe('配偶')
    expect(data.definitions.axes.favor.kind).toBe('ledger')
    expect(data.definitions.presets.crush.axes).toEqual({ affection: 80, desire: 40 })
  })

  it('mod 可覆盖显示名并新增角色；未知字段报错', () => {
    const data = loadData({
      '/mods/x/definitions/relationship.toml': `
schema_version = 1
[roles.spouse]
name = "妻子/丈夫"
[roles.savior]
name = "救命恩人"
`,
    })
    expect(data.definitions.roles.spouse.name).toBe('妻子/丈夫')
    expect(data.definitions.roles.savior.name).toBe('救命恩人')
    expect(() => loadData({
      '/mods/x/definitions/relationship.toml': `
schema_version = 1
[roles.bad]
name = "坏"
typo = 1
`,
    })).toThrow(/未知字段 'typo'/)
  })

  it('缺少核心轴 / 非法范围 / schema_version 错误会报错', () => {
    const base = readFileSync('src/plugins/relationship-system/data/default/relationship.toml', 'utf8')
    expect(() => loadRelationshipDefinitions({
      '/src/plugins/relationship-system/data/default/relationship.toml': base,
      '/mods/x/definitions/relationship.toml': 'schema_version = 1\n[axes.desire]\nname = "x"\nkind = "gauge"\nmin = 0\nmax = 100\ndefault = 150\n',
    }, 'x')).toThrow(/default 必须在 0\.\.100/)
    expect(() => loadRelationshipDefinitions({
      '/src/plugins/relationship-system/data/default/relationship.toml': base,
      '/mods/x/definitions/relationship.toml': 'schema_version = 2\n',
    }, 'x')).toThrow(/schema_version/)
  })
})

describe('relationship-system authoring', () => {
  it('角色中心文件 + mutual + 预设展开，显式值覆盖预设且共享事实/约定归一化', () => {
    const data = loadData({
      '/mods/x/relationships/stances/a.toml': `
[to.b]
preset = "crush"
affection = 90
roles = ["lover"]
[to.b.consents]
intercourse = "deny"
`,
      '/mods/x/relationships/shared.toml': `
[[mutual]]
between = ["a", "b"]
preset = "spouse"

[[pairs]]
between = ["a", "b"]
metrics = { met = 3, talk = 5 }

[[agreements]]
type = "exclusive"
parties = ["a", "b"]
terms = { scope = "both" }
since = 10
`,
    })
    const ab = data.seed.stances.find(s => s.actorId === 'a' && s.targetId === 'b')!
    const ba = data.seed.stances.find(s => s.actorId === 'b' && s.targetId === 'a')!
    expect(ab.values).toEqual({ affection: 90, desire: 40 })
    expect(ab.roles.sort()).toEqual(['lover', 'spouse'])
    expect(ab.consents).toEqual({ intercourse: 'deny' })
    expect(ba.values).toEqual({ affection: 60, desire: 50 })
    expect(ba.roles).toEqual(['spouse'])
    expect(data.seed.pairs).toEqual([{ parties: ['a', 'b'], metrics: { met: 3, talk: 5 } }])
    expect(data.seed.agreements).toEqual([
      { type: 'exclusive', parties: ['a', 'b'], terms: { scope: 'both' }, since: 10 },
    ])
  })

  it('不存在的角色/轴/角色/行为/预设都报错并带文件', () => {
    expect(() => loadData({
      '/mods/x/relationships/stances/a.toml': '[to.missing]\naffection = 10\n',
    })).toThrow(/stances\/a\.toml.*不存在的角色 'missing'/)
    expect(() => loadData({
      '/mods/x/relationships/stances/a.toml': '[to.b]\nnope = 1\n',
    })).toThrow(/未知字段 'nope'/)
    expect(() => loadData({
      '/mods/x/relationships/stances/a.toml': '[to.b]\naffection = 101\n',
    })).toThrow(/超出轴 'affection' 的范围/)
    expect(() => loadData({
      '/mods/x/relationships/stances/a.toml': '[to.b]\npreset = "nope"\n',
    })).toThrow(/未定义预设 'nope'/)
    expect(() => loadData({
      '/mods/x/relationships/stances/a.toml': '[to.b]\nroles = ["nope"]\n',
    })).toThrow(/未定义角色 'nope'/)
    expect(() => loadData({
      '/mods/x/relationships/shared.toml': '[[agreements]]\ntype = "nope"\nparties = ["a", "b"]\n',
    })).toThrow(/未定义约定类型 'nope'/)
  })
})

describe('relationship-system store', () => {
  beforeEach(() => {
    clearDefinitionData()
    clearRelationshipStore()
    putLoaded(loadData())
  })

  it('数值轴：missing 返回默认；set 范围错误拒绝；adjust 钳制 gauge、ledger 不钳制', () => {
    expect(getValue('a', 'b', 'affection')).toBe(0)
    expect(getValue('a', 'b', 'favor')).toBe(0)
    expect(() => setValue('a', 'b', 'affection', 101)).toThrow(/超出轴范围/)
    expect(setValue('a', 'b', 'affection', 90)).toBe(90)
    expect(adjustValue('a', 'b', 'affection', 30)).toBe(100)
    expect(adjustValue('a', 'b', 'favor', -20)).toBe(-20)
    expect(getStance('a', 'b').values).toMatchObject({ affection: 100, desire: 0, grudge: 0, favor: -20 })
  })

  it('角色：add 幂等、end 保留历史、可重新获得', () => {
    const first = addRole('a', 'b', 'spouse', { since: 5, origin: 'ritual:wedding' })
    expect(first).toMatchObject({ role: 'spouse', since: 5, origin: 'ritual:wedding' })
    expect(addRole('a', 'b', 'spouse')).toEqual(first)
    expect(getRoles('a', 'b')).toHaveLength(1)
    expect(listTargets('a', 'spouse')).toEqual(['b'])
    expect(listTargets('a')).toEqual(['b'])

    const ended = endRole('a', 'b', 'spouse', { at: 9, reason: 'divorce' })
    expect(ended).toMatchObject({ endedAt: 9, endReason: 'divorce' })
    expect(getRoles('a', 'b')).toEqual([])
    expect(getRoles('a', 'b', { includeEnded: true })).toHaveLength(1)

    addRole('a', 'b', 'spouse', { since: 12, origin: 'ritual:wedding' })
    expect(getRoles('a', 'b')).toHaveLength(1)
    expect(getRoles('a', 'b', { includeEnded: true })).toHaveLength(2)
  })

  it('明示合意：allow/deny 可撤回，缺省为 null；未注册行为拒绝', () => {
    expect(getConsent('a', 'b', 'intercourse')).toBeNull()
    const rec = setConsent('a', 'b', 'intercourse', 'deny', { since: 3, origin: 'event:1' })
    expect(rec).toMatchObject({ policy: 'deny', since: 3, origin: 'event:1' })
    expect(getConsent('a', 'b', 'intercourse')?.policy).toBe('deny')
    setConsent('a', 'b', 'intercourse', 'allow')
    expect(getConsent('a', 'b', 'intercourse')?.policy).toBe('allow')
    expect(clearConsent('a', 'b', 'intercourse')).toBe(true)
    expect(getConsent('a', 'b', 'intercourse')).toBeNull()
    expect(() => setConsent('a', 'b', 'nope', 'allow')).toThrow(/未注册合意行为/)
  })

  it('共享事实无序对共享一份；计数必须整数；不能为负', () => {
    expect(recordPairFact('b', 'a', 'met', 1, { origin: 'event:e1' })).toBe(1)
    expect(recordPairFact('a', 'b', 'met', 2)).toBe(3)
    expect(getPair('a', 'b')).toEqual({ parties: ['a', 'b'], metrics: { met: 3 } })
    expect(() => recordPairFact('a', 'b', 'met', 1.5)).toThrow(/整数/)
    expect(() => recordPairFact('a', 'b', 'met', -10)).toThrow(/不能为负/)
  })

  it('约定：创建/结束/过滤；结束保留记录且不重复结束', () => {
    const created = createAgreement({
      type: 'exclusive',
      parties: ['a', 'b'],
      terms: { scope: 'both' },
      since: 4,
      origin: 'ritual:talk',
    })
    expect(created.status).toBe('active')
    expect(created.id).toBe('agreement_1')
    expect(listAgreements({ party: 'a', otherParty: 'b', status: 'active' })).toHaveLength(1)
    expect(listAgreements({ party: 'c' })).toHaveLength(0)

    const ended = endAgreement(created.id, { at: 20, reason: 'changed_mind' })
    expect(ended).toMatchObject({ status: 'ended', endedAt: 20, endReason: 'changed_mind' })
    expect(endAgreement(created.id)).toBeNull()
    expect(getAgreement(created.id)?.status).toBe('ended')
    expect(listAgreements({ status: 'active' })).toHaveLength(0)
  })
})

describe('relationship-system seed/save', () => {
  beforeEach(() => {
    clearDefinitionData()
    clearRelationshipStore()
  })

  it('resetToInitial 重放初始数据且清掉旧会话数据', () => {
    putLoaded(loadData({
      '/mods/x/relationships/stances/a.toml': '[to.b]\naffection = 70\nroles = ["lover"]\n',
      '/mods/x/relationships/shared.toml': '[[pairs]]\nbetween = ["a", "b"]\nmetrics = { met = 2 }\n',
    }))
    resetToInitial()
    expect(getValue('a', 'b', 'affection')).toBe(70)
    addRole('a', 'b', 'spouse')
    recordPairFact('a', 'b', 'met', 1)
    resetToInitial()
    expect(getRoles('a', 'b').map(r => r.role)).toEqual(['lover'])
    expect(getPair('a', 'b').metrics.met).toBe(2)
  })

  it('序列化/恢复保留 stance、pair、agreement 与自增 ID', () => {
    putLoaded(loadData())
    setValue('a', 'b', 'affection', 55)
    addRole('a', 'b', 'spouse', { since: 1, origin: 'initial' })
    setConsent('a', 'b', 'kiss', 'allow', { since: 2, origin: 'test' })
    recordPairFact('a', 'b', 'talk', 4)
    const agreement = createAgreement({ type: 'open', parties: ['a', 'b'], terms: { scope: 'sexual' } })
    const saved = serializeRelationshipStore()

    clearRelationshipStore()
    restoreRelationshipStore(saved)
    expect(getValue('a', 'b', 'affection')).toBe(55)
    expect(getRoles('a', 'b')[0].role).toBe('spouse')
    expect(getConsent('a', 'b', 'kiss')?.policy).toBe('allow')
    expect(getPair('a', 'b').metrics.talk).toBe(4)
    expect(getAgreement(agreement.id)?.type).toBe('open')
    expect(createAgreement({ type: 'open', parties: ['a', 'c'] }).id).toBe('agreement_2')
  })
})
