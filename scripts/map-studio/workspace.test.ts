// @vitest-environment node
import { mkdtemp, mkdir, writeFile, cp, readdir, symlink, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  compareManifests,
  createInputManifest,
  discoverMods,
  loadModWorkspace,
  sha256Hex,
} from './workspace'

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'map-studio-ws-'))
  await mkdir(path.join(root, 'mods/demo/maps/places'), { recursive: true })
  await mkdir(path.join(root, 'src/plugins/map-system/data/default'), { recursive: true })
  await writeFile(path.join(root, 'src/plugins/map-system/data/default/move.toml'), '[move]\nedge_default_time_cost = 10\n')
  await writeFile(path.join(root, 'mods/demo/meta.toml'), '[meta]\nid = "demo"\nname = "演示"\nversion = "1.0.0"\nstarting_location = "a"\n')
  await writeFile(path.join(root, 'mods/demo/maps/places/a.toml'), '# keep me\r\n[[places]]\r\nid = "a"\r\nname = "甲"\r\ntype = "room"\r\n')
  return root
}

describe('workspace loading', () => {
  it('discovers mods and loads records with repo-relative DTO paths and original hash', async () => {
    const root = await makeRoot()
    expect(discoverMods(root)).toEqual([expect.objectContaining({
      modName: 'demo',
      displayLabel: '演示',
      metaIdValid: true,
      hasMaps: true,
    })])
    const loaded = await loadModWorkspace(root, 'demo', { clock: () => 123 })
    expect(loaded.workspace.loadedAt).toBe(123)
    expect(loaded.workspace.places[0]).toMatchObject({
      id: 'a',
      parent: null,
      sourceFile: 'mods/demo/maps/places/a.toml',
      sourceIndex: 0,
    })
    expect(loaded.workspace.mapFiles[0].file).toBe('mods/demo/maps/places/a.toml')
    expect(loaded.files['maps/places/a.toml'].originalText).toContain('\r\n')
    expect(loaded.files['maps/places/a.toml'].originalHash).toBe(sha256Hex('# keep me\r\n[[places]]\r\nid = "a"\r\nname = "甲"\r\ntype = "room"\r\n'))
    expect(loaded.workspace.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(loaded.rawTomlMap['/mods/demo/maps/places/a.toml']).toBe(loaded.files['maps/places/a.toml'].originalText)
    expect(loaded.model.modName).toBe('demo')
    expect(loaded.model.files).toHaveLength(1)
    const manifest = createInputManifest(root, 'demo')
    expect(manifest.directories.map((d) => d.dir)).toEqual(expect.arrayContaining([
      'mods/demo/maps', 'mods/demo/maps/places', 'mods/demo/maps/regions',
      'mods/demo/maps/edges', 'mods/demo/maps/layout', 'mods/demo/characters',
      'src/plugins', 'mods/demo/plugins',
    ]))
    for (const directory of manifest.directories) {
      expect(directory.names).toEqual([...directory.names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
    }
    expect(manifest.files.map((f) => f.file)).toEqual(expect.arrayContaining([
      'mods/demo/meta.toml',
      'mods/demo/definitions/move.toml',
      'mods/demo/definitions/attributes.toml',
      'mods/demo/definitions/ai-work.toml',
      'mods/demo/definitions/ai-entertainment.toml',
      'src/plugins/map-system/data/default/move.toml',
      'mods/demo/maps/places/a.toml',
    ]))
    expect(manifest.files.find((f) => f.file === 'mods/demo/definitions/move.toml')?.sha256).toBeNull()
    const metaBytes = await readFile(path.join(root, 'mods/demo/meta.toml'))
    expect(manifest.files.find((f) => f.file === 'mods/demo/meta.toml')?.sha256).toBe(sha256Hex(metaBytes))
    expect(loaded.workspace.version).toBe(sha256Hex(JSON.stringify(manifest)))
    expect(loaded.manifest).toEqual(manifest)
  })

  it('locks unknown field files but keeps original text and reports manifest conflicts', async () => {
    const root = await makeRoot()
    await writeFile(path.join(root, 'mods/demo/maps/places/b.toml'), '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\nunknown = 1\n')
    const loaded = await loadModWorkspace(root, 'demo')
    expect(loaded.files['maps/places/b.toml']).toMatchObject({ status: 'locked', doc: null })
    expect(loaded.files['maps/places/b.toml'].lockedReason).toContain('未知字段')
    const before = createInputManifest(root, 'demo')
    await writeFile(path.join(root, 'mods/demo/maps/places/a.toml'), 'changed')
    expect(compareManifests(before, createInputManifest(root, 'demo'))).toEqual(['mods/demo/maps/places/a.toml'])
  })

  it('detects an added external file in a scanned directory via directory manifest names', async () => {
    const root = await makeRoot()
    const before = createInputManifest(root, 'demo')
    await writeFile(path.join(root, 'mods/demo/maps/places/external_new.toml'), '[[places]]\nid = "x"\nname = "外部"\ntype = "room"\n')
    const conflicts = compareManifests(before, createInputManifest(root, 'demo'))
    expect(conflicts).toContain('mods/demo/maps/places/')
  })

  it('detects an added/removed directory in the manifest', async () => {
    const root = await makeRoot()
    await mkdir(path.join(root, 'mods/demo/maps/places/nested'))
    await writeFile(path.join(root, 'mods/demo/maps/places/nested/note.txt'), 'x')
    const manifest = createInputManifest(root, 'demo')
    expect(manifest.directories.find((d) => d.dir === 'mods/demo/maps/places')?.names).toContain('nested/')
    const nested = manifest.directories.find((d) => d.dir === 'mods/demo/maps/places/nested')
    expect(nested?.names).toEqual(['note.txt'])
    const before = createInputManifest(root, 'demo')
    await writeFile(path.join(root, 'mods/demo/maps/places/nested/new.txt'), 'y')
    expect(compareManifests(before, createInputManifest(root, 'demo'))).toEqual(['mods/demo/maps/places/nested/'])
  })

  it('reports meta_id_mismatch as read-only', async () => {
    const root = await makeRoot()
    await writeFile(path.join(root, 'mods/demo/meta.toml'), '[meta]\nid = "other"\nname = "演示"\nversion = "1"\n')
    const loaded = await loadModWorkspace(root, 'demo')
    expect(loaded.metaIdValid).toBe(false)
    expect(loaded.workspace.diagnostics.some((d) => d.category === 'meta' && d.message.includes('meta_id_mismatch'))).toBe(true)
    expect(Object.values(loaded.files).every((f) => f.status === 'locked')).toBe(true)
  })

  it('loads legacy layout JSON read-only and keeps it for compile diagnostics', async () => {
    const root = await makeRoot()
    await mkdir(path.join(root, 'mods/demo/maps/layout'), { recursive: true })
    await writeFile(path.join(root, 'mods/demo/maps/layout/old.json'), '{"nodes":[]}')
    const loaded = await loadModWorkspace(root, 'demo')
    const dto = loaded.workspace.mapFiles.find((f) => f.logicalPath === 'maps/layout/old.json')
    expect(dto).toMatchObject({
      file: 'mods/demo/maps/layout/old.json',
      category: 'legacy-layout-json',
      locked: true,
      lockedReason: '旧版布局 JSON 已停用，不参与编辑',
    })
    expect(loaded.files['maps/layout/old.json']).toBeUndefined()
    expect(loaded.rawTomlMap['/mods/demo/maps/layout/old.json']).toBe('{"nodes":[]}')
    expect(loaded.workspace.diagnostics.some((d) => d.file === 'mods/demo/maps/layout/old.json')).toBe(true)
  })

  it('includes expected absent files in manifests and detects external creation as conflict', async () => {
    const root = await makeRoot()
    const created = 'mods/demo/maps/places/future.toml'
    const before = createInputManifest(root, 'demo', { expectedAbsentFiles: [created] })
    expect(before.files.find((f) => f.file === created)?.sha256).toBeNull()
    await writeFile(path.join(root, 'mods/demo/maps/places/future.toml'), '[[places]]\nid = "future"\nname = "未"\ntype = "room"\n')
    const after = createInputManifest(root, 'demo', { expectedAbsentFiles: [created] })
    const conflicts = compareManifests(before, after)
    expect(conflicts).toContain(created)
    expect(conflicts).toContain('mods/demo/maps/places/')
  })

  it('records meta diagnostics for symlinked input entries without following them', async () => {
    const root = await makeRoot()
    const outside = await mkdtemp(path.join(tmpdir(), 'map-studio-outside-'))
    await writeFile(path.join(outside, 'evil.toml'), '[[places]]\nid = "evil"\nname = "外"\ntype = "room"\n')
    try {
      await symlink(path.join(outside, 'evil.toml'), path.join(root, 'mods/demo/maps/places/link.toml'), 'file')
    } catch {
      return
    }
    const loaded = await loadModWorkspace(root, 'demo')
    expect(loaded.files['maps/places/link.toml']).toBeUndefined()
    expect(loaded.workspace.diagnostics.some((d) => d.category === 'meta' && d.file === 'mods/demo/maps/places/link.toml')).toBe(true)
    const manifest = createInputManifest(root, 'demo')
    expect(manifest.directories.find((d) => d.dir === 'mods/demo/maps/places')?.names).toContain('link.toml')
  })

  it('records a meta diagnostic and skips content for a symlinked definitions directory', async () => {
    const root = await makeRoot()
    const outside = await mkdtemp(path.join(tmpdir(), 'map-studio-defs-outside-'))
    await writeFile(path.join(outside, 'ai-work.toml'), '[work_types.external]\nname = "外"\nplace = "outside_place"\n')
    try {
      await symlink(
        outside,
        path.join(root, 'mods/demo/definitions'),
        process.platform === 'win32' ? 'junction' : 'dir',
      )
    } catch {
      return
    }
    const loaded = await loadModWorkspace(root, 'demo')
    expect(loaded.placeReferences.workTypes).toEqual([])
    expect(loaded.placeReferences.entertainmentTypes).toEqual([])
    expect(loaded.workspace.diagnostics.some(
      (d) => d.category === 'meta' && d.file === 'mods/demo/definitions',
    )).toBe(true)
  })

  it('loads a temp copy of real 武侠 maps with 0 errors and 0 warnings', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'map-studio-wuxia-'))
    await cp('mods/武侠', path.join(root, 'mods/武侠'), { recursive: true })
    await cp('src/plugins/map-system/data/default', path.join(root, 'src/plugins/map-system/data/default'), { recursive: true })
    const pluginRoot = path.join(process.cwd(), 'src/plugins')
    for (const entry of await readdir(pluginRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const manifestDir = path.join(root, 'src/plugins', entry.name)
      await mkdir(manifestDir, { recursive: true })
      await cp(path.join(pluginRoot, entry.name, 'plugin.toml'), path.join(manifestDir, 'plugin.toml'))
    }
    const loaded = await loadModWorkspace(root, '武侠')
    expect(loaded.workspace.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(loaded.workspace.diagnostics.filter((d) => d.severity === 'warning')).toEqual([])
    const tiezhang = loaded.files['maps/edges/tiezhang.toml']
    expect(tiezhang).toBeDefined()
    expect(tiezhang.status).toBe('clean')
    expect(tiezhang.lockedReason).toBeNull()
    expect(tiezhang.doc).toEqual({ kind: 'edges', entries: [] })
    const originalBytes = await readFile(path.join(root, 'mods/武侠/maps/edges/tiezhang.toml'))
    expect(Buffer.from(tiezhang.originalText, 'utf8').equals(originalBytes)).toBe(true)
  })
})
