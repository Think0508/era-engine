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

// 注释：内嵌交互条目（如 map）关闭/完成后只消费该条目，不触碰核心模式栈
function onConsume(entry: LogEntry): void {
  gameStore.markLogConsumed(entry.id)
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
        @consume="onConsume(entry)"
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
