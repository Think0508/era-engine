<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type {
  AiContextSelection,
  AiPackRequest,
  AiPackResponse,
  AiParseResponse,
  ApiErrorResponse,
  DiagnosticDto,
  JsonValue,
  ModWorkspaceDto,
  Operation,
} from '../../shared/contracts'
import type { Selection } from '../types'

const props = defineProps<{
  open: boolean
  workspace: ModWorkspaceDto
  selection: Selection | null
  scopeId: string | null
  diagnostics?: DiagnosticDto[]
  pack: AiPackResponse | null
  parseResult: AiParseResponse | null
  loading: boolean
  error: ApiErrorResponse | null
}>()

const emit = defineEmits<{
  'request-pack': [request: AiPackRequest]
  'parse-text': [text: string]
  'apply-operations': [operations: Operation[]]
  close: []
}>()

type Step = 'pack' | 'import'

const activeStep = ref<Step>('pack')

const userText = ref('')
const includeSelectedNode = ref(true)
const includeSelectedEdge = ref(true)
const includeScope = ref(true)
const includeRelatedEdges = ref(true)
const includeDiagnostics = ref(false)
const customNodeIdsText = ref('')

const parseTextInput = ref('')
const copyStatus = ref<{ message: string; tone: 'success' | 'error' } | null>(null)

const dialogRef = ref<HTMLDivElement | null>(null)
const userTextRef = ref<HTMLTextAreaElement | null>(null)
const parseTextRef = ref<HTMLTextAreaElement | null>(null)
const packTabRef = ref<HTMLButtonElement | null>(null)
const importTabRef = ref<HTMLButtonElement | null>(null)

const selectedNodeSelectable = computed(
  () => props.selection !== null && (props.selection.kind === 'place' || props.selection.kind === 'region'),
)
const selectedEdgeSelectable = computed(() => props.selection?.kind === 'edge')
const hasScope = computed(() => props.scopeId !== null && props.scopeId !== '')
const diagnosticsCount = computed(() => props.diagnostics?.length ?? 0)
const hasDiagnostics = computed(() => diagnosticsCount.value > 0)
const scopeDisplay = computed(() => {
  if (!props.scopeId) return ''
  const node = props.workspace.compiled.nodes.find((item) => item.id === props.scopeId)
  return node ? `${node.name}（${props.scopeId}）` : props.scopeId
})

const canGeneratePack = computed(() => !props.loading && userText.value.trim() !== '')
const canParse = computed(() => !props.loading && parseTextInput.value.trim() !== '')

const operationsJson = computed(() =>
  props.parseResult ? JSON.stringify(props.parseResult.operations, null, 2) : '',
)

interface OperationSummary {
  index: number
  label: string
  primaryId: string
  file: string
  needsConfirmation: boolean
}

function describeOperation(operation: Operation, index: number): OperationSummary {
  switch (operation.op) {
    case 'upsert_place':
      return {
        index,
        label: '新增 / 更新地点',
        primaryId: operation.place.id,
        file: operation.targetFile,
        needsConfirmation: false,
      }
    case 'upsert_region':
      return {
        index,
        label: '新增 / 更新区域',
        primaryId: operation.region.id,
        file: operation.targetFile,
        needsConfirmation: false,
      }
    case 'upsert_edge_declaration':
      return {
        index,
        label: '新增 / 更新通道',
        primaryId: operation.edge.id,
        file: operation.targetFile,
        needsConfirmation: false,
      }
    case 'delete_node':
      return {
        index,
        label: '删除节点',
        primaryId: operation.nodeId,
        file: '',
        needsConfirmation: true,
      }
    case 'delete_edge_declaration':
      return {
        index,
        label: '删除通道声明',
        primaryId: operation.baseId,
        file: operation.sourceFile,
        needsConfirmation: true,
      }
    case 'move_item':
      return {
        index,
        label: '移动条目',
        primaryId: operation.declarationId,
        file: `${operation.sourceFile} → ${operation.targetFile}`,
        needsConfirmation: false,
      }
    case 'update_layout':
      return {
        index,
        label: '更新布局',
        primaryId: operation.targetFile,
        file: operation.targetFile,
        needsConfirmation: false,
      }
  }
}

const operationSummaries = computed<OperationSummary[]>(() =>
  props.parseResult
    ? props.parseResult.operations.map((operation, index) => describeOperation(operation, index))
    : [],
)

const errorLocation = computed(() => {
  const details: unknown = props.error?.details
  if (typeof details !== 'object' || details === null || Array.isArray(details)) return ''
  const record = details as Record<string, JsonValue>
  const line = typeof record.line === 'number' ? record.line : null
  const column = typeof record.column === 'number' ? record.column : null
  const offset = typeof record.offset === 'number' ? record.offset : null
  if (line === null && column === null && offset === null) return ''
  const parts: string[] = []
  if (line !== null) parts.push(`第 ${line} 行`)
  if (column !== null) parts.push(`第 ${column} 列`)
  const position = parts.join('')
  if (offset !== null) return `${position}（offset ${offset}）`
  return position
})

function buildSelection(): AiContextSelection {
  const selectedNodeIds: string[] = []
  if (
    includeSelectedNode.value &&
    props.selection &&
    (props.selection.kind === 'place' || props.selection.kind === 'region')
  ) {
    selectedNodeIds.push(props.selection.id)
  }
  for (const raw of customNodeIdsText.value.split(',')) {
    const id = raw.trim()
    if (id !== '' && !selectedNodeIds.includes(id)) selectedNodeIds.push(id)
  }
  const selectedEdgeIds: string[] = []
  if (includeSelectedEdge.value && props.selection?.kind === 'edge') {
    selectedEdgeIds.push(props.selection.id)
  }
  return {
    selectedNodeIds,
    selectedEdgeIds,
    scopeId: includeScope.value && hasScope.value ? props.scopeId : null,
    includeRelatedEdges: includeRelatedEdges.value,
    includeDiagnostics: includeDiagnostics.value,
  }
}

function requestPack(): void {
  if (!canGeneratePack.value) return
  emit('request-pack', {
    modName: props.workspace.modName,
    userText: userText.value.trim(),
    selection: buildSelection(),
  })
}

async function copyPack(): Promise<void> {
  if (!props.pack) return
  copyStatus.value = null
  const markdown = props.pack.markdown
  const markSuccess = (): void => {
    copyStatus.value = { message: '已复制任务包', tone: 'success' }
  }
  const markFailure = (): void => {
    copyStatus.value = { message: '无法访问剪贴板，请手动复制', tone: 'error' }
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(markdown)
      markSuccess()
      return
    }
  } catch {
    markFailure()
    return
  }
  let helper: HTMLTextAreaElement | null = null
  try {
    helper = document.createElement('textarea')
    helper.value = markdown
    helper.setAttribute('readonly', '')
    helper.style.position = 'fixed'
    helper.style.opacity = '0'
    document.body.appendChild(helper)
    helper.select()
    const copied = typeof document.execCommand === 'function' && document.execCommand('copy')
    if (copied) markSuccess()
    else markFailure()
  } catch {
    markFailure()
  } finally {
    helper?.remove()
  }
}

function downloadPack(): void {
  if (!props.pack) return
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return
  const filename = props.pack.suggestedFilename.replace(/[\\/]/g, '_') || 'map-studio-task-pack.md'
  const blob = new Blob([props.pack.markdown], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

function requestParse(): void {
  if (!canParse.value) return
  emit('parse-text', parseTextInput.value)
}

function applyOperations(): void {
  if (!props.parseResult || props.loading) return
  emit('apply-operations', props.parseResult.operations)
}

function focusFirstField(): void {
  if (activeStep.value === 'import' && parseTextRef.value) {
    parseTextRef.value.focus()
    return
  }
  userTextRef.value?.focus()
}

function selectStep(step: Step): void {
  activeStep.value = step
}

function handleTabListKeydown(event: KeyboardEvent): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  const next: Step = activeStep.value === 'pack' ? 'import' : 'pack'
  activeStep.value = next
  void nextTick(() => {
    if (next === 'pack') packTabRef.value?.focus()
    else importTabRef.value?.focus()
  })
}

function handleDocumentKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key === 'Tab') {
    const dialog = dialogRef.value
    if (!dialog) return
    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      ),
    )
    if (focusable.length === 0) {
      event.preventDefault()
      return
    }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    const active = document.activeElement as HTMLElement | null
    const activeInside = active !== null && dialog.contains(active)
    if (!activeInside) {
      event.preventDefault()
      if (event.shiftKey) last.focus()
      else first.focus()
      return
    }
    if (event.shiftKey) {
      if (active === first) {
        event.preventDefault()
        last.focus()
      }
    } else if (active === last) {
      event.preventDefault()
      first.focus()
    }
  }
}

onMounted(() => {
  document.addEventListener('keydown', handleDocumentKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleDocumentKeydown)
})

watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) return
    await nextTick()
    focusFirstField()
  },
  { immediate: true },
)

watch(
  () => props.pack,
  () => {
    copyStatus.value = null
  },
)
</script>

<template>
  <div v-if="props.open" class="modal-backdrop" @mousedown.self="emit('close')">
    <div
      ref="dialogRef"
      class="ai-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-modal-title"
      tabindex="-1"
    >
      <header class="modal-header">
        <div class="modal-heading">
          <h2 id="ai-modal-title" class="modal-title">AI 助手</h2>
          <span class="modal-sub">生成任务包，再导入 AI 返回的 JSON</span>
        </div>
        <button
          type="button"
          class="btn btn-ghost btn-icon btn-sm"
          aria-label="关闭"
          title="关闭 (Esc)"
          @click="emit('close')"
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path
              d="M4 4l8 8M12 4l-8 8"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
            />
          </svg>
        </button>
      </header>

      <div
        class="ai-tabs"
        role="tablist"
        aria-label="AI 助手步骤"
        @keydown="handleTabListKeydown"
      >
        <button
          id="ai-tab-pack"
          ref="packTabRef"
          type="button"
          role="tab"
          class="ai-tab"
          :class="{ 'is-active': activeStep === 'pack' }"
          :aria-selected="activeStep === 'pack'"
          aria-controls="ai-panel-pack"
          :tabindex="activeStep === 'pack' ? 0 : -1"
          @click="selectStep('pack')"
        >
          1 生成任务包
        </button>
        <button
          id="ai-tab-import"
          ref="importTabRef"
          type="button"
          role="tab"
          class="ai-tab"
          :class="{ 'is-active': activeStep === 'import' }"
          :aria-selected="activeStep === 'import'"
          aria-controls="ai-panel-import"
          :tabindex="activeStep === 'import' ? 0 : -1"
          @click="selectStep('import')"
        >
          2 导入 AI 结果
        </button>
      </div>

      <div class="modal-body">
        <section
          v-if="activeStep === 'pack'"
          id="ai-panel-pack"
          class="step-panel"
          role="tabpanel"
          aria-labelledby="ai-tab-pack"
        >
          <p class="step-desc">
            描述你的修改需求并选择上下文，Map Studio 会生成一份含原始文件、规则与操作格式的任务包，交给你的 AI 工具处理。不需要 API Key。
          </p>

          <div class="field" :class="{ 'has-error': !!props.error }">
            <label class="field-label" for="ai-user-text">
              修改需求 <span class="req" aria-hidden="true">*</span>
            </label>
            <textarea
              id="ai-user-text"
              ref="userTextRef"
              v-model="userText"
              class="textarea requirement-text"
              placeholder="例如：在洛陽城客栈旁边加一个药铺，从客栈步行 5 分钟，并把默认入口改到药铺。"
              required
              aria-required="true"
            />
            <p class="char-count tabular">{{ userText.length }} 字符</p>
          </div>

          <fieldset class="context-group">
            <legend class="field-label">包含的上下文</legend>
            <label class="checkbox-row" :class="{ 'is-disabled': !selectedNodeSelectable }">
              <input
                id="ai-context-selected"
                v-model="includeSelectedNode"
                type="checkbox"
                :disabled="!selectedNodeSelectable"
              />
              <span>当前选中的节点（{{ selectedNodeSelectable ? 1 : 0 }} 项）</span>
              <span v-if="!selectedNodeSelectable" class="checkbox-hint">先在画布选择地点或区域</span>
            </label>
            <label class="checkbox-row" :class="{ 'is-disabled': !selectedEdgeSelectable }">
              <input
                id="ai-context-edge"
                v-model="includeSelectedEdge"
                type="checkbox"
                :disabled="!selectedEdgeSelectable"
              />
              <span>当前选中的通道（{{ selectedEdgeSelectable ? 1 : 0 }} 项）</span>
              <span v-if="!selectedEdgeSelectable" class="checkbox-hint">先在画布选择通道</span>
            </label>
            <label class="checkbox-row" :class="{ 'is-disabled': !hasScope }">
              <input
                id="ai-context-scope"
                v-model="includeScope"
                type="checkbox"
                :disabled="!hasScope"
              />
              <span>当前作用域及后代{{ hasScope ? `（${scopeDisplay}）` : '' }}</span>
            </label>
            <label class="checkbox-row">
              <input id="ai-context-related" v-model="includeRelatedEdges" type="checkbox" />
              <span>相关通道</span>
            </label>
            <label class="checkbox-row" :class="{ 'is-disabled': !hasDiagnostics }">
              <input
                id="ai-context-diagnostics"
                v-model="includeDiagnostics"
                type="checkbox"
                :disabled="!hasDiagnostics"
              />
              <span>当前校验错误/警告（{{ diagnosticsCount }} 条）</span>
              <span v-if="!hasDiagnostics" class="checkbox-hint">当前没有问题</span>
            </label>
          </fieldset>

          <div class="field">
            <label class="field-label" for="ai-custom-nodes">自定义节点 ID（逗号分隔）</label>
            <input
              id="ai-custom-nodes"
              v-model="customNodeIdsText"
              class="input mono"
              placeholder="例如：luoyang_inn, luoyang_gate"
              autocomplete="off"
            />
            <p class="field-help">非空 ID 会合并进 selectedNodeIds。</p>
          </div>

          <div v-if="props.error" class="inline-error" role="alert">
            <strong class="inline-error-title">生成任务包失败</strong>
            <p class="inline-error-message">{{ props.error.message }}</p>
            <p v-if="errorLocation" class="error-location">{{ errorLocation }}</p>
            <ul v-if="props.error.suggestions && props.error.suggestions.length > 0" class="error-suggestions">
              <li v-for="suggestion in props.error.suggestions" :key="suggestion">
                {{ suggestion }}
              </li>
            </ul>
          </div>

          <div class="step-actions">
            <button
              type="button"
              class="btn btn-primary"
              :disabled="!canGeneratePack"
              @click="requestPack"
            >
              <span v-if="props.loading" class="spinner" aria-hidden="true" />
              {{ props.loading ? '正在生成…' : '生成任务包' }}
            </button>
          </div>

          <div v-if="props.pack" class="pack-result">
            <p class="pack-success" role="status">
              已生成任务包 · 含 {{ props.pack.includedNodeIds.length }} 个节点、{{ props.pack.includedEdgeIds.length }} 条通道
            </p>
            <pre class="pack-preview mono">{{ props.pack.markdown }}</pre>
            <div class="pack-actions">
              <button type="button" class="btn btn-secondary" @click="copyPack">复制任务包</button>
              <button type="button" class="btn btn-secondary" @click="downloadPack">下载 .md</button>
              <span
                v-if="copyStatus"
                class="copy-status"
                :class="copyStatus.tone === 'success' ? 'is-success' : 'is-error'"
                role="status"
              >
                {{ copyStatus.message }}
              </span>
            </div>
          </div>
        </section>

        <section
          v-else
          id="ai-panel-import"
          class="step-panel"
          role="tabpanel"
          aria-labelledby="ai-tab-import"
        >
          <p class="import-warning">
            只接受整段 JSON 对象或唯一一个 ```json 代码块。AI 结果不会直接写入磁盘，也不会自动确认影响；解析成功后仍需你查看普通预览并人工确认。
          </p>

          <div class="field">
            <label class="field-label" for="ai-parse-text">粘贴 AI 结果</label>
            <textarea
              id="ai-parse-text"
              ref="parseTextRef"
              v-model="parseTextInput"
              class="textarea mono parse-textarea"
              placeholder="粘贴 AI 返回的 JSON，或唯一一个 ```json 代码块"
              spellcheck="false"
            />
            <p class="char-count tabular">
              {{ parseTextInput.split('\n').length }} 行 · {{ parseTextInput.length }} 字符
            </p>
          </div>

          <div v-if="props.error" class="inline-error" role="alert">
            <strong class="inline-error-title">无法解析 AI 结果</strong>
            <p class="inline-error-message">{{ props.error.message }}</p>
            <p v-if="errorLocation" class="error-location">{{ errorLocation }}</p>
            <ul v-if="props.error.suggestions && props.error.suggestions.length > 0" class="error-suggestions">
              <li v-for="suggestion in props.error.suggestions" :key="suggestion">
                {{ suggestion }}
              </li>
            </ul>
          </div>

          <div class="step-actions">
            <button type="button" class="btn btn-primary" :disabled="!canParse" @click="requestParse">
              <span v-if="props.loading" class="spinner" aria-hidden="true" />
              {{ props.loading ? '正在校验…' : '解析 AI 结果' }}
            </button>
            <button
              type="button"
              class="btn btn-ghost"
              :disabled="props.loading || parseTextInput === ''"
              @click="parseTextInput = ''"
            >
              清空
            </button>
          </div>

          <div v-if="props.parseResult" class="parse-result">
            <p class="parse-summary">AI 摘要：{{ props.parseResult.summary ?? '未提供摘要' }}</p>
            <p class="parse-count tabular">
              共 {{ props.parseResult.operations.length }} 项操作
            </p>

            <ul v-if="props.parseResult.warnings.length > 0" class="parse-warnings">
              <li v-for="warning in props.parseResult.warnings" :key="warning">{{ warning }}</li>
            </ul>

            <div class="operation-summary">
              <h3 class="section-title">操作列表</h3>
              <ol class="operation-list">
                <li v-for="summary in operationSummaries" :key="summary.index" class="operation-item">
                  <span class="operation-index tabular">#{{ summary.index + 1 }}</span>
                  <span class="operation-label">{{ summary.label }}</span>
                  <span class="operation-primary mono">{{ summary.primaryId }}</span>
                  <span v-if="summary.file" class="operation-file mono">{{ summary.file }}</span>
                  <span v-if="summary.needsConfirmation" class="badge badge-error">需确认</span>
                </li>
              </ol>
            </div>

            <div class="operation-json">
              <h3 class="section-title">操作 JSON 预览</h3>
              <pre class="operations-json mono">{{ operationsJson }}</pre>
            </div>

            <p class="next-hint">
              下一步将按普通手动编辑流程生成预览，不携带任何确认标记。
            </p>
            <button
              type="button"
              class="btn btn-primary"
              :disabled="props.loading"
              @click="applyOperations"
            >
              加入操作栈并预览
            </button>
          </div>
        </section>
      </div>
    </div>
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
  animation: ai-backdrop-in var(--dur-base) var(--ease-standard);
}

.ai-modal {
  position: relative;
  z-index: var(--z-modal);
  display: flex;
  flex-direction: column;
  width: min(720px, 100%);
  max-height: min(88dvh, 820px);
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-bg-panel);
  box-shadow: var(--shadow-lg);
  animation: ai-modal-in var(--dur-base) var(--ease-out);
}

@keyframes ai-backdrop-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes ai-modal-in {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.99);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  min-height: 56px;
  padding: 0 16px 0 20px;
  border-bottom: 1px solid var(--color-border-subtle);
}

.modal-heading {
  display: flex;
  align-items: baseline;
  gap: var(--space-4);
  min-width: 0;
}

.modal-title {
  margin: 0;
  font-size: var(--text-lg);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-tight);
}

.modal-sub {
  color: var(--color-text-muted);
  font-size: var(--text-xs);
}

.ai-tabs {
  display: flex;
  flex: 0 0 auto;
  align-items: stretch;
  gap: var(--space-2);
  min-height: 44px;
  padding: 0 20px;
  border-bottom: 1px solid var(--color-border-subtle);
}

.ai-tab {
  padding: 0 8px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  transition: var(--transition-colors);
}

.ai-tab:hover {
  color: var(--color-text);
}

.ai-tab.is-active {
  border-bottom-color: var(--color-primary);
  color: var(--color-primary-active);
  font-weight: var(--weight-semibold);
}

.modal-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 16px 20px 20px;
}

.step-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.step-desc {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--text-xs);
  line-height: var(--leading-relaxed);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field-label {
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: var(--weight-semibold);
}

.requirement-text {
  min-height: 96px;
}

.parse-textarea {
  min-height: 160px;
}

.char-count {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
  text-align: right;
}

.context-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  border: 0;
}

.context-group legend {
  padding: 0;
  margin-bottom: 4px;
}

.checkbox-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  color: var(--color-text);
  font-size: var(--text-sm);
  cursor: pointer;
}

.checkbox-row input {
  width: 14px;
  height: 14px;
  accent-color: var(--color-primary);
}

.checkbox-row.is-disabled {
  color: var(--color-text-disabled);
  cursor: not-allowed;
}

.checkbox-hint {
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
}

.step-actions {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

.spinner {
  display: inline-block;
  width: 14px;
  height: 14px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: ai-spin 0.7s linear infinite;
}

@keyframes ai-spin {
  to {
    transform: rotate(360deg);
  }
}

.inline-error {
  padding: 8px 10px;
  border: 1px solid var(--color-danger-border);
  border-radius: var(--radius-sm);
  background: var(--color-danger-bg);
  color: var(--color-danger-text);
  font-size: var(--text-xs);
  line-height: var(--leading-relaxed);
}

.inline-error-title {
  display: block;
  font-weight: var(--weight-semibold);
}

.inline-error-message {
  margin: 2px 0 0;
  overflow-wrap: anywhere;
}

.error-location {
  margin: 2px 0 0;
  font-weight: var(--weight-medium);
}

.error-suggestions {
  margin: 4px 0 0;
  padding-left: 16px;
}

.pack-result {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding-top: var(--space-5);
  border-top: 1px solid var(--color-border-subtle);
}

.pack-success {
  margin: 0;
  padding: 6px 10px;
  border: 1px solid var(--color-success-border);
  border-radius: var(--radius-sm);
  background: var(--color-success-bg);
  color: var(--color-success-text);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
}

.pack-preview {
  max-height: 180px;
  margin: 0;
  padding: 10px;
  overflow: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg-subtle);
  font-size: 11.5px;
  line-height: var(--leading-relaxed);
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
}

.pack-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-4);
}

.copy-status {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
}

.copy-status.is-success {
  color: var(--color-success-text);
}

.copy-status.is-error {
  color: var(--color-danger-text);
}

.import-warning {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--color-warning-border);
  border-radius: var(--radius-sm);
  background: var(--color-warning-bg);
  color: var(--color-warning-text);
  font-size: var(--text-xs);
  line-height: var(--leading-relaxed);
}

.parse-result {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding-top: var(--space-5);
  border-top: 1px solid var(--color-border-subtle);
}

.parse-summary,
.parse-count,
.next-hint {
  margin: 0;
  font-size: var(--text-xs);
}

.parse-summary {
  font-weight: var(--weight-medium);
}

.parse-count {
  color: var(--color-text-muted);
}

.parse-warnings {
  margin: 0;
  padding: 8px 10px 8px 26px;
  border: 1px solid var(--color-warning-border);
  border-radius: var(--radius-sm);
  background: var(--color-warning-bg);
  color: var(--color-warning-text);
  font-size: var(--text-xs);
  line-height: var(--leading-relaxed);
}

.section-title {
  margin: 0 0 4px;
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
}

.operation-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.operation-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 4px 0;
  border-bottom: 1px solid var(--color-border-subtle);
  font-size: var(--text-xs);
}

.operation-index {
  color: var(--color-text-muted);
}

.operation-label {
  font-weight: var(--weight-medium);
}

.operation-primary {
  color: var(--color-text-secondary);
}

.operation-file {
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
}

.operations-json {
  max-height: 160px;
  margin: 0;
  padding: 8px 10px;
  overflow: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg-subtle);
  font-size: var(--text-2xs);
  line-height: var(--leading-normal);
  white-space: pre;
}

.next-hint {
  color: var(--color-text-muted);
}

@media (max-width: 1199px) {
  .modal-backdrop {
    padding: 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .spinner,
  .modal-backdrop,
  .ai-modal {
    animation: none;
  }
}
</style>
