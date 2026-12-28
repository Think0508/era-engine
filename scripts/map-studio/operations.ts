import {
  isValidNewMapFilePath,
  toModLogicalPath,
  toRepoPath,
  validateOperationShape,
} from '../../tools/map-studio/shared/contracts'
import type {
  EdgeDeclarationEntry,
  EdgeDeclarationInput,
  FileRecord,
  ImpactDefaultEntry,
  ImpactEdge,
  ImpactLayoutReference,
  ImpactNode,
  ImpactPlaceReference,
  ImpactReport,
  LayoutEntry,
  LayoutLinkEntry,
  LayoutNodeEntry,
  LayoutPatch,
  MapFileDoc,
  Operation,
  OperationApplyResult,
  OperationValidationIssue,
  OperationValidationResult,
  PlaceEntry,
  RegionEntry,
  StudioDocumentModel,
} from '../../tools/map-studio/shared/contracts'

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

type EntryDocKind = 'places' | 'regions' | 'edges'
type AnyEntry = PlaceEntry | RegionEntry | EdgeDeclarationEntry
type NodeKind = 'place' | 'region'
type TrackedEdgeAction = 'update' | 'delete' | 'cascade-delete'
type MoveKind = 'place' | 'region' | 'edge_declaration'

interface FoundNode {
  file: FileRecord
  entryIndex: number
  entry: PlaceEntry | RegionEntry
}

interface NodeRef {
  kind: NodeKind
  file: FileRecord
  entryIndex: number
  entry: PlaceEntry | RegionEntry
}

interface EdgeRef {
  file: FileRecord
  entryIndex: number
  entry: EdgeDeclarationEntry
}

interface TrackedEdgeImpact {
  sourcePath: string
  baseId: string
  expandedEdgeIds: string[]
  action: TrackedEdgeAction
}

interface DeleteNodeEvent {
  deletedPlaceIds: Set<string>
  allowEdgeCascade: boolean
}

interface MoveRecord {
  sourceFile: string
}

interface ApplyTracker {
  nodeImpacts: ImpactNode[]
  edgeImpacts: TrackedEdgeImpact[]
  deleteNodeEvents: DeleteNodeEvent[]
  deletedPlaceIds: Set<string>
  moves: MoveRecord[]
  hasDeleteNode: boolean
  hasDeleteEdge: boolean
}

class OperationFailure {
  issue: OperationValidationIssue

  constructor(issue: OperationValidationIssue) {
    this.issue = issue
  }
}

function fail(operationIndex: number, path: string, reason: string): never {
  throw new OperationFailure({ operationIndex, path, reason })
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function compareOptionalStrings(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (a === null) return -1
  if (b === null) return 1
  return compareStrings(a, b)
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false
    }
    return true
  }
  const aRecord = a as Record<string, unknown>
  const bRecord = b as Record<string, unknown>
  const aKeys = Object.keys(aRecord)
  const bKeys = Object.keys(bRecord)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(bRecord, key)) return false
    if (!deepEqual(aRecord[key], bRecord[key])) return false
  }
  return true
}

function expandEdgeIds(entry: { id: string; bidirectional: boolean }): string[] {
  if (entry.bidirectional) return [`${entry.id}:forward`, `${entry.id}:reverse`]
  return [entry.id]
}

function findFile(model: StudioDocumentModel, path: string): FileRecord | undefined {
  return model.files.find((file) => file.path === path)
}

function emptyEntriesDoc(kind: EntryDocKind): MapFileDoc {
  if (kind === 'places') return { kind: 'places', entries: [] }
  if (kind === 'regions') return { kind: 'regions', entries: [] }
  return { kind: 'edges', entries: [] }
}

function entriesForDocKind(file: FileRecord, docKind: EntryDocKind): AnyEntry[] | null {
  const doc = file.doc
  if (!doc || doc.kind !== docKind) return null
  if (docKind === 'places' && doc.kind === 'places') return doc.entries
  if (docKind === 'regions' && doc.kind === 'regions') return doc.entries
  if (docKind === 'edges' && doc.kind === 'edges') return doc.entries
  return null
}

function filterEntriesInPlace<T extends AnyEntry>(
  entries: T[],
  predicate: (entry: T) => boolean,
): boolean {
  const before = entries.length
  const kept = entries.filter(predicate)
  if (kept.length === before) return false
  entries.length = 0
  entries.push(...kept)
  return true
}

function filterNodeDocEntriesInPlace(
  doc: MapFileDoc | null,
  predicate: (entry: PlaceEntry | RegionEntry) => boolean,
): boolean {
  if (!doc) return false
  if (doc.kind === 'places') {
    return filterEntriesInPlace(doc.entries, (entry) => predicate(entry))
  }
  if (doc.kind === 'regions') {
    return filterEntriesInPlace(doc.entries, (entry) => predicate(entry))
  }
  return false
}

function assertUnlocked(file: FileRecord, path: string, operationIndex: number): void {
  // Locked files are never edited or simulated here. Unparsed locked layout or
  // region files (doc: null) stay untouched; candidate validation surfaces
  // their compile errors via diagnostics and blocks apply instead of this
  // layer fabricating editable cleanup or weakening validation.
  if (file.lockedReason != null) {
    fail(operationIndex, path, `文件已锁定：${file.lockedReason}`)
  }
}

function assertCaseCollision(
  model: StudioDocumentModel,
  newPath: string,
  operationIndex: number,
): void {
  const lower = newPath.toLowerCase()
  for (const file of model.files) {
    if (file.path === newPath) continue
    if (file.path.toLowerCase() === lower) {
      fail(
        operationIndex,
        'targetFile',
        `目标文件与已有文件仅大小写不同：${file.path}`,
      )
    }
  }
}

function resolveEntryFile(
  model: StudioDocumentModel,
  path: string,
  kind: EntryDocKind,
  operationIndex: number,
): FileRecord {
  const existing = findFile(model, path)
  if (existing) {
    if (existing.kind !== kind) {
      fail(operationIndex, 'targetFile', `目标文件类别不匹配：${existing.kind}`)
    }
    assertUnlocked(existing, 'targetFile', operationIndex)
    if (existing.doc === null) {
      existing.doc = emptyEntriesDoc(kind)
    } else if (existing.doc.kind !== kind) {
      fail(operationIndex, 'targetFile', `目标文件类别不匹配：${existing.doc.kind}`)
    }
    return existing
  }
  if (!isValidNewMapFilePath(path, kind)) {
    fail(operationIndex, 'targetFile', `新建文件路径不合法或类别不匹配：${path}`)
  }
  assertCaseCollision(model, path, operationIndex)
  const file: FileRecord = {
    path,
    kind,
    originalText: '',
    originalHash: EMPTY_SHA256,
    originalExists: false,
    doc: emptyEntriesDoc(kind),
    lockedReason: null,
    status: 'added',
  }
  model.files.push(file)
  return file
}

function findAnyNodeRef(model: StudioDocumentModel, id: string): NodeRef | null {
  for (const file of model.files) {
    const doc = file.doc
    if (!doc) continue
    if (doc.kind === 'places') {
      for (let i = 0; i < doc.entries.length; i += 1) {
        if (doc.entries[i].id === id) {
          return { kind: 'place', file, entryIndex: i, entry: doc.entries[i] }
        }
      }
    } else if (doc.kind === 'regions') {
      for (let i = 0; i < doc.entries.length; i += 1) {
        if (doc.entries[i].id === id) {
          return { kind: 'region', file, entryIndex: i, entry: doc.entries[i] }
        }
      }
    }
  }
  return null
}

function findNodeOfKind(
  model: StudioDocumentModel,
  kind: NodeKind,
  id: string,
): FoundNode | null {
  for (const file of model.files) {
    const doc = file.doc
    if (!doc) continue
    if (kind === 'place' && doc.kind === 'places') {
      for (let i = 0; i < doc.entries.length; i += 1) {
        if (doc.entries[i].id === id) {
          return { file, entryIndex: i, entry: doc.entries[i] }
        }
      }
    } else if (kind === 'region' && doc.kind === 'regions') {
      for (let i = 0; i < doc.entries.length; i += 1) {
        if (doc.entries[i].id === id) {
          return { file, entryIndex: i, entry: doc.entries[i] }
        }
      }
    }
  }
  return null
}

function collectNodeRefs(model: StudioDocumentModel): NodeRef[] {
  const refs: NodeRef[] = []
  for (const file of model.files) {
    const doc = file.doc
    if (!doc) continue
    if (doc.kind === 'places') {
      for (let i = 0; i < doc.entries.length; i += 1) {
        refs.push({ kind: 'place', file, entryIndex: i, entry: doc.entries[i] })
      }
    } else if (doc.kind === 'regions') {
      for (let i = 0; i < doc.entries.length; i += 1) {
        refs.push({ kind: 'region', file, entryIndex: i, entry: doc.entries[i] })
      }
    }
  }
  return refs
}

function collectEdgeRefs(model: StudioDocumentModel): EdgeRef[] {
  const refs: EdgeRef[] = []
  for (const file of model.files) {
    const doc = file.doc
    if (!doc || doc.kind !== 'edges') continue
    for (let i = 0; i < doc.entries.length; i += 1) {
      refs.push({ file, entryIndex: i, entry: doc.entries[i] })
    }
  }
  return refs
}

function findEdgeById(
  model: StudioDocumentModel,
  id: string,
): { file: FileRecord; entryIndex: number; entry: EdgeDeclarationEntry } | null {
  for (const file of model.files) {
    const doc = file.doc
    if (!doc || doc.kind !== 'edges') continue
    for (let i = 0; i < doc.entries.length; i += 1) {
      if (doc.entries[i].id === id) {
        return { file, entryIndex: i, entry: doc.entries[i] }
      }
    }
  }
  return null
}

function wouldCreateCycle(
  model: StudioDocumentModel,
  nodeId: string,
  newParent: string | null,
): boolean {
  if (newParent === null) return false
  if (newParent === nodeId) return true
  const visited = new Set<string>()
  let current: string | null = newParent
  while (current !== null) {
    if (current === nodeId) return true
    if (visited.has(current)) return false
    visited.add(current)
    const found = findNode(model, current)
    if (!found) return false
    current = found.entry.parent
  }
  return false
}

function parentChainIncludes(
  model: StudioDocumentModel,
  startId: string,
  ancestorId: string,
): boolean {
  const visited = new Set<string>()
  let current: string | null = startId
  while (current !== null) {
    if (visited.has(current)) return false
    visited.add(current)
    const found = findNode(model, current)
    if (!found) return false
    if (found.entry.parent === ancestorId) return true
    current = found.entry.parent
  }
  return false
}

function applyUpsertPlace(
  model: StudioDocumentModel,
  operation: Extract<Operation, { op: 'upsert_place' }>,
  operationIndex: number,
  tracker: ApplyTracker,
  touched: Set<string>,
): void {
  const input = operation.place
  if (findNodeOfKind(model, 'region', input.id)) {
    fail(operationIndex, 'place.id', `ID 已作为区域存在：${input.id}`)
  }
  const existing = findNodeOfKind(model, 'place', input.id)
  const entry: PlaceEntry = {
    id: input.id,
    name: input.name,
    type: input.type,
    tags: input.tags ? [...input.tags] : [],
    parent: input.parent ?? null,
    access_condition: input.access_condition ?? null,
  }
  if (existing) {
    if (operation.targetFile !== existing.file.path) {
      fail(operationIndex, 'targetFile', '已存在条目不能通过 targetFile 移动，请使用 move_item')
    }
    assertUnlocked(existing.file, 'targetFile', operationIndex)
    const entries = entriesForDocKind(existing.file, 'places')
    if (!entries) fail(operationIndex, 'targetFile', '目标文件类别不匹配')
    entries[existing.entryIndex] = entry
    touched.add(existing.file.path)
    tracker.nodeImpacts.push({ id: entry.id, kind: 'place', action: 'update' })
  } else {
    const file = resolveEntryFile(model, operation.targetFile, 'places', operationIndex)
    const entries = entriesForDocKind(file, 'places')
    if (!entries) fail(operationIndex, 'targetFile', '目标文件类别不匹配')
    entries.push(entry)
    touched.add(file.path)
  }
  if (wouldCreateCycle(model, entry.id, entry.parent)) {
    fail(operationIndex, 'place.parent', 'parent 不能指向自身或形成循环')
  }
}

function applyUpsertRegion(
  model: StudioDocumentModel,
  operation: Extract<Operation, { op: 'upsert_region' }>,
  operationIndex: number,
  tracker: ApplyTracker,
  touched: Set<string>,
): void {
  const input = operation.region
  if (findNodeOfKind(model, 'place', input.id)) {
    fail(operationIndex, 'region.id', `ID 已作为地点存在：${input.id}`)
  }
  const existing = findNodeOfKind(model, 'region', input.id)
  const entry: RegionEntry = {
    id: input.id,
    name: input.name,
    type: input.type ?? null,
    tags: input.tags ? [...input.tags] : [],
    parent: input.parent ?? null,
    default_entry: input.default_entry,
  }
  if (existing) {
    if (operation.targetFile !== existing.file.path) {
      fail(operationIndex, 'targetFile', '已存在条目不能通过 targetFile 移动，请使用 move_item')
    }
    assertUnlocked(existing.file, 'targetFile', operationIndex)
    const entries = entriesForDocKind(existing.file, 'regions')
    if (!entries) fail(operationIndex, 'targetFile', '目标文件类别不匹配')
    entries[existing.entryIndex] = entry
    touched.add(existing.file.path)
    tracker.nodeImpacts.push({ id: entry.id, kind: 'region', action: 'update' })
  } else {
    const file = resolveEntryFile(model, operation.targetFile, 'regions', operationIndex)
    const entries = entriesForDocKind(file, 'regions')
    if (!entries) fail(operationIndex, 'targetFile', '目标文件类别不匹配')
    entries.push(entry)
    touched.add(file.path)
  }
  if (wouldCreateCycle(model, entry.id, entry.parent)) {
    fail(operationIndex, 'region.parent', 'parent 不能指向自身或形成循环')
  }
  if (findNodeOfKind(model, 'region', entry.default_entry)) {
    fail(
      operationIndex,
      'region.default_entry',
      `default_entry 不能指向区域：${entry.default_entry}`,
    )
  }
  const defaultPlace = findNodeOfKind(model, 'place', entry.default_entry)
  if (defaultPlace && !parentChainIncludes(model, entry.default_entry, entry.id)) {
    fail(operationIndex, 'region.default_entry', 'default_entry 不属于区域')
  }
}

function assertEdgeEndpointsArePlaces(
  model: StudioDocumentModel,
  from: string,
  to: string,
  operationIndex: number,
): void {
  if (findNodeOfKind(model, 'region', from)) {
    fail(operationIndex, 'edge.from', `边端点不能是区域：${from}`)
  }
  if (findNodeOfKind(model, 'region', to)) {
    fail(operationIndex, 'edge.to', `边端点不能是区域：${to}`)
  }
}

function applyUpsertEdge(
  model: StudioDocumentModel,
  operation: Extract<Operation, { op: 'upsert_edge_declaration' }>,
  operationIndex: number,
  tracker: ApplyTracker,
  touched: Set<string>,
): void {
  const input: EdgeDeclarationInput = operation.edge
  assertEdgeEndpointsArePlaces(model, input.from, input.to, operationIndex)
  const entry: EdgeDeclarationEntry = {
    id: input.id,
    from: input.from,
    to: input.to,
    time_cost: input.time_cost === undefined ? null : input.time_cost,
    bidirectional: input.bidirectional === true,
    condition: input.condition ?? null,
    blocked_message: input.blocked_message ?? null,
  }
  const existing = findEdgeById(model, input.id)
  if (existing) {
    if (operation.targetFile !== existing.file.path) {
      fail(operationIndex, 'targetFile', '已存在条目不能通过 targetFile 移动，请使用 move_item')
    }
    assertUnlocked(existing.file, 'targetFile', operationIndex)
    const entries = entriesForDocKind(existing.file, 'edges')
    if (!entries) fail(operationIndex, 'targetFile', '目标文件类别不匹配')
    entries[existing.entryIndex] = entry
    touched.add(existing.file.path)
    tracker.edgeImpacts.push({
      sourcePath: existing.file.path,
      baseId: entry.id,
      expandedEdgeIds: expandEdgeIds(entry),
      action: 'update',
    })
    return
  }
  const file = resolveEntryFile(model, operation.targetFile, 'edges', operationIndex)
  const entries = entriesForDocKind(file, 'edges')
  if (!entries) fail(operationIndex, 'targetFile', '目标文件类别不匹配')
  entries.push(entry)
  touched.add(file.path)
  tracker.edgeImpacts.push({
    sourcePath: file.path,
    baseId: entry.id,
    expandedEdgeIds: expandEdgeIds(entry),
    action: 'update',
  })
}

function applyDeleteNode(
  model: StudioDocumentModel,
  operation: Extract<Operation, { op: 'delete_node' }>,
  operationIndex: number,
  tracker: ApplyTracker,
  touched: Set<string>,
): void {
  const target = findAnyNodeRef(model, operation.nodeId)
  if (!target) fail(operationIndex, 'nodeId', `未找到节点：${operation.nodeId}`)
  const allNodes = collectNodeRefs(model)
  const subtreeIds = new Set<string>([operation.nodeId])
  let grew = true
  while (grew) {
    grew = false
    for (const ref of allNodes) {
      if (ref.entry.id === operation.nodeId) continue
      if (!subtreeIds.has(ref.entry.id) && ref.entry.parent !== null && subtreeIds.has(ref.entry.parent)) {
        subtreeIds.add(ref.entry.id)
        grew = true
      }
    }
  }
  const descendantRefs = allNodes.filter(
    (ref) => ref.entry.id !== operation.nodeId && subtreeIds.has(ref.entry.id),
  )
  const directChildRefs = allNodes.filter(
    (ref) => ref.entry.id !== operation.nodeId && ref.entry.parent === operation.nodeId,
  )
  if (operation.childDisposition.kind === 'reparent') {
    const parentId = operation.childDisposition.parentId
    if (parentId !== null) {
      if (subtreeIds.has(parentId)) {
        fail(operationIndex, 'childDisposition.parentId', 'reparent 目标不能是待删除节点或其子节点')
      }
      if (!findNode(model, parentId)) {
        fail(operationIndex, 'childDisposition.parentId', `reparent 目标节点不存在：${parentId}`)
      }
    }
  }
  const opDeletedPlaceIds = new Set<string>()
  if (target.kind === 'place') opDeletedPlaceIds.add(operation.nodeId)
  if (operation.childDisposition.kind === 'cascade') {
    for (const ref of descendantRefs) {
      if (ref.kind === 'place') opDeletedPlaceIds.add(ref.entry.id)
    }
  }
  const affectedEdgeRefs = operation.allowEdgeCascade
    ? collectEdgeRefs(model).filter(
        (ref) => opDeletedPlaceIds.has(ref.entry.from) || opDeletedPlaceIds.has(ref.entry.to),
      )
    : []
  const filesToModify = new Map<string, FileRecord>()
  filesToModify.set(target.file.path, target.file)
  if (operation.childDisposition.kind === 'cascade') {
    for (const ref of descendantRefs) filesToModify.set(ref.file.path, ref.file)
  } else {
    for (const ref of directChildRefs) filesToModify.set(ref.file.path, ref.file)
  }
  for (const ref of affectedEdgeRefs) filesToModify.set(ref.file.path, ref.file)
  for (const file of filesToModify.values()) {
    assertUnlocked(file, 'nodeId', operationIndex)
  }

  tracker.nodeImpacts.push({ id: target.entry.id, kind: target.kind, action: 'delete' })
  if (operation.childDisposition.kind === 'cascade') {
    for (const ref of descendantRefs) {
      tracker.nodeImpacts.push({ id: ref.entry.id, kind: ref.kind, action: 'cascade-delete' })
    }
    for (const file of model.files) {
      const changed = filterNodeDocEntriesInPlace(
        file.doc,
        (entry) => !subtreeIds.has(entry.id),
      )
      if (changed) touched.add(file.path)
    }
  } else {
    const parentId = operation.childDisposition.parentId
    for (const ref of directChildRefs) {
      ref.entry.parent = parentId
      tracker.nodeImpacts.push({ id: ref.entry.id, kind: ref.kind, action: 'reparent' })
    }
    for (const ref of directChildRefs) touched.add(ref.file.path)
    const targetFile = findFile(model, target.file.path)
    if (targetFile) {
      const changed = filterNodeDocEntriesInPlace(
        targetFile.doc,
        (entry) => entry.id !== operation.nodeId,
      )
      if (changed) touched.add(targetFile.path)
    }
  }
  if (operation.allowEdgeCascade && affectedEdgeRefs.length > 0) {
    for (const ref of affectedEdgeRefs) {
      tracker.edgeImpacts.push({
        sourcePath: ref.file.path,
        baseId: ref.entry.id,
        expandedEdgeIds: expandEdgeIds(ref.entry),
        action: 'cascade-delete',
      })
    }
    const removedEntries = new Set<EdgeDeclarationEntry>(
      affectedEdgeRefs.map((ref) => ref.entry),
    )
    for (const file of model.files) {
      const doc = file.doc
      if (!doc || doc.kind !== 'edges') continue
      const changed = filterEntriesInPlace(doc.entries, (entry) => !removedEntries.has(entry))
      if (changed) touched.add(file.path)
    }
  }
  tracker.deleteNodeEvents.push({
    deletedPlaceIds: opDeletedPlaceIds,
    allowEdgeCascade: operation.allowEdgeCascade,
  })
  for (const id of opDeletedPlaceIds) tracker.deletedPlaceIds.add(id)
  tracker.hasDeleteNode = true
}

function applyDeleteEdgeDeclaration(
  model: StudioDocumentModel,
  operation: Extract<Operation, { op: 'delete_edge_declaration' }>,
  operationIndex: number,
  tracker: ApplyTracker,
  touched: Set<string>,
): void {
  const file = findFile(model, operation.sourceFile)
  if (!file || file.kind !== 'edges') {
    fail(operationIndex, 'sourceFile', `未找到边文件：${operation.sourceFile}`)
  }
  assertUnlocked(file, 'sourceFile', operationIndex)
  const doc = file.doc
  if (!doc || doc.kind !== 'edges') {
    fail(operationIndex, 'sourceFile', `未找到边文件：${operation.sourceFile}`)
  }
  const index = doc.entries.findIndex((entry) => entry.id === operation.baseId)
  if (index < 0) fail(operationIndex, 'baseId', `未找到边声明：${operation.baseId}`)
  const entry = doc.entries[index]
  tracker.edgeImpacts.push({
    sourcePath: file.path,
    baseId: entry.id,
    expandedEdgeIds: expandEdgeIds(entry),
    action: 'delete',
  })
  doc.entries.splice(index, 1)
  touched.add(file.path)
  tracker.hasDeleteEdge = true
}

function mapMoveKind(kind: MoveKind): EntryDocKind {
  if (kind === 'place') return 'places'
  if (kind === 'region') return 'regions'
  return 'edges'
}

function findDeclarationElsewhere(
  model: StudioDocumentModel,
  docKind: EntryDocKind,
  declarationId: string,
): string | null {
  for (const file of model.files) {
    const entries = entriesForDocKind(file, docKind)
    if (!entries) continue
    if (entries.some((entry) => entry.id === declarationId)) return file.path
  }
  return null
}

function applyMoveItem(
  model: StudioDocumentModel,
  operation: Extract<Operation, { op: 'move_item' }>,
  operationIndex: number,
  tracker: ApplyTracker,
  touched: Set<string>,
): void {
  const docKind = mapMoveKind(operation.kind)
  if (operation.sourceFile === operation.targetFile) {
    fail(operationIndex, 'targetFile', 'sourceFile 与 targetFile 相同')
  }
  const source = findFile(model, operation.sourceFile)
  if (!source || source.kind !== docKind) {
    fail(operationIndex, 'sourceFile', `未找到来源文件：${operation.sourceFile}`)
  }
  assertUnlocked(source, 'sourceFile', operationIndex)
  const sourceEntries = entriesForDocKind(source, docKind)
  if (!sourceEntries) {
    fail(operationIndex, 'sourceFile', `来源文件类别不匹配：${operation.sourceFile}`)
  }
  const sourceIndex = sourceEntries.findIndex((entry) => entry.id === operation.declarationId)
  if (sourceIndex < 0) {
    const elsewhere = findDeclarationElsewhere(model, docKind, operation.declarationId)
    if (elsewhere !== null) {
      fail(operationIndex, 'sourceFile', `sourceFile 与条目当前来源文件不一致：${elsewhere}`)
    }
    fail(operationIndex, 'sourceFile', `未找到条目：${operation.declarationId}`)
  }

  const targetExisting = findFile(model, operation.targetFile)
  let target: FileRecord
  if (targetExisting) {
    if (targetExisting.kind !== docKind) {
      fail(operationIndex, 'targetFile', `目标文件类别不匹配：${targetExisting.kind}`)
    }
    assertUnlocked(targetExisting, 'targetFile', operationIndex)
    if (targetExisting.doc === null) {
      targetExisting.doc = emptyEntriesDoc(docKind)
    } else if (targetExisting.doc.kind !== docKind) {
      fail(operationIndex, 'targetFile', `目标文件类别不匹配：${targetExisting.doc.kind}`)
    }
    const targetEntries = entriesForDocKind(targetExisting, docKind)
    if (!targetEntries) fail(operationIndex, 'targetFile', '目标文件类别不匹配')
    if (targetEntries.some((entry) => entry.id === operation.declarationId)) {
      fail(operationIndex, 'targetFile', `目标文件已包含同一条目：${operation.declarationId}`)
    }
    target = targetExisting
  } else {
    if (!isValidNewMapFilePath(operation.targetFile, docKind)) {
      fail(operationIndex, 'targetFile', `新建文件路径不合法或类别不匹配：${operation.targetFile}`)
    }
    assertCaseCollision(model, operation.targetFile, operationIndex)
    target = {
      path: operation.targetFile,
      kind: docKind,
      originalText: '',
      originalHash: EMPTY_SHA256,
      originalExists: false,
      doc: emptyEntriesDoc(docKind),
      lockedReason: null,
      status: 'added',
    }
    model.files.push(target)
  }
  const [moved] = sourceEntries.splice(sourceIndex, 1)
  const targetEntries = entriesForDocKind(target, docKind)
  if (!targetEntries) fail(operationIndex, 'targetFile', '目标文件类别不匹配')
  targetEntries.push(moved)
  touched.add(source.path)
  touched.add(target.path)
  tracker.moves.push({ sourceFile: operation.sourceFile })
}

function validatePoints(
  points: { x: number; y: number }[] | undefined,
  operationIndex: number,
  path: string,
): { x: number; y: number }[] {
  if (!points || !Array.isArray(points) || points.length < 2) {
    fail(operationIndex, path, 'points 至少需要 2 个坐标')
  }
  const result: { x: number; y: number }[] = []
  for (let i = 0; i < points.length; i += 1) {
    const point = points[i]
    const x = point?.x
    const y = point?.y
    if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) {
      fail(operationIndex, `${path}[${i}]`, '坐标必须是有限数字')
    }
    result.push({ x, y })
  }
  return result
}

function validateFinalZoom(
  layout: LayoutEntry,
  operationIndex: number,
  zoomLevelsChanged: boolean,
): void {
  const checkZoom = (
    zoom: [number, number] | undefined,
    path: string,
  ): void => {
    if (zoom === undefined) return
    const valid =
      Array.isArray(zoom) &&
      zoom.length === 2 &&
      Number.isInteger(zoom[0]) &&
      Number.isInteger(zoom[1]) &&
      zoom[0] >= 1 &&
      zoom[0] <= zoom[1] &&
      zoom[1] <= layout.zoom_levels
    if (!valid) {
      fail(
        operationIndex,
        zoomLevelsChanged ? 'layout.zoom_levels' : path,
        `zoom 超出 zoom_levels 范围（1 <= min <= max <= ${layout.zoom_levels}）`,
      )
    }
  }
  for (let i = 0; i < layout.nodes.length; i += 1) {
    checkZoom(layout.nodes[i].zoom, `layout.nodes[${i}].zoom`)
  }
  for (let i = 0; i < layout.links.length; i += 1) {
    checkZoom(layout.links[i].zoom, `layout.links[${i}].zoom`)
  }
}

function applyUpdateLayout(
  model: StudioDocumentModel,
  operation: Extract<Operation, { op: 'update_layout' }>,
  operationIndex: number,
  touched: Set<string>,
): void {
  const patch: LayoutPatch = operation.layout
  const existing = findFile(model, operation.targetFile)
  let baseLayout: LayoutEntry
  let file: FileRecord
  const creatingLayout = !existing || existing.doc === null
  if (existing) {
    if (existing.kind !== 'layout' || (existing.doc !== null && existing.doc.kind !== 'layout')) {
      fail(operationIndex, 'targetFile', `目标文件类别不匹配：${existing.kind}`)
    }
    assertUnlocked(existing, 'targetFile', operationIndex)
    file = existing
    if (existing.doc && existing.doc.kind === 'layout') {
      baseLayout = structuredClone(existing.doc.layout)
    } else {
      if (patch.zoom_levels === undefined) {
        fail(operationIndex, 'layout.zoom_levels', '新建布局文件必须提供 zoom_levels')
      }
      baseLayout = { background: null, zoom_levels: patch.zoom_levels, nodes: [], links: [] }
    }
  } else {
    if (!isValidNewMapFilePath(operation.targetFile, 'layout')) {
      fail(operationIndex, 'targetFile', `新建文件路径不合法或类别不匹配：${operation.targetFile}`)
    }
    assertCaseCollision(model, operation.targetFile, operationIndex)
    if (patch.zoom_levels === undefined) {
      fail(operationIndex, 'layout.zoom_levels', '新建布局文件必须提供 zoom_levels')
    }
    baseLayout = { background: null, zoom_levels: patch.zoom_levels, nodes: [], links: [] }
    file = {
      path: operation.targetFile,
      kind: 'layout',
      originalText: '',
      originalHash: EMPTY_SHA256,
      originalExists: false,
      doc: null,
      lockedReason: null,
      status: 'added',
    }
  }

  if (patch.background !== undefined) baseLayout.background = patch.background
  const zoomLevelsChanged = patch.zoom_levels !== undefined && !creatingLayout
  if (patch.zoom_levels !== undefined) baseLayout.zoom_levels = patch.zoom_levels
  const effectiveZoomLevels = baseLayout.zoom_levels

  if (patch.removeNodePlaces !== undefined) {
    const remove = new Set(patch.removeNodePlaces)
    baseLayout.nodes = baseLayout.nodes.filter((node) => !remove.has(node.place))
  }
  if (patch.removeLinkEdges !== undefined) {
    const remove = new Set(patch.removeLinkEdges)
    baseLayout.links = baseLayout.links.filter((link) => !remove.has(link.edge))
  }

  if (patch.nodes !== undefined) {
    const seen = new Set<string>()
    for (let i = 0; i < patch.nodes.length; i += 1) {
      const nodePatch = patch.nodes[i]
      if (seen.has(nodePatch.place)) {
        fail(operationIndex, `layout.nodes[${i}].place`, `节点补丁重复：${nodePatch.place}`)
      }
      seen.add(nodePatch.place)
      const existingNode = baseLayout.nodes.find((node) => node.place === nodePatch.place)
      const hasZoom = Object.prototype.hasOwnProperty.call(nodePatch, 'zoom')
      if (existingNode) {
        if (nodePatch.x !== undefined) existingNode.x = nodePatch.x
        if (nodePatch.y !== undefined) existingNode.y = nodePatch.y
        if (nodePatch.w !== undefined) existingNode.w = nodePatch.w
        if (nodePatch.h !== undefined) existingNode.h = nodePatch.h
        if (hasZoom) {
          if (nodePatch.zoom === null) {
            delete existingNode.zoom
          } else if (nodePatch.zoom !== undefined) {
            if (nodePatch.zoom[1] > effectiveZoomLevels) {
              fail(
                operationIndex,
                `layout.nodes[${i}].zoom`,
                `zoom 超出 zoom_levels 范围（1 <= min <= max <= ${effectiveZoomLevels}）`,
              )
            }
            existingNode.zoom = [nodePatch.zoom[0], nodePatch.zoom[1]]
          }
        }
      } else {
        const x = nodePatch.x
        const y = nodePatch.y
        const w = nodePatch.w
        const h = nodePatch.h
        if (
          x === undefined ||
          y === undefined ||
          w === undefined ||
          h === undefined ||
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          !Number.isFinite(w) ||
          !Number.isFinite(h)
        ) {
          fail(operationIndex, `layout.nodes[${i}]`, '新节点必须提供完整的 x/y/w/h')
        }
        const created: LayoutNodeEntry = {
          place: nodePatch.place,
          x,
          y,
          w,
          h,
        }
        if (hasZoom && nodePatch.zoom !== null && nodePatch.zoom !== undefined) {
          if (nodePatch.zoom[1] > effectiveZoomLevels) {
            fail(
              operationIndex,
              `layout.nodes[${i}].zoom`,
              `zoom 超出 zoom_levels 范围（1 <= min <= max <= ${effectiveZoomLevels}）`,
            )
          }
          created.zoom = [nodePatch.zoom[0], nodePatch.zoom[1]]
        }
        baseLayout.nodes.push(created)
      }
    }
  }

  if (patch.links !== undefined) {
    const seen = new Set<string>()
    for (let i = 0; i < patch.links.length; i += 1) {
      const linkPatch = patch.links[i]
      if (seen.has(linkPatch.edge)) {
        fail(operationIndex, `layout.links[${i}].edge`, `连线补丁重复：${linkPatch.edge}`)
      }
      seen.add(linkPatch.edge)
      const existingLink = baseLayout.links.find((link) => link.edge === linkPatch.edge)
      const hasZoom = Object.prototype.hasOwnProperty.call(linkPatch, 'zoom')
      if (existingLink) {
        if (linkPatch.points !== undefined) {
          existingLink.points = validatePoints(
            linkPatch.points,
            operationIndex,
            `layout.links[${i}].points`,
          )
        }
        if (hasZoom) {
          if (linkPatch.zoom === null) {
            delete existingLink.zoom
          } else if (linkPatch.zoom !== undefined) {
            if (linkPatch.zoom[1] > effectiveZoomLevels) {
              fail(
                operationIndex,
                `layout.links[${i}].zoom`,
                `zoom 超出 zoom_levels 范围（1 <= min <= max <= ${effectiveZoomLevels}）`,
              )
            }
            existingLink.zoom = [linkPatch.zoom[0], linkPatch.zoom[1]]
          }
        }
      } else {
        if (linkPatch.points === undefined) {
          fail(operationIndex, `layout.links[${i}]`, '新连线必须提供 points')
        }
        const created: LayoutLinkEntry = {
          edge: linkPatch.edge,
          points: validatePoints(
            linkPatch.points,
            operationIndex,
            `layout.links[${i}].points`,
          ),
        }
        if (hasZoom && linkPatch.zoom !== null && linkPatch.zoom !== undefined) {
          if (linkPatch.zoom[1] > effectiveZoomLevels) {
            fail(
              operationIndex,
              `layout.links[${i}].zoom`,
              `zoom 超出 zoom_levels 范围（1 <= min <= max <= ${effectiveZoomLevels}）`,
            )
          }
          created.zoom = [linkPatch.zoom[0], linkPatch.zoom[1]]
        }
        baseLayout.links.push(created)
      }
    }
  }

  validateFinalZoom(baseLayout, operationIndex, zoomLevelsChanged)
  file.doc = { kind: 'layout', layout: baseLayout }
  if (!existing) model.files.push(file)
  touched.add(file.path)
}

function finalizeModel(
  initial: StudioDocumentModel,
  current: StudioDocumentModel,
  touched: Set<string>,
): void {
  const removedPaths = new Set<string>()
  const emptiedPaths = new Set<string>()
  for (const file of current.files) {
    if (!touched.has(file.path)) continue
    const doc = file.doc
    if (
      doc &&
      (doc.kind === 'places' || doc.kind === 'regions' || doc.kind === 'edges') &&
      doc.entries.length === 0
    ) {
      if (file.originalExists) {
        file.doc = null
        file.status = 'deleted'
        emptiedPaths.add(file.path)
      } else {
        removedPaths.add(file.path)
      }
    }
  }
  if (removedPaths.size > 0) {
    current.files = current.files.filter((file) => !removedPaths.has(file.path))
  }
  for (const file of current.files) {
    const original = initial.files.find((candidate) => candidate.path === file.path)
    if (file.lockedReason != null || original?.lockedReason != null) {
      file.status = 'locked'
      continue
    }
    if (emptiedPaths.has(file.path)) {
      file.status = 'deleted'
    } else if (!original) {
      file.status = 'added'
    } else if (deepEqual(file.doc, original.doc)) {
      file.status = 'clean'
    } else if (file.doc === null) {
      file.status = 'deleted'
    } else if (original.originalExists === false) {
      file.status = 'added'
    } else {
      file.status = 'modified'
    }
  }
}

function isFileDeletedFinal(model: StudioDocumentModel, logicalPath: string): boolean {
  const file = findFile(model, logicalPath)
  return !file || file.doc === null || file.status === 'deleted'
}

function findFirstSurvivingPlaceForRegion(
  finalModel: StudioDocumentModel,
  regionId: string,
): string | null {
  const placeIds = new Set<string>()
  for (const file of finalModel.files) {
    const doc = file.doc
    if (!doc || doc.kind !== 'places') continue
    for (const entry of doc.entries) placeIds.add(entry.id)
  }
  const sorted = [...placeIds].sort(compareStrings)
  for (const placeId of sorted) {
    if (parentChainIncludes(finalModel, placeId, regionId)) return placeId
  }
  return null
}

function buildImpact(
  initial: StudioDocumentModel,
  finalModel: StudioDocumentModel,
  tracker: ApplyTracker,
): ImpactReport {
  const finalPlaceIds = new Set<string>()
  for (const file of finalModel.files) {
    const doc = file.doc
    if (!doc || doc.kind !== 'places') continue
    for (const entry of doc.entries) finalPlaceIds.add(entry.id)
  }
  const deletedPlaceIdsFinal = new Set<string>()
  for (const id of tracker.deletedPlaceIds) {
    if (!finalPlaceIds.has(id)) deletedPlaceIdsFinal.add(id)
  }

  const nodePriority: Record<ImpactNode['action'], number> = {
    update: 0,
    reparent: 1,
    delete: 2,
    'cascade-delete': 3,
  }
  const nodeMap = new Map<string, ImpactNode>()
  for (const node of tracker.nodeImpacts) {
    const key = `${node.kind}\u0000${node.id}`
    const existing = nodeMap.get(key)
    if (!existing || nodePriority[node.action] > nodePriority[existing.action]) {
      nodeMap.set(key, { id: node.id, kind: node.kind, action: node.action })
    }
  }
  const nodes = [...nodeMap.values()].sort(
    (a, b) => compareStrings(a.kind, b.kind) || compareStrings(a.id, b.id),
  )

  const edgePriority: Record<TrackedEdgeAction, number> = {
    update: 0,
    delete: 1,
    'cascade-delete': 2,
  }
  const edgeMap = new Map<string, ImpactEdge>()
  const addEdgeImpact = (
    logicalSourcePath: string,
    baseId: string,
    expanded: string[],
    action: TrackedEdgeAction,
  ): void => {
    const sourceFile = toRepoPath(initial.modName, logicalSourcePath)
    const key = `${sourceFile}\u0000${baseId}`
    const existing = edgeMap.get(key)
    if (!existing || edgePriority[action] > edgePriority[existing.action]) {
      edgeMap.set(key, {
        sourceFile,
        baseId,
        expandedEdgeIds: [...expanded],
        action,
      })
    }
  }
  for (const tracked of tracker.edgeImpacts) {
    addEdgeImpact(tracked.sourcePath, tracked.baseId, tracked.expandedEdgeIds, tracked.action)
  }

  const falseDeletedPlaceIds = new Set<string>()
  for (const event of tracker.deleteNodeEvents) {
    if (!event.allowEdgeCascade) {
      for (const id of event.deletedPlaceIds) falseDeletedPlaceIds.add(id)
    }
  }
  const danglingDeclarations: { logicalFile: string; entry: EdgeDeclarationEntry }[] = []
  for (const ref of collectEdgeRefs(finalModel)) {
    const touchesDeleted =
      (deletedPlaceIdsFinal.has(ref.entry.from) && falseDeletedPlaceIds.has(ref.entry.from)) ||
      (deletedPlaceIdsFinal.has(ref.entry.to) && falseDeletedPlaceIds.has(ref.entry.to))
    if (!touchesDeleted) continue
    danglingDeclarations.push({ logicalFile: ref.file.path, entry: ref.entry })
    addEdgeImpact(
      ref.file.path,
      ref.entry.id,
      expandEdgeIds(ref.entry),
      'update',
    )
  }
  danglingDeclarations.sort(
    (a, b) =>
      compareStrings(a.logicalFile, b.logicalFile) ||
      compareStrings(a.entry.id, b.entry.id),
  )
  const edges = [...edgeMap.values()].sort(
    (a, b) => compareStrings(a.sourceFile, b.sourceFile) || compareStrings(a.baseId, b.baseId),
  )

  const defaultEntries: ImpactDefaultEntry[] = []
  for (const ref of collectNodeRefs(initial)) {
    if (ref.kind !== 'region') continue
    const initialRegion = ref.entry as RegionEntry
    if (!tracker.deletedPlaceIds.has(initialRegion.default_entry)) continue
    const finalRegion = findNodeOfKind(finalModel, 'region', initialRegion.id)
    if (!finalRegion) continue
    const finalDefaultEntry = (finalRegion.entry as RegionEntry).default_entry
    const resolution: ImpactDefaultEntry['resolution'] = tracker.deletedPlaceIds.has(finalDefaultEntry)
      ? 'blocking'
      : 'repoint-in-batch'
    defaultEntries.push({
      regionId: initialRegion.id,
      placeId: initialRegion.default_entry,
      resolution,
    })
  }
  defaultEntries.sort((a, b) => compareStrings(a.regionId, b.regionId))

  const placeReferences: ImpactPlaceReference[] = []
  for (const ref of initial.externalPlaceReferences) {
    if (!tracker.deletedPlaceIds.has(ref.placeId)) continue
    if (findNodeOfKind(finalModel, 'place', ref.placeId)) continue
    placeReferences.push({
      source: ref.source,
      ownerId: ref.ownerId,
      file: ref.file,
      path: ref.path,
      placeId: ref.placeId,
      resolution: 'blocking',
    })
  }
  placeReferences.sort(
    (a, b) =>
      compareStrings(a.source, b.source) ||
      compareOptionalStrings(a.ownerId, b.ownerId) ||
      compareStrings(a.file, b.file) ||
      compareStrings(a.path, b.path),
  )

  const initialEdgeIds = new Set<string>()
  for (const ref of collectEdgeRefs(initial)) {
    for (const id of expandEdgeIds(ref.entry)) initialEdgeIds.add(id)
  }
  const finalEdgeIds = new Set<string>()
  for (const ref of collectEdgeRefs(finalModel)) {
    for (const id of expandEdgeIds(ref.entry)) finalEdgeIds.add(id)
  }
  const disappearedExpandedEdgeIds = new Set<string>()
  for (const id of initialEdgeIds) {
    if (!finalEdgeIds.has(id)) disappearedExpandedEdgeIds.add(id)
  }

  const layoutReferences: ImpactLayoutReference[] = []
  const layoutSeen = new Set<string>()
  for (const file of initial.files) {
    const doc = file.doc
    if (!doc || doc.kind !== 'layout') continue
    const layoutFile = toRepoPath(initial.modName, file.path)
    const finalLayoutFile = findFile(finalModel, file.path)
    const finalLayoutDoc = finalLayoutFile?.doc
    const finalLayout = finalLayoutDoc && finalLayoutDoc.kind === 'layout' ? finalLayoutDoc.layout : null
    for (const node of doc.layout.nodes) {
      if (!deletedPlaceIdsFinal.has(node.place)) continue
      const key = `${layoutFile}\u0000node\u0000${node.place}`
      if (layoutSeen.has(key)) continue
      layoutSeen.add(key)
      const stillContains =
        finalLayout !== null && finalLayout.nodes.some((candidate) => candidate.place === node.place)
      layoutReferences.push({
        layoutFile,
        kind: 'node',
        targetId: node.place,
        resolution: stillContains ? 'blocking' : 'cleanup-in-batch',
      })
    }
    for (const link of doc.layout.links) {
      if (!disappearedExpandedEdgeIds.has(link.edge)) continue
      const key = `${layoutFile}\u0000link\u0000${link.edge}`
      if (layoutSeen.has(key)) continue
      layoutSeen.add(key)
      const stillContains =
        finalLayout !== null && finalLayout.links.some((candidate) => candidate.edge === link.edge)
      layoutReferences.push({
        layoutFile,
        kind: 'link',
        targetId: link.edge,
        resolution: stillContains ? 'blocking' : 'cleanup-in-batch',
      })
    }
  }
  layoutReferences.sort(
    (a, b) =>
      compareStrings(a.layoutFile, b.layoutFile) ||
      compareStrings(a.kind, b.kind) ||
      compareStrings(a.targetId, b.targetId),
  )

  const suggestions: Operation[] = []
  for (const defaultEntry of defaultEntries) {
    if (defaultEntry.resolution !== 'blocking') continue
    const finalRegion = findNodeOfKind(finalModel, 'region', defaultEntry.regionId)
    if (!finalRegion) continue
    const candidate = findFirstSurvivingPlaceForRegion(finalModel, defaultEntry.regionId)
    if (candidate === null) continue
    const region = finalRegion.entry as RegionEntry
    suggestions.push({
      op: 'upsert_region',
      targetFile: finalRegion.file.path,
      region: {
        id: region.id,
        name: region.name,
        type: region.type,
        tags: [...region.tags],
        parent: region.parent,
        default_entry: candidate,
      },
    })
  }

  const layoutGroups = new Map<
    string,
    { logicalFile: string; removeNodePlaces: Set<string>; removeLinkEdges: Set<string> }
  >()
  for (const ref of layoutReferences) {
    if (ref.resolution !== 'blocking') continue
    const logicalFile = toModLogicalPath(initial.modName, ref.layoutFile)
    if (logicalFile === null) continue
    let group = layoutGroups.get(ref.layoutFile)
    if (!group) {
      group = { logicalFile, removeNodePlaces: new Set(), removeLinkEdges: new Set() }
      layoutGroups.set(ref.layoutFile, group)
    }
    if (ref.kind === 'node' && deletedPlaceIdsFinal.has(ref.targetId)) {
      group.removeNodePlaces.add(ref.targetId)
    } else if (ref.kind === 'link' && disappearedExpandedEdgeIds.has(ref.targetId)) {
      group.removeLinkEdges.add(ref.targetId)
    }
  }
  for (const group of layoutGroups.values()) {
    const patch: LayoutPatch = {}
    if (group.removeNodePlaces.size > 0) {
      patch.removeNodePlaces = [...group.removeNodePlaces].sort(compareStrings)
    }
    if (group.removeLinkEdges.size > 0) {
      patch.removeLinkEdges = [...group.removeLinkEdges].sort(compareStrings)
    }
    suggestions.push({
      op: 'update_layout',
      targetFile: group.logicalFile,
      layout: patch,
    })
  }

  const danglingSuggestionKeys = new Set<string>()
  for (const declaration of danglingDeclarations) {
    const key = `${declaration.logicalFile}\u0000${declaration.entry.id}`
    if (danglingSuggestionKeys.has(key)) continue
    danglingSuggestionKeys.add(key)
    suggestions.push({
      op: 'delete_edge_declaration',
      sourceFile: declaration.logicalFile,
      baseId: declaration.entry.id,
    })
  }

  const suggestionTypeOrder: Record<string, number> = {
    delete_edge_declaration: 0,
    upsert_region: 1,
    update_layout: 2,
  }
  const suggestionTarget = (operation: Operation): string => {
    if (operation.op === 'delete_edge_declaration') return operation.sourceFile
    if (operation.op === 'upsert_region') return operation.region.id
    if (operation.op === 'update_layout') return operation.targetFile
    return ''
  }
  const uniqueSuggestions = new Map<string, Operation>()
  for (const suggestion of suggestions) {
    uniqueSuggestions.set(JSON.stringify(suggestion), suggestion)
  }
  const sortedSuggestions = [...uniqueSuggestions.values()].sort((a, b) => {
    const typeDifference =
      (suggestionTypeOrder[a.op] ?? 99) - (suggestionTypeOrder[b.op] ?? 99)
    if (typeDifference !== 0) return typeDifference
    const targetDifference = compareStrings(suggestionTarget(a), suggestionTarget(b))
    if (targetDifference !== 0) return targetDifference
    return compareStrings(JSON.stringify(a), JSON.stringify(b))
  })

  const requiresConfirmation =
    tracker.hasDeleteNode ||
    tracker.hasDeleteEdge ||
    tracker.moves.some((move) => isFileDeletedFinal(finalModel, move.sourceFile))

  return {
    nodes,
    edges,
    defaultEntries,
    placeReferences,
    layoutReferences,
    requiresConfirmation,
    suggestedCleanupOperations: sortedSuggestions,
  }
}

function emptyImpact(): ImpactReport {
  return {
    nodes: [],
    edges: [],
    defaultEntries: [],
    placeReferences: [],
    layoutReferences: [],
    requiresConfirmation: false,
    suggestedCleanupOperations: [],
  }
}

export function validateAndNormalizeOperations(
  input: unknown,
  options?: { aiMode?: boolean },
): OperationValidationResult {
  return validateOperationShape(input, options)
}

export function applyOperations(
  model: StudioDocumentModel,
  operations: readonly Operation[],
): OperationApplyResult {
  const shape = validateOperationShape(operations)
  if (!shape.ok) return { ok: false, issues: shape.issues }
  if (shape.operations.length === 0) {
    return {
      ok: true,
      model: structuredClone(model),
      changedFiles: [],
      impact: emptyImpact(),
    }
  }

  const initial = structuredClone(model)
  const current = structuredClone(model)
  const touched = new Set<string>()
  const tracker: ApplyTracker = {
    nodeImpacts: [],
    edgeImpacts: [],
    deleteNodeEvents: [],
    deletedPlaceIds: new Set(),
    moves: [],
    hasDeleteNode: false,
    hasDeleteEdge: false,
  }

  try {
    for (let operationIndex = 0; operationIndex < shape.operations.length; operationIndex += 1) {
      const operation = shape.operations[operationIndex]
      switch (operation.op) {
        case 'upsert_place':
          applyUpsertPlace(current, operation, operationIndex, tracker, touched)
          break
        case 'upsert_region':
          applyUpsertRegion(current, operation, operationIndex, tracker, touched)
          break
        case 'upsert_edge_declaration':
          applyUpsertEdge(current, operation, operationIndex, tracker, touched)
          break
        case 'delete_node':
          applyDeleteNode(current, operation, operationIndex, tracker, touched)
          break
        case 'delete_edge_declaration':
          applyDeleteEdgeDeclaration(current, operation, operationIndex, tracker, touched)
          break
        case 'move_item':
          applyMoveItem(current, operation, operationIndex, tracker, touched)
          break
        case 'update_layout':
          applyUpdateLayout(current, operation, operationIndex, touched)
          break
      }
    }
  } catch (error) {
    if (error instanceof OperationFailure) {
      return { ok: false, issues: [error.issue] }
    }
    throw error
  }

  finalizeModel(initial, current, touched)
  const impact = buildImpact(initial, current, tracker)
  const changedFiles = current.files
    .filter(
      (file) => file.status === 'added' || file.status === 'modified' || file.status === 'deleted',
    )
    .map((file) => file.path)
    .sort(compareStrings)
  return { ok: true, model: current, changedFiles, impact }
}

export function hasBlockingImpact(impact: ImpactReport): boolean {
  return (
    impact.placeReferences.length > 0 ||
    impact.defaultEntries.some((entry) => entry.resolution === 'blocking') ||
    impact.layoutReferences.some((reference) => reference.resolution === 'blocking') ||
    impact.suggestedCleanupOperations.some((operation) => operation.op === 'delete_edge_declaration')
  )
}

export function findNode(
  model: StudioDocumentModel,
  id: string,
): {
  kind: NodeKind
  file: string
  entryIndex: number
  entry: PlaceEntry | RegionEntry
} | null {
  const found = findAnyNodeRef(model, id)
  if (!found) return null
  return {
    kind: found.kind,
    file: found.file.path,
    entryIndex: found.entryIndex,
    entry: found.entry,
  }
}

export function findEdgeDeclaration(
  model: StudioDocumentModel,
  sourceFile: string,
  baseId: string,
): { seedIndex: number; entry: EdgeDeclarationEntry } | null {
  const file = findFile(model, sourceFile)
  const doc = file?.doc
  if (!doc || doc.kind !== 'edges') return null
  for (let i = 0; i < doc.entries.length; i += 1) {
    if (doc.entries[i].id === baseId) {
      return { seedIndex: i, entry: doc.entries[i] }
    }
  }
  return null
}
