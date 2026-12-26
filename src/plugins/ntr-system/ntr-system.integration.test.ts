import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { setEntityAttr } from '../../core/entity-utils'
import { errorReporter } from '../../core/error-reporter'
import { gameContext } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { hasContextField } from '../../core/context-registry'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { bootTestPlugins } from '../../utils/test-helpers'
import { clearEventFacts } from '../event-fact-system/store'
import { clearPending } from '../interaction-system/state'
import type { InteractionDecision } from '../interaction-system/types'
import type { IntimacyDecisionResult, IntimacyEvaluationResult } from '../intimacy-situation/types'
import { clearPropositions } from '../proposition-system/store'
import { clearResponseStates, getResponseState } from '../response-system/state'
import { clearEvidence } from '../evidence-system/store'
import type { NtrBondReport, NtrReactionResult, NtrSituationReport } from './types'

const A = 'player'
const B = 'test_girl'
const C = 'innkeeper'
const D = 'guard'
const EVENT = 'ntr_event_b_c'

const BASE_ATTRS = [
  '家境', '智力', '魅力', '审美', '好奇心', '玩乐心', '倒错度', '自毁倾向', '自信心', '自尊心',
  '变通程度', '自制力', '勇气', '正义心', '好动程度', '观察力', '坚定度', '道德感',
  '贞操观', '羞耻心',
]

function setAttr(charId: string, attr: string, value: number): void {
  const entity = entitySystem.get('character', charId)
  if (!entity) throw new Error(`missing character ${charId}`)
  setEntityAttr(entity, attr, value)
}

function resetCharacters(): void {
  for (const id of [A, B, C, D]) {
    for (const attr of BASE_ATTRS) setAttr(id, attr, 50)
    const entity = entitySystem.get('character', id) as {
      current_location?: string
      h_state?: unknown
      sp_flag?: Record<string, unknown>
    } | undefined
    if (!entity) continue
    entity.current_location = 'town_square'
    delete entity.h_state
    if (entity.sp_flag) {
      entity.sp_flag.hidden_sex_mode = 0
      entity.sp_flag.unconscious_h = 0
    }
  }
}

function recordEvent(id: string, patch: Partial<Record<string, unknown>> = {}): void {
  apiSystem.callSync('event-fact', 'record', {
    id,
    kind: 'intimacy',
    summary: 'B 与 C 发生亲密行为',
    actors: [
      { characterId: B, role: 'actor', intent: 'intentional' },
      { characterId: C, role: 'partner', intent: 'intentional' },
    ],
    perception: { visibility: { type: 'private' }, difficulty: 50 },
    facets: ['sexual', 'infidelity'],
    ...patch,
  })
}

function learn(eventId: string, knowerId: string, level: string, basis = 'told', extra: Record<string, unknown> = {}): void {
  apiSystem.callSync('observation', 'learnEvent', {
    eventId,
    knowerId,
    basis,
    level,
    ...extra,
  })
}

function spouseCouple(options: { agreementType?: string; terms?: Record<string, unknown>; withoutRoles?: boolean } = {}): void {
  const set = (from: string, to: string, affection: number, desire: number, roles: string[]) => {
    apiSystem.callSync('relationship', 'setValue', from, to, 'affection', affection)
    apiSystem.callSync('relationship', 'setValue', from, to, 'desire', desire)
    if (options.withoutRoles !== true) {
      for (const role of roles) apiSystem.callSync('relationship', 'addRole', from, to, role)
    }
  }
  set(A, B, 85, 60, ['spouse'])
  set(B, A, 85, 60, ['spouse'])
  if (options.agreementType !== undefined || options.terms !== undefined) {
    apiSystem.callSync('relationship', 'createAgreement', {
      type: options.agreementType ?? 'exclusive',
      parties: [A, B],
      terms: options.terms ?? {},
    })
  } else {
    apiSystem.callSync('relationship', 'createAgreement', {
      type: 'exclusive',
      parties: [A, B],
      terms: {},
    })
  }
}

function makeFrame(options: {
  roles?: Record<string, string[]>
  eventIds?: string[]
  propositionIds?: string[]
  roleAwareness?: Record<string, unknown>
  intentAttributions?: Array<Record<string, unknown>>
  focusEventId?: string
} = {}): Record<string, unknown> {
  const occurrences: Array<Record<string, unknown>> = []
  for (const eventId of options.eventIds ?? [EVENT]) occurrences.push({ kind: 'event', eventId })
  for (const propositionId of options.propositionIds ?? []) occurrences.push({ kind: 'proposition', propositionId })
  return apiSystem.callSync('intimacy', 'compose', {
    roles: options.roles ?? { stakeholder: [A], bonded: [B], third: [C] },
    occurrences,
    focusEventId: options.focusEventId ?? (options.eventIds?.[0] ?? EVENT),
    roleAwareness: options.roleAwareness ?? {
      stakeholder: { public: true },
      bonded: { public: true },
      third: { public: true },
    },
    ...(options.intentAttributions ? { intentAttributions: options.intentAttributions } : {}),
  }) as Record<string, unknown>
}

function inspect(input: Record<string, unknown>): NtrSituationReport {
  return apiSystem.callSync('ntr', 'inspectSituation', input) as NtrSituationReport
}

function decide(characterId: string, counterpartIds: string[]): InteractionDecision {
  return apiSystem.callSync('interaction', 'decide', {
    situation: { type: 'event', eventId: EVENT },
    characterId,
    counterpartIds,
  }, { detail: 'full' }) as InteractionDecision
}

describe('ntr-system 领域模型与反应闭环（真实 boot）', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
    const bootErrors = errorReporter.getErrors().filter(item => item.severity === 'error')
    expect(bootErrors.map(item => `${item.source}: ${item.message}`)).toEqual([])
  })

  afterAll(() => {
    clearEventFacts()
    clearPropositions()
    clearPending()
    clearResponseStates()
    clearEvidence()
  })

  beforeEach(() => {
    clearEventFacts()
    clearPropositions()
    clearPending()
    clearResponseStates()
    clearEvidence()
    narrativeLog.clear()
    errorReporter.clear()
    apiSystem.callSync('relationship', 'resetToInitial')
    gameContext.setTime({ year: 1, month: 1, day: 1, hour: 8, minute: 0 })
    gameContext.setLocation(entitySystem.get('location', 'town_square') as never)
    resetCharacters()
  })

  afterEach(() => {
    narrativeLog.clear()
  })

  it('排他伴侣 + 第三方事件：视角不泄露客观结构，知情后报告/响应/行动闭环成立', async () => {
    spouseCouple()
    recordEvent(EVENT)
    const frame = makeFrame()

    // A 不知情：perspective 模式不出现事件/卷入；objective 模式才显露客观结构。
    const unknown = inspect({ frame, characterId: A })
    expect(unknown.mode).toBe('perspective')
    expect(unknown.involvement.realized).toBe(false)
    expect(unknown.judgments.ntrFamily).toBe(false)
    expect(unknown.judgments.exclusiveViolation).toBe(false)

    const objective = inspect({ frame, characterId: A, objective: true })
    expect(objective.involvement.realized).toBe(true)
    expect(objective.judgments.ntrFamily).toBe(true)
    expect(objective.judgments.exclusiveViolation).toBe(true)
    expect(objective.judgments.voluntaryInfidelity).toBe(true)
    expect(objective.judgments.undisclosed).toBe(true)
    expect(objective.judgments.confirmed).toBe(false)
    expect(objective.agreementMode).toBe('exclusive')
    expect(objective.others[0].characterId).toBe(C)

    // A 得知后：perspective 报告成立；react 为每个 counterpart 推导并持久化响应状态。
    learn(EVENT, A, 'certain', 'told')
    const known = inspect({ frame, characterId: A })
    expect(known.involvement.realized).toBe(true)
    expect(known.judgments.exclusiveViolation).toBe(true)
    expect(known.judgments.confirmed).toBe(true)
    expect(known.judgments.undisclosed).toBe(false)
    expect(known.others.map(item => item.characterId)).toEqual([C])

    const reaction = apiSystem.callSync('ntr', 'react', {
      frame,
      characterId: A,
      bondedId: B,
    }) as NtrReactionResult
    expect(reaction.evaluation.known).toBe(true)
    expect(reaction.evaluation.counterpartIds).toEqual([B, C])
    expect(reaction.persisted).toBe(true)
    expect(reaction.responses.map(item => item.targetId).sort()).toEqual([B, C].sort())
    expect(getResponseState(A, B)).not.toBeNull()
    expect(getResponseState(A, C)).not.toBeNull()
    expect(reaction.report.judgments.ntrFamily).toBe(true)

    // 再次反应不会把已识别的自我认知/外显表现重置为默认值。
    const existing = getResponseState(A, B)
    if (!existing) throw new Error('missing response state')
    apiSystem.callSync('response', 'setState', {
      ...existing,
      selfAwareness: 'recognized',
      externalDisplay: 'hint',
    })
    apiSystem.callSync('ntr', 'react', { frame, characterId: A, bondedId: B })
    expect(getResponseState(A, B)?.selfAwareness).toBe('recognized')
    expect(getResponseState(A, B)?.externalDisplay).toBe('hint')

    // 同一个事件：高坚定/自尊/道德 → 对质；低坚定/高羞耻 → 隐藏否认。
    setAttr(A, '坚定度', 95)
    setAttr(A, '自尊心', 95)
    setAttr(A, '道德感', 80)
    setAttr(A, '贞操观', 85)
    setAttr(A, '羞耻心', 25)
    const strong = decide(A, [B, C])
    const strongScore = (id: string) => strong.options.find(item => item.actionId === id)?.score ?? -1
    expect(strongScore('ntr_confront')).toBeGreaterThan(strongScore('ntr_hide_deny'))

    setAttr(A, '坚定度', 10)
    setAttr(A, '自尊心', 35)
    setAttr(A, '道德感', 30)
    setAttr(A, '羞耻心', 95)
    const weak = decide(A, [B, C])
    const weakScore = (id: string) => weak.options.find(item => item.actionId === id)?.score ?? -1
    expect(weakScore('ntr_hide_deny')).toBeGreaterThan(weakScore('ntr_confront'))

    // ntr provider 只暴露结构事实，不暴露 bss/绿帽等标签字段。
    expect(hasContextField('ntr', 'role.stakeholder')).toBe(true)
    expect(hasContextField('ntr', 'bss')).toBe(false)
    expect(errorReporter.getErrors().filter(item => item.severity === 'error')).toEqual([])
  })

  it('BSS 与情敌：无共同约定、单向 stake，不判违约', () => {
    apiSystem.callSync('relationship', 'setValue', A, B, 'affection', 85)
    apiSystem.callSync('relationship', 'setValue', A, B, 'desire', 60)
    apiSystem.callSync('relationship', 'setValue', C, B, 'affection', 75)
    apiSystem.callSync('relationship', 'setValue', C, B, 'desire', 70)
    recordEvent(EVENT)
    learn(EVENT, A, 'certain', 'witness')
    const frame = makeFrame()
    const report = inspect({ frame, characterId: A })
    expect(report.agreementMode).toBe('none')
    expect(report.recognizedBond).toBe(false)
    expect(report.judgments.bss).toBe(true)
    expect(report.judgments.rival).toBe(true)
    expect(report.judgments.exclusiveViolation).toBe(false)
    expect(report.judgments.voluntaryInfidelity).toBe(false)
    expect(report.judgments.permitted).toBe('unknown')
  })

  it('开放/许可/NTRS 安排不判违约；胁迫下客观违反与自愿出轨分离', () => {
    spouseCouple({
      agreementType: 'permission',
      terms: { mode: 'permission', partners: [C], arranged: true, disclosure: 'optional' },
    })
    recordEvent(EVENT)
    learn(EVENT, A, 'certain', 'told')
    const arranged = inspect({ frame: makeFrame(), characterId: A })
    expect(arranged.judgments.permitted).toBe(true)
    expect(arranged.judgments.exclusiveViolation).toBe(false)
    expect(arranged.judgments.arranged).toBe(true)
    expect(arranged.judgments.voluntaryInfidelity).toBe(false)
    expect(arranged.judgments.bss).toBe(false)

    // 重置为排他协议 + 胁迫事件
    clearEventFacts()
    apiSystem.callSync('relationship', 'resetToInitial')
    resetCharacters()
    spouseCouple()
    recordEvent(EVENT, {
      actors: [
        { characterId: B, role: 'actor', intent: 'coerced' },
        { characterId: C, role: 'partner', intent: 'intentional' },
      ],
    })
    learn(EVENT, A, 'certain', 'told')
    const coerced = inspect({ frame: makeFrame(), characterId: A })
    expect(coerced.judgments.exclusiveViolation).toBe(true)
    expect(coerced.judgments.voluntaryInfidelity).toBe(false)
  })

  it('多第三方 / 群体事件 / 角色重叠（夫目前犯结构）', () => {
    spouseCouple()
    recordEvent(EVENT, {
      actors: [
        { characterId: B, role: 'actor', intent: 'intentional' },
        { characterId: C, role: 'partner', intent: 'intentional' },
        { characterId: D, role: 'partner', intent: 'intentional' },
      ],
      facets: ['sexual', 'infidelity', 'group'],
    })
    learn(EVENT, A, 'certain', 'witness')
    const frame = makeFrame({
      roles: {
        stakeholder: [A],
        bonded: [B],
        third: [C, D],
        audience: [A],
      },
    })
    const report = inspect({ frame, characterId: A })
    expect(report.others.map(item => item.characterId).sort()).toEqual([C, D].sort())
    expect(report.judgments.multipleThirds).toBe(true)
    expect(report.involvement.realized).toBe(true)
    expect(report.judgments.exclusiveViolation).toBe(true)
  })

  it('隐奸 / 半发现 / 确认：由知情等级与依据派生，不存阶段', () => {
    spouseCouple()
    recordEvent(EVENT)
    learn(EVENT, A, 'suspect', 'inference')
    const frame = makeFrame()
    const suspected = inspect({ frame, characterId: A })
    expect(suspected.knowledge.subject).toEqual({ level: 'suspect', basis: 'inference' })
    expect(suspected.judgments.undisclosed).toBe(true)
    expect(suspected.judgments.halfDiscovered).toBe(true)
    expect(suspected.judgments.confirmed).toBe(false)

    learn(EVENT, A, 'believe', 'evidence', { evidenceRefs: [EVENT] })
    const believed = inspect({ frame, characterId: A })
    expect(believed.knowledge.subject.level).toBe('believe')
    expect(believed.judgments.halfDiscovered).toBe(true)
    expect(believed.judgments.undisclosed).toBe(false)

    learn(EVENT, A, 'certain', 'witness')
    const confirmed = inspect({ frame, characterId: A })
    expect(confirmed.knowledge.subject.level).toBe('certain')
    expect(confirmed.judgments.confirmed).toBe(true)
    expect(confirmed.judgments.halfDiscovered).toBe(false)
  })

  it('未知第三方不泄露身份；命题揭示后可见；意图归因进入报告与评价上下文', () => {
    spouseCouple()
    recordEvent(EVENT)
    apiSystem.callSync('proposition', 'upsert', {
      id: 'p_c_is_lover',
      content: 'C 是 B 的对象',
      category: 'ntr.identity',
      truth: 'true',
      knowers: {},
    })
    learn(EVENT, A, 'certain', 'witness')
    const frame = makeFrame({
      roleAwareness: {
        stakeholder: { public: true },
        bonded: { public: true },
        third: { revealedByPropositionIds: ['p_c_is_lover'] },
      },
      intentAttributions: [
        { eventId: EVENT, actorId: B, byCharacterId: A, intent: 'coerced', source: 'test' },
      ],
    })
    const hiddenThird = inspect({ frame, characterId: A })
    expect(hiddenThird.others).toHaveLength(0)
    expect(JSON.stringify(hiddenThird)).not.toContain(C)
    expect(hiddenThird.knowledge.intentAttributions).toEqual([
      { eventId: EVENT, actorId: B, byCharacterId: A, intent: 'coerced', source: 'test' },
    ])

    apiSystem.callSync('proposition', 'setKnower', 'p_c_is_lover', A, { level: 'certain', basis: 'told' })
    const revealed = inspect({ frame, characterId: A })
    expect(revealed.others.map(item => item.characterId)).toEqual([C])
    expect(revealed.judgments.exclusiveViolation).toBe(true)

    const evaluation = apiSystem.callSync('intimacy', 'evaluate', {
      frame,
      characterId: A,
    }) as IntimacyEvaluationResult
    expect(evaluation.contextValues['intimacy.intent.bonded']).toBe(4)
  })

  it('bonded / third 按角色获得各自行动；坦白把新信念送入回环', async () => {
    spouseCouple()
    recordEvent(EVENT)
    learn(EVENT, B, 'certain', 'witness')
    learn(EVENT, C, 'certain', 'witness')
    const frame = makeFrame({ roleAwareness: { stakeholder: { public: true }, bonded: { public: true }, third: { public: true } } })

    // B（bonded）：不能获得 stakeholder 专属行动；C（third）获得第三方行动。
    const bondedDecision = decide(B, [A, C])
    expect(bondedDecision.options.some(item => item.actionId === 'ntr_confess')).toBe(true)
    expect(bondedDecision.options.some(item => item.actionId === 'ntr_confront')).toBe(false)

    const thirdDecision = decide(C, [B, A])
    expect(thirdDecision.options.some(item => item.actionId === 'ntr_pursue')).toBe(true)
    expect(thirdDecision.options.some(item => item.actionId === 'ntr_withdraw')).toBe(true)
    expect(thirdDecision.options.some(item => item.actionId === 'ntr_confess')).toBe(false)

    // 闭环：B 向 A 坦白 → ntr_disclose 让 A 得知 → A 的报告由未知变为确认。
    setAttr(B, '坚定度', 90)
    setAttr(B, '道德感', 85)
    const before = inspect({ frame, characterId: A })
    expect(before.knowledge.subject.level).toBe('unknown')
    expect(before.judgments.confirmed).toBe(false)

    const bDecide = apiSystem.callSync('intimacy', 'decide', {
      frame,
      characterId: B,
      counterpartRoles: ['stakeholder'],
      detail: 'full',
    }) as IntimacyDecisionResult
    const confess = bDecide.decision?.options.find(item => item.actionId === 'ntr_confess')
    expect(confess?.available).toBe(true)
    expect(confess?.targetIds).toEqual([A])

    const executed = await apiSystem.call('intimacy', 'execute', {
      frame,
      characterId: B,
      actionId: 'ntr_confess',
      targetRoles: ['stakeholder'],
    }) as { status: string }
    expect(executed.status).toBe('done')

    const after = inspect({ frame, characterId: A })
    expect(after.knowledge.subject.level).toBe('believe')
    expect(after.knowledge.subject.basis).toBe('told')
    expect(after.judgments.confirmed).toBe(false)
    expect(after.judgments.halfDiscovered).toBe(true)
    expect(after.judgments.undisclosed).toBe(false)
    expect(after.involvement.realized).toBe(true)

    const aReaction = apiSystem.callSync('ntr', 'react', { frame, characterId: A, bondedId: B }) as NtrReactionResult
    expect(aReaction.responses.length).toBeGreaterThan(0)
  })

  it('C0 接入：H 场景开始自动记录卷入事实；ntr_flirt 内容指令已注册', async () => {
    spouseCouple()
    await eventBus.emit('h:start', { ally: C, target: B })
    const bond = apiSystem.callSync('ntr', 'inspectBond', {
      characterId: A,
      bondedId: B,
    }) as NtrBondReport
    const hEvent = bond.history.find(item => item.kind === 'h_scene')
    expect(hEvent).toBeDefined()
    expect(hEvent?.facets).toContain('sexual')
    expect(bond.involvement.realized).toBe(true)
    expect(bond.others.some(item => item.characterId === C)).toBe(true)

    // 公开场景（非隐藏）+ 同地点 + 默认观察力 50 > 难度 30 → A 自动发现（无需指令）。
    const frame = makeFrame({ eventIds: [hEvent!.eventId], focusEventId: hEvent!.eventId })
    const perspective = inspect({ frame, characterId: A })
    expect(perspective.knowledge.subject.level).toBe('believe')
    expect(perspective.knowledge.subject.basis).toBe('witness')
    expect(perspective.involvement.realized).toBe(true)
    expect(perspective.judgments.halfDiscovered).toBe(true)

    // 玩家指令 ntr_flirt 已注册（内容指令进入指令系统）。
    expect(commandRegistry.getById('ntr_flirt')).toBeDefined()
    expect(String(commandRegistry.getById('ntr_flirt')?.label ?? '')).toBe('挑逗试探')
  })

  it('自动机制：隐奸难度下低观察力不发现、高观察力发现（无需发现指令）', async () => {
    spouseCouple()
    const target = entitySystem.get('character', B) as { sp_flag?: Record<string, unknown> }
    if (!target.sp_flag) target.sp_flag = {}
    target.sp_flag.hidden_sex_mode = 2 // 隐奸

    setAttr(A, '观察力', 50)
    await eventBus.emit('h:start', { ally: C, target: B })
    const firstEvent = apiSystem.callSync('event-fact', 'list', { kind: 'h_scene' }) as Array<{ id: string; perception: { difficulty: number } }>
    expect(firstEvent).toHaveLength(1)
    expect(firstEvent[0].perception.difficulty).toBe(80)
    expect(apiSystem.callSync('observation', 'getEventKnowledge', firstEvent[0].id, A)).toBeNull()

    clearEventFacts()
    clearPropositions()
    clearPending()
    setAttr(A, '观察力', 90)
    await eventBus.emit('h:start', { ally: C, target: B })
    const secondEvent = apiSystem.callSync('event-fact', 'list', { kind: 'h_scene' }) as Array<{ id: string }>
    const knowledge = apiSystem.callSync('observation', 'getEventKnowledge', secondEvent[0].id, A) as
      { level: string } | null
    expect(knowledge?.level).toBe('suspect') // 90 - 80 = 10 → suspect
  })

  it('自动机制：进入地点撞见进行中的公开场景 → 自动发现并排期反应（无需摊牌指令）', async () => {
    spouseCouple()
    const charB = entitySystem.get('character', B) as { current_location?: string; h_state?: Record<string, unknown> }
    const charC = entitySystem.get('character', C) as { current_location?: string; h_state?: Record<string, unknown> }
    charB.current_location = 'tavern'
    charC.current_location = 'tavern'
    charB.h_state = { is_h: true, target_character_id: C }
    charC.h_state = { is_h: true, target_character_id: B }
    await eventBus.emit('h:start', { ally: C, target: B })
    const events = apiSystem.callSync('event-fact', 'list', { kind: 'h_scene' }) as Array<{ id: string }>
    expect(events).toHaveLength(1)
    expect(apiSystem.callSync('observation', 'getEventKnowledge', events[0].id, A)).toBeNull()

    const charA = entitySystem.get('character', A) as { current_location?: string }
    charA.current_location = 'tavern'
    gameContext.setLocation(entitySystem.get('location', 'tavern') as never)
    await eventBus.emit('map:arrived', { actorId: 'player', from: 'town_square', to: 'tavern', method: 'travel', reason: 'eta', occurredAt: 0 })
    await new Promise(resolve => setTimeout(resolve, 0))

    const knowledge = apiSystem.callSync('observation', 'getEventKnowledge', events[0].id, A) as
      { level: string; basis: string } | null
    expect(knowledge?.level).toBe('believe')
    expect(knowledge?.basis).toBe('witness')
    expect(apiSystem.callSync('interaction', 'listPending', { characterId: A }).length).toBeGreaterThan(0)
    const frame = makeFrame({ eventIds: [events[0].id], focusEventId: events[0].id })
    const perspective = inspect({ frame, characterId: A })
    expect(perspective.involvement.realized).toBe(true)
    expect(perspective.judgments.halfDiscovered).toBe(true)
  })

  it('自动机制：二阶知情——妻子凭观察力看出丈夫知道了；丈夫发作后妻子知道他知道', async () => {
    spouseCouple()
    recordEvent(EVENT)
    learn(EVENT, A, 'certain', 'witness')
    setAttr(B, '观察力', 95)
    await eventBus.emit('game:time_advanced', { minutes: 0 })
    await new Promise(resolve => setTimeout(resolve, 0))
    const metaId = `knowledge:${A}:event:${EVENT}`
    const wifeKnows = apiSystem.callSync('proposition', 'getKnower', metaId, B) as
      { level: string; basis: string } | null
    expect(wifeKnows?.level).toBe('believe')
    expect(wifeKnows?.basis).toBe('inference')

    // 丈夫发作：执行公开 NTR 行动（规则 outcome.reveals.source_event）→ 妻子感知后自动知道“丈夫知道原事件”。
    clearPropositions()
    recordEvent(EVENT, { id: 'erupt_event' })
    learn('erupt_event', A, 'certain', 'witness')
    setAttr(A, '坚定度', 95)
    setAttr(A, '自尊心', 95)
    setAttr(A, '道德感', 80)
    setAttr(A, '贞操观', 85)
    setAttr(A, '羞耻心', 25)
    const executed = await apiSystem.call('interaction', 'execute', {
      situation: { type: 'event', eventId: 'erupt_event' },
      characterId: A,
      actionId: 'ntr_confront',
      targetIds: [B],
    }) as { status: string }
    expect(executed.status).toBe('done')
    const eruptionMeta = apiSystem.callSync('proposition', 'getKnower', `knowledge:${A}:event:erupt_event`, B) as
      { level: string; basis: string } | null
    expect(eruptionMeta?.level).toBe('believe')
    expect(eruptionMeta?.basis).toBe('inference')
  })

  it('C0 接入：无意识/催眠目标在 H 场景事件中标记非自愿；目击者不污染卷入判定', async () => {
    spouseCouple()
    const target = entitySystem.get('character', B) as { sp_flag?: Record<string, unknown> } & Record<string, unknown>
    const previousFlag = target.sp_flag?.unconscious_h
    if (!target.sp_flag) target.sp_flag = {}
    target.sp_flag.unconscious_h = 1 // 睡眠无意识
    await eventBus.emit('h:start', { ally: C, target: B })
    target.sp_flag.unconscious_h = previousFlag

    const bond = apiSystem.callSync('ntr', 'inspectBond', {
      characterId: A,
      bondedId: B,
    }) as NtrBondReport
    const hEvent = bond.history.find(item => item.kind === 'h_scene')
    expect(hEvent).toBeDefined()
    const hFact = apiSystem.callSync('event-fact', 'get', hEvent!.eventId) as {
      actors: Array<{ characterId: string; intent?: string }>
      payload?: { hScene?: { targetIntent?: string } }
    }
    expect(hFact.actors.find(actor => actor.characterId === B)?.intent).toBe('unconscious')
    expect(hFact.payload?.hScene?.targetIntent).toBe('unconscious')
    expect(bond.others[0].involvement.voluntary).toBe(false)
    expect(bond.judgments.exclusiveViolation).toBe(true)
    expect(bond.judgments.voluntaryInfidelity).toBe(false)

    // 隐奸发现事件把 witness 写进 actors；witness 不应被算作 third 或影响自愿性。
    clearEventFacts()
    apiSystem.callSync('event-fact', 'record', {
      id: 'discovery_with_witness',
      kind: 'discovery',
      summary: 'B 与 C 的隐奸被 D 目击',
      actors: [
        { characterId: B, role: 'subject', intent: 'accidental' },
        { characterId: C, role: 'partner', intent: 'intentional' },
        { characterId: D, role: 'witness' },
      ],
      perception: { visibility: { type: 'witnessed', witnessIds: [D] }, difficulty: 50 },
      facets: ['discovered', 'sexual', 'hidden'],
    })
    const withDiscovery = apiSystem.callSync('ntr', 'inspectBond', {
      characterId: A,
      bondedId: B,
    }) as NtrBondReport
    expect(withDiscovery.others.map(item => item.characterId).sort()).toEqual([C])
    expect(withDiscovery.others[0].involvement.events.some(item => item.eventId === 'discovery_with_witness')).toBe(true)
    expect(withDiscovery.others[0].involvement.voluntary).toBe(true)
  })

  it('C1 接入：暗中调查以观察力写入怀疑/相信（不要求事件可见）', async () => {
    spouseCouple()
    recordEvent(EVENT)
    setAttr(A, '观察力', 80)
    await apiSystem.call('effect-system', 'execute', [
      { type: 'ntr_investigate', params: { difficulty: 50 } },
    ], {
      sourceId: A,
      _targetIds: [B],
      uiStore: { selectedCharacterId: B },
    })

    const report = inspect({ frame: makeFrame(), characterId: A })
    expect(report.knowledge.subject.level).toBe('believe')
    expect(report.knowledge.subject.basis).toBe('inference')
    expect(report.involvement.realized).toBe(true)
    expect(report.judgments.halfDiscovered).toBe(true)
    expect(report.judgments.undisclosed).toBe(false)
    expect(commandRegistry.getById('ntr_investigate')).toBeDefined()
  })

  it('C1 接入：收集证据写入证据记录并把知情升级为 evidence/believe', async () => {
    spouseCouple()
    recordEvent(EVENT)
    setAttr(A, '观察力', 80)
    await apiSystem.call('effect-system', 'execute', [
      { type: 'ntr_collect_evidence', params: { difficulty: 50 } },
    ], {
      sourceId: A,
      _targetIds: [B],
      uiStore: { selectedCharacterId: B },
    })

    const evidences = apiSystem.callSync('evidence', 'list', {
      holderId: A,
      eventId: EVENT,
    }) as Array<{ strength: number; kind: string }>
    expect(evidences).toHaveLength(1)
    expect(evidences[0].kind).toBe('ntr_involvement')
    expect(evidences[0].strength).toBe(60)
    const knowledge = apiSystem.callSync('observation', 'getEventKnowledge', EVENT, A) as {
      level: string
      basis: string
    }
    expect(knowledge.level).toBe('believe')
    expect(knowledge.basis).toBe('evidence')
    expect(commandRegistry.getById('ntr_collect_evidence')).toBeDefined()
  })

  it('C0 端到端：隐奸发现事件经 interaction.ingest → 观察判定 → A 视角得到 suspect/半发现', () => {
    spouseCouple()
    apiSystem.callSync('event-fact', 'record', {
      id: 'hidden_disc_1',
      kind: 'discovery',
      summary: 'B 与 C 的隐奸被 A 目击',
      actors: [
        { characterId: B, role: 'subject', intent: 'accidental' },
        { characterId: C, role: 'partner', intent: 'intentional' },
        { characterId: A, role: 'witness' },
      ],
      perception: { visibility: { type: 'witnessed', witnessIds: [A] }, difficulty: 50 },
      facets: ['discovered', 'sexual', 'hidden'],
    })
    apiSystem.callSync('interaction', 'ingest', { eventId: 'hidden_disc_1' })
    const frame = makeFrame({ eventIds: ['hidden_disc_1'], focusEventId: 'hidden_disc_1' })
    const report = inspect({ frame, characterId: A })
    expect(report.knowledge.subject.level).toBe('suspect')
    expect(report.knowledge.subject.basis).toBe('witness')
    expect(report.involvement.realized).toBe(true)
    expect(report.judgments.halfDiscovered).toBe(true)
    expect(report.judgments.undisclosed).toBe(true)
    expect(report.judgments.confirmed).toBe(false)
    expect(report.others.map(item => item.characterId)).toEqual([C])
    expect(apiSystem.callSync('interaction', 'listPending', { characterId: A })).toHaveLength(1)
  })

  it('C0 端到端：把柄要挟生成 threat 事件并把反应待办排给目标', async () => {
    spouseCouple()
    recordEvent(EVENT)
    learn(EVENT, B, 'certain', 'witness')
    setAttr(A, '观察力', 80)
    await apiSystem.call('effect-system', 'execute', [
      { type: 'ntr_collect_evidence', params: { difficulty: 50 } },
    ], { sourceId: A, _targetIds: [B], uiStore: { selectedCharacterId: B } })
    const evidence = apiSystem.callSync('evidence', 'list', { holderId: A, eventId: EVENT }) as Array<{ id: string }>
    expect(evidence).toHaveLength(1)
    const leverage = apiSystem.callSync('evidence', 'getLeverage', A, B) as { total: number }
    expect(leverage.total).toBeGreaterThan(0)

    await apiSystem.call('effect-system', 'execute', [
      { type: 'ntr_threaten', params: { demand: '今晚按我说的做。', consequence: '把这件事公开。' } },
    ], { sourceId: A, _targetIds: [B], uiStore: { selectedCharacterId: B } })

    const threats = apiSystem.callSync('event-fact', 'list', { kind: 'threat' }) as Array<{
      facets: string[]
      payload?: { threat?: { evidenceIds?: string[]; demand?: string }; ntr?: { threat?: boolean } }
    }>
    expect(threats).toHaveLength(1)
    expect(threats[0].facets).toEqual(expect.arrayContaining(['threat', 'coercion']))
    expect(threats[0].payload?.threat?.demand).toBe('今晚按我说的做。')
    expect(threats[0].payload?.threat?.evidenceIds).toEqual([evidence[0].id])
    expect(threats[0].payload?.ntr?.threat).toBe(true)
    expect(apiSystem.callSync('interaction', 'listPending', { characterId: B })).toHaveLength(1)
    expect(commandRegistry.getById('ntr_threaten')).toBeDefined()
  })

  it('C2 起步：摊牌挑明把已知卷入告知目标并生成披露事件/待办', async () => {
    spouseCouple()
    recordEvent(EVENT)
    learn(EVENT, A, 'certain', 'witness')
    await apiSystem.call('effect-system', 'execute', [
      { type: 'ntr_disclose_latest', params: {} },
    ], { sourceId: A, _targetIds: [B], uiStore: { selectedCharacterId: B } })

    const knowledgeB = apiSystem.callSync('observation', 'getEventKnowledge', EVENT, B) as {
      level: string
      basis: string
    }
    expect(knowledgeB.level).toBe('believe')
    expect(knowledgeB.basis).toBe('told')
    const disclosures = apiSystem.callSync('event-fact', 'list', { kind: 'disclosure' }) as Array<{
      relatedEventIds: string[]
      facets: string[]
      payload?: { ntr?: { disclosure?: { eventId?: string } } }
    }>
    expect(disclosures).toHaveLength(1)
    expect(disclosures[0].facets).toEqual(expect.arrayContaining(['disclosure', 'ntr_disclosure']))
    expect(disclosures[0].relatedEventIds).toContain(EVENT)
    expect(disclosures[0].payload?.ntr?.disclosure?.eventId).toBe(EVENT)
    expect(apiSystem.callSync('interaction', 'listPending', { characterId: B })).toHaveLength(1)
    expect(commandRegistry.getById('ntr_disclose')).toBeDefined()
  })

  it('inspectBond 汇总长期卷入、协议、知情、响应与历史', () => {
    spouseCouple()
    recordEvent(EVENT)
    learn(EVENT, A, 'certain', 'told')
    const frame = makeFrame()
    const reaction = apiSystem.callSync('ntr', 'react', { frame, characterId: A, bondedId: B }) as NtrReactionResult
    const bond = apiSystem.callSync('ntr', 'inspectBond', {
      characterId: A,
      bondedId: B,
    }) as NtrBondReport
    expect(bond.agreementMode).toBe('exclusive')
    expect(bond.involvement.realized).toBe(true)
    expect(bond.others[0].characterId).toBe(C)
    expect(bond.history.map(item => item.eventId)).toContain(EVENT)
    expect(bond.responses.some(item => item.targetId === B)).toBe(true)
    expect(bond.judgments.exclusiveViolation).toBe(true)
    expect(bond.judgments.confirmed).toBe(true)
    expect(reaction.responses.length).toBeGreaterThan(0)
  })
})
