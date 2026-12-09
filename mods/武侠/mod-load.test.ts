// 武侠 mod 的可加载性：meta/bindings 是最小启动契约（loadMod 找不到 meta.toml 会直接抛错）。
import { describe, it, expect, beforeEach } from 'vitest'
import { modLoader } from '../../src/core/mod-loader'
import { entitySystem } from '../../src/core/entity-system'

describe('武侠 mod 可加载', () => {
  beforeEach(() => { entitySystem.clear() })

  it('loadMod 读取 meta 与 bindings', async () => {
    const mod = await modLoader.loadMod('武侠')
    expect(mod.id).toBe('武侠')
    expect(mod.playerCharacter).toBe('player')
    expect(mod.bindings['combat-base']?.hp).toBe('体力')
    expect(mod.bindings['combat-base']?.mp).toBe('气力')
    // 武侠规则集数据现在属于 mod 定义层（Layer 3）
    expect(mod.attributes['力道']).toBeDefined()
    expect(mod.battleEffects['火毒']).toBeDefined()
    // 标准启动流程要求 player 角色存在（bootTestPlugins → gameContext.setPlayer）
    expect(mod.entities.get('character')?.get('player')).toBeDefined()
  })
})
