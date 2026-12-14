// h-exposure 事件事实接入集成测试（Phase 3 Task 4）
// 真实启动全部引擎插件（含 event-fact-system / effect-system / h-exposure），
// 验证 exposure_set_level / exposure_discovered 记录事件事实的精确字段、参与者、可见性与软依赖守卫。

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { apiSystem } from '../../core/api'
import { errorReporter } from '../../core/error-reporter'
import {
  bootTestPlugins,
  resetCharacterEntity,
  DEFAULT_NPC_BASE,
} from '../../utils/test-helpers'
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

describe('h-exposure 事件事实接入', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod', { locationId: 'town_square' })
    for (const id of KNOWN_IDS) {
      if (!getChar(id)) {
        entitySystem.register('character', id, {
          id,
          name: NAMES[id],
          base: {},
          current_location: 'town_square',
        })
      }
    }
  })

  beforeEach(() => {
    errorReporter.clear()
    clearEventFacts()
    isolateAndReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('exposure_set_level 暴露事件', () => {
    it('level 3：记录 witnessed 事件、public_exposure facet、subject/partner/witness 与精确数值', async () => {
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
          participants: [
            { characterId: SUBJECT, role: 'subject' },
            { characterId: PARTNER, role: 'partner' },
            { characterId: WITNESS, role: 'witness' },
          ],
          visibility: { type: 'witnessed', witnessIds: [WITNESS] },
          intent: 'intentional',
          facets: ['exposure', 'sexual', 'public_exposure'],
          intensity: 60,
          taboo: 45,
          agency: {},
        },
      ])
    })

    it('level 2：有目击者仍为 private，facets 不含 public_exposure，数值 40/30', async () => {
      const subject = getChar(SUBJECT)
      subject.sp_flag = { target_character_id: PARTNER }
      getChar(PARTNER).current_location = 'town_square'
      getChar(WITNESS).current_location = 'town_square'

      await setExposureLevel(SUBJECT, 2)

      const events = listEventFacts({ kind: 'exposure' })
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({
        id: 'exposure:1',
        kind: 'exposure',
        summary: '露出测试者 进入露出模式 2',
        participants: [
          { characterId: SUBJECT, role: 'subject' },
          { characterId: PARTNER, role: 'partner' },
          { characterId: WITNESS, role: 'witness' },
        ],
        visibility: { type: 'private' },
        intent: 'intentional',
        facets: ['exposure', 'sexual'],
        intensity: 40,
        taboo: 30,
      })
    })

    it('level 1：无 partner/目击者时仅 subject，private，数值 20/15', async () => {
      getChar(PARTNER).current_location = 'elsewhere'
      getChar(WITNESS).current_location = 'elsewhere'

      await setExposureLevel(SUBJECT, 1)

      expect(listEventFacts()).toEqual([
        {
          id: 'exposure:1',
          kind: 'exposure',
          summary: '露出测试者 进入露出模式 1',
          participants: [{ characterId: SUBJECT, role: 'subject' }],
          visibility: { type: 'private' },
          intent: 'intentional',
          facets: ['exposure', 'sexual'],
          intensity: 20,
          taboo: 15,
          agency: {},
        },
      ])
    })

    it('level 4：数值达到 80/60，含 public_exposure 且 witnessed', async () => {
      getChar(PARTNER).current_location = 'elsewhere'
      getChar(WITNESS).current_location = 'town_square'

      await setExposureLevel(SUBJECT, 4)

      const [event] = listEventFacts()
      expect(event).toMatchObject({
        summary: '露出测试者 进入露出模式 4',
        participants: [
          { characterId: SUBJECT, role: 'subject' },
          { characterId: WITNESS, role: 'witness' },
        ],
        visibility: { type: 'witnessed', witnessIds: [WITNESS] },
        facets: ['exposure', 'sexual', 'public_exposure'],
        intensity: 80,
        taboo: 60,
      })
    })

    it('level 0：不记录事件', async () => {
      await setExposureLevel(SUBJECT, 0)
      expect(listEventFacts()).toEqual([])
    })

    it('partner 优先取 h_state.target_character_id，其次 sp_flag.target_character_id，且排除 self', async () => {
      const subject = getChar(SUBJECT)
      subject.h_state = { target_character_id: PARTNER }
      subject.sp_flag = { target_character_id: WITNESS }
      getChar(PARTNER).current_location = 'town_square'
      getChar(WITNESS).current_location = 'town_square'

      await setExposureLevel(SUBJECT, 3)
      expect(listEventFacts()[0].participants).toEqual([
        { characterId: SUBJECT, role: 'subject' },
        { characterId: PARTNER, role: 'partner' },
        { characterId: WITNESS, role: 'witness' },
      ])

      // 目标指向自己 → 不产生 partner（回退前已由 ?? 解析的 self 被排除）
      clearEventFacts()
      subject.h_state = undefined
      subject.sp_flag = { target_character_id: SUBJECT }
      getChar(PARTNER).current_location = 'elsewhere'
      getChar(WITNESS).current_location = 'elsewhere'
      await setExposureLevel(SUBJECT, 1)
      expect(listEventFacts()[0].participants).toEqual([
        { characterId: SUBJECT, role: 'subject' },
      ])
    })

    it('多次调用生成递增 id（exposure:1 / exposure:2）', async () => {
      await setExposureLevel(SUBJECT, 1)
      await setExposureLevel(SUBJECT, 2)
      expect(listEventFacts().map(e => e.id)).toEqual(['exposure:1', 'exposure:2'])
    })
  })

  describe('exposure_discovered 被发现事件', () => {
    it('level 3：记录 discovery 事件（accidental/50/50、public_exposure、witnessed）', async () => {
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
          participants: [
            { characterId: SUBJECT, role: 'subject' },
            { characterId: PARTNER, role: 'partner' },
            { characterId: WITNESS, role: 'witness' },
          ],
          visibility: { type: 'witnessed', witnessIds: [WITNESS] },
          intent: 'accidental',
          facets: ['exposure', 'sexual', 'discovered', 'public_exposure'],
          intensity: 50,
          taboo: 50,
          agency: {},
        },
      ])
    })

    it('level 2 且无目击者：无 public_exposure、visibility private、保留 partner 参与者', async () => {
      const subject = getChar(SUBJECT)
      subject.sp_flag = { exhibitionism_sex_mode: 2, target_character_id: PARTNER }
      getChar(PARTNER).current_location = 'town_square'
      getChar(WITNESS).current_location = 'elsewhere'

      await triggerExposureDiscovered(SUBJECT)

      expect(listEventFacts()).toEqual([
        {
          id: 'discovery:1',
          kind: 'discovery',
          summary: '露出测试者 的露出被发现',
          participants: [
            { characterId: SUBJECT, role: 'subject' },
            { characterId: PARTNER, role: 'partner' },
          ],
          visibility: { type: 'private' },
          intent: 'accidental',
          facets: ['exposure', 'sexual', 'discovered'],
          intensity: 50,
          taboo: 50,
          agency: {},
        },
      ])
    })

    it('level 2 且有目击者：visibility witnessed（与 level 无关），facets 无 public_exposure', async () => {
      const subject = getChar(SUBJECT)
      subject.sp_flag = { exhibitionism_sex_mode: 2 }
      getChar(PARTNER).current_location = 'elsewhere'
      getChar(WITNESS).current_location = 'town_square'

      await triggerExposureDiscovered(SUBJECT)

      const [event] = listEventFacts()
      expect(event).toMatchObject({
        participants: [
          { characterId: SUBJECT, role: 'subject' },
          { characterId: WITNESS, role: 'witness' },
        ],
        visibility: { type: 'witnessed', witnessIds: [WITNESS] },
        facets: ['exposure', 'sexual', 'discovered'],
      })
    })
  })

  describe('软依赖守卫', () => {
    it('event-fact API 缺失时静默跳过，不抛错也不记录', async () => {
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

      const warnings = errorReporter
        .getErrors()
        .filter(e => e.source === 'h-exposure' && e.severity === 'warning')
      expect(warnings).toHaveLength(1)
      expect(warnings[0].message).toBe('记录事件事实失败：boom')
      expect(warnings[0].suggestion).toBeTruthy()
    })
  })
})
