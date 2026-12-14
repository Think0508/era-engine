// h-hidden 事件事实接入集成测试（Phase 3 Task 4）
// 真实启动全部引擎插件（含 event-fact-system / h-hidden），stub Math.random 让发现成立，
// 验证 settleDiscovered 记录 discovery 事件的精确字段、参与者、可见性与软依赖守卫。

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
import { checkAndSettleDiscovery } from './scene'

const SUBJECT = 'hidden_subject'
const PARTNER = 'hidden_partner'
const WITNESS = 'hidden_witness'
const OUTSIDER = 'hidden_outsider'

const NAMES: Record<string, string> = {
  [SUBJECT]: '隐奸测试者',
  [PARTNER]: '隐奸搭档',
  [WITNESS]: '隐奸目击者',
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

describe('h-hidden 事件事实接入', () => {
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

  function prepareDiscovery(): void {
    const subject = getChar(SUBJECT)
    subject.sp_flag = { hidden_sex_mode: 2 }
    subject.h_state = { hidden_sex_discovery_dregree: 80 }
  }

  it('发现成立：记录 discovery 事件，含 partner（隐奸目标）与 witness 及精确字段', async () => {
    prepareDiscovery()
    getChar(PARTNER).sp_flag = { hidden_sex_mode: 1 }
    getChar(PARTNER).current_location = 'town_square'
    getChar(WITNESS).current_location = 'town_square'
    getChar(OUTSIDER).current_location = 'elsewhere'
    vi.spyOn(Math, 'random').mockReturnValue(0)

    const discovered = await checkAndSettleDiscovery(SUBJECT)

    expect(discovered).toBe(true)
    expect(getChar(SUBJECT).sp_flag.target_character_id).toBe(PARTNER)
    expect(listEventFacts()).toEqual([
      {
        id: 'discovery:1',
        kind: 'discovery',
        summary: '隐奸测试者 的隐奸被发现',
        participants: [
          { characterId: SUBJECT, role: 'subject' },
          { characterId: PARTNER, role: 'partner' },
          { characterId: WITNESS, role: 'witness' },
        ],
        visibility: { type: 'witnessed', witnessIds: [WITNESS] },
        intent: 'accidental',
        facets: ['discovered', 'sexual', 'hidden'],
        intensity: 50,
        taboo: 50,
        agency: {},
      },
    ])
  })

  it('已有 partner 且无其他目击者：participants 含 partner，visibility private', async () => {
    prepareDiscovery()
    const subject = getChar(SUBJECT)
    subject.sp_flag.target_character_id = PARTNER
    getChar(PARTNER).current_location = 'town_square'
    getChar(WITNESS).current_location = 'elsewhere'
    vi.spyOn(Math, 'random').mockReturnValue(0)

    const discovered = await checkAndSettleDiscovery(SUBJECT)

    expect(discovered).toBe(true)
    expect(listEventFacts()).toEqual([
      {
        id: 'discovery:1',
        kind: 'discovery',
        summary: '隐奸测试者 的隐奸被发现',
        participants: [
          { characterId: SUBJECT, role: 'subject' },
          { characterId: PARTNER, role: 'partner' },
        ],
        visibility: { type: 'private' },
        intent: 'accidental',
        facets: ['discovered', 'sexual', 'hidden'],
        intensity: 50,
        taboo: 50,
        agency: {},
      },
    ])
  })

  it('无 partner 且无目击者（目标指向自己也被排除）：仅 subject，private', async () => {
    prepareDiscovery()
    const subject = getChar(SUBJECT)
    subject.sp_flag.target_character_id = SUBJECT
    getChar(PARTNER).current_location = 'elsewhere'
    getChar(WITNESS).current_location = 'elsewhere'
    vi.spyOn(Math, 'random').mockReturnValue(0)

    const discovered = await checkAndSettleDiscovery(SUBJECT)

    expect(discovered).toBe(true)
    expect(listEventFacts()).toEqual([
      {
        id: 'discovery:1',
        kind: 'discovery',
        summary: '隐奸测试者 的隐奸被发现',
        participants: [{ characterId: SUBJECT, role: 'subject' }],
        visibility: { type: 'private' },
        intent: 'accidental',
        facets: ['discovered', 'sexual', 'hidden'],
        intensity: 50,
        taboo: 50,
        agency: {},
      },
    ])
  })

  it('发现判定未通过时不记录事件', async () => {
    prepareDiscovery()
    getChar(PARTNER).current_location = 'elsewhere'
    getChar(WITNESS).current_location = 'elsewhere'
    // degree 80 → discoverRate 60；roll = floor(0.99 * 101) = 99 → 60 < 99 未发现
    vi.spyOn(Math, 'random').mockReturnValue(0.99)

    const discovered = await checkAndSettleDiscovery(SUBJECT)

    expect(discovered).toBe(false)
    expect(listEventFacts()).toEqual([])
    expect(getChar(SUBJECT).sp_flag.hidden_sex_mode).toBe(2)
  })

  it('event-fact API 缺失时静默跳过，不抛错也不记录', async () => {
    prepareDiscovery()
    getChar(PARTNER).current_location = 'elsewhere'
    getChar(WITNESS).current_location = 'elsewhere'
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const originalHas = apiSystem.has.bind(apiSystem)
    vi.spyOn(apiSystem, 'has').mockImplementation((ns: string, method: string) =>
      ns === 'event-fact' ? false : originalHas(ns, method),
    )

    const discovered = await checkAndSettleDiscovery(SUBJECT)

    expect(discovered).toBe(true)
    expect(listEventFacts()).toEqual([])
    expect(errorReporter.getErrors()).toEqual([])
  })

  it('event-fact 记录抛错时上报 warning 且不破坏发现流程', async () => {
    prepareDiscovery()
    getChar(PARTNER).current_location = 'elsewhere'
    getChar(WITNESS).current_location = 'elsewhere'
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const originalCallSync = apiSystem.callSync.bind(apiSystem)
    vi.spyOn(apiSystem, 'callSync').mockImplementation((ns: string, method: string, ...args: any[]) => {
      if (ns === 'event-fact') throw new Error('boom')
      return originalCallSync(ns, method, ...args)
    })

    const discovered = await checkAndSettleDiscovery(SUBJECT)

    expect(discovered).toBe(true)
    expect(getChar(SUBJECT).sp_flag.hidden_sex_mode).toBe(0)
    expect(listEventFacts()).toEqual([])
    const warnings = errorReporter
      .getErrors()
      .filter(e => e.source === 'h-hidden' && e.severity === 'warning')
    expect(warnings).toHaveLength(1)
    expect(warnings[0].message).toBe('记录事件事实失败：boom')
    expect(warnings[0].suggestion).toBeTruthy()
  })
})
