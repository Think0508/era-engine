import type { LoadedModMap } from './load-maps'
import type { CompiledMap, MapDiagnostic, PlaceDef, RegionDef } from '../../src/plugins/map-system/model'

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const mdCell = (value: unknown): string => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
const mermaidText = (value: unknown): string => String(value ?? '')
  .replace(/&/g, '#amp;').replace(/"/g, '#quot;').replace(/\|/g, '#124;').replace(/\r?\n/g, ' ')

function header(title: string): string[] {
  return [
    `# ${title}（生成物，勿手改）`,
    '',
    '> 自动生成：`npm run gen:map-docs`（`scripts/gen-map-docs.mjs`）；**勿手改**。校验：`npm run check:map-docs`。',
    '',
  ]
}
const sortMods = (mods: readonly LoadedModMap[]): LoadedModMap[] => [...mods].sort((a, b) => compareText(a.modName, b.modName))
const placesOf = (map: CompiledMap): PlaceDef[] => [...map.catalog.placeMap.values()].sort((a, b) => compareText(a.id, b.id))
const regionsOf = (map: CompiledMap): RegionDef[] =>
  [...map.catalog.nodeMap.values()].filter((node): node is RegionDef => node.kind === 'region').sort((a, b) => compareText(a.id, b.id))
const diagnosticsOf = (mod: LoadedModMap): MapDiagnostic[] => [...mod.result.diagnostics].sort((a, b) =>
  compareText(a.file, b.file) || compareText(a.path, b.path) || compareText(a.message, b.message))
const belongsTo = (map: CompiledMap, placeId: string, regionId: string): boolean =>
  placeId === regionId || map.catalog.ancestorsOf(placeId).some((ancestor) => ancestor.id === regionId)

export function renderWorldOverview(mods: readonly LoadedModMap[]): string {
  const lines = header('地图世界概览')
  lines.push('## 汇总', '', '| 模组 | 地点 | 区域 | 有向边 | 布局 | error | warning |', '|---|---:|---:|---:|---:|---:|---:|')
  for (const mod of sortMods(mods)) {
    const map = mod.result.map
    const diagnostics = diagnosticsOf(mod)
    lines.push(`| ${mdCell(mod.modName)} | ${map.catalog.placeMap.size} | ${regionsOf(map).length} | ${map.graph.edges().length} | ${map.layouts.size} | ${diagnostics.filter((d) => d.severity === 'error').length} | ${diagnostics.filter((d) => d.severity === 'warning').length} |`)
  }
  lines.push('')
  for (const mod of sortMods(mods)) {
    const map = mod.result.map
    lines.push(`## ${mod.modName}`, '', '### 区域', '', '| 区域 ID | 名称 | 默认入口 | 归属地点数 |', '|---|---|---|---:|')
    for (const region of regionsOf(map)) {
      const count = placesOf(map).filter((place) => belongsTo(map, place.id, region.id)).length
      lines.push(`| \`${mdCell(region.id)}\` | ${mdCell(region.name)} | \`${mdCell(region.defaultEntry)}\` | ${count} |`)
    }
    lines.push('', '### 地点类型', '', '| type | 数量 |', '|---|---:|')
    const byType = new Map<string, number>()
    for (const place of placesOf(map)) byType.set(place.type, (byType.get(place.type) ?? 0) + 1)
    for (const [type, count] of [...byType].sort(([a], [b]) => compareText(a, b))) lines.push(`| ${mdCell(type)} | ${count} |`)
    lines.push('', '### 布局', '')
    const layouts = [...map.layouts.values()].sort((a, b) => compareText(a.id, b.id))
    if (layouts.length === 0) {
      lines.push('> （无视觉布局）')
    } else {
      lines.push('| 布局 ID | 节点 | 连线 | 背景 |', '|---|---:|---:|---|')
      for (const layout of layouts) lines.push(`| \`${mdCell(layout.id)}\` | ${layout.nodes.length} | ${layout.links.length} | ${mdCell(layout.background ?? '—')} |`)
    }
    lines.push('')
  }
  return lines.join('\n').replace(/\n+$/, '') + '\n'
}

export function renderRegionMermaid(mods: readonly LoadedModMap[]): string {
  const lines = header('地图区域 Mermaid')
  for (const mod of sortMods(mods)) {
    const map = mod.result.map
    lines.push(`## ${mod.modName}`, '')
    const regions = regionsOf(map)
    if (regions.length === 0) { lines.push('> （无区域）', ''); continue }
    for (const region of regions) {
      lines.push(`### ${region.name}（\`${region.id}\`）`, '', `默认入口：\`${region.defaultEntry}\``, '', '```mermaid', 'flowchart TD')
      const members = placesOf(map).filter((place) => belongsTo(map, place.id, region.id))
      const memberIds = new Set(members.map((place) => place.id))
      const edges = map.graph.edges().filter((edge) => memberIds.has(edge.from))
      const includedIds = [...new Set([...members.map((place) => place.id), ...edges.map((edge) => edge.to)])].sort(compareText)
      const alias = new Map(includedIds.map((id, index) => [id, `p${index}`]))
      for (const id of includedIds) {
        const place = map.catalog.getPlace(id)!
        const marks = [id === region.defaultEntry ? '默认入口' : '', memberIds.has(id) ? '' : '区域外'].filter(Boolean).join(' · ')
        lines.push(`  ${alias.get(id)}["${mermaidText(`${place.name}（${id}）${marks ? ` · ${marks}` : ''}`)}"]`)
      }
      for (const edge of edges) {
        lines.push(`  ${alias.get(edge.from)} -->|"${mermaidText(`${edge.timeCost} 分钟 · ${edge.id}`)}"| ${alias.get(edge.to)}`)
      }
      if (edges.length === 0) lines.push('  %% 该区域没有从归属地点出发的边')
      lines.push('```', '')
    }
  }
  return lines.join('\n').replace(/\n+$/, '') + '\n'
}

export function renderHierarchy(mods: readonly LoadedModMap[]): string {
  const lines = header('地图地点层级')
  for (const mod of sortMods(mods)) {
    const map = mod.result.map
    lines.push(`## ${mod.modName}`, '')
    const nodes = [...map.catalog.nodeMap.values()].sort((a, b) => compareText(a.id, b.id))
    if (nodes.length === 0) { lines.push('> （无地点）', ''); continue }
    const children = new Map<string | null, typeof nodes>()
    for (const node of nodes) {
      const list = children.get(node.parent) ?? []
      list.push(node)
      children.set(node.parent, list)
    }
    const seen = new Set<string>()
    const label = (node: PlaceDef | RegionDef): string => {
      if (node.kind === 'region') {
        const type = node.type ? ` · type=${node.type}` : ''
        const tags = node.tags.length ? ` · tags=${node.tags.join(',')}` : ''
        return `[区域] ${node.name} \`${node.id}\`${type} · 默认入口=\`${node.defaultEntry}\`${tags}`
      }
      const tags = node.tags.length ? ` · tags=${node.tags.join(',')}` : ''
      const condition = node.accessCondition ? ' · 有进入条件' : ''
      return `[地点] ${node.name} \`${node.id}\` · type=${node.type}${tags}${condition}`
    }
    const walk = (node: PlaceDef | RegionDef, depth: number): void => {
      if (seen.has(node.id)) return
      seen.add(node.id)
      lines.push(`${'  '.repeat(depth)}- ${label(node)}`)
      for (const child of (children.get(node.id) ?? []).sort((a, b) => compareText(a.id, b.id))) walk(child, depth + 1)
    }
    for (const root of (children.get(null) ?? []).sort((a, b) => compareText(a.id, b.id))) walk(root, 0)
    for (const node of nodes) if (!seen.has(node.id)) walk(node, 0)
    lines.push('')
  }
  return lines.join('\n').replace(/\n+$/, '') + '\n'
}

export function renderRouteDiagnostics(mods: readonly LoadedModMap[]): string {
  const lines = header('地图路线诊断（开发者视图）')
  lines.push('> 本文件包含完整条件表达式，仅供开发者调试；玩家 UI 只显示 `blocked_message` 或通用提示。', '')
  for (const mod of sortMods(mods)) {
    const map = mod.result.map
    lines.push(`## ${mod.modName}`, '', '### 校验诊断', '')
    const diagnostics = diagnosticsOf(mod)
    if (diagnostics.length === 0) {
      lines.push('- 无 error / warning。')
    } else {
      for (const d of diagnostics) lines.push(`- **${d.severity}** \`${d.file}\` \`${d.path}\`：${d.message}（修复：${d.suggestion}）`)
    }
    lines.push('', '### 边与条件', '', '| 边 ID | 起点 | 终点 | 耗时 | 条件 | 阻挡提示 |', '|---|---|---|---:|---|---|')
    const edges = map.graph.edges()
    for (const edge of edges) {
      const from = map.catalog.getPlace(edge.from)?.name ?? edge.from
      const to = map.catalog.getPlace(edge.to)?.name ?? edge.to
      lines.push(`| \`${mdCell(edge.id)}\` | ${mdCell(from)}（\`${mdCell(edge.from)}\`） | ${mdCell(to)}（\`${mdCell(edge.to)}\`） | ${edge.timeCost} | ${edge.condition ? `\`${mdCell(edge.condition)}\`` : '—'} | ${edge.blockedMessage ? mdCell(edge.blockedMessage) : '—'} |`)
    }
    if (edges.length === 0) lines.push('| — | — | — | — | — | — |')
    lines.push('')
  }
  return lines.join('\n').replace(/\n+$/, '') + '\n'
}

export interface GeneratedMapDocs {
  files: Record<string, string>
  hasErrors: boolean
}

export function generateMapDocs(mods: readonly LoadedModMap[]): GeneratedMapDocs {
  return {
    files: {
      'world-overview.md': renderWorldOverview(mods),
      'regions.md': renderRegionMermaid(mods),
      'hierarchy.md': renderHierarchy(mods),
      'route-diagnostics.md': renderRouteDiagnostics(mods),
    },
    hasErrors: mods.some((mod) => mod.result.diagnostics.some((d) => d.severity === 'error')),
  }
}
