import type { InteractionActionExecutor } from './types'

/**
 * 通用内置执行器：等待与目标同场景后完成。领域行动（问清楚、对质等）用数据定义
 * 的 label/评分选择它，不在内核里判断行动语义。
 */
export const waitForTarget: InteractionActionExecutor = ({ actorId, targetId, services }) => {
  if (targetId === null) return { status: 'cancel' }
  if (!services.getCharacter(actorId) || !services.getCharacter(targetId)) return { status: 'cancel' }
  if (services.getLocation(actorId) !== services.getLocation(targetId)) return { status: 'wait' }
  return { status: 'done', targetId }
}

/**
 * 通用内置执行器：把源事件告知同场景一位尚不知情的其他 NPC，并调度其后续反应。
 * 不判断「告知」之外的领域语义；玩家不在场时由内核的可见性检查决定是否叙事。
 */
export const shareInformation: InteractionActionExecutor = ({ pending, actorId, services }) => {
  const actorLocation = services.getLocation(actorId)
  if (actorLocation === null) return { status: 'cancel' }
  const playerId = services.getPlayerId()
  const recipientId = services
    .charactersAt(actorLocation)
    .find(id =>
      id !== actorId
      && id !== playerId
      && id !== pending.counterpartId
      && !services.hasBelief(pending.sourceEventId, id)
      && !services.hasPending(id, pending.sourceEventId),
    )
  if (recipientId === undefined) return { status: 'wait' }

  services.learnEvent({ eventId: pending.sourceEventId, knowerId: recipientId, basis: 'told' })
  const now = services.now()
  services.scheduleReaction({
    characterId: recipientId,
    sourceEventId: pending.sourceEventId,
    counterpartId: pending.counterpartId,
    dueAt: now + pending.reactionDelayMinutes,
    reactionDelayMinutes: pending.reactionDelayMinutes,
    createdAt: now,
  })
  return { status: 'done', targetId: recipientId, results: { recipientId } }
}

export const BUILTIN_EXECUTORS: Readonly<Record<string, InteractionActionExecutor>> = {
  wait_for_target: waitForTarget,
  share_information: shareInformation,
}
