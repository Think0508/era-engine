import type { InteractionActionExecutor } from '../interaction-system/types'

/**
 * 领域执行器：立即完成当前行动（不要求目标同场景 / 无需外部对象）。
 * 用于 leave / hide_deny / continue / end / withdraw 等自我行动。
 */
export const ntrCompleteExecutor: InteractionActionExecutor = ({ actorId, services }) => {
  if (!services.getCharacter(actorId)) return { status: 'cancel' }
  return { status: 'done', targetIds: [] }
}

/**
 * 领域执行器：把源事件定向告知指定目标（targetIds），并为其调度反应。
 * 只走既有 learnEvent / scheduleReaction 能力；不直接写关系、内心或其它领域状态。
 */
export const ntrDiscloseExecutor: InteractionActionExecutor = ({
  pending,
  actorId,
  targetIds,
  services,
  now,
}) => {
  if (!services.getCharacter(actorId)) return { status: 'cancel' }
  const recipients = targetIds.filter(
    targetId => targetId !== actorId && services.getCharacter(targetId) !== null,
  )
  if (recipients.length === 0) return { status: 'cancel' }

  const disclosedTo: string[] = []
  for (const recipientId of recipients) {
    if (!services.hasBelief(pending.sourceEventId, recipientId)) {
      services.learnEvent({ eventId: pending.sourceEventId, knowerId: recipientId, basis: 'told' })
      disclosedTo.push(recipientId)
    }
    if (!services.hasPending(recipientId, pending.sourceEventId)) {
      services.scheduleReaction({
        characterId: recipientId,
        sourceEventId: pending.sourceEventId,
        targetIds: [actorId],
        situationType: pending.situationType,
        dueAt: now + pending.reactionDelayMinutes,
        reactionDelayMinutes: pending.reactionDelayMinutes,
        rootEventId: pending.rootEventId,
        causalDepth: pending.causalDepth,
        createdAt: now,
      })
    }
  }
  if (disclosedTo.length === 0) {
    return { status: 'done', targetIds: recipients, results: { disclosedTo: [] }, narrate: false }
  }
  return {
    status: 'done',
    targetIds: recipients,
    results: { disclosedTo },
    narrativeParams: { disclosedTo },
  }
}
