import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, loadWuxiaMapToml } from './test-helpers'

describe('武侠地图 TOML 全局不变量', () => {
  it('编译无 error、无 warning，region 默认入口可解析且归属该 region', () => {
    const { map, diagnostics } = compileWuxiaMap()
    expect(diagnostics).toEqual([])
    expect(map.catalog.placeMap.size).toBeGreaterThan(0)
    for (const node of map.catalog.nodeMap.values()) {
      if (node.kind === 'region') {
        expect(map.catalog.resolvePlace(node.id)?.id).toBe(node.defaultEntry)
      }
    }
  })

  it('ID/显示名/标签遵守约定，不含旧目录 TOML', () => {
    const { map } = compileWuxiaMap()
    for (const place of map.catalog.placeMap.values()) {
      expect(place.id).toMatch(/^[a-z][a-z0-9_]*$/)
      expect(place.name.trim()).not.toBe('')
      expect(place.type).toMatch(/^[a-z][a-z0-9_]*$/)
      for (const tag of place.tags) expect(tag).toMatch(/^[a-z][a-z0-9_]*$/)
    }
    for (const key of Object.keys(loadWuxiaMapToml())) {
      expect(key).toMatch(/^\/mods\/武侠\/maps\/(places|regions|edges|layout)\//)
    }
  })

  it('curated_ 与 edge_ 分组严格分离，边按字典序成对双向', () => {
    const { map } = compileWuxiaMap()
    for (const edge of map.graph.edges()) {
      const base = edge.id.replace(/:(forward|reverse)$/, '')
      expect(base).toMatch(/^(edge|curated)_[a-z][a-z0-9_]*$/)
      if (base.startsWith('curated_')) {
        expect(edge.file).toMatch(/\/maps\/edges\/curated_[^/]+\.toml$/)
      } else {
        expect(edge.file).not.toMatch(/\/maps\/edges\/curated_[^/]+\.toml$/)
      }
      expect(edge.from < edge.to).toBe(edge.id.endsWith(':forward'))
      const sortedFrom = edge.from < edge.to ? edge.from : edge.to
      const sortedTo = edge.from < edge.to ? edge.to : edge.from
      const prefix = base.startsWith('curated_') ? 'curated' : 'edge'
      expect(base).toBe(`${prefix}_${sortedFrom}_${sortedTo}`)
      const pairId = edge.id.endsWith(':forward') ? edge.id.replace(/:forward$/, ':reverse') : edge.id.replace(/:reverse$/, ':forward')
      const reverse = map.graph.getEdge(pairId)
      expect(reverse).not.toBeNull()
      expect(reverse?.from).toBe(edge.to)
      expect(reverse?.to).toBe(edge.from)
      expect(reverse?.timeCost).toBe(edge.timeCost)
    }
    const curated = [...map.graph.edges()].filter((edge) => edge.id.startsWith('curated_'))
    expect(curated.length % 2).toBe(0)
  })
})
