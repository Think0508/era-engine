// @vitest-environment node
import { mkdtemp, mkdir, writeFile, readFile, rm, stat, symlink, lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { toRepoPath } from '../../tools/map-studio/shared/contracts'
import type { InputManifest } from '../../tools/map-studio/shared/contracts'
import type { PreparedFileEntry } from './preview-store'
import { createInputManifest, sha256Hex } from './workspace'
import {
  ApplyLog,
  ModMutex,
  applyWriteTransaction,
  defaultStudioFs,
} from './write-transaction'
import type { StudioFileHandle, StudioFs } from './write-transaction'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'map-studio-tx-'))
  roots.push(root)
  await mkdir(path.join(root, 'mods/demo/maps/places'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/layout'), { recursive: true })
  await mkdir(path.join(root, 'src/plugins/map-system/data/default'), { recursive: true })
  await writeFile(path.join(root, 'src/plugins/map-system/data/default/move.toml'), '[move]\nedge_default_time_cost = 10\n')
  await writeFile(path.join(root, 'mods/demo/meta.toml'), '[meta]\nid = "demo"\nname = "演示"\nversion = "1.0.0"\n')
  await writeFile(
    path.join(root, 'mods/demo/maps/places/a.toml'),
    '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
  )
  await writeFile(
    path.join(root, 'mods/demo/maps/places/b.toml'),
    '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
  )
  return root
}

function entry(
  modName: string,
  logicalPath: string,
  status: PreparedFileEntry['status'],
  oldText: string | null,
  newText: string | null,
): PreparedFileEntry {
  return {
    logicalPath,
    repoFile: toRepoPath(modName, logicalPath),
    status,
    oldText,
    newText,
    newBytes: newText === null ? null : Buffer.from(newText, 'utf8'),
    existed: status !== 'added',
    canonicalized: status !== 'deleted',
  }
}

function manifestFor(
  root: string,
  modName: string,
  entries: readonly PreparedFileEntry[],
): InputManifest {
  return createInputManifest(root, modName, {
    expectedAbsentFiles: entries.filter((item) => item.status === 'added').map((item) => item.repoFile),
  })
}

interface FsHooks {
  onRename?: (oldPath: string, newPath: string) => void
  onWrite?: (path: string, data: Buffer | Uint8Array | string) => void
  onUnlink?: (path: string) => void
  onSync?: (path: string) => void
  renameCounts?: Map<string, number>
}

function hookedFs(hooks: FsHooks): StudioFs {
  const track = (map?: Map<string, number>, key?: string): void => {
    if (!map || !key) return
    map.set(key, (map.get(key) ?? 0) + 1)
  }
  return {
    lstat: (target) => defaultStudioFs.lstat(target),
    realpath: (target) => defaultStudioFs.realpath(target),
    readFile: (target) => defaultStudioFs.readFile(target),
    writeFile: (target, data, options) => {
      hooks.onWrite?.(target, data)
      return defaultStudioFs.writeFile(target, data, options)
    },
    mkdir: (target, options) => defaultStudioFs.mkdir(target, options),
    rename: async (oldPath, newPath) => {
      track(hooks.renameCounts, newPath)
      hooks.onRename?.(oldPath, newPath)
      return defaultStudioFs.rename(oldPath, newPath)
    },
    unlink: (target) => {
      hooks.onUnlink?.(target)
      return defaultStudioFs.unlink(target)
    },
    rmdir: (target) => defaultStudioFs.rmdir(target),
    openWrite: async (target): Promise<StudioFileHandle> => {
      const handle = await defaultStudioFs.openWrite(target)
      return {
        write: (data) => handle.write(data),
        sync: async () => {
          hooks.onSync?.(target)
          await handle.sync()
        },
        close: () => handle.close(),
      }
    },
    tmpdir: () => defaultStudioFs.tmpdir(),
    rm: (target, options) => defaultStudioFs.rm(target, options),
  }
}

describe('ModMutex', () => {
  it('serializes tasks per mod and allows different mods concurrently', async () => {
    const mutex = new ModMutex()
    const events: string[] = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const first = mutex.run('demo', async () => {
      events.push('demo-1-start')
      await firstGate
      events.push('demo-1-end')
      return 1
    })
    const second = mutex.run('demo', async () => {
      events.push('demo-2')
      return 2
    })
    const other = mutex.run('other', async () => {
      events.push('other-start')
      return 3
    })
    expect(await other).toBe(3)
    expect(events).toEqual(['demo-1-start', 'other-start'])
    releaseFirst()
    expect(await first).toBe(1)
    expect(await second).toBe(2)
    expect(events).toEqual(['demo-1-start', 'other-start', 'demo-1-end', 'demo-2'])
  })
})

describe('ApplyLog', () => {
  it('keeps the latest 50 entries', () => {
    const log = new ApplyLog()
    for (let i = 0; i < 55; i += 1) {
      log.add({
        logId: `log-${i}`,
        modName: 'demo',
        appliedAt: i,
        backupId: `backup-${i}`,
        files: [],
      })
    }
    const entries = log.list()
    expect(entries).toHaveLength(50)
    expect(entries[0].logId).toBe('log-5')
    expect(entries[49].logId).toBe('log-54')
  })
})

describe('applyWriteTransaction', () => {
  it('returns manifest conflicts for external edits, added files and deletes without writing', async () => {
    const root = await makeRoot()
    const entries = [
      entry('demo', 'maps/places/a.toml', 'modified', 'old', '[[places]]\nid = "a"\nname = "改"\ntype = "room"\n'),
    ]
    const manifest = manifestFor(root, 'demo', entries)
    const target = path.join(root, 'mods/demo/maps/places/a.toml')
    const original = await readFile(target)

    await writeFile(target, 'external edit')
    const edited = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest,
      entries,
      fs: defaultStudioFs,
      clock: () => 100,
    })
    expect(edited).toMatchObject({ ok: false, kind: 'conflict' })
    if (!edited.ok && edited.kind === 'conflict') {
      expect(edited.conflictFiles).toContain('mods/demo/maps/places/a.toml')
    }
    expect(await readFile(target, 'utf8')).toBe('external edit')
    await writeFile(target, original)

    await writeFile(path.join(root, 'mods/demo/maps/places/external_new.toml'), '[[places]]\nid = "x"\nname = "外"\ntype = "room"\n')
    const added = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest,
      entries,
      fs: defaultStudioFs,
      clock: () => 100,
    })
    expect(added).toMatchObject({ ok: false, kind: 'conflict' })
    if (!added.ok && added.kind === 'conflict') {
      expect(added.conflictFiles).toContain('mods/demo/maps/places/')
    }
    await rm(path.join(root, 'mods/demo/maps/places/external_new.toml'))

    const bTarget = path.join(root, 'mods/demo/maps/places/b.toml')
    await rm(bTarget)
    const deleted = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest,
      entries,
      fs: defaultStudioFs,
      clock: () => 100,
    })
    expect(deleted).toMatchObject({ ok: false, kind: 'conflict' })
    if (!deleted.ok && deleted.kind === 'conflict') {
      expect(deleted.conflictFiles).toContain('mods/demo/maps/places/b.toml')
    }
    expect(await readFile(target)).toEqual(original)
  })

  it('rejects case-insensitive target collisions before writing', async () => {
    const root = await makeRoot()
    const logical = 'maps/places/A.toml'
    const entries = [
      entry('demo', logical, 'added', null, '[[places]]\nid = "upper"\nname = "上"\ntype = "room"\n'),
    ]
    const manifest = manifestFor(root, 'demo', entries)
    const result = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest,
      entries,
      fs: defaultStudioFs,
      clock: () => 100,
    })
    expect(result).toMatchObject({ ok: false, kind: 'conflict' })
    if (!result.ok && result.kind === 'conflict') {
      expect(result.conflictFiles).toContain('mods/demo/maps/places/a.toml')
    }
    expect(await readFile(path.join(root, 'mods/demo/maps/places/a.toml'), 'utf8')).toBe(
      '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
    )
  })

  it('rejects a symlinked target and leaves symlink and outside file untouched', async () => {
    const root = await makeRoot()
    const outside = await mkdtemp(path.join(tmpdir(), 'map-studio-outside-'))
    roots.push(outside)
    const outsideFile = path.join(outside, 'outside.toml')
    await writeFile(outsideFile, 'OUTSIDE')
    const target = path.join(root, 'mods/demo/maps/places/a.toml')
    await rm(target)
    try {
      await symlink(outsideFile, target, 'file')
    } catch {
      return
    }
    const entries = [
      entry('demo', 'maps/places/a.toml', 'modified', null, '[[places]]\nid = "a"\nname = "改"\ntype = "room"\n'),
    ]
    const manifest = manifestFor(root, 'demo', entries)
    const result = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest,
      entries,
      fs: defaultStudioFs,
      clock: () => 100,
    })
    expect(result).toMatchObject({ ok: false, kind: 'write_failed' })
    if (!result.ok && result.kind === 'write_failed') {
      expect(JSON.stringify(result)).not.toContain(root)
      expect(JSON.stringify(result)).not.toContain(outside)
    }
    expect((await lstat(target)).isSymbolicLink()).toBe(true)
    expect(await readFile(outsideFile, 'utf8')).toBe('OUTSIDE')
  })

  it('writes temp files non-.toml with fsync, creates parent dirs, preserves untouched files, and logs success', async () => {
    const root = await makeRoot()
    const untouched = path.join(root, 'mods/demo/maps/places/b.toml')
    const untouchedBytes = await readFile(untouched)
    const newText = '[[places]]\nid = "a"\nname = "新"\ntype = "room"\n'
    const addedText = '[[places]]\nid = "new"\nname = "新点"\ntype = "room"\n'
    const entries = [
      entry('demo', 'maps/places/a.toml', 'modified', null, newText),
      entry('demo', 'maps/places/nested/new.toml', 'added', null, addedText),
    ]
    const manifest = manifestFor(root, 'demo', entries)
    const renames: { oldPath: string; newPath: string }[] = []
    const syncs: string[] = []
    const log = new ApplyLog()
    const fs = hookedFs({
      onRename: (oldPath, newPath) => renames.push({ oldPath, newPath }),
      onSync: (target) => syncs.push(target),
    })
    const result = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest,
      entries,
      fs,
      clock: () => 12345,
      log,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.appliedAt).toBe(12345)
    expect(result.logId.length).toBeGreaterThan(0)
    expect(result.backupId.length).toBeGreaterThan(0)
    expect(result.files.map((file) => file.file)).toEqual([
      'mods/demo/maps/places/a.toml',
      'mods/demo/maps/places/nested/new.toml',
    ])
    expect(result.files[0]).toMatchObject({
      file: 'mods/demo/maps/places/a.toml',
      status: 'modified',
      sha256: sha256Hex(newText),
    })
    expect(result.files[1]).toMatchObject({
      file: 'mods/demo/maps/places/nested/new.toml',
      status: 'added',
      sha256: sha256Hex(addedText),
    })
    expect(await readFile(path.join(root, 'mods/demo/maps/places/a.toml'), 'utf8')).toBe(newText)
    expect(await readFile(path.join(root, 'mods/demo/maps/places/nested/new.toml'), 'utf8')).toBe(addedText)
    expect(await readFile(untouched)).toEqual(untouchedBytes)
    const writeRenames = renames.filter((item) => item.newPath.endsWith('.toml'))
    expect(writeRenames.length).toBeGreaterThanOrEqual(2)
    for (const rename of writeRenames) {
      expect(path.basename(rename.oldPath)).toMatch(/^\.map-studio-[0-9a-f]+\.tmp$/)
      expect(rename.oldPath.endsWith('.toml')).toBe(false)
    }
    expect(syncs.length).toBeGreaterThanOrEqual(2)
    expect(syncs.every((target) => !target.endsWith('.toml'))).toBe(true)
    expect(result.manifest.files.some((f) => f.file === 'mods/demo/maps/places/nested/new.toml' && f.sha256 !== null)).toBe(true)
    expect(log.list()).toHaveLength(1)
    expect(log.list()[0]).toMatchObject({ logId: result.logId, backupId: result.backupId, modName: 'demo', appliedAt: 12345 })
    expect(await stat(path.join(root, 'mods/demo/maps/places/nested'))).toBeTruthy()
  })

  it('deletes files and reports delete sha256 as null', async () => {
    const root = await makeRoot()
    const entries = [
      entry('demo', 'maps/places/b.toml', 'deleted', '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n', null),
    ]
    const manifest = manifestFor(root, 'demo', entries)
    const result = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest,
      entries,
      fs: defaultStudioFs,
      clock: () => 7,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.files).toEqual([
      { file: 'mods/demo/maps/places/b.toml', status: 'deleted', sha256: null },
    ])
    await expect(lstat(path.join(root, 'mods/demo/maps/places/b.toml'))).rejects.toThrow()
  })

  it('rolls back added, modified and deleted files in reverse on failure, removing empty created dirs', async () => {
    const root = await makeRoot()
    const aPath = path.join(root, 'mods/demo/maps/places/a.toml')
    const bPath = path.join(root, 'mods/demo/maps/places/b.toml')
    const originalA = await readFile(aPath, 'utf8')
    const originalB = await readFile(bPath, 'utf8')
    const entries = [
      entry('demo', 'maps/places/a.toml', 'modified', originalA, '[[places]]\nid = "a"\nname = "改"\ntype = "room"\n'),
      entry('demo', 'maps/places/deep/nested/added.toml', 'added', null, '[[places]]\nid = "new"\nname = "新"\ntype = "room"\n'),
      entry('demo', 'maps/places/b.toml', 'deleted', originalB, null),
    ]
    // Wait: writes/adds first then deletes; force delete failure to roll back both writes and delete-order state.
    const manifest = manifestFor(root, 'demo', entries)
    let unlinkCalls = 0
    const fs = hookedFs({
      onUnlink: () => {
        unlinkCalls += 1
        // rollback uses unlink for the added file; fail the initial delete (first unlink)
        if (unlinkCalls === 1) throw new Error(`simulated unlink failure in ${root}`)
      },
    })
    const result = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest,
      entries,
      fs,
      clock: () => 9,
    })
    expect(result).toMatchObject({ ok: false, kind: 'write_failed' })
    if (!result.ok && result.kind === 'write_failed') {
      expect(result.originalError).not.toContain(root)
      expect(result.rollbackErrors).toEqual([])
    }
    expect(await readFile(aPath, 'utf8')).toBe(originalA)
    expect(await readFile(bPath, 'utf8')).toBe(originalB)
    await expect(lstat(path.join(root, 'mods/demo/maps/places/deep/nested'))).rejects.toThrow()
    await expect(lstat(path.join(root, 'mods/demo/maps/places/deep'))).rejects.toThrow()
  })

  it('rolls back a completed delete when a later mutation fails', async () => {
    const root = await makeRoot()
    const cPath = path.join(root, 'mods/demo/maps/places/c.toml')
    const originalC = '[[places]]\nid = "c"\nname = "丙"\ntype = "room"\n'
    await writeFile(cPath, originalC)
    const bPath = path.join(root, 'mods/demo/maps/places/b.toml')
    const originalB = await readFile(bPath, 'utf8')
    const entries = [
      entry('demo', 'maps/places/c.toml', 'deleted', originalC, null),
      entry('demo', 'maps/places/b.toml', 'deleted', originalB, null),
    ]
    const manifest = manifestFor(root, 'demo', entries)
    let unlinks = 0
    const fs = hookedFs({
      onUnlink: (target) => {
        if (target.endsWith('b.toml')) {
          unlinks += 1
          throw new Error('simulated second delete failure')
        }
      },
    })
    const result = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest,
      entries,
      fs,
      clock: () => 9,
    })
    expect(result).toMatchObject({ ok: false, kind: 'write_failed' })
    expect(unlinks).toBe(1)
    expect(await readFile(cPath, 'utf8')).toBe(originalC)
    expect(await readFile(bPath, 'utf8')).toBe(originalB)
  })

  it('reports originalError and rollbackErrors when rollback fails, without absolute paths', async () => {
    const root = await makeRoot()
    const aPath = path.join(root, 'mods/demo/maps/places/a.toml')
    const bPath = path.join(root, 'mods/demo/maps/places/b.toml')
    const originalA = await readFile(aPath, 'utf8')
    const originalB = await readFile(bPath, 'utf8')
    const entries = [
      entry('demo', 'maps/places/a.toml', 'modified', originalA, '[[places]]\nid = "a"\nname = "改甲"\ntype = "room"\n'),
      entry('demo', 'maps/places/b.toml', 'modified', originalB, '[[places]]\nid = "b"\nname = "改乙"\ntype = "room"\n'),
    ]
    const manifest = manifestFor(root, 'demo', entries)
    const renameCounts = new Map<string, number>()
    const fs = hookedFs({
      renameCounts,
      onRename: (_oldPath, newPath) => {
        const count = renameCounts.get(newPath) ?? 0
        if (newPath.endsWith('b.toml')) {
          throw new Error(`simulated rename failure at ${newPath}`)
        }
        if (newPath.endsWith('a.toml') && count >= 2) {
          throw new Error(`simulated rollback failure at ${newPath}`)
        }
      },
    })
    const result = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest,
      entries,
      fs,
      clock: () => 9,
    })
    expect(result).toMatchObject({ ok: false, kind: 'write_failed' })
    if (!result.ok && result.kind === 'write_failed') {
      expect(result.originalError).toContain('simulated rename failure')
      expect(result.rollbackErrors).toHaveLength(1)
      expect(result.rollbackErrors[0].file).toBe('mods/demo/maps/places/a.toml')
      expect(result.rollbackErrors[0].reason).toContain('simulated rollback failure')
      const serialized = JSON.stringify(result)
      expect(serialized).not.toContain(root)
      expect(serialized).not.toContain(defaultStudioFs.tmpdir())
    }
  })

  it('detects non-manifest case collisions, directory/file collisions and duplicate batch entries', async () => {
    const root = await makeRoot()
    const placesDir = path.join(root, 'mods/demo/maps/places')

    await writeFile(path.join(placesDir, 'Foo.TOML'), 'opaque')
    const upperEntries = [
      entry('demo', 'maps/places/foo.toml', 'added', null, '[[places]]\nid = "foo"\nname = "小"\ntype = "room"\n'),
    ]
    const upperManifest = manifestFor(root, 'demo', upperEntries)
    const upperResult = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest: upperManifest,
      entries: upperEntries,
      fs: defaultStudioFs,
      clock: () => 1,
    })
    expect(upperResult).toMatchObject({ ok: false, kind: 'conflict' })
    if (!upperResult.ok && upperResult.kind === 'conflict') {
      expect(upperResult.conflictFiles).toContain('mods/demo/maps/places/Foo.TOML')
      expect(upperResult.conflictFiles).toEqual([...upperResult.conflictFiles].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
    }
    expect(await readFile(path.join(placesDir, 'Foo.TOML'), 'utf8')).toBe('opaque')

    await rm(path.join(placesDir, 'Foo.TOML'))
    await mkdir(path.join(placesDir, 'Foo.toml'))
    const dirEntries = [
      entry('demo', 'maps/places/foo.toml', 'added', null, '[[places]]\nid = "foo"\nname = "小"\ntype = "room"\n'),
    ]
    const dirManifest = manifestFor(root, 'demo', dirEntries)
    const dirResult = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest: dirManifest,
      entries: dirEntries,
      fs: defaultStudioFs,
      clock: () => 1,
    })
    expect(dirResult).toMatchObject({ ok: false, kind: 'conflict' })
    if (!dirResult.ok && dirResult.kind === 'conflict') {
      expect(dirResult.conflictFiles).toContain('mods/demo/maps/places/Foo.toml/')
    }
    await rm(path.join(placesDir, 'Foo.toml'), { recursive: true })

    await writeFile(path.join(placesDir, 'foo'), 'file')
    const ancestorEntries = [
      entry('demo', 'maps/places/foo/bar.toml', 'added', null, '[[places]]\nid = "bar"\nname = "子"\ntype = "room"\n'),
    ]
    const ancestorManifest = manifestFor(root, 'demo', ancestorEntries)
    const ancestorResult = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest: ancestorManifest,
      entries: ancestorEntries,
      fs: defaultStudioFs,
      clock: () => 1,
    })
    expect(ancestorResult).toMatchObject({ ok: false, kind: 'conflict' })
    if (!ancestorResult.ok && ancestorResult.kind === 'conflict') {
      expect(ancestorResult.conflictFiles).toContain('mods/demo/maps/places/foo')
    }
    expect(await readFile(path.join(placesDir, 'foo'), 'utf8')).toBe('file')
    await rm(path.join(placesDir, 'foo'))

    const batchEntries = [
      entry('demo', 'maps/places/foo.toml', 'added', null, '[[places]]\nid = "foo"\nname = "甲"\ntype = "room"\n'),
      entry('demo', 'maps/places/Foo.toml', 'added', null, '[[places]]\nid = "foo2"\nname = "乙"\ntype = "room"\n'),
    ]
    const batchManifest = manifestFor(root, 'demo', batchEntries)
    const batchResult = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest: batchManifest,
      entries: batchEntries,
      fs: defaultStudioFs,
      clock: () => 1,
    })
    expect(batchResult).toMatchObject({ ok: false, kind: 'conflict' })
    if (!batchResult.ok && batchResult.kind === 'conflict') {
      expect(batchResult.conflictFiles).toEqual(expect.arrayContaining([
        'mods/demo/maps/places/Foo.toml',
        'mods/demo/maps/places/foo.toml',
      ]))
    }

    const duplicateEntries = [
      entry('demo', 'maps/places/dup.toml', 'added', null, '[[places]]\nid = "dup1"\nname = "一"\ntype = "room"\n'),
      entry('demo', 'maps/places/dup.toml', 'added', null, '[[places]]\nid = "dup2"\nname = "二"\ntype = "room"\n'),
    ]
    const duplicateResult = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest: manifestFor(root, 'demo', duplicateEntries),
      entries: duplicateEntries,
      fs: defaultStudioFs,
      clock: () => 1,
    })
    expect(duplicateResult).toMatchObject({ ok: false, kind: 'conflict' })
    if (!duplicateResult.ok && duplicateResult.kind === 'conflict') {
      expect(duplicateResult.conflictFiles).toContain('mods/demo/maps/places/dup.toml')
    }
  })

  it('rejects inconsistent entry states as input errors without touching disk', async () => {
    const root = await makeRoot()
    const aPath = path.join(root, 'mods/demo/maps/places/a.toml')
    const originalA = await readFile(aPath, 'utf8')
    const validAdded = entry('demo', 'maps/places/fresh.toml', 'added', null, '[[places]]\nid = "fresh"\nname = "新"\ntype = "room"\n')
    const validModified = entry('demo', 'maps/places/a.toml', 'modified', originalA, '[[places]]\nid = "a"\nname = "改"\ntype = "room"\n')
    const validDeleted = entry('demo', 'maps/places/b.toml', 'deleted', 'x', null)
    const cases: { label: string; bad: PreparedFileEntry }[] = [
      { label: 'modified-not-existed', bad: { ...validModified, existed: false } },
      { label: 'deleted-not-existed', bad: { ...validDeleted, existed: false } },
      { label: 'deleted-with-new-bytes', bad: { ...validDeleted, newBytes: Buffer.from('x') } },
      { label: 'deleted-with-new-text', bad: { ...validDeleted, newText: 'x' } },
      { label: 'added-without-new-text', bad: { ...validAdded, newText: null } },
    ]
    for (const testCase of cases) {
      const entries = [testCase.bad]
      const result = await applyWriteTransaction({
        rootDir: root,
        modName: 'demo',
        manifest: manifestFor(root, 'demo', [validAdded, validModified, validDeleted]),
        entries,
        fs: defaultStudioFs,
        clock: () => 1,
      })
      expect(result, testCase.label).toMatchObject({ ok: false, kind: 'write_failed' })
      if (!result.ok && result.kind === 'write_failed') {
        expect(result.originalError, testCase.label).toContain(testCase.bad.repoFile)
        expect(result.rollbackErrors, testCase.label).toEqual([])
      }
    }
    expect(await readFile(aPath, 'utf8')).toBe(originalA)
  })

  it('invokes onError with the raw error while keeping response fields sanitized', async () => {
    const root = await makeRoot()
    const entries = [
      entry('demo', 'maps/places/a.toml', 'modified', null, '[[places]]\nid = "a"\nname = "改"\ntype = "room"\n'),
    ]
    const manifest = manifestFor(root, 'demo', entries)
    let rawError: unknown = null
    const fs = hookedFs({
      onRename: (_oldPath, newPath) => {
        if (newPath.endsWith('a.toml')) throw new Error(`raw failure at ${path.join(root, 'secret.toml')}`)
      },
    })
    const result = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest,
      entries,
      fs,
      clock: () => 1,
      onError: (error) => {
        rawError = error
      },
    })
    expect(result).toMatchObject({ ok: false, kind: 'write_failed' })
    expect(rawError).toBeInstanceOf(Error)
    expect((rawError as Error).message).toContain(root)
    if (!result.ok && result.kind === 'write_failed') {
      expect(result.originalError).not.toContain(root)
      expect(result.originalError).toContain('raw failure')
    }
  })

  it('rolls back all mutations when post-write clock or log fails', async () => {
    for (const failure of ['clock', 'log'] as const) {
      const root = await makeRoot()
      const aPath = path.join(root, 'mods/demo/maps/places/a.toml')
      const bPath = path.join(root, 'mods/demo/maps/places/b.toml')
      const originalA = await readFile(aPath, 'utf8')
      const originalB = await readFile(bPath, 'utf8')
      const entries = [
        entry('demo', 'maps/places/a.toml', 'modified', originalA, '[[places]]\nid = "a"\nname = "改甲"\ntype = "room"\n'),
        entry('demo', 'maps/places/deep/new.toml', 'added', null, '[[places]]\nid = "new"\nname = "新"\ntype = "room"\n'),
        entry('demo', 'maps/places/b.toml', 'deleted', originalB, null),
      ]
      const manifest = manifestFor(root, 'demo', entries)
      const log = new ApplyLog()
      if (failure === 'log') {
        ;(log as unknown as { add: (entry: unknown) => void }).add = () => {
          throw new Error('injected log failure')
        }
      }
      const result = await applyWriteTransaction({
        rootDir: root,
        modName: 'demo',
        manifest,
        entries,
        fs: defaultStudioFs,
        clock: failure === 'clock'
          ? () => {
            throw new Error('injected clock failure')
          }
          : () => 5,
        log,
      })
      expect(result, failure).toMatchObject({ ok: false, kind: 'write_failed' })
      if (!result.ok && result.kind === 'write_failed') {
        expect(result.originalError, failure).toContain(`injected ${failure} failure`)
        expect(result.rollbackErrors, failure).toEqual([])
      }
      expect(await readFile(aPath, 'utf8'), failure).toBe(originalA)
      expect(await readFile(bPath, 'utf8'), failure).toBe(originalB)
      await expect(lstat(path.join(root, 'mods/demo/maps/places/deep')), failure).rejects.toThrow()
    }
  })

  it('sanitizes POSIX absolute paths without stripping URLs or repo-relative paths', async () => {
    const root = await makeRoot()
    const entries = [
      entry('demo', 'maps/places/a.toml', 'modified', null, '[[places]]\nid = "a"\nname = "改"\ntype = "room"\n'),
    ]
    const manifest = manifestFor(root, 'demo', entries)
    const fs = hookedFs({
      onRename: (_oldPath, newPath) => {
        if (newPath.endsWith('a.toml')) {
          throw new Error(
            'failed /home/alice/secret.toml while calling http://127.0.0.1:9000/api/x for mods/demo/src/file.toml and src/demo/file.toml',
          )
        }
      },
    })
    const result = await applyWriteTransaction({
      rootDir: root,
      modName: 'demo',
      manifest,
      entries,
      fs,
      clock: () => 1,
    })
    expect(result).toMatchObject({ ok: false, kind: 'write_failed' })
    if (!result.ok && result.kind === 'write_failed') {
      expect(result.originalError).not.toContain('/home/alice/secret.toml')
      expect(result.originalError).toContain('<path>')
      expect(result.originalError).toContain('http://127.0.0.1:9000/api/x')
      expect(result.originalError).toContain('mods/demo/src/file.toml')
      expect(result.originalError).toContain('src/demo/file.toml')
    }
  })

  it.skipIf(process.platform === 'win32')('opens directories read-only for best-effort fsync', async () => {
    const root = await makeRoot()
    const handle = await defaultStudioFs.openWrite(path.join(root, 'mods/demo/maps/places'))
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  })
})
