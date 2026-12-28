import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { conditionEngine } from '../../src/core/condition-engine'
import { runMapDocsCli } from './cli'
import { collectModMaps } from './load-maps'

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
  conditionEngine.clear()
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

function expectCanonicalFileContent(content: string): void {
  expect(content.charCodeAt(0)).not.toBe(0xfeff)
  expect(content.includes('\r')).toBe(false)
  expect(content.endsWith('\n')).toBe(true)
  expect(content.endsWith('\n\n')).toBe(false)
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
    for (const content of Object.values(before)) expectCanonicalFileContent(content)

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

  it('--check 在生成文件缺失时返回 1 且不补写文件', () => {
    const root = makeTempRoot()
    seed(root)
    expect(runMapDocsCli([], { rootDir: root, stdout: () => {}, stderr: () => {} })).toBe(0)
    const missing = path.join(root, 'docs', 'generated', 'map', 'world-overview.md')
    fs.rmSync(missing)
    const stdout: string[] = []
    const stderr: string[] = []
    expect(runMapDocsCli(['--check'], {
      rootDir: root,
      stdout: (line: string) => stdout.push(line),
      stderr: (line: string) => stderr.push(line),
    })).toBe(1)
    expect(stderr.join('\n')).toContain('docs/generated/map/world-overview.md')
    expect(stdout.join('\n')).not.toContain('校验通过')
    expect(fs.existsSync(missing)).toBe(false)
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

  it('--check 在编译 error 诊断时返回 1 并输出诊断', () => {
    const root = makeTempRoot()
    seed(root)
    write(root, 'mods/坏模组/maps/places/bad.toml', '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\nparent = "missing"\n')
    expect(runMapDocsCli([], { rootDir: root, stdout: () => {}, stderr: () => {} })).toBe(1)
    const stdout: string[] = []
    const stderr: string[] = []
    const code = runMapDocsCli(['--check'], {
      rootDir: root,
      stdout: (line: string) => stdout.push(line),
      stderr: (line: string) => stderr.push(line),
    })
    expect(code).toBe(1)
    expect(stderr.join('\n')).toContain('/mods/坏模组/maps/places/bad.toml')
    expect(stderr.join('\n')).toContain('places[0].parent')
    expect(stdout.join('\n')).not.toContain('校验通过')
  })

  it('收集 maps/layout/*.json 原始路径交给 compileMap 报旧路径 error，--check 同样返回 1', () => {
    const root = makeTempRoot()
    seed(root)
    write(root, 'mods/武侠测试/maps/layout/legacy.json', '{ not valid json')
    const stdout: string[] = []
    const stderr: string[] = []
    const io = {
      rootDir: root,
      stdout: (line: string) => stdout.push(line),
      stderr: (line: string) => stderr.push(line),
    }
    expect(runMapDocsCli([], io)).toBe(1)
    const err = stderr.join('\n')
    expect(err).toContain('/mods/武侠测试/maps/layout/legacy.json')
    expect(err).toContain('maps/layout/*.json 已停用')
    expect(err).toContain('maps/layout/*.toml')
    expect(err).not.toContain('TOML 解析失败')
    const diagnostics = fs.readFileSync(path.join(root, 'docs', 'generated', 'map', 'route-diagnostics.md'), 'utf8')
    expect(diagnostics).toContain('/mods/武侠测试/maps/layout/legacy.json')
    expect(diagnostics).toContain('旧布局路径 maps/layout/*.json 已停用，不再加载')

    const checkOut: string[] = []
    const checkErr: string[] = []
    expect(runMapDocsCli(['--check'], {
      rootDir: root,
      stdout: (line: string) => checkOut.push(line),
      stderr: (line: string) => checkErr.push(line),
    })).toBe(1)
    expect(checkErr.join('\n')).toContain('/mods/武侠测试/maps/layout/legacy.json')
    expect(checkOut.join('\n')).not.toContain('校验通过')
  })

  it('支持 --root=<dir> 解析相对与绝对根目录', () => {
    const base = makeTempRoot()
    const relativeRoot = path.join(base, '项目')
    fs.mkdirSync(relativeRoot, { recursive: true })
    seed(relativeRoot)
    const stdout: string[] = []
    const stderr: string[] = []
    expect(runMapDocsCli(['--root=项目'], {
      rootDir: base,
      stdout: (line: string) => stdout.push(line),
      stderr: (line: string) => stderr.push(line),
    })).toBe(0)
    expect(fs.existsSync(path.join(relativeRoot, 'docs', 'generated', 'map', 'hierarchy.md'))).toBe(true)
    expect(fs.existsSync(path.join(base, 'docs'))).toBe(false)

    const absoluteRoot = makeTempRoot()
    seed(absoluteRoot)
    const otherRoot = makeTempRoot()
    expect(runMapDocsCli([`--root=${absoluteRoot}`], {
      rootDir: otherRoot,
      stdout: () => {},
      stderr: () => {},
    })).toBe(0)
    expect(fs.existsSync(path.join(absoluteRoot, 'docs', 'generated', 'map', 'hierarchy.md'))).toBe(true)
    expect(fs.existsSync(path.join(otherRoot, 'docs'))).toBe(false)
  })

  it('未知参数返回 2、报告参数名且不写文件', () => {
    const root = makeTempRoot()
    seed(root)
    const stdout: string[] = []
    const stderr: string[] = []
    expect(runMapDocsCli(['--bogus'], {
      rootDir: root,
      stdout: (line: string) => stdout.push(line),
      stderr: (line: string) => stderr.push(line),
    })).toBe(2)
    expect(stderr.join('\n')).toContain('未知参数：--bogus')
    expect(stdout).toEqual([])
    expect(fs.existsSync(path.join(root, 'docs'))).toBe(false)
  })

  it('模组 move.toml 无效时转换为模组级 error 诊断并返回 1，不抛出堆栈', () => {
    const root = makeTempRoot()
    seed(root)
    write(root, 'mods/武侠测试/definitions/move.toml', '[move]\nedge_default_time_cost = -1\n')
    const mods = collectModMaps(root)
    const mod = mods.find((item) => item.modName === '武侠测试')
    expect(mod).toBeDefined()
    const diagnostic = mod!.result.diagnostics.find((item) => item.file === '/mods/武侠测试/definitions/move.toml')
    expect(diagnostic).toBeDefined()
    expect(diagnostic!.severity).toBe('error')
    expect(diagnostic!.path).toBe('move')
    expect(diagnostic!.message).toContain('edge_default_time_cost')
    expect(diagnostic!.suggestion).toContain('edge_default_time_cost')
    expect(mod!.result.map.catalog.placeMap.size).toBe(2)

    const stderr: string[] = []
    const code = runMapDocsCli([], {
      rootDir: root,
      stdout: () => {},
      stderr: (line: string) => stderr.push(line),
    })
    expect(code).toBe(1)
    expect(stderr.join('\n')).toContain('/mods/武侠测试/definitions/move.toml')
    expect(stderr.join('\n')).toContain('edge_default_time_cost')
    expect(stderr.join('\n')).not.toContain('    at ')
    expect(fs.readFileSync(path.join(root, 'docs', 'generated', 'map', 'hierarchy.md'), 'utf8')).toContain('思过崖')
  })

  it('生成时拒绝未注册前提并报告文件、路径、原因与修复建议', () => {
    const root = makeTempRoot()
    seed(root)
    write(root, 'mods/武侠测试/maps/edges/premise.toml', [
      '[[edges]]',
      'id = "side-premise"',
      'from = "hall"',
      'to = "cliff"',
      'time_cost = 3',
      'condition = "premise(MAP_DOCS_MISSING_PREMISE)"',
    ].join('\n'))
    const stderr: string[] = []
    const code = runMapDocsCli([], {
      rootDir: root,
      stdout: () => {},
      stderr: (line: string) => stderr.push(line),
    })
    expect(code).toBe(1)
    const err = stderr.join('\n')
    expect(err).toContain('/mods/武侠测试/maps/edges/premise.toml')
    expect(err).toContain('edges.side-premise.condition')
    expect(err).toContain('MAP_DOCS_MISSING_PREMISE')
    expect(err).toContain('修复：')
  })

  it('--check 在存在未注册前提时返回 1 并输出前提诊断', () => {
    const root = makeTempRoot()
    seed(root)
    write(root, 'mods/武侠测试/maps/edges/premise.toml', [
      '[[edges]]',
      'id = "side-premise"',
      'from = "hall"',
      'to = "cliff"',
      'time_cost = 3',
      'condition = "premise(MAP_DOCS_MISSING_PREMISE)"',
    ].join('\n'))
    expect(runMapDocsCli([], { rootDir: root, stdout: () => {}, stderr: () => {} })).toBe(1)
    const stdout: string[] = []
    const stderr: string[] = []
    const code = runMapDocsCli(['--check'], {
      rootDir: root,
      stdout: (line: string) => stdout.push(line),
      stderr: (line: string) => stderr.push(line),
    })
    expect(code).toBe(1)
    const err = stderr.join('\n')
    expect(err).toContain('/mods/武侠测试/maps/edges/premise.toml')
    expect(err).toContain('edges.side-premise.condition')
    expect(err).toContain('MAP_DOCS_MISSING_PREMISE')
    expect(err).not.toContain('缺失或过期')
    expect(stdout.join('\n')).not.toContain('校验通过')
  })

  it('已注册前提通过 gen 与 --check', () => {
    const root = makeTempRoot()
    seed(root)
    write(root, 'mods/武侠测试/maps/edges/premise.toml', [
      '[[edges]]',
      'id = "side-premise"',
      'from = "hall"',
      'to = "cliff"',
      'time_cost = 3',
      'condition = "premise(MAP_DOCS_REGISTERED_PREMISE)"',
    ].join('\n'))
    conditionEngine.registerPremise('MAP_DOCS_REGISTERED_PREMISE', () => true)
    const genErr: string[] = []
    expect(runMapDocsCli([], {
      rootDir: root,
      stdout: () => {},
      stderr: (line: string) => genErr.push(line),
    })).toBe(0)
    expect(genErr).toEqual([])
    const checkOut: string[] = []
    const checkErr: string[] = []
    expect(runMapDocsCli(['--check'], {
      rootDir: root,
      stdout: (line: string) => checkOut.push(line),
      stderr: (line: string) => checkErr.push(line),
    })).toBe(0)
    expect(checkErr).toEqual([])
    expect(checkOut.join('\n')).toContain('校验通过')
  })
})
