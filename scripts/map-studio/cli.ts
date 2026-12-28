// CLI entry helpers for Map Studio: flag parsing, defaults and server factory wiring.
import path from 'node:path'
import type { StudioRouteRegistrarFactory } from '../../tools/map-studio/shared/contracts'
import type {
  StudioServeMode,
  StudioServerHandle,
  StudioViteBuild,
  StudioViteModule,
} from './server'
import { createStudioServer as createServerCore, startStudioServer } from './server'
import { studioFeatureRoutes } from './feature-routes'
import type { StudioFs } from './write-transaction'

export interface MapStudioCliOptions {
  rootDir: string
  studioRoot?: string
  serveMode?: StudioServeMode
  buildStudio?: StudioViteBuild
  port?: number
  openBrowser?: boolean
  now?: () => number
  stdout?: (line: string) => void
  stderr?: (line: string) => void
  vite?: StudioViteModule
  extraHandlers?: readonly StudioRouteRegistrarFactory[]
  fs?: StudioFs
  clock?: () => number
}

const USAGE = '用法: npm run map:studio -- [--port <n>] [--no-open] [--root <dir>] [--dev]'

function parsePort(value: string): number | null {
  if (!/^\d+$/.test(value)) return null
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) return null
  return parsed
}

function invalidArguments(stderr: (line: string) => void): never {
  stderr(USAGE)
  throw new Error('invalid arguments')
}

function parsePortOrThrow(value: string, stderr: (line: string) => void): number {
  const parsed = parsePort(value)
  if (parsed === null) invalidArguments(stderr)
  return parsed
}

function mergeExtraHandlers(
  extraHandlers: readonly StudioRouteRegistrarFactory[] | undefined,
): StudioRouteRegistrarFactory[] {
  const merged: StudioRouteRegistrarFactory[] = []
  const seen = new Set<StudioRouteRegistrarFactory>()
  for (const factory of [...(extraHandlers ?? []), ...studioFeatureRoutes]) {
    if (seen.has(factory)) continue
    seen.add(factory)
    merged.push(factory)
  }
  return merged
}

export async function runMapStudioCli(
  argv: string[],
  options: MapStudioCliOptions,
): Promise<StudioServerHandle> {
  let rootDir = options.rootDir
  let serveMode: StudioServeMode = options.serveMode ?? 'static'
  let port = 5180
  let openBrowser = true
  const stderr = options.stderr ?? ((line: string) => console.error(line))
  const stdout = options.stdout ?? ((line: string) => console.log(line))

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--no-open') {
      openBrowser = false
      continue
    }
    if (arg === '--dev') {
      serveMode = 'vite'
      continue
    }
    if (arg === '--port') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) invalidArguments(stderr)
      port = parsePortOrThrow(value, stderr)
      index += 1
      continue
    }
    if (arg.startsWith('--port=')) {
      port = parsePortOrThrow(arg.slice('--port='.length), stderr)
      continue
    }
    if (arg === '--root') {
      const value = argv[index + 1]
      if (value === undefined || value === '' || value.startsWith('--')) invalidArguments(stderr)
      rootDir = path.resolve(options.rootDir, value)
      index += 1
      continue
    }
    if (arg.startsWith('--root=')) {
      const value = arg.slice('--root='.length)
      if (value === '') invalidArguments(stderr)
      rootDir = path.resolve(options.rootDir, value)
      continue
    }
    invalidArguments(stderr)
  }

  const clock = options.clock ?? options.now
  const handle = await startStudioServer({
    rootDir,
    serveMode,
    port,
    openBrowser,
    ...(options.studioRoot !== undefined ? { studioRoot: options.studioRoot } : {}),
    ...(options.buildStudio !== undefined ? { buildStudio: options.buildStudio } : {}),
    ...(options.vite !== undefined ? { vite: options.vite } : {}),
    extraHandlers: mergeExtraHandlers(options.extraHandlers),
    ...(options.fs !== undefined ? { fs: options.fs } : {}),
    ...(clock !== undefined ? { clock } : {}),
  })
  stdout(handle.url)
  return handle
}

export async function createStudioServer(
  options: MapStudioCliOptions & { rootDir: string },
): Promise<StudioServerHandle> {
  return createServerCore({
    rootDir: options.rootDir,
    ...(options.serveMode !== undefined ? { serveMode: options.serveMode } : {}),
    ...(options.studioRoot !== undefined ? { studioRoot: options.studioRoot } : {}),
    ...(options.buildStudio !== undefined ? { buildStudio: options.buildStudio } : {}),
    ...(options.port !== undefined ? { port: options.port } : {}),
    ...(options.openBrowser !== undefined ? { openBrowser: options.openBrowser } : {}),
    ...(options.vite !== undefined ? { vite: options.vite } : {}),
    extraHandlers: mergeExtraHandlers(options.extraHandlers),
    ...(options.fs !== undefined ? { fs: options.fs } : {}),
    clock: options.clock ?? options.now,
  })
}
