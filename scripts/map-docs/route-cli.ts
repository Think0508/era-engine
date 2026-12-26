import path from 'node:path'
import { collectModMaps, type LoadedModMap } from './load-maps'
import { diagnoseRoute, formatRouteDiagnosis, type RouteDiagnosticQuery } from './route-diagnostic'

export interface RouteCliOptions {
  rootDir: string
  stdout?: (line: string) => void
  stderr?: (line: string) => void
}

const KNOWN_OPTIONS = new Set(['mod', 'from', 'to', 'actor', 'at', 'traveler', 'player', 'root'])
const USAGE = '用法：npm run map:route -- --mod <模组> --from <起点place> --to <目标place|region> [--actor player] [--at 480] [--traveler <json>] [--player <json>]'

interface ParsedArgs {
  values: Record<string, string>
  error?: string
}

function parseArgs(argv: string[]): ParsedArgs {
  const values: Record<string, string> = {}
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (!arg.startsWith('--') || arg === '--') {
      return { values, error: `未知参数：${arg}` }
    }
    const raw = arg.slice(2)
    const eq = raw.indexOf('=')
    const key = eq >= 0 ? raw.slice(0, eq) : raw
    if (!KNOWN_OPTIONS.has(key)) {
      return { values, error: `未知参数：--${key}` }
    }
    let value: string
    if (eq >= 0) {
      value = raw.slice(eq + 1)
    } else if (index + 1 < argv.length && !argv[index + 1].startsWith('--')) {
      value = argv[index + 1]
      index++
    } else {
      return { values, error: `参数 --${key} 缺少参数值` }
    }
    if (value.length === 0) {
      return { values, error: `参数 --${key} 缺少参数值` }
    }
    values[key] = value
  }
  return { values }
}

function parseJsonOption(
  name: string,
  raw: string,
): { value?: Record<string, unknown> | null; error?: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    return {
      error: `[map-route] --${name} JSON 解析失败：${error instanceof Error ? error.message : String(error)}`,
    }
  }
  if (parsed === null) return { value: null }
  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: `[map-route] --${name} 必须是 JSON 对象或 null` }
  }
  return { value: parsed as Record<string, unknown> }
}

export function runMapRouteCli(argv: string[], options: RouteCliOptions): number {
  const stdout = options.stdout ?? ((line: string) => console.log(line))
  const stderr = options.stderr ?? ((line: string) => console.error(line))
  const parsed = parseArgs(argv)
  if (parsed.error) {
    stderr(`[map-route] ${parsed.error}`)
    stderr(USAGE)
    return 2
  }
  const args = parsed.values
  let rootDir = options.rootDir
  if (args.root) rootDir = path.resolve(rootDir, args.root)
  const missing = ['from', 'to'].filter((key) => !args[key])
  if (missing.length > 0) {
    stderr(`[map-route] 缺少参数：${missing.map((key) => `--${key}`).join('、')}`)
    stderr(USAGE)
    return 2
  }
  let traveler: Record<string, unknown> | null | undefined
  let player: Record<string, unknown> | null | undefined
  if (args.traveler !== undefined) {
    const result = parseJsonOption('traveler', args.traveler)
    if (result.error) {
      stderr(result.error)
      return 2
    }
    traveler = result.value
  }
  if (args.player !== undefined) {
    const result = parseJsonOption('player', args.player)
    if (result.error) {
      stderr(result.error)
      return 2
    }
    player = result.value
  }
  let at = 480
  if (args.at !== undefined) {
    if (!/^\d+$/.test(args.at) || !Number.isSafeInteger(Number(args.at))) {
      stderr(`[map-route] --at 必须是非负整数，收到 ${args.at}`)
      return 2
    }
    at = Number(args.at)
  }
  let mods: LoadedModMap[]
  try {
    mods = collectModMaps(rootDir)
  } catch (error) {
    stderr(`[map-route] 收集模组地图失败：${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
  const mod = args.mod !== undefined
    ? mods.find((item) => item.modName === args.mod)
    : mods[0]
  if (!mod) {
    if (args.mod !== undefined) {
      stderr(`[map-route] 找不到模组 '${args.mod}' 的地图数据（先检查 mods/${args.mod}/maps/ 是否存在）`)
    } else {
      stderr('[map-route] 找不到任何模组的地图数据（先检查 mods/<模组>/maps/ 是否存在）')
    }
    return 1
  }
  const errors = mod.result.diagnostics.filter((d) => d.severity === 'error')
  if (errors.length > 0) {
    for (const d of errors) stderr(`[map-route] error ${d.file} ${d.path}：${d.message}（修复：${d.suggestion}）`)
    return 1
  }
  const query: RouteDiagnosticQuery = {
    actorId: args.actor ?? 'player',
    from: args.from,
    target: args.to,
    atMinutes: at,
    ...(traveler !== undefined ? { traveler } : {}),
    ...(player !== undefined ? { player } : {}),
  }
  try {
    const result = diagnoseRoute(mod.result.map, query)
    stdout(formatRouteDiagnosis(result))
    return result.ok ? 0 : 1
  } catch (error) {
    stderr(`[map-route] 路线诊断失败：${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}
