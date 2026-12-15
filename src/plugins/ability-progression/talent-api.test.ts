import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearContextProviders,
  createContextValueScope,
  getContextFieldMeta,
  hasContextField,
  hasContextProvider,
} from '../../core/context-registry'
import { clearDefinitionData, putDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import type { PluginContext } from '../../core/types'
import { onEnable } from './index'

function setup() {
  clearDefinitionData()
  clearContextProviders()
  entitySystem.clear()
  putDefinition('ability', {
    华山剑法: { id: '华山剑法', name: '华山剑法', max_level: 10 },
  } as never)
  putDefinition('talent', {
    剑骨: {
      name: '剑骨',
      max: 1,
      modifiers: [
        { formula: 'evaluation.norm_conflict', multiply: 0.2, when_facet: 'sexual' },
        { formula: 'evaluation.arousal', plus: 5 },
        { formula: 'evaluation.arousal', plus: 99, when_tag: 'sword' },
      ],
    },
  } as never)
  entitySystem.register('character', 'girl', {
    id: 'girl',
    name: '少女',
    abilities: { 华山剑法: { level: 4, xp: 0 } },
    talents: { 剑骨: 1 },
  })
  const registered: Record<string, Record<string, (...args: any[]) => any>> = {}
  onEnable({
    api: {
      register: (namespace: string, methods: Record<string, (...args: any[]) => any>) => {
        registered[namespace] = methods
      },
    },
    events: { on: () => {}, off: () => {}, emit: async () => {} },
  } as unknown as PluginContext)
  return registered
}

describe('ability-progression talents API 与上下文目录', () => {
  beforeEach(() => setup())
  afterEach(() => {
    clearDefinitionData()
    clearContextProviders()
    entitySystem.clear()
  })

  it('talents API：has/getLevel/list/getModifiers（facet 过滤、无 facet 过滤器、跳过不适用公式）', () => {
    const registered = setup()
    const talents = registered.talents
    expect(talents.has('girl', '剑骨')).toBe(true)
    expect(talents.has('girl', '不存在')).toBe(false)
    expect(talents.getLevel('girl', '剑骨')).toBe(1)
    expect(talents.list('girl')).toEqual(['剑骨'])

    expect(talents.getModifiers('girl', 'evaluation.norm_conflict', { facets: ['sexual'] }))
      .toEqual([{ multiply: 0.2 }])
    expect(talents.getModifiers('girl', 'evaluation.norm_conflict', { facets: ['exposure'] }))
      .toEqual([])
    // 带 when_tag 等命令/能力过滤的 modifier 不进入评价公式点
    expect(talents.getModifiers('girl', 'evaluation.arousal')).toEqual([{ plus: 5 }])
  })

  it('skill/talent 只读 provider：字段校验、元数据与按字段惰性解析', () => {
    expect(hasContextProvider('skill')).toBe(true)
    expect(hasContextProvider('talent')).toBe(true)
    expect(hasContextField('skill', '华山剑法')).toBe(true)
    expect(hasContextField('skill', '不存在')).toBe(false)
    expect(hasContextField('talent', '剑骨')).toBe(true)
    expect(hasContextField('talent', '不存在')).toBe(false)

    expect(getContextFieldMeta('skill', '华山剑法')).toMatchObject({ min: 0, max: 10 })
    expect(getContextFieldMeta('talent', '剑骨')).toMatchObject({ min: 0, max: 1 })

    const scope = createContextValueScope({ subjectId: 'girl', otherId: null })
    expect(scope.resolve('skill', '华山剑法')).toEqual({ found: true, value: 4 })
    expect(scope.resolve('talent', '剑骨')).toEqual({ found: true, value: 1 })
    expect(scope.resolve('talent', '不存在')).toEqual({ found: false })
    // 角色未拥有技能/天赋 → 0（仍为有效字段）
    entitySystem.register('character', 'boy', { id: 'boy', name: '少年' })
    const boyScope = createContextValueScope({ subjectId: 'boy', otherId: null })
    expect(boyScope.resolve('skill', '华山剑法')).toEqual({ found: true, value: 0 })
    expect(boyScope.resolve('talent', '剑骨')).toEqual({ found: true, value: 0 })
  })
})
