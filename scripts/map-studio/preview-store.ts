// In-memory, single-use, clock-expiring preview snapshots for Map Studio.
import { randomBytes } from 'node:crypto'
import type {
  DiagnosticDto,
  FileChangeDto,
  ImpactReport,
  InputManifest,
  Operation,
  PreviewSummary,
} from '../../tools/map-studio/shared/contracts'

export interface PreparedFileEntry {
  logicalPath: string
  repoFile: string
  status: 'added' | 'modified' | 'deleted'
  oldText: string | null
  newText: string | null
  newBytes: Buffer | null
  existed: boolean
  canonicalized: boolean
}

export interface PreviewSnapshotInput {
  modName: string
  operations: Operation[]
  label: string | null
  manifest: InputManifest
  fileEntries: PreparedFileEntry[]
  summary: PreviewSummary
  impact: ImpactReport
  diagnostics: DiagnosticDto[]
  files: FileChangeDto[]
}

export interface PreviewSnapshot extends PreviewSnapshotInput {
  previewId: string
  createdAt: number
  expiresAt: number
}

const DEFAULT_TTL_MS = 10 * 60 * 1000

export class PreviewStore {
  #clock: () => number
  #ttlMs: number
  #snapshots: Map<string, PreviewSnapshot>

  constructor(clock: () => number, ttlMs?: number) {
    this.#clock = clock
    this.#ttlMs = ttlMs ?? DEFAULT_TTL_MS
    this.#snapshots = new Map()
  }

  #sweepExpired(now: number): void {
    for (const [previewId, snapshot] of this.#snapshots) {
      if (now >= snapshot.expiresAt) this.#snapshots.delete(previewId)
    }
  }

  create(input: PreviewSnapshotInput): { previewId: string; expiresAt: number } {
    const previewId = randomBytes(32).toString('base64url')
    const createdAt = this.#clock()
    this.#sweepExpired(createdAt)
    const expiresAt = createdAt + this.#ttlMs
    const snapshot: PreviewSnapshot = {
      ...input,
      previewId,
      createdAt,
      expiresAt,
    }
    this.#snapshots.set(previewId, snapshot)
    return { previewId, expiresAt }
  }

  consume(previewId: string): PreviewSnapshot | null {
    const snapshot = this.#snapshots.get(previewId)
    if (!snapshot) return null
    this.#snapshots.delete(previewId)
    if (this.#clock() >= snapshot.expiresAt) return null
    return snapshot
  }

  size(): number {
    this.#sweepExpired(this.#clock())
    return this.#snapshots.size
  }
}
