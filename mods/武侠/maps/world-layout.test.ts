// 世界一级古风地图原生 layout（maps/layout/world.toml）与底图资产契约测试。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RawTomlMap } from '../../../src/core/mod-types'
import { compileMap } from '../../../src/plugins/map-system/compile'
import { validateNavigationCondition } from '../../../src/plugins/map-system/conditions'
import type { CompiledMap, MapLayoutDef } from '../../../src/plugins/map-system/model'
import { presentLayout, type MapLayoutLike } from '../../../src/ui/utils/map-presentation'

const MAP_ROOT = __dirname
const REPO_ROOT = resolve(MAP_ROOT, '../../..')
const IMAGE_RELATIVE = 'assets/map/world-bg.webp'
const IMAGE_PATH = resolve(MAP_ROOT, '..', IMAGE_RELATIVE)
const NODE_W = 0.098
const NODE_H = 0.05
const MIN_GAP = 0.003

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

function loadRawTomlMap(): RawTomlMap {
  const raw: RawTomlMap = {}
  for (const category of ['places', 'regions', 'edges', 'layout'] as const) {
    const dir = join(MAP_ROOT, category)
    for (const file of walkToml(dir)) {
      const rel = relative(dir, file).replaceAll('\\', '/')
      raw[`/mods/武侠/maps/${category}/${rel}`] = readFileSync(file, 'utf-8')
    }
  }
  return raw
}

const raw = loadRawTomlMap()
const result = compileMap(raw, '武侠', {
  defaultEdgeTimeCost: 10,
  validateCondition: (expression) => {
    const check = validateNavigationCondition(expression)
    if (check.ok) return { ok: true }
    const unknown = check.unknown.length > 0 ? `未知字段：${check.unknown.join(', ')}` : ''
    const syntax = check.error ? `语法错误：${check.error}` : ''
    return {
      ok: false,
      message: `导航条件不合法 '${expression}'（${[unknown, syntax].filter(Boolean).join('；') || '未通过校验'}）`,
      suggestion: '只使用旅行者/地点/时间字段',
    }
  },
})
const map: CompiledMap = result.map

function expectedRepresentativeIds(compiled: CompiledMap): string[] {
  const ids: string[] = []
  for (const node of compiled.catalog.nodeMap.values()) {
    if (node.parent !== null) continue
    if (node.kind === 'place') ids.push(node.id)
    else ids.push(node.defaultEntry)
  }
  return ids.sort()
}

function worldLayout(): MapLayoutDef {
  const layout = map.layouts.get('world')
  if (!layout) throw new Error('missing compiled world layout')
  return layout
}

function lookupPlace(id: string) {
  const place = map.catalog.getPlace(id)
  if (!place) return null
  return { id: place.id, name: place.name, type: place.type, tags: [...place.tags] }
}

function layoutForPresentation(layout: MapLayoutDef): MapLayoutLike {
  return {
    id: layout.id,
    background: layout.background,
    zoomLevels: layout.zoomLevels,
    nodes: layout.nodes,
    links: layout.links.map((link) => {
      const edge = map.graph.getEdge(link.edge)
      if (!edge) throw new Error(`missing edge ${link.edge}`)
      return { edgeId: edge.id, from: edge.from, to: edge.to, points: link.points, zoom: link.zoom }
    }),
  }
}

describe('世界古风地图原生 layout', () => {
  it('编译无 error 诊断且 world layout 进入编译结果', () => {
    const errors = result.diagnostics.filter((item) => item.severity === 'error')
    expect(errors).toEqual([])
    expect(map.layouts.has('world')).toBe(true)
    const layout = worldLayout()
    expect(layout.background).toBe(IMAGE_RELATIVE)
    expect(layout.background?.startsWith('assets/')).toBe(true)
    expect(layout.zoomLevels).toBe(1)
  })

  it('节点恰为 91 个一级代表 place，按 id 排序、尺寸统一、全部在界内且两两分离 ≥ 0.003', () => {
    const layout = worldLayout()
    const expected = expectedRepresentativeIds(map)
    expect(expected).toHaveLength(91)
    expect(new Set(expected).size).toBe(91)
    expect(layout.nodes.map((node) => node.place)).toEqual(expected)
    for (const node of layout.nodes) {
      expect(map.catalog.getPlace(node.place)).not.toBeNull()
      expect(map.catalog.getRegion(node.place)).toBeNull()
      expect(node.w).toBe(NODE_W)
      expect(node.h).toBe(NODE_H)
      expect(node.zoom).toBeUndefined()
      expect(node.x).toBeGreaterThanOrEqual(0.02 - 1e-9)
      expect(node.x + node.w).toBeLessThanOrEqual(0.98 + 1e-9)
      expect(node.y).toBeGreaterThanOrEqual(0.03 - 1e-9)
      expect(node.y + node.h).toBeLessThanOrEqual(0.97 + 1e-9)
    }
    for (let i = 0; i < layout.nodes.length; i += 1) {
      for (let j = i + 1; j < layout.nodes.length; j += 1) {
        const a = layout.nodes[i]
        const b = layout.nodes[j]
        const gapX = Math.abs(a.x - b.x) - NODE_W
        const gapY = Math.abs(a.y - b.y) - NODE_H
        expect(
          gapX >= MIN_GAP - 1e-9 || gapY >= MIN_GAP - 1e-9,
          `${a.place} 与 ${b.place} 间距不足（gapX=${gapX.toFixed(5)}, gapY=${gapY.toFixed(5)}）`,
        ).toBe(true)
      }
    }
  })

  it('连线恰 108 条真实编译边，端点均在 91 节点内，points 为界内边界交点', () => {
    const layout = worldLayout()
    const nodeIds = new Set(layout.nodes.map((node) => node.place))
    expect(layout.links).toHaveLength(108)
    const seenEdges = new Set<string>()
    const seenPairs = new Set<string>()
    for (const link of layout.links) {
      expect(seenEdges.has(link.edge)).toBe(false)
      seenEdges.add(link.edge)
      const edge = map.graph.getEdge(link.edge)
      expect(edge, link.edge).not.toBeNull()
      if (!edge) continue
      expect(nodeIds.has(edge.from), `${link.edge} from ${edge.from}`).toBe(true)
      expect(nodeIds.has(edge.to), `${link.edge} to ${edge.to}`).toBe(true)
      seenPairs.add([edge.from, edge.to].sort().join('|'))
      expect(link.points.length).toBeGreaterThanOrEqual(2)
      expect(link.points).toHaveLength(2)
      expect(link.zoom).toBeUndefined()
      for (const point of link.points) {
        expect(point.x).toBeGreaterThanOrEqual(0)
        expect(point.x).toBeLessThanOrEqual(1)
        expect(point.y).toBeGreaterThanOrEqual(0)
        expect(point.y).toBeLessThanOrEqual(1)
      }
    }
    expect(seenPairs.size).toBe(108)
  })

  it('presentLayout 保留 91 节点与 108 连线', () => {
    const presented = presentLayout(layoutForPresentation(worldLayout()), lookupPlace)
    expect(presented).not.toBeNull()
    expect(presented?.nodes).toHaveLength(91)
    expect(presented?.links).toHaveLength(108)
    expect(presented?.background).toBe(IMAGE_RELATIVE)
  })

  it("getLayoutForPlace('luoyang') 等价选择命中 world 且为 91 节点 108 连线", () => {
    const picked = [...map.layouts.values()]
      .filter((candidate) => candidate.nodes.some((node) => node.place === 'luoyang'))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0]
    expect(picked?.id).toBe('world')
    expect(picked?.background).toBe(IMAGE_RELATIVE)
    expect(picked?.nodes).toHaveLength(91)
    expect(picked?.links).toHaveLength(108)
    expect(presentLayout(layoutForPresentation(picked), lookupPlace)?.nodes).toHaveLength(91)
  })

  it('古风底图资产存在且体积在 20KB–750KB 之间', () => {
    expect(existsSync(IMAGE_PATH), `缺少底图 ${relative(REPO_ROOT, IMAGE_PATH)}`).toBe(true)
    const size = statSync(IMAGE_PATH).size
    expect(size).toBeGreaterThan(20_000)
    expect(size).toBeLessThanOrEqual(750_000)
  })
})
