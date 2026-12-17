import type { PluginContext } from '../../core/types'
import { registerContextProvider } from '../../core/context-registry'
import type { EvaluationResult } from '../evaluation-system/types'
import type { InteractionDecision, InteractionExecuteResult } from '../interaction-system/types'
import type { KnowerState } from '../proposition-system/types'
import type { StanceSnapshot } from '../relationship-system/types'
import type { StakeProfile } from '../stake-system/types'
import { composeFrame } from './compose'
import { derivePerspective } from './perspective'
import { decideIntimacy, evaluateIntimacy, executeIntimacy } from './reactions'
import type {
  IntimacyDecisionInput,
  IntimacyDecisionResult,
  IntimacyEvaluationInput,
  IntimacyEvaluationResult,
  IntimacyExecuteInput,
  IntimacyExecuteResult,
  SituationFrame,
  SituationFrameInput,
  SituationPerspective,
} from './types'

interface EventFactApi {
  get(id: string): unknown | null
}

interface PropositionApi {
  get(id: string): unknown | null
  getKnower(propositionId: string, characterId: string): KnowerState | null
}

interface ObservationApi {
  getEventKnowledge(eventId: string, characterId: string): KnowerState | null
}

interface EvaluationApi {
  evaluate(subject: {
    situation: { type: 'event'; eventId: string }
    characterId: string
    counterpartIds: string[]
    contextValues?: Record<string, number>
  }): EvaluationResult
}

interface InteractionDecideApi {
  decide(
    input: {
      situation: { type: 'event'; eventId: string }
      characterId: string
      counterpartIds: string[]
      contextValues?: Record<string, number>
    },
    options?: { detail?: 'summary' | 'full' },
  ): InteractionDecision
}

interface RelationshipApi {
  get(actorId: string, targetId: string): StanceSnapshot
  listAgreements(filter?: { status?: string }): Array<{
    type: string
    parties: string[]
    status: string
  }>
}

interface StakeApi {
  get(charId: string, targetId: string): StakeProfile
}

const IDENT = '[A-Za-z][A-Za-z0-9_-]*'
const RELATION_FIELD_RE = new RegExp(`^relation\\.${IDENT}\\.${IDENT}\\.${IDENT}$`)
const CONSENT_FIELD_RE = new RegExp(`^consent\\.${IDENT}\\.${IDENT}\\.${IDENT}$`)
const AGREEMENT_FIELD_RE = new RegExp(`^agreement\\.${IDENT}\\.${IDENT}\\.${IDENT}$`)
const STAKE_FIELD_RE = new RegExp(
  `^stake\\.${IDENT}\\.${IDENT}\\.(romantic|sexual|partner|exclusiveExpectation|investment|confidence)$`,
)
const INTENT_FIELD_RE = new RegExp(`^intent\\.${IDENT}$`)

function isIntimacyContextField(field: string): boolean {
  return RELATION_FIELD_RE.test(field)
    || CONSENT_FIELD_RE.test(field)
    || AGREEMENT_FIELD_RE.test(field)
    || STAKE_FIELD_RE.test(field)
    || INTENT_FIELD_RE.test(field)
}

export function onEnable(ctx: PluginContext): void {
  const eventFact = ctx.api.bindSync<EventFactApi>('event-fact')
  const proposition = ctx.api.bindSync<PropositionApi>('proposition')
  const observation = ctx.api.bindSync<ObservationApi>('observation')
  const evaluation = ctx.api.bindSync<EvaluationApi>('evaluation')
  const interactionSync = ctx.api.bindSync<InteractionDecideApi>('interaction')
  const relationship = ctx.api.bindSync<RelationshipApi>('relationship')
  const stake = ctx.api.bindSync<StakeApi>('stake')

  const deps = {
    eventFact,
    proposition,
    observation,
    evaluation,
    relationship,
    stake,
    interaction: {
      decide: interactionSync.decide,
      execute: (input: {
        situation: { type: 'event'; eventId: string }
        characterId: string
        actionId: string
        targetIds?: string[]
        contextValues?: Record<string, number>
      }): Promise<InteractionExecuteResult> => ctx.api.call('interaction', 'execute', input),
    },
  }

  registerContextProvider('intimacy', () => null, {
    validateField: isIntimacyContextField,
    describeField: field => isIntimacyContextField(field)
      ? { description: '角色位相对的关系/stake 上下文（由 intimacy.evaluate/decide/execute 注入）' }
      : null,
  })

  ctx.api.register('intimacy', {
    compose: (input: SituationFrameInput): SituationFrame =>
      composeFrame(input, deps),
    getPerspective: (frame: SituationFrame, characterId: string): SituationPerspective =>
      derivePerspective(frame, characterId, deps),
    evaluate: (input: IntimacyEvaluationInput): IntimacyEvaluationResult =>
      evaluateIntimacy(input, deps),
    decide: (input: IntimacyDecisionInput): IntimacyDecisionResult =>
      decideIntimacy(input, deps),
    execute: (input: IntimacyExecuteInput): Promise<IntimacyExecuteResult> =>
      executeIntimacy(input, deps),
  })
}
