import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bindingResolver } from '../../core/binding-resolver'
import { configureAttributeEval, registerRuntimeMod, removeRuntimeMod } from '../../core/attribute-eval'
import { entitySystem } from '../../core/entity-system'
import { putDefinition } from '../../core/definition-registry'
import { loadTraitDefinitions } from './load'
import { onEnable } from './index'

function loadDefaults() {
  const raw = readFileSync('src/plugins/trait-system/data/default/trait.toml', 'utf8')
  return loadTraitDefinitions({
    '/src/plugins/trait-system/data/default/trait.toml': raw,
  }, 'x')
}

function loadRaw(toml: string) {
  return loadTraitDefinitions({
    '/mods/x/definitions/trait.toml': toml,
  }, 'x')
}

const EXPECTED_ROLES: Array<{ role: string; attr?: string; min: number; max: number }> = [
  { role: 'family_background', attr: '家境', min: 0, max: 100 },
  { role: 'intelligence', attr: '智力', min: 0, max: 100 },
  { role: 'charm', attr: '魅力', min: 0, max: 100 },
  { role: 'aesthetics', attr: '审美', min: 0, max: 100 },
  { role: 'curiosity', attr: '好奇心', min: 0, max: 100 },
  { role: 'playfulness', attr: '玩乐心', min: 0, max: 100 },
  { role: 'perversion', attr: '倒错度', min: 0, max: 100 },
  { role: 'self_destruction', attr: '自毁倾向', min: 0, max: 100 },
  { role: 'self_confidence', attr: '自信心', min: 0, max: 100 },
  { role: 'self_esteem', attr: '自尊心', min: 0, max: 100 },
  { role: 'flexibility', attr: '变通程度', min: 0, max: 100 },
  { role: 'self_control', attr: '自制力', min: 0, max: 100 },
  { role: 'courage', attr: '勇气', min: 0, max: 100 },
  { role: 'justice', attr: '正义心', min: 0, max: 100 },
  { role: 'activity', attr: '好动程度', min: 0, max: 100 },
  { role: 'observation', attr: '观察力', min: 0, max: 100 },
  { role: 'resolve', attr: '坚定度', min: -100, max: 100 },
  { role: 'morality', attr: '道德感', min: -100, max: 100 },
  { role: 'chastity', attr: '贞操观', min: -100, max: 100 },
  { role: 'shame', attr: '羞耻心', min: -100, max: 100 },
  { role: 'same_sex_orientation', min: 0, max: 100 },
]

describe('trait-system', () => {
  let api: any

  beforeEach(() => {
    entitySystem.clear()
    bindingResolver.loadBindings({
      'trait-system': {
        same_sex_orientation: '同性倾向',
        shame: '羞耻心',
      },
    })
    entitySystem.register('character', 'a', {
      id: 'a',
      base: { '同性倾向': 75, '羞耻心': 120 },
    })
    putDefinition('trait', loadDefaults())
    onEnable({
      api: { register: (ns: string, methods: any) => { if (ns === 'trait') api = methods } },
    } as any)
  })

  afterEach(() => bindingResolver.loadBindings({}))

  it('绑定存在：读取并钳制到角色范围', () => {
    expect(api.get('a', 'same_sex_orientation')).toBe(75)
    expect(api.get('a', 'shame')).toBe(100)
  })

  it('未绑定且无 canonical 属性返回 null，不伪造 50', () => {
    expect(api.get('a', 'perversion')).toBeNull()
    expect(api.getAll('a').same_sex_orientation).toBe(75)
    expect(api.getAll('a').perversion).toBeNull()
  })

  it('无绑定但存在 canonical 属性：回退读取角色属性有效值', () => {
    entitySystem.register('character', 'b', { id: 'b', base: { 观察力: 80 } })
    expect(api.get('b', 'observation')).toBe(80)
  })

  it('canonical 分支读取 getEntityAttr 有效值（含修正叠加），不是裸值', () => {
    entitySystem.register('character', 'eff', { id: 'eff', base: { 观察力: 40 } })
    configureAttributeEval({ definitions: { 观察力: {} } })
    const entity = entitySystem.get('character', 'eff')!
    registerRuntimeMod(entity, { id: 'test:观察力', attr: '观察力', flat: 25 }, 25)
    try {
      expect(api.get('eff', 'observation')).toBe(65) // 裸值 40 + flat 25
    } finally {
      removeRuntimeMod(entity, 'test:观察力')
    }
  })

  it('canonical 属性值为 null → 按缺失返回 null（不抛非有限数字）', () => {
    entitySystem.register('character', 'null_attr', { id: 'null_attr', base: { 观察力: null } })
    expect(api.get('null_attr', 'observation')).toBeNull()
  })

  it('canonical 属性缺失或角色不存在 → null（不伪造默认值）', () => {
    entitySystem.register('character', 'empty', { id: 'empty', base: {} })
    expect(api.get('empty', 'intelligence')).toBeNull()
    expect(api.get('empty', 'observation')).toBeNull()
    expect(api.get('missing_char', 'observation')).toBeNull()
  })

  it('canonical 读取后按角色范围钳制（含负区间）', () => {
    entitySystem.register('character', 'neg', {
      id: 'neg',
      base: { 贞操观: -150, 道德感: 120 },
    })
    expect(api.get('neg', 'chastity')).toBe(-100)
    expect(api.get('neg', 'morality')).toBe(100)
  })

  it('绑定存在时优先使用绑定值，不被 canonical 属性覆盖', () => {
    bindingResolver.loadBindings({
      'trait-system': {
        observation: '观察力别名',
        same_sex_orientation: '同性倾向',
        shame: '羞耻心',
      },
    })
    entitySystem.register('character', 'override', {
      id: 'override',
      base: { 观察力: 80, 观察力别名: 20 },
    })
    expect(api.get('override', 'observation')).toBe(20)
  })

  it('绑定键存在但绑定属性缺失 → null（不回退 canonical 属性）', () => {
    bindingResolver.loadBindings({
      'trait-system': { observation: '不存在的属性' },
    })
    entitySystem.register('character', 'canon', {
      id: 'canon',
      base: { 观察力: 80 },
    })
    expect(api.get('canon', 'observation')).toBeNull()
  })

  it('未知角色语义抛错', () => {
    expect(() => api.get('a', 'nope')).toThrow('未定义语义角色')
  })

  it('原型链键名不算已定义语义角色（constructor/toString 抛错）', () => {
    expect(() => api.get('a', 'constructor')).toThrow("trait: 未定义语义角色 'constructor'")
    expect(() => api.get('a', 'toString')).toThrow("trait: 未定义语义角色 'toString'")
  })

  it('非数字绑定值抛错', () => {
    entitySystem.get('character', 'a')!.base!['羞耻心'] = 'bad'
    expect(() => api.get('a', 'shame')).toThrow('不是有限数字')
  })

  it('canonical 属性值非有限数字抛错', () => {
    entitySystem.register('character', 'bad', {
      id: 'bad',
      base: { 观察力: 'bad' },
    })
    expect(() => api.get('bad', 'observation')).toThrow('不是有限数字')

    entitySystem.register('character', 'nan', {
      id: 'nan',
      base: { 观察力: Number.NaN },
    })
    expect(() => api.get('nan', 'observation')).toThrow('不是有限数字')
  })

  it('listRoles 包含全部 21 个默认角色', () => {
    expect(api.listRoles()).toContain('same_sex_orientation')
    expect(api.listRoles()).toContain('perversion')
    expect(api.listRoles()).toHaveLength(EXPECTED_ROLES.length)
  })

  it('默认角色：20 个体值 + same_sex_orientation，attr/范围匹配', () => {
    const defs = loadDefaults()
    expect(Object.keys(defs.roles).sort()).toEqual(EXPECTED_ROLES.map(item => item.role).sort())
    for (const expected of EXPECTED_ROLES) {
      const def = defs.roles[expected.role]
      expect(def, expected.role).toBeDefined()
      expect(def.min).toBe(expected.min)
      expect(def.max).toBe(expected.max)
      if (expected.attr === undefined) expect(def.attr).toBeUndefined()
      else expect(def.attr).toBe(expected.attr)
    }
  })
})

describe('trait-system loader', () => {
  it('attr 可省略；存在时 trim 为 canonical 属性名', () => {
    const defs = loadRaw(`
[roles.a]
min = 0
max = 100
attr = "  observation  "

[roles.b]
min = -100
max = 100
`)
    expect(defs.roles.a.attr).toBe('observation')
    expect(defs.roles.b.attr).toBeUndefined()
  })

  it('attr 非法（非字符串或空白）抛错', () => {
    expect(() => loadRaw(`
[roles.bad]
min = 0
max = 100
attr = "   "
`)).toThrow('trait.toml: roles."bad"')
    expect(() => loadRaw(`
[roles.bad]
min = 0
max = 100
attr = 5
`)).toThrow('trait.toml: roles."bad"')
  })

  it('未知角色字段抛错（仅允许 min/max/attr）', () => {
    expect(() => loadRaw(`
[roles.bad]
min = 0
max = 100
extra = true
`)).toThrow('trait.toml: roles."bad"')
  })

  it('min/max 校验保留', () => {
    expect(() => loadRaw(`
[roles.bad]
min = 10
max = 0
`)).toThrow('min/max 非法')
    expect(() => loadRaw(`
[roles.bad]
min = "x"
max = 100
`)).toThrow('min/max 非法')
  })
})
