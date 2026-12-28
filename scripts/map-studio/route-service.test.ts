// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { RouteRequestError, registerRouteRoutes, routeService } from './route-service'
import { collectModMaps } from '../map-docs/load-maps'
import { diagnoseRoute } from '../map-docs/route-diagnostic'
import type { StudioRouteHandler } from '../../tools/map-studio/shared/contracts'

const rootDir = process.cwd()
const baseRequest = { modName: 'test-mod', from: 'town_square', target: 'tavern', atMinutes: 480 }

async function expectRouteError(promise: Promise<unknown>, status: number, code: string): Promise<RouteRequestError> {
  let caught: unknown
  try {
    await promise
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(RouteRequestError)
  expect(caught).toMatchObject({ status, code })
  return caught as RouteRequestError
}

describe('routeService', () => {
  it('matches route-diagnostic for the same input and returns success/failure DTOs', async () => {
    const request = { modName: 'test-mod', from: 'town_square', target: 'tavern', atMinutes: 480 }
    const response = await routeService(request, { rootDir })
    expect(response.ok).toBe(true)
    const cliMod = collectModMaps(rootDir).find((m) => m.modName === 'test-mod')!
    expect(response.result).toEqual(diagnoseRoute(cliMod.result.map, {
      actorId: 'player', from: 'town_square', target: 'tavern', atMinutes: 480,
    }))
  })

  it('keeps unreachable routes as outer ok:true with result.ok:false and reasons', async () => {
    const missingTarget = await routeService({ ...baseRequest, target: 'missing_place' }, { rootDir })
    expect(missingTarget.ok).toBe(true)
    expect(missingTarget.result).toMatchObject({ ok: false, reason: 'invalid_target' })

    const missingOrigin = await routeService({ ...baseRequest, from: 'missing_place' }, { rootDir })
    expect(missingOrigin.ok).toBe(true)
    expect(missingOrigin.result).toMatchObject({ ok: false, reason: 'invalid_origin' })
  })

  it('rejects invalid atMinutes/JSON object types/faction ranks and does not query characters', async () => {
    await expect(routeService(
      { modName: 'test-mod', from: 'town_square', target: 'tavern', atMinutes: -1 },
      { rootDir },
    )).rejects.toMatchObject({ status: 400 })
    await expect(routeService(
      { modName: 'test-mod', from: 'town_square', target: 'tavern', atMinutes: 0, traveler: { factions: { gumu: '' } } },
      { rootDir },
    )).rejects.toMatchObject({ status: 422 })
    await expect(routeService(
      { modName: 'test-mod', from: 'town_square', target: 'tavern', atMinutes: 0, traveler: { factions: { gumu: 3 } } },
      { rootDir },
    )).rejects.toMatchObject({ status: 422 })
    const ok = await routeService(
      {
        modName: 'test-mod', from: 'town_square', target: 'tavern', atMinutes: 0,
        actorId: 'ghost_actor', traveler: { factions: { gumu: '弟子' } },
      },
      { rootDir },
    )
    expect(ok.result.actorId).toBe('ghost_actor')
  })

  it('accepts faction false and non-empty strings while rejecting other faction ranks', async () => {
    const ok = await routeService(
      { ...baseRequest, atMinutes: 0, traveler: { factions: { gumu: false, shaolin: '弟子' } } },
      { rootDir },
    )
    expect(ok.ok).toBe(true)

    for (const value of ['   ', true, null, 0, [], {}]) {
      const error = await expectRouteError(
        routeService(
          { ...baseRequest, atMinutes: 0, traveler: { factions: { gumu: value } } },
          { rootDir },
        ),
        422,
        'validation_failed',
      )
      expect(error.details).toEqual({
        path: 'traveler.factions.gumu',
        reason: '势力 rank 必须是非空字符串（或 false 表示无势力）',
      })
    }

    const notObject = await expectRouteError(
      routeService({ ...baseRequest, atMinutes: 0, traveler: { factions: [] } }, { rootDir }),
      422,
      'validation_failed',
    )
    expect(notObject.details).toMatchObject({ path: 'traveler.factions' })
  })

  it('rejects invalid request shapes, unknown keys, mods and field values', async () => {
    for (const body of [null, [], 'x', 1, true]) {
      await expectRouteError(routeService(body, { rootDir }), 400, 'bad_request')
    }

    const unknownKey = await expectRouteError(
      routeService({ ...baseRequest, extra: 1 }, { rootDir }),
      400,
      'bad_request',
    )
    expect(unknownKey.details).toMatchObject({ path: 'extra' })
    expect(typeof (unknownKey.details as { reason: unknown }).reason).toBe('string')

    for (const key of ['modName', 'from', 'target'] as const) {
      await expectRouteError(routeService({ ...baseRequest, [key]: '' }, { rootDir }), 400, 'bad_request')
      await expectRouteError(routeService({ ...baseRequest, [key]: 3 }, { rootDir }), 400, 'bad_request')
    }

    for (const atMinutes of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '1']) {
      const error = await expectRouteError(
        routeService({ ...baseRequest, atMinutes }, { rootDir }),
        400,
        'bad_request',
      )
      expect(error.details).toEqual({ path: 'atMinutes', reason: 'atMinutes 必须是非负整数' })
    }

    for (const actorId of ['', '   ', 3, null]) {
      await expectRouteError(routeService({ ...baseRequest, actorId }, { rootDir }), 400, 'bad_request')
    }

    const unknownMod = await expectRouteError(
      routeService({ modName: 'missing', from: 'a', target: 'b', atMinutes: 0 }, { rootDir }),
      404,
      'not_found',
    )
    expect(unknownMod.status).toBe(404)
  })

  it('validates traveler/player JSON recursively, including cycles and non-JSON values', async () => {
    for (const traveler of [[], 'x', 3, true, new Date(), { bad: Number.NaN }, { bad: undefined }, { bad: () => 1 }]) {
      await expectRouteError(routeService({ ...baseRequest, traveler }, { rootDir }), 400, 'bad_request')
    }
    for (const player of [[], 'x', 3, true, { bad: Number.POSITIVE_INFINITY }, { bad: undefined }]) {
      await expectRouteError(routeService({ ...baseRequest, player }, { rootDir }), 400, 'bad_request')
    }

    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    const cycleError = await expectRouteError(
      routeService({ ...baseRequest, traveler: cycle }, { rootDir }),
      400,
      'bad_request',
    )
    expect(cycleError.details).toMatchObject({ path: 'traveler.self' })

    const nestedError = await expectRouteError(
      routeService({ ...baseRequest, traveler: { nested: { list: [1, 'ok', { bad: undefined }] } } }, { rootDir }),
      400,
      'bad_request',
    )
    expect(nestedError.details).toMatchObject({ path: 'traveler.nested.list[2].bad' })

    const ok = await routeService(
      {
        ...baseRequest,
        traveler: null,
        player: null,
      },
      { rootDir },
    )
    expect(ok.ok).toBe(true)

    const customPlayer = await routeService(
      { ...baseRequest, traveler: { base: {}, talents: { fly: 1 } }, player: { id: 'player', talents: {} } },
      { rootDir },
    )
    expect(customPlayer.ok).toBe(true)
  })
})

describe('registerRouteRoutes', () => {
  it('maps request errors through the registrar interface', async () => {
    let handler: StudioRouteHandler | undefined
    let method: string | undefined
    let routePath: string | undefined
    registerRouteRoutes(
      {
        register(m, p, h) {
          method = m
          routePath = p
          handler = h
        },
      },
      { rootDir, clock: () => 0 },
    )
    expect(method).toBe('POST')
    expect(routePath).toBe('/api/studio/route')
    expect(handler).toBeDefined()

    await expect(handler!({
      params: {},
      body: { modName: 'missing', from: 'a', target: 'b', atMinutes: 0 },
    })).resolves.toMatchObject({ status: 404, body: { ok: false, code: 'not_found' } })

    await expect(handler!({
      params: {},
      body: { modName: 'test-mod', from: 'town_square', target: 'tavern', atMinutes: 0, actorId: 'ghost' },
    })).resolves.toMatchObject({
      status: 200,
      body: { ok: true, result: { ok: true, actorId: 'ghost' } },
    })

    const invalid = await handler!({ params: {}, body: { ...baseRequest, atMinutes: -5 } })
    expect(invalid).toMatchObject({
      status: 400,
      body: {
        ok: false,
        code: 'bad_request',
        details: { path: 'atMinutes', reason: 'atMinutes 必须是非负整数' },
      },
    })
  })

  it('lets unexpected errors propagate to the HTTP boundary', async () => {
    let handler: StudioRouteHandler | undefined
    registerRouteRoutes(
      {
        register(_m, _p, h) {
          handler = h
        },
      },
      { rootDir, clock: () => 0 },
    )
    const exploding = Object.defineProperty({}, 'modName', {
      enumerable: true,
      get() {
        throw new TypeError('boom')
      },
    })
    await expect(handler!({ params: {}, body: exploding })).rejects.toThrow('boom')
  })
})
