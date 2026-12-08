// 编排规模守护：parseModData 只做编排，具体解析在各 loader。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('parseModData 编排规模', () => {
  it('parseModData 本体 ≤ 300 行', () => {
    const lines = readFileSync('src/core/mod-parse/index.ts', 'utf8').split(/\r?\n/)
    const start = lines.findIndex(l => /^export function parseModData\b/.test(l))
    expect(start).toBeGreaterThanOrEqual(0)
    const end = lines.findIndex((l, i) => i > start && l === '}')
    expect(end).toBeGreaterThan(start)
    expect(end - start + 1).toBeLessThanOrEqual(300)
  })
})
