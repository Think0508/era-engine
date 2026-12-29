import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import { ApiClientError, createStudioApi } from './api'
import type { StudioApiClient } from './api'
import type {
  AiPackRequest,
  AiPackResponse,
  AiParseRequest,
  AiParseResponse,
  ApiErrorResponse,
  ApplyResponse,
  CompiledEdgeDto,
  CompiledNodeDto,
  JsonValue,
  ModSummaryDto,
  ModWorkspaceDto,
  Operation,
  PreviewRequest,
  PreviewResponse,
  RouteRequestDto,
  RouteResponseDto,
} from './types'
import type { Selection } from './types'
import { buildGraphView } from './utils/graph-view'
import type { GraphView, RouteHighlight } from './utils/graph-view'
import { routeHighlight as makeRouteHighlight } from './utils/graph-view'
import { computeDeterministicLayout } from './utils/graph-layout'
import type { LayoutBox } from './utils/graph-layout'
import type { LayoutPatch } from '../shared/contracts'
import { computeSubgraphLayout } from './utils/topo-layout'
import type { SubgraphLayoutMode } from './utils/topo-layout'
import {
  buildLayoutUpdateOperation,
  layoutTargetFileForScope,
  layoutsForScope,
} from './utils/layout-file'
import { computeScopeLayoutLinks, mergeLayoutPatches, normalizeLayoutLinksJson } from './utils/layout-links'
import type { ScopeLayoutLinkItem } from './utils/layout-links'

export const MAX_OPERATION_STEPS = 50

function emptyGraphView(): GraphView {
  return {
    scope: { kind: 'world' },
    breadcrumb: [],
    nodes: [],
    edges: [],
    scopeAnchorId: null,
  }
}

function cloneOperations(operations: readonly Operation[]): Operation[] {
  return JSON.parse(JSON.stringify(operations)) as Operation[]
}

function operationsEqual(left: Operation, right: Operation): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function matchOperationIndices(
  submitted: readonly Operation[],
  current: readonly Operation[],
): number[] {
  const indices: number[] = []
  let cursor = 0
  for (const operation of submitted) {
    let found = -1
    for (let index = cursor; index < current.length; index += 1) {
      if (operationsEqual(current[index]!, operation)) {
        found = index
        break
      }
    }
    if (found === -1) return []
    indices.push(found)
    cursor = found + 1
  }
  return indices
}

function toApiError(error: unknown): ApiErrorResponse {
  if (error instanceof ApiClientError) {
    return {
      ok: false,
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
      ...(error.suggestions && error.suggestions.length > 0 ? { suggestions: error.suggestions } : {}),
    }
  }
  return {
    ok: false,
    code: 'internal_error',
    message: error instanceof Error && error.message ? error.message : '请求失败',
  }
}

function extractConflictFiles(details: JsonValue | undefined): string[] {
  if (details === null || details === undefined || typeof details !== 'object' || Array.isArray(details)) {
    return []
  }
  const value = details.conflictFiles
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string')
}

function selectionExists(selection: Selection, workspace: ModWorkspaceDto): boolean {
  if (selection.kind === 'edge') {
    return workspace.compiled.edges.some((edge) => edge.id === selection.id)
  }
  return workspace.compiled.nodes.some(
    (node) => node.id === selection.id && node.kind === selection.kind,
  )
}

export const useStudioStore = defineStore('map-studio', () => {
  const api = shallowRef<StudioApiClient>(createStudioApi())

  const activeMod = ref<string | null>(null)
  const mods = ref<ModSummaryDto[]>([])
  const workspace = ref<ModWorkspaceDto | null>(null)
  const loading = ref(false)
  const error = shallowRef<ApiErrorResponse | null>(null)
  const selection = ref<Selection | null>(null)
  const scopeId = ref<string | null>(null)
  const operations = ref<Operation[]>([])
  const redoOperations = ref<Operation[]>([])
  const preview = ref<PreviewResponse | null>(null)
  const previewOperations = ref<Operation[]>([])
  const lastSavedAt = ref<number | null>(null)
  const routeResult = ref<RouteResponseDto | null>(null)
  const routeLoading = ref(false)
  const routeError = shallowRef<ApiErrorResponse | null>(null)
  const activeRouteEdgeId = ref<string | null>(null)
  const aiPack = ref<AiPackResponse | null>(null)
  const aiParse = ref<AiParseResponse | null>(null)
  const aiLoading = ref(false)
  const aiError = shallowRef<ApiErrorResponse | null>(null)
  const applying = ref(false)
  const conflictFiles = ref<string[]>([])
  const pendingImpactOperation = ref<Operation | null>(null)
  const previewOverrideOperations = ref<Operation[] | null>(null)
  const previewedOperationIndices = ref<number[]>([])
  const operationRevision = ref(0)
  const previewRequestId = ref(0)
  const loadRequestId = ref(0)
  const previewPendingCount = ref(0)
  const previewPending = computed(() => previewPendingCount.value > 0)
  const backgroundUrl = shallowRef<string | null>(null)
  const backgroundBlobs = new Map<string, Blob>()
  let backgroundSeq = 0
  let backgroundActiveKey: string | null = null
  let backgroundActiveUrl: string | null = null

  const subgraphLayoutMode = ref<SubgraphLayoutMode>('network')

  const baseLayout = computed<Record<string, LayoutBox>>(() => {
    const ws = workspace.value
    if (!ws) return {}
    const view = graphView.value
    const layoutIdByCanvasId = new Map<string, string>()
    for (const node of view.nodes) layoutIdByCanvasId.set(node.id, node.layoutPlaceId)
    const layoutEdges: { from: string; to: string }[] = []
    for (const edge of view.edges) {
      const from = layoutIdByCanvasId.get(edge.from)
      const to = layoutIdByCanvasId.get(edge.to)
      if (!from || !to || from === to) continue
      layoutEdges.push({ from, to })
    }
    let computedBoxes: Record<string, LayoutBox>
    const scope = view.scope
    if (scope.kind === 'world') {
      computedBoxes = computeDeterministicLayout({
        nodes: view.nodes.map((node) => ({
          id: node.layoutPlaceId,
          kind: node.kind,
          parent: node.parent,
        })),
        edges: layoutEdges,
        existing: layoutsForScope(ws, scopeId.value),
      })
    } else {
      const scopeNode = scope.id
        ? (ws.compiled.nodes.find((n) => n.id === scope.id) ?? null)
        : null
      const preferredCenterId = scopeNode
        ? scopeNode.kind === 'place'
          ? scopeNode.id
          : (scopeNode.defaultEntry ?? null)
        : null
      const anchors: Record<string, LayoutBox> = {}
      const visiblePlaceIds = new Set(view.nodes.map((n) => n.layoutPlaceId))
      for (const layout of layoutsForScope(ws, scopeId.value)) {
        for (const node of layout.nodes) {
          if (visiblePlaceIds.has(node.place) && !anchors[node.place]) {
            anchors[node.place] = { x: node.x, y: node.y, w: node.w, h: node.h }
          }
        }
      }
      computedBoxes = computeSubgraphLayout({
        nodes: view.nodes.map((n) => ({
          id: n.layoutPlaceId,
          kind: n.kind,
          parent: n.parent,
          isExternal: n.isExternal,
          isEntry: n.isEntry,
        })),
        edges: layoutEdges,
        anchors,
        mode: subgraphLayoutMode.value,
        preferredCenterId,
      })
    }
    const positions: Record<string, LayoutBox> = {}
    for (const node of view.nodes) {
      const box = computedBoxes[node.layoutPlaceId]
      if (box) positions[node.id] = { ...box }
    }
    return positions
  })

  function layoutBaseBoxByPlace(
    view: GraphView,
    base: Record<string, LayoutBox>,
  ): Map<string, LayoutBox> {
    const byPlace = new Map<string, LayoutBox>()
    for (const node of view.nodes) {
      const box = base[node.id]
      if (box) byPlace.set(node.layoutPlaceId, box)
    }
    return byPlace
  }

  const layoutOverrides = computed<Record<string, LayoutBox>>(() => {
    const view = graphView.value
    const custom: Record<string, LayoutBox> = {}
    const base = baseLayout.value
    const baseByPlace = layoutBaseBoxByPlace(view, base)
    const targetFile = workspace.value
      ? layoutTargetFileForScope(workspace.value, scopeId.value)
      : null
    for (const operation of operations.value) {
      if (operation.op !== 'update_layout') continue
      if (targetFile === null || operation.targetFile !== targetFile) continue
      const layout = operation.layout
      if (layout.removeNodePlaces) {
        for (const place of layout.removeNodePlaces) {
          delete custom[place]
        }
      }
      if (layout.nodes) {
        for (const node of layout.nodes) {
          const baseBox = baseByPlace.get(node.place)
          const current =
            custom[node.place] ??
            (baseBox ? { ...baseBox } : { x: 0.08, y: 0.08, w: 0.18, h: 0.08 })
          const next = { ...current }
          if (typeof node.x === 'number') next.x = node.x
          if (typeof node.y === 'number') next.y = node.y
          if (typeof node.w === 'number') next.w = node.w
          if (typeof node.h === 'number') next.h = node.h
          custom[node.place] = next
        }
      }
    }
    const overrides: Record<string, LayoutBox> = {}
    for (const node of view.nodes) {
      const box = custom[node.layoutPlaceId]
      if (box) overrides[node.id] = { ...box }
    }
    return overrides
  })

  const canUndo = computed(() => operations.value.length > 0)
  const canRedo = computed(() => redoOperations.value.length > 0)
  const operationCount = computed(() => operations.value.length)

  const selectedNode = computed<CompiledNodeDto | null>(() => {
    if (!selection.value || !workspace.value) return null
    if (selection.value.kind === 'edge') return null
    const selected = selection.value
    return (
      workspace.value.compiled.nodes.find(
        (node) => node.id === selected.id && node.kind === selected.kind,
      ) ?? null
    )
  })

  const selectedEdge = computed<CompiledEdgeDto | null>(() => {
    if (!selection.value || selection.value.kind !== 'edge' || !workspace.value) return null
    const id = selection.value.id
    return workspace.value.compiled.edges.find((edge) => edge.id === id) ?? null
  })

  const graphView = computed<GraphView>(() => {
    if (!workspace.value) return emptyGraphView()
    return buildGraphView(workspace.value, scopeId.value)
  })

  const layoutPositions = computed<Record<string, LayoutBox>>(() => {
    const ws = workspace.value
    if (!ws) return {}
    const view = graphView.value
    const nodeIds = new Set(view.nodes.map((node) => node.id))
    const overlay: Record<string, LayoutBox> = {}
    for (const [place, box] of Object.entries(layoutOverrides.value)) {
      if (nodeIds.has(place)) overlay[place] = { ...box }
    }
    return { ...baseLayout.value, ...overlay }
  })

  const canEditLayout = computed(() => {
    const ws = workspace.value
    if (!ws || !ws.metaIdValid) return false
    const targetFile = layoutTargetFileForScope(ws, scopeId.value)
    const repoFile = `mods/${ws.modName}/${targetFile}`
    const mapFile = ws.mapFiles.find(
      (file) => file.logicalPath === targetFile || file.file === repoFile,
    )
    return mapFile ? !mapFile.locked : true
  })

  const validationDiagnostics = computed(() => workspace.value?.diagnostics ?? [])

  const routeHighlight = computed<RouteHighlight>(() =>
    makeRouteHighlight(routeResult.value?.result ?? null, activeRouteEdgeId.value),
  )

  function configureApi(client: StudioApiClient): void {
    api.value = client
  }

  function revokeBackgroundUrl(url: string | null): void {
    if (!url) return
    try {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url)
      }
    } catch {
      // Blob URL cleanup is best-effort only.
    }
  }

  function createBackgroundObjectUrl(blob: Blob): string | null {
    try {
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        return URL.createObjectURL(blob)
      }
    } catch {
      return null
    }
    return null
  }

  function clearBackgroundDisplay(): void {
    const active = backgroundActiveUrl ?? backgroundUrl.value
    backgroundActiveKey = null
    backgroundActiveUrl = null
    backgroundUrl.value = null
    revokeBackgroundUrl(active)
  }

  function syncBackground(): void {
    const seq = ++backgroundSeq
    const ws = workspace.value
    if (scopeId.value !== null || ws === null) {
      clearBackgroundDisplay()
      return
    }
    const layout = layoutsForScope(ws, null).find(
      (item) => typeof item.background === 'string' && item.background.trim() !== '',
    )
    const client = api.value as unknown as { getLayoutBackground?: unknown }
    const loader =
      typeof client?.getLayoutBackground === 'function'
        ? (client.getLayoutBackground as (modName: string, layoutId: string) => Promise<Blob | null>)
        : null
    if (!layout || !loader) {
      clearBackgroundDisplay()
      return
    }
    const cacheKey = `${ws.modName}:${layout.id}:${ws.version}`
    for (const key of [...backgroundBlobs.keys()]) {
      if (!key.startsWith(`${ws.modName}:`) || !key.endsWith(`:${ws.version}`)) {
        backgroundBlobs.delete(key)
      }
    }
    if (
      backgroundActiveKey === cacheKey &&
      backgroundActiveUrl !== null &&
      backgroundUrl.value !== null
    ) {
      return
    }
    const cachedBlob = backgroundBlobs.get(cacheKey)
    if (cachedBlob) {
      const nextUrl = createBackgroundObjectUrl(cachedBlob)
      const previousUrl = backgroundActiveUrl
      backgroundActiveKey = nextUrl !== null ? cacheKey : null
      backgroundActiveUrl = nextUrl
      backgroundUrl.value = nextUrl
      if (previousUrl && previousUrl !== nextUrl) revokeBackgroundUrl(previousUrl)
      return
    }
    clearBackgroundDisplay()
    let request: Promise<Blob | null>
    try {
      request = Promise.resolve(loader.call(client, ws.modName, layout.id))
    } catch {
      return
    }
    request
      .then((blob) => {
        if (blob === null || blob === undefined) {
          if (seq === backgroundSeq) clearBackgroundDisplay()
          return
        }
        const nextUrl = createBackgroundObjectUrl(blob)
        if (seq !== backgroundSeq) {
          revokeBackgroundUrl(nextUrl)
          return
        }
        backgroundBlobs.set(cacheKey, blob)
        while (backgroundBlobs.size > 8) {
          const oldest = backgroundBlobs.keys().next().value
          if (oldest === undefined) break
          backgroundBlobs.delete(oldest)
        }
        const previousUrl = backgroundActiveUrl
        backgroundActiveKey = cacheKey
        backgroundActiveUrl = nextUrl
        backgroundUrl.value = nextUrl
        if (previousUrl && previousUrl !== nextUrl) revokeBackgroundUrl(previousUrl)
      })
      .catch(() => {
        if (seq !== backgroundSeq) return
        clearBackgroundDisplay()
      })
  }

  watch(
    [scopeId, workspace, api],
    () => {
      syncBackground()
    },
    { immediate: true, flush: 'sync' },
  )

  onScopeDispose(() => {
    backgroundSeq += 1
    clearBackgroundDisplay()
    backgroundBlobs.clear()
  })

  function pruneStaleState(ws: ModWorkspaceDto): void {
    if (selection.value && !selectionExists(selection.value, ws)) {
      selection.value = null
    }
    if (scopeId.value !== null && !ws.compiled.nodes.some((node) => node.id === scopeId.value)) {
      scopeId.value = null
    }
  }

  function resetRouteState(): void {
    routeResult.value = null
    routeError.value = null
    activeRouteEdgeId.value = null
  }

  async function loadWorkspace(
    modName: string,
    options?: { preserveOperations?: boolean; preserveConflict?: boolean },
  ): Promise<void> {
    const loadId = loadRequestId.value + 1
    loadRequestId.value = loadId
    loading.value = true
    if (options?.preserveConflict !== true) error.value = null
    operationRevision.value += 1
    try {
      const response = await api.value.getWorkspace(modName)
      if (loadId !== loadRequestId.value) return
      workspace.value = response.workspace
      activeMod.value = modName
      pendingImpactOperation.value = null
      clearStalePreview()
      if (options?.preserveOperations !== true) {
        operations.value = []
        redoOperations.value = []
      }
      operationRevision.value += 1
      if (options?.preserveConflict === true) {
        error.value = null
        conflictFiles.value = []
      }
      pruneStaleState(response.workspace)
      resetRouteState()
      lastSavedAt.value = null
    } catch (err) {
      if (loadId !== loadRequestId.value) return
      error.value = toApiError(err)
    } finally {
      if (loadId === loadRequestId.value) loading.value = false
    }
  }

  async function bootstrapAndLoad(): Promise<void> {
    loading.value = true
    error.value = null
    try {
      const response = await api.value.bootstrap()
      mods.value = response.mods
      const discovered = response.mods
      const preferred =
        response.activeMod !== null && discovered.some((mod) => mod.modName === response.activeMod)
          ? response.activeMod
          : discovered[0]?.modName ?? null
      activeMod.value = preferred
      if (preferred !== null) {
        loading.value = false
        await loadWorkspace(preferred, { preserveOperations: false })
      } else {
        workspace.value = null
        loading.value = false
      }
    } catch (err) {
      error.value = toApiError(err)
      loading.value = false
    }
  }

  async function selectMod(modName: string): Promise<void> {
    activeMod.value = modName
    operations.value = []
    redoOperations.value = []
    clearStalePreview()
    pendingImpactOperation.value = null
    selection.value = null
    scopeId.value = null
    conflictFiles.value = []
    resetRouteState()
    operationRevision.value += 1
    await loadWorkspace(modName, { preserveOperations: false })
  }

  async function reloadWorkspace(options?: { preserveOperations?: boolean }): Promise<void> {
    const modName = activeMod.value ?? workspace.value?.modName ?? null
    if (modName === null) return
    await loadWorkspace(modName, options)
  }

  function select(next: Selection | null): void {
    selection.value = next
  }

  function setScope(nextScopeId: string | null): void {
    scopeId.value = nextScopeId
  }

  function setSubgraphLayoutMode(mode: SubgraphLayoutMode): void {
    subgraphLayoutMode.value = mode
  }

  function autoArrangeCurrentScope(): boolean {
    const ws = workspace.value
    const sid = scopeId.value
    if (!ws || sid === null || !canEditLayout.value) return false
    const view = graphView.value
    if (view.scope.kind !== 'node' || view.nodes.length === 0) return false
    const layoutEdges: { from: string; to: string }[] = []
    for (const edge of view.edges) {
      if (edge.from === edge.to) continue
      layoutEdges.push({ from: edge.from, to: edge.to })
    }
    const scopeNode = ws.compiled.nodes.find((n) => n.id === sid) ?? null
    const preferredCenterId = scopeNode
      ? scopeNode.kind === 'place'
        ? scopeNode.id
        : (scopeNode.defaultEntry ?? null)
      : null
    const boxes = computeSubgraphLayout({
      nodes: view.nodes.map((n) => ({
        id: n.layoutPlaceId,
        kind: n.kind,
        parent: n.parent,
        isExternal: n.isExternal,
        isEntry: n.isEntry,
      })),
      edges: layoutEdges,
      anchors: {},
      mode: subgraphLayoutMode.value,
      preferredCenterId,
    })
    const patchNodes: { place: string; x: number; y: number; w: number; h: number }[] = []
    for (const n of view.nodes) {
      const box = boxes[n.layoutPlaceId]
      if (box) {
        patchNodes.push({ place: n.layoutPlaceId, x: box.x, y: box.y, w: box.w, h: box.h })
      }
    }
    patchNodes.sort((a, b) => (a.place < b.place ? -1 : a.place > b.place ? 1 : 0))
    const operation = buildLayoutUpdateOperation(
      ws,
      sid,
      { nodes: patchNodes },
      operations.value,
    )
    addOperation(operation)
    return true
  }

  function clearStalePreview(): void {
    preview.value = null
    previewOperations.value = []
    previewOverrideOperations.value = null
    previewedOperationIndices.value = []
  }

  function addOperation(operation: Operation): void {
    if (operations.value.length >= MAX_OPERATION_STEPS) {
      operations.value.shift()
    }
    operations.value.push(operation)
    redoOperations.value = []
    pendingImpactOperation.value = null
    operationRevision.value += 1
    clearStalePreview()
  }

  function addOperations(nextOperations: Operation[]): void {
    for (const operation of nextOperations) {
      if (operations.value.length >= MAX_OPERATION_STEPS) {
        operations.value.shift()
      }
      operations.value.push(operation)
    }
    redoOperations.value = []
    pendingImpactOperation.value = null
    operationRevision.value += 1
    clearStalePreview()
  }

  function undo(): void {
    const operation = operations.value.pop()
    if (!operation) return
    redoOperations.value.push(operation)
    pendingImpactOperation.value = null
    operationRevision.value += 1
    clearStalePreview()
  }

  function redo(): void {
    const operation = redoOperations.value.pop()
    if (!operation) return
    if (operations.value.length >= MAX_OPERATION_STEPS) {
      operations.value.shift()
    }
    operations.value.push(operation)
    pendingImpactOperation.value = null
    operationRevision.value += 1
    clearStalePreview()
  }

  function clearOperations(): void {
    operations.value = []
    redoOperations.value = []
    pendingImpactOperation.value = null
    operationRevision.value += 1
    clearStalePreview()
  }

  async function requestPreview(
    operationsToPreview: readonly Operation[],
    confirmImpact: boolean,
    label?: string,
    operationIndices?: readonly number[],
  ): Promise<PreviewResponse | null> {
    const mod = activeMod.value
    if (!mod) return null
    const startRevision = operationRevision.value
    const requestId = previewRequestId.value + 1
    previewRequestId.value = requestId
    const submittedIndices =
      operationIndices !== undefined
        ? [...operationIndices]
        : matchOperationIndices(operationsToPreview, operations.value)
    conflictFiles.value = []
    error.value = null
    clearStalePreview()
    const request: PreviewRequest = {
      operations: cloneOperations(operationsToPreview),
      ...(label !== undefined ? { label } : {}),
      ...(confirmImpact ? { confirmImpact: true } : {}),
    }
    previewPendingCount.value += 1
    try {
      const response = await api.value.preview(mod, request)
      if (
        operationRevision.value !== startRevision ||
        requestId !== previewRequestId.value
      ) {
        return null
      }
      preview.value = response
      previewOperations.value = cloneOperations(operationsToPreview)
      previewedOperationIndices.value = submittedIndices
      return response
    } catch (err) {
      if (
        operationRevision.value !== startRevision ||
        requestId !== previewRequestId.value
      ) {
        return null
      }
      error.value = toApiError(err)
      return null
    } finally {
      previewPendingCount.value = Math.max(0, previewPendingCount.value - 1)
    }
  }

  function syncScopeLayoutLinks(): void {
    const ws = workspace.value
    if (!ws || !canEditLayout.value) return
    const view = graphView.value
    const sid = scopeId.value
    const targetFile = layoutTargetFileForScope(ws, sid)

    // 1. Effective place parent map after queued data ops so just-added places are included.
    const placeParent = new Map<string, string | null>()
    for (const n of ws.compiled.nodes) {
      if (n.kind === 'place') placeParent.set(n.id, n.parent)
    }
    for (const op of operations.value) {
      if (op.op === 'upsert_place') placeParent.set(op.place.id, op.place.parent ?? null)
      else if (op.op === 'delete_node') {
        placeParent.delete(op.nodeId)
        if (op.childDisposition.kind === 'reparent') {
          for (const [pid, par] of placeParent) {
            if (par === op.nodeId) placeParent.set(pid, op.childDisposition.parentId)
          }
        }
      }
    }
    const reachesScope = (placeId: string): boolean => {
      if (sid === null) return placeParent.get(placeId) === null
      let cur: string | null | undefined = placeId
      const seen = new Set<string>()
      while (cur && !seen.has(cur)) {
        if (cur === sid) return true
        seen.add(cur)
        cur = placeParent.get(cur)
      }
      return false
    }

    // 2. Simulate saved + queued update_layout node/link merge for exact final state.
    const effectiveNodes = new Map<string, LayoutBox>()
    const effectiveLinks = new Map<string, { edge: string; points: { x: number; y: number }[] }>()
    for (const layout of layoutsForScope(ws, sid)) {
      for (const n of layout.nodes) effectiveNodes.set(n.place, { x: n.x, y: n.y, w: n.w, h: n.h })
      for (const link of layout.links) {
        effectiveLinks.set(link.edge, { edge: link.edge, points: link.points.map((p) => ({ x: p.x, y: p.y })) })
      }
    }
    for (const op of operations.value) {
      if (op.op !== 'update_layout' || op.targetFile !== targetFile) continue
      if (op.layout.removeNodePlaces) for (const p of op.layout.removeNodePlaces) effectiveNodes.delete(p)
      if (op.layout.nodes) {
        for (const np of op.layout.nodes) {
          const cur = effectiveNodes.get(np.place)
          effectiveNodes.set(np.place, {
            x: np.x ?? cur?.x ?? 0.1,
            y: np.y ?? cur?.y ?? 0.1,
            w: np.w ?? cur?.w ?? 0.19,
            h: np.h ?? cur?.h ?? 0.1,
          })
        }
      }
      if (op.layout.removeLinkEdges) for (const e of op.layout.removeLinkEdges) effectiveLinks.delete(e)
      if (op.layout.links) {
        for (const link of op.layout.links) {
          effectiveLinks.set(link.edge, {
            edge: link.edge,
            points: (link.points ?? []).map((p) => ({ x: p.x, y: p.y })),
          })
        }
      }
    }

    // 3. Expected node set for this scope: current canvas nodes (minus deleted) + queue-added internal places.
    const nodeDescMap = new Map<string, { id: string; kind: 'place' | 'region'; parent: string | null; isExternal: boolean; isEntry: boolean }>()
    for (const node of view.nodes) {
      if (node.kind === 'place' && !placeParent.has(node.layoutPlaceId)) continue
      nodeDescMap.set(node.layoutPlaceId, {
        id: node.layoutPlaceId,
        kind: node.kind,
        parent: node.parent,
        isExternal: node.isExternal,
        isEntry: node.isEntry,
      })
    }
    for (const pid of [...placeParent.keys()].sort()) {
      if (nodeDescMap.has(pid) || !reachesScope(pid)) continue
      nodeDescMap.set(pid, {
        id: pid,
        kind: 'place',
        parent: placeParent.get(pid) ?? null,
        isExternal: false,
        isEntry: false,
      })
    }
    const allDescs = [...nodeDescMap.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

    // 4. Effective edge items (bidirectional -> :forward canonical, single -> raw id).
    const edgeItems = new Map<string, ScopeLayoutLinkItem & { fromPlace: string; toPlace: string }>()
    const canvasIdToPlace = new Map(view.nodes.map((n) => [n.id, n.layoutPlaceId]))
    for (const edge of view.edges) {
      if (edge.kind !== 'real') continue
      edgeItems.set(edge.baseId, {
        edge: edge.id,
        fromPlace: canvasIdToPlace.get(edge.from) ?? edge.from,
        toPlace: canvasIdToPlace.get(edge.to) ?? edge.to,
      })
    }
    for (const op of operations.value) {
      if (op.op === 'upsert_edge_declaration') {
        const e = op.edge
        edgeItems.delete(e.id)
        edgeItems.set(e.id, {
          edge: e.bidirectional === true ? `${e.id}:forward` : e.id,
          fromPlace: e.from,
          toPlace: e.to,
        })
      } else if (op.op === 'delete_edge_declaration') {
        edgeItems.delete(op.baseId)
      }
    }

    // 5. Position any nodes that still lack a position after queued moves, keeping existing ones fixed as anchors.
    const unplacedDescs = allDescs.filter((d) => !effectiveNodes.has(d.id))
    const nodesToAddPatch: { place: string; x: number; y: number; w: number; h: number }[] = []
    if (unplacedDescs.length > 0) {
      const layoutResult = computeSubgraphLayout({
        nodes: allDescs,
        edges: [...edgeItems.values()].map((i) => ({ from: i.fromPlace, to: i.toPlace })),
        anchors: Object.fromEntries(effectiveNodes),
        mode: subgraphLayoutMode.value,
        preferredCenterId: sid && placeParent.has(sid) ? sid : null,
      })
      for (const d of unplacedDescs) {
        const box = layoutResult[d.id]
        if (box) {
          effectiveNodes.set(d.id, { ...box })
          nodesToAddPatch.push({ place: d.id, x: box.x, y: box.y, w: box.w, h: box.h })
        }
      }
      nodesToAddPatch.sort((a, b) => (a.place < b.place ? -1 : a.place > b.place ? 1 : 0))
    }

    const expectedPlaces = new Set(allDescs.map((d) => d.id))
    const removeNodePlaces = [...effectiveNodes.keys()].filter((p) => !expectedPlaces.has(p)).sort()
    const linksItems: ScopeLayoutLinkItem[] = []
    for (const item of edgeItems.values()) {
      if (effectiveNodes.has(item.fromPlace) && effectiveNodes.has(item.toPlace) && item.fromPlace !== item.toPlace) {
        linksItems.push({ edge: item.edge, fromPlace: item.fromPlace, toPlace: item.toPlace })
      }
    }
    const linksFinal = computeScopeLayoutLinks(linksItems, effectiveNodes)
    const expectedEdges = new Set(linksFinal.map((link) => link.edge))
    const removeLinkEdges = [...effectiveLinks.keys()].filter((e) => !expectedEdges.has(e)).sort()

    const linksChanged = normalizeLayoutLinksJson([...effectiveLinks.values()]) !== normalizeLayoutLinksJson(linksFinal)
    if (nodesToAddPatch.length === 0 && removeNodePlaces.length === 0 && !linksChanged) return

    const patch: LayoutPatch = {}
    if (nodesToAddPatch.length > 0) patch.nodes = nodesToAddPatch
    if (removeNodePlaces.length > 0) patch.removeNodePlaces = removeNodePlaces
    if (linksChanged && linksFinal.length > 0) patch.links = linksFinal
    if (removeLinkEdges.length > 0) patch.removeLinkEdges = removeLinkEdges
    if (Object.keys(patch).length === 0) return
    // Merge into an already queued update_layout for this targetFile when present so we do not
    // stack extra entries or shift the user's undo target; otherwise append one real operation.
    for (let i = operations.value.length - 1; i >= 0; i -= 1) {
      const existing = operations.value[i]!
      if (existing.op !== 'update_layout' || existing.targetFile !== targetFile) continue
      existing.layout = mergeLayoutPatches(existing.layout, patch)
      operationRevision.value += 1
      clearStalePreview()
      return
    }
    addOperation(buildLayoutUpdateOperation(ws, sid, patch, operations.value))
  }

  async function buildPreview(
    confirmImpact = false,
    label?: string,
    operationsOverride?: readonly Operation[],
  ): Promise<PreviewResponse | null> {
    pendingImpactOperation.value = null
    const targetOperations = operationsOverride ?? operations.value
    const indices =
      operationsOverride === undefined
        ? operations.value.map((_, index) => index)
        : matchOperationIndices(operationsOverride, operations.value)
    const response = await requestPreview(targetOperations, confirmImpact, label, indices)
    if (response === null) return null
    if (operationsOverride !== undefined) {
      previewOverrideOperations.value = cloneOperations(targetOperations)
    }
    return response
  }

  async function buildVisualPreview(label?: string): Promise<PreviewResponse | null> {
    pendingImpactOperation.value = null
    const subset: Operation[] = []
    const indices: number[] = []
    operations.value.forEach((operation, index) => {
      if (operation.op === 'update_layout') {
        subset.push(operation)
        indices.push(index)
      }
    })
    if (subset.length === 0) return null
    const response = await requestPreview(subset, false, label, indices)
    if (response === null) return null
    previewOverrideOperations.value = cloneOperations(subset)
    return response
  }

  async function previewImpact(operationsToPreview: Operation[]): Promise<PreviewResponse | null> {
    const indices = matchOperationIndices(operationsToPreview, operations.value)
    const response = await requestPreview(operationsToPreview, false, undefined, indices)
    if (response === null) return null
    previewOverrideOperations.value = cloneOperations(operationsToPreview)
    return response
  }

  async function previewTentative(
    operationsToPreview: Operation[],
    confirmImpact = false,
    label?: string,
  ): Promise<PreviewResponse | null> {
    const indices = matchOperationIndices(operationsToPreview, operations.value)
    const response = await requestPreview(
      operationsToPreview,
      confirmImpact,
      label,
      indices,
    )
    if (response === null) return null
    previewOverrideOperations.value = cloneOperations(operationsToPreview)
    return response
  }

  async function confirmImpactPreview(): Promise<PreviewResponse | null> {
    const override = previewOverrideOperations.value
    const target = override ?? operations.value
    const indices =
      override !== null && previewedOperationIndices.value.length === target.length
        ? [...previewedOperationIndices.value]
        : override !== null
          ? matchOperationIndices(target, operations.value)
          : operations.value.map((_, index) => index)
    const response = await requestPreview(target, true, undefined, indices)
    if (response === null) return null
    if (override !== null) {
      previewOverrideOperations.value = cloneOperations(target)
    }
    return response
  }

  function acceptImpact(cleanup: Operation[], context: 'save' | 'delete' = 'delete'): void {
    if (context === 'delete') {
      const pending = pendingImpactOperation.value
      addOperations([...(pending ? [pending] : []), ...cleanup])
    } else {
      addOperations([...cleanup])
    }
    pendingImpactOperation.value = null
    clearStalePreview()
  }

  async function queueDeleteImpact(operation: Operation): Promise<PreviewResponse | null> {
    const startRevision = operationRevision.value
    pendingImpactOperation.value = operation
    const response = await previewImpact([...operations.value, operation])
    if (
      operationRevision.value !== startRevision ||
      response === null
    ) {
      if (pendingImpactOperation.value === operation) {
        pendingImpactOperation.value = null
      }
      return null
    }
    return response
  }

  function recordLayoutMove(
    place: string,
    box: { x: number; y: number; w: number; h: number },
    targetScopeId: string | null,
  ): void {
    const ws = workspace.value
    if (!ws) return
    const operation = buildLayoutUpdateOperation(
      ws,
      targetScopeId,
      {
        nodes: [{ place, x: box.x, y: box.y, w: box.w, h: box.h }],
      },
      operations.value,
    )
    addOperation(operation)
  }

  function applyInspectorOperations(nextOperations: Operation[]): void {
    if (nextOperations.length === 0) return
    addOperations(nextOperations)
  }

  async function applyPreview(previewId?: string): Promise<ApplyResponse | null> {
    const modName = activeMod.value
    const token =
      previewId ??
      (preview.value?.status === 'ready' ? preview.value.previewId : null)
    if (modName === null || !token) return null
    applying.value = true
    error.value = null
    conflictFiles.value = []
    const submittedIndices = [...previewedOperationIndices.value]
    const submittedOperations = cloneOperations(previewOperations.value)
    operationRevision.value += 1
    try {
      const response = await api.value.apply(modName, { previewId: token })
      const submittedMatchesCurrent =
        submittedIndices.length === submittedOperations.length &&
        submittedIndices.every((index, position) => {
          const currentOperation = operations.value[index]
          const submittedOperation = submittedOperations[position]
          return (
            currentOperation !== undefined &&
            submittedOperation !== undefined &&
            operationsEqual(currentOperation, submittedOperation)
          )
        })
      if (submittedMatchesCurrent && submittedIndices.length > 0) {
        const removeIndices = new Set(submittedIndices)
        operations.value = operations.value.filter((_, index) => !removeIndices.has(index))
        operationRevision.value += 1
      }
      workspace.value = response.workspace
      lastSavedAt.value = response.appliedAt
      redoOperations.value = []
      pendingImpactOperation.value = null
      clearStalePreview()
      conflictFiles.value = []
      pruneStaleState(response.workspace)
      return response
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 409) {
        conflictFiles.value = extractConflictFiles(err.details)
      } else {
        conflictFiles.value = []
      }
      error.value = toApiError(err)
      clearStalePreview()
      return null
    } finally {
      applying.value = false
    }
  }

  async function reloadAfterConflict(): Promise<boolean> {
    const modName = activeMod.value ?? workspace.value?.modName ?? null
    pendingImpactOperation.value = null
    clearStalePreview()
    if (modName === null) {
      error.value = null
      conflictFiles.value = []
      return false
    }
    await loadWorkspace(modName, { preserveOperations: true, preserveConflict: true })
    return error.value === null
  }

  async function loadRoute(request: RouteRequestDto): Promise<void> {
    routeLoading.value = true
    routeError.value = null
    activeRouteEdgeId.value = null
    try {
      routeResult.value = await api.value.route(request)
    } catch (err) {
      routeError.value = toApiError(err)
    } finally {
      routeLoading.value = false
    }
  }

  function locateEdge(edgeId: string): void {
    const edge = workspace.value?.compiled.edges.find((item) => item.id === edgeId)
    if (!edge) return
    scopeId.value = edge.from
    selection.value = { kind: 'edge', id: edgeId }
    activeRouteEdgeId.value = edgeId
  }

  async function loadAiPack(request: AiPackRequest): Promise<void> {
    aiLoading.value = true
    aiError.value = null
    try {
      aiPack.value = await api.value.aiPack(request)
    } catch (err) {
      aiError.value = toApiError(err)
    } finally {
      aiLoading.value = false
    }
  }

  async function loadAiParse(request: AiParseRequest): Promise<void> {
    aiLoading.value = true
    aiError.value = null
    try {
      aiParse.value = await api.value.aiParse(request)
    } catch (err) {
      aiError.value = toApiError(err)
    } finally {
      aiLoading.value = false
    }
  }

  function clearPreview(): void {
    clearStalePreview()
    pendingImpactOperation.value = null
  }

  function clearError(): void {
    error.value = null
  }

  return {
    activeMod,
    mods,
    workspace,
    loading,
    error,
    selection,
    scopeId,
    operations,
    redoOperations,
    preview,
    previewOperations,
    lastSavedAt,
    routeResult,
    routeLoading,
    routeError,
    aiPack,
    aiParse,
    aiLoading,
    aiError,
    applying,
    conflictFiles,
    pendingImpactOperation,
    previewOverrideOperations,
    previewedOperationIndices,
    operationRevision,
    previewRequestId,
    loadRequestId,
    previewPendingCount,
    previewPending,
    layoutOverrides,
    backgroundUrl,
    activeRouteEdgeId,
    canUndo,
    canRedo,
    operationCount,
    selectedNode,
    selectedEdge,
    graphView,
    layoutPositions,
    canEditLayout,
    validationDiagnostics,
    routeHighlight,
    configureApi,
    bootstrapAndLoad,
    selectMod,
    loadWorkspace,
    reloadWorkspace,
    select,
    setScope,
    subgraphLayoutMode,
    setSubgraphLayoutMode,
    autoArrangeCurrentScope,
    addOperation,
    addOperations,
    undo,
    redo,
    clearOperations,
    syncScopeLayoutLinks,
    buildPreview,
    buildVisualPreview,
    previewImpact,
    previewTentative,
    confirmImpactPreview,
    acceptImpact,
    queueDeleteImpact,
    recordLayoutMove,
    applyInspectorOperations,
    applyPreview,
    reloadAfterConflict,
    loadRoute,
    locateEdge,
    loadAiPack,
    loadAiParse,
    clearPreview,
    clearError,
  }
})
