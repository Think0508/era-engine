// 注释：game-store 是 core GameContext 的 Vue 响应式镜像
// GameContext（core）是 source of truth，game-store 供 Vue 组件响应式读取
// 同步方向：core → Pinia（通过事件总线监听），Pinia → core（通过 bridge 调 core API）
// bridge 在 Task 5.15 实现，组件开发期间（Task 5.4-5.14）用 mock-data 填充

import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { CharacterEntity, LocationData, GameTimeData } from '../../core/types'
import type { LogDisplay } from '../../core/narrative-log'

// 注释：LogEntry 与 core narrative-log 的 LogEntry 对应（_display 复用 core LogDisplay，2026-08-23 收敛）
export interface LogEntry {
  id: string
  text: string
  type: string
  source?: string
  timestamp?: number
  interactive?: boolean
  consumed?: boolean
  payload?: any
  _display?: LogDisplay
}

// 注释：天气数据——Phase 5 占位，未来天气插件写入
interface WeatherData {
  name: string
  temperature: number
}

// 注释：CalendarConfig 与 mod-loader 的 CalendarConfig 对应
export interface CalendarConfig {
  month_names: string[]
  weekday_names: string[]
  hour_names?: string[]
}

// 注释：EquipmentSlot 与 inventory-system 的 EquipmentSlot 对应
export interface EquipmentSlot {
  id: string
  name: string
  category: string
}

const DEFAULT_TIME: GameTimeData = { minute: 0, hour: 8, day: 1, month: 1, year: 1 }
const DEFAULT_WEATHER: WeatherData = { name: '晴', temperature: 20 }
const MAX_LOG_ENTRIES = 1000

export const useGameStore = defineStore('game', () => {
  const player = ref<CharacterEntity | null>(null)
  const location = ref<LocationData | null>(null)
  const time = ref<GameTimeData>({ ...DEFAULT_TIME })
  const modeStack = ref<string[]>(['exploration'])
  const executionState = ref<'IDLE' | 'EXECUTING'>('IDLE')
  const timeStopActive = ref(false)
  const charactersAtLocation = ref<CharacterEntity[]>([])
  const narrativeLogEntries = ref<LogEntry[]>([])
  const historyLog = ref<LogEntry[]>([])
  const weather = ref<WeatherData>({ ...DEFAULT_WEATHER })
  const calendar = ref<CalendarConfig | null>(null)
  const equipmentSlots = ref<EquipmentSlot[]>([])

  // Getters
  const currentMode = computed(() => modeStack.value[modeStack.value.length - 1] ?? 'exploration')
  const isExecuting = computed(() => executionState.value === 'EXECUTING')
  const isIdle = computed(() => executionState.value === 'IDLE')

  // Actions
  function setPlayer(e: CharacterEntity | null) {
    player.value = e
  }
  function setLocation(loc: LocationData | null) {
    location.value = loc
  }
  function setTime(t: GameTimeData) {
    time.value = { ...t }
  }
  function pushMode(mode: string) {
    modeStack.value.push(mode)
  }
  function popMode(): string | undefined {
    return modeStack.value.pop()
  }
  // 注释：整体替换模式栈（读档后重置为 exploration，2026-08-14）
  function setModeStack(stack: string[]) {
    modeStack.value = [...stack]
  }
  function setExecutionState(s: 'IDLE' | 'EXECUTING') {
    executionState.value = s
  }
  function setTimeStopActive(v: boolean) {
    timeStopActive.value = v
  }
  function setCharactersAtLocation(chars: CharacterEntity[]) {
    charactersAtLocation.value = chars
  }
  function addLogEntry(entry: LogEntry) {
    narrativeLogEntries.value.push(entry)
    historyLog.value.push(entry)
    // 注释：historyLog 保留最近 5000 条（约 3000KB），超出时放弃最旧 2000 条保持空间
    // 不做分片/文件归档，因单条日志平均 < 1KB，5000 条对内存无压力
    // 如将来做跨会话历史持久化，可改为 IndexedDB 存储 + 按日期分片
    // 注释：自动淘汰——超过 MAX_LOG_ENTRIES 删最旧
    if (narrativeLogEntries.value.length > MAX_LOG_ENTRIES) {
      narrativeLogEntries.value = narrativeLogEntries.value.slice(-MAX_LOG_ENTRIES)
    }
    if (historyLog.value.length > 5000) {
      historyLog.value = historyLog.value.slice(-3000)
    }
  }
  function clearLogEntries() {
    narrativeLogEntries.value = []
  }
  function markLogConsumed(id: string) {
    const entry = narrativeLogEntries.value.find(e => e.id === id)
    if (entry) {
      entry.consumed = true
    }
  }
  function setWeather(w: WeatherData) {
    weather.value = { ...w }
  }
  function setCalendar(c: CalendarConfig | null) {
    calendar.value = c
  }
  function setEquipmentSlots(slots: EquipmentSlot[]) {
    equipmentSlots.value = slots
  }
  function reset() {
    player.value = null
    location.value = null
    time.value = { ...DEFAULT_TIME }
    modeStack.value = ['exploration']
    executionState.value = 'IDLE'
    timeStopActive.value = false
    charactersAtLocation.value = []
    narrativeLogEntries.value = []
    historyLog.value = []
    weather.value = { ...DEFAULT_WEATHER }
    // 模组级配置随会话清空（新游戏/读档会重新注入）
    calendar.value = null
    equipmentSlots.value = []
  }

  return {
    player,
    location,
    time,
    modeStack,
    executionState,
    timeStopActive,
    charactersAtLocation,
    narrativeLogEntries,
    historyLog,
    weather,
    calendar,
    equipmentSlots,
    currentMode,
    isExecuting,
    isIdle,
    setPlayer,
    setLocation,
    setTime,
    pushMode,
    popMode,
    setModeStack,
    setExecutionState,
    setTimeStopActive,
    setCharactersAtLocation,
    addLogEntry,
    clearLogEntries,
    markLogConsumed,
    setWeather,
    setCalendar,
    setEquipmentSlots,
    reset,
  }
})
