# 叙事文本系统（Narrative Text System）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用事件注册表 + 统一块/行格式 + 两套变量注册表取代现有口上管线，删除 talk-common-system，并提供自动生成的文案需求目录。

**Architecture:** 新插件 `narrative-system` 拥有事件目录、块选择、插值与短语库；`dialogue-system` 只保留交互式对话树并依赖它；各系统通过 `narrative.emit(eventId, context)` 发出叙事事件。数据按目录根分三层（插件默认 / mod 通用 / 角色专属），层内文件自由组织，加载器按字段索引。

**Tech Stack:** Vue 3 + TypeScript + Vite、`@iarna/toml`、Vitest、现有 `conditionEngine` / `conditionRegistry` / `narrativeLog` / `errorReporter`。

**Spec:** `docs/superpowers/specs/2026-12-11-narrative-text-system-design.md`

## Global Constraints

- 三层单向依赖：`core` 不得 import `plugins`/`mods`；插件只能 import core 与 `plugin.toml` 中声明过的插件。
- 属性名禁止硬编码：none of the new code may contain Chinese attribute-name string literals; read through the condition context / `entity-utils` constants.
- 所有错误走 `errorReporter.report({ source, severity, file, message, suggestion })`，禁止静默失败。
- 一个主题一份权威文档：新增 `docs/narrative-system.md`，删除 `docs/talk-common-system.md`。
- 不新增兼容层；必须兼容时登记到 `docs/compatibility-cleanup.md`。
- `mods/test-mod` 是 fixture，可直接改；`mods/武侠` 目前没有真实口上内容。
- 文件一律用 write/edit 工具写（含中文），禁止 `Set-Content`/重定向。
- 每个任务结束时 `npx vitest run <相关文件>` 必须全绿；迁移任务还要跑 `npm run typecheck`。

---

## File Structure

```
src/plugins/narrative-system/
├── plugin.toml              # 插件声明
├── index.ts                 # 注册 definition loader / effect / API
├── types.ts                 # 数据模型
├── paths.ts                 # 三层路径判定
├── load.ts                  # TOML → NarrativeCatalog + 加载期校验
├── context.ts               # 事件上下文构造（角色/参数/全局）
├── interpolate.ts           # 短语与上下文变量插值
├── select.ts                # priority/weight/explain
├── display.ts               # [styles] 解析（从 dialogue-system 迁入）
├── styles.ts                # styles.toml 加载（从 dialogue-system 迁入）
├── runtime.ts               # emit 管线（输出 + effects）
├── validate.ts              # game:plugins_loaded 后的跨类型校验
└── data/default/narrative/
    ├── styles.toml          # 默认样式基座（从 dialogue-system 迁入）
    └── events.toml          # （示例）默认事件声明

scripts/
├── list-narrative-scenes.cjs
├── migrate-trigger-dialogue.cjs
└── gen-narrative-catalog.cjs
```

---

### Task 1: 插件骨架与叙事目录加载

**Files:**
- Create: `src/plugins/narrative-system/plugin.toml`
- Create: `src/plugins/narrative-system/types.ts`
- Create: `src/plugins/narrative-system/paths.ts`
- Create: `src/plugins/narrative-system/load.ts`
- Create: `src/plugins/narrative-system/load.test.ts`
- Create: `src/plugins/narrative-system/index.ts`

**Interfaces:**
- Produces: `loadNarrativeCatalog(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): NarrativeCatalog`
- Produces: `NarrativeCatalog { events: Map<string, NarrativeEventDecl>; blocks: Map<string, NarrativeBlock[]>; phrases: Map<string, NarrativePhrase> }`
- Produces: definition type `'narrative_catalog'`，读取方式 `getDefinition<NarrativeCatalog>('narrative_catalog')`

- [ ] **Step 1: 写失败测试（分层、索引、字符串行归一化、校验）**

`src/plugins/narrative-system/load.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { loadNarrativeCatalog } from './load'

const raw = (): Record<string, string> => ({
  '/src/plugins/native-instructions/data/default/narrative/events.toml': `
[[events]]
id = "instruction:rest"
owner = "native-instructions"
description = "执行休息指令后"
roles = ["target"]
`,
  '/src/plugins/native-instructions/data/default/narrative/blocks/rest.toml': `
[[blocks]]
event = "instruction:rest"
when = "target.体力 < 50"
lines = [{ speaker = "target", text = "「歇会儿吧。」" }]
`,
  '/mods/test-mod/definitions/narrative/blocks/rest.toml': `
[[blocks]]
event = "instruction:rest"
weight = 3
lines = ["你坐下调息。"]
`,
  '/mods/test-mod/characters/named/test_girl/narrative/blocks/rest.toml': `
[[blocks]]
event = "instruction:rest"
priority = 10
lines = ["小师妹递来一壶水。"]
`,
  '/mods/test-mod/definitions/narrative/phrases/body.toml': `
variable = "breast_s"
[[entries]]
value = "平坦的胸部"
`,
  '/mods/test-mod/definitions/scene-dialogue.toml': `[[scene_lines]]\nscene = "rest"\ntext = "旧格式"`,
})

describe('loadNarrativeCatalog', () => {
  beforeEach(() => errorReporter.clear())

  it('按路径分层、按字段索引并归一化字符串行', () => {
    const catalog = loadNarrativeCatalog(raw(), {} as any, 'test-mod')
    expect(catalog.events.get('instruction:rest')?.owner).toBe('native-instructions')
    expect(catalog.blocks.get('instruction:rest')).toHaveLength(3)
    expect(catalog.blocks.get('instruction:rest')!.map(b => b.layer)).toEqual(['default', 'mod', 'character'])
    expect(catalog.blocks.get('instruction:rest')![1].lines[0]).toEqual({ speaker: 'narrator', text: '你坐下调息。' })
    expect(catalog.phrases.get('breast_s')?.entries[0].value).toBe('平坦的胸部')
    expect(errorReporter.getErrors()).toHaveLength(0)
  })

  it('重复事件声明报错，保留第一个', () => {
    const data = raw()
    data['/mods/test-mod/definitions/narrative/events.toml'] = '[[events]]\nid = "instruction:rest"\nowner = "test-mod"\n'
    const catalog = loadNarrativeCatalog(data, {} as any, 'test-mod')
    expect(catalog.events.get('instruction:rest')?.owner).toBe('native-instructions')
    expect(errorReporter.getErrors().some(e => e.message.includes("事件 'instruction:rest' 重复声明"))).toBe(true)
  })

  it('块引用未声明事件报错', () => {
    const data = raw()
    data['/mods/test-mod/definitions/narrative/blocks/ghost.toml'] = '[[blocks]]\nevent = "instruction:ghost"\nlines = ["幽灵"]\n'
    loadNarrativeCatalog(data, {} as any, 'test-mod')
    expect(errorReporter.getErrors().some(e => e.message.includes('instruction:ghost') && e.message.includes('未声明'))).toBe(true)
  })

  it('同名短语按层整体替换', () => {
    const data = raw()
    data['/src/plugins/x/data/default/narrative/phrases/body.toml'] = 'variable = "breast_s"\n[[entries]]\nvalue = "默认胸部"\n'
    const catalog = loadNarrativeCatalog(data, {} as any, 'test-mod')
    expect(catalog.phrases.get('breast_s')?.entries[0].value).toBe('平坦的胸部')
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/plugins/narrative-system/load.test.ts`
Expected: FAIL，`Failed to resolve import "./load"`。

- [ ] **Step 3: 写 types.ts / paths.ts**

`types.ts`:

```ts
import type { Effect } from '../../core/effect-type-registry'
import type { StyledTalkDisplay } from '../../core/talk-display'

export type NarrativeLayer = 'default' | 'mod' | 'character'

export interface NarrativeLine extends StyledTalkDisplay {
  speaker?: string
  text: string
}

export interface NarrativeBlock {
  event: string
  when?: string
  priority?: number
  weight?: number
  lines: NarrativeLine[]
  effects?: Effect[]
  file: string
  layer: NarrativeLayer
}

export interface NarrativeEventDecl {
  id: string
  owner: string
  description?: string
  roles: string[]
  params: string[]
  source?: string
  file: string
}

export interface NarrativePhraseEntry {
  when?: string
  weight?: number
  value: string
  file: string
}

export interface NarrativePhrase {
  variable: string
  entries: NarrativePhraseEntry[]
  file: string
  layer: NarrativeLayer
}

export interface NarrativeCatalog {
  events: Map<string, NarrativeEventDecl>
  blocks: Map<string, NarrativeBlock[]>
  phrases: Map<string, NarrativePhrase>
}
```

`paths.ts`:

```ts
import type { NarrativeLayer } from './types'

export const NARRATIVE_DEFAULT_RE = /^\/src\/plugins\/([^/]+)\/data\/default\/narrative\//

export function modNarrativePrefix(modName: string): string {
  return `/mods/${modName}/definitions/narrative/`
}

export function modNamedCharactersPrefix(modName: string): string {
  return `/mods/${modName}/characters/named/`
}

/** 路径 → 层；非叙事路径返回 null。 */
export function classifyNarrativePath(path: string, modName: string): NarrativeLayer | null {
  if (NARRATIVE_DEFAULT_RE.test(path)) return 'default'
  if (path.startsWith(modNarrativePrefix(modName))) return 'mod'
  if (path.startsWith(modNamedCharactersPrefix(modName)) && path.includes('/narrative/')) return 'character'
  return null
}
```

- [ ] **Step 4: 写 load.ts**

```ts
import { errorReporter } from '../../core/error-reporter'
import { parseFile } from '../../core/mod-parse/shared'
import type { LoadedMod, RawTomlMap } from '../../core/mod-types'
import { classifyNarrativePath } from './paths'
import type {
  NarrativeBlock, NarrativeCatalog, NarrativeEventDecl, NarrativeLayer, NarrativeLine, NarrativePhrase,
} from './types'

const LAYER_ORDER: NarrativeLayer[] = ['default', 'mod', 'character']
const LINE_KEYS = ['style', 'trigger', 'display', 'speed', 'pause', 'color', 'size', 'font'] as const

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
    const lines = (Array.isArray(raw.lines) ? raw.lines : []).map(normalizeLine).filter((l): l is NarrativeLine => l !== null)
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
          suggestion: '先在 events.toml 声明该事件，或修正 event 拼写',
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
```

- [ ] **Step 5: 运行测试确认通过**

Run: `npx vitest run src/plugins/narrative-system/load.test.ts`
Expected: PASS（4 个用例）。

- [ ] **Step 6: 建 plugin.toml + index.ts 注册 loader**

`plugin.toml`:

```toml
[meta]
id = "narrative-system"
name = "叙事文本系统"
version = "1.0.0"
description = "叙事事件注册表、条件文本池、短语库与叙事输出"

[data_dependencies]
provides = ["narrative:ready"]

[[events.listen]]
name = "game:plugins_loaded"
description = "加载期校验叙事数据"
```

`index.ts`（本任务只接 loader；API 在 Task 4 加）:

```ts
import type { PluginContext } from '../../core/types'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { loadNarrativeCatalog } from './load'

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'narrative_catalog',
    owner: 'narrative-system',
    load: (raw, mod, modName) => loadNarrativeCatalog(raw, mod, modName),
  })
}

export function onEnable(_ctx: PluginContext): void {}
```

- [ ] **Step 7: 类型检查并提交**

Run: `npm run typecheck`
Expected: PASS。

```bash
git add src/plugins/narrative-system
git commit -m "feat(narrative): catalog loader with layered blocks, events and phrases"
```

---

### Task 2: 核心辅助、上下文与插值

**Files:**
- Modify: `src/core/condition-engine.ts`（新增导出 `resolvePathValue`）
- Modify: `src/core/condition-engine.test.ts`
- Modify: `src/utils/weighted-random.ts`（options 增加 `rng`）
- Modify: `src/utils/weighted-random.test.ts`
- Create: `src/plugins/narrative-system/context.ts`
- Create: `src/plugins/narrative-system/context.test.ts`
- Create: `src/plugins/narrative-system/interpolate.ts`
- Create: `src/plugins/narrative-system/interpolate.test.ts`

**Interfaces:**
- Produces: `resolvePathValue(path: string, ctx: GameContext): unknown`
- Produces: `weightedRandom(items, weights, { rng })`
- Produces: `buildNarrativeContext(input: NarrativeEmitInput, gc?, getCharacter?): NarrativeContext`
- Produces: `interpolate(text: string, ctx: NarrativeContext, catalog: NarrativeCatalog, rng?): string`
- Produces: `NarrativeEmitInput { actor?; source?; target?; speaker?; params? }`

- [ ] **Step 1: 写 resolvePathValue 失败测试**

在 `src/core/condition-engine.test.ts` 末尾追加：

```ts
import { resolvePathValue } from './condition-engine'

describe('resolvePathValue', () => {
  it('复用条件路径解析（player / character.{id} / selected 别名）', () => {
    expect(resolvePathValue('player.hp', ctx)).toBe(50)
    expect(resolvePathValue('character.npc1.hp', ctx)).toBe(80)
    expect(resolvePathValue('target.hp', ctx)).toBe(80)
    expect(resolvePathValue('location.name', ctx)).toBe('酒馆')
  })

  it('非路径输入返回 undefined', () => {
    expect(resolvePathValue('a && b', ctx)).toBeUndefined()
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/core/condition-engine.test.ts`
Expected: FAIL，`resolvePathValue is not a function`。

- [ ] **Step 3: 实现 resolvePathValue**

在 `condition-engine.ts` 的 `resolvePath` 之后导出：

```ts
/**
 * 解析单个路径表达式的值（供叙事插值等非表达式消费方复用同一套路径语义）。
 * 非单一路径（含运算符/函数）返回 undefined。
 */
export function resolvePathValue(path: string, ctx: GameContext): unknown {
  let tokens: Token[]
  try {
    tokens = tokenize(path)
  } catch {
    return undefined
  }
  if (tokens.length !== 1 || tokens[0].type !== 'path') return undefined
  const segments = tokens[0].value.split('.')
  return resolvePath({ kind: 'path', segments, isRoot: false }, ctx)
}
```

- [ ] **Step 4: 给 weightedRandom 加 rng 并写测试**

`src/utils/weighted-random.test.ts` 追加：

```ts
it('rng 可注入：固定序列决定选择', () => {
  const seq = [0.1, 0.9]
  const rng = () => seq.shift()!
  expect(weightedRandom(['a', 'b'], [1, 1], { rng })).toBe('a')
  expect(weightedRandom(['a', 'b'], [1, 1], { rng })).toBe('b')
})
```

实现：`WeightedRandomOptions` 加 `rng?: () => number`；函数内 `const random = options.rng ?? Math.random`，把两处 `Math.random()` 换成 `random()`。

- [ ] **Step 5: 写 context 测试与实现**

`context.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { buildNarrativeContext } from './context'

describe('buildNarrativeContext', () => {
  const gc = { player: { id: 'player' }, selectedCharacterId: 'npc1', getEntity: () => null } as any
  const getCharacter = (id?: string) => (id ? { id, name: id === 'npc2' ? '小师妹' : '某角色' } : undefined)

  it('角色 id 解析为实体，target 同步 selectedCharacterId', () => {
    const ctx = buildNarrativeContext({ target: 'npc2', params: { itemId: 'sword' } }, gc, getCharacter)
    expect(ctx.target?.name).toBe('小师妹')
    expect(ctx.selectedCharacterId).toBe('npc2')
    expect(ctx.params.itemId).toBe('sword')
  })

  it('未传 target 时沿用当前选中角色', () => {
    const ctx = buildNarrativeContext({}, gc, getCharacter)
    expect(ctx.target?.id).toBe('npc1')
    expect(ctx.selectedCharacterId).toBe('npc1')
  })
})
```

`context.ts`:

```ts
import { entitySystem } from '../../core/entity-system'
import { gameContext } from '../../core/game-context'

export interface NarrativeEmitInput {
  actor?: string
  source?: string
  target?: string
  speaker?: string
  params?: Record<string, unknown>
}

export type NarrativeContext = ReturnType<typeof buildNarrativeContext>

export function buildNarrativeContext(
  input: NarrativeEmitInput = {},
  gc: any = gameContext.getContext(),
  getCharacter: (id?: string) => any = id => (id ? entitySystem.get('character', id) : undefined),
) {
  const targetId = input.target ?? gc.selectedCharacterId ?? undefined
  return {
    ...gc,
    actor: getCharacter(input.actor),
    source: getCharacter(input.source),
    target: getCharacter(targetId),
    speaker: getCharacter(input.speaker),
    params: input.params ?? {},
    selectedCharacterId: targetId,
  }
}
```

- [ ] **Step 6: 写 interpolate 测试与实现**

`interpolate.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { interpolate } from './interpolate'
import type { NarrativeCatalog } from './types'

function catalog(phrases: Array<[string, { when?: string; value: string }[]]>): NarrativeCatalog {
  return {
    events: new Map(),
    blocks: new Map(),
    phrases: new Map(phrases.map(([name, entries]) => [name, {
      variable: name, layer: 'mod' as const, file: 'test.toml',
      entries: entries.map(e => ({ ...e, file: 'test.toml' })),
    }])),
  }
}

describe('interpolate', () => {
  beforeEach(() => errorReporter.clear())
  const target = { name: '小师妹', 体型: 1 }
  // conditionEngine 的 target 根路径 = selectedCharacterId + getEntity（生产环境由 buildNarrativeContext 提供）
  const ctx = {
    target,
    selectedCharacterId: 'npc1',
    getEntity: (type: string, id: string) => (type === 'character' && id === 'npc1' ? target : null),
    params: {},
  } as any

  it('先短语后上下文变量，可嵌套', () => {
    const c = catalog([
      ['breast_s', [{ when: 'target.体型 == 1', value: '平坦的胸部' }, { value: '丰满的胸部' }]],
      ['nested', [{ value: '外层{breast_s}' }]],
    ])
    expect(interpolate('我偷瞄着她{breast_s}。', ctx, c, () => 0)).toBe('我偷瞄着她平坦的胸部。')
    expect(interpolate('{nested}', ctx, c, () => 0)).toBe('外层平坦的胸部')
  })

  it('未知变量与转义花括号保留原样', () => {
    const c = catalog([])
    expect(interpolate('{unknown}', ctx, c)).toBe('{unknown}')
    expect(interpolate('\\{breast_s}', ctx, c)).toBe('{breast_s}')
  })

  it('循环引用保留原文并告警', () => {
    const c = catalog([['a', [{ value: '{b}' }]], ['b', [{ value: '{a}' }]]])
    expect(interpolate('{a}', ctx, c)).toBe('{a}')
    expect(errorReporter.getErrors().some(e => e.message.includes('循环引用'))).toBe(true)
  })
})
```

`interpolate.ts`:

```ts
import { conditionEngine, resolvePathValue } from '../../core/condition-engine'
import { errorReporter } from '../../core/error-reporter'
import { weightedRandom } from '../../utils/weighted-random'
import type { NarrativeContext } from './context'
import type { NarrativeCatalog, NarrativePhrase } from './types'

export const MAX_PHRASE_DEPTH = 5
const ESCAPED_BRACE = '\u0000'

export function interpolate(
  text: string,
  ctx: NarrativeContext,
  catalog: NarrativeCatalog,
  rng: () => number = Math.random,
): string {
  return interpolateInner(text, ctx, catalog, rng, 0, new Set())
}

function interpolateInner(
  text: string,
  ctx: NarrativeContext,
  catalog: NarrativeCatalog,
  rng: () => number,
  depth: number,
  stack: Set<string>,
): string {
  const protectedText = text.replace(/\\\{/g, ESCAPED_BRACE)
  const replaced = protectedText.replace(/\{([^{}]+)\}/g, (match, body: string) => {
    const key = body.trim()
    if (key.includes('.')) {
      const value = resolvePathValue(key, ctx as any)
      return value === undefined || value === null ? match : String(value)
    }
    const phrase = catalog.phrases.get(key)
    if (!phrase) return match
    if (stack.has(key) || depth >= MAX_PHRASE_DEPTH) {
      errorReporter.reportDedup(`narrative-phrase|${key}|${depth}`, {
        source: 'narrative-system', severity: 'warning',
        message: `短语 '{${key}}' ${stack.has(key) ? '出现循环引用' : `超过最大嵌套深度 ${MAX_PHRASE_DEPTH}`}，已保留原文`,
        suggestion: '检查短语文件中的嵌套引用',
      })
      return match
    }
    const value = pickPhraseValue(phrase, ctx, rng)
    if (value === null) return match
    return interpolateInner(value, ctx, catalog, rng, depth + 1, new Set(stack).add(key))
  })
  return replaced.split(ESCAPED_BRACE).join('{')
}

export function pickPhraseValue(
  phrase: NarrativePhrase,
  ctx: NarrativeContext,
  rng: () => number = Math.random,
): string | null {
  const entries = phrase.entries.filter(entry => {
    if (!entry.when) return true
    try {
      return !!conditionEngine.evaluate(entry.when, ctx as any)
    } catch {
      return false
    }
  })
  if (entries.length === 0) return null
  return weightedRandom(entries, entries.map(e => Math.max(0, e.weight ?? 1)), { rng })?.value ?? null
}
```

- [ ] **Step 7: 运行全部相关测试并提交**

Run: `npx vitest run src/core/condition-engine.test.ts src/utils/weighted-random.test.ts src/plugins/narrative-system`
Expected: PASS。

```bash
git add src/core/condition-engine.ts src/core/condition-engine.test.ts src/utils/weighted-random.ts src/utils/weighted-random.test.ts src/plugins/narrative-system
git commit -m "feat(narrative): context building and phrase/context interpolation"
```

---

### Task 3: 选择器与 explain

**Files:**
- Create: `src/plugins/narrative-system/select.ts`
- Create: `src/plugins/narrative-system/select.test.ts`

**Interfaces:**
- Consumes: `NarrativeCatalog`、`NarrativeContext`、`weightedRandom(..., { rng })`
- Produces: `selectNarrativeBlock(catalog, eventId, ctx, rng?): NarrativeSelection`
- Produces: `explainNarrativeEvent(catalog, eventId, ctx, rng?): NarrativeExplain`
- Produces: types `NarrativeCandidate { block; matched; priority; weight }`、`NarrativeSelection { block: NarrativeBlock | null; candidates: NarrativeCandidate[] }`

- [ ] **Step 1: 写失败测试**

`select.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { explainNarrativeEvent, selectNarrativeBlock } from './select'
import type { NarrativeBlock, NarrativeCatalog } from './types'

const block = (over: Partial<NarrativeBlock> = {}): NarrativeBlock => ({
  event: 'e', file: 'f.toml', layer: 'mod',
  lines: [{ speaker: 'narrator', text: 't' }], ...over,
})
const catalog = (blocks: NarrativeBlock[]): NarrativeCatalog => ({
  events: new Map([['e', { id: 'e', owner: 'x', roles: [], params: [], file: 'events.toml' }]]),
  blocks: new Map([['e', blocks]]),
  phrases: new Map(),
})
const ctx = { params: {} } as any

describe('selectNarrativeBlock', () => {
  beforeEach(() => errorReporter.clear())

  it('条件不满足的块被剔除', () => {
    const r = selectNarrativeBlock(catalog([block({ when: 'false' }), block({ when: 'true' })]), 'e', ctx)
    expect(r.candidates).toHaveLength(1)
    expect(r.block).not.toBeNull()
  })

  it('priority 压过 weight', () => {
    const r = selectNarrativeBlock(catalog([block({ weight: 100 }), block({ priority: 10 })]), 'e', ctx)
    expect(r.block?.priority).toBe(10)
  })

  it('角色专属层默认权重 ×10', () => {
    const blocks = [block({ layer: 'mod' }), block({ layer: 'character' })]
    expect(selectNarrativeBlock(catalog(blocks), 'e', ctx, () => 0).block?.layer).toBe('mod')
    expect(selectNarrativeBlock(catalog(blocks), 'e', ctx, () => 0.99).block?.layer).toBe('character')
  })

  it('条件求值失败：跳过并上报', () => {
    const r = selectNarrativeBlock(catalog([block({ when: 'premise(NOT_REGISTERED)' })]), 'e', ctx)
    expect(r.block).toBeNull()
    expect(errorReporter.getErrors().some(e => e.severity === 'warning')).toBe(true)
  })
})

describe('explainNarrativeEvent', () => {
  it('返回每个候选的匹配与权重，并标记选中项', () => {
    const exp = explainNarrativeEvent(catalog([block({ weight: 2 }), block({ when: 'false' })]), 'e', ctx, () => 0)
    expect(exp.eventId).toBe('e')
    expect(exp.candidates).toHaveLength(2)
    expect(exp.candidates.filter(c => c.selected)).toHaveLength(1)
    expect(exp.candidates[1].matched).toBe(false)
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/plugins/narrative-system/select.test.ts`
Expected: FAIL，`Failed to resolve import "./select"`。

- [ ] **Step 3: 实现 select.ts**

```ts
import { conditionEngine } from '../../core/condition-engine'
import { errorReporter } from '../../core/error-reporter'
import { weightedRandom } from '../../utils/weighted-random'
import type { NarrativeContext } from './context'
import type { NarrativeBlock, NarrativeCatalog, NarrativeLayer } from './types'

export interface NarrativeCandidate {
  block: NarrativeBlock
  matched: boolean
  priority: number
  weight: number
}

export interface NarrativeSelection {
  block: NarrativeBlock | null
  candidates: NarrativeCandidate[]
}

export interface NarrativeExplainEntry {
  file: string
  layer: NarrativeLayer
  when?: string
  priority: number
  weight: number
  matched: boolean
  selected: boolean
}

export interface NarrativeExplain {
  eventId: string
  candidates: NarrativeExplainEntry[]
}

const CHARACTER_LAYER_MULTIPLIER = 10

export function selectNarrativeBlock(
  catalog: NarrativeCatalog,
  eventId: string,
  ctx: NarrativeContext,
  rng: () => number = Math.random,
): NarrativeSelection {
  const blocks = catalog.blocks.get(eventId) ?? []
  const candidates: NarrativeCandidate[] = []
  for (const block of blocks) {
    let matched = true
    if (block.when) {
      try {
        matched = !!conditionEngine.evaluate(block.when, ctx as any)
      } catch (err) {
        errorReporter.reportDedup(`narrative-when|${block.file}|${block.when}`, {
          source: 'narrative-system', severity: 'warning', file: block.file,
          message: `叙事块条件求值失败（已跳过）：${err instanceof Error ? err.message : String(err)}`,
          suggestion: '检查 when 中的字段路径与前提名',
        })
        matched = false
      }
    }
    const multiplier = block.layer === 'character' ? CHARACTER_LAYER_MULTIPLIER : 1
    candidates.push({
      block, matched,
      priority: block.priority ?? 0,
      weight: Math.max(0, block.weight ?? 1) * multiplier,
    })
  }
  const matched = candidates.filter(c => c.matched)
  if (matched.length === 0) return { block: null, candidates }
  const topPriority = Math.max(...matched.map(c => c.priority))
  const tier = matched.filter(c => c.priority === topPriority)
  const picked = weightedRandom(tier, tier.map(c => c.weight), { rng })
  return { block: picked?.block ?? null, candidates }
}

export function explainNarrativeEvent(
  catalog: NarrativeCatalog,
  eventId: string,
  ctx: NarrativeContext,
  rng: () => number = Math.random,
): NarrativeExplain {
  const selection = selectNarrativeBlock(catalog, eventId, ctx, rng)
  return {
    eventId,
    candidates: selection.candidates.map(c => ({
      file: c.block.file, layer: c.block.layer, when: c.block.when,
      priority: c.priority, weight: c.weight, matched: c.matched,
      selected: c.block === selection.block,
    })),
  }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run src/plugins/narrative-system/select.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/plugins/narrative-system/select.ts src/plugins/narrative-system/select.test.ts
git commit -m "feat(narrative): priority/weight selection with explain output"
```

---

### Task 4: 样式迁移、emit 管线与公共 API

**Files:**
- Move: `src/plugins/dialogue-system/styles.ts` → `src/plugins/narrative-system/styles.ts`
- Move: `src/plugins/dialogue-system/styles.test.ts` → `src/plugins/narrative-system/styles.test.ts`
- Move: `src/plugins/dialogue-system/data/default/talk/styles.toml` → `src/plugins/narrative-system/data/default/narrative/styles.toml`
- Move: `mods/test-mod/definitions/talk/styles.toml` → `mods/test-mod/definitions/narrative/styles.toml`
- Modify: `src/core/data-paths.ts`（`modTalkStylesPath` → `modNarrativeStylesPath`，`PLUGIN_DEFAULT_STYLES_RE` 匹配 `narrative/styles.toml`）
- Create: `src/plugins/narrative-system/display.ts`（从 `talk-selection.ts` 迁入 `resolveLineDisplay` / `DISPLAY_KEYS`）
- Create: `src/plugins/narrative-system/runtime.ts`
- Create: `src/plugins/narrative-system/runtime.test.ts`
- Modify: `src/plugins/narrative-system/index.ts`
- Modify: `src/plugins/dialogue-system/index.ts`（移除 style loader；import `getStyles` from narrative-system）
- Modify: `src/plugins/dialogue-system/conversation-runtime.ts`（`getStyles` 改从 `../narrative-system/styles` 导入）
- Modify: `src/plugins/dialogue-system/plugin.toml`（依赖 `narrative-system`，移除 `talk-common-system`）
- Modify: `src/ui/native-commands.ts`（新增 `@narrative`）

**Interfaces:**
- Consumes: `selectNarrativeBlock`、`interpolate`、`buildNarrativeContext`
- Produces: API namespace `narrative`：`emit(eventId, input?)`、`explain(eventId, input?)`、`interpolate(text, input?)`、`listEvents()`、`registerEventFilter(eventId, filter)`
- Produces: `registerEventFilter(eventId, filter): () => void`（emit 前过滤，任一 filter 返回 true 则跳过）
- Produces: effect type `narrative_emit`，params `{ event: string, params?: object }`
- Produces: `emitNarrative(eventId, input?): Promise<void>`

- [ ] **Step 1: 迁移 styles（含路径常量）并跑通旧测试**

改动：
1. `git mv src/plugins/dialogue-system/styles.ts src/plugins/narrative-system/styles.ts`，测试同步移动，import 路径改为 `../../core/...`。
2. `data-paths.ts`：
   ```ts
   export const PLUGIN_DEFAULT_STYLES_RE =
     /^\/src\/plugins\/[^/]+\/data\/default\/narrative\/styles\.toml$/

   export function modNarrativeStylesPath(modName: string): string {
     return `/mods/${modName}/definitions/narrative/styles.toml`
   }
   ```
   删除 `modTalkStylesPath`，全仓库替换引用。
3. 移动两个 styles.toml 到新路径（内容不变）。
4. `dialogue-system/index.ts` 删除 `style` 的 `registerDefinitionLoader`，改由 `narrative-system/index.ts` 注册：
   ```ts
   registerDefinitionLoader({ type: 'style', owner: 'narrative-system', load: (raw, _mod, modName) => loadStyles(raw, modName) })
   ```
5. `conversation-runtime.ts` 的 `import { getStyles } from './styles'` → `from '../narrative-system/styles'`；`dialogue-system/plugin.toml` 依赖加 `narrative-system`、删 `talk-common-system`。

Run: `npx vitest run src/plugins/narrative-system/styles.test.ts`
Expected: PASS（路径常量换成 narrative 后）。

- [ ] **Step 2: 写 emit 失败测试**

`runtime.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { entitySystem } from '../../core/entity-system'
import { narrativeLog } from '../../core/narrative-log'
import { putDefinition } from '../../core/definition-registry'
import { emitNarrative } from './runtime'
import type { NarrativeCatalog } from './types'

function install(blocks: NarrativeCatalog['blocks']): void {
  const catalog: NarrativeCatalog = { events: new Map(), blocks, phrases: new Map() }
  putDefinition('narrative_catalog', catalog)
}

describe('emitNarrative', () => {
  beforeEach(() => {
    errorReporter.clear()
    narrativeLog.clear()
    entitySystem.unregister('character', 'npc_1')
    entitySystem.register('character', 'npc_1', { name: '小师妹' } as any)
  })

  it('输出块内全部行，角色说话加前缀，旁白不加', async () => {
    install(new Map([['e', [{
      event: 'e', file: 'f.toml', layer: 'mod',
      lines: [
        { speaker: 'narrator', text: '风起了。' },
        { speaker: 'target', text: '「走吧。」' },
      ],
    }]]]))
    await emitNarrative('e', { target: 'npc_1' })
    expect(narrativeLog.getEntries().map(e => e.text)).toEqual(['风起了。', '小师妹：「走吧。」'])
  })

  it('无候选时静默', async () => {
    install(new Map())
    await emitNarrative('e')
    expect(narrativeLog.getEntries()).toHaveLength(0)
  })
})
```

- [ ] **Step 3: 运行确认失败**

Run: `npx vitest run src/plugins/narrative-system/runtime.test.ts`
Expected: FAIL，`Failed to resolve import "./runtime"`。

- [ ] **Step 4: 实现 display.ts 与 runtime.ts**

`display.ts`：把 `talk-selection.ts` 的 `resolveLineDisplay` / `DISPLAY_KEYS` 原样迁入，import 改为 `./styles`。

`runtime.ts`:

```ts
import { apiSystem } from '../../core/api'
import { getDefinition } from '../../core/definition-registry'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { narrativeLog } from '../../core/narrative-log'
import { buildNarrativeContext, type NarrativeEmitInput } from './context'
import { resolveLineDisplay } from './display'
import { interpolate } from './interpolate'
import { explainNarrativeEvent, selectNarrativeBlock } from './select'
import type { NarrativeCatalog } from './types'

export function getNarrativeCatalog(): NarrativeCatalog | undefined {
  return getDefinition<NarrativeCatalog>('narrative_catalog')
}

const eventFilters = new Map<string, Array<(ctx: ReturnType<typeof buildNarrativeContext>) => boolean>>()

/** 注册事件过滤器（插件用，如 follow-system 让跟随者不打招呼）；返回注销函数。 */
export function registerEventFilter(
  eventId: string,
  filter: (ctx: ReturnType<typeof buildNarrativeContext>) => boolean,
): () => void {
  const list = eventFilters.get(eventId) ?? []
  list.push(filter)
  eventFilters.set(eventId, list)
  return () => {
    const current = eventFilters.get(eventId)
    const index = current?.indexOf(filter) ?? -1
    if (current && index >= 0) current.splice(index, 1)
  }
}

export function resetNarrativeRuntime(): void {
  eventFilters.clear()
}

function resolveSpeakerName(speaker: string | undefined, ctx: ReturnType<typeof buildNarrativeContext>): string | null {
  if (!speaker || speaker === 'narrator') return null
  const entity = (ctx as any)[speaker] ?? entitySystem.get('character', speaker)
  if (!entity) return null
  return entity.name ?? entity.id ?? speaker
}

export async function emitNarrative(eventId: string, input: NarrativeEmitInput = {}): Promise<void> {
  const catalog = getNarrativeCatalog()
  if (!catalog) return
  const ctx = buildNarrativeContext(input)
  if (eventFilters.get(eventId)?.some(filter => filter(ctx))) return
  const { block } = selectNarrativeBlock(catalog, eventId, ctx)
  if (!block) return
  for (const line of block.lines) {
    const text = interpolate(line.text, ctx, catalog)
    const display = resolveLineDisplay(line)
    const speaker = resolveSpeakerName(line.speaker, ctx)
    narrativeLog.write(speaker ? `${speaker}：${text}` : text, 'dialogue', 'narrative-system', undefined, undefined, display as any)
  }
  if (block.effects?.length) {
    try {
      await apiSystem.call('effect-system', 'execute', block.effects, {
        sourceId: ctx.player?.id ?? null,
        _targetIds: input.target ? [input.target] : [],
        uiStore: { selectedCharacterId: input.target ?? null },
      })
    } catch (err) {
      errorReporter.reportDedup(`narrative-effects|${block.file}`, {
        source: 'narrative-system', severity: 'warning', file: block.file,
        message: `叙事块 effects 执行失败（已跳过）：${err instanceof Error ? err.message : String(err)}`,
        suggestion: '检查 effect-system 是否启用、effects 类型是否正确',
      })
    }
  }
}

export function explainNarrative(eventId: string, input: NarrativeEmitInput = {}) {
  const catalog = getNarrativeCatalog()
  if (!catalog) return { eventId, candidates: [] }
  return explainNarrativeEvent(catalog, eventId, buildNarrativeContext(input))
}

export function listNarrativeEvents(): Array<{ id: string; owner: string; description?: string; blockCount: number }> {
  const catalog = getNarrativeCatalog()
  if (!catalog) return []
  return [...catalog.events.values()].map(e => ({
    id: e.id, owner: e.owner, description: e.description,
    blockCount: catalog.blocks.get(e.id)?.length ?? 0,
  }))
}
```

- [ ] **Step 5: 运行 runtime 测试确认通过**

Run: `npx vitest run src/plugins/narrative-system/runtime.test.ts`
Expected: PASS。

- [ ] **Step 6: 在 index.ts 注册 effect 与 API，并加 @narrative 命令**

`index.ts`:

```ts
import type { PluginContext } from '../../core/types'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { loadNarrativeCatalog } from './load'
import { loadStyles } from './styles'
import { emitNarrative, explainNarrative, listNarrativeEvents, registerEventFilter, resetNarrativeRuntime } from './runtime'
import { buildNarrativeContext } from './context'
import { interpolate } from './interpolate'
import { getNarrativeCatalog } from './runtime'
import { validateNarrativeData } from './validate'
import { registerResettable } from '../../core/runtime-registry'

let lintListenerRegistered = false

export function onLoad(_ctx: PluginContext): void {
  registerResettable({
    id: 'plugin:narrative-system',
    scopes: ['test'],
    reset: () => { lintListenerRegistered = false; resetNarrativeRuntime() },
  })
  registerDefinitionLoader({ type: 'style', owner: 'narrative-system', load: (raw, _mod, modName) => loadStyles(raw, modName) })
  registerDefinitionLoader({ type: 'narrative_catalog', owner: 'narrative-system', load: (raw, mod, modName) => loadNarrativeCatalog(raw, mod, modName) })
  effectTypeRegistry.register('narrative_emit', async (params: any, execCtx: any) => {
    const eventId = params.event as string
    if (!eventId) return true
    const targetIds = (execCtx._targetIds as string[]) ?? []
    await emitNarrative(eventId, { actor: execCtx.sourceId ?? undefined, target: targetIds[0], params: params.params ?? {} })
    return true
  })
}

export function onEnable(ctx: PluginContext): void {
  if (!lintListenerRegistered) {
    lintListenerRegistered = true
    ctx.events.on('game:plugins_loaded', () => validateNarrativeData())
  }
  ctx.api.register('narrative', {
    emit: async (eventId: string, input?: any) => emitNarrative(eventId, input ?? {}),
    explain: async (eventId: string, input?: any) => explainNarrative(eventId, input ?? {}),
    interpolate: async (text: string, input?: any) => {
      const catalog = getNarrativeCatalog()
      return catalog ? interpolate(text, buildNarrativeContext(input ?? {}), catalog) : text
    },
    listEvents: async () => listNarrativeEvents(),
    registerEventFilter: async (eventId: string, filter: (ctx: any) => boolean) => registerEventFilter(eventId, filter),
  })
}
```

`@narrative`（`src/ui/native-commands.ts` 的 `AT_CMDS` 数组，紧随 `@premises`）:

```ts
{ id: '@narrative', label: '@叙事事件', handler: async () => {
  const events = await apiSystem.call('narrative', 'listEvents') as Array<{ id: string; blockCount: number }>
  const missing = events.filter(e => e.blockCount === 0).map(e => e.id)
  useGameStore().addLogEntry({
    id: `@nar-${Date.now()}`,
    text: `叙事事件 ${events.length} 个；待补 ${missing.length} 个：${missing.slice(0, 20).join(', ') || '无'}`,
    type: 'system', source: 'native',
  })
}},
```

并把 `@narrative` 加入 `@help` 文案与 `unregisterNativeCommands` 的 id 列表。

- [ ] **Step 7: 跑测试与类型检查**

Run: `npx vitest run src/plugins/narrative-system src/plugins/dialogue-system`
Run: `npm run typecheck`
Expected: PASS（`validate.ts` 在 Task 5 之前先给一个空实现：`export function validateNarrativeData() {}`，Task 5 补全）。

- [ ] **Step 8: 提交**

```bash
git add -A src/plugins/narrative-system src/plugins/dialogue-system src/core/data-paths.ts src/ui/native-commands.ts mods/test-mod/definitions
git commit -m "feat(narrative): emit pipeline, styles ownership and narrative API"
```

---

### Task 5: 加载期校验与文案需求目录

**Files:**
- Create: `src/plugins/narrative-system/validate.ts`
- Create: `src/plugins/narrative-system/validate.test.ts`
- Create: `scripts/gen-narrative-catalog.cjs`
- Modify: `package.json`（`"catalog:narrative": "node scripts/gen-narrative-catalog.cjs"`、`"check:narrative-catalog": "node scripts/gen-narrative-catalog.cjs --check"`）
- Create: `docs/generated/narrative-catalog.md`（生成物）
- Create: `docs/generated/narrative-catalog.json`（生成物）

**Interfaces:**
- Consumes: `NarrativeCatalog`、`conditionRegistry.validateExpression`、`effectTypeRegistry.has`、`getStyles`
- Produces: `validateNarrativeData(): { errors: number; warnings: number }`

- [ ] **Step 1: 写校验失败测试**

`validate.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { putDefinition } from '../../core/definition-registry'
import { validateNarrativeData } from './validate'
import type { NarrativeCatalog } from './types'

const catalog = (over: Partial<NarrativeCatalog> = {}): NarrativeCatalog => ({
  events: new Map([['instruction:rest', { id: 'instruction:rest', owner: 'x', roles: ['target'], params: [], file: 'events.toml' }]]),
  blocks: new Map([['instruction:rest', [{ event: 'instruction:rest', file: 'b.toml', layer: 'mod', lines: [{ text: '{target.name}' }] }]]]),
  phrases: new Map(),
  ...over,
})

describe('validateNarrativeData', () => {
  beforeEach(() => errorReporter.clear())

  it('块文本引用了事件未声明的角色 → warning', () => {
    putDefinition('narrative_catalog', catalog({
      blocks: new Map([['instruction:rest', [{ event: 'instruction:rest', file: 'b.toml', layer: 'mod', lines: [{ text: '{actor.name}' }] }]]]),
    }))
    const stats = validateNarrativeData()
    expect(stats.warnings).toBeGreaterThan(0)
    expect(errorReporter.getErrors().some(e => e.message.includes('actor'))).toBe(true)
  })

  it('when 引用未注册字段 → error', () => {
    putDefinition('narrative_catalog', catalog({
      blocks: new Map([['instruction:rest', [{ event: 'instruction:rest', when: 'target.not_a_field > 0', file: 'b.toml', layer: 'mod', lines: [{ text: 'x' }] }]]]),
    }))
    const stats = validateNarrativeData()
    expect(stats.errors).toBeGreaterThan(0)
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/plugins/narrative-system/validate.test.ts`
Expected: FAIL，`validateNarrativeData` 未实现（或返回 0）。

- [ ] **Step 3: 实现 validate.ts**

```ts
import { conditionRegistry } from '../../core/condition-registry'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { errorReporter } from '../../core/error-reporter'
import { getNarrativeCatalog } from './runtime'
import { getStyles } from './styles'

const ROLE_RE = /\{([a-zA-Z_][\w]*)\./g

export interface NarrativeLintStats { errors: number; warnings: number }

export function validateNarrativeData(): NarrativeLintStats {
  const catalog = getNarrativeCatalog()
  let errors = 0
  let warnings = 0
  if (!catalog) return { errors, warnings }
  const styles = getStyles() as Record<string, unknown>

  for (const [eventId, blocks] of catalog.blocks) {
    const decl = catalog.events.get(eventId)
    const roles = new Set(decl?.roles ?? [])
    const params = new Set(decl?.params ?? [])
    for (const block of blocks) {
      if (block.when) {
        const { ok, unknown } = conditionRegistry.validateExpression(block.when)
        if (!ok) {
          errorReporter.reportDedup(`narrative-lint|${block.file}|when`, {
            source: 'narrative-system', severity: 'error', file: block.file,
            message: `叙事块 when 无法校验：${block.when} → ${unknown.join(', ')}`,
            suggestion: '检查字段路径拼写，或确认提供该字段的插件已启用',
          })
          errors++
        }
      }
      block.lines.forEach((line, i) => {
        const roots = new Set([...line.text.matchAll(ROLE_RE)].map(m => m[1]))
        for (const root of roots) {
          if (['player', 'location', 'time', 'game', 'character', 'params'].includes(root)) continue
          if (!roles.has(root)) {
            errorReporter.reportDedup(`narrative-lint|${block.file}|role|${root}`, {
              source: 'narrative-system', severity: 'warning', file: block.file,
              message: `第 ${i + 1} 行引用了事件 '${eventId}' 未声明的角色 '${root}'`,
              suggestion: `在 events.toml 的 roles 中加入 "${root}"，或修正文本`,
            })
            warnings++
          }
        }
        for (const match of line.text.matchAll(/\{params\.([\w\u4e00-\u9fa5]+)/g)) {
          if (params.has(match[1])) continue
          errorReporter.reportDedup(`narrative-lint|${block.file}|param|${match[1]}`, {
            source: 'narrative-system', severity: 'warning', file: block.file,
            message: `第 ${i + 1} 行引用了事件 '${eventId}' 未声明的参数 '${match[1]}'`,
            suggestion: `在 events.toml 的 params 中加入 "${match[1]}"，或修正文本`,
          })
          warnings++
        }
        if (line.style && !styles[line.style]) {
          errorReporter.reportDedup(`narrative-lint|${block.file}|style|${line.style}`, {
            source: 'narrative-system', severity: 'warning', file: block.file,
            message: `引用了未注册样式 style="${line.style}"`,
            suggestion: '在 narrative/styles.toml 注册，或删除 style 字段',
          })
          warnings++
        }
      })
      for (const effect of block.effects ?? []) {
        if (effect?.type && !effectTypeRegistry.has(effect.type)) {
          errorReporter.reportDedup(`narrative-lint|${block.file}|effect|${effect.type}`, {
            source: 'narrative-system', severity: 'warning', file: block.file,
            message: `effect 类型未注册：'${effect.type}'（执行时会被跳过）`,
            suggestion: '检查 effect type 拼写，或确认提供该效果的插件已启用',
          })
          warnings++
        }
      }
    }
  }
  return { errors, warnings }
}
```

- [ ] **Step 4: 运行校验测试确认通过**

Run: `npx vitest run src/plugins/narrative-system/validate.test.ts`
Expected: PASS。

- [ ] **Step 5: 写目录生成脚本（含旧数据对照与变体归组）**

`scripts/gen-narrative-catalog.cjs` 的行为：

1. 扫描三层叙事目录（`src/plugins/*/data/default/narrative/**`、`mods/*/definitions/narrative/**`、`mods/*/characters/named/*/narrative/**`），解析 TOML。
2. 扫描指令 TOML 中的 `narrative_emit` effect，把 `event` 与指令 id/文件关联。
3. 每个事件输出：owner、描述、触发来源、上下文角色/参数、各层块数与文件、每条块的 `when` 与文本预览、覆盖状态。
4. **变体归组**：同一事件下，把“文本相同、只有条件不同”的块归为一组，只列出条件的**维度并集**（如 `好感度`、`胸部尺寸`、`unconscious_h`），并注明“该维度是否已有其他取值分支”。不逐条罗列排列组合。
5. `--legacy` 时额外扫描旧 `scene-dialogue.toml` / `character-dialogue.toml` / `characters/named/*/dialogue.toml` / `talk-common/behavior/**`，生成 `docs/generated/narrative-legacy-map.md`：旧 scene → 旧文件 → 当前触发指令 → 拟映射事件。
6. `--check`：只在内存生成并与磁盘文件比较，不一致时退出码 1（CI 用）。

核心代码（完整实现）：

```js
#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const TOML = require('@iarna/toml')

const ROOT = path.resolve(__dirname, '..')
const OUT_MD = path.join(ROOT, 'docs/generated/narrative-catalog.md')
const OUT_JSON = path.join(ROOT, 'docs/generated/narrative-catalog.json')
const CHECK = process.argv.includes('--check')

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, acc)
    else if (entry.name.endsWith('.toml')) acc.push(full)
  }
  return acc
}

function layerOf(file) {
  const p = file.split(path.sep).join('/')
  if (p.includes('/data/default/narrative/')) return 'default'
  if (p.includes('/characters/named/')) return 'character'
  if (p.includes('/definitions/narrative/')) return 'mod'
  return null
}

function collect() {
  const events = new Map()
  const blocks = new Map()
  for (const file of walk(path.join(ROOT, 'src/plugins'))) {
    if (layerOf(file) !== 'default') continue
    readFile(file)
  }
  for (const modDir of fs.readdirSync(path.join(ROOT, 'mods'))) {
    const modRoot = path.join(ROOT, 'mods', modDir)
    for (const file of walk(modRoot)) {
      if (layerOf(file)) readFile(file)
    }
  }
  function readFile(file) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/')
    let data
    try { data = TOML.parse(fs.readFileSync(file, 'utf8')) } catch (err) { throw new Error(`${rel}: ${err.message}`) }
    for (const e of data.events ?? []) {
      if (!events.has(e.id)) events.set(e.id, { ...e, file: rel, layers: new Set() })
      events.get(e.id).layers.add(layerOf(file))
    }
    for (const b of data.blocks ?? []) {
      const list = blocks.get(b.event) ?? []
      list.push({ ...b, file: rel, layer: layerOf(file) })
      blocks.set(b.event, list)
    }
  }
  return { events, blocks }
}

function conditionDimensions(blocks) {
  const dims = new Map()
  for (const b of blocks) {
    if (!b.when) continue
    for (const m of b.when.matchAll(/([a-zA-Z_][\w]*(?:\.[\w\u4e00-\u9fa5]+)+)/g)) {
      const key = m[1]
      if (!dims.has(key)) dims.set(key, new Set())
      dims.get(key).add(b.when)
    }
  }
  return [...dims].map(([key, set]) => ({ key, variantCount: set.size }))
}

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

function render(events, blocks) {
  const lines = ['# 叙事需求目录（生成物，勿手改）', '']
  lines.push(`> 由 \`npm run catalog:narrative\` 生成。事件 ${events.size} 个。`, '')
  for (const [id, decl] of [...events].sort(([a], [b]) => a.localeCompare(b))) {
    const bs = blocks.get(id) ?? []
    const groups = variantGroups(bs)
    const dims = conditionDimensions(bs)
    const status = bs.length === 0 ? '⚠ 待补' : '✓'
    lines.push(`## ${id} ${status}`, '')
    lines.push(`- owner: ${decl.owner ?? '?'}`)
    if (decl.description) lines.push(`- 说明: ${decl.description}`)
    if (decl.source) lines.push(`- 触发来源: ${decl.source}`)
    if (decl.roles?.length) lines.push(`- 上下文角色: ${decl.roles.join(', ')}`)
    if (decl.params?.length) lines.push(`- 参数: ${decl.params.join(', ')}`)
    lines.push(`- 文本组: ${groups.length}；块: ${bs.length}（默认 ${bs.filter(b => b.layer === 'default').length} / 通用 ${bs.filter(b => b.layer === 'mod').length} / 角色 ${bs.filter(b => b.layer === 'character').length}）`)
    if (dims.length) lines.push(`- 条件维度: ${dims.map(d => `${d.key}(${d.variantCount})`).join(', ')}`)
    for (const group of groups.slice(0, 5)) {
      const first = group[0]
      const text = (first.lines ?? []).map(l => (typeof l === 'string' ? l : l.text)).join(' / ')
      lines.push(`  - 「${text.slice(0, 60)}${text.length > 60 ? '…' : ''}」 × ${group.length}`)
    }
    if (groups.length > 5) lines.push(`  - …其余 ${groups.length - 5} 组见 JSON`)
    lines.push('')
  }
  return lines.join('\n')
}

const { events, blocks } = collect()
const md = render(events, blocks)
const json = JSON.stringify({
  events: [...events.values()].map(e => ({ ...e, layers: [...e.layers] })),
  blocks: [...blocks].map(([event, list]) => ({ event, blocks: list })),
}, null, 2)

if (CHECK) {
  const ok = fs.existsSync(OUT_MD) && fs.readFileSync(OUT_MD, 'utf8') === md &&
    fs.existsSync(OUT_JSON) && fs.readFileSync(OUT_JSON, 'utf8') === json
  if (!ok) { console.error('叙事目录过期：运行 npm run catalog:narrative'); process.exit(1) }
} else {
  fs.mkdirSync(path.dirname(OUT_MD), { recursive: true })
  fs.writeFileSync(OUT_MD, md)
  fs.writeFileSync(OUT_JSON, json)
  console.log(`写入 ${path.relative(ROOT, OUT_MD)}（事件 ${events.size}）`)
}
```

> 注：`variantGroups` 与 `conditionDimensions` 就是“变体收敛”的落地——目录只展示文本组与条件维度，不展示排列组合。新的手写内容应优先“一个文本 + 短语变量”而不是 N 个只差条件的块。

- [ ] **Step 6: 运行生成器并提交**

Run: `npm run catalog:narrative`
Run: `npm run check:narrative-catalog`
Expected: 生成 `docs/generated/narrative-catalog.md` / `.json`；`--check` 退出码 0。

```bash
git add src/plugins/narrative-system/validate.ts src/plugins/narrative-system/validate.test.ts scripts/gen-narrative-catalog.cjs package.json docs/generated
git commit -m "feat(narrative): load-time validation and generated content brief"
```

---

### Task 6: 指令与代码发出点迁移（旧口上 → 叙事事件）

**Files:**
- Create: `scripts/list-narrative-scenes.cjs`
- Create: `scripts/narrative-event-map.json`（人工审核后的映射）
- Create: `scripts/migrate-trigger-dialogue.cjs`
- Modify: `src/plugins/*/data/default/instructions/**/*.toml`（`trigger_dialogue` → `narrative_emit`）
- Modify: `src/plugins/h-core/effects/settle-effects.ts`（`chat_settle` 的 success/fail 事件）
- Modify: `src/plugins/h-core/effects/anger-effects.ts`（`apologize_settle`）
- Modify: `src/plugins/native-instructions/data/default/instructions/daily.toml`（`chat_settle` / `apologize_settle` 参数改 `success_event` / `fail_event`）
- Modify: `src/plugins/follow-system/index.ts`
- Modify: `src/plugins/dialogue-system/index.ts`（`location:enter` → 事件）

**Interfaces:**
- Consumes: effect `narrative_emit`（Task 4）、API `narrative.emit`
- Produces: `narrative-event-map.json`：`{ "scenes": { "rest": "instruction:rest" } }`

- [ ] **Step 1: 写场景清单脚本**

`scripts/list-narrative-scenes.cjs` 扫描所有 `src/plugins/**/data/default/**/*.toml` 与 `mods/**/*.toml` 中 `type = "trigger_dialogue"` 的 `params.scene`，并按旧 talk-common `behavior/` 目录分类提议事件 id：

```js
#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const TOML = require('@iarna/toml')
const ROOT = path.resolve(__dirname, '..')

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full, acc)
    else if (e.name.endsWith('.toml')) acc.push(full)
  }
  return acc
}

function findTriggerDialogue(node, out) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) return node.forEach(n => findTriggerDialogue(n, out))
  if (node.type === 'trigger_dialogue' && node.params?.scene) out.add(node.params.scene)
  for (const v of Object.values(node)) findTriggerDialogue(v, out)
}

const scenes = new Set()
for (const file of [...walk(path.join(ROOT, 'src/plugins')), ...walk(path.join(ROOT, 'mods'))]) {
  try { findTriggerDialogue(TOML.parse(fs.readFileSync(file, 'utf8')), scenes) } catch {}
}

const hScenes = new Set()
const behaviorRoot = path.join(ROOT, 'src/plugins/talk-common-system/data/default/talk-common/behavior')
for (const file of walk(behaviorRoot)) {
  const rel = path.relative(behaviorRoot, file).split(path.sep).join('/')
  if (rel.startsWith('sex/')) hScenes.add(path.basename(file, '.toml'))
}

const map = {}
for (const scene of [...scenes].sort()) {
  if (scene === 'greet') map[scene] = 'character:greet'
  else if (scene === 'enter') map[scene] = 'location:enter'
  else if (hScenes.has(scene)) map[scene] = `h:${scene}`
  else map[scene] = `instruction:${scene}`
}
console.log(JSON.stringify({ scenes: map }, null, 2))
```

- [ ] **Step 2: 生成映射并人工审核**

Run: `node scripts/list-narrative-scenes.cjs > scripts/narrative-event-map.json`
Expected: 输出约 150 条映射。逐条审核：
- H 行为是否都归 `h:`；
- `greet` / `enter` 是否归 `character:` / `location:`；
- 同一行为是否被不同指令共用（若共用，保留同一事件 id）。

审核后的文件提交入库。

- [ ] **Step 3: 写重写脚本（先 dry-run）**

`scripts/migrate-trigger-dialogue.cjs`：

```js
#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const ROOT = path.resolve(__dirname, '..')
const MAP = require(path.join(ROOT, 'scripts/narrative-event-map.json')).scenes
const APPLY = process.argv.includes('--apply')

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full, acc)
    else if (e.name.endsWith('.toml')) acc.push(full)
  }
  return acc
}

let changed = 0
for (const file of walk(path.join(ROOT, 'src/plugins'))) {
  if (!file.includes('/instructions/')) continue
  const original = fs.readFileSync(file, 'utf8')
  const next = original.split('\n').map(line => {
    if (!line.includes('type = "trigger_dialogue"')) return line
    const sceneMatch = line.match(/scene\s*=\s*"([^"]+)"/)
    if (!sceneMatch) return line
    const event = MAP[sceneMatch[1]] ?? `instruction:${sceneMatch[1]}`
    return line
      .replace('type = "trigger_dialogue"', 'type = "narrative_emit"')
      .replace(/scene\s*=\s*"([^"]+)"/, `event = "${event}"`)
  }).join('\n')
  if (next !== original) {
    changed++
    if (APPLY) fs.writeFileSync(file, next)
    else console.log(`would change: ${path.relative(ROOT, file)}`)
  }
}
console.log(`${APPLY ? 'changed' : 'would change'} ${changed} files`)
```

- [ ] **Step 4: dry-run、审核 diff、应用**

Run: `node scripts/migrate-trigger-dialogue.cjs`
Expected: 列出将被修改的指令文件；确认没有把非 `trigger_dialogue` 的 inline table 改坏。

Run: `node scripts/migrate-trigger-dialogue.cjs --apply`
Run: `git diff --stat src/plugins`
Expected: 只有 instructions TOML 的变化；每处 `scene = "x"` 变成 `event = "…"`。

Run: `Select-String -Path src/plugins/**/*.toml -Pattern 'trigger_dialogue'`
Expected: 0 处（若仍有，说明存在跨行 inline table 或遗漏，手工处理后再继续）。

- [ ] **Step 5: 迁移 chat/apologize 的成败口上参数**

`daily.toml`：

```toml
# before
{ type = "chat_settle", params = { fail_effects = "chat_fail_chain", success_effects = "chat_success_chain", success_scene = "chat", fail_scene = "chat_failed" } },
# after
{ type = "chat_settle", params = { fail_effects = "chat_fail_chain", success_effects = "chat_success_chain", success_event = "instruction:chat", fail_event = "instruction:chat_failed" } },
```

`apologize_settle` 同理：`success_event = "instruction:apologize"`、`fail_event = "instruction:apologize_failed"`。

`settle-effects.ts` / `anger-effects.ts`：

```ts
const eventId = failed ? _p.fail_event : _p.success_event
if (eventId) {
  try {
    await apiSystem.call('narrative', 'emit', eventId, { actor: execCtx.sourceId ?? undefined, target: targetId })
  } catch (err) {
    errorReporter.report({
      source: 'h-core', severity: 'warning',
      message: `chat_settle 触发叙事事件 '${eventId}' 失败：${err instanceof Error ? err.message : String(err)}`,
      suggestion: '检查 narrative-system 插件是否启用、事件是否已声明',
    })
  }
}
```

- [ ] **Step 6: 迁移 follow-system 与 location:enter**

`follow-system/index.ts`：

```ts
await apiSystem.call('narrative', 'emit', 'character:follow_tired', { target: c.id })
```

`dialogue-system/index.ts` 的 `location:enter` 监听：

```ts
await apiSystem.call('narrative', 'emit', 'location:enter', { params: { locationId } })
for (const char of entitySystem.getAll('character')) {
  const c = char as any
  if (c.id === gameContext.getContext().player?.id) continue
  if (c.current_location === locationId) {
    await apiSystem.call('narrative', 'emit', 'character:greet', { target: c.id })
  }
}
```

跟随者不打招呼的过滤器改为通用事件过滤器（Task 4 已实现 `registerEventFilter`）。`follow-system` 在 onEnable 注册：

```ts
try {
  await apiSystem.call('narrative', 'registerEventFilter', 'character:greet', (ctx: any) => ctx.target?.is_follow === 1)
} catch {
  // narrative-system 未启用：不注册，不影响 follow 本身
}
```

（返回的注销函数按 follow-system 现有生命周期保存/调用。）

- [ ] **Step 7: 同步 test-mod 的 scene 数据并跑测试**

把 `mods/test-mod/definitions/scene-dialogue.toml` / `character-dialogue.toml` / 角色 `dialogue.toml` 的每行迁到 `mods/test-mod/definitions/narrative/blocks/`，`scene = "x"` → `event = "…"`（用同一映射）。

Run: `npm run typecheck`
Run: `npm test`
Expected: 除已知的 talk-common 相关测试外全绿；把这些测试列入 Task 7。

- [ ] **Step 8: 提交**

```bash
git add scripts src/plugins mods/test-mod
git commit -m "refactor(narrative): migrate instruction and code emitters to narrative events"
```

---

### Task 7: 对话树行格式与存量测试迁移

**Files:**
- Modify: `src/core/mod-types.ts`（`ConversationNode.lines: (string | NarrativeLine)[]`）
- Modify: `src/plugins/dialogue-system/conversation-runtime.ts`（统一插值与展示）
- Modify: `src/plugins/dialogue-system/conversation-load.ts`（归一化行）
- Modify: 断言 `talk-common.getText` 的存量测试（见下）
- Modify: `src/plugins/h-npc-ai/sleep-h.ts`（无意识醒来文本 → 事件）

**Interfaces:**
- Consumes: `NarrativeLine`、`interpolate`、`resolveLineDisplay`、`narrative.emit`
- Produces: 对话树 `lines` 支持 `string | { speaker?; text; style?; … }`

- [ ] **Step 1: 写行归一化测试**

在 `src/plugins/dialogue-system/conversation-load.test.ts` 新增（`normalizeConversationLine` 需从 `conversation-load.ts` 导出）：

```ts
import { normalizeConversationLine } from './conversation-load'

it('字符串归一为 narrator 行，对象保留展示字段', () => {
  expect(normalizeConversationLine('旁白')).toEqual({ speaker: 'narrator', text: '旁白' })
  expect(normalizeConversationLine({ text: '慢出', display: 'typewriter', speed: 40 }))
    .toEqual({ text: '慢出', display: 'typewriter', speed: 40, speaker: 'narrator' })
})
```

- [ ] **Step 2: 实现行归一化与运行时渲染**

`conversation-load.ts` 中：

```ts
function normalizeConversationLine(raw: unknown): NarrativeLine {
  if (typeof raw === 'string') return { speaker: 'narrator', text: raw }
  const obj = raw as Record<string, any>
  return { ...obj, text: String(obj.text ?? '') } as NarrativeLine
}
```

`conversation-runtime.ts` 渲染循环：

```ts
for (const rawLine of lines) {
  const line = typeof rawLine === 'string' ? { speaker: 'narrator', text: rawLine } : rawLine
  const interpolated = await interpolateLine(line.text, charId)
  eventBus.emit('dialogue:line', { speaker: speakerName ?? null, text: interpolated, style: speakerStyle })
  narrativeLog.write(interpolated, 'dialogue', 'dialogue-system', undefined, undefined, resolveLineDisplay(line) as any)
}
```

- [ ] **Step 3: 迁移无意识醒来文本**

`sleep-h.ts` 的 `getUnconsciousSemenText`（约 :368-390）改为：

```ts
async function getUnconsciousSemenText(charId: string, part: number, level: number): Promise<string | null> {
  try {
    await apiSystem.call('narrative', 'emit', 'h:unconscious_cum_on_body', {
      target: charId,
      params: { part, level },
    })
    return null // 已直接写入日志
  } catch {
    return null
  }
}
```

调用处删除后续 `narrativeLog.write`（避免重复输出），mod 数据用 `{params.part}` / `{params.level}` 条件编写文本。

- [ ] **Step 4: 改写 talk-common 断言测试**

规则（适用于全部 `instruction-*.test.ts`、`sleep-system.test.ts`、`exposure-system.test.ts`）：

- 把 `apiSystem.call('talk-common', 'getText', scene, npc, player)` 改为对叙事日志的断言：
  ```ts
  const entries = narrativeLog.getEntries().filter(e => e.type === 'dialogue')
  expect(entries.some(e => e.text.includes('期望片段'))).toBe(true)
  ```
- 把 `callSpy` 过滤 `args[0] === 'talk-common' && args[1] === 'getTextEntry'` 改为 `args[0] === 'narrative' && args[1] === 'emit'`。
- 测试 fixture 的文本写在 test-mod 的叙事块里，期望片段与 fixture 一致。
- 删除 `talk-common-system` 的 onEnable 导入与手工启用。

Run: `npm test`
Expected: 全绿。

- [ ] **Step 5: 提交**

```bash
git add src mods/test-mod
git commit -m "refactor(narrative): unified conversation lines and test migration"
```

---

### Task 8: 删除旧系统、文档与 ADR

**Files:**
- Delete: `src/plugins/talk-common-system/`（整目录）
- Delete: `src/plugins/dialogue-system/talk-scene.ts`
- Delete: `src/plugins/dialogue-system/talk-selection.ts`
- Delete: `src/plugins/dialogue-system/dialogue-load.ts`（口上部分；若 conversation 加载依赖则拆出）
- Delete: `src/plugins/dialogue-system/data/default/talk/`（已迁移）
- Modify: `src/core/data-paths.ts`（删 talk-common / scene-dialogue / character-dialogue / talk styles 助手与 `SELF_LOADED_DATA_DIRS` 的 talk 项）
- Modify: `src/core/mod-loader.ts`（删 talk-common 的负模式与注释）
- Modify: `src/core/mod-types.ts`（删 `HConfigTalk` 与 `ReactiveLine`，若已无引用）
- Modify: `docs/README.md`
- Create: `docs/narrative-system.md`
- Delete: `docs/talk-common-system.md`
- Modify: `docs/dialogue-format.md`（只保留对话树/展示格式，口上部分指向 narrative-system）
- Modify: `docs/instruction-to-narrative.md`
- Modify: `docs/plugin-author-guide.md`（talk-common API 段删除；narrative API 段新增）
- Create: `docs/adr/0034-narrative-text-system.md`
- Modify: `docs/adr/0017-talk-behavior-text-dual-role.md`（顶部加 `状态：已被 ADR-0034 取代`）
- Modify: `docs/adr/0018-behavior-talk-display-fields.md`（同上）

- [ ] **Step 1: 删除插件与旧代码**

Run: `git rm -r src/plugins/talk-common-system src/plugins/dialogue-system/talk-scene.ts src/plugins/dialogue-system/talk-selection.ts src/plugins/dialogue-system/dialogue-load.ts src/plugins/dialogue-system/data/default/talk`
Expected: 无残留引用。

Run: `npm run typecheck`
Expected: 编译错误列表 = 需要清理的引用；逐个删除（`getStyles` / `resolveLineDisplay` 改从 `narrative-system` 导入）。

- [ ] **Step 2: 清理 core 路径与配置**

`data-paths.ts` 最终只保留通用路径助手；删除：

```ts
// 删除
SELF_LOADED_DATA_DIRS 的 '/talk-common/'
PLUGIN_DEFAULT_STYLES_RE（已被 narrative 版本取代）
modTalkStylesPath / modSceneDialoguePath / modCharacterDialoguePath
talkCommonDefaultRoot / talkCommonModPrefix
```

`mod-loader.ts` 删除对应负模式：

```ts
// 删除
'!/mods/**/bondage/types.toml' 保留
// talk-common 无 eager glob 后无需负模式
```

- [ ] **Step 3: 写权威手册并更新索引**

`docs/narrative-system.md` 至少包含：

1. 概念：事件 / 块 / 行 / 层 / 变量；
2. 三层目录与合并规则表；
3. 块字段：`event/when/priority/weight/lines/effects`；
4. 行字段与展示参数；
5. 变量：上下文角色、实体路径、短语变量、转义；
6. 选择算法与调试（`explain`、`@narrative`）；
7. 文案工作流：`npm run catalog:narrative` → 读目录 → 写文本 → 再生成；
8. 变体收敛建议：优先“一个文本 + 短语变量”，其次“一个块 + 复合条件”，最后才拆多个仅条件不同的块；
9. 常见错误（未声明事件、未声明角色、短语循环等）。

`docs/README.md`：口上/叙事两行改为：
```md
| 叙事文本系统（事件/块/短语/变量） | [narrative-system.md](narrative-system.md) |
| 对话树格式 | [dialogue-format.md](dialogue-format.md) |
```
删除 `talk-common-system.md` 行。

- [ ] **Step 4: 写 ADR 并标记旧 ADR**

`docs/adr/0034-narrative-text-system.md`：记录背景、决策（事件身份、块选择、两套注册表、三层目录、talk-common 删除、文案目录）、被否决方案（保留 scene 字符串、统一到对话树、全面重写纸娃娃）、影响。

ADR-0017 / 0018 顶部：

```md
> **状态：已被 [ADR-0034](0034-narrative-text-system.md) 取代（2026-12-11）。** 本文仅作历史记录。
```

- [ ] **Step 5: 全量验证**

Run:
```bash
npm run typecheck
npm test
npm run check:boundaries
npm run check:api
npm run validate
npm run check:narrative-catalog
npm run build
```
Expected: 全部 PASS；构建无 `INEFFECTIVE_DYNAMIC_IMPORT`。

- [ ] **Step 6: 提交**

```bash
git add -A
git commit -m "refactor(narrative): remove talk-common and legacy talk pipeline; docs and ADR"
```

---

## Self-Review Notes

- **Spec coverage**：事件身份（Task 1）、块/行/层（Task 1）、选择语义（Task 3）、变量两套注册表（Task 2）、三层目录与合并（Task 1 + 4）、API/所有权（Task 4）、文案目录（Task 5）、迁移与删除（Task 6-8）、变体收敛（Task 5）均有对应任务。
- **TDD**：每个新模块先写失败测试；迁移任务以 `npm test` 作为验收。
- **类型一致性**：`NarrativeCatalog`、`NarrativeContext`、`selectNarrativeBlock`、`emitNarrative` 的名称在后续任务中保持一致。
- **未决细节**：`speaker` 的完整取值集合（角色 id vs 角色槽位）在 Task 4 实现时以测试锁定；事件域的最终映射以 Task 6 人工审核结果为准。
