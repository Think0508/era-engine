# 日志渲染统一（工作流 B）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `NarrativeLog` / `FullscreenOutput` / `FullscreenHistory` 三份重复的条目渲染收敛为单一 `LogEntryBody`，把 choice 焦点与游标推进抽成可单测的组合式函数，并消灭三份 type→颜色映射。

**Architecture:** 单条 entry 的展示（普通文本 / typewriter / choice / map / 点击提示）只存在于 `LogEntryBody.vue`；`useLogCursor` 负责 output 模式的推进状态机（auto / click / typewriter / pause）；`useChoiceFocus` 负责每条的焦点与已选项记忆，并提供共享的键盘导航。三个父组件退化为外壳：滚动列表、游标推进、只读列表。

**Tech Stack:** Vue 3 + TypeScript + Pinia + Vitest（无组件挂载测试；组合式函数在 node/happy-dom 下直接单测）。

## Global Constraints

- 遵守 `AGENTS.md` 三层铁律：`src/ui` 不直接 import `src/plugins`；属性名不硬编码；错误必须 `errorReporter.report(...)`。
- 行为保持：不改 output 模式的 auto/click/pause 交互节奏，不改 `LogEntry` 数据模型与日志写入方。
- 不引入新依赖（`@vue/test-utils` 也不引入——本计划不挂载组件）。
- 每个外壳的差异必须由 props/事件表达，禁止在共享组件里写 `v-if="isFullscreen"` 式内部分支。
- 统一交互事件：`choice(index)`、`focus(index)`、`consume`、`typewriter-complete`。
  （`move(targetId)` / `cancel` 本计划不声明：`MapView` 目前自持导航、内部直接调用 map API，
  没有任何外壳消费这两个事件；为它造死事件违反 YAGNI。若将来 MapView 改为发事件，
  再在 `LogEntryBody` 转发。）
- 每个任务只 `git add` 本任务涉及的文件；工作区若有无关改动，不得回滚或顺手整理。
- 每个任务结束跑对应测试；文档任务后跑 `npm run typecheck`；最后跑全量 `npm test` 与 `npm run build`。

## 文件结构

| 文件 | 责任 |
|------|------|
| `src/ui/utils/log-entry.ts`（新建） | entry 类型判定与 choice 数据提取的纯函数 |
| `src/ui/utils/log-style.ts`（新建） | type → CSS class 的唯一映射 |
| `src/ui/composables/useChoiceFocus.ts`（新建） | 每条 choice 的焦点/已选项 + 共享键盘导航 |
| `src/ui/composables/useLogCursor.ts`（新建） | output 模式的推进状态机 |
| `src/ui/components/LogEntryBody.vue`（新建） | 单条 entry 的唯一展示实现 |
| `src/ui/components/NarrativeLog.vue`（改造） | 滚动列表外壳 |
| `src/ui/components/FullscreenOutput.vue`（改造） | 游标推进 + 完成回调外壳 |
| `src/ui/components/FullscreenHistory.vue`（改造） | 只读列表外壳 |
| `docs/developer-handbook.md` / `docs/dialogue-format.md` / `docs/instruction-to-narrative.md` | 同步唯一权威描述 |
| `docs/superpowers/specs/2026-12-08-remaining-structural-work.md` | 完成后更新状态表 |

---

### Task 1: entry 判定与 choice 数据提取

**Files:**
- Create: `src/ui/utils/log-entry.ts`
- Test: `src/ui/utils/log-entry.test.ts`

**Interfaces:**
- Produces: `isChoiceEntry(entry: LogEntry): boolean`、`getChoices(entry: LogEntry): { text: string; next?: string }[]`、`isPendingChoice(entry: LogEntry): boolean`

- [ ] **Step 1: Write the failing test**

```ts
// src/ui/utils/log-entry.test.ts
import { describe, it, expect } from 'vitest'
import { isChoiceEntry, getChoices, isPendingChoice } from './log-entry'
import type { LogEntry } from '../stores/game-store'

function entry(overrides: Partial<LogEntry> = {}): LogEntry {
  return { id: 'e1', text: 't', type: 'system', ...overrides }
}

describe('isChoiceEntry', () => {
  it('choice 与 dialogue_choice 为 true，其他类型 false', () => {
    expect(isChoiceEntry(entry({ type: 'choice' }))).toBe(true)
    expect(isChoiceEntry(entry({ type: 'dialogue_choice' }))).toBe(true)
    expect(isChoiceEntry(entry({ type: 'system' }))).toBe(false)
  })
})

describe('getChoices', () => {
  it('返回 payload.choices；无 payload 时返回空数组', () => {
    const choices = [{ text: 'A' }, { text: 'B', next: 'n1' }]
    expect(getChoices(entry({ type: 'choice', payload: { choices } }))).toEqual(choices)
    expect(getChoices(entry({ type: 'choice' }))).toEqual([])
  })
})

describe('isPendingChoice', () => {
  it('只有 interactive 且未 consumed 的 choice 才算待选', () => {
    expect(isPendingChoice(entry({ type: 'choice', interactive: true }))).toBe(true)
    expect(isPendingChoice(entry({ type: 'choice', interactive: true, consumed: true }))).toBe(false)
    expect(isPendingChoice(entry({ type: 'choice' }))).toBe(false)
    expect(isPendingChoice(entry({ type: 'system', interactive: true }))).toBe(false)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/ui/utils/log-entry.test.ts`
Expected: FAIL — 无法解析 `./log-entry`（模块不存在）。

- [ ] **Step 3: Write minimal implementation**

```ts
// src/ui/utils/log-entry.ts
// 日志 entry 的纯函数判定——三个渲染外壳与组合式函数共用，禁止各写一份。
import type { LogEntry } from '../stores/game-store'

export function isChoiceEntry(entry: LogEntry): boolean {
  return entry.type === 'choice' || entry.type === 'dialogue_choice'
}

export function getChoices(entry: LogEntry): { text: string; next?: string }[] {
  return entry.payload?.choices ?? []
}

// 注释：待选 = 可交互且尚未消费。键盘目标与选项交互都只认这一种。
export function isPendingChoice(entry: LogEntry): boolean {
  return isChoiceEntry(entry) && entry.interactive === true && entry.consumed !== true
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/ui/utils/log-entry.test.ts`
Expected: PASS（3 个 describe / 5 条断言全绿）。

- [ ] **Step 5: Commit**

```bash
git add src/ui/utils/log-entry.ts src/ui/utils/log-entry.test.ts
git commit -m "refactor(ui): 抽出日志 entry 判定与 choice 提取纯函数"
```

---

### Task 2: type→样式唯一映射

**Files:**
- Create: `src/ui/utils/log-style.ts`
- Test: `src/ui/utils/log-style.test.ts`

**Interfaces:**
- Produces: `logTypeClass(type: string): string`（返回 `log-type-*` class；未知类型返回空串，由 `LogEntryBody` 的基础样式兜底）

- [ ] **Step 1: Write the failing test**

```ts
// src/ui/utils/log-style.test.ts
import { describe, it, expect } from 'vitest'
import { logTypeClass } from './log-style'

describe('logTypeClass', () => {
  it('已登记类型映射到唯一 class（合并三个旧组件的并集，含 skill）', () => {
    expect(logTypeClass('system')).toBe('log-type-system')
    expect(logTypeClass('combat')).toBe('log-type-combat')
    expect(logTypeClass('dialogue')).toBe('log-type-dialogue')
    expect(logTypeClass('movement')).toBe('log-type-movement')
    expect(logTypeClass('item')).toBe('log-type-item')
    expect(logTypeClass('quest')).toBe('log-type-quest')
    expect(logTypeClass('skill')).toBe('log-type-skill')
  })

  it('未知类型返回空串（基础样式兜底）', () => {
    expect(logTypeClass('unknown')).toBe('')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/ui/utils/log-style.test.ts`
Expected: FAIL — 无法解析 `./log-style`。

- [ ] **Step 3: Write minimal implementation**

```ts
// src/ui/utils/log-style.ts
// type → 展示样式的唯一映射（原 NarrativeLog / FullscreenOutput / FullscreenHistory 各一份）。
// class 对应的颜色规则只存在于 LogEntryBody.vue 的 scoped style。
const LOG_TYPE_CLASSES: Record<string, string> = {
  system: 'log-type-system',
  combat: 'log-type-combat',
  dialogue: 'log-type-dialogue',
  movement: 'log-type-movement',
  item: 'log-type-item',
  quest: 'log-type-quest',
  skill: 'log-type-skill',
}

export function logTypeClass(type: string): string {
  return LOG_TYPE_CLASSES[type] ?? ''
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/ui/utils/log-style.test.ts`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add src/ui/utils/log-style.ts src/ui/utils/log-style.test.ts
git commit -m "refactor(ui): 收敛日志 type→样式映射为唯一来源"
```

---

### Task 3: useChoiceFocus（焦点 / 已选项 / 键盘导航）

**Files:**
- Create: `src/ui/composables/useChoiceFocus.ts`
- Test: `src/ui/composables/useChoiceFocus.test.ts`

**Interfaces:**
- Consumes: `isChoiceEntry` / `getChoices`（Task 1）
- Produces:
  - `useChoiceFocus(options: { targetEntry: () => LogEntry | undefined; onSelect: (entry: LogEntry, index: number) => void | Promise<void> })`
  - 返回 `focusMap`、`selectedMap`、`focusIndexFor(id): number`、`selectedIndexFor(id): number | null`、`setFocus(id, index)`、`select(entry, index)`、`handleKeydown(e): boolean`

- [ ] **Step 1: Write the failing test**

```ts
// src/ui/composables/useChoiceFocus.test.ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/ui/composables/useChoiceFocus.test.ts`
Expected: FAIL — 无法解析 `./useChoiceFocus`。

- [ ] **Step 3: Write minimal implementation**

```ts
// src/ui/composables/useChoiceFocus.ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/ui/composables/useChoiceFocus.test.ts`
Expected: PASS（5 个 it）。

- [ ] **Step 5: Commit**

```bash
git add src/ui/composables/useChoiceFocus.ts src/ui/composables/useChoiceFocus.test.ts
git commit -m "refactor(ui): 抽出 useChoiceFocus 统一选项焦点与键盘导航"
```

---

### Task 4: useLogCursor（output 推进状态机）

**Files:**
- Create: `src/ui/composables/useLogCursor.ts`
- Test: `src/ui/composables/useLogCursor.test.ts`

**Interfaces:**
- Consumes: `isChoiceEntry`（Task 1）
- Produces:
  - `useLogCursor(options: { entries: () => LogEntry[]; onDone?: () => void })`
  - 返回 `cursor`、`waitingForClick`、`waitingForPause`、`typewriterBusy`、`allDone`（均为 `Ref`）、`visibleEntries`（`ComputedRef<LogEntry[]>`）、`advance()`、`onTypewriterComplete(entry)`、`handleClick()`、`start()`、`dispose()`

- [ ] **Step 1: Write the failing test**

```ts
// src/ui/composables/useLogCursor.test.ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/ui/composables/useLogCursor.test.ts`
Expected: FAIL — 无法解析 `./useLogCursor`。

- [ ] **Step 3: Write minimal implementation**

```ts
// src/ui/composables/useLogCursor.ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/ui/composables/useLogCursor.test.ts`
Expected: PASS（9 个 it）。

- [ ] **Step 5: Commit**

```bash
git add src/ui/composables/useLogCursor.ts src/ui/composables/useLogCursor.test.ts
git commit -m "refactor(ui): 抽出 useLogCursor 推进状态机"
```

---

### Task 5: LogEntryBody（单条 entry 的唯一展示）

**Files:**
- Create: `src/ui/components/LogEntryBody.vue`

**Interfaces:**
- Consumes: `isChoiceEntry` / `getChoices`（Task 1）、`logTypeClass`（Task 2）
- Produces（供 Task 6-8 使用）:
  - props：`entry: LogEntry`、`focusedIndex?: number | null`（默认 0）、`readonly?: boolean`（默认 false）、`clickHint?: boolean`（默认 true）
  - emits：`choice(index: number)`、`focus(index: number)`、`consume()`、`typewriter-complete()`

**为什么没有组件挂载测试：** 仓库没有安装 `@vue/test-utils`，`vitest.config.ts` 也没挂 `@vitejs/plugin-vue`；spec 的验收只要求组合式函数单测。本组件的分支逻辑全部是把 Task 1-4 的纯函数/组合式函数接到模板上，行为由外壳任务的 typecheck 与全量测试兜底。

- [ ] **Step 1: Write the component**

```vue
<!-- src/ui/components/LogEntryBody.vue -->
// 注释：LogEntryBody —— 单条日志条目的唯一展示实现
// NarrativeLog / FullscreenOutput / FullscreenHistory 三个外壳共用：
// 普通文本（含 typewriter）/ choice / map / 点击继续提示都在这里，
// 外壳只负责列表、游标推进与键盘焦点策略。
// readonly=true 时退化为静态展示（历史列表）：不播动画、选项不可点、map 显示文本。

<script setup lang="ts">
import { computed } from 'vue'
import type { LogEntry } from '../stores/game-store'
import FormattedText from './FormattedText.vue'
import TypewriterText from './TypewriterText.vue'
import MapView from './MapView.vue'
import { toCssColor } from '../utils/color'
import { displaySizeToCss } from '../utils/display-style'
import { getChoices, isChoiceEntry } from '../utils/log-entry'
import { logTypeClass } from '../utils/log-style'

const props = withDefaults(defineProps<{
  entry: LogEntry
  /** choice 焦点/已选项索引；null = 没有选择记录（不回显猜测的选项） */
  focusedIndex?: number | null
  /** 历史列表等只读外壳：静态展示，不交互不播动画 */
  readonly?: boolean
  /** 是否渲染「▼ 点击继续」提示（全屏 output 整屏可点，不需要） */
  clickHint?: boolean
}>(), {
  focusedIndex: 0,
  readonly: false,
  clickHint: true,
})

const emit = defineEmits<{
  (e: 'choice', index: number): void
  (e: 'focus', index: number): void
  (e: 'consume'): void
  (e: 'typewriter-complete'): void
}>()

const isChoice = computed(() => isChoiceEntry(props.entry))
const choices = computed(() => getChoices(props.entry))
const choiceInteractive = computed(() =>
  !props.readonly && props.entry.interactive === true && props.entry.consumed !== true,
)
const mapInteractive = computed(() =>
  !props.readonly && props.entry.interactive === true && props.entry.consumed !== true,
)
const useTypewriter = computed(() =>
  !props.readonly && props.entry._display?.display === 'typewriter',
)
const showClickHint = computed(() =>
  props.clickHint && !props.readonly &&
  props.entry._display?.trigger === 'click' && props.entry.consumed !== true,
)
const chosenText = computed(() => {
  if (props.focusedIndex == null) return props.entry.text
  return choices.value[props.focusedIndex]?.text ?? props.entry.text
})

function onChoiceClick(index: number, event: MouseEvent): void {
  if (!choiceInteractive.value) return
  event.stopPropagation()
  emit('choice', index)
}

function onChoiceHover(index: number): void {
  if (choiceInteractive.value) emit('focus', index)
}
</script>

<template>
  <div
    class="log-entry"
    :class="logTypeClass(entry.type)"
    :data-display="entry._display ? JSON.stringify(entry._display) : ''"
  >
    <!-- choice：已消费回显已选项；未消费渲染选项列表 -->
    <template v-if="isChoice">
      <div v-if="entry.consumed" class="chosen-text">> {{ chosenText }}</div>
      <div v-else class="choice-list">
        <div
          v-for="(choice, idx) in choices"
          :key="idx"
          class="choice-item"
          :class="{ focused: choiceInteractive && idx === (focusedIndex ?? 0), selectable: choiceInteractive }"
          @click="onChoiceClick(idx, $event)"
          @mouseover="onChoiceHover(idx)"
        >
          > {{ choice.text }}
        </div>
      </div>
    </template>

    <!-- map：可交互时渲染地图，否则显示文本 -->
    <template v-else-if="entry.type === 'map'">
      <div v-if="mapInteractive" class="map-entry" @click.stop>
        <MapView />
      </div>
      <FormattedText v-else :text="entry.text" />
    </template>

    <!-- 普通文本 -->
    <template v-else>
      <template v-if="useTypewriter">
        <span :style="{ color: entry._display?.color ? toCssColor(entry._display.color) : undefined, fontFamily: entry._display?.font, fontSize: displaySizeToCss(entry._display?.size) }">
          <TypewriterText
            :text="entry.text"
            :speed="entry._display?.speed ?? 60"
            @complete="emit('typewriter-complete')"
          />
        </span>
      </template>
      <FormattedText
        v-else
        :text="entry.text"
        :color="entry._display?.color"
        :font="entry._display?.font"
        :size="displaySizeToCss(entry._display?.size)"
      />
      <span v-if="showClickHint" class="click-hint" @click.stop="emit('consume')">▼ 点击继续</span>
    </template>
  </div>
</template>

<style scoped>
.log-entry {
  margin-bottom: var(--log-entry-gap, var(--gap-medium));
  line-height: var(--log-entry-line-height, 1.8);
  white-space: pre-wrap;
  word-break: break-word;
}

/* 注释：type → 颜色的唯一映射（class 名由 utils/log-style.ts 产出） */
.log-type-system { color: var(--color-text-secondary); }
.log-type-combat { color: var(--color-danger); }
.log-type-dialogue { color: var(--color-text); font-style: italic; }
.log-type-movement { color: var(--color-text-secondary); }
.log-type-item { color: var(--color-success); }
.log-type-quest { color: var(--color-warning); }
.log-type-skill { color: var(--color-secondary); }

.choice-list { margin: var(--gap-small) 0; }

.choice-item {
  padding: var(--gap-small);
  border-radius: var(--radius-button);
  color: var(--color-text);
}

.choice-item.selectable { cursor: pointer; }

.choice-item.selectable:hover,
.choice-item.focused {
  background-color: var(--color-primary);
  color: var(--color-surface);
}

.chosen-text {
  padding: var(--gap-small);
  color: var(--color-text-secondary);
  font-style: italic;
}

.click-hint {
  display: inline-block;
  margin-left: var(--gap-small);
  font-size: 0.65rem;
  color: var(--color-text-secondary);
  cursor: pointer;
  animation: pulse 1.5s ease-in-out infinite;
  user-select: none;
}

@keyframes pulse {
  50% { opacity: 0.4; }
}

.map-entry { margin: var(--gap-small) 0; }
</style>
```

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: PASS（新组件暂无消费方，但 SFC 类型检查覆盖模板）。

- [ ] **Step 3: Commit**

```bash
git add src/ui/components/LogEntryBody.vue
git commit -m "refactor(ui): 新增 LogEntryBody 统一单条日志渲染"
```

---

### Task 6: NarrativeLog 退化为滚动列表外壳

**Files:**
- Modify: `src/ui/components/NarrativeLog.vue`（整体替换，现 265 行 → 约 100 行）

**Interfaces:**
- Consumes: `LogEntryBody`（Task 5）、`useChoiceFocus`（Task 3）、`isPendingChoice`（Task 1）
- 保留现有 store 行为：`displayMode=clear` 时 EXECUTING 清空、scroll 模式自动滚底

- [ ] **Step 1: Replace the component**

```vue
<!-- src/ui/components/NarrativeLog.vue -->
// 注释：NarrativeLog 叙事日志组件（滚动列表外壳）
// 从 game-store 读取 narrativeLogEntries；从 ui-store 读取 displayMode（scroll/clear）
// scroll 模式：新条目追加底部 + 自动滚动
// clear 模式：每次 executionState 变 EXECUTING 时清空，新条目独占显示
// 单条条目的展示（文本/typewriter/choice/map/点击提示）统一由 LogEntryBody 负责

<script setup lang="ts">
import { ref, watch, nextTick } from 'vue'
import { useGameStore, type LogEntry } from '../stores/game-store'
import { useUIStore } from '../stores/ui-store'
import LogEntryBody from './LogEntryBody.vue'
import { useChoiceFocus } from '../composables/useChoiceFocus'
import { isPendingChoice } from '../utils/log-entry'
import { eventBus } from '../../core/event-bus'

const gameStore = useGameStore()
const uiStore = useUIStore()

const logContainer = ref<HTMLElement | null>(null)

// 注释：displayMode=clear 时，EXECUTING 开始清空日志
watch(() => gameStore.executionState, (state) => {
  if (uiStore.displayMode === 'clear' && state === 'EXECUTING') {
    gameStore.clearLogEntries()
  }
})

// 注释：新条目时自动滚动到底部（scroll 模式）
watch(() => gameStore.narrativeLogEntries.length, async () => {
  if (uiStore.displayMode === 'scroll') {
    await nextTick()
    if (logContainer.value) {
      logContainer.value.scrollTop = logContainer.value.scrollHeight
    }
  }
})

// 注释：键盘目标 = 最新的待选 choice；选择后通知对话系统推进
const choiceFocus = useChoiceFocus({
  targetEntry: () => [...gameStore.narrativeLogEntries].reverse().find(isPendingChoice),
  onSelect: async (entry, index) => {
    gameStore.markLogConsumed(entry.id)
    await eventBus.emit('dialogue:select', { entryId: entry.id, index })
  },
})

// 注释：consumed 的 choice 回显已选项；没有选择记录时 LogEntryBody 退回 entry.text
function choiceIndexFor(entry: LogEntry): number | null {
  return entry.consumed
    ? choiceFocus.selectedIndexFor(entry.id)
    : choiceFocus.focusIndexFor(entry.id)
}

// 注释：typewriter 完成（非 click 条目）即视为已消费
function onTypewriterComplete(entry: LogEntry): void {
  if (entry._display?.trigger !== 'click') {
    gameStore.markLogConsumed(entry.id)
  }
}
</script>

<template>
  <div
    ref="logContainer"
    class="narrative-log"
    tabindex="0"
    @keydown="choiceFocus.handleKeydown"
  >
    <LogEntryBody
      v-for="entry in gameStore.narrativeLogEntries"
      :key="entry.id"
      :entry="entry"
      :focused-index="choiceIndexFor(entry)"
      @choice="(idx) => choiceFocus.select(entry, idx)"
      @focus="(idx) => choiceFocus.setFocus(entry.id, idx)"
      @consume="gameStore.markLogConsumed(entry.id)"
      @typewriter-complete="onTypewriterComplete(entry)"
    />
  </div>
</template>

<style scoped>
.narrative-log {
  height: 100%;
  overflow-y: auto;
  padding: var(--gap-small);
  font-family: var(--font-body);
  font-size: var(--font-size-base);
  color: var(--color-text);
  outline: none;
  /* 注释：滚动列表比全屏流更紧凑 */
  --log-entry-gap: var(--gap-small);
  --log-entry-line-height: 1.6;
}
</style>
```

- [ ] **Step 2: Verify no stale imports / duplicate mapping remain in the shell**

Run: `rg "FormattedText|TypewriterText|MapView|log-type-|output-type-|hist-type-" src/ui/components/NarrativeLog.vue`
Expected: 无输出。

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: PASS。

- [ ] **Step 4: Commit**

```bash
git add src/ui/components/NarrativeLog.vue
git commit -m "refactor(ui): NarrativeLog 退化为滚动列表外壳"
```

---

### Task 7: FullscreenOutput 退化为游标推进外壳

**Files:**
- Modify: `src/ui/components/FullscreenOutput.vue`（整体替换，现 321 行 → 约 130 行）

**Interfaces:**
- Consumes: `LogEntryBody`（Task 5）、`useLogCursor`（Task 4）、`useChoiceFocus`（Task 3）、`isPendingChoice`（Task 1）
- 行为保持：`start()` 在 mounted、`dispose()` 在 unmount、cursor 变化自动滚底、choice 选择后 await `dialogue:select` 再 `advance()`

- [ ] **Step 1: Replace the component**

```vue
<!-- src/ui/components/FullscreenOutput.vue -->
// 注释：FullscreenOutput —— 全屏输出外壳：游标推进 + 完成回调
// auto 条目自动连续显示，click 条目需点击推进，typewriter 等动画播完，pause 计时停顿
// 单条条目展示统一由 LogEntryBody 负责

<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useGameStore, type LogEntry } from '../stores/game-store'
import LogEntryBody from './LogEntryBody.vue'
import { useLogCursor } from '../composables/useLogCursor'
import { useChoiceFocus } from '../composables/useChoiceFocus'
import { isPendingChoice } from '../utils/log-entry'
import { eventBus } from '../../core/event-bus'

const gameStore = useGameStore()
const emit = defineEmits<{ (e: 'done'): void }>()

const outputRef = ref<HTMLElement | null>(null)
const scrollRef = ref<HTMLElement | null>(null)

const {
  cursor,
  visibleEntries,
  advance,
  onTypewriterComplete,
  handleClick,
  start,
  dispose,
} = useLogCursor({
  entries: () => gameStore.narrativeLogEntries,
  onDone: () => emit('done'),
})

// 注释：键盘目标 = 当前可见的最后一条待选 choice
const choiceFocus = useChoiceFocus({
  targetEntry: () => {
    const last = visibleEntries.value[visibleEntries.value.length - 1]
    return last && isPendingChoice(last) ? last : undefined
  },
  onSelect: async (entry, index) => {
    gameStore.markLogConsumed(entry.id)
    // 注释：通知对话系统推进并等待渲染完成（handler await renderNode）——
    // 之后 advance() 才能看到新写入的对话行（否则新行在 cursor 之后不可见）
    await eventBus.emit('dialogue:select', { entryId: entry.id, index })
    advance()
  },
})

function choiceIndexFor(entry: LogEntry): number | null {
  return entry.consumed
    ? choiceFocus.selectedIndexFor(entry.id)
    : choiceFocus.focusIndexFor(entry.id)
}

// 注释：自动滚动到底部
watch(cursor, async () => {
  await nextTick()
  if (scrollRef.value) {
    scrollRef.value.scrollTop = scrollRef.value.scrollHeight
  }
})

onMounted(() => {
  start()
  // 注释：自动获取焦点以接收键盘事件
  outputRef.value?.focus()
})

// 注释：卸载时清理计时暂停（防泄漏/跨场景触发）
onBeforeUnmount(() => {
  dispose()
})
</script>

<template>
  <div
    ref="outputRef"
    class="fullscreen-output"
    tabindex="0"
    @click="handleClick"
    @keydown="choiceFocus.handleKeydown"
  >
    <div ref="scrollRef" class="output-scroll">
      <LogEntryBody
        v-for="entry in visibleEntries"
        :key="entry.id"
        :entry="entry"
        :focused-index="choiceIndexFor(entry)"
        :click-hint="false"
        @choice="(idx) => choiceFocus.select(entry, idx)"
        @focus="(idx) => choiceFocus.setFocus(entry.id, idx)"
        @typewriter-complete="onTypewriterComplete(entry)"
      />
    </div>
  </div>
</template>

<style scoped>
.fullscreen-output {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: var(--color-background);
  color: var(--color-text);
  font-family: var(--font-body);
  font-size: var(--font-size-base);
  cursor: pointer;
  z-index: 200;
  display: flex;
  flex-direction: column;
}

.output-scroll {
  flex: 1;
  overflow-y: auto;
  padding: var(--gap-large);
  max-width: 800px;
  width: 100%;
  margin: 0 auto;
}
</style>
```

- [ ] **Step 2: Verify no stale imports / duplicate mapping remain in the shell**

Run: `rg "FormattedText|TypewriterText|MapView|log-type-|output-type-|hist-type-" src/ui/components/FullscreenOutput.vue`
Expected: 无输出。

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: PASS。

- [ ] **Step 4: Commit**

```bash
git add src/ui/components/FullscreenOutput.vue
git commit -m "refactor(ui): FullscreenOutput 退化为游标推进外壳"
```

---

### Task 8: FullscreenHistory 退化为只读列表外壳

**Files:**
- Modify: `src/ui/components/FullscreenHistory.vue`（现 79 行 → 约 60 行）

**Interfaces:**
- Consumes: `LogEntryBody`（Task 5），以 `readonly` + `:focused-index="null"` 使用
- 保留现有 overlay 布局与点击退出行为

- [ ] **Step 1: Replace the component**

```vue
<!-- src/ui/components/FullscreenHistory.vue -->
// 注释：FullscreenHistory — 全屏历史日志（只读列表外壳）

<script setup lang="ts">
import { computed } from 'vue'
import { useGameStore } from '../stores/game-store'
import LogEntryBody from './LogEntryBody.vue'

const gameStore = useGameStore()
const emit = defineEmits<{ (e: 'done'): void }>()

// 注释：historyLog 在超过上限时会被整体重新赋值——必须用 computed 保持响应式引用
const entries = computed(() => gameStore.historyLog)
</script>

<template>
  <div class="fullscreen-history" @click="emit('done')">
    <div class="history-scroll">
      <LogEntryBody
        v-for="entry in entries"
        :key="entry.id"
        :entry="entry"
        :focused-index="null"
        readonly
      />
      <div v-if="entries.length === 0" class="empty-hint">（无日志记录）</div>
    </div>
  </div>
</template>

<style scoped>
.fullscreen-history {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: var(--color-background);
  color: var(--color-text);
  font-family: var(--font-body);
  font-size: var(--font-size-base);
  cursor: pointer;
  z-index: 200;
  display: flex;
  flex-direction: column;
}

.history-scroll {
  flex: 1;
  overflow-y: auto;
  padding: var(--gap-large);
  max-width: 800px;
  width: 100%;
  margin: 0 auto;
}

.empty-hint {
  color: var(--color-text-secondary);
  text-align: center;
  padding: var(--gap-large);
}
</style>
```

- [ ] **Step 2: Verify no stale imports / duplicate mapping remain in the shell**

Run: `rg "FormattedText|TypewriterText|MapView|log-type-|output-type-|hist-type-" src/ui/components/FullscreenHistory.vue`
Expected: 无输出。

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: PASS。

- [ ] **Step 4: Commit**

```bash
git add src/ui/components/FullscreenHistory.vue
git commit -m "refactor(ui): FullscreenHistory 退化为只读列表外壳"
```

---

### Task 9: 同步唯一权威文档

**Files:**
- Modify: `docs/developer-handbook.md`（「日志渲染双组件」整节，约 98-112 行）
- Modify: `docs/dialogue-format.md`（十、渲染层实现要点第 2 条）
- Modify: `docs/instruction-to-narrative.md`（「文字渲染到哪里」末段）

- [ ] **Step 1: Replace the developer-handbook section**

把 `docs/developer-handbook.md` 中从 `## 日志渲染双组件` 到 `两个组件都在 src/ui/components/ 下：...` 的整段替换为：

```markdown
## 日志渲染：单一 LogEntryBody + 三个外壳

三条渲染管线共用同一数据源（`gameStore.narrativeLogEntries` / `historyLog`）：

| 外壳 | 何时显示 | 角色 |
|------|----------|------|
| NarrativeLog | IDLE 状态，exploration/combat/dialogue 布局中 | 滚动历史日志，供翻阅 |
| FullscreenOutput | EXECUTING 完成后进入 output 模式时 | 全屏覆盖层，逐条推进，点一下出下一条 |
| FullscreenHistory | log 模式 | 只读历史列表 |

**结构**：单条条目的展示（普通文本 / typewriter / choice / map / 点击提示）只有一份实现
`LogEntryBody.vue`；推进状态机在 `composables/useLogCursor.ts`，choice 焦点/键盘在
`composables/useChoiceFocus.ts`，type→样式映射在 `utils/log-style.ts`。外壳只负责列表、
游标策略和键盘目标。

**铁律**：对 `entry._display`、`entry.interactive`、`entry.payload` 等字段的新增或修改，
只需改 `LogEntryBody`（及需要感知的 composable），不要再在三个外壳里各写一份。
```

- [ ] **Step 2: Update dialogue-format**

`docs/dialogue-format.md` 中第 2 条开头：

```markdown
2. **渲染分支**（`NarrativeLog.vue`）：
```

改为：

```markdown
2. **渲染分支**（`LogEntryBody.vue`，三个日志外壳共用）：
```

该条其余文字保持不变。

- [ ] **Step 3: Update instruction-to-narrative**

`docs/instruction-to-narrative.md` 中：

```markdown
两者读同一数据源（`gameStore.narrativeLogEntries`）。新增 `_display` 等字段时需同步更新两个组件。
```

改为：

```markdown
两者读同一数据源（`gameStore.narrativeLogEntries`）。单条条目展示统一在 `LogEntryBody.vue`；
新增 `_display` 等字段只改这一处。
```

- [ ] **Step 4: Verify no stale claims remain**

Run: `rg "同步更新两个组件|日志渲染双组件|渲染分支.*NarrativeLog" docs`
Expected: 无输出。

- [ ] **Step 5: Commit**

```bash
git add docs/developer-handbook.md docs/dialogue-format.md docs/instruction-to-narrative.md
git commit -m "docs(ui): 同步日志渲染统一后的权威描述"
```

---

### Task 10: 全量验证与状态更新

**Files:**
- Modify: `docs/superpowers/specs/2026-12-08-remaining-structural-work.md`（状态表 B 行）

- [ ] **Step 1: Run the new tests together**

Run: `npx vitest run src/ui/utils/log-entry.test.ts src/ui/utils/log-style.test.ts src/ui/composables/useChoiceFocus.test.ts src/ui/composables/useLogCursor.test.ts`
Expected: PASS（4 个文件全绿）。

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: PASS，无输出错误。

- [ ] **Step 3: Full test suite**

Run: `npm test`
Expected: PASS（155+ 文件 / 2024+ 用例，5 skipped；新增 4 个测试文件）。

- [ ] **Step 4: Build**

Run: `npm run build`
Expected: PASS（除 spec 记录的 TOML 数据加载 `INEFFECTIVE_DYNAMIC_IMPORT` 外无新警告）。

- [ ] **Step 5: Update the spec status table**

把 `docs/superpowers/specs/2026-12-08-remaining-structural-work.md` 状态表中的：

```markdown
| B 日志渲染统一 | 待做 | 无 |
```

改为：

```markdown
| B 日志渲染统一 | 已完成（2026-12-08） | 无 |
```

- [ ] **Step 6: Commit**

```bash
git add docs/superpowers/specs/2026-12-08-remaining-structural-work.md
git commit -m "docs(spec): 标记工作流 B 日志渲染统一完成"
```

---

## 自审（写完计划后对照 spec）

- [x] 目标 1（LogEntryBody 抽单条展示）：Task 5，三个外壳在 Task 6-8 消费。
- [x] 目标 2（`useLogCursor` / `useChoiceFocus`）：Task 3、4。
- [x] 目标 3（三个外壳退化）：Task 6-8。
- [x] 目标 4（type→样式唯一映射）：Task 2 + LogEntryBody scoped style。
- [x] 开放问题「consumed choice 怎么统一」：用户裁决为「都显示已选项」，`selectedMap` 只记录显式选择，历史无记录时退回 `entry.text`。
- [x] 验收「三个组件不再直接 import FormattedText/TypewriterText/MapView」：Task 6-8 各含 `rg` 验证步骤。
- [x] 验收「不存在第二份 type→颜色映射」：Task 2 + Task 6-8 的 `rg` 验证。
- [x] 验收「NarrativeLog 与 FullscreenOutput 的 choice/键盘行为由同一组合式函数驱动」：两者都只用 `useChoiceFocus`。
- [x] 验收「新增组合式函数单测」：Task 3、4（不需要组件挂载）。
- [x] 非目标「不改 Entry 数据模型与日志写入方」：计划没有改 `game-store.ts` / `narrative-log.ts` / dialogue-system。
- [x] 设计约束「每个外壳差异由 props/事件表达」：`readonly`、`clickHint`、`focusedIndex` 三个 props；没有 `isFullscreen` 分支。
