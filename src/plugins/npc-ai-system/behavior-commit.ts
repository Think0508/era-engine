// 注释：行为块提交——把决策产出的意图块落到角色，并统一委托 map.startTravel 规划/固化旅行。
// move block 只在提交时经 map.startTravel 规划一次；其余类型直接写入。
import { apiSystem } from '../../core/api'
import { errorReporter } from '../../core/error-reporter'
import { nowMinutes, setBehaviorBlock } from './behavior-block'
import { reportUnreachable } from './behavior-handlers'
import type { BehaviorBlock } from './types'

export async function cancelActiveTravelForOverride(char: any, reason = 'behavior_override'): Promise<void> {
  if (!char?.travel) return
  const result = await apiSystem.call('map', 'cancelTravel', {
    actorId: char.id, atMinutes: nowMinutes(), reason,
  })
  if (!result?.ok) {
    errorReporter.report({
      source: 'npc-ai-system',
      severity: 'warning',
      message: `NPC '${char.id}' 覆盖行为取消失败的旅行时出错：${result?.reason ?? 'unknown'}`,
      suggestion: '检查 map-system 旅行状态是否一致；角色应先返回旅行起点再开始新行为',
    })
  }
}

export async function commitBehaviorBlock(char: any, block: BehaviorBlock): Promise<BehaviorBlock> {
  if (block.type !== 'move') {
    setBehaviorBlock(char, block)
    return block
  }
  const target = block.move_final_target ?? block.target
  if (!target || !char.current_location) {
    const wait = waitFallback(block.start_time, target)
    setBehaviorBlock(char, wait)
    return wait
  }
  const started = await apiSystem.call('map', 'startTravel', {
    actorId: char.id, target, atMinutes: block.start_time, reason: 'npc_ai',
  })
  if (!started?.ok) {
    reportUnreachable(char.id, target, started?.reason ?? 'start_failed')
    const wait = waitFallback(block.start_time, target)
    setBehaviorBlock(char, wait)
    return wait
  }
  if (started.travel === null) {
    // 目标经 region 解析后等于当前所在地等零移动：不是缺路，不报不可达
    const stay: BehaviorBlock = {
      id: block.id,
      type: 'stay',
      start_time: block.start_time,
      duration: 30,
      target: block.target,
      ...(block.params ? { params: { ...block.params } } : {}),
    }
    setBehaviorBlock(char, stay)
    return stay
  }
  const next: BehaviorBlock = {
    ...block,
    duration: started.travel.arriveAt - block.start_time,
    target: started.travel.destination,
    move_final_target: started.travel.destination,
  }
  setBehaviorBlock(char, next)
  return next
}

function waitFallback(startTime: number, target?: string): BehaviorBlock {
  return { id: 'wait', type: 'wait', start_time: startTime, duration: 30, ...(target ? { target } : {}) }
}
