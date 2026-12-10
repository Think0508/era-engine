import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { explainNarrativeEvent, selectNarrativeBlock } from './select'
import type { NarrativeBlock, NarrativeCatalog } from './types'

const block = (over: Partial<NarrativeBlock> = {}): NarrativeBlock => ({
  event: 'e', file: 'f.toml', layer: 'mod',
  lines: [{ speaker: 'narrator', text: 't' }], ...over,
})
const catalog = (blocks: NarrativeBlock[]): NarrativeCatalog => ({
  events: new Map([['e', { id: 'e', owner: 'x', roles: [], params: [], file: 'events.toml' }]]),
  blocks: new Map([['e', blocks]]),
  phrases: new Map(),
})
const ctx = { params: {} } as any

describe('selectNarrativeBlock', () => {
  beforeEach(() => errorReporter.clear())

  it('条件不满足的块被剔除', () => {
    const r = selectNarrativeBlock(catalog([block({ when: 'false' }), block({ when: 'true' })]), 'e', ctx)
    // candidates 是诊断列表（带 matched 标记），未匹配块保留但不参与选择（explain 依赖该语义）
    expect(r.candidates.filter(c => c.matched)).toHaveLength(1)
    expect(r.block).not.toBeNull()
  })

  it('priority 压过 weight', () => {
    const r = selectNarrativeBlock(catalog([block({ weight: 100 }), block({ priority: 10 })]), 'e', ctx)
    expect(r.block?.priority).toBe(10)
  })

  it('角色专属层默认权重 ×10（rng=0.3 可区分有无倍率）', () => {
    const blocks = [block({ layer: 'mod' }), block({ layer: 'character' })]
    // mod=1, character=10 → 总权重 11，0.3×11=3.3 落在 character 区间 [1,11)；
    // 若没有 ×10（总权重 2，0.3×2=0.6）会落在 mod 区间 [0,1)。
    expect(selectNarrativeBlock(catalog(blocks), 'e', ctx, () => 0.3).block?.layer).toBe('character')
  })

  it('条件求值失败：跳过并上报', () => {
    const r = selectNarrativeBlock(catalog([block({ when: 'premise(NOT_REGISTERED)' })]), 'e', ctx)
    expect(r.block).toBeNull()
    expect(errorReporter.getErrors().some(e => e.severity === 'warning')).toBe(true)
  })
})

describe('explainNarrativeEvent', () => {
  it('返回每个候选的匹配与权重，并标记选中项', () => {
    const exp = explainNarrativeEvent(catalog([block({ weight: 2 }), block({ when: 'false' })]), 'e', ctx, () => 0)
    expect(exp.eventId).toBe('e')
    expect(exp.candidates).toHaveLength(2)
    expect(exp.candidates.filter(c => c.selected)).toHaveLength(1)
    expect(exp.candidates[1].matched).toBe(false)
  })
})
