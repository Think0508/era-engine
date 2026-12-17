// 角色着装装配（owner: clothing-system）：把穿着的部件展开为逐部位层列表。
// 结果按角色 revision 缓存；任何穿脱/读档/换 mod 都会失效。
import { getMaterial, getRegions, getStyle, getTuning } from './catalog'
import { effectiveCover, effectivePart } from './compute/part'
import { getOutfit, getPart, getRevision } from './state'
import type { CoverLayer, OutfitPartView, RegionLayers } from './types'

export interface AssembledCharacter {
  views: OutfitPartView[]
  regions: RegionLayers[]
}

const cache = new Map<string, { revision: number; value: AssembledCharacter }>()

export function clearAssembleCache(): void {
  cache.clear()
}

export function assembleCharacter(charId: string): AssembledCharacter {
  const revision = getRevision(charId)
  const hit = cache.get(charId)
  if (hit && hit.revision === revision) return hit.value

  const views: OutfitPartView[] = []
  for (const id of getOutfit(charId).worn) {
    const part = getPart(id)
    if (!part) continue
    const style = getStyle(part.styleId)
    if (!style) continue
    const material = part.material ? getMaterial(part.material) : undefined
    views.push({ part, style, material, effective: effectivePart(part, style, material, getTuning()) })
  }

  const regions: RegionLayers[] = []
  for (const region of getRegions()) {
    const layers: CoverLayer[] = []
    for (const view of views) {
      const cover = view.style.cover.find(c => c.region === region.key)
      if (!cover) continue
      const values = effectiveCover(cover, view.part, view.style, view.material, getTuning())
      layers.push({
        partId: view.part.id,
        layer: cover.layer ?? view.part.layer,
        order: view.part.order,
        coverage: cover.coverage,
        transparency: values.transparency,
        silhouette: values.silhouette,
      })
    }
    regions.push({ region, layers })
  }

  const value = { views, regions }
  cache.set(charId, { revision, value })
  return value
}
