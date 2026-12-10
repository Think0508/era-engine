// 外部模组数据源（ADR-0032）：接口映射 + 磁盘覆盖层端到端。
import { describe, it, expect, afterAll } from 'vitest'
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DiskModSource, type ModFileIO } from './mod-source'
import { bootEngine } from './boot'
import { entitySystem } from './entity-system'
import { apiSystem } from './api'

function fakeIO(files: Record<string, string>): ModFileIO {
  return {
    listFiles: async () => Object.keys(files),
    readText: async rel => files[rel] ?? null,
  }
}

describe('DiskModSource', () => {
  it('把相对路径映射到 /mods/ 前缀，并按 prefix 过滤 + 排序', async () => {
    const source = new DiskModSource(fakeIO({
      'b-mod/z.toml': 'z',
      'a-mod/b.toml': 'b',
      'a-mod/a.toml': 'a',
    }))
    expect(await source.list('/mods/a-mod/')).toEqual([
      '/mods/a-mod/a.toml',
      '/mods/a-mod/b.toml',
    ])
    expect(await source.read('/mods/a-mod/a.toml')).toBe('a')
  })

  it('前缀外读取 → null；不存在的文件 → null', async () => {
    const source = new DiskModSource(fakeIO({ 'a-mod/a.toml': 'a' }))
    expect(await source.read('/src/plugins/x.toml')).toBeNull()
    expect(await source.read('/mods/a-mod/missing.toml')).toBeNull()
  })
})

async function walk(root: string, rel = ''): Promise<string[]> {
  const entries = await readdir(join(root, rel), { withFileTypes: true })
  const out: string[] = []
  for (const entry of entries) {
    const r = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...await walk(root, r))
    else out.push(r)
  }
  return out
}

describe('磁盘覆盖层（端到端）', () => {
  let root = ''

  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true })
  })

  it('磁盘上新增的 named 角色进入加载结果（打包内容仍在，覆盖层叠加）', async () => {
    root = await mkdtemp(join(tmpdir(), 'era-mod-source-'))
    const dir = join(root, 'test-mod', 'characters', 'named', 'disk_only')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'base.toml'), [
      'id = "disk_only"',
      'name = "磁盘新增角色"',
      'template = "test-hero"',
      '',
      '[base]',
      'hp = 123',
    ].join('\n'), 'utf8')
    // 自加载数据的插件（talk-common）复用同一 ModSource
    const talkDir = join(root, 'test-mod', 'definitions', 'talk-common')
    await mkdir(talkDir, { recursive: true })
    await writeFile(join(talkDir, 'disk_talk.toml'), [
      'variable = "disk_talk"',
      'description = "磁盘口上变量"',
      '',
      '[[entries]]',
      'context = "磁盘口上文本"',
    ].join('\n'), 'utf8')

    const io: ModFileIO = {
      listFiles: () => walk(root),
      readText: async rel => {
        try { return await readFile(join(root, rel), 'utf8') } catch { return null }
      },
    }
    await bootEngine('test-mod', { modSource: new DiskModSource(io) })

    const char = entitySystem.get('character', 'disk_only') as any
    expect(char).toBeTruthy()
    expect(char.name).toBe('磁盘新增角色')
    // 打包内的角色仍在（覆盖层不是替换）
    expect(entitySystem.get('character', 'innkeeper')).toBeTruthy()
    // 自加载口上插件也能读到磁盘变量
    expect(await apiSystem.call('talk-common', 'getText', 'disk_talk', null)).toContain('磁盘口上文本')
  })
})
