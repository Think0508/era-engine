// @vitest-environment node
import { request as httpRequest } from 'node:http'
import type { IncomingHttpHeaders } from 'node:http'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveLayoutBackgroundRelative } from './layout-background'
import { startStudioServer } from './server'
import type { StudioServerHandle, StudioViteModule } from './server'

const roots: string[] = []
const handles: StudioServerHandle[] = []

afterEach(async () => {
  for (const handle of handles.splice(0)) {
    await handle.close()
  }
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

const WEBP_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0xff, 0x80, 0x00, 0xfe, 0x57, 0x45, 0x42, 0x50, 0x0d, 0x0a,
])
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00, 0x7f,
])
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
const SECRET_BYTES = Buffer.from('TOP_SECRET_MARKER_123')

function fakeViteModule(): StudioViteModule {
  return {
    createServer: async () => ({
      middlewares: (_req, _res, next) => next(),
      transformIndexHtml: async (_url, html) => html,
      close: async () => {},
    }),
  }
}

async function writeLayout(root: string, id: string, background?: string): Promise<void> {
  const lines = ['[layout]']
  if (background !== undefined) {
    lines.push(`background = ${JSON.stringify(background)}`)
  }
  lines.push('zoom_levels = 1')
  await writeFile(path.join(root, 'mods/demo/maps/layout', `${id}.toml`), `${lines.join('\n')}\n`)
}

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'map-studio-layout-bg-'))
  roots.push(root)
  await mkdir(path.join(root, 'mods/demo/maps/places'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/regions'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/edges'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/layout'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/assets/map'), { recursive: true })
  await writeFile(path.join(root, 'mods/demo/meta.toml'), '[meta]\nid = "demo"\nname = "演示"\nversion = "1.0.0"\n')
  await writeFile(path.join(root, 'mods/demo/maps/places/a.toml'), '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n')
  await writeFile(path.join(root, 'mods/demo/assets/map/bg.webp'), WEBP_BYTES)
  await writeFile(path.join(root, 'mods/demo/assets/map/bg.png'), PNG_BYTES)
  await writeFile(path.join(root, 'mods/demo/assets/map/bg.jpg'), JPEG_BYTES)
  await writeFile(path.join(root, 'mods/demo/assets/map/bg.JPEG'), JPEG_BYTES)
  await writeFile(path.join(root, 'secret.png'), SECRET_BYTES)
  await writeFile(path.join(root, 'mods/secret.png'), SECRET_BYTES)
  await mkdir(path.join(root, 'mods/demo/assets/outside'), { recursive: true })
  await writeFile(path.join(root, 'mods/demo/assets/outside/secret.png'), SECRET_BYTES)

  await writeLayout(root, 'valid', 'assets/map/bg.webp')
  await writeLayout(root, 'leading-slash', '/mods/demo/assets/map/bg.png')
  await writeLayout(root, 'relative-mod', 'mods/demo/assets/map/bg.jpg')
  await writeLayout(root, 'upper-ext', 'assets/map/bg.JPEG')
  await writeLayout(root, 'empty')
  await writeLayout(root, 'traversal', '../secret.png')
  await writeLayout(root, 'assets-traversal', 'assets/../../meta.toml')
  await writeLayout(root, 'backslash', 'assets/sub\\evil.png')
  await writeLayout(root, 'svg', 'assets/pic.svg')
  await writeLayout(root, 'exe', 'assets/pic.exe')
  await writeLayout(root, 'absolute-outside', path.join(root, 'secret.png'))
  await writeLayout(root, 'wrong-mod', 'mods/other/assets/map/bg.webp')
  await writeLayout(root, 'missing-file', 'assets/map/missing.png')
  return root
}

interface RawResponse {
  status: number
  headers: IncomingHttpHeaders
  body: Buffer
  text: string
}

function rawRequest(
  port: number,
  requestPath: string,
  options: { token?: string } = {},
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Host: `127.0.0.1:${port}` }
    if (options.token !== undefined) headers['X-Map-Studio-Token'] = options.token
    const req = httpRequest(
      { host: '127.0.0.1', port, method: 'GET', path: requestPath, headers },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const body = Buffer.concat(chunks)
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body,
            text: body.toString('utf8'),
          })
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}

async function bootServer(root: string): Promise<StudioServerHandle> {
  const handle = await startStudioServer({
    rootDir: root,
    port: 0,
    openBrowser: false,
    vite: fakeViteModule(),
  })
  handles.push(handle)
  return handle
}

function backgroundPath(handle: StudioServerHandle, layoutId: string, mod = 'demo'): string {
  return `/api/studio/mods/${encodeURIComponent(mod)}/layout-background?layoutId=${encodeURIComponent(layoutId)}`
}

describe('resolveLayoutBackgroundRelative', () => {
  it('normalizes accepted assets paths and maps MIME types case-insensitively', () => {
    expect(resolveLayoutBackgroundRelative('assets/map/bg.webp', 'demo')).toEqual({
      ok: true,
      rel: 'map/bg.webp',
      contentType: 'image/webp',
    })
    expect(resolveLayoutBackgroundRelative('/mods/demo/assets/map/bg.png', 'demo')).toEqual({
      ok: true,
      rel: 'map/bg.png',
      contentType: 'image/png',
    })
    expect(resolveLayoutBackgroundRelative('mods/demo/assets/map/bg.jpg', 'demo')).toEqual({
      ok: true,
      rel: 'map/bg.jpg',
      contentType: 'image/jpeg',
    })
    expect(resolveLayoutBackgroundRelative('assets/map/bg.JPEG', 'demo')).toEqual({
      ok: true,
      rel: 'map/bg.JPEG',
      contentType: 'image/jpeg',
    })
    expect(resolveLayoutBackgroundRelative('assets/nested/dir/pic.WEBP', 'demo')).toEqual({
      ok: true,
      rel: 'nested/dir/pic.WEBP',
      contentType: 'image/webp',
    })
  })

  it('rejects traversal, backslashes, control characters, empty segments, absolute paths and bad extensions', () => {
    const cases: [string, string][] = [
      ['../secret.png', 'demo'],
      ['assets/../../meta.toml', 'demo'],
      ['assets/sub\\evil.png', 'demo'],
      ['assets//slot.png', 'demo'],
      ['assets/slot.png/', 'demo'],
      ['assets/./slot.png', 'demo'],
      ['assets/a/../b.png', 'demo'],
      ['assets/pic.svg', 'demo'],
      ['assets/pic.exe', 'demo'],
      ['assets/pic', 'demo'],
      ['/etc/passwd.png', 'demo'],
      ['C:/Windows/pic.png', 'demo'],
      ['assets/C:/pic.png', 'demo'],
      ['assets/pic.png:stream', 'demo'],
      ['mods/other/assets/map/bg.webp', 'demo'],
      ['/mods/other/assets/map/bg.webp', 'demo'],
      ['assets/pic\0.png', 'demo'],
      ['assets/pic\n.png', 'demo'],
      ['', 'demo'],
      ['   ', 'demo'],
    ]
    for (const [background, modName] of cases) {
      const result = resolveLayoutBackgroundRelative(background, modName)
      expect(result.ok, JSON.stringify(background)).toBe(false)
      if (!result.ok) {
        expect([400, 403], JSON.stringify(background)).toContain(result.status)
        expect(result.message, JSON.stringify(background)).not.toBe('')
        expect(result.suggestions?.length, JSON.stringify(background)).toBeGreaterThan(0)
      }
    }
  })
})

describe('GET /api/studio/mods/:mod/layout-background', () => {
  it('rejects requests without a valid token before touching the layout or disk', async () => {
    const root = await makeRoot()
    const handle = await bootServer(root)

    const noToken = await rawRequest(handle.port, backgroundPath(handle, 'valid'))
    expect(noToken.status).toBe(403)
    expect(JSON.parse(noToken.text)).toMatchObject({ ok: false, code: 'forbidden' })

    const wrongToken = await rawRequest(handle.port, backgroundPath(handle, 'valid'), { token: 'wrong' })
    expect(wrongToken.status).toBe(403)
    expect(wrongToken.text).not.toContain('RIFF')
  })

  it('returns exact binary bytes and security headers for accepted background forms', async () => {
    const root = await makeRoot()
    const handle = await bootServer(root)

    const webp = await rawRequest(handle.port, backgroundPath(handle, 'valid'), { token: handle.token })
    expect(webp.status).toBe(200)
    expect(webp.headers['content-type']).toBe('image/webp')
    expect(webp.headers['cache-control']).toBe('private, no-cache')
    expect(webp.headers['x-content-type-options']).toBe('nosniff')
    expect(webp.headers['content-length']).toBe(String(WEBP_BYTES.length))
    expect(webp.body.equals(WEBP_BYTES)).toBe(true)
    expect(webp.body.includes(0x89)).toBe(false)
    expect(webp.body.includes(0xff)).toBe(true)

    const png = await rawRequest(handle.port, backgroundPath(handle, 'leading-slash'), { token: handle.token })
    expect(png.status).toBe(200)
    expect(png.headers['content-type']).toBe('image/png')
    expect(png.body.equals(PNG_BYTES)).toBe(true)
    expect(png.body[0]).toBe(0x89)

    const jpg = await rawRequest(handle.port, backgroundPath(handle, 'relative-mod'), { token: handle.token })
    expect(jpg.status).toBe(200)
    expect(jpg.headers['content-type']).toBe('image/jpeg')
    expect(jpg.body.equals(JPEG_BYTES)).toBe(true)

    const jpeg = await rawRequest(handle.port, backgroundPath(handle, 'upper-ext'), { token: handle.token })
    expect(jpeg.status).toBe(200)
    expect(jpeg.headers['content-type']).toBe('image/jpeg')
    expect(jpeg.body.equals(JPEG_BYTES)).toBe(true)
  })

  it('returns 404 JSON for unknown layouts, layouts without background and missing files', async () => {
    const root = await makeRoot()
    const handle = await bootServer(root)

    const unknown = await rawRequest(handle.port, backgroundPath(handle, 'does-not-exist'), {
      token: handle.token,
    })
    expect(unknown.status).toBe(404)
    expect(JSON.parse(unknown.text)).toMatchObject({ ok: false, code: 'not_found' })

    const empty = await rawRequest(handle.port, backgroundPath(handle, 'empty'), { token: handle.token })
    expect(empty.status).toBe(404)
    expect(JSON.parse(empty.text)).toMatchObject({ ok: false, code: 'not_found' })

    const missing = await rawRequest(handle.port, backgroundPath(handle, 'missing-file'), { token: handle.token })
    expect(missing.status).toBe(404)
    expect(JSON.parse(missing.text)).toMatchObject({ ok: false, code: 'not_found' })

    const missingQuery = await rawRequest(handle.port, '/api/studio/mods/demo/layout-background', {
      token: handle.token,
    })
    expect(missingQuery.status).toBe(400)
    expect(JSON.parse(missingQuery.text)).toMatchObject({ ok: false, code: 'bad_request' })
  })

  it('rejects unsafe paths, disallowed extensions and wrong-mod paths without leaking files', async () => {
    const root = await makeRoot()
    const handle = await bootServer(root)

    const unsafeIds = [
      'traversal',
      'assets-traversal',
      'backslash',
      'svg',
      'exe',
      'absolute-outside',
      'wrong-mod',
    ]
    for (const layoutId of unsafeIds) {
      const response = await rawRequest(handle.port, backgroundPath(handle, layoutId), {
        token: handle.token,
      })
      expect([400, 403], layoutId).toContain(response.status)
      expect(response.text, layoutId).not.toContain('TOP_SECRET_MARKER_123')
      expect(response.body.includes(SECRET_BYTES), layoutId).toBe(false)
      const parsed = JSON.parse(response.text) as { ok: boolean; code: string; message: string }
      expect(parsed.ok, layoutId).toBe(false)
      expect(['bad_request', 'forbidden'], layoutId).toContain(parsed.code)
      expect(parsed.message.length, layoutId).toBeGreaterThan(0)
    }
  })

  it('rejects symlinks escaping the assets root without returning the secret bytes', async () => {
    const root = await makeRoot()
    const handle = await bootServer(root)
    const secretTarget = path.join(root, 'secret.png')
    const linkPath = path.join(root, 'mods/demo/assets/link.png')
    try {
      await symlink(secretTarget, linkPath, 'file')
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EPERM' || code === 'EACCES' || code === 'ENOTSUP' || code === 'EPRIV') {
        console.warn(`[layout-background.test] skipping symlink escape case: ${code}`)
        return
      }
      throw error
    }
    await writeLayout(root, 'symlink', 'assets/link.png')
    // Booting after adding the layout avoids relying on workspace caching behavior.
    await handle.close()
    handles.pop()
    const refreshed = await bootServer(root)

    const response = await rawRequest(refreshed.port, backgroundPath(refreshed, 'symlink'), {
      token: refreshed.token,
    })
    expect([403, 404]).toContain(response.status)
    expect(response.body.includes(SECRET_BYTES)).toBe(false)
    expect(response.text).not.toContain('TOP_SECRET_MARKER_123')
    expect(response.headers['content-type']).toContain('application/json')
  })
})
