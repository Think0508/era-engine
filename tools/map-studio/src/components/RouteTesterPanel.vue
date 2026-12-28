<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import type {
  ApiErrorResponse,
  JsonValue,
  ModWorkspaceDto,
  RouteRequestDto,
  RouteResponseDto,
} from '../../shared/contracts'
import { formatRouteReason, formatTimeCost } from '../utils/format'

const props = defineProps<{
  workspace: ModWorkspaceDto
  result: RouteResponseDto | null
  loading: boolean
  error: ApiErrorResponse | null
  activeLegEdgeId?: string | null
}>()

const emit = defineEmits<{
  'run-route': [request: RouteRequestDto]
  'locate-edge': [edgeId: string]
  close: []
}>()

type TravelerTemplate = 'normal' | 'faction' | 'custom' | 'actor'

const fromId = ref('')
const targetId = ref('')
const atMinutesInput = ref('480')
const travelerTemplate = ref<TravelerTemplate>('normal')
const actorId = ref('player')
const factionSlug = ref('')
const factionRank = ref('')
const customTravelerJson = ref('')
const playerJson = ref('')
const playerDetailsOpen = ref(false)

const errors = reactive<Record<string, string>>({})

const placeNodes = computed(() =>
  props.workspace.compiled.nodes.filter((node) => node.kind === 'place'),
)
const targetNodes = computed(() => props.workspace.compiled.nodes)
const placeIds = computed(() => new Set(placeNodes.value.map((node) => node.id)))
const targetIds = computed(() => new Set(targetNodes.value.map((node) => node.id)))
const routeResult = computed(() => props.result?.result ?? null)

function clearErrors(): void {
  for (const key of Object.keys(errors)) delete errors[key]
}

function isPlainObject(value: unknown): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseAtMinutes(raw: unknown): number | null {
  const trimmed = String(raw ?? '').trim()
  if (!/^\d+$/.test(trimmed)) return null
  const value = Number(trimmed)
  if (!Number.isSafeInteger(value) || value < 0) return null
  return value
}

function handlePlayerDetailsToggle(event: Event): void {
  const target = event.currentTarget as HTMLDetailsElement | null
  if (target) playerDetailsOpen.value = target.open
}

function parseJsonField(
  raw: string,
  fieldKey: string,
  label: string,
  allowNull: boolean,
): { ok: true; value: Record<string, JsonValue> | null } | { ok: false } {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null) {
      if (allowNull) return { ok: true, value: null }
      errors[fieldKey] = `${label}必须是 JSON 对象。`
      return { ok: false }
    }
    if (!isPlainObject(parsed)) {
      errors[fieldKey] = `${label}必须是 JSON 对象${allowNull ? '或 null' : ''}。`
      return { ok: false }
    }
    return { ok: true, value: parsed }
  } catch {
    errors[fieldKey] = `${label}不是合法的 JSON。`
    return { ok: false }
  }
}

function submit(): void {
  if (props.loading) return
  clearErrors()
  let valid = true

  const from = fromId.value.trim()
  if (from === '') {
    errors.from = '请选择起点地点。'
    valid = false
  } else if (!placeIds.value.has(from)) {
    errors.from = '起点必须是已编译的地点 ID。'
    valid = false
  }

  const target = targetId.value.trim()
  if (target === '') {
    errors.target = '请选择目标地点或区域。'
    valid = false
  } else if (!targetIds.value.has(target)) {
    errors.target = '目标必须是已编译的地点或区域 ID。'
    valid = false
  }

  const atMinutes = parseAtMinutes(atMinutesInput.value)
  if (atMinutes === null) {
    errors.atMinutes = '出发时间必须是非负整数。'
    valid = false
  }

  let traveler: Record<string, JsonValue> | undefined
  if (travelerTemplate.value === 'faction') {
    const slug = factionSlug.value.trim()
    const rank = factionRank.value.trim()
    if (slug === '') {
      errors.factionSlug = '请填写势力 slug。'
      valid = false
    }
    if (rank === '') {
      errors.factionRank = '势力 rank 必须是非空字符串；缺失或 false 表示无势力。'
      valid = false
    }
    if (slug !== '' && rank !== '') {
      traveler = { factions: { [slug]: rank } }
    }
  } else if (travelerTemplate.value === 'custom') {
    if (customTravelerJson.value.trim() === '') {
      errors.customTraveler = '自定义 traveler JSON 必须是 JSON 对象。'
      valid = false
    } else {
      const parsed = parseJsonField(customTravelerJson.value, 'customTraveler', '自定义 traveler ', false)
      if (!parsed.ok) valid = false
      else if (parsed.value !== null) traveler = parsed.value
    }
  }

  let player: Record<string, JsonValue> | null | undefined
  if (playerJson.value.trim() !== '') {
    const parsed = parseJsonField(playerJson.value, 'player', '自定义 player ', true)
    if (!parsed.ok) {
      valid = false
      playerDetailsOpen.value = true
    } else {
      player = parsed.value
    }
  }

  if (!valid || atMinutes === null) return

  const request: RouteRequestDto = {
    modName: props.workspace.modName,
    from,
    target,
    atMinutes,
  }
  const trimmedActorId = actorId.value.trim()
  if (trimmedActorId !== '') request.actorId = trimmedActorId
  if (traveler !== undefined) request.traveler = traveler
  if (player !== undefined) request.player = player
  emit('run-route', request)
}

function locateEdge(edgeId: string): void {
  emit('locate-edge', edgeId)
}
</script>

<template>
  <section class="route-panel" aria-label="路线试算" :aria-busy="loading">
    <header class="route-header">
      <div class="route-heading">
        <h2 class="route-title">路线试算</h2>
        <span class="route-sub">使用正式寻路与条件求值</span>
      </div>
      <button
        type="button"
        class="btn btn-ghost btn-icon btn-sm"
        aria-label="关闭"
        title="关闭"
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

    <form class="route-form" novalidate @submit.prevent="submit">
      <div class="field" :class="{ 'has-error': !!errors.from }">
        <label class="field-label" for="route-from">起点</label>
        <input
          id="route-from"
          v-model="fromId"
          class="input"
          list="route-place-options"
          placeholder="搜索地点…"
          autocomplete="off"
          :aria-invalid="!!errors.from"
          :aria-describedby="errors.from ? 'route-from-error' : undefined"
        />
        <datalist id="route-place-options">
          <option v-for="node in placeNodes" :key="node.id" :value="node.id">
            {{ node.name }}
          </option>
        </datalist>
        <p v-if="errors.from" id="route-from-error" class="field-error" role="alert">
          {{ errors.from }}
        </p>
      </div>

      <div class="field" :class="{ 'has-error': !!errors.target }">
        <label class="field-label" for="route-target">目标</label>
        <input
          id="route-target"
          v-model="targetId"
          class="input"
          list="route-target-options"
          placeholder="搜索地点或区域…"
          autocomplete="off"
          :aria-invalid="!!errors.target"
          :aria-describedby="errors.target ? 'route-target-error' : undefined"
        />
        <datalist id="route-target-options">
          <option v-for="node in targetNodes" :key="node.id" :value="node.id">
            {{ node.name }}（{{ node.kind === 'region' ? '区域' : '地点' }}）
          </option>
        </datalist>
        <p v-if="errors.target" id="route-target-error" class="field-error" role="alert">
          {{ errors.target }}
        </p>
      </div>

      <div class="field" :class="{ 'has-error': !!errors.atMinutes }">
        <label class="field-label" for="route-at-minutes">出发时间（分钟）</label>
        <input
          id="route-at-minutes"
          v-model="atMinutesInput"
          class="input tabular"
          type="text"
          inputmode="numeric"
          autocomplete="off"
          :aria-invalid="!!errors.atMinutes"
        />
        <p v-if="errors.atMinutes" class="field-error" role="alert">{{ errors.atMinutes }}</p>
        <p v-else class="field-help">从世界第 0 分钟起算的非负整数。</p>
      </div>

      <div class="field">
        <label class="field-label" for="route-traveler-template">旅行者</label>
        <select id="route-traveler-template" v-model="travelerTemplate" class="select">
          <option value="normal">普通人</option>
          <option value="faction">势力成员</option>
          <option value="custom">自定义 JSON</option>
          <option value="actor">指定旅行者 ID</option>
        </select>
      </div>

      <div v-if="travelerTemplate === 'faction'" class="faction-fields">
        <div class="field" :class="{ 'has-error': !!errors.factionSlug }">
          <label class="field-label" for="route-faction-slug">势力 slug</label>
          <input
            id="route-faction-slug"
            v-model="factionSlug"
            class="input mono"
            placeholder="例如：gumu"
            autocomplete="off"
            :aria-invalid="!!errors.factionSlug"
          />
          <p v-if="errors.factionSlug" class="field-error" role="alert">
            {{ errors.factionSlug }}
          </p>
        </div>
        <div class="field" :class="{ 'has-error': !!errors.factionRank }">
          <label class="field-label" for="route-faction-rank">身份 rank</label>
          <input
            id="route-faction-rank"
            v-model="factionRank"
            class="input"
            placeholder="例如：弟子"
            autocomplete="off"
            :aria-invalid="!!errors.factionRank"
          />
          <p v-if="errors.factionRank" class="field-error" role="alert">
            {{ errors.factionRank }}
          </p>
          <p v-else class="field-help">势力 rank 必须是非空字符串；缺失或 false 表示无势力</p>
        </div>
      </div>

      <div v-if="travelerTemplate === 'custom'" class="field" :class="{ 'has-error': !!errors.customTraveler }">
        <label class="field-label" for="route-traveler-json">自定义 traveler JSON</label>
        <textarea
          id="route-traveler-json"
          v-model="customTravelerJson"
          class="textarea mono"
          placeholder="{}"
          spellcheck="false"
          :aria-invalid="!!errors.customTraveler"
        />
        <p v-if="errors.customTraveler" class="field-error" role="alert">
          {{ errors.customTraveler }}
        </p>
        <p v-else class="field-help">必须是 JSON 对象，将作为 traveler 字段提交。</p>
      </div>

      <div class="field">
        <label class="field-label" for="route-actor-id">旅行者 ID（actorId，可选）</label>
        <input
          id="route-actor-id"
          v-model="actorId"
          class="input mono"
          placeholder="例如：player"
          autocomplete="off"
        />
        <p class="field-help">仅设置 actorId / traveler.id，不查询角色卡。</p>
      </div>

      <details class="advanced-json" :open="playerDetailsOpen" @toggle="handlePlayerDetailsToggle">
        <summary>高级：自定义 player JSON</summary>
        <div class="field" :class="{ 'has-error': !!errors.player }">
          <label class="field-label" for="route-player-json">自定义 player JSON（可选）</label>
          <textarea
            id="route-player-json"
            v-model="playerJson"
            class="textarea mono"
            placeholder="{}"
            spellcheck="false"
            :aria-invalid="!!errors.player"
          />
          <p v-if="errors.player" class="field-error" role="alert">{{ errors.player }}</p>
          <p v-else class="field-help">空白表示不发送 player；支持 JSON 对象或 null。</p>
        </div>
      </details>

      <div class="route-actions">
        <button type="submit" class="btn btn-primary route-submit" :disabled="loading">
          <span v-if="loading" class="spinner" aria-hidden="true" />
          {{ loading ? '正在试算…' : '试算路线' }}
        </button>
      </div>
    </form>

    <div class="route-results">
      <div v-if="error" class="inline-error" role="alert">
        <strong class="inline-error-title">{{ error.message }}</strong>
        <ul v-if="error.suggestions && error.suggestions.length > 0" class="error-suggestions">
          <li v-for="suggestion in error.suggestions" :key="suggestion">{{ suggestion }}</li>
        </ul>
      </div>

      <div v-if="routeResult && routeResult.ok" class="result-card result-success">
        <div class="result-head">
          <strong class="result-title">
            约 {{ routeResult.totalMinutes ?? 0 }} 分钟 · {{ routeResult.legs?.length ?? 0 }} 段
          </strong>
          <p class="result-line">
            {{ routeResult.fromName ?? routeResult.from }} → {{ routeResult.targetName ?? routeResult.target }}
            （实际到达：{{ routeResult.destinationName ?? routeResult.destination }}）
          </p>
          <p class="result-meta mono">
            {{ routeResult.destination }} · {{ routeResult.destinationName ?? '未知目的地' }}
          </p>
        </div>
        <ol v-if="(routeResult.legs?.length ?? 0) > 0" class="leg-list">
          <li v-for="(leg, index) in routeResult.legs ?? []" :key="leg.edgeId">
            <button
              type="button"
              class="leg-item"
              :class="{ 'is-active': activeLegEdgeId === leg.edgeId }"
              :aria-current="activeLegEdgeId === leg.edgeId ? 'true' : undefined"
              @click="locateEdge(leg.edgeId)"
            >
              <span class="leg-index tabular" aria-hidden="true">{{ index + 1 }}</span>
              <span class="leg-body">
                <span class="leg-title">
                  <span class="mono">{{ leg.edgeId }}</span>
                  {{ leg.fromName }} → {{ leg.toName }} · {{ formatTimeCost(leg.timeCost) }}
                </span>
                <span v-if="leg.condition" class="leg-detail mono">条件：{{ leg.condition }}</span>
                <span v-if="leg.blockedMessage" class="leg-detail">
                  受阻文案：{{ leg.blockedMessage }}
                </span>
              </span>
            </button>
          </li>
        </ol>
      </div>

      <div v-else-if="routeResult && !routeResult.ok" class="result-card result-failure">
        <div class="result-head">
          <strong class="result-title">{{ formatRouteReason(routeResult.reason) }}</strong>
          <p class="result-line">
            {{ routeResult.fromName ?? routeResult.from }} → {{ routeResult.targetName ?? routeResult.target }}
          </p>
          <p class="result-meta mono">
            目标：{{ routeResult.targetName ?? routeResult.target }}（{{ routeResult.target }}）
          </p>
        </div>
        <div v-if="(routeResult.obstacles?.length ?? 0) > 0" class="obstacles">
          <h3 class="obstacles-title">阻碍通行</h3>
          <ul class="obstacle-list">
            <li
              v-for="obstacle in routeResult.obstacles ?? []"
              :key="`${obstacle.edgeId}:${obstacle.destination}`"
              class="obstacle-item"
            >
              <div class="obstacle-head">
                <strong>无法进入「{{ obstacle.destinationName }}」</strong>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  @click="locateEdge(obstacle.edgeId)"
                >
                  定位
                </button>
              </div>
              <p class="obstacle-meta mono">{{ obstacle.edgeId }} → {{ obstacle.destinationName }}</p>
              <p class="obstacle-condition mono">条件：{{ obstacle.condition }}</p>
              <p v-if="obstacle.message" class="obstacle-message">提示：{{ obstacle.message }}</p>
            </li>
          </ul>
        </div>
      </div>

      <p v-if="!result" class="result-hint">结果会在这里显示，并在画布上高亮路径。</p>
    </div>
  </section>
</template>

<style scoped>
.route-panel {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: var(--z-canvas-overlay);
  display: flex;
  flex-direction: column;
  width: 392px;
  max-width: calc(100% - 24px);
  max-height: calc(100% - 24px);
  overflow: auto;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-bg-panel);
  box-shadow: var(--shadow-md);
}

.route-header {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  min-height: 40px;
  padding: 4px 8px 4px 12px;
  border-bottom: 1px solid var(--color-border-subtle);
  background: var(--color-bg-panel);
}

.route-heading {
  display: flex;
  align-items: baseline;
  gap: var(--space-4);
  min-width: 0;
}

.route-title {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-tight);
}

.route-sub {
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
  white-space: nowrap;
}

.route-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  padding: 12px;
}

.faction-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--space-5);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field-label {
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: var(--weight-semibold);
}

.advanced-json {
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  padding: 6px 10px;
  background: var(--color-bg-subtle);
}

.advanced-json summary {
  cursor: pointer;
  color: var(--color-text-secondary);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
}

.advanced-json[open] summary {
  margin-bottom: var(--space-4);
}

.route-actions {
  display: flex;
  justify-content: flex-end;
}

.route-submit {
  min-width: 108px;
}

.spinner {
  display: inline-block;
  width: 14px;
  height: 14px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: route-spin 0.7s linear infinite;
}

@keyframes route-spin {
  to {
    transform: rotate(360deg);
  }
}

.route-results {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  padding: 0 12px 12px;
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
  font-weight: var(--weight-semibold);
  overflow-wrap: anywhere;
}

.error-suggestions {
  margin: 4px 0 0;
  padding-left: 16px;
}

.result-card {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.result-success {
  border-color: var(--color-route-border);
  background: var(--color-route-bg);
}

.result-failure {
  border-color: var(--color-warning-border);
  background: var(--color-warning-bg);
}

.result-head {
  padding: 10px 12px;
  border-bottom: 1px solid var(--color-border-subtle);
}

.result-title {
  display: block;
  color: var(--color-route);
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
}

.result-failure .result-title {
  color: var(--color-warning-text);
}

.result-line {
  margin: 4px 0 0;
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  overflow-wrap: anywhere;
}

.result-meta {
  margin: 2px 0 0;
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
  overflow-wrap: anywhere;
}

.leg-list,
.obstacle-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.leg-list li + li {
  border-top: 1px solid var(--color-border-subtle);
}

.leg-item {
  display: flex;
  align-items: flex-start;
  gap: var(--space-4);
  width: 100%;
  padding: 8px 10px;
  border: 0;
  background: transparent;
  text-align: left;
  transition: var(--transition-colors);
}

.leg-item:hover {
  background: rgba(255, 255, 255, 0.65);
}

.leg-item.is-active {
  background: var(--color-primary-soft);
  box-shadow: inset 3px 0 0 var(--color-primary);
}

.leg-index {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--color-route);
  color: #ffffff;
  font-size: var(--text-2xs);
  font-weight: var(--weight-semibold);
}

.leg-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.leg-title {
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  overflow-wrap: anywhere;
}

.leg-detail {
  color: var(--color-text-secondary);
  font-size: var(--text-2xs);
  overflow-wrap: anywhere;
}

.obstacles {
  padding: 10px 12px;
}

.obstacles-title {
  margin: 0 0 6px;
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  color: var(--color-warning-text);
}

.obstacle-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.obstacle-item {
  padding: 8px 10px;
  border: 1px solid var(--color-warning-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg-panel);
  font-size: var(--text-xs);
}

.obstacle-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}

.obstacle-meta,
.obstacle-condition,
.obstacle-message {
  margin: 4px 0 0;
  overflow-wrap: anywhere;
}

.obstacle-meta {
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
}

.obstacle-condition {
  color: var(--color-text-secondary);
  font-size: var(--text-2xs);
}

.obstacle-message {
  color: var(--color-text);
}

.result-hint {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--text-xs);
}

@media (max-width: 1199px) {
  .route-panel {
    width: 360px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation: none;
  }
}
</style>
