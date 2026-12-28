// @vitest-environment node
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type {
  AiPackResponse,
  StudioRouteHandler,
  StudioRouteRegistrar,
  StudioRouteRequest,
  StudioRouteReply,
} from '../../tools/map-studio/shared/contracts'
import {
  AiServiceError,
  OPERATION_JSON_SCHEMA,
  SUGGESTED_FILENAME,
  buildAiPack,
  registerAiPackRoute,
} from './ai-pack'
import type { AiPackContext } from './ai-pack'

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'map-studio-ai-pack-'))
  await mkdir(path.join(root, 'mods/demo/maps/places'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/regions'), { recursive: true })
  await mkdir(path.join(root, 'mods/demo/maps/edges'), { recursive: true })
  await mkdir(path.join(root, 'src/plugins/map-system/data/default'), { recursive: true })
  await writeFile(
    path.join(root, 'src/plugins/map-system/data/default/move.toml'),
    '[move]\nedge_default_time_cost = 10\n',
  )
  await writeFile(
    path.join(root, 'mods/demo/meta.toml'),
    '[meta]\nid = "demo"\nname = "演示"\nversion = "1.0.0"\nstarting_location = "square"\n',
  )
  await writeFile(
    path.join(root, 'mods/demo/maps/places/town.toml'),
    [
      '# 广场与客栈：保留中文注释',
      '[[places]]',
      'id = "square"',
      'name = "广场"',
      'type = "outdoor"',
      'tags = ["plaza"]',
      'parent = "town"',
      'access_condition = "traveler.factions.gumu != false"',
      '',
      '[[places]]',
      'id = "inn"',
      'name = "客栈"',
      'type = "building"',
      'parent = "town"',
      '',
      '[[places]]',
      'id = "alley"',
      'name = "小巷"',
      'type = "path"',
      'parent = "square"',
      '',
      '[[places]]',
      'id = "outside"',
      'name = "野外"',
      'type = "wild"',
      '',
    ].join('\n'),
  )
  await writeFile(
    path.join(root, 'mods/demo/maps/places/locked.toml'),
    '# 锁定文件：未知字段\n[[places]]\nid = "locked_place"\nname = "锁定"\ntype = "room"\nmystery = 1\n',
  )
  await writeFile(
    path.join(root, 'mods/demo/maps/regions/regions.toml'),
    [
      '[[regions]]',
      'id = "town"',
      'name = "城镇"',
      'tags = ["region"]',
      'default_entry = "square"',
      '',
    ].join('\n'),
  )
  await writeFile(
    path.join(root, 'mods/demo/maps/edges/town_edges.toml'),
    [
      '# 通道注释：默认耗时与双向简写',
      '[[edges]]',
      'id = "square_inn"',
      'from = "square"',
      'to = "inn"',
      'bidirectional = true',
      'condition = "traveler.factions.gumu != false"',
      'blocked_message = "路被挡住"',
      '',
      '[[edges]]',
      'id = "town_outside"',
      'from = "square"',
      'to = "outside"',
      'time_cost = 5',
      '',
    ].join('\n'),
  )
  return root
}

describe('AI task pack', () => {
  it('builds deterministic markdown with raw originals, summaries, neighbors and rules', async () => {
    const root = await makeRoot()
    const context: AiPackContext = { rootDir: root }
    const request = {
      modName: 'demo',
      userText: '把广场和客栈连起来',
      selection: {
        scopeId: 'town',
        includeRelatedEdges: true,
        includeDiagnostics: false,
      },
    }
    const pack: AiPackResponse = await buildAiPack(request, context)

    expect(pack.ok).toBe(true)
    expect(pack.suggestedFilename).toBe(SUGGESTED_FILENAME)
    expect(SUGGESTED_FILENAME).toBe('map-studio-task.md')
    expect(pack.includedNodeIds).toEqual(['alley', 'inn', 'square', 'town'])
    expect(pack.includedEdgeIds).toEqual([
      'square_inn:forward',
      'square_inn:reverse',
      'town_outside',
    ])

    const markdown = pack.markdown
    expect(markdown.startsWith('# Map Studio AI 任务包')).toBe(true)
    expect(markdown).toContain('demo')
    expect(markdown).toContain('演示')
    expect(markdown).toContain('## 用户原话')
    expect(markdown).toContain('把广场和客栈连起来')
    expect(markdown).toContain('## 范围与上下文')
    expect(markdown).toContain('## 原始文件原文（可能含注释/旧格式）')
    expect(markdown).toContain('### mods/demo/maps/places/town.toml（原始文件原文，可能含注释/旧格式）')
    expect(markdown).toContain('### mods/demo/maps/regions/regions.toml（原始文件原文，可能含注释/旧格式）')
    expect(markdown).toContain('### mods/demo/maps/edges/town_edges.toml（原始文件原文，可能含注释/旧格式）')
    expect(markdown).toContain('# 广场与客栈：保留中文注释')
    expect(markdown).toContain('# 通道注释：默认耗时与双向简写')
    expect(markdown).not.toContain('locked_place')
    expect(markdown).not.toContain('锁定文件：未知字段')
    expect(markdown).toContain('## 规范结构化摘要')
    expect(markdown).toContain('## 邻接摘要')
    expect(markdown).toContain('default_entry')
    expect(markdown).toContain('默认有效耗时：10')
    expect(markdown).toContain('square_inn:forward')
    expect(markdown).toContain('square_inn:reverse')
    expect(markdown).toContain('traveler.factions.<slug>')
    expect(markdown).toContain('delete_node')
    expect(markdown).toContain('confirmImpact')
    expect(markdown).toContain('additionalProperties')
    expect(markdown).toContain('## 操作规则与 DTO')
    expect(markdown).toContain('## 禁止事项')
    expect(markdown).toContain('## 输出格式')
    expect(markdown).toContain('"operations"')
    expect(markdown).toContain('```json')
    expect(markdown).not.toContain(root)
    expect(markdown).not.toContain('D:\\')
    expect(markdown).not.toContain('/Users/')
  })

  it('resolves selected base or expanded edge ids and ignores unknown ids', async () => {
    const root = await makeRoot()
    const pack = await buildAiPack(
      {
        modName: 'demo',
        userText: '只改选中的通道',
        selection: {
          selectedNodeIds: ['square', 'missing_node'],
          selectedEdgeIds: ['square_inn:forward', 'town_outside', 'missing_edge'],
          includeRelatedEdges: false,
          includeDiagnostics: false,
        },
      },
      { rootDir: root },
    )
    expect(pack.includedNodeIds).toEqual(['square'])
    expect(pack.includedEdgeIds).toEqual([
      'square_inn:forward',
      'square_inn:reverse',
      'town_outside',
    ])
    expect(pack.markdown).not.toContain('| inn | place |')
  })

  it('includes rendered diagnostics only when requested', async () => {
    const root = await makeRoot()
    const without = await buildAiPack(
      {
        modName: 'demo',
        userText: '看看',
        selection: { includeRelatedEdges: false, includeDiagnostics: false },
      },
      { rootDir: root },
    )
    const withDiagnostics = await buildAiPack(
      {
        modName: 'demo',
        userText: '看看',
        selection: { includeRelatedEdges: false, includeDiagnostics: true },
      },
      { rootDir: root },
    )
    expect(withDiagnostics.markdown).toContain('校验诊断数量：')
    expect(withDiagnostics.markdown.length).toBeGreaterThan(without.markdown.length)
  })

  it('exports a complete operation JSON schema with additionalProperties false', () => {
    const serialized = JSON.stringify(OPERATION_JSON_SCHEMA)
    expect(serialized).toContain('upsert_place')
    expect(serialized).toContain('upsert_region')
    expect(serialized).toContain('upsert_edge_declaration')
    expect(serialized).toContain('delete_edge_declaration')
    expect(serialized).toContain('move_item')
    expect(serialized).toContain('update_layout')
    expect(serialized).toContain('delete_node')
    expect(serialized).toContain('"additionalProperties":false')
  })

  it('rejects invalid requests with 400 bad_request details and unknown mods with 404', async () => {
    const root = await makeRoot()
    const context: AiPackContext = { rootDir: root }
    const validSelection = { includeRelatedEdges: false, includeDiagnostics: false }

    await expect(
      buildAiPack(
        { modName: 'demo', userText: 'x', selection: validSelection, extra: true },
        context,
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: 'bad_request',
      details: { path: 'extra' },
    })

    await expect(
      buildAiPack(
        { modName: 'demo', userText: '   ', selection: validSelection },
        context,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'bad_request', details: { path: 'userText' } })

    await expect(
      buildAiPack(
        {
          modName: 'demo',
          userText: 'x',
          selection: { ...validSelection, includeRelatedEdges: 'yes' },
        },
        context,
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: 'bad_request',
      details: { path: 'selection.includeRelatedEdges' },
    })

    await expect(
      buildAiPack(
        {
          modName: 'demo',
          userText: 'x',
          selection: { ...validSelection, selectedNodeIds: ['ok', 1] },
        },
        context,
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: 'bad_request',
      details: { path: 'selection.selectedNodeIds[1]' },
    })

    await expect(
      buildAiPack(
        { modName: 'demo', userText: 'x', selection: { ...validSelection, unknown: 1 } },
        context,
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: 'bad_request',
      details: { path: 'selection.unknown' },
    })

    await expect(
      buildAiPack({ modName: 'nope', userText: 'x', selection: validSelection }, context),
    ).rejects.toMatchObject({ status: 404, code: 'not_found' })

    await expect(
      buildAiPack(
        { modName: 'demo', userText: 'x', selection: { ...validSelection, scopeId: 'ghost' } },
        context,
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: 'bad_request',
      details: { path: 'selection.scopeId', reason: '作用域节点不存在' },
    })
  })

  it('exposes AiServiceError with explicit public fields', () => {
    const error = new AiServiceError(404, 'not_found', '不存在', { path: 'modName' })
    expect(error.name).toBe('AiServiceError')
    expect(error.status).toBe(404)
    expect(error.code).toBe('not_found')
    expect(error.message).toBe('不存在')
    expect(error.details).toEqual({ path: 'modName' })
  })

  it('registers POST /api/studio/ai/pack and maps AiServiceError through apiError', async () => {
    const root = await makeRoot()
    const routes: { method: string; path: string; handler: StudioRouteHandler }[] = []
    const registrar: StudioRouteRegistrar = {
      register(method, routePath, handler) {
        routes.push({ method, path: routePath, handler })
      },
    }
    registerAiPackRoute(registrar, { rootDir: root, clock: () => 1 })
    expect(routes).toHaveLength(1)
    expect(routes[0].method).toBe('POST')
    expect(routes[0].path).toBe('/api/studio/ai/pack')

    const request: StudioRouteRequest = {
      params: {},
      body: { modName: 'nope', userText: 'x', selection: { includeRelatedEdges: false, includeDiagnostics: false } },
    }
    const reply = (await routes[0].handler(request)) as StudioRouteReply
    expect(reply.status).toBe(404)
    expect(reply.body).toMatchObject({ ok: false, code: 'not_found' })
    expect(JSON.stringify(reply.body)).not.toContain(root)

    const okReply = (await routes[0].handler({
      params: {},
      body: {
        modName: 'demo',
        userText: '你好',
        selection: { includeRelatedEdges: true, includeDiagnostics: false },
      },
    })) as StudioRouteReply
    expect(okReply.status).toBe(200)
    expect(okReply.body).toMatchObject({ ok: true, suggestedFilename: 'map-studio-task.md' })
  })
})
