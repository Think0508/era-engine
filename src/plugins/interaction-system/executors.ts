import type { InteractionActionExecutor } from './types'

/**
 * 通用内置执行器：等待与全部目标同场景后完成。领域行动（问清楚、对质等）用数据定义
 * 的 label/评分选择它，不在内核里判断行动语义。
 */
export const waitForTarget: InteractionActionExecutor = ({ actorId, targetIds, services }) => {
  if (targetIds.length === 0) return { status: 'cancel' }
  if (!services.getCharacter(actorId)) return { status: 'cancel' }
  for (const targetId of targetIds) {
    if (!services.getCharacter(targetId)) return { status: 'cancel' }
  }
  const actorLocation = services.getLocation(actorId)
  if (actorLocation === null) return { status: 'wait' }
  const allSameLocation = targetIds.every(targetId => services.getLocation(targetId) === actorLocation)
  if (!allSameLocation) return { status: 'wait' }
  return { status: 'done', targetIds: [...targetIds] }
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
      && !pending.targetIds.includes(id)
      && !services.hasBelief(pending.sourceEventId, id)
      && !services.hasPending(id, pending.sourceEventId),
    )
  if (recipientId === undefined) return { status: 'wait' }

  services.learnEvent({ eventId: pending.sourceEventId, knowerId: recipientId, basis: 'told' })
  const now = services.now()
  services.scheduleReaction({
    characterId: recipientId,
    sourceEventId: pending.sourceEventId,
    targetIds: [...pending.targetIds],
    situationType: pending.situationType,
    dueAt: now + pending.reactionDelayMinutes,
    reactionDelayMinutes: pending.reactionDelayMinutes,
    rootEventId: pending.rootEventId,
    causalDepth: pending.causalDepth,
    createdAt: now,
  })
  return { status: 'done', targetIds: [recipientId], results: { recipientId } }
}

export const BUILTIN_EXECUTORS: Readonly<Record<string, InteractionActionExecutor>> = {
  wait_for_target: waitForTarget,
  share_information: shareInformation,
}
