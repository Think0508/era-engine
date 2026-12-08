// 从 FullscreenOutput 抽出的推进状态机（行为逐位保持）：
// auto 连续显示 / click 等待 / typewriter 动画 / pause 计时停顿（期间点击可跳过）。
import { computed, ref } from 'vue'
import type { LogEntry } from '../stores/game-store'
import { isChoiceEntry } from '../utils/log-entry'

export interface LogCursorOptions {
  entries: () => LogEntry[]
  onDone?: () => void
}

export function useLogCursor(options: LogCursorOptions) {
  const cursor = ref(0)
  const waitingForClick = ref(false)
  const waitingForPause = ref(false)
  const typewriterBusy = ref(false)
  const allDone = ref(false)

  const visibleEntries = computed<LogEntry[]>(() =>
    options.entries().slice(0, cursor.value),
  )

  let pauseTimer: ReturnType<typeof setTimeout> | null = null

  function clearPauseTimer(): void {
    if (pauseTimer) {
      clearTimeout(pauseTimer)
      pauseTimer = null
    }
  }

  function startPauseWait(ms: number): void {
    waitingForPause.value = true
    clearPauseTimer()
    pauseTimer = setTimeout(() => {
      waitingForPause.value = false
      advance()
    }, ms)
  }

  function advance(): void {
    if (allDone.value || typewriterBusy.value || waitingForPause.value) return

    let i = cursor.value
    while (i < options.entries().length) {
      const entry = options.entries()[i]
      // 注释：choice 条目也作为断点，等待用户选择
      if (isChoiceEntry(entry)) {
        cursor.value = i + 1
        waitingForClick.value = true
        return
      }
      const trigger = entry._display?.trigger ?? 'auto'
      cursor.value = i + 1
      if (trigger === 'click') {
        waitingForClick.value = true
        return
      }
      if (entry._display?.display === 'typewriter') {
        typewriterBusy.value = true // 注释：等待 typewriter 动画播完才推进下一条
        return
      }
      // pause：本条显示完后自动暂停 N 毫秒再继续（trigger=auto 时生效）
      const pause = entry._display?.pause ?? 0
      if (pause > 0) {
        startPauseWait(pause)
        return
      }
      i++
    }
    allDone.value = true
  }

  function onTypewriterComplete(entry: LogEntry): void {
    typewriterBusy.value = false
    if (entry._display?.trigger === 'click') {
      waitingForClick.value = true
    } else if ((entry._display?.pause ?? 0) > 0) {
      startPauseWait(entry._display?.pause ?? 0)
    } else {
      advance()
    }
  }

  function handleClick(): void {
    // 注释：最新显示的条目是 choice 时忽略全局点击（用户必须选选项）
    const lastEntry = visibleEntries.value[visibleEntries.value.length - 1]
    if (lastEntry && isChoiceEntry(lastEntry)) return
    if (allDone.value) {
      options.onDone?.()
      return
    }
    // 注释：pause 等待期间点击 = 跳过剩余停顿立即继续
    if (waitingForPause.value) {
      waitingForPause.value = false
      clearPauseTimer()
      advance()
      return
    }
    if (waitingForClick.value) {
      waitingForClick.value = false
      advance()
    }
  }

  function start(): void {
    cursor.value = 0
    waitingForClick.value = false
    waitingForPause.value = false
    typewriterBusy.value = false
    allDone.value = false
    clearPauseTimer()
    advance()
  }

  function dispose(): void {
    clearPauseTimer()
  }

  return {
    cursor,
    waitingForClick,
    waitingForPause,
    typewriterBusy,
    allDone,
    visibleEntries,
    advance,
    onTypewriterComplete,
    handleClick,
    start,
    dispose,
  }
}
