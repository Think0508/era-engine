import { beforeAll, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { conditionEngine } from '../../core/condition-engine'
import { conditionRegistry } from '../../core/condition-registry'
import {
  createContextValueScope,
  hasContextField,
  hasContextProvider,
} from '../../core/context-registry'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { gameContext } from '../../core/game-context'
import { bootTestPlugins } from '../../utils/test-helpers'

describe('relationship-system 启动集成', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
  })

  it('启动时空种子生效：API 可读初始关系与默认值', () => {
    expect(apiSystem.callSync('relationship', 'getValue', 'innkeeper', 'player', 'affection')).toBe(50)
    expect(apiSystem.callSync('relationship', 'getValue', 'test_girl', 'player', 'affection')).toBe(60)
    expect(apiSystem.callSync('relationship', 'getValue', 'guard', 'player', 'affection')).toBe(0)
    expect(apiSystem.callSync('relationship', 'getValue', 'innkeeper', 'player', 'grudge')).toBe(0)
  })

  it('条件字段注册与代理域求值可用', () => {
    expect(conditionRegistry.validateExpression('relationship.innkeeper.player.affection >= 40').ok).toBe(true)
    expect(conditionRegistry.validateExpression('relationship.innkeeper.player.role.spouse == true').ok).toBe(true)
    expect(conditionRegistry.validateExpression('relationship.innkeeper.player.consent.kiss == 1').ok).toBe(true)
    expect(conditionRegistry.validateExpression('relationship.innkeeper.player.agreement.exclusive == true').ok).toBe(true)
    const ctx = gameContext.getContext()
    expect(conditionEngine.evaluate('relationship.innkeeper.player.affection == 50', ctx)).toBe(true)
    expect(conditionEngine.evaluate('relationship.guard.player.affection == 0', ctx)).toBe(true)
    apiSystem.callSync('relationship', 'addRole', 'guard', 'innkeeper', 'spouse', { origin: 'test' })
    expect(conditionEngine.evaluate('relationship.guard.innkeeper.role.spouse == true', ctx)).toBe(true)
    apiSystem.callSync('relationship', 'endRole', 'guard', 'innkeeper', 'spouse', { reason: 'test' })
    expect(conditionEngine.evaluate('relationship.guard.innkeeper.role.spouse == true', ctx)).toBe(false)
  })

  it('relation 上下文 provider 暴露轴/角色/合意/约定字段', () => {
    expect(hasContextProvider('relation')).toBe(true)
    expect(hasContextField('relation', 'affection')).toBe(true)
    expect(hasContextField('relation', 'role.spouse')).toBe(true)
    expect(hasContextField('relation', 'consent.kiss')).toBe(true)
    expect(hasContextField('relation', 'agreement.exclusive')).toBe(true)
    expect(hasContextField('relation', 'nope')).toBe(false)

    apiSystem.callSync('relationship', 'setConsent', 'innkeeper', 'guard', 'kiss', 'deny', { origin: 'test' })
    const scope = createContextValueScope({ subjectId: 'innkeeper', otherId: 'player' })
    expect(scope.resolve('relation', 'affection')).toEqual({ found: true, value: 50 })
    const other = createContextValueScope({ subjectId: 'innkeeper', otherId: 'guard' })
    expect(other.resolve('relation', 'consent.kiss')).toEqual({ found: true, value: -1 })
    expect(other.resolve('relation', 'affection')).toEqual({ found: true, value: 0 })
  })

  it('效果处理器驱动数值/角色/合意/约定变化（sourceId → 目标角色）', () => {
    const adjust = effectTypeRegistry.getHandler('relationship_adjust_value')
    expect(adjust).toBeDefined()
    adjust!({ axis: 'affection', delta: 5, origin: 'test-effect' }, { sourceId: 'guard', _targetIds: ['innkeeper'] })
    expect(apiSystem.callSync('relationship', 'getValue', 'guard', 'innkeeper', 'affection')).toBe(5)

    const addRole = effectTypeRegistry.getHandler('relationship_add_role')
    expect(addRole).toBeDefined()
    addRole!({ role: 'lover', origin: 'test-effect' }, { sourceId: 'guard', _targetIds: ['innkeeper'] })
    expect(apiSystem.callSync('relationship', 'hasRole', 'guard', 'innkeeper', 'lover')).toBe(true)

    const setConsent = effectTypeRegistry.getHandler('relationship_set_consent')
    expect(setConsent).toBeDefined()
    setConsent!({ act: 'kiss', policy: 'allow', origin: 'test-effect' }, { sourceId: 'guard', _targetIds: ['innkeeper'] })
    expect(apiSystem.callSync('relationship', 'getConsent', 'guard', 'innkeeper', 'kiss')?.policy).toBe('allow')

    const createAgreement = effectTypeRegistry.getHandler('relationship_create_agreement')
    expect(createAgreement).toBeDefined()
    createAgreement!({ type: 'exclusive', terms: { scope: 'both' } }, { sourceId: 'guard', _targetIds: ['innkeeper'] })
    const active = apiSystem.callSync('relationship', 'listAgreements', { party: 'guard', otherParty: 'innkeeper', status: 'active' })
    expect(active).toHaveLength(1)
  })
})
