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
  const target = { name: '小师妹', 体型: 1 }
  const ctx = {
    target,
    selectedCharacterId: 'npc1',
    getEntity: (type: string, id: string) => (type === 'character' && id === 'npc1' ? target : null),
    params: {},
  } as any

  it('先短语后上下文变量，可嵌套', () => {
    const c = catalog([
      ['breast_s', [{ when: 'target.体型 == 1', value: '平坦的胸部' }, { value: '丰满的胸部' }]],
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
    expect(interpolate('\\{breast_s}', ctx, c)).toBe('{breast_s}')
  })

  it('循环引用保留原文并告警', () => {
    const c = catalog([['a', [{ value: '{b}' }]], ['b', [{ value: '{a}' }]]])
    expect(interpolate('{a}', ctx, c)).toBe('{a}')
    expect(errorReporter.getErrors().some(e => e.message.includes('循环引用'))).toBe(true)
  })
})
