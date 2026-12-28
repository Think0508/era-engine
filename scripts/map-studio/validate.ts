// Headless map validation shared by workspace loading and preview validation.
// Seeds the condition registry deterministically, runs the real compileMap and condition/place checks,
// and always clears injected registry state afterwards.
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { parse as parseToml } from '@iarna/toml'
import { conditionRegistry } from '../../src/core/condition-registry'
import type { RawTomlMap } from '../../src/core/mod-types'
import { compileMap } from '../../src/plugins/map-system/compile'
import { validateNavigationConditionSyntax } from '../../src/plugins/map-system/conditions'
import type { CompiledMap, MapDiagnostic } from '../../src/plugins/map-system/model'
import { validateMapConditions, validateMapPlaceReferenceData } from '../../src/plugins/map-system/validate'
import type {
  DiagnosticCategory,
  DiagnosticDto,
  DiagnosticEntryRef,
  DiagnosticSeverity,
} from '../../tools/map-studio/shared/contracts'

export interface WorkspacePlaceReferences {
  startingLocation: string | null
  characters: { file: string; id: string; homeLocations: Record<string, unknown> | null }[]
  workTypes: { file: string; id: string; place?: string }[]
  entertainmentTypes: { file: string; id: string; place?: string }[]
}

export interface HeadlessValidationOptions {
  extraConditionFields?: Readonly<Record<string, { type: string; description: string }>>
  extraPremiseIds?: readonly string[]
}

export interface CandidateValidationInput {
  modName: string
  rawTomlMap: RawTomlMap
  defaultEdgeTimeCost: number
  placeReferences: WorkspacePlaceReferences
  options?: HeadlessValidationOptions
}

export interface CandidateValidationResult {
  compiled: CompiledMap
  diagnostics: DiagnosticDto[]
}

const CONDITION_DISCLAIMER = '可能由运行时 JS 插件注册，无头环境未启动完整插件系统；请注入声明或使用完整引擎校验'

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)
}

function repoToAbs(rootDir: string, repoPath: string): string {
  return path.join(rootDir, ...repoPath.split('/'))
}

function lstatOrNull(absPath: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(absPath)
  } catch {
    return null
  }
}

/** lstat every path segment from rootDir so symlinked ancestors and files are never followed. */
function safeLstat(
  rootDir: string,
  repoPath: string,
): { stat: ReturnType<typeof lstatSync> | null; symlinkAt: string | null } {
  const segments = repoPath.split('/').filter((segment) => segment !== '')
  let currentAbs = rootDir
  let currentRepo = ''
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]
    currentRepo = currentRepo === '' ? segment : `${currentRepo}/${segment}`
    const nextAbs = path.join(currentAbs, segment)
    const stat = lstatOrNull(nextAbs)
    if (!stat) return { stat: null, symlinkAt: null }
    if (stat.isSymbolicLink()) return { stat: null, symlinkAt: currentRepo }
    currentAbs = nextAbs
    if (index === segments.length - 1) return { stat, symlinkAt: null }
  }
  return { stat: null, symlinkAt: null }
}

function readRegularText(rootDir: string, repoPath: string): { exists: boolean; text: string | null } {
  const resolved = safeLstat(rootDir, repoPath)
  if (resolved.symlinkAt) return { exists: true, text: null }
  const stat = resolved.stat
  if (!stat || !stat.isFile()) return { exists: stat !== null, text: null }
  return { exists: true, text: readFileSync(repoToAbs(rootDir, repoPath), 'utf8') }
}

function listTomlFiles(rootDir: string, repoDir: string): string[] {
  const resolved = safeLstat(rootDir, repoDir)
  if (resolved.symlinkAt) return []
  const rootStat = resolved.stat
  if (!rootStat || !rootStat.isDirectory()) return []
  const absRoot = repoToAbs(rootDir, repoDir)
  const files: string[] = []
  const walk = (absDir: string, relDir: string): void => {
    let entries
    try {
      entries = readdirSync(absDir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => compareStrings(a.name, b.name))
    for (const entry of entries) {
      const absChild = path.join(absDir, entry.name)
      const stat = lstatOrNull(absChild)
      if (!stat) continue
      if (stat.isSymbolicLink()) continue
      const relChild = relDir === '' ? entry.name : `${relDir}/${entry.name}`
      if (stat.isDirectory()) walk(absChild, relChild)
      else if (stat.isFile() && entry.name.endsWith('.toml')) files.push(`${repoDir}/${relChild}`)
    }
  }
  walk(absRoot, '')
  return files.sort(compareStrings)
}

function collectCharacterObjects(
  value: unknown,
  file: string,
  output: WorkspacePlaceReferences['characters'],
  seen: WeakSet<object>,
): void {
  if (Array.isArray(value)) {
    for (const item of value) collectCharacterObjects(item, file, output, seen)
    return
  }
  if (!isPlainRecord(value)) return
  if (seen.has(value)) return
  seen.add(value)
  const id = value.id
  const behavior = value.behavior
  if (
    typeof id === 'string'
    && id !== ''
    && isPlainRecord(behavior)
    && isPlainRecord(behavior.home_locations)
  ) {
    output.push({ file, id, homeLocations: behavior.home_locations })
  }
  for (const child of Object.values(value)) {
    collectCharacterObjects(child, file, output, seen)
  }
}

function parseErrorDiagnostic(
  category: DiagnosticCategory,
  file: string,
  error: unknown,
  suggestion: string,
): DiagnosticDto {
  const reason = error instanceof Error ? error.message : String(error)
  return {
    severity: 'error',
    category,
    file,
    path: '<root>',
    message: `TOML 解析失败：${reason}`,
    suggestion,
  }
}

function collectAiEntries(
  rootDir: string,
  repoPath: string,
  sectionKey: string,
  diagnostics: DiagnosticDto[],
): WorkspacePlaceReferences['workTypes'] {
  const loaded = readRegularText(rootDir, repoPath)
  if (!loaded.exists || loaded.text === null) return []
  let parsed: unknown
  try {
    parsed = parseToml(loaded.text)
  } catch (error) {
    diagnostics.push(parseErrorDiagnostic('place_reference', repoPath, error, '检查并修正该文件的 TOML 语法后重新加载'))
    return []
  }
  if (!isPlainRecord(parsed)) return []
  const section = parsed[sectionKey]
  if (section === undefined) return []
  const entries: WorkspacePlaceReferences['workTypes'] = []
  if (Array.isArray(section)) {
    for (const item of section) {
      if (!isPlainRecord(item) || typeof item.id !== 'string' || item.id === '') continue
      entries.push({
        file: repoPath,
        id: item.id,
        ...(typeof item.place === 'string' ? { place: item.place } : {}),
      })
    }
    return entries
  }
  if (!isPlainRecord(section)) return []
  for (const [id, def] of Object.entries(section)) {
    if (!isPlainRecord(def)) continue
    entries.push({
      file: repoPath,
      id,
      ...(typeof def.place === 'string' ? { place: def.place } : {}),
    })
  }
  return entries
}

export function collectWorkspacePlaceReferences(
  rootDir: string,
  modName: string,
): { references: WorkspacePlaceReferences; diagnostics: DiagnosticDto[]; inputFiles: string[] } {
  const references: WorkspacePlaceReferences = {
    startingLocation: null,
    characters: [],
    workTypes: [],
    entertainmentTypes: [],
  }
  const diagnostics: DiagnosticDto[] = []
  const metaRepo = `mods/${modName}/meta.toml`
  const aiWorkRepo = `mods/${modName}/definitions/ai-work.toml`
  const aiEntertainmentRepo = `mods/${modName}/definitions/ai-entertainment.toml`
  const inputFiles = new Set<string>([metaRepo, aiWorkRepo, aiEntertainmentRepo])

  const meta = readRegularText(rootDir, metaRepo)
  if (meta.text !== null) {
    try {
      const parsed = parseToml(meta.text) as unknown
      if (!isPlainRecord(parsed) || !isPlainRecord(parsed.meta)) {
        diagnostics.push({
          severity: 'error',
          category: 'meta',
          file: metaRepo,
          path: 'meta',
          message: '缺少 [meta] 段或格式错误',
          suggestion: '在 meta.toml 中添加 [meta] 段并声明 id、name、version',
        })
      } else {
        const starting = parsed.meta.starting_location
        references.startingLocation = typeof starting === 'string' ? starting : null
      }
    } catch (error) {
      diagnostics.push(parseErrorDiagnostic('meta', metaRepo, error, '检查并修正 meta.toml 的 TOML 语法后重新加载'))
    }
  }

  for (const repoPath of listTomlFiles(rootDir, `mods/${modName}/characters`)) {
    inputFiles.add(repoPath)
    const loaded = readRegularText(rootDir, repoPath)
    if (loaded.text === null) continue
    let parsed: unknown
    try {
      parsed = parseToml(loaded.text)
    } catch (error) {
      diagnostics.push(parseErrorDiagnostic(
        'place_reference',
        repoPath,
        error,
        '检查并修正该角色 TOML 语法后重新加载',
      ))
      continue
    }
    collectCharacterObjects(parsed, repoPath, references.characters, new WeakSet<object>())
  }

  references.workTypes = collectAiEntries(rootDir, aiWorkRepo, 'work_types', diagnostics)
  references.entertainmentTypes = collectAiEntries(
    rootDir,
    aiEntertainmentRepo,
    'entertainment_types',
    diagnostics,
  )

  return {
    references,
    diagnostics,
    inputFiles: [...inputFiles].sort(compareStrings),
  }
}

function attributesFromRawTomlMap(rawTomlMap: RawTomlMap, modName: string): Record<string, unknown> {
  const text = rawTomlMap[`/mods/${modName}/definitions/attributes.toml`]
  if (text === undefined) return {}
  try {
    const parsed = parseToml(text) as unknown
    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.attributes)) return {}
    return parsed.attributes
  } catch {
    return {}
  }
}

interface PluginConditionSeed {
  pluginId: string
  fields: Record<string, { type: string; description: string }>
}

function collectPluginConditionSeeds(rawTomlMap: RawTomlMap, modName: string): PluginConditionSeed[] {
  const seeds: PluginConditionSeed[] = []
  const modPluginsPrefix = `/mods/${modName}/plugins/`
  const keys = Object.keys(rawTomlMap).sort(compareStrings)
  for (const key of keys) {
    let fallbackId: string | null = null
    const engineMatch = /^\/src\/plugins\/([^/]+)\/plugin\.toml$/.exec(key)
    if (engineMatch) {
      fallbackId = engineMatch[1]
    } else if (key.startsWith(modPluginsPrefix) && key.endsWith('/plugin.toml')) {
      const rest = key.slice(modPluginsPrefix.length)
      fallbackId = rest.split('/')[0] || null
    }
    if (fallbackId === null) continue
    let parsed: unknown
    try {
      parsed = parseToml(rawTomlMap[key])
    } catch {
      continue
    }
    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.condition_fields)) continue
    const fields: Record<string, { type: string; description: string }> = {}
    for (const [fieldPath, def] of Object.entries(parsed.condition_fields)) {
      if (!isPlainRecord(def) || typeof def.type !== 'string') continue
      fields[fieldPath] = {
        type: def.type,
        description: typeof def.description === 'string' ? def.description : '',
      }
    }
    if (Object.keys(fields).length === 0) continue
    const meta = parsed.meta
    const pluginId = isPlainRecord(meta) && typeof meta.id === 'string' && meta.id !== ''
      ? meta.id
      : fallbackId
    seeds.push({ pluginId, fields })
  }
  return seeds
}

function entryRefFromPath(pathValue: string): DiagnosticEntryRef | undefined {
  const indexed = (prefix: string, kind: DiagnosticEntryRef['kind']): DiagnosticEntryRef | undefined => {
    const match = new RegExp(`^${prefix}\\[(\\d+)\\]`).exec(pathValue)
    if (!match) return undefined
    return { kind, index: Number(match[1]) }
  }
  const named = (prefix: string, kind: DiagnosticEntryRef['kind']): DiagnosticEntryRef | undefined => {
    if (!pathValue.startsWith(`${prefix}.`)) return undefined
    const rest = pathValue.slice(prefix.length + 1)
    if (rest === '' || rest.startsWith('[') || rest.includes('[')) return undefined
    const id = rest.split('.')[0]
    return id === '' ? undefined : { kind, id }
  }
  const placeIndexed = indexed('places', 'place')
  if (placeIndexed) return placeIndexed
  const placeNamed = named('places', 'place')
  if (placeNamed) return placeNamed
  const regionIndexed = indexed('regions', 'region')
  if (regionIndexed) return regionIndexed
  const regionNamed = named('regions', 'region')
  if (regionNamed) return regionNamed
  const edgeIndexed = indexed('edges', 'edge_declaration')
  if (edgeIndexed) return edgeIndexed
  const edgeNamed = named('edges', 'edge_declaration')
  if (edgeNamed) return edgeNamed
  const layoutNode = indexed('layout\\.nodes', 'layout_node')
  if (layoutNode) return layoutNode
  const layoutLink = indexed('layout\\.links', 'layout_link')
  if (layoutLink) return layoutLink
  if (pathValue === 'layout' || pathValue.startsWith('layout.')) return { kind: 'layout' }
  return undefined
}

export function normalizeCompileDiagnostic(
  file: string,
  pathValue: string,
  message: string,
  suggestion: string,
  severity: DiagnosticSeverity,
): DiagnosticDto {
  const normalizedFile = file.replace(/^\/+/, '')
  let category: DiagnosticCategory = 'compile'
  if (severity === 'warning' && message.includes('没有任何入边或出边')) {
    category = 'isolated'
  } else if (pathValue.startsWith('layout') || normalizedFile.includes('/maps/layout/')) {
    category = 'layout'
  }
  const entry = entryRefFromPath(pathValue)
  const normalizedSuggestion = typeof suggestion === 'string' && suggestion.trim() !== ''
    ? suggestion
    : '检查该条目的字段与引用，按地图 schema 修正后重新加载'
  return {
    severity,
    category,
    file: normalizedFile,
    path: pathValue,
    ...(entry ? { entry } : {}),
    message,
    suggestion: normalizedSuggestion,
  }
}

function convertConditionDiagnostic(diagnostic: MapDiagnostic): DiagnosticDto {
  const normalized = normalizeCompileDiagnostic(
    diagnostic.file,
    diagnostic.path,
    diagnostic.message,
    diagnostic.suggestion,
    diagnostic.severity,
  )
  const isPremise = diagnostic.message.includes('未注册前提')
  const category: DiagnosticCategory = isPremise ? 'condition_premise' : 'condition_field'
  const suggestion = isPremise
    ? '检查前提名拼写，并在 extraPremiseIds 中注入声明，或使用完整引擎校验'
    : '检查字段路径拼写，并在 extraConditionFields 中注入声明，或使用完整引擎校验'
  return {
    ...normalized,
    category,
    message: `${diagnostic.message}；${CONDITION_DISCLAIMER}`,
    suggestion,
  }
}

function convertPlaceDiagnostic(diagnostic: MapDiagnostic): DiagnosticDto {
  return {
    severity: diagnostic.severity,
    category: 'place_reference',
    file: diagnostic.file.replace(/^\/+/, ''),
    path: diagnostic.path,
    message: diagnostic.message,
    suggestion: diagnostic.suggestion.trim() !== ''
      ? diagnostic.suggestion
      : '将引用改为已声明的 place id，或补充对应地点',
  }
}

export function validateCandidateMap(input: CandidateValidationInput): CandidateValidationResult {
  try {
    conditionRegistry.clear()
    conditionRegistry.registerFromAttributes(attributesFromRawTomlMap(input.rawTomlMap, input.modName))
    for (const seed of collectPluginConditionSeeds(input.rawTomlMap, input.modName)) {
      conditionRegistry.registerFromPlugin(seed.pluginId, seed.fields)
    }
    const extraFields = input.options?.extraConditionFields
    if (extraFields && Object.keys(extraFields).length > 0) {
      conditionRegistry.registerFromPlugin(
        'map-studio-extra',
        extraFields as Record<string, { type: string; description: string }>,
      )
    }

    const compileResult = compileMap(input.rawTomlMap, input.modName, {
      defaultEdgeTimeCost: input.defaultEdgeTimeCost,
      validateCondition: validateNavigationConditionSyntax,
    })
    const premiseIds = new Set((input.options?.extraPremiseIds ?? []).map((id) => id.toLowerCase()))
    const conditionIssues = validateMapConditions(compileResult.map, premiseIds)
    const placeIssues = validateMapPlaceReferenceData({
      modName: input.modName,
      placeIds: new Set(compileResult.map.catalog.placeMap.keys()),
      startingLocation: input.placeReferences.startingLocation,
      characters: input.placeReferences.characters,
      workTypes: input.placeReferences.workTypes,
      entertainmentTypes: input.placeReferences.entertainmentTypes,
    })

    const diagnostics: DiagnosticDto[] = [
      ...compileResult.diagnostics.map((diagnostic) =>
        normalizeCompileDiagnostic(
          diagnostic.file,
          diagnostic.path,
          diagnostic.message,
          diagnostic.suggestion,
          diagnostic.severity,
        ),
      ),
      ...conditionIssues.map(convertConditionDiagnostic),
      ...placeIssues.map(convertPlaceDiagnostic),
    ]

    return { compiled: compileResult.map, diagnostics }
  } finally {
    conditionRegistry.clear()
  }
}
