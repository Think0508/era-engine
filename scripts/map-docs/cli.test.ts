import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runMapDocsCli } from './cli'

const tempDirs: string[] = []
function makeTempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'map-docs-中文-'))
  tempDirs.push(dir)
  return dir
}
function write(root: string, relative: string, content: string): void {
  const full = path.join(root, ...relative.split('/'))
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content, 'utf8')
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function seed(root: string): void {
  write(root, 'mods/武侠测试/maps/places/base.toml', [
    '[[places]]', 'id = "hall"', 'name = "大殿"', 'type = "hall"', 'parent = "sect"', '',
    '[[places]]', 'id = "cliff"', 'name = "思过崖"', 'type = "scenic"', 'parent = "hall"',
  ].join('\n'))
  write(root, 'mods/武侠测试/maps/regions/base.toml', '[[regions]]\nid = "sect"\nname = "华山派"\ndefault_entry = "hall"\n')
  write(root, 'mods/武侠测试/maps/edges/base.toml', '[[edges]]\nid = "hall-cliff"\nfrom = "hall"\nto = "cliff"\ntime_cost = 10\ncondition = "traveler.talents.fly >= 1"\nblocked_message = "轻功不足"\n')
}

describe('runMapDocsCli', () => {
  it('生成到 docs/generated/map，支持中文路径、幂等，并可用 --check 识别过期/缺失', () => {
    const root = makeTempRoot()
    seed(root)
    const stdout: string[] = []
    const stderr: string[] = []
    const io = { rootDir: root, stdout: (line: string) => stdout.push(line), stderr: (line: string) => stderr.push(line) }

    expect(runMapDocsCli([], io)).toBe(0)
    expect(stderr).toEqual([])
    expect(stdout.join('\n')).toContain('[map-docs] 已生成 4 个文件 → docs/generated/map/')
    const outDir = path.join(root, 'docs', 'generated', 'map')
    const names = fs.readdirSync(outDir).sort()
    expect(names).toEqual(['hierarchy.md', 'regions.md', 'route-diagnostics.md', 'world-overview.md'])
    const before = Object.fromEntries(names.map((name) => [name, fs.readFileSync(path.join(outDir, name), 'utf8')]))
    expect(before['world-overview.md']).toContain('武侠测试')
    expect(before['world-overview.md']).toContain('华山派')
    expect(before['hierarchy.md']).toContain('思过崖')
    for (const content of Object.values(before)) expect(content.includes('\r\n')).toBe(false)

    expect(runMapDocsCli([], io)).toBe(0)
    for (const name of names) expect(fs.readFileSync(path.join(outDir, name), 'utf8')).toBe(before[name])

    // CRLF checkout 不算过期
    fs.writeFileSync(path.join(outDir, 'regions.md'), before['regions.md'].replace(/\n/g, '\r\n'), 'utf8')
    expect(runMapDocsCli(['--check'], io)).toBe(0)

    // 内容变化算过期，--check 不改文件
    const altered = before['hierarchy.md'].replace('思过崖', '被手改')
    fs.writeFileSync(path.join(outDir, 'hierarchy.md'), altered, 'utf8')
    const checkErr: string[] = []
    expect(runMapDocsCli(['--check'], { ...io, stderr: (line: string) => checkErr.push(line) })).toBe(1)
    expect(checkErr.join('\n')).toContain('docs/generated/map/hierarchy.md')
    expect(fs.readFileSync(path.join(outDir, 'hierarchy.md'), 'utf8')).toBe(altered)
  })

  it('存在编译 error 诊断时报告 file/path/message 并返回 1', () => {
    const root = makeTempRoot()
    seed(root)
    write(root, 'mods/坏模组/maps/places/bad.toml', '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\nparent = "missing"\n')
    const stderr: string[] = []
    const code = runMapDocsCli([], { rootDir: root, stdout: () => {}, stderr: (line: string) => stderr.push(line) })
    expect(code).toBe(1)
    expect(stderr.join('\n')).toContain('/mods/坏模组/maps/places/bad.toml')
    expect(stderr.join('\n')).toContain('places[0].parent')
    expect(stderr.join('\n')).toContain('parent')
    expect(fs.readFileSync(path.join(root, 'docs', 'generated', 'map', 'route-diagnostics.md'), 'utf8')).toContain('places[0].parent')
  })
})
