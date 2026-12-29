// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { isValidNewMapFilePath } from '../../shared/contracts'
import type { LayoutDto, ModWorkspaceDto, Operation } from '../../shared/contracts'
import {
  buildLayoutUpdateOperation,
  layoutIdForScope,
  layoutTargetFileForScope,
  layoutsForScope,
} from './layout-file'

function makeWorkspace(overrides: Partial<ModWorkspaceDto> = {}): ModWorkspaceDto {
  return {
    modName: 'demo',
    displayLabel: '示例',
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
    compiled: { nodes: [], edges: [], layouts: [] },
    diagnostics: [],
    manifest: { files: [], directories: [] },
    ...overrides,
  }
}

function layout(overrides: Partial<LayoutDto> = {}): LayoutDto {
  return {
    id: 'l1',
    file: 'mods/demo/maps/layout/l1.toml',
    zoomLevels: 1,
    nodes: [],
    links: [],
    ...overrides,
  }
}

describe('layout-file', () => {
  it('maps Chinese and unsafe scope IDs to deterministic safe ASCII layout IDs', () => {
    const luoyang = layoutIdForScope('洛陽城')
    const changan = layoutIdForScope('長安城')
    expect(luoyang).toBe(layoutIdForScope('洛陽城'))
    expect(luoyang).not.toBe(changan)
    for (const id of [luoyang, changan, layoutIdForScope('a/b:c d'), layoutIdForScope('...')]) {
      expect(id).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
      expect(id.length).toBeLessThanOrEqual(41)
      expect(id.endsWith('.') || id.endsWith(' ')).toBe(false)
      expect(isValidNewMapFilePath(`maps/layout/${id}.toml`, 'layout')).toBe(true)
    }
    const chinese = layoutIdForScope('洛陽城')
    expect(chinese).toContain('_')
    expect(chinese.slice(-8)).toMatch(/^[0-9a-f]{8}$/)
    expect(layoutIdForScope(null)).toBe('world')
    expect(layoutIdForScope('')).toBe('world')
  })

  it('reuses an existing layout file matching the hash id, scope id or layout nodes', () => {
    const hashedId = layoutIdForScope('town_area')
    const byHash = makeWorkspace({
      layouts: [layout({ id: hashedId, file: `mods/demo/maps/layout/${hashedId}.toml` })],
    })
    expect(layoutTargetFileForScope(byHash, 'town_area')).toBe(`maps/layout/${hashedId}.toml`)

    const byScopeId = makeWorkspace({
      layouts: [layout({ id: 'town_area', file: 'mods/demo/maps/layout/town_area.toml' })],
    })
    expect(layoutTargetFileForScope(byScopeId, 'town_area')).toBe('maps/layout/town_area.toml')

    const byNode = makeWorkspace({
      layouts: [
        layout({
          id: 'custom_layout',
          file: 'mods/demo/maps/layout/custom_layout.toml',
          nodes: [{ place: 'town_square', x: 0.1, y: 0.2, w: 0.2, h: 0.1 }],
        }),
      ],
    })
    expect(layoutTargetFileForScope(byNode, 'town_square')).toBe(
      'maps/layout/custom_layout.toml',
    )
  })

  it('never maps a child scope onto world.toml even when its place id appears in world nodes', () => {
    const luoyangId = layoutIdForScope('luoyang')
    const ws = makeWorkspace({
      layouts: [
        layout({
          id: 'world',
          file: 'mods/demo/maps/layout/world.toml',
          nodes: [
            { place: 'luoyang', x: 0.3, y: 0.4, w: 0.047, h: 0.037 },
            { place: 'changan', x: 0.5, y: 0.4, w: 0.047, h: 0.037 },
          ],
        }),
      ],
    })
    const expectedFile = `maps/layout/${luoyangId}.toml`
    expect(layoutTargetFileForScope(ws, 'luoyang')).toBe(expectedFile)
    expect(layoutsForScope(ws, 'luoyang')).toEqual([])
    const op = buildLayoutUpdateOperation(ws, 'luoyang', {
      nodes: [{ place: 'luoyang', x: 0.2, y: 0.2, w: 0.19, h: 0.1 }],
    })
    expect(op.targetFile).toBe(expectedFile)
  })

  it('adds zoom_levels only for new layout files and preserves partial patches', () => {
    const workspace = makeWorkspace()
    const newOp = buildLayoutUpdateOperation(workspace, '洛陽城', {
      nodes: [{ place: 'p1', x: 0.3, y: 0.4, w: 0.18, h: 0.08 }],
    })
    expect(newOp.op).toBe('update_layout')
    expect(newOp.targetFile).toMatch(/^maps\/layout\/[A-Za-z0-9][A-Za-z0-9._-]*\.toml$/)
    expect(newOp.layout).toEqual({
      zoom_levels: 1,
      nodes: [{ place: 'p1', x: 0.3, y: 0.4, w: 0.18, h: 0.08 }],
    })

    const explicitZoom = buildLayoutUpdateOperation(workspace, '洛陽城', {
      zoom_levels: 3,
      background: null,
    })
    expect(explicitZoom.layout).toEqual({ zoom_levels: 3, background: null })

    const existingWorkspace = makeWorkspace({
      layouts: [layout({ id: 'town_area', file: 'mods/demo/maps/layout/town_area.toml' })],
      mapFiles: [
        {
          file: 'mods/demo/maps/layout/town_area.toml',
          logicalPath: 'maps/layout/town_area.toml',
          category: 'layout',
          sha256: 'h',
          originalText: '',
          locked: false,
          lockedReason: null,
        },
      ],
    })
    const existingOp = buildLayoutUpdateOperation(existingWorkspace, 'town_area', {
      background: 'bg.png',
    })
    expect(existingOp.targetFile).toBe('maps/layout/town_area.toml')
    expect(existingOp.layout).toEqual({ background: 'bg.png' })
    expect('zoom_levels' in existingOp.layout).toBe(false)

    const clearOp = buildLayoutUpdateOperation(workspace, null, {
      nodes: [{ place: 'p1', zoom: null }],
      removeNodePlaces: ['p2'],
    })
    expect(clearOp.targetFile).toBe('maps/layout/world.toml')
    expect(clearOp.layout.nodes?.[0]?.zoom).toBeNull()
    expect(clearOp.layout.removeNodePlaces).toEqual(['p2'])
  })

  it('reuses pending update_layout zoom_levels when a new layout file gets a node patch', () => {
    const workspace = makeWorkspace()
    const scope = '洛陽城'
    const zoomOp = buildLayoutUpdateOperation(workspace, scope, { zoom_levels: 4 })
    expect(zoomOp.layout).toEqual({ zoom_levels: 4 })
    expect(zoomOp.targetFile).toMatch(/^maps\/layout\//)

    const otherTargetOp = buildLayoutUpdateOperation(workspace, '長安城', { zoom_levels: 7 })
    expect(otherTargetOp.targetFile).not.toBe(zoomOp.targetFile)

    const backgroundOnly: Operation = {
      op: 'update_layout',
      targetFile: zoomOp.targetFile,
      layout: { background: 'bg.png' },
    }
    const positionOp = buildLayoutUpdateOperation(
      workspace,
      scope,
      { nodes: [{ place: 'p1', x: 0.2, y: 0.3, w: 0.1, h: 0.1 }] },
      [otherTargetOp, zoomOp, backgroundOnly],
    )
    expect(positionOp.targetFile).toBe(zoomOp.targetFile)
    expect(positionOp.layout).toEqual({
      zoom_levels: 4,
      nodes: [{ place: 'p1', x: 0.2, y: 0.3, w: 0.1, h: 0.1 }],
    })

    const explicitOverride = buildLayoutUpdateOperation(
      workspace,
      scope,
      { zoom_levels: 2, nodes: [{ place: 'p1', x: 0.2, y: 0.3, w: 0.1, h: 0.1 }] },
      [zoomOp],
    )
    expect(explicitOverride.layout.zoom_levels).toBe(2)
  })

  it('layoutsForScope only returns layouts whose file is the scope target file', () => {
    const worldLayout = layout({
      id: 'world',
      file: 'mods/demo/maps/layout/world.toml',
      background: 'assets/map/world-bg.webp',
    })
    const townLayout = layout({
      id: 'town_area',
      file: 'mods/demo/maps/layout/town_area.toml',
      nodes: [{ place: 'town_square', x: 0.1, y: 0.2, w: 0.2, h: 0.1 }],
    })
    const unrelatedLayout = layout({
      id: 'other_area',
      file: 'mods/demo/maps/layout/other_area.toml',
    })
    const workspace = makeWorkspace({
      layouts: [unrelatedLayout, townLayout, worldLayout],
    })
    expect(layoutsForScope(workspace, null)).toEqual([worldLayout])
    expect(layoutsForScope(workspace, 'town_square')).toEqual([townLayout])
    expect(layoutsForScope(workspace, 'town_square').some((item) => item.id === 'world')).toBe(
      false,
    )
    expect(layoutsForScope(workspace, 'placeholder')).toEqual([])
  })
})
