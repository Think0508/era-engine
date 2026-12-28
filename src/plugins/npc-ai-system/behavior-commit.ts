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

export interface CommitBehaviorResult {
  block: BehaviorBlock
  deferredTravel: boolean
}

export async function completeDeferredTravel(char: any, atMinutes: number): Promise<void> {
  if (!char?.id || !apiSystem.has('map', 'settleActorTravel')) return
  try {
    await apiSystem.call('map', 'settleActorTravel', char.id, atMinutes)
  } catch (err) {
    errorReporter.report({
      source: 'npc-ai-system',
      severity: 'warning',
      message: `NPC '${char.id}' 旅行提交后派发失败：${err instanceof Error ? err.message : String(err)}`,
      suggestion: '检查 map-system 的 settleActorTravel 与角色旅行状态',
    })
  }
}

export async function commitBehaviorBlock(char: any, block: BehaviorBlock): Promise<CommitBehaviorResult> {
  if (block.type !== 'move') {
    setBehaviorBlock(char, block)
    return { block, deferredTravel: false }
  }
  const target = block.move_final_target ?? block.target
  if (!target || !char.current_location) {
    const wait = waitFallback(block.start_time, target)
    setBehaviorBlock(char, wait)
    return { block: wait, deferredTravel: false }
  }
  // 行为提交与对外宣告先于地图事件派发/即时到达结算；路线仍只规划一次。
  const started = await apiSystem.call('map', 'startTravel', {
    actorId: char.id, target, atMinutes: block.start_time, reason: 'npc_ai', deferCompletion: true,
  })
  if (!started?.ok) {
    const reason = started?.reason ?? 'start_failed'
    // 地图旅行暂停是临时状态：等待重试，不记作不可达地点也不污染去重键
    if (reason !== 'travel_paused') reportUnreachable(char.id, target, reason)
    const wait = waitFallback(block.start_time, target)
    setBehaviorBlock(char, wait)
    return { block: wait, deferredTravel: false }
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
    return { block: stay, deferredTravel: false }
  }
  const next: BehaviorBlock = {
    ...block,
    duration: started.travel.arriveAt - block.start_time,
    target: started.travel.destination,
    move_final_target: started.travel.destination,
  }
  setBehaviorBlock(char, next)
  return { block: next, deferredTravel: true }
}

function waitFallback(startTime: number, target?: string): BehaviorBlock {
  return { id: 'wait', type: 'wait', start_time: startTime, duration: 30, ...(target ? { target } : {}) }
}
