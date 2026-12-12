// 注释：h-mark 刻印副作用测试——快乐/无觉刻印升级抬升的是「欲望」（ability），
// 不是「欲情」（parameter）。MARK_SIDE_EFFECTS 注释里的「欲望最低」才是本意。
import { describe, it, expect, beforeAll } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { apiSystem } from '../../core/api'
import { eventBus } from '../../core/event-bus'
import { onEnable } from './index'

function makeChar(id: string, base: Record<string, any> = {}): any {
  const c: any = { id, name: id, base: { ...base }, abilities: {} }
  entitySystem.register('character', id, c)
  return c
}

beforeAll(() => {
  onEnable({ api: apiSystem, events: eventBus } as any)
})

describe('刻印副作用', () => {
  it('快乐刻印副作用写 abilities 欲望（不是 欲情）', () => {
    const c = makeChar('mk', {})
    c.abilities = { 快乐刻印: { level: 0, xp: 0 } }
    apiSystem.callSync('h-mark', 'setLevel', 'mk', 13, 1)
    expect(c.abilities['欲望']?.level).toBeGreaterThan(0)
    expect(c.abilities['欲情']).toBeUndefined()
  })
})
