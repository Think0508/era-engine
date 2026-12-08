// choice 条目的焦点 / 已选项记忆 / 键盘导航——NarrativeLog 与 FullscreenOutput 共用。
// 外壳只决定「哪条 entry 是当前目标」和「选中后做什么」。
import { ref } from 'vue'
import type { LogEntry } from '../stores/game-store'
import { getChoices } from '../utils/log-entry'

export interface ChoiceFocusOptions {
  /** 当前可操作的 choice entry（无则返回 undefined） */
  targetEntry: () => LogEntry | undefined
  /** 玩家确认选项后回调（index 已按该 entry 的选项列表解析） */
  onSelect: (entry: LogEntry, index: number) => void | Promise<void>
}

export function useChoiceFocus(options: ChoiceFocusOptions) {
  // 注释：focusMap = 导航焦点（默认 0）；selectedMap 只记录玩家显式选择过的索引，
  // 用于 consumed 后回显「已选项」——没有记录时保持 null，不回显猜测值。
  const focusMap = ref<Record<string, number>>({})
  const selectedMap = ref<Record<string, number>>({})

  function focusIndexFor(id: string): number {
    return focusMap.value[id] ?? 0
  }

  function selectedIndexFor(id: string): number | null {
    return selectedMap.value[id] ?? null
  }

  function setFocus(entryId: string, index: number): void {
    focusMap.value[entryId] = index
  }

  function select(entry: LogEntry, index: number): void {
    const choices = getChoices(entry)
    if (index < 0 || index >= choices.length) return
    setFocus(entry.id, index)
    selectedMap.value[entry.id] = index
    void options.onSelect(entry, index)
  }

  // 注释：方向键移动焦点，回车确认；返回是否处理了按键。
  function handleKeydown(e: KeyboardEvent): boolean {
    const entry = options.targetEntry()
    if (!entry) return false
    const choices = getChoices(entry)
    if (choices.length === 0) return false

    const current = focusIndexFor(entry.id)
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault()
      setFocus(entry.id, (current + 1) % choices.length)
      return true
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault()
      setFocus(entry.id, (current - 1 + choices.length) % choices.length)
      return true
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      select(entry, current)
      return true
    }
    return false
  }

  return {
    focusMap,
    selectedMap,
    focusIndexFor,
    selectedIndexFor,
    setFocus,
    select,
    handleKeydown,
  }
}
