// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse as parseToml, stringify } from '@iarna/toml'
import {
  buildCandidateTomlMap,
  parseStrictMapFile,
  safeNumber,
  serializeLayoutDoc,
  serializeMapDoc,
} from './toml-serialize'
import type {
  EdgesDoc,
  FileRecord,
  LayoutDoc,
  PlacesDoc,
  RegionsDoc,
} from '../../tools/map-studio/shared/contracts'

function record(overrides: Partial<FileRecord> & Pick<FileRecord, 'path' | 'kind'>): FileRecord {
  return {
    originalText: '',
    originalHash: 'h',
    originalExists: true,
    doc: null,
    lockedReason: null,
    status: 'clean',
    ...overrides,
  }
}

describe('safeNumber', () => {
  it.each([1e-7, 1.5e-7, 0.000001, 123456789.123456, -0.25, 0, 42, 0.1, 1 / 3])(
    'round-trips %s through root v2 parse',
    (value) => {
      const text = safeNumber(value)
      expect(text).not.toMatch(/[eE]/)
      const parsed = parseToml(`x = ${text}`) as { x: number }
      expect(parsed.x).toBe(value)
    },
  )

  it('renders negative zero as canonical 0', () => {
    expect(safeNumber(-0)).toBe('0')
    expect((parseToml('x = 0') as { x: number }).x).toBe(0)
  })

  it('rejects non-finite values', () => {
    expect(() => safeNumber(Number.NaN)).toThrow(RangeError)
    expect(() => safeNumber(Number.POSITIVE_INFINITY)).toThrow(RangeError)
    expect(() => safeNumber(Number.NEGATIVE_INFINITY)).toThrow(RangeError)
  })
})

describe('layout renderer', () => {
  it('emits inline points and reparses with root @iarna/toml v2', () => {
    const doc: LayoutDoc = {
      kind: 'layout',
      layout: {
        background: 'assets/town.png',
        zoom_levels: 3,
        nodes: [{ place: 'square', x: 0.1, y: 0.2, w: 0.3, h: 0.1, zoom: [1, 3] }],
        links: [{ edge: 'e:forward', points: [{ x: 1e-7, y: 0.2 }, { x: 1.5e-7, y: 0.4 }] }],
      },
    }
    const text = serializeLayoutDoc(doc)
    expect(text).toContain('points = [ { x = 0.0000001, y = 0.2 }, { x = 0.00000015, y = 0.4 } ]')
    expect(text).not.toContain('[[layout.links.points]]')
    const parsed = parseToml(text) as { layout: { links: { points: { x: number; y: number }[] }[] } }
    expect(parsed.layout.links[0].points[0].x).toBe(1e-7)
    expect(parseStrictMapFile('layout', text).ok).toBe(true)
  })

  it('matches root v2 stringify.value output for safe ordinary points', () => {
    const points = [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }]
    const doc: LayoutDoc = {
      kind: 'layout',
      layout: { background: null, zoom_levels: 1, nodes: [], links: [{ edge: 'e', points }] },
    }
    const expected = `points = ${stringify.value(points) as unknown as string}`
    expect(serializeLayoutDoc(doc)).toContain(expected)
  })

  it('omits background when null and rejects invalid zoom or points', () => {
    const minimal: LayoutDoc = {
      kind: 'layout',
      layout: { background: null, zoom_levels: 1, nodes: [], links: [] },
    }
    const text = serializeLayoutDoc(minimal)
    expect(text).toBe('[layout]\nzoom_levels = 1\n')
    expect(() => serializeLayoutDoc({
      kind: 'layout',
      layout: { background: null, zoom_levels: 0, nodes: [], links: [] },
    })).toThrow(RangeError)
    expect(() => serializeLayoutDoc({
      kind: 'layout',
      layout: {
        background: null,
        zoom_levels: 2,
        nodes: [],
        links: [{ edge: 'e', points: [{ x: 0.1, y: 0.2 }] }],
      },
    })).toThrow(RangeError)
  })
})

describe('strict document parsing and canonical map serialization', () => {
  it('locks unknown fields and mixed/date values without touching original text', () => {
    const locked = parseStrictMapFile('places', '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\nextra = 1\n')
    expect(locked.ok).toBe(false)
    if (!locked.ok) expect(locked.lockedReason).toContain('未知字段')
    const date = parseStrictMapFile('places', '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\nwhen = 1979-05-27T07:32:00Z\n')
    expect(date.ok).toBe(false)
    const mixed = parseStrictMapFile('places', '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\ntags = [1, "a"]\n')
    expect(mixed.ok).toBe(false)
  })

  it('locks malformed, empty and structurally invalid documents', () => {
    expect(parseStrictMapFile('places', '[[places]\nid = "a"').ok).toBe(false)
    expect(parseStrictMapFile('places', 'places = []\n').ok).toBe(false)
    expect(parseStrictMapFile('places', 'title = "x"\n').ok).toBe(false)
    expect(parseStrictMapFile('places', 'places = "nope"\n').ok).toBe(false)
    expect(parseStrictMapFile('regions', '[[regions]]\nid = "r"\nname = "R"\n').ok).toBe(false)
    expect(parseStrictMapFile('edges', '[[edges]]\nid = "e"\nfrom = "a"\nto = "b"\ntime_cost = 1.5\n').ok).toBe(false)
    expect(parseStrictMapFile('edges', '[[edges]]\nid = "e"\nfrom = "a"\nto = "b"\ntime_cost = -1\n').ok).toBe(false)
    expect(parseStrictMapFile('edges', '[[edges]]\nid = "e"\nfrom = "a"\nto = "b"\nbidirectional = "yes"\n').ok).toBe(false)
    expect(parseStrictMapFile('places', '[[places]]\nid = "  "\nname = "甲"\ntype = "room"\n').ok).toBe(false)
    expect(parseStrictMapFile('layout', '[layout]\nzoom_levels = 1\n').ok).toBe(true)
    expect(parseStrictMapFile('layout', '[[layout.links]]\nedge = "e"\n').ok).toBe(false)
  })

  it('treats a missing root array as an empty document but keeps explicit [] and missing [layout] locked', () => {
    expect(parseStrictMapFile('places', '')).toEqual({ ok: true, doc: { kind: 'places', entries: [] } })
    expect(parseStrictMapFile('regions', '# comment-only file\n')).toEqual({
      ok: true,
      doc: { kind: 'regions', entries: [] },
    })
    expect(parseStrictMapFile('edges', '# comment-only file\r\n')).toEqual({
      ok: true,
      doc: { kind: 'edges', entries: [] },
    })
    expect(parseStrictMapFile('places', 'places = []\n').ok).toBe(false)
    expect(parseStrictMapFile('regions', 'regions = []\n').ok).toBe(false)
    expect(parseStrictMapFile('edges', 'edges = []\n').ok).toBe(false)
    expect(parseStrictMapFile('layout', '').ok).toBe(false)
    expect(parseStrictMapFile('layout', '# comment-only file\n').ok).toBe(false)
    expect(parseStrictMapFile('places', 'unknown_key = 1\n').ok).toBe(false)
  })

  it('locks non-integer zoom values on both nodes and links', () => {
    expect(parseStrictMapFile('layout', [
      '[layout]',
      'zoom_levels = 3',
      '[[layout.nodes]]',
      'place = "a"',
      'x = 0',
      'y = 0',
      'w = 1',
      'h = 1',
      'zoom = [1.5, 2.5]',
    ].join('\n')).ok).toBe(false)
    expect(parseStrictMapFile('layout', [
      '[layout]',
      'zoom_levels = 3',
      '[[layout.links]]',
      'edge = "e"',
      'points = [ { x = 0.1, y = 0.2 }, { x = 0.3, y = 0.4 } ]',
      'zoom = [1.5, 2.5]',
    ].join('\n')).ok).toBe(false)
  })

  it('defensively rejects non-integer zoom when serializing layout documents', () => {
    expect(() => serializeLayoutDoc({
      kind: 'layout',
      layout: {
        background: null,
        zoom_levels: 3,
        nodes: [{ place: 'a', x: 0, y: 0, w: 1, h: 1, zoom: [1.5, 2.5] }],
        links: [],
      },
    })).toThrow(RangeError)
    expect(() => serializeLayoutDoc({
      kind: 'layout',
      layout: {
        background: null,
        zoom_levels: 3,
        nodes: [],
        links: [{ edge: 'e', points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }], zoom: [1.5, 2.5] }],
      },
    })).toThrow(RangeError)
    expect(() => serializeMapDoc({
      kind: 'layout',
      layout: {
        background: null,
        zoom_levels: 3,
        nodes: [{ place: 'a', x: 0, y: 0, w: 1, h: 1, zoom: [1, 2.5] }],
        links: [],
      },
    })).toThrow(RangeError)
  })

  it('parses layout documents and locks invalid points and zoom ranges', () => {
    const good = parseStrictMapFile('layout', [
      '[layout]',
      'background = "bg.png"',
      'zoom_levels = 3',
      '',
      '[[layout.nodes]]',
      'place = "a"',
      'x = 0.1',
      'y = 0.2',
      'w = 0.3',
      'h = 0.4',
      'zoom = [1, 3]',
      '',
      '[[layout.links]]',
      'edge = "e"',
      'points = [ { x = 0.1, y = 0.2 }, { x = 0.3, y = 0.4 } ]',
    ].join('\n'))
    expect(good.ok).toBe(true)
    if (good.ok && good.doc.kind === 'layout') {
      expect(good.doc.layout.background).toBe('bg.png')
      expect(good.doc.layout.nodes[0].zoom).toEqual([1, 3])
      expect(good.doc.layout.links[0].points).toHaveLength(2)
    }
    expect(parseStrictMapFile('layout', '[layout]\nzoom_levels = 1\n[[layout.links]]\nedge = "e"\npoints = [ { x = 0.1, y = 0.2 } ]\n').ok).toBe(false)
    expect(parseStrictMapFile('layout', '[layout]\nzoom_levels = 2\n[[layout.links]]\nedge = "e"\npoints = [ 1, 2 ]\n').ok).toBe(false)
    expect(parseStrictMapFile('layout', '[layout]\nzoom_levels = 2\n[[layout.nodes]]\nplace = "a"\nx = 0\ny = 0\nw = 1\nh = 1\nzoom = [2, 3]\n').ok).toBe(false)
    expect(parseStrictMapFile('layout', '[layout]\nzoom_levels = 2\n[[layout.links]]\nedge = "e"\n\n[[layout.links.points]]\nx = 0.1\ny = 0.2\n\n[[layout.links.points]]\nx = 0.3\ny = 0.4\n').ok).toBe(false)
  })

  it('canonicalizes field order, omits empty tags, preserves entry/tag order and 0 time_cost', () => {
    const doc: PlacesDoc = {
      kind: 'places',
      entries: [
        { id: 'b', name: '乙', type: 'room', tags: [], parent: null, access_condition: null },
        { id: 'a', name: '甲', type: 'town', tags: ['z', 'a'], parent: 'r', access_condition: 'player.x == 1' },
      ],
    }
    const text = serializeMapDoc(doc)
    expect(text.indexOf('id = "b"')).toBeLessThan(text.indexOf('id = "a"'))
    expect(text).not.toContain('tags = []')
    expect(text).toContain('tags = [ "z", "a" ]')
    expect(text.indexOf('parent')).toBeGreaterThan(text.indexOf('name'))
    expect(() => serializeMapDoc({ kind: 'places', entries: [] })).toThrow(/empty places array/i)
    expect(parseStrictMapFile('places', text).ok).toBe(true)
  })

  it('canonicalizes regions and edges with omission rules', () => {
    const regions: RegionsDoc = {
      kind: 'regions',
      entries: [
        { id: 'r', name: '区域', type: null, tags: [], parent: null, default_entry: 'a' },
        { id: 'r2', name: '区域2', type: 'area', tags: ['x'], parent: 'r', default_entry: 'b' },
      ],
    }
    const regionText = serializeMapDoc(regions)
    expect(regionText).not.toContain('id = "r"\nname = "区域"\ntype')
    expect(regionText).toContain('id = "r2"\nname = "区域2"\ntype = "area"')
    expect(regionText.indexOf('default_entry')).toBeGreaterThan(regionText.indexOf('name'))
    expect(parseStrictMapFile('regions', regionText).ok).toBe(true)

    const edges: EdgesDoc = {
      kind: 'edges',
      entries: [
        {
          id: 'e0',
          from: 'a',
          to: 'b',
          time_cost: 0,
          bidirectional: true,
          condition: 'traveler.id == "x\\y"',
          blocked_message: '不能通过\n请绕行',
        },
        {
          id: 'e1',
          from: 'a',
          to: 'b',
          time_cost: null,
          bidirectional: false,
          condition: null,
          blocked_message: null,
        },
      ],
    }
    const edgeText = serializeMapDoc(edges)
    expect(edgeText).not.toContain('time_cost = 10')
    expect(edgeText).toContain('time_cost = 0')
    expect(edgeText.indexOf('time_cost')).toBeLessThan(edgeText.indexOf('bidirectional'))
    expect(edgeText).toContain('bidirectional = true')
    expect(edgeText).toContain('condition = ')
    const parsed = parseStrictMapFile('edges', edgeText)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.doc).toEqual(edges)
  })

  it('round-trips quoted, backslash, Unicode and multiline condition strings', () => {
    const doc: EdgesDoc = {
      kind: 'edges',
      entries: [{
        id: 'e',
        from: 'a',
        to: 'b',
        time_cost: null,
        bidirectional: false,
        condition: 'player.name == "甲\\\\乙" && player.desc == "行1\\n行2"',
        blocked_message: '"提示"\\路径',
      }],
    }
    const text = serializeMapDoc(doc)
    const parsed = parseStrictMapFile('edges', text)
    expect(parsed).toEqual({ ok: true, doc })
  })
})

describe('buildCandidateTomlMap', () => {
  it('rebuilds map TOMLs while preserving clean, locked and legacy entries', () => {
    const cleanText = '# keep comment\r\n[[places]]\r\nid = "clean"\r\nname = "净"\r\ntype = "room"\r\n'
    const lockedText = '[[places]]\nid = "locked"\nname = "锁"\ntype = "room"\nextra = 1\n'
    const placesDoc: PlacesDoc = {
      kind: 'places',
      entries: [{ id: 'fresh', name: '新', type: 'town', tags: ['a'], parent: 'clean', access_condition: null }],
    }
    const layoutDoc: LayoutDoc = {
      kind: 'layout',
      layout: {
        background: null,
        zoom_levels: 2,
        nodes: [{ place: 'fresh', x: 0.1, y: 0.2, w: 0.3, h: 0.4 }],
        links: [{ edge: 'e', points: [{ x: 1e-7, y: 0.2 }, { x: 0.3, y: 0.4 }] }],
      },
    }
    const files: FileRecord[] = [
      record({ path: 'maps/places/clean.toml', kind: 'places', originalText: cleanText, status: 'clean' }),
      record({
        path: 'maps/places/locked.toml',
        kind: 'places',
        originalText: lockedText,
        status: 'locked',
        lockedReason: '未知字段 extra',
      }),
      record({ path: 'maps/places/deleted.toml', kind: 'places', originalExists: true, status: 'deleted' }),
      record({ path: 'maps/places/fresh.toml', kind: 'places', originalExists: false, doc: placesDoc, status: 'added' }),
      record({ path: 'maps/layout/main.toml', kind: 'layout', doc: layoutDoc, status: 'modified' }),
    ]
    const result = buildCandidateTomlMap({
      modName: 'demo',
      files,
      baseRawTomlMap: {
        '/mods/demo/maps/places/old.toml': '[[places]]\nid = "old"\nname = "旧"\ntype = "room"\n',
        '/mods/demo/maps/places/deleted.toml': '[[places]]\nid = "deleted"\nname = "删"\ntype = "room"\n',
        '/mods/demo/maps/layout/legacy.json': '{ "legacy": true }',
        '/mods/demo/definitions/move.toml': '[move]\nedge_default_time_cost = 10\n',
      },
    })
    expect(result.ok).toBe(true)
    expect(result.diagnostics).toEqual([])
    expect(result.rawTomlMap['/mods/demo/maps/places/old.toml']).toBeUndefined()
    expect(result.rawTomlMap['/mods/demo/maps/places/clean.toml']).toBe(cleanText)
    expect(result.textByLogicalPath['maps/places/clean.toml']).toBe(cleanText)
    expect(result.rawTomlMap['/mods/demo/maps/places/locked.toml']).toBe(lockedText)
    expect(result.textByLogicalPath['maps/places/locked.toml']).toBe(lockedText)
    expect(result.rawTomlMap['/mods/demo/maps/places/deleted.toml']).toBeUndefined()
    expect(result.textByLogicalPath['maps/places/deleted.toml']).toBeUndefined()
    expect(result.rawTomlMap['/mods/demo/maps/layout/legacy.json']).toBe('{ "legacy": true }')
    expect(result.rawTomlMap['/mods/demo/definitions/move.toml']).toContain('edge_default_time_cost = 10')
    expect(result.textByLogicalPath['maps/places/fresh.toml']).toContain('id = "fresh"')
    expect(parseToml(result.rawTomlMap['/mods/demo/maps/places/fresh.toml'])).toEqual({
      places: [{ id: 'fresh', name: '新', type: 'town', tags: ['a'], parent: 'clean' }],
    })
    const layoutText = result.rawTomlMap['/mods/demo/maps/layout/main.toml']
    expect(layoutText).toContain('points = [ { x = 0.0000001, y = 0.2 }, { x = 0.3, y = 0.4 } ]')
    expect(layoutText).not.toContain('[[layout.links.points]]')
    expect(parseStrictMapFile('layout', layoutText)).toEqual({ ok: true, doc: layoutDoc })
  })

  it('reports an error diagnostic and refuses to serialize an empty added document', () => {
    const emptyDoc: PlacesDoc = { kind: 'places', entries: [] }
    const result = buildCandidateTomlMap({
      modName: 'demo',
      files: [
        record({ path: 'maps/places/empty.toml', kind: 'places', originalExists: false, doc: emptyDoc, status: 'added' }),
      ],
      baseRawTomlMap: {},
    })
    expect(result.ok).toBe(false)
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0]).toMatchObject({
      severity: 'error',
      category: 'compile',
      file: 'mods/demo/maps/places/empty.toml',
      path: '<root>',
      suggestion: '检查操作字段与 TOML 序列化约束',
    })
    expect(result.diagnostics[0].message).toMatch(/empty places array/i)
    expect(result.rawTomlMap['/mods/demo/maps/places/empty.toml']).toBeUndefined()
    expect(result.textByLogicalPath['maps/places/empty.toml']).toBeUndefined()
  })

  it('preserves an empty no-root-array edges file verbatim and serializes after adding an entry', () => {
    const original = '# comment-only legacy edge file\r\n'
    const preserved = buildCandidateTomlMap({
      modName: 'demo',
      files: [record({
        path: 'maps/edges/legacy.toml',
        kind: 'edges',
        originalText: original,
        doc: { kind: 'edges', entries: [] },
        status: 'clean',
      })],
      baseRawTomlMap: { '/mods/demo/maps/edges/legacy.toml': original },
    })
    expect(preserved.ok).toBe(true)
    expect(preserved.rawTomlMap['/mods/demo/maps/edges/legacy.toml']).toBe(original)
    expect(preserved.textByLogicalPath['maps/edges/legacy.toml']).toBe(original)
    expect(parseStrictMapFile('edges', preserved.rawTomlMap['/mods/demo/maps/edges/legacy.toml'])).toEqual({
      ok: true,
      doc: { kind: 'edges', entries: [] },
    })

    const added: EdgesDoc = {
      kind: 'edges',
      entries: [{
        id: 'e',
        from: 'a',
        to: 'b',
        time_cost: 0,
        bidirectional: false,
        condition: null,
        blocked_message: null,
      }],
    }
    const modified = buildCandidateTomlMap({
      modName: 'demo',
      files: [record({
        path: 'maps/edges/legacy.toml',
        kind: 'edges',
        originalText: original,
        doc: added,
        status: 'modified',
      })],
      baseRawTomlMap: { '/mods/demo/maps/edges/legacy.toml': original },
    })
    expect(modified.ok).toBe(true)
    const text = modified.rawTomlMap['/mods/demo/maps/edges/legacy.toml']
    expect(text).toContain('[[edges]]')
    expect(text).toContain('id = "e"')
    expect(parseToml(text)).toEqual({
      edges: [{
        id: 'e',
        from: 'a',
        to: 'b',
        time_cost: 0,
      }],
    })
    expect(parseStrictMapFile('edges', text)).toEqual({ ok: true, doc: added })
  })

  it('round-trips every real 武侠 map TOML canonically and idempotently', () => {
    const mapsRoot = path.join(process.cwd(), 'mods/武侠/maps')
    const kinds = ['places', 'regions', 'edges', 'layout'] as const
    for (const kind of kinds) {
      const categoryRoot = path.join(mapsRoot, kind)
      let entries: string[]
      try {
        entries = readdirSync(categoryRoot)
      } catch {
        continue
      }
      for (const name of entries) {
        if (!name.endsWith('.toml')) continue
        const text = readFileSync(path.join(categoryRoot, name), 'utf8')
        const parsed = parseStrictMapFile(kind, text)
        if (!parsed.ok) {
          // Layout without [layout] remains locked and preserved verbatim.
          expect(parsed.lockedReason.trim().length).toBeGreaterThan(0)
          continue
        }
        if (parsed.doc.kind !== 'layout' && parsed.doc.entries.length === 0) {
          expect(() => serializeMapDoc(parsed.doc)).toThrow(new RegExp(`empty ${parsed.doc.kind} array`, 'i'))
          continue
        }
        const serialized = serializeMapDoc(parsed.doc)
        const reparsed = parseStrictMapFile(kind, serialized)
        expect(reparsed).toEqual({ ok: true, doc: parsed.doc })
        if (reparsed.ok) expect(serializeMapDoc(reparsed.doc)).toBe(serialized)
      }
    }
  })

  it('reports shape mismatch between modified serialized output and input doc', () => {
    const doc: PlacesDoc = {
      kind: 'places',
      entries: [{ id: 'a', name: '甲', type: 'room', tags: [], parent: null, access_condition: null }],
    }
    const result = buildCandidateTomlMap({
      modName: 'demo',
      files: [record({ path: 'maps/places/a.toml', kind: 'places', doc, status: 'modified' })],
      baseRawTomlMap: {},
    })
    expect(result.ok).toBe(true)
    const bad: EdgesDoc = { kind: 'edges', entries: [] }
    const mismatch = buildCandidateTomlMap({
      modName: 'demo',
      files: [record({ path: 'maps/edges/e.toml', kind: 'edges', doc: bad, status: 'added' })],
      baseRawTomlMap: {},
    })
    expect(mismatch.ok).toBe(false)
    expect(mismatch.diagnostics[0].message).toMatch(/empty edges array/i)
  })
})
