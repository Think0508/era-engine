// 全局状态登记表 + 同进程二次启动指纹（ADR-0033）。
// 目标：把“缺统一 reset”变成可复现断言，而不是口头评价。
import { describe, it, expect, beforeEach } from 'vitest'
import {
  __clearResettables, listResettables, registerResettable, resetRuntime,
} from './runtime-registry'
import { registerCoreResettables } from './core-resettables'
import { bootEngine } from './boot'
import { entitySystem } from './entity-system'
import { commandRegistry } from './command-registry'
import { apiSystem } from './api'
import { eventBus } from './event-bus'
import { getDefinition } from './definition-registry'

describe('runtime-registry', () => {
  beforeEach(() => __clearResettables())

  it('按域重置：只执行声明了该域的条目', () => {
    const ran: string[] = []
    registerResettable({ id: 'a', scopes: ['boot', 'test'], reset: () => { ran.push('a') } })
    registerResettable({ id: 'b', scopes: ['test'], reset: () => { ran.push('b') } })
    resetRuntime('boot')
    expect(ran).toEqual(['a'])
    resetRuntime('test')
    expect(ran).toEqual(['a', 'a', 'b'])
  })

  it('同 id 覆盖（幂等登记）；清单按 id 排序', () => {
    registerResettable({ id: 'x', scopes: ['test'], reset: () => {} })
    registerResettable({ id: 'x', scopes: ['boot'], reset: () => {} })
    registerResettable({ id: 'a', scopes: ['test'], reset: () => {} })
    expect(listResettables()).toEqual([
      { id: 'a', scopes: ['test'] },
      { id: 'x', scopes: ['boot'] },
    ])
  })

  it('单项失败不阻断其他项，最后汇总抛出', () => {
    const ran: string[] = []
    registerResettable({ id: 'bad', scopes: ['test'], reset: () => { throw new Error('boom') } })
    registerResettable({ id: 'good', scopes: ['test'], reset: () => { ran.push('good') } })
    expect(() => resetRuntime('test')).toThrow(/bad: boom/)
    expect(ran).toEqual(['good'])
  })
})

// ── 同进程二次启动 ──────────────────────────────────────────────────────
// 指纹覆盖：实体 id、指令 id、全部 API namespace、事件监听摘要、定义 key。
// 插件在 onLoad 用 registerResettable 登记自己的 once 标志（如 counter-system 的 enabled），
// 因此事件总线/API 表清空后能重新注册。
function fingerprint() {
  return {
    characters: entitySystem.getAll('character').map(c => c.id).sort(),
    locations: entitySystem.getAll('location').map(l => l.id).sort(),
    commands: commandRegistry.getAll().map(c => c.id).sort(),
    api: apiSystem.list(),
    listeners: eventBus.listenerSummary(),
    abilities: Object.keys(getDefinition<Record<string, unknown>>('ability') ?? {}).sort(),
    items: Object.keys(getDefinition<Record<string, unknown>>('item') ?? {}).sort(),
  }
}

describe('同进程二次启动', () => {
  it('resetRuntime(test) 后再次 boot，核心指纹与首次一致', async () => {
    // 先登记 core 项，再首次启动（插件在 onLoad 里追加自己的 reset）
    __clearResettables()
    registerCoreResettables()
    await bootEngine('test-mod')
    const first = fingerprint()

    resetRuntime('test')
    await bootEngine('test-mod')

    expect(fingerprint()).toEqual(first)
  })
})
