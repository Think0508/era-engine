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
  AI_OPERATION_SCHEMA,
  AiServiceError,
  OPERATION_JSON_SCHEMA,
  SUGGESTED_FILENAME,
  buildAiPack,
  registerAiPackRoute,
} from './ai-pack'
import type { AiPackContext } from './ai-pack'
import { validateAndNormalizeOperations } from './operations'
import { loadModWorkspace } from './workspace'

const AI_ALLOWED_OPS = [
  'upsert_place',
  'upsert_region',
  'upsert_edge_declaration',
  'delete_edge_declaration',
  'move_item',
  'update_layout',
] as const
const AI_FORBIDDEN_KEYS = [
  'confirmImpact',
  'confirm',
  'confirmed',
  'confirmation',
  'cascadeChildren',
  'allowEdgeCascade',
  'permission',
  'permissions',
  'canConfirm',
  'allowCascade',
  'force',
] as const

interface SchemaNode {
  title?: string
  type?: string | string[]
  required?: string[]
  additionalProperties?: boolean
  properties?: Record<string, SchemaNode>
  items?: SchemaNode
  anyOf?: SchemaNode[]
  minimum?: number
  minItems?: number
  maxItems?: number
}

function extractJsonBlocks(markdown: string): string[] {
  return [...markdown.matchAll(/```json\r?\n([\s\S]*?)\r?\n```/g)].map((match) => match[1])
}

function collectObjectSchemas(node: SchemaNode, output: SchemaNode[]): void {
  if (node.type === 'object') output.push(node)
  for (const child of Object.values(node.properties ?? {})) collectObjectSchemas(child, output)
  if (node.items) collectObjectSchemas(node.items, output)
  for (const branch of node.anyOf ?? []) collectObjectSchemas(branch, output)
}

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
    expect(markdown).toContain('上下文大小提示：已按条目精确截取大文件内容以节省 token（选中 4 个节点、2 条边声明）')
    expect(markdown).toContain('## 原始文件原文（小文件全文）与相关条目原文片段')
    expect(markdown).toContain('原始文件原文（小文件全文）')
    expect(markdown).toContain('### mods/demo/maps/places/town.toml（原始文件原文，小文件全文）')
    expect(markdown).toContain('### mods/demo/maps/regions/regions.toml（原始文件原文，小文件全文）')
    expect(markdown).toContain('### mods/demo/maps/edges/town_edges.toml（原始文件原文，小文件全文）')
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
    expect(markdown).not.toContain('示例对象')
    expect((markdown.match(/^```json$/gm) ?? []).length).toBe(2)

    // Neighbor lines stay concise: no redundant fields or empty placeholders.
    expect(markdown).toContain(
      '- square_inn:forward square → inn · 10 分钟 · 条件 traveler.factions.gumu != false · 受阻提示 路被挡住',
    )
    expect(markdown).toContain('- town_outside square → outside · 5 分钟')
    expect(markdown).not.toContain('timeCost=')
    expect(markdown).not.toContain('declarationId=')
    expect(markdown).not.toContain('condition=无')
    expect(markdown).not.toContain('blockedMessage=无')
    expect(markdown).not.toContain('direction=')
    expect(markdown).not.toContain('| 展开 ID |')
    expect(markdown).toContain('| base id | 起终点 | 耗时(原始/有效) | 双向 | 条件/受阻 | 来源文件 |')
    expect(markdown).toContain(
      '| square_inn | square → inn | 默认/10 | true | 条件：traveler.factions.gumu != false；受阻提示：路被挡住 | mods/demo/maps/edges/town_edges.toml |',
    )
    expect(markdown).toContain(
      '| town_outside | square → outside | 5 | false | - | mods/demo/maps/edges/town_edges.toml |',
    )
    expect(markdown).not.toContain(root)
    expect(markdown).not.toContain('D:\\')
    expect(markdown).not.toContain('/Users/')
  })

  it('emits exactly one AI-only JSON schema and one valid compact example', async () => {
    const root = await makeRoot()
    const pack = await buildAiPack(
      {
        modName: 'demo',
        userText: '把广场和客栈连起来',
        selection: {
          scopeId: 'town',
          includeRelatedEdges: true,
          includeDiagnostics: false,
        },
      },
      { rootDir: root },
    )
    const blocks = extractJsonBlocks(pack.markdown)
    expect(blocks).toHaveLength(2)

    const schema = JSON.parse(blocks[0]) as SchemaNode
    const variants = schema.anyOf ?? []
    expect(variants.map((variant) => variant.title).sort()).toEqual([...AI_ALLOWED_OPS].sort())
    const schemaText = JSON.stringify(schema)
    expect(schemaText).not.toContain('delete_node')
    for (const forbidden of AI_FORBIDDEN_KEYS) {
      expect(schemaText).not.toContain(forbidden)
    }

    const expectedTopLevel: Record<string, { properties: string[]; required: string[] }> = {
      upsert_place: {
        properties: ['op', 'targetFile', 'place'],
        required: ['op', 'targetFile', 'place'],
      },
      upsert_region: {
        properties: ['op', 'targetFile', 'region'],
        required: ['op', 'targetFile', 'region'],
      },
      upsert_edge_declaration: {
        properties: ['op', 'targetFile', 'edge'],
        required: ['op', 'targetFile', 'edge'],
      },
      delete_edge_declaration: {
        properties: ['op', 'sourceFile', 'baseId'],
        required: ['op', 'sourceFile', 'baseId'],
      },
      move_item: {
        properties: ['op', 'kind', 'declarationId', 'sourceFile', 'targetFile'],
        required: ['op', 'kind', 'declarationId', 'sourceFile', 'targetFile'],
      },
      update_layout: {
        properties: ['op', 'targetFile', 'layout'],
        required: ['op', 'targetFile', 'layout'],
      },
    }
    const byTitle = new Map(variants.map((variant) => [variant.title ?? '', variant]))
    for (const op of AI_ALLOWED_OPS) {
      const variant = byTitle.get(op)
      expect(variant).toBeDefined()
      expect(Object.keys(variant?.properties ?? {}).sort()).toEqual(
        [...expectedTopLevel[op].properties].sort(),
      )
      expect([...(variant?.required ?? [])].sort()).toEqual(
        [...expectedTopLevel[op].required].sort(),
      )
    }

    const placeSchema = byTitle.get('upsert_place')?.properties?.place
    expect(Object.keys(placeSchema?.properties ?? {}).sort()).toEqual(
      ['access_condition', 'id', 'name', 'parent', 'tags', 'type'].sort(),
    )
    expect([...(placeSchema?.required ?? [])].sort()).toEqual(['id', 'name', 'type'])

    const regionSchema = byTitle.get('upsert_region')?.properties?.region
    expect(Object.keys(regionSchema?.properties ?? {}).sort()).toEqual(
      ['default_entry', 'id', 'name', 'parent', 'tags', 'type'].sort(),
    )
    expect([...(regionSchema?.required ?? [])].sort()).toEqual([
      'default_entry',
      'id',
      'name',
    ])

    const edgeSchema = byTitle.get('upsert_edge_declaration')?.properties?.edge
    expect(Object.keys(edgeSchema?.properties ?? {}).sort()).toEqual(
      ['bidirectional', 'blocked_message', 'condition', 'from', 'id', 'time_cost', 'to'].sort(),
    )
    expect([...(edgeSchema?.required ?? [])].sort()).toEqual(['from', 'id', 'to'])
    expect(edgeSchema?.properties?.time_cost).toMatchObject({
      type: ['integer', 'null'],
      minimum: 0,
    })

    const layoutSchema = byTitle.get('update_layout')?.properties?.layout
    expect(Object.keys(layoutSchema?.properties ?? {}).sort()).toEqual(
      ['background', 'links', 'nodes', 'removeLinkEdges', 'removeNodePlaces', 'zoom_levels'].sort(),
    )
    expect(layoutSchema?.properties?.zoom_levels).toMatchObject({
      type: 'integer',
      minimum: 1,
    })
    expect(layoutSchema?.properties?.nodes?.items?.properties?.x).toMatchObject({ type: 'number' })
    expect(layoutSchema?.properties?.links?.items?.properties?.points).toMatchObject({
      minItems: 2,
    })
    expect(layoutSchema?.properties?.links?.items?.properties?.zoom).toMatchObject({
      type: ['array', 'null'],
      minItems: 2,
      maxItems: 2,
    })

    const objectSchemas: SchemaNode[] = []
    collectObjectSchemas(schema, objectSchemas)
    expect(objectSchemas.length).toBeGreaterThan(0)
    for (const objectSchema of objectSchemas) {
      expect(objectSchema.additionalProperties).toBe(false)
    }

    const example = JSON.parse(blocks[1]) as { summary?: unknown; operations?: unknown }
    expect(typeof example.summary).toBe('string')
    const validation = validateAndNormalizeOperations(example.operations, { aiMode: true })
    expect(validation).toMatchObject({ ok: true })
    if (typeof example.summary === 'string') {
      expect(pack.markdown.split(example.summary)).toHaveLength(2)
    }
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

  it('extracts only selected raw edge blocks from large edge files and saves tokens', async () => {
    const root = await makeRoot()
    const trunkRel = 'mods/demo/maps/edges/huge_trunk.toml'
    const trunkLines: string[] = [
      '# 大型边文件：包含大量无关条目',
      '',
      '# 选中边 A 的注释',
      '[[edges]]',
      'id = "edge_a"',
      'from = "square"',
      'to = "inn"',
      'time_cost = 3',
      '',
      '# 选中边 B 的注释',
      '[[edges]]',
      'id = "edge_b"',
      'from = "square"',
      'to = "alley"',
      'time_cost = 4',
      '',
    ]
    trunkLines.push(
      '# 无关边 edge_ab 注释（不得与 edge_a 混淆）',
      '[[edges]]',
      'id = "edge_ab"',
      'from = "far_a"',
      'to = "far_b"',
      'blocked_message = "edge_ab_marker"',
      '',
    )
    const padding = 'x'.repeat(450)
    for (let i = 1; i <= 49; i += 1) {
      const suffix = String(i).padStart(2, '0')
      trunkLines.push(
        `# 无关边注释 ${suffix}`,
        '[[edges]]',
        `id = "edge_unrelated_${suffix}"`,
        `from = "far_a_${suffix}"`,
        `to = "far_b_${suffix}"`,
        `blocked_message = "unrelated_marker_${suffix}_${padding}"`,
        '',
      )
    }
    const trunkText = trunkLines.join('\n')
    expect(trunkText.length).toBeGreaterThan(12_000)
    await writeFile(path.join(root, trunkRel), trunkText)

    const pack = await buildAiPack(
      {
        modName: 'demo',
        userText: '只处理广场相关的两条新边',
        selection: {
          selectedNodeIds: ['square'],
          includeRelatedEdges: true,
          includeDiagnostics: false,
        },
      },
      { rootDir: root },
    )
    const markdown = pack.markdown

    // Only the two selected edge blocks (plus their preceding comments) are excerpted.
    expect(markdown).toContain('相关条目原文片段')
    expect(markdown).toContain('文件较大，仅摘录所选条目原文以节省上下文')
    expect(markdown).toContain('### mods/demo/maps/edges/huge_trunk.toml（相关条目原文片段）')
    expect(markdown).toContain('# 选中边 A 的注释')
    expect(markdown).toContain('id = "edge_a"')
    expect(markdown).toContain('# 选中边 B 的注释')
    expect(markdown).toContain('id = "edge_b"')
    expect(markdown).toContain('from = "square"')
    expect(markdown).not.toContain('无关边注释')
    expect(markdown).not.toContain('无关边 edge_ab 注释（不得与 edge_a 混淆）')
    expect(markdown).not.toContain('id = "edge_ab"')
    expect(markdown).not.toContain('edge_ab_marker')
    expect(markdown).not.toContain('edge_unrelated_')
    expect(markdown).not.toContain('unrelated_marker_')

    // Compare against the old pack that embedded the entire large file verbatim.
    const bigHeading = '### mods/demo/maps/edges/huge_trunk.toml（相关条目原文片段）'
    const bigStart = markdown.indexOf(bigHeading)
    expect(bigStart).toBeGreaterThan(-1)
    const bigEnd = markdown.indexOf('\n## 规范结构化摘要', bigStart)
    const bigSectionLength = markdown.slice(bigStart, bigEnd).length
    const oldBigSection = `### mods/demo/maps/edges/huge_trunk.toml（原始文件原文，可能含注释/旧格式）\n\n\`\`\`toml\n${trunkText}\n\`\`\`\n\n`
    const fullFilePackLength = markdown.length - bigSectionLength + oldBigSection.length
    const ratio = markdown.length / fullFilePackLength
    console.log(
      `[ai-pack] large-edge pack=${markdown.length} chars, full-file-pack=${fullFilePackLength} chars, saving=${fullFilePackLength - markdown.length} chars, ratio=${ratio.toFixed(3)}`,
    )
    expect(ratio).toBeLessThan(0.45)
  })

  it('produces a compact pack for luoyang in the real mods/武侠 workspace', async () => {
    const repoRoot = process.cwd()
    const loaded = await loadModWorkspace(repoRoot, '武侠')
    const luoyang = loaded.workspace.places.find((place) => place.id === 'luoyang')
    expect(luoyang).toBeDefined()
    const declarations = loaded.workspace.edgeDeclarations.filter(
      (declaration) => declaration.from === 'luoyang' || declaration.to === 'luoyang',
    )
    expect(declarations.length).toBeGreaterThan(0)
    const involvedFiles = new Set<string>([
      luoyang!.sourceFile,
      ...declarations.map((declaration) => declaration.sourceFile),
    ])
    const involvedOriginalChars = loaded.workspace.mapFiles
      .filter((file) => involvedFiles.has(file.file))
      .reduce((sum, file) => sum + file.originalText.length, 0)

    const pack = await buildAiPack(
      {
        modName: '武侠',
        userText: '给洛阳补一条出城通道',
        selection: {
          selectedNodeIds: ['luoyang'],
          includeRelatedEdges: true,
          includeDiagnostics: false,
        },
      },
      { rootDir: repoRoot },
    )
    const markdown = pack.markdown
    expect(markdown).toContain('上下文大小提示：已按条目精确截取大文件内容以节省 token')
    expect(markdown).toContain('相关条目原文片段')
    expect(markdown).toContain('文件较大，仅摘录所选条目原文以节省上下文')
    expect(markdown).not.toContain('edge_chengdu_xiangyang')

    const rawStart = markdown.indexOf('## 原始文件原文')
    expect(rawStart).toBeGreaterThan(-1)
    const rawEnd = markdown.indexOf('## 规范结构化摘要', rawStart)
    expect(rawEnd).toBeGreaterThan(rawStart)
    const rawSection = markdown.slice(rawStart, rawEnd)
    const rawSectionChars = rawSection.length
    let emittedRawContentChars = 0
    for (const match of rawSection.matchAll(/^(`{3,})toml\n([\s\S]*?)\n\1$/gm)) {
      emittedRawContentChars += match[2].length
    }
    // Report character counts for the task record.
    console.log(
      `[ai-pack] luoyang pack=${markdown.length} chars, raw-section=${rawSectionChars} chars, emitted-raw-content=${emittedRawContentChars} chars, involved-originals=${involvedOriginalChars} chars, emitted-ratio=${(emittedRawContentChars / involvedOriginalChars).toFixed(3)}`,
    )
    expect(emittedRawContentChars).toBeLessThan(involvedOriginalChars * 0.5)
    expect(markdown.length).toBeLessThanOrEqual(14_000)

    const blocks = extractJsonBlocks(markdown)
    expect(blocks).toHaveLength(2)
    const parsedBlocks = blocks.map((block) => JSON.parse(block) as Record<string, unknown>)
    expect(Array.isArray(parsedBlocks[0].anyOf)).toBe(true)
    const exampleOperations = Array.isArray(parsedBlocks[1].operations)
      ? parsedBlocks[1].operations
      : null
    expect(validateAndNormalizeOperations(exampleOperations, { aiMode: true })).toMatchObject({
      ok: true,
    })
    for (const rule of [
      'place 与 region 的区别',
      'parent 不创建通路',
      '边端点',
      'bidirectional 简写',
      'ID 规范',
      'time_cost',
      '条件字段域',
      '锁定文件',
      '摘要权威性与原文参考',
      'upsert 完整替换语义',
      '禁止确认字段',
      '禁止删除节点',
      '不要编造占位内容',
      '返回格式',
    ]) {
      expect(markdown).toContain(rule)
    }
  })

  it('emits a canonical fallback snippet when a large file selected block is not matched', async () => {
    const root = await makeRoot()
    const edgesRel = 'mods/demo/maps/edges/fallback_edges.toml'
    const lines: string[] = [
      '[[edges]] # 旧写法：头部带注释，无法作为精确原文块摘录',
      'id = "fallback_edge"',
      'from = "square"',
      'to = "inn"',
      'time_cost = 7',
      '',
    ]
    const padding = 'y'.repeat(220)
    for (let i = 1; i <= 20; i += 1) {
      const suffix = String(i).padStart(2, '0')
      lines.push(
        '[[edges]]',
        `id = "fallback_unrelated_${suffix}"`,
        `from = "far_a_${suffix}"`,
        `to = "far_b_${suffix}"`,
        `blocked_message = "${padding}_${suffix}"`,
        '',
      )
    }
    const fallbackText = lines.join('\n')
    expect(fallbackText.length).toBeGreaterThan(4000)
    await writeFile(path.join(root, edgesRel), fallbackText)

    const pack = await buildAiPack(
      {
        modName: 'demo',
        userText: '使用回退片段',
        selection: {
          selectedNodeIds: ['square'],
          includeRelatedEdges: true,
          includeDiagnostics: false,
        },
      },
      { rootDir: root },
    )
    expect(pack.includedEdgeIds).toContain('fallback_edge')
    expect(pack.markdown).toContain('规范回退片段')
    expect(pack.markdown).toContain('id = "fallback_edge"')
    expect(pack.markdown).toContain('time_cost = 7')
    expect(pack.markdown).not.toContain('fallback_unrelated_01')
  })

  it('exports an AI-only operation JSON schema with additionalProperties false', () => {
    expect(AI_OPERATION_SCHEMA).toBe(OPERATION_JSON_SCHEMA)
    const serialized = JSON.stringify(OPERATION_JSON_SCHEMA)
    for (const op of AI_ALLOWED_OPS) {
      expect(serialized).toContain(op)
    }
    expect(serialized).not.toContain('delete_node')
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
