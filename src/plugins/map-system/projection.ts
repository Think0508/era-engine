import type { LoadedMod } from '../../core/mod-types'
import type { CharacterEntity, LocationData } from '../../core/types'
import { gameContext } from '../../core/game-context'
import type { CompiledMap, PlaceDef } from './model'
import { getMapWorld } from './load'

/** 过渡投影：只由 map-system 的 post-definition validator 调用；下一子计划移除。 */
export function projectLegacyLocations(mod: LoadedMod, map: CompiledMap): void {
  mod.locations = map.catalog.placeMap as unknown as ReadonlyMap<string, LocationData>
}

const projectionCache = new Map<string, LocationData>()

export function toLocationData(place: PlaceDef): LocationData {
  return { id: place.id, name: place.name, parent: place.parent, type: place.type, tags: [...place.tags] }
}

export function resolveContextLocation(player: CharacterEntity | null): LocationData | null | undefined {
  if (!player) return undefined
  if (player.sp_flag?.offline || player.travel) return null
  const id = typeof player.current_location === 'string' ? player.current_location : null
  if (!id) return null
  const place = getMapWorld()?.catalog.getPlace(id)
  if (!place) return undefined // Task 6 收紧为 null 并移除 legacy 回退
  let cached = projectionCache.get(place.id)
  if (!cached || cached.name !== place.name || cached.parent !== place.parent || cached.type !== place.type) {
    cached = toLocationData(place)
    projectionCache.set(place.id, cached)
  }
  return cached
}

export function registerMapLocationResolver(): void {
  gameContext.registerLocationResolver(resolveContextLocation)
}
