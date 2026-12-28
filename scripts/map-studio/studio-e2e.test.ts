// @vitest-environment node
import { request as httpRequest } from 'node:http'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createServer as createViteServer } from 'vite'
import type { InlineConfig } from 'vite'
import { runMapStudioCli } from './cli'
import type { StudioViteModule, StudioViteServer } from './server'

const tempRoots: string[] = []

afterEach(async () => {
  for (const root of tempRoots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

async function listFilesRecursive(dir: string, base = dir): Promise<string[]> {
  const output: string[] = []
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const absolute = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      output.push(...(await listFilesRecursive(absolute, base)))
    } else if (entry.isFile()) {
      output.push(path.relative(base, absolute).split(path.sep).join('/'))
    }
  }
  return output
}

async function makeTempRoot(): Promise<{
  root: string
  originalModBytes: Map<string, Buffer>
}> {
  const root = await mkdtemp(path.join(tmpdir(), 'map-studio-e2e-'))
  tempRoots.push(root)
  await cp('mods/test-mod', path.join(root, 'mods/test-mod'), { recursive: true })
  await cp(
    'src/plugins/map-system/data/default',
    path.join(root, 'src/plugins/map-system/data/default'),
    { recursive: true },
  )
  const pluginRoot = path.join(process.cwd(), 'src/plugins')
  for (const entry of await readdir(pluginRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const targetDir = path.join(root, 'src/plugins', entry.name)
    await mkdir(targetDir, { recursive: true })
    await cp(path.join(pluginRoot, entry.name, 'plugin.toml'), path.join(targetDir, 'plugin.toml'))
  }
  await writeFile(path.join(root, 'era-engine.config.toml'), 'active_mod = "test-mod"\n')

  const originalModBytes = new Map<string, Buffer>()
  const modRoot = path.join(root, 'mods/test-mod')
  for (const relative of await listFilesRecursive(modRoot)) {
    originalModBytes.set(relative, await readFile(path.join(modRoot, ...relative.split('/'))))
  }
  return { root, originalModBytes }
}

interface ApiResponse {
  status: number
  headers: Record<string, string | string[] | undefined>
  text: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test helper reads JSON payload fields directly
  json: any
}

function httpCall(
  port: number,
  requestPath: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<ApiResponse> {
  return new Promise((resolve, reject) => {
    const method = options.method ?? 'GET'
    const payload = options.body === undefined ? undefined : JSON.stringify(options.body)
    const headers: Record<string, string> = {
      Host: `127.0.0.1:${port}`,
      ...(options.token !== undefined ? { 'X-Map-Studio-Token': options.token } : {}),
      ...(payload !== undefined
        ? {
            'Content-Type': 'application/json',
            'Content-Length': String(Buffer.byteLength(payload, 'utf8')),
          }
        : {}),
      ...(options.headers ?? {}),
    }
    const req = httpRequest(
      { host: '127.0.0.1', port, method, path: requestPath, headers },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test helper reads JSON payload fields directly
          let json: any
          try {
            json = text === '' ? null : JSON.parse(text)
          } catch {
            json = null
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers as Record<string, string | string[] | undefined>,
            text,
            json,
          })
        })
      },
    )
    req.on('error', reject)
    if (payload !== undefined) req.write(payload)
    req.end()
  })
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

describe('Map Studio full-stack', () => {
  it("runs the production CLI wiring end-to-end on a temp copy of test-mod", async () => {
    const { root, originalModBytes } = await makeTempRoot()
    const fakeServer: StudioViteServer = {
      middlewares: (_req, _res, next) => next(),
      transformIndexHtml: async (_url, html) => html,
      close: async () => {},
    }
    const fakeVite: StudioViteModule = {
      createServer: async () => fakeServer,
    }
    const handle = await runMapStudioCli(
      ['--root', root, '--port', '0', '--no-open'],
      {
        rootDir: root,
        stdout: () => {},
        stderr: () => {},
        vite: fakeVite,
        buildStudio: async () => undefined,
        clock: () => 1_700_000_000_000,
      },
    )
    const api = (requestPath: string, init: { method?: string; body?: unknown } = {}) =>
      httpCall(handle.port, requestPath, {
        ...(init.method !== undefined ? { method: init.method } : {}),
        ...(init.body !== undefined ? { body: init.body } : {}),
        token: handle.token,
      })

    try {
      // 1. Bootstrap and load the initial workspace.
      const bootstrap = await api('/api/studio/bootstrap')
      expect(bootstrap.status).toBe(200)
      expect(bootstrap.json).toMatchObject({ ok: true, activeMod: 'test-mod' })
      expect(
        (bootstrap.json.mods as { modName: string }[]).some((mod) => mod.modName === 'test-mod'),
      ).toBe(true)

      const initialWorkspaceResponse = await api('/api/studio/mods/test-mod')
      expect(initialWorkspaceResponse.status).toBe(200)
      const initialWorkspace = initialWorkspaceResponse.json.workspace
      const initialErrors = initialWorkspace.diagnostics.filter(
        (diagnostic: { severity: string }) => diagnostic.severity === 'error',
      )
      expect(initialErrors).toEqual([])
      const originalPlaceBytes = await readFile(
        path.join(root, 'mods/test-mod/maps/places/test.toml'),
      )

      // 2. Add a place + edge, preview, apply.
      const addOperations = [
        {
          op: 'upsert_place',
          targetFile: 'maps/places/studio_added.toml',
          place: {
            id: 'studio_plaza',
            name: 'Studio Plaza',
            type: 'plaza',
            tags: ['studio'],
            parent: 'town_square',
            access_condition: null,
          },
        },
        {
          op: 'upsert_edge_declaration',
          targetFile: 'maps/edges/studio_added.toml',
          edge: {
            id: 'studio_gate',
            from: 'town_square',
            to: 'studio_plaza',
            time_cost: 5,
            bidirectional: false,
            condition: null,
            blocked_message: null,
          },
        },
      ]
      const addPreviewResponse = await api('/api/studio/mods/test-mod/preview', {
        method: 'POST',
        body: { operations: addOperations },
      })
      expect(addPreviewResponse.status).toBe(200)
      expect(addPreviewResponse.json).toMatchObject({ ok: true, status: 'ready' })
      expect(addPreviewResponse.json.impact.requiresConfirmation).toBe(false)
      expect(typeof addPreviewResponse.json.previewId).toBe('string')

      const addApplyResponse = await api('/api/studio/mods/test-mod/apply', {
        method: 'POST',
        body: { previewId: addPreviewResponse.json.previewId },
      })
      expect(addApplyResponse.status).toBe(200)
      expect(addApplyResponse.json.ok).toBe(true)
      expect(
        await pathExists(path.join(root, 'mods/test-mod/maps/places/studio_added.toml')),
      ).toBe(true)
      expect(
        await pathExists(path.join(root, 'mods/test-mod/maps/edges/studio_added.toml')),
      ).toBe(true)
      const untouchedPlaceBytes = await readFile(
        path.join(root, 'mods/test-mod/maps/places/test.toml'),
      )
      expect(untouchedPlaceBytes.equals(originalPlaceBytes)).toBe(true)

      const afterAddWorkspace = (await api('/api/studio/mods/test-mod')).json.workspace
      expect(
        (afterAddWorkspace.places as { id: string }[]).some((place) => place.id === 'studio_plaza'),
      ).toBe(true)
      expect(
        (afterAddWorkspace.edgeDeclarations as { id: string }[]).some(
          (edge) => edge.id === 'studio_gate',
        ),
      ).toBe(true)

      // 3. Route diagnosis through the production feature route registration.
      const routeResponse = await api('/api/studio/route', {
        method: 'POST',
        body: { modName: 'test-mod', from: 'town_square', target: 'studio_plaza', atMinutes: 480 },
      })
      expect(routeResponse.status).toBe(200)
      expect(routeResponse.json.ok).toBe(true)
      expect(routeResponse.json.result.ok).toBe(true)
      expect(routeResponse.json.result.legs[0]).toMatchObject({
        edgeId: 'studio_gate',
        from: 'town_square',
        to: 'studio_plaza',
        timeCost: 5,
      })
      expect(routeResponse.json.result.totalMinutes).toBe(5)

      // 4. AI pack + parse + preview + apply.
      const packResponse = await api('/api/studio/ai/pack', {
        method: 'POST',
        body: {
          modName: 'test-mod',
          userText: 'Add a studio_ai place reachable from town square.',
          selection: {
            scopeId: 'town_area',
            includeRelatedEdges: true,
            includeDiagnostics: false,
          },
        },
      })
      expect(packResponse.status).toBe(200)
      expect(packResponse.json.ok).toBe(true)
      expect(packResponse.json.markdown).toContain('原始文件原文')
      expect(packResponse.json.markdown).toContain('delete_node')

      const aiText = [
        '```json',
        JSON.stringify({
          summary: 'Add studio_ai and its edge',
          operations: [
            {
              op: 'upsert_place',
              targetFile: 'maps/places/studio_ai.toml',
              place: {
                id: 'studio_ai',
                name: 'AI Studio Place',
                type: 'room',
                tags: [],
                parent: 'town_square',
                access_condition: null,
              },
            },
            {
              op: 'upsert_edge_declaration',
              targetFile: 'maps/edges/studio_ai.toml',
              edge: {
                id: 'studio_ai_edge',
                from: 'town_square',
                to: 'studio_ai',
                time_cost: 0,
                bidirectional: false,
                condition: null,
                blocked_message: null,
              },
            },
          ],
        }),
        '```',
      ].join('\n')
      const parseResponse = await api('/api/studio/ai/parse', {
        method: 'POST',
        body: { text: aiText },
      })
      expect(parseResponse.status).toBe(200)
      expect(parseResponse.json).toMatchObject({
        ok: true,
        summary: 'Add studio_ai and its edge',
      })
      expect(parseResponse.json.operations).toHaveLength(2)

      const aiPreviewResponse = await api('/api/studio/mods/test-mod/preview', {
        method: 'POST',
        body: { operations: parseResponse.json.operations },
      })
      expect(aiPreviewResponse.status).toBe(200)
      expect(aiPreviewResponse.json).toMatchObject({ ok: true, status: 'ready' })
      const aiApplyResponse = await api('/api/studio/mods/test-mod/apply', {
        method: 'POST',
        body: { previewId: aiPreviewResponse.json.previewId },
      })
      expect(aiApplyResponse.status).toBe(200)
      expect(await pathExists(path.join(root, 'mods/test-mod/maps/places/studio_ai.toml'))).toBe(true)
      expect(await pathExists(path.join(root, 'mods/test-mod/maps/edges/studio_ai.toml'))).toBe(true)
      const afterAiWorkspace = (await api('/api/studio/mods/test-mod')).json.workspace
      expect((afterAiWorkspace.places as { id: string }[]).some((place) => place.id === 'studio_ai')).toBe(
        true,
      )

      // 5. Delete graph flow: impact_required -> confirmImpact -> ready -> apply -> token single-use.
      const deleteStudioOperation = {
        op: 'delete_node',
        nodeId: 'studio_plaza',
        childDisposition: { kind: 'reparent', parentId: null },
        allowEdgeCascade: true,
      }
      const deleteImpactResponse = await api('/api/studio/mods/test-mod/preview', {
        method: 'POST',
        body: { operations: [deleteStudioOperation] },
      })
      expect(deleteImpactResponse.status).toBe(200)
      expect(deleteImpactResponse.json).toMatchObject({
        ok: true,
        status: 'impact_required',
        previewId: null,
      })

      const deleteConfirmResponse = await api('/api/studio/mods/test-mod/preview', {
        method: 'POST',
        body: { operations: [deleteStudioOperation], confirmImpact: true },
      })
      expect(deleteConfirmResponse.status).toBe(200)
      expect(deleteConfirmResponse.json).toMatchObject({ ok: true, status: 'ready' })
      expect(deleteConfirmResponse.json.impact.layoutReferences).toEqual([])
      expect(deleteConfirmResponse.json.impact.placeReferences).toEqual([])
      expect(
        (deleteConfirmResponse.json.impact.edges as { expandedEdgeIds: string[] }[]).some((edge) =>
          edge.expandedEdgeIds.includes('studio_gate'),
        ),
      ).toBe(true)
      const deletedPreviewId = deleteConfirmResponse.json.previewId as string

      const deleteApplyResponse = await api('/api/studio/mods/test-mod/apply', {
        method: 'POST',
        body: { previewId: deletedPreviewId },
      })
      expect(deleteApplyResponse.status).toBe(200)
      expect(deleteApplyResponse.json.ok).toBe(true)
      const afterDeleteWorkspace = (await api('/api/studio/mods/test-mod')).json.workspace
      expect(
        (afterDeleteWorkspace.places as { id: string }[]).some((place) => place.id === 'studio_plaza'),
      ).toBe(false)
      expect(
        (afterDeleteWorkspace.edgeDeclarations as { id: string }[]).some(
          (edge) => edge.id === 'studio_gate',
        ),
      ).toBe(false)
      expect(
        (afterDeleteWorkspace.compiled.edges as { id: string }[]).some(
          (edge) => edge.id === 'studio_gate' || edge.id.startsWith('studio_gate:'),
        ),
      ).toBe(false)

      const reuseApplyResponse = await api('/api/studio/mods/test-mod/apply', {
        method: 'POST',
        body: { previewId: deletedPreviewId },
      })
      expect(reuseApplyResponse.status).toBe(409)
      expect(reuseApplyResponse.json).toMatchObject({ ok: false, code: 'preview_unavailable' })

      const deleteBlockedResponse = await api('/api/studio/mods/test-mod/preview', {
        method: 'POST',
        body: {
          operations: [
            {
              op: 'delete_node',
              nodeId: 'town_square',
              childDisposition: { kind: 'reparent', parentId: null },
              allowEdgeCascade: true,
            },
          ],
          confirmImpact: true,
        },
      })
      expect(deleteBlockedResponse.status).toBe(200)
      expect(deleteBlockedResponse.json).toMatchObject({
        ok: true,
        status: 'impact_required',
        previewId: null,
      })
      const blockingReferences = deleteBlockedResponse.json.impact.placeReferences as {
        placeId: string
        resolution: string
        source: string
      }[]
      expect(blockingReferences.length).toBeGreaterThan(0)
      expect(
        blockingReferences.some(
          (reference) =>
            reference.placeId === 'town_square' && reference.resolution === 'blocking',
        ),
      ).toBe(true)
      expect(
        blockingReferences.some((reference) => reference.source === 'meta.starting_location'),
      ).toBe(true)
      expect(
        blockingReferences.some((reference) => reference.source === 'character.home_locations'),
      ).toBe(true)
      expect(
        blockingReferences.some((reference) => reference.source === 'ai_work_type.place'),
      ).toBe(true)
      const noWriteWorkspace = (await api('/api/studio/mods/test-mod')).json.workspace
      expect((noWriteWorkspace.places as { id: string }[]).some((place) => place.id === 'town_square')).toBe(
        true,
      )

      // 6. External meta change -> apply 409 conflict, consumed token, preserved external edit.
      const conflictPreviewResponse = await api('/api/studio/mods/test-mod/preview', {
        method: 'POST',
        body: {
          operations: [
            {
              op: 'upsert_place',
              targetFile: 'maps/places/studio_conflict.toml',
              place: {
                id: 'studio_conflict',
                name: 'Conflict Place',
                type: 'room',
                tags: [],
                parent: 'town_square',
                access_condition: null,
              },
            },
          ],
        },
      })
      expect(conflictPreviewResponse.status).toBe(200)
      expect(conflictPreviewResponse.json).toMatchObject({ ok: true, status: 'ready' })
      const conflictPreviewId = conflictPreviewResponse.json.previewId as string
      const conflictFilePath = path.join(root, 'mods/test-mod/maps/places/studio_conflict.toml')

      const metaPath = path.join(root, 'mods/test-mod/meta.toml')
      const metaBytes = await readFile(metaPath)
      const externalSuffix = Buffer.from('\n# external edit by another process\n', 'utf8')
      await writeFile(metaPath, Buffer.concat([metaBytes, externalSuffix]))

      const conflictApplyResponse = await api('/api/studio/mods/test-mod/apply', {
        method: 'POST',
        body: { previewId: conflictPreviewId },
      })
      expect(conflictApplyResponse.status).toBe(409)
      expect(conflictApplyResponse.json).toMatchObject({ ok: false, code: 'conflict' })
      expect(conflictApplyResponse.json.details.conflictFiles).toContain('mods/test-mod/meta.toml')
      expect(await pathExists(conflictFilePath)).toBe(false)
      const metaAfterConflict = await readFile(metaPath)
      expect(metaAfterConflict.equals(Buffer.concat([metaBytes, externalSuffix]))).toBe(true)

      const conflictReuseResponse = await api('/api/studio/mods/test-mod/apply', {
        method: 'POST',
        body: { previewId: conflictPreviewId },
      })
      expect(conflictReuseResponse.status).toBe(409)
      expect(conflictReuseResponse.json).toMatchObject({ ok: false, code: 'preview_unavailable' })

      // Untouched files remain byte-identical to the original temp copy.
      const modRoot = path.join(root, 'mods/test-mod')
      for (const [relative, originalBytes] of originalModBytes) {
        if (relative === 'meta.toml') continue
        const currentBytes = await readFile(path.join(modRoot, ...relative.split('/')))
        expect(currentBytes.equals(originalBytes), relative).toBe(true)
      }
    } finally {
      await handle.close()
    }
  }, 60_000)

  it('serves the real Vite UI with token injection and blocks mod files', async () => {
    const { createStudioServer } = await import('./cli')
    // Real Vite middleware. Disable dependency discovery so the optimizer's background scan
    // does not keep the Vitest worker alive on server.close().
    const realVite: StudioViteModule = {
      createServer: async (options) => {
        const server = await createViteServer({
          ...(options as InlineConfig),
          optimizeDeps: { noDiscovery: true, include: [] },
        })
        return {
          middlewares: (req, res, next) => server.middlewares(req, res, next),
          transformIndexHtml: (url, html) => server.transformIndexHtml(url, html) as Promise<string>,
          close: () => server.close(),
        }
      },
    }
    const handle = await createStudioServer({
      rootDir: process.cwd(),
      port: 0,
      openBrowser: false,
      vite: realVite,
    })
    try {
      const rootResponse = await httpCall(handle.port, '/')
      expect(rootResponse.status).toBe(200)
      expect(rootResponse.headers['cache-control']).toBe('no-store')
      expect(rootResponse.text).toContain('<meta name="map-studio-token"')
      expect(rootResponse.text).toContain(handle.token)

      const mainResponse = await httpCall(handle.port, '/src/main.ts')
      expect(mainResponse.status).toBe(200)
      expect(mainResponse.headers['content-type']).toContain('javascript')
      expect(mainResponse.text).toContain('createApp')

      const modResponse = await httpCall(handle.port, '/mods/test-mod/meta.toml')
      expect(modResponse.status).toBeGreaterThanOrEqual(400)
      expect(modResponse.text).not.toContain('starting_location')
    } finally {
      await handle.close()
    }
  }, 60_000)
})
