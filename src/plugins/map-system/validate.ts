// 地图定义后的前提校验（owner: map-system）。
// 编译阶段只校验条件表达式语法与字段；前提注册发生在插件 onEnable/plugins_loaded，
// 因此未注册前提统一延迟到 game:plugins_loaded 由本模块报告。
import { inspectCondition } from '../../core/condition-engine'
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
