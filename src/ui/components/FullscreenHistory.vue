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
