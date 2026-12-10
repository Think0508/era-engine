import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { putDefinition } from '../../core/definition-registry'
import { validateNarrativeData } from './validate'
import type { NarrativeCatalog } from './types'

const catalog = (over: Partial<NarrativeCatalog> = {}): NarrativeCatalog => ({
  events: new Map([['instruction:rest', { id: 'instruction:rest', owner: 'x', roles: ['target'], params: [], file: 'events.toml' }]]),
  blocks: new Map([['instruction:rest', [{ event: 'instruction:rest', file: 'b.toml', layer: 'mod', lines: [{ text: '{target.name}' }] }]]]),
  phrases: new Map(),
  ...over,
})

describe('validateNarrativeData', () => {
  beforeEach(() => errorReporter.clear())

  it('块文本引用了事件未声明的角色 → warning', () => {
    putDefinition('narrative_catalog', catalog({
      blocks: new Map([['instruction:rest', [{ event: 'instruction:rest', file: 'b.toml', layer: 'mod', lines: [{ text: '{actor.name}' }] }]]]),
    }))
    const stats = validateNarrativeData()
    expect(stats.warnings).toBeGreaterThan(0)
    expect(errorReporter.getErrors().some(e => e.message.includes('actor'))).toBe(true)
  })

  it('when 引用未注册字段 → error', () => {
    putDefinition('narrative_catalog', catalog({
      blocks: new Map([['instruction:rest', [{ event: 'instruction:rest', when: 'target.not_a_field > 0', file: 'b.toml', layer: 'mod', lines: [{ text: 'x' }] }]]]),
    }))
    const stats = validateNarrativeData()
    expect(stats.errors).toBeGreaterThan(0)
  })
})
