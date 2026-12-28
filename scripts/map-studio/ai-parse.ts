// Strict AI result parser for Map Studio: accepts only a whole JSON object or a single
// ```json fence, validates the wrapper and operations with the shared AI validator,
// and maps every failure back to line/column/offset positions in the original paste.
import {
  apiError,
  parseStrictJson,
  sourcePositionAt,
  toJsonValue,
} from '../../tools/map-studio/shared/contracts'
import type {
  JsonValue,
  Operation,
  StrictJsonNode,
  StrictJsonObjectEntry,
  StudioRouteDeps,
  StudioRouteRegistrar,
  StudioRouteReply,
} from '../../tools/map-studio/shared/contracts'
import { AiServiceError, registerAiPackRoute } from './ai-pack'
import { validateAndNormalizeOperations } from './operations'

export interface AiParseSuccess {
  summary: string | null
  operations: Operation[]
  warnings: string[]
}

export interface AiParseErrorDetails {
  line: number
  column: number
  offset: number
  operationIndex?: number
  path?: string
}

export class AiParseError extends Error {
  readonly status = 422 as const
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

const AI_RESTRICTION = '移除确认/级联/权限类字段；AI 只能提出非级联操作'
const JSON_HINT = '检查 JSON 语法（引号、逗号、括号）是否正确'
const EMPTY_SUGGESTION = '粘贴完整的 JSON 对象或唯一一个 ```json 代码块'
const PROSE_SUGGESTION = '只返回 JSON 对象或唯一 ```json 代码块'
const FENCE_TAG_SUGGESTION = '只接受 ```json 代码块'
const FENCE_EXTRA_SUGGESTION = '代码块前后不允许说明文字，且只能有一个 ```json 代码块'

const CONFIRM_TOP_LEVEL_KEYS: ReadonlySet<string> = new Set([
  'confirmImpact',
  'confirm',
  'confirmed',
  'confirmation',
  'canConfirm',
])
const CASCADE_PERMISSION_TOP_LEVEL_KEYS: ReadonlySet<string> = new Set([
  'cascadeChildren',
  'allowEdgeCascade',
  'permission',
  'permissions',
  'allowCascade',
  'force',
  'cascade',
])

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function positionOf(text: string, offset: number): AiParseErrorDetails {
  const position = sourcePositionAt(text, offset)
  return { line: position.line, column: position.column, offset: position.offset }
}

function lastEntry(node: StrictJsonNode, key: string): StrictJsonObjectEntry | undefined {
  if (node.type !== 'object') return undefined
  for (let i = node.entries.length - 1; i >= 0; i -= 1) {
    if (node.entries[i].key === key) return node.entries[i]
  }
  return undefined
}

function failFormat(message: string, position: AiParseErrorDetails, suggestions?: string[]): never {
  throw new AiParseError('invalid_ai_format', message, position, suggestions)
}

interface LocatedObject {
  node: Extract<StrictJsonNode, { type: 'object' }>
  value: { [key: string]: JsonValue }
}

function locateRoot(trimmed: string, original: string, trimOffset: number): LocatedObject {
  if (trimmed.startsWith('{')) {
    const parsed = parseStrictJson(trimmed, { baseOffset: trimOffset, sourceText: original })
    if (!parsed.ok) {
      throw new AiParseError(
        'invalid_ai_format',
        `JSON 格式错误：${parsed.reason}`,
        parsed.position,
        [JSON_HINT],
      )
    }
    if (parsed.node.type !== 'object') {
      failFormat(
        '顶层必须是 JSON 对象',
        positionOf(original, parsed.node.start),
        [JSON_HINT],
      )
    }
    return {
      node: parsed.node,
      value: parsed.value as { [key: string]: JsonValue },
    }
  }

  if (trimmed.startsWith('```')) {
    const openMatch = /^```json[ \t]*\r?\n/.exec(trimmed)
    if (!openMatch) {
      failFormat(
        '代码块开头必须是 ```json 后换行',
        positionOf(original, trimOffset),
        [FENCE_TAG_SUGGESTION],
      )
    }
    const contentStart = openMatch[0].length
    let closingLineStart = -1
    let closingLineEnd = -1
    let scan = contentStart
    while (scan <= trimmed.length) {
      const newlineIndex = trimmed.indexOf('\n', scan)
      const lineEnd = newlineIndex === -1 ? trimmed.length : newlineIndex
      const line = trimmed.slice(scan, lineEnd)
      if (/^```[ \t]*\r?$/.test(line)) {
        closingLineStart = scan
        closingLineEnd = lineEnd
        break
      }
      if (newlineIndex === -1) break
      scan = newlineIndex + 1
    }
    if (closingLineStart === -1) {
      failFormat(
        '缺少闭合的 ``` 代码块',
        positionOf(original, trimOffset),
        ['在 JSON 末尾添加 ``` 结束代码块'],
      )
    }
    const afterClosing = trimmed.slice(closingLineEnd)
    const extra = /\S/.exec(afterClosing)
    if (extra) {
      failFormat(
        '代码块之后存在多余内容',
        positionOf(original, trimOffset + closingLineEnd + extra.index),
        [FENCE_EXTRA_SUGGESTION],
      )
    }
    const content = trimmed.slice(contentStart, closingLineStart)
    const contentStartAbs = trimOffset + contentStart
    const parsed = parseStrictJson(content, {
      baseOffset: contentStartAbs,
      sourceText: original,
    })
    if (!parsed.ok) {
      throw new AiParseError(
        'invalid_ai_format',
        `JSON 格式错误：${parsed.reason}`,
        parsed.position,
        [JSON_HINT],
      )
    }
    if (parsed.node.type !== 'object') {
      failFormat(
        '顶层必须是 JSON 对象',
        positionOf(original, parsed.node.start),
        [JSON_HINT],
      )
    }
    return {
      node: parsed.node,
      value: parsed.value as { [key: string]: JsonValue },
    }
  }

  failFormat(
    '输入必须是 JSON 对象或唯一的 ```json 代码块',
    positionOf(original, trimOffset),
    [PROSE_SUGGESTION],
  )
}

type PathToken = { kind: 'key'; key: string } | { kind: 'index'; index: number }

function parseIssuePath(path: string): PathToken[] {
  const tokens: PathToken[] = []
  let index = 0
  while (index < path.length) {
    const ch = path[index]
    if (ch === '.') {
      index += 1
      continue
    }
    if (ch === '[') {
      const close = path.indexOf(']', index)
      if (close === -1) break
      const parsedIndex = Number(path.slice(index + 1, close))
      if (Number.isInteger(parsedIndex) && parsedIndex >= 0) {
        tokens.push({ kind: 'index', index: parsedIndex })
      }
      index = close + 1
      continue
    }
    let end = index
    while (end < path.length && path[end] !== '.' && path[end] !== '[') end += 1
    if (end > index) tokens.push({ kind: 'key', key: path.slice(index, end) })
    index = end
  }
  return tokens
}

function locateIssueOffset(
  itemNode: StrictJsonNode | undefined,
  path: string,
  reason: string,
): number {
  if (!itemNode) return 0
  if (path === '' || path === '$') return itemNode.start
  const tokens = parseIssuePath(path)
  if (tokens.length === 0) return itemNode.start
  const unknownFieldIssue = reason.includes('未知字段') || reason.includes('不允许字段')
  let current: StrictJsonNode = itemNode
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    const isLast = i === tokens.length - 1
    if (token.kind === 'key') {
      if (current.type !== 'object') return current.start
      const entry = lastEntry(current, token.key)
      if (!entry) return current.start
      if (isLast) return unknownFieldIssue ? entry.keyStart : entry.value.start
      current = entry.value
    } else {
      if (current.type !== 'array') return current.start
      const item = current.items[token.index]
      if (!item) return current.start
      if (isLast) return item.start
      current = item
    }
  }
  return current.start
}

export function parseAiOperationText(text: string): AiParseSuccess {
  const hasBom = text.charCodeAt(0) === 0xfeff
  const afterBom = hasBom ? text.slice(1) : text
  const trimmed = afterBom.trim()
  if (trimmed === '') {
    failFormat('输入为空：没有可解析的 JSON', { line: 1, column: 1, offset: 0 }, [
      EMPTY_SUGGESTION,
    ])
  }
  const leadingWhitespace = afterBom.length - afterBom.trimStart().length
  const trimOffset = (hasBom ? 1 : 0) + leadingWhitespace

  const root = locateRoot(trimmed, text, trimOffset)

  for (const entry of root.node.entries) {
    if (entry.key === 'summary' || entry.key === 'operations') continue
    const position = positionOf(text, entry.keyStart)
    if (CONFIRM_TOP_LEVEL_KEYS.has(entry.key)) {
      failFormat(
        `不允许确认字段 ${entry.key}`,
        { ...position, path: entry.key },
        [AI_RESTRICTION],
      )
    }
    if (CASCADE_PERMISSION_TOP_LEVEL_KEYS.has(entry.key)) {
      failFormat(
        `不允许级联或权限字段 ${entry.key}`,
        { ...position, path: entry.key },
        [AI_RESTRICTION],
      )
    }
    failFormat(
      `未知顶层字段 ${entry.key}`,
      { ...position, path: entry.key },
      ['只允许 summary 与 operations 两个顶层字段'],
    )
  }

  const summaryEntry = lastEntry(root.node, 'summary')
  let summary: string | null = null
  if (summaryEntry) {
    if (summaryEntry.value.type !== 'string') {
      failFormat(
        'summary 必须是字符串',
        { ...positionOf(text, summaryEntry.value.start), path: 'summary' },
        ['summary 只能省略或使用字符串'],
      )
    }
    summary = summaryEntry.value.value
  }

  const operationsEntry = lastEntry(root.node, 'operations')
  if (!operationsEntry) {
    failFormat(
      '缺少 operations 数组',
      { ...positionOf(text, root.node.start), path: 'operations' },
      ['返回 { "summary"?: string, "operations": Operation[] }'],
    )
  }
  if (operationsEntry.value.type !== 'array') {
    failFormat(
      'operations 必须是数组',
      { ...positionOf(text, operationsEntry.value.start), path: 'operations' },
      ['operations 必须是 Operation 数组'],
    )
  }

  const operationsValue = isPlainRecord(root.value) ? root.value.operations : undefined
  const validation = validateAndNormalizeOperations(operationsValue, { aiMode: true })
  if (!validation.ok) {
    const firstIssue = validation.issues[0]
    const operationIndex = firstIssue.operationIndex ?? 0
    const itemNode =
      operationsEntry.value.type === 'array'
        ? operationsEntry.value.items[operationIndex]
        : undefined
    const absoluteOffset =
      itemNode !== undefined
        ? locateIssueOffset(itemNode, firstIssue.path, firstIssue.reason)
        : operationsEntry.value.start
    const position = positionOf(text, absoluteOffset)
    const details: AiParseErrorDetails = {
      ...position,
      operationIndex,
      path: firstIssue.path,
    }
    const reasons = validation.issues.slice(0, 5).map((issue) => issue.reason)
    const suggestions = [...reasons, AI_RESTRICTION]
    const pathLabel = firstIssue.path === '' || firstIssue.path === '$' ? '' : `（${firstIssue.path}）`
    throw new AiParseError(
      'invalid_operations',
      `操作 #${operationIndex + 1}${pathLabel}：${firstIssue.reason}`,
      details,
      suggestions,
    )
  }

  return {
    summary,
    operations: validation.operations,
    warnings: [],
  }
}

function mapRouteError(error: unknown): StudioRouteReply | null {
  if (error instanceof AiParseError) {
    return {
      status: error.status,
      body: apiError(
        error.code,
        error.message,
        toJsonValue(error.details),
        error.suggestions,
      ),
    }
  }
  if (error instanceof AiServiceError) {
    return {
      status: error.status,
      body: apiError(
        error.code,
        error.message,
        error.details !== undefined ? toJsonValue(error.details) : undefined,
      ),
    }
  }
  return null
}

function readParseRequestText(body: unknown): string {
  const invalid = (): never => {
    throw new AiParseError(
      'invalid_ai_format',
      '请求体必须是只包含字符串字段 text 的 JSON 对象',
      { line: 1, column: 1, offset: 0, path: 'text' },
      ['请求体格式必须为 { "text": "..." }'],
    )
  }
  if (!isPlainRecord(body)) return invalid()
  const keys = Object.keys(body)
  if (keys.length !== 1 || keys[0] !== 'text') return invalid()
  const text = body.text
  if (typeof text !== 'string') return invalid()
  return text
}

export function registerAiRoutes(registrar: StudioRouteRegistrar, deps: StudioRouteDeps): void {
  registerAiPackRoute(registrar, deps)
  registrar.register('POST', '/api/studio/ai/parse', (request) => {
    try {
      const text = readParseRequestText(request.body)
      const result = parseAiOperationText(text)
      return {
        status: 200,
        body: {
          ok: true,
          summary: result.summary,
          operations: result.operations,
          warnings: result.warnings,
        },
      }
    } catch (error) {
      const mapped = mapRouteError(error)
      if (mapped) return mapped
      throw error
    }
  })
}
