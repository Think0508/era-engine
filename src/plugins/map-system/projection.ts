import type { LoadedMod } from '../../core/mod-types'
import type { CharacterEntity, LocationData } from '../../core/types'
import { gameContext } from '../../core/game-context'
import type { CompiledMap, PlaceDef } from './model'
import { getMapWorld } from './load'

/** 过渡投影：只由 map-system 的 post-definition validator 调用；下一子计划移除。 */
export function projectLegacyLocations(mod: LoadedMod, map: CompiledMap): void {
  mod.locations = map.catalog.placeMap as unknown as ReadonlyMap<string, LocationData>
}

export function toLocationData(place: PlaceDef): LocationData {
  return { id: place.id, name: place.name, parent: place.parent, type: place.type, tags: [...place.tags] }
}

/**
 * 派生 gameContext.location（只读视图）。
 * - 旅行/离线 → null（明确无位置）
 * - current_location === null → null（明确无位置）
 * - current_location === undefined/missing → undefined（允许 Task 6 前 legacy 位置缝回退）
 * - 未知 place → undefined（允许 legacy 回退；Task 6 收紧为 null）
 */
export function resolveContextLocation(player: CharacterEntity | null): LocationData | null | undefined {
  if (!player) return undefined
  if (player.sp_flag?.offline || player.travel) return null
  if (player.current_location === undefined) return undefined
  if (player.current_location === null) return null
  if (typeof player.current_location !== 'string' || player.current_location.length === 0) return null
  const place = getMapWorld()?.catalog.getPlace(player.current_location)
  if (!place) return undefined
  return toLocationData(place)
}

export function registerMapLocationResolver(): void {
  gameContext.registerLocationResolver(resolveContextLocation)
}
