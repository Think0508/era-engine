// Atomic-ish multi-file write transaction: manifest lock verification, backups, temp files with
// fsync, explicit rollback, per-mod mutex and in-memory apply log. All paths in results are repo-relative.
import { randomBytes } from 'node:crypto'
import { open, lstat, realpath, readFile, writeFile, mkdir, rename, unlink, rmdir, rm } from 'node:fs/promises'
import { tmpdir as osTmpdir } from 'node:os'
import path from 'node:path'
import { isSafeMapLogicalPath } from '../../tools/map-studio/shared/contracts'
import type { AppliedFileDto, InputManifest } from '../../tools/map-studio/shared/contracts'
import type { PreparedFileEntry } from './preview-store'
import { compareManifests, createInputManifest, sha256Hex } from './workspace'

export interface StudioFileHandle {
  write(data: Buffer): Promise<void>
  sync(): Promise<void>
  close(): Promise<void>
}

export interface StudioFs {
  lstat(path: string): Promise<{ isSymbolicLink(): boolean; isDirectory(): boolean; isFile(): boolean }>
  realpath(path: string): Promise<string>
  readFile(path: string): Promise<Buffer>
  writeFile(path: string, data: Buffer | Uint8Array | string, options?: { flag?: string }): Promise<void>
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>
  rename(oldPath: string, newPath: string): Promise<void>
  unlink(path: string): Promise<void>
  rmdir(path: string): Promise<void>
  openWrite(path: string): Promise<StudioFileHandle>
  tmpdir(): string
  rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>
}

export const defaultStudioFs: StudioFs = {
  lstat: async (target) => lstat(target),
  realpath: (target) => realpath(target),
  readFile: (target) => readFile(target),
  writeFile: async (target, data, options) => {
    await writeFile(target, data, options)
  },
  mkdir: async (target, options) => {
    await mkdir(target, options)
  },
  rename: (oldPath, newPath) => rename(oldPath, newPath),
  unlink: (target) => unlink(target),
  rmdir: (target) => rmdir(target),
  openWrite: async (target) => {
    let handle: Awaited<ReturnType<typeof open>>
    try {
      handle = await open(target, 'w')
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code
      if (code !== 'EISDIR' && code !== 'EPERM') throw error
      const isDirectory = await lstat(target)
        .then((entry) => entry.isDirectory())
        .catch(() => false)
      if (!isDirectory) throw error
      handle = await open(target, 'r')
    }
    return {
      write: async (data) => {
        let offset = 0
        while (offset < data.length) {
          const result = await handle.write(data, offset, data.length - offset, null)
          if (result.bytesWritten <= 0) throw new Error('写入未取得进展')
          offset += result.bytesWritten
        }
      },
      sync: () => handle.sync(),
      close: () => handle.close(),
    }
  },
  tmpdir: () => osTmpdir(),
  rm: async (target, options) => {
    await rm(target, options)
  },
}

export class ModMutex {
  #tails: Map<string, Promise<void>>

  constructor() {
    this.#tails = new Map()
  }

  async run<T>(modName: string, task: () => Promise<T>): Promise<T> {
    const previous = this.#tails.get(modName) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.then(() => gate)
    this.#tails.set(modName, tail)
    await previous
    try {
      return await task()
    } finally {
      release()
      void tail.then(() => {
        if (this.#tails.get(modName) === tail) this.#tails.delete(modName)
      })
    }
  }
}

export interface WriteTransactionInput {
  rootDir: string
  modName: string
  manifest: InputManifest
  entries: readonly PreparedFileEntry[]
  fs?: StudioFs
  clock: () => number
  log?: ApplyLog
  onError?: (error: unknown) => void
}

export interface WriteSuccess {
  ok: true
  appliedAt: number
  backupId: string
  logId: string
  files: AppliedFileDto[]
  manifest: InputManifest
}

export type WriteTransactionResult =
  | WriteSuccess
  | { ok: false; kind: 'conflict'; conflictFiles: string[] }
  | {
    ok: false
    kind: 'write_failed'
    message: string
    backupId: string
    logId: string
    originalError: string
    rollbackErrors: { file: string; reason: string }[]
  }

export interface ApplyLogEntry {
  logId: string
  modName: string
  appliedAt: number
  backupId: string
  files: AppliedFileDto[]
}

const MAX_LOG_ENTRIES = 50

export class ApplyLog {
  #entries: ApplyLogEntry[]

  constructor() {
    this.#entries = []
  }

  add(entry: ApplyLogEntry): void {
    this.#entries.push(entry)
    while (this.#entries.length > MAX_LOG_ENTRIES) this.#entries.shift()
  }

  list(): readonly ApplyLogEntry[] {
    return [...this.#entries]
  }
}

interface TransactionContext {
  rootDir: string
  resolvedRoot: string
  realRoot: string
  modName: string
  modRoot: string
  modMapsRoot: string
  fs: StudioFs
  knownPaths: string[]
}

interface ResolvedEntry {
  entry: PreparedFileEntry
  target: string
}

interface Mutation {
  kind: 'added' | 'modified' | 'deleted'
  entry: PreparedFileEntry
  target: string
  originalBytes: Buffer | null
}

interface ErrorWithCode {
  code?: string
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function isNotFoundError(error: unknown): boolean {
  const code = (error as ErrorWithCode | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

async function tryLstat(fs: StudioFs, target: string): Promise<Awaited<ReturnType<StudioFs['lstat']>> | null> {
  try {
    return await fs.lstat(target)
  } catch (error) {
    if (isNotFoundError(error)) return null
    throw error
  }
}

function isWithinOrEqual(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function sanitizeMessage(raw: string, knownPaths: readonly string[]): string {
  let output = raw
  const uniquePaths = [...new Set(knownPaths.filter((item) => item.length > 0))]
    .sort((a, b) => b.length - a.length)
  for (const known of uniquePaths) {
    output = output.replace(new RegExp(escapeRegExp(known), 'gi'), '<path>')
  }
  output = output
    .replace(/(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s'"(),;]*/g, '<path>')
    .replace(/\\\\[^\s'"(),;]+/g, '<path>')
    .replace(/(?<![A-Za-z0-9:._/\\>-])\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+/g, '<path>')
  return output
}

function sanitizeError(error: unknown, ctx: Pick<TransactionContext, 'knownPaths'>): string {
  const raw = error instanceof Error ? error.message : String(error)
  return sanitizeMessage(raw, ctx.knownPaths)
}

function safePathError(repoFile: string, reason: string): Error {
  return new Error(`${reason}：${repoFile}`)
}

function repoRelativeFromAbs(ctx: TransactionContext, absPath: string): string {
  const relative = path.relative(ctx.resolvedRoot, absPath)
  return relative.split(path.sep).join('/')
}

async function realMapsRootOrNull(ctx: TransactionContext): Promise<string | null> {
  try {
    return await ctx.fs.realpath(ctx.modMapsRoot)
  } catch (error) {
    if (isNotFoundError(error)) return null
    throw error
  }
}

async function verifyPathContainment(
  ctx: TransactionContext,
  target: string,
  repoFile: string,
): Promise<void> {
  const { fs, resolvedRoot, realRoot, modRoot, modMapsRoot } = ctx
  const relRoot = path.relative(resolvedRoot, target)
  const relMod = path.relative(modRoot, target)
  const relMaps = path.relative(modMapsRoot, target)
  if (
    relRoot === ''
    || relRoot.startsWith('..')
    || path.isAbsolute(relRoot)
    || relMod === ''
    || relMod.startsWith('..')
    || path.isAbsolute(relMod)
    || relMaps === ''
    || relMaps.startsWith('..')
    || path.isAbsolute(relMaps)
  ) {
    throw safePathError(repoFile, '目标路径越界')
  }

  const segments = relRoot.split(path.sep)
  let current = resolvedRoot
  let lastExisting = resolvedRoot
  let targetStat: Awaited<ReturnType<StudioFs['lstat']>> | null = null
  for (let i = 0; i < segments.length; i += 1) {
    current = path.join(current, segments[i])
    const stat = await tryLstat(fs, current)
    if (!stat) break
    if (stat.isSymbolicLink()) throw safePathError(repoFile, '路径包含符号链接，已拒绝写入')
    const realCurrent = await fs.realpath(current)
    if (!isWithinOrEqual(realRoot, realCurrent)) {
      throw safePathError(repoFile, '路径真实位置越界')
    }
    const realMaps = await realMapsRootOrNull(ctx)
    const isAtOrUnderMaps = current === modMapsRoot || isWithinOrEqual(modMapsRoot, current)
    if (realMaps !== null && isAtOrUnderMaps && !isWithinOrEqual(realMaps, realCurrent)) {
      throw safePathError(repoFile, '路径真实位置越界')
    }
    lastExisting = current
    if (i === segments.length - 1) targetStat = stat
    else if (!stat.isDirectory()) throw safePathError(repoFile, '路径父级不是目录')
  }

  if (targetStat) {
    if (targetStat.isSymbolicLink()) throw safePathError(repoFile, '目标路径是符号链接')
    const realTarget = await fs.realpath(target)
    if (!isWithinOrEqual(realRoot, realTarget)) {
      throw safePathError(repoFile, '目标真实位置越界')
    }
    const realMaps = await realMapsRootOrNull(ctx)
    if (realMaps !== null && !isWithinOrEqual(realMaps, realTarget)) {
      throw safePathError(repoFile, '目标真实位置越界')
    }
  }

  // Verify the nearest existing ancestor (or the parent directory if it exists).
  const parentDir = path.dirname(target)
  const parentStat = await tryLstat(fs, parentDir)
  if (parentStat && parentStat.isSymbolicLink()) {
    throw safePathError(repoFile, '目标父目录是符号链接')
  }
  const anchor = parentStat ? parentDir : lastExisting
  const anchorReal = await fs.realpath(anchor)
  if (!isWithinOrEqual(realRoot, anchorReal)) {
    throw safePathError(repoFile, '目标父目录真实位置越界')
  }
  const realMaps = await realMapsRootOrNull(ctx)
  const anchorUnderMaps = anchor === modMapsRoot || isWithinOrEqual(modMapsRoot, anchor)
  if (realMaps !== null && anchorUnderMaps && !isWithinOrEqual(realMaps, anchorReal)) {
    throw safePathError(repoFile, '目标父目录真实位置越界')
  }
}

async function ensureParentDirs(
  ctx: TransactionContext,
  target: string,
  repoFile: string,
  createdDirs: string[],
): Promise<void> {
  const parentDir = path.dirname(target)
  const relative = path.relative(ctx.resolvedRoot, parentDir)
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw safePathError(repoFile, '目标父目录越界')
  }
  const segments = relative.split(path.sep)
  let current = ctx.resolvedRoot
  for (const segment of segments) {
    current = path.join(current, segment)
    let stat = await tryLstat(ctx.fs, current)
    if (!stat) {
      try {
        await ctx.fs.mkdir(current)
        createdDirs.push(current)
      } catch (error) {
        const code = (error as ErrorWithCode | null)?.code
        if (code !== 'EEXIST') throw error
      }
      stat = await tryLstat(ctx.fs, current)
    }
    if (!stat) throw safePathError(repoFile, '无法创建目标父目录')
    if (stat.isSymbolicLink()) throw safePathError(repoFile, '路径包含符号链接，已拒绝写入')
    if (!stat.isDirectory()) throw safePathError(repoFile, '路径父级不是目录')
    const realCurrent = await ctx.fs.realpath(current)
    if (!isWithinOrEqual(ctx.realRoot, realCurrent)) {
      throw safePathError(repoFile, '目标父目录真实位置越界')
    }
    const realMaps = await realMapsRootOrNull(ctx)
    const isAtOrUnderMaps = current === ctx.modMapsRoot || isWithinOrEqual(ctx.modMapsRoot, current)
    if (realMaps !== null && isAtOrUnderMaps && !isWithinOrEqual(realMaps, realCurrent)) {
      throw safePathError(repoFile, '目标父目录真实位置越界')
    }
  }
}

async function syncDirBestEffort(fs: StudioFs, dir: string): Promise<void> {
  let handle: StudioFileHandle | null = null
  try {
    handle = await fs.openWrite(dir)
    await handle.sync()
  } catch {
    // Directory fsync is unsupported on some platforms (notably Windows); best effort only.
  } finally {
    if (handle) {
      try {
        await handle.close()
      } catch {
        // ignore close errors
      }
    }
  }
}

async function writeTempFile(fs: StudioFs, target: string, bytes: Buffer): Promise<string> {
  const tempPath = path.join(path.dirname(target), `.map-studio-${randomBytes(8).toString('hex')}.tmp`)
  let handle: StudioFileHandle | null = null
  try {
    handle = await fs.openWrite(tempPath)
    await handle.write(bytes)
    await handle.sync()
  } catch (error) {
    if (handle) {
      try {
        await handle.close()
      } catch {
        // ignore close failure while cleaning up
      }
    }
    await cleanupTempFile(fs, tempPath)
    throw error
  }
  try {
    await handle.close()
  } catch (error) {
    await cleanupTempFile(fs, tempPath)
    throw error
  }
  return tempPath
}

async function cleanupTempFile(fs: StudioFs, tempPath: string | null): Promise<void> {
  if (!tempPath) return
  try {
    await fs.unlink(tempPath)
  } catch {
    // best effort cleanup of temp file
  }
}

function failResult(
  ctx: Pick<TransactionContext, 'knownPaths'>,
  backupId: string,
  logId: string,
  error: unknown,
  rollbackErrors: { file: string; reason: string }[],
  onError?: (error: unknown) => void,
): WriteTransactionResult {
  if (onError) {
    try {
      onError(error)
    } catch {
      // Logging callbacks must never mask the original transaction failure.
    }
  }
  const originalError = sanitizeError(error, ctx)
  return {
    ok: false,
    kind: 'write_failed',
    message: rollbackErrors.length > 0 ? '写入失败，且回滚存在错误' : '写入失败，已回滚',
    backupId,
    logId,
    originalError,
    rollbackErrors,
  }
}

async function rollbackMutations(
  ctx: TransactionContext,
  mutations: readonly Mutation[],
  createdDirs: readonly string[],
): Promise<{ file: string; reason: string }[]> {
  const errors: { file: string; reason: string }[] = []
  for (let index = mutations.length - 1; index >= 0; index -= 1) {
    const mutation = mutations[index]
    try {
      if (mutation.kind === 'added') {
        try {
          await ctx.fs.unlink(mutation.target)
        } catch (error) {
          if (!isNotFoundError(error)) throw error
        }
        continue
      }
      if (mutation.originalBytes === null) {
        throw new Error('缺少备份原字节')
      }
      const tempPath = await writeTempFile(ctx.fs, mutation.target, mutation.originalBytes)
      try {
        await ctx.fs.rename(tempPath, mutation.target)
      } catch (error) {
        await cleanupTempFile(ctx.fs, tempPath)
        throw error
      }
      await syncDirBestEffort(ctx.fs, path.dirname(mutation.target))
    } catch (error) {
      errors.push({
        file: mutation.entry.repoFile,
        reason: sanitizeError(error, ctx),
      })
    }
  }

  const orderedDirs = [...createdDirs].sort((a, b) => {
    const depthDiff = b.split(path.sep).length - a.split(path.sep).length
    return depthDiff !== 0 ? depthDiff : b.length - a.length
  })
  for (const dir of orderedDirs) {
    try {
      await ctx.fs.rmdir(dir)
    } catch (error) {
      const code = (error as ErrorWithCode | null)?.code
      if (code === 'ENOTEMPTY' || code === 'ENOENT') continue
      errors.push({
        file: `${repoRelativeFromAbs(ctx, dir)}/`,
        reason: sanitizeError(error, ctx),
      })
    }
  }
  return errors
}

export async function applyWriteTransaction(input: WriteTransactionInput): Promise<WriteTransactionResult> {
  const fs = input.fs ?? defaultStudioFs
  const backupId = randomBytes(16).toString('base64url')
  const logId = randomBytes(12).toString('base64url')
  const resolvedRoot = path.resolve(input.rootDir)
  const knownPaths: string[] = [input.rootDir, resolvedRoot, fs.tmpdir(), path.join(fs.tmpdir(), 'map-studio')]
  let ctx: TransactionContext | null = null

  try {
    if (
      typeof input.modName !== 'string'
      || input.modName === ''
      || input.modName === '.'
      || input.modName === '..'
      || input.modName.includes('/')
      || input.modName.includes('\\')
      || hasControlCharacters(input.modName)
    ) {
      throw new Error('模组名不安全')
    }

    const modRoot = path.join(resolvedRoot, 'mods', input.modName)
    const modMapsRoot = path.join(modRoot, 'maps')
    const realRoot = await fs.realpath(resolvedRoot)
    knownPaths.push(modRoot, modMapsRoot, realRoot)
    ctx = {
      rootDir: input.rootDir,
      resolvedRoot,
      realRoot,
      modName: input.modName,
      modRoot,
      modMapsRoot,
      fs,
      knownPaths,
    }

    // 1. Validate logical paths and entry states before doing any work.
    const resolvedEntries: ResolvedEntry[] = []
    for (const entry of input.entries) {
      if (!isSafeMapLogicalPath(entry.logicalPath)) {
        throw safePathError(entry.repoFile, '非法地图逻辑路径')
      }
      if (entry.status === 'added' && entry.existed) {
        throw safePathError(entry.repoFile, '新增文件状态不一致')
      }
      if (entry.status !== 'added' && !entry.existed) {
        throw safePathError(entry.repoFile, '文件存在状态不一致')
      }
      if (entry.status === 'deleted') {
        if (entry.newBytes !== null || entry.newText !== null) {
          throw safePathError(entry.repoFile, '删除文件状态不一致')
        }
      } else if (entry.newBytes === null || entry.newText === null) {
        throw safePathError(entry.repoFile, '缺少待写入内容')
      }
      const target = path.join(modRoot, ...entry.logicalPath.split('/'))
      const repoPath = `mods/${input.modName}/${entry.logicalPath}`
      if (entry.repoFile !== repoPath) {
        throw safePathError(entry.repoFile, '仓库路径与逻辑路径不一致')
      }
      resolvedEntries.push({ entry, target })
    }

    // 2. Defense-in-depth case-insensitive collision preflight against the manifest snapshot.
    const conflictFiles = new Set<string>()
    const existingMapFiles = input.manifest.files
      .filter((item) => item.file.startsWith(`mods/${input.modName}/maps/`))
    const directoryNames = new Map<string, string[]>()
    for (const directory of input.manifest.directories) {
      directoryNames.set(directory.dir, directory.names)
    }
    const seenRepoLower = new Map<string, string>()
    const seenDirPrefixes = new Map<string, { exact: string; repoFile: string }>()
    for (const resolved of resolvedEntries) {
      const repoFile = resolved.entry.repoFile
      const parts = repoFile.split('/')
      for (let index = 0; index < parts.length; index += 1) {
        const parentRepo = parts.slice(0, index).join('/')
        const names = directoryNames.get(parentRepo)
        if (!names || names.length === 0) continue
        const component = parts[index]
        const lowerComponent = component.toLowerCase()
        const wantsDirectory = index < parts.length - 1
        for (const name of names) {
          const isDirectoryEntry = name.endsWith('/')
          const baseName = isDirectoryEntry ? name.slice(0, -1) : name
          if (baseName.toLowerCase() !== lowerComponent) continue
          const differentCase = baseName !== component
          if (wantsDirectory) {
            if (!isDirectoryEntry || differentCase) {
              conflictFiles.add(`${parentRepo}/${name}`)
            }
          } else if (isDirectoryEntry || differentCase) {
            conflictFiles.add(`${parentRepo}/${name}`)
          }
        }
      }
      const lowerRepo = repoFile.toLowerCase()
      for (const existing of existingMapFiles) {
        if (existing.file === repoFile) continue
        if (existing.file.toLowerCase() === lowerRepo) conflictFiles.add(existing.file)
      }
      const seenExact = seenRepoLower.get(lowerRepo)
      if (seenExact !== undefined) {
        conflictFiles.add(seenExact)
        conflictFiles.add(repoFile)
      } else {
        seenRepoLower.set(lowerRepo, repoFile)
      }
      for (let index = 0; index < parts.length - 1; index += 1) {
        const prefix = parts.slice(0, index + 1).join('/')
        const lowerPrefix = prefix.toLowerCase()
        const existingPrefix = seenDirPrefixes.get(lowerPrefix)
        if (existingPrefix && existingPrefix.exact !== prefix) {
          conflictFiles.add(existingPrefix.repoFile)
          conflictFiles.add(repoFile)
        } else if (!existingPrefix) {
          seenDirPrefixes.set(lowerPrefix, { exact: prefix, repoFile })
        }
      }
    }
    if (conflictFiles.size > 0) {
      return { ok: false, kind: 'conflict', conflictFiles: [...conflictFiles].sort(compareStrings) }
    }

    // 2b. Resolve symlink/realpath containment only after collision preflight so
    // file-vs-directory collisions surface as 409 conflicts instead of path errors.
    for (const resolved of resolvedEntries) {
      await verifyPathContainment(ctx, resolved.target, resolved.entry.repoFile)
    }

    // 3. Verify the full input manifest inside the transaction.
    const expectedAbsentFiles = input.entries
      .filter((entry) => !entry.existed)
      .map((entry) => entry.repoFile)
    const actualManifest = createInputManifest(input.rootDir, input.modName, { expectedAbsentFiles })
    const manifestConflicts = compareManifests(input.manifest, actualManifest)
    if (manifestConflicts.length > 0) {
      return { ok: false, kind: 'conflict', conflictFiles: manifestConflicts }
    }

    // 4. Backup originals (and record absent files) before mutating targets.
    const backupDir = path.join(fs.tmpdir(), 'map-studio', backupId)
    knownPaths.push(backupDir)
    const originalByRepo = new Map<string, Buffer>()
    const metaEntries: {
      logicalPath: string
      repoFile: string
      status: PreparedFileEntry['status']
      existed: boolean
      backupFile: string | null
    }[] = []

    try {
      await fs.mkdir(backupDir, { recursive: true })
      for (let index = 0; index < resolvedEntries.length; index += 1) {
        const { entry, target } = resolvedEntries[index]
        if (entry.status === 'added' || !entry.existed) {
          metaEntries.push({
            logicalPath: entry.logicalPath,
            repoFile: entry.repoFile,
            status: entry.status,
            existed: false,
            backupFile: null,
          })
          continue
        }
        const originalBytes = await fs.readFile(target)
        originalByRepo.set(entry.repoFile, originalBytes)
        const backupFile = `file-${index}.bin`
        await fs.writeFile(path.join(backupDir, backupFile), originalBytes)
        metaEntries.push({
          logicalPath: entry.logicalPath,
          repoFile: entry.repoFile,
          status: entry.status,
          existed: true,
          backupFile,
        })
      }
      const meta = {
        backupId,
        modName: input.modName,
        files: metaEntries,
      }
      await fs.writeFile(path.join(backupDir, 'meta.json'), JSON.stringify(meta, null, 2))
    } catch (error) {
      return failResult(ctx, backupId, logId, error, [], input.onError)
    }

    // 5. Apply writes/adds first (stable order), then deletes.
    const createdDirs: string[] = []
    const mutations: Mutation[] = []
    let currentTemp: string | null = null
    const writeEntries = resolvedEntries.filter((item) => item.entry.status !== 'deleted')
    const deleteEntries = resolvedEntries.filter((item) => item.entry.status === 'deleted')

    try {
      for (const { entry, target } of writeEntries) {
        await ensureParentDirs(ctx, target, entry.repoFile, createdDirs)
        await verifyPathContainment(ctx, target, entry.repoFile)
        if (!entry.newBytes) throw safePathError(entry.repoFile, '缺少待写入内容')
        const tempPath = await writeTempFile(fs, target, entry.newBytes)
        currentTemp = tempPath
        // Re-validate immediately before rename to reject symlink/junction swaps.
        await verifyPathContainment(ctx, target, entry.repoFile)
        const existingTarget = await tryLstat(fs, target)
        if (existingTarget) {
          if (existingTarget.isSymbolicLink()) throw safePathError(entry.repoFile, '目标路径是符号链接')
          if (!existingTarget.isFile()) throw safePathError(entry.repoFile, '目标路径不是普通文件')
        }
        await fs.rename(tempPath, target)
        currentTemp = null
        mutations.push({
          kind: entry.status === 'added' ? 'added' : 'modified',
          entry,
          target,
          originalBytes: entry.existed ? originalByRepo.get(entry.repoFile) ?? null : null,
        })
        await syncDirBestEffort(fs, path.dirname(target))
      }

      for (const { entry, target } of deleteEntries) {
        await verifyPathContainment(ctx, target, entry.repoFile)
        const targetStat = await tryLstat(fs, target)
        if (!targetStat) throw safePathError(entry.repoFile, '目标文件不存在')
        if (targetStat.isSymbolicLink()) throw safePathError(entry.repoFile, '目标路径是符号链接')
        if (!targetStat.isFile()) throw safePathError(entry.repoFile, '目标路径不是普通文件')
        await fs.unlink(target)
        mutations.push({
          kind: 'deleted',
          entry,
          target,
          originalBytes: originalByRepo.get(entry.repoFile) ?? null,
        })
        await syncDirBestEffort(fs, path.dirname(target))
      }
    } catch (error) {
      await cleanupTempFile(fs, currentTemp)
      const rollbackErrors = await rollbackMutations(ctx, mutations, createdDirs)
      return failResult(ctx, backupId, logId, error, rollbackErrors, input.onError)
    }

    // 6. Success: rebuild the post-write manifest and application log. Any failure
    // here happens after disk mutations, so roll everything back before reporting.
    let appliedAt: number
    let postManifest: InputManifest
    let files: AppliedFileDto[]
    try {
      appliedAt = input.clock()
      postManifest = createInputManifest(input.rootDir, input.modName)
      files = resolvedEntries
        .map(({ entry }) => ({
          file: entry.repoFile,
          status: entry.status,
          sha256: entry.status === 'deleted' || entry.newBytes === null ? null : sha256Hex(entry.newBytes),
        }))
        .sort((a, b) => compareStrings(a.file, b.file))
      input.log?.add({
        logId,
        modName: input.modName,
        appliedAt,
        backupId,
        files,
      })
    } catch (error) {
      const rollbackErrors = await rollbackMutations(ctx, mutations, createdDirs)
      return failResult(ctx, backupId, logId, error, rollbackErrors, input.onError)
    }
    return {
      ok: true,
      appliedAt,
      backupId,
      logId,
      files,
      manifest: postManifest,
    }
  } catch (error) {
    if (ctx) return failResult(ctx, backupId, logId, error, [], input.onError)
    const fallback = {
      knownPaths,
    }
    return failResult(fallback, backupId, logId, error, [], input.onError)
  }
}
