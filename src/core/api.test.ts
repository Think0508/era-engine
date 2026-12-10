import { describe, it, expect, beforeEach } from 'vitest'
import { apiSystem } from './api'
import { entitySystem } from './entity-system'
import { bindingResolver } from './binding-resolver'

describe('api-system', () => {
  beforeEach(() => {
    apiSystem.clear()
    entitySystem.clear()
    bindingResolver.loadBindings({})
  })

  it('should register and call API methods', async () => {
    apiSystem.register('test', {
      greet: async (name: string) => `Hello ${name}`,
    })
    const result = await apiSystem.call('test', 'greet', 'World')
    expect(result).toBe('Hello World')
  })

  it('bind/bindSync 类型门面：嵌套路径拼成点号方法名', async () => {
    // 同步实现（真实插件也这样注册）——ApiSystem.register 的静态签名按 async 声明，
    // 测试里显式放宽以覆盖 callSync 门面。
    apiSystem.register('typed', {
      'nested.echo': ((v: number) => v + 1) as any,
      plain: (() => 'ok') as any,
    })
    interface Typed {
      nested: { echo(v: number): number }
      plain(): string
    }
    const sync = apiSystem.bindSync<Typed>('typed')
    expect(sync.nested.echo(1)).toBe(2)
    expect(sync.plain()).toBe('ok')
    const asyncFacade = apiSystem.bind<Typed>('typed')
    expect(await asyncFacade.nested.echo(2)).toBe(3)
  })

  it('should throw on duplicate method registration', () => {
    apiSystem.register('test', { greet: async () => {} })
    expect(() => apiSystem.register('test', { greet: async () => {} })).toThrow(
      'duplicate',
    )
  })

  it('should throw on non-existent namespace', async () => {
    await expect(apiSystem.call('nonexistent', 'method')).rejects.toThrow() // api-contract-ignore 负向测试
  })

  it('should throw on non-existent method', async () => {
    apiSystem.register('test', { greet: async () => {} })
    await expect(apiSystem.call('test', 'nonexistent')).rejects.toThrow() // api-contract-ignore 负向测试
  })

  it('should have engine core API available', async () => {
    entitySystem.register('character', 'hero', { name: 'Hero' })
    const entity = await apiSystem.call('engine', 'getEntity', 'character', 'hero')
    expect(entity).not.toBeNull()
    expect(entity.name).toBe('Hero')
  })

  it('should support bindings.get via engine API', async () => {
    entitySystem.register('character', 'player', { base: { hp_val: 100 } })
    bindingResolver.loadBindings({ 'combat-base': { hp: 'hp_val' } })
    const hp = await apiSystem.call('engine', 'bindings.get', 'player', 'hp')
    expect(hp).toBe(100)
  })

  it('should support bindings.set via engine API', async () => {
    entitySystem.register('character', 'player', { base: { hp_val: 100 } })
    bindingResolver.loadBindings({ 'combat-base': { hp: 'hp_val' } })
    await apiSystem.call('engine', 'bindings.set', 'player', 'hp', 50)
    expect(await apiSystem.call('engine', 'bindings.get', 'player', 'hp')).toBe(50)
  })

  it('should allow adding methods to existing namespace', () => {
    apiSystem.register('test', { method1: async () => 'a' })
    apiSystem.register('test', { method2: async () => 'b' })
    expect(apiSystem.has('test', 'method1')).toBe(true)
    expect(apiSystem.has('test', 'method2')).toBe(true)
  })
})
