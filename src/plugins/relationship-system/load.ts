// 关系定义加载：relationship.toml（插件默认层 + mod 定义层）与作者层初始数据编译。
import { createLoadMerged } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { LoadedMod, RawTomlMap } from '../../core/mod-types'
import { compileRelationshipSeed } from './authoring'
import type {
  ActDef,
  AgreementTypeDef,
  AxisDef,
  MetricDef,
  RelationshipData,
  RelationshipSeed,
  RelationshipDefinitions,
  RelationshipPresetDef,
  RoleAddress,
  RoleDef,
} from './types'

export const RELATIONSHIP_SCHEMA_VERSION = 1

const ID_RE = /^[A-Za-z][A-Za-z0-9_-]*$/
const AXIS_RESERVED = new Set(['role', 'consent', 'agreement'])
const REQUIRED_AXES: Array<{ id: string; kind: 'gauge' | 'ledger' }> = [
  { id: 'affection', kind: 'gauge' },
  { id: 'desire', kind: 'gauge' },
  { id: 'grudge', kind: 'gauge' },
  { id: 'favor', kind: 'ledger' },
]
const AXIS_KEYS = new Set(['name', 'kind', 'min', 'max', 'default', 'description'])
const ROLE_KEYS = new Set(['name', 'category', 'address', 'description'])
const METRIC_KEYS = new Set(['name', 'kind', 'description'])
const ACT_KEYS = new Set(['name', 'description'])
const AGREEMENT_TYPE_KEYS = new Set(['name', 'description'])
const PRESET_KEYS = new Set(['axes', 'roles', 'description'])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function requireObject(value: unknown, file: string, label: string): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new Error(`${file}: ${label} 必须是表（对象）`)
  }
  return value
}

function requireString(value: unknown, file: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${file}: ${label} 必须是非空字符串`)
  }
  return value.trim()
}

function requireId(value: unknown, file: string, label: string): string {
  const id = requireString(value, file, label)
  if (!ID_RE.test(id)) {
    throw new Error(`${file}: ${label} '${id}' 非法（只允许字母开头，含字母/数字/下划线/连字符）`)
  }
  return id
}

function rejectUnknownKeys(obj: Record<string, unknown>, allowed: Set<string>, file: string, label: string): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new Error(`${file}: ${label} 含未知字段 '${key}'（允许：${[...allowed].join('/')}）`)
    }
  }
}

function validateAxis(value: unknown, id: string, file: string): AxisDef {
  const raw = requireObject(value, file, `axes.${id}`)
  rejectUnknownKeys(raw, AXIS_KEYS, file, `axes.${id}`)
  if (AXIS_RESERVED.has(id)) {
    throw new Error(`${file}: 轴 ID '${id}' 是保留字（role/consent/agreement 不可用作轴 ID）`)
  }
  const name = requireString(raw.name, file, `axes.${id}.name`)
  const kind = raw.kind
  if (kind !== 'gauge' && kind !== 'ledger') {
    throw new Error(`${file}: axes.${id}.kind 必须是 gauge 或 ledger`)
  }
  if (!isFiniteNumber(raw.default)) {
    throw new Error(`${file}: axes.${id}.default 必须是有限数字`)
  }
  const def: AxisDef = { name, kind, default: raw.default }
  if (raw.description !== undefined) {
    def.description = requireString(raw.description, file, `axes.${id}.description`)
  }
  if (kind === 'gauge') {
    if (!isFiniteNumber(raw.min) || !isFiniteNumber(raw.max)) {
      throw new Error(`${file}: axes.${id}（gauge）必须提供数字 min 与 max`)
    }
    if (raw.min >= raw.max) {
      throw new Error(`${file}: axes.${id} 的 min 必须小于 max`)
    }
    if (raw.default < raw.min || raw.default > raw.max) {
      throw new Error(`${file}: axes.${id}.default 必须在 ${raw.min}..${raw.max} 内`)
    }
    def.min = raw.min
    def.max = raw.max
  } else {
    if (raw.min !== undefined || raw.max !== undefined) {
      throw new Error(`${file}: axes.${id}（ledger）不能声明 min/max`)
    }
  }
  return def
}

function validateAddress(value: unknown, file: string, label: string): string | RoleAddress {
  if (typeof value === 'string') return requireString(value, file, label)
  const raw = requireObject(value, file, label)
  rejectUnknownKeys(raw, new Set(['male', 'female']), file, label)
  const address: RoleAddress = {}
  if (raw.male !== undefined) address.male = requireString(raw.male, file, `${label}.male`)
  if (raw.female !== undefined) address.female = requireString(raw.female, file, `${label}.female`)
  if (Object.keys(address).length === 0) {
    throw new Error(`${file}: ${label} 至少需要 male 或 female`)
  }
  return address
}

function validateRole(value: unknown, id: string, file: string): RoleDef {
  const raw = requireObject(value, file, `roles.${id}`)
  rejectUnknownKeys(raw, ROLE_KEYS, file, `roles.${id}`)
  const def: RoleDef = { name: requireString(raw.name, file, `roles.${id}.name`) }
  if (raw.category !== undefined) def.category = requireString(raw.category, file, `roles.${id}.category`)
  if (raw.address !== undefined) def.address = validateAddress(raw.address, file, `roles.${id}.address`)
  if (raw.description !== undefined) def.description = requireString(raw.description, file, `roles.${id}.description`)
  return def
}

function validateMetric(value: unknown, id: string, file: string): MetricDef {
  const raw = requireObject(value, file, `metrics.${id}`)
  rejectUnknownKeys(raw, METRIC_KEYS, file, `metrics.${id}`)
  const name = requireString(raw.name, file, `metrics.${id}.name`)
  const kind = raw.kind ?? 'count'
  if (kind !== 'count' && kind !== 'amount') {
    throw new Error(`${file}: metrics.${id}.kind 必须是 count 或 amount`)
  }
  const def: MetricDef = { name, kind }
  if (raw.description !== undefined) def.description = requireString(raw.description, file, `metrics.${id}.description`)
  return def
}

function validateNamed(value: unknown, id: string, file: string, section: string, keys: Set<string>): ActDef {
  const raw = requireObject(value, file, `${section}.${id}`)
  rejectUnknownKeys(raw, keys, file, `${section}.${id}`)
  const def: ActDef = { name: requireString(raw.name, file, `${section}.${id}.name`) }
  if (raw.description !== undefined) def.description = requireString(raw.description, file, `${section}.${id}.description`)
  return def
}

function validatePreset(value: unknown, id: string, file: string, axes: Record<string, AxisDef>, roles: Record<string, RoleDef>): RelationshipPresetDef {
  const raw = requireObject(value, file, `presets.${id}`)
  rejectUnknownKeys(raw, PRESET_KEYS, file, `presets.${id}`)
  const preset: RelationshipPresetDef = {}
  if (raw.description !== undefined) preset.description = requireString(raw.description, file, `presets.${id}.description`)
  if (raw.axes !== undefined) {
    const rawAxes = requireObject(raw.axes, file, `presets.${id}.axes`)
    preset.axes = {}
    for (const [axis, val] of Object.entries(rawAxes)) {
      const def = axes[axis]
      if (!def) {
        throw new Error(`${file}: presets.${id}.axes 引用了未定义轴 '${axis}'`)
      }
      validateAxisValue(def, val, file, `presets.${id}.axes.${axis}`)
      preset.axes[axis] = val as number
    }
  }
  if (raw.roles !== undefined) {
    if (!Array.isArray(raw.roles)) {
      throw new Error(`${file}: presets.${id}.roles 必须是角色 ID 数组`)
    }
    preset.roles = []
    for (let i = 0; i < raw.roles.length; i++) {
      const roleId = requireString(raw.roles[i], file, `presets.${id}.roles[${i}]`)
      if (!roles[roleId]) {
        throw new Error(`${file}: presets.${id}.roles 引用了未定义角色 '${roleId}'`)
      }
      if (preset.roles.includes(roleId)) {
        throw new Error(`${file}: presets.${id}.roles 重复声明 '${roleId}'`)
      }
      preset.roles.push(roleId)
    }
  }
  return preset
}

export function validateAxisValue(def: AxisDef, value: unknown, file: string, label: string): void {
  if (!isFiniteNumber(value)) {
    throw new Error(`${file}: ${label} 必须是有限数字`)
  }
  if (def.kind === 'gauge' && (value < (def.min as number) || value > (def.max as number))) {
    throw new Error(`${file}: ${label} = ${value} 超出范围 ${def.min}..${def.max}`)
  }
}

export function loadRelationshipDefinitions(rawTomlMap: RawTomlMap, modName: string): RelationshipDefinitions {
  const file = `mods/${modName}/definitions/relationship.toml`
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  // 顶层标量走 skipDeepMerge（deepMerge 只适用于对象 section）；后读的 mod 层覆盖默认层。
  const schemaHolder = loadMerged<{ schema_version?: unknown }>('relationship.toml', 'schema_version', true)
  const schemaVersion = schemaHolder?.schema_version
  if (schemaVersion !== RELATIONSHIP_SCHEMA_VERSION) {
    throw new Error(
      `${file}: schema_version 必须为 ${RELATIONSHIP_SCHEMA_VERSION}（实际：${String(schemaVersion ?? '缺失')}）`,
    )
  }

  const rawAxes = requireObject(loadMerged<unknown>('relationship.toml', 'axes') ?? {}, file, 'axes')
  const axes: Record<string, AxisDef> = {}
  for (const [id, value] of Object.entries(rawAxes)) {
    requireId(id, file, 'axes 的 ID')
    axes[id] = validateAxis(value, id, file)
  }
  for (const required of REQUIRED_AXES) {
    if (!axes[required.id]) {
      throw new Error(`${file}: 缺少核心轴 '${required.id}'`)
    }
    if (axes[required.id].kind !== required.kind) {
      throw new Error(`${file}: 核心轴 '${required.id}' 的 kind 必须是 ${required.kind}`)
    }
  }

  const rawRoles = requireObject(loadMerged<unknown>('relationship.toml', 'roles') ?? {}, file, 'roles')
  const roles: Record<string, RoleDef> = {}
  for (const [id, value] of Object.entries(rawRoles)) {
    requireId(id, file, 'roles 的 ID')
    roles[id] = validateRole(value, id, file)
  }

  const rawMetrics = requireObject(loadMerged<unknown>('relationship.toml', 'metrics') ?? {}, file, 'metrics')
  const metrics: Record<string, MetricDef> = {}
  for (const [id, value] of Object.entries(rawMetrics)) {
    requireId(id, file, 'metrics 的 ID')
    metrics[id] = validateMetric(value, id, file)
  }

  const rawActs = requireObject(loadMerged<unknown>('relationship.toml', 'acts') ?? {}, file, 'acts')
  const acts: Record<string, ActDef> = {}
  for (const [id, value] of Object.entries(rawActs)) {
    requireId(id, file, 'acts 的 ID')
    acts[id] = validateNamed(value, id, file, 'acts', ACT_KEYS)
  }

  const rawAgreementTypes = requireObject(
    loadMerged<unknown>('relationship.toml', 'agreement_types') ?? {},
    file,
    'agreement_types',
  )
  const agreementTypes: Record<string, AgreementTypeDef> = {}
  for (const [id, value] of Object.entries(rawAgreementTypes)) {
    requireId(id, file, 'agreement_types 的 ID')
    agreementTypes[id] = validateNamed(value, id, file, 'agreement_types', AGREEMENT_TYPE_KEYS) as AgreementTypeDef
  }

  const rawPresets = requireObject(loadMerged<unknown>('relationship.toml', 'presets') ?? {}, file, 'presets')
  const presets: Record<string, RelationshipPresetDef> = {}
  for (const [id, value] of Object.entries(rawPresets)) {
    requireId(id, file, 'presets 的 ID')
    presets[id] = validatePreset(value, id, file, axes, roles)
  }

  return { axes, roles, metrics, acts, agreementTypes, presets }
}

export function loadRelationshipData(
  rawTomlMap: RawTomlMap,
  mod: LoadedMod,
  modName: string,
): RelationshipData {
  const definitions = loadRelationshipDefinitions(rawTomlMap, modName)
  const knownCharacters = new Set(mod.entities.get('character')?.keys() ?? [])
  const seed = compileRelationshipSeed(rawTomlMap, modName, definitions, knownCharacters)
  return { definitions, seed }
}

export function getRelationshipData(): RelationshipData {
  const data = getDefinition<RelationshipData>('relationship')
  if (!data) throw new Error('relationship 定义尚未加载（缺少 relationship.toml）')
  return data
}

export function getRelationshipDefinitions(): RelationshipDefinitions {
  return getRelationshipData().definitions
}

export function getRelationshipSeed(): RelationshipSeed {
  return getRelationshipData().seed
}
