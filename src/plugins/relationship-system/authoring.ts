// 初始关系数据的作者层编译器。
// 作者写的是「角色中心的声明」（stances/<id>.toml + shared.toml），
// 编译后得到与运行时同形的 SeedStance / SeedPair / SeedAgreement；
// 预设与 mutual 只存在于作者层，绝不进入运行时记录。
import { parseFile } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'
import type {
  ConsentPolicy,
  RelationshipDefinitions,
  RelationshipSeed,
  SeedAgreement,
  SeedPair,
  SeedStance,
} from './types'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fail(file: string, message: string): never {
  throw new Error(`${file}: ${message}`)
}

function requireNonEmpty(value: unknown, file: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(file, `${label} 必须是非空字符串`)
  }
  return value.trim()
}

function requireCharacter(id: unknown, file: string, label: string, known: Set<string>): string {
  const charId = requireNonEmpty(id, file, label)
  if (!known.has(charId)) {
    fail(file, `${label} 引用了不存在的角色 '${charId}'（检查角色 ID / 是否已由角色卡加载）`)
  }
  return charId
}

function requireDistinctPair(value: unknown, file: string, label: string, known: Set<string>): [string, string] {
  if (!Array.isArray(value) || value.length !== 2) {
    fail(file, `${label} 必须是恰好两个角色 ID 的数组`)
  }
  const a = requireCharacter(value[0], file, `${label}[0]`, known)
  const b = requireCharacter(value[1], file, `${label}[1]`, known)
  if (a === b) fail(file, `${label} 的两个角色不能相同（'${a}'）`)
  return [a, b]
}

function validateAxisValue(
  definitions: RelationshipDefinitions,
  axisId: string,
  value: unknown,
  file: string,
  label: string,
): number {
  const def = definitions.axes[axisId]
  if (!def) fail(file, `${label} 引用了未定义的关系轴 '${axisId}'`)
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(file, `${label} 必须是有限数字`)
  }
  if (def.kind === 'gauge' && (value < (def.min as number) || value > (def.max as number))) {
    fail(file, `${label} = ${value} 超出轴 '${axisId}' 的范围 ${def.min}..${def.max}`)
  }
  return value
}

function validateMetricValue(
  definitions: RelationshipDefinitions,
  metricId: string,
  value: unknown,
  file: string,
  label: string,
): number {
  const def = definitions.metrics[metricId]
  if (!def) fail(file, `${label} 引用了未定义指标 '${metricId}'`)
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    fail(file, `${label} 必须是非负有限数字`)
  }
  if (def.kind === 'count' && !Number.isInteger(value)) {
    fail(file, `${label} 是计数指标，必须是整数`)
  }
  return value
}

function validatePreset(
  definitions: RelationshipDefinitions,
  presetId: string,
  file: string,
  label: string,
) {
  const preset = definitions.presets[presetId]
  if (!preset) fail(file, `${label} 引用了未定义预设 '${presetId}'`)
  return preset
}

interface StanceDraft {
  actorId: string
  targetId: string
  values: Record<string, number>
  roles: Set<string>
  consents: Record<string, ConsentPolicy>
}

function stanceKey(actorId: string, targetId: string): string {
  return JSON.stringify([actorId, targetId])
}

function ensureDraft(drafts: Map<string, StanceDraft>, actorId: string, targetId: string): StanceDraft {
  const key = stanceKey(actorId, targetId)
  let draft = drafts.get(key)
  if (!draft) {
    draft = { actorId, targetId, values: {}, roles: new Set(), consents: {} }
    drafts.set(key, draft)
  }
  return draft
}

function applyPreset(
  draft: StanceDraft,
  presetId: string,
  definitions: RelationshipDefinitions,
  file: string,
  label: string,
): void {
  const preset = validatePreset(definitions, presetId, file, label)
  for (const [axisId, value] of Object.entries(preset.axes ?? {})) {
    draft.values[axisId] = value
  }
  for (const roleId of preset.roles ?? []) {
    draft.roles.add(roleId)
  }
}

const STANCE_RESERVED = new Set(['preset', 'roles', 'consents'])

function parseStanceFile(
  actorId: string,
  file: string,
  data: Record<string, unknown>,
  definitions: RelationshipDefinitions,
  known: Set<string>,
  drafts: Map<string, StanceDraft>,
): void {
  for (const key of Object.keys(data)) {
    if (key !== 'to') fail(file, `未知顶层字段 '${key}'（角色文件只允许 [to.<目标ID>] 段）`)
  }
  if (data.to === undefined) return
  if (!isPlainObject(data.to)) fail(file, '[to] 必须是表（对象）')

  for (const [targetIdRaw, rawEntry] of Object.entries(data.to)) {
    const targetId = requireCharacter(targetIdRaw, file, `[to.${targetIdRaw}] 目标`, known)
    if (targetId === actorId) fail(file, `[to.${targetId}] 不能指向角色自身`)
    const entry = isPlainObject(rawEntry)
      ? rawEntry
      : fail(file, `[to.${targetId}] 必须是表（对象）`)
    const label = `[to.${targetId}]`
    const draft = ensureDraft(drafts, actorId, targetId)

    if (entry.preset !== undefined) {
      const presetId = requireNonEmpty(entry.preset, file, `${label}.preset`)
      applyPreset(draft, presetId, definitions, file, `${label}.preset`)
    }

    for (const [key, value] of Object.entries(entry)) {
      if (key === 'preset') continue
      if (key === 'roles') {
        if (!Array.isArray(value)) fail(file, `${label}.roles 必须是角色 ID 数组`)
        const seen = new Set<string>()
        for (let i = 0; i < value.length; i++) {
          const roleId = requireNonEmpty(value[i], file, `${label}.roles[${i}]`)
          if (!definitions.roles[roleId]) {
            fail(file, `${label}.roles 引用了未定义角色 '${roleId}'`)
          }
          if (seen.has(roleId)) fail(file, `${label}.roles 重复声明 '${roleId}'`)
          seen.add(roleId)
          draft.roles.add(roleId)
        }
        continue
      }
      if (key === 'consents') {
        if (!isPlainObject(value)) fail(file, `${label}.consents 必须是表（对象）`)
        for (const [actId, policy] of Object.entries(value)) {
          if (!definitions.acts[actId]) {
            fail(file, `${label}.consents 引用了未注册行为 '${actId}'`)
          }
          if (policy !== 'allow' && policy !== 'deny') {
            fail(file, `${label}.consents.${actId} 必须是 'allow' 或 'deny'`)
          }
          draft.consents[actId] = policy
        }
        continue
      }
      if (STANCE_RESERVED.has(key)) continue
      if (!definitions.axes[key]) {
        fail(file, `${label} 含未知字段 '${key}'（应为关系轴 ID、preset、roles 或 consents）`)
      }
      draft.values[key] = validateAxisValue(definitions, key, value, file, `${label}.${key}`)
    }
  }
}

function parseShared(
  file: string,
  data: Record<string, unknown>,
  definitions: RelationshipDefinitions,
  known: Set<string>,
  drafts: Map<string, StanceDraft>,
  pairs: SeedPair[],
  agreements: SeedAgreement[],
): void {
  const allowed = new Set(['pairs', 'agreements', 'mutual'])
  for (const key of Object.keys(data)) {
    if (!allowed.has(key)) {
      fail(file, `未知顶层字段 '${key}'（shared.toml 只允许 pairs/agreements/mutual）`)
    }
  }

  const mutualSeen = new Set<string>()
  if (data.mutual !== undefined) {
    if (!Array.isArray(data.mutual)) fail(file, 'mutual 必须是表数组（[[mutual]]）')
    for (let i = 0; i < data.mutual.length; i++) {
      const raw = data.mutual[i]
      const label = `mutual[${i}]`
      if (!isPlainObject(raw)) fail(file, `${label} 必须是表（对象）`)
      for (const key of Object.keys(raw)) {
        if (key !== 'between' && key !== 'preset') fail(file, `${label} 含未知字段 '${key}'`)
      }
      const between = requireDistinctPair(raw.between, file, `${label}.between`, known)
      const key = [...between].sort().join('\u0000')
      if (mutualSeen.has(key)) fail(file, `${label} 重复声明同一对角色`)
      mutualSeen.add(key)
      const presetId = requireNonEmpty(raw.preset, file, `${label}.preset`)
      applyPreset(ensureDraft(drafts, between[0], between[1]), presetId, definitions, file, `${label}.preset`)
      applyPreset(ensureDraft(drafts, between[1], between[0]), presetId, definitions, file, `${label}.preset`)
    }
  }

  if (data.pairs !== undefined) {
    if (!Array.isArray(data.pairs)) fail(file, 'pairs 必须是表数组（[[pairs]]）')
    const seen = new Set<string>()
    for (let i = 0; i < data.pairs.length; i++) {
      const raw = data.pairs[i]
      const label = `pairs[${i}]`
      if (!isPlainObject(raw)) fail(file, `${label} 必须是表（对象）`)
      for (const key of Object.keys(raw)) {
        if (key !== 'between' && key !== 'metrics') fail(file, `${label} 含未知字段 '${key}'`)
      }
      const parties = requireDistinctPair(raw.between, file, `${label}.between`, known)
      const key = [...parties].sort().join('\u0000')
      if (seen.has(key)) fail(file, `${label} 重复声明同一对角色；同一对的指标请合并在一个 [[pairs]] 条目`)
      seen.add(key)
      if (!isPlainObject(raw.metrics)) fail(file, `${label}.metrics 必须是表（对象）`)
      const metrics: Record<string, number> = {}
      for (const [metricId, value] of Object.entries(raw.metrics)) {
        metrics[metricId] = validateMetricValue(definitions, metricId, value, file, `${label}.metrics.${metricId}`)
      }
      pairs.push({ parties, metrics })
    }
  }

  if (data.agreements !== undefined) {
    if (!Array.isArray(data.agreements)) fail(file, 'agreements 必须是表数组（[[agreements]]）')
    const seenIds = new Set<string>()
    for (let i = 0; i < data.agreements.length; i++) {
      const raw = data.agreements[i]
      const label = `agreements[${i}]`
      if (!isPlainObject(raw)) fail(file, `${label} 必须是表（对象）`)
      const allowedKeys = new Set(['id', 'type', 'parties', 'terms', 'since', 'origin'])
      for (const key of Object.keys(raw)) {
        if (!allowedKeys.has(key)) fail(file, `${label} 含未知字段 '${key}'`)
      }
      const typeId = requireNonEmpty(raw.type, file, `${label}.type`)
      if (!definitions.agreementTypes[typeId]) {
        fail(file, `${label}.type 引用了未定义约定类型 '${typeId}'`)
      }
      if (!Array.isArray(raw.parties) || raw.parties.length < 2) {
        fail(file, `${label}.parties 必须是至少两个不同角色 ID 的数组`)
      }
      const parties: string[] = []
      for (let j = 0; j < raw.parties.length; j++) {
        const party = requireCharacter(raw.parties[j], file, `${label}.parties[${j}]`, known)
        if (parties.includes(party)) fail(file, `${label}.parties 重复出现 '${party}'`)
        parties.push(party)
      }
      const terms = raw.terms === undefined ? {} : raw.terms
      if (!isPlainObject(terms)) fail(file, `${label}.terms 必须是表（对象）`)
      const agreement: SeedAgreement = { type: typeId, parties, terms: { ...terms } }
      if (raw.id !== undefined) {
        const id = requireNonEmpty(raw.id, file, `${label}.id`)
        if (seenIds.has(id)) fail(file, `${label}.id 重复声明 '${id}'`)
        seenIds.add(id)
        agreement.id = id
      }
      if (raw.since !== undefined) {
        if (typeof raw.since !== 'number' || !Number.isFinite(raw.since)) {
          fail(file, `${label}.since 必须是有限数字（游戏分钟）`)
        }
        agreement.since = raw.since
      }
      if (raw.origin !== undefined) agreement.origin = requireNonEmpty(raw.origin, file, `${label}.origin`)
      agreements.push(agreement)
    }
  }
}

export function compileRelationshipSeed(
  rawTomlMap: RawTomlMap,
  modName: string,
  definitions: RelationshipDefinitions,
  knownCharacters: Set<string>,
): RelationshipSeed {
  const drafts = new Map<string, StanceDraft>()
  const pairs: SeedPair[] = []
  const agreements: SeedAgreement[] = []

  const sharedPath = `/mods/${modName}/relationships/shared.toml`
  if (rawTomlMap[sharedPath] !== undefined) {
    const data = parseFile(sharedPath, rawTomlMap[sharedPath])
    parseShared(sharedPath.replace(/^\//, ''), data, definitions, knownCharacters, drafts, pairs, agreements)
  }

  const prefix = `/mods/${modName}/relationships/stances/`
  const stanceFiles = Object.keys(rawTomlMap)
    .filter(path => path.startsWith(prefix) && path.endsWith('.toml'))
    .sort()
  for (const rawPath of stanceFiles) {
    const actorId = rawPath.slice(prefix.length, -'.toml'.length)
    const file = rawPath.replace(/^\//, '')
    requireCharacter(actorId, file, '文件名（角色 ID）', knownCharacters)
    const data = parseFile(rawPath, rawTomlMap[rawPath])
    parseStanceFile(actorId, file, data, definitions, knownCharacters, drafts)
  }

  const stances: SeedStance[] = [...drafts.values()].map(draft => ({
    actorId: draft.actorId,
    targetId: draft.targetId,
    values: draft.values,
    roles: [...draft.roles],
    consents: draft.consents,
  }))

  return { stances, pairs, agreements }
}
