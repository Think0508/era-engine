#!/usr/bin/env node
// 叙事需求目录生成器（narrative content brief generator）
//
// 扫描三层叙事数据（默认层 / 通用层 / 角色层），汇总成 docs/generated/narrative-catalog.md/.json：
//   - 每个事件：owner、说明、触发来源（关联 narrative_emit 的指令）、上下文角色/参数、
//     各层块数与文件、条件维度并集、覆盖状态、文本组预览
//   - 被 narrative_emit 引用但未在 [[events]] 声明的事件：undeclared=true + 引用来源（待补内容）
//   - 变体归组：文本相同、只有条件不同的块归为一组，只列条件维度并集（不列排列组合）
//
// 用法：
//   node scripts/gen-narrative-catalog.cjs               # 生成目录
//   node scripts/gen-narrative-catalog.cjs --check       # 只校验不写盘（CI 用）
//   node scripts/gen-narrative-catalog.cjs --legacy      # 额外生成旧口上映射 narrative-legacy-map.md
// 退出码：1 = TOML 解析失败 / 目录过期（--check）
const fs = require('node:fs')
const path = require('node:path')
const TOML = require('@iarna/toml')

const ROOT = path.resolve(__dirname, '..')
const OUT_MD = path.join(ROOT, 'docs/generated/narrative-catalog.md')
const OUT_JSON = path.join(ROOT, 'docs/generated/narrative-catalog.json')
const LEGACY_MD = path.join(ROOT, 'docs/generated/narrative-legacy-map.md')
const CHECK = process.argv.includes('--check')
const LEGACY = process.argv.includes('--legacy')

const toPosix = (p) => p.split(path.sep).join('/')
const rel = (p) => toPosix(path.relative(ROOT, p))
// 本地化无关的稳定排序（localeCompare 受 ICU/系统区域影响，生成物必须逐字节可复现）
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const normalizeEol = (s) => s.replace(/\r\n/g, '\n')

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => compareText(a.name, b.name))
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, acc)
    else if (entry.name.endsWith('.toml')) acc.push(full)
  }
  return acc
}

function layerOf(file) {
  const p = toPosix(file)
  if (p.includes('/data/default/narrative/')) return 'default'
  if (p.includes('/characters/named/')) return 'character'
  if (p.includes('/definitions/narrative/')) return 'mod'
  return null
}

function parseTomlFile(file) {
  const r = rel(file)
  try {
    return TOML.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    throw new Error(`${r}: TOML 解析失败：${err.message}`)
  }
}

// ── 纯数据阶段（测试注入已解析的 TOML 对象，不碰磁盘）──────────────────────

/** 三层叙事文件 → { events: Map<id, decl+layers>, blocks: Map<event, block[]> } */
function collectNarrativeFiles(files) {
  const events = new Map()
  const blocks = new Map()
  // 输入顺序不敏感：先按文件路径排序，"首个声明"才有确定含义
  const sorted = [...files].sort((a, b) => compareText(a.file, b.file))
  for (const { file, layer, data } of sorted) {
    for (const e of data.events ?? []) {
      if (!events.has(e.id)) events.set(e.id, { ...e, file, layers: new Set() })
      events.get(e.id).layers.add(layer)
    }
    for (const b of data.blocks ?? []) {
      const list = blocks.get(b.event) ?? []
      list.push({ ...b, file, layer })
      blocks.set(b.event, list)
    }
  }
  return { events, blocks }
}

/** 指令 TOML → eventId → Set<'instruction:id (file)' | 'effect_block:name (file)'> */
function collectEmitSources(files) {
  const sources = new Map()
  const visit = (effects, label, file) => {
    for (const effect of effects ?? []) {
      if (!effect || effect.type !== 'narrative_emit') continue
      const event = effect.params?.event
      if (!event) continue
      const set = sources.get(event) ?? new Set()
      set.add(`${label} (${file})`)
      sources.set(event, set)
    }
  }
  for (const { file, data } of files) {
    for (const instr of data.instructions ?? []) visit(instr.effects, `instruction:${instr.id}`, file)
    for (const [name, effects] of Object.entries(data.effect_blocks ?? {})) visit(effects, `effect_block:${name}`, file)
  }
  return sources
}

/** 被 emit 引用但未在 [[events]] 声明的事件 → { id, undeclared, sourceCount, sources } */
function collectUndeclaredEvents(events, sources) {
  const out = []
  for (const [id, set] of sources) {
    if (events.has(id)) continue
    const list = [...set].sort(compareText)
    out.push({ id, undeclared: true, sourceCount: list.length, sources: list })
  }
  return out.sort((a, b) => compareText(a.id, b.id))
}

/** 条件里出现的字段路径 → { key, variantCount }（variantCount = 不同条件表达式数） */
function conditionDimensions(blocks) {
  const dims = new Map()
  const add = (key, when) => {
    if (!dims.has(key)) dims.set(key, new Set())
    dims.get(key).add(when)
  }
  for (const b of blocks) {
    if (!b.when) continue
    const dotted = [...b.when.matchAll(/([a-zA-Z_][\w]*(?:\.[\w\u4e00-\u9fa5]+)+)/g)].map(m => m[1])
    for (const key of dotted) add(key, b.when)
    for (const m of b.when.matchAll(/premise\s*\(\s*([a-zA-Z_][\w]*)\s*\)/g)) add(`premise:${m[1]}`, b.when)
    // 无点路径时补裸字段（如 unconscious_h >= 1）：
    // 去掉字符串字面量与 premise(...) 调用后再取标识符，排除布尔字面量
    if (dotted.length === 0) {
      const bare = b.when
        .replace(/"[^"]*"|'[^']*'/g, ' ')
        .replace(/premise\s*\(\s*[^)]*\)/g, ' ')
      for (const m of bare.matchAll(/[a-zA-Z_][\w]*/g)) {
        if (['true', 'false', 'null'].includes(m[0])) continue
        add(m[0], b.when)
      }
    }
  }
  return [...dims].map(([key, set]) => ({ key, variantCount: set.size }))
}

/** 文本相同的块归为一组（变体收敛：不列排列组合） */
function variantGroups(blocks) {
  const groups = new Map()
  for (const b of blocks) {
    const key = JSON.stringify((b.lines ?? []).map(l => (typeof l === 'string' ? l : l.text)))
    const list = groups.get(key) ?? []
    list.push(b)
    groups.set(key, list)
  }
  return [...groups.values()]
}

// ── 渲染 ──────────────────────────────────────────────────────────────

const blockText = (b) => (b.lines ?? []).map(l => (typeof l === 'string' ? l : l.text)).join('\n')

/** 块稳定顺序：文件 → when → 文本（JSON 与 MD 变体归组共用） */
function compareBlocks(a, b) {
  return compareText(a.file ?? '', b.file ?? '') ||
    compareText(a.when ?? '', b.when ?? '') ||
    compareText(blockText(a), blockText(b))
}

function renderCatalog(events, blocks, sources = new Map()) {
  const undeclared = collectUndeclaredEvents(events, sources)
  const lines = ['# 叙事需求目录（生成物，勿手改）', '']
  lines.push(`> 由 \`npm run catalog:narrative\` 生成。事件 ${events.size} 个（${undeclared.length} 个未声明·待补）。`, '')
  for (const [id, decl] of [...events].sort(([a], [b]) => compareText(a, b))) {
    const bs = [...(blocks.get(id) ?? [])].sort(compareBlocks)
    const groups = variantGroups(bs)
    const dims = conditionDimensions(bs)
    const status = bs.length === 0 ? '⚠ 待补' : '✓'
    lines.push(`## ${id} ${status}`, '')
    lines.push(`- owner: ${decl.owner ?? '?'}`)
    if (decl.description) lines.push(`- 说明: ${decl.description}`)
    const source = [...(sources.get(id) ?? [])].sort(compareText).join(', ') || decl.source
    if (source) lines.push(`- 触发来源: ${source}`)
    if (decl.roles?.length) lines.push(`- 上下文角色: ${decl.roles.join(', ')}`)
    if (decl.params?.length) lines.push(`- 参数: ${decl.params.join(', ')}`)
    lines.push(`- 文本组: ${groups.length}；块: ${bs.length}（默认 ${bs.filter(b => b.layer === 'default').length} / 通用 ${bs.filter(b => b.layer === 'mod').length} / 角色 ${bs.filter(b => b.layer === 'character').length}）`)
    const filesByLayer = new Map()
    for (const b of bs) {
      const set = filesByLayer.get(b.layer) ?? new Set()
      set.add(b.file)
      filesByLayer.set(b.layer, set)
    }
    if (filesByLayer.size) {
      lines.push(`- 块文件: ${[...filesByLayer].sort(([a], [b]) => compareText(a, b)).map(([layer, set]) => `${layer}: ${[...set].sort(compareText).join(', ')}`).join('；')}`)
    }
    const declLayers = [...(decl.layers ?? [])].sort(compareText)
    const blockLayers = [...filesByLayer.keys()].sort(compareText)
    const overrideBits = []
    if (declLayers.length > 1) overrideBits.push(`事件声明于 ${declLayers.join(' + ')}`)
    if (blockLayers.length > 1) overrideBits.push(`块跨层并存（${blockLayers.join(' + ')}）`)
    lines.push(`- 覆盖状态: ${overrideBits.length ? overrideBits.join('；') : '单层（无覆盖）'}`)
    if (dims.length) lines.push(`- 条件维度: ${dims.map(d => `${d.key}(${d.variantCount})`).join(', ')}`)
    for (const group of groups.slice(0, 5)) {
      const first = group[0]
      const text = (first.lines ?? []).map(l => (typeof l === 'string' ? l : l.text)).join(' / ')
      lines.push(`  - 「${text.slice(0, 60)}${text.length > 60 ? '…' : ''}」 × ${group.length}`)
    }
    if (groups.length > 5) lines.push(`  - …其余 ${groups.length - 5} 组见 JSON`)
    lines.push('')
  }
  for (const entry of undeclared) {
    lines.push(`## ${entry.id} ⚠ 未声明（被 ${entry.sourceCount} 处引用）`, '')
    lines.push(`- 状态: 未声明（待补）`)
    const shown = entry.sources.slice(0, 5)
    lines.push(`- 触发来源: ${shown.join(', ')}${entry.sources.length > shown.length ? ` …其余 ${entry.sources.length - shown.length} 处见 JSON` : ''}`)
    lines.push('')
  }
  return lines.join('\n')
}

function serializeCatalog(events, blocks, sources = new Map()) {
  const declared = [...events.values()]
    .sort((a, b) => compareText(a.id, b.id))
    .map(e => ({ ...e, layers: [...e.layers].sort(compareText) }))
  const allEvents = [...declared, ...collectUndeclaredEvents(events, sources)]
    .sort((a, b) => compareText(a.id, b.id))
  return JSON.stringify({
    events: allEvents,
    blocks: [...blocks]
      .sort(([a], [b]) => compareText(a, b))
      .map(([event, list]) => ({ event, blocks: [...list].sort(compareBlocks) })),
  }, null, 2)
}

function renderLegacyMap(rows) {
  const lines = ['# 叙事旧口上映射（生成物，勿手改）', '']
  const sceneCount = new Set(rows.map(r => r.scene)).size
  const fileCount = new Set(rows.map(r => r.file)).size
  lines.push(`> 由 \`npm run catalog:narrative -- --legacy\` 生成。旧 scene ${sceneCount} 个，来源文件 ${fileCount} 个。`, '')
  lines.push('| 旧 scene | 旧文件 | 当前触发指令 | 拟映射事件 |')
  lines.push('|---|---|---|---|')
  const esc = (s) => String(s).replace(/\|/g, '\\|')
  for (const row of [...rows].sort((a, b) => compareText(a.scene, b.scene) || compareText(a.file, b.file))) {
    lines.push(`| ${esc(row.scene)} | ${esc(row.file)} | ${row.instructions.length ? row.instructions.map(esc).join('<br>') : '—'} | ${esc(row.proposedEvent)} |`)
  }
  lines.push('')
  return lines.join('\n')
}

/** 旧口上来源（scene-dialogue / character-dialogue / 角色 dialogue / talk-common behavior） */
function collectLegacySources() {
  const out = []
  const roots = [path.join(ROOT, 'src/plugins'), path.join(ROOT, 'mods')]
  const unique = (list) => [...new Set(list)]
  for (const root of roots) {
    for (const file of walk(root)) {
      const p = toPosix(file)
      const base = path.basename(file)
      const relFile = rel(file)
      let scenes = []
      if (base === 'scene-dialogue.toml' || base === 'character-dialogue.toml') {
        const data = parseTomlFile(file)
        scenes = unique([...(data.scene_lines ?? []), ...(data.character_lines ?? [])].map(e => e?.scene).filter(Boolean))
      } else if (/\/characters\/named\/[^/]+\/dialogue\.toml$/.test(p)) {
        const data = parseTomlFile(file)
        scenes = unique((data.lines ?? []).map(e => e?.scene).filter(Boolean))
      } else if (p.includes('/talk-common/behavior/')) {
        const data = parseTomlFile(file)
        scenes = [typeof data.variable === 'string' ? data.variable : base.replace(/\.toml$/, '')]
      }
      if (scenes.length) out.push({ file: relFile, scenes })
    }
  }
  return out
}

/** 旧 scene → 当前触发它的指令（trigger_dialogue 的 params.scene） */
function collectSceneInstructions(files) {
  const map = new Map()
  const visit = (effects, label) => {
    for (const effect of effects ?? []) {
      if (!effect || effect.type !== 'trigger_dialogue') continue
      const scene = effect.params?.scene
      if (!scene) continue
      const list = map.get(scene) ?? []
      if (!list.includes(label)) list.push(label)
      map.set(scene, list)
    }
  }
  for (const { data } of files) {
    for (const instr of data.instructions ?? []) visit(instr.effects, `instruction:${instr.id}`)
    for (const [name, effects] of Object.entries(data.effect_blocks ?? {})) visit(effects, `effect_block:${name}`)
  }
  return map
}

function buildLegacyRows(sources, sceneInstructions) {
  const rows = []
  for (const { file, scenes } of sources) {
    for (const scene of scenes) {
      const instructions = sceneInstructions.get(scene) ?? []
      rows.push({ scene, file, instructions, proposedEvent: instructions[0] ?? `scene:${scene}` })
    }
  }
  return rows
}

// ── 磁盘扫描 + 主流程 ──────────────────────────────────────────────────

function collect() {
  const files = []
  for (const file of walk(path.join(ROOT, 'src/plugins'))) {
    const layer = layerOf(file)
    if (layer !== 'default') continue
    files.push({ file: rel(file), layer, data: parseTomlFile(file) })
  }
  const modsDir = path.join(ROOT, 'mods')
  const mods = fs.existsSync(modsDir)
    ? fs.readdirSync(modsDir, { withFileTypes: true }).sort((a, b) => compareText(a.name, b.name))
    : []
  for (const entry of mods) {
    if (!entry.isDirectory()) continue
    for (const file of walk(path.join(modsDir, entry.name))) {
      const layer = layerOf(file)
      if (!layer) continue
      files.push({ file: rel(file), layer, data: parseTomlFile(file) })
    }
  }
  return collectNarrativeFiles(files)
}

function collectInstructionFiles() {
  const files = []
  const roots = [path.join(ROOT, 'src/plugins'), path.join(ROOT, 'mods')]
  for (const root of roots) {
    for (const file of walk(root)) {
      const p = toPosix(file)
      if (!p.includes('/data/default/instructions/') && !p.includes('/definitions/instructions/')) continue
      files.push({ file: rel(file), data: parseTomlFile(file) })
    }
  }
  return files
}

function generate() {
  const { events, blocks } = collect()
  const instructionFiles = collectInstructionFiles()
  const emitters = collectEmitSources(instructionFiles)
  const md = renderCatalog(events, blocks, emitters)
  const json = serializeCatalog(events, blocks, emitters)
  let legacyMd
  if (LEGACY) {
    legacyMd = renderLegacyMap(buildLegacyRows(collectLegacySources(), collectSceneInstructions(instructionFiles)))
  }
  return { md, json, legacyMd, eventCount: events.size }
}

function fileEquals(file, content) {
  // 仓库 core.autocrlf=true：生成的 LF 文件在 checkout 后可能是 CRLF，
  // 比较前统一换行符（不改变生成物本身的 LF 输出）
  return fs.existsSync(file) && normalizeEol(fs.readFileSync(file, 'utf8')) === normalizeEol(content)
}

function main() {
  let result
  try {
    result = generate()
  } catch (err) {
    console.error(`[gen-narrative-catalog] ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
  const { md, json, legacyMd, eventCount } = result
  if (CHECK) {
    const stale = []
    if (!fileEquals(OUT_MD, md)) stale.push(rel(OUT_MD))
    if (!fileEquals(OUT_JSON, json)) stale.push(rel(OUT_JSON))
    if (LEGACY && !fileEquals(LEGACY_MD, legacyMd)) stale.push(rel(LEGACY_MD))
    if (stale.length) {
      console.error(`叙事目录过期：${stale.join('、')} 与数据不一致；运行 npm run catalog:narrative`)
      process.exit(1)
    }
    console.log(`[gen-narrative-catalog] ✅ 目录最新（事件 ${eventCount}）`)
    return
  }
  fs.mkdirSync(path.dirname(OUT_MD), { recursive: true })
  fs.writeFileSync(OUT_MD, md, 'utf8')
  fs.writeFileSync(OUT_JSON, json, 'utf8')
  if (LEGACY) fs.writeFileSync(LEGACY_MD, legacyMd, 'utf8')
  console.log(`写入 ${rel(OUT_MD)}（事件 ${eventCount}）`)
}

module.exports = {
  parseTomlFile,
  fileEquals,
  collectNarrativeFiles,
  collectEmitSources,
  collectUndeclaredEvents,
  conditionDimensions,
  variantGroups,
  renderCatalog,
  serializeCatalog,
  renderLegacyMap,
  collectLegacySources,
  collectSceneInstructions,
  buildLegacyRows,
}

if (require.main === module) main()
