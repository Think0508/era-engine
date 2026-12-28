<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ModWorkspaceDto, Operation } from '../../shared/contracts'
import { isValidNewMapFilePath } from '../../shared/contracts'
import type { Selection } from '../types'
import { CONDITION_TEMPLATES, TIME_PRESETS, formatTimeCost } from '../utils/format'

const props = defineProps<{
  workspace: ModWorkspaceDto
  selection: Selection | null
  mode: 'create' | 'edit'
  suggestedFile?: string
}>()

const emit = defineEmits<{
  'apply-operations': [operations: Operation[]]
  'request-impact-preview': [operation: Extract<Operation, { op: 'delete_edge_declaration' }>]
  close: []
}>()

const id = ref('')
const from = ref('')
const to = ref('')
const timePreset = ref('')
const customTime = ref('')
const bidirectional = ref(false)
const conditionText = ref('')
const templateId = ref('')
const blockedMessage = ref('')
const targetFile = ref('')
const targetTouched = ref(false)
const errors = ref<Record<string, string>>({})
const snapshot = ref('')

function toLogicalPath(repoPath: string): string {
  const prefix = `mods/${props.workspace.modName}/`
  return repoPath.startsWith(prefix) ? repoPath.slice(prefix.length) : repoPath
}

const existingDeclaration = computed(() => {
  if (props.mode !== 'edit' || !props.selection) return null
  const selectedId = props.selection.id
  const matches = props.workspace.edgeDeclarations.filter(
    (declaration) =>
      declaration.id === selectedId ||
      declaration.expandedEdgeIds.includes(selectedId) ||
      selectedId.startsWith(`${declaration.id}:`),
  )
  if (matches.length === 0) return null
  if (props.selection.sourceFile) {
    const selectedSource = props.selection.sourceFile
    const bySource = matches.find(
      (declaration) =>
        declaration.sourceFile === selectedSource ||
        toLogicalPath(declaration.sourceFile) === selectedSource,
    )
    if (bySource) return bySource
  }
  return matches[0] ?? null
})

const editLogicalPath = computed(() =>
  existingDeclaration.value ? toLogicalPath(existingDeclaration.value.sourceFile) : '',
)

const lockedFile = computed(() => {
  const logical = props.mode === 'edit' ? editLogicalPath.value : targetFile.value.trim()
  if (!logical) return null
  return (
    props.workspace.mapFiles.find(
      (file) => file.logicalPath === logical || file.file === logical,
    ) ?? null
  )
})

const lockedReason = computed(() =>
  lockedFile.value?.locked ? lockedFile.value.lockedReason ?? '文件已锁定' : null,
)
const isLocked = computed(() => props.mode === 'edit' && lockedReason.value !== null)

const targetDisplay = computed(() =>
  props.mode === 'edit' ? existingDeclaration.value?.sourceFile ?? '' : targetFile.value,
)

const placeNodes = computed(() =>
  props.workspace.compiled.nodes.filter((node) => node.kind === 'place'),
)

const edgeFileSuggestions = computed(() =>
  props.workspace.mapFiles
    .filter((file) => file.category === 'edges' && !file.locked)
    .map((file) => file.logicalPath),
)

const activeTemplate = computed(() =>
  CONDITION_TEMPLATES.find((template) => template.id === templateId.value),
)

const expandedIds = computed(() => {
  const base = id.value.trim() === '' ? '…' : id.value.trim()
  return bidirectional.value ? `${base}:forward / ${base}:reverse` : base
})

const parsedTimeCost = computed<number | null>(() => {
  if (timePreset.value === 'custom') {
    const raw = customTime.value.trim()
    if (raw === '' || !/^\d+$/.test(raw)) return null
    const value = Number(raw)
    return Number.isSafeInteger(value) ? value : null
  }
  if (timePreset.value === '') return null
  const value = Number(timePreset.value)
  return Number.isFinite(value) ? value : null
})

const timeCostLabel = computed(() => formatTimeCost(parsedTimeCost.value))

const timeHelper = computed(() => {
  if (timePreset.value === '') return '不写入 time_cost，使用引擎默认耗时。'
  if (timePreset.value === 'custom') {
    return '0 表示通行不耗时；选择「默认」不会写入 time_cost。'
  }
  return `将写入 time_cost = ${timePreset.value}（分钟）。`
})

function presetForTimeCost(cost: number | null): { preset: string; custom: string } {
  if (cost === null) return { preset: '', custom: '' }
  const match = TIME_PRESETS.find((preset) => preset.value === cost)
  if (match) return { preset: String(cost), custom: '' }
  return { preset: 'custom', custom: String(cost) }
}

function currentSnapshot(): string {
  return JSON.stringify([
    props.mode,
    id.value.trim(),
    from.value,
    to.value,
    timePreset.value,
    customTime.value,
    bidirectional.value,
    conditionText.value,
    blockedMessage.value,
    targetFile.value.trim(),
  ])
}

function resetFromProps(): void {
  const declaration = existingDeclaration.value
  if (props.mode === 'edit' && declaration) {
    id.value = declaration.id
    from.value = declaration.from
    to.value = declaration.to
    const preset = presetForTimeCost(declaration.time_cost)
    timePreset.value = preset.preset
    customTime.value = preset.custom
    bidirectional.value = declaration.bidirectional
    conditionText.value = declaration.condition ?? ''
    blockedMessage.value = declaration.blocked_message ?? ''
    targetFile.value = toLogicalPath(declaration.sourceFile)
  } else {
    id.value = ''
    from.value = ''
    to.value = ''
    timePreset.value = ''
    customTime.value = ''
    bidirectional.value = false
    conditionText.value = ''
    blockedMessage.value = ''
    targetFile.value = props.suggestedFile ?? ''
  }
  templateId.value = ''
  errors.value = {}
  targetTouched.value = Boolean(props.suggestedFile)
  if (props.mode === 'create' && targetFile.value.trim() === '') {
    targetFile.value = 'maps/edges/new.toml'
  }
  snapshot.value = currentSnapshot()
}

function normalizeCreateTarget(value: string): string {
  const trimmed = value.trim()
  if (trimmed === '') return ''
  if (trimmed.includes('/')) {
    return trimmed.endsWith('.toml') ? trimmed : `${trimmed}.toml`
  }
  return trimmed.endsWith('.toml')
    ? `maps/edges/${trimmed}`
    : `maps/edges/${trimmed}.toml`
}

watch(
  () => [
    props.selection?.id,
    props.selection?.kind,
    props.mode,
    props.workspace.version,
    props.suggestedFile,
  ],
  () => {
    resetFromProps()
  },
  { immediate: true },
)

const dirty = computed(() => currentSnapshot() !== snapshot.value)

function onPresetChange(event: Event): void {
  const next = (event.target as HTMLSelectElement).value
  const previous = timePreset.value
  timePreset.value = next
  if (next === 'custom' && customTime.value.trim() === '') {
    const previousOption = TIME_PRESETS.find(
      (preset) => (preset.value === null ? '' : String(preset.value)) === previous,
    )
    if (previousOption && previousOption.value !== null) {
      customTime.value = String(previousOption.value)
    }
  }
}

function onCustomTimeInput(event: Event): void {
  customTime.value = (event.target as HTMLInputElement).value
}

function onTemplateChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  if (value === '__none__') {
    templateId.value = ''
    conditionText.value = ''
    return
  }
  templateId.value = value
  const template = CONDITION_TEMPLATES.find((item) => item.id === value)
  if (template) {
    conditionText.value = template.expression
  }
}

function onTargetInput(event: Event): void {
  if (props.mode !== 'create') return
  targetFile.value = (event.target as HTMLInputElement).value
  targetTouched.value = true
}

function validate(): Record<string, string> {
  const next: Record<string, string> = {}
  if (id.value.trim() === '') next.id = '请填写基础 ID。'
  if (from.value === '') next.from = '请选择起点。'
  if (to.value === '') next.to = '请选择终点。'
  else if (from.value !== '' && from.value === to.value) {
    next.to = '起点与终点不能相同。'
  }
  if (timePreset.value === 'custom') {
    const raw = customTime.value.trim()
    if (raw !== '') {
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
        next.timeCost = '耗时必须是非负整数。'
      }
    }
  }
  if (props.mode === 'create') {
    const logical = normalizeCreateTarget(targetFile.value)
    if (logical === '') {
      next.targetFile = '请填写写入文件路径。'
    } else if (!isValidNewMapFilePath(logical, 'edges')) {
      next.targetFile =
        '写入文件必须是 edges 类别下的安全逻辑路径，例如 maps/edges/new.toml。'
    }
  }
  return next
}

function onSubmit(): void {
  if (isLocked.value) return
  const nextErrors = validate()
  errors.value = nextErrors
  if (Object.keys(nextErrors).length > 0) return
  const logicalTarget =
    props.mode === 'edit' ? editLogicalPath.value : normalizeCreateTarget(targetFile.value)
  if (props.mode === 'create') targetFile.value = logicalTarget
  const timeCost = timePreset.value === 'custom' ? parsedTimeCost.value : timePreset.value === '' ? null : Number(timePreset.value)
  emit('apply-operations', [
    {
      op: 'upsert_edge_declaration',
      targetFile: logicalTarget,
      edge: {
        id: id.value.trim(),
        from: from.value,
        to: to.value,
        time_cost: timeCost,
        bidirectional: bidirectional.value,
        condition: conditionText.value.trim() === '' ? null : conditionText.value.trim(),
        blocked_message:
          blockedMessage.value.trim() === '' ? null : blockedMessage.value.trim(),
      },
    },
  ])
}

function onDelete(): void {
  if (isLocked.value || !existingDeclaration.value) return
  emit('request-impact-preview', {
    op: 'delete_edge_declaration',
    sourceFile: toLogicalPath(existingDeclaration.value.sourceFile),
    baseId: existingDeclaration.value.id,
  })
}
</script>

<template>
  <form class="entity-form" novalidate @submit.prevent="onSubmit">
    <div v-if="isLocked" class="locked-notice" role="note">
      <strong>此文件已锁定，只能查看</strong>
      <p>{{ lockedReason }}</p>
    </div>

    <section class="form-section">
      <h3 class="section-title">基本信息</h3>
      <div class="field" :class="{ 'has-error': !!errors.id }">
        <label class="field-label" for="edge-id">基础 ID <span class="req" aria-hidden="true">*</span></label>
        <input
          id="edge-id"
          v-model="id"
          class="input mono"
          data-field="id"
          type="text"
          placeholder="例如：luoyang_gate"
          :readonly="mode === 'edit'"
          :disabled="isLocked"
          :aria-invalid="!!errors.id"
          :aria-describedby="errors.id ? 'edge-id-error' : 'edge-id-help'"
          required
        />
        <p v-if="errors.id" id="edge-id-error" class="field-error" data-error-for="id" role="alert">
          {{ errors.id }}
        </p>
        <p v-else id="edge-id-help" class="field-help">
          {{
            mode === 'edit'
              ? 'ID 创建后不可修改；如需更改，请删除后重新创建。'
              : '使用小写英文、数字与下划线，创建后不可修改。'
          }}
        </p>
        <p class="field-help">
          展开 ID：<span class="mono">{{ expandedIds }}</span>
        </p>
      </div>

      <div class="field" :class="{ 'has-error': !!errors.from }">
        <label class="field-label" for="edge-from">起点 <span class="req" aria-hidden="true">*</span></label>
        <select
          id="edge-from"
          v-model="from"
          class="select"
          data-field="from"
          :disabled="isLocked"
          :aria-invalid="!!errors.from"
          :aria-describedby="errors.from ? 'edge-from-error' : 'edge-from-help'"
          required
        >
          <option value="">请选择起点地点</option>
          <option v-for="node in placeNodes" :key="node.id" :value="node.id">
            {{ node.name }} ({{ node.id }})
          </option>
        </select>
        <p v-if="errors.from" id="edge-from-error" class="field-error" data-error-for="from" role="alert">
          {{ errors.from }}
        </p>
        <p v-else id="edge-from-help" class="field-help">
          端点只会列出地点；区域不是直接通行端点。
        </p>
      </div>

      <div class="field" :class="{ 'has-error': !!errors.to }">
        <label class="field-label" for="edge-to">终点 <span class="req" aria-hidden="true">*</span></label>
        <select
          id="edge-to"
          v-model="to"
          class="select"
          data-field="to"
          :disabled="isLocked"
          :aria-invalid="!!errors.to"
          :aria-describedby="errors.to ? 'edge-to-error' : 'edge-to-help'"
          required
        >
          <option value="">请选择终点地点</option>
          <option v-for="node in placeNodes" :key="node.id" :value="node.id">
            {{ node.name }} ({{ node.id }})
          </option>
        </select>
        <p v-if="errors.to" id="edge-to-error" class="field-error" data-error-for="to" role="alert">
          {{ errors.to }}
        </p>
        <p v-else id="edge-to-help" class="field-help">
          终点同样只列出地点；双向通道会同时生成反向边。
        </p>
      </div>

      <div class="field" :class="{ 'has-error': !!errors.timeCost }">
        <label class="field-label" for="edge-time-preset">耗时</label>
        <select
          id="edge-time-preset"
          class="select"
          data-field="timePreset"
          :value="timePreset"
          :disabled="isLocked"
          :aria-invalid="!!errors.timeCost"
          :aria-describedby="errors.timeCost ? 'edge-time-error' : 'edge-time-help'"
          @change="onPresetChange"
        >
          <option
            v-for="preset in TIME_PRESETS"
            :key="preset.label"
            :value="preset.value === null ? '' : String(preset.value)"
          >
            {{ preset.label }}
          </option>
          <option value="custom">自定义</option>
        </select>
        <input
          v-if="timePreset === 'custom'"
          class="input"
          data-field="timeCustom"
          type="number"
          inputmode="numeric"
          min="0"
          step="1"
          placeholder="输入非负整数（分钟）"
          :value="customTime"
          :disabled="isLocked"
          aria-label="自定义耗时（分钟）"
          @input="onCustomTimeInput"
        />
        <p v-if="errors.timeCost" id="edge-time-error" class="field-error" data-error-for="timeCost" role="alert">
          {{ errors.timeCost }}
        </p>
        <p v-else id="edge-time-help" class="field-help">{{ timeHelper }}</p>
        <p class="field-help">当前设置：{{ timeCostLabel }}</p>
      </div>

      <div class="switch-field">
        <label class="switch-label" for="edge-bidirectional">双向通道</label>
        <input
          id="edge-bidirectional"
          v-model="bidirectional"
          class="switch-input"
          data-field="bidirectional"
          type="checkbox"
          role="switch"
          :aria-checked="bidirectional"
          :disabled="isLocked"
        />
        <p class="field-help">
          {{
            bidirectional
              ? '双向会生成 forward / reverse 两条有向边。'
              : '单向只生成一条有向边。'
          }}
        </p>
      </div>
    </section>

    <section class="form-section">
      <h3 class="section-title">通行条件</h3>
      <div class="field">
        <label class="field-label" for="edge-condition-template">条件模板</label>
        <select
          id="edge-condition-template"
          class="select"
          data-field="conditionTemplate"
          :value="templateId"
          :disabled="isLocked"
          @change="onTemplateChange"
        >
          <option value="">选择模板…</option>
          <option value="__none__">无限制（清空条件）</option>
          <option v-for="template in CONDITION_TEMPLATES" :key="template.id" :value="template.id">
            {{ template.label }}
          </option>
        </select>
        <p v-if="activeTemplate" class="field-help">{{ activeTemplate.hint }}</p>
      </div>
      <div class="field">
        <label class="field-label" for="edge-condition">条件表达式</label>
        <textarea
          id="edge-condition"
          v-model="conditionText"
          class="textarea mono"
          data-field="condition"
          placeholder='例如：traveler.factions.门派 == "弟子"'
          :disabled="isLocked"
          aria-describedby="edge-condition-help"
        ></textarea>
        <p id="edge-condition-help" class="field-help">
          留空表示无限制。traveler.factions.&lt;slug&gt; 需要是非空字符串身份，或 != false；不满足时该通道不可通行。
        </p>
      </div>
      <div class="field">
        <label class="field-label" for="edge-blocked-message">受阻文案</label>
        <input
          id="edge-blocked-message"
          v-model="blockedMessage"
          class="input"
          data-field="blockedMessage"
          type="text"
          placeholder="例如：守卫拦住了去路。"
          :disabled="isLocked"
          aria-describedby="edge-blocked-message-help"
        />
        <p id="edge-blocked-message-help" class="field-help">
          条件不满足时显示给玩家的提示，留空表示不设置。
        </p>
      </div>
    </section>

    <section class="form-section">
      <h3 class="section-title">来源文件</h3>
      <div class="field" :class="{ 'has-error': !!errors.targetFile }">
        <label class="field-label" for="edge-target-file">写入文件</label>
        <input
          id="edge-target-file"
          class="input mono"
          data-field="targetFile"
          type="text"
          list="edge-target-file-suggestions"
          :value="targetDisplay"
          :readonly="mode === 'edit'"
          :disabled="isLocked"
          :aria-invalid="!!errors.targetFile"
          :aria-describedby="errors.targetFile ? 'edge-target-file-error' : 'edge-target-file-help'"
          @input="onTargetInput"
        />
        <datalist id="edge-target-file-suggestions">
          <option v-for="path in edgeFileSuggestions" :key="path" :value="path" />
        </datalist>
        <p v-if="errors.targetFile" id="edge-target-file-error" class="field-error" data-error-for="targetFile" role="alert">
          {{ errors.targetFile }}
        </p>
        <p v-else-if="mode === 'edit'" id="edge-target-file-help" class="field-help">
          已存在条目不可改文件；移动请使用 move_item
        </p>
        <p v-else id="edge-target-file-help" class="field-help">
          修改将写回此文件；未修改的文件保持原样。可从已有通道文件选择，或输入新的 maps/edges/*.toml。
        </p>
      </div>
    </section>

    <div v-if="dirty" class="dirty-indicator" role="status">有未应用的修改</div>

    <div class="form-actions">
      <button type="button" class="btn btn-secondary" data-action="cancel" @click="emit('close')">
        取消
      </button>
      <button
        type="button"
        class="btn btn-primary"
        data-action="submit"
        :disabled="isLocked"
        :title="isLocked ? lockedReason ?? undefined : undefined"
        @click="onSubmit"
      >
        {{ mode === 'create' ? '添加到操作栈' : '应用修改' }}
      </button>
    </div>

    <section v-if="mode === 'edit'" class="form-section danger-zone">
      <h3 class="section-title">删除此通道</h3>
      <p class="field-help">
        将删除该声明的 1 条或 2 条有向边。布局中引用它的连线不会自动清理，若存在会要求你显式处理。
      </p>
      <button
        type="button"
        class="btn btn-danger"
        data-action="delete"
        :disabled="isLocked"
        :title="isLocked ? lockedReason ?? undefined : undefined"
        @click="onDelete"
      >
        删除此通道…
      </button>
    </section>
  </form>
</template>

<style scoped>
.entity-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  padding-bottom: var(--space-2);
}

.form-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  padding-bottom: var(--space-5);
  border-bottom: 1px solid var(--color-border-subtle);
}

.section-title {
  margin: 0;
  color: var(--color-text);
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-tight);
}

.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.field-label,
.switch-label {
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  color: var(--color-text-secondary);
}

.req {
  margin-left: 2px;
  color: var(--color-danger);
}

.input,
.select,
.textarea {
  width: 100%;
  min-height: var(--control-h);
  padding: 0 10px;
  background: #ffffff;
  color: var(--color-text);
  border: 1px solid var(--color-border-input);
  border-radius: var(--radius-sm);
  font-size: var(--text-sm);
  transition: var(--transition-colors);
}

.textarea {
  min-height: 72px;
  padding: 8px 10px;
  line-height: var(--leading-normal);
  resize: vertical;
}

.input.mono,
.textarea.mono {
  font-family: var(--font-mono);
  font-size: 12px;
}

.input:read-only {
  background: var(--color-bg-subtle);
  border-color: var(--color-border);
  color: var(--color-text-secondary);
}

.input:disabled,
.select:disabled,
.textarea:disabled {
  background: var(--color-bg-muted);
  border-color: var(--color-border-subtle);
  color: var(--color-text-disabled);
}

.input:focus,
.select:focus,
.textarea:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: var(--shadow-focus);
}

.has-error .input,
.has-error .select,
.has-error .textarea {
  border-color: var(--color-danger);
}

.field-help {
  margin: 0;
  font-size: var(--text-xs);
  line-height: 1.5;
  color: var(--color-text-muted);
}

.field-error {
  display: flex;
  gap: 4px;
  margin: 0;
  font-size: var(--text-xs);
  line-height: 1.5;
  color: var(--color-danger-text);
}

.switch-field {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: var(--space-2) var(--space-4);
}

.switch-field .field-help {
  grid-column: 1 / -1;
}

.switch-input {
  appearance: none;
  width: 36px;
  height: 20px;
  margin: 0;
  border: 0;
  border-radius: var(--radius-pill);
  background: #c5ccd6;
  position: relative;
  cursor: pointer;
  transition: var(--transition-colors);
}

.switch-input::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: var(--shadow-xs);
  transition: var(--transition-transform);
}

.switch-input:checked {
  background: var(--color-primary);
}

.switch-input:checked::after {
  transform: translateX(16px);
}

.switch-input:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.switch-input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.locked-notice {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--color-warning-border);
  border-radius: var(--radius-sm);
  background: var(--color-warning-bg);
  color: var(--color-warning-text);
  font-size: var(--text-xs);
}

.locked-notice strong {
  display: block;
  margin-bottom: 2px;
  font-weight: var(--weight-semibold);
}

.locked-notice p {
  margin: 0;
  overflow-wrap: anywhere;
}

.dirty-indicator {
  align-self: flex-start;
  padding: 2px 6px;
  border: 1px solid var(--color-primary-border);
  border-radius: var(--radius-pill);
  background: var(--color-primary-soft);
  color: var(--color-primary-active);
  font-size: var(--text-2xs);
  font-weight: var(--weight-semibold);
}

.form-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-4);
}

.danger-zone {
  gap: var(--space-4);
  padding: 10px;
  border: 1px solid var(--color-danger-border);
  border-radius: var(--radius-sm);
  background: var(--color-danger-bg);
}

.danger-zone .section-title {
  color: var(--color-danger-text);
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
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

.btn-danger {
  align-self: flex-start;
  background: var(--color-danger);
  color: #ffffff;
}

.btn-danger:hover:not(:disabled) {
  background: var(--color-danger-hover);
}
</style>
