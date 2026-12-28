// Disk-backed Map Studio workspace model: mod discovery, strict file records, input manifests,
// and headless validation snapshots. Disk is always the source of truth; no workspace cache.
import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { readFile as readFileAsync } from 'node:fs/promises'
import path from 'node:path'
import { parse as parseToml } from '@iarna/toml'
import type { RawTomlMap } from '../../src/core/mod-types'
import { loadMoveConfig } from '../../src/plugins/map-system/load'
import type { CompiledMap, EdgeDef, MapNodeDef } from '../../src/plugins/map-system/model'
import { DEFAULT_MOVE_CONFIG } from '../../src/plugins/map-system/types'
import type {
  CompiledEdgeDto,
  CompiledMapDto,
  CompiledNodeDto,
  DiagnosticDto,
  EdgeDeclarationRecordDto,
  ExternalPlaceReference,
  FileRecord,
  InputDirectoryEntry,
  InputHashEntry,
  InputManifest,
  LayoutDto,
  MapFileDoc,
  MapFileDto,
  MapFileKind,
  ModSummaryDto,
  ModWorkspaceDto,
  PlaceRecordDto,
  RegionRecordDto,
  StudioDocumentModel,
} from '../../tools/map-studio/shared/contracts'
import { parseStrictMapFile } from './toml-serialize'
import { collectWorkspacePlaceReferences, validateCandidateMap } from './validate'
import type { HeadlessValidationOptions, WorkspacePlaceReferences } from './validate'

// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- contract alias consumed by later tasks
export interface DiscoveredMod extends ModSummaryDto {}

export interface WorkspaceLoadOptions {
  clock?: () => number
  extraConditionFields?: Readonly<Record<string, { type: string; description: string }>>
  extraPremiseIds?: readonly string[]
}

export interface LoadedModWorkspace {
  modName: string
  displayLabel: string
  metaId: string | null
  metaIdValid: boolean
  startingLocation: string | null
  defaultEdgeTimeCost: number
  files: Record<string, FileRecord>
  model: StudioDocumentModel
  workspace: ModWorkspaceDto
  compiled: CompiledMap
  manifest: InputManifest
  rawTomlMap: RawTomlMap
  placeReferences: WorkspacePlaceReferences
  validationOptions: HeadlessValidationOptions
}

const MAP_KINDS: readonly MapFileKind[] = ['places', 'regions', 'edges', 'layout']
const META_ID_MISMATCH_REASON = 'meta_id_mismatch: meta.id 与目录名不一致'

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

/** lstat every path segment from rootDir so symlinked ancestors are never followed. */
function safeLstatSync(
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

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function fixedInputFiles(modName: string): string[] {
  return [
    `mods/${modName}/meta.toml`,
    `mods/${modName}/definitions/move.toml`,
    `mods/${modName}/definitions/attributes.toml`,
    `mods/${modName}/definitions/ai-work.toml`,
    `mods/${modName}/definitions/ai-entertainment.toml`,
    'src/plugins/map-system/data/default/move.toml',
  ]
}

interface MapTomlEntry {
  repoPath: string
  logicalPath: string
  kind: MapFileKind
}

interface LegacyJsonEntry {
  repoPath: string
  logicalPath: string
}

interface DirectoryEntry {
  name: string
  repoPath: string
  kind: 'file' | 'dir' | 'symlink' | 'other'
}

interface WorkspaceScan {
  fixedFiles: string[]
  mapToml: MapTomlEntry[]
  legacyJson: LegacyJsonEntry[]
  characterFiles: string[]
  enginePluginManifests: string[]
  modPluginManifests: string[]
  directories: Map<string, string[]>
  symlinks: string[]
}

function scanWorkspace(rootDir: string, modName: string): WorkspaceScan {
  const fixedFiles = fixedInputFiles(modName)
  const mapToml: MapTomlEntry[] = []
  const legacyJson: LegacyJsonEntry[] = []
  const characterFiles: string[] = []
  const enginePluginManifests: string[] = []
  const modPluginManifests: string[] = []
  const directories = new Map<string, string[]>()
  const symlinks = new Set<string>()

  const listDir = (repoDir: string): DirectoryEntry[] => {
    const absDir = repoToAbs(rootDir, repoDir)
    const resolved = safeLstatSync(rootDir, repoDir)
    if (resolved.symlinkAt) {
      symlinks.add(resolved.symlinkAt)
      return []
    }
    const stat = resolved.stat
    if (!stat || !stat.isDirectory()) return []
    let entries
    try {
      entries = readdirSync(absDir, { withFileTypes: true })
    } catch {
      return []
    }
    entries.sort((a, b) => compareStrings(a.name, b.name))
    const result: DirectoryEntry[] = []
    for (const entry of entries) {
      const repoPath = `${repoDir}/${entry.name}`
      const absChild = path.join(absDir, entry.name)
      const childStat = lstatOrNull(absChild)
      if (!childStat) continue
      if (childStat.isSymbolicLink()) {
        symlinks.add(repoPath)
        result.push({ name: entry.name, repoPath, kind: 'symlink' })
      } else if (childStat.isDirectory()) {
        result.push({ name: `${entry.name}/`, repoPath, kind: 'dir' })
      } else if (childStat.isFile()) {
        result.push({ name: entry.name, repoPath, kind: 'file' })
      } else {
        result.push({ name: entry.name, repoPath, kind: 'other' })
      }
    }
    return result
  }

  const namesOf = (entries: readonly DirectoryEntry[]): string[] =>
    entries.map((entry) => entry.name).sort(compareStrings)

  const processDirectory = (
    repoDir: string,
    onFile: (entry: DirectoryEntry) => void,
  ): void => {
    const entries = listDir(repoDir)
    directories.set(repoDir, namesOf(entries))
    for (const entry of entries) {
      if (entry.kind === 'dir') processDirectory(entry.repoPath, onFile)
      else if (entry.kind === 'file') onFile(entry)
    }
  }

  for (const fixedFile of fixedFiles) {
    const resolved = safeLstatSync(rootDir, fixedFile)
    if (resolved.symlinkAt) symlinks.add(resolved.symlinkAt)
  }

  const mapsRepo = `mods/${modName}/maps`
  directories.set(mapsRepo, namesOf(listDir(mapsRepo)))

  for (const kind of MAP_KINDS) {
    const prefix = `mods/${modName}/maps/${kind}/`
    processDirectory(`mods/${modName}/maps/${kind}`, (entry) => {
      const relative = entry.repoPath.slice(prefix.length)
      if (entry.name.endsWith('.toml')) {
        mapToml.push({
          repoPath: entry.repoPath,
          logicalPath: `maps/${kind}/${relative}`,
          kind,
        })
      } else if (kind === 'layout' && entry.name.endsWith('.json')) {
        legacyJson.push({
          repoPath: entry.repoPath,
          logicalPath: `maps/layout/${relative}`,
        })
      }
    })
  }

  processDirectory(`mods/${modName}/characters`, (entry) => {
    if (entry.name.endsWith('.toml')) characterFiles.push(entry.repoPath)
  })

  processDirectory('src/plugins', (entry) => {
    if (entry.name === 'plugin.toml' && entry.repoPath.split('/').length === 4) {
      enginePluginManifests.push(entry.repoPath)
    }
  })

  processDirectory(`mods/${modName}/plugins`, (entry) => {
    if (entry.name === 'plugin.toml') modPluginManifests.push(entry.repoPath)
  })

  mapToml.sort((a, b) => compareStrings(a.logicalPath, b.logicalPath))
  legacyJson.sort((a, b) => compareStrings(a.logicalPath, b.logicalPath))
  characterFiles.sort(compareStrings)
  enginePluginManifests.sort(compareStrings)
  modPluginManifests.sort(compareStrings)

  return {
    fixedFiles,
    mapToml,
    legacyJson,
    characterFiles,
    enginePluginManifests,
    modPluginManifests,
    directories,
    symlinks: [...symlinks].sort(compareStrings),
  }
}

function hashFileSync(rootDir: string, repoPath: string): string | null {
  const resolved = safeLstatSync(rootDir, repoPath)
  if (resolved.symlinkAt || !resolved.stat || !resolved.stat.isFile()) return null
  try {
    return sha256Hex(readFileSync(repoToAbs(rootDir, repoPath)))
  } catch {
    return null
  }
}

function buildManifestFromScan(
  rootDir: string,
  scan: WorkspaceScan,
  expectedAbsentFiles?: readonly string[],
): InputManifest {
  const fileSet = new Set<string>(scan.fixedFiles)
  for (const entry of scan.mapToml) fileSet.add(entry.repoPath)
  for (const entry of scan.legacyJson) fileSet.add(entry.repoPath)
  for (const file of scan.characterFiles) fileSet.add(file)
  for (const file of scan.enginePluginManifests) fileSet.add(file)
  for (const file of scan.modPluginManifests) fileSet.add(file)
  if (expectedAbsentFiles) {
    for (const file of expectedAbsentFiles) fileSet.add(file)
  }
  const files: InputHashEntry[] = [...fileSet]
    .sort(compareStrings)
    .map((file) => ({ file, sha256: hashFileSync(rootDir, file) }))
  const directories: InputDirectoryEntry[] = [...scan.directories.entries()]
    .sort((a, b) => compareStrings(a[0], b[0]))
    .map(([dir, names]) => ({ dir, names: [...names].sort(compareStrings) }))
  return { files, directories }
}

export function createInputManifest(
  rootDir: string,
  modName: string,
  options?: { expectedAbsentFiles?: readonly string[] },
): InputManifest {
  const scan = scanWorkspace(rootDir, modName)
  return buildManifestFromScan(rootDir, scan, options?.expectedAbsentFiles)
}

export function compareManifests(expected: InputManifest, actual: InputManifest): string[] {
  const conflicts = new Set<string>()
  const expectedFiles = new Map(expected.files.map((entry) => [entry.file, entry.sha256]))
  const actualFiles = new Map(actual.files.map((entry) => [entry.file, entry.sha256]))
  for (const file of new Set([...expectedFiles.keys(), ...actualFiles.keys()])) {
    if (!expectedFiles.has(file) || !actualFiles.has(file) || expectedFiles.get(file) !== actualFiles.get(file)) {
      conflicts.add(file)
    }
  }
  const expectedDirs = new Map(expected.directories.map((entry) => [entry.dir, entry.names]))
  const actualDirs = new Map(actual.directories.map((entry) => [entry.dir, entry.names]))
  for (const dir of new Set([...expectedDirs.keys(), ...actualDirs.keys()])) {
    const expectedNames = expectedDirs.get(dir)
    const actualNames = actualDirs.get(dir)
    if (!expectedNames || !actualNames) {
      conflicts.add(`${dir}/`)
      continue
    }
    if (
      expectedNames.length !== actualNames.length
      || expectedNames.some((name, index) => name !== actualNames[index])
    ) {
      conflicts.add(`${dir}/`)
    }
  }
  return [...conflicts].sort(compareStrings)
}

function readMetaSummary(rootDir: string, modName: string): {
  displayLabel: string
  metaId: string | null
  metaIdValid: boolean
  startingLocation: string | null
} {
  const repoPath = `mods/${modName}/meta.toml`
  const abs = repoToAbs(rootDir, repoPath)
  const resolved = safeLstatSync(rootDir, repoPath)
  const stat = resolved.stat
  let meta: Record<string, unknown> | null = null
  if (!resolved.symlinkAt && stat && stat.isFile()) {
    try {
      const parsed = parseToml(readFileSync(abs, 'utf8')) as unknown
      if (isPlainRecord(parsed) && isPlainRecord(parsed.meta)) meta = parsed.meta
    } catch {
      meta = null
    }
  }
  const pickLabel = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value : null
  const metaId = meta && typeof meta.id === 'string' && meta.id !== '' ? meta.id : null
  const metaIdValid = !(metaId !== null && metaId !== modName)
  const displayLabel = (meta ? pickLabel(meta.title) ?? pickLabel(meta.name) ?? pickLabel(meta.id) : null) ?? modName
  const startingLocation = meta && typeof meta.starting_location === 'string' ? meta.starting_location : null
  return { displayLabel, metaId, metaIdValid, startingLocation }
}

function hasMapToml(rootDir: string, modName: string): boolean {
  const walk = (repoDir: string): boolean => {
    const resolved = safeLstatSync(rootDir, repoDir)
    if (resolved.symlinkAt || !resolved.stat || !resolved.stat.isDirectory()) return false
    const absDir = repoToAbs(rootDir, repoDir)
    let entries
    try {
      entries = readdirSync(absDir, { withFileTypes: true })
    } catch {
      return false
    }
    for (const entry of entries) {
      const repoPath = `${repoDir}/${entry.name}`
      const childStat = lstatOrNull(repoToAbs(rootDir, repoPath))
      if (!childStat || childStat.isSymbolicLink()) continue
      if (childStat.isDirectory()) {
        if (walk(repoPath)) return true
      } else if (childStat.isFile() && entry.name.endsWith('.toml')) {
        return true
      }
    }
    return false
  }
  return MAP_KINDS.some((kind) => walk(`mods/${modName}/maps/${kind}`))
}

export function discoverMods(rootDir: string): ModSummaryDto[] {
  const modsAbs = path.join(rootDir, 'mods')
  const modsStat = lstatOrNull(modsAbs)
  if (!modsStat || modsStat.isSymbolicLink() || !modsStat.isDirectory()) return []
  let entries
  try {
    entries = readdirSync(modsAbs, { withFileTypes: true })
  } catch {
    return []
  }
  const mods: ModSummaryDto[] = []
  for (const entry of entries) {
    const modAbs = path.join(modsAbs, entry.name)
    const modStat = lstatOrNull(modAbs)
    if (!modStat || modStat.isSymbolicLink() || !modStat.isDirectory()) continue
    const metaAbs = path.join(modAbs, 'meta.toml')
    const metaStat = lstatOrNull(metaAbs)
    if (!metaStat || metaStat.isSymbolicLink() || !metaStat.isFile()) continue
    const modName = entry.name
    const meta = readMetaSummary(rootDir, modName)
    mods.push({
      modName,
      displayLabel: meta.displayLabel,
      metaId: meta.metaId,
      metaIdValid: meta.metaIdValid,
      startingLocation: meta.startingLocation,
      hasMaps: hasMapToml(rootDir, modName),
    })
  }
  return mods.sort((a, b) => compareStrings(a.modName, b.modName))
}

async function readRegularBytes(rootDir: string, repoPath: string): Promise<Buffer | null> {
  const resolved = safeLstatSync(rootDir, repoPath)
  if (resolved.symlinkAt || !resolved.stat || !resolved.stat.isFile()) return null
  try {
    return await readFileAsync(repoToAbs(rootDir, repoPath))
  } catch {
    return null
  }
}

function dedupeDiagnostics(diagnostics: readonly DiagnosticDto[]): DiagnosticDto[] {
  const seen = new Set<string>()
  const output: DiagnosticDto[] = []
  for (const diagnostic of diagnostics) {
    const key = `${diagnostic.severity}|${diagnostic.category}|${diagnostic.file}|${diagnostic.path}|${diagnostic.message}`
    if (seen.has(key)) continue
    seen.add(key)
    output.push(diagnostic)
  }
  return output.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1
    return (
      compareStrings(a.category, b.category)
      || compareStrings(a.file, b.file)
      || compareStrings(a.path, b.path)
      || compareStrings(a.message, b.message)
    )
  })
}

function stableManifestJson(manifest: InputManifest): string {
  const files = [...manifest.files]
    .sort((a, b) => compareStrings(a.file, b.file))
    .map((entry) => ({ file: entry.file, sha256: entry.sha256 }))
  const directories = [...manifest.directories]
    .sort((a, b) => compareStrings(a.dir, b.dir))
    .map((entry) => ({ dir: entry.dir, names: [...entry.names].sort(compareStrings) }))
  return JSON.stringify({ files, directories })
}

function layoutDtos(compiled: CompiledMap): LayoutDto[] {
  return [...compiled.layouts.values()]
    .sort((a, b) => compareStrings(a.id, b.id))
    .map((layout) => ({
      id: layout.id,
      file: layout.file.replace(/^\/+/, ''),
      ...(layout.background !== undefined ? { background: layout.background } : {}),
      zoomLevels: layout.zoomLevels,
      nodes: layout.nodes.map((node) => ({
        place: node.place,
        x: node.x,
        y: node.y,
        w: node.w,
        h: node.h,
        ...(node.zoom ? { zoom: [node.zoom[0], node.zoom[1]] as [number, number] } : {}),
      })),
      links: layout.links.map((link) => ({
        edge: link.edge,
        points: link.points.map((point) => ({ x: point.x, y: point.y })),
        ...(link.zoom ? { zoom: [link.zoom[0], link.zoom[1]] as [number, number] } : {}),
      })),
    }))
}

function expandedEdgeIds(id: string, bidirectional: boolean): string[] {
  return bidirectional ? [`${id}:forward`, `${id}:reverse`] : [id]
}

function compiledMapDto(
  compiled: CompiledMap,
  declarations: readonly EdgeDeclarationRecordDto[],
  layouts: readonly LayoutDto[],
): CompiledMapDto {
  const nodes: CompiledNodeDto[] = [...compiled.catalog.nodeMap.values()]
    .map((node: MapNodeDef): CompiledNodeDto => {
      if (node.kind === 'place') {
        return {
          kind: 'place',
          id: node.id,
          name: node.name,
          type: node.type,
          tags: [...node.tags],
          parent: node.parent,
          ...(node.accessCondition !== undefined ? { accessCondition: node.accessCondition } : {}),
        }
      }
      return {
        kind: 'region',
        id: node.id,
        name: node.name,
        type: node.type ?? null,
        tags: [...node.tags],
        parent: node.parent,
        defaultEntry: node.defaultEntry,
      }
    })
    .sort((a, b) => compareStrings(a.id, b.id))

  const declarationByExpanded = new Map<string, { declarationId: string; direction: CompiledEdgeDto['direction'] }>()
  for (const declaration of declarations) {
    if (declaration.bidirectional) {
      declarationByExpanded.set(`${declaration.id}:forward`, { declarationId: declaration.id, direction: 'forward' })
      declarationByExpanded.set(`${declaration.id}:reverse`, { declarationId: declaration.id, direction: 'reverse' })
    } else {
      declarationByExpanded.set(declaration.id, { declarationId: declaration.id, direction: 'single' })
    }
  }

  const fallbackDeclaration = (edgeId: string): { declarationId: string; direction: CompiledEdgeDto['direction'] } => {
    if (edgeId.endsWith(':forward')) {
      return { declarationId: edgeId.slice(0, -':forward'.length), direction: 'forward' }
    }
    if (edgeId.endsWith(':reverse')) {
      return { declarationId: edgeId.slice(0, -':reverse'.length), direction: 'reverse' }
    }
    return { declarationId: edgeId, direction: 'single' }
  }

  const edges: CompiledEdgeDto[] = compiled.graph.edges()
    .map((edge: EdgeDef): CompiledEdgeDto => {
      const declaration = declarationByExpanded.get(edge.id) ?? fallbackDeclaration(edge.id)
      return {
        id: edge.id,
        from: edge.from,
        to: edge.to,
        timeCost: edge.timeCost,
        ...(edge.condition !== undefined ? { condition: edge.condition } : {}),
        ...(edge.blockedMessage !== undefined ? { blockedMessage: edge.blockedMessage } : {}),
        sourceFile: edge.file.replace(/^\/+/, ''),
        declarationId: declaration.declarationId,
        direction: declaration.direction,
      }
    })
    .sort((a, b) => compareStrings(a.id, b.id))

  return { nodes, edges, layouts: [...layouts] }
}

function externalPlaceReferences(
  modName: string,
  references: WorkspacePlaceReferences,
): ExternalPlaceReference[] {
  const output: ExternalPlaceReference[] = []
  if (references.startingLocation !== null) {
    output.push({
      source: 'meta.starting_location',
      ownerId: null,
      file: `mods/${modName}/meta.toml`,
      path: 'meta.starting_location',
      placeId: references.startingLocation,
    })
  }
  for (const character of references.characters) {
    for (const placeId of Object.keys(character.homeLocations ?? {})) {
      output.push({
        source: 'character.home_locations',
        ownerId: character.id,
        file: character.file,
        path: `character.${character.id}.behavior.home_locations.${placeId}`,
        placeId,
      })
    }
  }
  for (const work of references.workTypes) {
    if (typeof work.place !== 'string' || work.place === '') continue
    output.push({
      source: 'ai_work_type.place',
      ownerId: work.id,
      file: work.file,
      path: `work_types.${work.id}.place`,
      placeId: work.place,
    })
  }
  for (const entertainment of references.entertainmentTypes) {
    if (typeof entertainment.place !== 'string' || entertainment.place === '') continue
    output.push({
      source: 'ai_entertainment_type.place',
      ownerId: entertainment.id,
      file: entertainment.file,
      path: `entertainment_types.${entertainment.id}.place`,
      placeId: entertainment.place,
    })
  }
  return output
}

export async function loadModWorkspace(
  rootDir: string,
  modName: string,
  options: WorkspaceLoadOptions = {},
): Promise<LoadedModWorkspace> {
  const scan = scanWorkspace(rootDir, modName)
  const meta = readMetaSummary(rootDir, modName)

  const inputRepoFiles = new Set<string>(scan.fixedFiles)
  for (const entry of scan.mapToml) inputRepoFiles.add(entry.repoPath)
  for (const entry of scan.legacyJson) inputRepoFiles.add(entry.repoPath)
  for (const file of scan.characterFiles) inputRepoFiles.add(file)
  for (const file of scan.enginePluginManifests) inputRepoFiles.add(file)
  for (const file of scan.modPluginManifests) inputRepoFiles.add(file)

  const bytesByRepo = new Map<string, Buffer>()
  for (const repoFile of [...inputRepoFiles].sort(compareStrings)) {
    const bytes = await readRegularBytes(rootDir, repoFile)
    if (bytes !== null) bytesByRepo.set(repoFile, bytes)
  }
  const textOf = (repoPath: string): string | undefined => {
    const bytes = bytesByRepo.get(repoPath)
    return bytes !== undefined ? bytes.toString('utf8') : undefined
  }

  // Insertion order matters for createLoadMerged-based move config: engine default first, mod move second.
  const rawTomlMap: RawTomlMap = {}
  const defaultMovePath = 'src/plugins/map-system/data/default/move.toml'
  const modMovePath = `mods/${modName}/definitions/move.toml`
  const defaultMoveText = textOf(defaultMovePath)
  if (defaultMoveText !== undefined) rawTomlMap[`/${defaultMovePath}`] = defaultMoveText
  const modMoveText = textOf(modMovePath)
  if (modMoveText !== undefined) rawTomlMap[`/${modMovePath}`] = modMoveText
  for (const entry of scan.mapToml) {
    const text = textOf(entry.repoPath)
    if (text !== undefined) rawTomlMap[`/${entry.repoPath}`] = text
  }
  for (const entry of scan.legacyJson) {
    const text = textOf(entry.repoPath)
    if (text !== undefined) rawTomlMap[`/${entry.repoPath}`] = text
  }
  const attributesPath = `mods/${modName}/definitions/attributes.toml`
  const attributesText = textOf(attributesPath)
  if (attributesText !== undefined) rawTomlMap[`/${attributesPath}`] = attributesText
  for (const file of scan.enginePluginManifests) {
    const text = textOf(file)
    if (text !== undefined) rawTomlMap[`/${file}`] = text
  }
  for (const file of scan.modPluginManifests) {
    const text = textOf(file)
    if (text !== undefined) rawTomlMap[`/${file}`] = text
  }

  const extraDiagnostics: DiagnosticDto[] = []
  let defaultEdgeTimeCost = DEFAULT_MOVE_CONFIG.edge_default_time_cost
  try {
    defaultEdgeTimeCost = loadMoveConfig(rawTomlMap, modName).edge_default_time_cost
  } catch (error) {
    extraDiagnostics.push({
      severity: 'error',
      category: 'compile',
      file: `mods/${modName}/definitions/move.toml`,
      path: 'move.edge_default_time_cost',
      message: error instanceof Error ? error.message : String(error),
      suggestion: '修正 move.toml，仅保留 [move] edge_default_time_cost = <非负整数>',
    })
  }

  const collected = collectWorkspacePlaceReferences(rootDir, modName)
  const validationOptions: HeadlessValidationOptions = {}
  if (options.extraConditionFields !== undefined) {
    validationOptions.extraConditionFields = options.extraConditionFields
  }
  if (options.extraPremiseIds !== undefined) {
    validationOptions.extraPremiseIds = options.extraPremiseIds
  }

  const validated = validateCandidateMap({
    modName,
    rawTomlMap,
    defaultEdgeTimeCost,
    placeReferences: collected.references,
    options: validationOptions,
  })

  const records: FileRecord[] = []
  for (const entry of scan.mapToml) {
    const bytes = bytesByRepo.get(entry.repoPath)
    const originalText = bytes !== undefined ? bytes.toString('utf8') : ''
    const originalHash = bytes !== undefined ? sha256Hex(bytes) : sha256Hex(Buffer.alloc(0))
    const originalExists = bytes !== undefined
    let doc: MapFileDoc | null = null
    let lockedReason: string | null = null
    let status: FileRecord['status'] = 'clean'
    if (!meta.metaIdValid) {
      lockedReason = META_ID_MISMATCH_REASON
      status = 'locked'
    } else {
      const parsed = parseStrictMapFile(entry.kind, originalText)
      if (parsed.ok) {
        doc = parsed.doc
      } else {
        lockedReason = parsed.lockedReason
        status = 'locked'
      }
    }
    records.push({
      path: entry.logicalPath,
      kind: entry.kind,
      originalText,
      originalHash,
      originalExists,
      doc,
      lockedReason,
      status,
    })
  }

  const legacyDtos: MapFileDto[] = scan.legacyJson.map((entry) => {
    const bytes = bytesByRepo.get(entry.repoPath)
    return {
      file: entry.repoPath,
      logicalPath: entry.logicalPath,
      category: 'legacy-layout-json',
      sha256: bytes !== undefined ? sha256Hex(bytes) : sha256Hex(Buffer.alloc(0)),
      originalText: bytes !== undefined ? bytes.toString('utf8') : '',
      locked: true,
      lockedReason: '旧版布局 JSON 已停用，不参与编辑',
    }
  })

  const mapFileDtos: MapFileDto[] = records.map((record) => ({
    file: `mods/${modName}/${record.path}`,
    logicalPath: record.path,
    category: record.kind,
    sha256: record.originalHash,
    originalText: record.originalText,
    locked: record.status === 'locked',
    lockedReason: record.lockedReason,
  }))
  const mapFiles = [...mapFileDtos, ...legacyDtos].sort((a, b) => compareStrings(a.logicalPath, b.logicalPath))

  const places: PlaceRecordDto[] = []
  const regions: RegionRecordDto[] = []
  const edgeDeclarations: EdgeDeclarationRecordDto[] = []
  for (const record of records) {
    const doc = record.doc
    if (!doc) continue
    const sourceFile = `mods/${modName}/${record.path}`
    if (doc.kind === 'places') {
      doc.entries.forEach((entry, sourceIndex) => {
        places.push({
          id: entry.id,
          name: entry.name,
          type: entry.type,
          tags: [...entry.tags],
          parent: entry.parent,
          access_condition: entry.access_condition,
          sourceFile,
          sourceIndex,
        })
      })
    } else if (doc.kind === 'regions') {
      doc.entries.forEach((entry, sourceIndex) => {
        regions.push({
          id: entry.id,
          name: entry.name,
          type: entry.type,
          tags: [...entry.tags],
          parent: entry.parent,
          default_entry: entry.default_entry,
          sourceFile,
          sourceIndex,
        })
      })
    } else if (doc.kind === 'edges') {
      doc.entries.forEach((entry, sourceIndex) => {
        edgeDeclarations.push({
          sourceFile,
          sourceIndex,
          id: entry.id,
          from: entry.from,
          to: entry.to,
          time_cost: entry.time_cost,
          bidirectional: entry.bidirectional,
          condition: entry.condition,
          blocked_message: entry.blocked_message,
          expandedEdgeIds: expandedEdgeIds(entry.id, entry.bidirectional),
        })
      })
    }
  }

  const layouts = layoutDtos(validated.compiled)
  const compiledDto = compiledMapDto(validated.compiled, edgeDeclarations, layouts)

  const diagnostics: DiagnosticDto[] = [
    ...validated.diagnostics,
    ...collected.diagnostics,
    ...extraDiagnostics,
    ...(meta.metaIdValid
      ? []
      : [{
        severity: 'error' as const,
        category: 'meta' as const,
        file: `mods/${modName}/meta.toml`,
        path: 'meta.id',
        message: META_ID_MISMATCH_REASON,
        suggestion: `将 meta.id 改为 '${modName}'，或将目录名改为 '${meta.metaId ?? modName}'`,
      }]),
    ...scan.symlinks.map((repoPath): DiagnosticDto => ({
      severity: 'error',
      category: 'meta',
      file: repoPath,
      path: '<root>',
      message: `输入路径是符号链接，已拒绝读取：${repoPath}`,
      suggestion: '将符号链接替换为普通文件或目录后重新加载',
    })),
  ]

  const manifest = buildManifestFromScan(rootDir, scan)
  const version = sha256Hex(stableManifestJson(manifest))
  const filesMap: Record<string, FileRecord> = {}
  for (const record of records) filesMap[record.path] = record

  const model: StudioDocumentModel = {
    modName,
    files: records,
    externalPlaceReferences: externalPlaceReferences(modName, collected.references),
  }

  const workspace: ModWorkspaceDto = {
    modName,
    displayLabel: meta.displayLabel,
    metaId: meta.metaId,
    metaIdValid: meta.metaIdValid,
    startingLocation: collected.references.startingLocation,
    version,
    loadedAt: options.clock ? options.clock() : Date.now(),
    mapFiles,
    places,
    regions,
    edgeDeclarations,
    layouts,
    compiled: compiledDto,
    diagnostics: dedupeDiagnostics(diagnostics),
    manifest,
  }

  return {
    modName,
    displayLabel: meta.displayLabel,
    metaId: meta.metaId,
    metaIdValid: meta.metaIdValid,
    startingLocation: collected.references.startingLocation,
    defaultEdgeTimeCost,
    files: filesMap,
    model,
    workspace,
    compiled: validated.compiled,
    manifest,
    rawTomlMap,
    placeReferences: collected.references,
    validationOptions,
  }
}
