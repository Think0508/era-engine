import { describe, expect, it } from 'vitest'
import type {
  CompiledEdgeDto,
  CompiledNodeDto,
  ModWorkspaceDto,
  RouteResultDto,
} from '../../shared/contracts'
import {
  buildGraphView,
  edgeGroupOf,
  edgeScopeTarget,
  routeHighlight,
} from './graph-view'

function makeWorkspace(
  nodes: CompiledNodeDto[],
  edges: CompiledEdgeDto[],
): ModWorkspaceDto {
  return {
    modName: 'demo',
    displayLabel: '演示模组',
    metaId: 'demo',
    metaIdValid: true,
    startingLocation: null,
    version: 'v1',
    loadedAt: 1,
    mapFiles: [],
    places: [],
    regions: [],
    edgeDeclarations: [],
    layouts: [],
    compiled: { nodes, edges, layouts: [] },
    diagnostics: [],
    manifest: { files: [], directories: [] },
  }
}

function node(
  kind: 'place' | 'region',
  id: string,
  parent: string | null,
  extra: Partial<CompiledNodeDto> = {},
): CompiledNodeDto {
  return {
    kind,
    id,
    name: id,
    type: kind === 'place' ? 'room' : 'area',
    tags: [],
    parent,
    ...extra,
  }
}

function edge(
  id: string,
  from: string,
  to: string,
  timeCost: number,
  extra: Partial<CompiledEdgeDto> = {},
): CompiledEdgeDto {
  return {
    id,
    from,
    to,
    timeCost,
    sourceFile: 'mods/demo/maps/edges/e.toml',
    declarationId: id,
    direction: 'single',
    ...extra,
  }
}

function fixture(): ModWorkspaceDto {
  const nodes: CompiledNodeDto[] = [
    node('region', 'r1', null, { defaultEntry: 'p1', tags: ['city'] }),
    node('place', 'p1', 'r1', {
      accessCondition: 'traveler.talents.key >= 1',
      tags: ['safe'],
    }),
    node('place', 'p2', 'r1'),
    node('place', 'p4', 'p1'),
    node('region', 'r2', null, { defaultEntry: 'p3' }),
    node('place', 'p3', 'r2'),
    node('place', 'plaza', null),
  ]
  const edges: CompiledEdgeDto[] = [
    edge('edge_p1_p2', 'p1', 'p2', 5, { declarationId: 'p1_p2' }),
    edge('curated_p2_p3', 'p2', 'p3', 7, { declarationId: 'p2_p3' }),
    edge('edge_p4_p3', 'p4', 'p3', 3, { declarationId: 'p4_p3' }),
    edge('edge_p2_p3b', 'p2', 'p3', 2, { declarationId: 'p2_p3b' }),
    edge('edge_plaza_p1', 'plaza', 'p1', 10, { declarationId: 'plaza_p1' }),
  ]
  return makeWorkspace(nodes, edges)
}

describe('buildGraphView world scope', () => {
  it('shows top-level places and region aggregate cards with recursive place counts', () => {
    const view = buildGraphView(fixture(), null)
    expect(view.scope).toEqual({ kind: 'world' })
    expect(view.breadcrumb).toEqual([])
    expect(view.scopeAnchorId).toBeNull()
    // places sorted before regions, then by id
    expect(view.nodes.map((item) => item.id)).toEqual(['plaza', 'r1', 'r2'])
    const place = view.nodes.find((item) => item.id === 'plaza')!
    expect(place.kind).toBe('place')
    expect(place.isAggregate).toBe(false)
    expect(place.isExternal).toBe(false)
    const r1 = view.nodes.find((item) => item.id === 'r1')!
    expect(r1).toMatchObject({
      kind: 'region',
      isAggregate: true,
      internalPlaceCount: 3,
      isExternal: false,
      isEntry: false,
    })
    expect(r1.tags).toEqual(['city'])
    expect(view.nodes.find((item) => item.id === 'r2')!.internalPlaceCount).toBe(1)
  })

  it('aggregates cross-bucket edges by sorted bucket pair and ignores same-bucket edges', () => {
    const view = buildGraphView(fixture(), null)
    expect(view.edges.map((item) => item.id)).toEqual([
      'aggregate:plaza->r1',
      'aggregate:r1->r2',
    ])
    const r1r2 = view.edges.find((item) => item.id === 'aggregate:r1->r2')!
    expect(r1r2).toMatchObject({
      kind: 'aggregate',
      editable: false,
      from: 'r1',
      to: 'r2',
      aggregateCount: 3,
      timeCost: 12,
      condition: null,
      blockedMessage: null,
      edgeGroup: 'other',
    })
    const plazaR1 = view.edges.find((item) => item.id === 'aggregate:plaza->r1')!
    expect(plazaR1.aggregateCount).toBe(1)
    expect(plazaR1.timeCost).toBe(10)
  })

  it('returns empty arrays for an empty world', () => {
    const view = buildGraphView(makeWorkspace([], []), null)
    expect(view.scope).toEqual({ kind: 'world' })
    expect(view.nodes).toEqual([])
    expect(view.edges).toEqual([])
  })
})

describe('buildGraphView node scope', () => {
  it('shows subtree concrete places, entry badge, external neighbors and only real edges', () => {
    const view = buildGraphView(fixture(), 'r1')
    expect(view.scope).toEqual({ kind: 'node', id: 'r1' })
    expect(view.scopeAnchorId).toBe('r1')
    expect(view.breadcrumb).toEqual([{ id: 'r1', name: 'r1', kind: 'region' }])
    expect(view.nodes.map((item) => item.id)).toEqual(['p1', 'p2', 'p3', 'p4', 'plaza'])
    const p1 = view.nodes.find((item) => item.id === 'p1')!
    expect(p1).toMatchObject({
      kind: 'place',
      isEntry: true,
      isExternal: false,
      isLocked: true,
      isAggregate: false,
      tags: ['safe'],
    })
    const p2 = view.nodes.find((item) => item.id === 'p2')!
    expect(p2.isEntry).toBe(false)
    expect(p2.isExternal).toBe(false)
    expect(p2.isLocked).toBe(false)
    const p3 = view.nodes.find((item) => item.id === 'p3')!
    expect(p3.isExternal).toBe(true)
    expect(p3.isEntry).toBe(false)
    const plaza = view.nodes.find((item) => item.id === 'plaza')!
    expect(plaza.isExternal).toBe(true)

    expect(view.edges.map((item) => item.id)).toEqual([
      'curated_p2_p3',
      'edge_p1_p2',
      'edge_p2_p3b',
      'edge_p4_p3',
      'edge_plaza_p1',
    ])
    const real = view.edges[0]!
    expect(real).toMatchObject({
      kind: 'real',
      editable: true,
      baseId: 'p2_p3',
      aggregateCount: 1,
      timeCost: 7,
      edgeGroup: 'curated',
    })
    expect(real.condition).toBeNull()
    expect(real.blockedMessage).toBeNull()
  })

  it('builds breadcrumb root to self and supports nested region scopes', () => {
    const workspace = makeWorkspace(
      [
        node('region', 'root', null, { defaultEntry: 'a' }),
        node('region', 'child', 'root', { defaultEntry: 'a' }),
        node('place', 'a', 'child'),
        node('place', 'b', 'root'),
      ],
      [edge('edge_a_b', 'a', 'b', 4)],
    )
    const view = buildGraphView(workspace, 'child')
    expect(view.breadcrumb).toEqual([
      { id: 'root', name: 'root', kind: 'region' },
      { id: 'child', name: 'child', kind: 'region' },
    ])
    expect(view.nodes.map((item) => item.id)).toEqual(['a', 'b'])
    expect(view.nodes.find((item) => item.id === 'a')!.isEntry).toBe(true)
    expect(view.nodes.find((item) => item.id === 'b')!.isExternal).toBe(true)
    expect(view.edges.map((item) => item.id)).toEqual(['edge_a_b'])
  })

  it('supports a leaf place scope with external neighbors from real edges', () => {
    const workspace = makeWorkspace(
      [
        node('place', 'a', null),
        node('place', 'b', null),
      ],
      [edge('edge_ab', 'a', 'b', 5)],
    )
    const view = buildGraphView(workspace, 'a')
    expect(view.scope).toEqual({ kind: 'node', id: 'a' })
    expect(view.nodes.map((item) => item.id)).toEqual(['a', 'b'])
    expect(view.nodes.find((item) => item.id === 'a')!.isExternal).toBe(false)
    expect(view.nodes.find((item) => item.id === 'b')!.isExternal).toBe(true)
    expect(view.edges.map((item) => item.id)).toEqual(['edge_ab'])
  })

  it('falls back to the world view for an unknown scope id', () => {
    const view = buildGraphView(fixture(), 'missing')
    expect(view.scope).toEqual({ kind: 'world' })
    expect(view.breadcrumb).toEqual([])
    expect(view.nodes.some((item) => item.isAggregate)).toBe(true)
  })
})

describe('edge helpers', () => {
  it('classifies edge id prefixes as view-only labels', () => {
    expect(edgeGroupOf('curated_x')).toBe('curated')
    expect(edgeGroupOf('curated_edge_x')).toBe('curated')
    expect(edgeGroupOf('edge_x')).toBe('edge')
    expect(edgeGroupOf('aggregate:a->b')).toBe('other')
    expect(edgeGroupOf('plain')).toBe('other')
  })

  it('returns the from place for compiled edge ids', () => {
    const workspace = fixture()
    expect(edgeScopeTarget(workspace, 'curated_p2_p3')).toBe('p2')
    expect(edgeScopeTarget(workspace, 'missing')).toBeNull()
  })
})

describe('routeHighlight', () => {
  const success: RouteResultDto = {
    ok: true,
    actorId: 'player',
    atMinutes: 480,
    from: 'p1',
    fromName: 'p1',
    target: 'p3',
    targetName: 'p3',
    destination: 'p3',
    destinationName: 'p3',
    totalMinutes: 12,
    legs: [
      {
        edgeId: 'edge_p1_p2',
        from: 'p1',
        fromName: 'p1',
        to: 'p2',
        toName: 'p2',
        timeCost: 5,
      },
      {
        edgeId: 'curated_p2_p3',
        from: 'p2',
        fromName: 'p2',
        to: 'p3',
        toName: 'p3',
        timeCost: 7,
      },
    ],
  }

  it('returns empty highlights for no result', () => {
    expect(routeHighlight(null, 'edge_p1_p2')).toEqual({
      highlightedNodeIds: [],
      highlightedEdgeIds: [],
      obstacleEdgeIds: [],
      activeLegEdgeId: null,
    })
  })

  it('highlights success path nodes and edges with active leg', () => {
    expect(routeHighlight(success, 'curated_p2_p3')).toEqual({
      highlightedNodeIds: ['p1', 'p2', 'p3'],
      highlightedEdgeIds: ['edge_p1_p2', 'curated_p2_p3'],
      obstacleEdgeIds: [],
      activeLegEdgeId: 'curated_p2_p3',
    })
    expect(routeHighlight(success).activeLegEdgeId).toBeNull()
  })

  it('collects unique obstacle edge ids for failures', () => {
    const failed: RouteResultDto = {
      ok: false,
      actorId: 'player',
      atMinutes: 480,
      from: 'p1',
      fromName: 'p1',
      target: 'p3',
      targetName: 'p3',
      reason: 'no_route',
      obstacles: [
        { edgeId: 'edge_p1_p2', destination: 'p2', destinationName: 'p2', condition: 'x' },
        { edgeId: 'edge_p1_p2', destination: 'p2', destinationName: 'p2', condition: 'x' },
        { edgeId: 'curated_p2_p3', destination: 'p3', destinationName: 'p3', condition: 'y' },
      ],
    }
    const highlight = routeHighlight(failed)
    expect(highlight.highlightedEdgeIds).toEqual([])
    expect(highlight.highlightedNodeIds).toEqual([])
    expect(highlight.obstacleEdgeIds).toEqual(['edge_p1_p2', 'curated_p2_p3'])
    expect(highlight.activeLegEdgeId).toBeNull()
  })
})
