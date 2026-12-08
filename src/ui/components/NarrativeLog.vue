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
