// h-core ↔ clothing-system 桥接测试：旧服装前提名与 H 自动脱衣走 clothing 数据源。
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { commandRegistry } from '../../core/command-registry'
import { conditionEngine } from '../../core/condition-engine'
import { eventBus } from '../../core/event-bus'
import { modLoader } from '../../core/mod-loader'
import { createPart, wear } from '../clothing-system/instance'
import { getOutfit, resetClothingState } from '../clothing-system/state'
import { onEnable as clothingOnEnable, onLoad as clothingOnLoad } from '../clothing-system/index'
import { autoClothOff } from './effects/orgasm-effects'
import { registerClothingPremises } from './premise/premise-clothing'

const stubCtx: any = { api: apiSystem, events: eventBus, commands: commandRegistry }

describe('h-core · clothing 桥接', () => {
  beforeAll(async () => {
    await modLoader.loadMod('test-mod')
    clothingOnLoad(stubCtx)
    modLoader.applyDefinitionLoaders()
    clothingOnEnable(stubCtx)
    registerClothingPremises(conditionEngine)
  })

  beforeEach(() => resetClothingState())

  it('WEAR_BRA / TARGET_WEAR_BRA 读 clothing 状态', () => {
    const bra = createPart({ styleId: '蕾丝文胸' })
    wear('c1', bra.id)
    const ctx: any = { player: { id: 'c1' }, selectedCharacterId: 'c1' }
    expect(conditionEngine.evaluatePremises(['WEAR_BRA'], ctx)).toBe(true)
    expect(conditionEngine.evaluatePremises(['TARGET_WEAR_BRA'], ctx)).toBe(true)
    expect(conditionEngine.evaluatePremises(['NOT_WEAR_BRA'], ctx)).toBe(false)
  })

  it('H 自动脱内衣进 stash，可穿回；装饰不动', () => {
    const bra = createPart({ styleId: '蕾丝文胸' })
    const necklace = createPart({ styleId: '珍珠项链' })
    wear('c1', bra.id)
    wear('c1', necklace.id)
    autoClothOff('c1')
    expect(getOutfit('c1').worn).toEqual([necklace.id])
    expect(getOutfit('c1').stashed).toEqual([bra.id])
    apiSystem.callSync('clothing', 'unstashAll', 'c1')
    expect(getOutfit('c1').worn).toContain(bra.id)
  })
})
