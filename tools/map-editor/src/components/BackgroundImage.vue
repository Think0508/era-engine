<script setup lang="ts">
import { computed } from 'vue'
import { useVueFlow } from '@vue-flow/core'

const props = defineProps<{ url: string; width: number; height: number }>()

const { viewport } = useVueFlow()

const bgStyle = computed(() => ({
  position: 'absolute' as const,
  left: '0px',
  top: '0px',
  width: `${props.width}px`,
  height: `${props.height}px`,
  transform: `translate(${viewport.value.x}px, ${viewport.value.y}px) scale(${viewport.value.zoom})`,
  transformOrigin: '0 0',
  zIndex: 0,
  pointerEvents: 'none' as const,
}))
</script>

<template>
  <div class="flow-bg-img" :style="bgStyle">
    <img :src="url" :style="{ width: width + 'px', height: height + 'px' }" draggable="false" />
  </div>
</template>

<style scoped>
.flow-bg-img {
  pointer-events: none;
}
.flow-bg-img img {
  display: block;
  object-fit: fill;
  user-select: none;
}
</style>
