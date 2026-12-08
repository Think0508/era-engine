// 契约测试：前提唯一 owner + 前提求值纯函数（H 核心契约，2026-12-08）
//
// 1. 条件引擎对同一前提的第二次注册发出 premise-dup 警告。完整启动真实插件集后
//    必须一条都没有：占位覆盖真语义、跨插件别名/复制实现都会在这里暴露。
//    已实装系统的前提由语义所有者注册；h-core 的 pendingFalse 只允许留「owner 未实装」的项。
// 2. 前提 handler 必须是纯函数：求值不得创建/修改角色字段（历史上 h-group-sex、
//    h-hypnosis 曾在读前提时惰性创建 h_state/hypnosis，导致打开对话框就产生存档状态）。
//    探针：全新空白角色 + 逐个前提求值 + 序列化前后对比。

import { describe, it, expect, beforeAll } from 'vitest'
import { bootTestPlugins } from '../utils/test-helpers'
import { errorReporter } from '../core/error-reporter'
import { conditionEngine } from '../core/condition-engine'
import { entitySystem } from '../core/entity-system'
import { gameContext } from '../core/game-context'

describe('前提所有权', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
  })

  it('完整启动后没有同一前提的多 owner 注册', () => {
    const dups = errorReporter
      .getErrors()
      .filter(e => e.message.includes('被重复注册'))
      .map(e => e.message)
    expect(dups).toEqual([])
  })

  it('前提求值不创建/修改实体字段（纯函数）', () => {
    const blank: any = {
      id: 'pure_probe',
      name: 'pure_probe',
      base: {},
      params: {},
      abilities: {},
      talents: {},
      experience: {},
      sp_flag: {},
    }
    entitySystem.register('character', 'pure_probe', blank)
    gameContext.setPlayer('pure_probe')
    gameContext.setSelectedCharacterId('pure_probe')
    const ctx = {
      ...gameContext.getContext(),
      sourceId: 'pure_probe',
      selectedCharacterId: 'pure_probe',
    }

    const mutated: string[] = []
    for (const id of conditionEngine.getRegisteredPremiseIds()) {
      const snapshot = JSON.stringify(blank)
      try {
        conditionEngine.getPremiseValue(id, ctx)
      } catch {
        // 数据缺失/前提依赖未就绪时可以抛错；这里只考察是否产生写副作用
      }
      if (JSON.stringify(blank) !== snapshot) {
        mutated.push(id)
        // 还原，避免前一个前提的副作用污染后续判定
        for (const key of Object.keys(blank)) delete blank[key]
        Object.assign(blank, JSON.parse(snapshot))
      }
    }

    expect(mutated).toEqual([])
  })
})
