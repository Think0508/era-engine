// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
function collect(dir: string, exts: string[]): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    const stat = statSync(full)
    if (stat.isDirectory()) out.push(...collect(full, exts))
    else if (exts.some((ext) => name.endsWith(ext)) && !name.endsWith('.test.ts')) out.push(full)
  }
  return out
}
const read = (file: string) => readFileSync(file, 'utf8')
const nodeImport = /(?:from\s+|import\s*\(|require\s*\()\s*['"]node:/

describe('studio platform boundaries', () => {
  it('keeps shared contracts free of Node/DOM/Vue/Pinia imports', () => {
    const files = collect(path.join(root, 'tools/map-studio/shared'), ['.ts'])
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      const text = read(file)
      expect(text, file).not.toMatch(nodeImport)
      expect(text, file).not.toMatch(/from\s+['"](?:vue|pinia|\.\.\/src|\.\.\/scripts)/)
      expect(text, file).not.toMatch(/\b(?:document|window|HTMLElement|navigator)\b/)
    }
  })
  it('keeps client src free of node:* imports', () => {
    const files = collect(path.join(root, 'tools/map-studio/src'), ['.ts', '.vue'])
    for (const file of files) expect(read(file), file).not.toMatch(nodeImport)
  })
})
