<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useStudioStore } from './store'
import type { AiPackRequest, Operation, RouteRequestDto, Selection } from './types'
import MapTree from './components/MapTree.vue'
import MapCanvas from './components/MapCanvas.vue'
import InspectorPanel from './components/InspectorPanel.vue'
import RouteTesterPanel from './components/RouteTesterPanel.vue'
import SavePreviewModal from './components/SavePreviewModal.vue'
import AiAssistantModal from './components/AiAssistantModal.vue'
import { formatDiagnosticCategory } from './utils/format'

const store = useStudioStore()
const search = ref('')
const showDiagnostics = ref(false)
const rightTab = ref<'inspector' | 'route'>('inspector')
const aiOpen = ref(false)
const previewOpen = ref(false)
const previewContext = ref<'save' | 'delete'>('save')
const previewLabel = ref<string | null>(null)
const modalPreviewLoading = ref(false)
const toast = ref<string | null>(null)

const stateLabel = computed(() => {
  if (store.loading) return '加载中'
  if (store.operationCount > 0) return `未保存操作 ${store.operationCount}`
  if (store.workspace) return '已加载'
  return '未加载'
})

const versionPrefix = computed(() => {
  const version = store.workspace?.version
  return version && version.length > 0 ? version.slice(0, 8) : '—'
})

const scopeLabel = computed(() => {
  if (!store.workspace) return '—'
  if (store.scopeId === null) return '世界'
  const crumbs = store.graphView.breadcrumb
  if (crumbs.length === 0) return store.scopeId
  return crumbs.map((crumb) => crumb.name).join(' / ')
})

const selectionCount = computed(() => (store.selection ? 1 : 0))

const lastSavedLabel = computed(() => {
  if (store.lastSavedAt === null) return '本次尚未保存'
  const date = new Date(store.lastSavedAt)
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
})

const diagnosticErrorCount = computed(
  () => store.validationDiagnostics.filter((item) => item.severity === 'error').length,
)
const diagnosticWarningCount = computed(
  () => store.validationDiagnostics.filter((item) => item.severity === 'warning').length,
)
const diagnosticCount = computed(() => store.validationDiagnostics.length)
const diagnosticTitle = computed(
  () => `${diagnosticErrorCount.value} 个错误 · ${diagnosticWarningCount.value} 个警告`,
)

const operationCountLabel = computed(() =>
  store.operationCount > 99 ? '99+' : String(store.operationCount),
)

const hasLayoutOperations = computed(() =>
  store.operations.some((operation) => operation.op === 'update_layout'),
)

const layoutOperationCount = computed(
  () => store.operations.filter((operation) => operation.op === 'update_layout').length,
)

const canPreview = computed(
  () =>
    store.workspace !== null &&
    store.operationCount > 0 &&
    !store.loading &&
    !store.applying &&
    !store.previewPending,
)

function truncateText(value: string, max = 160): string {
  if (value.length <= max) return value
  return `${value.slice(0, max)}…（共 ${value.length} 字符）`
}

function isScalarDetail(value: unknown): value is string | number | boolean | null {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  )
}

function describeDetailValue(value: unknown): string {
  if (value === null || value === undefined) return '无'
  if (typeof value === 'string') return truncateText(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return '无'
    if (value.every(isScalarDetail)) {
      return truncateText(value.map((item) => (item === null ? '无' : String(item))).join('、'))
    }
    return `${value.length} 项`
  }
  if (typeof value === 'object') {
    return `${Object.keys(value as Record<string, unknown>).length} 项`
  }
  return String(value)
}

function formatErrorDetails(details: unknown): string[] {
  if (details === undefined || details === null) return []
  if (typeof details !== 'object' || Array.isArray(details)) {
    return [`详情：${describeDetailValue(details)}`]
  }
  const lines: string[] = []
  for (const [key, value] of Object.entries(details as Record<string, unknown>)) {
    if (lines.length >= 6) {
      lines.push('…还有更多详情')
      break
    }
    if (key === 'conflictFiles' && Array.isArray(value)) {
      const files = value.filter((item): item is string => typeof item === 'string')
      lines.push(files.length > 0 ? `冲突文件：${truncateText(files.join('、'), 200)}` : '冲突文件：无')
      continue
    }
    if (key === 'issues' && Array.isArray(value)) {
      lines.push(`问题列表：${value.length} 项`)
      for (const issue of value.slice(0, 2)) {
        if (issue !== null && typeof issue === 'object' && !Array.isArray(issue)) {
          const record = issue as Record<string, unknown>
          const path = typeof record.path === 'string' ? record.path : ''
          const reason = typeof record.reason === 'string' ? record.reason : ''
          if (path || reason) {
            lines.push(`· ${truncateText([path, reason].filter(Boolean).join('：'), 140)}`)
          }
        }
      }
      continue
    }
    lines.push(`${key}：${describeDetailValue(value)}`)
  }
  return lines
}

const errorDetails = computed<string[]>(() => formatErrorDetails(store.error?.details))
const errorSuggestions = computed<string[]>(() => store.error?.suggestions ?? [])

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return target instanceof HTMLElement && target.isContentEditable
}

function handleKeydown(event: KeyboardEvent): void {
  if (!event.ctrlKey && !event.metaKey) return
  if (isEditableTarget(event.target)) return
  if (store.previewPending || previewOpen.value || aiOpen.value) return
  const key = event.key.toLowerCase()
  if (key === 's') {
    if (!canPreview.value) return
    event.preventDefault()
    void openSavePreview()
    return
  }
  if (key === 'z' && !event.shiftKey) {
    event.preventDefault()
    store.undo()
  } else if ((key === 'z' && event.shiftKey) || key === 'y') {
    event.preventDefault()
    store.redo()
  }
}

function onModChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  if (value && value !== store.activeMod) {
    void store.selectMod(value)
  }
}

function onTreeSelect(selection: Selection): void {
  store.select(selection)
}

function onTreeEnterScope(id: string): void {
  store.setScope(id)
}

function onCanvasSelect(selection: Selection): void {
  store.select(selection)
}

function onCanvasEnterScope(id: string): void {
  store.setScope(id)
}

function onCanvasMoveNode(payload: { place: string; x: number; y: number; w: number; h: number }): void {
  store.recordLayoutMove(
    payload.place,
    { x: payload.x, y: payload.y, w: payload.w, h: payload.h },
    store.scopeId,
  )
}

function onInspectorApply(operations: Operation[]): void {
  store.applyInspectorOperations(operations)
}

function toggleRoutePanel(): void {
  rightTab.value = rightTab.value === 'route' ? 'inspector' : 'route'
}

function openRoutePanel(): void {
  rightTab.value = 'route'
}

async function onRequestImpactPreview(operation: Operation): Promise<void> {
  if (!store.workspace || store.loading || store.previewPending) return
  toast.value = null
  const startRevision = store.operationRevision
  const result = await store.queueDeleteImpact(operation)
  if (
    result === null ||
    store.operationRevision !== startRevision ||
    store.pendingImpactOperation === null
  ) {
    return
  }
  previewContext.value = 'delete'
  previewLabel.value = null
  previewOpen.value = true
}

async function openSavePreview(label?: string, visualOnly = false, syncLayout = true): Promise<void> {
  if (!store.workspace || store.loading || store.previewPending) return
  toast.value = null
  if (syncLayout) store.syncScopeLayoutLinks()
  const startRevision = store.operationRevision
  const result = visualOnly
    ? await store.buildVisualPreview(label)
    : await store.buildPreview(false, label)
  if (result === null || store.operationRevision !== startRevision) return
  previewContext.value = 'save'
  previewLabel.value = label ?? null
  previewOpen.value = true
}

async function onMainPreview(): Promise<void> {
  if (!canPreview.value) return
  await openSavePreview()
}

async function onSaveVisualPositions(): Promise<void> {
  if (!canPreview.value) return
  await openSavePreview('视觉位置', true)
}

async function onConfirmImpact(): Promise<void> {
  if (previewContext.value === 'delete') return
  if (store.loading || store.previewPending) return
  modalPreviewLoading.value = true
  try {
    await store.confirmImpactPreview()
  } finally {
    modalPreviewLoading.value = false
  }
}

async function onAcceptImpact(cleanup: Operation[]): Promise<void> {
  if (previewContext.value === 'delete') {
    store.acceptImpact(cleanup, 'delete')
    closePreviewModal()
    return
  }
  if (store.loading || store.previewPending) return
  modalPreviewLoading.value = true
  try {
    store.acceptImpact(cleanup, 'save')
    await store.buildPreview(false)
  } finally {
    modalPreviewLoading.value = false
  }
}

async function onApplyPreview(previewId: string): Promise<void> {
  const result = await store.applyPreview(previewId)
  if (result) {
    previewOpen.value = false
    previewLabel.value = null
    toast.value = `已保存到磁盘：${result.files.length} 个文件（备份 ${result.backupId}）`
  }
}

async function onReloadConflict(): Promise<void> {
  modalPreviewLoading.value = true
  try {
    const reloaded = await store.reloadAfterConflict()
    if (!reloaded || !previewOpen.value) return
    previewOpen.value = false
    previewLabel.value = null
    toast.value = '已重新加载，操作栈已保留，可再次预览'
  } finally {
    modalPreviewLoading.value = false
  }
}

function closePreviewModal(): void {
  store.clearPreview()
  previewOpen.value = false
  previewContext.value = 'save'
  previewLabel.value = null
}

function openAiModal(): void {
  if (!store.workspace) return
  toast.value = null
  aiOpen.value = true
}

function closeAiModal(): void {
  aiOpen.value = false
}

async function onAiRequestPack(request: AiPackRequest): Promise<void> {
  await store.loadAiPack(request)
}

async function onAiParseText(text: string): Promise<void> {
  await store.loadAiParse({ text })
}

async function onAiApplyOperations(operations: Operation[]): Promise<void> {
  aiOpen.value = false
  store.addOperations(operations)
  await openSavePreview(undefined, false, false)
}

async function onRunRoute(request: RouteRequestDto): Promise<void> {
  await store.loadRoute(request)
}

function onLocateEdge(edgeId: string): void {
  store.locateEdge(edgeId)
  rightTab.value = 'inspector'
}

function onRouteClose(): void {
  rightTab.value = 'inspector'
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  void store.bootstrapAndLoad()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <div class="studio-shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">◈</span>
        <h1 class="brand-name">Map Studio</h1>
      </div>
      <select
        class="mod-select"
        aria-label="选择模组"
        :value="store.activeMod ?? ''"
        :disabled="store.loading"
        @change="onModChange"
      >
        <option v-if="store.activeMod === null" value="" disabled>选择模组</option>
        <option v-for="mod in store.mods" :key="mod.modName" :value="mod.modName">
          {{ mod.displayLabel }}{{ mod.metaIdValid ? '' : '（只读）' }}
        </option>
      </select>
      <span class="state-badge" :class="{ 'is-dirty': store.operationCount > 0 }">
        {{ stateLabel }}
      </span>
      <div class="topbar-spacer"></div>
      <input
        v-model="search"
        class="search-input"
        type="search"
        aria-label="搜索地图结构"
        placeholder="搜索地点、区域或通道…"
      />
      <button
        type="button"
        class="btn btn-secondary btn-sm"
        aria-label="撤销"
        title="撤销 (Ctrl+Z)"
        :disabled="!store.canUndo"
        @click="store.undo()"
      >
        撤销
      </button>
      <button
        type="button"
        class="btn btn-secondary btn-sm"
        aria-label="重做"
        title="重做 (Ctrl+Shift+Z)"
        :disabled="!store.canRedo"
        @click="store.redo()"
      >
        重做
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        aria-label="校验"
        :aria-expanded="showDiagnostics ? 'true' : 'false'"
        aria-controls="diagnostics-panel"
        :title="`校验：${diagnosticTitle}`"
        @click="showDiagnostics = !showDiagnostics"
      >
        校验
        <span
          class="diagnostics-badge"
          :class="{
            'has-errors': diagnosticErrorCount > 0,
            'has-warnings': diagnosticErrorCount === 0 && diagnosticWarningCount > 0,
          }"
          data-testid="diagnostics-badge"
          :title="diagnosticTitle"
        >
          {{ diagnosticCount }}
        </span>
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        aria-label="路线试算"
        :aria-pressed="rightTab === 'route' ? 'true' : 'false'"
        :class="{ 'is-active': rightTab === 'route' }"
        title="路线试算"
        :disabled="!store.workspace || store.loading"
        @click="toggleRoutePanel"
      >
        路线试算
      </button>
      <button
        type="button"
        class="btn btn-secondary btn-sm"
        aria-label="AI 助手"
        title="AI 助手"
        :disabled="!store.workspace || store.loading"
        @click="openAiModal"
      >
        ✦ AI 助手
      </button>
      <span v-if="store.previewPending" class="topbar-pending" role="status">正在生成预览…</span>
      <button
        type="button"
        class="btn btn-secondary btn-sm"
        :disabled="!canPreview || !hasLayoutOperations"
        :title="
          !hasLayoutOperations
            ? '当前操作栈没有视觉位置修改'
            : '仅保存视觉位置修改（标签：视觉位置）'
        "
        data-action="save-visual-positions"
        @click="onSaveVisualPositions"
      >
        保存视觉位置
      </button>
      <button
        type="button"
        class="btn btn-primary btn-sm"
        :disabled="!canPreview"
        :title="store.operationCount === 0 ? '还没有未保存的修改 (Ctrl+S)' : '预览全部修改并确认写入 (Ctrl+S)'"
        data-action="open-preview"
        @click="onMainPreview"
      >
        预览并保存 ({{ operationCountLabel }})
      </button>

      <section
        v-if="showDiagnostics"
        id="diagnostics-panel"
        class="diagnostics-panel"
        aria-label="校验诊断"
      >
        <header class="diagnostics-header">
          <h2 class="diagnostics-title">校验诊断</h2>
        </header>
        <p v-if="store.validationDiagnostics.length === 0" class="diagnostics-empty">
          没有发现问题
        </p>
        <ul v-else class="diagnostics-list">
          <li
            v-for="(diagnostic, index) in store.validationDiagnostics"
            :key="`${diagnostic.file}:${diagnostic.path}:${index}`"
            class="diagnostic-item"
            :class="`severity-${diagnostic.severity}`"
          >
            <div class="diagnostic-meta">
              <span
                class="badge"
                :class="diagnostic.severity === 'error' ? 'badge-error' : 'badge-warning'"
              >
                {{ diagnostic.severity === 'error' ? '错误' : '警告' }}
              </span>
              <span class="diagnostic-category">
                {{ formatDiagnosticCategory(diagnostic.category) }}
              </span>
              <span class="mono diagnostic-file">{{ diagnostic.file }}</span>
              <span class="mono diagnostic-path">{{ diagnostic.path }}</span>
            </div>
            <p class="diagnostic-message">{{ diagnostic.message }}</p>
            <p class="diagnostic-suggestion">{{ diagnostic.suggestion }}</p>
          </li>
        </ul>
      </section>
    </header>

    <aside class="left-pane" aria-label="地图结构">
      <header class="panel-header">
        <h2 class="panel-title">地图结构</h2>
        <span v-if="store.workspace" class="panel-count">
          共 {{ store.workspace.compiled.nodes.length }} 项
        </span>
      </header>
      <div class="left-body">
        <MapTree
          v-if="store.workspace"
          :workspace="store.workspace"
          :selection="store.selection"
          :search="search"
          @select="onTreeSelect"
          @enter-scope="onTreeEnterScope"
        />
        <p v-else-if="store.loading" class="pane-placeholder">正在加载地图结构…</p>
        <p v-else class="pane-placeholder">还没有可打开的模组</p>
      </div>
    </aside>

    <section class="canvas-pane" aria-label="地图画布">
      <div
        v-if="store.error"
        class="error-banner"
        role="alert"
        aria-label="错误提示"
      >
        <div class="error-body">
          <div class="error-main">
            <span class="error-code mono">{{ store.error.code }}</span>
            <span class="error-message">{{ store.error.message }}</span>
          </div>
          <ul v-if="errorDetails.length > 0" class="error-details">
            <li v-for="(line, index) in errorDetails" :key="`detail-${index}`">{{ line }}</li>
          </ul>
          <ul v-if="errorSuggestions.length > 0" class="error-suggestions">
            <li v-for="(suggestion, index) in errorSuggestions" :key="`suggestion-${index}`">
              {{ suggestion }}
            </li>
          </ul>
        </div>
        <button
          type="button"
          class="error-dismiss"
          aria-label="关闭错误提示"
          title="关闭错误提示"
          @click="store.clearError()"
        >
          ×
        </button>
      </div>
      <div class="scope-bar">
        <nav class="breadcrumb" aria-label="作用域">
          <button type="button" class="breadcrumb-link" @click="store.setScope(null)">世界</button>
          <template v-for="crumb in store.graphView.breadcrumb" :key="crumb.id">
            <span class="breadcrumb-sep" aria-hidden="true">›</span>
            <button
              type="button"
              class="breadcrumb-link"
              :class="{ 'is-current': store.scopeId === crumb.id }"
              @click="store.setScope(crumb.id)"
            >
              {{ crumb.name }}
            </button>
          </template>
        </nav>
        <span v-if="store.workspace" class="scope-summary">
          {{ store.graphView.nodes.length }} 个节点 · {{ store.graphView.edges.length }} 条通道
          <template v-if="layoutOperationCount > 0">
            · <span class="layout-pending">视觉位置待保存 ({{ layoutOperationCount }})</span>
          </template>
        </span>
      </div>
      <template v-if="store.workspace">
        <MapCanvas
          :background-url="store.backgroundUrl"
          :workspace="store.workspace"
          :view="store.graphView"
          :positions="store.layoutPositions"
          :selection="store.selection"
          :highlight="store.routeHighlight"
          :can-drag="!store.loading && store.canEditLayout"
          :subgraph-mode="store.subgraphLayoutMode"
          :can-auto-arrange="store.canEditLayout && store.graphView.scope.kind !== 'world'"
          @select="onCanvasSelect"
          @enter-scope="onCanvasEnterScope"
          @move-node="onCanvasMoveNode"
          @change-subgraph-mode="store.setSubgraphLayoutMode"
          @auto-arrange="store.autoArrangeCurrentScope()"
        />
      </template>
      <div v-else class="canvas-placeholder">
        <p v-if="store.loading">正在加载地图…</p>
        <p v-else>还没有可打开的模组</p>
      </div>
    </section>

    <aside class="inspector" aria-label="检查器">
      <div class="right-tabs" role="tablist" aria-label="右侧栏">
        <button
          type="button"
          role="tab"
          class="right-tab"
          :class="{ 'is-active': rightTab === 'inspector' }"
          :aria-selected="rightTab === 'inspector' ? 'true' : 'false'"
          @click="rightTab = 'inspector'"
        >
          检查器
        </button>
        <button
          type="button"
          role="tab"
          class="right-tab"
          :class="{ 'is-active': rightTab === 'route' }"
          :aria-selected="rightTab === 'route' ? 'true' : 'false'"
          @click="rightTab = 'route'"
        >
          路线试算
        </button>
      </div>
      <template v-if="store.workspace">
        <InspectorPanel
          v-if="rightTab === 'inspector'"
          :workspace="store.workspace"
          :selection="store.selection"
          :scope-id="store.scopeId"
          :layout-positions="store.layoutPositions"
          :validation-diagnostics="store.validationDiagnostics"
          :pending-operations="store.operations"
          @apply-operations="onInspectorApply"
          @request-impact-preview="onRequestImpactPreview"
          @open-route="openRoutePanel"
          @enter-scope="onTreeEnterScope"
        />
        <RouteTesterPanel
          v-else
          :workspace="store.workspace"
          :result="store.routeResult"
          :loading="store.routeLoading"
          :error="store.routeError"
          :active-leg-edge-id="store.activeRouteEdgeId"
          @run-route="onRunRoute"
          @locate-edge="onLocateEdge"
          @close="onRouteClose"
        />
      </template>
      <p v-else class="pane-placeholder">正在加载地图…</p>
    </aside>

    <footer class="statusbar">
      <span class="status-item">作用域：{{ scopeLabel }}</span>
      <span class="status-dot" aria-hidden="true">·</span>
      <span class="status-item">选中 {{ selectionCount }} 项</span>
      <span class="status-dot" aria-hidden="true">·</span>
      <span class="status-item" :class="{ 'is-dirty': store.operationCount > 0 }">
        未保存操作 {{ store.operationCount }} 项
      </span>
      <span class="status-dot" aria-hidden="true">·</span>
      <span class="status-item">
        版本 <span class="mono" :title="store.workspace?.version ?? ''">{{ versionPrefix }}</span>
      </span>
      <span class="status-spacer"></span>
      <span class="status-item">最近保存 {{ lastSavedLabel }}</span>
    </footer>

    <div v-if="toast" class="studio-toast" role="status">{{ toast }}</div>

    <SavePreviewModal
      v-if="previewOpen && store.workspace"
      :open="previewOpen"
      :preview="store.preview"
      :preview-label="previewLabel"
      :busy="store.applying"
      :preview-loading="modalPreviewLoading || store.previewPending || store.loading"
      :error="store.error"
      :conflict-files="store.conflictFiles"
      :impact-context="previewContext"
      @confirm-impact="onConfirmImpact"
      @accept-impact="onAcceptImpact"
      @apply="onApplyPreview"
      @reload="onReloadConflict"
      @close="closePreviewModal"
    />

    <AiAssistantModal
      v-if="store.workspace"
      :open="aiOpen"
      :workspace="store.workspace"
      :selection="store.selection"
      :scope-id="store.scopeId"
      :diagnostics="store.validationDiagnostics"
      :pack="store.aiPack"
      :parse-result="store.aiParse"
      :loading="store.aiLoading"
      :error="store.aiError"
      @request-pack="onAiRequestPack"
      @parse-text="onAiParseText"
      @apply-operations="onAiApplyOperations"
      @close="closeAiModal"
    />
  </div>
</template>

<style scoped>
.right-tabs {
  display: flex;
  flex: 0 0 auto;
  gap: var(--space-2);
  padding: 6px 12px;
  border-bottom: 1px solid var(--color-border-subtle);
  background: var(--color-bg-subtle);
}

.right-tab {
  flex: 1;
  height: 28px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  cursor: pointer;
  transition: var(--transition-colors);
}

.right-tab:hover {
  background: var(--color-bg-hover);
  color: var(--color-text);
}

.right-tab.is-active {
  border-color: var(--color-border);
  background: #ffffff;
  color: var(--color-primary-active);
  box-shadow: var(--shadow-xs);
}

.inspector > :deep(.inspector-panel),
.inspector > :deep(.route-panel) {
  flex: 1;
  min-height: 0;
}

.diagnostics-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  margin-left: 4px;
  padding: 0 5px;
  border-radius: var(--radius-pill);
  background: var(--color-bg-muted);
  color: var(--color-text-secondary);
  font-size: var(--text-2xs);
  font-weight: var(--weight-semibold);
  font-variant-numeric: tabular-nums;
}

.diagnostics-badge.has-errors {
  background: var(--color-danger-bg);
  color: var(--color-danger-text);
}

.diagnostics-badge.has-warnings {
  background: var(--color-warning-bg);
  color: var(--color-warning-text);
}

.btn.is-active {
  border-color: var(--color-primary-border);
  background: var(--color-primary-soft);
  color: var(--color-primary-active);
}

.topbar-pending {
  color: var(--color-warning-text);
  font-size: var(--text-2xs);
  white-space: nowrap;
}

.layout-pending {
  color: var(--color-warning-text);
  font-weight: var(--weight-medium);
}

.studio-toast {
  position: fixed;
  left: 50%;
  bottom: 42px;
  z-index: var(--z-toast);
  transform: translateX(-50%);
  padding: 8px 14px;
  border-radius: var(--radius-md);
  background: var(--color-toast-bg);
  color: var(--color-toast-text);
  font-size: var(--text-xs);
  box-shadow: var(--shadow-md);
  max-width: min(560px, calc(100vw - 48px));
}
</style>
