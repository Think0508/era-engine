# Map Studio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the local-only Map Studio (browser UI + Node/Vite middleware API) that reads the active TOML mod maps from disk, previews and atomically applies validated map operations, diagnoses routes, and turns AI-authored operation JSON into the same human-confirmed preview/apply pipeline.

**Architecture:** A platform-neutral contract module is shared by a Vite middleware Node server (`scripts/map-studio/*`, loaded through Vite SSR by `scripts/map-studio.mjs`) and a Vue 3 + Pinia client (`tools/map-studio`). Disk is always the source of truth: every preview is recomputed from a freshly read workspace, serialized with the root `@iarna/toml` v2 codec, reparsed, compiled with the real `compileMap` and validated headlessly, then snapshotted in memory as a single-use preview token. `/apply` consumes the token, verifies the full input manifest under a per-mod mutex, backs up originals, writes temp files (`*.tmp`) with fsync and rename, and rolls back explicitly on failure.

**Tech Stack:** TypeScript 6, Vue 3.5, Pinia 3, Vite 8 (middleware mode), Vitest 4 + happy-dom, `@iarna/toml` 2.2.5 (root dependency only), Node 24 `fs/promises`/`http`/`crypto`. No new packages, no separate lockfile, no Tauri, no browser LLM calls.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-12-29-map-studio-design.md` is authoritative. Read it before starting any task.
- All dependencies come from root `node_modules`. `tools/map-studio/package.json` has no `dependencies`/`devDependencies` and no lockfile.
- `tools/map-studio/shared/contracts.ts` is platform-neutral: no `node:*`, no DOM, no Vue/Pinia, no runtime import from `src/` or `scripts/`.
- Relative imports only in Studio code; do not introduce `@/` aliases. Exact shared-contract depths: from `scripts/map-studio/*.ts` use `../../tools/map-studio/shared/contracts`; from `tools/map-studio/src/*.ts` use `../shared/contracts`; from `tools/map-studio/src/utils/*.ts` and `tools/map-studio/src/components/*.vue` use `../../shared/contracts`. From `src/components/*.vue`, import UI-only `Selection` from `../types`; from `src/utils/*.ts`, import UI-only types from `../types` only when needed.
- Server internals are never imported by the client. Client `src/types.ts` only does `export type * from '../shared/contracts'`.
- TOML parsing/serialization uses root `@iarna/toml` v2.2.5 named imports `parse` / `stringify`. Never call `stringify({ layout })` or old `tools/map-editor` `layoutExport`. Layout `points` are single-line inline tables.
- All API error responses use `{ ok:false, code, message, details?, suggestions? }`. Never return absolute OS paths, usernames, stack traces, or raw request bodies.
- File paths: operations use mod-relative `maps/...`; all API response file fields use repository-relative `mods/<mod>/...` (engine default `src/plugins/map-system/data/default/move.toml` stays repo-relative). Convert only at the boundary with shared helpers.
- Security: token in `X-Map-Studio-Token` on every `/api/*` request; strict `Host`/`Origin` allowlist; no CORS headers; 5 MB streaming body cap; JSON-only POST; `Cache-Control: no-store` on API and HTML; Vite `appType: 'custom'`, root `tools/map-studio`, `fs.allow` only `tools/map-studio`.
- Preview/apply flow: no silent cleanup, no server-injected operations, `confirmImpact` only at preview request top level, AI never receives confirmation/cascade/permission fields, `delete_node` forbidden in AI mode, preview token single-use, 10 minute TTL with injectable clock.
- Tests: files under `tools/map-studio/**/*.test.ts` default happy-dom; component test files MUST start with `// @vitest-environment happy-dom`; server/API/filesystem tests under `scripts/map-studio/**/*.test.ts` MUST start with `// @vitest-environment node`.
- Parallel-agent rules: work only on the files listed for your task; **never** run `git add -A`; stage exact paths only; never rebase, reset, or checkout another agent's files; do not edit `package.json`, `eslint.config.js`, `tools/map-studio/shared/contracts.ts`, or another task's files after Task 1. If a shared contract must change, stop and report `NEEDS_CONTEXT` to the controller with the exact mismatch, proposed signature, and affected tasks.
- Root checks after final task: `npm run typecheck`, `npm test`, `npm run lint -- --quiet`, `npm run build`, `npm run validate`, `npm run check:boundaries`, `npm run check:api`, `npm run check:map-docs`, `npm run check:narrative-catalog`, plus all `map-studio` scripts.

## Wave Summary

| Wave | Concurrent tasks | Merge/review gate before next wave |
|---|---|---|
| **A — Contracts & tooling** | Task 1 only | `npm run typecheck:map-studio`, `npm run test:map-studio -- tools/map-studio/shared/contracts.test.ts scripts/map-studio/boundary.test.ts`, `npm run lint:map-studio` all green; Task 1 merged before any Wave B branch starts |
| **B — Pure server/client logic** | Tasks 2, 3, 4, 5 in parallel | Merge all four non-overlapping branches; then `npm run typecheck:map-studio`, `npm run test:map-studio`, `npm run lint:map-studio` green |
| **C — Runtime server + client shell** | Tasks 6, 7, 8, 9 in parallel | Merge all four; then `npm run typecheck:map-studio`, `npm run test:map-studio`, `npm run lint:map-studio`, `npm run build:map-studio` green |
| **D — Feature panel components** | Tasks 10, 11 in parallel | Merge both; then `npm run typecheck:map-studio`, `npm run test:map-studio`, `npm run lint:map-studio`, `npm run build:map-studio` green |
| **E — Integration, docs, retirement** | Task 12 sequential only | Full Map Studio gates, full repository gates, temp-copy end-to-end green, old `tools/map-editor` deleted last |

**Task count: 12** (Task 1–12). Agent execution note: each task branch starts from its wave's merged base commit. Stage/commit only the task's listed paths.

---

### Task 1: Shared contracts, validators, and Studio tooling scaffolding

**Files:**
- Create: `tools/map-studio/shared/contracts.ts`
- Create: `tools/map-studio/shared/contracts.test.ts`
- Create: `scripts/map-studio/boundary.test.ts`
- Create: `tools/map-studio/package.json`
- Create: `tools/map-studio/tsconfig.json`
- Create: `scripts/map-studio/tsconfig.json`
- Create: `tools/map-studio/vite.config.ts`
- Create: `tools/map-studio/vitest.config.ts`
- Modify: `package.json` (scripts only; no dependency changes)
- Modify: `eslint.config.js` (ignores for Studio build/cache paths + Studio file override)

**Consumes:** Nothing (root files and spec §4, §10).

**Produces (exact frozen exports of `shared/contracts.ts`):**
- All DTOs verbatim from spec §§4.2, 10.1, 10.2, 10.3: `JsonPrimitive`, `JsonValue`, `ApiErrorCode`, `ApiErrorResponse`, `InputHashEntry`, `InputDirectoryEntry`, `InputManifest`, `DiagnosticSeverity`, `DiagnosticCategory`, `DiagnosticEntryRef`, `DiagnosticDto`, `ImpactNode`, `ImpactEdge`, `ImpactDefaultEntry`, `ImpactPlaceReference`, `ImpactLayoutReference`, `ImpactReport`, `FileChangeDto`, `PreviewRequest`, `PreviewSummary`, `ImpactRequiredResponse`, `PreviewReadyResponse`, `PreviewResponse`, `ApplyRequest`, `AppliedFileDto`, `ApplyResponse`, `ModSummaryDto`, `SessionInfoDto`, `BootstrapResponse`, `MapFileDto`, `PlaceRecordDto`, `RegionRecordDto`, `EdgeDeclarationRecordDto`, `LayoutNodeDto`, `LayoutLinkDto`, `LayoutDto`, `CompiledNodeDto`, `CompiledEdgeDto`, `CompiledMapDto`, `ModWorkspaceDto`, `ModWorkspaceResponse`, `RouteRequestDto`, `RouteLegDto`, `RouteObstacleDto`, `RouteResultDto`, `RouteResponseDto`, `AiContextSelection`, `AiPackRequest`, `AiPackResponse`, `AiParseRequest`, `AiParseResponse`, `PlaceInput`, `RegionInput`, `EdgeDeclarationInput`, `ChildDisposition`, `LayoutNodePatch`, `LayoutLinkPatch`, `LayoutPatch`, `Operation`.
- Pure document model: `MapFileKind`, `FileStatus`, `PlaceEntry`, `RegionEntry`, `EdgeDeclarationEntry`, `LayoutNodeEntry`, `LayoutLinkEntry`, `LayoutEntry`, `PlacesDoc`, `RegionsDoc`, `EdgesDoc`, `LayoutDoc`, `MapFileDoc`, `StudioFileDoc` (alias), `FileRecord`, `ExternalPlaceReference`, `StudioDocumentModel`, `OperationValidationIssue`, `OperationValidationResult`, `OperationApplySuccess`, `OperationApplyFailure`, `OperationApplyResult`.
- Routing contracts: `StudioHttpMethod`, `StudioRouteRequest`, `StudioRouteReply`, `StudioRouteHandler`, `StudioRouteRegistrar`, `StudioRouteDeps`, `StudioRouteRegistrarFactory`.
- Pure helper signatures:
  - `export function apiError(code: ApiErrorCode, message: string, details?: JsonValue, suggestions?: string[]): ApiErrorResponse`
  - `export function toJsonValue(value: unknown): JsonValue` — deep-converts JSON-safe values/arrays/plain objects/interfaces into `JsonValue`; rejects functions, symbols, bigint, undefined, non-finite numbers, cycles, and non-plain objects (Date/Map/Set/class instances) with `TypeError`. It is the required boundary converter whenever DTO interfaces (`DiagnosticDto[]`, `OperationValidationIssue`, `AiParseErrorDetails`, etc.) are passed into `apiError` details.
  - `export function isSafeMapLogicalPath(path: string): boolean`
  - `export function isValidNewMapFilePath(path: string, kind: MapFileKind): boolean`
  - `export function toRepoPath(modName: string, logicalPath: string): string`
  - `export function toModLogicalPath(modName: string, repoPath: string): string | null`
  - Frozen strict JSON AST/offset contract:
    ```ts
    export interface StrictJsonPosition { line: number; column: number; offset: number }
    export interface StrictJsonObjectEntry {
      key: string
      keyStart: number
      keyEnd: number
      value: StrictJsonNode
    }
    export type StrictJsonNode =
      | { type: 'null'; start: number; end: number }
      | { type: 'boolean'; value: boolean; start: number; end: number }
      | { type: 'number'; value: number; start: number; end: number }
      | { type: 'string'; value: string; start: number; end: number }
      | { type: 'array'; start: number; end: number; items: StrictJsonNode[] }
      | { type: 'object'; start: number; end: number; entries: StrictJsonObjectEntry[] }
    export type StrictJsonParseResult =
      | { ok: true; node: StrictJsonNode; value: JsonValue }
      | { ok: false; reason: string; position: StrictJsonPosition }
    export function parseStrictJson(
      source: string,
      options?: { baseOffset?: number; sourceText?: string },
    ): StrictJsonParseResult
    export function sourcePositionAt(text: string, offset: number): StrictJsonPosition
    ```
    Offset semantics are frozen: `source` is parsed with local indices `0..source.length-1`; `baseOffset` defaults to `0` and is added to every emitted node `start`/`end`, key offsets, item offsets, and parse-error offsets, so all offsets are absolute indices in `sourceText` (or in `source` when `sourceText` is omitted). `sourceText` defaults to `source` and is used only to compute `line`/`column`. `sourcePositionAt(text, offset)` computes 1-based line by counting `\n`, 1-based column from the last `\n` (`offset - lastNewline`), and 0-based UTF-16 `offset`; out-of-range offsets clamp to `text.length`.
  - `export function validateOperationShape(input: unknown, options?: { aiMode?: boolean }): OperationValidationResult` (structural only, no workspace existence checks; normalizes upsert optional fields; rejects AI forbidden keys and `delete_node` when `aiMode: true`).

**Document model exact shape (`contracts.ts`):**
```ts
export type MapFileKind = 'places' | 'regions' | 'edges' | 'layout'
export type FileStatus = 'clean' | 'modified' | 'added' | 'deleted' | 'locked'

export interface PlaceEntry {
  id: string; name: string; type: string; tags: string[]
  parent: string | null; access_condition: string | null
}
export interface RegionEntry {
  id: string; name: string; type: string | null; tags: string[]
  parent: string | null; default_entry: string
}
export interface EdgeDeclarationEntry {
  id: string; from: string; to: string
  time_cost: number | null; bidirectional: boolean
  condition: string | null; blocked_message: string | null
}
export interface LayoutNodeEntry {
  place: string; x: number; y: number; w: number; h: number; zoom?: [number, number]
}
export interface LayoutLinkEntry {
  edge: string; points: { x: number; y: number }[]; zoom?: [number, number]
}
export interface LayoutEntry {
  background: string | null; zoom_levels: number
  nodes: LayoutNodeEntry[]; links: LayoutLinkEntry[]
}
export type PlacesDoc = { kind: 'places'; entries: PlaceEntry[] }
export type RegionsDoc = { kind: 'regions'; entries: RegionEntry[] }
export type EdgesDoc = { kind: 'edges'; entries: EdgeDeclarationEntry[] }
export type LayoutDoc = { kind: 'layout'; layout: LayoutEntry }
export type MapFileDoc = PlacesDoc | RegionsDoc | EdgesDoc | LayoutDoc
export type StudioFileDoc = MapFileDoc

export interface FileRecord {
  path: string                    // mod-relative: maps/places/x.toml
  kind: MapFileKind
  originalText: string
  originalHash: string            // SHA-256 of original bytes; sha256('') for non-existent
  originalExists: boolean
  doc: MapFileDoc | null          // null when locked or deleted
  lockedReason: string | null
  status: FileStatus
}
export interface ExternalPlaceReference {
  source: 'meta.starting_location' | 'character.home_locations'
    | 'ai_work_type.place' | 'ai_entertainment_type.place'
  ownerId: string | null
  file: string                    // repo-relative, for Diagnostic/Impact DTO
  path: string                    // TOML path used by diagnostics, e.g. character.c1.behavior.home_locations.x
  placeId: string
}
export interface StudioDocumentModel {
  modName: string
  files: FileRecord[]
  externalPlaceReferences: ExternalPlaceReference[]
}
export interface OperationValidationIssue {
  operationIndex?: number
  path: string
  reason: string
  line?: number
  column?: number
  offset?: number
}
export type OperationValidationResult =
  | { ok: true; operations: Operation[] }
  | { ok: false; issues: OperationValidationIssue[] }
export interface OperationApplySuccess {
  ok: true
  model: StudioDocumentModel
  changedFiles: string[]          // sorted mod-relative paths with final status added/modified/deleted
  impact: ImpactReport
}
export interface OperationApplyFailure { ok: false; issues: OperationValidationIssue[] }
export type OperationApplyResult = OperationApplySuccess | OperationApplyFailure

export type StudioHttpMethod = 'GET' | 'POST'
export interface StudioRouteRequest { params: Readonly<Record<string, string>>; body: unknown }
export interface StudioRouteReply { status: number; body: object }
export type StudioRouteHandler = (request: StudioRouteRequest) => Promise<StudioRouteReply> | StudioRouteReply
export interface StudioRouteRegistrar {
  register(method: StudioHttpMethod, path: `/api/${string}`, handler: StudioRouteHandler): void
}
export interface StudioRouteDeps { rootDir: string; clock: () => number }
export type StudioRouteRegistrarFactory =
  (registrar: StudioRouteRegistrar, deps: StudioRouteDeps) => void
```

**Path validator normative code (`contracts.ts`):**
```ts
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const ASCII_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const MAP_FOLDER: Record<MapFileKind, string> = {
  places: 'places', regions: 'regions', edges: 'edges', layout: 'layout',
}

function hasUnsafeSegment(segment: string): boolean {
  if (segment === '' || segment === '.' || segment === '..') return true
  if (segment.endsWith('.') || segment.endsWith(' ') || segment.includes(':')) return true
  return WINDOWS_RESERVED.test(segment)
}
function hasControlOrSeparator(value: string): boolean {
  return /[\u0000-\u001f\u007f\\]/.test(value)
}
export function isSafeMapLogicalPath(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.startsWith('/') || hasControlOrSeparator(value) || /^[A-Za-z]:/.test(value)) return false
  const segments = value.split('/')
  if (segments.length < 3 || segments[0] !== 'maps') return false
  if (!['places', 'regions', 'edges', 'layout'].includes(segments[1])) return false
  if (!segments[segments.length - 1].endsWith('.toml')) return false
  return segments.every((segment) => !hasUnsafeSegment(segment))
}
export function isValidNewMapFilePath(value: string, kind: MapFileKind): boolean {
  if (!isSafeMapLogicalPath(value)) return false
  const segments = value.split('/')
  if (segments[1] !== MAP_FOLDER[kind]) return false
  if (!value.endsWith('.toml') || value.endsWith('.TOML')) return false
  return segments.every((segment) => ASCII_SEGMENT.test(segment))
}
export function toRepoPath(modName: string, logicalPath: string): string {
  return `mods/${modName}/${logicalPath.replace(/^\/+/, '')}`
}
export function toModLogicalPath(modName: string, repoPath: string): string | null {
  const prefix = `mods/${modName}/`
  return repoPath.startsWith(prefix) ? repoPath.slice(prefix.length) : null
}
```
`validateOperationShape` uses exact allowed-key sets per discriminated `op`:
- `upsert_place`: `['op','targetFile','place']`; `place` allowed `['id','name','type','tags','parent','access_condition']`; required non-empty strings `id/name/type`; tags if present array of non-empty? spec says string array, accept strings and preserve order; omitted/null → `[]`; parent/access_condition omitted/null → `null`; rejects unknown keys, wrong types, empty/whitespace ids/names/type, non-string tags.
- `upsert_region`: `['op','targetFile','region']`; required `id/name/default_entry`; optional `type/tags/parent`; omit/null normalizes `type/parent=null`, `tags=[]`.
- `upsert_edge_declaration`: `['op','targetFile','edge']`; required non-empty `id/from/to`; optional integer `time_cost >= 0` or null (omit/null→null, keep `0`), boolean/null `bidirectional` (only true→true else false), optional non-empty `condition` / `blocked_message` (omit/null→null).
- `delete_node`: `['op','nodeId','childDisposition','allowEdgeCascade']`; `allowEdgeCascade` boolean required; `childDisposition` strictly `{kind:'reparent',parentId:string|null}` (`parentId` non-empty string or null, no extra keys) or `{kind:'cascade'}` (no extra keys).
- `delete_edge_declaration`: `['op','sourceFile','baseId']`; non-empty strings.
- `move_item`: `['op','kind','declarationId','sourceFile','targetFile']`; `kind ∈ place|region|edge_declaration`.
- `update_layout`: `['op','targetFile','layout']`; `layout` allowed `['background','zoom_levels','nodes','links','removeNodePlaces','removeLinkEdges']`; preserve omitted keys as `undefined` (partial merge); validate provided values: background non-empty string or null; zoom_levels positive integer; nodes array of `{place,x?,y?,w?,h?,zoom?}` with finite numbers, integer `[min,max]` `1 <= min <= max`, `zoom:null` allowed; links array of `{edge,points?,zoom?}` with `points` length >= 2 finite points if present, `zoom` same rule; remove arrays strings non-empty and no duplicates within the array.
- File path strings must pass `isSafeMapLogicalPath`; the stricter new-file rule is enforced semantically in Task 3 against the workspace.
- Any unknown field, missing field, wrong type, empty string, NaN/Infinity, non-integer time_cost, negative value, non-integer zoom, or non-finite coordinate is rejected. In `aiMode`: reject `delete_node`; reject key names `confirmImpact`, `confirm`, `confirmed`, `confirmation`, `cascadeChildren`, `allowEdgeCascade`, `permission`, `permissions`, `canConfirm`, `allowCascade`, `force` wherever an object appears (boolean or not); string values such as `condition`/`access_condition` are untouched.

**Strict JSON helper:** `parseStrictJson` is a recursive-descent parser over the frozen `StrictJsonNode` union above: whitespace is space/tab/CR/LF; string tokens are scanned for valid escapes/control characters and decoded from the single raw token with `JSON.parse`; numbers must match JSON grammar and be finite; literals are exact; arrays use `items` with each item's own absolute `start`/`end`; objects preserve `entries` in source order with absolute `keyStart`/`keyEnd` and `value` nodes; trailing commas and trailing non-whitespace content are errors. `value` objects are built with `Object.defineProperty` to avoid `__proto__` mutation. Every node/key/error offset is absolute and computed with `baseOffset`; Task 8 maps field errors by traversing `entries`/`items` and using the matching node's `start` (or key's `keyStart` for unknown keys), then calls `sourcePositionAt(sourceText, absoluteOffset)`.

**Tooling files:**
```json
// package.json script additions (exact)
{
  "scripts": {
    "map:studio": "node scripts/map-studio.mjs",
    "test:map-studio": "vitest run --config tools/map-studio/vitest.config.ts",
    "typecheck:map-studio": "npm run typecheck:map-studio:client && npm run typecheck:map-studio:server",
    "typecheck:map-studio:client": "vue-tsc -p tools/map-studio/tsconfig.json --noEmit",
    "typecheck:map-studio:server": "tsc -p scripts/map-studio/tsconfig.json --noEmit",
    "build:map-studio": "vite build --config tools/map-studio/vite.config.ts",
    "lint:map-studio": "eslint tools/map-studio scripts/map-studio"
  }
}
```
```json
// tools/map-studio/package.json
{
  "name": "era-engine-map-studio",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite --config vite.config.ts",
    "build": "vite build --config vite.config.ts"
  }
}
```
```json
// tools/map-studio/tsconfig.json
{
  "extends": "../../tsconfig.app.json",
  "compilerOptions": {
    "tsBuildInfoFile": "../../node_modules/.tmp/tsconfig.map-studio-client.tsbuildinfo",
    "composite": false,
    "declaration": false,
    "noEmit": true,
    "types": ["vite/client"],
    "paths": {}
  },
  "include": ["src/**/*.ts", "src/**/*.vue", "shared/**/*.ts", "src/**/*.test.ts"]
}
```
```json
// scripts/map-studio/tsconfig.json
{
  "extends": "../../tsconfig.node.json",
  "compilerOptions": {
    "tsBuildInfoFile": "../../node_modules/.tmp/tsconfig.map-studio-server.tsbuildinfo",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "moduleDetection": "force",
    "allowImportingTsExtensions": true,
    "verbatimModuleSyntax": true,
    "noEmit": true,
    "types": ["node"],
    "lib": ["ES2023"],
    "skipLibCheck": true,
    "paths": {}
  },
  "include": [
    "./**/*.ts",
    "../map-docs/route-diagnostic.ts",
    "../map-docs/load-maps.ts",
    "../../tools/map-studio/shared/contracts.ts"
  ]
}
```
```ts
// tools/map-studio/vite.config.ts
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'

const studioRoot = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  appType: 'custom',
  root: studioRoot,
  plugins: [vue()],
  server: {
    host: '127.0.0.1',
    fs: { allow: [studioRoot], strict: true },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: { input: fileURLToPath(new URL('index.html', import.meta.url)) },
  },
})
```
```ts
// tools/map-studio/vitest.config.ts
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  plugins: [vue()],
  test: {
    environment: 'happy-dom',
    include: ['tools/map-studio/**/*.test.ts', 'scripts/map-studio/**/*.test.ts'],
    pool: 'forks',
    fileParallelism: false,
  },
})
```
`eslint.config.js`: add `'tools/map-studio/dist/**'`, `'tools/map-studio/.vite/**'`, `'tools/map-studio/node_modules/**'`, `'tools/map-studio/coverage/**'` to ignores; add config objects for `files: ['tools/map-studio/**/*.{ts,vue}']` (browser + node globals as existing) and `files: ['scripts/map-studio/**/*.{ts,mjs}', 'scripts/map-studio.mjs']` with `globals: { ...globals.node }`, retaining existing rule overrides. Root `lint` remains `eslint src`.

- [ ] **Step 1: Write failing contract tests**

Create `tools/map-studio/shared/contracts.test.ts` (top `// @vitest-environment node`) with:
```ts
// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  apiError, isSafeMapLogicalPath, isValidNewMapFilePath, parseStrictJson, toJsonValue,
  toModLogicalPath, toRepoPath, validateOperationShape, type DiagnosticDto, type Operation,
} from './contracts'

describe('path contracts', () => {
  it('accepts logical map paths and rejects traversal/ADS/reserved/uppercase extension', () => {
    expect(isSafeMapLogicalPath('maps/places/luoyang.toml')).toBe(true)
    for (const bad of [
      '/maps/places/a.toml', 'maps/places/../a.toml', 'maps\\places\\a.toml',
      'maps/places/a.toml:stream', 'maps/places/CON.toml', 'maps/places/a.TOML',
      'maps/places/a.toml.', 'other/places/a.toml',
    ]) expect(isSafeMapLogicalPath(bad)).toBe(false)
    expect(isValidNewMapFilePath('maps/places/new_town.toml', 'places')).toBe(true)
    expect(isValidNewMapFilePath('maps/places/洛阳.toml', 'places')).toBe(false)
    expect(toRepoPath('武侠', 'maps/places/a.toml')).toBe('mods/武侠/maps/places/a.toml')
    expect(toModLogicalPath('武侠', 'mods/武侠/maps/places/a.toml')).toBe('maps/places/a.toml')
  })
})

describe('validateOperationShape', () => {
  it('normalizes complete replacement upserts', () => {
    const result = validateOperationShape([
      { op: 'upsert_place', targetFile: 'maps/places/a.toml', place: { id: 'a', name: '甲', type: 'room' } },
      { op: 'upsert_edge_declaration', targetFile: 'maps/edges/a.toml', edge: { id: 'e', from: 'a', to: 'b' } },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.operations[0]).toEqual({
        op: 'upsert_place', targetFile: 'maps/places/a.toml',
        place: { id: 'a', name: '甲', type: 'room', tags: [], parent: null, access_condition: null },
      })
      expect(result.operations[1]).toMatchObject({
        op: 'upsert_edge_declaration',
        edge: { id: 'e', from: 'a', to: 'b', time_cost: null, bidirectional: false, condition: null, blocked_message: null },
      })
    }
  })

  it('preserves layout omission semantics and rejects unknown/non-finite fields', () => {
    const patch = validateOperationShape([{ op: 'update_layout', targetFile: 'maps/layout/a.toml', layout: { background: null } }])
    expect(patch.ok && patch.operations[0]).toEqual({ op: 'update_layout', targetFile: 'maps/layout/a.toml', layout: { background: null } })
    const bad = validateOperationShape([
      { op: 'upsert_place', targetFile: 'maps/places/a.toml', place: { id: 'a', name: '甲', type: 'room', extra: 1 } },
      { op: 'update_layout', targetFile: 'maps/layout/a.toml', layout: { nodes: [{ place: 'a', x: Number.NaN }] } },
    ])
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.issues.map((i) => i.path)).toEqual(expect.arrayContaining(['place.extra', 'layout.nodes[0].x']))
  })

  it('rejects AI forbidden controls and delete_node', () => {
    const deleteResult = validateOperationShape([
      { op: 'delete_node', nodeId: 'a', childDisposition: { kind: 'cascade' }, allowEdgeCascade: true },
    ], { aiMode: true })
    expect(deleteResult.ok).toBe(false)
    const permissionResult = validateOperationShape([
      { op: 'upsert_place', targetFile: 'maps/places/a.toml', place: { id: 'a', name: '甲', type: 'room' }, confirmImpact: true },
    ], { aiMode: true })
    expect(permissionResult.ok).toBe(false)
    if (!permissionResult.ok) expect(permissionResult.issues[0].reason).toContain('AI')
  })
})

describe('toJsonValue boundary conversion', () => {
  it('converts DiagnosticDto[] and AiParseErrorDetails-shaped interfaces for apiError details', () => {
    interface AiParseErrorDetails {
      line: number; column: number; offset: number
      operationIndex?: number; path?: string
    }
    const diagnostics: DiagnosticDto[] = [{
      severity: 'error', category: 'compile', file: 'mods/demo/maps/places/a.toml',
      path: 'places[0].parent', message: '父级不存在', suggestion: '修正 parent',
    }]
    const parseDetails: AiParseErrorDetails = { line: 2, column: 3, offset: 9, operationIndex: 0, path: 'place.id' }
    const errorFromDiagnostics = apiError('validation_failed', '候选校验失败', toJsonValue({ diagnostics }))
    const errorFromParse = apiError('invalid_ai_format', '格式错误', toJsonValue(parseDetails))
    expect(errorFromDiagnostics.details).toEqual({ diagnostics })
    expect(errorFromParse.details).toEqual(parseDetails)
    expect(() => toJsonValue({ bad: Number.POSITIVE_INFINITY })).toThrow(TypeError)
    expect(() => toJsonValue({ fn: () => 1 })).toThrow(TypeError)
  })
})

describe('parseStrictJson', () => {
  it('keeps source positions and rejects trailing commas/trailing content', () => {
    const bad = parseStrictJson('{"a":1,}')
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.position).toEqual({ line: 1, column: 8, offset: 7 })
    const trailing = parseStrictJson('{"a":1} x')
    expect(trailing.ok).toBe(false)
    if (!trailing.ok) expect(trailing.position.offset).toBe(8)
    const ok = parseStrictJson('{"a":[1,true,null,"x"]}')
    expect(ok.ok && ok.value).toEqual({ a: [1, true, null, 'x'] })
  })
})
```
Wrap the compile-time DTO check inside the test file:
```ts
describe('Operation DTO compatibility', () => {
  it('accepts every operation discriminator from the shared union', () => {
    const sample: Operation = { op: 'delete_edge_declaration', sourceFile: 'maps/edges/a.toml', baseId: 'e' }
    expect(sample.op).toBe('delete_edge_declaration')
  })
})
```
Create `scripts/map-studio/boundary.test.ts` (`// @vitest-environment node`) with static checks:
```ts
// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
function collect(dir: string, exts: string[]): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    const stat = statSync(full)
    if (stat.isDirectory()) out.push(...collect(full, exts))
    else if (exts.some((ext) => name.endsWith(ext)) && !name.endsWith('.test.ts')) out.push(full)
  }
  return out
}
const read = (file: string) => readFileSync(file, 'utf8')
const nodeImport = /(?:from\s+|import\s*\(|require\s*\()\s*['"]node:/

describe('studio platform boundaries', () => {
  it('keeps shared contracts free of Node/DOM/Vue/Pinia imports', () => {
    const files = collect(path.join(root, 'tools/map-studio/shared'), ['.ts'])
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      const text = read(file)
      expect(text, file).not.toMatch(nodeImport)
      expect(text, file).not.toMatch(/from\s+['"](?:vue|pinia|\.\.\/src|\.\.\/scripts)/)
      expect(text, file).not.toMatch(/\b(?:document|window|HTMLElement|navigator)\b/)
    }
  })
  it('keeps client src free of node:* imports', () => {
    const files = collect(path.join(root, 'tools/map-studio/src'), ['.ts', '.vue'])
    for (const file of files) expect(read(file), file).not.toMatch(nodeImport)
  })
})
```

- [ ] **Step 2: Add tooling configs first, then run the test to verify RED**

Add the package/tsconfig/vite/vitest files, root scripts, and ESLint edits exactly as shown above so the test command exists and resolves. Then run:
`npx vitest run --config tools/map-studio/vitest.config.ts tools/map-studio/shared/contracts.test.ts scripts/map-studio/boundary.test.ts`
Expected: FAIL — `contracts.ts` does not exist / cannot resolve `./contracts`; `boundary.test.ts` fails because shared directory has no non-test `.ts` file yet. This is a real RED, not a missing-script error.

- [ ] **Step 3: Implement `contracts.ts` and boundary test fixture**

Implement the frozen contracts/validators above. Implement `ApiErrorResponse` helper and the `toJsonValue` boundary converter:
```ts
export function apiError(
  code: ApiErrorCode, message: string, details?: JsonValue, suggestions?: string[],
): ApiErrorResponse {
  return {
    ok: false, code, message,
    ...(details !== undefined ? { details } : {}),
    ...(suggestions && suggestions.length > 0 ? { suggestions } : {}),
  }
}

export function toJsonValue(value: unknown): JsonValue {
  const seen = new WeakSet<object>()
  const convert = (input: unknown): JsonValue => {
    if (input === null) return null
    if (typeof input === 'string' || typeof input === 'boolean') return input
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) throw new TypeError('toJsonValue: non-finite number')
      return input
    }
    if (typeof input !== 'object') {
      throw new TypeError(`toJsonValue: unsupported value type ${typeof input}`)
    }
    if (seen.has(input)) throw new TypeError('toJsonValue: cycle detected')
    seen.add(input)
    try {
      if (Array.isArray(input)) return input.map((item) => convert(item))
      const prototype = Object.getPrototypeOf(input)
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError('toJsonValue: non-plain object')
      }
      const output: { [key: string]: JsonValue } = {}
      for (const key of Object.keys(input)) {
        Object.defineProperty(output, key, {
          value: convert((input as Record<string, unknown>)[key]),
          enumerable: true,
          configurable: true,
          writable: true,
        })
      }
      return output
    } finally {
      seen.delete(input)
    }
  }
  return convert(value)
}
```
Implement `validateOperationShape` using typed per-op checks that push issues as `{ operationIndex: index, path, reason }` (for top-level input not an array use `path: '$'`). Normalize only after all fields in an operation validate. AI checks: before per-op validation, recursively walk all input objects/arrays and reject any forbidden key; reject `op === 'delete_node'` with reason `AI 操作不允许 delete_node（删除需要人类显式编辑）`. Keep `LayoutPatch` omitted properties absent.

- [ ] **Step 4: Run tests, typecheck, lint to verify GREEN**

Run:
```bash
npm run test:map-studio -- tools/map-studio/shared/contracts.test.ts scripts/map-studio/boundary.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
```
Expected: both test files passed; TypeScript exits 0; ESLint exits 0. (`build:map-studio` is intentionally not run yet because `index.html` arrives in Task 9.)

- [ ] **Step 5: Stage exact files and commit**

```bash
git add tools/map-studio/shared/contracts.ts tools/map-studio/shared/contracts.test.ts scripts/map-studio/boundary.test.ts tools/map-studio/package.json tools/map-studio/tsconfig.json scripts/map-studio/tsconfig.json tools/map-studio/vite.config.ts tools/map-studio/vitest.config.ts package.json eslint.config.js
git commit -m "feat(map-studio): add shared contracts and studio tooling"
```

---

### Task 2: Server TOML codec, workspace model, manifest, and headless validation

**Files:**
- Create: `scripts/map-studio/toml-serialize.ts`
- Create: `scripts/map-studio/toml-serialize.test.ts`
- Create: `scripts/map-studio/workspace.ts`
- Create: `scripts/map-studio/workspace.test.ts`
- Create: `scripts/map-studio/validate.ts`
- Create: `scripts/map-studio/validate.test.ts`
- Modify: `src/plugins/map-system/validate.ts` (sole owner; spec §3.1 requires extracting the pure place-reference function and having the runtime wrapper call it; no other task edits this file)

**Consumes:** Task 1 contracts (`FileRecord`, `StudioFileDoc`, `MapWorkspaceDto`, `InputManifest`, `DiagnosticDto`, `Operation`, `isSafeMapLogicalPath`), existing `compileMap`, `validateMapConditions`, `validateNavigationConditionSyntax`, `conditionRegistry`, `loadMoveConfig`, `DEFAULT_MOVE_CONFIG`, root `@iarna/toml`.

**Produces (signatures consumed by Tasks 3, 6, 7, 8, 12):**
- `toml-serialize.ts`:
  - `export function safeNumber(value: number): string`
  - `export function parseStrictMapFile(kind: MapFileKind, text: string): { ok: true; doc: MapFileDoc } | { ok: false; lockedReason: string }`
  - `export function serializeMapDoc(doc: MapFileDoc): string`
  - `export function serializeLayoutDoc(doc: LayoutDoc): string`
  - `export interface CandidateTomlInput { modName: string; files: readonly FileRecord[]; baseRawTomlMap: RawTomlMap }`
  - `export interface CandidateTomlResult { ok: boolean; rawTomlMap: RawTomlMap; textByLogicalPath: Record<string, string>; diagnostics: DiagnosticDto[] }`
  - `export function buildCandidateTomlMap(input: CandidateTomlInput): CandidateTomlResult`
- `validate.ts`:
  - `export interface WorkspacePlaceReferences { startingLocation: string | null; characters: { file: string; id: string; homeLocations: Record<string, unknown> | null }[]; workTypes: { file: string; id: string; place?: string }[]; entertainmentTypes: { file: string; id: string; place?: string }[] }`
  - `export function collectWorkspacePlaceReferences(rootDir: string, modName: string): { references: WorkspacePlaceReferences; diagnostics: DiagnosticDto[]; inputFiles: string[] }` (`inputFiles` repo-relative, includes expected-absent fixed files as `null` manifest entries handled by workspace)
  - `export interface HeadlessValidationOptions { extraConditionFields?: Readonly<Record<string, { type: string; description: string }>>; extraPremiseIds?: readonly string[] }`
  - `export interface CandidateValidationInput { modName: string; rawTomlMap: RawTomlMap; defaultEdgeTimeCost: number; placeReferences: WorkspacePlaceReferences; options?: HeadlessValidationOptions }`
  - `export interface CandidateValidationResult { compiled: CompiledMap; diagnostics: DiagnosticDto[] }`
  - `export function validateCandidateMap(input: CandidateValidationInput): CandidateValidationResult`
  - `export function normalizeCompileDiagnostic(file: string, path: string, message: string, suggestion: string, severity: 'error' | 'warning'): DiagnosticDto` (internal helper can be exported for tests)
- `workspace.ts`:
  - `export interface DiscoveredMod extends ModSummaryDto {}`
  - `export function discoverMods(rootDir: string): ModSummaryDto[]`
  - `export interface WorkspaceLoadOptions { clock?: () => number; extraConditionFields?: Readonly<Record<string, { type: string; description: string }>>; extraPremiseIds?: readonly string[] }`
  - `export interface LoadedModWorkspace { modName: string; displayLabel: string; metaId: string | null; metaIdValid: boolean; startingLocation: string | null; defaultEdgeTimeCost: number; files: Record<string, FileRecord>; model: StudioDocumentModel; workspace: ModWorkspaceDto; compiled: CompiledMap; manifest: InputManifest; rawTomlMap: RawTomlMap; placeReferences: WorkspacePlaceReferences; validationOptions: HeadlessValidationOptions }`
  - `export function loadModWorkspace(rootDir: string, modName: string, options?: WorkspaceLoadOptions): Promise<LoadedModWorkspace>`
  - `export function createInputManifest(rootDir: string, modName: string, options?: { expectedAbsentFiles?: readonly string[] }): InputManifest`
  - `export function compareManifests(expected: InputManifest, actual: InputManifest): string[]`
  - `export function sha256Hex(data: Uint8Array | string): string`
- `src/plugins/map-system/validate.ts` additionally exports:
  - `export interface PlaceReferenceData { modName: string; placeIds: ReadonlySet<string>; startingLocation: string | null | undefined; characters: ReadonlyArray<{ file: string; id: string; homeLocations: Record<string, unknown> | null }>; workTypes: ReadonlyArray<{ file: string; id: string; place?: string }>; entertainmentTypes: ReadonlyArray<{ file: string; id: string; place?: string }> }`
  - `export function validateMapPlaceReferenceData(data: PlaceReferenceData): MapDiagnostic[]`

**Canonical TOML and layout rules:** `parseStrictMapFile` locks on parse errors, non-table root, missing/wrong root array (`places`/`regions`/`edges`) or missing `[layout]`, unknown top-level keys, unknown entry/field keys, wrong types, empty required strings, mixed-type arrays, TOML `Date` values, layout `points` not inline-table arrays / fewer than 2 finite points, invalid zoom range. An existing empty or array-less file is therefore locked and preserved byte-for-byte; Studio never needs to serialize an empty array file. Canonical map documents omit null fields, omit empty `tags`, emit `bidirectional` only when true, emit `time_cost` only when non-null (preserve `0`), preserve entry order and tag order, append new entries at the end.

**`safeNumber` and layout renderer normative code (`toml-serialize.ts`):**
```ts
export function safeNumber(value: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`数值必须是有限数字，收到 ${String(value)}`)
  }
  if (value === 0) return '0'
  if (Number.isInteger(value)) return String(value)
  const rounded = Number(value.toPrecision(12))
  let text = (rounded === value ? rounded : value).toString()
  if (/[eE]/.test(text)) text = expandExponent(text)
  if (/[eE]/.test(text) || Number(text) !== value) {
    throw new RangeError(`无法安全序列化数字 ${String(value)}`)
  }
  return text
}

function expandExponent(text: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(text)
  if (!match) return text
  const [, sign, intPart, fracPart = '', expText] = match
  const digits = intPart + fracPart
  const point = intPart.length + Number(expText)
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`
  if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}`
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`
}

function tomlString(value: string): string {
  return stringifyToml.value(value) as string
}

export function serializeLayoutDoc(doc: LayoutDoc): string {
  const layout = doc.layout
  if (!Number.isInteger(layout.zoom_levels) || layout.zoom_levels <= 0) {
    throw new RangeError('layout.zoom_levels 必须是正整数')
  }
  const lines: string[] = ['[layout]']
  if (layout.background !== null) lines.push(`background = ${tomlString(layout.background)}`)
  lines.push(`zoom_levels = ${safeNumber(layout.zoom_levels)}`, '')
  for (const node of layout.nodes) {
    lines.push('[[layout.nodes]]')
    lines.push(`place = ${tomlString(node.place)}`)
    lines.push(`x = ${safeNumber(node.x)}`, `y = ${safeNumber(node.y)}`, `w = ${safeNumber(node.w)}`, `h = ${safeNumber(node.h)}`)
    if (node.zoom) lines.push(`zoom = [${safeNumber(node.zoom[0])}, ${safeNumber(node.zoom[1])}]`)
    lines.push('')
  }
  for (const link of layout.links) {
    if (link.points.length < 2) throw new RangeError('layout.links.points 至少需要 2 个点')
    lines.push('[[layout.links]]')
    lines.push(`edge = ${tomlString(link.edge)}`)
    // Same syntax as stringify.value(points), but each coordinate goes through safeNumber.
    lines.push(`points = [ ${link.points.map((p) => `{ x = ${safeNumber(p.x)}, y = ${safeNumber(p.y)} }`).join(', ')} ]`)
    if (link.zoom) lines.push(`zoom = [${safeNumber(link.zoom[0])}, ${safeNumber(link.zoom[1])}]`)
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}
```
`serializeMapDoc(doc)` dispatches `doc.kind === 'layout'` to `serializeLayoutDoc(doc)`; for places/regions/edges it rejects an empty `entries` array with `RangeError('Refusing to serialize an empty <kind> array; deletion must remove the file instead')` (so Studio never writes `places = []`/`regions = []`/`edges = []`), then builds canonical plain objects in exact field order: place `id,name,type,tags,parent,access_condition`; region `id,name,type,tags,parent,default_entry`; edge `id,from,to,time_cost,bidirectional,condition,blocked_message`. Add `tags` only when length > 0; add conditionals only when non-null; add `bidirectional` only when true. Use `stringifyToml(rootObject)` for places/regions/edges. `buildCandidateTomlMap` starts from a shallow copy of `baseRawTomlMap`, deletes existing `/mods/${modName}/maps/{places,regions,edges,layout}/**/*.toml` keys (leaves legacy `.json` keys), then for every `FileRecord`: skip `deleted`; for `clean` and `locked` records re-add `record.originalText` unchanged to `rawTomlMap['/mods/${modName}/${record.path}']` and `textByLogicalPath[record.path]`; for `added`/`modified` records call `serializeMapDoc(record.doc!)` (layout docs dispatch to `serializeLayoutDoc`), run `parseStrictMapFile(record.kind, generatedText)` and verify the reparsed doc deep-equals the input doc; on serialization/parse/shape failure add an error `DiagnosticDto` (`category: 'compile'`, repo file, `path: '<root>'`, reason, suggestion `检查操作字段与 TOML 序列化约束`) and set `ok=false`; on success put generated text into `rawTomlMap['/mods/${modName}/${record.path}']` and `textByLogicalPath[record.path]`. Legacy JSON remains in `rawTomlMap` so `compileMap` reports the legacy path diagnostic.

**Workspace and validation behavior:**
- `loadModWorkspace` reads disk every call; no workspace cache. It collects `maps/{places,regions,edges,layout}/**/*.toml`, plus `maps/layout/**/*.json` legacy files for hash/raw/diagnostics. Sort by code-point path. It reads `meta.toml`, `definitions/move.toml`, `definitions/attributes.toml`, `definitions/ai-work.toml`, `definitions/ai-entertainment.toml`, `characters/**/*.toml`, `src/plugins/map-system/data/default/move.toml`, plugin manifests (`src/plugins/*/plugin.toml` and `mods/<mod>/plugins/**/plugin.toml`), and includes these in the manifest (fixed files use `sha256: null` when absent; directories include sorted direct entry names plus `/` suffix for subdirectories to detect added/removed inputs). `FileRecord.originalText` is UTF-8 decoded text; `originalHash` is SHA-256 of original file bytes (`sha256Hex(Buffer.alloc(0))` for absent future files). `discoverMods` scans direct children of `mods/` having `meta.toml`; `modName` is directory name; `displayLabel = title ?? name ?? id ?? modName`; `metaIdValid = !(meta.id is non-empty string && meta.id !== modName)`; when `meta.id` mismatches, all map files are parsed/locked with `lockedReason: 'meta_id_mismatch: meta.id 与目录名不一致'`, and a meta error diagnostic (`category: 'meta'`, file `mods/<mod>/meta.toml`) is reported. `hasMaps` is true when any map TOML exists.
- Compile diagnostics are converted from `compileMap` output: normalize leading `/` off repo paths; map `layout*` paths to `category: 'layout'`, isolated warning message `没有任何入边或出边` to `category: 'isolated'`, others `category: 'compile'`; populate `entry` by parsing `places[n]`/`places.<id>`, `regions...`, `edges...`, `layout.nodes`/`layout.links` paths; `suggestion` always a non-empty string. Headless condition unknown field/premise diagnostics use categories `condition_field`/`condition_premise` and append the exact disclaimer: `可能由运行时 JS 插件注册，无头环境未启动完整插件系统；请注入声明或使用完整引擎校验`. Place-reference diagnostics use `category: 'place_reference'`; meta mismatch uses `category: 'meta'`.
- Deterministic condition seed in `validateCandidateMap`: `try { conditionRegistry.clear(); conditionRegistry.registerFromAttributes(attributesFromRawTomlMap); register each plugin manifest condition_fields via conditionRegistry.registerFromPlugin(pluginId, fields); register extraConditionFields via registerFromPlugin('map-studio-extra', ...); run compileMap(..., { defaultEdgeTimeCost, validateCondition: validateNavigationConditionSyntax }); run validateMapConditions(map, new Set(extraPremiseIds ?? [])); run validateMapPlaceReferenceData(...); } finally { conditionRegistry.clear(); }`. Do not call plugin enable hooks, do not register fake runtime premise handlers; pass only explicit premise IDs. The returned `DiagnosticDto` for unknown fields/premises must include the disclaimer and suggestion mentioning injection/full engine.
- Pure place-reference extraction in `src/plugins/map-system/validate.ts`: `validateMapPlaceReferenceData` performs the exact existing checks/paths (`meta.starting_location`, `character.<id>.behavior.home_locations.<place>`, `work_types.<id>.place`, `entertainment_types.<id>.place`) and returns `[]` when `placeIds.size === 0`. Existing `validateMapPlaceReferences(mod, modName)` builds `PlaceReferenceData` from `getDefinition` and `mod.entities` (preserving its current file paths `/mods/<mod>/characters/`, `/mods/<mod>/meta.toml`, `/mods/<mod>/definitions/ai-work.toml`, `/mods/<mod>/definitions/ai-entertainment.toml`) and delegates. Studio `collectWorkspacePlaceReferences` parses meta/character/AI files from disk, finds character objects recursively (object with string `id` and `behavior.home_locations` object), and records actual repo-relative files; parse failures become `meta`/`place_reference` diagnostics instead of throwing.
- `defaultEdgeTimeCost`: parse default engine move plus mod move via `loadMoveConfig` (with try/catch converting failure to a diagnostic and fallback `DEFAULT_MOVE_CONFIG.edge_default_time_cost`). Build `rawTomlMap` with `/src/plugins/map-system/data/default/move.toml` and `/mods/<mod>/definitions/move.toml` keyed as existing map loader expects, plus `/mods/<mod>/maps/...` texts; compile map keys only feed `compileMap`.
- DTO builders: `MapFileDto { file: repoPath, logicalPath, category, sha256, originalText, locked, lockedReason }`; legacy JSON category `legacy-layout-json`, locked true with reason `旧版布局 JSON 已停用，不参与编辑`; record DTOs use repo-relative `sourceFile`; layouts DTOs derive from `compiled.layouts` sorted by id with `file` repo-relative and camelCase `zoomLevels`; compiled nodes sorted by id, edges sorted by id; `MapWorkspaceDto.version` = SHA-256 hex of stable JSON string of sorted manifest; `loadedAt = clock()`; `diagnostics` = compile+conditions+place refs+meta (dedupe by `severity|category|file|path|message`); `manifest` from `createInputManifest` (with fixed expected-absent entries included). `modName` mismatch/locked mod remains readable.
- Manifest exact input set: fixed `files` entries (each present with SHA-256 or `sha256: null` when expected absent) are `mods/<mod>/meta.toml`, `mods/<mod>/definitions/move.toml`, `mods/<mod>/definitions/attributes.toml`, `mods/<mod>/definitions/ai-work.toml`, `mods/<mod>/definitions/ai-entertainment.toml`, `src/plugins/map-system/data/default/move.toml`, every existing `src/plugins/*/plugin.toml`, every existing `mods/<mod>/plugins/**/plugin.toml`, every scanned map TOML and legacy `maps/layout/**/*.json`, every scanned `characters/**/*.toml`, plus any `expectedAbsentFiles` entries (`sha256: null`). Exact `directories` entries are:
  - `mods/<mod>/maps` (direct entry names),
  - `mods/<mod>/maps/places`, `mods/<mod>/maps/regions`, `mods/<mod>/maps/edges`, `mods/<mod>/maps/layout` and every existing nested directory recursively under those four categories (including existing empty directories),
  - `mods/<mod>/characters` and every existing nested directory recursively under it,
  - `src/plugins` and every existing nested directory recursively under it (for plugin manifests),
  - `mods/<mod>/plugins` and every existing nested directory recursively under it (for mod plugin manifests).
  Include each fixed directory with `names: []` if it does not exist so creating it/file is detected. For every directory, `names` is the sorted direct child names; directories are suffixed with `/` (e.g. `nested/`), files are plain names. The scanner uses `lstat`/`Dirent` and never follows symlinked files or directories: a symlink entry's name is still listed in `names`, its contents are never read, and workspace loading records an error diagnostic (category `meta`) for a symlinked input entry instead of traversing it. `createInputManifest` adds `expectedAbsentFiles` entries sorted by repo path. `compareManifests` unions file entries by `file` (any hash difference including null↔present) and directory entries by `dir` (names array difference), returning sorted `conflictFiles` (files as repo paths, directory conflicts as `dir + '/'`).

- [ ] **Step 1: Write failing TOML codec tests**

`scripts/map-studio/toml-serialize.test.ts` top `// @vitest-environment node`:
```ts
// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parse as parseToml, stringify } from '@iarna/toml'
import {
  buildCandidateTomlMap, parseStrictMapFile, safeNumber, serializeLayoutDoc, serializeMapDoc,
} from './toml-serialize'
import type { FileRecord, LayoutDoc, PlacesDoc } from '../../tools/map-studio/shared/contracts'

describe('safeNumber', () => {
  it.each([1e-7, 1.5e-7, 0.000001, 123456789.123456, -0.25])('round-trips %s through root v2 parse', (value) => {
    const text = safeNumber(value)
    expect(text).not.toMatch(/[eE]/)
    const parsed = parseToml(`x = ${text}`) as { x: number }
    expect(parsed.x).toBe(value)
  })
})

describe('layout renderer', () => {
  it('emits inline points and reparses with root @iarna/toml v2', () => {
    const doc: LayoutDoc = {
      kind: 'layout',
      layout: {
        background: 'assets/town.png', zoom_levels: 3,
        nodes: [{ place: 'square', x: 0.1, y: 0.2, w: 0.3, h: 0.1, zoom: [1, 3] }],
        links: [{ edge: 'e:forward', points: [{ x: 1e-7, y: 0.2 }, { x: 1.5e-7, y: 0.4 }] }],
      },
    }
    const text = serializeLayoutDoc(doc)
    expect(text).toContain('points = [ { x = 0.0000001, y = 0.2 }, { x = 0.00000015, y = 0.4 } ]')
    expect(text).not.toContain('[[layout.links.points]]')
    const parsed = parseToml(text) as { layout: { links: { points: { x: number; y: number }[] }[] } }
    expect(parsed.layout.links[0].points[0].x).toBe(1e-7)
    expect(parseStrictMapFile('layout', text).ok).toBe(true)
  })

  it('matches root v2 stringify.value output for safe ordinary points', () => {
    const points = [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }]
    const doc: LayoutDoc = { kind: 'layout', layout: { background: null, zoom_levels: 1, nodes: [], links: [{ edge: 'e', points }] } }
    const expected = `points = ${stringify.value(points) as unknown as string}`
    expect(serializeLayoutDoc(doc)).toContain(expected)
  })
})

describe('strict document parsing and canonical map serialization', () => {
  it('locks unknown fields and mixed/date values without touching original text', () => {
    const locked = parseStrictMapFile('places', '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\nextra = 1\n')
    expect(locked.ok).toBe(false)
    const date = parseStrictMapFile('places', '[[places]]\nid = "a"\nname = "甲"\ntype = "room"\nwhen = 1979-05-27T07:32:00Z\n')
    expect(date.ok).toBe(false)
  })

  it('canonicalizes field order, omits empty tags, preserves entry/tag order and 0 time_cost', () => {
    const doc: PlacesDoc = { kind: 'places', entries: [{ id: 'b', name: '乙', type: 'room', tags: [], parent: null, access_condition: null }, { id: 'a', name: '甲', type: 'town', tags: ['z', 'a'], parent: 'r', access_condition: 'player.x == 1' }] }
    const text = serializeMapDoc(doc)
    expect(text.indexOf('id = "b"')).toBeLessThan(text.indexOf('id = "a"'))
    expect(text).not.toContain('tags = []')
    expect(text).toContain('tags = [ "z", "a" ]')
    expect(text.indexOf('parent')).toBeGreaterThan(text.indexOf('name'))
    expect(() => serializeMapDoc({ kind: 'places', entries: [] })).toThrow(/empty places array/i)
  })
})
```
Include a `buildCandidateTomlMap` test with four `FileRecord`s: a clean place file whose `originalText` is re-added verbatim (comments/CRLF retained), a locked file whose original text is re-added verbatim, a deleted file omitted from `rawTomlMap`/`textByLogicalPath`, and an added/modified file serialized, reparsed and present; include a layout `FileRecord` with `status:'modified'` to prove layout dispatch; include a legacy `.json` key in `baseRawTomlMap` retained and diagnostic-worthy; assert an added empty doc case is skipped with `ok:false` diagnostic rather than serializing `[]`.

- [ ] **Step 2: Run RED**

Run: `npm run test:map-studio -- scripts/map-studio/toml-serialize.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `toml-serialize.ts`, run its GREEN, then write workspace/validate tests**

Implement the codec and candidate builder per exact rules above and run `npm run test:map-studio -- scripts/map-studio/toml-serialize.test.ts` (must pass). Then add tests:

`scripts/map-studio/workspace.test.ts` top node:
```ts
// @vitest-environment node
import { mkdtemp, mkdir, writeFile, cp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { compareManifests, createInputManifest, discoverMods, loadModWorkspace } from './workspace'

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'map-studio-ws-'))
  await mkdir(path.join(root, 'mods/demo/maps/places'), { recursive: true })
  await mkdir(path.join(root, 'src/plugins/map-system/data/default'), { recursive: true })
  await writeFile(path.join(root, 'src/plugins/map-system/data/default/move.toml'), '[move]\nedge_default_time_cost = 10\n')
  await writeFile(path.join(root, 'mods/demo/meta.toml'), '[meta]\nid = "demo"\nname = "演示"\nversion = "1.0.0"\nstarting_location = "a"\n')
  await writeFile(path.join(root, 'mods/demo/maps/places/a.toml'), '# keep me\r\n[[places]]\r\nid = "a"\r\nname = "甲"\r\ntype = "room"\r\n')
  return root
}

describe('workspace loading', () => {
  it('discovers mods and loads records with repo-relative DTO paths and original hash', async () => {
    const root = await makeRoot()
    expect(discoverMods(root)).toEqual([expect.objectContaining({ modName: 'demo', displayLabel: '演示', metaIdValid: true, hasMaps: true })])
    const loaded = await loadModWorkspace(root, 'demo', { clock: () => 123 })
    expect(loaded.workspace.loadedAt).toBe(123)
    expect(loaded.workspace.places[0]).toMatchObject({ id: 'a', parent: null, sourceFile: 'mods/demo/maps/places/a.toml', sourceIndex: 0 })
    expect(loaded.workspace.mapFiles[0].file).toBe('mods/demo/maps/places/a.toml')
    expect(loaded.files['maps/places/a.toml'].originalText).toContain('\r\n')
    expect(loaded.workspace.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const manifest = createInputManifest(root, 'demo')
    expect(manifest.directories.map((d) => d.dir)).toEqual(expect.arrayContaining([
      'mods/demo/maps', 'mods/demo/maps/places', 'mods/demo/maps/regions',
      'mods/demo/maps/edges', 'mods/demo/maps/layout', 'mods/demo/characters',
      'src/plugins', 'mods/demo/plugins',
    ]))
    for (const directory of manifest.directories) {
      expect(directory.names).toEqual([...directory.names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
    }
  })

  it('locks unknown field files but keeps original text and reports manifest conflicts', async () => {
    const root = await makeRoot()
    await writeFile(path.join(root, 'mods/demo/maps/places/b.toml'), '[[places]]\nid = "b"\nname = "乙"\ntype = "room"\nunknown = 1\n')
    const loaded = await loadModWorkspace(root, 'demo')
    expect(loaded.files['maps/places/b.toml']).toMatchObject({ status: 'locked', doc: null })
    expect(loaded.files['maps/places/b.toml'].lockedReason).toContain('未知字段')
    const before = createInputManifest(root, 'demo')
    await writeFile(path.join(root, 'mods/demo/maps/places/a.toml'), 'changed')
    expect(compareManifests(before, createInputManifest(root, 'demo'))).toEqual(['mods/demo/maps/places/a.toml'])
  })

  it('detects an added external file in a scanned directory via directory manifest names', async () => {
    const root = await makeRoot()
    const before = createInputManifest(root, 'demo')
    await writeFile(path.join(root, 'mods/demo/maps/places/external_new.toml'), '[[places]]\nid = "x"\nname = "外部"\ntype = "room"\n')
    const conflicts = compareManifests(before, createInputManifest(root, 'demo'))
    expect(conflicts).toContain('mods/demo/maps/places/')
  })

  it('reports meta_id_mismatch as read-only', async () => {
    const root = await makeRoot()
    await writeFile(path.join(root, 'mods/demo/meta.toml'), '[meta]\nid = "other"\nname = "演示"\nversion = "1"\n')
    const loaded = await loadModWorkspace(root, 'demo')
    expect(loaded.metaIdValid).toBe(false)
    expect(loaded.workspace.diagnostics.some((d) => d.category === 'meta' && d.message.includes('meta_id_mismatch'))).toBe(true)
    expect(Object.values(loaded.files).every((f) => f.status === 'locked')).toBe(true)
  })

  it('loads a temp copy of real 武侠 maps with 0 errors and 0 warnings', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'map-studio-wuxia-'))
    await cp('mods/武侠', path.join(root, 'mods/武侠'), { recursive: true })
    await cp('src/plugins/map-system/data/default', path.join(root, 'src/plugins/map-system/data/default'), { recursive: true })
    const pluginRoot = path.join(process.cwd(), 'src/plugins')
    for (const entry of await readdir(pluginRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const manifestDir = path.join(root, 'src/plugins', entry.name)
      await mkdir(manifestDir, { recursive: true })
      await cp(path.join(pluginRoot, entry.name, 'plugin.toml'), path.join(manifestDir, 'plugin.toml'))
    }
    const loaded = await loadModWorkspace(root, '武侠')
    expect(loaded.workspace.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(loaded.workspace.diagnostics.filter((d) => d.severity === 'warning')).toEqual([])
  })
})
```
`validate.test.ts` (node) creates a temp root with places/regions/edges + `definitions/attributes.toml` + meta starting_location + character home + ai-work/ai-entertainment and freezes these fixtures:
- Edge condition `"traveler.talents.fly == 1"` compiles with no condition errors (built-in structural field).
- Edge condition `"traveler.imprisonment == true"` fails with category `condition_field`, and its message contains `可能由运行时 JS 插件注册，无头环境未启动完整插件系统；请注入声明或使用完整引擎校验`; passing `extraConditionFields: { 'character.{id}.imprisonment': { type: 'boolean', description: '监禁' } }` makes the same validation pass with no condition errors. (Do not use `player.custom_flag` in this fixture.)
- Edge condition `"premise(MISSING)"` fails category `condition_premise` with the same disclaimer; passing `extraPremiseIds: ['MISSING']` makes it pass.
- A missing meta/home/work/entertainment place is reported by `validateMapPlaceReferenceData`; the existing `src/plugins/map-system/validate.test.ts` wrapper test continues to pass unchanged.
- Calling `validateCandidateMap` twice (different mods/options) does not leak extra condition fields or premise IDs: the second call without extras must fail again.

- [ ] **Step 4: Run workspace/validate tests RED before implementation**

Run: `npm run test:map-studio -- scripts/map-studio/workspace.test.ts scripts/map-studio/validate.test.ts`
Expected: FAIL — `./workspace` and `./validate` modules do not exist yet (after Step 3 implemented only `toml-serialize.ts` and passed codec tests). Do not implement workspace/validation before observing this RED.

- [ ] **Step 5: Implement `validate.ts` and workspace loading**

Implement `collectWorkspacePlaceReferences`, condition seed with cleanup, `validateCandidateMap`, and pure extraction in `src/plugins/map-system/validate.ts`:
```ts
export function validateMapPlaceReferenceData(data: PlaceReferenceData): MapDiagnostic[] {
  if (data.placeIds.size === 0) return []
  const issues: MapDiagnostic[] = []
  const report = (file: string, path: string, placeId: string, context: string) => {
    issues.push({
      severity: 'error', file, path,
      message: `${context} 引用了不存在的 place '${placeId}'`,
      suggestion: `将引用改为 maps/places/*.toml 中已声明的 place id，或在 maps/places/ 中补充该地点`,
    })
  }
  if (data.startingLocation !== undefined && data.startingLocation !== null && !data.placeIds.has(data.startingLocation)) {
    report(`/mods/${data.modName}/meta.toml`, 'meta.starting_location', data.startingLocation, 'starting_location')
  }
  for (const character of data.characters) {
    for (const placeId of Object.keys(character.homeLocations ?? {})) {
      if (!data.placeIds.has(placeId)) report(character.file, `character.${character.id}.behavior.home_locations.${placeId}`, placeId, `角色 '${character.id}' 的 home_locations`)
    }
  }
  for (const work of data.workTypes) {
    if (typeof work.place === 'string' && work.place !== '' && !data.placeIds.has(work.place)) report(work.file, `work_types.${work.id}.place`, work.place, `work_type '${work.id}'`)
  }
  for (const ent of data.entertainmentTypes) {
    if (typeof ent.place === 'string' && ent.place !== '' && !data.placeIds.has(ent.place)) report(ent.file, `entertainment_types.${ent.id}.place`, ent.place, `entertainment_type '${ent.id}'`)
  }
  return issues
}
```
The existing wrapper keeps the exact old paths by constructing `characters` with `file: `/mods/${modName}/characters/`` (or actual file if available), `workTypes` with `file: `/mods/${modName}/definitions/ai-work.toml``, etc. Implement workspace parser/manifest/load. Use `fs/promises` with `readdir({ withFileTypes: true })` sorted by code-point; preserve exact bytes for hashes via `readFile` Buffer.

- [ ] **Step 6: Run GREEN and commit**

Run:
```bash
npm run test:map-studio -- scripts/map-studio/toml-serialize.test.ts scripts/map-studio/workspace.test.ts scripts/map-studio/validate.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
```
Expected: 3 test files passed; typecheck/lint exit 0.

```bash
git add scripts/map-studio/toml-serialize.ts scripts/map-studio/toml-serialize.test.ts scripts/map-studio/workspace.ts scripts/map-studio/workspace.test.ts scripts/map-studio/validate.ts scripts/map-studio/validate.test.ts src/plugins/map-system/validate.ts
git commit -m "feat(map-studio): add TOML codec, workspace model and headless validation"
```

---

### Task 3: Operation semantic validation, sequential application, and impact computation

**Files:**
- Create: `scripts/map-studio/operations.ts`
- Create: `scripts/map-studio/operations.test.ts`

**Consumes:** Task 1 contracts only (`StudioDocumentModel`, `FileRecord`, `StudioFileDoc`, `PlaceEntry`, `RegionEntry`, `EdgeDeclarationEntry`, `LayoutDoc`, `LayoutEntry`, `Operation`, `validateOperationShape`, `validateOperationShape`, path helpers, `ApiError` types, `ImpactReport` etc.). Must not import `workspace.ts` or `toml-serialize.ts` (parallel Wave B).

**Produces (exact signatures consumed by Tasks 6, 8, 12):**
- `export function validateAndNormalizeOperations(input: unknown, options?: { aiMode?: boolean }): OperationValidationResult` — calls `validateOperationShape`; returns issues unchanged; no workspace check.
- `export function applyOperations(model: StudioDocumentModel, operations: readonly Operation[]): OperationApplyResult`
- `export function hasBlockingImpact(impact: ImpactReport): boolean` — true when `impact.placeReferences.length > 0`, any `defaultEntries`/`layoutReferences` has `resolution: 'blocking'`, or `impact.suggestedCleanupOperations` contains a `delete_edge_declaration` (an unresolved dangling edge from `delete_node` with `allowEdgeCascade:false`); does not mutate.
- `export function findNode(model: StudioDocumentModel, id: string): { kind: 'place' | 'region'; file: string; entryIndex: number; entry: PlaceEntry | RegionEntry } | null`
- `export function findEdgeDeclaration(model: StudioDocumentModel, sourceFile: string, baseId: string): { seedIndex: number; entry: EdgeDeclarationEntry } | null`

**Semantic rules to implement (`applyOperations`):**
1. Validate `operations` with `validateOperationShape(operations)` first; shape failure returns `{ ok:false, issues }`; clone model deeply (`structuredClone` or explicit copies of records/entries) so input is never mutated. Empty operations returns cloned model with same records, `changedFiles: []`, empty `ImpactReport` (`requiresConfirmation:false`, empty arrays/suggestions).
2. File paths in model are mod-relative. `targetFile`/`sourceFile` lookups use exact string. Locked file: reject operation issue `{ operationIndex, path: 'targetFile'|'sourceFile', reason: '文件已锁定：<lockedReason>' }`. Missing file for existing item impossible. New file path must pass `isValidNewMapFilePath(path, kind)` and category match; otherwise reject. Existing file wrong kind rejects. Case-insensitive collision guard: whenever an operation would create a new file path (`upsert_*` new item/new target, `move_item` target absent, `update_layout` absent target), compare `path.toLowerCase()` against every current model file path lowercased; if any existing path differs only by case (e.g. existing `maps/places/foo.toml`, target `maps/places/Foo.toml`), reject with issue path `targetFile` reason `目标文件与已有文件仅大小写不同：<existing path>`. Exact existing path matching is allowed; only case variants are rejected.
3. Sequential application; intermediate dangling references allowed; only per-op target existence/type/lock plus rules below are checked.
   - `upsert_place` / `upsert_region`: existing ID in same kind: `targetFile` must equal its source file; replace entry in place (order preserved) with full normalized fields. Existing ID in other kind (place vs region) rejects. New ID: if `targetFile` absent create `FileRecord` with `originalExists:false`, `kind`, `originalText:''`, `originalHash: EMPTY_SHA256` (`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`), `doc` for new file, `status:'added'`; else file must exist kind; append entry. `upsert_region.default_entry`: if target place currently exists as region reject; if target place exists and the parent chain after applying this upsert does not include region id reject `default_entry 不属于区域`; if missing allow temporarily (final compile catches). `upsert_place.parent` if equals self or forms cycle reject (cycle check after setting parent on current model); missing parent allowed temporarily.
   - `upsert_edge_declaration`: find by base declaration id globally; if exists `targetFile` must equal current source file and replace full declaration (preserve source index); if not exists append to `targetFile` (`maps/edges/...`). Reject if `from` or `to` currently resolves to a region node; missing endpoints allowed temporarily. Duplicate expanded conflicts are left to final compile validation, except duplicate base declaration ids which this lookup handles. `time_cost` null stays null; 0 is kept.
   - `delete_node`: find global place/region by `nodeId`; missing rejects. Determine subtree recursively over `parent` references (guard cycles). Build `deletedPlaceIds: Set<string>` explicitly: start empty; if target is a place add target id; if target is a region and `childDisposition.kind === 'cascade'`, add every descendant place id recursively (and descendant regions are deleted too); with `reparent` on a region only the region target is deleted and descendant places remain. If `childDisposition.kind === 'cascade'`: delete node and all descendants from place/region docs; if `reparent`: require `parentId === null` or exists and is not the deleted node or any descendant (otherwise reject cycle); update direct children whose `parent === nodeId` to `parentId`; delete only the target node; record reparented children impact action `'reparent'`. `allowEdgeCascade`: if true remove every edge declaration whose `from` or `to` is in `deletedPlaceIds` (including places deleted because their region was cascade-deleted); if false leave all edges untouched. Layouts untouched. Removing entries may leave file with zero entries: keep internal empty doc until end; finalization handles file delete.
   - `delete_edge_declaration`: find exact declaration by `sourceFile` + base `id === baseId`; missing reject; remove entry; finalization handles empty file.
   - `move_item`: map kind to docs (`place→places`, `region→regions`, `edge_declaration→edges`); find declaration id by source file and category; missing or `sourceFile` mismatch rejects; `targetFile` must have the same category and differ from `sourceFile` (same path rejects with reason `sourceFile 与 targetFile 相同`); target must pass `isValidNewMapFilePath` if absent, or be an existing correct-kind unlocked file; reject if target already contains the same declaration id; remove from source preserving relative order, append to target. Layouts are not movable.
   - `update_layout`: target path `maps/layout/...`; layout id is the basename without `.toml` (not stored inside `LayoutEntry`). If the file is absent: create it with `kind:'layout'`, require `layout.zoom_levels` in the patch, and apply the patch to an empty layout. If existing: merge partially (`background` omitted preserves, `null` clears; `zoom_levels` omitted preserves; `nodes`/`links` omitted preserve; process remove arrays before node/link patches; duplicate places/edges within remove arrays or patch arrays reject). Node patch merge by `place`: existing nodes keep omitted `x/y/w/h/zoom`; new nodes require final finite `x/y/w/h`; `zoom:null` deletes the node zoom; provided zoom must be an integer tuple `1 <= min <= max <= effectiveZoomLevels`; lowering `zoom_levels` rejects if any existing node/link zoom no longer fits. Link patch merge by `edge`: existing links keep omitted points/zoom; provided points replace with an array of at least 2 finite points; new links require points; zoom follows the same rule. Final layout may have zero nodes/links; `layout` unknown keys are already rejected by shape validation. New files get `originalExists:false` and are appended to the files list.
4. Finalization: for each file touched/created, if doc has zero entries (places/regions/edges): if originalExists true set `doc=null,status='deleted'`; if originalExists false remove record from model files. Recompute statuses against a deep clone of the original model: added (was absent and exists), deleted (was exists and no doc), clean (deep-equal doc to original doc or untouched), modified (different doc). Locked files never touched remain locked. `changedFiles` sorted mod-relative of paths with status added/modified/deleted. Note: a moved item's source file with remaining entries is modified, target modified/added; source emptied is deleted.
5. Impact report (computed from initial clone, final model, and operations; all file fields use `toRepoPath(model.modName, logicalPath)`):
   - `nodes`: every existing node upserted → `{id,kind,action:'update'}`; deleted target nodes → action `'delete'`; cascade descendants → `'cascade-delete'`; reparented direct children → `'reparent'`. Sort by `kind`, then `id`.
   - `edges`: upserted declarations → action `'update'` with current/final `expandedEdgeIds` (`[id]` single, `[id:forward,id:reverse]` bidir); explicitly deleted declarations → `'delete'`; edges removed by `delete_node` cascade → `'cascade-delete'`; if `delete_node` left referencing edges (allowEdgeCascade false and the declaration still exists in final model referencing a deleted place) list those declarations with action `'update'` and also emit a `delete_edge_declaration` cleanup suggestion. `sourceFile` repo-relative, `baseId`, expanded IDs in forward/reverse order. Deduplicate by sourceFile+baseId keeping strongest action (`cascade-delete` > `delete` > `update`).
   - `defaultEntries`: only surviving regions can contribute. For each region in the initial model whose `default_entry` is in `deletedPlaceIds` AND whose id still exists in the final model: use resolution `'repoint-in-batch'` when the final region's `default_entry` is not in `deletedPlaceIds`; otherwise `'blocking'`. If the region itself is deleted (for example the target region of `delete_node` or a cascade-deleted region), do not emit any `defaultEntries` entry for it. `placeId` is the initial `default_entry` ID. Include even if repointed. Sort by regionId.
   - `placeReferences`: from `model.externalPlaceReferences` where `placeId` is in `deletedPlaceIds` and final model has no place with that ID; resolution always `'blocking'`, copy source/ownerId/file/path/placeId. Sort source,ownerId,file,path.
   - `layoutReferences`: compute `initialEdgeIds` = all expanded edge IDs from initial edge declarations, and `finalEdgeIds` = all expanded edge IDs from final edge declarations; `disappearedExpandedEdgeIds = initialEdgeIds \ finalEdgeIds`. `deletedPlaceIdsFinal` = deleted place IDs from `deletedPlaceIds` not re-created in final model. For every initial layout document, each node referencing `deletedPlaceIdsFinal` and each link whose `edge` is in `disappearedExpandedEdgeIds` is an impact reference. An ordinary upsert that keeps the same expanded edge ID(s) (for example changing time_cost/condition/from/to while retaining single ID, or retaining both `:forward`/`:reverse`) never creates a layout reference. Changing bidirectional true→false disappears the `:forward`/`:reverse` IDs (and creates a new single ID), so links to disappeared IDs are included. Resolve `'cleanup-in-batch'` if the final layout for that file no longer contains that node/link, else `'blocking'`. `layoutFile` repo-relative. Sort layoutFile,kind,targetId, dedupe identical layoutFile+kind+targetId.
   - `requiresConfirmation`: true if any op is `delete_node` or `delete_edge_declaration`, or a `move_item` whose source file ends deleted (`sourceDeleted`). `hasBlockingImpact` is separately true for placeReferences, blocking default/layout refs, or dangling-edge `delete_edge_declaration` suggestions.
   - `suggestedCleanupOperations`: only explicit suggestions, never applied:
     - For each blocking default entry with surviving region: find first surviving place (sorted by id) whose parent chain includes region; emit complete `upsert_region` with region's final full fields and `default_entry` set to that candidate. If no candidate skip.
     - For each blocking layout reference grouped by layout file: emit `update_layout` with `targetFile`, `layout: { removeNodePlaces: [...], removeLinkEdges: [...] }` sorted. Use node target ids that are in `deletedPlaceIdsFinal`; link target ids that are in `disappearedExpandedEdgeIds`.
     - For each `delete_node` with dangling edges due `allowEdgeCascade:false` whose declarations still exist in the final model: emit `delete_edge_declaration { sourceFile, baseId }` per declaration sorted.
     - Moves whose source file was deleted need no suggestion operation; their source deletion is explicit in the batch.
     - Sort suggestions deterministically by operation type order `delete_edge_declaration`, `upsert_region`, `update_layout`, then by target file/region id and op JSON string.

- [ ] **Step 1: Write failing operation tests**

`scripts/map-studio/operations.test.ts` top node. Build helper model:
```ts
// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { applyOperations, hasBlockingImpact, validateAndNormalizeOperations } from './operations'
import type { FileRecord, StudioDocumentModel } from '../../tools/map-studio/shared/contracts'

function rec(path: string, doc: FileRecord['doc'], lockedReason: string | null = null): FileRecord {
  return { path, kind: doc?.kind ?? 'places', originalText: '', originalHash: 'h', originalExists: true, doc, lockedReason, status: lockedReason ? 'locked' : 'clean' }
}
function demoModel(): StudioDocumentModel {
  return {
    modName: 'demo',
    files: [
      rec('maps/places/a.toml', { kind: 'places', entries: [
        { id: 'a', name: '甲', type: 'town', tags: [], parent: null, access_condition: null },
        { id: 'a_child', name: '甲子', type: 'room', tags: [], parent: 'a', access_condition: null },
      ] }),
      rec('maps/regions/r.toml', { kind: 'regions', entries: [{ id: 'r', name: '区域', type: null, tags: [], parent: null, default_entry: 'a' }] }),
      rec('maps/edges/e.toml', { kind: 'edges', entries: [{ id: 'a_c', from: 'a', to: 'a_child', time_cost: 5, bidirectional: true, condition: null, blocked_message: null }] }),
      rec('maps/layout/l.toml', { kind: 'layout', layout: { background: null, zoom_levels: 2, nodes: [{ place: 'a', x: 0, y: 0, w: 1, h: 1 }], links: [{ edge: 'a_c:forward', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }] } }),
    ],
    externalPlaceReferences: [{ source: 'meta.starting_location', ownerId: null, file: 'mods/demo/meta.toml', path: 'meta.starting_location', placeId: 'a' }],
  }
}

describe('applyOperations', () => {
  it('rejects targetFile mismatch on existing upsert and preserves id immutability', () => {
    const result = applyOperations(demoModel(), [{ op: 'upsert_place', targetFile: 'maps/places/other.toml', place: { id: 'a', name: '改', type: 'town', tags: [], parent: null, access_condition: null } }])
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues[0]).toMatchObject({ operationIndex: 0, path: 'targetFile' })
  })

  it('complete replacement clears optional fields and keeps 0 time_cost', () => {
    const result = applyOperations(demoModel(), [
      { op: 'upsert_place', targetFile: 'maps/places/a.toml', place: { id: 'a', name: '甲新', type: 'town', tags: [], parent: null, access_condition: null } },
      { op: 'upsert_edge_declaration', targetFile: 'maps/edges/e.toml', edge: { id: 'a_c', from: 'a', to: 'a_child', time_cost: 0, bidirectional: false, condition: null, blocked_message: null } },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.model.files.find((f) => f.path === 'maps/places/a.toml')?.doc).toMatchObject({ entries: [expect.objectContaining({ id: 'a', name: '甲新' })] })
      expect(result.model.files.find((f) => f.path === 'maps/edges/e.toml')?.doc).toMatchObject({ entries: [expect.objectContaining({ time_cost: 0, bidirectional: false })] })
    }
  })

  it('delete_node with allowEdgeCascade false leaves dangling edge cleanup blocking; no silent cascade', () => {
    const result = applyOperations(demoModel(), [{ op: 'delete_node', nodeId: 'a_child', childDisposition: { kind: 'reparent', parentId: null }, allowEdgeCascade: false }])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.requiresConfirmation).toBe(true)
      expect(result.impact.edges).toEqual([expect.objectContaining({ baseId: 'a_c', action: 'update' })])
      expect(result.impact.layoutReferences).toEqual([]) // edge id a_c:forward still exists (ordinary update/remaining declaration)
      expect(result.impact.suggestedCleanupOperations).toEqual([
        { op: 'delete_edge_declaration', sourceFile: 'maps/edges/e.toml', baseId: 'a_c' },
      ])
      expect(hasBlockingImpact(result.impact)).toBe(true)
      expect(result.model.files.find((f) => f.path === 'maps/layout/l.toml')?.doc).toMatchObject({ layout: { links: [{ edge: 'a_c:forward' }] } })
    }
  })

  it('ordinary edge update keeps layout links valid and creates no layout reference or blocking impact', () => {
    const result = applyOperations(demoModel(), [{ op: 'upsert_edge_declaration', targetFile: 'maps/edges/e.toml', edge: { id: 'a_c', from: 'a', to: 'a_child', time_cost: 9, bidirectional: true, condition: 'origin.id == "a"', blocked_message: null } }])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.edges).toEqual([expect.objectContaining({ baseId: 'a_c', action: 'update' })])
      expect(result.impact.layoutReferences).toEqual([])
      expect(result.impact.suggestedCleanupOperations).toEqual([])
      expect(hasBlockingImpact(result.impact)).toBe(false)
    }
  })

  it('changing bidirectional expansion makes old expanded IDs disappear and blocks layout links', () => {
    const result = applyOperations(demoModel(), [{ op: 'upsert_edge_declaration', targetFile: 'maps/edges/e.toml', edge: { id: 'a_c', from: 'a', to: 'a_child', time_cost: 5, bidirectional: false, condition: null, blocked_message: null } }])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.layoutReferences).toEqual(expect.arrayContaining([
        expect.objectContaining({ layoutFile: 'mods/demo/maps/layout/l.toml', kind: 'link', targetId: 'a_c:forward', resolution: 'blocking' }),
      ]))
      expect(result.impact.suggestedCleanupOperations).toEqual(expect.arrayContaining([
        { op: 'update_layout', targetFile: 'maps/layout/l.toml', layout: { removeLinkEdges: ['a_c:forward'] } },
      ]))
      expect(hasBlockingImpact(result.impact)).toBe(true)
    }
  })

  it('cascade-deleting a region includes descendant place IDs and never emits defaultEntry blocking for the deleted region', () => {
    const model = demoModel()
    model.files = [
      rec('maps/places/nested.toml', { kind: 'places', entries: [
        { id: 'p1', name: '一', type: 'room', tags: [], parent: 'reg', access_condition: null },
        { id: 'p2', name: '二', type: 'room', tags: [], parent: 'p1', access_condition: null },
      ] }),
      rec('maps/regions/reg.toml', { kind: 'regions', entries: [{ id: 'reg', name: '区', type: null, tags: [], parent: null, default_entry: 'p1' }] }),
      rec('maps/edges/p.toml', { kind: 'edges', entries: [{ id: 'p1p2', from: 'p1', to: 'p2', time_cost: 1, bidirectional: true, condition: null, blocked_message: null }] }),
      rec('maps/layout/l.toml', { kind: 'layout', layout: { background: null, zoom_levels: 1, nodes: [{ place: 'p1', x: 0, y: 0, w: 1, h: 1 }], links: [{ edge: 'p1p2:forward', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }] } }),
    ]
    model.externalPlaceReferences = [{ source: 'character.home_locations', ownerId: 'c1', file: 'mods/demo/characters/c.toml', path: 'character.c1.behavior.home_locations.p2', placeId: 'p2' }]
    const result = applyOperations(model, [{ op: 'delete_node', nodeId: 'reg', childDisposition: { kind: 'cascade' }, allowEdgeCascade: true }])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.nodes).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'reg', action: 'delete' }),
        expect.objectContaining({ id: 'p1', action: 'cascade-delete' }),
        expect.objectContaining({ id: 'p2', action: 'cascade-delete' }),
      ]))
      expect(result.impact.edges).toEqual([expect.objectContaining({ baseId: 'p1p2', action: 'cascade-delete' })])
      expect(result.impact.placeReferences).toEqual([expect.objectContaining({ placeId: 'p2', resolution: 'blocking' })])
      expect(result.impact.defaultEntries).toEqual([])
      expect(result.impact.layoutReferences).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: 'node', targetId: 'p1', resolution: 'blocking' }),
        expect.objectContaining({ kind: 'link', targetId: 'p1p2:forward', resolution: 'blocking' }),
      ]))
      expect(hasBlockingImpact(result.impact)).toBe(true)
    }
  })

  it('rejects case-insensitive new-file collisions', () => {
    const model = demoModel()
    model.files.push(rec('maps/places/foo.toml', { kind: 'places', entries: [] }))
    const result = applyOperations(model, [{ op: 'upsert_place', targetFile: 'maps/places/Foo.toml', place: { id: 'new_one', name: '新', type: 'room', tags: [], parent: null, access_condition: null } }])
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues[0]).toMatchObject({ path: 'targetFile', reason: expect.stringContaining('仅大小写不同') })
  })

  it('same batch can delete edges/layout refs while reporting surviving-region default entry blocking', () => {
    const result = applyOperations(demoModel(), [
      { op: 'delete_node', nodeId: 'a', childDisposition: { kind: 'cascade' }, allowEdgeCascade: true },
      { op: 'update_layout', targetFile: 'maps/layout/l.toml', layout: { removeNodePlaces: ['a'], removeLinkEdges: ['a_c:forward'] } },
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.edges[0].action).toBe('cascade-delete')
      expect(result.impact.layoutReferences.every((r) => r.resolution === 'cleanup-in-batch')).toBe(true)
      expect(result.impact.defaultEntries[0].resolution).toBe('blocking')
      expect(hasBlockingImpact(result.impact)).toBe(true)
    }
  })

  it('move last entry deletes source file and requires confirmation', () => {
    const result = applyOperations(demoModel(), [{ op: 'move_item', kind: 'place', declarationId: 'a_child', sourceFile: 'maps/places/a.toml', targetFile: 'maps/places/new.toml' }])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.impact.requiresConfirmation).toBe(true)
      expect(result.changedFiles).toContain('maps/places/a.toml')
    }
  })
})
```
Also test AI mode wrapper with `{ aiMode: true }` rejects `delete_node`, `update_layout` partial merge preserves unspecified fields, `removeNodePlaces` + patch, unknown layout id via `move_item` rejected, region endpoint rejected, locked target rejected, new file path ASCII check.

- [ ] **Step 2: Run RED**

Run: `npm run test:map-studio -- scripts/map-studio/operations.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `operations.ts`**

Implement helper cloning, entry lookup, file lookup/ensure, node ancestor/cycle checks, sequential switch, finalization, impact collection, suggestions. Use shared `OperationValidationIssue` for failures; never throw for user input. For output `ImpactReport` file fields call `toRepoPath`. Ensure no `Map`/class instances in result (plain objects/arrays).

- [ ] **Step 4: Run GREEN, typecheck, lint**

```bash
npm run test:map-studio -- scripts/map-studio/operations.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
```
Expected: 1 test file passed; typecheck/lint exit 0.

- [ ] **Step 5: Commit exact files**

```bash
git add scripts/map-studio/operations.ts scripts/map-studio/operations.test.ts
git commit -m "feat(map-studio): add operation semantics and impact analysis"
```

---

### Task 4: Stable line diff and unified diff formatter

**Files:**
- Create: `scripts/map-studio/diff.ts`
- Create: `scripts/map-studio/diff.test.ts`

**Consumes:** Task 1 `FileChangeDto` types only (optional); no other task files.

**Produces:**
- `export interface DiffLine { kind: 'context' | 'added' | 'removed'; text: string; oldLine: number | null; newLine: number | null }`
- `export function diffLines(oldText: string | null, newText: string | null): DiffLine[]`
- `export function formatUnifiedDiff(file: string, oldText: string | null, newText: string | null): string`
- `export function countChangedLines(diff: readonly DiffLine[]): { added: number; removed: number }`

**Algorithm:** split text into lines without line terminators (`\r\n`/`\n` normalized for diff only; preserve whether each side ends with newline). Trim common prefix/suffix; compute LCS on the middle with dynamic programming and deterministic tie-break preferring shorter old side first (stable). Generate ops; group into unified hunks with 3 lines context; header `--- a/<file>` / `+++ b/<file>` for modified, `--- /dev/null` for added (`oldText === null`), `+++ /dev/null` for deleted (`newText === null`); hunk header `@@ -oldStart,oldCount +newStart,newCount @@`; append `\ No newline at end of file` marker when a side lacks trailing newline. Empty old/new both null → `''`. CRLF old lines show without `\r` (diff only).

- [ ] **Step 1: Write failing diff tests**

```ts
// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { diffLines, formatUnifiedDiff } from './diff'

describe('diffLines', () => {
  it('is stable and reports line numbers for edits', () => {
    const diff = diffLines('a\nb\nc\n', 'a\nB\nc\n')
    expect(diff).toEqual([
      { kind: 'context', text: 'a', oldLine: 1, newLine: 1 },
      { kind: 'removed', text: 'b', oldLine: 2, newLine: null },
      { kind: 'added', text: 'B', oldLine: null, newLine: 2 },
      { kind: 'context', text: 'c', oldLine: 3, newLine: 3 },
    ])
    expect(diffLines('a\nb\nc\n', 'a\nB\nc\n')).toEqual(diff)
  })

  it('handles added and deleted files', () => {
    expect(formatUnifiedDiff('mods/demo/maps/places/a.toml', null, 'x\ny\n')).toContain('--- /dev/null')
    expect(formatUnifiedDiff('mods/demo/maps/places/a.toml', 'x\n', null)).toContain('+++ /dev/null')
  })

  it('emits hunk headers and no-newline markers', () => {
    const text = formatUnifiedDiff('mods/demo/maps/places/a.toml', 'a\nb', 'a\nc')
    expect(text).toContain('@@ -1,2 +1,2 @@')
    expect(text).toContain('-b')
    expect(text).toContain('+c')
    expect(text).toContain('\\ No newline at end of file')
  })
})
```

- [ ] **Step 2: Run RED**

Run: `npm run test:map-studio -- scripts/map-studio/diff.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `diff.ts`**

Implement prefix/suffix trimming, LCS DP with `Uint32Array` rows, deterministic backtrack, hunk grouping (3 context lines, merge hunks if gap <= 6), unified formatter. No external packages.

- [ ] **Step 4: Run GREEN, typecheck, lint**

```bash
npm run test:map-studio -- scripts/map-studio/diff.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
```
Expected: PASS; typecheck/lint exit 0.

- [ ] **Step 5: Commit exact files**

```bash
git add scripts/map-studio/diff.ts scripts/map-studio/diff.test.ts
git commit -m "feat(map-studio): add stable unified diff"
```

---

### Task 5: Frontend pure view models, deterministic layout, and formatters

**Files:**
- Create: `tools/map-studio/src/utils/graph-layout.ts`
- Create: `tools/map-studio/src/utils/graph-layout.test.ts`
- Create: `tools/map-studio/src/utils/graph-view.ts`
- Create: `tools/map-studio/src/utils/graph-view.test.ts`
- Create: `tools/map-studio/src/utils/format.ts`
- Create: `tools/map-studio/src/utils/format.test.ts`

**Consumes:** Task 1 contracts only (`ModWorkspaceDto`, `CompiledNodeDto`, `CompiledEdgeDto`, `LayoutDto`, `RouteResultDto`, `ImpactReport`, types). Import from `../../shared/contracts` (relative).

**Produces (exact signatures consumed by Tasks 9, 10, 11, 12):**
- `graph-layout.ts`:
  - `export interface GraphLayoutNode { id: string; kind: 'place' | 'region'; parent: string | null }`
  - `export interface GraphLayoutEdge { from: string; to: string }`
  - `export interface LayoutBox { x: number; y: number; w: number; h: number }`
  - `export interface GraphLayoutInput { nodes: readonly GraphLayoutNode[]; edges: readonly GraphLayoutEdge[]; existing?: readonly LayoutDto[]; iterations?: number }`
  - `export function computeDeterministicLayout(input: GraphLayoutInput): Record<string, LayoutBox>`
  - `export function buildLayoutPatchNodes(boxes: Record<string, LayoutBox>): { place: string; x: number; y: number; w: number; h: number }[]`
- `graph-view.ts`:
  - `export type ViewScope = { kind: 'world' } | { kind: 'node'; id: string }`
  - `export interface GraphNodeView { id: string; kind: 'place' | 'region'; name: string; type: string | null; parent: string | null; tags: string[]; isExternal: boolean; isEntry: boolean; isLocked: boolean; isAggregate: boolean; internalPlaceCount?: number }`
  - `export interface GraphEdgeView { id: string; baseId: string; from: string; to: string; timeCost: number; condition: string | null; blockedMessage: string | null; kind: 'real' | 'aggregate'; aggregateCount: number; editable: boolean; edgeGroup: 'curated' | 'edge' | 'other' }`
  - `export interface GraphView { scope: ViewScope; breadcrumb: { id: string; name: string; kind: 'place' | 'region' }[]; nodes: GraphNodeView[]; edges: GraphEdgeView[]; scopeAnchorId: string | null }`
  - `export function buildGraphView(workspace: ModWorkspaceDto, scopeId: string | null): GraphView`
  - `export interface RouteHighlight { highlightedNodeIds: string[]; highlightedEdgeIds: string[]; obstacleEdgeIds: string[]; activeLegEdgeId: string | null }`
  - `export function routeHighlight(result: RouteResultDto | null, activeLegEdgeId?: string | null): RouteHighlight`
  - `export function edgeScopeTarget(workspace: ModWorkspaceDto, edgeId: string): string | null` (returns `from` place id)
  - `export function edgeGroupOf(edgeId: string): 'curated' | 'edge' | 'other'` (checks `curated_` prefix first, then `edge_`; otherwise 'other'; this is a view label only, never a schema field)
- `format.ts`:
  - `export type ConditionTemplate = { id: string; label: string; expression: string; hint: string }`
  - `export const CONDITION_TEMPLATES: readonly ConditionTemplate[]` containing these concrete entries: faction (`traveler.factions.gumu != false`, hint `势力 rank 必须是非空字符串；缺失或 false 表示无势力`), time (`game.time.hour >= 20`), player (`player.talents.fly == 1`), origin tag (`origin.tags.public == true`), destination tag (`destination.tags.public == true`), id (`traveler.id == "player"`), and access (`traveler.talents.key >= 1`).
  - `export const TIME_PRESETS: readonly { label: string; value: number | null }[]` (`默认耗时` null, 5, 15, 30, 120 minutes)
  - `export function formatTimeCost(value: number | null, defaultCost?: number): string` (`null` → `默认耗时` + optional `(N 分钟)`; `0` → `0 分钟`; otherwise `N 分钟`)
  - `export function formatFileStatus(status: 'clean'|'modified'|'added'|'deleted'|'locked'): string`
  - `export function formatImpactAction(action: 'update'|'delete'|'reparent'|'cascade-delete'): string`
  - `export function formatRouteReason(reason: 'invalid_origin'|'invalid_target'|'no_route' | undefined): string`
  - `export function formatDiagnosticCategory(category: DiagnosticCategory): string`
  - `export function formatEdgeLabel(edgeId: string): string`
  - `export function conditionTemplateById(id: string): ConditionTemplate | undefined`

**Layout algorithm:** Sort nodes by id. Existing layout priority: iterate `existing` sorted by id, copy node boxes for matching places (first layout wins for duplicates). For remaining nodes, deterministic seeded PRNG (mulberry32 with constant seed `0x9e3779b9`), initial positions by parent depth (layers) with stable index jitter; run fixed 80 iterations of spring attraction along edges and pairwise repulsion; clamp normalized canvas `[0.02, 0.96]` with node size default `w=0.18,h=0.08` (existing sizes preserved); quantize output to 6 decimals; iterate nodes/edges sorted by id. Same input always gives byte-identical JSON. Existing layout nodes are anchors (not moved by force iterations). Tests assert two calls deep-equal, existing coords win, nodes stable.

**Aggregate world view rules:** In `buildGraphView(workspace, null)`: top-level places (`parent === null`) are place nodes; regions with `parent === null` become aggregate nodes with `isAggregate: true`, `internalPlaceCount` = recursive count of places whose parent chain includes that region (dedupe places). Every compiled edge maps endpoints to their top-level bucket: if a place's top ancestor is a region use the region id, otherwise the top-level place id; if two endpoints have the same bucket ignore; otherwise create an aggregate edge keyed by sorted bucket pair `[min,max]`, stable edge id `aggregate:${min}->${max}`, `from=min,to=max`, `aggregateCount=count`, `editable:false`, `kind:'aggregate'`, `timeCost=sum of mapped edge time costs` (label shows count). Sort `nodes` by kind (place before region) then id; world with no nodes returns empty arrays. For node scope `scopeId`: if the id is missing from compiled nodes, fall back to world. Breadcrumb = ancestors root→self (walk `parent` chain with cycle guard); empty for world. Subtree = self and all descendants via parent chain. Included concrete place nodes = compiled places in subtree, plus external places adjacent by compiled edges to/from any included place (one hop outside) marked `isExternal:true`; regions inside the subtree are represented by their concrete places in node scope (world view alone shows region aggregate cards). For a place scope with no descendants, the included place is self and external neighbors come from real edges. `isEntry` is true when a place equals a region's `default_entry` and that region is the scope or an ancestor in the scope subtree. Real edges: compiled edges where both endpoints are included concrete places and at least one endpoint is in the subtree; `kind:'real'`, `editable:true`, `baseId=declarationId`, `aggregateCount:1`. Route highlighting is applied separately through `routeHighlight`, not inside `buildGraphView`.

- [ ] **Step 1: Write failing tests**

`graph-layout.test.ts` (no env header needed; pure):
```ts
import { describe, expect, it } from 'vitest'
import { computeDeterministicLayout } from './graph-layout'

describe('computeDeterministicLayout', () => {
  it('is deterministic and prefers saved layout coordinates', () => {
    const input = { nodes: [{ id: 'b', kind: 'place' as const, parent: null }, { id: 'a', kind: 'place' as const, parent: null }], edges: [{ from: 'a', to: 'b' }] }
    const first = computeDeterministicLayout(input)
    expect(computeDeterministicLayout(input)).toEqual(first)
    const withExisting = computeDeterministicLayout({ ...input, existing: [{ id: 'l', file: 'mods/demo/maps/layout/l.toml', zoomLevels: 1, nodes: [{ place: 'a', x: 0.25, y: 0.5, w: 0.1, h: 0.2 }], links: [] }] })
    expect(withExisting.a).toEqual({ x: 0.25, y: 0.5, w: 0.1, h: 0.2 })
  })
})
```
`graph-view.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { buildGraphView, edgeGroupOf, routeHighlight } from './graph-view'
import type { ModWorkspaceDto } from '../../shared/contracts'
// build minimal workspace fixture with two top-level regions, places, compiled edges; assert:
// - world nodes include region aggregate cards with internalPlaceCount
// - aggregate edges deduped by unordered region pair with aggregateCount and editable:false
// - scope 'r1' shows descendant places, default entry isEntry, external neighbor isExternal, real edges only
// - route highlight sets edge/node ids and obstacles
// - curated_ and edge_ are labels only: edgeGroupOf('curated_x') === 'curated', edgeGroupOf('edge_x') === 'edge'
```
`format.test.ts` asserts Chinese labels, `TIME_PRESETS`, faction hint mentions 非空字符串/false, `formatTimeCost(null)` not `0 分钟`, status/impact/route reason labels.

- [ ] **Step 2: Run RED**

Run: `npm run test:map-studio -- tools/map-studio/src/utils/graph-layout.test.ts tools/map-studio/src/utils/graph-view.test.ts tools/map-studio/src/utils/format.test.ts`
Expected: FAIL module not found.

- [ ] **Step 3: Implement three utils**

Include a small mulberry32 PRNG with fixed seed; no `Math.random`, no `Date.now`. Use only shared contract types. Do not import Vue/Pinia/DOM.

- [ ] **Step 4: Run GREEN, typecheck, lint**

```bash
npm run test:map-studio -- tools/map-studio/src/utils/graph-layout.test.ts tools/map-studio/src/utils/graph-view.test.ts tools/map-studio/src/utils/format.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
```
Expected: PASS; typecheck/lint exit 0.

- [ ] **Step 5: Commit exact files**

```bash
git add tools/map-studio/src/utils/graph-layout.ts tools/map-studio/src/utils/graph-layout.test.ts tools/map-studio/src/utils/graph-view.ts tools/map-studio/src/utils/graph-view.test.ts tools/map-studio/src/utils/format.ts tools/map-studio/src/utils/format.test.ts
git commit -m "feat(map-studio): add deterministic graph layout and view models"
```

---

### Task 6: Preview store, atomic write transaction, HTTP API security, server lifecycle, and CLI

**Files (all new; Task 6 owns them):**
- Create: `scripts/map-studio/preview-store.ts`
- Create: `scripts/map-studio/preview-store.test.ts`
- Create: `scripts/map-studio/write-transaction.ts`
- Create: `scripts/map-studio/write-transaction.test.ts`
- Create: `scripts/map-studio/http-api.ts`
- Create: `scripts/map-studio/http-api.test.ts`
- Create: `scripts/map-studio/server.ts`
- Create: `scripts/map-studio/server.test.ts`
- Create: `scripts/map-studio/cli.ts`
- Create: `scripts/map-studio/cli.test.ts`
- Create: `scripts/map-studio.mjs`

**Consumes:** Task 1 contracts/route registrar including `toJsonValue`; Task 2 `loadModWorkspace`, `discoverMods`, `createInputManifest`, `compareManifests`, `sha256Hex`, `buildCandidateTomlMap`, `validateCandidateMap`, types; Task 3 `validateAndNormalizeOperations`, `applyOperations`, `hasBlockingImpact`; Task 4 `formatUnifiedDiff`. Do not import route-service/AI modules (Wave C parallel); wire extra handlers through `extraHandlers`.

**API error details rule (global for Task 6/Task 7/Task 8):** every `apiError(...)` call must pass a real `JsonValue`; never pass interface DTOs such as `DiagnosticDto[]`, `OperationValidationIssue`, `AiParseErrorDetails`, or other named interfaces directly. Wrap details at the boundary with `toJsonValue(...)` from `shared/contracts`, for example `apiError('validation_failed', message, toJsonValue({ diagnostics }))`, `apiError('invalid_operations', message, toJsonValue(firstIssue))`, `apiError('invalid_ai_format', message, toJsonValue(parseDetails))`, and `apiError('conflict', message, toJsonValue({ conflictFiles }))`.

**Produces (signatures consumed by Tasks 7, 8, 12):**
- `preview-store.ts`:
  - `export interface PreparedFileEntry { logicalPath: string; repoFile: string; status: 'added'|'modified'|'deleted'; oldText: string | null; newText: string | null; newBytes: Buffer | null; existed: boolean; canonicalized: boolean }`
  - `export interface PreviewSnapshotInput { modName: string; operations: Operation[]; label: string | null; manifest: InputManifest; fileEntries: PreparedFileEntry[]; summary: PreviewSummary; impact: ImpactReport; diagnostics: DiagnosticDto[]; files: FileChangeDto[] }`
  - `export interface PreviewSnapshot extends PreviewSnapshotInput { previewId: string; createdAt: number; expiresAt: number }`
  - `export class PreviewStore { #clock: () => number; #ttlMs: number; #snapshots: Map<string, PreviewSnapshot>; constructor(clock: () => number, ttlMs?: number); create(input: PreviewSnapshotInput): { previewId: string; expiresAt: number }; consume(previewId: string): PreviewSnapshot | null; size(): number }` (explicit field declarations and assignments in the constructor body; no parameter properties)
- `write-transaction.ts`:
  - `export interface StudioFileHandle { write(data: Buffer): Promise<void>; sync(): Promise<void>; close(): Promise<void> }`
  - `export interface StudioFs { lstat(path: string): Promise<{ isSymbolicLink(): boolean; isDirectory(): boolean; isFile(): boolean }>; realpath(path: string): Promise<string>; readFile(path: string): Promise<Buffer>; writeFile(path: string, data: Buffer | Uint8Array | string, options?: { flag?: string }): Promise<void>; mkdir(path: string, options?: { recursive?: boolean }): Promise<void>; rename(oldPath: string, newPath: string): Promise<void>; unlink(path: string): Promise<void>; rmdir(path: string): Promise<void>; openWrite(path: string): Promise<StudioFileHandle>; tmpdir(): string; rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void> }`
  - `export const defaultStudioFs: StudioFs`
  - `export class ModMutex { run<T>(modName: string, task: () => Promise<T>): Promise<T> }`
  - `export interface WriteTransactionInput { rootDir: string; modName: string; manifest: InputManifest; entries: readonly PreparedFileEntry[]; fs?: StudioFs; clock: () => number; log?: ApplyLog }`
  - `export interface WriteSuccess { ok: true; appliedAt: number; backupId: string; logId: string; files: AppliedFileDto[]; manifest: InputManifest }`
  - `export type WriteTransactionResult = WriteSuccess | { ok: false; kind: 'conflict'; conflictFiles: string[] } | { ok: false; kind: 'write_failed'; message: string; backupId: string; logId: string; originalError: string; rollbackErrors: { file: string; reason: string }[] }`
  - `export function applyWriteTransaction(input: WriteTransactionInput): Promise<WriteTransactionResult>`
  - `export interface ApplyLogEntry { logId: string; modName: string; appliedAt: number; backupId: string; files: AppliedFileDto[] }`
  - `export class ApplyLog { add(entry: ApplyLogEntry): void; list(): readonly ApplyLogEntry[] }` (ring buffer max 50)
- `http-api.ts`:
  - `export interface StudioApiContext { rootDir: string; token: string; port: number; clock: () => number; fs?: StudioFs; previewStore?: PreviewStore; mutex?: ModMutex; log?: ApplyLog; extraHandlers?: readonly StudioRouteRegistrarFactory[] }`
  - `export interface StudioHttpHandler { handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> }`
  - `export function createStudioHttpHandler(context: StudioApiContext): StudioHttpHandler` — returns `handle` true when handled (all `/api` paths, including errors); false for non-API paths.
  - `export function sendJson(res: ServerResponse, status: number, body: object): void` (sets `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`, no CORS headers)
  - `export function readStrictJsonBody(req: IncomingMessage, limitBytes?: number): Promise<{ ok: true; text: string; value: unknown } | { ok: false; status: 400 | 413; code: ApiErrorCode; message: string; details?: JsonValue }>`
- `server.ts`:
  - `export interface StudioViteServer { middlewares(req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void): void; transformIndexHtml(url: string, html: string): Promise<string>; close(): Promise<void> }`
  - `export interface StudioViteModule { createServer(options: Record<string, unknown>): Promise<StudioViteServer> }`
  - `export interface StudioServerOptions { rootDir: string; port?: number; openBrowser?: boolean; vite?: StudioViteModule; extraHandlers?: readonly StudioRouteRegistrarFactory[]; fs?: StudioFs; clock?: () => number }`
  - `export interface StudioServerHandle { url: string; port: number; token: string; close(): Promise<void> }`
  - `export async function startStudioServer(options: StudioServerOptions): Promise<StudioServerHandle>`
  - `export async function createStudioServer(options: StudioServerOptions & { now?: () => number }): Promise<StudioServerHandle>` (explicit fields/no parameter properties where classes exist; alias resolving `clock ?? now ?? Date.now`)
- `cli.ts`:
  - imports `type { StudioServerHandle, StudioViteModule }` from `./server` and `import { createStudioServer as createServerCore, startStudioServer } from './server'`
  - `export interface MapStudioCliOptions { rootDir: string; port?: number; openBrowser?: boolean; now?: () => number; stdout?: (line: string) => void; stderr?: (line: string) => void; vite?: StudioViteModule; extraHandlers?: readonly StudioRouteRegistrarFactory[]; fs?: StudioFs; clock?: () => number }`
  - `export async function runMapStudioCli(argv: string[], options: MapStudioCliOptions): Promise<StudioServerHandle>` (flags `--port <n>`, `--no-open`, `--root <dir>`; default port 5180, openBrowser true; invalid args print usage to stderr and throw `Error('invalid arguments')`)
  - `export async function createStudioServer(options: MapStudioCliOptions & { rootDir: string }): Promise<StudioServerHandle>` (forwards to `createServerCore` with `clock: options.clock ?? options.now`, passes through `vite`, `extraHandlers`, `fs`; Task 12 adds `studioFeatureRoutes` into `extraHandlers` here)
- `scripts/map-studio.mjs`: ESM entry exporting **both** `createStudioServer(options)` (spec §2 entry factory; options `{ rootDir, port, openBrowser, now, vite?, fs?, extraHandlers? }`) and CLI `main()`. It uses a Vite SSR loader (`createServer({ configFile:false, root: rootDir, server:{middlewareMode:true}, appType:'custom', logLevel:'silent' })` + `ssrLoadModule('/scripts/map-studio/cli.ts')`, closing the loader only after the cli module is loaded and server factory invoked/started); `createStudioServer` calls the loaded `cli.ts` `createStudioServer` with the merged options and returns its handle (loader closes in `finally` after handle is created; the server's own Vite/handle remains open). When run directly as main, loads `cli.ts`, calls `runMapStudioCli(process.argv.slice(2), { rootDir: process.cwd() })`, prints the returned URL (never token), installs SIGINT/SIGTERM handlers that await `handle.close()`, catches errors to stderr + exitCode 1. Importing the module for tests must not start a server.

**Preview/build behavior inside `http-api.ts`:**
- Route table registered in one `StudioRouteRegistrar` implementation:
  - `GET /api/studio/bootstrap`
  - `GET /api/studio/mods/:mod`
  - `POST /api/studio/mods/:mod/preview`
  - `POST /api/studio/mods/:mod/apply`
  - plus factories `extraHandlers` invoked as `factory(registrar, { rootDir, clock })`.
  - No `/reload`, no `/generate-docs`; unknown route returns 404 `not_found` (after security checks for `/api/*`).
- Bootstrap behavior: `discoverMods(rootDir)`; read `<rootDir>/era-engine.config.toml` with root `@iarna/toml` parse when present; take `active_mod` only if a non-empty string exact-matching a discovered mod name, otherwise fall back to the first discovered mod's `modName` or `null`. Return `{ ok:true, activeMod, mods, session: { apiVersion:1, port: context.port, boundHost:'127.0.0.1' } }`; never include token. Missing/invalid config file falls back without throwing.
- Unexpected registered-handler errors: every core and extra handler call from the dispatcher is wrapped in `try/catch`; on throw, log the error stack/absolute paths only to server `console.error`, and return `sendJson(res, 500, apiError('internal_error', '服务内部错误'))` with no stack/path/request body. This boundary applies to route and AI handlers too.
- Core preview handler:
  1. Validate strict request object (`operations` array required; `label` optional string; `confirmImpact` optional boolean; unknown top-level keys reject 422 `invalid_operations` with `apiError('invalid_operations', message, toJsonValue({ path, reason }))`). Validate/normalize operations with `validateAndNormalizeOperations`; shape errors → 422 `invalid_operations` via `apiError('invalid_operations', message, toJsonValue(firstIssue), suggestions)` where `firstIssue` is `OperationValidationIssue`, `toJsonValue(firstIssue)` is the boundary conversion; message summarizes count, suggestions = all issue reasons (dedup, max 20).
  2. Discover mod exact match (from `discoverMods(rootDir)`), unknown mod → 404; load workspace fresh from disk with `clock` and options? workspace validation uses defaults; semantic apply uses `workspace.model`. No workspace cache.
  3. `applyOperations(workspace.model, ops)` failure → 422 `invalid_operations` with `apiError('invalid_operations', message, toJsonValue(firstIssue))`; message summary.
  4. Build candidate TOML with `buildCandidateTomlMap({ modName, files: result.model.files, baseRawTomlMap: workspace.rawTomlMap })`; if `!ok` → 422 `validation_failed` with `apiError('validation_failed', '候选 TOML 回读失败', toJsonValue({ file: first.file, path: first.path, reason: first.message }))` from first diagnostic (never read a nonexistent `DiagnosticDto.reason`, and never pass the `DiagnosticDto` interface directly as `details`).
  5. `validateCandidateMap({ modName, rawTomlMap: candidate.rawTomlMap, defaultEdgeTimeCost: workspace.defaultEdgeTimeCost, placeReferences: workspace.placeReferences, options: workspace.validationOptions })`; preview diagnostics = candidate diagnostics **plus** workspace meta diagnostics (`category: 'meta'`, e.g. `meta_id_mismatch`), deduped by `severity|category|file|path|message` and stable-sorted (`error` before `warning`, then category,file,path,message). This intentionally keeps meta diagnostics visible in preview even though meta is read-only input.
  6. Build `PreparedFileEntry[]` for changed files from `result.changedFiles`: status from final record; `oldText = final status === 'added' ? null : originalText`; `newText = final status === 'deleted' ? null : candidate.textByLogicalPath[logical]` (for added/modified); `newBytes = newText === null ? null : Buffer.from(newText,'utf8')`; `existed = final status !== 'added'`; `repoFile = toRepoPath`; `canonicalized = final status === 'added' || (status === 'modified' && serialized text differs from originalText)`. `FileChangeDto` exact null semantics: added → `oldText:null, oldSha256:null, newText, newSha256=sha256Hex(newBytes)`; modified → `oldText:originalText, oldSha256=record.originalHash, newText, newSha256=sha256Hex(newBytes)`; deleted → `oldText:originalText, oldSha256=record.originalHash, newText:null, newSha256:null`. Never use `sha256('')` as a non-null DTO hash for added files. `unifiedDiff = formatUnifiedDiff(repoFile, oldText, newText)`.
  7. Preview manifest = `workspace.manifest` plus expected-absent entries for every added file path (`{ file: repoFile, sha256: null }`), sorted; keep existing files/directories as-is. (Use pure merge helper in `http-api.ts`.)
  8. `requiresConfirmation` state: if `(result.impact.requiresConfirmation || hasBlockingImpact(result.impact)) && request.confirmImpact !== true` → return `ImpactRequiredResponse` (`diagnostics` included, `previewId:null`), do not create token. If `request.confirmImpact === true && hasBlockingImpact(result.impact)` → also return `ImpactRequiredResponse` with impact.suggestedCleanupOperations; never silently add ops. Only ready when no confirmation needed or confirmed with no blocking impact.
  9. Summary counts operations, added/modified/deleted entries, error/warning counts from diagnostics. Create snapshot via `PreviewStore.create` with prepared entries, file changes, manifest, label, impact, diagnostics, summary. Return `PreviewReadyResponse` with `ok:true,status:'ready',previewId,expiresAt,label,operations,summary,impact,files,diagnostics,manifest`.
- Apply handler:
  1. Validate body exact `{ previewId: string }` nonempty; failure 422 `validation_failed` via `apiError('validation_failed', message, toJsonValue({ path: 'previewId', reason }))`.
  2. `const snapshot = previewStore.consume(previewId)` immediately (atomic, deletes even if later 409/422/500). If null → 409 `preview_unavailable` via `apiError('preview_unavailable', ...)`. This happens before mutex.
  3. `await mutex.run(snapshot.modName, async () => { ... })`: first re-read the current manifest with `createInputManifest(rootDir, snapshot.modName, { expectedAbsentFiles: snapshot.fileEntries.filter((e) => !e.existed).map((e) => e.repoFile) })` and compare against `snapshot.manifest`; any difference → 409 `apiError('conflict', message, toJsonValue({ conflictFiles }))` before any write; then check `snapshot.diagnostics.some(d=>d.severity==='error')` → 422 `apiError('validation_failed', message, toJsonValue({ diagnostics: snapshot.diagnostics }))`; then call `applyWriteTransaction({ rootDir, modName, manifest: snapshot.manifest, entries: snapshot.fileEntries, fs, clock, log })` (it repeats the manifest check under the lock as a defense); write_failed → 500 `apiError('internal_error', message, toJsonValue({ originalError, rollbackErrors }))` (response does not include backup path or absolute paths; server logs full stack); success → `loadModWorkspace(rootDir, modName, { clock })` fresh and return `ApplyResponse` with `appliedAt`, `files`, `backupId`, `logId`, `manifest` (post-write), `workspace: fresh.workspace`.
  4. Candidate error 422 uses `apiError('validation_failed', message, toJsonValue({ diagnostics: snapshot.diagnostics }))` exactly; no raw `DiagnosticDto[]` as `JsonValue`.
- HTTP security gate for `/api/*` (and Host/Origin for all HTTP requests in server):
  - Host header must equal `127.0.0.1:${port}` or `localhost:${port}` exactly (no trailing dot, no IPv6, no missing port); invalid → 403 `forbidden`.
  - If `Origin` header present, must equal `http://${hostHeader}` where hostHeader is the exact accepted Host value; otherwise 403 `forbidden`. Missing Origin allowed. No `Access-Control-*` headers; `OPTIONS` → 403 `forbidden`.
  - Token: header `x-map-studio-token` is the literal token string (no base64 decoding). `expected = Buffer.from(context.token, 'utf8')`, `actual = Buffer.from(headerValue, 'utf8')`; if the header is missing/array or `actual.length !== expected.length` or `!crypto.timingSafeEqual(actual, expected)` → 403 `forbidden`. Token never logged/in URL/JSON.
  - Method/path: URL parse with `new URL(req.url ?? '/', 'http://127.0.0.1')`; `/api`/`/api/*` handled. Only `GET` and `POST` are supported methods. `OPTIONS` → 403 `forbidden` (no CORS/preflight handling). Any other method (`PUT`, `DELETE`, `PATCH`, `HEAD`) → 404 `not_found` without reading/parsing the request body. GET ignores body. POST requires `Content-Type` media type exactly `application/json` with optional parameter `charset=utf-8` (case-insensitive charset value, no other parameters); invalid → 400 `bad_request`. Strict body streaming limit 5 * 1024 * 1024 bytes: accumulate chunks manually (`req.on('data')`), count bytes; when the cap is exceeded immediately remove data listeners, `req.pause()`, send 413 `payload_too_large` with `Connection: close`, and after response finish call `req.destroy()` so no further bytes are drained; never trust `Content-Length` and never echo body. Parse JSON with `parseStrictJson(text)`; invalid JSON or trailing content → 400 `apiError('bad_request', message, toJsonValue({ line, column, offset }))` (no raw source text echo). Empty body for POST is invalid JSON (400 with offset 0).
  - Path param decode once via `decodeURIComponent(segment)`; malformed encoding → 400; modName must exact match discovered directory names. Param paths route pattern matching uses literal segments + `:param`; exact segment count. Unknown API route → 404. All error responses sanitized; server logs may include stack (use `console.error` only server side).
- Write transaction details:
  - Before any write: validate safe logical paths; compute target under `rootDir/mods/<modName>/<logicalPath>`; verify `path.relative(rootDir, target)` and `path.relative(modRoot, target)` are non-empty, no `..` prefix, not absolute; verify mod name has no separators; verify every existing ancestor from root→target with `lstat` is not symlink and `realpath` remains inside `realpath(rootDir)` and `realpath(modMapsRoot)`; reject symlinks/junctions; error messages use repo/logical paths only. Resolve nearest existing ancestor for new files. Defense-in-depth case-insensitive collision preflight: list existing map file paths under scanned map directories (`maps/places,regions,edges,layout` recursively) and if any entry's logical path lowercased matches an existing different-case path, return `{ kind:'conflict', conflictFiles:[repoExisting] }` before backup/write.
  - Verify manifest inside transaction: actual = `createInputManifest(rootDir, modName, { expectedAbsentFiles: entries.filter(added).map(repoFile) })`; `compareManifests(manifest, actual)`; non-empty → conflict without writing.
  - Create backup dir `path.join(fs.tmpdir(), 'map-studio', backupId)` (`backupId = crypto.randomBytes(16).toString('base64url')`); write `meta.json` with logical/repo paths only (no abs), original bytes for each existing write/delete target at time after manifest verify (read with fs; added files recorded `existed:false`). If backup fails before target mutation → return write_failed (no rollback entries; originalError sanitized).
  - Process entries in stable order: writes/adds first, then deletes. For each write: create needed parent dirs (track created dirs); **immediately before rename** re-validate the target path: if target exists, `lstat(target)` must not be a symlink, and `realpath(target)` plus `realpath(parentDir)` must remain inside `realpath(rootDir)` and `realpath(modMapsRoot)` (reject symlink/junction swap); write temp file in the same directory named `.map-studio-${randomHex}.tmp` (never ends with `.toml`), fsync via `openWrite` + `write` + `sync` + `close`, rename temp over target; fsync parent dir best-effort (ignore unsupported errors). For delete: verify `lstat(target)` not symlink and `realpath(target)` containment, then `unlink`. Track completed mutations (type, repoFile, existed, originalBytes, createdDirs). Remove temp file on any failure if still present.
  - On failure: rollback completed mutations in reverse order: added files unlink; modified/deleted restore original bytes via temp+fsync+rename and delete created temp; remove newly created empty dirs deepest-first with rmdir catching ENOTEMPTY; keep backup always (spec retains backup). Collect rollback errors `{ file: repoFile, reason: sanitized }`; return `write_failed` with `originalError` sanitized and `rollbackErrors` even if non-empty. Never throw away original error.
  - Success: post manifest = `createInputManifest(rootDir, modName)`; files AppliedFileDto sorted: status, sha256 of new bytes for add/modify, null for delete; `appliedAt=clock()`, `logId=randomBytes(12).base64url`; `ApplyLog.add` keeps last 50; return.
- Server lifecycle:
  - Generate token `crypto.randomBytes(32).toString('base64url')` at start; never print.
  - Create Vite server via `options.vite ?? defaultViteModule`. In `server.ts` explicitly adapt the real Vite module instead of assigning it directly to the `Record<string, unknown>` option signature:
    ```ts
    import { createServer as createViteServer, type InlineConfig } from 'vite'

    const defaultViteModule: StudioViteModule = {
      createServer: async (options) => {
        const server = await createViteServer(options as InlineConfig)
        return {
          middlewares: (req, res, next) => server.middlewares(req, res, next),
          transformIndexHtml: (url, html) => server.transformIndexHtml(url, html) as Promise<string>,
          close: () => server.close(),
        }
      },
    }
    ```
    Call `(options.vite ?? defaultViteModule).createServer({ configFile: path.join(rootDir,'tools/map-studio/vite.config.ts'), root: path.join(rootDir,'tools/map-studio'), appType:'custom', logLevel:'silent', server: { middlewareMode: true, hmr: false }, plugins: [tokenPlugin(token)] })`; `tokenPlugin.transformIndexHtml(html)` inserts `<meta name="map-studio-token" content="${token}">` into `<head>` (escape attribute though base64url safe). Use `vite.transformIndexHtml('/', html)` when serving HTML.
  - Port binding: default 5180; attempt candidate `port + offset` for offsets 0..49 using Node `http.createServer` + `listen(port, '127.0.0.1')`; `EADDRINUSE` retry next; `port: 0` binds once random. Create/assign HTTP handler after actual port known (const `let apiHandler`), so API context gets actual port. On listening resolve actual port from `server.address()`.
  - HTTP request handler: enforce Host/Origin for every request (403 for disallowed; JSON error envelope for `/api/*`, plain status for static); if path `/api` or starts `/api/` call `apiHandler.handle` and return; if `/` or `/index.html` read `tools/map-studio/index.html`, `vite.transformIndexHtml`, send HTML with `Cache-Control: no-store`; otherwise static/module guard: reject NUL/backslash, reject prefixes `/mods`, `/scripts`, `/.git`, reject `/@fs` unless normalized target realpath inside studioRoot; allow Vite-transformed `/src/**`, `/shared/**`, `/@vite/**`, `/@id/**`, `/node_modules/.vite/**` and static files under studioRoot inside root; call `vite.middlewares(req,res,next)`; if next error/no response 404. Never serve raw files outside `tools/map-studio`; directory index only custom HTML path.
  - Open browser best-effort when `openBrowser !== false`: win32 `cmd /c start "" <url>`, darwin `open <url>`, linux `xdg-open <url>` with `spawn(...,{detached:true,stdio:'ignore'}).unref()`, swallow errors. URL `http://127.0.0.1:${port}`.
  - `close()` closes HTTP server then Vite server (both awaited, tolerate already closed); return `{url,port,token,close}`. `scripts/map-studio.mjs` loads `cli.ts` with Vite SSR loader (`createServer` with `configFile:false, server:{middlewareMode:true}, appType:'custom', logLevel:'silent'`), calls `runMapStudioCli`, catches errors to stderr/exitCode 1, installs signal handlers calling `handle.close()`; closes loader after handle returned.

- [ ] **Step 1: Write failing `preview-store.test.ts`**

```ts
// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { PreviewStore } from './preview-store'
import type { PreviewSnapshotInput } from './preview-store'

const input: PreviewSnapshotInput = {
  modName: 'demo', operations: [], label: null,
  manifest: { files: [], directories: [] }, fileEntries: [], summary: { operationCount: 0, addedFiles: 0, modifiedFiles: 0, deletedFiles: 0, errorCount: 0, warningCount: 0 },
  impact: { nodes: [], edges: [], defaultEntries: [], placeReferences: [], layoutReferences: [], requiresConfirmation: false, suggestedCleanupOperations: [] },
  diagnostics: [], files: [],
}

describe('PreviewStore', () => {
  it('issues single-use, unguessable, clock-expiring tokens', () => {
    let now = 1000
    const store = new PreviewStore(() => now)
    const a = store.create(input)
    const b = store.create(input)
    expect(a.previewId).not.toBe(b.previewId)
    expect(a.expiresAt).toBe(601_000)
    expect(store.consume(a.previewId)?.modName).toBe('demo')
    expect(store.consume(a.previewId)).toBeNull()
    now = 601_000
    expect(store.consume(b.previewId)).toBeNull()
  })
})
```

- [ ] **Step 2: Run RED, implement `preview-store.ts`, run GREEN.**

Run: `npm run test:map-studio -- scripts/map-studio/preview-store.test.ts` → fail, then implement, rerun → pass.

- [ ] **Step 3: Write failing write-transaction tests, implement, verify GREEN**

Tests use temp dirs and a wrapper `StudioFs` around `defaultStudioFs` that can throw at configured operation (`write`, `rename`, `unlink`) to test rollback:
- manifest conflict (external edit, external file added in a scanned dir, external delete) returns `{ kind:'conflict', conflictFiles }`, no disk change;
- case-insensitive target collision (`Foo.toml` while disk has `foo.toml`) returns conflict without writing;
- write target symlink test: replace an existing target with a symlink (or make target symlink before apply); pre-rename lstat/realpath check rejects it and leaves symlink + outside file untouched;
- added file parent dirs created, temp name `.map-studio-*.tmp` never `.toml`, fsync called, existing file unchanged byte-for-byte, delete removes file and empty created dirs on rollback;
- fail on second rename rolls back first added file and restores modified/deleted originals; simulated rollback failure returns both `originalError` and `rollbackErrors` and response strings contain no temp root absolute path;
- `ModMutex.run` serializes tasks per mod and allows different mods concurrently.

Run: `npm run test:map-studio -- scripts/map-studio/write-transaction.test.ts` → fail then pass after implementation.

- [ ] **Step 4: Write failing HTTP API tests, implement `http-api.ts`, verify GREEN**

Tests start a temp mod workspace (copy fixture helper) and a Node HTTP server with `createStudioHttpHandler({ rootDir, token:'secret-token', port, clock, extraHandlers:[...] })` on random port; use `fetch` with `X-Map-Studio-Token`:
- missing/wrong token, wrong Host (`evil.test`), `Origin: null`, `Origin: http://evil.test`, `OPTIONS` → 403; valid Host localhost/127.0.0.1 with matching origin accepted; no `Access-Control-*` header; cache-control `no-store`. Header token is literal UTF-8 bytes (a base64url-encoded token is rejected as wrong); equal-length and unequal-length wrong tokens return 403.
- non-JSON content type, malformed JSON error details `{line,column,offset}` and response body does not contain source content/absolute path; body > 5MB streamed returns 413 payload_too_large without trusting Content-Length, stops reading after cap (test sends chunks and asserts response before unlimited bytes drain); `PUT`/`DELETE`/`HEAD` return 404 without parsing body; `GET` with wrong token 403.
- bootstrap: with `<rootDir>/era-engine.config.toml` `active_mod = "<discovered>"` returns that activeMod; missing/invalid active_mod falls back to first discovered mod or null; session is `{apiVersion:1,port,boundHost:'127.0.0.1'}`; no token field. GET workspace reload reflects external change and hides absolute paths; `/reload` and `/generate-docs` → 404.
- preview strict shape error 422 invalid_operations; ready preview has single-use token; added file `FileChangeDto` has `oldText:null, oldSha256:null, newSha256` non-null; modified has both hashes; deleted has `newText:null,newSha256:null`; apply success updates disk, returns fresh workspace, backup/log IDs; second apply 409 preview_unavailable; preview with error candidate is ready but apply 422 validation_failed details `{ diagnostics }` (and token consumed); conflict after external edit to existing file AND after adding an external file inside a scanned directory (e.g. `mods/demo/maps/places/external_new.toml`) → 409 with conflictFiles containing changed file or `mods/demo/maps/places/`; destructive preview without confirmImpact → `impact_required` + `previewId:null`; `delete_node` with `allowEdgeCascade:false` and unresolved dangling edge returns impact_required even with `confirmImpact:true`, with suggested `delete_edge_declaration`; with cleanup ops included → ready; confirmImpact true with blocking default/layout/place refs → still impact_required. Preview diagnostics include workspace meta diagnostics (`meta_id_mismatch` appears in preview diagnostics).
- extra handler registration: factory receives registrar + deps, POST route gets parsed JSON body and can return `{ok:true,...}`; unknown extra route 404; an extra handler that throws returns sanitized 500 `{ok:false,code:'internal_error',message:'服务内部错误'}` without stack/absolute path.
- Check `impact_required` state with delete/cleanup using workspace fixture including layout/region/meta refs.

Run: `npm run test:map-studio -- scripts/map-studio/http-api.test.ts` → fail then pass.

- [ ] **Step 5: Write failing server/cli tests, implement `server.ts`, `cli.ts`, `scripts/map-studio.mjs`, verify**

Server tests inject a fake module explicitly typed as `StudioViteModule`:
```ts
const fakeServer: StudioViteServer = {
  middlewares: (_req, _res, next) => next(),
  transformIndexHtml: async (_url, html) => html,
  close: async () => {},
}
const fakeVite: StudioViteModule = { createServer: async () => fakeServer }
```
and listen on `127.0.0.1:0`, `openBrowser:false`:
- returns `{url, port, token, close}`; token not in url; injects meta token via fake transformIndexHtml/plugin; API requires token; disallowed static prefixes (`/mods/...`, `/scripts/...`, `/.git/...`, `/@fs/<escape>`) rejected; `/` returns HTML with no-store and meta token; close is idempotent enough/awaitable; port retry on EADDRINUSE (bind a blocker port then start with that port and assert next port used); CLI parses `--port 0 --no-open --root <dir>` and prints URL but never token; invalid CLI args reject.
- Entry-level test dynamically imports `scripts/map-studio.mjs` and asserts `typeof createStudioServer === 'function'`, calling `createStudioServer({ rootDir: process.cwd(), port: 0, openBrowser: false, now: () => 123, vite: fakeVite })` returns `{url, port, token, close}` (the `.mjs` Vite SSR loader loads `cli.ts`; fake Vite is forwarded to `server.ts`, then `close()`); importing the module does not auto-start a second server.
- Do not require `index.html` for API tests; create a minimal temp root with `tools/map-studio/index.html` for the static HTML path test (fake Vite ignores configFile and transforms that HTML).

Run: `npm run test:map-studio -- scripts/map-studio/server.test.ts scripts/map-studio/cli.test.ts` → fail then pass.

- [ ] **Step 6: Run full task checks and commit exact files**

```bash
npm run test:map-studio -- scripts/map-studio/preview-store.test.ts scripts/map-studio/write-transaction.test.ts scripts/map-studio/http-api.test.ts scripts/map-studio/server.test.ts scripts/map-studio/cli.test.ts scripts/map-studio/boundary.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
```
Expected: all pass; typecheck/lint exit 0.

```bash
git add scripts/map-studio/preview-store.ts scripts/map-studio/preview-store.test.ts scripts/map-studio/write-transaction.ts scripts/map-studio/write-transaction.test.ts scripts/map-studio/http-api.ts scripts/map-studio/http-api.test.ts scripts/map-studio/server.ts scripts/map-studio/server.test.ts scripts/map-studio/cli.ts scripts/map-studio/cli.test.ts scripts/map-studio.mjs
git commit -m "feat(map-studio): add preview store, safe writes, secured API and server"
```

---

### Task 7: Route service reusing route-diagnostic

**Files:**
- Create: `scripts/map-studio/route-service.ts`
- Create: `scripts/map-studio/route-service.test.ts`

**Consumes:** Task 1 contracts (`RouteRequestDto`, `RouteResultDto`, `RouteResponseDto`, `StudioRouteRegistrar`, `StudioRouteDeps`, `apiError`, `ApiErrorCode`, `JsonValue`); Task 2 `discoverMods`, `loadModWorkspace`; `scripts/map-docs/route-diagnostic.ts` `diagnoseRoute` (do not copy navigation logic).

**Produces (exact signatures consumed by Task 12):**
- Explicit error class (no parameter properties):
  ```ts
  export class RouteRequestError extends Error {
    readonly status: 400 | 404 | 422
    readonly code: ApiErrorCode
    readonly details?: JsonValue
    constructor(status: 400 | 404 | 422, code: ApiErrorCode, message: string, details?: JsonValue) {
      super(message)
      this.name = 'RouteRequestError'
      this.status = status
      this.code = code
      this.details = details
    }
  }
  ```
- `export interface RouteServiceContext { rootDir: string; clock?: () => number }`
- `export async function routeService(request: unknown, context: RouteServiceContext): Promise<RouteResponseDto>`
- `export function registerRouteRoutes(registrar: StudioRouteRegistrar, deps: StudioRouteDeps): void` — registers `POST /api/studio/route`; calls `routeService`; maps `RouteRequestError` to `{status, body: apiError(code, message, details)}`; unexpected throws propagate to the Task 6 HTTP handler boundary, which catches and returns sanitized 500 `internal_error`.

**Validation/behavior:**
- Request must be plain object; allowed keys exactly `modName,from,target,atMinutes,actorId,traveler,player`; unknown keys reject 400 with details `{path,reason}`. `modName/from/target` non-empty strings; `modName` exact discovered; unknown mod 404 `not_found`; `atMinutes` non-negative safe integer else 400 `bad_request` details `{path:'atMinutes', reason:'atMinutes 必须是非负整数'}`; `actorId` if present non-empty string (default `'player'`); `traveler`: absent or `null` means no custom traveler; otherwise must be a plain object whose values are JSON-compatible scalars/arrays/objects (reject arrays/strings/numbers/booleans as the traveler itself, non-finite numbers, undefined, functions, and cycles with 400 details path); `player`: absent or `null` allowed, otherwise must be a plain object with JSON-compatible values (reject other types 400). Validate all JSON-like values recursively.
- Faction rank validation: if `traveler.factions` is present it must be a plain object; each value must be either `false` or a string with `value.trim() !== ''`; reject numbers, boolean `true`, null, objects, arrays, and empty/whitespace strings with 422 `validation_failed` details `{ path: 'traveler.factions.<slug>', reason: '势力 rank 必须是非空字符串（或 false 表示无势力）' }`. Do not reject other traveler fields (e.g., `id`, `talents`, `base`, `abilities`).
- Load workspace fresh from disk (`discoverMods` then `loadModWorkspace(rootDir, modName)`); call `diagnoseRoute(workspace.compiled, { actorId, from, target, atMinutes, ...(traveler !== undefined ? { traveler } : {}), ...(player !== undefined ? { player } : {}) })`. Return `{ ok: true, result: diagnosticResult }`. Do not query characters; actorId only sets static traveler id (route-diagnostic already implements this). Unreachable route remains outer `ok:true` with `result.ok:false`; `atMinutes` invalid rejected before calling. `diagnoseRoute` RangeError should be caught and mapped 400 (defense).
- Handler returns `{ status: 200, body: response }`.

- [ ] **Step 1: Write failing route-service tests (`// @vitest-environment node`)**

Use temp copy fixture of `mods/test-mod` + engine default move and plugin manifests (helper `copyFixtureRoot`), or use repo root read-only for equality with CLI:
```ts
// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { mkdtemp, cp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { routeService, RouteRequestError, registerRouteRoutes } from './route-service'
import { collectModMaps } from '../map-docs/load-maps'
import { diagnoseRoute } from '../map-docs/route-diagnostic'

describe('routeService', () => {
  it('matches route-diagnostic for the same input and returns success/failure DTOs', async () => {
    const request = { modName: 'test-mod', from: 'town_square', target: 'tavern', atMinutes: 480 }
    const response = await routeService(request, { rootDir: process.cwd() })
    expect(response.ok).toBe(true)
    const cliMod = collectModMaps(process.cwd()).find((m) => m.modName === 'test-mod')!
    expect(response.result).toEqual(diagnoseRoute(cliMod.result.map, { actorId: 'player', from: 'town_square', target: 'tavern', atMinutes: 480 }))
  })

  it('rejects invalid atMinutes/JSON object types/faction ranks and does not query characters', async () => {
    await expect(routeService({ modName: 'test-mod', from: 'town_square', target: 'tavern', atMinutes: -1 }, { rootDir: process.cwd() })).rejects.toMatchObject({ status: 400 })
    await expect(routeService({ modName: 'test-mod', from: 'town_square', target: 'tavern', atMinutes: 0, traveler: { factions: { gumu: '' } } }, { rootDir: process.cwd() })).rejects.toMatchObject({ status: 422 })
    await expect(routeService({ modName: 'test-mod', from: 'town_square', target: 'tavern', atMinutes: 0, traveler: { factions: { gumu: 3 } } }, { rootDir: process.cwd() })).rejects.toMatchObject({ status: 422 })
    const ok = await routeService({ modName: 'test-mod', from: 'town_square', target: 'tavern', atMinutes: 0, actorId: 'ghost_actor', traveler: { factions: { gumu: '弟子' } } }, { rootDir: process.cwd() })
    expect(ok.result.actorId).toBe('ghost_actor')
  })

  it('registerRouteRoutes maps request errors through the registrar interface', async () => {
    let handler: any
    registerRouteRoutes({ register(_m, _p, h) { handler = h } }, { rootDir: process.cwd(), clock: () => 0 })
    await expect(handler({ params: {}, body: { modName: 'missing', from: 'a', target: 'b', atMinutes: 0 } })).resolves.toMatchObject({ status: 404, body: { ok: false, code: 'not_found' } })
  })
})
```
Add unreachable route test with a test-mod traveler lacking a needed condition or `target: 'missing'` → `result.ok === false`, reason `invalid_target` or `invalid_origin`; obstacle sorting covered by route-diagnostic test; assert no character lookup by using actorId not present in roster.

- [ ] **Step 2: RED → implement → GREEN**

Implement per validation rules (no navigation reimplementation). Run:
```bash
npm run test:map-studio -- scripts/map-studio/route-service.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
```
Expected: pass; typecheck/lint 0.

- [ ] **Step 3: Commit exact files**

```bash
git add scripts/map-studio/route-service.ts scripts/map-studio/route-service.test.ts
git commit -m "feat(map-studio): add route diagnosis service"
```

---

### Task 8: AI task pack and strict AI result parser

**Files:**
- Create: `scripts/map-studio/ai-pack.ts`
- Create: `scripts/map-studio/ai-pack.test.ts`
- Create: `scripts/map-studio/ai-parse.ts`
- Create: `scripts/map-studio/ai-parse.test.ts`

**Consumes:** Task 1 contracts (`AiPackRequest/Response`, `AiParseRequest/Response`, `Operation`, `ApiErrorCode`, `apiError`, `toJsonValue`, `parseStrictJson`, file path helpers, `StudioRouteRegistrar`, `StudioRouteDeps`, `JsonValue`); Task 2 `loadModWorkspace`, `discoverMods`, `LoadedModWorkspace`; Task 3 `validateAndNormalizeOperations`. Do not import `http-api.ts`; register via `StudioRouteRegistrar`. All `apiError` details calls in this task must wrap interface details with `toJsonValue(...)` (never pass `AiParseErrorDetails` or `OperationValidationIssue` directly as `JsonValue`).

**Produces (exact signatures consumed by Task 12):**
- `ai-pack.ts`:
  - Explicit error class (no parameter properties):
    ```ts
    export class AiServiceError extends Error {
      readonly status: 400 | 404 | 422
      readonly code: ApiErrorCode
      readonly details?: JsonValue
      constructor(status: 400 | 404 | 422, code: ApiErrorCode, message: string, details?: JsonValue) {
        super(message)
        this.name = 'AiServiceError'
        this.status = status
        this.code = code
        this.details = details
      }
    }
    ```
  - `export interface AiPackContext { rootDir: string }`
  - `export async function buildAiPack(request: unknown, context: AiPackContext): Promise<AiPackResponse>`
  - `export function registerAiPackRoute(registrar: StudioRouteRegistrar, deps: StudioRouteDeps): void`
  - `export const OPERATION_JSON_SCHEMA: Record<string, JsonValue>` (complete JSON Schema for `Operation` union including required fields, additionalProperties false, AI forbidden restrictions explained in rules)
  - `export const SUGGESTED_FILENAME = 'map-studio-task.md'`
- `ai-parse.ts`:
  - `export interface AiParseSuccess { summary: string | null; operations: Operation[]; warnings: string[] }`
  - Explicit error class (no parameter properties):
    ```ts
    export interface AiParseErrorDetails {
      line: number; column: number; offset: number
      operationIndex?: number; path?: string
    }
    export class AiParseError extends Error {
      readonly status: 422 = 422
      readonly code: 'invalid_ai_format' | 'invalid_operations'
      readonly details: AiParseErrorDetails
      readonly suggestions?: string[]
      constructor(
        code: 'invalid_ai_format' | 'invalid_operations',
        message: string,
        details: AiParseErrorDetails,
        suggestions?: string[],
      ) {
        super(message)
        this.name = 'AiParseError'
        this.code = code
        this.details = details
        this.suggestions = suggestions
      }
    }
    ```
  - `export function parseAiOperationText(text: string): AiParseSuccess`
  - `export function registerAiRoutes(registrar: StudioRouteRegistrar, deps: StudioRouteDeps): void` — registers pack route via `registerAiPackRoute` and `POST /api/studio/ai/parse`; catches `AiServiceError`/`AiParseError` and returns `{ status, body: apiError(code, message, toJsonValue(details), suggestions) }` (details always passed through `toJsonValue`), rethrowing unexpected errors to the HTTP handler wrapper that returns sanitized 500.

**AI pack deterministic markdown sections (must contain all exact topics):**
1. Header: `# Map Studio AI 任务包`; target mod name/display label and `suggestedFilename` not needed in markdown.
2. `## 用户原话` with exact `userText` fenced/plain preserved (no modification).
3. `## 范围与上下文` listing included node IDs and edge IDs; selection flags; diagnostics count when included.
4. `## 原始文件原文（可能含注释/旧格式）` for each included source file sorted repo path: heading `### <file>` + `（原始文件原文，可能含注释/旧格式）` + locked marker if locked + fenced `toml` block containing exact `MapFileDto.originalText` (do not canonicalize or trim). Include map files for selected nodes/edges and included scope.
5. `## 规范结构化摘要`: tables/lists of included nodes in stable ID order with id, kind, name, type, tags, parent, source file, region `default_entry`, place `access_condition`, locked flag; included edge declarations with base id, expanded edge IDs, from/to, raw `time_cost` (or `默认`), effective time cost (`time_cost ?? workspace.defaultEdgeTimeCost`), bidirectional, condition, blocked_message, source file.
6. `## 邻接摘要`: for each included node: parent, if region default_entry, incoming/outgoing compiled edges with IDs, neighbor, timeCost, condition, blockedMessage; for included edges list both directions if generated (use workspace.compiled). Keep conditions visible (developer tool).
7. `## 操作规则与 DTO`: Chinese rules covering all mandatory points: place/region distinction; parent does not create passage; region default_entry must belong; edge endpoints places; bidirectional shorthand and `:forward`/`:reverse` expanded IDs; stable English/pinyin IDs; time_cost nonnegative integer or omitted (0 allowed); condition domains `traveler.id`, `traveler.factions.<slug>` non-empty string or `!= false`, `player.*`, `origin.*`, `destination.*`, `game.time.*`; locked files cannot be changed; comments/formatting may be canonicalized on rewrite; complete replacement upsert semantics; optional fields null/omitted clears; `confirmImpact` forbidden; no cascade/confirmation/permission fields; `delete_node` forbidden; AI can propose upsert/delete_edge_declaration/move_item/update_layout; return `{ "summary"?: string, "operations": Operation[] }` only; embed pretty `OPERATION_JSON_SCHEMA` and a concrete example JSON object with one upsert_place and one upsert_edge_declaration.
8. `## 禁止事项` explicit list: no direct file writes, no non-map data edits, no invented fields/permissions/confirm flags, no `delete_node`, no multiple JSON blocks/extra prose around final JSON.
9. `## 输出格式` exact requested shape and one ```json example block (markdown fence is fine in pack; parser expects fenced JSON from AI).

**Selection resolution:**
- Validate request exact keys `modName,userText,selection`; `userText` non-empty string; `selection` exact allowed `selectedNodeIds,selectedEdgeIds,scopeId,includeRelatedEdges,includeDiagnostics`; selected arrays if present arrays of non-empty strings; include booleans required; scopeId string|null optional. Unknown fields/type errors 400 `bad_request` details `{path,reason}`. Unknown mod 404.
- `selectedNodeIds`: include existing place/region IDs; unknown IDs are ignored from included IDs (the UI's custom-node text can still describe new IDs in `userText`); invalid types are rejected 400. `selectedEdgeIds`: accept base declaration IDs or expanded edge IDs; resolve to edge declarations, include their source file and declaration; unknown IDs are ignored. `scopeId`: when non-null must exist as place/region (else 400 details `{path:'selection.scopeId',reason:'作用域节点不存在'}`); include node and all descendants along `parent`. `includeRelatedEdges`: when true add every edge declaration that touches any included place or whose expanded ID is selected. Included nodes = selected nodes + scope subtree; included edges = selected edges + related edges (dedupe by sourceFile+id). `includedNodeIds` is sorted IDs; `includedEdgeIds` is sorted expanded edge IDs of resolved declarations. Include source files for every included place/region record and edge declaration; dedupe by repo file; locked files included with raw text.
- `includeDiagnostics`: include `workspace.workspace.diagnostics` rendered (if true).

**AI parser exact grammar and validation:**
- Request route validates body `{ text: string }` exact keys; non-string/extra → 422 `invalid_ai_format` details `{line:1,column:1,offset:0,path:'text'}`.
- Strip leading BOM (`\uFEFF`) if present; trim whitespace; track original offsets. Empty → 422 invalid_ai_format at offset 0 with suggestion `粘贴完整的 JSON 对象或唯一一个 \`\`\`json 代码块`.
- Determine mode by trimmed start:
  - If starts with `{`: compute `trimOffset` = absolute offset of the trimmed start in `original`, then parse whole trimmed with `parseStrictJson(trimmed, { baseOffset: trimOffset, sourceText: original })`; if not ok throw `new AiParseError('invalid_ai_format', 'JSON 格式错误：' + reason, position, [hint])` where `position` is the returned absolute `{line,column,offset}`. If parsed root node is not an object → invalid_ai_format at the root node start position.
  - Else if starts with ```` ``` ````: parse single fence strictly. Opening line must match `/^```json[ \t]*\r?\n/` (no other language tag; error at fence start if not `json` with hint `只接受 \`\`\`json 代码块`); find the first line matching `/^```[ \t]*\r?$/` as the closing fence. After the closing fence only whitespace is allowed (already trimmed, so only a trailing newline/CR may remain); any other character is an error at the first extra non-whitespace offset with hint `代码块前后不允许说明文字，且只能有一个 \`\`\`json 代码块`. If no closing → error at opening offset `缺少闭合的 \`\`\` 代码块`. Multiple code blocks fail either the extra-content check or JSON parsing; tests cover both. Content is the substring from the opening newline to the closing fence start; parse with `parseStrictJson(content, { baseOffset: contentStartInOriginal, sourceText: original })`; errors map to original position. Empty content is a JSON parse error.
  - Else (plain prose, `[`, other fence) → invalid_ai_format at first non-whitespace offset with hint `只返回 JSON 对象或唯一 \`\`\`json 代码块`.
- Strict wrapper validation on parsed AST/value:
  - Must be object. Allowed keys `summary`, `operations`; unknown top-level key returns 422 `invalid_ai_format` with details `{...position, path:'<key>'}` and suggestion. `operations` missing or not an array returns `invalid_ai_format` at the object start or operations value start; `summary` present must be a string or returns `invalid_ai_format` at the value position. A top-level forbidden key such as `confirmImpact` returns 422 `invalid_ai_format` with message `不允许确认字段 confirmImpact` and the key position.
  - Call `validateAndNormalizeOperations(operationsValue, { aiMode: true })`; on failure issues → 422 `invalid_operations`, message including `操作 #<index+1> ...`; details = first issue mapped to position using the frozen `StrictJsonNode` AST: find the operations item node by index, traverse `entries` for object keys and `items` for array indices along the issue `path` (for example `place.id`, `layout.nodes[0].x`, `childDisposition.parentId`); unknown keys use the entry's `keyStart`; missing fields use the containing object node's `start`; combine `operationIndex`, `path`, absolute offset and `sourcePositionAt(originalText, offset)` line/column. suggestions include first up to 5 issue reasons plus `移除确认/级联/权限类字段；AI 只能提出非级联操作`. Ensure no raw content echo.
  - Success returns `{ ok:true, summary: summaryValue ?? null, operations: normalized, warnings: [] }`. Route handler returns `{ status: 200, body: { ok:true, ...result } }`; pack route returns `{ status: 200, body: pack }`. Errors mapped to `{ status, body: apiError(code, message, toJsonValue(details), suggestions) }`; never pass `AiParseErrorDetails`/`OperationValidationIssue` directly.

- [ ] **Step 1: Write failing ai-pack tests (`// @vitest-environment node`)**

Create temp workspace fixture with map files containing Chinese comments, locked file unknown field, region default_entry, edges with conditions/bi-dir, selected nodes/edges/scope; call `buildAiPack({ modName:'demo', userText:'把广场和客栈连起来', selection:{ scopeId:'town', includeRelatedEdges:true, includeDiagnostics:false } }, { rootDir })`. Assert:
- `includedNodeIds` contains descendants; `includedEdgeIds` sorted expanded IDs; markdown contains exact raw original comment string, label `原始文件原文，可能含注释/旧格式`, `规范结构化摘要`, `邻接摘要`, effective default cost text, `traveler.factions.<slug>`, `delete_node`, `confirmImpact`, `additionalProperties` schema content, output shape; no absolute `root` path in markdown; locked file marker present when selected.
- invalid request unknown field/empty userText/invalid selection types reject 400; unknown mod 404; scope missing 400.

- [ ] **Step 2: Run RED, implement `ai-pack.ts`, run GREEN.**

Commands:
```bash
npm run test:map-studio -- scripts/map-studio/ai-pack.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
```

- [ ] **Step 3: Write failing ai-parse tests**

Cases:
- BOM + whitespace + pure JSON with `summary` and upsert operations parses/returns normalized operations, warning [].
- single fenced ```json with BOM/whitespace parses; content offset mapping correct for a field error inside the fence: line/column/offset are relative to the original pasted text (offset 0 at first character including BOM/fence; test exact computed positions).
- multiple fences / text before or after fence / non-json fence / prose before JSON / trailing `x` after JSON → 422 invalid_ai_format with position/suggestion.
- malformed JSON inside fence reports line/column/offset of syntax error mapped to original.
- unknown top-level field, missing operations, non-array operations, `summary` wrong type → invalid_ai_format with path/position.
- unknown operation field, wrong type, `confirmImpact` in operation, `cascadeChildren`, `allowEdgeCascade`, `delete_node` → invalid_operations with `operationIndex`, `path`, source position, suggestions mention AI restrictions; valid `condition: "traveler.factions.gumu != false"` string is accepted.
- AI wrapper with `confirmImpact` top-level rejected.
- Never returns previewId (response DTO type has no field).
- Compile-time `toJsonValue` boundary fixture using the real exported interface:
  ```ts
  import { apiError, toJsonValue } from '../../tools/map-studio/shared/contracts'
  import type { AiParseErrorDetails } from './ai-parse'
  const details: AiParseErrorDetails = { line: 2, column: 3, offset: 9, operationIndex: 0, path: 'place.id' }
  const response = apiError('invalid_ai_format', '格式错误', toJsonValue(details))
  expect(response.details).toEqual(details)
  ```
  and a `DiagnosticDto[]` fixture converted with `toJsonValue({ diagnostics })` for `apiError('validation_failed', ...)`; neither interface is passed directly as `JsonValue`.

Run RED before implementation:
```bash
npm run test:map-studio -- scripts/map-studio/ai-parse.test.ts
```
Expected: FAIL — `./ai-parse` module does not exist yet (and the forbidden-control/position tests fail once stubs exist). Do not implement before observing RED.

- [ ] **Step 4: Implement `ai-parse.ts`, verify GREEN, commit**

Run:
```bash
npm run test:map-studio -- scripts/map-studio/ai-pack.test.ts scripts/map-studio/ai-parse.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
```
Expected pass; typecheck/lint 0.

```bash
git add scripts/map-studio/ai-pack.ts scripts/map-studio/ai-pack.test.ts scripts/map-studio/ai-parse.ts scripts/map-studio/ai-parse.test.ts
git commit -m "feat(map-studio): add AI task pack and strict result parser"
```

---

### Task 9: Frontend state store, typed API client, and read-only application shell

**Files:**
- Create: `tools/map-studio/src/types.ts`
- Create: `tools/map-studio/src/api.ts`
- Create: `tools/map-studio/src/api.test.ts`
- Create: `tools/map-studio/src/store.ts`
- Create: `tools/map-studio/src/store.test.ts`
- Create: `tools/map-studio/src/App.vue`
- Create: `tools/map-studio/src/App.test.ts`
- Create: `tools/map-studio/src/main.ts`
- Create: `tools/map-studio/src/styles.css`
- Create: `tools/map-studio/index.html`
- Create: `tools/map-studio/src/components/MapTree.vue`
- Create: `tools/map-studio/src/components/MapTree.test.ts`
- Create: `tools/map-studio/src/components/MapCanvas.vue`
- Create: `tools/map-studio/src/components/MapCanvas.test.ts`

**Consumes:** Task 1 contracts via `src/types.ts`; Task 5 utils (`buildGraphView`, `computeDeterministicLayout`, `routeHighlight`, format helpers); Vue 3, Pinia; root fetch/DOM/Blob.

**Produces (exact signatures consumed by Tasks 10–12):**
- `types.ts`:
  - `export type * from '../shared/contracts'`
  - `export interface Selection { kind: 'place' | 'region' | 'edge'; id: string; sourceFile?: string }`
- `api.ts`:
  - Explicit error class (no parameter properties):
    ```ts
    export class ApiClientError extends Error {
      readonly status: number
      readonly code: ApiErrorCode
      readonly details?: JsonValue
      readonly suggestions?: string[]
      constructor(
        status: number,
        code: ApiErrorCode,
        message: string,
        details?: JsonValue,
        suggestions?: string[],
      ) {
        super(message)
        this.name = 'ApiClientError'
        this.status = status
        this.code = code
        this.details = details
        this.suggestions = suggestions
      }
    }
    ```
  - `export function readStudioToken(doc?: Document): string` (reads `meta[name="map-studio-token"]` content, returns '' if absent)
  - `export interface StudioApiClientOptions { token?: string; fetch?: typeof fetch; timeoutMs?: number }`
  - `export class StudioApiClient { constructor(options?: StudioApiClientOptions); bootstrap(): Promise<BootstrapResponse>; getWorkspace(modName: string): Promise<ModWorkspaceResponse>; preview(modName: string, request: PreviewRequest): Promise<PreviewResponse>; apply(modName: string, request: ApplyRequest): Promise<ApplyResponse>; route(request: RouteRequestDto): Promise<RouteResponseDto>; aiPack(request: AiPackRequest): Promise<AiPackResponse>; aiParse(request: AiParseRequest): Promise<AiParseResponse> }` (constructor stores options/token/fetch/timeout in explicit fields; no parameter properties)
  - `export function createStudioApi(options?: StudioApiClientOptions): StudioApiClient`
- `store.ts`:
  - `export const MAX_OPERATION_STEPS = 50`
  - `export const useStudioStore = defineStore('map-studio', () => { ... })`
  - State refs: `activeMod: Ref<string|null>`, `mods: Ref<ModSummaryDto[]>`, `workspace: Ref<ModWorkspaceDto|null>`, `loading: Ref<boolean>`, `error: Ref<ApiErrorResponse|null>`, `selection: Ref<Selection|null>`, `scopeId: Ref<string|null>` (null = world), `operations: Ref<Operation[]>`, `redoOperations: Ref<Operation[]>`, `preview: Ref<PreviewResponse|null>`, `previewOperations: Ref<Operation[]>` (ops used for current preview), `lastSavedAt: Ref<number|null>`, `routeResult: Ref<RouteResponseDto|null>`, `routeLoading: Ref<boolean>`, `routeError: Ref<ApiErrorResponse|null>`, `aiPack: Ref<AiPackResponse|null>`, `aiParse: Ref<AiParseResponse|null>`, `aiLoading: Ref<boolean>`, `aiError: Ref<ApiErrorResponse|null>`, `applying: Ref<boolean>`, `conflictFiles: Ref<string[]>`. Internal client ref: `const api = shallowRef<StudioApiClient>(createStudioApi())`; `configureApi(client)` assigns `api.value = client`; all API calls use `api.value.*`.
  - Computed: `canUndo`, `canRedo`, `operationCount`, `selectedNode`, `selectedEdge`, `graphView` (calls `buildGraphView(workspace.value, scopeId.value)` if workspace exists else empty world view), `layoutPositions` (canonical overlay-aware name: calls `computeDeterministicLayout` with current graph-view real nodes/compiled edges and `workspace.layouts` existing coordinates; Task 12 adds `layoutOverrides` overlay to this same computed and keeps this single canonical name everywhere), `validationDiagnostics` (workspace diagnostics), `routeHighlight` (import `routeHighlight as makeRouteHighlight` to avoid a name clash; call exact signature `makeRouteHighlight(routeResult.value?.result ?? null, activeRouteEdgeId.value)`); expose `activeRouteEdgeId: Ref<string | null>`.
  - Actions: `configureApi(client: StudioApiClient): void`, `bootstrapAndLoad(): Promise<void>`, `selectMod(modName: string): Promise<void>` (clears operations/redo/preview/selection/scope/route then GET), `loadWorkspace(modName: string, options?: { preserveOperations?: boolean }): Promise<void>`, `reloadWorkspace(options?: { preserveOperations?: boolean }): Promise<void>`, `select(selection: Selection | null): void`, `setScope(scopeId: string | null): void`, `addOperation(operation: Operation): void`, `addOperations(operations: Operation[]): void`, `undo(): void`, `redo(): void`, `clearOperations(): void`, `buildPreview(confirmImpact?: boolean, label?: string, operationsOverride?: readonly Operation[]): Promise<PreviewResponse | null>`, `applyPreview(previewId?: string): Promise<ApplyResponse | null>`, `reloadAfterConflict(): Promise<void>`, `loadRoute(request: RouteRequestDto): Promise<void>`, `locateEdge(edgeId: string): void`, `loadAiPack(request: AiPackRequest): Promise<void>`, `loadAiParse(request: AiParseRequest): Promise<void>`, `clearPreview(): void`, `clearError(): void`.
- Components exact props/emits:
  - `MapTree.vue`: `props: { workspace: ModWorkspaceDto; selection: Selection | null; search?: string; filters?: { kind: 'all'|'place'|'region'; lockedOnly?: boolean; taggedOnly?: boolean } }`; emits `{ select: [selection: Selection]; 'enter-scope': [id: string] }` only (no `update:search` or other search event). It does **not** render a search input; the search input lives in the top bar owned by `App.vue`, which passes its value through the `search` prop. Internally builds hierarchy by `parent`, shows region/place rows with type/tags/locked badge, entry badge from compiled, count text, collapses/expands nodes locally (default expanded); filtering reacts to `search` prop changes (case-insensitive name/id) and filters kind/locked/tagged; clicking row selects, double-click enters scope.
  - `MapCanvas.vue`: `props: { workspace: ModWorkspaceDto; view: GraphView; positions: Record<string, { x: number; y: number; w: number; h: number }>; selection: Selection | null; highlight?: RouteHighlight | null; canDrag?: boolean }`; emits `{ select: [selection: Selection]; 'enter-scope': [id: string]; 'move-node': [payload: { place: string; x: number; y: number; w: number; h: number }] }`. Renders SVG `viewBox="0 0 1000 620"` with normalized positions; place rect/solid, region aggregate dashed; real edges with line + time label and condition lock/badge; aggregate edges dashed with count label `聚合视图，非可直接编辑的边`; external node label `外部`; entry badge `入口`; locked badge/title; route highlight classes (`route-node`, `route-edge`, `route-obstacle`); clicking a node emits `select` with `{kind:'place'|'region',id}` (external places select as place); clicking a real edge emits `select` with `{kind:'edge', id: edge.id}` where `edge.id` is the expanded edge ID; double-click node emits `enter-scope`. Supports `canDrag` pointer down/move/up calculating normalized delta using SVG bounding rect; emits `move-node` on pointerup if moved. It exposes no store access. Local SVG zoom/pan state uses `viewBox` ref plus buttons with aria-labels `放大`/`缩小`/`适应视图`; zoom/pan state resets on view scope change.
- `api.ts` details: every request adds `X-Map-Studio-Token` header; GET no body; POST body JSON with `Content-Type: application/json`; encoded mod `encodeURIComponent(modName)`; timeout via `AbortController` + `setTimeout` (clear timer), timeout throws `ApiClientError(0,'internal_error','请求超时')`. Parse response JSON; if HTTP not ok or body `ok !== true`, construct `ApiClientError(status, body.code ?? 'internal_error', body.message ?? '请求失败', body.details, body.suggestions)` using the explicit-field class above (no parameter properties). For `bootstrap`/workspace response ok true. `readStudioToken` is safe when `document` is undefined (returns `''`). Default token is read at request time so server-injected meta is used. Token never appears in URL.
- `store.ts` behavior:
  - `bootstrapAndLoad`: call `api.value.bootstrap()`; set `mods`; choose `activeMod` = returned `activeMod` when present in discovered mods, else first mod's `modName`, else null. If non-null call `loadWorkspace(activeMod, { preserveOperations: false })`; with no mods set `workspace = null`.
  - `loadWorkspace`: GET fresh workspace; update `workspace`; if `preserveOperations !== true` clear operations/redo/preview/previewOperations; with preserve keep operations/redo and clear selection if selected id no longer exists; set `scopeId = null` if previous scope absent from compiled nodes; clear `routeResult`/`routeError`/`activeRouteEdgeId` (the computed highlight clears automatically); set `lastSavedAt = null` on GET (the server `workspace.version`/`loadedAt` identifies the disk state; `lastSavedAt` is set only after successful apply).
  - `addOperation`: if 50 max, drop oldest operation (`operations.value.shift()`) then push; clear redo; clear stale preview/previewOperations. `addOperations`: append each using same cap/clear redo. `undo`: pop from operations and push onto redo stack; `redo`: pop from redo stack and push onto operations; both clear stale preview. Total operations length capped at 50.
  - `buildPreview(confirmImpact=false,label?,operationsOverride?)`: target ops = `operationsOverride ?? operations.value`; call `api.value.preview(activeMod.value!, { operations: targetOps, ...(label !== undefined ? { label } : {}), ...(confirmImpact ? { confirmImpact: true } : {}) })`; on success set `preview` and `previewOperations = clone(targetOps)`; on `ApiClientError` set `error` and return null. Never auto-apply; clear `conflictFiles` and previous preview error first. Return response or null.
  - `applyPreview(previewId?)`: token = `previewId ?? (preview.value?.status === 'ready' ? preview.value.previewId : null)`; if no token return null. Set `applying=true`; call `api.value.apply(activeMod.value!, { previewId: token })`. On success set `workspace = response.workspace`, `lastSavedAt = response.appliedAt`, clear operations/redo/preview/previewOperations/conflictFiles, prune selection/scope if missing, return response. On `ApiClientError`: set `error`; when status 409 set `conflictFiles` from `details.conflictFiles` when present; always clear `preview` (token consumed) and keep `operations`; return null.
  - `reloadAfterConflict`: call `reloadWorkspace({ preserveOperations:true })`; on success clear `conflictFiles`, `preview`, `error`; keep `operations`.
  - `loadRoute`: routeLoading true, error null; call `api.value.route(request)`; set routeResult; catch set routeError; finally false.
  - `locateEdge(edgeId)`: find compiled edge; set `scopeId` to edge.from, select `{kind:'edge', id: edgeId}`, set activeRouteEdgeId = edgeId.
  - AI wrappers call `api.value.aiPack`/`api.value.aiParse`, set aiPack/aiParse/errors; do not auto preview (Task 12 handles).
- `App.vue` (Task 9 shell): top bar with brand "Map Studio", mod select bound to store.mods/activeMod, version/state badge (`已加载`/`加载中`/`未保存操作 N`), search input (local `search` ref passed to MapTree), undo/redo buttons with shortcuts, and a `校验` toggle button that shows an inline diagnostics list panel with severity/category/file/path/message/suggestion. Left `MapTree`, center breadcrumb/scope tabs + `MapCanvas`, right `<aside class="inspector">` showing either the empty guide (`从左侧选择地点/区域/边查看详情`) or read-only details for the selected node/edge (id, name, type, tags, sourceFile, locked reason when locked). Task 9 intentionally has no form/modal components, no AI/preview buttons, and no edit controls; Task 12 adds those. Footer status bar shows current scope, selection count, pending operations count, `workspace.version` prefix, and last saved time. On mount call `bootstrapAndLoad`. Bind Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y on `window` keydown with cleanup on unmount. Scope breadcrumb comes from `graphView.breadcrumb`; clicking a breadcrumb ancestor calls `setScope`, clicking `世界` calls `setScope(null)`.
- `styles.css`: CSS variables neutral light theme, base reset, topbar/sidebar/canvas/status layout, buttons, badges, focus-visible, responsive; no Tailwind.
- `index.html`: `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Map Studio</title></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>`. Server injects token meta; no token in source.
- `main.ts`: `createApp(App).use(createPinia()).mount('#app')`; import styles.css.

- [ ] **Step 1: Write failing api tests + store tests (happy-dom file headers)**

`api.test.ts` top happy-dom:
```ts
// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiClientError, StudioApiClient, readStudioToken } from './api'

describe('StudioApiClient', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.head.innerHTML = '' })
  it('reads the token meta, encodes mod path, sends JSON POST and maps errors', async () => {
    document.head.innerHTML = '<meta name="map-studio-token" content="tok">'
    expect(readStudioToken()).toBe('tok')
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, status: 'impact_required', impact: { nodes: [], edges: [], defaultEntries: [], placeReferences: [], layoutReferences: [], requiresConfirmation: true, suggestedCleanupOperations: [] }, diagnostics: [], previewId: null }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, code: 'conflict', message: '冲突', details: { conflictFiles: ['mods/a/meta.toml'] } }), { status: 409, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const api = new StudioApiClient({ fetch: fetchMock as unknown as typeof fetch })
    const preview = await api.preview('武侠', { operations: [] })
    expect(preview.status).toBe('impact_required')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/studio/mods/%E6%AD%A6%E4%BE%A0/preview')
    expect((init.headers as Record<string,string>)['X-Map-Studio-Token']).toBe('tok')
    expect(init.body).toBe('{"operations":[]}')
    await expect(api.apply('武侠', { previewId: 'p' })).rejects.toMatchObject({ status: 409, code: 'conflict', details: { conflictFiles: ['mods/a/meta.toml'] } })
  })
})
```
`store.test.ts` happy-dom:
- create fake API object implementing methods with vi.fn; `setActivePinia(createPinia()); const store=useStudioStore(); store.configureApi(fake)`.
- tests: bootstrap picks active or first and loads workspace; undo/redo and 50 step cap (add 51 operations → length 50 and first operation equals the second added); redo stack cleared on new add; computed `routeHighlight` unwraps a `RouteResponseDto` and highlights `routeResult.result` (not the wrapper); Task 9 test covers base deterministic `layoutPositions` (Task 12's integration test covers overlay with `layoutOverrides`).
- buildPreview impact_required stores null previewId; applyPreview doesn't call apply; ready apply sets workspace/appliedAt/clears operations; 409 apply sets conflictFiles, keeps operations, clears preview; reloadAfterConflict calls getWorkspace with operations preserved; route load sets result; locateEdge sets scope/selection.
Use minimal workspace fixture helper in test.

- [ ] **Step 2: Run RED, implement `types.ts`, `api.ts`, `store.ts`, run GREEN.**

```bash
npm run test:map-studio -- tools/map-studio/src/api.test.ts tools/map-studio/src/store.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
```

- [ ] **Step 3: Write failing component/App tests (happy-dom)**

`MapTree.test.ts`:
- mount a thin wrapper with `createApp({ render: () => h(MapTree, { ...props, onSelect }) })` into a div, where `props = reactive({ workspace, selection: null, search: '' })`, so prop updates re-render; capture emitted via `onSelect`. Fixture workspace with region/place/edge and locked mapFile. Assert rows text include names, types, locked/entry badge; assert the component renders no search input (`el.querySelector('input') === null`); set `props.search = 'tavern'`, `await nextTick()`, and assert only matching rows remain; clear search and assert rows return. Click row triggers select with `{kind:'place',id:'a'}`; dblclick triggers enter-scope; assert no search update emit/listener exists. Unmount app and remove div after each.
`MapCanvas.test.ts`:
- mount with view from `buildGraphView(workspace, null)` and positions from layout util; assert SVG has node labels, aggregate card text, text `聚合视图，非可直接编辑的边`; click node rect triggers select; edge click triggers select edge; highlight prop class/attribute applied; external node has `外部`.
`App.test.ts`:
- setActivePinia; create Pinia, get `useStudioStore()` and call `configureApi(fakeApi)` before mounting `App` with `app.use(pinia)`; fake bootstrap returns the fixture workspace; await `flushPromises` (`await Promise.resolve(); await nextTick()`) plus a macrotask tick; assert top bar title, tree/canvas rendered loaded data, inspector read-only selection updates after tree click, undo/redo buttons disabled/enabled based on operations, and Ctrl+Z triggers undo. **Top-bar search behavior is tested here:** find the search input inside the App top bar (not inside MapTree), set its value and dispatch `input`, await ticks, and assert MapTree rows filter via the `search` prop without MapTree owning any search input; clearing the input restores rows. Mount `App` directly without importing `main.ts`; keep tests deterministic.

Run tests → fail then implement App/main/styles/index/components → pass.

- [ ] **Step 4: Run task GREEN, build, commit exact files**

```bash
npm run test:map-studio -- tools/map-studio/src/api.test.ts tools/map-studio/src/store.test.ts tools/map-studio/src/App.test.ts tools/map-studio/src/components/MapTree.test.ts tools/map-studio/src/components/MapCanvas.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
npm run build:map-studio
```
Expected: tests pass; typecheck/lint 0; Vite build writes `tools/map-studio/dist/` successfully.

```bash
git add tools/map-studio/src/types.ts tools/map-studio/src/api.ts tools/map-studio/src/api.test.ts tools/map-studio/src/store.ts tools/map-studio/src/store.test.ts tools/map-studio/src/App.vue tools/map-studio/src/App.test.ts tools/map-studio/src/main.ts tools/map-studio/src/styles.css tools/map-studio/index.html tools/map-studio/src/components/MapTree.vue tools/map-studio/src/components/MapTree.test.ts tools/map-studio/src/components/MapCanvas.vue tools/map-studio/src/components/MapCanvas.test.ts
git commit -m "feat(map-studio): add client store, api client and read-only shell"
```

---

### Task 10: Editing form components and save-preview modal

**Files (all new; components import only Vue + types; no store/server imports):**
- Create: `tools/map-studio/src/components/PlaceForm.vue`
- Create: `tools/map-studio/src/components/RegionForm.vue`
- Create: `tools/map-studio/src/components/EdgeForm.vue`
- Create: `tools/map-studio/src/components/SavePreviewModal.vue`
- Create: `tools/map-studio/src/components/edit-panels.test.ts`

**Consumes:** Task 1 contract types via `import type { ModWorkspaceDto, PlaceRecordDto, RegionRecordDto, EdgeDeclarationRecordDto, Operation, PreviewResponse, ImpactReport, ApiErrorResponse, FileChangeDto } from '../../shared/contracts'` and path validators via `import { isValidNewMapFilePath, isSafeMapLogicalPath } from '../../shared/contracts'`; Task 9 UI type via `import type { Selection } from '../types'`; Task 5 helpers via `import { CONDITION_TEMPLATES, TIME_PRESETS } from '../utils/format'` and `import { formatTimeCost, formatFileStatus, formatImpactAction } from '../utils/format'`; Vue.

**Exact component prop/emit contracts (Task 12 depends on these):**
- `PlaceForm.vue`
  - Props: `{ workspace: ModWorkspaceDto; selection: Selection | null; mode: 'create' | 'edit'; suggestedFile?: string }`
  - Emits: `{ 'apply-operations': [operations: Operation[]]; 'request-impact-preview': [operation: Extract<Operation, { op: 'delete_node' }>]; close: [] }`
  - Behavior: if `mode === 'edit'` and selected place exists, populate fields from `workspace.places.find(p=>p.id===selection?.id)`; ID input readonly; target file shown readonly = current `sourceFile` (repo-relative) with note `已存在条目不可改文件；移动请使用 move_item`; create mode ID/target editable, suggested file defaults `suggestedFile ?? parentPlace?.sourceFile logical path ?? 'maps/places/new.toml'` (convert repo→logical by stripping `mods/<modName>/`), new path validated with `isValidNewMapFilePath(logical,'places')`; fields name/type/tags (comma separated: split on comma, trim each item, drop empty items, preserve order), parent select of compiled nodes (places/regions) plus 空/顶级; access_condition textarea + template select from CONDITION_TEMPLATES inserting expression; submit emits `upsert_place` complete object with all required fields (`tags`, `parent` null or string, `access_condition` null or string) and `targetFile` mod-relative; optional fields absent from input are emitted as `null` (never undefined). Edit is disabled for a locked source file (`workspace.mapFiles` finds the logicalPath locked) and shows its locked reason. Delete section is visible in edit mode: radio `reparent`/`cascade`, parent select for reparent (`null` = 提升为顶层), checkbox `同时删除受影响边声明` bound `allowEdgeCascade`; delete button emits `delete_node` with `nodeId`, `childDisposition`, `allowEdgeCascade` via `request-impact-preview` (does not mutate); cancel emits `close`.
- `RegionForm.vue`
  - Props: `{ workspace: ModWorkspaceDto; selection: Selection | null; mode: 'create' | 'edit'; suggestedFile?: string }`
  - Emits: same as PlaceForm.
  - Fields: id readonly edit, name, optional type, tags, parent, default_entry select of compiled places (required; local validation only ensures a non-empty place id, server semantics validates membership), target file create/edit read-only; delete controls same as place but default_entry references; save emits `upsert_region` complete fields; delete emits `delete_node`.
- `EdgeForm.vue`
  - Props: `{ workspace: ModWorkspaceDto; selection: Selection | null; mode: 'create' | 'edit'; suggestedFile?: string }`
  - Emits: `{ 'apply-operations': [operations: Operation[]]; 'request-impact-preview': [operation: Extract<Operation, { op: 'delete_edge_declaration' }>]; close: [] }`
  - Fields: base id readonly edit, from/to selects populated from `workspace.compiled.nodes.filter(kind==='place')` (region excluded, note under select), time_cost preset select (`默认耗时`→null, 5,15,30,120, `自定义`→number input) parse nonnegative integer or null; bidirectional switch; condition template select + textarea (template inserts expression; none→null); blocked_message input; targetFile create/ editable only create, edit shows current source file readonly; ID/source file locked check; save emits `upsert_edge_declaration` with normalized `time_cost`, `bidirectional`, `condition`, `blocked_message`; delete emits `delete_edge_declaration {sourceFile: logicalPath, baseId: id}` (convert repo sourceFile to logical path; strip `mods/${workspace.modName}/`). If edit selection id is expanded edge id from canvas, find declaration whose `expandedEdgeIds.includes(id)` or `id === selection.id`; use base id. 
- `SavePreviewModal.vue`
  - Props: `{ open: boolean; preview: PreviewResponse | null; busy: boolean; error: ApiErrorResponse | null; conflictFiles: string[]; impactContext: 'save' | 'delete' }`
  - Emits: `{ 'confirm-impact': []; 'accept-impact': [cleanup: Operation[]]; apply: [previewId: string]; reload: []; close: [] }`
  - Behavior: overlay dialog role dialog aria-modal; close button/emits close unless busy. If `error` with code `conflict`: show conflict banner listing conflictFiles, buttons `重新加载并保留操作栈` emits reload and `关闭` emits close; do not render ready apply. Other `error`: show inline error message/details/suggestions. If `preview` is null and no error: loading/empty state with text `尚未生成预览`. If `preview.status === 'impact_required'`: show impact summary (nodes/edges/defaultEntries/placeReferences/layoutReferences counts/details); list `suggestedCleanupOperations` with checkboxes (default checked true, showing JSON/description; user can uncheck); footer buttons: `accept-impact` with selected cleanup operations (label `加入所选清理操作到操作栈` in save context; `确认删除并加入操作栈` in delete context); `confirm-impact` label `确认影响并重新预览` (visible and enabled only in save context; disabled in delete context to keep explicit delete-add flow); `close`. No apply button because there is no previewId. If `preview.status === 'ready'`: 3-column layout: left file list with status badges (added/modified/deleted) counts; middle diff viewer rendering unified diff lines with added/removed/context styles and line numbers; canonical banner when any `files.some(f=>f.canonicalized)` with text `重写文件会按规范格式输出：注释、空行与字段顺序会被规范化；未修改文件保持原字节不变`, plus backup note `保存前会创建临时备份，返回 backupId`; right impact summary + diagnostics list (errors red, warnings orange) + summary counts; if `errorCount > 0` footer apply button disabled with text `存在 N 个 error，修复后才能保存`; otherwise apply button label `确认保存` emits `apply(preview.previewId)`. Impact details include requiresConfirmation warnings.
  - No `window.alert`, no store/API imports, no clipboard/file system.
- Combined `edit-panels.test.ts` (`// @vitest-environment happy-dom`) tests each mount via `createApp` helper; forms with props workspace/selection/mode; interactions through DOM events. Assert emitted operation payload exact (complete fields/null semantics, targetFile logical), edit ID input readonly, locked file disables submit and shows reason, delete emits request-impact-preview not apply; SavePreviewModal ready renders canonical banner/diffs, error disables apply button, apply emits previewId, impact_required renders suggestions and accept-impact emits selected cleanup op, conflict shows reload button and emits reload. Assert `window.alert` was not called.

- [ ] **Step 1: Write failing component tests with concrete fixtures** (happy-dom header; fixture workspace with one place/region/edge, compiled nodes, layout; helper mount/cleanup).
- [ ] **Step 2: Run RED**

`npm run test:map-studio -- tools/map-studio/src/components/edit-panels.test.ts`
Expected fail missing components.

- [ ] **Step 3: Implement the four components with scoped CSS/classes using existing styles tokens**, no external deps. Use `defineProps`/`defineEmits` type-only and `ref`/`computed`/`watch` from Vue. On field model changes when selection changes, reset via `watch(() => [props.selection?.id, props.mode], ...)`.

- [ ] **Step 4: Run GREEN, typecheck, lint, build, commit**

```bash
npm run test:map-studio -- tools/map-studio/src/components/edit-panels.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
npm run build:map-studio
```
Expected pass/0/build success.

```bash
git add tools/map-studio/src/components/PlaceForm.vue tools/map-studio/src/components/RegionForm.vue tools/map-studio/src/components/EdgeForm.vue tools/map-studio/src/components/SavePreviewModal.vue tools/map-studio/src/components/edit-panels.test.ts
git commit -m "feat(map-studio): add editing forms and save preview modal"
```

---

### Task 11: Route tester and AI assistant modal components

**Files (all new; props/emits only; no store/server imports):**
- Create: `tools/map-studio/src/components/RouteTesterPanel.vue`
- Create: `tools/map-studio/src/components/AiAssistantModal.vue`
- Create: `tools/map-studio/src/components/route-ai-panels.test.ts`

**Consumes:** Task 1 contract types via `import type { ModWorkspaceDto, RouteRequestDto, RouteResponseDto, RouteResultDto, AiPackRequest, AiPackResponse, AiParseResponse, ApiErrorResponse, Operation, DiagnosticDto, JsonValue } from '../../shared/contracts'`; Task 9 UI type via `import type { Selection } from '../types'` (not from Task 1 contracts); Task 5 helpers via `import { formatRouteReason, formatTimeCost } from '../utils/format'`; Vue; DOM clipboard/Blob download guarded.

**Exact prop/emit contracts (Task 12 depends on these):**
- `RouteTesterPanel.vue`
  - Props: `{ workspace: ModWorkspaceDto; result: RouteResponseDto | null; loading: boolean; error: ApiErrorResponse | null; activeLegEdgeId?: string | null }`
  - Emits: `{ 'run-route': [request: RouteRequestDto]; 'locate-edge': [edgeId: string]; close: [] }`
  - UI: header `路线试算` + close button; form labels: start place search input with `<datalist>` of all compiled place ids/names (must choose valid place id; from input value id), target search input datalist of places+regions; time preset select or minutes number input (default 480; validate nonnegative integer); traveler template select:
    - `normal` → traveler omitted, actorId default `player`
    - `faction` → slug input + rank input; hint exact `势力 rank 必须是非空字符串；缺失或 false 表示无势力`; validation blocks empty rank/slug; constructs `traveler: { factions: { [slug]: rank } }`
    - `custom` → textarea JSON object; parse strict via `JSON.parse` catch displays inline error, must plain object
    - `actor` → actorId input only, no custom traveler
    - `player` optional textarea JSON object or blank→null; validate JSON object/null.
    - `actorId` input always present optional (default `player`; non-empty trimmed).
  - On submit validate locally, emit `run-route` exact `RouteRequestDto` with `modName` from workspace, from/target/atMinutes, actorId if nonempty, traveler when template sets it (for custom parsed object; null omitted? For custom `null` not allowed, object), player parsed object or null included only if text nonempty? DTO optional; include `player` when input nonempty parsed object/null; for faction include traveler object. Never include unknown keys.
  - Results: if error show inline error message; if result: show ok success: destination name/id, totalMinutes, legs list each button `edgeId fromName → toName · timeCost 分钟` with condition/blockedMessage (developer view) and click emits `locate-edge(leg.edgeId)`; active leg highlighted; failure show reason via formatRouteReason and obstacles list (`edgeId`, destinationName, condition, message); `result.result.ok === false` not API error. Empty hint before run.
  - Emits only; parent loads route.
- `AiAssistantModal.vue`
  - Props: `{ open: boolean; workspace: ModWorkspaceDto; selection: Selection | null; scopeId: string | null; diagnostics?: DiagnosticDto[]; pack: AiPackResponse | null; parseResult: AiParseResponse | null; loading: boolean; error: ApiErrorResponse | null }`
  - Emits: `{ 'request-pack': [request: AiPackRequest]; 'parse-text': [text: string]; 'apply-operations': [operations: Operation[]]; close: [] }`
  - UI: overlay dialog; user requirement textarea required nonempty; context checkboxes: selected node (enabled if selection kind place/region), selected edge (if selection kind edge), current scope (if scopeId), related edges (default true), diagnostics (default false), plus a `自定义节点 ID（逗号分隔）` text input whose non-empty trimmed IDs are merged into `selectedNodeIds`; selected node/edge IDs passed in `selection` of `AiPackRequest` (`selectedNodeIds`/`selectedEdgeIds` include current selection only when corresponding checkbox checked; `scopeId` included when scope checkbox checked else null; `includeRelatedEdges`, `includeDiagnostics` booleans required). Button `生成任务包` emits `request-pack` with `{modName: workspace.modName, userText, selection}`; disabled if empty/loading. After pack: display markdown `<pre>`/readonly textarea, buttons `复制任务包` (calls `navigator.clipboard.writeText(pack.markdown)` when available, catches failure and sets inline status `无法访问剪贴板，请手动复制`), `下载 .md` (create Blob `text/markdown`, anchor download `pack.suggestedFilename`, click, revoke object URL), and copy status inline.
  - Parse import section: textarea for pasted JSON or single ```json block; button `解析 AI 结果` emits `parse-text` with text; disabled if empty/loading. If parseResult show summary (`summary ?? '未提供摘要'`), operations count, warnings list, preview of operations JSON, button `加入操作栈并预览` emits `apply-operations` with `parseResult.operations` (no confirmImpact, no token). Error from `error` display message + if details has line/column/offset show `第 line 行第 column 列（offset）` + suggestions list inline. Close emits close. Never evaluate text/code, no network calls inside component, no store import, no token.
- Tests `route-ai-panels.test.ts` happy-dom mount helper:
  - RouteTesterPanel: fill from/target and faction slug/rank; click run; emitted request exact; empty rank shows inline error and no emit; click leg emits locate-edge; failure result renders obstacle condition/message and reason label; API error inline.
  - AiAssistantModal: check/uncheck context checkboxes emit request-pack with exact selection booleans/null and selection arrays; pack markdown displayed, copy button attempted, download anchor maybe stub URL.createObjectURL and anchor click spy; parse textarea emit parse-text; parseResult apply emits operations array only; parse error with details renders line/column/offset and suggestions; close emits close.

- [ ] **Step 1: Write failing tests with fixtures (happy-dom header).**
- [ ] **Step 2: Run RED**

`npm run test:map-studio -- tools/map-studio/src/components/route-ai-panels.test.ts` → fail missing.

- [ ] **Step 3: Implement both components**, scoped CSS, accessible labels/buttons, inline errors, no window.alert. Use `defineProps`/`defineEmits`. Use `formatRouteReason`, `formatTimeCost`.

- [ ] **Step 4: Run GREEN, typecheck, lint, build, commit**

```bash
npm run test:map-studio -- tools/map-studio/src/components/route-ai-panels.test.ts
npm run typecheck:map-studio
npm run lint:map-studio
npm run build:map-studio
```
Expected pass.

```bash
git add tools/map-studio/src/components/RouteTesterPanel.vue tools/map-studio/src/components/AiAssistantModal.vue tools/map-studio/src/components/route-ai-panels.test.ts
git commit -m "feat(map-studio): add route tester and AI assistant panels"
```

---

### Task 12: Final integration, layout editing polish, full-stack end-to-end, docs, and old editor retirement

**Files (sequential integrator; all prior waves merged):**
- Create: `tools/map-studio/src/components/InspectorPanel.vue`
- Create: `tools/map-studio/src/components/LayoutInspector.vue`
- Create: `tools/map-studio/src/utils/layout-file.ts`
- Create: `tools/map-studio/src/utils/layout-file.test.ts`
- Create: `scripts/map-studio/feature-routes.ts`
- Modify: `tools/map-studio/src/App.vue`
- Modify: `tools/map-studio/src/store.ts`
- Modify: `tools/map-studio/src/components/MapCanvas.vue` (layout drag + save visual position wiring; pan/zoom/fit polish)
- Modify: `tools/map-studio/src/components/MapCanvas.test.ts`
- Modify: `tools/map-studio/src/App.test.ts`
- Create: `tools/map-studio/src/store.integration.test.ts`
- Create: `scripts/map-studio/studio-e2e.test.ts`
- Modify: `scripts/map-studio/cli.ts` (import `studioFeatureRoutes` and merge it into `extraHandlers` for both `runMapStudioCli` and `createStudioServer`)
- Create: `tools/map-studio/README.md`
- Modify: `docs/map-system.md`
- Modify: `docs/developer-handbook.md`
- Modify: `docs/README.md`
- Modify: `README.md`
- Delete: `tools/map-editor/**` via `git rm -r tools/map-editor` (only after all prior Map Studio gates pass)

**Consumes:** All prior exports. `feature-routes.ts`:
```ts
import type { StudioRouteRegistrarFactory } from '../../tools/map-studio/shared/contracts'
import { registerRouteRoutes } from './route-service'
import { registerAiRoutes } from './ai-parse'

export const studioFeatureRoutes: readonly StudioRouteRegistrarFactory[] = [
  (registrar, deps) => registerRouteRoutes(registrar, deps),
  (registrar, deps) => registerAiRoutes(registrar, deps),
]
```
In `cli.ts`, import `studioFeatureRoutes` from `./feature-routes` after it exists. Both `runMapStudioCli` and `createStudioServer` must build `extraHandlers = [...(options.extraHandlers ?? []), ...studioFeatureRoutes]` and pass it to the core server/start function (resolve `--root` before starting; `options.vite/fs/clock` forwarded). This is the single production wiring point for route/AI HTTP endpoints.

**Store integration additions (`store.ts`):**
- Add `pendingImpactOperation: Ref<Operation | null>`, `previewOverrideOperations: Ref<Operation[] | null>`, `layoutOverrides: Ref<Record<string, { x:number; y:number; w:number; h:number }>>` (immediate drag positions). `activeRouteEdgeId` already exists from Task 9.
- Define canonical private helper (uses the configured API client, never a nonexistent `preview()` store function):
  ```ts
  async function requestPreview(
    operations: readonly Operation[],
    confirmImpact: boolean,
    label?: string,
  ): Promise<PreviewResponse | null> {
    const mod = activeMod.value
    if (!mod) return null
    const request: PreviewRequest = {
      operations: [...operations],
      ...(label !== undefined ? { label } : {}),
      ...(confirmImpact ? { confirmImpact: true } : {}),
    }
    try {
      const response = await api.value.preview(mod, request)
      preview.value = response
      previewOperations.value = [...operations]
      return response
    } catch (err) {
      if (err instanceof ApiClientError) {
        error.value = {
          ok: false,
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
          ...(err.suggestions ? { suggestions: err.suggestions } : {}),
        }
        return null
      }
      throw err
    }
  }
  ```
  `buildPreview` is refactored to call `requestPreview(targetOps, confirmImpact, label)` (keeping its Task 9 behavior and clearing conflictFiles first).
- `async function previewImpact(operations: Operation[]): Promise<PreviewResponse | null>`: calls `requestPreview(operations, false)`, sets `previewOverrideOperations = [...operations]`, does not mutate the committed `operations` stack.
- `async function previewTentative(operations: Operation[], confirmImpact = false, label?: string): Promise<PreviewResponse | null>`: delegates to `requestPreview(operations, confirmImpact, label)`; sets `previewOverrideOperations = [...operations]`; does not add operations.
- `async function confirmImpactPreview(): Promise<PreviewResponse | null>`: uses `previewOverrideOperations.value ?? operations.value`, calls `previewTentative(ops, true)`; if response is `impact_required` it stays in the modal with no token; if ready stores preview.
- `function acceptImpact(cleanup: Operation[]): void`: constructs `next = [...(pendingImpactOperation.value ? [pendingImpactOperation.value] : []), ...cleanup]`, calls `addOperations(next)`, clears `pendingImpactOperation`, `previewOverrideOperations`, `preview`.
- `function queueDeleteImpact(operation: Operation): Promise<PreviewResponse | null>`: sets `pendingImpactOperation = operation`, calls and returns `previewImpact([...operations.value, operation])` without committing the delete yet.
- `function recordLayoutMove(place: string, box: {x:number;y:number;w:number;h:number}, scopeId: string|null): void`: update `layoutOverrides[place] = box`; build the operation with `buildLayoutUpdateOperation(workspace.value!, scopeId, { nodes: [{ place, ...box }] })` from `utils/layout-file.ts` (narrow return type `Extract<Operation,{op:'update_layout'}>`, adds `zoom_levels` only for a new target file); append it with `addOperation` without mutating workspace; history stays capped at 50.
- Canonical computed name is `layoutPositions` everywhere (store, `MapCanvas` `positions` prop, `InspectorPanel` and `LayoutInspector` props): if no workspace return `{}`; build nodes/edges from `graphView` real nodes and compiled edges filtered to the view; call `computeDeterministicLayout({ nodes, edges, existing: workspace.layouts })`; overlay `layoutOverrides` for visible places. Expose `canEditLayout` by checking the target layout file from `layoutTargetFileForScope(workspace, scopeId)` is not locked in `workspace.mapFiles`.
- `function applyInspectorOperations(operations: Operation[]): void`: `addOperations(operations)` for normal form saves (never alters preview until preview is requested).
- On `buildPreview`/`applyPreview`/`reloadWorkspace`/`undo`/`redo` clear stale `previewOverrideOperations`; after `applyPreview` success clear `layoutOverrides`, `pendingImpactOperation`, operations/redo, preview/override and update workspace from the response. `reloadAfterConflict` clears error/conflict/preview, keeps operations, reloads workspace, and clears `layoutOverrides` so disk positions become authoritative.
- `applyPreview`: on 409 keeps operations, sets conflictFiles and `preview=null`, `applying=false`; error shown; App passes to modal; on preview 422 validation errors store error; AI parse never creates preview.
- Undo/redo keyboard handled App existing.

**App integration:**
- Add top bar buttons: `路线试算` toggles right panel route mode; `AI 助手` opens modal; `预览并保存 (N)` calls `store.buildPreview(false, undefined)` and opens SavePreviewModal; when operations include `update_layout` show a second button `保存视觉位置` that calls `buildPreview(false, '视觉位置')` and opens the same modal; `校验` toggles the diagnostics drawer/list in the inspector and the top badge counts workspace diagnostics.
- Right sidebar tabs: `检查器` / `路线试算`. Exact component contracts (one copy each; components import types from `../../shared/contracts`, `Selection` from `../types`, utils from `../utils/*`):
  - `InspectorPanel.vue` props `{ workspace: ModWorkspaceDto; selection: Selection | null; scopeId: string | null; layoutPositions: Record<string, { x:number; y:number; w:number; h:number }>; validationDiagnostics: DiagnosticDto[] }`; emits `{ 'apply-operations': [operations: Operation[]]; 'request-impact-preview': [operation: Operation]; 'open-route': []; 'enter-scope': [id: string] }`. Shows quick action cards when no selection (`添加地点`, `添加区域`, `添加通道`, `路线试算` emitting `open-route`); header buttons create new place/region/edge (local create mode) and render PlaceForm/RegionForm/EdgeForm in create/edit modes. For selection place/region/edge render the matching form in edit mode with complete fields, locked reason, read-only details; EdgeForm receives the canvas selection and resolves expanded edge IDs to declarations. It includes LayoutInspector below the form and forwards form events upward without mutating the store. App handles `open-route` by switching the right sidebar to route mode.
  - `LayoutInspector.vue` props `{ workspace: ModWorkspaceDto; scopeId: string | null; selection: Selection | null; layoutPositions: Record<string, { x:number; y:number; w:number; h:number }> }`; emits `{ 'apply-operations': [operations: Operation[]] }`. Displays target file via `layoutTargetFileForScope`, background input with clear-to-null, zoom_levels input, selected place x/y/w/h/zoom inputs from `layoutPositions`/layout doc, validates numbers locally, and emits `update_layout` patch operations built with `buildLayoutUpdateOperation` (partial patch preserves unspecified sections; new files include `zoom_levels`; clear buttons emit explicit `null`). It never imports the store.
  - `tools/map-studio/src/utils/layout-file.ts`: `export function layoutIdForScope(scopeId: string | null): string` deterministic ASCII (replace invalid chars with `_`, ensure leading alnum, trim dots/spaces, cap length, append stable 8-char FNV-1a hash of scope id, fallback `world`); `export function layoutTargetFileForScope(workspace: ModWorkspaceDto, scopeId: string | null): string` returns mod-relative `maps/layout/<existing layout id>.toml` when a layout already matches `layoutIdForScope` or current scope id/file nodes, otherwise `maps/layout/${layoutIdForScope(scopeId)}.toml` (always validated with `isValidNewMapFilePath(..., 'layout')`); `export function buildLayoutUpdateOperation(workspace: ModWorkspaceDto, scopeId: string | null, patch: LayoutPatch): Extract<Operation, { op: 'update_layout' }>` (exact narrow return type everywhere) sets `targetFile`, adds `zoom_levels: 1` only for a new layout when patch omits it, and preserves unspecified partial-merge keys. `layout-file.test.ts` covers Chinese scope IDs → safe ASCII, existing layout reuse, and new-layout `zoom_levels`.
- App `InspectorPanel` handler:
  - normal form `apply-operations` -> `store.applyInspectorOperations(operations)` (does not open preview); forms remain usable; selection stays.
  - `request-impact-preview` -> delete: App receives the single `delete_node`/`delete_edge_declaration` operation, queues it via `store.queueDeleteImpact(operation)` (calls `/preview` with `[...store.operations, operation]` and no `confirmImpact`), opens `SavePreviewModal` with `impactContext='delete'`; when modal emits `accept-impact(cleanup)` App calls `store.acceptImpact(cleanup)` (appends pending delete + selected cleanup operations to stack) and closes the modal. Delete-context `confirm-impact` is disabled/hidden.
  - Save button: `await store.buildPreview(false)`, open modal with `impactContext='save'`. `confirm-impact` calls `store.confirmImpactPreview()` (re-preview with `confirmImpact:true` on the same pending operations; store updates `preview` reactively). `accept-impact(cleanup)` appends cleanup to the operation stack and immediately calls `store.buildPreview(false)` to refresh impact_required with cleanup included; never auto-confirms. `apply(previewId)` calls `store.applyPreview(previewId)`; on success close modal and show saved status; on error/409 leave modal open displaying `store.error`/`store.conflictFiles`; pass `preview=store.preview`, `busy=store.applying`, `error=store.error`, `conflictFiles=store.conflictFiles`.
  - Modal `reload` calls `store.reloadAfterConflict()`, then closes modal and sets inline toast `已重新加载，操作栈已保留，可再次预览`.
  - Modal `close` calls `store.clearPreview()` (discards ready token client-side; server TTL cleans it) and closes modal.
  - AI: `request-pack` calls `store.loadAiPack(req)`; `parse-text` calls `store.loadAiParse({ text })`; `apply-operations(operations)` closes the AI modal, calls `store.addOperations(operations)`, then `await store.buildPreview(false)` and opens the save modal (`impactContext='save'`); ordinary preview never sends `confirmImpact`.
  - Route: `run-route` calls `store.loadRoute(req)`; `locate-edge(edgeId)` calls `store.locateEdge(edgeId)`, switches right sidebar to inspector while keeping `routeResult`/highlight and setting scope to the edge's source place.
  - Canvas `move-node` calls `store.recordLayoutMove(place, box, store.scopeId)`; canvas `select` calls `store.select(selection)` (edge selection uses expanded edge ID; `store.selectedEdge` resolves compiled edge and `EdgeForm` resolves declaration); `enter-scope` calls `store.setScope(id)`.
  - `MapCanvas` receives `positions=store.layoutPositions`, `canDrag=!store.loading && store.canEditLayout`, `highlight=store.routeHighlight`.
- `MapCanvas.vue` layout polish: local SVG zoom/pan state uses viewBox plus buttons `放大`/`缩小`/`适应视图`, background pointer drag pan, and wheel zoom; fit resets viewBox. Node drag only when `canDrag` and node is a concrete place (aggregate cards cannot drag); pointerdown stops propagation; emit `move-node` on pointerup with new normalized `x/y` (clamped to `0..1-w/h`) and unchanged `w/h`. Store computes `canEditLayout` by checking the target layout file in `workspace.mapFiles` is not locked.
- **App/store integration tests (`store.integration.test.ts`, updated `App.test.ts`, happy-dom):** fake API with realistic workspace; test edit place form emits complete upsert -> operation stack; undo/redo; save preview ready -> apply clears stack and refreshes workspace; impact_required delete flow: form request delete -> preview called without confirmImpact -> modal suggestions -> accept adds delete+cleanup to stack -> preview with confirmImpact -> ready -> apply; save modal canonical banner/errors; 409 on apply: fake rejects ApiClientError 409 conflict -> keeps operations, modal shows conflict -> reload calls getWorkspace and preserves operations; layout drag: App canvas pointer events emit move node -> store operations contains update_layout with safe target file and node coords; "保存视觉位置" calls preview with label; route panel run/locate-edge highlights & scope changes; AI pack request/parse result -> apply-operations adds stack and triggers preview without confirmImpact; copy/download tested in component test; no window.alert. Ensure tests use `createApp`+Pinia+fake API configured on store before mount; flush promises with `await Promise.resolve(); await nextTick();`.
- **Full-stack temp-copy e2e (`scripts/map-studio/studio-e2e.test.ts`, top node):**
  - helper copies `mods/test-mod` into temp root `mods/test-mod`, copies `src/plugins/map-system/data/default/move.toml`, and copies each `src/plugins/<id>/plugin.toml` by directory walking (mkdir each target plugin dir then copy its `plugin.toml`); write temp root `era-engine.config.toml` with `active_mod = "test-mod"`.
  - **Start through the production CLI wiring, not by passing handlers directly:** import `{ runMapStudioCli } from './cli'` and declare the fake module with the exported type `const fakeVite: StudioViteModule = { createServer: async () => fakeServer }` (where `fakeServer` is `const fakeServer: StudioViteServer = { middlewares: (_req,res,next)=>next(), transformIndexHtml: async (_url, html)=>html, close: async()=>{} }`; import both types from `./server`). Call `runMapStudioCli(['--root', tempRoot, '--port', '0', '--no-open'], { rootDir: tempRoot, stdout: () => {}, stderr: () => {}, vite: fakeVite, clock: () => 1_700_000_000_000 })`. The returned `handle` has `{url, port, token, close}`. Because `cli.ts` must merge `studioFeatureRoutes`, `/api/studio/route`, `/api/studio/ai/pack`, and `/api/studio/ai/parse` work only when the production feature-route wiring is present; the test must not pass direct route/AI handlers through extraHandlers. Helper `api(path, init)` adds `X-Map-Studio-Token: handle.token` and JSON content type. Test:
    1. GET bootstrap → activeMod test-mod, mod list; GET workspace → 0 error, save original bytes map for unchanged comparison.
    2. Preview add new place (`upsert_place` target `maps/places/studio_added.toml`, id `studio_plaza`, parent `town_square`) + edge (`upsert_edge_declaration` target `maps/edges/studio_added.toml`, id `studio_gate`, from `town_square`, to `studio_plaza`, time_cost 5) with no confirmImpact → ready (additive, no destructive) with previewId; apply → 200; new files exist; untouched `maps/places/test.toml` bytes equal original; GET workspace has new place/edge.
    3. Route POST `/api/studio/route` `{modName:'test-mod',from:'town_square',target:'studio_plaza',atMinutes:480}` → ok true result.ok true legs edge studio_gate, totalMinutes 5.
    4. AI pack POST with userText + selection scope town_area etc → markdown contains `原始文件原文` and `delete_node`; AI parse POST with fenced JSON including summary + upsert_place `studio_ai` and upsert_edge `studio_ai_edge` from town_square to studio_ai time_cost 0 → ok true operations; preview with those operations no confirmImpact → ready; apply → disk contains files; reload workspace has place.
    5. Delete graph flow: preview `delete_node` `studio_plaza` with `childDisposition:{kind:'reparent',parentId:null}`, `allowEdgeCascade:true` and no `confirmImpact` → `impact_required` with `previewId:null`; preview the same with `confirmImpact:true` → `ready` (no layout/place references; edge cascade included) → apply; workspace no longer has `studio_plaza` and the edge is removed; reuse the same previewId for apply again → 409 `preview_unavailable`. Also preview deleting existing `town_square` with `confirmImpact:true` and no cleanup: it must stay `impact_required` with `previewId:null` because meta start, character homes and AI work/entertainment references are blocking `placeReferences`, and no disk write occurs.
    6. Conflict 409: preview additive place `studio_conflict`, then externally modify `mods/test-mod/meta.toml` (append newline/comment), apply previewId → 409 conflict code, conflictFiles includes `mods/test-mod/meta.toml`; disk new file not created; token consumed; external change preserved.
  - Close server, rm temp root in finally.
- **Docs updates exact:** `tools/map-studio/README.md` sections: 使用命令 (`npm run map:studio`, no token in URL, localhost security, 10 min preview, backup temp), TOML normalization/safeNumber/layout points, security model, API endpoints table, AI workflow constraints, known limits (multi-file not OS transaction, external rename window, headless validation disclaimer, no LLM/API key, legacy maps/layout JSON read-only diagnostic), testing/store layout. `docs/map-system.md`: line 3 date `2026-12-29`; §4 add headless Studio note (condition registry seed/cleanup + disclaimer, same validate chain) **and remove the existing `map-editor` mention in §4 condition-validation text (replace with Map Studio)**; §8.3 replace the old `tools/map-editor` editor section with Map Studio command/behavior/authoritative tool; remove all `tools/map-editor` instructions/references from authoritative sections (historical plan/spec references keep); §8.5 route dev command mention Map Studio reuses service; add Studio commands list. `docs/developer-handbook.md` line 80 update: Map Studio commands (`npm run map:studio`, typecheck/test/build/lint:map-studio), old editor standalone validation removed; docs paragraph no edit. `docs/README.md`: add row under 总览与开发流程 or 世界与玩法系统 `| Map Studio 地图工作台 | [../tools/map-studio/README.md](../tools/map-studio/README.md) |`; ensure one authoritative doc per topic. Root `README.md`: quick start tools add `npm run map:studio`, map studio docs link; no old editor. `package.json` scripts already present verify no changes required. **Do this docs edit before deleting `tools/map-editor`**, so the authoritative docs no longer reference or depend on the old editor.
- **Retirement:** only after Map Studio gates and the authoritative-doc grep pass, `git rm -r tools/map-editor` (remove tracked files; document only `git rm -r`), then run full repo checks. Historical `docs/superpowers/**` mentions old editor are allowed and untouched. Authoritative docs must have no `tools/map-editor` usage before deletion.

- [ ] **Step 1: Write e2e RED, then wire feature routes via CLI**

First write `scripts/map-studio/studio-e2e.test.ts` with the full CLI-injected flow above (do not pass direct route/AI handlers). Run:
```bash
npm run test:map-studio -- scripts/map-studio/studio-e2e.test.ts
```
Expected RED: route/AI endpoints return 404 because `cli.ts` does not yet merge `studioFeatureRoutes` (and `feature-routes.ts` does not exist yet). Then create `scripts/map-studio/feature-routes.ts` and edit `cli.ts` so both `runMapStudioCli` and `createStudioServer` merge `studioFeatureRoutes`; rerun the same test and expect PASS (proves production CLI route injection, not test-only handlers).

- [ ] **Step 2: Implement layout-file util, store integration, InspectorPanel/LayoutInspector, App/MapCanvas integration**

Add `tools/map-studio/src/utils/layout-file.ts` with `layoutIdForScope`, `layoutTargetFileForScope`, `buildLayoutUpdateOperation` (pure, imports contracts only; narrow `Extract<Operation,{op:'update_layout'}>` return type; use in store and LayoutInspector; add `layout-file.test.ts`). Ensure `InspectorPanel` props/emits match Task 10/11 contracts; `App.vue` imports and wires panels/modal/route/AI; `MapCanvas` drag/pan/zoom emits `move-node`; `store.ts` additions exact above. Write/expand tests first then implement until:
```bash
npm run test:map-studio -- tools/map-studio/src/utils/layout-file.test.ts tools/map-studio/src/store.integration.test.ts tools/map-studio/src/App.test.ts tools/map-studio/src/components/MapCanvas.test.ts
```
PASS.

- [ ] **Step 3: Gate 1 — all Map Studio checks before touching old editor/docs deletion**

```bash
npm run typecheck:map-studio
npm run test:map-studio
npm run lint:map-studio
npm run build:map-studio
npm run test -- --run tools/map-studio scripts/map-studio
```
Expected: all exit 0, no failing tests; Vite build succeeds. Also run real-mod guard test included in Task 2 (`workspace.test.ts`) and e2e test; expected pass.

- [ ] **Step 4: Update docs, add README, verify docs content**

Write files listed; update `docs/map-system.md` §4 and §8.3/§8.5/commands, `docs/developer-handbook.md` map tool paragraph, `docs/README.md` index row, root `README.md` tools/commands. Explicitly remove the existing `map-editor` mention in `docs/map-system.md` §4 and replace all of §8.3 old-editor text with Map Studio before the grep. Verify:
```bash
rg -n "tools/map-editor|map-editor" docs/map-system.md docs/developer-handbook.md docs/README.md README.md tools/map-studio/README.md
```
Expected: no matches (exit 1). This check must pass before Step 5 deletes the old editor. Historical `docs/superpowers/**`, `docs/archive/**` may still mention old editor and are untouched. `git diff -- package.json` should show only scripts added in Task 1; no dependency changes.

- [ ] **Step 5: Delete old editor only after Step 3 gates are green, then run full repository checks**

```bash
git rm -r tools/map-editor
npm run typecheck
npm test
npm run lint -- --quiet
npm run build
npm run validate
npm run check:boundaries
npm run check:api
npm run check:map-docs
npm run check:narrative-catalog
```
Expected: every command exits 0. If any root check fails, fix within Task 12 scope (or report `NEEDS_CONTEXT` if it requires changing frozen contracts or unrelated systems) and rerun all until green. Manual smoke (not a CI gate): run `npm run map:studio`, confirm printed URL opens UI on 127.0.0.1, token not printed, `GET bootstrap`/workspace works, stop with Ctrl+C.

- [ ] **Step 6: Stage exact files and commit**

```bash
git add tools/map-studio/src/components/InspectorPanel.vue tools/map-studio/src/components/LayoutInspector.vue tools/map-studio/src/utils/layout-file.ts tools/map-studio/src/utils/layout-file.test.ts scripts/map-studio/feature-routes.ts scripts/map-studio/studio-e2e.test.ts scripts/map-studio/cli.ts tools/map-studio/src/App.vue tools/map-studio/src/store.ts tools/map-studio/src/components/MapCanvas.vue tools/map-studio/src/components/MapCanvas.test.ts tools/map-studio/src/App.test.ts tools/map-studio/src/store.integration.test.ts tools/map-studio/README.md docs/map-system.md docs/developer-handbook.md docs/README.md README.md
git commit -m "feat(map-studio): integrate workflow, layout editing and documentation"
```
(`git rm -r tools/map-editor` already staged the tracked deletions in Step 5; never use `git add -A`.)

---

## Spec Coverage Self-Review

| Spec area | Covered by |
|---|---|
| §2 root command, middleware Vite, port 5180 retry, token injection, CLI/service lifecycle | Tasks 1, 6, 12 |
| §2.1 token/Host/Origin/no CORS/no-store/5 MB streaming/Content-Type/static path blocking/module allowlist/mod scanning/meta_id_mismatch/path validation/symlink checks/sanitized errors/10 min clock TTL | Tasks 1, 2, 6, 12 |
| §3 FileRecord per file, order/sourceIndex, lock rules, root `@iarna/toml` v2, compiled views | Tasks 1, 2, 6 |
| §3.1 headless compile + condition seed/cleanup + place reference extraction + serialized candidate reparse | Tasks 2, 6 |
| §4 shared contracts/no Node-DOM/shared semantics/complete replacement/ID immutable/targetFile/move/delete/update_layout/sequential batch/impact/suggested cleanup/confirmImpact/AI limits | Tasks 1, 3, 6, 8, 12 |
| §4.2/§10 all exact DTOs, repo vs mod path conversion, API summary endpoints (no reload/generate-docs) | Tasks 1, 2, 6, 7, 8 |
| §5 preview flow, single-use token, manifest all inputs + directories, conflict 409, backup/log 50, apply errors, backup/fsync/rename temp suffix/rollback/injected fs-clock | Tasks 2, 3, 4, 6, 12 |
| §5.2 canonical serialization, field order, omitted rules, layout inline points, safeNumber extremes, v2 reparse validation, locked preservation, delete empty source file, no empty array files | Tasks 2, 3, 6 |
| §6 route reuses route-diagnostic, actorId/static traveler/player, faction rank validation, atMinutes, route DTOs, UI route panel | Tasks 5, 7, 11, 12 |
| §7 AI pack raw files + canonical summary + adjacency + rules/schema + copy/download; AI parse BOM/whole JSON/single ```json fence/position errors/wrapper validation/AI restrictions/no preview token | Tasks 1, 8, 11, 12 |
| §8 UI visual style/shell/tree/canvas/scope generalization/world aggregation/region/place views/deterministic layout/existing coords/visual semantics/forms/impact confirm/diff modal/reload/undo redo 50/Ctrl+S/AI/Route panels/layout drag & save | Tasks 5, 9, 10, 11, 12 |
| §9 file layout, client/server tsconfig split, relative imports, scripts, vitest environments, lint ignores, docs sync, old editor deletion after Phase 5 | Tasks 1, 2–12 |
| §11 test matrix and Phase 1–5 gates | All tasks; final gates in Task 12 |
| Non-goals: no full plugin runtime, no LLM/API key, no arbitrary file API, no non-map writes, old editor untouched until final removal | Tasks 2, 6, 8, 12 |

**Known intentional file-boundary note:** Task 2 owns the single existing-file edit `src/plugins/map-system/validate.ts` mandated by spec §3.1 (pure `validateMapPlaceReferenceData` extraction + runtime wrapper delegation). No other task edits this file, so parallel file ownership remains disjoint. All other files are confined to their task lists; `package.json`/`eslint.config.js` are edited only in Task 1 and `shared/contracts.ts` only in Task 1.
