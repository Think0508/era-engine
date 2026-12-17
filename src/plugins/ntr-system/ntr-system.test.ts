import { describe, expect, it } from 'vitest'
import type { EventFact } from '../event-fact-system/types'
import type { StakeProfile } from '../stake-system/types'
import type { Agreement } from '../relationship-system/types'
import type { AwarenessLevel } from '../proposition-system/types'
import {
  evaluateAgreementCoverage,
  parseNtrAgreement,
  summarizeAgreementMode,
} from './agreement'
import {
  aggregateAwareness,
  deriveAssessment,
  deriveEventVoluntary,
  maxAwareness,
  participantIds,
  type NtrAssessmentInput,
} from './derive'
import { loadNtrDefinitions } from './load'
import type { NtrInvolvementConfig } from './types'

const CONFIG: NtrInvolvementConfig = {
  realizedFacets: ['sexual', 'intimacy', 'romantic', 'affair', 'infidelity'],
  attemptFacets: ['flirt', 'attempt'],
  roles: ['lover', 'paramour', 'fwb'],
}

function stake(patch: Partial<StakeProfile> = {}): StakeProfile {
  return {
    romantic: 0,
    sexual: 0,
    partner: 0,
    exclusiveExpectation: 0,
    investment: 0,
    confidence: 80,
    evidence: [],
    roles: [],
    ...patch,
  }
}

function agreement(overrides: Partial<Agreement> = {}): Agreement {
  return {
    id: 'ag1',
    type: 'exclusive',
    parties: ['a', 'b'],
    terms: {},
    status: 'active',
    since: 0,
    origin: 'initial',
    ...overrides,
  }
}

function event(patch: Partial<EventFact> = {}): EventFact {
  return {
    id: 'e1',
    kind: 'intimacy',
    summary: 'B 与 C 发生亲密行为',
    actors: [
      { characterId: 'b', role: 'actor', intent: 'intentional' },
      { characterId: 'c', role: 'partner', intent: 'intentional' },
    ],
    perception: { visibility: { type: 'private' }, difficulty: 50 },
    constraints: {},
    facets: ['sexual'],
    intensity: 50,
    taboo: 0,
    relatedEventIds: [],
    ...patch,
  }
}

function knower(level: AwarenessLevel): { level: AwarenessLevel } {
  return { level }
}

function baseInput(patch: Partial<NtrAssessmentInput> = {}): NtrAssessmentInput {
  return {
    subjectId: 'a',
    bondedId: 'b',
    subjectStake: stake({ romantic: 60, partner: 100, exclusiveExpectation: 100, roles: ['spouse'] }),
    bondedStake: stake({ romantic: 60, partner: 100, exclusiveExpectation: 100, roles: ['spouse'] }),
    rolesSubject: ['spouse'],
    rolesBonded: ['spouse'],
    agreements: [],
    others: [
      {
        characterId: 'c',
        known: true,
        events: [event()],
        relationshipRoles: [],
        stakeByBonded: stake(),
        response: null,
      },
    ],
    awareness: knower('unknown'),
    propositions: [],
    intentAttributions: [],
    responses: [],
    config: CONFIG,
    ...patch,
  }
}

describe('agreement terms 解析与覆盖', () => {
  it('默认 type 映射 mode；自定义 type 无 terms.mode → other 并告警', () => {
    const exclusive = parseNtrAgreement(agreement())
    expect(exclusive.mode).toBe('exclusive')
    expect(exclusive.terms.scope).toBe('both')
    expect(exclusive.terms.warnings).toEqual([])

    const custom = parseNtrAgreement(agreement({ type: 'ds_contract' }))
    expect(custom.mode).toBe('other')
    expect(custom.terms.warnings.some(line => line.includes('terms.mode'))).toBe(true)

    const typed = parseNtrAgreement(agreement({
      type: 'ds_contract',
      terms: { mode: 'permission', partners: ['c'], arranged: true, disclosure: 'optional' },
    }))
    expect(typed.mode).toBe('permission')
    expect(typed.terms.partners).toEqual(['c'])
    expect(typed.terms.arranged).toBe(true)
    expect(typed.terms.disclosure).toBe('optional')
  })

  it('exclusive 被事件违反；例外/许可名单可豁免', () => {
    const violated = evaluateAgreementCoverage([parseNtrAgreement(agreement())], {
      facets: ['sexual'],
      thirdId: 'c',
      source: 'event',
    })
    expect(violated.violated).toBe(true)
    expect(violated.permitted).toBe(false)

    const excepted = evaluateAgreementCoverage([
      parseNtrAgreement(agreement({ terms: { exceptions: ['c'] } })),
    ], { facets: ['sexual'], thirdId: 'c', source: 'event' })
    expect(excepted.violated).toBe(false)
    expect(excepted.permitted).toBe(true)
  })

  it('open/permission：名单内许可、名单外受限或未许可；无协议为 unknown', () => {
    const open = evaluateAgreementCoverage([
      parseNtrAgreement(agreement({ type: 'open', terms: { partners: ['c'] } })),
    ], { facets: ['sexual'], thirdId: 'c', source: 'event' })
    expect(open.permitted).toBe(true)
    expect(open.violated).toBe(false)

    const restricted = evaluateAgreementCoverage([
      parseNtrAgreement(agreement({ type: 'open', terms: { partners: ['c'] } })),
    ], { facets: ['sexual'], thirdId: 'd', source: 'event' })
    expect(restricted.permitted).toBe(false)
    expect(restricted.violated).toBe(true)

    const permission = evaluateAgreementCoverage([
      parseNtrAgreement(agreement({ type: 'permission', terms: { partners: ['c'], arranged: true } })),
    ], { facets: ['sexual'], thirdId: 'c', source: 'event' })
    expect(permission.permitted).toBe(true)
    expect(permission.arranged).toBe(true)

    const denied = evaluateAgreementCoverage([
      parseNtrAgreement(agreement({ type: 'permission', terms: { partners: ['c'] } })),
    ], { facets: ['sexual'], thirdId: 'd', source: 'event' })
    expect(denied.permitted).toBe(false)
    expect(denied.violated).toBe(false)

    const none = evaluateAgreementCoverage([], { facets: ['sexual'], thirdId: 'c', source: 'event' })
    expect(none.permitted).toBe('unknown')
    expect(none.violated).toBe(false)
    expect(none.applicable).toBe(false)
  })

  it('scope/acts 限制覆盖范围；关系来源视为覆盖', () => {
    const romanticOnly = evaluateAgreementCoverage([
      parseNtrAgreement(agreement({ terms: { scope: 'romantic' } })),
    ], { facets: ['sexual'], thirdId: 'c', source: 'event' })
    expect(romanticOnly.violated).toBe(false)
    expect(romanticOnly.permitted).toBe(false)

    const relationship = evaluateAgreementCoverage([parseNtrAgreement(agreement())], {
      facets: [],
      thirdId: 'c',
      source: 'relationship',
    })
    expect(relationship.violated).toBe(true)
  })

  it('summarizeAgreementMode 汇总 active 协议模式', () => {
    expect(summarizeAgreementMode([])).toBe('none')
    expect(summarizeAgreementMode([parseNtrAgreement(agreement())])).toBe('exclusive')
    expect(summarizeAgreementMode([
      parseNtrAgreement(agreement()),
      parseNtrAgreement(agreement({ id: 'ag2', type: 'open' })),
    ])).toBe('mixed')
  })
})

describe('卷入事件自愿性与知情聚合', () => {
  it('missing intent → unknown；coerced/induced/无意识 → false', () => {
    expect(deriveEventVoluntary(event())).toBe(true)
    expect(deriveEventVoluntary(event({
      actors: [
        { characterId: 'b', role: 'actor' },
        { characterId: 'c', role: 'partner', intent: 'intentional' },
      ],
    }))).toBe('unknown')
    expect(deriveEventVoluntary(event({
      actors: [
        { characterId: 'b', role: 'actor', intent: 'coerced' },
        { characterId: 'c', role: 'partner', intent: 'intentional' },
      ],
    }))).toBe(false)
    expect(deriveEventVoluntary(event({
      constraints: { b: { coerced: true } },
    }))).toBe(false)
    expect(deriveEventVoluntary(event({
      actors: [
        { characterId: 'b', role: 'actor', intent: 'induced' },
        { characterId: 'c', role: 'partner', intent: 'intentional' },
      ],
    }))).toBe(false)
  })

  it('witness/present 旁观者不参与自愿性判定，也不计入卷入参与者', () => {
    const withBystanders = event({
      actors: [
        { characterId: 'b', role: 'actor', intent: 'intentional' },
        { characterId: 'c', role: 'partner', intent: 'intentional' },
        { characterId: 'd', role: 'witness' },
        { characterId: 'e', role: 'present' },
      ],
    })
    expect([...participantIds(withBystanders)].sort()).toEqual(['b', 'c'])
    expect(deriveEventVoluntary(withBystanders)).toBe(true)
  })

  it('取最高知情等级与对应依据', () => {
    const aggregated = aggregateAwareness([
      { knowledge: { level: 'suspect', basis: 'inference' } },
      { knowledge: { level: 'certain', basis: 'witness', source: 'e1' } },
      { knowledge: null },
    ])
    expect(aggregated).toEqual({ level: 'certain', basis: 'witness', source: 'e1' })
    expect(maxAwareness([{ level: 'believe' }]).level).toBe('believe')
    expect(aggregateAwareness([])).toEqual({ level: 'unknown' })
  })
})

describe('deriveAssessment 正交判断', () => {
  it('排他协议 + 既成卷入 + 不知情：违约/自愿出轨/隐奸；知情后确认', () => {
    const agreements = [parseNtrAgreement(agreement())]
    const unknown = deriveAssessment(baseInput({ agreements }))
    expect(unknown.judgments.ntrFamily).toBe(true)
    expect(unknown.judgments.exclusiveViolation).toBe(true)
    expect(unknown.judgments.voluntaryInfidelity).toBe(true)
    expect(unknown.judgments.permitted).toBe(false)
    expect(unknown.judgments.bss).toBe(false)
    expect(unknown.judgments.undisclosed).toBe(true)
    expect(unknown.judgments.confirmed).toBe(false)
    expect(unknown.agreementMode).toBe('exclusive')
    expect(unknown.others[0].involvement.realized).toBe(true)

    const certain = deriveAssessment(baseInput({ agreements, awareness: knower('certain') }))
    expect(certain.judgments.undisclosed).toBe(false)
    expect(certain.judgments.confirmed).toBe(true)

    const half = deriveAssessment(baseInput({ agreements, awareness: knower('suspect') }))
    expect(half.judgments.halfDiscovered).toBe(true)
    expect(half.judgments.undisclosed).toBe(true)
  })

  it('胁迫/诱导：客观排他违反仍成立，但不判自愿出轨', () => {
    const agreements = [parseNtrAgreement(agreement())]
    const coerced = deriveAssessment(baseInput({
      agreements,
      others: [{
        characterId: 'c',
        known: true,
        events: [event({
          actors: [
            { characterId: 'b', role: 'actor', intent: 'coerced' },
            { characterId: 'c', role: 'partner', intent: 'intentional' },
          ],
        })],
        relationshipRoles: [],
        stakeByBonded: stake(),
        response: null,
      }],
    }))
    expect(coerced.judgments.exclusiveViolation).toBe(true)
    expect(coerced.judgments.voluntaryInfidelity).toBe(false)
  })

  it('无共同约定/单向 stake + 既成卷入 → BSS，非违约；情敌并行', () => {
    const view = deriveAssessment(baseInput({
      subjectStake: stake({ romantic: 70, sexual: 50 }),
      bondedStake: stake(),
      rolesSubject: [],
      rolesBonded: [],
      others: [{
        characterId: 'c',
        known: true,
        events: [event()],
        relationshipRoles: [],
        stakeByBonded: stake({ romantic: 65, sexual: 55 }),
        response: null,
      }],
      awareness: knower('certain'),
    }))
    expect(view.recognizedBond).toBe(false)
    expect(view.judgments.bss).toBe(true)
    expect(view.judgments.exclusiveViolation).toBe(false)
    expect(view.judgments.voluntaryInfidelity).toBe(false)
    expect(view.judgments.rival).toBe(true)
  })

  it('关系角色来源的持续卷入；试探事件为 attemptOnly', () => {
    const ongoing = deriveAssessment(baseInput({
      others: [{
        characterId: 'c',
        known: true,
        events: [],
        relationshipRoles: ['paramour'],
        stakeByBonded: stake({ romantic: 60, sexual: 60, roles: ['paramour'] }),
        response: null,
      }],
    }))
    expect(ongoing.others[0].involvement.realized).toBe(true)
    expect(ongoing.others[0].involvement.continuity).toBe('ongoing')
    expect(ongoing.others[0].involvement.relationshipRoles).toEqual(['paramour'])

    const attempt = deriveAssessment(baseInput({
      others: [{
        characterId: 'c',
        known: true,
        events: [event({ facets: ['flirt'] })],
        relationshipRoles: [],
        stakeByBonded: stake(),
        response: null,
      }],
    }))
    expect(attempt.judgments.attemptOnly).toBe(true)
    expect(attempt.involvement.realized).toBe(false)
    expect(attempt.involvement.attempted).toBe(true)
  })

  it('多第三方聚合与 multipleThirds', () => {
    const multi = deriveAssessment(baseInput({
      others: [
        {
          characterId: 'c',
          known: true,
          events: [event()],
          relationshipRoles: [],
          stakeByBonded: stake(),
          response: null,
        },
        {
          characterId: 'd',
          known: true,
          events: [event({
            id: 'e2',
            actors: [
              { characterId: 'b', role: 'actor', intent: 'intentional' },
              { characterId: 'd', role: 'partner', intent: 'intentional' },
            ],
          })],
          relationshipRoles: [],
          stakeByBonded: stake(),
          response: null,
        },
      ],
    }))
    expect(multi.others).toHaveLength(2)
    expect(multi.judgments.multipleThirds).toBe(true)
    expect(multi.involvement.events).toHaveLength(2)
  })
})

describe('ntr.toml 定义加载', () => {
  const defaultToml = `
schema_version = 1
[involvement]
realized_facets = ["sexual", "intimacy"]
attempt_facets = ["flirt"]
roles = ["lover"]
`
  it('加载默认层与 mod 覆盖（数组整体替换）', () => {
    const defs = loadNtrDefinitions({
      '/src/plugins/ntr-system/data/default/ntr.toml': defaultToml,
      '/mods/x/definitions/ntr.toml': `
schema_version = 1
[involvement]
roles = ["lover", "paramour"]
`,
    }, 'x')
    expect(defs.involvement.realizedFacets).toEqual(['sexual', 'intimacy'])
    expect(defs.involvement.attemptFacets).toEqual(['flirt'])
    expect(defs.involvement.roles).toEqual(['lover', 'paramour'])
  })

  it('未知顶层字段/schema_version 非 1 报错', () => {
    expect(() => loadNtrDefinitions({
      '/src/plugins/ntr-system/data/default/ntr.toml': defaultToml.replace('schema_version = 1', 'schema_version = 1\nextra = true'),
    }, 'x')).toThrow("未知顶层字段 'extra'")
    expect(() => loadNtrDefinitions({
      '/src/plugins/ntr-system/data/default/ntr.toml': defaultToml.replace('schema_version = 1', 'schema_version = 2'),
    }, 'x')).toThrow('schema_version 必须为 1')
  })
})
