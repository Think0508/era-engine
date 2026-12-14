// 武侠 mod 的规则集只在加载该 mod 时进入 PluginManager；test-mod 不启用它。
import { describe, it, expect } from 'vitest'
import { bootTestPlugins } from '../../../../src/utils/test-helpers'
import { loadModPlugins } from '../../../../src/core/plugin-discovery'
import { apiSystem } from '../../../../src/core/api'
import { entitySystem } from '../../../../src/core/entity-system'

const WUXIA_STATS = {
  力道: 100, 根骨: 50, 定力: 30, 灵敏: 80, 福缘: 20, 悟性: 30,
  拳法系数: 50, 掌法系数: 50, 轻功系数: 50, 轻灵: 40, 厚重: 40, 巧技: 30, 毒功: 40,
}

function registerFighters(): void {
  // 武侠 mod 的 roster 已注册 player：直接补齐战斗面板，不重复注册实体
  const player = entitySystem.get('character', 'player') as any
  Object.assign(player.base, {
    ...WUXIA_STATS, 体力: 5000, 体力上限: 5000, 气力: 500, 气力上限: 500, 武器基础: 0,
  })
  entitySystem.register('character', 'enemy', {
    id: 'enemy', name: '敌人',
    base: { ...WUXIA_STATS, 体力: 1000, 体力上限: 1000, 气力: 300, 气力上限: 300, 武器基础: 0 },
    abilities: {}, talents: {},
  })
}

describe('武侠 mod 插件装载', () => {
  it('只有 武侠 mod 发现 combat-wuxia，test-mod 不加载', async () => {
    expect((await loadModPlugins('test-mod')).size).toBe(0)
    expect((await loadModPlugins('武侠')).has('combat-wuxia')).toBe(true)
  })

  it('bootTestPlugins(武侠) 启用规则集并跑通一场战斗', async () => {
    const pm = await bootTestPlugins('武侠')
    expect(pm.getDisabledPlugins()).not.toContain('combat-wuxia')
    expect(pm.getPluginDef('combat-wuxia')).toBeDefined()

    registerFighters()
    await apiSystem.call('combat', 'start', ['enemy'], ['player'])
    await apiSystem.call('combat', 'setRng', () => 0.1)
    await apiSystem.call('combat', 'executeAction', 'player', 'attack', 'enemy')

    const state = apiSystem.callSync('combat', 'getCombatState') as any
    expect(state.combatants.enemy.hp).toBeLessThan(1000)
    const history = apiSystem.callSync('combat', 'getFormulaHistory') as any[]
    expect(history.some((r) => r.hook === 'base_damage' && r.sourceId === 'player')).toBe(true)
  })
})
