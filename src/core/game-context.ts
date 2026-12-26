import type { GameContext, LocationData, CharacterEntity, GameTimeData } from './types'
import { entitySystem } from './entity-system'
import { eventBus } from './event-bus'
import { errorReporter } from './error-reporter'

const NIGHT_START_HOUR = 22
const DAYS_PER_MONTH = 30
const MONTHS_PER_YEAR = 12

/**
 * 游戏时间 → 总分钟数（跨年月日累计，存档友好的整数）。
 * 仅用于时间差值比较（如 G3 射精消退的 30 分钟门控）；月按 30 天近似——
 * 30 分钟量级的阈值不受近似影响。
 */
export function gameTimeToTotalMinutes(time: GameTimeData): number {
  return ((((time.year * MONTHS_PER_YEAR + (time.month - 1)) * DAYS_PER_MONTH + (time.day - 1)) * 24 + time.hour) * 60 + time.minute)
}

export function totalMinutesToGameTime(totalMinutes: number): GameTimeData {
  if (!Number.isInteger(totalMinutes) || totalMinutes < 0) {
    throw new Error(`totalMinutesToGameTime: 分钟必须是非负整数，收到 ${String(totalMinutes)}`)
  }
  let rest = totalMinutes
  const minute = rest % 60
  rest = Math.floor(rest / 60)
  const hour = rest % 24
  rest = Math.floor(rest / 24)
  const day = (rest % 30) + 1
  rest = Math.floor(rest / 30)
  const month = (rest % 12) + 1
  rest = Math.floor(rest / 12)
  const year = rest
  return { minute, hour, day, month, year }
}

// 注释：玩家角色判定——玩家 id 由 meta.toml player_character 决定，唯一来源是
// gameContext 当前玩家。不再兜底 erArk 默认 id（'player'/'0'）：那会把"上下文未初始化"
// 伪装成"这是玩家"，掩盖真正的接线错误。
export function isPlayerChar(charId: string | null | undefined): boolean {
  if (!charId) return false
  return charId === gameContext.getContext().player?.id
}

class GameContextManager {
  private player: CharacterEntity | null = null
  private location: LocationData | null = null
  private time: GameTimeData = {
    minute: 0, hour: 8, day: 1, month: 1, year: 1
  }
  // 注释：执行状态——IDLE 时玩家可操作，EXECUTING 时行动执行中
  private executionState: 'IDLE' | 'EXECUTING' = 'IDLE'
  // 注释：模式栈——enterMode push，exitMode pop
  private modeStack: string[] = ['exploration']
  // 注释：实体字段别名（插件注册，如 status → status_effects）
  private fieldAliases: Record<string, string> = {}
  // 注释：当前选中角色（UI 层通过 bridge 同步；条件引擎 selected/target 根路径使用）
  private selectedCharacterId: string | null = null

  getContext(): GameContext {
    return {
      player: this.player,
      location: this.location,
      time: { ...this.time },
      // 注释：当前模式（模式栈栈顶）——条件引擎 game.mode 路径取值源（B1 修复）
      mode: this.getCurrentMode(),
      getEntity: (type: string, id: string) => entitySystem.get(type, id),
      selectedCharacterId: this.selectedCharacterId ?? undefined,
      fieldAliases: this.fieldAliases,
    }
  }

  // 注释：注册实体字段别名（供条件路径解析，如 status → status_effects）
  setFieldAliases(aliases: Record<string, string>): void {
    this.fieldAliases = { ...this.fieldAliases, ...aliases }
  }

  // 注释：同步 UI 选中角色到核心（条件引擎 selected/target 根路径）
  setSelectedCharacterId(charId: string | null): void {
    this.selectedCharacterId = charId
  }

  setPlayer(charId: string): void {
    this.player = entitySystem.get<CharacterEntity>('character', charId)
    if (!this.player) {
      throw new Error(`玩家角色 '${charId}' 不存在`)
    }
  }

  setLocation(location: LocationData): void {
    this.location = location
  }

  setTime(time: GameTimeData): void {
    this.time = { ...time }
  }

  async advanceTime(minutes: number): Promise<void> {
    if (minutes <= 0) return
    let remaining = minutes
    while (remaining > 0) {
      const minutesToNextHour = 60 - this.time.minute
      if (remaining < minutesToNextHour) {
        this.time.minute += remaining
        remaining = 0
      } else {
        this.time.minute = 0
        this.time.hour++
        remaining -= minutesToNextHour
        // 注释：payload 含 minute（2026-08-13 审计——文档声称 {hour, minute}，原缺 minute）
        await eventBus.emit('game:hour_changed', { hour: this.time.hour, minute: this.time.minute })

        if (this.time.hour === NIGHT_START_HOUR) {
          await eventBus.emit('game:night_start', { hour: this.time.hour })
        }

        if (this.time.hour >= 24) {
          this.time.hour -= 24
          this.time.day++
          // 注释：game:new_day payload 带 reason 字段
          // 'natural' = 自然睡眠/时间流逝，'forced' = 被动昏迷
          // forced 不触发每日菜单（bridge 监听 reason 判断）
          await eventBus.emit('game:new_day', { day: this.time.day, reason: 'natural' })
          if (this.time.day > DAYS_PER_MONTH) {
            this.time.day = 1
            this.time.month++
            if (this.time.month > MONTHS_PER_YEAR) {
              this.time.month = 1
              this.time.year++
            }
          }
        }
      }
    }
    // 注释：窗口结束事件——NPC AI 结算通道（npc-ai-system 监听）。
    // 通用机制（core 不认知具体消费方）：整段推进完成后的总分钟数，供
    // 按窗口做结算（erArk character_behavior 循环：每 NPC 按玩家行动窗口
    // realtime_settle.character_aotu_change_value，窗口 = 本次推进分钟数）。
    // 注意：逐小时事件（hour_changed/new_day）已先发完，本事件在窗口末尾发。
    await eventBus.emit('game:time_advanced', { minutes })
  }

  // 注释：到指定小时（0-23）的分钟数——跨天语义：当前已过该小时（含恰好等于）
  // → 到次日该小时（delta==0 → 24h，对应"正好在起床时刻入睡"睡到次日）
  minutesUntilHour(hour: number): number {
    const currentTotal = this.time.hour * 60 + this.time.minute
    const target = hour * 60
    let delta = target - currentTotal
    if (delta <= 0) delta += 24 * 60
    return delta
  }

  // 注释：推进时间到指定小时（跨天）——通用原语（睡眠等"睡到某时刻"指令用）。
  // 返回实际推进的分钟数（调用方用于结算窗口时长）
  async advanceToHour(hour: number): Promise<number> {
    const delta = this.minutesUntilHour(hour)
    await this.advanceTime(delta)
    return delta
  }

  // 注释：移动到目标地点——command-executor 的 move 指令调用
  // 注释：可达性检查由 map-system 插件的 getReachable() 完成
  // 注释：此方法只做移动 + 时间推进 + 事件发射
  async moveTo(targetLocationId: string, timeCost?: number): Promise<void> {
    if (!this.location) {
      throw new Error('moveTo 失败：当前地点未设置')
    }
    // 注释：目标存在性防护（2026-08-13 审计）——原实现目标不存在时仍 emit location:enter，
    // 消费方按目标 id 处理而实际位置未变（静默不一致）；时间也白推进
    const targetEntity = entitySystem.get('location', targetLocationId)
    if (!targetEntity) {
      errorReporter.report({
        source: 'game-context',
        severity: 'error',
        message: `moveTo 目标地点 '${targetLocationId}' 不存在，移动被拒绝`,
        suggestion: '检查地图数据（maps/places/）中的 place id；可先用 map planRoute 或旧 getReachable 校验可达性',
      })
      return
    }
    // 注释：timeCost 默认 5 分钟
    const cost = timeCost ?? 5
    // 注释：记录出发地——enter payload 带 from（跟随系统等按"同位置"判定的消费方用）
    const from = this.location.id
    // 注释：先 leave 后 enter，符合"离开→到达"直觉
    await eventBus.emit('location:leave', { from })
    await this.advanceTime(cost)
    this.location = targetEntity as unknown as LocationData
    await eventBus.emit('location:enter', { to: targetLocationId, from })
  }

  // 注释：设置执行状态——command-executor 调用
  setExecutionState(state: 'IDLE' | 'EXECUTING'): void {
    this.executionState = state
  }

  getExecutionState(): 'IDLE' | 'EXECUTING' {
    return this.executionState
  }

  // 注释：push 模式到栈——enter_mode effect / ctx.api.call('engine', 'enterMode', id)
  // 注释：模式栈由进入模式的系统负责调用 exitMode，引擎不自动 pop
  async enterMode(id: string): Promise<void> {
    this.modeStack.push(id)
    await eventBus.emit('game:mode_changed', { mode: id, action: 'enter' })
  }

  // 注释：pop 模式出栈
  async exitMode(): Promise<string | undefined> {
    const popped = this.modeStack.pop()
    if (popped) {
      await eventBus.emit('game:mode_changed', { mode: popped, action: 'exit' })
    } else {
      // 注释：空栈防护（2026-08-13 审计）——栈底 exploration 被 pop 是框架状态破坏信号，
      // 原静默（getCurrentMode 的 ?? 'exploration' 兜底掩盖）；恢复栈底 + 上报
      errorReporter.report({
        source: 'game-context',
        severity: 'error',
        message: 'exitMode 在模式栈为空时被调用（栈底 exploration 已丢失），已恢复栈底',
        suggestion: '检查是否有 exit_mode effect 与 enter_mode 不配对（AGENTS §29：进入模式的系统负责退出）',
      })
      this.modeStack.push('exploration')
    }
    return popped
  }

  getCurrentMode(): string {
    return this.modeStack[this.modeStack.length - 1] ?? 'exploration'
  }

  getModeStack(): string[] {
    return [...this.modeStack]
  }

  // 注释：供 bridge 调用——emit 事件的便捷方法
  async emit(event: string, payload?: any): Promise<void> {
    await eventBus.emit(event, payload)
  }

  // 注释：已完成的 scene（event/quest）ID 集合——存档持久化
  private completedScenes: Set<string> = new Set()

  addCompletedScene(id: string): void {
    this.completedScenes.add(id)
  }

  isCompleted(id: string): boolean {
    return this.completedScenes.has(id)
  }

  getCompletedScenes(): string[] {
    return Array.from(this.completedScenes)
  }

  setCompletedScenes(ids: string[]): void {
    this.completedScenes = new Set(ids)
  }

  reset(): void {
    this.player = null
    this.location = null
    this.time = { minute: 0, hour: 8, day: 1, month: 1, year: 1 }
    this.executionState = 'IDLE'
    this.modeStack = ['exploration']
    this.completedScenes.clear()
  }
}

export const gameContext = new GameContextManager()
