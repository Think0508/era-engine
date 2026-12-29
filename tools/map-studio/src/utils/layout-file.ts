import {
  isValidNewMapFilePath,
  toModLogicalPath,
  toRepoPath,
} from '../../shared/contracts'
import type {
  LayoutDto,
  LayoutPatch,
  ModWorkspaceDto,
  Operation,
} from '../../shared/contracts'

export type LayoutUpdateOperation = Extract<Operation, { op: 'update_layout' }>

function fnv1a32(input: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

const MAX_BASE_LENGTH = 32

export function layoutIdForScope(scopeId: string | null): string {
  if (scopeId === null || scopeId.trim() === '') return 'world'
  const hash = fnv1a32(scopeId)
  let base = scopeId.replace(/[^A-Za-z0-9._-]/g, '_')
  base = base.replace(/^[^A-Za-z0-9]+/, '')
  base = base.replace(/[.\s]+$/g, '')
  if (base.length > MAX_BASE_LENGTH) base = base.slice(0, MAX_BASE_LENGTH)
  base = base.replace(/[.\s]+$/g, '')
  if (base === '') base = 'scope'
  return `${base}_${hash}`
}

function layoutLogicalPath(workspace: ModWorkspaceDto, layoutFile: string): string | null {
  const withoutLeading = layoutFile.replace(/^\/+/, '')
  const fromRepo = toModLogicalPath(workspace.modName, withoutLeading)
  if (fromRepo !== null) return fromRepo
  if (withoutLeading.startsWith('maps/')) return withoutLeading
  return null
}

export function layoutTargetFileForScope(
  workspace: ModWorkspaceDto,
  scopeId: string | null,
): string {
  const desiredId = layoutIdForScope(scopeId)
  // World layout (world.toml / id "world") stores one rep-place node per top-level card.
  // For non-world scopes, a place appearing inside world.toml must NEVER cause the child scope
  // to read from or write into world.toml (that both anchors child nodes to world positions and
  // risks overwriting world layout on save).
  const isWorldLayout = (layout: LayoutDto): boolean =>
    layout.id === 'world' || layoutLogicalPath(workspace, layout.file) === 'maps/layout/world.toml'
  const match =
    workspace.layouts.find((layout) => layout.id === desiredId) ??
    workspace.layouts.find(
      (layout) =>
        scopeId !== null &&
        !isWorldLayout(layout) &&
        (layout.id === scopeId || layout.nodes.some((node) => node.place === scopeId)),
    ) ??
    workspace.layouts.find((layout) => {
      if (scopeId !== null && isWorldLayout(layout)) return false
      const fileName = layout.file.split('/').pop() ?? ''
      const baseName = fileName.endsWith('.toml') ? fileName.slice(0, -'.toml'.length) : fileName
      return baseName === desiredId || (scopeId !== null && baseName === scopeId)
    })

  if (match) {
    const logical = layoutLogicalPath(workspace, match.file)
    if (logical !== null && isValidNewMapFilePath(logical, 'layout')) return logical
    const byId = `maps/layout/${match.id}.toml`
    if (isValidNewMapFilePath(byId, 'layout')) return byId
  }

  const candidate = `maps/layout/${desiredId}.toml`
  if (isValidNewMapFilePath(candidate, 'layout')) return candidate
  return 'maps/layout/world.toml'
}

export function layoutsForScope(
  workspace: ModWorkspaceDto,
  scopeId: string | null,
): LayoutDto[] {
  const targetFile = layoutTargetFileForScope(workspace, scopeId)
  return workspace.layouts.filter(
    (layout) => layoutLogicalPath(workspace, layout.file) === targetFile,
  )
}

function cloneLayoutPatch(patch: LayoutPatch): LayoutPatch {
  return JSON.parse(JSON.stringify(patch)) as LayoutPatch
}

function latestPendingZoomLevels(
  targetFile: string,
  pendingOperations: readonly Operation[],
): number | undefined {
  for (let index = pendingOperations.length - 1; index >= 0; index -= 1) {
    const operation = pendingOperations[index]!
    if (
      operation.op === 'update_layout' &&
      operation.targetFile === targetFile &&
      typeof operation.layout.zoom_levels === 'number'
    ) {
      return operation.layout.zoom_levels
    }
  }
  return undefined
}

export function buildLayoutUpdateOperation(
  workspace: ModWorkspaceDto,
  scopeId: string | null,
  patch: LayoutPatch,
  pendingOperations: readonly Operation[] = [],
): LayoutUpdateOperation {
  const targetFile = layoutTargetFileForScope(workspace, scopeId)
  const repoFile = toRepoPath(workspace.modName, targetFile)
  const hasExistingLayout = workspace.layouts.some((layout) => {
    const repo = layout.file.replace(/^\/+/, '')
    return (
      repo === repoFile ||
      repo === targetFile ||
      toModLogicalPath(workspace.modName, repo) === targetFile
    )
  })
  const hasMapFile = workspace.mapFiles.some(
    (file) => file.logicalPath === targetFile || file.file === repoFile,
  )
  const layout = cloneLayoutPatch(patch)
  if (!hasExistingLayout && !hasMapFile && layout.zoom_levels === undefined) {
    layout.zoom_levels = latestPendingZoomLevels(targetFile, pendingOperations) ?? 1
  }
  return { op: 'update_layout', targetFile, layout }
}
