import { describe, expect, it } from 'vitest'

const remap = require('./remap-narrative-events.cjs')

describe('remap-narrative-events', () => {
  const rewrites = remap.buildRewrites({ rest: 'instruction:rest', time_stop_h: 'h:time_stop_h' })

  it('只重写真正改变域的映射（同名 instruction: 不产生替换）', () => {
    expect(rewrites).toEqual([['event = "instruction:time_stop_h"', 'event = "h:time_stop_h"']])
  })

  it('行内替换且幂等（第二次不再变化）', () => {
    const line = '  { type = "narrative_emit", params = { event = "instruction:time_stop_h" } },'
    const next = remap.remapLine(line, rewrites)
    expect(next).toContain('event = "h:time_stop_h"')
    expect(remap.remapLine(next, rewrites)).toBe(next)
  })
})
