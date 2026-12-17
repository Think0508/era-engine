# 关系底座 Phase 1 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> 本会话规则不创建 git commit；每个任务以测试与检查验收收尾。

**Goal:** 搭出“关系 / 命题 / stake / NTR 只读视图”的最小垂直切片：只靠一般关系、好感/情欲与命题，就能派生 NTR 家族、违约与 BSS 视图；不存 NTR 线，不在角色卡写 NTR 状态。

**Architecture:** 关系与一般数值继续由 `character-system` 管理；新增无依赖的 `proposition-system` 管命题与知情；新增依赖 `character-system` 的 `stake-system` 从关系推导维度画像；`ntr-system` 替换为只读视图插件，依赖命题与 stake，不存任何 NTR 数据。旧 NTR 线模型整体删除，不迁移旧测试。

**Tech Stack:** Vue 3 + TypeScript、Vitest、@iarna/toml、现有插件 API / definition-registry / gameStateProvider。

## Global Constraints

- 三层单向依赖：core ← plugins ← mods；插件只能 import core 与 `plugin.toml` 声明过的插件。
- 插件代码禁止硬编码中文属性名；数据映射写在 TOML（`stake.toml`）与定义层，代码只用配置键。
- 禁止静默失败：错误必须有可定位信息；API 对非法输入抛明确错误或返回明确的失败结果。
- 不保留旧 `ntr_lines` / `victim` / `female` / `taker` / `cuckold_dynamics` / `progress` 兼容层。
- 角色卡不出现 NTR 字段；stake 不存储；NTR 视图查询时计算。
- 本阶段**不做**：事件—评价—行动引擎、个体值/性取向绑定、响应与共同玩法持久化、UI、旧内容迁移。
- Windows：写文件用 write/edit 工具，不用 `Set-Content`/重定向写中文文件。
- 测试：`npx vitest run <file>`；全量：`npm test`；API 契约：`npm run check:api`；边界：`npm run check:boundaries`。
- 插件默认数据：`src/plugins/*/data/default/**/*.toml` 会自动并入；定义用 `registerDefinitionLoader`。

## File Structure

**修改**
- `src/plugins/character-system/data/default/relations.toml` — 增加情欲度与一般关系类型/词表。
- `src/plugins/character-system/index.ts` — `character.getRelations` API。
- `src/plugins/character-system/relation-load.test.ts` — 默认关系定义验证。
- `src/plugins/character-system/relation-api.test.ts` — `getRelations` API 验证。
- `docs/ntr-system.md` — 重写为只读 NTR 视图手册。
- `docs/plugin-author-guide.md` — 替换旧 NTR API 段，新增 proposition/stake API 段。
- `docs/README.md` — NTR 条目描述更新。

**新建**
- `src/plugins/proposition-system/plugin.toml`
- `src/plugins/proposition-system/types.ts`
- `src/plugins/proposition-system/store.ts`
- `src/plugins/proposition-system/index.ts`
- `src/plugins/proposition-system/proposition-system.test.ts`
- `src/plugins/stake-system/plugin.toml`
- `src/plugins/stake-system/types.ts`
- `src/plugins/stake-system/load.ts`
- `src/plugins/stake-system/derive.ts`
- `src/plugins/stake-system/index.ts`
- `src/plugins/stake-system/data/default/stake.toml`
- `src/plugins/stake-system/stake-system.test.ts`
- `src/plugins/ntr-system/plugin.toml`
- `src/plugins/ntr-system/types.ts`
- `src/plugins/ntr-system/derive.ts`
- `src/plugins/ntr-system/index.ts`
- `src/plugins/ntr-system/ntr-system.test.ts`

**删除（旧 NTR 模型）**
- `src/plugins/ntr-system/` 下全部旧文件：`analyze.ts`、`api.ts`、`dynamic.ts`、`evaluate.ts`、`index.ts`、`line.ts`、`load.ts`、`summary.ts`、`texts.ts`、`track.ts`、`types.ts`、`validate.ts`、`schema.ts`、`ntr-system.test.ts`、`ntr-scenarios.test.ts`、`plugin.toml`、`data/default/ntr.toml`。

---

### Task 1: 一般关系数据与 `getRelations`

**Files:**
- Modify: `src/plugins/character-system/data/default/relations.toml`
- Modify: `src/plugins/character-system/index.ts`（在 `getRelation` 后新增 `getRelations`）
- Modify: `src/plugins/character-system/relation-load.test.ts`
- Test: `src/plugins/character-system/relation-api.test.ts`

**Interfaces:**
- Produces: `character.getRelations(charId, targetId) → Record<string, number>`（返回深拷贝；无关系返回 `{}`）。
- Produces: 默认关系类型 `情欲度` / `夫妻` / `恋人` / `情人` / `炮友`，供 stake 定义引用。

- [ ] **Step 1: 在 `relation-load.test.ts` 写默认定义测试**

在文件顶部加：

```ts
import { readFileSync } from 'node:fs'
```

追加测试：

```ts
it('默认关系定义包含情欲度与一般关系类型', () => {
  const raw = readFileSync('src/plugins/character-system/data/default/relations.toml', 'utf8')
  const defs = loadRelationDefinitions({
    '/src/plugins/character-system/data/default/relations.toml': raw,
  }, 'x')
  expect(defs.types['情欲度']).toMatchObject({ min: 0, max: 100 })
  expect(defs.types['夫妻']).toMatchObject({ kind: 'relation', pair: 'spouse' })
  expect(defs.types['恋人']).toMatchObject({ kind: 'relation', pair: 'lover' })
  expect(defs.types['情人']).toMatchObject({ kind: 'relation', pair: 'paramour' })
  expect(defs.types['炮友']).toMatchObject({ kind: 'relation', pair: 'fwb' })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/plugins/character-system/relation-load.test.ts`
Expected: FAIL，`情欲度`/`夫妻` 等为 undefined。

- [ ] **Step 3: 更新 `relations.toml`**

把 `[types]` 改为：

```toml
[types]
"好感度" = { min = 0, max = 100, default = 30, name = "好感度" }
"情欲度" = { min = 0, max = 100, default = 0, name = "情欲度" }
"夫妻" = { kind = "relation", pair = "spouse", name = "夫妻" }
"恋人" = { kind = "relation", pair = "lover", name = "恋人" }
"情人" = { kind = "relation", pair = "paramour", name = "情人" }
"炮友" = { kind = "relation", pair = "fwb", name = "炮友" }
```

在 `[pairs.lover]` 后增加：

```toml
[pairs.paramour]
panel = "情人"
address = { male = "情人", female = "情人" }

[pairs.fwb]
panel = "炮友"
address = { male = "炮友", female = "炮友" }
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/plugins/character-system/relation-load.test.ts`
Expected: PASS。

- [ ] **Step 5: 在 `index.ts` 新增 `getRelations`**

在 `getRelation` 方法后加入：

```ts
getRelations: (charId: string, targetId: string): Record<string, number> => {
  const char = entitySystem.get<CharacterEntity>('character', charId)
  return { ...(char?.relations?.[targetId] ?? {}) }
},
```

- [ ] **Step 6: 写 `relation-api.test.ts`**

```ts
import { describe, expect, it, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { onEnable } from './index'

describe('character-system getRelations', () => {
  let api: any

  beforeEach(() => {
    entitySystem.clear()
    entitySystem.register('character', 'a', {
      id: 'a',
      name: '甲',
      relations: { b: { '好感度': 70, '夫妻': 1 } },
    })
    entitySystem.register('character', 'b', { id: 'b', name: '乙' })
    api = null
    onEnable({
      api: {
        register: (ns: string, methods: any) => { if (ns === 'character') api = methods },
        call: async () => {},
      },
      events: { on: () => {}, off: () => {}, emit: async () => {} },
      commands: { register: () => {}, unregister: () => {} },
      parent: null,
      gameState: { currentLocation: null, player: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 } },
    } as any)
  })

  it('返回目标的关系副本；缺省返回空对象', () => {
    expect(api.getRelations('a', 'b')).toEqual({ '好感度': 70, '夫妻': 1 })
    expect(api.getRelations('a', 'missing')).toEqual({})
    expect(api.getRelations('missing', 'b')).toEqual({})
  })

  it('修改返回值不污染实体', () => {
    const snapshot = api.getRelations('a', 'b')
    snapshot['好感度'] = 0
    expect(api.getRelations('a', 'b')['好感度']).toBe(70)
  })
})
```

- [ ] **Step 7: 运行测试**

Run: `npx vitest run src/plugins/character-system/relation-load.test.ts src/plugins/character-system/relation-api.test.ts`
Expected: 全部 PASS。

---

### Task 2: `proposition-system` 命题与知情

**Files:**
- Create: `src/plugins/proposition-system/plugin.toml`
- Create: `src/plugins/proposition-system/types.ts`
- Create: `src/plugins/proposition-system/store.ts`
- Create: `src/plugins/proposition-system/index.ts`
- Test: `src/plugins/proposition-system/proposition-system.test.ts`

**Interfaces:**
- Produces: API `proposition.upsert(input)`, `get(id)`, `setKnower(id, charId, state)`, `getKnower(id, charId)`, `remove(id)`, `list()`。
- Produces: gameState provider `proposition-system`，serialize 返回 `{ propositions: Proposition[] }`。
- Produces: `AwarenessLevel = 'unknown' | 'suspect' | 'believe' | 'certain'`，供 stake/ntr 类型引用。

- [ ] **Step 1: 写 `types.ts`**

```ts
export type AwarenessLevel = 'unknown' | 'suspect' | 'believe' | 'certain'
export type KnowledgeBasis = 'witness' | 'evidence' | 'told' | 'inference'
export type Acknowledgment = 'accept' | 'deny' | 'unresolved'

export interface KnowerState {
  level: AwarenessLevel
  basis?: KnowledgeBasis
  acknowledgment?: Acknowledgment
}

export interface Proposition {
  id: string
  content: string
  knowers: Record<string, KnowerState>
}

export interface PropositionInput {
  id: string
  content: string
  knowers?: Record<string, KnowerState>
}
```

- [ ] **Step 2: 写 `store.ts`**

```ts
import type { KnowerState, Proposition, PropositionInput } from './types'

const LEVELS = new Set(['unknown', 'suspect', 'believe', 'certain'])
const BASES = new Set(['witness', 'evidence', 'told', 'inference'])
const ACKS = new Set(['accept', 'deny', 'unresolved'])

let propositions = new Map<string, Proposition>()

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function validateKnower(charId: string, state: KnowerState): void {
  if (!state || typeof state !== 'object') {
    throw new Error(`proposition: '${charId}' 的知情状态必须是对象`)
  }
  if (!LEVELS.has(state.level)) {
    throw new Error(`proposition: '${charId}' 的知情程度 '${String(state.level)}' 非法`)
  }
  if (state.basis !== undefined && !BASES.has(state.basis)) {
    throw new Error(`proposition: '${charId}' 的依据 '${String(state.basis)}' 非法`)
  }
  if (state.acknowledgment !== undefined && !ACKS.has(state.acknowledgment)) {
    throw new Error(`proposition: '${charId}' 的承认状态 '${String(state.acknowledgment)}' 非法`)
  }
}

function normalizeInput(input: PropositionInput): Proposition {
  if (!input || typeof input.id !== 'string' || input.id.trim() === '') {
    throw new Error('proposition: 缺少非空 id')
  }
  if (typeof input.content !== 'string') {
    throw new Error(`proposition: '${input.id}' 缺少 content`)
  }
  const knowers: Record<string, KnowerState> = {}
  for (const [charId, state] of Object.entries(input.knowers ?? {})) {
    validateKnower(charId, state)
    knowers[charId] = { ...state }
  }
  return { id: input.id, content: input.content, knowers }
}

export function upsertProposition(input: PropositionInput): Proposition {
  const proposition = normalizeInput(input)
  propositions.set(proposition.id, proposition)
  return clone(proposition)
}

export function getProposition(id: string): Proposition | null {
  const found = propositions.get(id)
  return found ? clone(found) : null
}

export function setKnower(id: string, charId: string, state: KnowerState): boolean {
  const found = propositions.get(id)
  if (!found) return false
  validateKnower(charId, state)
  found.knowers[charId] = { ...state }
  return true
}

export function getKnower(id: string, charId: string): KnowerState | null {
  const state = propositions.get(id)?.knowers[charId]
  return state ? { ...state } : null
}

export function removeProposition(id: string): boolean {
  return propositions.delete(id)
}

export function listPropositions(): Proposition[] {
  return [...propositions.values()].map(clone)
}

export function serializePropositions(): Proposition[] {
  return listPropositions()
}

export function restorePropositions(data: unknown): void {
  if (!Array.isArray(data)) {
    throw new Error('proposition: restore 数据必须是数组')
  }
  const next = new Map<string, Proposition>()
  for (const item of data) {
    const proposition = normalizeInput(item as PropositionInput)
    next.set(proposition.id, proposition)
  }
  propositions = next
}

export function clearPropositions(): void {
  propositions = new Map()
}
```

- [ ] **Step 3: 写 `index.ts`**

```ts
import type { PluginContext } from '../../core/types'
import { registerGameStateProvider } from '../../core/save-system'
import { getKnower, getProposition, listPropositions, removeProposition, restorePropositions, serializePropositions, setKnower, upsertProposition } from './store'
import type { KnowerState, PropositionInput } from './types'

export function onEnable(ctx: PluginContext): void {
  ctx.api.register('proposition', {
    upsert: (input: PropositionInput) => upsertProposition(input),
    get: (id: string) => getProposition(id),
    setKnower: (id: string, charId: string, state: KnowerState) => setKnower(id, charId, state),
    getKnower: (id: string, charId: string) => getKnower(id, charId),
    remove: (id: string) => removeProposition(id),
    list: () => listPropositions(),
  })

  registerGameStateProvider({
    id: 'proposition-system',
    serialize: () => ({ propositions: serializePropositions() }),
    restore: (data) => restorePropositions((data as any)?.propositions),
  })
}
```

- [ ] **Step 4: 写 `plugin.toml`**

```toml
[meta]
id = "proposition-system"
name = "命题与知情"
version = "1.0.0"
description = "通用命题记录与知情者状态；不存 NTR 线或关系标签"
```

- [ ] **Step 5: 写测试**

```ts
import { beforeEach, describe, expect, it } from 'vitest'
import { clearPropositions, getKnower, getProposition, restorePropositions, serializePropositions, setKnower, upsertProposition } from './store'

describe('proposition-system', () => {
  beforeEach(() => clearPropositions())

  it('upsert/get 返回深拷贝', () => {
    const created = upsertProposition({
      id: 'p1',
      content: '甲与乙有持续关系',
      knowers: { 甲: { level: 'certain' } },
    })
    created.knowers['甲'].level = 'unknown'
    expect(getProposition('p1')?.knowers['甲'].level).toBe('certain')
    expect(getKnower('p1', '甲')?.level).toBe('certain')
  })

  it('setKnower 支持增改，缺命题返回 false', () => {
    upsertProposition({ id: 'p1', content: 'x' })
    expect(setKnower('p1', '乙', { level: 'suspect', basis: 'evidence' })).toBe(true)
    expect(getKnower('p1', '乙')).toEqual({ level: 'suspect', basis: 'evidence' })
    expect(setKnower('missing', '甲', { level: 'certain' })).toBe(false)
  })

  it('非法认知程度/依据抛错', () => {
    expect(() => upsertProposition({ id: 'p', content: 'x', knowers: { a: { level: 'maybe' as any } } })).toThrow('知情程度')
    expect(() => upsertProposition({ id: 'p', content: 'x', knowers: { a: { level: 'certain', basis: 'guess' as any } } })).toThrow('依据')
  })

  it('serialize/restore 往返', () => {
    upsertProposition({ id: 'p1', content: 'x', knowers: { a: { level: 'believe' } } })
    const snapshot = serializePropositions()
    clearPropositions()
    restorePropositions(snapshot)
    expect(getKnower('p1', 'a')?.level).toBe('believe')
  })
})
```

- [ ] **Step 6: 运行测试**

Run: `npx vitest run src/plugins/proposition-system/proposition-system.test.ts`
Expected: PASS。

---

### Task 3: `stake-system` 关系画像

**Files:**
- Create: `src/plugins/stake-system/plugin.toml`
- Create: `src/plugins/stake-system/types.ts`
- Create: `src/plugins/stake-system/load.ts`
- Create: `src/plugins/stake-system/derive.ts`
- Create: `src/plugins/stake-system/index.ts`
- Create: `src/plugins/stake-system/data/default/stake.toml`
- Test: `src/plugins/stake-system/stake-system.test.ts`

**Interfaces:**
- Produces: API `stake.get(charId, targetId) → StakeProfile`。
- Produces: `StakeProfile` 字段 `romantic / sexual / partner / exclusiveExpectation / investment / confidence / evidence / relationTypes`。
- Consumes: `character.getRelations`。

**Scope note:** 本任务只读取关系与好感/情欲；性取向、个体值的读取留到 Phase 2 的 trait 绑定，不在本任务硬编码。

- [ ] **Step 1: 写 `types.ts`**

```ts
export interface StakeTypeRule {
  partner?: boolean
  exclusive?: boolean
  romantic?: boolean
  sexual?: boolean
}

export interface StakeThresholds {
  affection: number
  desire: number
}

export interface StakeDefinitions {
  values: { affection: string; desire: string }
  thresholds: StakeThresholds
  relationTypes: Record<string, StakeTypeRule>
}

export interface StakeProfile {
  romantic: number
  sexual: number
  partner: number
  exclusiveExpectation: number
  investment: number
  confidence: number
  evidence: string[]
  relationTypes: string[]
}
```

- [ ] **Step 2: 写 `data/default/stake.toml`**

```toml
# stake-system 默认定义：数值名与关系类型语义（mod 可在 definitions/stake.toml 覆盖）
[values]
affection = "好感度"
desire = "情欲度"

[thresholds]
affection = 40
desire = 40

[relation_types."夫妻"]
partner = true
exclusive = true
romantic = true

[relation_types."恋人"]
partner = true
exclusive = true
romantic = true

[relation_types."情人"]
romantic = true
sexual = true

[relation_types."炮友"]
sexual = true
```

- [ ] **Step 3: 写 `load.ts`**

```ts
import { createLoadMerged } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import type { StakeDefinitions, StakeThresholds, StakeTypeRule } from './types'

function validThreshold(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
}

export function loadStakeDefinitions(rawTomlMap: RawTomlMap, modName: string): StakeDefinitions {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const values = loadMerged<StakeDefinitions['values']>('stake.toml', 'values')
  const thresholds = loadMerged<StakeThresholds>('stake.toml', 'thresholds')
  const relationTypes = loadMerged<Record<string, StakeTypeRule>>('stake.toml', 'relation_types') ?? {}

  if (!values || typeof values.affection !== 'string' || typeof values.desire !== 'string') {
    throw new Error('stake.toml: [values] 必须定义字符串 affection 与 desire')
  }
  if (!thresholds || !validThreshold(thresholds.affection) || !validThreshold(thresholds.desire)) {
    throw new Error('stake.toml: [thresholds] 的 affection/desire 必须是 0-100 的数字')
  }
  for (const [typeName, rule] of Object.entries(relationTypes)) {
    for (const key of ['partner', 'exclusive', 'romantic', 'sexual'] as const) {
      if (rule[key] !== undefined && typeof rule[key] !== 'boolean') {
        throw new Error(`stake.toml: relation_types."${typeName}" 的 ${key} 必须是布尔值`)
      }
    }
  }
  return { values, thresholds, relationTypes }
}

export function getStakeDefinitions(): StakeDefinitions {
  const defs = getDefinition<StakeDefinitions>('stake')
  if (!defs) throw new Error('stake 定义尚未加载（缺少 stake.toml）')
  return defs
}
```

- [ ] **Step 4: 写 `derive.ts`**

```ts
import type { StakeDefinitions, StakeProfile } from './types'

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function deriveStake(relations: Record<string, number>, defs: StakeDefinitions): StakeProfile {
  const readGauge = (key: string): number => {
    const value = relations[key]
    return typeof value === 'number' && Number.isFinite(value) ? clamp(value, 0, 100) : 0
  }

  const affection = readGauge(defs.values.affection)
  const desire = readGauge(defs.values.desire)
  const matched: string[] = []
  let partnerType = false
  let exclusiveType = false
  let romanticType = false
  let sexualType = false

  for (const [typeName, rule] of Object.entries(defs.relationTypes)) {
    if (!Object.prototype.hasOwnProperty.call(relations, typeName)) continue
    matched.push(typeName)
    if (rule.partner === true) partnerType = true
    if (rule.exclusive === true) exclusiveType = true
    if (rule.romantic === true) romanticType = true
    if (rule.sexual === true) sexualType = true
  }

  const P = defs.thresholds.affection
  const D = defs.thresholds.desire
  const bothThresholds = affection >= P && desire >= D
  const baseRomantic = bothThresholds ? Math.round((affection + desire) / 2) : 0
  const baseSexual = desire >= D ? desire : 0

  const romantic = clamp(
    romanticType || partnerType ? Math.max(P, baseRomantic) : baseRomantic,
    0,
    100,
  )
  const sexual = clamp(sexualType ? Math.max(D, baseSexual) : baseSexual, 0, 100)
  const partner = partnerType ? 100 : 0
  const exclusiveExpectation = exclusiveType ? 100 : 0
  const investment = Math.round((affection + desire) / 2)
  const confidence = matched.length > 0 ? 100 : bothThresholds ? 80 : (affection >= P || desire >= D ? 60 : 0)
  const evidence = [
    ...matched.map(typeName => `relation:${typeName}`),
    ...(affection >= P ? [`affection:${affection}`] : []),
    ...(desire >= D ? [`desire:${desire}`] : []),
  ]

  return {
    romantic,
    sexual,
    partner,
    exclusiveExpectation,
    investment,
    confidence,
    evidence,
    relationTypes: matched,
  }
}
```

- [ ] **Step 5: 写 `index.ts`**

```ts
import type { PluginContext } from '../../core/types'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { deriveStake } from './derive'
import { getStakeDefinitions, loadStakeDefinitions } from './load'
import type { StakeProfile } from './types'

interface CharacterApi {
  getRelations: (charId: string, targetId: string) => Record<string, number>
}

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'stake',
    owner: 'stake-system',
    load: (raw, _mod, modName) => loadStakeDefinitions(raw, modName),
  })
}

export function onEnable(ctx: PluginContext): void {
  const character = ctx.api.bindSync<CharacterApi>('character')
  ctx.api.register('stake', {
    get: (charId: string, targetId: string): StakeProfile =>
      deriveStake(character.getRelations(charId, targetId), getStakeDefinitions()),
  })
}
```

- [ ] **Step 6: 写 `plugin.toml`**

```toml
[meta]
id = "stake-system"
name = "关系 stake 推断"
version = "1.0.0"
description = "从一般关系与好感/情欲推导关系 stake；不存储、不写角色卡"
dependencies = [
  { plugin = "character-system", version = "^1.0.0" },
]

[data_dependencies]
provides = ["stake:ready"]
depends_on = ["characters:initialized"]
```

- [ ] **Step 7: 写测试**

```ts
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { putDefinition } from '../../core/definition-registry'
import { deriveStake } from './derive'
import { loadStakeDefinitions } from './load'
import { onEnable } from './index'
import type { StakeDefinitions } from './types'

function loadDefaults(): StakeDefinitions {
  const raw = readFileSync('src/plugins/stake-system/data/default/stake.toml', 'utf8')
  return loadStakeDefinitions({
    '/src/plugins/stake-system/data/default/stake.toml': raw,
  }, 'x')
}

describe('stake-system', () => {
  let defs: StakeDefinitions

  beforeEach(() => {
    defs = loadDefaults()
    putDefinition('stake', defs)
  })

  it('夫妻：低好感/低情欲仍有 partner 与排他期待', () => {
    const p = deriveStake({ '好感度': 50, '情欲度': 10, '夫妻': 1 }, defs)
    expect(p.partner).toBe(100)
    expect(p.exclusiveExpectation).toBe(100)
    expect(p.romantic).toBe(40)
    expect(p.sexual).toBe(0)
    expect(p.confidence).toBe(100)
  })

  it('炮友：sexual stake，no partner/exclusive', () => {
    const p = deriveStake({ '好感度': 60, '情欲度': 70, '炮友': 1 }, defs)
    expect(p.partner).toBe(0)
    expect(p.exclusiveExpectation).toBe(0)
    expect(p.sexual).toBe(70)
  })

  it('高好感低情欲且无关系类型：不产生浪漫/性 stake', () => {
    const p = deriveStake({ '好感度': 80, '情欲度': 10 }, defs)
    expect(p.romantic).toBe(0)
    expect(p.sexual).toBe(0)
    expect(p.partner).toBe(0)
    expect(p.confidence).toBe(60)
  })

  it('好感与情欲都到位、无关系类型：产生浪漫/性 stake', () => {
    const p = deriveStake({ '好感度': 70, '情欲度': 60 }, defs)
    expect(p.romantic).toBe(65)
    expect(p.sexual).toBe(60)
    expect(p.confidence).toBe(80)
  })

  it('API 读取 character.getRelations', () => {
    let api: any
    onEnable({
      api: {
        bindSync: () => ({ getRelations: () => ({ '好感度': 50, '情欲度': 10, '夫妻': 1 }) }),
        register: (ns: string, methods: any) => { if (ns === 'stake') api = methods },
      },
    } as any)
    expect(api.get('a', 'b').partner).toBe(100)
  })
})
```

- [ ] **Step 8: 运行测试**

Run: `npx vitest run src/plugins/stake-system/stake-system.test.ts`
Expected: PASS。

---

### Task 4: 用只读视图替换 `ntr-system`

**Files:**
- Delete: 旧 `src/plugins/ntr-system/` 全部文件（见 File Structure）
- Create: `src/plugins/ntr-system/plugin.toml`
- Create: `src/plugins/ntr-system/types.ts`
- Create: `src/plugins/ntr-system/derive.ts`
- Create: `src/plugins/ntr-system/index.ts`
- Test: `src/plugins/ntr-system/ntr-system.test.ts`

**Interfaces:**
- Produces: API `ntr.getView(stakeholderId, bondedId, otherId, propositionId?) → NtrView`。
- Consumes: `stake.get`、`proposition.getKnower`。
- `NtrView`：`ntrFamily / bss / breach / mutualPartner / objective / subjective / awareness / stakeholderStake / involvement`。
- 不存储任何东西。

- [ ] **Step 1: 删除旧插件并写新 `types.ts`**

先删除旧目录（文件列表见 File Structure）：

```bash
rm -rf src/plugins/ntr-system
```

Expected: `src/plugins/ntr-system` 不存在；旧测试不再运行。

```ts
import type { AwarenessLevel } from '../proposition-system/types'
import type { StakeProfile } from '../stake-system/types'

export interface InvolvementProfile {
  romantic: number
  sexual: number
  partner: number
}

export interface NtrViewInput {
  stakeholderStake: StakeProfile
  bondedStake: StakeProfile
  bondedToOther: StakeProfile
  otherToBonded: StakeProfile
  awareness: AwarenessLevel
}

export interface NtrView {
  ntrFamily: boolean
  bss: boolean
  breach: boolean
  mutualPartner: boolean
  objective: boolean
  subjective: boolean
  awareness: AwarenessLevel
  stakeholderStake: StakeProfile
  involvement: InvolvementProfile
}
```

- [ ] **Step 2: 写 `derive.ts`**

```ts
import type { NtrView, NtrViewInput } from './types'

export function deriveNtrView(input: NtrViewInput): NtrView {
  const { stakeholderStake: a, bondedStake: b, bondedToOther, otherToBonded, awareness } = input

  const involvement = {
    romantic: Math.max(bondedToOther.romantic, otherToBonded.romantic),
    sexual: Math.max(bondedToOther.sexual, otherToBonded.sexual),
    partner: Math.max(bondedToOther.partner, otherToBonded.partner),
  }
  const hasInvolvement = involvement.romantic > 0 || involvement.sexual > 0 || involvement.partner > 0
  const hasStake = a.romantic > 0 || a.sexual > 0 || a.partner > 0
  const recognizedBond = a.relationTypes.length > 0 || b.relationTypes.length > 0
  const ntrFamily = hasStake && hasInvolvement
  const mutualPartner = a.partner > 0 && b.partner > 0
  const exclusive = a.exclusiveExpectation > 0 && b.exclusiveExpectation > 0
  const breach = ntrFamily && mutualPartner && exclusive
  const bss = ntrFamily && !recognizedBond

  return {
    ntrFamily,
    bss,
    breach,
    mutualPartner,
    objective: ntrFamily,
    subjective: awareness !== 'unknown',
    awareness,
    stakeholderStake: a,
    involvement,
  }
}
```

- [ ] **Step 3: 写 `index.ts`**

```ts
import type { PluginContext } from '../../core/types'
import { deriveNtrView } from './derive'
import type { AwarenessLevel } from '../proposition-system/types'
import type { StakeProfile } from '../stake-system/types'
import type { NtrView } from './types'

interface StakeApi {
  get: (charId: string, targetId: string) => StakeProfile
}

interface PropositionApi {
  getKnower: (id: string, charId: string) => { level: AwarenessLevel } | null
}

export function onEnable(ctx: PluginContext): void {
  const stake = ctx.api.bindSync<StakeApi>('stake')
  const proposition = ctx.api.bindSync<PropositionApi>('proposition')

  ctx.api.register('ntr', {
    getView: (stakeholderId: string, bondedId: string, otherId: string, propositionId?: string): NtrView => {
      if (!stakeholderId || !bondedId || !otherId) throw new Error('ntr.getView: stakeholder/bonded/other 不能为空')
      if (new Set([stakeholderId, bondedId, otherId]).size !== 3) {
        throw new Error('ntr.getView: stakeholder/bonded/other 必须是三个不同角色')
      }

      const awareness = (propositionId
        ? proposition.getKnower(propositionId, stakeholderId)?.level
        : undefined) ?? 'unknown'

      return deriveNtrView({
        stakeholderStake: stake.get(stakeholderId, bondedId),
        bondedStake: stake.get(bondedId, stakeholderId),
        bondedToOther: stake.get(bondedId, otherId),
        otherToBonded: stake.get(otherId, bondedId),
        awareness,
      })
    },
  })
}
```

- [ ] **Step 4: 写 `plugin.toml`**

```toml
[meta]
id = "ntr-system"
name = "NTR 关系视角"
version = "2.0.0"
description = "只读 NTR 家族视角：由一般关系、stake、命题派生；不存 NTR 线"
dependencies = [
  { plugin = "proposition-system", version = "^1.0.0" },
  { plugin = "stake-system", version = "^1.0.0" },
]

[data_dependencies]
provides = ["ntr:ready"]
depends_on = []
```

- [ ] **Step 5: 写测试**

```ts
import { beforeEach, describe, expect, it } from 'vitest'
import { apiSystem } from '../../core/api'
import { deriveNtrView } from './derive'
import { onEnable } from './index'
import type { StakeProfile } from '../stake-system/types'

function profile(patch: Partial<StakeProfile> = {}): StakeProfile {
  return {
    romantic: 0,
    sexual: 0,
    partner: 0,
    exclusiveExpectation: 0,
    investment: 0,
    confidence: 80,
    evidence: [],
    relationTypes: [],
    ...patch,
  }
}

describe('ntr-system 只读视图', () => {
  beforeEach(() => {
    apiSystem.clear()
  })

  it('夫妻 + 第三方 + 不知情：NTR 家族、违约、非主观', () => {
    const view = deriveNtrView({
      stakeholderStake: profile({ partner: 100, exclusiveExpectation: 100, romantic: 40, relationTypes: ['夫妻'] }),
      bondedStake: profile({ partner: 100, exclusiveExpectation: 100, romantic: 40, relationTypes: ['夫妻'] }),
      bondedToOther: profile({ romantic: 40, sexual: 40, relationTypes: ['情人'] }),
      otherToBonded: profile({ romantic: 40, sexual: 40, relationTypes: ['情人'] }),
      awareness: 'unknown',
    })
    expect(view.ntrFamily).toBe(true)
    expect(view.bss).toBe(false)
    expect(view.breach).toBe(true)
    expect(view.subjective).toBe(false)
  })

  it('单向好感/情欲 + 第三方 + 无共同关系：BSS，不是违约', () => {
    const view = deriveNtrView({
      stakeholderStake: profile({ romantic: 65, sexual: 60 }),
      bondedStake: profile(),
      bondedToOther: profile({ romantic: 40, sexual: 40, relationTypes: ['情人'] }),
      otherToBonded: profile({ romantic: 40, sexual: 40, relationTypes: ['情人'] }),
      awareness: 'certain',
    })
    expect(view.ntrFamily).toBe(true)
    expect(view.bss).toBe(true)
    expect(view.breach).toBe(false)
    expect(view.subjective).toBe(true)
  })

  it('API 读取 stake 与命题；非法角色组合抛错', async () => {
    const profiles: Record<string, StakeProfile> = {
      'a>b': profile({ romantic: 65, sexual: 60 }),
      'b>a': profile(),
      'b>c': profile({ romantic: 40, sexual: 40, relationTypes: ['情人'] }),
      'c>b': profile({ romantic: 40, sexual: 40, relationTypes: ['情人'] }),
    }
    apiSystem.register('stake', { get: (a: string, b: string) => profiles[`${a}>${b}`] ?? profile() })
    apiSystem.register('proposition', { getKnower: () => ({ level: 'certain' }) })
    let ntrApi: any
    onEnable({
      api: {
        register: (ns: string, methods: any) => {
          if (ns === 'ntr') {
            ntrApi = methods
            apiSystem.register(ns, methods)
          }
        },
        bindSync: (ns: string) => apiSystem.bindSync(ns),
      },
    } as any)

    const view = await apiSystem.call('ntr', 'getView', 'a', 'b', 'c', 'p1')
    expect(view.bss).toBe(true)
    expect(view.subjective).toBe(true)
    expect(() => ntrApi.getView('a', 'b', 'a')).toThrow('三个不同角色')
  })
})
```

- [ ] **Step 6: 运行测试**

Run: `npx vitest run src/plugins/ntr-system/ntr-system.test.ts`
Expected: PASS。

---

### Task 5: 文档与总验证

**Files:**
- Rewrite: `docs/ntr-system.md`
- Modify: `docs/plugin-author-guide.md`（character API 段增加 `getRelations`；新增 proposition/stake 段；替换旧 ntr 段）
- Modify: `docs/README.md`（NTR 条目描述）

- [ ] **Step 1: 替换 `docs/plugin-author-guide.md` 的 NTR 段**

删除旧 `#### ntr — NTR 关系线（ntr-system）` 到 `#### body-shape` 之前的内容，改为：

```markdown
#### proposition — 命题与知情（proposition-system）

```typescript
ctx.api.call('proposition', 'upsert', { id, content, knowers? }) // → Proposition（深拷贝）
ctx.api.call('proposition', 'get', id)                           // → Proposition | null
ctx.api.call('proposition', 'setKnower', id, charId, state)      // → boolean
ctx.api.call('proposition', 'getKnower', id, charId)             // → KnowerState | null
ctx.api.call('proposition', 'remove', id)                        // → boolean
ctx.api.call('proposition', 'list')                              // → Proposition[]
```

- state：`{ level: 'unknown'|'suspect'|'believe'|'certain', basis?: 'witness'|'evidence'|'told'|'inference', acknowledgment?: 'accept'|'deny'|'unresolved' }`
- 命题不存进关系表；公开程度由知情者集合派生。

#### stake — 关系 stake（stake-system）

```typescript
ctx.api.call('stake', 'get', charId, targetId) // → StakeProfile
```

- `StakeProfile`：`romantic / sexual / partner / exclusiveExpectation / investment / confidence / evidence / relationTypes`。
- 由 `character.getRelations` 的好感/情欲与 `stake.toml` 关系类型语义推导；不存储、不写角色卡。
- 本阶段不接性取向/个体值；phase 2 通过 trait 绑定接入。

#### ntr — NTR 只读视图（ntr-system 2.0）

```typescript
ctx.api.call('ntr', 'getView', stakeholderId, bondedId, otherId, propositionId?) // → NtrView
```

- 返回：`ntrFamily / bss / breach / mutualPartner / objective / subjective / awareness / stakeholderStake / involvement`。
- 不存 NTR 线、角色位、进度、知情或标签；视图由 `stake` + `proposition` 派生。
- `propositionId` 缺省时知情按 `unknown` 处理。
- 完整说明见 `docs/ntr-system.md`。
```

同时把 character API 段补一行：

```typescript
ctx.api.call('character', 'getRelations', charId, targetId) // → Record<string, number>（关系深拷贝）
```

- [ ] **Step 2: 重写 `docs/ntr-system.md`**

文件内容：

```markdown
# NTR 关系系统（ntr-system 2.0）

NTR 不是一个关系类型或角色卡字段，而是「某类 stake 被第三方卷入威胁/压倒」的只读视角。

## 边界

- 角色卡只写个体值、天赋、经验、一般关系；不写 NTR 线、stake、进度、知情、协议或角色位。
- stake 由 `stake-system` 从一般关系与好感/情欲自动推断；不存储。
- NTR 视图由 `ntr-system` 查询时计算：读取 `stake.get` 与 `proposition.getKnower`。
- 没有 agreement 不判违约；BSS 是无共同约定的失落视角，不是背叛/绿帽。
- 本阶段只提供只读视图，不提供事件/响应/玩法持久化。

## API

```typescript
const view = await ctx.api.call('ntr', 'getView', stakeholderId, bondedId, otherId, propositionId?)
```

返回 `NtrView`：

- `ntrFamily`：stakeholder 对 bonded 有 stake，且 bonded 与 other 有卷入；
- `bss`：NTR 家族内、但没有被识别的一般关系类型（单向/未确认）；
- `breach`：双方为互相 partner 且排他，发生第三方卷入；
- `mutualPartner` / `objective` / `subjective` / `awareness`；
- `stakeholderStake`：stakeholder→bonded 的 stake 画像；
- `involvement`：bonded↔other 的最大 romantic/sexual/partner 分量。

## 数据来源

- `character.getRelations` — 一般关系与好感/情欲；
- `stake.get` — 关系类型语义与画像；
- `proposition.getKnower` — 知情程度；
- 未来的事件、响应、共同玩法由后续阶段接入，不回流成角色卡字段。
```

- [ ] **Step 3: 更新 `docs/README.md`**

把 NTR 行改为：

```markdown
| NTR 只读视图（ntr-system 2.0，stake/第三方卷入） | [ntr-system.md](ntr-system.md) |
```

- [ ] **Step 4: 运行定向测试**

Run:

```bash
npx vitest run src/plugins/character-system/relation-load.test.ts src/plugins/character-system/relation-api.test.ts src/plugins/proposition-system/proposition-system.test.ts src/plugins/stake-system/stake-system.test.ts src/plugins/ntr-system/ntr-system.test.ts
```

Expected: 全部 PASS。

- [ ] **Step 5: 运行总检查**

Run:

```bash
npm test
npm run check:api
npm run check:boundaries
```

Expected: 全部 PASS；若全量测试因旧 NTR 文档/引用失败，先清理旧引用再重跑。

- [ ] **Step 6: 检查旧模型残留**

Run:

```bash
rg -n "ntr_lines|victim_state|female_state|taker_state|cuckold_dynamics|victim =|unfaithful =" src/plugins/ntr-system docs/ntr-system.md docs/plugin-author-guide.md
```

Expected: 无匹配（文档中禁止说明除外；若出现，改为“不存”说明）。
