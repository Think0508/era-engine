import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { apiSystem } from '../../core/api'
import { errorReporter } from '../../core/error-reporter'
import { bootTestPlugins, resetCharacterEntity, DEFAULT_NPC_BASE } from '../../utils/test-helpers'
import { clearEventFacts, listEventFacts } from '../event-fact-system/store'

const SUBJECT = 'exposure_subject'
const PARTNER = 'exposure_partner'
const WITNESS = 'exposure_witness'
const OUTSIDER = 'exposure_outsider'

const NAMES: Record<string, string> = {
  [SUBJECT]: '露出测试者',
  [PARTNER]: '露出搭档',
  [WITNESS]: '露出目击者',
  [OUTSIDER]: '别处路人',
}
const KNOWN_IDS = new Set(Object.keys(NAMES))

function getChar(id: string): any {
  return entitySystem.get('character', id) as any
}

function isolateAndReset(): void {
  for (const ch of entitySystem.getAll('character')) {
    const c = ch as any
    if (!KNOWN_IDS.has(c.id)) c.current_location = 'elsewhere'
  }
  for (const id of KNOWN_IDS) {
    const c = getChar(id)
    resetCharacterEntity(c, DEFAULT_NPC_BASE)
    c.name = NAMES[id]
    c.achievement = undefined
    c.current_location = id === OUTSIDER ? 'elsewhere' : 'town_square'
  }
}

async function setExposureLevel(charId: string, level: number): Promise<void> {
  await apiSystem.call(
    'effect-system',
    'execute',
    [{ type: 'exposure_set_level', params: { level }, target: 'self' }],
    { sourceId: charId, _targetIds: [charId] },
  )
}

async function triggerExposureDiscovered(charId: string): Promise<void> {
  await apiSystem.call(
    'effect-system',
    'execute',
    [{ type: 'exposure_discovered', params: {}, target: 'self' }],
    { sourceId: charId, _targetIds: [charId] },
  )
}

describe('h-exposure 事件事实接入（EventFact v2）', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod', { locationId: 'town_square' })
    for (const id of KNOWN_IDS) {
      if (!getChar(id)) {
        entitySystem.register('character', id, { id, name: NAMES[id], base: {}, current_location: 'town_square' })
      }
    }
  })

  beforeEach(() => {
    errorReporter.clear()
    clearEventFacts()
    isolateAndReset()
  })
  afterEach(() => vi.restoreAllMocks())

  describe('exposure_set_level 暴露事件', () => {
    it('level 3：witnessed 事件、public_exposure facet、actors/intent/perception/payload/occurredAt', async () => {
      const subject = getChar(SUBJECT)
      subject.sp_flag = { target_character_id: PARTNER }
      getChar(PARTNER).current_location = 'town_square'
      getChar(WITNESS).current_location = 'town_square'
      getChar(OUTSIDER).current_location = 'elsewhere'

      await setExposureLevel(SUBJECT, 3)

      expect(listEventFacts()).toEqual([
        {
          id: 'exposure:1',
          kind: 'exposure',
          summary: '露出测试者 进入露出模式 3',
          actors: [
            { characterId: SUBJECT, role: 'subject', intent: 'intentional' },
            { characterId: PARTNER, role: 'partner' },
            { characterId: WITNESS, role: 'witness' },
          ],
          perception: { visibility: { type: 'witnessed', witnessIds: [WITNESS] }, difficulty: 50 },
          constraints: {},
          facets: ['exposure', 'sexual', 'public_exposure'],
          intensity: 60,
          taboo: 45,
          payload: { exposure: { level: 3 } },
          relatedEventIds: [],
          occurredAt: expect.any(Number),
        },
      ])
    })

    it('level 2：有目击者仍为 private，无 public_exposure，数值 40/30', async () => {
      const subject = getChar(SUBJECT)
      subject.sp_flag = { target_character_id: PARTNER }
      getChar(PARTNER).current_location = 'town_square'
      getChar(WITNESS).current_location = 'town_square'

      await setExposureLevel(SUBJECT, 2)
      const events = listEventFacts({ kind: 'exposure' })
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({
        summary: '露出测试者 进入露出模式 2',
        actors: [
          { characterId: SUBJECT, role: 'subject', intent: 'intentional' },
          { characterId: PARTNER, role: 'partner' },
          { characterId: WITNESS, role: 'witness' },
        ],
        perception: { visibility: { type: 'private' }, difficulty: 50 },
        facets: ['exposure', 'sexual'],
        intensity: 40,
        taboo: 30,
        payload: { exposure: { level: 2 } },
      })
    })

    it('level 1 无 partner/目击者：仅 subject；level 0 不记录', async () => {
      getChar(PARTNER).current_location = 'elsewhere'
      getChar(WITNESS).current_location = 'elsewhere'
      await setExposureLevel(SUBJECT, 1)
      expect(listEventFacts()).toEqual([
        expect.objectContaining({
          id: 'exposure:1',
          summary: '露出测试者 进入露出模式 1',
          actors: [{ characterId: SUBJECT, role: 'subject', intent: 'intentional' }],
          perception: { visibility: { type: 'private' }, difficulty: 50 },
          facets: ['exposure', 'sexual'],
          intensity: 20,
          taboo: 15,
          payload: { exposure: { level: 1 } },
        }),
      ])
      clearEventFacts()
      await setExposureLevel(SUBJECT, 0)
      expect(listEventFacts()).toEqual([])
    })

    it('level 4：80/60、public_exposure、witnessed；partner 优先 h_state 且排除 self', async () => {
      const subject = getChar(SUBJECT)
      subject.h_state = { target_character_id: PARTNER }
      subject.sp_flag = { target_character_id: WITNESS }
      getChar(PARTNER).current_location = 'town_square'
      getChar(WITNESS).current_location = 'town_square'
      await setExposureLevel(SUBJECT, 4)
      expect(listEventFacts()[0]).toMatchObject({
        intensity: 80,
        taboo: 60,
        facets: ['exposure', 'sexual', 'public_exposure'],
        actors: [
          { characterId: SUBJECT, role: 'subject', intent: 'intentional' },
          { characterId: PARTNER, role: 'partner' },
          { characterId: WITNESS, role: 'witness' },
        ],
        perception: { visibility: { type: 'witnessed', witnessIds: [WITNESS] }, difficulty: 50 },
      })

      clearEventFacts()
      subject.h_state = undefined
      subject.sp_flag = { target_character_id: SUBJECT }
      getChar(PARTNER).current_location = 'elsewhere'
      getChar(WITNESS).current_location = 'elsewhere'
      await setExposureLevel(SUBJECT, 1)
      expect(listEventFacts()[0].actors).toEqual([
        { characterId: SUBJECT, role: 'subject', intent: 'intentional' },
      ])
    })

    it('多次调用递增 id', async () => {
      await setExposureLevel(SUBJECT, 1)
      await setExposureLevel(SUBJECT, 2)
      expect(listEventFacts().map(e => e.id)).toEqual(['exposure:1', 'exposure:2'])
    })
  })

  describe('exposure_discovered 被发现事件', () => {
    it('level 3：accidental / 50/50 / public_exposure / witnessed / payload', async () => {
      const subject = getChar(SUBJECT)
      subject.sp_flag = { exhibitionism_sex_mode: 3, target_character_id: PARTNER }
      getChar(PARTNER).current_location = 'town_square'
      getChar(WITNESS).current_location = 'town_square'
      getChar(OUTSIDER).current_location = 'elsewhere'
      await triggerExposureDiscovered(SUBJECT)
      expect(listEventFacts()).toEqual([
        {
          id: 'discovery:1',
          kind: 'discovery',
          summary: '露出测试者 的露出被发现',
          actors: [
            { characterId: SUBJECT, role: 'subject', intent: 'accidental' },
            { characterId: PARTNER, role: 'partner' },
            { characterId: WITNESS, role: 'witness' },
          ],
          perception: { visibility: { type: 'witnessed', witnessIds: [WITNESS] }, difficulty: 50 },
          constraints: {},
          facets: ['exposure', 'sexual', 'discovered', 'public_exposure'],
          intensity: 50,
          taboo: 50,
          payload: { discovery: { level: 3 } },
          relatedEventIds: [],
          occurredAt: expect.any(Number),
        },
      ])
    })

    it('level 2 无目击者：private 保留 partner；有目击者则 witnessed 且无 public_exposure', async () => {
      const subject = getChar(SUBJECT)
      subject.sp_flag = { exhibitionism_sex_mode: 2, target_character_id: PARTNER }
      getChar(PARTNER).current_location = 'town_square'
      getChar(WITNESS).current_location = 'elsewhere'
      await triggerExposureDiscovered(SUBJECT)
      expect(listEventFacts()[0]).toMatchObject({
        actors: [
          { characterId: SUBJECT, role: 'subject', intent: 'accidental' },
          { characterId: PARTNER, role: 'partner' },
        ],
        perception: { visibility: { type: 'private' }, difficulty: 50 },
        facets: ['exposure', 'sexual', 'discovered'],
      })

      clearEventFacts()
      subject.sp_flag = { exhibitionism_sex_mode: 2 }
      getChar(PARTNER).current_location = 'elsewhere'
      getChar(WITNESS).current_location = 'town_square'
      await triggerExposureDiscovered(SUBJECT)
      const [event] = listEventFacts()
      expect(event).toMatchObject({
        actors: [
          { characterId: SUBJECT, role: 'subject', intent: 'accidental' },
          { characterId: WITNESS, role: 'witness' },
        ],
        perception: { visibility: { type: 'witnessed', witnessIds: [WITNESS] }, difficulty: 50 },
        facets: ['exposure', 'sexual', 'discovered'],
      })
    })
  })

  describe('软依赖守卫', () => {
    it('event-fact API 缺失时静默跳过', async () => {
      const originalHas = apiSystem.has.bind(apiSystem)
      vi.spyOn(apiSystem, 'has').mockImplementation((ns: string, method: string) =>
        ns === 'event-fact' ? false : originalHas(ns, method),
      )
      await setExposureLevel(SUBJECT, 3)
      expect(getChar(SUBJECT).sp_flag.exhibitionism_sex_mode).toBe(3)
      expect(listEventFacts()).toEqual([])
      expect(errorReporter.getErrors()).toEqual([])
    })

    it('event-fact 记录抛错时上报 warning 且不破坏主流程', async () => {
      const originalCallSync = apiSystem.callSync.bind(apiSystem)
      vi.spyOn(apiSystem, 'callSync').mockImplementation((ns: string, method: string, ...args: any[]) => {
        if (ns === 'event-fact') throw new Error('boom')
        return originalCallSync(ns, method, ...args)
      })
      await expect(setExposureLevel(SUBJECT, 1)).resolves.toBeUndefined()
      expect(getChar(SUBJECT).sp_flag.exhibitionism_sex_mode).toBe(1)
      expect(listEventFacts()).toEqual([])
      const warnings = errorReporter.getErrors().filter(e => e.source === 'h-exposure' && e.severity === 'warning')
      expect(warnings).toHaveLength(1)
      expect(warnings[0].message).toBe('记录事件事实失败：boom')
      expect(warnings[0].suggestion).toBeTruthy()
    })

    it('interaction.ingest API 缺失时跳过入队', async () => {
      const originalHas = apiSystem.has.bind(apiSystem)
      vi.spyOn(apiSystem, 'has').mockImplementation((ns: string, method: string) =>
        ns === 'interaction' && method === 'ingest' ? false : originalHas(ns, method),
      )
      await setExposureLevel(SUBJECT, 1)
      expect(listEventFacts()).toHaveLength(1)
      expect(errorReporter.getErrors()).toEqual([])
    })
  })
})
