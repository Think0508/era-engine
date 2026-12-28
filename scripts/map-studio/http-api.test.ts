// @vitest-environment node
import { createServer, request as httpRequest } from 'node:http'
import type { IncomingHttpHeaders, IncomingMessage, Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PassThrough } from 'node:stream'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StudioRouteRegistrarFactory } from '../../tools/map-studio/shared/contracts'
import { createStudioHttpHandler, readStrictJsonBody } from './http-api'
import type { StudioApiContext, StudioHttpHandler } from './http-api'
import { sha256Hex } from './workspace'
import { defaultStudioFs } from './write-transaction'
import type { StudioFs } from './write-transaction'

const roots: string[] = []
const servers: Server[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

async function makeRoot(opts: { mods?: string[]; metaId?: string; startingLocation?: string } = {}): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'map-studio-http-'))
  roots.push(root)
  const mods = opts.mods ?? ['demo']
  for (const mod of mods) {
    await mkdir(path.join(root, 'mods', mod, 'maps/places'), { recursive: true })
    await mkdir(path.join(root, 'mods', mod, 'maps/regions'), { recursive: true })
    await mkdir(path.join(root, 'mods', mod, 'maps/edges'), { recursive: true })
    await mkdir(path.join(root, 'mods', mod, 'maps/layout'), { recursive: true })
    const metaId = opts.metaId ?? mod
    const starting = opts.startingLocation ?? 'a'
    await writeFile(
      path.join(root, 'mods', mod, 'meta.toml'),
      `[meta]\nid = "${metaId}"\nname = "演示${mod}"\nversion = "1.0.0"\nstarting_location = "${starting}"\n`,
    )
    await writeFile(
      path.join(root, 'mods', mod, 'maps/places/a.toml'),
      '# keep me\n[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n',
    )
  }
  await mkdir(path.join(root, 'src/plugins/map-system/data/default'), { recursive: true })
  await writeFile(
    path.join(root, 'src/plugins/map-system/data/default/move.toml'),
    '[move]\nedge_default_time_cost = 10\n',
  )
  return root
}

async function writePlaceFile(root: string, mod: string, logical: string, content: string): Promise<void> {
  const full = path.join(root, 'mods', mod, ...logical.split('/'))
  await mkdir(path.dirname(full), { recursive: true })
  await writeFile(full, content)
}

interface StartedServer {
  port: number
  token: string
  server: Server
  close(): Promise<void>
}

async function startApiServer(
  rootDir: string,
  overrides: Partial<Omit<StudioApiContext, 'rootDir' | 'port'>> = {},
): Promise<StartedServer> {
  const token = overrides.token ?? 'secret-token'
  let handler: StudioHttpHandler | null = null
  const server = createServer((req, res) => {
    if (!handler) {
      res.statusCode = 503
      res.end()
      return
    }
    void handler.handle(req, res).then((handled) => {
      if (!handled) {
        res.statusCode = 404
        res.setHeader('Cache-Control', 'no-store')
        res.end()
      }
    }).catch((error: unknown) => {
      console.error(error)
      if (!res.headersSent) {
        res.statusCode = 500
        res.end()
      }
    })
  })
  servers.push(server)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const port = (server.address() as AddressInfo).port
  handler = createStudioHttpHandler({
    rootDir,
    token,
    port,
    clock: overrides.clock ?? (() => 1000),
    fs: overrides.fs,
    previewStore: overrides.previewStore,
    mutex: overrides.mutex,
    log: overrides.log,
    extraHandlers: overrides.extraHandlers,
  })
  return {
    port,
    token,
    server,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections?.()
      server.close(() => resolve())
    }),
  }
}

interface RequestOptions {
  method?: string
  headers?: Record<string, string>
  body?: string | Buffer
}

interface HttpResponse {
  status: number
  headers: IncomingHttpHeaders
  text: string
  json: unknown
}

function request(port: number, requestPath: string, options: RequestOptions = {}): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const provided = options.headers ?? {}
    const hasHost = Object.keys(provided).some((key) => key.toLowerCase() === 'host')
    const headers: Record<string, string> = hasHost
      ? { ...provided }
      : { Host: `127.0.0.1:${port}`, ...provided }
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: options.method ?? 'GET',
        path: requestPath,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let json: unknown
          try {
            json = text === '' ? null : JSON.parse(text)
          } catch {
            json = null
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json })
        })
      },
    )
    req.on('error', reject)
    if (options.body !== undefined) req.end(options.body)
    else req.end()
  })
}

function auth(server: StartedServer, extra: Record<string, string> = {}): Record<string, string> {
  return { 'X-Map-Studio-Token': server.token, ...extra }
}

function assertNoCors(headers: IncomingHttpHeaders): void {
  for (const key of Object.keys(headers)) {
    expect(key.toLowerCase().startsWith('access-control-')).toBe(false)
  }
}

function postJson(
  server: StartedServer,
  requestPath: string,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<HttpResponse> {
  return request(server.port, requestPath, {
    method: 'POST',
    headers: auth(server, {
      'Content-Type': 'application/json',
      ...extraHeaders,
    }),
    body: JSON.stringify(body),
  })
}

describe('HTTP security gate', () => {
  it('authenticates literal tokens timing-safely and rejects Host/Origin/OPTIONS violations', async () => {
    const root = await makeRoot()
    const server = await startApiServer(root)
    const ok = await request(server.port, '/api/studio/bootstrap', { headers: auth(server) })
    expect(ok.status).toBe(200)
    expect(ok.headers['cache-control']).toBe('no-store')
    assertNoCors(ok.headers)

    const missing = await request(server.port, '/api/studio/bootstrap')
    expect(missing.status).toBe(403)
    expect(missing.json).toMatchObject({ ok: false, code: 'forbidden' })
    assertNoCors(missing.headers)
    expect(missing.headers['cache-control']).toBe('no-store')

    const wrongSameLength = await request(server.port, '/api/studio/bootstrap', {
      headers: { 'X-Map-Studio-Token': 'secret-tokeX' },
    })
    expect(wrongSameLength.status).toBe(403)
    const wrongLength = await request(server.port, '/api/studio/bootstrap', {
      headers: { 'X-Map-Studio-Token': 'short' },
    })
    expect(wrongLength.status).toBe(403)
    const encodedToken = Buffer.from(server.token, 'utf8').toString('base64url')
    const wrongEncoding = await request(server.port, '/api/studio/bootstrap', {
      headers: { 'X-Map-Studio-Token': encodedToken },
    })
    expect(wrongEncoding.status).toBe(403)

    const badHosts = [
      'evil.test',
      'localhost',
      `localhost.:${server.port}`,
      `[::1]:${server.port}`,
      `127.0.0.1:${server.port + 1}`,
    ]
    for (const host of badHosts) {
      const response = await request(server.port, '/api/studio/bootstrap', {
        headers: auth(server, { Host: host }),
      })
      expect(response.status, host).toBe(403)
      expect(response.json, host).toMatchObject({ ok: false, code: 'forbidden' })
    }

    const badOrigins = ['null', 'http://evil.test', `https://127.0.0.1:${server.port}`]
    for (const origin of badOrigins) {
      const response = await request(server.port, '/api/studio/bootstrap', {
        headers: auth(server, { Origin: origin }),
      })
      expect(response.status, origin).toBe(403)
    }

    const crossOrigin = await request(server.port, '/api/studio/bootstrap', {
      headers: auth(server, { Host: `localhost:${server.port}`, Origin: `http://127.0.0.1:${server.port}` }),
    })
    expect(crossOrigin.status).toBe(403)

    const localhostOk = await request(server.port, '/api/studio/bootstrap', {
      headers: auth(server, { Host: `localhost:${server.port}`, Origin: `http://localhost:${server.port}` }),
    })
    expect(localhostOk.status).toBe(200)

    const ipv4OriginOk = await request(server.port, '/api/studio/bootstrap', {
      headers: auth(server, { Origin: `http://127.0.0.1:${server.port}` }),
    })
    expect(ipv4OriginOk.status).toBe(200)

    const options = await request(server.port, '/api/studio/bootstrap', {
      method: 'OPTIONS',
      headers: auth(server, { Origin: `http://127.0.0.1:${server.port}` }),
    })
    expect(options.status).toBe(403)
    expect(options.json).toMatchObject({ ok: false, code: 'forbidden' })
    assertNoCors(options.headers)
  })
})

describe('HTTP body and method handling', () => {
  it('enforces JSON content type, strict JSON errors and method rules', async () => {
    const root = await makeRoot()
    const server = await startApiServer(root)

    const nonJson = await request(server.port, '/api/studio/mods/demo/preview', {
      method: 'POST',
      headers: auth(server, { 'Content-Type': 'text/plain' }),
      body: '{"operations":[]}',
    })
    expect(nonJson.status).toBe(400)
    expect(nonJson.json).toMatchObject({ ok: false, code: 'bad_request' })

    const missingType = await request(server.port, '/api/studio/mods/demo/preview', {
      method: 'POST',
      headers: auth(server),
      body: '{"operations":[]}',
    })
    expect(missingType.status).toBe(400)

    for (const contentType of ['application/json; charset=latin1', 'application/json; foo=bar', 'text/json']) {
      const response = await request(server.port, '/api/studio/mods/demo/preview', {
        method: 'POST',
        headers: auth(server, { 'Content-Type': contentType }),
        body: '{"operations":[]}',
      })
      expect(response.status, contentType).toBe(400)
    }

    const acceptedType = await request(server.port, '/api/studio/mods/demo/preview', {
      method: 'POST',
      headers: auth(server, { 'Content-Type': 'application/json; charset=UTF-8' }),
      body: '{"operations":[]}',
    })
    expect(acceptedType.status).toBe(200)

    const malformed = await request(server.port, '/api/studio/mods/demo/preview', {
      method: 'POST',
      headers: auth(server, { 'Content-Type': 'application/json' }),
      body: '{"operations":[],"leak":"SENSITIVE_MARKER_123"',
    })
    expect(malformed.status).toBe(400)
    expect(malformed.json).toMatchObject({ ok: false, code: 'bad_request' })
    const details = (malformed.json as { details?: { line?: number; column?: number; offset?: number } }).details
    expect(typeof details?.line).toBe('number')
    expect(typeof details?.column).toBe('number')
    expect(typeof details?.offset).toBe('number')
    expect(malformed.text).not.toContain('SENSITIVE_MARKER_123')
    expect(malformed.text).not.toContain(root)

    const trailing = await request(server.port, '/api/studio/mods/demo/preview', {
      method: 'POST',
      headers: auth(server, { 'Content-Type': 'application/json' }),
      body: '{"operations":[]} trailing',
    })
    expect(trailing.status).toBe(400)

    const empty = await request(server.port, '/api/studio/mods/demo/preview', {
      method: 'POST',
      headers: auth(server, { 'Content-Type': 'application/json' }),
      body: '',
    })
    expect(empty.status).toBe(400)
    expect((empty.json as { details?: { offset?: number } }).details?.offset).toBe(0)

    for (const method of ['PUT', 'DELETE', 'PATCH', 'HEAD']) {
      const response = await request(server.port, '/api/studio/bootstrap', {
        method,
        headers: auth(server, { 'Content-Type': 'application/json' }),
        body: method === 'HEAD' ? undefined : '{"not":"json"}',
      })
      expect(response.status, method).toBe(404)
      if (method !== 'HEAD') expect(response.json).toMatchObject({ ok: false, code: 'not_found' })
    }

    const getWrongToken = await request(server.port, '/api/studio/bootstrap', {
      headers: { 'X-Map-Studio-Token': 'wrong-token' },
    })
    expect(getWrongToken.status).toBe(403)
  })

  it('streams body cap at 5MB, stops reading and destroys after response', async () => {
    const root = await makeRoot()
    const server = await startApiServer(root)
    let sentChunks = 0
    const result = await new Promise<HttpResponse>((resolve, reject) => {
      let receivedResponse = false
      let stop = false
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: server.port,
          method: 'POST',
          path: '/api/studio/mods/demo/preview',
          headers: {
            Host: `127.0.0.1:${server.port}`,
            'X-Map-Studio-Token': server.token,
            'Content-Type': 'application/json',
          },
        },
        (res) => {
          receivedResponse = true
          stop = true
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8')
            let json: unknown
            try {
              json = JSON.parse(text)
            } catch {
              json = null
            }
            resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json })
            req.destroy()
          })
        },
      )
      req.on('error', (error) => {
        if (!receivedResponse && !req.destroyed) reject(error)
      })
      const chunk = Buffer.alloc(64 * 1024, 0x61)
      const pump = async (): Promise<void> => {
        for (let i = 0; i < 200 && !stop; i += 1) {
          if (req.destroyed) break
          sentChunks += 1
          req.write(chunk)
          await new Promise<void>((resolveTick) => setImmediate(resolveTick))
        }
      }
      void pump()
      // Intentionally do not end the stream; the server must respond once over the limit.
    })
    expect(sentChunks).toBeLessThan(200)
    expect(sentChunks * 64 * 1024).toBeGreaterThan(5 * 1024 * 1024)
    expect(result.status).toBe(413)
    expect(result.json).toMatchObject({ ok: false, code: 'payload_too_large' })
    expect(String(result.headers.connection).toLowerCase()).toBe('close')
    expect(result.text.length).toBeLessThan(1024)
  })

  it('settles deeply nested JSON as clean 400 bad_request without crashing the server', async () => {
    const root = await makeRoot()
    const server = await startApiServer(root)
    const nested = `${'['.repeat(120000)}${']'.repeat(120000)}`
    const response = await request(server.port, '/api/studio/mods/demo/preview', {
      method: 'POST',
      headers: auth(server, { 'Content-Type': 'application/json' }),
      body: nested,
    })
    expect(response.status).toBe(400)
    expect(response.json).toMatchObject({ ok: false, code: 'bad_request' })
    const details = (response.json as { details?: { line?: number; column?: number; offset?: number } }).details
    expect(details).toEqual({ line: 1, column: 1, offset: 0 })
    const alive = await request(server.port, '/api/studio/bootstrap', { headers: auth(server) })
    expect(alive.status).toBe(200)
  })

  it('formats payload limit errors from the actual configured limitBytes', async () => {
    const stream = new PassThrough()
    const resultPromise = readStrictJsonBody(stream as unknown as IncomingMessage, 16)
    stream.write(Buffer.alloc(20, 0x61))
    const result = await resultPromise
    expect(result).toMatchObject({ ok: false, status: 413, code: 'payload_too_large' })
    if (!result.ok) {
      expect(result.message).toContain('16')
      expect(result.message).not.toContain('5 MB')
    }
  })
})

describe('bootstrap and workspace endpoints', () => {
  it('returns active mod from config with valid fallback, summary mods and session only', async () => {
    const root = await makeRoot({ mods: ['demo', 'alpha'] })
    await writeFile(path.join(root, 'era-engine.config.toml'), 'active_mod = "demo"\n')
    const server = await startApiServer(root)
    const first = await request(server.port, '/api/studio/bootstrap', { headers: auth(server) })
    expect(first.status).toBe(200)
    expect(first.json).toMatchObject({
      ok: true,
      activeMod: 'demo',
      session: { apiVersion: 1, port: server.port, boundHost: '127.0.0.1' },
    })
    const bootstrap = first.json as {
      mods: { modName: string }[]
      session: Record<string, unknown>
    }
    expect(bootstrap.mods.map((mod) => mod.modName)).toEqual(['alpha', 'demo'])
    expect(first.text).not.toContain(server.token)
    expect(bootstrap.session).not.toHaveProperty('token')

    await writeFile(path.join(root, 'era-engine.config.toml'), 'active_mod = "not_a_mod"\n')
    const fallback = await request(server.port, '/api/studio/bootstrap', { headers: auth(server) })
    expect((fallback.json as { activeMod: string }).activeMod).toBe('alpha')

    await writeFile(path.join(root, 'era-engine.config.toml'), 'active_mod = [\n')
    const invalid = await request(server.port, '/api/studio/bootstrap', { headers: auth(server) })
    expect((invalid.json as { activeMod: string }).activeMod).toBe('alpha')

    await rm(path.join(root, 'era-engine.config.toml'))
    const missing = await request(server.port, '/api/studio/bootstrap', { headers: auth(server) })
    expect((missing.json as { activeMod: string }).activeMod).toBe('alpha')
  })

  it('reloads workspace from disk, hides absolute paths and 404s unknown/removed endpoints', async () => {
    const root = await makeRoot()
    const server = await startApiServer(root)
    const first = await request(server.port, '/api/studio/mods/demo', { headers: auth(server) })
    expect(first.status).toBe(200)
    expect(first.json).toMatchObject({ ok: true, workspace: { modName: 'demo' } })
    expect(first.text).not.toContain(root)
    expect(first.text).not.toContain('\\mods\\demo')

    await writePlaceFile(
      root,
      'demo',
      'maps/places/b.toml',
      '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
    )
    const second = await request(server.port, '/api/studio/mods/demo', { headers: auth(server) })
    const workspace = (second.json as { workspace: { places: { id: string }[] } }).workspace
    expect(workspace.places.map((place) => place.id)).toEqual(expect.arrayContaining(['a', 'b']))

    const unknownMod = await request(server.port, '/api/studio/mods/missing', { headers: auth(server) })
    expect(unknownMod.status).toBe(404)
    expect(unknownMod.json).toMatchObject({ ok: false, code: 'not_found' })

    for (const removed of ['reload', 'generate-docs']) {
      const response = await request(server.port, `/api/studio/mods/demo/${removed}`, {
        method: 'POST',
        headers: auth(server, { 'Content-Type': 'application/json' }),
        body: '{}',
      })
      expect(response.status, removed).toBe(404)
      expect(response.json).toMatchObject({ ok: false, code: 'not_found' })
    }
  })
})

describe('preview and apply core flow', () => {
  it('validates strict request shape and returns ready preview/apply DTOs with expected null semantics', async () => {
    const root = await makeRoot()
    const server = await startApiServer(root)

    const unknownKey = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [],
      extra: true,
    })
    expect(unknownKey.status).toBe(422)
    expect(unknownKey.json).toMatchObject({ ok: false, code: 'invalid_operations' })
    expect((unknownKey.json as { details?: { path?: string } }).details?.path).toBe('extra')

    const missingOps = await postJson(server, '/api/studio/mods/demo/preview', {})
    expect(missingOps.status).toBe(422)
    expect(missingOps.json).toMatchObject({ ok: false, code: 'invalid_operations' })

    const badShape = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [{ op: 'unknown_op' }],
    })
    expect(badShape.status).toBe(422)
    expect(badShape.json).toMatchObject({ ok: false, code: 'invalid_operations' })
    expect((badShape.json as { suggestions?: string[] }).suggestions?.length).toBeGreaterThan(0)

    const operationWithConfirm = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [{ op: 'delete_node', nodeId: 'a', childDisposition: { kind: 'reparent', parentId: null }, allowEdgeCascade: true, confirmImpact: true }],
    })
    expect(operationWithConfirm.status).toBe(422)

    const addedTextPayload = {
      operations: [
        {
          op: 'upsert_place',
          targetFile: 'maps/places/new.toml',
          place: { id: 'new', name: '新', type: 'room' },
        },
      ],
    }
    const preview = await postJson(server, '/api/studio/mods/demo/preview', addedTextPayload)
    expect(preview.status).toBe(200)
    const previewBody = preview.json as {
      ok: boolean
      status: string
      previewId: string
      expiresAt: number
      files: Record<string, unknown>[]
      diagnostics: unknown[]
      manifest: { files: { file: string; sha256: string | null }[] }
      summary: Record<string, number>
    }
    expect(previewBody).toMatchObject({ ok: true, status: 'ready', expiresAt: 601_000 })
    expect(previewBody.files).toHaveLength(1)
    const addedFile = previewBody.files[0]
    expect(addedFile).toMatchObject({
      file: 'mods/demo/maps/places/new.toml',
      status: 'added',
      oldText: null,
      oldSha256: null,
      newText: '[[places]]\nid = "new"\nname = "新"\ntype = "room"\n',
      canonicalized: true,
    })
    expect(addedFile.newSha256).toBe(sha256Hex(String(addedFile.newText)))
    expect(addedFile.newSha256).not.toBe(sha256Hex(''))
    expect(typeof addedFile.unifiedDiff).toBe('string')
    expect(previewBody.manifest.files.find((f) => f.file === 'mods/demo/maps/places/new.toml')?.sha256).toBeNull()
    expect(previewBody.summary).toMatchObject({ operationCount: 1, addedFiles: 1, modifiedFiles: 0, deletedFiles: 0 })

    const applied = await postJson(server, '/api/studio/mods/demo/apply', {
      previewId: previewBody.previewId,
    })
    expect(applied.status).toBe(200)
    expect(applied.json).toMatchObject({ ok: true, modName: 'demo', appliedAt: 1000 })
    const appliedBody = applied.json as {
      files: { file: string; status: string; sha256: string }[]
      backupId: string
      logId: string
      manifest: { files: { file: string; sha256: string | null }[] }
      workspace: { places: { id: string }[]; manifest: unknown }
    }
    expect(appliedBody.files).toEqual([
      {
        file: 'mods/demo/maps/places/new.toml',
        status: 'added',
        sha256: sha256Hex('[[places]]\nid = "new"\nname = "新"\ntype = "room"\n'),
      },
    ])
    expect(appliedBody.backupId.length).toBeGreaterThan(0)
    expect(appliedBody.logId.length).toBeGreaterThan(0)
    expect(appliedBody.manifest.files.find((f) => f.file === 'mods/demo/maps/places/new.toml')?.sha256).not.toBeNull()
    expect(appliedBody.workspace.places.map((place) => place.id)).toContain('new')
    expect(await readFile(path.join(root, 'mods/demo/maps/places/new.toml'), 'utf8')).toContain('id = "new"')

    const secondApply = await postJson(server, '/api/studio/mods/demo/apply', {
      previewId: previewBody.previewId,
    })
    expect(secondApply.status).toBe(409)
    expect(secondApply.json).toMatchObject({ ok: false, code: 'preview_unavailable' })

    const modified = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [
        {
          op: 'upsert_place',
          targetFile: 'maps/places/a.toml',
          place: { id: 'a', name: '改名', type: 'room', tags: [], parent: null, access_condition: null },
        },
      ],
    })
    expect(modified.status).toBe(200)
    const modifiedFile = (modified.json as { files: Record<string, unknown>[] }).files[0]
    expect(modifiedFile).toMatchObject({
      file: 'mods/demo/maps/places/a.toml',
      status: 'modified',
      canonicalized: true,
    })
    expect(typeof modifiedFile.oldSha256).toBe('string')
    expect(typeof modifiedFile.newSha256).toBe('string')
    expect(modifiedFile.oldText).toContain('# keep me')
    expect(modifiedFile.newText).not.toContain('# keep me')
  })

  it('applies delete preview only when confirmed and reports deleted DTO null semantics', async () => {
    const root = await makeRoot()
    await writePlaceFile(
      root,
      'demo',
      'maps/places/c.toml',
      '[[places]]\nid = "c"\nname = "丙"\ntype = "room"\n',
    )
    const server = await startApiServer(root)
    const deleteOp = {
      op: 'delete_node',
      nodeId: 'c',
      childDisposition: { kind: 'reparent', parentId: null },
      allowEdgeCascade: true,
    }
    const unconfirmed = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [deleteOp],
    })
    expect(unconfirmed.status).toBe(200)
    expect(unconfirmed.json).toMatchObject({ ok: true, status: 'impact_required', previewId: null })
    expect((unconfirmed.json as { impact: { requiresConfirmation: boolean } }).impact.requiresConfirmation).toBe(true)

    const confirmed = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [deleteOp],
      confirmImpact: true,
    })
    const confirmedBody = confirmed.json as { status: string; previewId: string; files: Record<string, unknown>[] }
    expect(confirmedBody.status).toBe('ready')
    expect(confirmedBody.files[0]).toMatchObject({
      file: 'mods/demo/maps/places/c.toml',
      status: 'deleted',
      oldText: '[[places]]\nid = "c"\nname = "丙"\ntype = "room"\n',
      newText: null,
      newSha256: null,
      canonicalized: false,
    })
    expect(typeof confirmedBody.files[0].oldSha256).toBe('string')
  })

  it('returns ready with error diagnostics, then refuses apply consuming the token', async () => {
    const root = await makeRoot()
    const server = await startApiServer(root)
    const preview = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [
        {
          op: 'upsert_region',
          targetFile: 'maps/regions/r.toml',
          region: { id: 'r', name: '区域', default_entry: 'missing_place' },
        },
      ],
    })
    expect(preview.status).toBe(200)
    const previewBody = preview.json as {
      status: string
      previewId: string
      diagnostics: { severity: string }[]
    }
    expect(previewBody.status).toBe('ready')
    expect(previewBody.diagnostics.some((item) => item.severity === 'error')).toBe(true)
    const apply = await postJson(server, '/api/studio/mods/demo/apply', { previewId: previewBody.previewId })
    expect(apply.status).toBe(422)
    expect(apply.json).toMatchObject({ ok: false, code: 'validation_failed' })
    const details = (apply.json as { details?: { diagnostics?: unknown } }).details
    expect(Array.isArray(details?.diagnostics)).toBe(true)
    const second = await postJson(server, '/api/studio/mods/demo/apply', { previewId: previewBody.previewId })
    expect(second.status).toBe(409)
    expect(second.json).toMatchObject({ ok: false, code: 'preview_unavailable' })
  })

  it('rejects apply with 409 conflict on external existing edit and external new scanned file', async () => {
    const root = await makeRoot()
    const server = await startApiServer(root)
    const editPreview = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [
        {
          op: 'upsert_place',
          targetFile: 'maps/places/a.toml',
          place: { id: 'a', name: '改', type: 'room' },
        },
      ],
    })
    const editId = (editPreview.json as { previewId: string }).previewId
    await writePlaceFile(root, 'demo', 'maps/places/a.toml', '[[places]]\nid = "a"\nname = "外"\ntype = "room"\n')
    const editConflict = await postJson(server, '/api/studio/mods/demo/apply', { previewId: editId })
    expect(editConflict.status).toBe(409)
    expect(editConflict.json).toMatchObject({
      ok: false,
      code: 'conflict',
      details: { conflictFiles: ['mods/demo/maps/places/a.toml'] },
    })
    // Reset fixture for the added-file scenario.
    await rm(path.join(root, 'mods/demo/maps/places/a.toml'))
    await writePlaceFile(root, 'demo', 'maps/places/a.toml', '# keep me\n[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n')
    await rm(path.join(root, 'mods/demo/maps/places/new2.toml'), { force: true })
    const addPreview = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [
        {
          op: 'upsert_place',
          targetFile: 'maps/places/new2.toml',
          place: { id: 'new2', name: '二', type: 'room' },
        },
      ],
    })
    const addId = (addPreview.json as { previewId: string }).previewId
    await writePlaceFile(root, 'demo', 'maps/places/external_new.toml', '[[places]]\nid = "x"\nname = "外"\ntype = "room"\n')
    const addConflict = await postJson(server, '/api/studio/mods/demo/apply', { previewId: addId })
    expect(addConflict.status).toBe(409)
    expect(addConflict.json).toMatchObject({ ok: false, code: 'conflict' })
    const files = (addConflict.json as { details?: { conflictFiles?: string[] } }).details?.conflictFiles
    expect(files).toContain('mods/demo/maps/places/')
  })

  it('requires impact confirmation for dangling edges and blocking references and allows explicit cleanup', async () => {
    const root = await makeRoot()
    await writePlaceFile(
      root,
      'demo',
      'maps/edges/e.toml',
      '[[edges]]\nid = "c_a"\nfrom = "c"\nto = "a"\n',
    )
    await writePlaceFile(
      root,
      'demo',
      'maps/places/c.toml',
      '[[places]]\nid = "c"\nname = "丙"\ntype = "room"\n',
    )
    const server = await startApiServer(root)
    const deleteOp = {
      op: 'delete_node',
      nodeId: 'c',
      childDisposition: { kind: 'reparent', parentId: null },
      allowEdgeCascade: false,
    }
    const needsCleanup = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [deleteOp],
      confirmImpact: true,
    })
    expect(needsCleanup.status).toBe(200)
    expect(needsCleanup.json).toMatchObject({ ok: true, status: 'impact_required', previewId: null })
    const impact = (needsCleanup.json as {
      impact: { suggestedCleanupOperations: { op: string; baseId?: string }[] }
    }).impact
    expect(impact.suggestedCleanupOperations).toEqual(
      expect.arrayContaining([expect.objectContaining({ op: 'delete_edge_declaration', baseId: 'c_a' })]),
    )

    const withCleanup = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [
        deleteOp,
        { op: 'delete_edge_declaration', sourceFile: 'maps/edges/e.toml', baseId: 'c_a' },
      ],
      confirmImpact: true,
    })
    expect(withCleanup.status).toBe(200)
    expect(withCleanup.json).toMatchObject({ ok: true, status: 'ready' })

    // Blocking references in read-only meta files remain impact_required even with confirmImpact.
    await writePlaceFile(
      root,
      'demo',
      'meta.toml',
      '[meta]\nid = "demo"\nname = "演示"\nversion = "1.0.0"\nstarting_location = "a"\n',
    )
    const blockingRoot = await makeRoot({ startingLocation: 'c' })
    await writePlaceFile(
      blockingRoot,
      'demo',
      'maps/places/c.toml',
      '[[places]]\nid = "c"\nname = "丙"\ntype = "room"\n',
    )
    const blockingServer = await startApiServer(blockingRoot)
    const blocking = await postJson(blockingServer, '/api/studio/mods/demo/preview', {
      operations: [deleteOp],
      confirmImpact: true,
    })
    expect(blocking.status).toBe(200)
    expect(blocking.json).toMatchObject({ ok: true, status: 'impact_required', previewId: null })
    const blockingImpact = (blocking.json as {
      impact: { placeReferences: unknown[]; suggestedCleanupOperations: unknown[] }
    }).impact
    expect(blockingImpact.placeReferences.length).toBeGreaterThan(0)
    expect(Array.isArray(blockingImpact.suggestedCleanupOperations)).toBe(true)
  })

  it('includes workspace meta diagnostics in preview diagnostics', async () => {
    const root = await makeRoot({ metaId: 'other' })
    const server = await startApiServer(root)
    const preview = await postJson(server, '/api/studio/mods/demo/preview', { operations: [] })
    expect(preview.status).toBe(200)
    const body = preview.json as {
      status: string
      diagnostics: { category: string; message: string; severity: string }[]
    }
    expect(body.status).toBe('ready')
    expect(body.diagnostics.some((item) => item.category === 'meta' && item.message.includes('meta_id_mismatch'))).toBe(true)
  })

  it('consumes preview tokens before mod 404/mismatch and only after valid apply body', async () => {
    const root = await makeRoot({ mods: ['demo', 'other'] })
    const server = await startApiServer(root)
    const previewId = ((await postJson(server, '/api/studio/mods/demo/preview', { operations: [] })).json as { previewId: string }).previewId

    const unknownMod = await postJson(server, '/api/studio/mods/missing/apply', { previewId })
    expect(unknownMod.status).toBe(404)
    expect(unknownMod.json).toMatchObject({ ok: false, code: 'not_found' })
    const replayAfterUnknown = await postJson(server, '/api/studio/mods/demo/apply', { previewId })
    expect(replayAfterUnknown.status).toBe(409)
    expect(replayAfterUnknown.json).toMatchObject({ ok: false, code: 'preview_unavailable' })

    const mismatchId = ((await postJson(server, '/api/studio/mods/demo/preview', { operations: [] })).json as { previewId: string }).previewId
    const mismatch = await postJson(server, '/api/studio/mods/other/apply', { previewId: mismatchId })
    expect(mismatch.status).toBe(409)
    expect(mismatch.json).toMatchObject({ ok: false, code: 'preview_unavailable' })
    const replayAfterMismatch = await postJson(server, '/api/studio/mods/demo/apply', { previewId: mismatchId })
    expect(replayAfterMismatch.status).toBe(409)

    const shapeErrorId = ((await postJson(server, '/api/studio/mods/demo/preview', { operations: [] })).json as { previewId: string }).previewId
    const invalidShape = await postJson(server, '/api/studio/mods/missing/apply', {})
    expect(invalidShape.status).toBe(422)
    expect(invalidShape.json).toMatchObject({ ok: false, code: 'validation_failed' })
    const stillUsable = await postJson(server, '/api/studio/mods/demo/apply', { previewId: shapeErrorId })
    expect(stillUsable.status).toBe(200)
  })

  it('logs the raw write error server-side while returning a sanitized 500', async () => {
    const root = await makeRoot()
    const failingFs: StudioFs = {
      ...defaultStudioFs,
      rename: async () => {
        throw new Error(`injected raw write failure at ${path.join(root, 'secret.toml')}`)
      },
    }
    const server = await startApiServer(root, { fs: failingFs })
    const preview = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [
        {
          op: 'upsert_place',
          targetFile: 'maps/places/a.toml',
          place: { id: 'a', name: '改', type: 'room' },
        },
      ],
    })
    const previewId = (preview.json as { previewId: string }).previewId
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const apply = await postJson(server, '/api/studio/mods/demo/apply', { previewId })
    expect(apply.status).toBe(500)
    expect(apply.json).toMatchObject({ ok: false, code: 'internal_error' })
    expect(apply.text).not.toContain(root)
    expect(apply.text).toContain('injected raw write failure')
    const loggedRaw = errorSpy.mock.calls.some((call) => call.some((arg) => {
      if (arg instanceof Error) return arg.message.includes(root)
      return String(arg).includes(root)
    }))
    expect(loggedRaw).toBe(true)
  })

  it('serializes workspace GET, preview and extra reads behind an in-flight apply mutex', async () => {
    const root = await makeRoot()
    await writePlaceFile(
      root,
      'demo',
      'maps/places/b.toml',
      '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\n',
    )
    let releaseGate!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve
    })
    let signalFirstRename!: () => void
    const firstRename = new Promise<void>((resolve) => {
      signalFirstRename = resolve
    })
    let renameCalls = 0
    const slowFs: StudioFs = {
      ...defaultStudioFs,
      rename: async (oldPath, newPath) => {
        await defaultStudioFs.rename(oldPath, newPath)
        renameCalls += 1
        if (renameCalls === 1) {
          signalFirstRename()
          await gate
        }
      },
    }
    const extraFactory: StudioRouteRegistrarFactory = (registrar) => {
      const readBoth = async (modName: string): Promise<{ ok: true; a: string; b: string }> => {
        const base = path.join(root, 'mods', modName, 'maps/places')
        return {
          ok: true,
          a: await readFile(path.join(base, 'a.toml'), 'utf8'),
          b: await readFile(path.join(base, 'b.toml'), 'utf8'),
        }
      }
      registrar.register('GET', '/api/studio/extra/read/:modName', async (req) => ({
        status: 200,
        body: await readBoth(req.params.modName),
      }))
      registrar.register('POST', '/api/studio/extra/read-body', async (req) => {
        const modName = (req.body as { modName?: string }).modName ?? ''
        return { status: 200, body: await readBoth(modName) }
      })
    }
    const server = await startApiServer(root, { fs: slowFs, extraHandlers: [extraFactory] })
    const preview = await postJson(server, '/api/studio/mods/demo/preview', {
      operations: [
        {
          op: 'upsert_place',
          targetFile: 'maps/places/a.toml',
          place: { id: 'a', name: '甲改', type: 'room' },
        },
        {
          op: 'upsert_place',
          targetFile: 'maps/places/b.toml',
          place: { id: 'b', name: '乙改', type: 'room' },
        },
      ],
    })
    expect(preview.status).toBe(200)
    const previewId = (preview.json as { previewId: string }).previewId

    const applyPromise = postJson(server, '/api/studio/mods/demo/apply', { previewId })
    await firstRename
    try {
      let getDone = false
      let previewDone = false
      let extraDone = false
      let extraBodyDone = false
      const readA = request(server.port, '/api/studio/mods/demo', { headers: auth(server) }).then((res) => {
        getDone = true
        return res
      })
      const readPreview = postJson(server, '/api/studio/mods/demo/preview', { operations: [] }).then((res) => {
        previewDone = true
        return res
      })
      const readExtra = request(server.port, '/api/studio/extra/read/demo', { headers: auth(server) }).then((res) => {
        extraDone = true
        return res
      })
      const readExtraBody = postJson(server, '/api/studio/extra/read-body', { modName: 'demo' }).then((res) => {
        extraBodyDone = true
        return res
      })

      await new Promise<void>((resolve) => setTimeout(resolve, 40))
      expect(getDone).toBe(false)
      expect(previewDone).toBe(false)
      expect(extraDone).toBe(false)
      expect(extraBodyDone).toBe(false)

      releaseGate()
      const apply = await applyPromise
      expect(apply.status).toBe(200)
      const get = await readA
      expect(get.status).toBe(200)
      const workspace = (get.json as { workspace: { places: { id: string; name: string }[] } }).workspace
      expect(workspace.places.find((place) => place.id === 'a')?.name).toBe('甲改')
      expect(workspace.places.find((place) => place.id === 'b')?.name).toBe('乙改')

      const finalA = await readFile(path.join(root, 'mods/demo/maps/places/a.toml'), 'utf8')
      const finalB = await readFile(path.join(root, 'mods/demo/maps/places/b.toml'), 'utf8')
      const concurrentPreview = await readPreview
      expect(concurrentPreview.status).toBe(200)
      const previewManifest = (concurrentPreview.json as {
        manifest: { files: { file: string; sha256: string | null }[] }
      }).manifest
      expect(previewManifest.files.find((file) => file.file === 'mods/demo/maps/places/a.toml')?.sha256).toBe(sha256Hex(finalA))
      expect(previewManifest.files.find((file) => file.file === 'mods/demo/maps/places/b.toml')?.sha256).toBe(sha256Hex(finalB))

      const extra = await readExtra
      expect(extra.json).toEqual({ ok: true, a: finalA, b: finalB })
      const extraBody = await readExtraBody
      expect(extraBody.json).toEqual({ ok: true, a: finalA, b: finalB })
    } finally {
      releaseGate()
      await applyPromise.catch(() => undefined)
    }
  })
})

describe('extra handlers and error boundary', () => {
  it('registers extra routes with parsed body/deps and sanitizes thrown errors', async () => {
    const root = await makeRoot()
    const seenDeps: { rootDir?: string; clock?: () => number } = {}
    const factory: StudioRouteRegistrarFactory = (registrar, deps) => {
      seenDeps.rootDir = deps.rootDir
      seenDeps.clock = deps.clock
      registrar.register('POST', '/api/studio/extra/:id', async (req) => ({
        status: 200,
        body: { ok: true, id: req.params.id, received: req.body },
      }))
      registrar.register('GET', '/api/studio/extra/boom', () => {
        throw new Error(`boom at ${root} absolute stack`)
      })
      registrar.register('POST', '/api/studio/extra/async-boom', async () => {
        throw new Error('async boom')
      })
    }
    const clock = () => 4321
    const server = await startApiServer(root, { clock, extraHandlers: [factory] })
    expect(seenDeps.rootDir).toBe(root)
    expect(seenDeps.clock).toBe(clock)

    const ok = await postJson(server, '/api/studio/extra/abc%20def', { hello: 'world' })
    expect(ok.status).toBe(200)
    expect(ok.json).toEqual({ ok: true, id: 'abc def', received: { hello: 'world' } })

    const unknown = await request(server.port, '/api/studio/extra/nope/more', { headers: auth(server) })
    expect(unknown.status).toBe(404)
    expect(unknown.json).toMatchObject({ ok: false, code: 'not_found' })

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const boom = await request(server.port, '/api/studio/extra/boom', { headers: auth(server) })
    expect(boom.status).toBe(500)
    expect(boom.json).toEqual({ ok: false, code: 'internal_error', message: '服务内部错误' })
    expect(boom.text).not.toContain(root)
    expect(boom.text).not.toContain('boom')
    expect(boom.text).not.toContain('at ')
    expect(errorSpy).toHaveBeenCalled()

    const asyncBoom = await postJson(server, '/api/studio/extra/async-boom', {})
    expect(asyncBoom.status).toBe(500)
    expect(asyncBoom.json).toEqual({ ok: false, code: 'internal_error', message: '服务内部错误' })

    const badParamEncoding = await request(server.port, '/api/studio/extra/%E0%A4%A', { headers: auth(server) })
    expect(badParamEncoding.status).toBe(400)
    expect(badParamEncoding.json).toMatchObject({ ok: false, code: 'bad_request' })
  })
})
