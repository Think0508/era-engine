<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { LayoutDto, LayoutNodeDto, LayoutPatch, ModWorkspaceDto, Operation } from '../../shared/contracts'
import type { Selection } from '../types'
import { buildLayoutUpdateOperation, layoutTargetFileForScope } from '../utils/layout-file'

const props = withDefaults(
  defineProps<{
    workspace: ModWorkspaceDto
    scopeId: string | null
    selection: Selection | null
    layoutPositions: Record<string, { x: number; y: number; w: number; h: number }>
    pendingOperations?: Operation[]
  }>(),
  { pendingOperations: () => [] },
)

const emit = defineEmits<{
  'apply-operations': [operations: Operation[]]
}>()

const targetFile = computed(() => layoutTargetFileForScope(props.workspace, props.scopeId))
const repoFile = computed(() => `mods/${props.workspace.modName}/${targetFile.value}`)
const mapFile = computed(
  () =>
    props.workspace.mapFiles.find(
      (file) => file.logicalPath === targetFile.value || file.file === repoFile.value,
    ) ?? null,
)
const existingLayout = computed<LayoutDto | null>(() => {
  const wantedRepo = repoFile.value
  const wantedLogical = targetFile.value
  return (
    props.workspace.layouts.find((layout) => {
      const file = layout.file.replace(/^\/+/, '')
      return file === wantedRepo || file === wantedLogical
    }) ?? null
  )
})
const lockedReason = computed(() => {
  if (!props.workspace.metaIdValid) {
    return (
      props.workspace.diagnostics.find((diagnostic) => diagnostic.category === 'meta')?.message ??
      'meta_id_mismatch：模组为只读状态'
    )
  }
  return mapFile.value?.locked ? mapFile.value.lockedReason ?? '文件已锁定' : null
})
const isLocked = computed(() => lockedReason.value !== null)
const isNewLayout = computed(() => existingLayout.value === null && mapFile.value === null)
const nodeCount = computed(() => existingLayout.value?.nodes.length ?? 0)
const linkCount = computed(() => existingLayout.value?.links.length ?? 0)

const background = ref('')
const backgroundError = ref('')
const zoomLevels = ref('')
const zoomLevelsError = ref('')

const selectedPlaceId = computed(() =>
  props.selection?.kind === 'place' ? props.selection.id : null,
)
const selectedNode = computed<LayoutNodeDto | null>(() => {
  const place = selectedPlaceId.value
  if (!place || !existingLayout.value) return null
  return existingLayout.value.nodes.find((node) => node.place === place) ?? null
})
const selectedBox = computed(() => {
  const place = selectedPlaceId.value
  if (!place) return null
  return props.layoutPositions[place] ?? null
})

const nodeX = ref('')
const nodeY = ref('')
const nodeW = ref('')
const nodeH = ref('')
const zoomMin = ref('')
const zoomMax = ref('')
const nodeError = ref('')
const feedback = ref<string | null>(null)

function formatNumber(value: number): string {
  return String(Math.round(value * 1_000_000) / 1_000_000)
}

watch(
  () => [targetFile.value, props.workspace.version, existingLayout.value?.background ?? '', existingLayout.value?.zoomLevels ?? 0],
  () => {
    background.value = existingLayout.value?.background ?? ''
    zoomLevels.value = String(
      existingLayout.value?.zoomLevels ?? (isNewLayout.value ? 1 : ''),
    )
    backgroundError.value = ''
    zoomLevelsError.value = ''
    feedback.value = null
  },
  { immediate: true },
)

watch(
  () => [
    selectedPlaceId.value,
    selectedBox.value ? `${selectedBox.value.x}:${selectedBox.value.y}:${selectedBox.value.w}:${selectedBox.value.h}` : '',
    selectedNode.value?.zoom ? selectedNode.value.zoom.join(':') : '',
    props.workspace.version,
    targetFile.value,
  ],
  () => {
    const box = selectedBox.value
    nodeX.value = box ? formatNumber(box.x) : ''
    nodeY.value = box ? formatNumber(box.y) : ''
    nodeW.value = box ? formatNumber(box.w) : ''
    nodeH.value = box ? formatNumber(box.h) : ''
    const zoom = selectedNode.value?.zoom
    zoomMin.value = zoom ? String(zoom[0]) : ''
    zoomMax.value = zoom ? String(zoom[1]) : ''
    nodeError.value = ''
  },
  { immediate: true },
)

function emitPatch(patch: LayoutPatch, message: string): void {
  if (isLocked.value) return
  const operation = buildLayoutUpdateOperation(
    props.workspace,
    props.scopeId,
    patch,
    props.pendingOperations,
  )
  emit('apply-operations', [operation])
  feedback.value = message
}

function stringValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === null || value === undefined) return ''
  return String(value)
}

function applyBackground(): void {
  backgroundError.value = ''
  const value = stringValue(background.value).trim()
  if (value !== '' && /[\r\n]/.test(value)) {
    backgroundError.value = '背景路径不能包含换行。'
    return
  }
  emitPatch({ background: value === '' ? null : value }, '背景将在操作栈中更新。')
}

function clearBackground(): void {
  backgroundError.value = ''
  background.value = ''
  emitPatch({ background: null }, '已加入清除背景操作（background = null）。')
}

function applyZoomLevels(): void {
  zoomLevelsError.value = ''
  const raw = stringValue(zoomLevels.value).trim()
  if (!/^\d+$/.test(raw)) {
    zoomLevelsError.value = '缩放层级必须是不小于 1 的整数。'
    return
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 1) {
    zoomLevelsError.value = '缩放层级必须是不小于 1 的整数。'
    return
  }
  emitPatch({ zoom_levels: value }, `缩放层级将更新为 ${value}。`)
}

function parseFinite(raw: unknown, label: string): number | null {
  const trimmed = stringValue(raw).trim()
  if (trimmed === '') {
    nodeError.value = `请填写 ${label}。`
    return null
  }
  const value = Number(trimmed)
  if (!Number.isFinite(value)) {
    nodeError.value = `${label} 必须是有限数字。`
    return null
  }
  return value
}

function parseOptionalZoom(): [number, number] | null | undefined {
  const minRaw = stringValue(zoomMin.value).trim()
  const maxRaw = stringValue(zoomMax.value).trim()
  if (minRaw === '' && maxRaw === '') return undefined
  if (minRaw === '' || maxRaw === '') {
    nodeError.value = '最小缩放与最大缩放需要同时填写。'
    return null
  }
  if (!/^\d+$/.test(minRaw) || !/^\d+$/.test(maxRaw)) {
    nodeError.value = '缩放范围必须是整数。'
    return null
  }
  const min = Number(minRaw)
  const max = Number(maxRaw)
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 1 || max < min) {
    nodeError.value = '缩放范围需满足 1 <= 最小缩放 <= 最大缩放。'
    return null
  }
  const levels = existingLayout.value?.zoomLevels ?? Number(stringValue(zoomLevels.value))
  if (Number.isFinite(levels) && levels > 0 && max > levels) {
    nodeError.value = `最大缩放不能超过布局 zoom_levels（${levels}）。`
    return null
  }
  return [min, max]
}

function applyNodePosition(): void {
  if (isLocked.value) return
  const place = selectedPlaceId.value
  if (!place) return
  nodeError.value = ''
  const x = parseFinite(nodeX.value, 'x')
  if (x === null) return
  const y = parseFinite(nodeY.value, 'y')
  if (y === null) return
  const w = parseFinite(nodeW.value, 'w')
  if (w === null) return
  const h = parseFinite(nodeH.value, 'h')
  if (h === null) return
  if (w <= 0 || h <= 0) {
    nodeError.value = '宽度与高度必须大于 0。'
    return
  }
  const zoom = parseOptionalZoom()
  if (zoom === null) return
  emitPatch(
    {
      nodes: [
        {
          place,
          x,
          y,
          w,
          h,
          ...(zoom !== undefined ? { zoom } : {}),
        },
      ],
    },
    `地点 ${place} 的视觉位置将合并到布局文件。`,
  )
}

function clearNodeZoom(): void {
  const place = selectedPlaceId.value
  if (!place || isLocked.value) return
  nodeError.value = ''
  emitPatch({ nodes: [{ place, zoom: null }] }, `已加入清除 ${place} 缩放限制操作。`)
}

function removeNode(): void {
  const place = selectedPlaceId.value
  if (!place || isLocked.value) return
  nodeError.value = ''
  emitPatch({ removeNodePlaces: [place] }, `已加入从布局移除 ${place} 节点的操作。`)
}
</script>

<template>
  <section class="layout-inspector" aria-label="布局设置">
    <header class="layout-head">
      <h3 class="layout-title">布局设置</h3>
      <span class="layout-kind">{{ isNewLayout ? '新布局文件' : '已有布局' }}</span>
    </header>

    <p class="layout-target">
      <span class="layout-target-label">目标文件</span>
      <code class="mono">{{ targetFile }}</code>
    </p>
    <p v-if="existingLayout" class="layout-summary">
      当前布局：{{ nodeCount }} 个节点 · {{ linkCount }} 条连线 · zoom_levels
      {{ existingLayout.zoomLevels }}
    </p>
    <p v-if="isNewLayout" class="layout-help">
      新布局文件会以 zoom_levels = 1 创建，并保留其他区域的现有内容。
    </p>
    <div v-if="lockedReason" class="layout-locked" role="note">
      <strong>布局只读</strong>
      <p>{{ lockedReason }}</p>
    </div>

    <div class="layout-group">
      <h4 class="layout-group-title">背景与缩放</h4>
      <div class="layout-field" :class="{ 'has-error': !!backgroundError }">
        <label class="layout-label" for="layout-background">背景图片路径</label>
        <div class="layout-row">
          <input
            id="layout-background"
            v-model="background"
            class="layout-input"
            type="text"
            placeholder="例如 maps/assets/bg.png；留空表示无背景"
            :disabled="isLocked"
            :aria-invalid="!!backgroundError"
          />
          <button
            type="button"
            class="layout-btn layout-btn-primary"
            data-action="apply-background"
            :disabled="isLocked"
            @click="applyBackground"
          >
            应用背景
          </button>
          <button
            type="button"
            class="layout-btn"
            data-action="clear-background"
            :disabled="isLocked"
            @click="clearBackground"
          >
            清除背景
          </button>
        </div>
        <p v-if="backgroundError" class="layout-error" role="alert">{{ backgroundError }}</p>
      </div>

      <div class="layout-field" :class="{ 'has-error': !!zoomLevelsError }">
        <label class="layout-label" for="layout-zoom-levels">缩放层级 zoom_levels</label>
        <div class="layout-row">
          <input
            id="layout-zoom-levels"
            v-model="zoomLevels"
            class="layout-input layout-input-narrow"
            type="number"
            min="1"
            step="1"
            inputmode="numeric"
            :disabled="isLocked"
            :aria-invalid="!!zoomLevelsError"
          />
          <button
            type="button"
            class="layout-btn layout-btn-primary"
            data-action="apply-zoom-levels"
            :disabled="isLocked"
            @click="applyZoomLevels"
          >
            应用层级
          </button>
        </div>
        <p v-if="zoomLevelsError" class="layout-error" role="alert">{{ zoomLevelsError }}</p>
        <p v-else class="layout-help">正整数，至少为 1；节点/连线缩放上限不能超过它。</p>
      </div>
    </div>

    <div v-if="selectedPlaceId" class="layout-group">
      <h4 class="layout-group-title">
        选中地点视觉位置
        <code class="mono layout-place-id">{{ selectedPlaceId }}</code>
      </h4>
      <p class="layout-help">仅改变视觉位置，不改变地图拓扑。</p>
      <div class="layout-grid">
        <div class="layout-field">
          <label class="layout-label" for="layout-node-x">x</label>
          <input id="layout-node-x" v-model="nodeX" class="layout-input mono" type="number" step="any" :disabled="isLocked" />
        </div>
        <div class="layout-field">
          <label class="layout-label" for="layout-node-y">y</label>
          <input id="layout-node-y" v-model="nodeY" class="layout-input mono" type="number" step="any" :disabled="isLocked" />
        </div>
        <div class="layout-field">
          <label class="layout-label" for="layout-node-w">w</label>
          <input id="layout-node-w" v-model="nodeW" class="layout-input mono" type="number" step="any" :disabled="isLocked" />
        </div>
        <div class="layout-field">
          <label class="layout-label" for="layout-node-h">h</label>
          <input id="layout-node-h" v-model="nodeH" class="layout-input mono" type="number" step="any" :disabled="isLocked" />
        </div>
        <div class="layout-field">
          <label class="layout-label" for="layout-node-zoom-min">最小缩放</label>
          <input id="layout-node-zoom-min" v-model="zoomMin" class="layout-input mono" type="number" min="1" step="1" :disabled="isLocked" />
        </div>
        <div class="layout-field">
          <label class="layout-label" for="layout-node-zoom-max">最大缩放</label>
          <input id="layout-node-zoom-max" v-model="zoomMax" class="layout-input mono" type="number" min="1" step="1" :disabled="isLocked" />
        </div>
      </div>
      <p v-if="nodeError" class="layout-error" role="alert">{{ nodeError }}</p>
      <div class="layout-actions">
        <button
          type="button"
          class="layout-btn layout-btn-primary"
          data-action="apply-node"
          :disabled="isLocked"
          @click="applyNodePosition"
        >
          应用位置
        </button>
        <button
          type="button"
          class="layout-btn"
          data-action="clear-node-zoom"
          :disabled="isLocked || selectedNode === null"
          title="清除该节点的缩放限制（写入 zoom = null）"
          @click="clearNodeZoom"
        >
          清除缩放限制
        </button>
        <button
          type="button"
          class="layout-btn layout-btn-danger"
          data-action="remove-node"
          :disabled="isLocked || selectedNode === null"
          @click="removeNode"
        >
          移除节点
        </button>
      </div>
    </div>
    <p v-else class="layout-hint">
      选中一个地点后可在此调整 x / y / w / h 与缩放范围，也可直接在画布拖动地点。
    </p>
    <p v-if="feedback" class="layout-feedback" role="status">{{ feedback }}</p>
  </section>
</template>

<style scoped>
.layout-inspector {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  margin-top: var(--space-6);
  padding-top: var(--space-5);
  border-top: 1px solid var(--color-border-subtle);
}

.layout-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}

.layout-title {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  color: var(--color-text);
}

.layout-kind {
  padding: 1px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-bg-subtle);
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
}

.layout-target,
.layout-summary,
.layout-help,
.layout-hint,
.layout-feedback {
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text-muted);
}

.layout-target {
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--color-text-secondary);
}

.layout-target-label {
  font-size: var(--text-2xs);
  font-weight: var(--weight-semibold);
}

.layout-target code {
  word-break: break-all;
}

.layout-locked {
  padding: 8px 10px;
  border: 1px solid var(--color-warning-border);
  border-radius: var(--radius-sm);
  background: var(--color-warning-bg);
  color: var(--color-warning-text);
  font-size: var(--text-xs);
}

.layout-locked strong {
  display: block;
  margin-bottom: 2px;
  font-weight: var(--weight-semibold);
}

.layout-locked p {
  margin: 0;
}

.layout-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding-bottom: var(--space-4);
  border-bottom: 1px solid var(--color-border-subtle);
}

.layout-group-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  color: var(--color-text);
}

.layout-place-id {
  font-weight: var(--weight-regular);
  color: var(--color-text-muted);
}

.layout-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

.layout-label {
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  color: var(--color-text-secondary);
}

.layout-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}

.layout-row .layout-input {
  flex: 1 1 140px;
  min-width: 0;
}

.layout-input {
  width: 100%;
  height: var(--control-h);
  padding: 0 10px;
  border: 1px solid var(--color-border-input);
  border-radius: var(--radius-sm);
  background: #ffffff;
  color: var(--color-text);
  font-size: var(--text-sm);
  transition: var(--transition-colors);
}

.layout-input-narrow {
  flex: 0 0 96px;
  width: 96px;
}

.layout-input.mono {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}

.layout-input:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: var(--shadow-focus);
}

.layout-input:disabled {
  background: var(--color-bg-muted);
  border-color: var(--color-border-subtle);
  color: var(--color-text-disabled);
}

.has-error .layout-input {
  border-color: var(--color-danger);
}

.layout-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: var(--control-h-sm);
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: #ffffff;
  color: var(--color-text-secondary);
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  cursor: pointer;
  transition: var(--transition-colors);
}

.layout-btn:hover:not(:disabled) {
  border-color: var(--color-border-strong);
  background: var(--color-bg-hover);
  color: var(--color-text);
}

.layout-btn:disabled {
  cursor: not-allowed;
  color: var(--color-text-disabled);
  background: var(--color-bg-muted);
}

.layout-btn-primary {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--color-text-inverse);
}

.layout-btn-primary:hover:not(:disabled) {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
  color: var(--color-text-inverse);
}

.layout-btn-danger {
  border-color: var(--color-danger-border);
  color: var(--color-danger-text);
  background: var(--color-danger-bg);
}

.layout-btn-danger:hover:not(:disabled) {
  border-color: var(--color-danger);
  background: var(--color-danger-bg);
  color: var(--color-danger-text);
}

.layout-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-4);
}

.layout-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
}

.layout-error {
  margin: 0;
  color: var(--color-danger-text);
  font-size: var(--text-xs);
}

.layout-feedback {
  padding: 6px 8px;
  border: 1px solid var(--color-success-border);
  border-radius: var(--radius-sm);
  background: var(--color-success-bg);
  color: var(--color-success-text);
}
</style>
