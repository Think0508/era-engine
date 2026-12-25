import { createLoadMerged } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import type { TraitDefinitions, TraitRoleDef, TraitSampling, TraitSamplingMarginal } from './types'

const ALLOWED_ROLE_KEYS = new Set(['min', 'max', 'attr'])

export function loadTraitDefinitions(rawTomlMap: RawTomlMap, modName: string): TraitDefinitions {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const roles = loadMerged<Record<string, TraitRoleDef>>('trait.toml', 'roles') ?? {}
  for (const [role, def] of Object.entries(roles)) {
    if (!def || typeof def !== 'object' || Array.isArray(def)) {
      throw new Error(`trait.toml: roles."${role}" 的 min/max 非法（需有限数字且 min <= max）`)
    }
    for (const key of Object.keys(def)) {
      if (!ALLOWED_ROLE_KEYS.has(key)) {
        throw new Error(`trait.toml: roles."${role}" 含未知字段 '${key}'（仅允许 min/max/attr）`)
      }
    }
    if (typeof def.min !== 'number' || typeof def.max !== 'number'
      || !Number.isFinite(def.min) || !Number.isFinite(def.max) || def.min > def.max) {
      throw new Error(`trait.toml: roles."${role}" 的 min/max 非法（需有限数字且 min <= max）`)
    }
    if ('attr' in def) {
      const attr: unknown = (def as { attr?: unknown }).attr
      if (typeof attr !== 'string' || attr.trim() === '') {
        throw new Error(`trait.toml: roles."${role}" 的 attr 非法（需非空字符串）`)
      }
      def.attr = attr.trim()
    }
  }
  const sampling = loadSampling(loadMerged)
  return sampling ? { roles, sampling } : { roles }
}

function loadSampling(loadMerged: ReturnType<typeof createLoadMerged>): TraitSampling | undefined {
  const traitsRaw = loadMerged<Record<string, any>>('trait-copula.toml', 'traits')
  const corrRaw = loadMerged<Record<string, any>>('trait-copula.toml', 'correlation')
  if (traitsRaw === undefined && corrRaw === undefined) return undefined
  if (!traitsRaw || !corrRaw) {
    throw new Error('trait-copula.toml: 必须同时提供 [traits] 与 [correlation]')
  }
  const order = corrRaw.order
  if (!Array.isArray(order) || !order.length || order.some((t: unknown) => typeof t !== 'string')) {
    throw new Error('trait-copula.toml: correlation.order 必须是非空字符串数组')
  }
  if (new Set(order).size !== order.length) {
    throw new Error('trait-copula.toml: correlation.order 有重复角色')
  }
  const matrix = corrRaw.matrix
  if (!Array.isArray(matrix) || matrix.length !== order.length) {
    throw new Error(`trait-copula.toml: correlation.matrix 必须是 ${order.length}×${order.length}`)
  }
  const n = order.length
  for (let i = 0; i < n; i += 1) {
    const row = matrix[i]
    if (!Array.isArray(row) || row.length !== n || row.some((v: unknown) => typeof v !== 'number' || !Number.isFinite(v))) {
      throw new Error(`trait-copula.toml: correlation.matrix 第 ${i + 1} 行非法`)
    }
    if (Math.abs(row[i] - 1) > 1e-3) {
      throw new Error(`trait-copula.toml: correlation.matrix 对角线必须为 1（第 ${i + 1} 行）`)
    }
    for (let j = 0; j < n; j += 1) {
      if (Math.abs(row[j] - matrix[j][i]) > 1e-3) {
        throw new Error(`trait-copula.toml: correlation.matrix 不对称（${i + 1},${j + 1}）`)
      }
    }
  }
  const traits: Record<string, TraitSamplingMarginal> = {}
  for (const role of order) {
    const raw = (traitsRaw as Record<string, any>)[role]
    if (!raw || typeof raw.mean !== 'number' || typeof raw.std !== 'number'
      || !Number.isFinite(raw.mean) || !Number.isFinite(raw.std) || raw.std <= 0) {
      throw new Error(`trait-copula.toml: traits.${role} 需要有限 mean 与正数 std`)
    }
    traits[role] = { mean: raw.mean, std: raw.std }
  }
  return { order, traits, correlation: matrix as number[][] }
}

export function getTraitDefinitions(): TraitDefinitions {
  const defs = getDefinition<TraitDefinitions>('trait')
  if (!defs) throw new Error('trait 定义尚未加载（缺少 trait.toml）')
  return defs
}
