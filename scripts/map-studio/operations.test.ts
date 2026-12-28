// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  applyOperations,
  findEdgeDeclaration,
  findNode,
  hasBlockingImpact,
  validateAndNormalizeOperations,
} from './operations'
import type {
  FileRecord,
  Operation,
  StudioDocumentModel,
} from '../../tools/map-studio/shared/contracts'

function rec(path: string, doc: FileRecord['doc'], lockedReason: string | null = null): FileRecord {
  return {
    path,
    kind: doc?.kind ?? 'places',
    originalText: '',
    originalHash: 'h',
    originalExists: true,
    doc,
    lockedReason,
    status: lockedReason ? 'locked' : 'clean',
  }
}

function demoModel(): StudioDocumentModel {
  return {
    modName: 'demo',
    files: [
      rec('maps/places/a.toml', {
        kind: 'places',
        entries: [
          { id: 'a', name: '甲', type: 'town', tags: [], parent: null, access_condition: null },
          { id: 'a_child', name: '甲子', type: 'room', tags: [], parent: 'a', access_condition: null },
        ],
      }),
      rec('maps/regions/r.toml', {
        kind: 'regions',
        entries: [
          { id: 'r', name: '区域', type: null, tags: [], parent: null, default_entry: 'a' },
        ],
      }),
      rec('maps/edges/e.toml', {
        kind: 'edges',
        entries: [
          {
            id: 'a_c',
            from: 'a',
            to: 'a_child',
            time_cost: 5,
            bidirectional: true,
            condition: null,
            blocked_message: null,
          },
        ],
      }),
      rec('maps/layout/l.toml', {
        kind: 'layout',
        layout: {
          background: null,
          zoom_levels: 2,
          nodes: [{ place: 'a', x: 0, y: 0, w: 1, h: 1 }],
          links: [
            {
              edge: 'a_c:forward',
              points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
              ],
            },
          ],
        },
      }),
    ],
    externalPlaceReferences: [
      {
        source: 'meta.starting_location',
        ownerId: null,
        file: 'mods/demo/meta.toml',
        path: 'meta.starting_location',
        placeId: 'a',
      },
    ],
  }
}

describe('applyOperations', () => {
  it('rejects targetFile mismatch on existing upsert and preserves id immutability', () => {
    const result = applyOperations(demoModel(), [
      {
        op: 'upsert_place',
        targetFile: 'maps/places/other.toml',
        place: { id: 'a', name: '改', type: 'town', tags: [], parent: null, access_condition: null },
      },
    ])
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues[0]).toMatchObject({ operationIndex: 0, path: 'targetFile' })
  })

  it('complete replacement clears optional fields and keeps 0 time_cost', () => {
    const result = applyOperations(demoModel(), [
      {
        op: 'upsert_place',
        targetFile: 'maps/places/a.toml',
        place: { id: 'a', name: '甲新', type: 'town', tags: [], parent: null, access_condition: null },
      },
      {
        op: 'upsert_edge_declaration',
        targetFile: 'maps/edges/e.toml',
        edge: {
          id: 'a_c',
          from: 'a',
          to: 'a_child',
          time_cost: 0,
          bidirectional: false,
          condition: null,
          blocked_message: null,
        },
      },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.model.files.find((f) => f.path === 'maps/places/a.toml')?.doc).toMatchObject({
        entries: [
          expect.objectContaining({ id: 'a', name: '甲新' }),
          expect.objectContaining({ id: 'a_child', name: '甲子' }),
        ],
      })
      expect(result.model.files.find((f) => f.path === 'maps/edges/e.toml')?.doc).toMatchObject({
        entries: [expect.objectContaining({ time_cost: 0, bidirectional: false })],
      })
    }
  })

  it('delete_node with allowEdgeCascade false leaves dangling edge cleanup blocking; no silent cascade', () => {
    const result = applyOperations(demoModel(), [
      {
        op: 'delete_node',
        nodeId: 'a_child',
        childDisposition: { kind: 'reparent', parentId: null },
        allowEdgeCascade: false,
      },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.requiresConfirmation).toBe(true)
      expect(result.impact.edges).toEqual([expect.objectContaining({ baseId: 'a_c', action: 'update' })])
      expect(result.impact.layoutReferences).toEqual([])
      expect(result.impact.suggestedCleanupOperations).toEqual([
        { op: 'delete_edge_declaration', sourceFile: 'maps/edges/e.toml', baseId: 'a_c' },
      ])
      expect(hasBlockingImpact(result.impact)).toBe(true)
      expect(result.model.files.find((f) => f.path === 'maps/layout/l.toml')?.doc).toMatchObject({
        layout: { links: [{ edge: 'a_c:forward' }] },
      })
    }
  })

  it('ordinary edge update keeps layout links valid and creates no layout reference or blocking impact', () => {
    const result = applyOperations(demoModel(), [
      {
        op: 'upsert_edge_declaration',
        targetFile: 'maps/edges/e.toml',
        edge: {
          id: 'a_c',
          from: 'a',
          to: 'a_child',
          time_cost: 9,
          bidirectional: true,
          condition: 'origin.id == "a"',
          blocked_message: null,
        },
      },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.edges).toEqual([expect.objectContaining({ baseId: 'a_c', action: 'update' })])
      expect(result.impact.layoutReferences).toEqual([])
      expect(result.impact.suggestedCleanupOperations).toEqual([])
      expect(hasBlockingImpact(result.impact)).toBe(false)
    }
  })

  it('changing bidirectional expansion makes old expanded IDs disappear and blocks layout links', () => {
    const result = applyOperations(demoModel(), [
      {
        op: 'upsert_edge_declaration',
        targetFile: 'maps/edges/e.toml',
        edge: {
          id: 'a_c',
          from: 'a',
          to: 'a_child',
          time_cost: 5,
          bidirectional: false,
          condition: null,
          blocked_message: null,
        },
      },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.layoutReferences).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            layoutFile: 'mods/demo/maps/layout/l.toml',
            kind: 'link',
            targetId: 'a_c:forward',
            resolution: 'blocking',
          }),
        ]),
      )
      expect(result.impact.suggestedCleanupOperations).toEqual(
        expect.arrayContaining([
          {
            op: 'update_layout',
            targetFile: 'maps/layout/l.toml',
            layout: { removeLinkEdges: ['a_c:forward'] },
          },
        ]),
      )
      expect(hasBlockingImpact(result.impact)).toBe(true)
    }
  })

  it('cascade-deleting a region includes descendant place IDs and never emits defaultEntry blocking for the deleted region', () => {
    const model = demoModel()
    model.files = [
      rec('maps/places/nested.toml', {
        kind: 'places',
        entries: [
          { id: 'p1', name: '一', type: 'room', tags: [], parent: 'reg', access_condition: null },
          { id: 'p2', name: '二', type: 'room', tags: [], parent: 'p1', access_condition: null },
        ],
      }),
      rec('maps/regions/reg.toml', {
        kind: 'regions',
        entries: [
          { id: 'reg', name: '区', type: null, tags: [], parent: null, default_entry: 'p1' },
        ],
      }),
      rec('maps/edges/p.toml', {
        kind: 'edges',
        entries: [
          {
            id: 'p1p2',
            from: 'p1',
            to: 'p2',
            time_cost: 1,
            bidirectional: true,
            condition: null,
            blocked_message: null,
          },
        ],
      }),
      rec('maps/layout/l.toml', {
        kind: 'layout',
        layout: {
          background: null,
          zoom_levels: 1,
          nodes: [{ place: 'p1', x: 0, y: 0, w: 1, h: 1 }],
          links: [
            {
              edge: 'p1p2:forward',
              points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
              ],
            },
          ],
        },
      }),
    ]
    model.externalPlaceReferences = [
      {
        source: 'character.home_locations',
        ownerId: 'c1',
        file: 'mods/demo/characters/c.toml',
        path: 'character.c1.behavior.home_locations.p2',
        placeId: 'p2',
      },
    ]
    const result = applyOperations(model, [
      {
        op: 'delete_node',
        nodeId: 'reg',
        childDisposition: { kind: 'cascade' },
        allowEdgeCascade: true,
      },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.nodes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'reg', action: 'delete' }),
          expect.objectContaining({ id: 'p1', action: 'cascade-delete' }),
          expect.objectContaining({ id: 'p2', action: 'cascade-delete' }),
        ]),
      )
      expect(result.impact.edges).toEqual([
        expect.objectContaining({ baseId: 'p1p2', action: 'cascade-delete' }),
      ])
      expect(result.impact.placeReferences).toEqual([
        expect.objectContaining({ placeId: 'p2', resolution: 'blocking' }),
      ])
      expect(result.impact.defaultEntries).toEqual([])
      expect(result.impact.layoutReferences).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'node', targetId: 'p1', resolution: 'blocking' }),
          expect.objectContaining({
            kind: 'link',
            targetId: 'p1p2:forward',
            resolution: 'blocking',
          }),
        ]),
      )
      expect(hasBlockingImpact(result.impact)).toBe(true)
    }
  })

  it('rejects case-insensitive new-file collisions', () => {
    const model = demoModel()
    model.files.push(rec('maps/places/foo.toml', { kind: 'places', entries: [] }))
    const result = applyOperations(model, [
      {
        op: 'upsert_place',
        targetFile: 'maps/places/Foo.toml',
        place: { id: 'new_one', name: '新', type: 'room', tags: [], parent: null, access_condition: null },
      },
    ])
    expect(result.ok).toBe(false)
    if (!result.ok)
      expect(result.issues[0]).toMatchObject({
        path: 'targetFile',
        reason: expect.stringContaining('仅大小写不同'),
      })
  })

  it('same batch can delete edges/layout refs while reporting surviving-region default entry blocking', () => {
    const result = applyOperations(demoModel(), [
      {
        op: 'delete_node',
        nodeId: 'a',
        childDisposition: { kind: 'cascade' },
        allowEdgeCascade: true,
      },
      {
        op: 'update_layout',
        targetFile: 'maps/layout/l.toml',
        layout: { removeNodePlaces: ['a'], removeLinkEdges: ['a_c:forward'] },
      },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.edges[0].action).toBe('cascade-delete')
      expect(result.impact.layoutReferences.every((r) => r.resolution === 'cleanup-in-batch')).toBe(
        true,
      )
      expect(result.impact.defaultEntries[0].resolution).toBe('blocking')
      expect(hasBlockingImpact(result.impact)).toBe(true)
    }
  })

  it('move only entry deletes source file and requires confirmation', () => {
    const model = demoModel()
    model.files[0] = rec('maps/places/single.toml', {
      kind: 'places',
      entries: [
        { id: 'only', name: '唯一', type: 'room', tags: [], parent: null, access_condition: null },
      ],
    })
    const result = applyOperations(model, [
      {
        op: 'move_item',
        kind: 'place',
        declarationId: 'only',
        sourceFile: 'maps/places/single.toml',
        targetFile: 'maps/places/new.toml',
      },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.requiresConfirmation).toBe(true)
      expect(result.changedFiles).toEqual(['maps/places/new.toml', 'maps/places/single.toml'])
      expect(result.model.files.find((f) => f.path === 'maps/places/single.toml')).toMatchObject({
        doc: null,
        status: 'deleted',
      })
    }
  })

  it('moving one of several entries preserves siblings and does not require confirmation', () => {
    const result = applyOperations(demoModel(), [
      {
        op: 'move_item',
        kind: 'place',
        declarationId: 'a_child',
        sourceFile: 'maps/places/a.toml',
        targetFile: 'maps/places/new.toml',
      },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.requiresConfirmation).toBe(false)
      expect(result.changedFiles).toEqual(['maps/places/a.toml', 'maps/places/new.toml'])
      const source = result.model.files.find((f) => f.path === 'maps/places/a.toml')
      expect(source).toMatchObject({
        status: 'modified',
        doc: { kind: 'places', entries: [{ id: 'a' }] },
      })
      expect(result.model.files.find((f) => f.path === 'maps/places/new.toml')).toMatchObject({
        status: 'added',
        doc: { kind: 'places', entries: [{ id: 'a_child', parent: 'a' }] },
      })
    }
  })
})

describe('applyOperations extensions', () => {
  it('empty operations returns a deep clone with empty impact', () => {
    const model = demoModel()
    const result = applyOperations(model, [])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.changedFiles).toEqual([])
      expect(result.impact).toEqual({
        nodes: [],
        edges: [],
        defaultEntries: [],
        placeReferences: [],
        layoutReferences: [],
        requiresConfirmation: false,
        suggestedCleanupOperations: [],
      })
      expect(result.model).toEqual(model)
      expect(result.model).not.toBe(model)
    }
  })

  it('validateAndNormalizeOperations rejects delete_node and forbidden fields in AI mode', () => {
    const ok = validateAndNormalizeOperations(
      [
        {
          op: 'upsert_place',
          targetFile: 'maps/places/a.toml',
          place: { id: 'a', name: '甲', type: 'town' },
        },
      ],
      { aiMode: true },
    )
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.operations[0]).toMatchObject({
        op: 'upsert_place',
        place: { id: 'a', name: '甲', type: 'town', tags: [], parent: null, access_condition: null },
      })
    }
    const result = validateAndNormalizeOperations(
      [
        {
          op: 'delete_node',
          nodeId: 'a',
          childDisposition: { kind: 'cascade' },
          allowEdgeCascade: false,
        },
      ],
      { aiMode: true },
    )
    expect(result.ok).toBe(false)
    if (!result.ok)
      expect(
        result.issues.some(
          (issue) =>
            issue.operationIndex === 0 &&
            (issue.path === 'op' || issue.reason.includes('AI 操作不允许字段')),
        ),
      ).toBe(true)

    const forbidden = validateAndNormalizeOperations(
      [
        {
          op: 'upsert_place',
          targetFile: 'maps/places/a.toml',
          confirmImpact: true,
          place: { id: 'a', name: '甲', type: 'town' },
        },
      ],
      { aiMode: true },
    )
    expect(forbidden.ok).toBe(false)
    if (!forbidden.ok)
      expect(forbidden.issues.some((i) => i.reason.includes('AI 操作不允许字段'))).toBe(true)
  })

  it('creates a new added file with empty hash and validates ASCII paths', () => {
    const result = applyOperations(demoModel(), [
      {
        op: 'upsert_place',
        targetFile: 'maps/places/new.toml',
        place: { id: 'n1', name: '新', type: 'room', tags: ['x'], parent: 'missing' },
      },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.changedFiles).toEqual(['maps/places/new.toml'])
      const added = result.model.files.find((f) => f.path === 'maps/places/new.toml')
      expect(added).toMatchObject({
        originalExists: false,
        originalText: '',
        originalHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        status: 'added',
      })
      expect(added?.doc).toMatchObject({
        kind: 'places',
        entries: [
          { id: 'n1', name: '新', type: 'room', tags: ['x'], parent: 'missing', access_condition: null },
        ],
      })
    }
    const ascii = applyOperations(demoModel(), [
      {
        op: 'upsert_place',
        targetFile: 'maps/places/中文.toml',
        place: { id: 'n2', name: '新', type: 'room' },
      },
    ])
    expect(ascii.ok).toBe(false)
    if (!ascii.ok) expect(ascii.issues[0]).toMatchObject({ path: 'targetFile' })
  })

  it('rejects self parent and parent cycles but allows temporary missing parents', () => {
    const self = applyOperations(demoModel(), [
      {
        op: 'upsert_place',
        targetFile: 'maps/places/a.toml',
        place: { id: 'a', name: '甲', type: 'town', parent: 'a' },
      },
    ])
    expect(self.ok).toBe(false)
    const cycle = applyOperations(demoModel(), [
      {
        op: 'upsert_place',
        targetFile: 'maps/places/a.toml',
        place: { id: 'a', name: '甲', type: 'town', parent: 'a_child' },
      },
    ])
    expect(cycle.ok).toBe(false)
  })

  it('enforces region default_entry membership and other-kind ID rejection', () => {
    const regionTarget = applyOperations(demoModel(), [
      {
        op: 'upsert_region',
        targetFile: 'maps/regions/r.toml',
        region: { id: 'r', name: '区域', default_entry: 'r' },
      },
    ])
    expect(regionTarget.ok).toBe(false)
    const wrong = applyOperations(demoModel(), [
      {
        op: 'upsert_place',
        targetFile: 'maps/places/other.toml',
        place: { id: 'x', name: '外', type: 'room', parent: null },
      },
      {
        op: 'upsert_region',
        targetFile: 'maps/regions/r.toml',
        region: { id: 'r', name: '区域', default_entry: 'x' },
      },
    ])
    expect(wrong.ok).toBe(false)
    if (!wrong.ok) expect(wrong.issues[0].reason).toContain('default_entry 不属于区域')
    const otherKind = applyOperations(demoModel(), [
      {
        op: 'upsert_region',
        targetFile: 'maps/regions/r.toml',
        region: { id: 'a', name: '区域', default_entry: 'a' },
      },
    ])
    expect(otherKind.ok).toBe(false)
  })

  it('reports repoint-in-batch when same batch fixes a default_entry', () => {
    const model = demoModel()
    model.files[0] = rec('maps/places/a.toml', {
      kind: 'places',
      entries: [
        { id: 'a', name: '甲', type: 'town', tags: [], parent: null, access_condition: null },
        { id: 'b', name: '乙', type: 'town', tags: [], parent: 'r', access_condition: null },
      ],
    })
    const repointed = applyOperations(model, [
      {
        op: 'delete_node',
        nodeId: 'a',
        childDisposition: { kind: 'reparent', parentId: null },
        allowEdgeCascade: true,
      },
      {
        op: 'upsert_region',
        targetFile: 'maps/regions/r.toml',
        region: { id: 'r', name: '区域', default_entry: 'b' },
      },
    ])
    expect(repointed.ok).toBe(true)
    if (repointed.ok) {
      expect(repointed.impact.defaultEntries).toEqual([
        { regionId: 'r', placeId: 'a', resolution: 'repoint-in-batch' },
      ])
    }
  })

  it('reparent moves direct children and rejects deleted/descendant parents', () => {
    const ok = applyOperations(demoModel(), [
      {
        op: 'delete_node',
        nodeId: 'a',
        childDisposition: { kind: 'reparent', parentId: null },
        allowEdgeCascade: true,
      },
    ])
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.impact.nodes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'a', action: 'delete' }),
          expect.objectContaining({ id: 'a_child', action: 'reparent' }),
        ]),
      )
      expect(ok.model.files[0].doc).toMatchObject({
        entries: [{ id: 'a_child', parent: null }],
      })
    }
    const bad = applyOperations(demoModel(), [
      {
        op: 'delete_node',
        nodeId: 'a',
        childDisposition: { kind: 'reparent', parentId: 'a_child' },
        allowEdgeCascade: false,
      },
    ])
    expect(bad.ok).toBe(false)
    const missing = applyOperations(demoModel(), [
      {
        op: 'delete_node',
        nodeId: 'a',
        childDisposition: { kind: 'reparent', parentId: 'ghost' },
        allowEdgeCascade: false,
      },
    ])
    expect(missing.ok).toBe(false)
  })

  it('rejects locked targets for upsert, move, delete edge and layout', () => {
    const model = demoModel()
    model.files[2] = rec(model.files[2].path, model.files[2].doc, '只读')
    const upsert = applyOperations(model, [
      {
        op: 'upsert_edge_declaration',
        targetFile: 'maps/edges/e.toml',
        edge: { id: 'a_c', from: 'a', to: 'a_child' },
      },
    ])
    expect(upsert.ok).toBe(false)
    if (!upsert.ok)
      expect(upsert.issues[0]).toMatchObject({
        path: 'targetFile',
        reason: '文件已锁定：只读',
      })
    const del = applyOperations(model, [
      { op: 'delete_edge_declaration', sourceFile: 'maps/edges/e.toml', baseId: 'a_c' },
    ])
    expect(del.ok).toBe(false)
    if (!del.ok)
      expect(del.issues[0]).toMatchObject({
        path: 'sourceFile',
        reason: '文件已锁定：只读',
      })
    const move = applyOperations(model, [
      {
        op: 'move_item',
        kind: 'edge_declaration',
        declarationId: 'a_c',
        sourceFile: 'maps/places/a.toml',
        targetFile: 'maps/edges/e.toml',
      },
    ])
    expect(move.ok).toBe(false)
  })

  it('rejects a locked unparsed edge file before inspecting its doc', () => {
    const model = demoModel()
    model.files[2] = { ...rec('maps/edges/e.toml', null, '只读'), kind: 'edges' }
    const result = applyOperations(model, [
      { op: 'delete_edge_declaration', sourceFile: 'maps/edges/e.toml', baseId: 'a_c' },
    ])
    expect(result.ok).toBe(false)
    if (!result.ok)
      expect(result.issues[0]).toMatchObject({
        operationIndex: 0,
        path: 'sourceFile',
        reason: '文件已锁定：只读',
      })
  })

  it('moves edge declarations, rejects same path, duplicates and region edge endpoints', () => {
    const same = applyOperations(demoModel(), [
      {
        op: 'move_item',
        kind: 'place',
        declarationId: 'a',
        sourceFile: 'maps/places/a.toml',
        targetFile: 'maps/places/a.toml',
      },
    ])
    expect(same.ok).toBe(false)
    if (!same.ok) expect(same.issues[0].reason).toBe('sourceFile 与 targetFile 相同')
    const moved = applyOperations(demoModel(), [
      {
        op: 'move_item',
        kind: 'edge_declaration',
        declarationId: 'a_c',
        sourceFile: 'maps/edges/e.toml',
        targetFile: 'maps/edges/moved.toml',
      },
    ])
    expect(moved.ok).toBe(true)
    if (moved.ok) {
      expect(moved.changedFiles).toEqual(['maps/edges/e.toml', 'maps/edges/moved.toml'])
      expect(moved.model.files.find((f) => f.path === 'maps/edges/e.toml')).toMatchObject({
        status: 'deleted',
        doc: null,
      })
      expect(moved.model.files.find((f) => f.path === 'maps/edges/moved.toml')).toMatchObject({
        status: 'added',
      })
    }
    const regionEndpoint = applyOperations(demoModel(), [
      {
        op: 'upsert_edge_declaration',
        targetFile: 'maps/edges/e.toml',
        edge: { id: 'x', from: 'r', to: 'a' },
      },
    ])
    expect(regionEndpoint.ok).toBe(false)
    const unknownLayout = applyOperations(demoModel(), [
      {
        op: 'move_item',
        kind: 'layout',
        declarationId: 'l',
        sourceFile: 'maps/layout/l.toml',
        targetFile: 'maps/layout/m.toml',
      } as unknown as Operation,
    ])
    expect(unknownLayout.ok).toBe(false)
  })

  it('deletes empty source files after delete_edge_declaration and rejects missing declarations', () => {
    const result = applyOperations(demoModel(), [
      { op: 'delete_edge_declaration', sourceFile: 'maps/edges/e.toml', baseId: 'a_c' },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.model.files.find((f) => f.path === 'maps/edges/e.toml')).toMatchObject({
        status: 'deleted',
        doc: null,
      })
      expect(result.changedFiles).toContain('maps/edges/e.toml')
      expect(result.impact.edges).toEqual([
        expect.objectContaining({
          sourceFile: 'mods/demo/maps/edges/e.toml',
          baseId: 'a_c',
          action: 'delete',
        }),
      ])
      expect(result.impact.requiresConfirmation).toBe(true)
    }
    const missing = applyOperations(demoModel(), [
      { op: 'delete_edge_declaration', sourceFile: 'maps/edges/e.toml', baseId: 'nope' },
    ])
    expect(missing.ok).toBe(false)
  })

  it('updates layouts with partial merge, removals before patches and zoom rules', () => {
    const partial = applyOperations(demoModel(), [
      {
        op: 'update_layout',
        targetFile: 'maps/layout/l.toml',
        layout: {
          background: 'bg.png',
          nodes: [{ place: 'a', x: 5 }],
          links: [{ edge: 'a_c:forward', zoom: [1, 2] }],
        },
      },
    ])
    expect(partial.ok).toBe(true)
    if (partial.ok) {
      expect(partial.model.files[3].doc).toMatchObject({
        kind: 'layout',
        layout: {
          background: 'bg.png',
          zoom_levels: 2,
          nodes: [{ place: 'a', x: 5, y: 0, w: 1, h: 1 }],
          links: [
            {
              edge: 'a_c:forward',
              points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
              ],
              zoom: [1, 2],
            },
          ],
        },
      })
    }
    const cleared = applyOperations(demoModel(), [
      {
        op: 'update_layout',
        targetFile: 'maps/layout/l.toml',
        layout: {
          background: null,
          nodes: [{ place: 'a', zoom: [1, 1] }],
          links: [{ edge: 'a_c:forward', zoom: [1, 1] }],
        },
      },
    ])
    expect(cleared.ok).toBe(true)
    if (cleared.ok) {
      expect(cleared.model.files[3].doc).toMatchObject({
        layout: {
          background: null,
          nodes: [{ place: 'a', zoom: [1, 1] }],
          links: [{ edge: 'a_c:forward', zoom: [1, 1] }],
        },
      })
    }
    const removeAndPatch = applyOperations(demoModel(), [
      {
        op: 'update_layout',
        targetFile: 'maps/layout/l.toml',
        layout: {
          removeNodePlaces: ['a'],
          nodes: [{ place: 'a', x: 9, y: 9, w: 2, h: 2 }],
        },
      },
    ])
    expect(removeAndPatch.ok).toBe(true)
    if (removeAndPatch.ok) {
      expect(removeAndPatch.model.files[3].doc).toMatchObject({
        layout: { nodes: [{ place: 'a', x: 9, y: 9, w: 2, h: 2 }] },
      })
    }
    const noZoomNew = applyOperations(demoModel(), [
      {
        op: 'update_layout',
        targetFile: 'maps/layout/new.toml',
        layout: { nodes: [] },
      },
    ])
    expect(noZoomNew.ok).toBe(false)
    const newLayout = applyOperations(demoModel(), [
      {
        op: 'update_layout',
        targetFile: 'maps/layout/new.toml',
        layout: {
          zoom_levels: 3,
          background: 'b.png',
          nodes: [{ place: 'a', x: 0, y: 0, w: 1, h: 1 }],
          links: [
            { edge: 'a_c:forward', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }] },
          ],
        },
      },
    ])
    expect(newLayout.ok).toBe(true)
    if (newLayout.ok) {
      expect(newLayout.changedFiles).toEqual(['maps/layout/new.toml'])
      expect(newLayout.model.files[newLayout.model.files.length - 1]).toMatchObject({
        path: 'maps/layout/new.toml',
        originalExists: false,
        status: 'added',
      })
    }
    const ascii = applyOperations(demoModel(), [
      {
        op: 'update_layout',
        targetFile: 'maps/layout/中文.toml',
        layout: { zoom_levels: 1 },
      },
    ])
    expect(ascii.ok).toBe(false)
    const tooHigh = applyOperations(demoModel(), [
      {
        op: 'update_layout',
        targetFile: 'maps/layout/l.toml',
        layout: { zoom_levels: 1, nodes: [{ place: 'a', zoom: [1, 2] }] },
      },
    ])
    expect(tooHigh.ok).toBe(false)
    const duplicatePatch = applyOperations(demoModel(), [
      {
        op: 'update_layout',
        targetFile: 'maps/layout/l.toml',
        layout: {
          nodes: [
            { place: 'a', x: 1 },
            { place: 'a', x: 2 },
          ],
        },
      },
    ])
    expect(duplicatePatch.ok).toBe(false)
    const missingCoords = applyOperations(demoModel(), [
      {
        op: 'update_layout',
        targetFile: 'maps/layout/l.toml',
        layout: { nodes: [{ place: 'b', x: 1, y: 1 }] },
      },
    ])
    expect(missingCoords.ok).toBe(false)
    const missingPoints = applyOperations(demoModel(), [
      {
        op: 'update_layout',
        targetFile: 'maps/layout/l.toml',
        layout: { links: [{ edge: 'a_c:forward' }] },
      },
    ])
    expect(missingPoints.ok).toBe(true)
  })

  it('complete replacement clears optional fields when omitted', () => {
    const model = demoModel()
    model.files[0] = rec('maps/places/a.toml', {
      kind: 'places',
      entries: [
        {
          id: 'a',
          name: '甲',
          type: 'town',
          tags: ['old'],
          parent: 'r',
          access_condition: 'origin.id == "a"',
        },
        { id: 'a_child', name: '甲子', type: 'room', tags: [], parent: 'r', access_condition: null },
      ],
    })
    const result = applyOperations(model, [
      {
        op: 'upsert_place',
        targetFile: 'maps/places/a.toml',
        place: { id: 'a', name: '甲', type: 'town' },
      },
      {
        op: 'upsert_region',
        targetFile: 'maps/regions/r.toml',
        region: { id: 'r', name: '区域', default_entry: 'a_child' },
      },
      {
        op: 'upsert_edge_declaration',
        targetFile: 'maps/edges/e.toml',
        edge: { id: 'a_c', from: 'a', to: 'a_child' },
      },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      const placeDoc = result.model.files.find((f) => f.path === 'maps/places/a.toml')?.doc
      expect(placeDoc).toMatchObject({
        kind: 'places',
        entries: [
          {
            id: 'a',
            name: '甲',
            type: 'town',
            tags: [],
            parent: null,
            access_condition: null,
          },
          { id: 'a_child' },
        ],
      })
      const region = result.model.files.find((f) => f.path === 'maps/regions/r.toml')?.doc
      expect(region).toMatchObject({ entries: [{ type: null, tags: [], parent: null }] })
      const edge = result.model.files.find((f) => f.path === 'maps/edges/e.toml')?.doc
      expect(edge).toMatchObject({
        entries: [
          {
            time_cost: null,
            bidirectional: false,
            condition: null,
            blocked_message: null,
          },
        ],
      })
    }
  })

  it('emits layout cleanup and default-entry repoint suggestions deterministically', () => {
    const model = demoModel()
    model.files[0] = rec('maps/places/a.toml', {
      kind: 'places',
      entries: [
        { id: 'a', name: '甲', type: 'town', tags: [], parent: 'r', access_condition: null },
        { id: 'b', name: '乙', type: 'room', tags: [], parent: 'r', access_condition: null },
      ],
    })
    const result = applyOperations(model, [
      {
        op: 'delete_node',
        nodeId: 'a',
        childDisposition: { kind: 'reparent', parentId: 'r' },
        allowEdgeCascade: true,
      },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      const nodeRef = result.impact.layoutReferences.find((ref) => ref.kind === 'node')
      expect(nodeRef).toMatchObject({
        layoutFile: 'mods/demo/maps/layout/l.toml',
        kind: 'node',
        targetId: 'a',
        resolution: 'blocking',
      })
      expect(result.impact.defaultEntries).toEqual([
        { regionId: 'r', placeId: 'a', resolution: 'blocking' },
      ])
      expect(result.impact.suggestedCleanupOperations).toEqual([
        {
          op: 'upsert_region',
          targetFile: 'maps/regions/r.toml',
          region: {
            id: 'r',
            name: '区域',
            type: null,
            tags: [],
            parent: null,
            default_entry: 'b',
          },
        },
        {
          op: 'update_layout',
          targetFile: 'maps/layout/l.toml',
          layout: { removeNodePlaces: ['a'], removeLinkEdges: ['a_c:forward'] },
        },
      ])
    }
  })

  it('rejects case-insensitive collisions for move and layout targets and locked new targets', () => {
    const move = applyOperations(demoModel(), [
      {
        op: 'move_item',
        kind: 'place',
        declarationId: 'a_child',
        sourceFile: 'maps/places/a.toml',
        targetFile: 'maps/places/A.toml',
      },
    ])
    expect(move.ok).toBe(false)
    if (!move.ok) expect(move.issues[0].reason).toContain('仅大小写不同')
    const layout = applyOperations(demoModel(), [
      {
        op: 'update_layout',
        targetFile: 'maps/layout/L.toml',
        layout: { zoom_levels: 1 },
      },
    ])
    expect(layout.ok).toBe(false)
    if (!layout.ok) expect(layout.issues[0].reason).toContain('仅大小写不同')
    const lockedModel = demoModel()
    lockedModel.files[0] = rec(lockedModel.files[0].path, lockedModel.files[0].doc, '锁定')
    const locked = applyOperations(lockedModel, [
      {
        op: 'upsert_place',
        targetFile: 'maps/places/a.toml',
        place: { id: 'new_id', name: '新', type: 'room' },
      },
    ])
    expect(locked.ok).toBe(false)
    if (!locked.ok)
      expect(locked.issues[0]).toMatchObject({
        path: 'targetFile',
        reason: '文件已锁定：锁定',
      })
  })

  it('finds nodes and edge declarations through the exported helpers', () => {
    const model = demoModel()
    expect(findNode(model, 'a_child')).toMatchObject({
      kind: 'place',
      file: 'maps/places/a.toml',
      entryIndex: 1,
    })
    expect(findNode(model, 'r')).toMatchObject({
      kind: 'region',
      file: 'maps/regions/r.toml',
      entryIndex: 0,
    })
    expect(findNode(model, 'missing')).toBeNull()
    expect(findEdgeDeclaration(model, 'maps/edges/e.toml', 'a_c')).toMatchObject({
      seedIndex: 0,
      entry: { id: 'a_c' },
    })
    expect(findEdgeDeclaration(model, 'maps/edges/e.toml', 'missing')).toBeNull()
  })
})
