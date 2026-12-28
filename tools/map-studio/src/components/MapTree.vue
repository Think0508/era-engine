<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CompiledNodeDto, ModWorkspaceDto } from '../../shared/contracts'
import type { Selection } from '../types'

interface TreeFilters {
  kind: 'all' | 'place' | 'region'
  lockedOnly?: boolean
  taggedOnly?: boolean
}

const props = withDefaults(
  defineProps<{
    workspace: ModWorkspaceDto
    selection: Selection | null
    search?: string
    filters?: TreeFilters
  }>(),
  {
    search: '',
    filters: () => ({ kind: 'all' }),
  },
)

const emit = defineEmits<{
  select: [selection: Selection]
  'enter-scope': [id: string]
}>()

interface NodeMeta {
  node: CompiledNodeDto
  tags: string[]
  sourceFile: string | null
  locked: boolean
  lockedReason: string | null
  isEntry: boolean
}

interface TreeRow extends NodeMeta {
  depth: number
  hasChildren: boolean
  childCount: number
}

const collapsedIds = ref<string[]>([])

function isExpanded(id: string): boolean {
  return !collapsedIds.value.includes(id)
}

function toggleExpanded(id: string): void {
  if (collapsedIds.value.includes(id)) {
    collapsedIds.value = collapsedIds.value.filter((item) => item !== id)
  } else {
    collapsedIds.value = [...collapsedIds.value, id]
  }
}

const sourceFileById = computed(() => {
  const map = new Map<string, string>()
  for (const place of props.workspace.places) map.set(place.id, place.sourceFile)
  for (const region of props.workspace.regions) map.set(region.id, region.sourceFile)
  return map
})

const mapFileByPath = computed(() => {
  const map = new Map<string, { locked: boolean; lockedReason: string | null }>()
  for (const file of props.workspace.mapFiles) {
    const info = { locked: file.locked, lockedReason: file.lockedReason }
    map.set(file.file, info)
    map.set(file.logicalPath, info)
  }
  return map
})

const entryIds = computed(() => {
  const ids = new Set<string>()
  for (const node of props.workspace.compiled.nodes) {
    if (node.kind === 'region' && typeof node.defaultEntry === 'string' && node.defaultEntry !== '') {
      ids.add(node.defaultEntry)
    }
  }
  return ids
})

function toMeta(node: CompiledNodeDto): NodeMeta {
  const sourceFile = sourceFileById.value.get(node.id) ?? null
  const file = sourceFile !== null ? mapFileByPath.value.get(sourceFile) : undefined
  return {
    node,
    tags: [...(node.tags ?? [])],
    sourceFile,
    locked: file?.locked === true,
    lockedReason: file?.lockedReason ?? null,
    isEntry: entryIds.value.has(node.id),
  }
}

function matchesFilters(meta: NodeMeta): boolean {
  const query = (props.search ?? '').trim().toLowerCase()
  if (
    query !== '' &&
    !meta.node.name.toLowerCase().includes(query) &&
    !meta.node.id.toLowerCase().includes(query)
  ) {
    return false
  }
  const filters = props.filters
  if (filters) {
    if (filters.kind !== 'all' && meta.node.kind !== filters.kind) return false
    if (filters.lockedOnly === true && !meta.locked) return false
    if (filters.taggedOnly === true && meta.tags.length === 0) return false
  }
  return true
}

const filteredMetas = computed<NodeMeta[]>(() =>
  props.workspace.compiled.nodes.map(toMeta).filter(matchesFilters),
)

const totalCount = computed(() => props.workspace.compiled.nodes.length)

function compareNodes(a: CompiledNodeDto, b: CompiledNodeDto): number {
  if (a.kind !== b.kind) return a.kind === 'region' ? -1 : 1
  if (a.id < b.id) return -1
  if (a.id > b.id) return 1
  return 0
}

const rows = computed<TreeRow[]>(() => {
  const metas = filteredMetas.value
  const byId = new Map<string, NodeMeta>()
  for (const meta of metas) byId.set(meta.node.id, meta)
  const children = new Map<string, NodeMeta[]>()
  const roots: NodeMeta[] = []
  for (const meta of metas) {
    const parent = meta.node.parent
    if (parent !== null && parent !== meta.node.id && byId.has(parent)) {
      const list = children.get(parent)
      if (list) list.push(meta)
      else children.set(parent, [meta])
    } else {
      roots.push(meta)
    }
  }
  for (const list of children.values()) list.sort((a, b) => compareNodes(a.node, b.node))
  roots.sort((a, b) => compareNodes(a.node, b.node))

  const countDescendants = (id: string, seen: Set<string>): number => {
    const kids = children.get(id) ?? []
    let total = 0
    for (const kid of kids) {
      if (seen.has(kid.node.id)) continue
      seen.add(kid.node.id)
      total += 1 + countDescendants(kid.node.id, seen)
    }
    return total
  }

  const result: TreeRow[] = []
  const visited = new Set<string>()
  const covered = new Set<string>()
  const markCovered = (meta: NodeMeta): void => {
    if (covered.has(meta.node.id)) return
    covered.add(meta.node.id)
    for (const kid of children.get(meta.node.id) ?? []) markCovered(kid)
  }
  const visit = (meta: NodeMeta, depth: number): void => {
    if (visited.has(meta.node.id)) return
    visited.add(meta.node.id)
    markCovered(meta)
    const kids = children.get(meta.node.id) ?? []
    result.push({
      ...meta,
      depth,
      hasChildren: kids.length > 0,
      childCount: countDescendants(meta.node.id, new Set([meta.node.id])),
    })
    if (kids.length > 0 && isExpanded(meta.node.id)) {
      for (const kid of kids) visit(kid, Math.min(depth + 1, 5))
    }
  }
  for (const root of roots) visit(root, 0)
  for (const meta of metas) {
    if (!covered.has(meta.node.id)) visit(meta, 0)
  }
  return result
})

function isSelected(row: TreeRow): boolean {
  return (
    props.selection !== null &&
    props.selection.kind === row.node.kind &&
    props.selection.id === row.node.id
  )
}

function onRowClick(row: TreeRow): void {
  emit('select', { kind: row.node.kind, id: row.node.id })
}

function onRowDoubleClick(row: TreeRow): void {
  emit('enter-scope', row.node.id)
}

function onRowKeydown(event: KeyboardEvent, row: TreeRow): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    onRowClick(row)
  }
}
</script>

<template>
  <div class="map-tree">
    <div class="tree-root-row" data-tree-root="true">
      <span class="tree-root-icon" aria-hidden="true">◎</span>
      <span class="tree-root-label">世界总览</span>
      <span class="tree-count root-count">共 {{ totalCount }} 项</span>
    </div>
    <p v-if="rows.length === 0" class="tree-empty">没有匹配的地点或区域</p>
    <div
      v-for="row in rows"
      :key="row.node.id"
      class="tree-row"
      :class="{
        'is-selected': isSelected(row),
        'is-region': row.node.kind === 'region',
        'is-place': row.node.kind === 'place',
        'is-collapsed': row.hasChildren && !isExpanded(row.node.id),
      }"
      :style="{ paddingLeft: `${8 + row.depth * 16}px` }"
      role="treeitem"
      :aria-selected="isSelected(row) ? 'true' : 'false'"
      :aria-expanded="row.hasChildren ? (isExpanded(row.node.id) ? 'true' : 'false') : undefined"
      :data-node-id="row.node.id"
      :data-kind="row.node.kind"
      tabindex="0"
      @click="onRowClick(row)"
      @dblclick="onRowDoubleClick(row)"
      @keydown="onRowKeydown($event, row)"
    >
      <button
        v-if="row.hasChildren"
        type="button"
        class="tree-toggle"
        :aria-label="isExpanded(row.node.id) ? `收起 ${row.node.name}` : `展开 ${row.node.name}`"
        :title="isExpanded(row.node.id) ? '收起' : '展开'"
        @click.stop="toggleExpanded(row.node.id)"
      >
        {{ isExpanded(row.node.id) ? '▾' : '▸' }}
      </button>
      <span v-else class="tree-toggle-placeholder" aria-hidden="true"></span>
      <span class="tree-node-main">
        <span class="tree-name">{{ row.node.name }}</span>
        <span class="tree-meta">
          <span v-if="row.node.type" class="tree-type">{{ row.node.type }}</span>
          <span v-for="tag in row.tags" :key="tag" class="tree-tag">#{{ tag }}</span>
        </span>
      </span>
      <span class="tree-badges">
        <span v-if="row.isEntry" class="badge badge-entry" title="默认入口">入口</span>
        <span
          v-if="row.locked"
          class="badge badge-locked"
          :title="row.lockedReason ?? '文件已锁定'"
        >
          已锁定
        </span>
        <span
          v-if="row.node.accessCondition"
          class="badge badge-restricted"
          :title="row.node.accessCondition"
        >
          受限
        </span>
        <span v-if="row.hasChildren" class="tree-count">{{ row.childCount }}</span>
      </span>
    </div>
  </div>
</template>

<style scoped>
.map-tree {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px 8px 12px;
}

.tree-root-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
  font-weight: 600;
}

.tree-root-icon {
  width: 16px;
  text-align: center;
  color: var(--color-text-muted);
}

.tree-root-label {
  flex: 1;
  min-width: 0;
}

.tree-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: var(--tree-row-h);
  padding-right: 8px;
  border-radius: var(--radius-sm);
  color: var(--color-text);
  cursor: pointer;
  transition: var(--transition-colors);
  outline: none;
}

.tree-row:hover {
  background: var(--color-bg-hover);
}

.tree-row:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-primary);
}

.tree-row.is-selected {
  background: var(--color-primary-soft);
  box-shadow: inset 2px 0 0 var(--color-primary);
}

.tree-row.is-selected .tree-name {
  color: var(--color-primary-active);
}

.tree-toggle,
.tree-toggle-placeholder {
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
}

.tree-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-muted);
  font-size: var(--text-xs);
}

.tree-toggle:hover {
  background: var(--color-bg-active);
  color: var(--color-text);
}

.tree-node-main {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 1px;
  padding: 3px 0;
}

.tree-name {
  overflow: hidden;
  color: inherit;
  font-size: var(--text-sm);
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
  line-height: 1.25;
  white-space: nowrap;
}

.tree-tag {
  overflow: hidden;
  text-overflow: ellipsis;
}

.tree-badges {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
}

.tree-count {
  color: var(--color-text-muted);
  font-size: var(--text-2xs);
  font-variant-numeric: tabular-nums;
}

.root-count {
  margin-left: auto;
}

.tree-empty {
  margin: 24px 8px;
  color: var(--color-text-muted);
  font-size: var(--text-xs);
  line-height: var(--leading-relaxed);
  text-align: center;
}
</style>
