<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ModWorkspaceDto, Operation } from '../../shared/contracts'
import { isValidNewMapFilePath } from '../../shared/contracts'
import type { Selection } from '../types'
import { CONDITION_TEMPLATES } from '../utils/format'

const props = defineProps<{
  workspace: ModWorkspaceDto
  selection: Selection | null
  mode: 'create' | 'edit'
  suggestedFile?: string
}>()

const emit = defineEmits<{
  'apply-operations': [operations: Operation[]]
  'request-impact-preview': [operation: Extract<Operation, { op: 'delete_node' }>]
  close: []
}>()

const id = ref('')
const name = ref('')
const type = ref('')
const tagsText = ref('')
const parentId = ref('')
const conditionText = ref('')
const templateId = ref('')
const targetFile = ref('')
const targetTouched = ref(false)
const errors = ref<Record<string, string>>({})
const snapshot = ref('')

const deleteDisposition = ref<'reparent' | 'cascade'>('reparent')
const deleteParentId = ref('')
const allowEdgeCascade = ref(false)

const existingPlace = computed(() => {
  if (props.mode !== 'edit' || !props.selection) return null
  return props.workspace.places.find((place) => place.id === props.selection?.id) ?? null
})

function toLogicalPath(repoPath: string): string {
  const prefix = `mods/${props.workspace.modName}/`
  return repoPath.startsWith(prefix) ? repoPath.slice(prefix.length) : repoPath
}

const editLogicalPath = computed(() =>
  existingPlace.value ? toLogicalPath(existingPlace.value.sourceFile) : '',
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
  props.mode === 'edit' ? existingPlace.value?.sourceFile ?? '' : targetFile.value,
)

const parentOptions = computed(() =>
  props.workspace.compiled.nodes.filter((node) => node.id !== existingPlace.value?.id),
)

const deleteParentOptions = computed(() =>
  props.workspace.compiled.nodes.filter((node) => node.id !== existingPlace.value?.id),
)

const placeFileSuggestions = computed(() =>
  props.workspace.mapFiles
    .filter((file) => file.category === 'places' && !file.locked)
    .map((file) => file.logicalPath),
)

const activeTemplate = computed(() =>
  CONDITION_TEMPLATES.find((template) => template.id === templateId.value),
)

function defaultCreateTarget(): string {
  if (props.suggestedFile && props.suggestedFile.trim() !== '') return props.suggestedFile.trim()
  if (parentId.value !== '') {
    const parentPlace = props.workspace.places.find((place) => place.id === parentId.value)
    if (parentPlace) return toLogicalPath(parentPlace.sourceFile)
  }
  return 'maps/places/new.toml'
}

function currentSnapshot(): string {
  return JSON.stringify([
    props.mode,
    id.value.trim(),
    name.value.trim(),
    type.value.trim(),
    tagsText.value,
    parentId.value,
    conditionText.value,
    targetFile.value.trim(),
  ])
}

function resetFromProps(): void {
  const place = existingPlace.value
  if (props.mode === 'edit' && place) {
    id.value = place.id
    name.value = place.name
    type.value = place.type
    tagsText.value = place.tags.join(', ')
    parentId.value = place.parent ?? ''
    conditionText.value = place.access_condition ?? ''
    targetFile.value = toLogicalPath(place.sourceFile)
    deleteParentId.value = place.parent ?? ''
  } else {
    id.value = ''
    name.value = ''
    type.value = ''
    tagsText.value = ''
    parentId.value = ''
    conditionText.value = ''
    targetFile.value = props.suggestedFile ?? ''
    deleteParentId.value = ''
  }
  templateId.value = ''
  deleteDisposition.value = 'reparent'
  allowEdgeCascade.value = false
  errors.value = {}
  targetTouched.value = Boolean(props.suggestedFile)
  if (props.mode === 'create' && targetFile.value.trim() === '') {
    targetFile.value = defaultCreateTarget()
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
    ? `maps/places/${trimmed}`
    : `maps/places/${trimmed}.toml`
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

watch(parentId, (value) => {
  if (props.mode !== 'create' || targetTouched.value) return
  const parentPlace = props.workspace.places.find((place) => place.id === value)
  if (parentPlace) {
    targetFile.value = toLogicalPath(parentPlace.sourceFile)
  } else if (props.suggestedFile && props.suggestedFile.trim() !== '') {
    targetFile.value = props.suggestedFile.trim()
  } else {
    targetFile.value = 'maps/places/new.toml'
  }
})

const dirty = computed(() => currentSnapshot() !== snapshot.value)

function parseTags(value: string): string[] {
  return value
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

function onTemplateChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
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
  if (id.value.trim() === '') next.id = '请填写 ID。'
  if (name.value.trim() === '') next.name = '请填写名称。'
  if (type.value.trim() === '') next.type = '请填写类型。'
  if (props.mode === 'create') {
    const logical = normalizeCreateTarget(targetFile.value)
    if (logical === '') {
      next.targetFile = '请填写写入文件路径。'
    } else if (!isValidNewMapFilePath(logical, 'places')) {
      next.targetFile =
        '写入文件必须是 places 类别下的安全逻辑路径，例如 maps/places/new.toml。'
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
  emit('apply-operations', [
    {
      op: 'upsert_place',
      targetFile: logicalTarget,
      place: {
        id: id.value.trim(),
        name: name.value.trim(),
        type: type.value.trim(),
        tags: parseTags(tagsText.value),
        parent: parentId.value === '' ? null : parentId.value,
        access_condition: conditionText.value.trim() === '' ? null : conditionText.value.trim(),
      },
    },
  ])
}

function onDelete(): void {
  if (isLocked.value || !existingPlace.value) return
  emit('request-impact-preview', {
    op: 'delete_node',
    nodeId: existingPlace.value.id,
    childDisposition:
      deleteDisposition.value === 'cascade'
        ? { kind: 'cascade' }
        : {
            kind: 'reparent',
            parentId: deleteParentId.value === '' ? null : deleteParentId.value,
          },
    allowEdgeCascade: allowEdgeCascade.value,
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
        <label class="field-label" for="place-id">ID <span class="req" aria-hidden="true">*</span></label>
        <input
          id="place-id"
          v-model="id"
          class="input mono"
          data-field="id"
          type="text"
          placeholder="例如：luoyang_inn"
          :readonly="mode === 'edit'"
          :disabled="isLocked"
          :aria-invalid="!!errors.id"
          :aria-describedby="errors.id ? 'place-id-error' : 'place-id-help'"
          required
        />
        <p v-if="errors.id" id="place-id-error" class="field-error" data-error-for="id" role="alert">
          {{ errors.id }}
        </p>
        <p v-else id="place-id-help" class="field-help">
          {{
            mode === 'edit'
              ? 'ID 创建后不可修改；如需更改，请删除后重新创建。'
              : '使用小写英文、数字与下划线，创建后不可修改。'
          }}
        </p>
      </div>

      <div class="field" :class="{ 'has-error': !!errors.name }">
        <label class="field-label" for="place-name">名称 <span class="req" aria-hidden="true">*</span></label>
        <input
          id="place-name"
          v-model="name"
          class="input"
          data-field="name"
          type="text"
          placeholder="例如：洛陽城客栈"
          :disabled="isLocked"
          :aria-invalid="!!errors.name"
          :aria-describedby="errors.name ? 'place-name-error' : 'place-name-help'"
          required
        />
        <p v-if="errors.name" id="place-name-error" class="field-error" data-error-for="name" role="alert">
          {{ errors.name }}
        </p>
        <p v-else id="place-name-help" class="field-help">显示给玩家与编辑者的地点名称。</p>
      </div>

      <div class="field" :class="{ 'has-error': !!errors.type }">
        <label class="field-label" for="place-type">类型 <span class="req" aria-hidden="true">*</span></label>
        <input
          id="place-type"
          v-model="type"
          class="input"
          data-field="type"
          type="text"
          list="place-type-suggestions"
          placeholder="选择或输入类型，如 inn"
          :disabled="isLocked"
          :aria-invalid="!!errors.type"
          :aria-describedby="errors.type ? 'place-type-error' : 'place-type-help'"
          required
        />
        <datalist id="place-type-suggestions">
          <option v-for="value in Array.from(new Set(workspace.places.map((p) => p.type))).filter(Boolean)" :key="value" :value="value" />
        </datalist>
        <p v-if="errors.type" id="place-type-error" class="field-error" data-error-for="type" role="alert">
          {{ errors.type }}
        </p>
        <p v-else id="place-type-help" class="field-help">类型用于地图图标与筛选，例如 inn、shop、gate。</p>
      </div>

      <div class="field">
        <label class="field-label" for="place-tags">标签</label>
        <input
          id="place-tags"
          v-model="tagsText"
          class="input"
          data-field="tags"
          type="text"
          placeholder="例如：主线, 可休息"
          :disabled="isLocked"
          aria-describedby="place-tags-help"
        />
        <p id="place-tags-help" class="field-help">多个标签用逗号分隔，顺序会保留。</p>
      </div>
    </section>

    <section class="form-section">
      <h3 class="section-title">空间关系</h3>
      <div class="field">
        <label class="field-label" for="place-parent">上级</label>
        <select
          id="place-parent"
          v-model="parentId"
          class="select"
          data-field="parent"
          :disabled="isLocked"
          aria-describedby="place-parent-help"
        >
          <option value="">无（顶层）</option>
          <option v-for="node in parentOptions" :key="`${node.kind}:${node.id}`" :value="node.id">
            {{ node.kind === 'region' ? '区域' : '地点' }} · {{ node.name }} ({{ node.id }})
          </option>
        </select>
        <p id="place-parent-help" class="field-help">parent 只决定归属，不产生通行。</p>
      </div>
    </section>

    <section class="form-section">
      <h3 class="section-title">通行权限</h3>
      <div class="field">
        <label class="field-label" for="place-condition-template">条件模板</label>
        <select
          id="place-condition-template"
          class="select"
          data-field="conditionTemplate"
          :value="templateId"
          :disabled="isLocked"
          @change="onTemplateChange"
        >
          <option value="">选择模板…</option>
          <option v-for="template in CONDITION_TEMPLATES" :key="template.id" :value="template.id">
            {{ template.label }}
          </option>
        </select>
        <p v-if="activeTemplate" class="field-help">{{ activeTemplate.hint }}</p>
      </div>
      <div class="field">
        <label class="field-label" for="place-access-condition">访问条件</label>
        <textarea
          id="place-access-condition"
          v-model="conditionText"
          class="textarea mono"
          data-field="accessCondition"
          placeholder='例如：traveler.factions.gumu != false'
          :disabled="isLocked"
          aria-describedby="place-access-condition-help"
        ></textarea>
        <p id="place-access-condition-help" class="field-help">
          留空表示不限制通行。traveler.factions.&lt;slug&gt; 需要是非空字符串身份，或 != false；不满足时无法进入。
        </p>
      </div>
    </section>

    <section class="form-section">
      <h3 class="section-title">来源文件</h3>
      <div class="field" :class="{ 'has-error': !!errors.targetFile }">
        <label class="field-label" for="place-target-file">写入文件</label>
        <input
          id="place-target-file"
          class="input mono"
          data-field="targetFile"
          type="text"
          list="place-target-file-suggestions"
          :value="targetDisplay"
          :readonly="mode === 'edit'"
          :disabled="isLocked"
          :aria-invalid="!!errors.targetFile"
          :aria-describedby="errors.targetFile ? 'place-target-file-error' : 'place-target-file-help'"
          @input="onTargetInput"
        />
        <datalist id="place-target-file-suggestions">
          <option v-for="path in placeFileSuggestions" :key="path" :value="path" />
        </datalist>
        <p v-if="errors.targetFile" id="place-target-file-error" class="field-error" data-error-for="targetFile" role="alert">
          {{ errors.targetFile }}
        </p>
        <p v-else-if="mode === 'edit'" id="place-target-file-help" class="field-help">
          已存在条目不可改文件；移动请使用 move_item
        </p>
        <p v-else id="place-target-file-help" class="field-help">
          修改将写回此文件；未修改的文件保持原样。可从已有地点文件选择，或输入新的 maps/places/*.toml。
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
      <h3 class="section-title">删除此地点</h3>
      <p class="field-help">
        删除不会直接写入磁盘。选择子节点与通道的处理方式后，会先请求影响预览。
      </p>
      <fieldset class="delete-options" :disabled="isLocked">
        <legend class="field-label">子节点处理</legend>
        <label class="radio-row">
          <input
            v-model="deleteDisposition"
            type="radio"
            name="place-delete-disposition"
            value="reparent"
            data-field="disposition-reparent"
            :disabled="isLocked"
          />
          <span>将子节点移到：</span>
        </label>
        <select
          v-model="deleteParentId"
          class="select"
          data-field="deleteParent"
          aria-label="子节点的新上级"
          :disabled="isLocked || deleteDisposition !== 'reparent'"
        >
          <option value="">提升为顶层（无上级）</option>
          <option v-for="node in deleteParentOptions" :key="`${node.kind}:${node.id}`" :value="node.id">
            {{ node.kind === 'region' ? '区域' : '地点' }} · {{ node.name }} ({{ node.id }})
          </option>
        </select>
        <label class="radio-row">
          <input
            v-model="deleteDisposition"
            type="radio"
            name="place-delete-disposition"
            value="cascade"
            data-field="disposition-cascade"
            :disabled="isLocked"
          />
          <span>同时删除全部子节点</span>
        </label>
        <p class="field-help">级联删除会一并移除后代节点，无法只撤销其中一项。</p>
        <label class="checkbox-row">
          <input
            v-model="allowEdgeCascade"
            type="checkbox"
            data-field="allowEdgeCascade"
            :disabled="isLocked"
          />
          <span>同时删除受影响边声明</span>
        </label>
        <p class="field-help">
          不勾选时，如仍有通道引用该节点，最终校验会报告错误，你可以在同批中用显式操作清理。
        </p>
      </fieldset>
      <button
        type="button"
        class="btn btn-danger"
        data-action="delete"
        :disabled="isLocked"
        :title="isLocked ? lockedReason ?? undefined : undefined"
        @click="onDelete"
      >
        删除此地点…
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

.field-label {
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

.delete-options {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  border: 0;
}

.delete-options legend {
  padding: 0;
  margin-bottom: var(--space-2);
}

.radio-row,
.checkbox-row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  font-size: var(--text-xs);
  color: var(--color-text);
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
