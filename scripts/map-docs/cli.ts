import fs from 'node:fs'
import path from 'node:path'
import { collectModMaps } from './load-maps'
import { generateMapDocs } from './generate'

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export interface MapDocsCliOptions {
  rootDir: string
  stdout?: (line: string) => void
  stderr?: (line: string) => void
}

export function normalizeForCompare(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

export function runMapDocsCli(argv: string[], options: MapDocsCliOptions): number {
  const stdout = options.stdout ?? ((line: string) => console.log(line))
  const stderr = options.stderr ?? ((line: string) => console.error(line))
  let rootDir = options.rootDir
  let check = false
  for (const arg of argv) {
    if (arg === '--check') check = true
    else if (arg.startsWith('--root=')) rootDir = path.resolve(options.rootDir, arg.slice('--root='.length))
    else {
      stderr(`[map-docs] 未知参数：${arg}`)
      return 2
    }
  }
  const mods = collectModMaps(rootDir)
  const { files, hasErrors } = generateMapDocs(mods)
  const outDir = path.join(rootDir, 'docs', 'generated', 'map')
  const names = Object.keys(files).sort(compareText)
  if (check) {
    const outdated: string[] = []
    for (const name of names) {
      const full = path.join(outDir, name)
      const expected = normalizeForCompare(files[name])
      if (!fs.existsSync(full) || normalizeForCompare(fs.readFileSync(full, 'utf8')) !== expected) {
        outdated.push(`docs/generated/map/${name}`)
      }
    }
    for (const mod of mods) {
      for (const d of mod.result.diagnostics) {
        if (d.severity === 'error') stderr(`[map-docs] error ${d.file} ${d.path}：${d.message}（修复：${d.suggestion}）`)
      }
    }
    if (outdated.length > 0) {
      stderr('[map-docs] 生成文件缺失或过期：')
      for (const item of outdated) stderr(`- ${item}`)
      return 1
    }
    if (hasErrors) return 1
    stdout(`[map-docs] 校验通过：${names.length} 个生成文件为最新。`)
    return 0
  }
  fs.mkdirSync(outDir, { recursive: true })
  for (const name of names) {
    fs.writeFileSync(path.join(outDir, name), files[name].replace(/\r\n/g, '\n'), 'utf8')
  }
  for (const mod of mods) {
    for (const d of mod.result.diagnostics) {
      if (d.severity === 'error') stderr(`[map-docs] error ${d.file} ${d.path}：${d.message}（修复：${d.suggestion}）`)
    }
  }
  stdout(`[map-docs] 已生成 ${names.length} 个文件 → docs/generated/map/`)
  return hasErrors ? 1 : 0
}
