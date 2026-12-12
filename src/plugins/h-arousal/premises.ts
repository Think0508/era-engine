// h-arousal 前提注册：H 动机（兴奋度达阈值）+ 插入三档（按演员阴茎硬度）。
// 演员解析：sourceId（NPC AI 中被判定的角色）优先，缺省回退玩家。
// 前提名由内容层 TOML 通过 premise(X) 引用。
import type { GameContext } from '../../core/types'
import { conditionEngine } from '../../core/condition-engine'
import { gameContext } from '../../core/game-context'
import { entitySystem } from '../../core/entity-system'
import { getEntityAttr, ATTR } from '../../core/entity-utils'
import { getDefinition } from '../../core/definition-registry'
import { getInsertionTier } from './erection'
import type { ArousalParams } from './types'

function actorId(ctx: GameContext): string | undefined {
  return ctx?.sourceId ?? ctx?.player?.id ?? gameContext.getContext().player?.id ?? undefined
}

export function registerPremises(): void {
  conditionEngine.registerPremise('HUNGRY_FOR_H', (ctx: GameContext) => {
    const id = actorId(ctx)
    if (!id) return false
    const c = entitySystem.get('character', id) as any
    const threshold = (getDefinition('arousal_parameters') as Partial<ArousalParams> | undefined)?.hungry_for_h_threshold ?? 50
    return Number(getEntityAttr(c, ATTR.AROUSAL_STATE) ?? 0) >= threshold
  })
  conditionEngine.registerPremise('PENIS_INSERTABLE_NORMAL', (ctx: GameContext) => {
    const id = actorId(ctx); return !!id && getInsertionTier(id) === 'normal'
  })
  conditionEngine.registerPremise('PENIS_INSERTABLE_ASSISTED', (ctx: GameContext) => {
    const id = actorId(ctx); return !!id && getInsertionTier(id) === 'assisted'
  })
  conditionEngine.registerPremise('PENIS_NOT_INSERTABLE', (ctx: GameContext) => {
    const id = actorId(ctx); return !!id && getInsertionTier(id) === 'none'
  })
}
