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

export interface PlaceReferenceData {
  modName: string
  placeIds: ReadonlySet<string>
  startingLocation: string | null | undefined
  characters: ReadonlyArray<{ file: string; id: string; homeLocations: Record<string, unknown> | null }>
  workTypes: ReadonlyArray<{ file: string; id: string; place?: string }>
  entertainmentTypes: ReadonlyArray<{ file: string; id: string; place?: string }>
}

/** 纯地点引用校验：运行时包装器与 Map Studio 无头校验共用同一套规则。 */
export function validateMapPlaceReferenceData(data: PlaceReferenceData): MapDiagnostic[] {
  if (data.placeIds.size === 0) return []
  const issues: MapDiagnostic[] = []
  const report = (file: string, path: string, placeId: string, context: string): void => {
    issues.push({
      severity: 'error',
      file,
      path,
      message: `${context} 引用了不存在的 place '${placeId}'`,
      suggestion: `将引用改为 maps/places/*.toml 中已声明的 place id，或在 maps/places/ 中补充该地点`,
    })
  }
  if (data.startingLocation !== undefined && data.startingLocation !== null && !data.placeIds.has(data.startingLocation)) {
    report(`/mods/${data.modName}/meta.toml`, 'meta.starting_location', data.startingLocation, 'starting_location')
  }
  for (const character of data.characters) {
    for (const placeId of Object.keys(character.homeLocations ?? {})) {
      if (!data.placeIds.has(placeId)) {
        report(
          character.file,
          `character.${character.id}.behavior.home_locations.${placeId}`,
          placeId,
          `角色 '${character.id}' 的 home_locations`,
        )
      }
    }
  }
  for (const work of data.workTypes) {
    if (typeof work.place === 'string' && work.place !== '' && !data.placeIds.has(work.place)) {
      report(work.file, `work_types.${work.id}.place`, work.place, `work_type '${work.id}'`)
    }
  }
  for (const ent of data.entertainmentTypes) {
    if (typeof ent.place === 'string' && ent.place !== '' && !data.placeIds.has(ent.place)) {
      report(ent.file, `entertainment_types.${ent.id}.place`, ent.place, `entertainment_type '${ent.id}'`)
    }
  }
  return issues
}

function recordField(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined
  return (value as Record<string, unknown>)[key]
}

export function validateMapPlaceReferences(mod: LoadedMod, modName: string): MapDiagnostic[] {
  const map = getDefinition<CompiledMap>('map_world')
  if (!map || map.catalog.placeMap.size === 0) return []

  const characters: Array<PlaceReferenceData['characters'][number]> = []
  const rawCharacters = mod.entities.get('character')
  if (rawCharacters) {
    for (const [charId, raw] of rawCharacters) {
      const homes = recordField(recordField(raw, 'behavior'), 'home_locations')
      if (!homes || typeof homes !== 'object') continue
      characters.push({
        file: `/mods/${modName}/characters/`,
        id: charId,
        homeLocations: homes as Record<string, unknown>,
      })
    }
  }

  const workTypes: Array<PlaceReferenceData['workTypes'][number]> = []
  const workDefs = getDefinition<Record<string, { place?: string }>>('ai_work_type') ?? {}
  for (const [workId, def] of Object.entries(workDefs)) {
    workTypes.push({
      file: `/mods/${modName}/definitions/ai-work.toml`,
      id: workId,
      ...(typeof def?.place === 'string' ? { place: def.place } : {}),
    })
  }

  const entertainmentTypes: Array<PlaceReferenceData['entertainmentTypes'][number]> = []
  const entertainmentDefs = getDefinition<Record<string, { place?: string }>>('ai_entertainment_type') ?? {}
  for (const [entId, def] of Object.entries(entertainmentDefs)) {
    entertainmentTypes.push({
      file: `/mods/${modName}/definitions/ai-entertainment.toml`,
      id: entId,
      ...(typeof def?.place === 'string' ? { place: def.place } : {}),
    })
  }

  return validateMapPlaceReferenceData({
    modName,
    placeIds: new Set(map.catalog.placeMap.keys()),
    startingLocation: mod.startingLocation,
    characters,
    workTypes,
    entertainmentTypes,
  })
}
