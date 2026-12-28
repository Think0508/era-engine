<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { isValidNewMapFilePath } from '../../shared/contracts'
import type { DiagnosticDto, ModWorkspaceDto, Operation } from '../../shared/contracts'
import type { Selection } from '../types'
import PlaceForm from './PlaceForm.vue'
import RegionForm from './RegionForm.vue'
import EdgeForm from './EdgeForm.vue'
import LayoutInspector from './LayoutInspector.vue'
import { layoutTargetFileForScope } from '../utils/layout-file'

const props = withDefaults(
  defineProps<{
    workspace: ModWorkspaceDto
    selection: Selection | null
    scopeId: string | null
    layoutPositions: Record<string, { x: number; y: number; w: number; h: number }>
    validationDiagnostics: DiagnosticDto[]
    pendingOperations?: Operation[]
  }>(),
  { pendingOperations: () => [] },
)

const emit = defineEmits<{
  'apply-operations': [operations: Operation[]]
  'request-impact-preview': [operation: Operation]
  'open-route': []
  'enter-scope': [id: string]
}>()

type CreateMode = 'place' | 'region' | 'edge'

const createMode = ref<CreateMode | null>(null)
const formResetKey = ref(0)
const layoutOpen = ref(false)

watch(
  () => [props.selection?.kind, props.selection?.id],
  () => {
    createMode.value = null
  },
)

watch(
  () => [props.selection?.kind, props.selection?.id, createMode.value],
  () => {
    layoutOpen.value = false
  },
)

function onLayoutToggle(event: Event): void {
  layoutOpen.value = (event.currentTarget as HTMLDetailsElement | null)?.open ?? false
}

const layoutTargetFile = computed(() => layoutTargetFileForScope(props.workspace, props.scopeId))
const layoutStatusLabel = computed(() => {
  const target = layoutTargetFile.value
  const repoFile = `mods/${props.workspace.modName}/${target}`
  const existing = props.workspace.layouts.some((layout) => {
    const file = layout.file.replace(/^\/+/, '')
    return file === repoFile || file === target
  })
  return existing ? '已有布局' : '新布局文件'
})

const isReadOnlyMod = computed(() => !props.workspace.metaIdValid)
const metaDiagnostic = computed(
  () => props.workspace.diagnostics.find((diagnostic) => diagnostic.category === 'meta') ?? null,
)
const modReadOnlyReason = computed(() => {
  if (!isReadOnlyMod.value) return null
  if (metaDiagnostic.value) {
    return `${metaDiagnostic.value.message}（${metaDiagnostic.value.suggestion}）`
  }
  return 'meta_id_mismatch：meta.toml 中的 id 与模组目录名不一致，只能只读查看。'
})

function toLogicalPath(value: string | null | undefined): string | null {
  if (!value) return null
  const prefix = `mods/${props.workspace.modName}/`
  if (value.startsWith(prefix)) return value.slice(prefix.length)
  if (value.startsWith('maps/')) return value
  return value
}

function findMapFile(value: string | null | undefined) {
  if (!value) return null
  const logical = toLogicalPath(value)
  return (
    props.workspace.mapFiles.find(
      (file) =>
        file.file === value ||
        file.logicalPath === value ||
        (logical !== null && (file.logicalPath === logical || file.file === value)),
    ) ?? null
  )
}

const selectedRecord = computed(() => {
  const selection = props.selection
  if (!selection) return null
  if (selection.kind === 'place') {
    return props.workspace.places.find((place) => place.id === selection.id) ?? null
  }
  if (selection.kind === 'region') {
    return props.workspace.regions.find((region) => region.id === selection.id) ?? null
  }
  return null
})

const selectedEdgeDeclaration = computed(() => {
  const selection = props.selection
  if (!selection || selection.kind !== 'edge') return null
  const edge = props.workspace.compiled.edges.find((item) => item.id === selection.id)
  const byExpanded =
    props.workspace.edgeDeclarations.find(
      (declaration) =>
        declaration.id === selection.id ||
        declaration.expandedEdgeIds.includes(selection.id) ||
        selection.id.startsWith(`${declaration.id}:`),
    ) ?? null
  if (edge) {
    return (
      props.workspace.edgeDeclarations.find(
        (declaration) => declaration.id === edge.declarationId,
      ) ??
      byExpanded ??
      null
    )
  }
  return byExpanded
})

const selectedSourceFile = computed<string | null>(() => {
  const selection = props.selection
  if (!selection) return null
  if (selection.kind === 'edge') {
    const edge = props.workspace.compiled.edges.find((item) => item.id === selection.id)
    return (
      selectedEdgeDeclaration.value?.sourceFile ??
      edge?.sourceFile ??
      selection.sourceFile ??
      null
    )
  }
  return (
    (selectedRecord.value
      ? 'sourceFile' in selectedRecord.value
        ? selectedRecord.value.sourceFile
        : null
      : null) ??
    selection.sourceFile ??
    null
  )
})

const selectedLockedReason = computed(() => {
  const file = findMapFile(selectedSourceFile.value)
  return file?.locked ? file.lockedReason ?? '文件已锁定' : null
})

const panelReadOnlyReason = computed(() => modReadOnlyReason.value ?? selectedLockedReason.value)

const selectedDiagnostics = computed(() => {
  const selection = props.selection
  if (!selection) return []
  const declarationId = selectedEdgeDeclaration.value?.id ?? null
  const sourceFile = selectedSourceFile.value
  const sourceLogical = toLogicalPath(sourceFile)
  const matches = props.validationDiagnostics.filter((diagnostic) => {
    if (diagnostic.entry) {
      if (selection.kind === 'edge') {
        if (
          diagnostic.entry.kind === 'edge_declaration' &&
          (diagnostic.entry.id === selection.id || diagnostic.entry.id === declarationId)
        ) {
          return true
        }
      } else if (
        diagnostic.entry.kind === selection.kind &&
        diagnostic.entry.id === selection.id
      ) {
        return true
      }
    }
    return (
      sourceFile !== null &&
      (diagnostic.file === sourceFile ||
        diagnostic.file === sourceLogical ||
        diagnostic.file.replace(/^\/+/, '') === sourceFile.replace(/^\/+/, ''))
    )
  })
  return matches.slice(0, 3)
})

const selectedKindLabel = computed(() => {
  if (createMode.value === 'place') return '新建地点'
  if (createMode.value === 'region') return '新建区域'
  if (createMode.value === 'edge') return '新建通道'
  if (!props.selection) return null
  if (props.selection.kind === 'edge') return '通道'
  if (props.selection.kind === 'region') return '区域'
  return '地点'
})

const selectedTitle = computed(() => {
  if (!props.selection) return null
  if (props.selection.kind === 'edge') {
    const declaration = selectedEdgeDeclaration.value
    if (declaration) return `${declaration.from} → ${declaration.to}`
    return props.selection.id
  }
  const record = selectedRecord.value
  return record?.name ?? props.selection.id
})

const lockedFileCount = computed(
  () => props.workspace.mapFiles.filter((file) => file.locked).length,
)

const CATEGORY_FOR_KIND: Record<CreateMode, 'places' | 'regions' | 'edges'> = {
  place: 'places',
  region: 'regions',
  edge: 'edges',
}

function scopeRecord(nodeId: string): { sourceFile: string; parent: string | null } | null {
  const place = props.workspace.places.find((item) => item.id === nodeId)
  if (place) return { sourceFile: place.sourceFile, parent: place.parent }
  const region = props.workspace.regions.find((item) => item.id === nodeId)
  if (region) return { sourceFile: region.sourceFile, parent: region.parent }
  return null
}

function suggestedFileFor(kind: CreateMode): string | undefined {
  if (!props.scopeId) return undefined
  const category = CATEGORY_FOR_KIND[kind]
  const visited = new Set<string>()
  let currentId: string | null = props.scopeId
  while (currentId !== null && !visited.has(currentId)) {
    visited.add(currentId)
    const record = scopeRecord(currentId)
    if (!record) break
    const logical = toLogicalPath(record.sourceFile)
    if (logical !== null) {
      const mapFile = findMapFile(logical)
      const categoryMatches =
        mapFile?.category === category || isValidNewMapFilePath(logical, category)
      if (categoryMatches && mapFile?.locked !== true) return logical
    }
    currentId = record.parent
  }
  return undefined
}

const hasMoreDiagnostics = computed(() => {
  if (!props.selection) return false
  const selection = props.selection
  const declarationId = selectedEdgeDeclaration.value?.id ?? null
  const sourceFile = selectedSourceFile.value
  const sourceLogical = toLogicalPath(sourceFile)
  return (
    props.validationDiagnostics.filter((diagnostic) => {
      if (diagnostic.entry) {
        if (selection.kind === 'edge') {
          if (
            diagnostic.entry.kind === 'edge_declaration' &&
            (diagnostic.entry.id === selection.id || diagnostic.entry.id === declarationId)
          ) {
            return true
          }
        } else if (
          diagnostic.entry.kind === selection.kind &&
          diagnostic.entry.id === selection.id
        ) {
          return true
        }
      }
      return (
        sourceFile !== null &&
        (diagnostic.file === sourceFile ||
          diagnostic.file === sourceLogical ||
          diagnostic.file.replace(/^\/+/, '') === sourceFile.replace(/^\/+/, ''))
      )
    }).length > selectedDiagnostics.value.length
  )
})

function startCreate(mode: CreateMode): void {
  if (isReadOnlyMod.value) return
  createMode.value = mode
  formResetKey.value += 1
}

function onFormApply(operations: Operation[]): void {
  emit('apply-operations', operations)
}

function onRequestImpact(operation: Operation): void {
  emit('request-impact-preview', operation)
}

function onFormClose(): void {
  if (createMode.value !== null) createMode.value = null
  formResetKey.value += 1
}

function onLayoutApply(operations: Operation[]): void {
  emit('apply-operations', operations)
}
</script>

<template>
  <div class="inspector-panel">
    <header class="inspector-panel-head">
      <div class="inspector-panel-title">
        <h2>检查器</h2>
        <span v-if="selectedKindLabel" class="kind-badge">{{ selectedKindLabel }}</span>
      </div>
      <div class="create-actions" role="group" aria-label="新建条目">
        <button
          type="button"
          class="create-btn"
          aria-label="新建地点"
          title="新建地点"
          :disabled="isReadOnlyMod"
          @click="startCreate('place')"
        >
          ＋ 地点
        </button>
        <button
          type="button"
          class="create-btn"
          aria-label="新建区域"
          title="新建区域"
          :disabled="isReadOnlyMod"
          @click="startCreate('region')"
        >
          ＋ 区域
        </button>
        <button
          type="button"
          class="create-btn"
          aria-label="新建通道"
          title="新建通道"
          :disabled="isReadOnlyMod"
          @click="startCreate('edge')"
        >
          ＋ 通道
        </button>
      </div>
    </header>

    <div class="inspector-panel-body">
      <div v-if="panelReadOnlyReason" class="readonly-notice" role="note">
        <strong>{{ isReadOnlyMod ? '此模组为只读（meta_id_mismatch）' : '此文件已锁定，只能查看' }}</strong>
        <p>{{ panelReadOnlyReason }}</p>
      </div>

      <template v-if="createMode !== null">
        <div class="form-mode-head">
          <h3>{{ selectedKindLabel }}</h3>
          <button type="button" class="back-btn" @click="onFormClose">返回</button>
        </div>
        <PlaceForm
          v-if="createMode === 'place'"
          :key="`create-place-${formResetKey}`"
          :workspace="workspace"
          :selection="null"
          mode="create"
          :suggested-file="suggestedFileFor('place')"
          @apply-operations="onFormApply"
          @request-impact-preview="onRequestImpact"
          @close="onFormClose"
        />
        <RegionForm
          v-else-if="createMode === 'region'"
          :key="`create-region-${formResetKey}`"
          :workspace="workspace"
          :selection="null"
          mode="create"
          :suggested-file="suggestedFileFor('region')"
          @apply-operations="onFormApply"
          @request-impact-preview="onRequestImpact"
          @close="onFormClose"
        />
        <EdgeForm
          v-else
          :key="`create-edge-${formResetKey}`"
          :workspace="workspace"
          :selection="null"
          mode="create"
          :suggested-file="suggestedFileFor('edge')"
          @apply-operations="onFormApply"
          @request-impact-preview="onRequestImpact"
          @close="onFormClose"
        />
      </template>

      <template v-else-if="selection">
        <div class="selection-summary">
          <h3 class="selection-title">{{ selectedTitle }}</h3>
          <p class="selection-meta">
            {{ selection.kind === 'edge' ? '通道' : selection.kind === 'region' ? '区域' : '地点' }}
            <span v-if="selectedSourceFile" class="mono" :title="selectedSourceFile">
              · {{ selectedSourceFile }}
            </span>
          </p>
        </div>

        <ul v-if="selectedDiagnostics.length > 0" class="selection-diagnostics">
          <li
            v-for="(diagnostic, index) in selectedDiagnostics"
            :key="`${diagnostic.path}:${index}`"
            class="selection-diagnostic"
            :class="`severity-${diagnostic.severity}`"
          >
            <span class="diagnostic-tag">{{ diagnostic.severity === 'error' ? '错误' : '警告' }}</span>
            <span>{{ diagnostic.message }}</span>
            <span v-if="diagnostic.suggestion" class="diagnostic-hint">{{ diagnostic.suggestion }}</span>
          </li>
          <li v-if="hasMoreDiagnostics" class="selection-diagnostic-more">还有更多诊断，可在顶部“校验”中查看。</li>
        </ul>

        <PlaceForm
          v-if="selection.kind === 'place'"
          :key="`edit-place-${selection.id}-${formResetKey}`"
          :workspace="workspace"
          :selection="selection"
          mode="edit"
          @apply-operations="onFormApply"
          @request-impact-preview="onRequestImpact"
          @close="onFormClose"
        />
        <RegionForm
          v-else-if="selection.kind === 'region'"
          :key="`edit-region-${selection.id}-${formResetKey}`"
          :workspace="workspace"
          :selection="selection"
          mode="edit"
          @apply-operations="onFormApply"
          @request-impact-preview="onRequestImpact"
          @close="onFormClose"
        />
        <EdgeForm
          v-else
          :key="`edit-edge-${selection.id}-${formResetKey}`"
          :workspace="workspace"
          :selection="selection"
          mode="edit"
          @apply-operations="onFormApply"
          @request-impact-preview="onRequestImpact"
          @close="onFormClose"
        />
      </template>

      <div v-else class="inspector-empty">
        <p class="empty-lead">在左侧选择一个地点、区域或通道，或从这里开始。</p>
        <div class="quick-grid">
          <button
            type="button"
            class="quick-card"
            data-action="add-place"
            :disabled="isReadOnlyMod"
            @click="startCreate('place')"
          >
            <span class="quick-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <path d="M9 3.5v11M3.5 9h11" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" />
              </svg>
            </span>
            <span class="quick-title">添加地点</span>
            <span class="quick-sub">新建可到达的地点</span>
          </button>
          <button
            type="button"
            class="quick-card"
            data-action="add-region"
            :disabled="isReadOnlyMod"
            @click="startCreate('region')"
          >
            <span class="quick-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <rect x="3" y="3.5" width="12" height="11" rx="2" stroke="currentColor" stroke-width="1.75" stroke-dasharray="2.5 2" />
              </svg>
            </span>
            <span class="quick-title">添加区域</span>
            <span class="quick-sub">组织地点与默认入口</span>
          </button>
          <button
            type="button"
            class="quick-card"
            data-action="add-edge"
            :disabled="isReadOnlyMod"
            @click="startCreate('edge')"
          >
            <span class="quick-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <path d="M4 14L14 4M14 4H9M14 4v5" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </span>
            <span class="quick-title">添加通道</span>
            <span class="quick-sub">连接两个地点或区域</span>
          </button>
          <button type="button" class="quick-card" data-action="open-route" @click="emit('open-route')">
            <span class="quick-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <circle cx="4.5" cy="13" r="1.75" stroke="currentColor" stroke-width="1.75" />
                <circle cx="13.5" cy="5" r="1.75" stroke="currentColor" stroke-width="1.75" />
                <path d="M6.2 11.8L11.8 6.2" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" />
              </svg>
            </span>
            <span class="quick-title">试算路线</span>
            <span class="quick-sub">检查能否按时到达</span>
          </button>
        </div>
        <section class="structure-tips" aria-label="结构提示">
          <h3>结构提示</h3>
          <p>区域决定归属与默认入口，本身不是通路；通行靠通道。</p>
          <p><code class="mono">parent</code> 只表达归属关系，不会自动产生通路。</p>
        </section>
        <p v-if="lockedFileCount > 0" class="locked-files-hint">
          {{ lockedFileCount }} 个文件已锁定，只读展示。
        </p>
      </div>

      <details
        class="layout-disclosure"
        :open="layoutOpen"
        @toggle="onLayoutToggle"
      >
        <summary class="layout-disclosure-summary">
          <span class="layout-disclosure-title">视觉布局设置（可选）</span>
          <span class="layout-disclosure-meta">
            {{ layoutStatusLabel }} · {{ layoutTargetFile }}
          </span>
        </summary>
        <LayoutInspector
          :workspace="workspace"
          :scope-id="scopeId"
          :selection="createMode === null ? selection : null"
          :layout-positions="layoutPositions"
          :pending-operations="pendingOperations"
          @apply-operations="onLayoutApply"
        />
      </details>
    </div>
  </div>
</template>

<style scoped>
.inspector-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
}

.inspector-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  min-height: var(--panel-header-h);
  padding: 6px var(--inspector-pad);
  border-bottom: 1px solid var(--color-border-subtle);
  background: var(--color-bg-panel);
}

.inspector-panel-title {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
}

.inspector-panel-title h2 {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  color: var(--color-text);
  white-space: nowrap;
}

.kind-badge {
  padding: 1px 7px;
  border-radius: var(--radius-pill);
  background: var(--color-bg-muted);
  color: var(--color-text-secondary);
  font-size: var(--text-2xs);
  font-weight: var(--weight-semibold);
  white-space: nowrap;
}

.create-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}

.create-btn {
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: #ffffff;
  color: var(--color-text-secondary);
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  cursor: pointer;
  transition: var(--transition-colors);
}

.create-btn:hover:not(:disabled) {
  border-color: var(--color-primary-border);
  background: var(--color-primary-soft);
  color: var(--color-primary-active);
}

.create-btn:disabled {
  cursor: not-allowed;
  color: var(--color-text-disabled);
  background: var(--color-bg-muted);
}

.inspector-panel-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px var(--inspector-pad) 20px;
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.readonly-notice {
  padding: 8px 10px;
  border: 1px solid var(--color-warning-border);
  border-radius: var(--radius-sm);
  background: var(--color-warning-bg);
  color: var(--color-warning-text);
  font-size: var(--text-xs);
}

.readonly-notice strong {
  display: block;
  margin-bottom: 2px;
  font-weight: var(--weight-semibold);
}

.readonly-notice p {
  margin: 0;
  overflow-wrap: anywhere;
}

.form-mode-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}

.form-mode-head h3 {
  margin: 0;
  font-size: var(--text-md);
  font-weight: var(--weight-semibold);
  color: var(--color-text);
}

.back-btn {
  padding: 2px 6px;
  border: none;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-primary);
  font-size: var(--text-xs);
  cursor: pointer;
}

.back-btn:hover {
  background: var(--color-primary-soft);
  text-decoration: underline;
}

.selection-summary {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.selection-title {
  margin: 0;
  font-size: var(--text-md);
  font-weight: var(--weight-semibold);
  color: var(--color-text);
  overflow-wrap: anywhere;
}

.selection-meta {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-text-muted);
  overflow-wrap: anywhere;
}

.selection-diagnostics {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.selection-diagnostic {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-danger-border);
  background: var(--color-danger-bg);
  color: var(--color-danger-text);
  font-size: var(--text-xs);
}

.selection-diagnostic.severity-warning {
  border-color: var(--color-warning-border);
  background: var(--color-warning-bg);
  color: var(--color-warning-text);
}

.diagnostic-tag {
  font-weight: var(--weight-semibold);
}

.diagnostic-hint {
  color: var(--color-text-muted);
}

.selection-diagnostic-more {
  font-size: var(--text-2xs);
  color: var(--color-text-muted);
}

.inspector-empty {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.empty-lead {
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}

.quick-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-4);
}

.quick-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  min-height: 84px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: #ffffff;
  color: var(--color-text);
  text-align: left;
  cursor: pointer;
  transition: var(--transition-colors), box-shadow var(--dur-fast) var(--ease-standard);
}

.quick-card:hover:not(:disabled) {
  border-color: var(--color-primary-border);
  background: var(--color-primary-soft);
  box-shadow: var(--shadow-xs);
}

.quick-card:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.quick-icon {
  display: inline-flex;
  color: var(--color-primary);
  margin-bottom: 2px;
}

.quick-title {
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  color: var(--color-text);
}

.quick-sub {
  font-size: var(--text-2xs);
  line-height: var(--leading-normal);
  color: var(--color-text-muted);
}

.structure-tips {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding-left: 8px;
  border-left: 2px solid var(--color-border-subtle);
}

.structure-tips h3 {
  margin: 0 0 2px;
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  color: var(--color-text-secondary);
}

.structure-tips p {
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text-muted);
}

.locked-files-hint {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-text-muted);
}

.layout-disclosure {
  border-top: 1px solid var(--color-border-subtle);
  padding-top: var(--space-4);
}

.layout-disclosure-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 10px;
  cursor: pointer;
  list-style: none;
  user-select: none;
}

.layout-disclosure-summary::-webkit-details-marker {
  display: none;
}

.layout-disclosure-summary::before {
  content: '▸';
  color: var(--color-text-muted);
  font-size: var(--text-xs);
}

.layout-disclosure[open] > .layout-disclosure-summary::before {
  content: '▾';
}

.layout-disclosure-title {
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  color: var(--color-text-secondary);
}

.layout-disclosure-meta {
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
  word-break: break-all;
}

.layout-disclosure > :deep(.layout-inspector) {
  margin-top: var(--space-4);
  padding-top: var(--space-4);
  border-top: 1px solid var(--color-border-subtle);
}
</style>
