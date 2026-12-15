import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { getDefinition, putDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { gameContext } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { bootTestPlugins } from '../../utils/test-helpers'
import { clearEventFacts } from '../event-fact-system/store'
import { clearPending } from '../interaction-system/state'
import type { InteractionDefinitions } from '../interaction-system/types'
import { clearPropositions } from '../proposition-system/store'
import type { IntimacyDecisionResult, IntimacyEvaluationResult } from './types'

const PLAYER = 'player'
const GIRL = 'test_girl'
const OTHER = 'innkeeper'
const EVENT_ID = 'affair_intimacy_test'

let savedDefinitions: InteractionDefinitions

function setLocation(charId: string, locationId: string): void {
  const char = entitySystem.get('character', charId) as any
  if (!char) throw new Error(`missing character ${charId}`)
  char.current_location = locationId
}

function setup() {
  clearEventFacts()
  clearPropositions()
  clearPending()
  narrativeLog.clear()
  errorReporter.clear()
  apiSystem.callSync('relationship', 'resetToInitial')
  gameContext.setTime({ year: 1, month: 1, day: 1, hour: 8, minute: 0 })
  gameContext.setLocation(entitySystem.get('location', 'town_square') as never)
  for (const id of [PLAYER, GIRL, OTHER]) setLocation(id, 'town_square')

  apiSystem.callSync('relationship', 'setValue', PLAYER, GIRL, 'affection', 70)
  apiSystem.callSync('relationship', 'setValue', PLAYER, GIRL, 'desire', 60)
  apiSystem.callSync('relationship', 'addRole', PLAYER, GIRL, 'spouse')
  apiSystem.callSync('relationship', 'setValue', GIRL, PLAYER, 'affection', 70)
  apiSystem.callSync('relationship', 'setValue', GIRL, PLAYER, 'desire', 60)
  apiSystem.callSync('relationship', 'addRole', GIRL, PLAYER, 'spouse')
  apiSystem.callSync('relationship', 'setValue', GIRL, OTHER, 'desire', 60)
  apiSystem.callSync('relationship', 'addRole', GIRL, OTHER, 'paramour')

  apiSystem.callSync('event-fact', 'record', {
    id: EVENT_ID,
    kind: 'intimacy',
    summary: 'B 与 C 发生亲密行为',
    actors: [
      { characterId: GIRL, role: 'actor', intent: 'intentional' },
      { characterId: OTHER, role: 'partner', intent: 'intentional' },
    ],
    perception: { visibility: { type: 'private' }, difficulty: 50 },
    facets: ['infidelity', 'sexual'],
  })
  apiSystem.callSync('observation', 'learnEvent', {
    eventId: EVENT_ID,
    knowerId: PLAYER,
    basis: 'told',
    level: 'certain',
  })

  putDefinition('interaction', {
    schemaVersion: 3,
    rulePacks: {
      demo: {
        situations: ['event'],
        actions: {
          frame_confront: {
            executor: 'wait_for_target',
            base: 0,
            threshold: 0,
            targeting: { mode: 'single' },
            context: { 'intimacy.stake.bonded.other.sexual': 1 },
          },
        },
      },
    },
  })
}

function frame() {
  return apiSystem.callSync('intimacy', 'compose', {
    roles: { stakeholder: [PLAYER], bonded: [GIRL], other: [OTHER] },
    occurrences: [{ kind: 'event', eventId: EVENT_ID }],
    focusEventId: EVENT_ID,
    roleAwareness: {
      bonded: { public: true },
      other: { public: true },
    },
  })
}

describe('intimacy-situation 真实 boot 集成', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
    savedDefinitions = getDefinition<InteractionDefinitions>('interaction')!
  })
  afterAll(() => {
    clearEventFacts()
    clearPropositions()
    clearPending()
  })
  beforeEach(() => {
    setup()
  })
  afterEach(() => {
    putDefinition('interaction', savedDefinitions)
  })

  it('角色相对上下文进入真实评价/决策，并按角色位执行真实 interaction', async () => {
    const situation = frame()

    const evaluation = apiSystem.callSync('intimacy', 'evaluate', {
      frame: situation,
      characterId: PLAYER,
    }) as IntimacyEvaluationResult
    expect(evaluation.known).toBe(true)
    expect(evaluation.counterpartIds).toEqual([GIRL, OTHER])
    expect(evaluation.evaluation?.profiles.map(p => p.counterpartId)).toEqual([GIRL, OTHER])
    expect(evaluation.contextValues['intimacy.stake.bonded.other.sexual']).toBeGreaterThan(0)
    expect(evaluation.contextValues['intimacy.relation.stakeholder.bonded.affection']).toBe(70)

    const decision = apiSystem.callSync('intimacy', 'decide', {
      frame: situation,
      characterId: PLAYER,
      detail: 'full',
    }) as IntimacyDecisionResult
    expect(decision.known).toBe(true)
    const option = decision.decision?.options.find(item => item.actionId === 'frame_confront')
    expect(option?.available).toBe(true)
    expect(option?.score).toBe(evaluation.contextValues['intimacy.stake.bonded.other.sexual'])
    expect(option?.targetIds).toEqual([GIRL])

    const result = await apiSystem.call('intimacy', 'execute', {
      frame: situation,
      characterId: PLAYER,
      actionId: 'frame_confront',
      targetRoles: ['other'],
    }) as { status: string; targetIds: string[] }
    expect(result.status).toBe('done')
    expect(result.targetIds).toEqual([OTHER])
  })
})
