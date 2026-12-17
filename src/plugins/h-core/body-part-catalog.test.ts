// 部位目录（单一来源）加载与查询测试
import { describe, it, expect, beforeAll } from 'vitest'
import { modLoader } from '../../core/mod-loader'
import { entitySystem } from '../../core/entity-system'
import { gameContext } from '../../core/game-context'
import { conditionEngine } from '../../core/condition-engine'
import { errorReporter } from '../../core/error-reporter'
import { apiSystem } from '../../core/api'
import { commandRegistry } from '../../core/command-registry'
import { eventBus } from '../../core/event-bus'
import { onLoad as effectOnLoad, onEnable as effectOnEnable } from '../effect-system/index'
import { onLoad as hCoreOnLoad, onEnable as hCoreOnEnable } from './index'
import {
  getBodyPartBySurfaceId, getBodyPartByFeelId,
  getBodyPartByInsertKey, getBodyPartByInsertPosition,
  getBodyPartMaxVolume, getBodyPartShowerKeepRate, getAbsorbingBodyPartIds,
  resolveBodyPart, insertPositionToBodyCid,
} from './body-part-catalog'

const stubCtx: any = { api: apiSystem, events: eventBus, commands: commandRegistry }

describe('body-part-catalog（部位目录单一来源）', () => {
  beforeAll(async () => {
    entitySystem.clear()
    commandRegistry.clear()
    errorReporter.clear()
    conditionEngine.clear()
    await modLoader.loadMod('test-mod')
    const mod = modLoader.getMod()!
    gameContext.setPlayer('player')
    gameContext.setLocation(mod.locations.values().next().value as any)
    effectOnLoad(stubCtx)
    effectOnEnable(stubCtx)
    hCoreOnLoad(stubCtx)
    modLoader.applyDefinitionLoaders()
    hCoreOnEnable(stubCtx)
  })

  it('表面/快感/插入三类编号各自解析', () => {
    expect(getBodyPartBySurfaceId(6)?.key).toBe('vagina')
    expect(getBodyPartByFeelId(4)?.key).toBe('vagina')
    expect(getBodyPartByInsertKey('vagina')?.position).toBe(0)
    expect(getBodyPartByInsertKey('anal')?.position).toBe(1)
    expect(getBodyPartByInsertKey('deep_throat')?.position).toBe(12)
  })

  it('插入位与表面编号不混用：10 = 尿道表面，但插入位 10 = 腿', () => {
    expect(getBodyPartBySurfaceId(10)?.key).toBe('urethra')
    expect(getBodyPartByInsertPosition(10)?.key).toBe('leg')
    expect(getBodyPartByInsertPosition(11)?.key).toBe('foot')
    expect(insertPositionToBodyCid(2)).toBe(10)
    expect(insertPositionToBodyCid(10)).toBe(11)
  })

  it('容量/淋浴保留/吸收来自同一目录', () => {
    expect(getBodyPartMaxVolume(8)).toBe(200)
    expect(getBodyPartMaxVolume(15)).toBe(500)
    expect(getBodyPartMaxVolume(6)).toBe(100)
    expect(getBodyPartShowerKeepRate(6)).toBe(0.2)
    expect(getBodyPartShowerKeepRate(7)).toBe(0.7)
    expect(getBodyPartShowerKeepRate(1)).toBe(0)
    expect(getAbsorbingBodyPartIds().sort((a, b) => a - b)).toEqual([8, 15])
  })

  it('按 key / 规范中文名 / 插入键解析（无别名表）', () => {
    expect(resolveBodyPart('vagina')?.surfaceId).toBe(6)
    expect(resolveBodyPart('阴道')?.surfaceId).toBe(6)
    expect(resolveBodyPart('6')?.key).toBe('vagina')
    expect(resolveBodyPart('anal')?.surfaceId).toBe(8)
    expect(resolveBodyPart('小穴')).toBeUndefined()
    expect(resolveBodyPart('穴')).toBeUndefined()
  })
})
