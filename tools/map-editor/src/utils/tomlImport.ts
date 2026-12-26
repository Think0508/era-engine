import type { MapNode } from '../types/node'
import type { MapEdge, EdgeDirection } from '../types/edge'

export interface ImportResult {
  nodes: MapNode[]
  edges: MapEdge[]
}

function categoryOf(file: string): 'places' | 'regions' | 'edges' | null {
  if (/(^|\/)places\/[^/]+\.toml$/.test(file)) return 'places'
  if (/(^|\/)regions\/[^/]+\.toml$/.test(file)) return 'regions'
  if (/(^|\/)edges\/[^/]+\.toml$/.test(file)) return 'edges'
  return null
}

export async function parseTopologyFiles(files: Record<string, string>): Promise<ImportResult> {
  const { default: parse } = await import('@iarna/toml/parse-string.js')
  const nodes: MapNode[] = []
  const edges: MapEdge[] = []
  const nodeIds = new Set<string>()
  for (const file of Object.keys(files).sort()) {
    const category = categoryOf(file)
    if (!category) continue
    let data: any
    try {
      data = parse(files[file])
    } catch (error) {
      throw new Error(`${file}: TOML 解析失败：${error instanceof Error ? error.message : String(error)}`)
    }
    if (category === 'places') {
      for (const [index, entry] of (data.places ?? []).entries()) {
        if (typeof entry?.id !== 'string' || !entry.id.trim()) {
          throw new Error(`${file}: places[${index}] 缺少必填字符串字段 id`)
        }
        if (nodeIds.has(entry.id)) throw new Error(`${file}: places[${index}] id '${entry.id}' 重复`)
        nodeIds.add(entry.id)
        nodes.push({
          id: entry.id,
          name: typeof entry.name === 'string' ? entry.name : entry.id,
          kind: 'place',
          type: typeof entry.type === 'string' ? entry.type : '',
          parent: typeof entry.parent === 'string' && entry.parent ? entry.parent : null,
          tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
          ...(typeof entry.access_condition === 'string' ? { accessCondition: entry.access_condition } : {}),
          visible: true,
          position: { x: 0, y: 0 },
          collapsed: false,
        })
      }
    } else if (category === 'regions') {
      for (const [index, entry] of (data.regions ?? []).entries()) {
        if (typeof entry?.id !== 'string' || !entry.id.trim()) {
          throw new Error(`${file}: regions[${index}] 缺少必填字符串字段 id`)
        }
        if (nodeIds.has(entry.id)) throw new Error(`${file}: regions[${index}] id '${entry.id}' 重复`)
        nodeIds.add(entry.id)
        nodes.push({
          id: entry.id,
          name: typeof entry.name === 'string' ? entry.name : entry.id,
          kind: 'region',
          type: typeof entry.type === 'string' ? entry.type : '',
          parent: typeof entry.parent === 'string' && entry.parent ? entry.parent : null,
          tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
          ...(typeof entry.default_entry === 'string' ? { defaultEntry: entry.default_entry } : {}),
          visible: true,
          position: { x: 0, y: 0 },
          collapsed: false,
        })
      }
    } else {
      for (const [index, entry] of (data.edges ?? []).entries()) {
        if (typeof entry?.id !== 'string' || !entry.id.trim()) {
          throw new Error(`${file}: edges[${index}] 缺少必填字符串字段 id`)
        }
        const direction: EdgeDirection = entry?.bidirectional === true ? 'bidirectional' : 'directed'
        edges.push({
          id: entry.id,
          from: String(entry?.from ?? ''),
          to: String(entry?.to ?? ''),
          timeCost: typeof entry?.time_cost === 'number' ? entry.time_cost : 10,
          direction,
          ...(typeof entry?.condition === 'string' ? { condition: entry.condition } : {}),
          ...(typeof entry?.blocked_message === 'string' ? { blockedMessage: entry.blocked_message } : {}),
        })
      }
    }
  }
  return { nodes, edges }
}

export async function importFromDir(mapsDir: string): Promise<ImportResult> {
  const { readDir, readTextFile, exists } = await import('@tauri-apps/plugin-fs')
  const files: Record<string, string> = {}
  for (const category of ['places', 'regions', 'edges'] as const) {
    const dir = `${mapsDir}/${category}`
    if (!(await exists(dir))) continue
    for (const entry of (await readDir(dir)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (entry.isFile && entry.name.endsWith('.toml')) {
        files[`${category}/${entry.name}`] = await readTextFile(`${dir}/${entry.name}`)
      }
    }
  }
  if (Object.keys(files).length === 0) return { nodes: [], edges: [] }
  return parseTopologyFiles(files)
}
