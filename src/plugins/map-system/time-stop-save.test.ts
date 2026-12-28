import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bootTestPlugins } from '../../utils/test-helpers'
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { errorReporter } from '../../core/error-reporter'
import { gameContext, totalMinutesToGameTime } from '../../core/game-context'
import {
  clearGameStateProviders,
  getGameStateProviders,
  registerGameStateProvider,
  restoreFromSave,
  type SaveData,
} from '../../core/save-system'
import { getTravelPauseState } from './travel'

const PLAYER = 'player'
const GUARD = 'guard'
const handlers: { event: string; fn: (p: any) => void }[] = []

function listen(event: string, fn: (p: any) => void): void {
  eventBus.on(event, fn as any)
  handlers.push({ event, fn })
}

function setTime(minutes: number): void {
  gameContext.setTime(totalMinutesToGameTime(minutes))
}

async function effect(type: string): Promise<void> {
  await apiSystem.call('effect-system', 'execute', [
    { type, params: { quiet: true } },
  ], { sourceId: PLAYER, _targetIds: [PLAYER] })
}

async function prepareRuntime(input: { active: boolean; pauseAt?: number }): Promise<void> {
  await effect('time_stop_off')
  apiSystem.callSync('map', 'syncTravelPauseState', false)
  setTime(input.pauseAt ?? 500)
  if (input.active) await effect('time_stop_on')
}

async function makeSavedState(active: boolean): Promise<SaveData> {
  await effect('time_stop_off')
  apiSystem.callSync('map', 'syncTravelPauseState', false)
  setTime(480)
  await apiSystem.call('map', 'teleport', { actorId: PLAYER, target: 'town_square', atMinutes: 480, reason: 'test_setup' })
  await apiSystem.call('map', 'teleport', { actorId: GUARD, target: 'town_square', atMinutes: 480, reason: 'test_setup' })
  const started = await apiSystem.call('map', 'startTravel', {
    actorId: GUARD, target: 'tavern', atMinutes: 480, reason: 'npc_ai',
  })
  expect(started.ok).toBe(true)
  if (active) await effect('time_stop_on')

  const gameState: Record<string, any> = {}
  for (const provider of getGameStateProviders()) {
    gameState[provider.id] = provider.serialize()
  }
  const characters = [PLAYER, GUARD].map(id =>
    JSON.parse(JSON.stringify(entitySystem.get('character', id))))
  return {
    modId: 'test-mod',
    modVersion: '1.0.0',
    gameTime: totalMinutesToGameTime(480),
    characters,
    gameState,
    uiState: { foldStates: {} },
  }
}

function reverseProviderRegistration(): () => void {
  const original = getGameStateProviders().slice()
  clearGameStateProviders()
  for (const provider of [...original].reverse()) registerGameStateProvider(provider)
  return () => {
    clearGameStateProviders()
    for (const provider of original) registerGameStateProvider(provider)
  }
}

describe('time-stop pause travel load synchronization', () => {
  beforeAll(async () => { await bootTestPlugins('test-mod') })

  beforeEach(() => {
    errorReporter.clear()
    setTime(480)
    apiSystem.callSync('map', 'syncTravelPauseState', false)
  })

  afterEach(() => {
    for (const { event, fn } of handlers.splice(0)) eventBus.off(event as any, fn as any)
    apiSystem.callSync('map', 'syncTravelPauseState', false)
    errorReporter.clear()
  })

  it('registers a map travel-pause game-state provider', async () => {
    const saved = await makeSavedState(true)
    expect(saved.gameState['map-travel-pause']).toEqual({ paused: true, pausedAt: 480 })
    await effect('time_stop_off')
  })

  const cases: { label: string; savedActive: boolean; runtimeActive: boolean; runtimePauseAt?: number }[] = [
    { label: '未暂停存档 → 运行时已暂停', savedActive: false, runtimeActive: true, runtimePauseAt: 420 },
    { label: '暂停存档 → 运行时未暂停', savedActive: true, runtimeActive: false },
    { label: '暂停存档 → 运行时已暂停（旧 pausedAt 不同）', savedActive: true, runtimeActive: true, runtimePauseAt: 420 },
    { label: '未暂停存档 → 运行时未暂停', savedActive: false, runtimeActive: false },
  ]

  for (const c of cases) {
    it(`读档同步：${c.label}，加载的旅行时间完全不变且暂停状态匹配`, async () => {
      const saved = await makeSavedState(c.savedActive)
      const savedTravel = (saved.characters.find(ch => ch.id === GUARD) as any).travel
      expect(savedTravel).toMatchObject({ startedAt: 480, arriveAt: 485 })

      await prepareRuntime({ active: c.runtimeActive, pauseAt: c.runtimePauseAt })

      await restoreFromSave(saved)
      const restored = entitySystem.get('character', GUARD) as any
      expect(restored.current_location).toBeNull()
      expect(restored.travel.startedAt).toBe(480)
      expect(restored.travel.arriveAt).toBe(485)
      expect(getTravelPauseState()).toEqual({
        paused: c.savedActive,
        pausedAt: c.savedActive ? 480 : null,
      })
      expect(await apiSystem.call('h-time-stop', 'isActive')).toBe(c.savedActive)

      const arrivals: any[] = []
      listen('map:arrived', (p) => { if (p.actorId === GUARD) arrivals.push(p) })
      if (c.savedActive) {
        setTime(490)
        await effect('time_stop_off')
        expect(getTravelPauseState().paused).toBe(false)
        expect(restored.travel).toMatchObject({ startedAt: 490, arriveAt: 495 })
        await apiSystem.call('map', 'settleTravel', 494)
        expect(arrivals).toHaveLength(0)
        await apiSystem.call('map', 'settleTravel', 495)
        expect(arrivals).toHaveLength(1)
        expect(arrivals[0]).toMatchObject({ actorId: GUARD, to: 'tavern', occurredAt: 495 })
      } else {
        await apiSystem.call('map', 'settleTravel', 484)
        expect(arrivals).toHaveLength(0)
        await apiSystem.call('map', 'settleTravel', 485)
        expect(arrivals).toHaveLength(1)
        expect(arrivals[0]).toMatchObject({ actorId: GUARD, to: 'tavern', occurredAt: 485 })
      }
    })
  }

  const disagreements: { label: string; htsActive: boolean; mapPaused: boolean }[] = [
    { label: 'h-time-stop 暂停权威覆盖 map 未暂停段', htsActive: true, mapPaused: false },
    { label: 'h-time-stop 未暂停权威覆盖 map 暂停段', htsActive: false, mapPaused: true },
  ]

  for (const c of disagreements) {
    it(`存档段冲突时单一协调点按优先级裁决且 provider 注册顺序无关：${c.label}`, async () => {
      const run = async (reverse: boolean): Promise<any> => {
        const saved = await makeSavedState(c.htsActive)
        saved.gameState['map-travel-pause'] = c.mapPaused
          ? { paused: true, pausedAt: 420 }
          : { paused: false, pausedAt: null }
        await prepareRuntime({ active: true, pauseAt: 400 })
        const restoreProviders = reverse ? reverseProviderRegistration() : () => {}
        try {
          await restoreFromSave(saved)
          const restored = entitySystem.get('character', GUARD) as any
          const pauseState = getTravelPauseState()
          const travelBefore = { startedAt: restored.travel.startedAt, arriveAt: restored.travel.arriveAt }
          const arrivals: any[] = []
          listen('map:arrived', (p) => { if (p.actorId === GUARD) arrivals.push(p) })
          if (c.htsActive) {
            expect(pauseState).toEqual({ paused: true, pausedAt: 480 })
            expect(travelBefore).toEqual({ startedAt: 480, arriveAt: 485 })
            setTime(490)
            await effect('time_stop_off')
            expect(getTravelPauseState()).toEqual({ paused: false, pausedAt: null })
            expect(restored.travel).toMatchObject({ startedAt: 490, arriveAt: 495 })
            await apiSystem.call('map', 'settleTravel', 494)
            expect(arrivals).toHaveLength(0)
            await apiSystem.call('map', 'settleTravel', 495)
            expect(arrivals).toHaveLength(1)
            expect(arrivals[0]).toMatchObject({ actorId: GUARD, to: 'tavern', occurredAt: 495 })
            return { pauseState, travelBefore, resumed: { startedAt: 490, arriveAt: 495 }, arrivedAt: 495 }
          }
          expect(pauseState).toEqual({ paused: false, pausedAt: null })
          expect(travelBefore).toEqual({ startedAt: 480, arriveAt: 485 })
          await apiSystem.call('map', 'settleTravel', 484)
          expect(arrivals).toHaveLength(0)
          await apiSystem.call('map', 'settleTravel', 485)
          expect(arrivals).toHaveLength(1)
          expect(arrivals[0]).toMatchObject({ actorId: GUARD, to: 'tavern', occurredAt: 485 })
          return { pauseState, travelBefore, resumed: null, arrivedAt: 485 }
        } finally {
          restoreProviders()
        }
      }
      const normal = await run(false)
      const reversed = await run(true)
      expect(reversed).toEqual(normal)
    })
  }

  it('无 h-time-stop 段时回退 map-travel-pause，暂停恢复 hook 在协调之后保留到期冻结旅行', async () => {
    const saved = await makeSavedState(false)
    delete saved.gameState['h-time-stop']
    saved.gameTime = totalMinutesToGameTime(490)
    saved.gameState['map-travel-pause'] = { paused: true, pausedAt: 480 }
    await prepareRuntime({ active: false })
    const restoreProviders = reverseProviderRegistration()
    try {
      await restoreFromSave(saved)
      const restored = entitySystem.get('character', GUARD) as any
      expect(getTravelPauseState()).toEqual({ paused: true, pausedAt: 480 })
      expect(restored.current_location).toBeNull()
      expect(restored.travel).toMatchObject({ startedAt: 480, arriveAt: 485 })
      const arrivals: any[] = []
      listen('map:arrived', (p) => { if (p.actorId === GUARD) arrivals.push(p) })
      await effect('time_stop_off')
      expect(getTravelPauseState()).toEqual({ paused: false, pausedAt: null })
      expect(restored.travel).toMatchObject({ startedAt: 490, arriveAt: 495 })
      await apiSystem.call('map', 'settleTravel', 494)
      expect(arrivals).toHaveLength(0)
      await apiSystem.call('map', 'settleTravel', 495)
      expect(arrivals).toHaveLength(1)
      expect(arrivals[0]).toMatchObject({ actorId: GUARD, to: 'tavern', occurredAt: 495 })
    } finally {
      restoreProviders()
    }
  })

  it('两段存档都不存在时协调为未暂停，并按当前时刻正常结算到期旅行', async () => {
    const saved = await makeSavedState(false)
    delete saved.gameState['h-time-stop']
    delete saved.gameState['map-travel-pause']
    saved.gameTime = totalMinutesToGameTime(490)
    await prepareRuntime({ active: true, pauseAt: 400 })
    const restoreProviders = reverseProviderRegistration()
    try {
      await restoreFromSave(saved)
      expect(getTravelPauseState()).toEqual({ paused: false, pausedAt: null })
      const restored = entitySystem.get('character', GUARD) as any
      expect(restored.current_location).toBe('tavern')
      expect(restored.travel).toBeNull()
    } finally {
      restoreProviders()
    }
  })

  it('暂停中读档恢复不把 arriveAt <= now 的冻结旅行提前结算', async () => {
    const saved = await makeSavedState(true)
    saved.gameTime = totalMinutesToGameTime(490)
    await prepareRuntime({ active: true, pauseAt: 420 })

    await restoreFromSave(saved)
    const restored = entitySystem.get('character', GUARD) as any
    expect(restored.current_location).toBeNull()
    expect(restored.travel).toMatchObject({ startedAt: 480, arriveAt: 485 })
    expect(getTravelPauseState()).toEqual({ paused: true, pausedAt: 480 })
    expect(await apiSystem.call('h-time-stop', 'isActive')).toBe(true)

    const arrivals: any[] = []
    listen('map:arrived', (p) => { if (p.actorId === GUARD) arrivals.push(p) })
    await effect('time_stop_off')
    expect(restored.travel).toMatchObject({ startedAt: 490, arriveAt: 495 })
    await apiSystem.call('map', 'settleTravel', 494)
    expect(arrivals).toHaveLength(0)
    await apiSystem.call('map', 'settleTravel', 495)
    expect(arrivals).toHaveLength(1)
    expect(arrivals[0]).toMatchObject({ actorId: GUARD, to: 'tavern', occurredAt: 495 })
  })
})
