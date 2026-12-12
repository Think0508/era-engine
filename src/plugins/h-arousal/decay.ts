// h-arousal 时间衰减：随游戏时间推进对所有角色生效（H 内外一致）。
// 兴奋度 = 指数衰减（半衰期 decay_half_life_minutes）；射精欲 = 线性衰减
// （ejaculation_decay_per_minute/分钟，到 0 为止）。时停冻结的实体（isBodySettleFrozen）跳过。
// 挂点 = game:time_advanced（覆盖全部时间推进，含 NPC 与睡眠；realtimeSettle 只对玩家调用）。
import { entitySystem } from '../../core/entity-system'
import { readRawAttr, applyAttrDelta, ATTR } from '../../core/entity-utils'
import { isBodySettleFrozen } from '../../core/realtime-settle'
import { getDefinition } from '../../core/definition-registry'
import type { ArousalParams } from './types'

export function decayAll(minutes: number): void {
  if (!(minutes > 0)) return
  const p: Partial<ArousalParams> = getDefinition('arousal_parameters') ?? {}
  const halfLife = p.decay_half_life_minutes ?? 120
  const ejaRate = p.ejaculation_decay_per_minute ?? 10
  const factor = Math.pow(0.5, minutes / halfLife)
  for (const ch of entitySystem.getAll('character')) {
    const c = ch as any
    if (isBodySettleFrozen(c)) continue
    // 操作数一律取自基础值域（applyAttrDelta 读基础 → 加 → 写基础），修正只在判据/显示里出现
    const a = Number(readRawAttr(c, ATTR.AROUSAL_STATE) ?? 0)
    if (a > 0) applyAttrDelta(c, ATTR.AROUSAL_STATE, a * factor - a)
    const e = Number(readRawAttr(c, ATTR.EJA_GAUGE) ?? 0)
    if (e > 0) applyAttrDelta(c, ATTR.EJA_GAUGE, -Math.min(e, minutes * ejaRate))
  }
}
