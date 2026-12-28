import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compileMap } from '../../src/plugins/map-system/compile'
import type { RawTomlMap } from '../../src/core/mod-types'
import { buildGraphView } from '../../tools/map-studio/src/utils/graph-view'
import type {
  CompiledEdgeDto,
  CompiledNodeDto,
  ModWorkspaceDto,
} from '../../tools/map-studio/shared/contracts'

const MAP_ROOT = resolve(process.cwd(), 'mods/武侠/maps')

function walkToml(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walkToml(full))
    else if (name.endsWith('.toml')) out.push(full)
  }
  return out
}

describe('world graph view on real wuxia map', () => {
  it('projects real wuxia into 91 world cards, 108 real trunk edges and 3 shortcuts', () => {
    const raw: RawTomlMap = {}
    for (const category of ['places', 'regions', 'edges', 'layout'] as const) {
      const dir = join(MAP_ROOT, category)
      for (const file of walkToml(dir)) {
        const rel = relative(dir, file).replaceAll('\\', '/')
        raw[`/mods/武侠/maps/${category}/${rel}`] = readFileSync(file, 'utf-8')
      }
    }
    const { map, diagnostics } = compileMap(raw, '武侠', { defaultEdgeTimeCost: 10 })
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([])

    const nodes: CompiledNodeDto[] = [...map.catalog.nodeMap.values()].map((item) =>
      item.kind === 'place'
        ? {
            kind: 'place',
            id: item.id,
            name: item.name,
            type: item.type,
            tags: [...item.tags],
            parent: item.parent,
            ...(item.accessCondition !== undefined
              ? { accessCondition: item.accessCondition }
              : {}),
          }
        : {
            kind: 'region',
            id: item.id,
            name: item.name,
            type: item.type ?? null,
            tags: [...item.tags],
            parent: item.parent,
            defaultEntry: item.defaultEntry,
          },
    )
    const edges: CompiledEdgeDto[] = map.graph.edges().map((item) => {
      const parsed = item.id.endsWith(':forward')
        ? {
            declarationId: item.id.slice(0, -':forward'.length),
            direction: 'forward' as const,
          }
        : item.id.endsWith(':reverse')
          ? {
              declarationId: item.id.slice(0, -':reverse'.length),
              direction: 'reverse' as const,
            }
          : { declarationId: item.id, direction: 'single' as const }
      return {
        id: item.id,
        from: item.from,
        to: item.to,
        timeCost: item.timeCost,
        ...(item.condition !== undefined ? { condition: item.condition } : {}),
        ...(item.blockedMessage !== undefined ? { blockedMessage: item.blockedMessage } : {}),
        sourceFile: item.file.replace(/^\/+/, ''),
        declarationId: parsed.declarationId,
        direction: parsed.direction,
      }
    })
    const workspace: ModWorkspaceDto = {
      modName: '武侠',
      displayLabel: '武侠',
      metaId: 'wuxia',
      metaIdValid: true,
      startingLocation: null,
      version: 'test',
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
    const view = buildGraphView(workspace, null)
    expect(view.nodes).toHaveLength(91)
    expect(new Set(view.nodes.map((item) => item.layoutPlaceId)).size).toBe(91)
    const reals = view.edges.filter((item) => item.kind === 'real')
    const shortcuts = view.edges.filter((item) => item.kind === 'shortcut')
    expect(reals).toHaveLength(108)
    expect(shortcuts).toHaveLength(3)
    expect(reals.every((item) => item.edgeGroup === 'edge')).toBe(true)
    expect(new Set(reals.map((item) => `${item.from}|${item.to}`)).size).toBe(108)
    const compiledIds = new Set(edges.map((item) => item.id))
    expect(view.edges.every((item) => compiledIds.has(item.id))).toBe(true)
    expect(view.edges.every((item) => item.editable && item.aggregateCount === 1)).toBe(true)
  })
})
