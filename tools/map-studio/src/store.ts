import { computed, ref, shallowRef } from 'vue'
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
import { buildLayoutUpdateOperation, layoutTargetFileForScope } from './utils/layout-file'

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
  const layoutOverrides = ref<Record<string, LayoutBox>>({})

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
    const base = computeDeterministicLayout({
      nodes: view.nodes.map((node) => ({ id: node.id, kind: node.kind, parent: node.parent })),
      edges: ws.compiled.edges
        .filter((edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to))
        .map((edge) => ({ from: edge.from, to: edge.to })),
      existing: ws.layouts,
    })
    const overlay: Record<string, LayoutBox> = {}
    for (const [place, box] of Object.entries(layoutOverrides.value)) {
      if (nodeIds.has(place)) overlay[place] = { ...box }
    }
    return { ...base, ...overlay }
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
    options?: { preserveOperations?: boolean },
  ): Promise<void> {
    loading.value = true
    error.value = null
    try {
      const response = await api.value.getWorkspace(modName)
      workspace.value = response.workspace
      activeMod.value = modName
      layoutOverrides.value = {}
      pendingImpactOperation.value = null
      previewOverrideOperations.value = null
      if (options?.preserveOperations !== true) {
        operations.value = []
        redoOperations.value = []
        preview.value = null
        previewOperations.value = []
      }
      pruneStaleState(response.workspace)
      resetRouteState()
      lastSavedAt.value = null
    } catch (err) {
      error.value = toApiError(err)
    } finally {
      loading.value = false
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
        await loadWorkspace(preferred, { preserveOperations: false })
      } else {
        workspace.value = null
      }
    } catch (err) {
      error.value = toApiError(err)
    } finally {
      loading.value = false
    }
  }

  async function selectMod(modName: string): Promise<void> {
    activeMod.value = modName
    operations.value = []
    redoOperations.value = []
    preview.value = null
    previewOperations.value = []
    previewOverrideOperations.value = null
    pendingImpactOperation.value = null
    layoutOverrides.value = {}
    selection.value = null
    scopeId.value = null
    conflictFiles.value = []
    resetRouteState()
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

  function clearStalePreview(): void {
    preview.value = null
    previewOperations.value = []
    previewOverrideOperations.value = null
  }

  function addOperation(operation: Operation): void {
    if (operations.value.length >= MAX_OPERATION_STEPS) {
      operations.value.shift()
    }
    operations.value.push(operation)
    redoOperations.value = []
    pendingImpactOperation.value = null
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
    clearStalePreview()
  }

  function undo(): void {
    const operation = operations.value.pop()
    if (!operation) return
    redoOperations.value.push(operation)
    pendingImpactOperation.value = null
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
    clearStalePreview()
  }

  function clearOperations(): void {
    operations.value = []
    redoOperations.value = []
    pendingImpactOperation.value = null
    clearStalePreview()
  }

  async function requestPreview(
    operationsToPreview: readonly Operation[],
    confirmImpact: boolean,
    label?: string,
  ): Promise<PreviewResponse | null> {
    const mod = activeMod.value
    if (!mod) return null
    conflictFiles.value = []
    error.value = null
    clearStalePreview()
    const request: PreviewRequest = {
      operations: cloneOperations(operationsToPreview),
      ...(label !== undefined ? { label } : {}),
      ...(confirmImpact ? { confirmImpact: true } : {}),
    }
    try {
      const response = await api.value.preview(mod, request)
      preview.value = response
      previewOperations.value = cloneOperations(operationsToPreview)
      return response
    } catch (err) {
      error.value = toApiError(err)
      return null
    }
  }

  async function buildPreview(
    confirmImpact = false,
    label?: string,
    operationsOverride?: readonly Operation[],
  ): Promise<PreviewResponse | null> {
    pendingImpactOperation.value = null
    const targetOperations = operationsOverride ?? operations.value
    return requestPreview(targetOperations, confirmImpact, label)
  }

  async function previewImpact(operationsToPreview: Operation[]): Promise<PreviewResponse | null> {
    const response = await requestPreview(operationsToPreview, false)
    previewOverrideOperations.value = cloneOperations(operationsToPreview)
    return response
  }

  async function previewTentative(
    operationsToPreview: Operation[],
    confirmImpact = false,
    label?: string,
  ): Promise<PreviewResponse | null> {
    const response = await requestPreview(operationsToPreview, confirmImpact, label)
    previewOverrideOperations.value = cloneOperations(operationsToPreview)
    return response
  }

  async function confirmImpactPreview(): Promise<PreviewResponse | null> {
    const target = previewOverrideOperations.value ?? operations.value
    return previewTentative(target, true)
  }

  function acceptImpact(cleanup: Operation[], context: 'save' | 'delete' = 'delete'): void {
    if (context === 'delete') {
      const pending = pendingImpactOperation.value
      addOperations([...(pending ? [pending] : []), ...cleanup])
    } else {
      addOperations([...cleanup])
    }
    pendingImpactOperation.value = null
    previewOverrideOperations.value = null
    preview.value = null
    previewOperations.value = []
  }

  function queueDeleteImpact(operation: Operation): Promise<PreviewResponse | null> {
    pendingImpactOperation.value = operation
    return previewImpact([...operations.value, operation])
  }

  function recordLayoutMove(
    place: string,
    box: { x: number; y: number; w: number; h: number },
    targetScopeId: string | null,
  ): void {
    const ws = workspace.value
    if (!ws) return
    layoutOverrides.value = { ...layoutOverrides.value, [place]: { ...box } }
    const operation = buildLayoutUpdateOperation(ws, targetScopeId, {
      nodes: [{ place, x: box.x, y: box.y, w: box.w, h: box.h }],
    })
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
    try {
      const response = await api.value.apply(modName, { previewId: token })
      workspace.value = response.workspace
      lastSavedAt.value = response.appliedAt
      operations.value = []
      redoOperations.value = []
      preview.value = null
      previewOperations.value = []
      previewOverrideOperations.value = null
      pendingImpactOperation.value = null
      layoutOverrides.value = {}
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
      preview.value = null
      previewOperations.value = []
      previewOverrideOperations.value = null
      return null
    } finally {
      applying.value = false
    }
  }

  async function reloadAfterConflict(): Promise<void> {
    error.value = null
    conflictFiles.value = []
    preview.value = null
    previewOperations.value = []
    previewOverrideOperations.value = null
    pendingImpactOperation.value = null
    layoutOverrides.value = {}
    await reloadWorkspace({ preserveOperations: true })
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
    preview.value = null
    previewOperations.value = []
    previewOverrideOperations.value = null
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
    layoutOverrides,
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
    addOperation,
    addOperations,
    undo,
    redo,
    clearOperations,
    buildPreview,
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
