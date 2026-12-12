# 兴奋-勃起-射精管线 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> 本计划按任务顺序执行；每个任务自带测试闭环，可独立验收。
> 注：本会话规则不允许创建 git commit，因此任务以「跑测试验收」收尾，不写 commit 步骤。

**Goal:** 把「兴奋 → 勃起 → 插入资格 → 射精 → 不应期」做成一条适用于每个男角色、跨日常/H 模式、数据驱动的统一管线（新插件 `h-arousal`）。

**Architecture:** 兴奋度是 base 属性（0–100，指数衰减）；刺激经 `addStimulus` 与 TOML 换算表进入；勃起百分比 E = S × 不应期疲软因子，硬度 = body-shape 最大硬度 × E/100；射精欲由同一刺激的另一条权重通道累积，射精逻辑从 `h-ejaculation` 迁入并对全员生效；持久度/恢复力作为 body-shape 阴茎特征。

**Tech Stack:** Vue 3 + TypeScript、Vite、Vitest、@iarna/toml、PWsh（Windows）。

## Global Constraints

- 三层单向依赖：`h-arousal` 是插件，只能 import `src/core/` 与 `plugin.toml` 声明过的插件（`h-core`、`body-shape-system`）。
- 插件代码禁止硬编码中文属性名字符串；用 `ATTR` 常量（`src/core/entity-utils.ts`）或 `ctx.api.call`/绑定。
- 禁止静默失败：一律 `errorReporter.report({ source, severity, file, message, suggestion })`。
- 每个 API 变更同步更新 `docs/plugin-author-guide.md`；每个系统一份权威手册（`docs/h-arousal.md`）并登记 `docs/README.md`。
- 不保留 erArk 兼容层；旧字段/旧实现直接删或迁移。
- Windows：写文件一律用 write/edit 工具，禁止 `Set-Content` 或重定向写中文文件。
- 测试命令：`npx vitest run <file>`；全量：`npm test`；边界：`npm run check:boundaries`；API 契约：`npm run check:api`。
- 数据加载：插件默认层 `src/plugins/*/data/default/**/*.toml` 自动并入；插件用 `registerDefinitionLoader` 读取自己的 TOML。

---

## File Structure

**body-shape-system（修改）**
- `src/plugins/body-shape-system/penis.ts` — 存储键改名；新增持久度/恢复力 authored 字段与 metrics。
- `src/plugins/body-shape-system/types.ts` — `PenisGenerationDef` 增加 traits。
- `src/plugins/body-shape-system/generate.ts` — 采样两个新量。
- `src/plugins/body-shape-system/validate.ts` — 校验 traits 生成参数。
- `src/plugins/body-shape-system/query.ts` — 无需新方法（metrics 已覆盖），确认暴露。
- `src/plugins/body-shape-system/resolve-path.ts`、`plugin.toml`、`data/default/body-shape.toml`、测试。

**h-arousal（新建）**
- `src/plugins/h-arousal/plugin.toml`
- `src/plugins/h-arousal/index.ts` — onLoad/onEnable 编排。
- `src/plugins/h-arousal/types.ts` — StimulusEntry / ArousalParams 等。
- `src/plugins/h-arousal/load.ts` — stimulus.toml / parameters.toml 加载与校验。
- `src/plugins/h-arousal/stimulus.ts` — 换算与 `addStimulus`。
- `src/plugins/h-arousal/erection.ts` — S/E/硬度/插入档/不应期。
- `src/plugins/h-arousal/decay.ts` — 时间衰减。
- `src/plugins/h-arousal/ejaculation.ts` — 射精判定/执行/精液管理（自 h-ejaculation 迁入）。
- `src/plugins/h-arousal/premises.ts` — 前提注册。
- `src/plugins/h-arousal/data/default/attributes.toml`
- `src/plugins/h-arousal/data/default/stimulus.toml`
- `src/plugins/h-arousal/data/default/parameters.toml`
- `src/plugins/h-arousal/h-arousal.test.ts`、`stimulus.test.ts`、`erection.test.ts`、`decay.test.ts`、`ejaculation.test.ts`。

**h-core / core / sleep / mark / bondage（修改或迁移）**
- `src/plugins/h-core/settle/state-settle.ts`（状态写入 hook）
- `src/plugins/h-core/settle/orgasm.ts`（去玩家门控）
- `src/plugins/h-core/index.ts`（去玩家门控、契约常量迁移）
- `src/plugins/h-core/effects/orgasm-effects.ts`（去玩家门控）
- `src/plugins/h-core/effects/settle-effects.ts`、`effects/insert-effects.ts`、`effects/body-item-effects.ts`（欲情来源迁移）
- `src/plugins/h-core/data/default/attributes.toml`（移出射精属性）
- `src/core/realtime-settle.ts`（删除玩家专属射精欲衰减与抑制规则）
- `src/plugins/sleep-system/update-sleep.ts`（全员重置）
- `src/plugins/h-mark/index.ts`（修 abilities 键、迁移欲情）
- `src/plugins/h-bondage/index.ts`（迁移欲情）

---

## Phase A：body-shape 基础

### Task 1: 把 body-shape 的 `性兴奋度` 改名为 `相对硬度`

**Files:**
- Modify: `src/plugins/body-shape-system/penis.ts`
- Modify: `src/plugins/body-shape-system/resolve-path.ts`
- Modify: `src/plugins/body-shape-system/plugin.toml`
- Modify: `src/plugins/body-shape-system/body-shape-system.test.ts`
- Modify: `docs/body-shape-system.md`、`CONTEXT.md`（只改字段名引用）

**Interfaces:**
- Produces: storage key `char.body_shape.相对硬度`；`PenisMetrics.相对硬度`（删除重复的 `性兴奋度` 字段）；条件路径 `body_shape.{id}.相对硬度`。

- [ ] **Step 1: 先改测试断言，确认会失败**

在 `body-shape-system.test.ts` 中把 `m.性兴奋度` 的断言改为 `m.相对硬度`（如 `:340`、`:375` 附近的读取），并新增一条：

```ts
it('相对硬度是唯一字段：旧 性兴奋度 不再存在于 metrics', async () => {
  makeChar('jr', { base: { 性别: 1, 年龄: 18 }, body_shape: { 阴茎: { 定型基准长度: 15, 定型基准围度: 11, 长度膨胀系数: 1.6, 围度膨胀系数: 1.3, 最大硬度: 900 } } })
  const m = await bodyShapeQuery.getPenisMetrics('jr')
  expect(m?.相对硬度).toBe(0)
  expect((m as any)?.性兴奋度).toBeUndefined()
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/body-shape-system/body-shape-system.test.ts`
Expected: FAIL（`性兴奋度` 仍存在 / `相对硬度` 断言不符）

- [ ] **Step 3: 实现改名**

`penis.ts`：
```ts
const S_KEY = '相对硬度'
```
删除 `PenisMetrics` 中的 `性兴奋度: number`，`compute()` 返回对象里删除 `性兴奋度: s,`（保留 `相对硬度: s,`）。
`resolve-path.ts:31`：`if (field === '性兴奋度')` → `if (field === '相对硬度')`。
`plugin.toml:78`：`"body_shape.{id}.性兴奋度"` → `"body_shape.{id}.相对硬度"`。

- [ ] **Step 4: 全库清理旧名**

Run: `rg "性兴奋度" src docs mods CONTEXT.md`
Expected: 只剩历史文档/ADR 中的叙述；运行时字段与条件路径全部为 `相对硬度`。ADR-0019 等历史文档不改写，只在正文引用处更新当前字段名。

- [ ] **Step 5: 跑测试通过**

Run: `npx vitest run src/plugins/body-shape-system/body-shape-system.test.ts src/plugins/jj-premise.test.ts`
Expected: PASS

---

### Task 2: 阴茎新增 `持久度` / `恢复力`（存储 + 指标 + 条件路径）

**Files:**
- Modify: `src/plugins/body-shape-system/penis.ts`
- Modify: `src/plugins/body-shape-system/plugin.toml`
- Modify: `src/plugins/body-shape-system/data/default/body-shape.toml`
- Modify: `src/plugins/body-shape-system/body-shape-system.test.ts`

**Interfaces:**
- Produces: `body_shape.阴茎.持久度`、`body_shape.阴茎.恢复力`（0–100，authored + fallback 50）；`PenisMetrics.持久度`、`.恢复力`；条件路径同名。
- Consumes: Task 1 的 `相对硬度`。

- [ ] **Step 1: 写失败测试**

```ts
it('持久度/恢复力：authored 生效、缺省 fallback 50、越界回退', async () => {
  makeChar('pt1', { base: { 性别: 1 }, body_shape: { 阴茎: { 持久度: 70, 恢复力: 30 } } })
  const m = await bodyShapeQuery.getPenisMetrics('pt1')
  expect(m?.持久度).toBe(70)
  expect(m?.恢复力).toBe(30)

  makeChar('pt2', { base: { 性别: 1 }, body_shape: { 阴茎: {} } })
  const f = await bodyShapeQuery.getPenisMetrics('pt2')
  expect(f?.持久度).toBe(50)
  expect(f?.恢复力).toBe(50)

  makeChar('pt3', { base: { 性别: 1 }, body_shape: { 阴茎: { 持久度: 150, 恢复力: -1 } } })
  const bad = await bodyShapeQuery.getPenisMetrics('pt3')
  expect(bad?.持久度).toBe(50)
  expect(bad?.恢复力).toBe(50)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/body-shape-system/body-shape-system.test.ts`
Expected: FAIL（`持久度` undefined）

- [ ] **Step 3: 实现**

`penis.ts`：
```ts
const AUTH_KEYS = ['定型基准长度', '定型基准围度', '长度膨胀系数', '围度膨胀系数', '最大硬度', '持久度', '恢复力'] as const
```
`isValid`：
```ts
if (key === '持久度' || key === '恢复力') return v >= 0 && v <= 100
```
`PenisAuthored`、`PenisMetrics` 各加 `持久度: number; 恢复力: number`；`compute()` 返回 `持久度: a.持久度, 恢复力: a.恢复力,`。
`data/default/body-shape.toml` 的 `[body_shape.penis.fallback]` 加：
```toml
"持久度" = 50
"恢复力" = 50
```
`plugin.toml` 条件字段：
```toml
"body_shape.{id}.阴茎.持久度" = { type = "number", description = "阴茎持久度(0-100)：修正有效射精欲上限" }
"body_shape.{id}.阴茎.恢复力" = { type = "number", description = "阴茎恢复力(0-100)：决定不应期长短" }
```

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/plugins/body-shape-system/body-shape-system.test.ts`
Expected: PASS

---

### Task 3: 两个新量的生成与校验

**Files:**
- Modify: `src/plugins/body-shape-system/types.ts`
- Modify: `src/plugins/body-shape-system/generate.ts`
- Modify: `src/plugins/body-shape-system/validate.ts`
- Modify: `src/plugins/body-shape-system/data/default/body-shape.toml`
- Modify: `src/plugins/body-shape-system/generate.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `持久度/恢复力`。
- Produces: `PenisGenerationDef.traits`；`GeneratedPenis.持久度/.恢复力`。

- [ ] **Step 1: 写失败测试**

在 `generate.test.ts`：
```ts
it('持久度/恢复力生成：落在 [0,100]，均值约 50', () => {
  const gen = PENIS_GEN_FIXTURE // 复用该文件现有 generation 夹具
  const xs: number[] = []
  const ys: number[] = []
  for (let i = 0; i < 2000; i++) {
    const g = samplePenis(gen, MODEL_FIXTURE, undefined, {}, () => 0.5)
    xs.push(g.持久度); ys.push(g.恢复力)
  }
  for (const v of [...xs, ...ys]) expect(v >= 0 && v <= 100).toBe(true)
  const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length
  expect(avg(xs)).toBeGreaterThan(45)
  expect(avg(xs)).toBeLessThan(55)
})
```
（若该文件没有固定 rng 夹具，用 `Math.random`，断言只保留区间与均值范围。）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/body-shape-system/generate.test.ts`
Expected: FAIL（`持久度` undefined）

- [ ] **Step 3: 实现**

`types.ts`：
```ts
export interface TraitGenerationDef { mean: number; sd: number; min: number; max: number }
// PenisGenerationDef 内：
traits?: { 持久度: TraitGenerationDef; 恢复力: TraitGenerationDef }
```
`generate.ts` 的 `samplePenis`：
```ts
const trait = (k: '持久度' | '恢复力') => {
  const t = gen.traits?.[k]
  return t ? truncatedNormal(t.mean, t.sd, t.min, t.max, rng) : 50
}
```
返回对象加 `持久度: trait('持久度'), 恢复力: trait('恢复力'),`。
`validate.ts` 的 `validateGeneration`：
```ts
if (g.traits) {
  for (const k of ['持久度', '恢复力']) {
    const t = g.traits[k]
    if (!t || !isNum(t.mean) || !isNum(t.sd) || !isNum(t.min) || !isNum(t.max)) throw new Error(`${path}: [body_shape.penis.generation.traits.${k}] 需 mean/sd/min/max`)
    if (!(t.sd > 0)) throw new Error(`${path}: [body_shape.penis.generation.traits.${k}] sd 必须 > 0`)
    if (!(t.min < t.max && t.min >= 0 && t.max <= 100)) throw new Error(`${path}: [body_shape.penis.generation.traits.${k}] 需 0 ≤ min < max ≤ 100`)
  }
}
```
`body-shape.toml` 的 `[body_shape.penis.generation]` 后追加：
```toml
# 持久度/恢复力：0-100 的有界性功能特征；不随年龄成长
[body_shape.penis.generation.traits]
持久度 = { mean = 50, sd = 15, min = 0, max = 100 }
恢复力 = { mean = 50, sd = 15, min = 0, max = 100 }
```
同时 `applyGeneratedPenis`（query.ts）写入这两个字段——它已按 `g` 的字段拼 patch，检查并补上。

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/plugins/body-shape-system/generate.test.ts src/plugins/body-shape-system/body-shape-system.test.ts`
Expected: PASS

---

## Phase B：h-arousal 骨架

### Task 4: 新建 h-arousal 插件，迁入射精属性与契约校验

**Files:**
- Create: `src/plugins/h-arousal/plugin.toml`
- Create: `src/plugins/h-arousal/index.ts`
- Create: `src/plugins/h-arousal/data/default/attributes.toml`
- Modify: `src/plugins/h-core/data/default/attributes.toml`
- Modify: `src/plugins/h-core/index.ts`
- Modify: `src/core/character-contract.test.ts`

**Interfaces:**
- Produces: plugin id `h-arousal`；`onLoad`/`onEnable` 导出；`registerCharacterValidator({ id: 'h-arousal', ... })` 校验射精属性；属性 `兴奋度`、`射精欲`、`射精欲上限`、`精液量`、`精液量上限`、`额外精液量`。

- [ ] **Step 1: 写失败测试**

在 `character-contract.test.ts` 的「DEFAULT_NPC_BASE 全部键 ⊆ attributes.toml 定义」测试里，把读取的属性文件列表加上：
```ts
'src/plugins/h-arousal/data/default/attributes.toml',
```
并新增：
```ts
it('射精属性由 h-arousal 拥有，h-core 不再定义', () => {
  const hcore = readAttrs('src/plugins/h-core/data/default/attributes.toml')
  for (const k of ['射精欲', '射精欲上限', '精液量', '精液量上限', '额外精液量']) expect(hcore.has(k)).toBe(false)
  const ha = readAttrs('src/plugins/h-arousal/data/default/attributes.toml')
  for (const k of ['兴奋度', '射精欲', '射精欲上限', '精液量', '精液量上限', '额外精液量']) expect(ha.has(k)).toBe(true)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/core/character-contract.test.ts`
Expected: FAIL（h-arousal 文件不存在）

- [ ] **Step 3: 实现**

`src/plugins/h-arousal/plugin.toml`：
```toml
[meta]
id = "h-arousal"
name = "兴奋-勃起-射精管线"
version = "0.1.0"
description = "兴奋度/勃起/插入资格/射精欲/射精/不应期（跨模式，适用于每个角色）"

dependencies = [
  { plugin = "h-core", version = "^1.0.0" },
  { plugin = "body-shape-system", version = "^1.0.0" },
]

[data_dependencies]
provides = ["ejaculation:ready"]
depends_on = ["h:ready", "body-shape:ready"]
```
`data/default/attributes.toml`（从 h-core 原样迁移 + 新增兴奋度）：
```toml
# h-arousal 拥有的属性（原 h-core 定义迁入）
"兴奋度" = { type = "number", default = 0, category = "base", display = true, display_group = "h" }
"射精欲" = { type = "number", default = 0, category = "base", display = true, display_group = "h" }
"射精欲上限" = { type = "number", default = 1000, category = "base", display = true, display_group = "h" }
"精液量" = { type = "number", default = 100, category = "base", display = true, display_group = "h" }
"精液量上限" = { type = "number", default = 100, category = "base", display = true, display_group = "h" }
"额外精液量" = { type = "number", default = 0, category = "base", display = true, display_group = "h" }
```
`index.ts`：
```ts
import type { PluginContext } from '../../core/types'
import { registerCharacterValidator } from '../../core/character-contract'
import { errorReporter } from '../../core/error-reporter'
import { ATTR } from '../../core/entity-utils'

const REQUIRED_BASE = [ATTR.EJA_GAUGE, ATTR.EJA_GAUGE_MAX, ATTR.SEMEN, ATTR.SEMEN_MAX]

export function onLoad(_ctx: PluginContext): void {
  registerCharacterValidator({
    id: 'h-arousal',
    validate: (charId, char, mod) => {
      for (const key of REQUIRED_BASE) {
        if ((char as any)?.base?.[key] === undefined) {
          errorReporter.report({
            source: 'character-contract:h-arousal',
            severity: 'warning',
            file: `mods/${mod.id}/definitions/attributes.toml`,
            message: `角色 '${charId}' 缺射精必需属性 '${key}'`,
            suggestion: `在 h-arousal 默认层或 mod definitions/attributes.toml 定义 '${key}'`,
          })
        }
      }
    },
  })
}

export function onEnable(_ctx: PluginContext): void {}
```
h-core：删除 `attributes.toml` 的五行射精属性；`CONTRACT_REQUIRED_BASE` 去掉 `ATTR.EJA_GAUGE, ATTR.EJA_GAUGE_MAX, ATTR.SEMEN, ATTR.SEMEN_MAX`。

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/core/character-contract.test.ts src/plugins/phase-h-integration.test.ts`
Expected: PASS（若 phase-h 测试直接依赖 h-core 属性默认值，改为依赖合并后的全局属性）

---

### Task 5: 参数与刺激表的数据加载

**Files:**
- Create: `src/plugins/h-arousal/types.ts`
- Create: `src/plugins/h-arousal/load.ts`
- Create: `src/plugins/h-arousal/data/default/parameters.toml`
- Create: `src/plugins/h-arousal/data/default/stimulus.toml`
- Modify: `src/plugins/h-arousal/index.ts`
- Test: `src/plugins/h-arousal/load.test.ts`

**Interfaces:**
- Produces:
  - `ArousalParams { arousal_max, decay_half_life_minutes, hungry_for_h_threshold, post_ejaculation_factor, refractory_base_minutes, refractory_range_minutes, refractory_flaccid_start, ejaculation_decay_per_minute }`
  - `StimulusEntry { kind: 'event'|'continuous'|'modifier'; intensity_unit?: string; arousal?: { curve: 'linear'|'saturate'; scale?: number; half?: number; cap: number }; ejaculation?: { weight: number; cap?: number }; stays_in_lust?: boolean }`
  - `getArousalParams(): ArousalParams`、`getStimulusTable(): Record<string, StimulusEntry>`

- [ ] **Step 1: 写失败测试**

`load.test.ts`：
```ts
import { describe, it, expect } from 'vitest'
import { loadArousalParams, loadStimulusTable, validateStimulusTable } from './load'

describe('h-arousal 数据加载', () => {
  it('参数默认值', () => {
    const p = loadArousalParams({
      '/src/plugins/h-arousal/data/default/parameters.toml': [
        'arousal_max = 100', 'decay_half_life_minutes = 120', 'hungry_for_h_threshold = 50',
        'post_ejaculation_factor = 0.5', 'refractory_base_minutes = 10', 'refractory_range_minutes = 50',
        'refractory_flaccid_start = 0.1', 'ejaculation_decay_per_minute = 10',
      ].join('\n'),
    } as any)
    expect(p.arousal_max).toBe(100)
    expect(p.decay_half_life_minutes).toBe(120)
  })

  it('刺激表：saturate 换算与非法项报错', () => {
    const raw = {
      '/src/plugins/h-arousal/data/default/stimulus.toml': `
[stimulus.general_lust]
kind = "event"
arousal = { curve = "saturate", half = 60, cap = 4 }
ejaculation = { weight = 0.15 }
stays_in_lust = true
`,
    } as any
    const table = loadStimulusTable(raw)
    expect(table.general_lust.arousal?.cap).toBe(4)
    expect(() => validateStimulusTable({ bad: { kind: 'event', arousal: { curve: 'nope', cap: 1 } } } as any)).toThrow(/curve/)
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/h-arousal/load.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

`types.ts` 定义上述接口（TOML 键保持 snake_case）。
`load.ts`：
```ts
import { deepMerge } from '../../core/template'
import { parseFile } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'
import type { ArousalParams, StimulusEntry } from './types'

export function loadArousalParams(raw: RawTomlMap): ArousalParams {
  let out: any = {}
  for (const path of Object.keys(raw).filter(p => p.endsWith('/parameters.toml'))) out = deepMerge(out, parseFile(path, raw[path]))
  return { arousal_max: 100, decay_half_life_minutes: 120, hungry_for_h_threshold: 50, post_ejaculation_factor: 0.5, refractory_base_minutes: 10, refractory_range_minutes: 50, refractory_flaccid_start: 0.1, ejaculation_decay_per_minute: 10, ...out }
}

export function loadStimulusTable(raw: RawTomlMap): Record<string, StimulusEntry> {
  let out: any = { stimulus: {} }
  for (const path of Object.keys(raw).filter(p => p.endsWith('/stimulus.toml'))) out = deepMerge(out, parseFile(path, raw[path]))
  validateStimulusTable(out.stimulus ?? {})
  return out.stimulus ?? {}
}

export function validateStimulusTable(table: Record<string, any>): void {
  for (const [name, e] of Object.entries(table)) {
    if (!['event', 'continuous', 'modifier'].includes(e?.kind)) throw new Error(`stimulus.${name}.kind 非法：${String(e?.kind)}`)
    if (e.arousal) {
      if (!['linear', 'saturate'].includes(e.arousal.curve)) throw new Error(`stimulus.${name}.arousal.curve 非法：${String(e.arousal.curve)}`)
      if (typeof e.arousal.cap !== 'number' || e.arousal.cap < 0) throw new Error(`stimulus.${name}.arousal.cap 需 ≥ 0`)
      if (e.arousal.curve === 'saturate' && !(e.arousal.half > 0)) throw new Error(`stimulus.${name}.arousal.half 需 > 0`)
    }
    if (e.ejaculation && typeof e.ejaculation.weight !== 'number') throw new Error(`stimulus.${name}.ejaculation.weight 需是数字`)
  }
}
```
`index.ts` 的 `onLoad`：
```ts
registerDefinitionLoader({ type: 'arousal_parameters', owner: 'h-arousal', load: loadArousalParams })
registerDefinitionLoader({ type: 'stimulus', owner: 'h-arousal', load: loadStimulusTable })
```
（读取处 `getDefinition('stimulus')`。）

`data/default/parameters.toml`：
```toml
# h-arousal 数值参数（v1 默认；mod 可覆盖）
arousal_max = 100
decay_half_life_minutes = 120
hungry_for_h_threshold = 50
post_ejaculation_factor = 0.5
refractory_base_minutes = 10
refractory_range_minutes = 50
refractory_flaccid_start = 0.1
ejaculation_decay_per_minute = 10
```

`data/default/stimulus.toml`（完整的 v1 来源表；数值为占位，待标定）：
```toml
# stays_in_lust 是迁移元数据：true = 该来源目前仍由欲情写入路径产生强度；
# addStimulus 自身从不写欲情。来源迁出欲情后改为 false。
[stimulus.general_lust]
kind = "event"
intensity_unit = "lust_delta"
arousal = { curve = "saturate", half = 60, cap = 4 }
ejaculation = { weight = 0.15, cap = 100 }
stays_in_lust = true

[stimulus.body_feel]
kind = "event"
intensity_unit = "part_feel_delta"
arousal = { curve = "saturate", half = 150, cap = 4 }
ejaculation = { weight = 0.1, cap = 500 }
stays_in_lust = false

[stimulus.served_p]
kind = "event"
intensity_unit = "eja_delta"
arousal = { curve = "saturate", half = 150, cap = 3 }
ejaculation = { weight = 1.0, cap = 500 }
stays_in_lust = false

[stimulus.self_p]
kind = "event"
intensity_unit = "eja_delta"
arousal = { curve = "saturate", half = 250, cap = 3 }
ejaculation = { weight = 1.0, cap = 500 }
stays_in_lust = false

[stimulus.bondage_tick]
kind = "continuous"
intensity_unit = "lust_delta"
arousal = { curve = "saturate", half = 60, cap = 1 }
ejaculation = { weight = 0.1 }
stays_in_lust = false

[stimulus.sm_pain]
kind = "event"
intensity_unit = "pain_delta"
arousal = { curve = "saturate", half = 300, cap = 3 }
ejaculation = { weight = 0.2 }
stays_in_lust = false

[stimulus.aphrodisiac]
kind = "event"
intensity_unit = "lust_delta"
arousal = { curve = "saturate", half = 3000, cap = 20 }
ejaculation = { weight = 0.05, cap = 500 }
stays_in_lust = false

[stimulus.orgasm_afterglow]
kind = "event"
intensity_unit = "lust_delta"
arousal = { curve = "saturate", half = 300, cap = 5 }
ejaculation = { weight = 0.1 }
stays_in_lust = true

[stimulus.mark_baseline]
kind = "modifier"
stays_in_lust = false
```

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/plugins/h-arousal/load.test.ts`
Expected: PASS

---

### Task 6: `addStimulus` 换算与累积

**Files:**
- Create: `src/plugins/h-arousal/stimulus.ts`
- Modify: `src/plugins/h-arousal/index.ts`
- Test: `src/plugins/h-arousal/stimulus.test.ts`

**Interfaces:**
- Consumes: Task 5 的 `StimulusEntry`、`ArousalParams`。
- Produces: `addStimulus(charId, { source, intensity, tags? }): void`；`computeArousalPoints(entry, intensity): number`；`computeEjaculationPoints(entry, intensity): number`；API `addStimulus`。

- [ ] **Step 1: 写失败测试**

```ts
it('saturate：cap×(1−e^(−x/half))，大刺激封顶', () => {
  expect(computeArousalPoints({ kind: 'event', arousal: { curve: 'saturate', half: 100, cap: 10 } }, 100)).toBeCloseTo(6.32, 1)
  expect(computeArousalPoints({ kind: 'event', arousal: { curve: 'saturate', half: 100, cap: 10 } }, 100000)).toBeCloseTo(10, 5)
})
it('射精通道独立：intensity×weight 受 cap', () => {
  expect(computeEjaculationPoints({ kind: 'event', ejaculation: { weight: 0.5, cap: 80 } }, 100)).toBe(50)
  expect(computeEjaculationPoints({ kind: 'event', ejaculation: { weight: 0.5, cap: 80 } }, 1000)).toBe(80)
})
it('addStimulus 写兴奋度并受上限钳制', () => {
  const c = registerChar('st1', { 兴奋度: 95 })
  addStimulus('st1', { source: 'general_lust', intensity: 100 })
  expect(c.base['兴奋度']).toBe(100)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/h-arousal/stimulus.test.ts`
Expected: FAIL（函数不存在）

- [ ] **Step 3: 实现**

```ts
import { entitySystem } from '../../core/entity-system'
import { getEntityAttr, setEntityAttr } from '../../core/entity-utils'
import { getDefinition } from '../../core/definition-registry'
import { errorReporter } from '../../core/error-reporter'
import type { StimulusEntry } from './types'

export function computeArousalPoints(e: StimulusEntry, intensity: number): number {
  const a = e.arousal
  if (!a) return 0
  const x = Math.max(0, intensity)
  if (a.curve === 'linear') return Math.min(a.cap, (a.scale ?? 1) * x)
  return a.cap * (1 - Math.exp(-x / (a.half ?? 100)))
}

export function computeEjaculationPoints(e: StimulusEntry, intensity: number): number {
  const j = e.ejaculation
  if (!j) return 0
  const v = Math.max(0, intensity) * j.weight
  return j.cap !== undefined ? Math.min(j.cap, v) : v
}

export function addStimulus(charId: string, input: { source: string; intensity: number; tags?: Record<string, string> }): void {
  const char = entitySystem.get('character', charId) as any
  if (!char) return
  const table = (getDefinition('stimulus') ?? {}) as Record<string, StimulusEntry>
  const entry = table[input.source]
  if (!entry) {
    errorReporter.report({ source: 'h-arousal', severity: 'warning', message: `未知刺激来源 '${input.source}'`, suggestion: '在 stimulus.toml 注册该来源' })
    return
  }
  if (entry.kind === 'modifier') return
  // 部位覆盖：阴茎(part 3)对射精的权重取 1.0，其他部位沿用表值
  const part = input.tags?.part
  const ejEntry = part === '3' && entry.ejaculation
    ? { ...entry, ejaculation: { ...entry.ejaculation, weight: 1.0 } }
    : entry
  const cur = Number(getEntityAttr(char, '兴奋度') ?? 0)
  const max = (getDefinition('arousal_parameters') as any)?.arousal_max ?? 100
  setEntityAttr(char, '兴奋度', Math.min(max, Math.max(0, cur + computeArousalPoints(entry, input.intensity))))
  const eja = computeEjaculationPoints(ejEntry, input.intensity)
  if (eja > 0) {
    const curEja = Number(getEntityAttr(char, '射精欲') ?? 0)
    setEntityAttr(char, '射精欲', Math.max(0, curEja + eja))
  }
}
```
`index.ts` 的 `onEnable`：`ctx.api.register('arousal', { addStimulus, ... })`（后续任务补方法）。

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/plugins/h-arousal/stimulus.test.ts`
Expected: PASS

---

### Task 7: 时间衰减（兴奋度指数、射精欲线性），删除 core 的玩家专属射精欲衰减

**Files:**
- Create: `src/plugins/h-arousal/decay.ts`
- Modify: `src/plugins/h-arousal/index.ts`
- Modify: `src/core/realtime-settle.ts`
- Modify: `src/plugins/h-core/index.ts`
- Modify: `src/plugins/h-ejaculation/index.ts`
- Modify: `src/core/realtime-settle.test.ts`、`src/plugins/h-ejaculation/index.test.ts`
- Test: `src/plugins/h-arousal/decay.test.ts`

**Interfaces:**
- Produces: `decayAll(minutes: number): void`；监听 `game:time_advanced`。
- Removes: `registerEjaDecaySuppressor` / `clearEjaDecaySuppressors` / `settleEjaDecay`（core），以及 h-core/h-ejaculation 的注册。

- [ ] **Step 1: 写失败测试**

`decay.test.ts`：
```ts
it('兴奋度指数衰减：半衰期 120 分钟', () => {
  const c = registerChar('d1', { 兴奋度: 80 })
  decayAll(120)
  expect(c.base['兴奋度']).toBeCloseTo(40, 5)
})
it('射精欲线性衰减到 0 为止，全员生效', () => {
  const a = registerChar('d2', { 射精欲: 100 })
  const b = registerChar('d3', { 射精欲: 25 })
  decayAll(10)
  expect(a.base['射精欲']).toBe(0)
  expect(b.base['射精欲']).toBe(0)
})
it('时停冻结的实体不衰减', () => {
  registerBodySettleFreezeRule(e => e.id === 'frozen')
  const c = registerChar('frozen', { 兴奋度: 80, 射精欲: 100 })
  decayAll(60)
  expect(c.base['兴奋度']).toBe(80)
  expect(c.base['射精欲']).toBe(100)
})
```
（`registerChar` 是测试内 helper：注册角色 + 设 base。）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/h-arousal/decay.test.ts`
Expected: FAIL（`decayAll` 不存在）

- [ ] **Step 3: 实现**

```ts
import { entitySystem } from '../../core/entity-system'
import { readRawAttr, setEntityAttr } from '../../core/entity-utils'
import { isBodySettleFrozen } from '../../core/realtime-settle'
import { getDefinition } from '../../core/definition-registry'

export function decayAll(minutes: number): void {
  if (!(minutes > 0)) return
  const p: any = getDefinition('arousal_parameters') ?? {}
  const halfLife = p.decay_half_life_minutes ?? 120
  const ejaRate = p.ejaculation_decay_per_minute ?? 10
  const factor = Math.pow(0.5, minutes / halfLife)
  for (const ch of entitySystem.getAll('character')) {
    const c = ch as any
    if (isBodySettleFrozen(c)) continue
    const a = Number(readRawAttr(c, '兴奋度') ?? 0)
    if (a > 0) setEntityAttr(c, '兴奋度', a * factor)
    const e = Number(readRawAttr(c, '射精欲') ?? 0)
    if (e > 0) setEntityAttr(c, '射精欲', Math.max(0, e - minutes * ejaRate))
  }
}
```
`index.ts` 的 `onEnable`：
```ts
ctx.events.on('game:time_advanced', (payload: any) => decayAll(payload?.minutes ?? 0))
```
core `realtime-settle.ts`：删除 `registerEjaDecaySuppressor`、`clearEjaDecaySuppressors`、`isEjaDecaySuppressed`、`settleEjaDecay` 及其调用；删除相关测试；h-core 与 h-ejaculation 删除注册调用与 import。

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/plugins/h-arousal/decay.test.ts src/core/realtime-settle.test.ts src/plugins/h-ejaculation/index.test.ts`
Expected: PASS（h-ejaculation 旧衰减测试删除或迁移到 h-arousal）

---

### Task 8: 勃起/硬度/插入档/不应期 API 与 body-shape 集成

**Files:**
- Create: `src/plugins/h-arousal/erection.ts`
- Modify: `src/plugins/h-arousal/index.ts`
- Test: `src/plugins/h-arousal/erection.test.ts`

**Interfaces:**
- Consumes: `h-arousal` 兴奋度；`body-shape` API `getPenisMetrics(charId)`；`action_info.refractory_start/refractory_until`。
- Produces: `getErection(charId): { excitement, erectionPercent, hardnessGf, insertionTier }`；`getInsertionTier(charId): 'normal'|'assisted'|'none'`；`startRefractory(charId): void`；`isRefractory(charId): boolean`；`flaccidFactor(charId): number`。

- [ ] **Step 1: 写失败测试**

```ts
it('S=83、最大硬度900、无不应期 → 硬度 747 gf、normal 档', () => {
  const c = registerChar('e1', { 兴奋度: 83 })
  setupPenis(c, { 最大硬度: 900, 持久度: 50, 恢复力: 50 })
  const r = getErection('e1')
  expect(r.hardnessGf).toBeCloseTo(747, 5)
  expect(r.insertionTier).toBe('normal')
})
it('三档边界：550→assisted、551→normal、399→none、400→assisted', () => {
  expect(tierOfHardness(550)).toBe('assisted')
  expect(tierOfHardness(551)).toBe('normal')
  expect(tierOfHardness(399)).toBe('none')
  expect(tierOfHardness(400)).toBe('assisted')
})
it('不应期：疲软因子从 0.1 线性回升，恢复力越高时长越短', () => {
  const now = setNow(1000)
  const c = registerChar('e2', { 兴奋度: 50 })
  setupPenis(c, { 最大硬度: 900, 持久度: 50, 恢复力: 100 })
  startRefractory('e2')
  expect(c.action_info.refractory_until - c.action_info.refractory_start).toBe(10)
  expect(flaccidFactor('e2')).toBeCloseTo(0.1, 5)
  setNow(1005)
  expect(flaccidFactor('e2')).toBeCloseTo(0.55, 5)
  setNow(1010)
  expect(flaccidFactor('e2')).toBe(1)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/h-arousal/erection.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

```ts
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { getEntityAttr } from '../../core/entity-utils'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { getDefinition } from '../../core/definition-registry'

export type InsertionTier = 'normal' | 'assisted' | 'none'

export function tierOfHardness(gf: number): InsertionTier {
  if (gf > 550) return 'normal'
  if (gf >= 400) return 'assisted'
  return 'none'
}

function now(): number { return gameTimeToTotalMinutes(gameContext.getContext().time) }

export function flaccidFactor(charId: string): number {
  const c = entitySystem.get('character', charId) as any
  const start = c?.action_info?.refractory_start
  const until = c?.action_info?.refractory_until
  if (typeof start !== 'number' || typeof until !== 'number') return 1
  const t = now()
  if (t >= until) return 1
  if (t <= start) return 0.1
  const p = (t - start) / Math.max(1, until - start)
  const p0 = (getDefinition('arousal_parameters') as any)?.refractory_flaccid_start ?? 0.1
  return p0 + (1 - p0) * p
}

export function getErection(charId: string): { excitement: number; erectionPercent: number; hardnessGf: number; insertionTier: InsertionTier } {
  const c = entitySystem.get('character', charId) as any
  const s = Math.max(0, Math.min(100, Number(getEntityAttr(c, '兴奋度') ?? 0)))
  const e = s * flaccidFactor(charId)
  const m: any = apiSystem.callSync('body-shape', 'getPenisMetrics', charId)
  const maxHardness = Number(m?.最大硬度 ?? 0)
  const hardnessGf = maxHardness * e / 100
  return { excitement: s, erectionPercent: e, hardnessGf, insertionTier: tierOfHardness(hardnessGf) }
}

export function getInsertionTier(charId: string): InsertionTier { return getErection(charId).insertionTier }

export function isRefractory(charId: string): boolean {
  const c = entitySystem.get('character', charId) as any
  const until = c?.action_info?.refractory_until
  return typeof until === 'number' && now() < until
}

export function startRefractory(charId: string): void {
  const c = entitySystem.get('character', charId) as any
  if (!c) return
  const m: any = apiSystem.callSync('body-shape', 'getPenisMetrics', charId)
  const recovery = Math.max(0, Math.min(100, Number(m?.恢复力 ?? 50)))
  const p: any = getDefinition('arousal_parameters') ?? {}
  const duration = (p.refractory_base_minutes ?? 10) + (1 - recovery / 100) * (p.refractory_range_minutes ?? 50)
  if (!c.action_info) c.action_info = {}
  c.action_info.refractory_start = now()
  c.action_info.refractory_until = now() + duration
}
```
`index.ts` 的 API 注册补齐 `getErection/getInsertionTier/isRefractory/startRefractory`。

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/plugins/h-arousal/erection.test.ts`
Expected: PASS

---

### Task 9: 前提（H 动机 + 插入三档）与 actingCharacterId

**Files:**
- Create: `src/plugins/h-arousal/premises.ts`
- Modify: `src/plugins/h-arousal/index.ts`
- Modify: `src/core/game-context.ts`（`GameContext` 增加可选 `actingCharacterId?: string`）
- Modify: `src/plugins/h-npc-ai/filter.ts`、`active-h.ts`、`sleep-h.ts`（评估上下文带上 actingCharacterId）
- Test: `src/plugins/h-arousal/premises.test.ts`

**Interfaces:**
- Produces: 前提 `HUNGRY_FOR_H`、`PENIS_INSERTABLE_NORMAL`、`PENIS_INSERTABLE_ASSISTED`、`PENIS_NOT_INSERTABLE`。
- 解析规则：`actingCharacterId ?? player.id`。

- [ ] **Step 1: 写失败测试**

```ts
it('HUNGRY_FOR_H：兴奋度 ≥ 阈值', () => {
  const c = registerChar('p1', { 兴奋度: 50 })
  expect(evalP('HUNGRY_FOR_H', 'p1')).toBe(true)
  c.base['兴奋度'] = 49
  expect(evalP('HUNGRY_FOR_H', 'p1')).toBe(false)
})
it('插入三档前提：按 actingCharacterId 的硬度', () => {
  const c = registerChar('p2', { 兴奋度: 100 })
  setupPenis(c, { 最大硬度: 900 })
  expect(evalP('PENIS_INSERTABLE_NORMAL', 'p2')).toBe(true)
  c.base['兴奋度'] = 50   // 450 gf
  expect(evalP('PENIS_INSERTABLE_ASSISTED', 'p2')).toBe(true)
  c.base['兴奋度'] = 30   // 270 gf
  expect(evalP('PENIS_NOT_INSERTABLE', 'p2')).toBe(true)
})
```
（`evalP` helper：`conditionEngine.getPremiseValue(name, { ...gameContext.getContext(), actingCharacterId: id })`。）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/h-arousal/premises.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

```ts
import { conditionEngine } from '../../core/condition-engine'
import { gameContext } from '../../core/game-context'
import { entitySystem } from '../../core/entity-system'
import { getEntityAttr } from '../../core/entity-utils'
import { getErection, getInsertionTier } from './erection'
import { getDefinition } from '../../core/definition-registry'

function actorId(ctx: any): string | undefined {
  return ctx?.actingCharacterId ?? gameContext.getContext().player?.id
}

export function registerPremises(): void {
  conditionEngine.registerPremise('HUNGRY_FOR_H', (ctx: any) => {
    const id = actorId(ctx)
    if (!id) return false
    const c = entitySystem.get('character', id) as any
    const threshold = (getDefinition('arousal_parameters') as any)?.hungry_for_h_threshold ?? 50
    return Number(getEntityAttr(c, '兴奋度') ?? 0) >= threshold
  })
  conditionEngine.registerPremise('PENIS_INSERTABLE_NORMAL', (ctx: any) => !!actorId(ctx) && getInsertionTier(actorId(ctx)!) === 'normal')
  conditionEngine.registerPremise('PENIS_INSERTABLE_ASSISTED', (ctx: any) => !!actorId(ctx) && getInsertionTier(actorId(ctx)!) === 'assisted')
  conditionEngine.registerPremise('PENIS_NOT_INSERTABLE', (ctx: any) => !!actorId(ctx) && getInsertionTier(actorId(ctx)!) === 'none')
}
```
`game-context.ts` 的 `GameContext` 接口加 `actingCharacterId?: string`（`getContext()` 原样透传即可）。
h-npc-ai 三处评估上下文加 `actingCharacterId: targetId`。

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/plugins/h-arousal/premises.test.ts src/plugins/h-npc-ai/h-npc-ai.test.ts src/plugins/premise-instruct.test.ts`
Expected: PASS

---

## Phase C：射精迁移

### Task 10: 迁移精液辅助函数并合并 `eja_climax` / `eja_shoot` 后处理

**Files:**
- Create: `src/plugins/h-arousal/ejaculation.ts`
- Modify: `src/plugins/h-arousal/index.ts`
- Modify: `src/plugins/h-ejaculation/index.ts`（最终删除该插件目录）
- Modify: `src/plugins/h-ejaculation/index.test.ts`（测试迁到 `ejaculation.test.ts`）

**Interfaces:**
- Consumes: Task 6–9 的 API；h-core `patchHState`、`h_state` 字段。
- Produces: `shoot(char, opts): ShootResult`；effects `ejaculation_check`（原 `eja_climax`）、`ejaculate`（原 `eja_shoot`）、`force_ejaculate`（原 `stop_endurance_shoot`）；API `getEjaculationGauge`。

- [ ] **Step 1: 写失败测试（迁移既有断言）**

```ts
it('shoot：精液扣减、just_shoot=1、首射标记清除、插入复位、h:shoot 已 await', async () => {
  const c = registerChar('s1', { 精液量: 100, 精液量上限: 100, 额外精液量: 0, 射精欲: 0 })
  c.h_state = createHStateFixture({ target_character_id: 's2' })
  const target = registerChar('s2', {})
  target.h_state = createHStateFixture({})
  let received = false
  eventBus.on('h:shoot', async () => { await Promise.resolve(); received = true })
  await shoot(c, { level: 'normal', positionId: 6 })
  expect(received).toBe(true)
  expect(c.h_state.just_shoot).toBe(1)
  expect(c.h_state.insert_position).toBe(-1)
  expect(c.base['精液量'] + c.base['额外精液量']).toBeLessThan(100)
})
it('避孕套：精液记入 condom_count，槽位 13 被清除', async () => {
  const c = registerChar('s3', { 精液量: 100, 精液量上限: 100 })
  c.body_items = { '13': { itemId: '避孕套', active: true } }
  c.h_state = createHStateFixture({ condom_count: [0, 0] })
  await shoot(c, { level: 'normal', positionId: 6 })
  expect(c.body_items['13']).toBeUndefined()
  expect(c.h_state.condom_count[1]).toBeGreaterThan(0)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/h-arousal/ejaculation.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

把 `calcSemenLevel`、`calcSemenAbsorb`、`trackSemen`、`recalcSemenLevel`、`deductSemen`、`recordUnconsciousSemen`、`calcSemenAmount`、`setPenisSemenDirty` 原样迁入 `ejaculation.ts`（保留其单元测试）。核心：
```ts
interface ShootOptions { level?: 'small' | 'normal' | 'strong'; positionId?: number; force?: boolean }

async function shoot(char: any, opts: ShootOptions): Promise<{ amount: number; noSemen: boolean }> {
  const level = opts.level ?? 'normal'
  const semen = calcSemenAmount(char, level)
  if (semen.noSemen) { narrativeLog.write(`${char.name} 只流出了些许前列腺液，已经射不出精液了`, 'system', 'h-arousal'); patchHState(char.id, { endure_not_shoot_count: 0 }); return semen }
  const positionId = opts.positionId ?? resolveShootPosition(char)
  const targetId = char.h_state?.target_character_id ?? char.id
  const targetChar = entitySystem.get('character', targetId) as any
  const hasCondom = char.body_items?.['13']?.active === true
  if (hasCondom) {
    patchHState(char.id, { condom_count: [(char.h_state?.condom_count?.[0] ?? 0) + 1, (char.h_state?.condom_count?.[1] ?? 0) + semen.amount] })
    removeBodyItem(char, '13')
  } else {
    trackSemen(targetChar ?? char, positionId, semen.amount)
    recordUnconsciousSemen(targetChar ?? char, positionId)
    if (targetChar?.h_state) patchHState(targetChar.id, { shoot_position_body: positionId })
    if (hasPenis(char)) setPenisSemenDirty(char, true)
  }
  await eventBus.emit('h:shoot', { character: char.id, target: targetId, amount: semen.amount, position: positionId, condom: hasCondom })
  if (char.h_state) {
    const hs = char.h_state
    const orgasmLevel = { ...(hs.orgasm_level ?? {}) }
    orgasmLevel[3] = (orgasmLevel[3] ?? 0) + 1
    patchHState(char.id, { orgasm_level: orgasmLevel, just_shoot: 1, endure_not_shoot_count: 0, shoot_semen_amount: (hs.shoot_semen_amount ?? 0) + semen.amount, ...(hs.insert_position !== undefined ? { insert_position: -1 } : {}) })
    if (targetChar?.h_state && targetChar !== char && targetChar.h_state.insert_position !== undefined) patchHState(targetChar.id, { insert_position: -1 })
  }
  deductSemen(char, semen.amount)
  if (char.action_info) { char.action_info.day_first_shoot_semen = false; char.action_info.last_eaj_add_time = gameTimeToTotalMinutes(gameContext.getContext().time) }
  return semen
}
```
`ejaculation_check` = 原 `eja_climax` 的忍耐/上限判定 + `await shoot(...)`；`ejaculate` = 直接 `await shoot(...)`；`force_ejaculate` = `{ force: true }`。
`startRefractory(char.id)` 与 `兴奋度 × post_ejaculation_factor` 在 `shoot` 末尾执行。

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/plugins/h-arousal/ejaculation.test.ts`
Expected: PASS

---

### Task 11: 去掉射精判定与触发的玩家门控（全员自动）

**Files:**
- Modify: `src/plugins/h-core/settle/orgasm.ts`
- Modify: `src/plugins/h-core/index.ts`
- Modify: `src/plugins/h-core/effects/orgasm-effects.ts`
- Test: `src/plugins/phase-h-integration.test.ts`

**Interfaces:**
- Consumes: `h-arousal` 的 `ejaculation_check` effect。
- Produces: 任意 `h_state.is_h` 角色射精欲满 → `shouldEjaculate=true` → 自动执行 `ejaculation_check`。

- [ ] **Step 1: 写失败测试**

```ts
it('NPC 射精欲满也标记 shouldEjaculate 并触发射精', async () => {
  const npc = makeHChar('npc_m', { 射精欲: 1000, 射精欲上限: 1000, 精液量: 100, 精液量上限: 100 })
  npc.h_state.target_character_id = 'girl_x'
  const { orgasmJudge } = await import('./h-core/settle/orgasm')
  const r = await orgasmJudge('npc_m')
  expect(r.shouldEjaculate).toBe(true)
  await eventBus.emit('game:execution_end', { commandId: 'x', timeCost: 10 })
  expect(npc.h_state.just_shoot).toBe(1)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/phase-h-integration.test.ts`
Expected: FAIL（NPC 的 shouldEjaculate 为 false）

- [ ] **Step 3: 实现**

`orgasm.ts:594`：删除 `if (isPlayerChar(charId))` 包裹，改为全员：
```ts
const ejaPoint = await getEja(charId)
const ejaMax = char.base?.[ATTR.EJA_GAUGE_MAX] ?? 1000
if (ejaPoint >= ejaMax) { ... }
```
`h-core/index.ts:207` 与 `orgasm-effects.ts:82`：`if (result.shouldEjaculate && isPlayerChar(id))` → `if (result.shouldEjaculate)`；effect 名改为 `ejaculation_check`。

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/plugins/phase-h-integration.test.ts src/core/settle-fidelity.test.ts`
Expected: PASS

---

### Task 12: 修复已知缺陷（射精部位、await、避孕套槽位、直写字段、stop_endure）

**Files:**
- Modify: `src/plugins/h-arousal/ejaculation.ts`
- Modify: `src/plugins/h-core/index.ts`
- Modify: `src/plugins/h-core/effects/orgasm-effects.ts`
- Test: `src/plugins/h-arousal/ejaculation.test.ts`

**Interfaces:**
- Produces: 射精部位优先取被射者 `insert_position`；`h:shoot` 全部 await；避孕套走 `removeBodyItem`；射精欲清零走 `setEja`；`force_ejaculate` 不依赖射精欲已满。

- [ ] **Step 1: 写失败测试**

```ts
it('射精部位取被射者的 insert_position（不是射精者的 -1）', async () => {
  const shooter = registerChar('m1', { 精液量: 100, 精液量上限: 100 })
  const receiver = registerChar('f1', {})
  shooter.h_state = createHStateFixture({ target_character_id: 'f1', insert_position: -1 })
  receiver.h_state = createHStateFixture({ insert_position: 8 }) // 肛
  await shoot(shooter, { level: 'normal' })
  expect(receiver.body_semen?.[8]?.[1]).toBeGreaterThan(0)
})
it('force_ejaculate：射精欲未满也能强制射精', async () => {
  const c = registerChar('m2', { 射精欲: 10, 射精欲上限: 1000, 精液量: 100, 精液量上限: 100 })
  c.h_state = createHStateFixture({})
  await effectTypeRegistry.getHandler('force_ejaculate')!({}, { _targetIds: ['m2'], sourceId: 'm2' })
  expect(c.h_state.just_shoot).toBe(1)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/h-arousal/ejaculation.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

- `resolveShootPosition(char)`：先读 `target.h_state.insert_position`，映射 `insertPositionToBodyCid`；无目标再回退自身。
- `eja_climax` 的 `char.base[ATTR.EJA_GAUGE] = 0` → `await setEja`（或直接 API 调用）。
- 避孕套槽位：在 h-core `effects/body-item-effects.ts` 抽出
  `export function removeCondom(charId: string): void { const c = entitySystem.get('character', charId) as any; if (c?.body_items) delete c.body_items['13'] }`；
  `take_condom_off` 与 `shoot` 都调用它（单一实现，不新增事件语义）。
- `force_ejaculate`：跳过 `eja < ejaMax` 的 early continue，直接 `shoot(char, { force: true })`。
- 所有 `eventBus.emit('h:shoot', ...)` 前加 `await`，handler 改 `async`。

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/plugins/h-arousal/ejaculation.test.ts src/plugins/counter-system/counter-system.test.ts`
Expected: PASS

---

### Task 13: 睡醒重置对所有角色生效

**Files:**
- Modify: `src/plugins/sleep-system/update-sleep.ts`
- Test: `src/plugins/sleep-system/sleep-system.test.ts`

**Interfaces:**
- Produces: 每个角色睡醒：`射精欲 = 0`、`day_first_shoot_semen = true`（原仅玩家）。

- [ ] **Step 1: 写失败测试**

```ts
it('NPC 睡醒同样清零射精欲并置首射标记', () => {
  const npc = makeChar('npc_wake', { 射精欲: 300 })
  updateSleepAll(/* 现有测试夹具 */)
  expect(npc.base['射精欲']).toBe(0)
  expect(npc.action_info.day_first_shoot_semen).toBe(true)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/sleep-system/sleep-system.test.ts`
Expected: FAIL（NPC 未清零）

- [ ] **Step 3: 实现**

把 `update-sleep.ts` 中 `isPlayer` 分支里的 `setEja(0)` 与 `day_first_shoot_semen = true` 移出玩家分支，对每个角色执行；精液转化仍只对玩家（erArk 语义，后续再全员化）。

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/plugins/sleep-system/sleep-system.test.ts`
Expected: PASS

---

## Phase D：欲情 A 渐进

### Task 14: 状态写入 hook + 迁移非一般来源 + 修 h-mark

**Files:**
- Modify: `src/plugins/h-core/settle/state-settle.ts`
- Modify: `src/plugins/h-arousal/index.ts`
- Modify: `src/plugins/h-bondage/index.ts`
- Modify: `src/plugins/h-core/effects/body-item-effects.ts`
- Modify: `src/plugins/h-mark/index.ts`
- Modify: `src/plugins/h-core/data/default/talents.toml`（若需）
- Test: `src/plugins/h-arousal/stimulus.test.ts`、`src/plugins/h-bondage/index.test.ts`、`src/plugins/h-mark/index.test.ts`

**Interfaces:**
- Produces: `registerStateWriteHook(fn)` / `notifyStateWrite(char, state, delta)`（h-core）；h-arousal 注册 hook：`state === '欲情' && delta > 0` → `addStimulus(char.id, { source: 'general_lust', intensity: delta })`。
- 迁移：紧缚、媚药、刻印不再写欲情，改 `addStimulus` 对应来源。

- [ ] **Step 1: 写失败测试**

```ts
it('settle_state 写欲情 → h-arousal 兴奋度同步上升', async () => {
  const c = registerChar('h1', { 欲情: 0, 兴奋度: 0 })
  await apiSystem.call('effect-system', 'execute', [{ type: 'settle_state', params: { state: '欲情', baseValue: 30 }, target: 'self' }], { sourceId: 'h1', _targetIds: ['h1'] })
  expect(c.base['欲情']).toBeGreaterThan(0)
  expect(c.base['兴奋度']).toBeGreaterThan(0)
})
it('h-mark：快乐刻印副作用写 abilities 欲望（不是 欲情）', async () => {
  const c = registerChar('h2', {})
  c.abilities = { 快乐刻印: { level: 1, xp: 0 } }
  applyMarkSideEffects(c, 13, 1) // 现有内部函数经 setLevel 触发
  expect(c.abilities['欲望']?.level).toBeGreaterThan(0)
  expect(c.abilities['欲情']).toBeUndefined()
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/h-arousal/stimulus.test.ts src/plugins/h-mark/index.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`state-settle.ts`：
```ts
export type StateWriteHook = (char: any, state: string, delta: number) => void
const stateWriteHooks: StateWriteHook[] = []
export function registerStateWriteHook(fn: StateWriteHook): void { stateWriteHooks.push(fn) }
export function clearStateWriteHooks(): void { stateWriteHooks.length = 0 }
export function notifyStateWrite(char: any, state: string, delta: number): void {
  for (const fn of stateWriteHooks) { try { fn(char, state, delta) } catch { /* 观察者失败不阻断结算 */ } }
}
```
在 `settleOneState` 写入最终值后调用 `notifyStateWrite(ch, state, finalDelta)`。
h-arousal `onEnable`：
```ts
registerStateWriteHook((char, state, delta) => {
  if (state === ATTR.AROUSAL && delta > 0) addStimulus(char.id, { source: 'general_lust', intensity: delta })
})
```
`h-mark/index.ts`：`MARK_SIDE_EFFECTS` 中 `ATTR.AROUSAL` → `ATTR.LUST`（修 bug）。
`h-bondage`：删除 `ch.base[ATTR.AROUSAL] = ...`，改 `apiSystem.call('arousal', 'addStimulus', id, { source: 'bondage_tick', intensity: ... })`（保留非欲情结算）。
`apply_aphrodisiac`：删除欲情直写，改 `apiSystem.call('arousal', 'addStimulus', id, { source: 'aphrodisiac', intensity: 10000 })`，保留屈服/欲望值。

- [ ] **Step 4: 跑测试通过**

Run: `npx vitest run src/plugins/h-arousal/stimulus.test.ts src/plugins/h-bondage/index.test.ts src/plugins/h-mark/index.test.ts src/core/settle-fidelity.test.ts`
Expected: PASS

---

### Task 15: 文档、API 契约与全量验证

**Files:**
- Create: `docs/h-arousal.md`
- Delete/Merge: `docs/h-ejaculation.md`（内容并入 h-arousal 手册）
- Modify: `docs/README.md`
- Modify: `docs/plugin-author-guide.md`（`arousal` namespace 全部方法/签名/返回）
- Modify: `docs/body-shape-system.md`（相对硬度、持久度、恢复力）
- Modify: `docs/master-todo.md`（若登记了本管线）

- [ ] **Step 1: 写 API 文档**

`docs/plugin-author-guide.md` 增加：
```
### arousal（h-arousal 插件）
ctx.api.call('arousal', 'addStimulus', charId, { source, intensity, tags? }) → void
ctx.api.call('arousal', 'getArousal', charId) → number
ctx.api.call('arousal', 'setArousal', charId, value) → void
ctx.api.call('arousal', 'getErection', charId) → { excitement, erectionPercent, hardnessGf, insertionTier }
ctx.api.call('arousal', 'getInsertionTier', charId) → 'normal' | 'assisted' | 'none'
ctx.api.call('arousal', 'isRefractory', charId) → boolean
ctx.api.call('arousal', 'startRefractory', charId) → void
ctx.api.call('arousal', 'getEjaculationGauge', charId) → number
```

- [ ] **Step 2: 写系统手册**

`docs/h-arousal.md`：做什么 / 数据（attributes、stimulus.toml、parameters.toml）/ 管线（刺激→兴奋度→勃起→插入档→射精→不应期）/ 前提 / 与其他系统交互 / 持久度与恢复力（body-shape）。`docs/README.md` 的 H 系统分组登记它，并移除 `h-ejaculation` 条目。

- [ ] **Step 3: 全量验证**

Run:
```bash
npm run typecheck
npm test
npm run check:boundaries
npm run check:api
```
Expected: 全部通过。若 `check:api` 报 h-core 调用了未注册的 `arousal` 方法，检查 `index.ts` 的 `ctx.api.register('arousal', {...})` 是否包含全部方法。

---

## Self-Review

**Spec coverage：**
- §1 目标：Task 4–14 覆盖兴奋/勃起/插入/射精/不应期/跨模式/全员。
- §2 数据模型：Task 1–4（属性与字段）、Task 8（派生量）。
- §3 管线：Task 6–13。
- §4 插入三档：Task 8–9。
- §5 接缝：Task 1（改名）、7（core 衰减）、11（玩家门控）、12（射精缺陷）。
- §7 清理：Task 10、12、14、15。
- §8 层级：Task 14（A 渐进）。
- §13 数值：Task 5（parameters.toml 默认值）。
- 未覆盖：女性机制（规格明确留待之后）。

**Placeholder scan：** 无 TBD/TODO；`stimulus.toml` 默认条目在 Task 5 给出 general_lust 示例，其余来源按 §10.4 表在实现时补全（见下一行）。
**已知需在实现时补全的具体数据：** `stimulus.toml` 需包含 §10.4 全部来源（general_lust / body_feel / served_p / self_p / bondage_tick / sm_pain / aphrodisiac / orgasm_afterglow / mark_baseline），每项字段按表填写；这是数据录入而非设计决策。

**Type consistency：** `addStimulus` 入参统一 `{ source, intensity, tags? }`；`getErection` 返回字段与命名表一致；`StimulusEntry` 的 TOML 键 snake_case 与 `load.test.ts` 一致；`PENIS_INSERTABLE_*` 前提名全文一致。
