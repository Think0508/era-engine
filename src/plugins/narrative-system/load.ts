import { errorReporter } from '../../core/error-reporter'
import { parseFile } from '../../core/mod-parse/shared'
import type { LoadedMod, RawTomlMap } from '../../core/mod-types'
import type { StyledTalkDisplay } from '../../core/talk-display'
import { classifyNarrativePath } from './paths'
import type {
  NarrativeBlock, NarrativeCatalog, NarrativeEventDecl, NarrativeLayer, NarrativeLine,
} from './types'

const LAYER_ORDER: NarrativeLayer[] = ['default', 'mod', 'character']
// 注释：与 StyledTalkDisplay 对齐——新增展示字段时这里不补就编译失败（防静默丢字段）
const LINE_KEYS: readonly (keyof StyledTalkDisplay)[] = ['style', 'trigger', 'display', 'speed', 'pause', 'color', 'size', 'font']

function normalizeLine(raw: unknown): NarrativeLine | null {
  if (typeof raw === 'string') return { speaker: 'narrator', text: raw }
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, any>
  if (typeof obj.text !== 'string' || obj.text.length === 0) return null
  const line: NarrativeLine = { speaker: obj.speaker ?? 'narrator', text: obj.text }
  for (const key of LINE_KEYS) {
    if (obj[key] !== undefined) (line as any)[key] = obj[key]
  }
  return line
}

export function loadNarrativeCatalog(rawTomlMap: RawTomlMap, _mod: LoadedMod, modName: string): NarrativeCatalog {
  const catalog: NarrativeCatalog = { events: new Map(), blocks: new Map(), phrases: new Map() }
  const paths = Object.keys(rawTomlMap).sort()
  for (const layer of LAYER_ORDER) {
    for (const path of paths) {
      if (classifyNarrativePath(path, modName) !== layer) continue
      let data: Record<string, any>
      try {
        data = parseFile(path, rawTomlMap[path])
      } catch (err) {
        errorReporter.report({
          source: 'narrative-system', severity: 'error', file: path,
          message: `TOML 解析失败：${err instanceof Error ? err.message : String(err)}`,
          suggestion: '检查 TOML 语法（引号/表头/重复键）',
        })
        continue
      }
      collectEvents(catalog, data, path)
      collectBlocks(catalog, data, path, layer)
      collectPhrases(catalog, data, path, layer)
    }
  }
  validateCatalog(catalog)
  return catalog
}

function collectEvents(catalog: NarrativeCatalog, data: Record<string, any>, file: string): void {
  for (const raw of (data.events as any[]) ?? []) {
    if (!raw || typeof raw.id !== 'string' || !raw.id.includes(':')) {
      errorReporter.report({
        source: 'narrative-system', severity: 'error', file,
        message: `事件声明缺少合法 id（应形如 "instruction:rest"）：${JSON.stringify(raw)}`,
        suggestion: '为 [[events]] 补 id = "{领域}:{动作}"',
      })
      continue
    }
    const existing = catalog.events.get(raw.id)
    if (existing) {
      errorReporter.report({
        source: 'narrative-system', severity: 'error', file,
        message: `事件 '${raw.id}' 重复声明（已存在于 ${existing.file}）`,
        suggestion: '事件 id 全局唯一；删除其中一处声明',
      })
      continue
    }
    const decl: NarrativeEventDecl = {
      id: raw.id,
      owner: typeof raw.owner === 'string' && raw.owner ? raw.owner : 'unknown',
      description: raw.description,
      roles: Array.isArray(raw.roles) ? raw.roles : [],
      params: Array.isArray(raw.params) ? raw.params : [],
      source: raw.source,
      file,
    }
    catalog.events.set(decl.id, decl)
  }
}

function collectBlocks(catalog: NarrativeCatalog, data: Record<string, any>, file: string, layer: NarrativeLayer): void {
  for (const raw of (data.blocks as any[]) ?? []) {
    if (!raw || typeof raw.event !== 'string') {
      errorReporter.report({
        source: 'narrative-system', severity: 'error', file,
        message: '叙事块缺少 event 字段', suggestion: '补 event = "instruction:xxx"',
      })
      continue
    }
    const lines = (Array.isArray(raw.lines) ? raw.lines : []).map(normalizeLine).filter((l: NarrativeLine | null): l is NarrativeLine => l !== null)
    if (lines.length === 0) {
      errorReporter.report({
        source: 'narrative-system', severity: 'error', file,
        message: `叙事块 '${raw.event}' 没有可用的 lines`, suggestion: 'lines = ["一句话"] 或 [{ text = "…" }]',
      })
      continue
    }
    const block: NarrativeBlock = {
      event: raw.event,
      when: raw.when,
      priority: raw.priority,
      weight: raw.weight,
      lines,
      effects: raw.effects,
      file,
      layer,
    }
    const list = catalog.blocks.get(raw.event) ?? []
    list.push(block)
    catalog.blocks.set(raw.event, list)
  }
}

function collectPhrases(catalog: NarrativeCatalog, data: Record<string, any>, file: string, layer: NarrativeLayer): void {
  if (typeof data.variable !== 'string' || !Array.isArray(data.entries)) return
  const entries = data.entries
    .filter((e: any) => e && typeof e.value === 'string')
    .map((e: any) => ({ when: e.when, weight: e.weight, value: e.value, file }))
  if (entries.length === 0) {
    errorReporter.report({
      source: 'narrative-system', severity: 'warning', file,
      message: `短语变量 '${data.variable}' 没有任何 value 为字符串的条目`,
      suggestion: '[[entries]] 补 value = "文本"',
    })
    return
  }
  const existing = catalog.phrases.get(data.variable)
  if (existing && existing.layer === layer) {
    errorReporter.report({
      source: 'narrative-system', severity: 'error', file,
      message: `短语变量 '${data.variable}' 在同层重复定义（已存在于 ${existing.file}）`,
      suggestion: '同层同名视为冲突；改名为带前缀的变量或删除重复定义',
    })
    return
  }
  catalog.phrases.set(data.variable, { variable: data.variable, entries, file, layer })
}

function validateCatalog(catalog: NarrativeCatalog): void {
  for (const [eventId, blocks] of catalog.blocks) {
    if (!catalog.events.has(eventId)) {
      for (const block of blocks) {
        errorReporter.report({
          source: 'narrative-system', severity: 'error', file: block.file,
          message: `叙事块引用了未声明的事件 '${eventId}'`,
          suggestion: '先在 narrative-events.toml 声明该事件，或修正 event 拼写',
        })
      }
    }
  }
  for (const [eventId, decl] of catalog.events) {
    if (!catalog.blocks.has(eventId)) {
      errorReporter.report({
        source: 'narrative-system', severity: 'warning', file: decl.file,
        message: `事件 '${eventId}' 没有任何叙事块（待补内容）`,
        suggestion: '写 [[blocks]] 或从目录中确认该事件暂不需要文本',
      })
    }
  }
}
