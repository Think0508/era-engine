// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  apiError, isSafeMapLogicalPath, isValidNewMapFilePath, parseStrictJson, toJsonValue,
  toModLogicalPath, toRepoPath, validateOperationShape, type DiagnosticDto, type Operation,
} from './contracts'

describe('path contracts', () => {
  it('accepts logical map paths and rejects traversal/ADS/reserved/uppercase extension', () => {
    expect(isSafeMapLogicalPath('maps/places/luoyang.toml')).toBe(true)
    for (const bad of [
      '/maps/places/a.toml', 'maps/places/../a.toml', 'maps\\places\\a.toml',
      'maps/places/a.toml:stream', 'maps/places/CON.toml', 'maps/places/a.TOML',
      'maps/places/a.toml.', 'other/places/a.toml',
    ]) expect(isSafeMapLogicalPath(bad)).toBe(false)
    expect(isValidNewMapFilePath('maps/places/new_town.toml', 'places')).toBe(true)
    expect(isValidNewMapFilePath('maps/places/洛阳.toml', 'places')).toBe(false)
    expect(toRepoPath('武侠', 'maps/places/a.toml')).toBe('mods/武侠/maps/places/a.toml')
    expect(toModLogicalPath('武侠', 'mods/武侠/maps/places/a.toml')).toBe('maps/places/a.toml')
    expect(toModLogicalPath('武侠', 'mods/other/maps/places/a.toml')).toBeNull()
  })
})

describe('validateOperationShape', () => {
  it('normalizes complete replacement upserts', () => {
    const result = validateOperationShape([
      { op: 'upsert_place', targetFile: 'maps/places/a.toml', place: { id: 'a', name: '甲', type: 'room' } },
      { op: 'upsert_edge_declaration', targetFile: 'maps/edges/a.toml', edge: { id: 'e', from: 'a', to: 'b' } },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.operations[0]).toEqual({
        op: 'upsert_place', targetFile: 'maps/places/a.toml',
        place: { id: 'a', name: '甲', type: 'room', tags: [], parent: null, access_condition: null },
      })
      expect(result.operations[1]).toMatchObject({
        op: 'upsert_edge_declaration',
        edge: { id: 'e', from: 'a', to: 'b', time_cost: null, bidirectional: false, condition: null, blocked_message: null },
      })
    }
  })

  it('preserves layout omission semantics and rejects unknown/non-finite fields', () => {
    const patch = validateOperationShape([{ op: 'update_layout', targetFile: 'maps/layout/a.toml', layout: { background: null } }])
    expect(patch.ok && patch.operations[0]).toEqual({ op: 'update_layout', targetFile: 'maps/layout/a.toml', layout: { background: null } })
    const bad = validateOperationShape([
      { op: 'upsert_place', targetFile: 'maps/places/a.toml', place: { id: 'a', name: '甲', type: 'room', extra: 1 } },
      { op: 'update_layout', targetFile: 'maps/layout/a.toml', layout: { nodes: [{ place: 'a', x: Number.NaN }] } },
    ])
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.issues.map((i) => i.path)).toEqual(expect.arrayContaining(['place.extra', 'layout.nodes[0].x']))
  })

  it('rejects AI forbidden controls and delete_node', () => {
    const deleteResult = validateOperationShape([
      { op: 'delete_node', nodeId: 'a', childDisposition: { kind: 'cascade' }, allowEdgeCascade: true },
    ], { aiMode: true })
    expect(deleteResult.ok).toBe(false)
    const permissionResult = validateOperationShape([
      { op: 'upsert_place', targetFile: 'maps/places/a.toml', place: { id: 'a', name: '甲', type: 'room' }, confirmImpact: true },
    ], { aiMode: true })
    expect(permissionResult.ok).toBe(false)
    if (!permissionResult.ok) expect(permissionResult.issues[0].reason).toContain('AI')
  })

  it('accepts full region/edge/delete/move/layout operations and rejects malformed ones', () => {
    const valid = validateOperationShape([
      {
        op: 'upsert_region', targetFile: 'maps/regions/a.toml',
        region: { id: 'r', name: '区域', default_entry: 'p' },
      },
      {
        op: 'upsert_edge_declaration', targetFile: 'maps/edges/a.toml',
        edge: { id: 'e', from: 'a', to: 'b', time_cost: 0, bidirectional: true },
      },
      {
        op: 'delete_node', nodeId: 'a',
        childDisposition: { kind: 'reparent', parentId: null }, allowEdgeCascade: false,
      },
      { op: 'delete_edge_declaration', sourceFile: 'maps/edges/a.toml', baseId: 'e' },
      {
        op: 'move_item', kind: 'place', declarationId: 'a',
        sourceFile: 'maps/places/a.toml', targetFile: 'maps/places/b.toml',
      },
      {
        op: 'update_layout', targetFile: 'maps/layout/a.toml',
        layout: {
          zoom_levels: 3,
          nodes: [{ place: 'a', x: 1, y: 2, w: 3, h: 4, zoom: [1, 2] }],
          links: [{ edge: 'e:forward', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], zoom: null }],
          removeNodePlaces: ['b'],
          removeLinkEdges: ['e:reverse'],
        },
      },
    ])
    expect(valid.ok).toBe(true)
    if (valid.ok) {
      const edge = valid.operations[1]
      expect(edge.op === 'upsert_edge_declaration' && edge.edge.time_cost).toBe(0)
      const layout = valid.operations[5]
      expect(layout.op === 'update_layout' && layout.layout.nodes?.[0].zoom).toEqual([1, 2])
      expect(layout.op === 'update_layout' && layout.layout.links?.[0].zoom).toBeNull()
    }
    const invalid = validateOperationShape([
      { op: 'delete_node', nodeId: 'a', childDisposition: { kind: 'cascade', extra: true }, allowEdgeCascade: false },
      {
        op: 'update_layout', targetFile: 'maps/layout/a.toml',
        layout: {
          zoom_levels: 0,
          nodes: [{ place: 'a', zoom: [2, 1] }],
          links: [{ edge: 'e', points: [{ x: 0, y: 0 }] }],
          removeNodePlaces: ['x', 'x'],
        },
      },
      { op: 'move_item', kind: 'layout', declarationId: 'a', sourceFile: 'maps/places/a.toml', targetFile: 'maps/places/b.toml' },
    ])
    expect(invalid.ok).toBe(false)
    if (!invalid.ok) {
      expect(invalid.issues.map((i) => i.path)).toEqual(expect.arrayContaining([
        'childDisposition.extra', 'layout.zoom_levels', 'layout.nodes[0].zoom',
        'layout.links[0].points', 'layout.removeNodePlaces[1]', 'kind',
      ]))
    }
  })
})

describe('toJsonValue boundary conversion', () => {
  it('converts DiagnosticDto[] and AiParseErrorDetails-shaped interfaces for apiError details', () => {
    interface AiParseErrorDetails {
      line: number; column: number; offset: number
      operationIndex?: number; path?: string
    }
    const diagnostics: DiagnosticDto[] = [{
      severity: 'error', category: 'compile', file: 'mods/demo/maps/places/a.toml',
      path: 'places[0].parent', message: '父级不存在', suggestion: '修正 parent',
    }]
    const parseDetails: AiParseErrorDetails = { line: 2, column: 3, offset: 9, operationIndex: 0, path: 'place.id' }
    const errorFromDiagnostics = apiError('validation_failed', '候选校验失败', toJsonValue({ diagnostics }))
    const errorFromParse = apiError('invalid_ai_format', '格式错误', toJsonValue(parseDetails))
    expect(errorFromDiagnostics.details).toEqual({ diagnostics })
    expect(errorFromParse.details).toEqual(parseDetails)
    expect(() => toJsonValue({ bad: Number.POSITIVE_INFINITY })).toThrow(TypeError)
    expect(() => toJsonValue({ fn: () => 1 })).toThrow(TypeError)
    expect(() => toJsonValue(new Date())).toThrow(TypeError)
    expect(() => toJsonValue({ bad: undefined })).toThrow(TypeError)
    expect(() => toJsonValue(1n)).toThrow(TypeError)
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(() => toJsonValue(cyclic)).toThrow(TypeError)
    const proto = JSON.parse('{"__proto__":{"polluted":true}}') as unknown
    const converted = toJsonValue(proto)
    expect(Object.getPrototypeOf(converted)).toBe(Object.prototype)
    expect(Object.prototype.hasOwnProperty.call(converted, '__proto__')).toBe(true)
  })
})

describe('parseStrictJson', () => {
  it('keeps source positions and rejects trailing commas/trailing content', () => {
    const bad = parseStrictJson('{"a":1,}')
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.position).toEqual({ line: 1, column: 8, offset: 7 })
    const trailing = parseStrictJson('{"a":1} x')
    expect(trailing.ok).toBe(false)
    if (!trailing.ok) expect(trailing.position.offset).toBe(8)
    const ok = parseStrictJson('{"a":[1,true,null,"x"]}')
    expect(ok.ok && ok.value).toEqual({ a: [1, true, null, 'x'] })
  })

  it('emits absolute AST offsets with baseOffset and sourceText', () => {
    const sourceText = 'let x = \n  {"a": [1, "b"]}\nend'
    const source = '{"a": [1, "b"]}'
    const start = sourceText.indexOf(source)
    const parsed = parseStrictJson(source, { baseOffset: start, sourceText })
    expect(parsed.ok).toBe(true)
    if (parsed.ok && parsed.node.type === 'object') {
      expect(parsed.node.start).toBe(start)
      expect(parsed.node.end).toBe(start + source.length)
      const entry = parsed.node.entries[0]
      expect(entry.key).toBe('a')
      expect(sourceText.slice(entry.keyStart, entry.keyEnd)).toBe('"a"')
      expect(entry.value.type).toBe('array')
      if (entry.value.type === 'array') {
        expect(sourceText.slice(entry.value.start, entry.value.end)).toBe('[1, "b"]')
        expect(entry.value.items.map((item) => sourceText.slice(item.start, item.end))).toEqual(['1', '"b"'])
      }
    }
    const bad = parseStrictJson('{ "a": 1, }', { baseOffset: start, sourceText })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.position).toEqual({ line: 2, column: 13, offset: start + 10 })
  })

  it('rejects invalid JSON syntax and preserves __proto__ keys safely', () => {
    for (const source of ['', '01', '1.', '[1,]', '"\n"', 'true false', '{"a" 1}', 'undefined']) {
      expect(parseStrictJson(source).ok, source).toBe(false)
    }
    const parsed = parseStrictJson('{"__proto__":{"polluted":true}}')
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(Object.prototype.hasOwnProperty.call(parsed.value, '__proto__')).toBe(true)
      expect((parsed.value as Record<string, unknown>).polluted).toBeUndefined()
    }
  })
})

describe('Operation DTO compatibility', () => {
  it('accepts every operation discriminator from the shared union', () => {
    const sample: Operation = { op: 'delete_edge_declaration', sourceFile: 'maps/edges/a.toml', baseId: 'e' }
    expect(sample.op).toBe('delete_edge_declaration')
  })
})
