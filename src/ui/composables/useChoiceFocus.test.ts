import { describe, it, expect, vi } from 'vitest'
import { ref } from 'vue'
import { useChoiceFocus } from './useChoiceFocus'
import type { LogEntry } from '../stores/game-store'

function entry(overrides: Partial<LogEntry> = {}): LogEntry {
  return {
    id: 'e1',
    text: '选择',
    type: 'dialogue_choice',
    interactive: true,
    payload: { choices: [{ text: 'A' }, { text: 'B' }, { text: 'C' }] },
    ...overrides,
  }
}

function key(k: string): KeyboardEvent {
  return { key: k, preventDefault: vi.fn() } as unknown as KeyboardEvent
}

describe('useChoiceFocus', () => {
  it('方向键循环移动焦点，回车触发 onSelect 并记录已选项', () => {
    const target = ref<LogEntry | undefined>(entry())
    const onSelect = vi.fn()
    const focus = useChoiceFocus({ targetEntry: () => target.value, onSelect })

    expect(focus.handleKeydown(key('ArrowDown'))).toBe(true)
    expect(focus.focusIndexFor('e1')).toBe(1)
    focus.handleKeydown(key('ArrowDown'))
    focus.handleKeydown(key('ArrowDown'))
    expect(focus.focusIndexFor('e1')).toBe(0) // 3 项循环

    expect(focus.handleKeydown(key('Enter'))).toBe(true)
    expect(onSelect).toHaveBeenCalledWith(target.value, 0)
    expect(focus.selectedIndexFor('e1')).toBe(0)
  })

  it('上/左键从 0 回绕到最后一项', () => {
    const focus = useChoiceFocus({ targetEntry: () => entry(), onSelect: vi.fn() })
    focus.handleKeydown(key('ArrowUp'))
    expect(focus.focusIndexFor('e1')).toBe(2)
    focus.handleKeydown(key('ArrowLeft'))
    expect(focus.focusIndexFor('e1')).toBe(1)
  })

  it('没有目标或目标没有选项时不处理', () => {
    const none = useChoiceFocus({ targetEntry: () => undefined, onSelect: vi.fn() })
    expect(none.handleKeydown(key('Enter'))).toBe(false)

    const empty = useChoiceFocus({
      targetEntry: () => entry({ payload: { choices: [] } }),
      onSelect: vi.fn(),
    })
    expect(empty.handleKeydown(key('Enter'))).toBe(false)
  })

  it('selectedIndexFor 在显式选择前为 null（历史回显不猜选项）', () => {
    const focus = useChoiceFocus({ targetEntry: () => entry(), onSelect: vi.fn() })
    expect(focus.selectedIndexFor('e1')).toBeNull()
  })

  it('select 越界索引不记录也不回调', () => {
    const onSelect = vi.fn()
    const focus = useChoiceFocus({ targetEntry: () => entry(), onSelect })
    focus.select(entry(), 9)
    expect(onSelect).not.toHaveBeenCalled()
    expect(focus.selectedIndexFor('e1')).toBeNull()
  })
})
