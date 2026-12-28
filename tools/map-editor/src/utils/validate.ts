import { conditionEngine } from '../../../../src/core/condition-engine'
import { compileMap } from '../../../../src/plugins/map-system/compile'
import { validateNavigationCondition } from '../../../../src/plugins/map-system/conditions'
import type { MapDiagnostic } from '../../../../src/plugins/map-system/model'
import { validateMapPremises } from '../../../../src/plugins/map-system/validate'
import { exportToToml } from './tomlExport'
import type { MapNode } from '../types/node'
import type { MapEdge } from '../types/edge'

export interface ValidationResult {
  errors: string[]
  warnings: string[]
}

function formatDiagnostic(diagnostic: MapDiagnostic): string {
  return `${diagnostic.file} ${diagnostic.path}：${diagnostic.message}（修复：${diagnostic.suggestion}）`
}

export async function validateMap(
  nodes: MapNode[],
  edges: MapEdge[],
  layoutFiles: Record<string, string> = {},
): Promise<ValidationResult> {
  const exported = await exportToToml(nodes, edges)
  const raw: Record<string, string> = {}
  for (const [relative, content] of Object.entries(exported.files)) {
    raw[`/mods/editor/${relative}`] = content
  }
  for (const [layoutId, content] of Object.entries(layoutFiles)) {
    raw[`/mods/editor/maps/layout/${layoutId}.toml`] = content
  }
  const result = compileMap(raw, 'editor', {
    validateCondition: (expression) => {
      const check = validateNavigationCondition(expression)
      return {
        ok: check.ok,
        message: check.ok ? undefined : (check.error ?? `未知条件字段：${check.unknown.join('、')}`),
        suggestion: '导航条件只使用 traveler/origin/destination/game.time/player 字段',
      }
    },
  })
  const premiseIssues = validateMapPremises(result.map, new Set(conditionEngine.getRegisteredPremiseIds()))
  const diagnostics = [...result.diagnostics, ...premiseIssues]
  return {
    errors: diagnostics.filter((d) => d.severity === 'error').map(formatDiagnostic),
    warnings: diagnostics.filter((d) => d.severity === 'warning').map(formatDiagnostic),
  }
}
