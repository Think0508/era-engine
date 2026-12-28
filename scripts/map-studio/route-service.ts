// Map Studio route diagnosis service: strict request validation on top of the
// shared route-diagnostic runtime. Disk is read fresh on every request.
import {
  apiError,
  type ApiErrorCode,
  type JsonValue,
  type RouteRequestDto,
  type RouteResponseDto,
  type RouteResultDto,
  type StudioRouteDeps,
  type StudioRouteRegistrar,
} from '../../tools/map-studio/shared/contracts'
import { diagnoseRoute } from '../map-docs/route-diagnostic'
import { discoverMods, loadModWorkspace } from './workspace'

export class RouteRequestError extends Error {
  readonly status: 400 | 404 | 422
  readonly code: ApiErrorCode
  readonly details?: JsonValue
  constructor(status: 400 | 404 | 422, code: ApiErrorCode, message: string, details?: JsonValue) {
    super(message)
    this.name = 'RouteRequestError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export interface RouteServiceContext {
  rootDir: string
  clock?: () => number
}

const ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'modName',
  'from',
  'target',
  'atMinutes',
  'actorId',
  'traveler',
  'player',
])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function badRequest(path: string, reason: string): RouteRequestError {
  return new RouteRequestError(400, 'bad_request', `${path}：${reason}`, { path, reason })
}

function validateJsonValue(value: unknown, path: string, stack: WeakSet<object>): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw badRequest(path, '数值必须是有限数字')
    return
  }
  if (typeof value !== 'object') {
    throw badRequest(path, `值必须是 JSON 兼容类型，收到 ${typeof value}`)
  }
  if (stack.has(value)) throw badRequest(path, '不允许循环引用')
  if (Array.isArray(value)) {
    stack.add(value)
    try {
      for (let index = 0; index < value.length; index += 1) {
        validateJsonValue(value[index], `${path}[${index}]`, stack)
      }
    } finally {
      stack.delete(value)
    }
    return
  }
  if (!isPlainObject(value)) throw badRequest(path, '值必须是 JSON 纯对象或数组')
  stack.add(value)
  try {
    for (const key of Object.keys(value)) {
      validateJsonValue(value[key], `${path}.${key}`, stack)
    }
  } finally {
    stack.delete(value)
  }
}

function readNonEmptyString(obj: Record<string, unknown>, key: string): string {
  const value = obj[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw badRequest(key, `${key} 必须是非空字符串`)
  }
  return value
}

function readJsonObjectField(
  obj: Record<string, unknown>,
  key: 'traveler' | 'player',
): Record<string, JsonValue> | undefined {
  if (!hasOwn(obj, key) || obj[key] === undefined || obj[key] === null) return undefined
  const value = obj[key]
  if (!isPlainObject(value)) {
    throw badRequest(key, `${key} 必须是 JSON 对象或 null`)
  }
  validateJsonValue(value, key, new WeakSet<object>())
  return value as Record<string, JsonValue>
}

function validateFactionRanks(traveler: Record<string, JsonValue>): void {
  if (!hasOwn(traveler, 'factions')) return
  const factions = traveler.factions
  if (!isPlainObject(factions)) {
    throw new RouteRequestError(422, 'validation_failed', 'traveler.factions 必须是对象', {
      path: 'traveler.factions',
      reason: 'traveler.factions 必须是对象',
    })
  }
  for (const slug of Object.keys(factions)) {
    const rank = factions[slug]
    if (rank === false) continue
    if (typeof rank === 'string' && rank.trim() !== '') continue
    const path = `traveler.factions.${slug}`
    const reason = '势力 rank 必须是非空字符串（或 false 表示无势力）'
    throw new RouteRequestError(422, 'validation_failed', `${path}：${reason}`, { path, reason })
  }
}

function parseRouteRequest(raw: unknown): Required<Pick<RouteRequestDto, 'actorId'>> & RouteRequestDto {
  if (!isPlainObject(raw)) {
    throw badRequest('$', '请求体必须是 JSON 对象')
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) {
      throw badRequest(key, `未知字段 ${key}`)
    }
  }
  const modName = readNonEmptyString(raw, 'modName')
  const from = readNonEmptyString(raw, 'from')
  const target = readNonEmptyString(raw, 'target')

  const atMinutes = raw.atMinutes
  if (typeof atMinutes !== 'number' || !Number.isSafeInteger(atMinutes) || atMinutes < 0) {
    throw new RouteRequestError(
      400,
      'bad_request',
      'atMinutes 必须是非负整数',
      { path: 'atMinutes', reason: 'atMinutes 必须是非负整数' },
    )
  }

  let actorId = 'player'
  if (raw.actorId !== undefined) {
    if (typeof raw.actorId !== 'string' || raw.actorId.trim() === '') {
      throw badRequest('actorId', 'actorId 必须是非空字符串')
    }
    actorId = raw.actorId
  }

  const traveler = readJsonObjectField(raw, 'traveler')
  const player = readJsonObjectField(raw, 'player')
  if (traveler !== undefined) validateFactionRanks(traveler)

  return {
    modName,
    from,
    target,
    atMinutes,
    actorId,
    ...(traveler !== undefined ? { traveler } : {}),
    ...(player !== undefined ? { player } : {}),
  }
}

export async function routeService(
  request: unknown,
  context: RouteServiceContext,
): Promise<RouteResponseDto> {
  const parsed = parseRouteRequest(request)
  const mods = discoverMods(context.rootDir)
  if (!mods.some((mod) => mod.modName === parsed.modName)) {
    throw new RouteRequestError(404, 'not_found', `未找到模组 ${parsed.modName}`, {
      path: 'modName',
      reason: `未找到模组 ${parsed.modName}`,
    })
  }
  const workspace = await loadModWorkspace(
    context.rootDir,
    parsed.modName,
    context.clock ? { clock: context.clock } : {},
  )
  let result: RouteResultDto
  try {
    result = diagnoseRoute(workspace.compiled, {
      actorId: parsed.actorId,
      from: parsed.from,
      target: parsed.target,
      atMinutes: parsed.atMinutes,
      ...(parsed.traveler !== undefined ? { traveler: parsed.traveler } : {}),
      ...(parsed.player !== undefined ? { player: parsed.player } : {}),
    })
  } catch (error) {
    if (error instanceof RangeError) {
      throw new RouteRequestError(
        400,
        'bad_request',
        'atMinutes 必须是非负整数',
        { path: 'atMinutes', reason: 'atMinutes 必须是非负整数' },
      )
    }
    throw error
  }
  return { ok: true, result }
}

export function registerRouteRoutes(registrar: StudioRouteRegistrar, deps: StudioRouteDeps): void {
  registrar.register('POST', '/api/studio/route', async (request) => {
    try {
      const response = await routeService(request.body, {
        rootDir: deps.rootDir,
        clock: deps.clock,
      })
      return { status: 200, body: response }
    } catch (error) {
      if (error instanceof RouteRequestError) {
        return {
          status: error.status,
          body: apiError(error.code, error.message, error.details),
        }
      }
      throw error
    }
  })
}
