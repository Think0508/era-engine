import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { conditionEngine } from '../../core/condition-engine'
import { conditionRegistry } from '../../core/condition-registry'
import { entitySystem } from '../../core/entity-system'
import { gameContext } from '../../core/game-context'
import { modLoader } from '../../core/mod-loader'
import { bootTestPlugins } from '../../utils/test-helpers'

const UNIVERSAL_ATTRS = [
  '家境', '智力', '魅力', '审美', '好奇心',
  '玩乐心', '倒错度', '自毁倾向', '自信心', '自尊心',
  '变通程度', '自制力', '勇气', '正义心', '好动程度', '观察力',
] as const

const H_ATTRS = ['坚定度', '道德感', '贞操观', '羞耻心'] as const

const INDIVIDUAL_ATTRS = [...UNIVERSAL_ATTRS, ...H_ATTRS]

const UNIVERSAL_ROLES = [
  ['family_background', '家境'],
  ['intelligence', '智力'],
  ['charm', '魅力'],
  ['aesthetics', '审美'],
  ['curiosity', '好奇心'],
  ['playfulness', '玩乐心'],
  ['perversion', '倒错度'],
  ['self_destruction', '自毁倾向'],
  ['self_confidence', '自信心'],
  ['self_esteem', '自尊心'],
  ['flexibility', '变通程度'],
  ['self_control', '自制力'],
  ['courage', '勇气'],
  ['justice', '正义心'],
  ['activity', '好动程度'],
  ['observation', '观察力'],
] as const

const H_ROLES = [
  ['resolve', '坚定度'],
  ['morality', '道德感'],
  ['chastity', '贞操观'],
  ['shame', '羞耻心'],
] as const

const VALUE_ROLES = [...UNIVERSAL_ROLES, ...H_ROLES]

describe('通用个体值属性（20 项）集成', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
  })

  afterEach(() => {
    entitySystem.unregister('character', 'iv_override')
  })

  it('20 项属性进入 mod.attributes（social / default 50 / display_group 个体值）', () => {
    const attrs = modLoader.getMod()?.attributes ?? {}
    for (const name of INDIVIDUAL_ATTRS) {
      const def = attrs[name]
      expect(def, name).toBeTruthy()
      expect(def?.type, name).toBe('number')
      expect(def?.default, name).toBe(50)
      expect(def?.category, name).toBe('social')
      expect(def?.display, name).toBe(true)
      expect(def?.display_group, name).toBe('个体值')
    }
    // 风险护栏：个体值「羞耻心」与行动参数「羞耻」是两个不同属性
    expect(attrs['羞耻']?.category).toBe('parameter')
    expect(attrs['羞耻']?.default).toBe(0)
  })

  it('玩家默认属性落位 social=50，条件路径可校验可求值', () => {
    const player = entitySystem.get('character', 'player') as any
    expect(player).toBeTruthy()
    for (const name of INDIVIDUAL_ATTRS) {
      expect(player.social?.[name], name).toBe(50)
    }
    expect(conditionRegistry.validateField('character.player.观察力')).toBe(true)
    expect(conditionRegistry.validateExpression('character.player.观察力 == 50').ok).toBe(true)
    const ctx = gameContext.getContext()
    expect(conditionEngine.evaluate('character.player.观察力 == 50', ctx)).toBe(true)
    expect(conditionEngine.evaluate('character.player.羞耻心 == 50', ctx)).toBe(true)
  })

  it('trait API 无需绑定即直连 canonical 属性；性取向无默认属性返回 null', async () => {
    expect(await apiSystem.call('trait', 'get', 'player', 'observation')).toBe(50)

    const all = await apiSystem.call('trait', 'getAll', 'player') as Record<string, number | null>
    for (const [role] of VALUE_ROLES) {
      expect(all[role], role).toBe(50)
    }
    expect(all.same_sex_orientation).toBeNull()

    const roles = apiSystem.callSync('trait', 'listRoles') as string[]
    expect(roles).toHaveLength(21)
    expect(roles).toContain('shame')
    expect(roles).toContain('same_sex_orientation')
    expect(roles).toContain('self_confidence')
  })

  it('玩家 base 覆盖 social 默认值：观察力 50 → base 80 读取 80；清理后回退 50', async () => {
    const player = entitySystem.get('character', 'player') as any
    expect(player.social?.['观察力']).toBe(50)
    expect(await apiSystem.call('trait', 'get', 'player', 'observation')).toBe(50)
    if (!player.base) player.base = {}
    player.base['观察力'] = 80
    try {
      expect(await apiSystem.call('trait', 'get', 'player', 'observation')).toBe(80)
    } finally {
      delete player.base['观察力']
    }
    expect(await apiSystem.call('trait', 'get', 'player', 'observation')).toBe(50)
  })

  it('角色 base 覆盖值按角色范围钳制；缺失属性返回 null', async () => {
    entitySystem.register('character', 'iv_override', {
      id: 'iv_override',
      base: { 观察力: 80, 羞耻心: -30, 倒错度: 200, 贞操观: -150 },
    })
    expect(await apiSystem.call('trait', 'get', 'iv_override', 'observation')).toBe(80)
    expect(await apiSystem.call('trait', 'get', 'iv_override', 'shame')).toBe(-30)
    expect(await apiSystem.call('trait', 'get', 'iv_override', 'perversion')).toBe(100)
    expect(await apiSystem.call('trait', 'get', 'iv_override', 'chastity')).toBe(-100)
    expect(await apiSystem.call('trait', 'get', 'iv_override', 'intelligence')).toBeNull()
    expect(await apiSystem.call('trait', 'get', 'iv_override', 'same_sex_orientation')).toBeNull()
  })
})
