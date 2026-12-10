import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { interpolate } from './interpolate'
import type { NarrativeCatalog } from './types'

function catalog(phrases: [string, { when?: string; value: string }[]][]): NarrativeCatalog {
  return {
    events: new Map(),
    blocks: new Map(),
    phrases: new Map(phrases.map(([name, entries]) => [name, {
      variable: name, layer: 'mod' as const, file: 'test.toml',
      entries: entries.map(e => ({ ...e, file: 'test.toml' })),
    }])),
  }
}

describe('interpolate', () => {
  beforeEach(() => errorReporter.clear())
  // conditionEngine 的 target 根路径 = selectedCharacterId + getEntity（生产环境由 buildNarrativeContext 提供）
  const target = { name: '小师妹', bodySize: 1 }
  const ctx = {
    target,
    selectedCharacterId: 'npc1',
    getEntity: (type: string, id: string) => (type === 'character' && id === 'npc1' ? target : null),
    params: {},
  } as any

  it('先短语后上下文变量，可嵌套', () => {
    const c = catalog([
      ['breast_s', [{ when: 'target.bodySize == 1', value: '平坦的胸部' }, { value: '丰满的胸部' }]],
      ['nested', [{ value: '外层{breast_s}' }]],
    ])
    // 两个条目都满足条件时按权重随机；注入固定 rng 使断言确定（0 → 必选首项）
    const rng = () => 0
    expect(interpolate('我偷瞄着她{breast_s}。', ctx, c, rng)).toBe('我偷瞄着她平坦的胸部。')
    expect(interpolate('{nested}', ctx, c, rng)).toBe('外层平坦的胸部')
  })

  it('未知变量与转义花括号保留原样', () => {
    const c = catalog([])
    expect(interpolate('{unknown}', ctx, c)).toBe('{unknown}')
    // strict：已解析对象上的未知属性也保留原文（不落条件求值的 0 默认值）
    expect(interpolate('{target.name}', ctx, c)).toBe(target.name)
    expect(interpolate('{target.no_such_field}', ctx, c)).toBe('{target.no_such_field}')
    expect(interpolate('\\{breast_s}', ctx, c)).toBe('{breast_s}')
  })

  it('循环引用保留原文并告警（告警带来源文件）', () => {
    const c = catalog([['a', [{ value: '{b}' }]], ['b', [{ value: '{a}' }]]])
    expect(interpolate('{a}', ctx, c)).toBe('{a}')
    const cycle = errorReporter.getErrors().find(e => e.message.includes('循环引用'))
    expect(cycle).toBeDefined()
    expect(cycle?.file).toBe('test.toml')
  })

  it('when 求值失败：告警并跳过该条目（不静默）', () => {
    const c = catalog([['broken', [{ when: 'target.bodySize ==', value: '坏条件' }, { value: '兜底' }]]])
    expect(interpolate('{broken}', ctx, c)).toBe('兜底')
    const err = errorReporter.getErrors().find(e => e.message.includes('target.bodySize =='))
    expect(err).toBeDefined()
    expect(err?.severity).toBe('warning')
    expect(err?.file).toBe('test.toml')
    expect(err?.suggestion).toBeTruthy()
  })
})
