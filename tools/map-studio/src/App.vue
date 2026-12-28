<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useStudioStore } from './store'
import type { Selection } from './types'
import MapTree from './components/MapTree.vue'
import MapCanvas from './components/MapCanvas.vue'
import { formatDiagnosticCategory } from './utils/format'

interface InspectorExtra {
  label: string
  value: string
}

interface InspectorDetails {
  kindLabel: string
  name: string
  id: string
  type: string
  tags: string[]
  sourceFile: string | null
  lockedReason: string | null
  extra: InspectorExtra[]
}

const store = useStudioStore()
const search = ref('')
const showDiagnostics = ref(false)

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

function fileForSource(sourceFile: string | null) {
  if (!sourceFile || !store.workspace) return null
  return (
    store.workspace.mapFiles.find(
      (file) => file.file === sourceFile || file.logicalPath === sourceFile,
    ) ?? null
  )
}

const inspectorDetails = computed<InspectorDetails | null>(() => {
  if (!store.workspace || !store.selection) return null
  if (store.selection.kind === 'edge') {
    const edge = store.selectedEdge
    if (!edge) return null
    const declaration = store.workspace.edgeDeclarations.find(
      (item) => item.id === edge.declarationId,
    )
    const sourceFile = edge.sourceFile ?? declaration?.sourceFile ?? null
    const file = fileForSource(sourceFile)
    const fromNode = store.workspace.compiled.nodes.find((node) => node.id === edge.from)
    const toNode = store.workspace.compiled.nodes.find((node) => node.id === edge.to)
    const extra: InspectorExtra[] = [
      { label: '起点', value: edge.from },
      { label: '终点', value: edge.to },
      { label: '耗时', value: `${edge.timeCost} 分钟` },
    ]
    if (edge.condition) extra.push({ label: '通行条件', value: edge.condition })
    return {
      kindLabel: '通道',
      name: `${fromNode?.name ?? edge.from} → ${toNode?.name ?? edge.to}`,
      id: edge.id,
      type: '通道',
      tags: [],
      sourceFile,
      lockedReason: file?.locked ? file.lockedReason ?? '文件已锁定' : null,
      extra,
    }
  }
  const node = store.selectedNode
  if (!node) return null
  const record =
    store.workspace.places.find((place) => place.id === node.id) ??
    store.workspace.regions.find((region) => region.id === node.id)
  const sourceFile = record?.sourceFile ?? null
  const file = fileForSource(sourceFile)
  const extra: InspectorExtra[] = []
  if (node.parent) extra.push({ label: '上级', value: node.parent })
  if (node.kind === 'region' && node.defaultEntry) {
    extra.push({ label: '默认入口', value: node.defaultEntry })
  }
  if (node.accessCondition) extra.push({ label: '通行条件', value: node.accessCondition })
  return {
    kindLabel: node.kind === 'region' ? '区域' : '地点',
    name: node.name,
    id: node.id,
    type: node.type ?? '—',
    tags: [...(node.tags ?? [])],
    sourceFile,
    lockedReason: file?.locked ? file.lockedReason ?? '文件已锁定' : null,
    extra,
  }
})

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return target instanceof HTMLElement && target.isContentEditable
}

function handleKeydown(event: KeyboardEvent): void {
  if (!event.ctrlKey && !event.metaKey) return
  if (isEditableTarget(event.target)) return
  const key = event.key.toLowerCase()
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
        :aria-expanded="showDiagnostics ? 'true' : 'false'"
        aria-controls="diagnostics-panel"
        title="校验"
        @click="showDiagnostics = !showDiagnostics"
      >
        校验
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
        </span>
      </div>
      <template v-if="store.workspace">
        <MapCanvas
          :workspace="store.workspace"
          :view="store.graphView"
          :positions="store.layoutPositions"
          :selection="store.selection"
          :highlight="store.routeHighlight"
          :can-drag="false"
          @select="onCanvasSelect"
          @enter-scope="onCanvasEnterScope"
        />
      </template>
      <div v-else class="canvas-placeholder">
        <p v-if="store.loading">正在加载地图…</p>
        <p v-else>还没有可打开的模组</p>
      </div>
    </section>

    <aside class="inspector" aria-label="检查器">
      <header class="panel-header">
        <h2 class="panel-title">检查器</h2>
        <span v-if="inspectorDetails" class="badge badge-neutral">
          {{ inspectorDetails.kindLabel }}
        </span>
      </header>
      <div class="inspector-body">
        <template v-if="inspectorDetails">
          <div v-if="inspectorDetails.lockedReason" class="locked-notice" role="note">
            <strong>此文件已锁定，只能查看</strong>
            <p>{{ inspectorDetails.lockedReason }}</p>
          </div>
          <div class="inspector-overview">
            <h3 class="inspector-name">{{ inspectorDetails.name }}</h3>
            <p class="inspector-sub">{{ inspectorDetails.kindLabel }}</p>
          </div>
          <dl class="inspector-fields">
            <div class="inspector-field">
              <dt>名称</dt>
              <dd>{{ inspectorDetails.name }}</dd>
            </div>
            <div class="inspector-field">
              <dt>类型</dt>
              <dd>{{ inspectorDetails.type }}</dd>
            </div>
            <div class="inspector-field">
              <dt>ID</dt>
              <dd class="mono">{{ inspectorDetails.id }}</dd>
            </div>
            <div class="inspector-field">
              <dt>标签</dt>
              <dd>
                <span v-if="inspectorDetails.tags.length === 0" class="muted">无</span>
                <span v-for="tag in inspectorDetails.tags" :key="tag" class="tag-chip">
                  {{ tag }}
                </span>
              </dd>
            </div>
            <div class="inspector-field">
              <dt>来源文件</dt>
              <dd class="mono">{{ inspectorDetails.sourceFile ?? '—' }}</dd>
            </div>
            <div
              v-for="extra in inspectorDetails.extra"
              :key="extra.label"
              class="inspector-field"
            >
              <dt>{{ extra.label }}</dt>
              <dd :class="{ mono: extra.label !== '耗时' }">{{ extra.value }}</dd>
            </div>
          </dl>
        </template>
        <p v-else class="inspector-empty">从左侧选择地点/区域/边查看详情</p>
      </div>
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
  </div>
</template>
