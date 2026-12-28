// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { PreviewStore } from './preview-store'
import type { PreviewSnapshotInput } from './preview-store'

const input: PreviewSnapshotInput = {
  modName: 'demo',
  operations: [],
  label: null,
  manifest: { files: [], directories: [] },
  fileEntries: [],
  summary: {
    operationCount: 0,
    addedFiles: 0,
    modifiedFiles: 0,
    deletedFiles: 0,
    errorCount: 0,
    warningCount: 0,
  },
  impact: {
    nodes: [],
    edges: [],
    defaultEntries: [],
    placeReferences: [],
    layoutReferences: [],
    requiresConfirmation: false,
    suggestedCleanupOperations: [],
  },
  diagnostics: [],
  files: [],
}

describe('PreviewStore', () => {
  it('issues single-use, unguessable, clock-expiring tokens', () => {
    let now = 1000
    const store = new PreviewStore(() => now)
    const a = store.create(input)
    const b = store.create(input)
    expect(a.previewId).not.toBe(b.previewId)
    expect(a.previewId.length).toBeGreaterThanOrEqual(32)
    expect(a.expiresAt).toBe(601_000)
    expect(store.size()).toBe(2)
    expect(store.consume(a.previewId)?.modName).toBe('demo')
    expect(store.consume(a.previewId)).toBeNull()
    expect(store.size()).toBe(1)
    now = 601_000
    expect(store.consume(b.previewId)).toBeNull()
    expect(store.size()).toBe(0)
  })

  it('supports custom ttl and records creation timestamps', () => {
    let now = 500
    const store = new PreviewStore(() => now, 100)
    const created = store.create(input)
    expect(created.expiresAt).toBe(600)
    expect(store.consume(created.previewId)).toMatchObject({
      modName: 'demo',
      createdAt: 500,
      expiresAt: 600,
      previewId: created.previewId,
    })
    now = 599
    const second = store.create(input)
    expect(second.expiresAt).toBe(699)
    now = 699
    expect(store.consume(second.previewId)).toBeNull()
  })

  it('returns null for unknown tokens without throwing', () => {
    const store = new PreviewStore(() => 0)
    expect(store.consume('does-not-exist')).toBeNull()
  })

  it('sweeps expired snapshots on create and size', () => {
    let now = 0
    const store = new PreviewStore(() => now, 100)
    const first = store.create(input)
    const second = store.create(input)
    expect(store.size()).toBe(2)
    now = 100
    expect(store.size()).toBe(0)
    const third = store.create(input)
    expect(store.size()).toBe(1)
    expect(store.consume(first.previewId)).toBeNull()
    expect(store.consume(second.previewId)).toBeNull()
    expect(store.consume(third.previewId)?.modName).toBe('demo')
    now = 200
    const fourth = store.create(input)
    expect(store.consume(fourth.previewId)).not.toBeNull()
    expect(store.size()).toBe(0)
  })
})
