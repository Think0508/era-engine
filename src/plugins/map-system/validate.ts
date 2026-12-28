// 地图定义后的前提校验（owner: map-system）。
// 编译阶段只校验条件表达式语法与字段；前提注册发生在插件 onEnable/plugins_loaded，
// 因此未注册前提统一延迟到 game:plugins_loaded 由本模块报告。
import { inspectCondition } from '../../core/condition-engine'
import { getDefinition } from '../../core/definition-registry'
import type { LoadedMod } from '../../core/mod-types'
import { validateNavigationCondition } from './conditions'
import type { CompiledMap, MapDiagnostic } from './model'

export function validateMapPremises(map: CompiledMap, registeredPremiseIds: ReadonlySet<string>): MapDiagnostic[] {
  const issues: MapDiagnostic[] = []
  const check = (expression: string | undefined, file: string, path: string): void => {
    if (!expression) return
    for (const premiseId of inspectCondition(expression, { scopes: ['traveler', 'origin', 'destination'] }).premises) {
      if (registeredPremiseIds.has(premiseId.toLowerCase())) continue
      issues.push({
        severity: 'error',
        file,
        path,
        message: `条件引用了未注册前提 '${premiseId}'`,
        suggestion: `注册前提 '${premiseId}' 或修正条件中的前提名`,
      })
    }
  }
  for (const place of map.catalog.placeMap.values()) {
    check(place.accessCondition, place.file, `places.${place.id}.access_condition`)
  }
  for (const edge of map.graph.edges()) {
    check(edge.condition, edge.file, `edges.${edge.id}.condition`)
  }
  return issues
}

/** 定义后完整条件校验：字段注册表与前提均此时（game:plugins_loaded）已就绪。 */
export function validateMapConditions(map: CompiledMap, registeredPremiseIds: ReadonlySet<string>): MapDiagnostic[] {
  const issues = validateMapPremises(map, registeredPremiseIds)
  const checkFields = (expression: string | undefined, file: string, path: string): void => {
    if (!expression) return
    const check = validateNavigationCondition(expression)
    if (check.ok) return
    if (check.error) {
      issues.push({
        severity: 'error',
        file,
        path,
        message: check.error,
        suggestion: '修正条件表达式语法或改用 traveler/origin/destination/game.time/player 域',
      })
      return
    }
    issues.push({
      severity: 'error',
      file,
      path,
      message: `条件引用了未注册字段：${check.unknown.join('、')}`,
      suggestion: '检查字段路径拼写；插件条件字段需对应插件已启用并注册',
    })
  }
  for (const place of map.catalog.placeMap.values()) {
    checkFields(place.accessCondition, place.file, `places.${place.id}.access_condition`)
  }
  for (const edge of map.graph.edges()) {
    checkFields(edge.condition, edge.file, `edges.${edge.id}.condition`)
  }
  return issues
}

export function validateMapPlaceReferences(mod: LoadedMod, modName: string): MapDiagnostic[] {
  const map = getDefinition<CompiledMap>('map_world')
  if (!map || map.catalog.placeMap.size === 0) return []
  const placeMap = map.catalog.placeMap
  const issues: MapDiagnostic[] = []
  const reportMissing = (
    file: string,
    path: string,
    placeId: string,
    context: string,
  ): void => {
    issues.push({
      severity: 'error',
      file,
      path,
      message: `${context} 引用了不存在的 place '${placeId}'`,
      suggestion: `将引用改为 maps/places/*.toml 中已声明的 place id，或在 maps/places/ 中补充该地点`,
    })
  }

  if (mod.startingLocation !== undefined && !placeMap.has(mod.startingLocation)) {
    reportMissing(
      `/mods/${modName}/meta.toml`,
      'meta.starting_location',
      mod.startingLocation,
      'starting_location',
    )
  }

  const characters = mod.entities.get('character')
  if (characters) {
    for (const [charId, raw] of characters) {
      const homes = (raw as any)?.behavior?.home_locations
      if (!homes || typeof homes !== 'object') continue
      for (const placeId of Object.keys(homes)) {
        if (placeMap.has(placeId)) continue
        reportMissing(
          `/mods/${modName}/characters/`,
          `character.${charId}.behavior.home_locations.${placeId}`,
          placeId,
          `角色 '${charId}' 的 home_locations`,
        )
      }
    }
  }

  const workTypes = getDefinition<Record<string, { place?: string }>>('ai_work_type') ?? {}
  for (const [workId, def] of Object.entries(workTypes)) {
    const placeId = def?.place
    if (typeof placeId !== 'string' || placeId === '' || placeMap.has(placeId)) continue
    reportMissing(
      `/mods/${modName}/definitions/ai-work.toml`,
      `work_types.${workId}.place`,
      placeId,
      `work_type '${workId}'`,
    )
  }

  const entertainmentTypes = getDefinition<Record<string, { place?: string }>>('ai_entertainment_type') ?? {}
  for (const [entId, def] of Object.entries(entertainmentTypes)) {
    const placeId = def?.place
    if (typeof placeId !== 'string' || placeId === '' || placeMap.has(placeId)) continue
    reportMissing(
      `/mods/${modName}/definitions/ai-entertainment.toml`,
      `entertainment_types.${entId}.place`,
      placeId,
      `entertainment_type '${entId}'`,
    )
  }

  return issues
}
