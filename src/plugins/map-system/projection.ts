import type { LoadedMod } from '../../core/mod-types'
import type { LocationData } from '../../core/types'
import type { CompiledMap } from './model'

/** 过渡投影：只由 map-system 的 post-definition validator 调用；下一子计划移除。 */
export function projectLegacyLocations(mod: LoadedMod, map: CompiledMap): void {
  mod.locations = map.catalog.placeMap as unknown as ReadonlyMap<string, LocationData>
}
