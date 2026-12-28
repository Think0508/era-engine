// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  apiError,
  sourcePositionAt,
  toJsonValue,
} from '../../tools/map-studio/shared/contracts'
import type {
  DiagnosticDto,
  StudioRouteHandler,
  StudioRouteRegistrar,
  StudioRouteReply,
} from '../../tools/map-studio/shared/contracts'
import type { AiParseErrorDetails } from './ai-parse'
import { AiParseError, parseAiOperationText, registerAiRoutes } from './ai-parse'

const AI_RESTRICTION = '移除确认/级联/权限类字段；AI 只能提出非级联操作'

function wrap(operations: unknown[], summary: unknown = '摘要'): string {
  return JSON.stringify({ summary, operations }, null, 2)
}

function captureRoutes(): { routes: { method: string; path: string; handler: StudioRouteHandler }[]; registrar: StudioRouteRegistrar } {
  const routes: { method: string; path: string; handler: StudioRouteHandler }[] = []
  const registrar: StudioRouteRegistrar = {
    register(method, routePath, handler) {
      routes.push({ method, path: routePath, handler })
    },
  }
  return { routes, registrar }
}

describe('parseAiOperationText grammar', () => {
  it('parses BOM + whitespace + pure JSON wrapper and normalizes operations', () => {
    const payload = {
      summary: '新建广场',
      operations: [
        {
          op: 'upsert_place',
          targetFile: 'maps/places/town.toml',
          place: { id: 'square', name: '广场', type: 'outdoor' },
        },
      ],
    }
    const text = `\uFEFF  \n${JSON.stringify(payload, null, 2)}\n  `
    const result = parseAiOperationText(text)
    expect(result.summary).toBe('新建广场')
    expect(result.warnings).toEqual([])
    expect(result.operations).toEqual([
      {
        op: 'upsert_place',
        targetFile: 'maps/places/town.toml',
        place: {
          id: 'square',
          name: '广场',
          type: 'outdoor',
          tags: [],
          parent: null,
          access_condition: null,
        },
      },
    ])
  })

  it('parses a single json fence with BOM/whitespace', () => {
    const text = '\uFEFF  \n```json\n{\n  "summary": "围栏",\n  "operations": []\n}\n```\n'
    const result = parseAiOperationText(text)
    expect(result).toEqual({ summary: '围栏', operations: [], warnings: [] })
  })

  it('maps a fenced operation error to an exact line/column/offset in the original pasted text', () => {
    const text =
      '\uFEFF\n```json\n{\n  "summary": "ok",\n  "operations": [\n    {\n      "op": "upsert_place",\n      "targetFile": "maps/places/town.toml",\n      "place": {\n        "id": "",\n        "name": "广场",\n        "type": "outdoor"\n      }\n    }\n  ]\n}\n```\n'
    let caught: unknown
    try {
      parseAiOperationText(text)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(AiParseError)
    const error = caught as AiParseError
    expect(error.code).toBe('invalid_operations')
    expect(error.status).toBe(422)
    expect(error.message).toContain('操作 #1')
    expect(error.details).toEqual({
      line: 10,
      column: 15,
      offset: 159,
      operationIndex: 0,
      path: 'place.id',
    })
    expect(error.details.offset).toBe(text.indexOf('""'))
    expect(error.suggestions).toEqual(
      expect.arrayContaining(['id 必须是非空字符串', AI_RESTRICTION]),
    )
  })

  it('maps malformed JSON inside a fence to the original syntax error position', () => {
    const text = '```json\n{\n  "operations": [\n}\n```'
    expect(() => parseAiOperationText(text)).toThrowError(AiParseError)
    try {
      parseAiOperationText(text)
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.message.startsWith('JSON 格式错误：')).toBe(true)
      expect(parseError.details).toEqual({ line: 4, column: 1, offset: 28 })
    }
  })

  it('maps trailing characters after pure JSON to the original position', () => {
    const text = '{"operations": []}x'
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.details).toEqual({ line: 1, column: 19, offset: 18 })
      expect(parseError.message.startsWith('JSON 格式错误：')).toBe(true)
    }
  })

  it('rejects multiple fences at the first extra content offset', () => {
    const text = '```json\n{"operations": []}\n```\n```json\n{"operations": []}\n```'
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.details).toEqual({ line: 4, column: 1, offset: 31 })
      expect(parseError.suggestions).toContain(
        '代码块前后不允许说明文字，且只能有一个 ```json 代码块',
      )
    }
  })

  it('rejects text after the fence', () => {
    const text = '```json\n{"operations": []}\n```\n完成'
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.details).toEqual({ line: 4, column: 1, offset: 31 })
      expect(parseError.suggestions).toContain(
        '代码块前后不允许说明文字，且只能有一个 ```json 代码块',
      )
    }
  })

  it('rejects prose before a fence, prose before JSON and non-json fences', () => {
    const proseBeforeFence = '说明文字\n```json\n{"operations": []}\n```'
    const proseBeforeJson = '这是一段说明 {"operations": []}'
    for (const text of [proseBeforeFence, proseBeforeJson]) {
      try {
        parseAiOperationText(text)
        expect.unreachable()
      } catch (error) {
        const parseError = error as AiParseError
        expect(parseError.code).toBe('invalid_ai_format')
        expect(parseError.details).toEqual({ line: 1, column: 1, offset: 0 })
        expect(parseError.suggestions).toContain('只返回 JSON 对象或唯一 ```json 代码块')
      }
    }

    const nonJsonFence = '```javascript\n{"operations": []}\n```'
    try {
      parseAiOperationText(nonJsonFence)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.details).toEqual({ line: 1, column: 1, offset: 0 })
      expect(parseError.suggestions).toContain('只接受 ```json 代码块')
    }
  })

  it('rejects an unclosed fence at the opening fence offset', () => {
    const text = '```json\n{"operations": []}'
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.details).toEqual({ line: 1, column: 1, offset: 0 })
      expect(parseError.message).toContain('缺少闭合的 ``` 代码块')
    }
  })

  it('rejects empty input and empty fence content', () => {
    for (const text of ['', '   \n\t', '\uFEFF  \n']) {
      try {
        parseAiOperationText(text)
        expect.unreachable()
      } catch (error) {
        const parseError = error as AiParseError
        expect(parseError.code).toBe('invalid_ai_format')
        expect(parseError.details).toEqual({ line: 1, column: 1, offset: 0 })
        expect(parseError.suggestions).toContain('粘贴完整的 JSON 对象或唯一一个 ```json 代码块')
      }
    }
    const emptyFence = '```json\n```'
    try {
      parseAiOperationText(emptyFence)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.message.startsWith('JSON 格式错误：')).toBe(true)
      expect(parseError.details.line).toBe(2)
    }
  })

  it('rejects non-object JSON roots at the root start position', () => {
    const text = '\uFEFF [1, 2]'
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.details).toEqual({ line: 1, column: 3, offset: 2 })
    }
  })

  it('reports BOM-aware offsets for syntax errors in pure JSON', () => {
    const text = '\uFEFF {"operations": []} trailing'
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.details.offset).toBe(text.indexOf('trailing'))
      expect(parseError.details.column).toBe(text.indexOf('trailing') + 1)
    }
  })
})

describe('parseAiOperationText wrapper validation', () => {
  it('rejects unknown top-level fields at the key position', () => {
    const text = '{\n  "summary": "s",\n  "operations": [],\n  "extra": 1\n}'
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.details).toEqual({ line: 4, column: 3, offset: 42, path: 'extra' })
      expect(parseError.suggestions && parseError.suggestions.length > 0).toBe(true)
    }
  })

  it('rejects missing and non-array operations', () => {
    const missing = '{\n  "summary": "s"\n}'
    try {
      parseAiOperationText(missing)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.details).toEqual({ line: 1, column: 1, offset: 0, path: 'operations' })
    }

    const nonArray = '{"operations": {}}'
    try {
      parseAiOperationText(nonArray)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.details).toEqual({ line: 1, column: 16, offset: 15, path: 'operations' })
    }
  })

  it('rejects a non-string summary at the value position', () => {
    const text = '{"summary": 123, "operations": []}'
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.details).toEqual({ line: 1, column: 13, offset: 12, path: 'summary' })
    }
  })

  it('rejects top-level confirmImpact with the exact message and key position', () => {
    const text = '{\n  "confirmImpact": true,\n  "operations": []\n}'
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_ai_format')
      expect(parseError.message).toBe('不允许确认字段 confirmImpact')
      expect(parseError.details).toEqual({
        line: 2,
        column: 3,
        offset: 4,
        path: 'confirmImpact',
      })
    }
  })
})

describe('parseAiOperationText operation validation', () => {
  it('rejects unknown operation fields at the key position with AI restriction suggestions', () => {
    const text = wrap([
      {
        op: 'upsert_place',
        targetFile: 'maps/places/town.toml',
        place: { id: 'x', name: 'X', type: 'outdoor' },
        extra: true,
      },
    ])
    const offset = text.indexOf('"extra"')
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_operations')
      expect(parseError.details).toEqual({
        ...sourcePositionAt(text, offset),
        operationIndex: 0,
        path: 'extra',
      })
      expect(parseError.suggestions).toContain('未知字段 extra')
      expect(parseError.suggestions).toContain(AI_RESTRICTION)
    }
  })

  it('rejects wrong nested field types at the value position', () => {
    const text = wrap([
      {
        op: 'upsert_place',
        targetFile: 'maps/places/town.toml',
        place: { id: 'x', name: 'X', type: 'outdoor', tags: 'bad' },
      },
    ])
    const offset = text.indexOf('"bad"')
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_operations')
      expect(parseError.details).toEqual({
        ...sourcePositionAt(text, offset),
        operationIndex: 0,
        path: 'place.tags',
      })
      expect(parseError.suggestions).toContain('tags 必须是字符串数组')
    }
  })

  it('traverses arrays in layout paths to the wrong value', () => {
    const text = wrap([
      {
        op: 'update_layout',
        targetFile: 'maps/layout/town.toml',
        layout: { nodes: [{ place: 'x', x: 'nope' }] },
      },
    ])
    const offset = text.indexOf('"nope"')
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_operations')
      expect(parseError.details).toEqual({
        ...sourcePositionAt(text, offset),
        operationIndex: 0,
        path: 'layout.nodes[0].x',
      })
    }
  })

  it('rejects confirmImpact inside an operation at the key position', () => {
    const text = wrap([
      {
        op: 'upsert_place',
        targetFile: 'maps/places/town.toml',
        place: { id: 'x', name: 'X', type: 'outdoor' },
        confirmImpact: true,
      },
    ])
    const offset = text.indexOf('"confirmImpact"')
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_operations')
      expect(parseError.details).toEqual({
        ...sourcePositionAt(text, offset),
        operationIndex: 0,
        path: 'confirmImpact',
      })
      expect(parseError.suggestions).toContain('AI 操作不允许字段 confirmImpact')
      expect(parseError.suggestions).toContain(AI_RESTRICTION)
    }
  })

  it('rejects cascadeChildren and allowEdgeCascade flags inside operations', () => {
    for (const key of ['cascadeChildren', 'allowEdgeCascade']) {
      const text = wrap([
        {
          op: 'upsert_place',
          targetFile: 'maps/places/town.toml',
          place: { id: 'x', name: 'X', type: 'outdoor' },
          [key]: true,
        },
      ])
      const offset = text.indexOf(`"${key}"`)
      try {
        parseAiOperationText(text)
        expect.unreachable()
      } catch (error) {
        const parseError = error as AiParseError
        expect(parseError.code).toBe('invalid_operations')
        expect(parseError.details).toEqual({
          ...sourcePositionAt(text, offset),
          operationIndex: 0,
          path: key,
        })
        expect(parseError.suggestions).toContain(`AI 操作不允许字段 ${key}`)
        expect(parseError.suggestions).toContain(AI_RESTRICTION)
      }
    }
  })

  it('forbids delete_node per shared AI validator', () => {
    const text = wrap([
      {
        op: 'delete_node',
        nodeId: 'inn',
        childDisposition: { kind: 'cascade' },
        allowEdgeCascade: true,
      },
    ])
    const offset = text.indexOf('"allowEdgeCascade"')
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_operations')
      expect(parseError.message).toContain('操作 #1')
      expect(parseError.details).toEqual({
        ...sourcePositionAt(text, offset),
        operationIndex: 0,
        path: 'allowEdgeCascade',
      })
      expect(
        parseError.suggestions && parseError.suggestions.some((s) => s.includes('delete_node')),
      ).toBe(true)
      expect(parseError.suggestions).toContain(AI_RESTRICTION)
    }
  })

  it('accepts a valid condition string without mistaking it for a confirmation flag', () => {
    const text = wrap([
      {
        op: 'upsert_edge_declaration',
        targetFile: 'maps/edges/town.toml',
        edge: {
          id: 'a_b',
          from: 'a',
          to: 'b',
          condition: 'traveler.factions.gumu != false',
        },
      },
    ])
    const result = parseAiOperationText(text)
    expect(result.operations).toEqual([
      {
        op: 'upsert_edge_declaration',
        targetFile: 'maps/edges/town.toml',
        edge: {
          id: 'a_b',
          from: 'a',
          to: 'b',
          time_cost: null,
          bidirectional: false,
          condition: 'traveler.factions.gumu != false',
          blocked_message: null,
        },
      },
    ])
  })

  it('limits issue suggestions to the first five reasons plus the AI restriction hint', () => {
    const text = wrap([
      {
        op: 'upsert_place',
        targetFile: 'maps/places/town.toml',
        place: {
          id: '',
          name: '',
          type: '',
          extra1: 1,
          extra2: 2,
          extra3: 3,
          extra4: 4,
          extra5: 5,
        },
      },
    ])
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.code).toBe('invalid_operations')
      expect(parseError.suggestions).toHaveLength(6)
      expect(parseError.suggestions?.[5]).toBe(AI_RESTRICTION)
    }
  })

  it('does not echo raw pasted content in errors', () => {
    const secret = 'SECRET_RAW_PAYLOAD_MARKER'
    const text = wrap([
      {
        op: 'upsert_place',
        targetFile: 'maps/places/town.toml',
        place: { id: 'x', name: 'X', type: 'outdoor' },
        extra: secret,
      },
    ])
    try {
      parseAiOperationText(text)
      expect.unreachable()
    } catch (error) {
      const parseError = error as AiParseError
      expect(parseError.message).not.toContain(secret)
      expect(JSON.stringify(parseError.details)).not.toContain(secret)
      expect(JSON.stringify(parseError.suggestions)).not.toContain(secret)
    }
  })
})

describe('AI parse route', () => {
  it('registers pack and parse routes and returns success without previewId', async () => {
    const { routes, registrar } = captureRoutes()
    registerAiRoutes(registrar, { rootDir: 'C:/nonexistent-root', clock: () => 1 })
    expect(routes.map((route) => [route.method, route.path])).toEqual([
      ['POST', '/api/studio/ai/pack'],
      ['POST', '/api/studio/ai/parse'],
    ])
    const handler = routes.find((route) => route.path === '/api/studio/ai/parse')!.handler
    const text = wrap([
      {
        op: 'upsert_place',
        targetFile: 'maps/places/town.toml',
        place: { id: 'x', name: 'X', type: 'outdoor' },
      },
    ])
    const reply = (await handler({ params: {}, body: { text } })) as StudioRouteReply
    expect(reply.status).toBe(200)
    expect(reply.body).toMatchObject({
      ok: true,
      summary: '摘要',
      warnings: [],
    })
    expect('previewId' in reply.body).toBe(false)
    const result = parseAiOperationText(text)
    expect('previewId' in result).toBe(false)
  })

  it('validates the request body shape as 422 invalid_ai_format at offset 0', async () => {
    const { routes, registrar } = captureRoutes()
    registerAiRoutes(registrar, { rootDir: 'C:/nonexistent-root', clock: () => 1 })
    const handler = routes.find((route) => route.path === '/api/studio/ai/parse')!.handler
    for (const body of [{ text: '{}', extra: 1 }, { text: 123 }, {}, null]) {
      const reply = (await handler({ params: {}, body })) as StudioRouteReply
      expect(reply.status).toBe(422)
      expect(reply.body).toMatchObject({
        ok: false,
        code: 'invalid_ai_format',
        details: { line: 1, column: 1, offset: 0, path: 'text' },
      })
    }
  })

  it('maps parse errors through apiError with details passed through toJsonValue', async () => {
    const { routes, registrar } = captureRoutes()
    registerAiRoutes(registrar, { rootDir: 'C:/nonexistent-root', clock: () => 1 })
    const handler = routes.find((route) => route.path === '/api/studio/ai/parse')!.handler
    const text = '{\n  "confirmImpact": true,\n  "operations": []\n}'
    const reply = (await handler({ params: {}, body: { text } })) as StudioRouteReply
    expect(reply.status).toBe(422)
    expect(reply.body).toMatchObject({
      ok: false,
      code: 'invalid_ai_format',
      message: '不允许确认字段 confirmImpact',
      details: { line: 2, column: 3, offset: 4, path: 'confirmImpact' },
    })
  })

  it('exposes AiParseError fields explicitly', () => {
    const details: AiParseErrorDetails = { line: 1, column: 1, offset: 0 }
    const error = new AiParseError('invalid_ai_format', '格式错误', details, ['提示'])
    expect(error.name).toBe('AiParseError')
    expect(error.status).toBe(422)
    expect(error.code).toBe('invalid_ai_format')
    expect(error.details).toBe(details)
    expect(error.suggestions).toEqual(['提示'])
  })
})

describe('toJsonValue apiError boundary', () => {
  it('converts AiParseErrorDetails and DiagnosticDto[] before passing to apiError', () => {
    const details: AiParseErrorDetails = {
      line: 2,
      column: 3,
      offset: 9,
      operationIndex: 0,
      path: 'place.id',
    }
    const response = apiError('invalid_ai_format', '格式错误', toJsonValue(details))
    expect(response.details).toEqual(details)

    const diagnostics: DiagnosticDto[] = [
      {
        severity: 'warning',
        category: 'layout',
        file: 'mods/demo/maps/layout/town.toml',
        path: 'layout.nodes[0]',
        message: '布局节点缺少位置',
        suggestion: '补充 x/y 坐标',
      },
    ]
    const diagnosticResponse = apiError('validation_failed', '校验失败', toJsonValue({ diagnostics }))
    expect(diagnosticResponse.details).toEqual({ diagnostics })
  })
})
