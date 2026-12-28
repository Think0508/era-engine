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

    <!-- map：可交互时渲染嵌入地图，否则显示文本 -->
    <template v-else-if="entry.type === 'map'">
      <div v-if="mapInteractive" class="map-entry" @click.stop>
        <MapView embedded @close="emit('consume')" />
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
