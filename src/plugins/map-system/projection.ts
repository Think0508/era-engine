// 地图目录 → 只读地点实体投影与派生 gameContext.location（owner: map-system）。
// 地点实体池只服务实体查询；唯一地点事实来源仍是 CompiledMap.catalog 与角色位置字段。
import type { CharacterEntity, EntityData, LocationData } from '../../core/types'
import { entitySystem } from '../../core/entity-system'
import { gameContext } from '../../core/game-context'
import type { MapCatalog } from './catalog'
import type { PlaceDef } from './model'
import { getMapWorld } from './load'

export function toLocationData(place: PlaceDef): LocationData {
  return { id: place.id, name: place.name, parent: place.parent, type: place.type, tags: [...place.tags] }
}

/**
 * 派生 gameContext.location（只读视图）。
 * - 旅行/离线 → null
 * - current_location 缺失/null/非字符串/未知 place → null
 */
export function resolveContextLocation(player: CharacterEntity | null): LocationData | null {
  if (!player) return null
  if (player.sp_flag?.offline || player.travel) return null
  const id = typeof player.current_location === 'string' ? player.current_location : null
  if (!id) return null
  const place = getMapWorld()?.catalog.getPlace(id)
  return place ? toLocationData(place) : null
}

/**
 * 将目录中的 place 同步到 entitySystem 地点实体池（只读投影）。
 * 保留外部测试预注册的非目录地点；目录中地点不存在则注册，已存在则以目录为准更新。
 */
export function syncLocationEntities(catalog: MapCatalog | undefined): void {
  if (!catalog) return
  for (const place of catalog.placeMap.values()) {
    const current = entitySystem.get('location', place.id)
    if (!current) {
      entitySystem.register('location', place.id, JSON.parse(JSON.stringify(toLocationData(place))) as EntityData)
    } else {
      const target = current as any
      target.id = place.id
      target.name = place.name
      target.parent = place.parent
      target.type = place.type
      target.tags = [...place.tags]
    }
  }
}

export function registerMapLocationResolver(): void {
  gameContext.registerLocationResolver(resolveContextLocation)
}
