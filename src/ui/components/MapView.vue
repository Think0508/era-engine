<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useGameStore } from '../stores/game-store'
import { narrativeLog } from '../../core/narrative-log'
import { apiSystem } from '../../core/api'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { resolveAsset } from '../utils/asset-resolver'
import {
  buildTextMapView,
  presentLayout,
  toPolylinePoints,
  type PresentedLayout,
  type PresentedLayoutNode,
  type TextMapExit,
  type TextMapView,
} from '../utils/map-presentation'

// 宿主契约：默认（MapLayout / 核心 map 模式）关闭或移动成功时退出核心模式栈；
// embedded（LogEntryBody 内嵌的日志/全屏输出条目）只发 close，由所属外壳消费条目，
// 绝不触碰核心模式栈。
const props = withDefaults(defineProps<{
  embedded?: boolean
}>(), {
  embedded: false,
})
const emit = defineEmits<{
  (e: 'close'): void
}>()

const gameStore = useGameStore()
const layout = ref<PresentedLayout | null>(null)
const textMap = ref<TextMapView | null>(null)
const error = ref('')
const currentZoom = ref(1)
let loadToken = 0

function asPlaceSummary(raw: any): { id: string; name: string; type: string; tags: string[] } | null {
  if (!raw || typeof raw.id !== 'string') return null
  return {
    id: raw.id,
    name: String(raw.name ?? raw.id),
    type: String(raw.type ?? ''),
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
  }
}

async function loadText(placeId: string, token: number): Promise<void> {
  const playerId = gameStore.player?.id ?? gameContext.getContext().player?.id
  if (!playerId) {
    error.value = '当前没有玩家角色'
    return
  }
  const edges = await apiSystem.call('map', 'listEdgesFrom', placeId) as any[]
  if (token !== loadToken) return
  const edgeViews = (edges ?? []).map((edge) => ({
    id: String(edge.id),
    from: String(edge.from),
    to: String(edge.to),
    timeCost: Number(edge.timeCost),
    ...(typeof edge.blockedMessage === 'string' ? { blockedMessage: edge.blockedMessage } : {}),
  }))
  const targetIds = [...new Set(edgeViews.map((edge) => edge.to))]
  const atMinutes = gameTimeToTotalMinutes(gameContext.getContext().time)
  const placeEntries = await Promise.all(
    targetIds.map(async (id) => [id, asPlaceSummary(await apiSystem.call('map', 'getPlace', id))] as const),
  )
  const planEntries = await Promise.all(
    targetIds.map(async (id) => [
      id,
      await apiSystem.call('map', 'planRoute', { actorId: playerId, from: placeId, target: id, atMinutes }),
    ] as const),
  )
  const fromPlace = asPlaceSummary(await apiSystem.call('map', 'getPlace', placeId)) ?? asPlaceSummary(gameStore.location)
  if (token !== loadToken) return
  textMap.value = buildTextMapView({
    from: { id: placeId, name: fromPlace?.name ?? placeId },
    edges: edgeViews,
    places: Object.fromEntries(placeEntries),
    plans: Object.fromEntries(planEntries),
  })
}

async function load(): Promise<void> {
  const token = ++loadToken
  error.value = ''
  layout.value = null
  textMap.value = null
  const loc = gameStore.location
  if (!loc) {
    error.value = '当前位置未知'
    return
  }
  try {
    const layoutView = await apiSystem.call('map', 'getLayoutForPlace', loc.id) as any
    if (token !== loadToken) return
    if (layoutView) {
      const nodeIds = [...new Set((layoutView.nodes ?? []).map((node: any) => node.place as string))]
      const placeEntries = await Promise.all(
        nodeIds.map(async (id) => [id, asPlaceSummary(await apiSystem.call('map', 'getPlace', id))] as const),
      )
      if (token !== loadToken) return
      const lookup = new Map(placeEntries)
      const presented = presentLayout(layoutView, (id) => lookup.get(id) ?? null)
      if (presented) {
        layout.value = presented
        currentZoom.value = Math.max(1, Math.min(currentZoom.value, presented.zoomLevels))
        return
      }
    }
    await loadText(loc.id, token)
  } catch (e) {
    if (token === loadToken) {
      error.value = `地图加载失败：${e instanceof Error ? e.message : String(e)}`
    }
  }
}

onMounted(() => { void load() })
watch(() => gameStore.location?.id, () => { void load() })

const visibleNodes = computed(() =>
  layout.value?.nodes.filter((node) => currentZoom.value >= node.zoom[0] && currentZoom.value <= node.zoom[1]) ?? [],
)

// 连线端点已在 presentLayout 净化（只保留端点均属于 PresentedLayout.nodes 的连线），
// 这里只按连线自身缩放层级过滤，不再重复/漂移地猜测端点。
const visibleLinks = computed(() => {
  if (!layout.value) return []
  return layout.value.links.filter((link) =>
    currentZoom.value >= link.zoom[0] && currentZoom.value <= link.zoom[1],
  )
})

const backgroundSrc = computed(() => {
  const background = layout.value?.background
  if (!background) return ''
  return resolveAsset(background) ?? background
})

function getNodeStyle(node: PresentedLayoutNode) {
  return {
    left: `${node.x * 100}%`,
    top: `${node.y * 100}%`,
    width: `${node.w * 100}%`,
    height: `${node.h * 100}%`,
  }
}

async function requestClose(): Promise<void> {
  if (props.embedded) {
    emit('close')
    return
  }
  await gameContext.exitMode()
}

async function moveTo(targetId: string): Promise<void> {
  try {
    const result = await apiSystem.call('map', 'movePlayer', { target: targetId })
    if (!result?.ok) {
      narrativeLog.write('无法到达该地点', 'system', 'map-system')
      return
    }
    await requestClose()
  } catch {
    narrativeLog.write('无法到达该地点', 'system', 'map-system')
  }
}

async function handleNodeClick(node: PresentedLayoutNode) { await moveTo(node.place) }
async function handleExitClick(exit: TextMapExit) { if (exit.clickable) await moveTo(exit.targetId) }
function handleZoomIn() { if (layout.value) currentZoom.value = Math.min(currentZoom.value + 1, layout.value.zoomLevels) }
function handleZoomOut() { currentZoom.value = Math.max(currentZoom.value - 1, 1) }
</script>

<template>
  <div v-if="layout" class="visual-map">
    <img v-if="backgroundSrc" :src="backgroundSrc" class="map-bg" alt="" />
    <svg class="map-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polyline
        v-for="link in visibleLinks"
        :key="link.edgeId"
        :points="toPolylinePoints(link.points)"
        stroke="rgba(255,255,255,0.4)"
        stroke-width="1"
        fill="none"
        vector-effect="non-scaling-stroke"
      />
    </svg>
    <button
      v-for="node in visibleNodes"
      :key="node.place"
      type="button"
      class="map-node"
      :style="getNodeStyle(node)"
      :title="`${node.name} · ${node.type}`"
      @click="handleNodeClick(node)"
    >{{ node.name }}</button>
    <div class="zoom-controls">
      <button type="button" aria-label="放大" @click="handleZoomIn">+</button>
      <span>{{ currentZoom }}</span>
      <button type="button" aria-label="缩小" @click="handleZoomOut">−</button>
    </div>
  </div>
  <div v-else-if="textMap" class="map-view text-mode">
    <h3 class="map-title">{{ textMap.placeName }}</h3>
    <p v-if="textMap.exits.length === 0" class="map-empty">这里没有可通行的出口</p>
    <div v-else class="map-exits">
      <button
        v-for="exit in textMap.exits"
        :key="exit.edgeId"
        type="button"
        class="map-exit"
        :class="[exit.status, { clickable: exit.clickable }]"
        :data-edge-id="exit.edgeId"
        :disabled="!exit.clickable"
        @click="handleExitClick(exit)"
      >
        <span class="exit-name">{{ exit.targetName }}</span>{{ ' ' }}<span v-if="exit.status === 'open'" class="exit-meta">{{ exit.timeCost }} 分钟</span><span v-else-if="exit.status === 'blocked'" class="exit-meta">{{ exit.blockedReason }}</span><span v-else class="exit-meta">需绕行 {{ exit.detourMinutes }} 分钟</span>
      </button>
    </div>
    <div class="map-actions">
      <button type="button" class="map-close" @click="requestClose">关闭</button>
    </div>
  </div>
  <div v-else-if="error" class="map-fallback">
    <p>{{ error }}</p>
    <p>当前地点：{{ gameStore.location?.name }}</p>
    <button type="button" @click="requestClose">关闭</button>
  </div>
</template>

<style scoped>
.visual-map { position: relative; width: 100%; height: 100%; min-height: 320px; overflow: hidden; }
.map-bg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.map-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.map-node {
  position: absolute; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  background: rgba(59,130,246,0.3); border: 2px solid rgba(59,130,246,0.7);
  border-radius: 4px; transition: background 0.2s;
  color: #fff; font-size: 12px; text-shadow: 0 1px 3px rgba(0,0,0,0.8);
}
.map-node:hover { background: rgba(59,130,246,0.5); }
.map-node:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.zoom-controls {
  position: absolute; bottom: 16px; right: 16px; display: flex; gap: 4px; align-items: center;
  background: rgba(0,0,0,0.5); padding: 4px 8px; border-radius: 4px;
}
.zoom-controls button { padding: 2px 10px; cursor: pointer; background: rgba(255,255,255,0.2); color: #fff; border: none; border-radius: 2px; font-size: 16px; }
.zoom-controls button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.zoom-controls span { color: #fff; font-size: 12px; min-width: 20px; text-align: center; }
.map-view { padding: 16px; color: var(--color-text, #e2e8f0); }
.map-title { margin: 0 0 12px; font-size: 16px; }
.map-empty { color: var(--color-text-secondary, #94a3b8); }
.map-exits { display: flex; flex-direction: column; gap: 8px; }
.map-exit {
  display: flex; justify-content: space-between; align-items: center; gap: 12px;
  width: 100%; padding: 8px 12px; text-align: left;
  background: rgba(148,163,184,0.12); color: inherit;
  border: 1px solid rgba(148,163,184,0.35); border-radius: 4px;
}
.map-exit.clickable { cursor: pointer; }
.map-exit.clickable:hover { background: rgba(59,130,246,0.25); border-color: rgba(59,130,246,0.7); }
.map-exit:focus-visible { outline: 2px solid var(--color-primary, #3b82f6); outline-offset: 2px; }
.map-exit:disabled { cursor: default; opacity: 0.85; }
.map-exit.blocked .exit-meta { color: var(--color-danger, #f87171); }
.map-exit.detour .exit-meta { color: var(--color-warning, #fbbf24); }
.exit-meta { font-size: 12px; color: var(--color-text-secondary, #94a3b8); }
.map-actions { margin-top: 16px; }
.map-close { padding: 8px 24px; cursor: pointer; }
.map-close:focus-visible { outline: 2px solid var(--color-primary, #3b82f6); outline-offset: 2px; }
.map-fallback { padding: 40px; color: #94a3b8; text-align: center; }
.map-fallback button { padding: 8px 24px; cursor: pointer; margin-top: 16px; }
</style>
