<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type {
  ApiErrorResponse,
  DiagnosticDto,
  FileChangeDto,
  Operation,
  PreviewResponse,
} from '../../shared/contracts'
import { formatFileStatus, formatImpactAction } from '../utils/format'

const props = defineProps<{
  open: boolean
  preview: PreviewResponse | null
  previewLabel?: string | null
  busy: boolean
  previewLoading?: boolean
  error: ApiErrorResponse | null
  conflictFiles: string[]
  impactContext: 'save' | 'delete'
}>()

const emit = defineEmits<{
  'confirm-impact': []
  'accept-impact': [cleanup: Operation[]]
  apply: [previewId: string]
  reload: []
  close: []
}>()

const dialogEl = ref<HTMLElement | null>(null)
const selectedFileIndex = ref(0)
const selectedDiagnosticIndex = ref<number | null>(null)
const selectedCleanupIndices = ref<number[]>([])
let previouslyFocused: HTMLElement | null = null

const isConflict = computed(() => props.error?.code === 'conflict')
const readyPreview = computed(() =>
  props.preview && props.preview.status === 'ready' ? props.preview : null,
)
const impactPreview = computed(() =>
  props.preview && props.preview.status === 'impact_required' ? props.preview : null,
)
const currentImpact = computed(() => readyPreview.value?.impact ?? impactPreview.value?.impact ?? null)
const modalTitle = computed(() => {
  const label = props.previewLabel ?? readyPreview.value?.label ?? null
  return label ? `保存预览 · ${label}` : '保存预览'
})

const headerSubtitle = computed(() => {
  if (isConflict.value) return '磁盘上的文件已发生变化'
  if (props.busy) {
    return readyPreview.value ? '正在写入…' : '正在加载…'
  }
  if (props.previewLoading) return '正在生成预览…'
  if (readyPreview.value) {
    const count = readyPreview.value.summary.operationCount
    const errors = readyPreview.value.summary.errorCount
    return errors > 0 ? `${count} 项操作 · 发现 ${errors} 个错误` : `${count} 项操作 · 等待确认`
  }
  if (impactPreview.value) return '需要确认影响'
  if (props.error) return '预览失败'
  return '尚未生成预览'
})

function formatErrorDetails(details: unknown): string[] {
  if (details === undefined || details === null) return []
  if (typeof details !== 'object' || Array.isArray(details)) {
    return [`详情：${String(details)}`]
  }
  return Object.entries(details as Record<string, unknown>).map(([key, value]) => {
    if (value === null || value === undefined) return `${key}：无`
    if (typeof value === 'object') {
      try {
        return `${key}：${JSON.stringify(value)}`
      } catch {
        return `${key}：${String(value)}`
      }
    }
    return `${key}：${String(value)}`
  })
}

const errorDetailLines = computed(() => formatErrorDetails(props.error?.details))
const errorSuggestions = computed(() => props.error?.suggestions ?? [])

const hasCanonicalized = computed(
  () => readyPreview.value?.files.some((file) => file.canonicalized) === true,
)
function lineHasTomlComment(line: string): boolean {
  let quote: '"' | "'" | '"""' | "'''" | null = null
  let escaped = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (quote === '"""' || quote === "'''") {
      const token = quote
      if (token === '"""' && ch === '\\') {
        i += 1
        continue
      }
      if (line.startsWith(token, i)) {
        quote = null
        i += token.length - 1
      }
      continue
    }
    if (quote === '"') {
      if (escaped) {
        escaped = false
        continue
      }
      if (ch === '\\') {
        escaped = true
        continue
      }
      if (ch === '"') quote = null
      continue
    }
    if (quote === "'") {
      if (ch === "'") quote = null
      continue
    }
    if (ch === '"') {
      if (line.startsWith('"""', i)) {
        quote = '"""'
        i += 2
      } else {
        quote = '"'
      }
      continue
    }
    if (ch === "'") {
      if (line.startsWith("'''", i)) {
        quote = "'''"
        i += 2
      } else {
        quote = "'"
      }
      continue
    }
    if (ch === '#') {
      const before = line.slice(0, i)
      if (before.trim() === '' || /\s$/.test(before)) return true
    }
  }
  return false
}

function textHasTomlComments(text: string): boolean {
  return text.split(/\r?\n/).some((line) => lineHasTomlComment(line))
}

const canonicalCommentsExist = computed(
  () =>
    readyPreview.value?.files.some(
      (file) => file.canonicalized && textHasTomlComments(file.oldText ?? ''),
    ) === true,
)

const selectedFile = computed<FileChangeDto | null>(() => {
  const files = readyPreview.value?.files ?? []
  if (files.length === 0) return null
  const index = Math.min(Math.max(selectedFileIndex.value, 0), files.length - 1)
  return files[index] ?? null
})

interface DiffRow {
  kind: 'add' | 'del' | 'context' | 'hunk' | 'meta'
  oldLine: number | null
  newLine: number | null
  marker: string
  code: string
}

function parseUnifiedDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = []
  const lines = diff.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  let oldNo = 0
  let newNo = 0
  let seenHunk = false
  for (const rawLine of lines) {
    const raw = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw)
    if (hunk) {
      seenHunk = true
      oldNo = Number(hunk[1])
      newNo = Number(hunk[2])
      rows.push({ kind: 'hunk', oldLine: null, newLine: null, marker: '', code: raw })
      continue
    }
    const isHeaderPrefix = raw.startsWith('--- ') || raw.startsWith('+++ ')
    const isFileHeaderLine =
      isHeaderPrefix &&
      (!seenHunk || /^(--- (a\/|\/dev\/null)|\+\+\+ (b\/|\/dev\/null))/.test(raw))
    if (
      isFileHeaderLine ||
      raw.startsWith('diff --git') ||
      raw.startsWith('index ') ||
      raw.startsWith('\\ No newline')
    ) {
      rows.push({ kind: 'meta', oldLine: null, newLine: null, marker: '', code: raw })
      continue
    }
    if (raw.startsWith('+')) {
      rows.push({
        kind: 'add',
        oldLine: null,
        newLine: newNo,
        marker: '+',
        code: raw.slice(1),
      })
      newNo += 1
      continue
    }
    if (raw.startsWith('-')) {
      rows.push({
        kind: 'del',
        oldLine: oldNo,
        newLine: null,
        marker: '-',
        code: raw.slice(1),
      })
      oldNo += 1
      continue
    }
    if (raw.startsWith(' ') || raw === '') {
      rows.push({
        kind: 'context',
        oldLine: oldNo,
        newLine: newNo,
        marker: ' ',
        code: raw.startsWith(' ') ? raw.slice(1) : raw,
      })
      oldNo += 1
      newNo += 1
      continue
    }
    rows.push({ kind: 'meta', oldLine: null, newLine: null, marker: '', code: raw })
  }
  return rows
}

const selectedDiff = computed(() => {
  const file = selectedFile.value
  if (!file) return { rows: [] as DiffRow[], added: 0, removed: 0 }
  const rows = parseUnifiedDiff(file.unifiedDiff)
  let added = 0
  let removed = 0
  for (const row of rows) {
    if (row.kind === 'add') added += 1
    if (row.kind === 'del') removed += 1
  }
  return { rows, added, removed }
})

function baseName(path: string): string {
  const parts = path.split('/')
  return parts[parts.length - 1] ?? path
}

function selectFile(index: number): void {
  selectedFileIndex.value = index
}

interface ImpactSegment {
  text: string
  mono?: boolean
}

interface ImpactGroup {
  key: string
  title: string
  count: number
  items: ImpactSegment[][]
}

function actionLabel(action: 'update' | 'delete' | 'reparent' | 'cascade-delete'): string {
  return `将${formatImpactAction(action)}`
}

const impactGroups = computed<ImpactGroup[]>(() => {
  const impact = currentImpact.value
  if (!impact) return []
  return [
    {
      key: 'nodes',
      title: '节点',
      count: impact.nodes.length,
      items: impact.nodes.map((node) => [
        { text: `${actionLabel(node.action)} ` },
        { text: node.kind === 'region' ? '区域' : '地点' },
        { text: ' ' },
        { text: node.id, mono: true },
      ]),
    },
    {
      key: 'edges',
      title: '通道',
      count: impact.edges.length,
      items: impact.edges.map((edge) => [
        { text: `${actionLabel(edge.action)} ` },
        { text: edge.baseId, mono: true },
        { text: `（${edge.expandedEdgeIds.length} 条有向边，` },
        { text: edge.sourceFile, mono: true },
        { text: '）' },
      ]),
    },
    {
      key: 'defaultEntries',
      title: '默认入口',
      count: impact.defaultEntries.length,
      items: impact.defaultEntries.map((entry) => [
        { text: '区域 ' },
        { text: entry.regionId, mono: true },
        { text: ' 的默认入口 → ' },
        { text: entry.placeId, mono: true },
        {
          text:
            entry.resolution === 'blocking'
              ? '（仍阻断）'
              : '（将在本批操作中重新指向）',
        },
      ]),
    },
    {
      key: 'placeReferences',
      title: '只读引用（阻断）',
      count: impact.placeReferences.length,
      items: impact.placeReferences.map((reference) => [
        { text: reference.source },
        { text: reference.ownerId ? `（${reference.ownerId}）` : '' },
        { text: ' → ' },
        { text: reference.placeId, mono: true },
        { text: ' @ ' },
        { text: reference.file, mono: true },
        { text: ' ' },
        { text: reference.path, mono: true },
        { text: reference.resolution === 'blocking' ? ' [阻断]' : ` [${reference.resolution}]` },
      ]),
    },
    {
      key: 'layoutReferences',
      title: '布局引用',
      count: impact.layoutReferences.length,
      items: impact.layoutReferences.map((reference) => [
        { text: reference.layoutFile, mono: true },
        { text: ` ${reference.kind === 'node' ? '节点' : '连线'} ` },
        { text: reference.targetId, mono: true },
        {
          text:
            reference.resolution === 'blocking'
              ? '（仍阻断，需要显式清理）'
              : '（将清理）',
        },
      ]),
    },
  ]
})

const impactCountsLine = computed(() => {
  const impact = currentImpact.value
  if (!impact) return ''
  return `节点 ${impact.nodes.length} · 通道 ${impact.edges.length} · 默认入口 ${impact.defaultEntries.length} · 只读引用 ${impact.placeReferences.length} · 布局引用 ${impact.layoutReferences.length}`
})

const hasNonEmptyImpact = computed(() => {
  const impact = currentImpact.value
  if (!impact) return false
  return (
    impact.nodes.length > 0 ||
    impact.edges.length > 0 ||
    impact.defaultEntries.length > 0 ||
    impact.placeReferences.length > 0 ||
    impact.layoutReferences.length > 0 ||
    impact.requiresConfirmation ||
    impact.suggestedCleanupOperations.length > 0
  )
})

const hasBlockingReadonly = computed(
  () =>
    currentImpact.value?.placeReferences.some(
      (reference) => reference.resolution === 'blocking',
    ) === true,
)
const hasBlockingItems = computed(() => {
  const impact = currentImpact.value
  if (!impact) return false
  return (
    impact.placeReferences.some((reference) => reference.resolution === 'blocking') ||
    impact.layoutReferences.some((reference) => reference.resolution === 'blocking') ||
    impact.defaultEntries.some((entry) => entry.resolution === 'blocking') ||
    impact.suggestedCleanupOperations.some(
      (operation) => operation.op === 'delete_edge_declaration',
    )
  )
})
const confirmImpactDisabled = computed(
  () => props.busy || props.impactContext !== 'save' || hasBlockingItems.value,
)
const confirmImpactHint = computed(() => {
  if (props.impactContext !== 'save') {
    return '删除流程请先通过下方按钮确认清理并加入操作栈。'
  }
  if (hasBlockingReadonly.value) {
    return '只读引用尚未清理，无法确认影响。请先在对应文件中修改并重新加载。'
  }
  if (hasBlockingItems.value) {
    return '存在仍阻断的清理项，请先勾选并加入建议清理操作后再确认影响。'
  }
  return ''
})

const cleanupOperations = computed<Operation[]>(
  () => impactPreview.value?.impact.suggestedCleanupOperations ?? [],
)

const acceptImpactLabel = computed(() =>
  props.impactContext === 'delete' ? '确认删除并加入操作栈' : '加入所选清理操作到操作栈',
)

const acceptImpactDisabled = computed(
  () =>
    props.busy ||
    (props.impactContext === 'save' && selectedCleanupIndices.value.length === 0),
)

function describeOperation(operation: Operation): string {
  switch (operation.op) {
    case 'upsert_place':
      return `更新地点 ${operation.place.id} → ${operation.targetFile}`
    case 'upsert_region':
      return `更新区域 ${operation.region.id} → ${operation.targetFile}`
    case 'upsert_edge_declaration':
      return `更新通道声明 ${operation.edge.id} → ${operation.targetFile}`
    case 'delete_node':
      return `删除节点 ${operation.nodeId}`
    case 'delete_edge_declaration':
      return `删除通道声明 ${operation.baseId}（${operation.sourceFile}）`
    case 'move_item':
      return `移动条目 ${operation.declarationId} → ${operation.targetFile}`
    case 'update_layout':
      return `更新布局 ${operation.targetFile}`
  }
}

function operationJson(operation: Operation): string {
  return JSON.stringify(operation, null, 2)
}

function resetCleanupSelection(): void {
  selectedCleanupIndices.value = cleanupOperations.value.map((_, index) => index)
}

watch(
  () => props.preview,
  () => {
    selectedFileIndex.value = 0
    selectedDiagnosticIndex.value = null
    resetCleanupSelection()
  },
  { immediate: true },
)

function onCleanupChange(index: number, event: Event): void {
  const checked = (event.target as HTMLInputElement).checked
  if (checked) {
    if (!selectedCleanupIndices.value.includes(index)) {
      selectedCleanupIndices.value = [...selectedCleanupIndices.value, index].sort(
        (a, b) => a - b,
      )
    }
  } else {
    selectedCleanupIndices.value = selectedCleanupIndices.value.filter(
      (item) => item !== index,
    )
  }
}

function onAcceptImpact(): void {
  if (acceptImpactDisabled.value) return
  const selected = cleanupOperations.value.filter((_, index) =>
    selectedCleanupIndices.value.includes(index),
  )
  emit('accept-impact', selected)
}

function onConfirmImpact(): void {
  if (confirmImpactDisabled.value) return
  emit('confirm-impact')
}

const applyButtonLabel = computed(() => {
  const ready = readyPreview.value
  if (!ready) return '确认保存'
  if (props.busy) return '正在写入…'
  if (ready.summary.errorCount > 0) {
    return `存在 ${ready.summary.errorCount} 个 error，修复后才能保存`
  }
  return '确认保存'
})

const applyDisabled = computed(() => {
  const ready = readyPreview.value
  if (!ready) return true
  if (props.busy) return true
  if (props.error) return true
  if (ready.summary.errorCount > 0) return true
  return false
})

function onApply(): void {
  const ready = readyPreview.value
  if (!ready || applyDisabled.value) return
  emit('apply', ready.previewId)
}

function onReload(): void {
  if (props.busy || props.previewLoading) return
  emit('reload')
}

function requestClose(): void {
  if (props.busy || props.previewLoading) return
  emit('close')
}

function onBackdrop(): void {
  requestClose()
}

function jumpToDiagnostic(diagnostic: DiagnosticDto, index: number): void {
  const files = readyPreview.value?.files ?? []
  const matched = files.findIndex(
    (file) =>
      file.file === diagnostic.file ||
      file.file.endsWith(`/${diagnostic.file}`) ||
      diagnostic.file.endsWith(`/${file.file}`),
  )
  if (matched >= 0) selectedFileIndex.value = matched
  selectedDiagnosticIndex.value = index
}

const leftCounts = computed(() => {
  const ready = readyPreview.value
  if (!ready) return { added: 0, modified: 0, deleted: 0 }
  return {
    added: ready.summary.addedFiles,
    modified: ready.summary.modifiedFiles,
    deleted: ready.summary.deletedFiles,
  }
})

const footerStatus = computed(() => {
  const ready = readyPreview.value
  if (!ready) return ''
  if (props.busy) return '正在写入…'
  if (ready.summary.errorCount > 0) {
    return `${ready.summary.errorCount} 个错误阻止写入`
  }
  return `将新增 ${ready.summary.addedFiles} 个、修改 ${ready.summary.modifiedFiles} 个文件 · 自动备份后写入`
})

function getFocusableElements(): HTMLElement[] {
  const root = dialogEl.value
  if (!root) return []
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.getAttribute('aria-hidden') !== 'true')
}

function handleKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    if (props.busy || props.previewLoading) return
    event.preventDefault()
    requestClose()
    return
  }
  if (event.key === 'Tab') {
    const items = getFocusableElements()
    if (items.length === 0) {
      event.preventDefault()
      dialogEl.value?.focus()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement as HTMLElement | null
    if (!dialogEl.value?.contains(active)) {
      event.preventDefault()
      ;(event.shiftKey ? last : first).focus()
      return
    }
    if (event.shiftKey && active === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
    }
  }
}

function onSectionKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' && event.key !== 'Tab') return
  event.stopPropagation()
  handleKeydown(event)
}

function onWindowKeydown(event: KeyboardEvent): void {
  handleKeydown(event)
}

watch(
  () => props.open,
  async (open) => {
    if (open) {
      previouslyFocused =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      await nextTick()
      dialogEl.value?.focus()
    } else if (previouslyFocused) {
      previouslyFocused.focus()
      previouslyFocused = null
    }
  },
  { immediate: true },
)

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown)
  if (previouslyFocused) {
    previouslyFocused.focus()
    previouslyFocused = null
  }
})
</script>

<template>
  <div
    v-if="open"
    class="modal-backdrop"
    data-testid="save-preview-backdrop"
    @mousedown.self="onBackdrop"
  >
    <section
      ref="dialogEl"
      class="modal preview-modal"
      :class="{ 'is-conflict': isConflict }"
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-preview-title"
      :aria-busy="busy ? 'true' : 'false'"
      tabindex="-1"
      @keydown="onSectionKeydown"
    >
      <header class="modal-head">
        <div class="title-block">
          <h2 id="save-preview-title" class="modal-title">{{ modalTitle }}</h2>
          <p class="modal-subtitle">{{ headerSubtitle }}</p>
        </div>
        <button
          type="button"
          class="btn btn-ghost btn-icon btn-sm"
          data-action="close"
          aria-label="关闭"
          title="关闭 (Esc)"
          :disabled="busy || previewLoading"
          @click="requestClose"
        >
          ×
        </button>
      </header>

      <div v-if="isConflict" class="modal-body conflict-body">
        <div class="conflict-banner" role="alert">
          <h3 class="conflict-title">磁盘上的文件已发生变化</h3>
          <p class="conflict-text">
            预览之后，以下文件被外部修改、新增或删除。为避免覆盖外部修改，本次写入已取消。
          </p>
          <ul v-if="conflictFiles.length > 0" class="conflict-list">
            <li v-for="file in conflictFiles" :key="file" class="mono">{{ file }}</li>
          </ul>
          <p v-else class="conflict-text">未能获取冲突文件列表。</p>
          <p class="conflict-text">
            你可以重新加载最新工作区；本地操作栈会保留，随后可重新预览并确认。
          </p>
        </div>
      </div>

      <div v-else-if="readyPreview" class="modal-body ready-body">
        <div v-if="error" class="inline-error" role="alert">
          <div class="inline-error-head">
            <span class="badge badge-error mono">{{ error.code }}</span>
            <strong>{{ error.message }}</strong>
          </div>
          <ul v-if="errorDetailLines.length > 0" class="inline-error-list">
            <li v-for="(line, index) in errorDetailLines" :key="`detail-${index}`">{{ line }}</li>
          </ul>
          <ul v-if="errorSuggestions.length > 0" class="inline-error-suggestions">
            <li v-for="(suggestion, index) in errorSuggestions" :key="`suggestion-${index}`">
              建议：{{ suggestion }}
            </li>
          </ul>
        </div>

        <div class="preview-columns">
          <aside class="preview-files" aria-label="变更文件">
            <div class="column-head">
              <h3 class="column-title">变更文件</h3>
              <p class="column-summary">
                {{ readyPreview.files.length }} 个文件 · 新增 {{ leftCounts.added }} · 修改
                {{ leftCounts.modified }} · 删除 {{ leftCounts.deleted }}
              </p>
            </div>
            <div class="file-list">
              <button
                v-for="(file, index) in readyPreview.files"
                :key="file.file"
                type="button"
                class="file-item"
                :class="{ 'is-active': index === selectedFileIndex }"
                :data-file-index="index"
                :aria-current="index === selectedFileIndex ? 'true' : undefined"
                @click="selectFile(index)"
              >
                <span class="badge file-status-badge" :class="`status-${file.status}`">
                  {{ formatFileStatus(file.status) }}
                </span>
                <span class="file-meta">
                  <span class="file-name">{{ baseName(file.file) }}</span>
                  <span class="file-path mono" :title="file.file">{{ file.file }}</span>
                </span>
                <span v-if="file.canonicalized" class="badge badge-canonical">规范重写</span>
              </button>
              <p v-if="readyPreview.files.length === 0" class="empty-note">没有文件变更</p>
            </div>
          </aside>

          <section class="preview-diff" aria-label="文件差异">
            <div v-if="hasCanonicalized" class="canonical-banner" role="status">
              <strong class="canonical-title">规范格式重写</strong>
              <p class="canonical-text">
                重写文件会按规范格式输出：注释、空行与字段顺序会被规范化；未修改文件保持原字节不变
              </p>
              <p v-if="canonicalCommentsExist" class="canonical-comment-warning">
                检测到被重写文件包含注释：规范格式输出会移除这些注释。
              </p>
              <p class="backup-note">保存前会创建临时备份，返回 backupId</p>
            </div>

            <template v-if="selectedFile">
              <div class="diff-file-head">
                <div class="diff-file-path mono" :title="selectedFile.file">
                  {{ selectedFile.file }}
                </div>
                <div class="diff-file-meta">
                  <span class="badge file-status-badge" :class="`status-${selectedFile.status}`">
                    {{ formatFileStatus(selectedFile.status) }}
                  </span>
                  <span class="diff-stats tabular">
                    +{{ selectedDiff.added }} −{{ selectedDiff.removed }}
                  </span>
                </div>
              </div>
              <div class="diff-view" role="region" aria-label="差异内容">
                <template v-if="selectedDiff.rows.length > 0">
                  <template v-for="(row, index) in selectedDiff.rows" :key="index">
                    <div v-if="row.kind === 'hunk'" class="diff-hunk mono">{{ row.code }}</div>
                    <div
                      v-else
                      class="diff-line"
                      :class="`is-${row.kind}`"
                    >
                      <span class="diff-line-no">{{ row.oldLine ?? '' }}</span>
                      <span class="diff-line-no">{{ row.newLine ?? '' }}</span>
                      <span class="diff-marker" aria-hidden="true">{{ row.marker }}</span>
                      <span class="diff-code">{{ row.code }}</span>
                    </div>
                  </template>
                </template>
                <p v-else class="empty-note">此文件内容没有变化</p>
              </div>
            </template>
            <p v-else class="empty-note">选择左侧文件查看差异</p>
          </section>

          <aside class="preview-impact" aria-label="影响与校验">
            <section class="impact-panel">
              <h3 class="column-title">影响摘要</h3>
              <p class="impact-counts">{{ impactCountsLine }}</p>
              <p
                v-if="currentImpact?.requiresConfirmation"
                class="impact-warning"
                role="status"
              >
                此操作包含需要确认的影响。
              </p>
              <p v-if="!hasNonEmptyImpact" class="impact-safe">未发现破坏性影响</p>
              <template v-else>
                <div
                  v-for="group in impactGroups"
                  :key="group.key"
                  class="impact-group"
                >
                  <template v-if="group.count > 0">
                    <h4 class="impact-group-title">{{ group.title }}（{{ group.count }}）</h4>
                    <ul class="impact-list">
                      <li v-for="(item, itemIndex) in group.items" :key="itemIndex">
                        <template v-for="(segment, segmentIndex) in item" :key="segmentIndex">
                          <span :class="{ mono: segment.mono }">{{ segment.text }}</span>
                        </template>
                      </li>
                    </ul>
                  </template>
                </div>
              </template>
            </section>

            <section class="diagnostics-panel-section">
              <h3 class="column-title">
                校验结果
                <span class="diagnostics-counts tabular">
                  错误 {{ readyPreview.summary.errorCount }} · 警告
                  {{ readyPreview.summary.warningCount }}
                </span>
              </h3>
              <p v-if="readyPreview.diagnostics.length === 0" class="empty-note">
                没有发现问题
              </p>
              <ul v-else class="diagnostics-list">
                <li
                  v-for="(diagnostic, index) in readyPreview.diagnostics"
                  :key="`${diagnostic.file}:${diagnostic.path}:${index}`"
                >
                  <button
                    type="button"
                    class="diagnostic-button"
                    :class="[
                      `severity-${diagnostic.severity}`,
                      { 'is-active': selectedDiagnosticIndex === index },
                    ]"
                    @click="jumpToDiagnostic(diagnostic, index)"
                  >
                    <span class="diagnostic-head">
                      <span
                        class="badge"
                        :class="
                          diagnostic.severity === 'error' ? 'badge-error' : 'badge-warning'
                        "
                      >
                        {{ diagnostic.severity === 'error' ? '错误' : '警告' }}
                      </span>
                      <span class="diagnostic-message">{{ diagnostic.message }}</span>
                    </span>
                    <span class="diagnostic-location">
                      <span class="mono">{{ diagnostic.file }}</span>
                      <span class="mono">{{ diagnostic.path }}</span>
                    </span>
                    <span class="diagnostic-suggestion">{{ diagnostic.suggestion }}</span>
                  </button>
                </li>
              </ul>
            </section>

            <section class="write-info">
              <h3 class="column-title">写入说明</h3>
              <p class="field-help">写入前自动备份；仅重写变更文件。</p>
              <p class="backup-note">保存前会创建临时备份，返回 backupId</p>
            </section>
          </aside>
        </div>
      </div>

      <div v-else-if="impactPreview" class="modal-body impact-body">
        <div v-if="error" class="inline-error" role="alert">
          <div class="inline-error-head">
            <span class="badge badge-error mono">{{ error.code }}</span>
            <strong>{{ error.message }}</strong>
          </div>
          <ul v-if="errorDetailLines.length > 0" class="inline-error-list">
            <li v-for="(line, index) in errorDetailLines" :key="`detail-${index}`">{{ line }}</li>
          </ul>
          <ul v-if="errorSuggestions.length > 0" class="inline-error-suggestions">
            <li v-for="(suggestion, index) in errorSuggestions" :key="`suggestion-${index}`">
              建议：{{ suggestion }}
            </li>
          </ul>
        </div>

        <div class="impact-notice" role="status">
          <strong class="impact-notice-title">这一步会影响其他内容，需要你明确确认</strong>
          <p class="impact-notice-text">
            Map Studio 不会自动补操作或清理引用。确认后会重新生成一次预览，仍不会写入磁盘。
          </p>
        </div>

        <section class="impact-summary" aria-label="影响摘要">
          <p class="impact-counts">{{ impactCountsLine }}</p>
          <p
            v-if="impactPreview.impact.requiresConfirmation"
            class="impact-warning"
            role="status"
          >
            此操作包含需要确认的影响。
          </p>
          <div v-for="group in impactGroups" :key="group.key" class="impact-group">
            <h4 class="impact-group-title">{{ group.title }}（{{ group.count }}）</h4>
            <p v-if="group.count === 0" class="impact-empty">无</p>
            <ul v-else class="impact-list">
              <li v-for="(item, itemIndex) in group.items" :key="itemIndex">
                <template v-for="(segment, segmentIndex) in item" :key="segmentIndex">
                  <span :class="{ mono: segment.mono }">{{ segment.text }}</span>
                </template>
              </li>
            </ul>
          </div>
        </section>

        <section
          v-if="impactPreview.impact.suggestedCleanupOperations.length > 0"
          class="cleanup-section"
        >
          <h3 class="column-title">建议清理操作</h3>
          <p class="field-help">以下操作只是建议，需要你显式加入操作栈：</p>
          <div
            v-for="(operation, index) in impactPreview.impact.suggestedCleanupOperations"
            :key="index"
            class="cleanup-item"
          >
            <label class="cleanup-check">
              <input
                type="checkbox"
                :checked="selectedCleanupIndices.includes(index)"
                :disabled="busy"
                @change="onCleanupChange(index, $event)"
              />
              <span class="cleanup-desc">{{ describeOperation(operation) }}</span>
            </label>
            <pre class="cleanup-json mono">{{ operationJson(operation) }}</pre>
          </div>
        </section>
      </div>

      <div v-else class="modal-body state-body">
        <div v-if="error" class="inline-error" role="alert">
          <div class="inline-error-head">
            <span class="badge badge-error mono">{{ error.code }}</span>
            <strong>{{ error.message }}</strong>
          </div>
          <ul v-if="errorDetailLines.length > 0" class="inline-error-list">
            <li v-for="(line, index) in errorDetailLines" :key="`detail-${index}`">{{ line }}</li>
          </ul>
          <ul v-if="errorSuggestions.length > 0" class="inline-error-suggestions">
            <li v-for="(suggestion, index) in errorSuggestions" :key="`suggestion-${index}`">
              建议：{{ suggestion }}
            </li>
          </ul>
        </div>
        <div v-else-if="previewLoading" class="empty-state" role="status">
          <span class="spinner" aria-hidden="true"></span>
          <p class="empty-title">正在生成预览…</p>
          <p class="field-help">正在根据当前操作栈重新计算预览。</p>
        </div>
        <div v-else class="empty-state">
          <span v-if="busy" class="spinner" aria-hidden="true"></span>
          <p class="empty-title">尚未生成预览</p>
          <p v-if="busy" class="field-help">正在生成预览…</p>
        </div>
      </div>

      <footer class="modal-foot">
        <template v-if="isConflict">
          <div class="footer-spacer"></div>
          <button
            type="button"
            class="btn btn-secondary"
            data-action="close"
            :disabled="busy || previewLoading"
            @click="requestClose"
          >
            关闭
          </button>
          <button
            type="button"
            class="btn btn-primary"
            data-action="reload"
            :disabled="busy || previewLoading"
            @click="onReload"
          >
            重新加载并保留操作栈
          </button>
        </template>
        <template v-else-if="readyPreview">
          <div class="footer-status" :class="{ 'is-error': readyPreview.summary.errorCount > 0 }">
            {{ footerStatus }}
          </div>
          <div class="footer-spacer"></div>
          <button
            type="button"
            class="btn btn-secondary"
            data-action="close"
            :disabled="busy || previewLoading"
            @click="requestClose"
          >
            关闭
          </button>
          <button
            type="button"
            class="btn btn-primary"
            data-action="apply"
            :disabled="applyDisabled"
            :title="
              readyPreview.summary.errorCount > 0
                ? '请先修复错误，再保存'
                : props.error
                  ? '预览请求失败，请先处理错误'
                  : undefined
            "
            @click="onApply"
          >
            <span v-if="busy" class="spinner" aria-hidden="true"></span>
            {{ applyButtonLabel }}
          </button>
        </template>
        <template v-else-if="impactPreview">
          <div class="footer-hint">
            <span v-if="confirmImpactHint" class="field-help">{{ confirmImpactHint }}</span>
          </div>
          <div class="footer-spacer"></div>
          <button
            type="button"
            class="btn btn-secondary"
            data-action="close"
            :disabled="busy || previewLoading"
            @click="requestClose"
          >
            关闭
          </button>
          <button
            type="button"
            class="btn btn-primary"
            data-action="accept-impact"
            :disabled="acceptImpactDisabled"
            :title="
              impactContext === 'save' && selectedCleanupIndices.length === 0
                ? '请至少勾选一项清理操作'
                : undefined
            "
            @click="onAcceptImpact"
          >
            {{ acceptImpactLabel }}
          </button>
          <button
            type="button"
            class="btn btn-secondary"
            data-action="confirm-impact"
            :disabled="confirmImpactDisabled"
            :title="confirmImpactHint || undefined"
            @click="onConfirmImpact"
          >
            确认影响并重新预览
          </button>
        </template>
        <template v-else>
          <div class="footer-spacer"></div>
          <button
            type="button"
            class="btn btn-secondary"
            data-action="close"
            :disabled="busy || previewLoading"
            @click="requestClose"
          >
            关闭
          </button>
          <button
            v-if="error"
            type="button"
            class="btn btn-primary"
            data-action="reload"
            :disabled="busy || previewLoading"
            @click="onReload"
          >
            重新加载并保留操作栈
          </button>
        </template>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal-backdrop);
  display: grid;
  place-items: center;
  padding: 24px;
  background: var(--color-backdrop);
}

.modal {
  position: relative;
  z-index: var(--z-modal);
  display: flex;
  flex-direction: column;
  max-width: 100%;
  max-height: calc(100dvh - 48px);
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: #ffffff;
  box-shadow: var(--shadow-lg);
}

.preview-modal {
  width: min(1320px, calc(100vw - 48px));
  height: min(860px, calc(100dvh - 48px));
}

.preview-modal:focus {
  outline: none;
}

.modal-head {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--space-4);
  min-height: 56px;
  padding: 0 12px 0 20px;
  border-bottom: 1px solid var(--color-border-subtle);
}

.title-block {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.modal-title {
  margin: 0;
  font-size: var(--text-lg);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-tight);
}

.modal-subtitle {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--text-xs);
}

.modal-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 16px 20px;
}

.ready-body {
  display: flex;
  flex-direction: column;
  padding: 0;
  overflow: hidden;
}

.preview-columns {
  display: grid;
  flex: 1;
  min-height: 0;
  grid-template-columns: 236px minmax(0, 1fr) 300px;
}

.preview-files,
.preview-diff,
.preview-impact {
  min-width: 0;
  min-height: 0;
  overflow: auto;
}

.preview-files {
  border-right: 1px solid var(--color-border-subtle);
  background: var(--color-bg-subtle);
}

.preview-diff {
  display: flex;
  flex-direction: column;
  background: #ffffff;
}

.preview-impact {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  padding: 12px;
  border-left: 1px solid var(--color-border-subtle);
  background: var(--color-bg-panel);
}

.column-head {
  padding: 10px 12px;
  border-bottom: 1px solid var(--color-border-subtle);
}

.column-title {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin: 0;
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-tight);
}

.column-summary {
  margin: 4px 0 0;
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
}

.file-list {
  display: flex;
  flex-direction: column;
  padding: 4px;
}

.file-item {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text);
  text-align: left;
  transition: var(--transition-colors);
}

.file-item:hover {
  background: var(--color-bg-hover);
}

.file-item.is-active {
  background: var(--color-primary-soft);
  box-shadow: inset 2px 0 0 var(--color-primary);
}

.file-meta {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.file-name {
  overflow: hidden;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-path {
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-status-badge.status-added {
  border-color: var(--color-success-border);
  background: var(--color-success-bg);
  color: var(--color-success-text);
}

.file-status-badge.status-modified {
  border-color: var(--color-primary-border);
  background: var(--color-primary-soft);
  color: var(--color-primary-active);
}

.file-status-badge.status-deleted {
  border-color: var(--color-danger-border);
  background: var(--color-danger-bg);
  color: var(--color-danger-text);
}

.badge-canonical {
  border-color: var(--color-primary-border);
  background: var(--color-primary-soft);
  color: var(--color-primary-active);
}

.canonical-banner {
  flex: 0 0 auto;
  padding: 8px 12px;
  border-bottom: 1px solid var(--color-primary-border);
  background: var(--color-primary-soft);
  color: var(--color-text);
  font-size: var(--text-xs);
}

.canonical-title {
  display: block;
  margin-bottom: 2px;
  color: var(--color-primary-active);
  font-weight: var(--weight-semibold);
}

.canonical-text,
.backup-note {
  margin: 0;
  line-height: var(--leading-normal);
}

.canonical-comment-warning {
  margin: 4px 0 0;
  color: var(--color-warning-text);
  font-weight: var(--weight-medium);
}

.backup-note {
  margin-top: 4px;
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
}

.diff-file-head {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  min-height: 40px;
  padding: 4px 12px;
  border-bottom: 1px solid var(--color-border-subtle);
  background: var(--color-bg-subtle);
}

.diff-file-path {
  overflow: hidden;
  font-size: var(--text-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.diff-file-meta {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--space-3);
}

.diff-stats {
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
}

.diff-view {
  flex: 1;
  min-height: 0;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 20px;
  font-variant-numeric: tabular-nums;
}

.diff-hunk {
  padding: 2px 8px;
  border-top: 1px solid var(--color-border-subtle);
  border-bottom: 1px solid var(--color-border-subtle);
  background: var(--color-diff-hunk-bg);
  color: var(--color-text-secondary);
  font-size: var(--text-2xs);
}

.diff-line {
  display: grid;
  grid-template-columns: 44px 44px 20px minmax(max-content, 1fr);
  min-width: max-content;
}

.diff-line-no {
  padding-right: 6px;
  background: var(--color-diff-gutter-bg);
  color: var(--color-diff-gutter-text);
  font-size: var(--text-2xs);
  text-align: right;
  user-select: none;
}

.diff-marker {
  text-align: center;
  user-select: none;
}

.diff-code {
  padding-left: 4px;
  white-space: pre;
  tab-size: 2;
}

.diff-line.is-add {
  background: var(--color-diff-add-bg);
}

.diff-line.is-add .diff-line-no {
  background: var(--color-diff-add-strong);
  color: var(--color-diff-add-text);
}

.diff-line.is-add .diff-marker {
  color: var(--color-diff-add-text);
  font-weight: var(--weight-bold);
}

.diff-line.is-del {
  background: var(--color-diff-del-bg);
}

.diff-line.is-del .diff-line-no {
  background: var(--color-diff-del-strong);
  color: var(--color-diff-del-text);
}

.diff-line.is-del .diff-marker {
  color: var(--color-diff-del-text);
  font-weight: var(--weight-bold);
}

.diff-line.is-meta {
  color: var(--color-text-muted);
}

.impact-panel,
.diagnostics-panel-section,
.write-info {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.impact-counts {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
}

.impact-warning {
  margin: 0;
  padding: 6px 8px;
  border: 1px solid var(--color-warning-border);
  border-radius: var(--radius-sm);
  background: var(--color-warning-bg);
  color: var(--color-warning-text);
  font-size: var(--text-xs);
}

.impact-safe {
  margin: 0;
  color: var(--color-success-text);
  font-size: var(--text-xs);
}

.impact-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.impact-group-title {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
}

.impact-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  overflow-wrap: anywhere;
}

.impact-empty {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--text-xs);
}

.mono {
  font-family: var(--font-mono);
  font-size: 0.95em;
}

.diagnostics-counts {
  margin-left: auto;
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
  font-weight: var(--weight-regular);
}

.diagnostics-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.diagnostic-button {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  background: var(--color-bg-subtle);
  color: var(--color-text);
  text-align: left;
  transition: var(--transition-colors);
}

.diagnostic-button:hover {
  background: var(--color-bg-hover);
}

.diagnostic-button.severity-error {
  border-color: var(--color-danger-border);
  background: var(--color-danger-bg);
}

.diagnostic-button.severity-warning {
  border-color: var(--color-warning-border);
  background: var(--color-warning-bg);
}

.diagnostic-button.is-active {
  box-shadow: var(--shadow-focus);
}

.diagnostic-head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}

.diagnostic-message {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  line-height: var(--leading-normal);
}

.diagnostic-location {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--color-text-secondary);
  font-size: var(--text-2xs);
  overflow-wrap: anywhere;
}

.diagnostic-suggestion {
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
}

.field-help {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
}

.inline-error {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 4px;
  margin: 12px 20px 0;
  padding: 8px 10px;
  border: 1px solid var(--color-danger-border);
  border-radius: var(--radius-sm);
  background: var(--color-danger-bg);
  color: var(--color-danger-text);
  font-size: var(--text-xs);
}

.ready-body .inline-error {
  margin: 12px 12px 0;
}

.inline-error-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.inline-error-list,
.inline-error-suggestions {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
  line-height: var(--leading-normal);
  overflow-wrap: anywhere;
}

.inline-error-list {
  color: var(--color-text-secondary);
}

.badge {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-bg-subtle);
  color: var(--color-text-secondary);
  font-size: var(--text-2xs);
  font-weight: var(--weight-semibold);
  line-height: 1;
  white-space: nowrap;
}

.badge-error {
  border-color: var(--color-danger-border);
  background: var(--color-danger-bg);
  color: var(--color-danger-text);
}

.badge-warning {
  border-color: var(--color-warning-border);
  background: var(--color-warning-bg);
  color: var(--color-warning-text);
}

.empty-note {
  margin: 8px 12px;
  color: var(--color-text-muted);
  font-size: var(--text-xs);
}

.conflict-body {
  padding: 20px;
}

.conflict-banner {
  padding: 14px 16px;
  border: 1px solid var(--color-danger-border);
  border-radius: var(--radius-md);
  background: var(--color-danger-bg);
  color: var(--color-danger-text);
}

.conflict-title {
  margin: 0 0 6px;
  font-size: var(--text-md);
  font-weight: var(--weight-semibold);
}

.conflict-text {
  margin: 0 0 8px;
  color: var(--color-text);
  font-size: var(--text-xs);
  line-height: var(--leading-relaxed);
}

.conflict-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0 0 10px;
  padding: 8px 10px;
  border: 1px solid var(--color-danger-border);
  border-radius: var(--radius-sm);
  background: #ffffff;
  list-style: none;
  font-size: var(--text-xs);
  overflow-wrap: anywhere;
}

.impact-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  padding: 16px 24px;
}

.impact-body > * {
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
}

.impact-notice {
  padding: 10px 12px;
  border: 1px solid var(--color-warning-border);
  border-radius: var(--radius-sm);
  background: var(--color-warning-bg);
  color: var(--color-warning-text);
}

.impact-notice-title {
  display: block;
  margin-bottom: 4px;
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
}

.impact-notice-text {
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-relaxed);
}

.impact-summary {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.cleanup-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.cleanup-item {
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg-subtle);
}

.cleanup-check {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
}

.cleanup-json {
  max-height: 112px;
  margin: 6px 0 0 24px;
  padding: 6px 8px;
  overflow: auto;
  border-radius: var(--radius-xs);
  background: var(--color-bg-muted);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: var(--leading-normal);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.state-body {
  display: grid;
  place-items: center;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-4);
  color: var(--color-text-muted);
}

.empty-title {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--text-md);
}

.spinner {
  display: inline-block;
  width: 14px;
  height: 14px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.modal-foot {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-4);
  min-height: 64px;
  padding: 0 20px;
  border-top: 1px solid var(--color-border-subtle);
}

.footer-spacer {
  flex: 1;
}

.footer-status {
  color: var(--color-text-muted);
  font-size: var(--text-xs);
}

.footer-status.is-error {
  color: var(--color-danger-text);
}

.footer-hint {
  flex: 1;
  min-width: 0;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  height: var(--control-h);
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  line-height: 1;
  white-space: nowrap;
  transition: var(--transition-colors);
}

.btn:disabled {
  background: var(--color-bg-muted);
  border-color: var(--color-border);
  color: var(--color-text-disabled);
  cursor: not-allowed;
}

.btn-primary {
  background: var(--color-primary);
  color: #ffffff;
}

.btn-primary:hover:not(:disabled) {
  background: var(--color-primary-hover);
}

.btn-secondary {
  background: #ffffff;
  color: var(--color-text);
  border-color: var(--color-border-strong);
}

.btn-secondary:hover:not(:disabled) {
  background: var(--color-bg-subtle);
}

.btn-ghost {
  background: transparent;
  color: var(--color-text-secondary);
}

.btn-ghost:hover:not(:disabled) {
  background: var(--color-bg-hover);
  color: var(--color-text);
}

.btn-sm {
  height: var(--control-h-sm);
  padding: 0 8px;
  font-size: var(--text-xs);
}

.btn-icon {
  width: var(--control-h-sm);
  padding: 0;
  font-size: var(--text-md);
}

@media (max-width: 1199px) {
  .modal-backdrop {
    padding: 16px;
  }

  .preview-modal {
    width: calc(100vw - 32px);
    height: calc(100dvh - 32px);
  }

  .modal {
    max-height: calc(100dvh - 32px);
  }

  .preview-columns {
    grid-template-columns: 200px minmax(0, 1fr) 252px;
  }
}
</style>
