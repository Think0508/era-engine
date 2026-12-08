import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref } from 'vue'
import { useLogCursor } from './useLogCursor'
import type { LogEntry } from '../stores/game-store'

let counter = 0
function entry(overrides: Partial<LogEntry> = {}): LogEntry {
  return { id: `e${++counter}`, text: 't', type: 'system', ...overrides }
}

describe('useLogCursor', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('auto 条目连续推进到末尾', () => {
    const entries = ref([entry(), entry()])
    const { start, allDone, cursor } = useLogCursor({ entries: () => entries.value })
    start()
    expect(allDone.value).toBe(true)
    expect(cursor.value).toBe(2)
  })

  it('click 条目停住，handleClick 后继续', () => {
    const entries = ref([entry({ _display: { trigger: 'click' } }), entry()])
    const { start, waitingForClick, allDone, handleClick } = useLogCursor({ entries: () => entries.value })
    start()
    expect(waitingForClick.value).toBe(true)
    expect(allDone.value).toBe(false)
    handleClick()
    expect(allDone.value).toBe(true)
  })

  it('typewriter 条目等待播完回调', () => {
    const entries = ref([entry({ _display: { display: 'typewriter' } })])
    const { start, typewriterBusy, allDone, onTypewriterComplete } = useLogCursor({ entries: () => entries.value })
    start()
    expect(typewriterBusy.value).toBe(true)
    expect(allDone.value).toBe(false)
    onTypewriterComplete(entries.value[0])
    expect(allDone.value).toBe(true)
  })

  it('pause 计时到点自动继续', () => {
    const entries = ref([entry({ _display: { pause: 100 } }), entry()])
    const { start, waitingForPause, allDone } = useLogCursor({ entries: () => entries.value })
    start()
    expect(waitingForPause.value).toBe(true)
    vi.advanceTimersByTime(100)
    expect(allDone.value).toBe(true)
  })

  it('pause 等待期间点击立即继续（era autopage 惯例）', () => {
    const entries = ref([entry({ _display: { pause: 100 } }), entry()])
    const { start, waitingForPause, allDone, handleClick } = useLogCursor({ entries: () => entries.value })
    start()
    expect(waitingForPause.value).toBe(true)
    handleClick()
    expect(waitingForPause.value).toBe(false)
    expect(allDone.value).toBe(true)
  })

  it('choice 条目作为断点等待选择', () => {
    const entries = ref([entry({ type: 'dialogue_choice', interactive: true, payload: { choices: [{ text: 'A' }] } })])
    const { start, waitingForClick, allDone } = useLogCursor({ entries: () => entries.value })
    start()
    expect(waitingForClick.value).toBe(true)
    expect(allDone.value).toBe(false)
  })

  it('全部完成后 handleClick 触发 onDone', () => {
    const onDone = vi.fn()
    const { start, handleClick } = useLogCursor({ entries: () => [], onDone })
    start()
    handleClick()
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('visibleEntries 只包含 cursor 之前已显示的条目', () => {
    const entries = ref([entry(), entry({ _display: { trigger: 'click' } }), entry()])
    const { start, visibleEntries } = useLogCursor({ entries: () => entries.value })
    start()
    expect(visibleEntries.value).toHaveLength(2)
  })

  it('dispose 清理 pause 计时器（卸载后不再推进）', () => {
    const entries = ref([entry({ _display: { pause: 100 } }), entry()])
    const { start, dispose, allDone } = useLogCursor({ entries: () => entries.value })
    start()
    dispose()
    vi.advanceTimersByTime(100)
    expect(allDone.value).toBe(false)
  })
})
