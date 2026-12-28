// @vitest-environment node
import { mkdtemp, mkdir, writeFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  collectWorkspacePlaceReferences,
  normalizeCompileDiagnostic,
  validateCandidateMap,
} from './validate'
import { validateMapPlaceReferenceData } from '../../src/plugins/map-system/validate'
import type { RawTomlMap } from '../../src/core/mod-types'

const DISCLAIMER = '可能由运行时 JS 插件注册，无头环境未启动完整插件系统；请注入声明或使用完整引擎校验'

function baseRawMap(condition?: string, extraFiles: Record<string, string> = {}): RawTomlMap {
  const conditionLine = condition === undefined ? '' : `condition = ${JSON.stringify(condition)}\n`
  return {
    '/mods/demo/definitions/attributes.toml': '[attributes]\nfoo = { type = "number", default = 0, category = "base" }\n',
    '/mods/demo/maps/places/a.toml': [
      '[[places]]',
      'id = "a"',
      'name = "甲"',
      'type = "town"',
      '',
      '[[places]]',
      'id = "b"',
      'name = "乙"',
      'type = "room"',
      'parent = "a"',
      '',
    ].join('\n'),
    '/mods/demo/maps/places/c.toml': '[[places]]\nid = "c"\nname = "丙"\ntype = "room"\nparent = "r"\n',
    '/mods/demo/maps/regions/r.toml': '[[regions]]\nid = "r"\nname = "区域"\ntype = "area"\ndefault_entry = "c"\n',
    '/mods/demo/maps/edges/e.toml': [
      '[[edges]]',
      'id = "e1"',
      'from = "a"',
      'to = "b"',
      'time_cost = 1',
      ...(conditionLine === '' ? [] : [conditionLine.trimEnd()]),
      '',
      '[[edges]]',
      'id = "e2"',
      'from = "a"',
      'to = "c"',
      'time_cost = 1',
      '',
    ].join('\n'),
    ...extraFiles,
  }
}

const validReferences = {
  startingLocation: 'a',
  characters: [],
  workTypes: [],
  entertainmentTypes: [],
}

async function makeReferenceRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'map-studio-refs-'))
  await mkdir(path.join(root, 'mods/demo/definitions'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/characters/named/c3'), { recursive: true })
  await writeFile(path.join(root, 'mods/demo/meta.toml'), '[meta]\nid = "demo"\nname = "演示"\nversion = "1"\nstarting_location = "missing_start"\n')
  await writeFile(path.join(root, 'mods/demo/definitions/ai-work.toml'), '[work_types.gate]\nname = "门"\nplace = "missing_work"\n')
  await writeFile(path.join(root, 'mods/demo/definitions/ai-entertainment.toml'), '[entertainment_types.drink]\nname = "酒"\nplace = "missing_drink"\n')
  await writeFile(path.join(root, 'mods/demo/characters/roster.toml'), [
    '[[roster]]',
    'id = "c1"',
    'name = "甲"',
    'behavior = { activity = 0.5, home_locations = { missing_home = 1.0 } }',
    '',
    '[[roster]]',
    'id = "c2"',
    'name = "乙"',
    'behavior = { activity = 0.5, home_locations = { a = 1.0 } }',
    '',
  ].join('\n'))
  await writeFile(path.join(root, 'mods/demo/characters/named/c3/base.toml'), 'id = "c3"\nname = "丙"\nbehavior = { home_locations = { a = 1.0 } }\n')
  return root
}

describe('workspace place references', () => {
  it('collects actual repo-relative files, finds character objects recursively and reports missing references', async () => {
    const root = await makeReferenceRoot()
    const collected = collectWorkspacePlaceReferences(root, 'demo')
    expect(collected.references.startingLocation).toBe('missing_start')
    expect(collected.references.characters).toEqual(expect.arrayContaining([
      { file: 'mods/demo/characters/roster.toml', id: 'c1', homeLocations: { missing_home: 1 } },
      { file: 'mods/demo/characters/roster.toml', id: 'c2', homeLocations: { a: 1 } },
      { file: 'mods/demo/characters/named/c3/base.toml', id: 'c3', homeLocations: { a: 1 } },
    ]))
    expect(collected.references.workTypes).toEqual([
      { file: 'mods/demo/definitions/ai-work.toml', id: 'gate', place: 'missing_work' },
    ])
    expect(collected.references.entertainmentTypes).toEqual([
      { file: 'mods/demo/definitions/ai-entertainment.toml', id: 'drink', place: 'missing_drink' },
    ])
    expect(collected.diagnostics).toEqual([])
    expect(collected.inputFiles).toEqual(expect.arrayContaining([
      'mods/demo/meta.toml',
      'mods/demo/definitions/ai-work.toml',
      'mods/demo/definitions/ai-entertainment.toml',
      'mods/demo/characters/roster.toml',
      'mods/demo/characters/named/c3/base.toml',
    ]))
    expect(collected.inputFiles).toEqual([...collected.inputFiles].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))

    const pure = validateMapPlaceReferenceData({
      modName: 'demo',
      placeIds: new Set(['a']),
      startingLocation: collected.references.startingLocation,
      characters: collected.references.characters,
      workTypes: collected.references.workTypes,
      entertainmentTypes: collected.references.entertainmentTypes,
    })
    expect(pure.map((d) => d.path)).toEqual(expect.arrayContaining([
      'meta.starting_location',
      'character.c1.behavior.home_locations.missing_home',
      'work_types.gate.place',
      'entertainment_types.drink.place',
    ]))
    expect(validateMapPlaceReferenceData({
      modName: 'demo',
      placeIds: new Set(),
      startingLocation: 'missing_start',
      characters: collected.references.characters,
      workTypes: collected.references.workTypes,
      entertainmentTypes: collected.references.entertainmentTypes,
    })).toEqual([])

    const validated = validateCandidateMap({
      modName: 'demo',
      rawTomlMap: baseRawMap(),
      defaultEdgeTimeCost: 10,
      placeReferences: collected.references,
    })
    const placeDiags = validated.diagnostics.filter((d) => d.category === 'place_reference')
    expect(placeDiags.map((d) => d.path)).toEqual(expect.arrayContaining([
      'meta.starting_location',
      'character.c1.behavior.home_locations.missing_home',
      'work_types.gate.place',
      'entertainment_types.drink.place',
    ]))
    expect(placeDiags.find((d) => d.path === 'meta.starting_location')?.file).toBe('mods/demo/meta.toml')
    expect(placeDiags.find((d) => d.path === 'character.c1.behavior.home_locations.missing_home')?.file).toBe('mods/demo/characters/roster.toml')
    expect(placeDiags.find((d) => d.path === 'work_types.gate.place')?.file).toBe('mods/demo/definitions/ai-work.toml')
    expect(placeDiags.find((d) => d.path === 'entertainment_types.drink.place')?.file).toBe('mods/demo/definitions/ai-entertainment.toml')
  })

  it('does not read through symlinked definitions or nested character directories', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'map-studio-symlinkrefs-'))
    await mkdir(path.join(root, 'mods/demo/characters/named'), { recursive: true })
    await writeFile(path.join(root, 'mods/demo/meta.toml'), '[meta]\nid = "demo"\nname = "演示"\nversion = "1"\n')
    const outsideDefinitions = await mkdtemp(path.join(tmpdir(), 'map-studio-defs-outside-'))
    await writeFile(
      path.join(outsideDefinitions, 'ai-work.toml'),
      '[work_types.external]\nname = "外"\nplace = "outside_place"\n',
    )
    await writeFile(
      path.join(outsideDefinitions, 'ai-entertainment.toml'),
      '[entertainment_types.external_ent]\nname = "外娱"\nplace = "outside_ent_place"\n',
    )
    const outsideCharacters = await mkdtemp(path.join(tmpdir(), 'map-studio-chars-outside-'))
    await writeFile(
      path.join(outsideCharacters, 'base.toml'),
      'id = "external_char"\nbehavior = { home_locations = { outside_home = 1.0 } }\n',
    )
    const dirType = process.platform === 'win32' ? 'junction' : 'dir'
    try {
      await symlink(outsideDefinitions, path.join(root, 'mods/demo/definitions'), dirType)
      await symlink(outsideCharacters, path.join(root, 'mods/demo/characters/named/linked'), dirType)
    } catch {
      // OS privileges may disallow symlink/junction creation; skip gracefully.
      return
    }
    const collected = collectWorkspacePlaceReferences(root, 'demo')
    expect(collected.references.workTypes).toEqual([])
    expect(collected.references.entertainmentTypes).toEqual([])
    expect(collected.references.characters).toEqual([])
    expect(JSON.stringify(collected.references)).not.toContain('outside_place')
    expect(JSON.stringify(collected.references)).not.toContain('outside_ent_place')
    expect(JSON.stringify(collected.references)).not.toContain('external_char')
    expect(collected.references.startingLocation).toBeNull()
  })

  it('turns meta/character/AI parse failures into diagnostics instead of throwing', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'map-studio-badrefs-'))
    await mkdir(path.join(root, 'mods/demo/definitions'), { recursive: true })
    await mkdir(path.join(root, 'mods/demo/characters'), { recursive: true })
    await writeFile(path.join(root, 'mods/demo/meta.toml'), 'broken = [\n')
    await writeFile(path.join(root, 'mods/demo/definitions/ai-work.toml'), '[[[\n')
    await writeFile(path.join(root, 'mods/demo/definitions/ai-entertainment.toml'), '[entertainment_types.drink]\nplace = "a"\n')
    await writeFile(path.join(root, 'mods/demo/characters/broken.toml'), '[[[\n')
    const collected = collectWorkspacePlaceReferences(root, 'demo')
    expect(collected.references.startingLocation).toBeNull()
    expect(collected.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ severity: 'error', category: 'meta', file: 'mods/demo/meta.toml' }),
      expect.objectContaining({ severity: 'error', category: 'place_reference', file: 'mods/demo/definitions/ai-work.toml' }),
      expect.objectContaining({ severity: 'error', category: 'place_reference', file: 'mods/demo/characters/broken.toml' }),
    ]))
    for (const diag of collected.diagnostics) {
      expect(diag.suggestion.trim().length).toBeGreaterThan(0)
    }
  })
})

describe('validateCandidateMap conditions seed', () => {
  it('accepts built-in structural navigation fields without condition errors', () => {
    const result = validateCandidateMap({
      modName: 'demo',
      rawTomlMap: baseRawMap('traveler.talents.fly == 1'),
      defaultEdgeTimeCost: 10,
      placeReferences: validReferences,
    })
    expect(result.compiled.graph.getEdge('e1')).not.toBeNull()
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  })

  it('seeds registered attributes from rawTomlMap', () => {
    const result = validateCandidateMap({
      modName: 'demo',
      rawTomlMap: baseRawMap('traveler.foo == 1'),
      defaultEdgeTimeCost: 10,
      placeReferences: validReferences,
    })
    expect(result.diagnostics.filter((d) => d.category === 'condition_field')).toEqual([])
  })

  it('seeds plugin manifest condition_fields deterministically', () => {
    const pluginFiles = {
      '/src/plugins/demo/plugin.toml': [
        '[meta]',
        'id = "demo"',
        'name = "演示"',
        'version = "1"',
        '[condition_fields]',
        '"character.{id}.demo_flag" = { type = "boolean", description = "演示字段" }',
      ].join('\n'),
      '/mods/demo/plugins/mod-plugin/plugin.toml': [
        '[meta]',
        'id = "mod-plugin"',
        'name = "模组插件"',
        'version = "1"',
        '[condition_fields]',
        '"character.{id}.mod_flag" = { type = "boolean", description = "模组字段" }',
      ].join('\n'),
    }
    const withManifest = validateCandidateMap({
      modName: 'demo',
      rawTomlMap: baseRawMap('traveler.demo_flag == true && traveler.mod_flag == false', pluginFiles),
      defaultEdgeTimeCost: 10,
      placeReferences: validReferences,
    })
    expect(withManifest.diagnostics.filter((d) => d.category === 'condition_field')).toEqual([])
    const withoutManifest = validateCandidateMap({
      modName: 'demo',
      rawTomlMap: baseRawMap('traveler.demo_flag == true && traveler.mod_flag == false'),
      defaultEdgeTimeCost: 10,
      placeReferences: validReferences,
    })
    expect(withoutManifest.diagnostics.some((d) => d.category === 'condition_field')).toBe(true)
  })

  it('reports unknown fields with disclaimer and accepts injected extraConditionFields', () => {
    const condition = 'traveler.imprisonment == true'
    const result = validateCandidateMap({
      modName: 'demo',
      rawTomlMap: baseRawMap(condition),
      defaultEdgeTimeCost: 10,
      placeReferences: validReferences,
    })
    const fieldDiags = result.diagnostics.filter((d) => d.category === 'condition_field')
    expect(fieldDiags.length).toBeGreaterThan(0)
    for (const diag of fieldDiags) {
      expect(diag.message).toContain(DISCLAIMER)
      expect(diag.suggestion).toContain('注入')
      expect(diag.suggestion).toContain('完整引擎')
      expect(diag.file).not.toMatch(/^\//)
      expect(diag.suggestion.trim().length).toBeGreaterThan(0)
    }

    const fixed = validateCandidateMap({
      modName: 'demo',
      rawTomlMap: baseRawMap(condition),
      defaultEdgeTimeCost: 10,
      placeReferences: validReferences,
      options: {
        extraConditionFields: {
          'character.{id}.imprisonment': { type: 'boolean', description: '监禁' },
        },
      },
    })
    expect(fixed.diagnostics.filter((d) => d.category === 'condition_field' || d.category === 'condition_premise')).toEqual([])
    expect(fixed.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  })

  it('reports unknown premises with disclaimer and accepts injected extraPremiseIds', () => {
    const condition = 'premise(MISSING)'
    const result = validateCandidateMap({
      modName: 'demo',
      rawTomlMap: baseRawMap(condition),
      defaultEdgeTimeCost: 10,
      placeReferences: validReferences,
    })
    const premiseDiags = result.diagnostics.filter((d) => d.category === 'condition_premise')
    expect(premiseDiags.length).toBeGreaterThan(0)
    for (const diag of premiseDiags) {
      expect(diag.message).toContain(DISCLAIMER)
      expect(diag.suggestion).toContain('注入')
      expect(diag.suggestion).toContain('完整引擎')
    }
    const fixed = validateCandidateMap({
      modName: 'demo',
      rawTomlMap: baseRawMap(condition),
      defaultEdgeTimeCost: 10,
      placeReferences: validReferences,
      options: { extraPremiseIds: ['MISSING'] },
    })
    expect(fixed.diagnostics.filter((d) => d.category === 'condition_premise')).toEqual([])
    expect(fixed.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  })

  it('does not leak extra condition fields or premise ids across calls', () => {
    const options = {
      extraConditionFields: { 'character.{id}.imprisonment': { type: 'boolean', description: '监禁' } },
      extraPremiseIds: ['MISSING'],
    }
    const condition = 'traveler.imprisonment == true && premise(MISSING)'
    const first = validateCandidateMap({
      modName: 'demo',
      rawTomlMap: baseRawMap(condition),
      defaultEdgeTimeCost: 10,
      placeReferences: validReferences,
      options,
    })
    expect(first.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const second = validateCandidateMap({
      modName: 'demo',
      rawTomlMap: baseRawMap(condition),
      defaultEdgeTimeCost: 10,
      placeReferences: validReferences,
    })
    expect(second.diagnostics.some((d) => d.category === 'condition_field')).toBe(true)
    expect(second.diagnostics.some((d) => d.category === 'condition_premise')).toBe(true)
  })
})

describe('normalizeCompileDiagnostic', () => {
  it('normalizes repo paths, categories, entries and suggestions', () => {
    expect(normalizeCompileDiagnostic(
      '/mods/demo/maps/places/a.toml',
      'places[2].parent',
      'parent 引用了不存在的地点或区域',
      '',
      'error',
    )).toMatchObject({
      severity: 'error',
      category: 'compile',
      file: 'mods/demo/maps/places/a.toml',
      path: 'places[2].parent',
      entry: { kind: 'place', index: 2 },
    })
    expect(normalizeCompileDiagnostic(
      '/mods/demo/maps/regions/r.toml',
      'regions[1].default_entry',
      'bad default',
      '修正 default_entry',
      'error',
    )).toMatchObject({ category: 'compile', entry: { kind: 'region', index: 1 } })
    expect(normalizeCompileDiagnostic(
      '/mods/demo/maps/edges/e.toml',
      'edges[3].from',
      'bad from',
      '修正 from',
      'error',
    )).toMatchObject({ category: 'compile', entry: { kind: 'edge_declaration', index: 3 } })
    expect(normalizeCompileDiagnostic(
      '/mods/demo/maps/layout/main.toml',
      'layout.nodes[1].place',
      'bad place',
      '修正 place',
      'error',
    )).toMatchObject({ category: 'layout', entry: { kind: 'layout_node', index: 1 } })
    expect(normalizeCompileDiagnostic(
      '/mods/demo/maps/layout/main.toml',
      'layout.links[0].edge',
      'bad edge',
      '修正 edge',
      'error',
    )).toMatchObject({ category: 'layout', entry: { kind: 'layout_link', index: 0 } })
    expect(normalizeCompileDiagnostic(
      '/mods/demo/maps/layout/main.toml',
      'layout.zoom_levels',
      'bad zoom',
      '修正 zoom',
      'error',
    )).toMatchObject({ category: 'layout' })
    const isolated = normalizeCompileDiagnostic(
      '/mods/demo/maps/places/a.toml',
      'places[0]',
      "地点 'a' 没有任何入边或出边",
      '',
      'warning',
    )
    expect(isolated.category).toBe('isolated')
    expect(isolated.severity).toBe('warning')
    expect(isolated.suggestion.trim().length).toBeGreaterThan(0)
    expect(normalizeCompileDiagnostic(
      '/mods/demo/maps/places/a.toml',
      'places[0].name',
      'bad name',
      '',
      'error',
    ).suggestion.trim().length).toBeGreaterThan(0)
  })
})
