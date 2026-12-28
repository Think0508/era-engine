// @vitest-environment node
import { request as httpRequest } from 'node:http'
import type { IncomingHttpHeaders, Server } from 'node:http'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createStudioServer, runMapStudioCli } from './cli'
import type { StudioViteModule, StudioViteServer } from './server'

const roots: string[] = []
const servers: Server[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'map-studio-cli-'))
  roots.push(root)
  await mkdir(path.join(root, 'mods/demo/maps/places'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/regions'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/edges'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/layout'), { recursive: true })
  await mkdir(path.join(root, 'src/plugins/map-system/data/default'), { recursive: true })
  await writeFile(path.join(root, 'src/plugins/map-system/data/default/move.toml'), '[move]\nedge_default_time_cost = 10\n')
  await writeFile(path.join(root, 'mods/demo/meta.toml'), '[meta]\nid = "demo"\nname = "演示"\nversion = "1.0.0"\n')
  await writeFile(path.join(root, 'mods/demo/maps/places/a.toml'), '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\n')
  return root
}

function fakeVite(): StudioViteModule {
  const server: StudioViteServer = {
    middlewares: (_req, _res, next) => next(),
    transformIndexHtml: async (_url, html) => html,
    close: async () => {},
  }
  return {
    createServer: async () => server,
  }
}

function request(
  port: number,
  requestPath: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: IncomingHttpHeaders; text: string; json: unknown }> {
  return new Promise((resolve, reject) => {
    const provided = headers
    const hasHost = Object.keys(provided).some((key) => key.toLowerCase() === 'host')
    const finalHeaders: Record<string, string> = hasHost
      ? { ...provided }
      : { Host: `127.0.0.1:${port}`, ...provided }
    const req = httpRequest(
      { host: '127.0.0.1', port, path: requestPath, method: 'GET', headers: finalHeaders },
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
    req.end()
  })
}

describe('runMapStudioCli', () => {
  it('parses --port, --no-open and --root, prints only the URL and never the token', async () => {
    const root = await makeRoot()
    const stdout: string[] = []
    const stderr: string[] = []
    const handle = await runMapStudioCli(
      ['--port', '0', '--no-open', '--root', root],
      {
        rootDir: process.cwd(),
        stdout: (line) => stdout.push(line),
        stderr: (line) => stderr.push(line),
        vite: fakeVite(),
      },
    )
    try {
      expect(handle.port).toBeGreaterThan(0)
      expect(handle.url).toBe(`http://127.0.0.1:${handle.port}`)
      expect(stdout.join('\n')).toContain(handle.url)
      expect(stdout.join('\n')).not.toContain(handle.token)
      expect(stderr).toEqual([])
      const bootstrap = await request(handle.port, '/api/studio/bootstrap', {
        'X-Map-Studio-Token': handle.token,
      })
      expect(bootstrap.status).toBe(200)
      expect(bootstrap.json).toMatchObject({ ok: true, activeMod: 'demo' })
    } finally {
      await handle.close()
    }
  })

  it('rejects invalid arguments with usage on stderr and starts no server', async () => {
    const root = await makeRoot()
    let created = 0
    const vite: StudioViteModule = {
      createServer: async () => {
        created += 1
        return {
          middlewares: (_req, _res, next) => next(),
          transformIndexHtml: async (_url, html) => html,
          close: async () => {},
        }
      },
    }
    const invalidArgv: string[][] = [
      ['--bogus'],
      ['--port'],
      ['--port', 'abc'],
      ['--port', '-1'],
      ['--port', '70000'],
      ['--root'],
      ['positional'],
    ]
    for (const argv of invalidArgv) {
      const stdout: string[] = []
      const stderr: string[] = []
      await expect(runMapStudioCli(argv, {
        rootDir: root,
        stdout: (line) => stdout.push(line),
        stderr: (line) => stderr.push(line),
        vite,
      }), argv.join(' ')).rejects.toThrow('invalid arguments')
      expect(stderr.length, argv.join(' ')).toBeGreaterThan(0)
      expect(stderr.join('\n'), argv.join(' ')).toContain('--port')
      expect(stdout, argv.join(' ')).toEqual([])
    }
    expect(created).toBe(0)
  })

  it('forwards vite, fs, extraHandlers and clock fallback through createStudioServer', async () => {
    const root = await makeRoot()
    const handle = await createStudioServer({
      rootDir: root,
      port: 0,
      openBrowser: false,
      now: () => 888,
      vite: fakeVite(),
      extraHandlers: [
        (registrar, deps) => {
          registrar.register('GET', '/api/studio/cli-clock', () => ({
            status: 200,
            body: { ok: true, clock: deps.clock(), rootDir: deps.rootDir },
          }))
        },
      ],
    })
    try {
      const response = await request(handle.port, '/api/studio/cli-clock', {
        'X-Map-Studio-Token': handle.token,
      })
      expect(response.status).toBe(200)
      expect(response.json).toEqual({ ok: true, clock: 888, rootDir: root })
    } finally {
      await handle.close()
    }
  })
})
