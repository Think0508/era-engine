# 身材系统定型态锚定 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让身材数据以「定型态快照 + 定型年龄」为锚点，成年值只作为只读投影，并提供 `跟随 / 封顶 / 定格` 三种成长模式与可信投影上限。

**Architecture:** 新增纯函数模块 `growth-policy.ts` 统一「相对因子 + 模式区间 + 上限」；各 feature 模块只保留自己的生成/校验/存储，把 `base × growthFactor(age)` 换成一次 `projectFeature(...)` 调用。canonical 存储改名 `成年基准 → 定型基准`，`成年` 只保留给派生投影。

**Tech Stack:** TypeScript、Vitest、Vue 3 插件体系（body-shape-system 位于 `src/plugins/`）。

**Spec:** `docs/superpowers/specs/2026-12-11-body-shape-anchor-growth-policy-design.md`

## Global Constraints

- 三层依赖铁律：改动只在 `src/plugins/body-shape-system/` 与 `mods/`，不得依赖上层或未声明插件（`npm run check:boundaries`）。
- 禁止静默失败：所有 clamp / 非法值 / 告警走 `errorReporter.report({ source: 'body-shape-system', severity, message, suggestion })`。
- 所有可调数值放 TOML，代码只留契约与默认结构；mod 可覆盖。
- 代码标识符英文/拼音；内容字段名沿用现有中文 canonical 命名（`定型基准身高` 等）。
- 每个 feature 的成长独立：没有全局成人年龄；`base.年龄` 是共享输入。
- Windows：写文件一律用 write/edit 工具，不用 `Set-Content` / 重定向。
- 每个任务结束必须跑该任务的测试并 commit；最终跑 `npm test`、`npm run typecheck`、`npm run check:boundaries`、`npm run lint`。

---

## File Structure

| 文件 | 职责 | 动作 |
|---|---|---|
| `src/plugins/body-shape-system/growth-policy.ts` | 纯策略：锚点、模式、上限、投影 | 新建 |
| `src/plugins/body-shape-system/growth-policy.test.ts` | 策略单测 | 新建 |
| `src/plugins/body-shape-system/diagnostics.ts` | 投影/相关性诊断（只读、只报告） | 新建 |
| `src/plugins/body-shape-system/generate.ts` | 年龄 → 有效年龄；成长因子 | 修改（提取 `effectiveAgeOf`） |
| `src/plugins/body-shape-system/types.ts` | schema：新增 projection 配置类型 | 修改 |
| `src/plugins/body-shape-system/height.ts` 等 8 个 feature | 当前值派生 | 修改 |
| `src/plugins/body-shape-system/runtime.ts` | 字段读写、导入、诊断 API | 修改 |
| `src/plugins/body-shape-system/acg.ts` | `deriveAcgDesign` 导入语义 | 修改 |
| `src/plugins/body-shape-system/resolve-path.ts` | 条件面新路径 | 修改 |
| `src/plugins/body-shape-system/plugin.toml` | 新字段声明 | 修改 |
| `src/plugins/body-shape-system/data/default/body-shape.toml` | `[body_shape.projection]` 默认配置 | 修改 |
| `docs/body-shape-system.md`、`docs/character-schema.md`、`docs/plugin-author-guide.md`、`docs/adr/0034-*.md` | 文档 | 修改/新建 |

---

### Task 1: 成长策略纯模块

**Files:**
- Create: `src/plugins/body-shape-system/growth-policy.ts`
- Test: `src/plugins/body-shape-system/growth-policy.test.ts`
- Modify: `src/plugins/body-shape-system/generate.ts`（提取 `effectiveAgeOf`）

**Interfaces:**
- Produces:
  - `type GrowthMode = '跟随' | '封顶' | '定格'`
  - `interface GrowthLimits { plausibleMax?: number; warnAt?: number }`
  - `interface GrowthPolicyConfig { defaultAnchorAge: number; limits: Partial<Record<string, GrowthLimits>> }`
  - `interface ProjectionResult { factor: number; current: number; projected: number; ceiling: number; clamped: boolean }`
  - `readAnchorAge(char, fallback): number`
  - `readGrowthMode(char): GrowthMode`
  - `readCeiling(char, channel, cfg): number`
  - `projectFeature(char, mode, growth, channel, snapshot, cfg): ProjectionResult`
  - `generate.effectiveAgeOf(age, char, mode, channel): number | null`

- [ ] **Step 1: 写失败测试** `growth-policy.test.ts`

```ts
import { describe, expect, it } from 'vitest'
import type { FeatureGrowthDef } from './types'
import { projectFeature, readAnchorAge, readGrowthMode, type GrowthPolicyConfig } from './growth-policy'

const GROWTH: FeatureGrowthDef = {
  age_start: 0,
  age_mature: 16,
  factors: {
    height: { '1': 0.58, '10': 0.855, '14': 0.978, '16': 1 },
    cup: { '1': 0.03, '10': 0.15, '14': 0.85, '16': 1 },
  },
}
const CFG: GrowthPolicyConfig = {
  defaultAnchorAge: 18,
  limits: { cup: { plausibleMax: 36, warnAt: 28 } },
}
const char = (body_shape: Record<string, unknown> = {}, age = 10) =>
  ({ id: 'c1', base: { 年龄: age }, body_shape })

describe('growth-policy', () => {
  it('缺省锚点 18：行为与旧 adult×factor 完全一致', () => {
    const p = projectFeature(char({}, 10), '写实', GROWTH, 'height', 160, CFG)
    expect(p.factor).toBeCloseTo(0.855, 6)
    expect(p.current).toBeCloseTo(160 * 0.855, 6)
  })

  it('锚点处精确等于快照', () => {
    const p = projectFeature(char({ 定型年龄: 14 }, 14), '写实', GROWTH, 'height', 150, CFG)
    expect(p.factor).toBe(1)
    expect(p.current).toBe(150)
  })

  it('14 岁锚点、16 岁时按相对因子长大', () => {
    const p = projectFeature(char({ 定型年龄: 14 }, 16), '写实', GROWTH, 'height', 150, CFG)
    expect(p.factor).toBeCloseTo(1 / 0.978, 6)
    expect(p.current).toBeCloseTo(150 / 0.978, 6)
  })

  it('跟随：撞到可信上限即停，且快照永不被压低', () => {
    const p = projectFeature(char({ 定型年龄: 10 }, 14), '写实', GROWTH, 'cup', 10, CFG)
    expect(p.ceiling).toBe(36)
    expect(p.current).toBe(36)
    expect(p.clamped).toBe(true)
    const q = projectFeature(char({ 定型年龄: 10 }, 14, ), '写实', GROWTH, 'cup', 40, CFG)
    expect(q.current).toBe(40)
  })

  it('封顶：到锚点为止，回退仍变小', () => {
    const up = projectFeature(char({ 定型年龄: 14, 成长模式: '封顶' }, 16), '写实', GROWTH, 'height', 150, CFG)
    expect(up.current).toBe(150)
    const down = projectFeature(char({ 定型年龄: 14, 成长模式: '封顶' }, 10), '写实', GROWTH, 'height', 150, CFG)
    expect(down.current).toBeCloseTo(150 * 0.855 / 0.978, 6)
  })

  it('定格：上下都不动', () => {
    for (const age of [8, 16, 30]) {
      const p = projectFeature(char({ 定型年龄: 14, 成长模式: '定格' }, age), '写实', GROWTH, 'height', 150, CFG)
      expect(p.current).toBe(150)
    }
  })

  it('无年龄 / 无成长数据 → 快照原值', () => {
    expect(projectFeature({ id: 'x', body_shape: {} }, '写实', GROWTH, 'height', 150, CFG).current).toBe(150)
    expect(projectFeature(char({}, 10), '写实', undefined, 'height', 150, CFG).factor).toBe(1)
  })

  it('读取字段的默认与容错', () => {
    expect(readAnchorAge({}, 18)).toBe(18)
    expect(readAnchorAge({ body_shape: { 定型年龄: 14 } }, 18)).toBe(14)
    expect(readAnchorAge({ body_shape: { 定型年龄: -1 } }, 18)).toBe(18)
    expect(readGrowthMode({})).toBe('跟随')
    expect(readGrowthMode({ body_shape: { 成长模式: '定格' } })).toBe('定格')
    expect(readGrowthMode({ body_shape: { 成长模式: '乱写' } })).toBe('跟随')
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/body-shape-system/growth-policy.test.ts`
Expected: FAIL，`Cannot find module './growth-policy'`

- [ ] **Step 3: 在 `generate.ts` 提取 `effectiveAgeOf`**

把现有 `effectiveAgeFor` 拆成两段（保持导出名不变）：

```ts
export function effectiveAgeOf(
  age: number | null,
  char: any,
  mode?: '写实' | 'ACG',
  channel?: AgeChannel,
): number | null {
  if (mode !== 'ACG' || age === null) return age
  const g = char?.body_shape?.发育偏移
  const b = char?.body_shape?.胸臀偏移
  const global = typeof g === 'number' && Number.isFinite(g) ? Math.max(0, g) : 0
  const bustHip = typeof b === 'number' && Number.isFinite(b) ? Math.max(0, b) : 0
  const extra = channel === 'cup' || channel === 'hip' ? bustHip : 0
  return Math.min(16, Math.max(1, age + global + extra))
}

export function effectiveAgeFor(char: any, mode?: '写实' | 'ACG', channel?: AgeChannel): number | null {
  const raw = char?.base?.[ATTR.AGE] ?? char?.base?.age
  const age = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
  return effectiveAgeOf(age, char, mode, channel)
}
```

- [ ] **Step 4: 实现 `growth-policy.ts`**

```ts
// 成长策略：定型态锚定 + 三模式 + 可信上限。
// 纯函数：不写实体、不发事件；只读 char 上的 body_shape 字段。
import type { FeatureGrowthDef } from './types'
import { effectiveAgeFor, effectiveAgeOf, growthFactor } from './generate'

export type GrowthMode = '跟随' | '封顶' | '定格'

export interface GrowthLimits {
  plausibleMax?: number
  warnAt?: number
}

export interface GrowthPolicyConfig {
  defaultAnchorAge: number
  limits: Partial<Record<string, GrowthLimits>>
}

export interface ProjectionResult {
  factor: number
  current: number
  projected: number
  ceiling: number
  clamped: boolean
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function readAnchorAge(char: any, fallback: number): number {
  const v = char?.body_shape?.定型年龄
  return isFiniteNumber(v) && v >= 0 ? v : fallback
}

export function readGrowthMode(char: any): GrowthMode {
  const m = char?.body_shape?.成长模式
  return m === '封顶' || m === '定格' ? m : '跟随'
}

export function readCeiling(char: any, channel: string, cfg: GrowthPolicyConfig): number {
  const override = char?.body_shape?.成年上限?.[channel]
  if (isFiniteNumber(override) && override > 0) return override
  const limit = cfg.limits[channel]?.plausibleMax
  return isFiniteNumber(limit) && limit > 0 ? limit : Infinity
}

export function projectFeature(
  char: any,
  mode: '写实' | 'ACG' | undefined,
  growth: FeatureGrowthDef | undefined,
  channel: string,
  snapshot: number,
  cfg: GrowthPolicyConfig,
): ProjectionResult {
  const age = effectiveAgeFor(char, mode, channel as any)
  if (age === null) {
    return { factor: 1, current: snapshot, projected: snapshot, ceiling: Infinity, clamped: false }
  }
  const anchorAge = readAnchorAge(char, cfg.defaultAnchorAge)
  const anchorEffective = effectiveAgeOf(anchorAge, char, mode, channel as any)
  const fNow = growthFactor(age, growth, channel)
  const fAnchor = growthFactor(anchorEffective, growth, channel)
  const factor = fAnchor > 0 ? fNow / fAnchor : 1
  const projected = snapshot * factor

  const growthMode = readGrowthMode(char)
  let floor = 0
  let ceiling = Infinity
  if (growthMode === '跟随') ceiling = Math.max(snapshot, readCeiling(char, channel, cfg))
  else if (growthMode === '封顶') ceiling = snapshot
  else { floor = snapshot; ceiling = snapshot }

  const current = Math.min(ceiling, Math.max(floor, projected))
  return { factor, current, projected, ceiling, clamped: projected > ceiling }
}
```

- [ ] **Step 5: 跑测试**

Run: `npx vitest run src/plugins/body-shape-system/growth-policy.test.ts`
Expected: PASS（8 个用例）

- [ ] **Step 6: Commit**

```bash
git add src/plugins/body-shape-system/growth-policy.ts src/plugins/body-shape-system/growth-policy.test.ts src/plugins/body-shape-system/generate.ts
git commit -m "feat(body-shape): add growth policy module for canonical-state anchoring"
```

---

### Task 2: 配置、角色字段与读写 API

**Files:**
- Modify: `src/plugins/body-shape-system/types.ts`（`BodyShapeDef`）
- Modify: `src/plugins/body-shape-system/runtime.ts`（`buildDims`、新 getter/setter）
- Modify: `src/plugins/body-shape-system/plugin.toml`（字段声明）
- Modify: `src/plugins/body-shape-system/data/default/body-shape.toml`（默认配置）
- Test: `src/plugins/body-shape-system/body-shape-system.test.ts`

**Interfaces:**
- Produces:
  - `getGrowthPolicyConfig(): GrowthPolicyConfig`
  - `getAnchorAgeValue(charId: string): number | null`
  - `setAnchorAgeValue(charId: string, age: number): number | null`
  - `getGrowthModeValue(charId: string): GrowthMode | null`
  - `setGrowthModeValue(charId: string, mode: GrowthMode): GrowthMode | null`
- Consumes: Task 1 的 `GrowthPolicyConfig`、`readAnchorAge`、`readGrowthMode`。

- [ ] **Step 1: 写失败测试**

在现有 `body-shape-system.test.ts` 追加：

```ts
it('定型年龄/成长模式：默认、写入、事件、非法值拒绝', async () => {
  makeChar('anchor1', { base: { 性别: 2, 年龄: 14 } })
  expect(await bodyShapeQuery.getAnchorAge('anchor1')).toBe(18)
  expect(await bodyShapeQuery.getGrowthMode('anchor1')).toBe('跟随')

  expect(await bodyShapeQuery.setAnchorAge('anchor1', 14)).toBe(14)
  expect(await bodyShapeQuery.getAnchorAge('anchor1')).toBe(14)
  expect(await bodyShapeQuery.setGrowthMode('anchor1', '封顶')).toBe('封顶')
  expect(await bodyShapeQuery.getGrowthMode('anchor1')).toBe('封顶')

  expect(await bodyShapeQuery.setAnchorAge('anchor1', -1)).toBeNull()
  expect(await bodyShapeQuery.setGrowthMode('anchor1', '乱写' as any)).toBeNull()
})
```

> `bodyShapeQuery` 是现有测试里的 API 包装；若命名不同，沿用该文件已有的 `ctx.api.call('body-shape', ...)` 风格，并在 `index.ts`/`runtime.ts` 注册同名方法。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/body-shape-system/body-shape-system.test.ts -t "定型年龄"`
Expected: FAIL，方法不存在。

- [ ] **Step 3: `types.ts` 加配置类型**

```ts
export interface BodyShapeProjectionLimitDef {
  plausible_max?: number
  warn_at?: number
}
export interface BodyShapeProjectionDef {
  support_ceiling?: 'clamp' | 'warn' | 'off'
  correlation?: 'warn' | 'clamp' | 'off'
  correlation_bust_height_max?: number
  correlation_bmi?: [number, number]
  limits?: Record<string, BodyShapeProjectionLimitDef>
}
```

并在 `BodyShapeDef` 中加：

```ts
  default_anchor_age?: number
  projection?: BodyShapeProjectionDef
```

- [ ] **Step 4: 默认 TOML**

在 `[body_shape]` 段追加：

```toml
default_anchor_age = 18

[body_shape.projection]
support_ceiling = "clamp"
correlation = "warn"
correlation_bust_height_max = 0.68
correlation_bmi = [14.0, 32.0]
```

- [ ] **Step 5: runtime 暴露配置与字段读写**

```ts
let growthPolicyConfig: GrowthPolicyConfig = { defaultAnchorAge: 18, limits: {} }

export function getGrowthPolicyConfig(): GrowthPolicyConfig {
  return growthPolicyConfig
}

export function getAnchorAgeValue(charId: string): number | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  return readAnchorAge(char, growthPolicyConfig.defaultAnchorAge)
}

export function setAnchorAgeValue(charId: string, age: number): number | null {
  if (typeof age !== 'number' || !Number.isFinite(age) || age < 0) return null
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  if (!char.body_shape || typeof char.body_shape !== 'object') char.body_shape = {}
  char.body_shape.定型年龄 = age
  eventBus.emit('character:changed', { id: charId })
  return age
}

export function getGrowthModeValue(charId: string): GrowthMode | null {
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  return readGrowthMode(char)
}

export function setGrowthModeValue(charId: string, mode: GrowthMode): GrowthMode | null {
  if (mode !== '跟随' && mode !== '封顶' && mode !== '定格') return null
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  if (!char.body_shape || typeof char.body_shape !== 'object') char.body_shape = {}
  char.body_shape.成长模式 = mode
  eventBus.emit('character:changed', { id: charId })
  return mode
}
```

在 `buildDims()` 里初始化：

```ts
growthPolicyConfig = {
  defaultAnchorAge: def.default_anchor_age ?? 18,
  limits: Object.fromEntries(
    Object.entries(def.projection?.limits ?? {}).map(([channel, l]) => [
      channel,
      { plausibleMax: l.plausible_max, warnAt: l.warn_at },
    ]),
  ),
}
```

并把新方法注册进 `ctx.api.register('body-shape', { ... })`（`index.ts`）。

- [ ] **Step 6: `plugin.toml` 声明字段**

```toml
"body_shape.{id}.定型年龄" = { type = "number", description = "定型快照对应的年龄（缺省 18）" }
"body_shape.{id}.成长模式" = { type = "string", description = "跟随 | 封顶 | 定格（缺省 跟随）" }
"body_shape.{id}.成年上限" = { type = "table", description = "按通道覆盖可信成年上限" }
```

- [ ] **Step 7: 跑测试 + 类型检查**

Run: `npx vitest run src/plugins/body-shape-system/body-shape-system.test.ts -t "定型年龄"` → PASS
Run: `npm run typecheck` → PASS

- [ ] **Step 8: Commit**

```bash
git add src/plugins/body-shape-system/types.ts src/plugins/body-shape-system/runtime.ts src/plugins/body-shape-system/index.ts src/plugins/body-shape-system/plugin.toml src/plugins/body-shape-system/data/default/body-shape.toml src/plugins/body-shape-system/body-shape-system.test.ts
git commit -m "feat(body-shape): expose anchor age, growth mode and projection config"
```

---

### Task 3: 身高接入（垂直切片）

**Files:**
- Modify: `src/plugins/body-shape-system/height.ts`
- Test: `src/plugins/body-shape-system/body-shape-system.test.ts`

**Interfaces:**
- Consumes: Task 1 `projectFeature`；Task 2 `getGrowthPolicyConfig`。
- Produces: `HeightMetrics` 增加 `投影上限: number | null`、`投影受限: boolean`；`成长因子` 改为相对因子。

- [ ] **Step 1: 写失败测试**

```ts
it('身高：定型年龄 14 时 14 岁精确、16 岁按相对因子长大', async () => {
  makeChar('h_anchor', { base: { 性别: 2, 年龄: 14 }, body_shape: { 定型年龄: 14, 成年基准身高: 155 } })
  const r = await bodyShapeQuery.getHeightMetrics('h_anchor')
  expect(r.当前身高).toBeCloseTo(155, 6)
  expect(r.成长因子).toBe(1)

  (entitySystem.get('character', 'h_anchor') as any).base['年龄'] = 16
  const r16 = await bodyShapeQuery.getHeightMetrics('h_anchor')
  expect(r16.当前身高).toBeCloseTo(155 / 0.978, 3)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/body-shape-system/body-shape-system.test.ts -t "定型年龄 14"`
Expected: FAIL（当前身高仍是 155×0.978）。

- [ ] **Step 3: 改 `height.ts`**

`compute()`：

```ts
function compute(char: any, r: HeightRuntime, base: number, ageOverride?: number | null): HeightMetrics {
  const p = projectFeature(char, r.mode, r.growth, 'height', base, getGrowthPolicyConfig())
  const age = ageOverride !== undefined
    ? ageOverride
    : effectiveAgeFor(char, r.mode, 'height')
  const stage = growthStage(age, r.growth)
  return {
    成年基准身高: base,
    当前身高: p.current,
    年龄: age,
    阶段: stage,
    是否成年: stage === '成人',
    成长因子: p.factor,
    投影上限: Number.isFinite(p.ceiling) ? p.ceiling : null,
    投影受限: p.clamped,
    身高档: tierOf(r, p.current),
    基准身高档: tierOf(r, base),
  }
}
```

`setCurrent()` 改为「写快照 + 重锚」而不是反算：

```ts
export function setCurrent(char: any, r: HeightRuntime, patch: { 当前身高?: number; age?: number }): HeightMetrics | null {
  if (!isApplicable(char, r)) return null
  const v = patch?.当前身高
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
    warnOnce(char, `当前身高=${String(v)} 非法（需 > 0）`)
    return null
  }
  const age = typeof patch?.age === 'number' && Number.isFinite(patch.age) ? patch.age : readAge(char, r)
  if (age === null) return null
  setAnchorAgeValue(char.id, age)
  return setBase(char, r, v)
}
```

- [ ] **Step 4: 跑测试**

Run: `npx vitest run src/plugins/body-shape-system/body-shape-system.test.ts -t "定型年龄 14"` → PASS
Run: `npx vitest run src/plugins/body-shape-system/body-shape-system.test.ts` → 旧身高用例全部 PASS（缺省锚点 18 等价旧公式）

- [ ] **Step 5: Commit**

```bash
git add src/plugins/body-shape-system/height.ts src/plugins/body-shape-system/body-shape-system.test.ts
git commit -m "feat(body-shape): anchor height projection at canonical snapshot age"
```

---

### Task 4: 体重 / 体脂率 / 肩宽 / 腿长接入

**Files:**
- Modify: `src/plugins/body-shape-system/weight.ts`、`body-fat.ts`、`shoulder.ts`、`leg.ts`
- Test: 各自的 `*.test.ts`

**Interfaces:**
- Consumes: Task 1 `projectFeature`；Task 2 `getGrowthPolicyConfig`。
- Produces: 四个 metrics 类型统一增加 `投影上限: number | null`、`投影受限: boolean`；`成长因子` 改为相对因子。

- [ ] **Step 1: 写失败测试（每文件一条锚点性质）**

```ts
// weight.test.ts
it('定型锚点：14 岁锚点在 14 岁精确', async () => { /* 同身高写法，通道 weight */ })
// body-fat.test.ts / shoulder.test.ts / leg.test.ts 同理，替换通道名
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/body-shape-system/weight.test.ts src/plugins/body-shape-system/body-fat.test.ts src/plugins/body-shape-system/shoulder.test.ts src/plugins/body-shape-system/leg.test.ts`
Expected: FAIL（锚点不精确）。

- [ ] **Step 3: 逐文件替换派生表达式**

对每个文件中的：

```ts
const factor = growthFactor(age, r.growth, '<channel>')
const current = base * factor
```

替换为：

```ts
const p = projectFeature(char, r.mode, r.growth, '<channel>', base, getGrowthPolicyConfig())
const factor = p.factor
const current = p.current
```

`<channel>` 依次为 `weight` / `body_fat` / `shoulder` / `leg`。`generate()` 中同样的表达式用同一替换；`setCurrent()` 同 Task 3：写快照 + `setAnchorAgeValue(char.id, age)`。

- [ ] **Step 4: 跑测试**

Run: `npx vitest run src/plugins/body-shape-system/weight.test.ts src/plugins/body-shape-system/body-fat.test.ts src/plugins/body-shape-system/shoulder.test.ts src/plugins/body-shape-system/leg.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/plugins/body-shape-system/weight.ts src/plugins/body-shape-system/body-fat.ts src/plugins/body-shape-system/shoulder.ts src/plugins/body-shape-system/leg.ts src/plugins/body-shape-system/*.test.ts
git commit -m "feat(body-shape): apply growth policy to weight, body fat, shoulder and leg"
```

---

### Task 5: 围度接入（含胸/臀写入口）

**Files:**
- Modify: `src/plugins/body-shape-system/circumference.ts`
- Modify: `src/plugins/body-shape-system/runtime.ts`（`setBustValue` / `setHipValue`）
- Test: `src/plugins/body-shape-system/circumference.test.ts`

**Interfaces:**
- Consumes: Task 1 `projectFeature`；Task 2 `getGrowthPolicyConfig`、`setAnchorAgeValue`。
- Produces: 围度各通道当前值走策略；`setBustValue/setHipValue` 写当前值 + 重锚，不再反算。

- [ ] **Step 1: 写失败测试**

```ts
it('围度：定型锚点 14 时下胸/罩杯/臀在 14 岁精确，胸围 = 下胸 + 罩杯', async () => {
  makeChar('c_anchor', {
    base: { 性别: 2, 年龄: 14 },
    body_shape: {
      定型年龄: 14,
      围度: { 成年基准: { 下胸围: 65, 罩杯差: 15, 腰围: 55, 臀围: 80, 大腿围: 44, 臀凸比: 2 } },
    },
  })
  const m = await bodyShapeQuery.getCircumferenceMetrics('c_anchor')
  expect(m.下胸围.当前).toBeCloseTo(65, 6)
  expect(m.罩杯差.当前).toBeCloseTo(15, 6)
  expect(m.胸围.当前).toBeCloseTo(80, 6)
})

it('setBustValue：以当前值定型，不改其他通道的比例', async () => {
  makeChar('c_bust', { base: { 性别: 2, 年龄: 12 }, body_shape: { 定型年龄: 12, 围度: { 成年基准: { 下胸围: 60, 罩杯差: 8, 腰围: 52, 臀围: 70, 大腿围: 38, 臀凸比: 2 } } } })
  expect(await bodyShapeQuery.setBust('c_bust', 75)).toBeCloseTo(75, 6)
  expect(await bodyShapeQuery.getAnchorAge('c_bust')).toBe(12)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/body-shape-system/circumference.test.ts`
Expected: FAIL

- [ ] **Step 3: 改 `circumference.ts`**

每个通道（`under`/`cup`/`waist`/`hip`/`thigh`/`proj`）在计算当前值时用：

```ts
const p = projectFeature(char, r.mode, growthForChannel, '<channel>', baseValue, getGrowthPolicyConfig())
```

其中 `growthForChannel` 保持现有来源（`r.child?.under` 等）。胸围 = 下胸当前 + 罩杯当前，保持不变。`proj` 无 growth → `projectFeature` 的 `factor = 1`。

`setCurrent(char, patch, age, r)` 改为：把 patch 中的当前值直接写成对应基准字段，`setAnchorAgeValue(char.id, age)`，返回新基准。

- [ ] **Step 4: 改 `runtime.ts` 的胸/臀写入口**

```ts
export function setBustValue(charId: string, cm: number): number | null {
  if (typeof cm !== 'number' || !Number.isFinite(cm) || cm <= 0) return null
  const char = entitySystem.get('character', charId) as any
  if (!char) return null
  const r = circumferenceFor(char)
  if (!r || !circumference.isApplicable(char, r)) return null
  const m = circumference.getMetrics(char, r)
  if (!m) return null
  const age = generate.effectiveAgeFor(char, modeOf(char), 'cup')
  const base = circumference.setCurrent(char, { 罩杯差: Math.max(0, cm - m.下胸围.当前) }, age ?? 0, r)
  if (!base) return null
  eventBus.emit('character:changed', { id: charId })
  return circumference.getCurrent(char, '胸围', r)
}
```

`setHipValue` 同构（`臀围: cm`、通道 `hip`）。

- [ ] **Step 5: 跑测试**

Run: `npx vitest run src/plugins/body-shape-system/circumference.test.ts` → PASS
Run: `npx vitest run src/plugins/body-shape-system/body-shape-system.test.ts -t "胸"` → PASS

- [ ] **Step 6: Commit**

```bash
git add src/plugins/body-shape-system/circumference.ts src/plugins/body-shape-system/runtime.ts src/plugins/body-shape-system/circumference.test.ts
git commit -m "feat(body-shape): anchor circumference channels and bust/hip setters"
```

---

### Task 6: 阴茎 / 阴道接入

**Files:**
- Modify: `src/plugins/body-shape-system/penis.ts`、`vagina.ts`
- Test: `src/plugins/body-shape-system/body-shape-system.test.ts`

**Interfaces:**
- Consumes: Task 1 `projectFeature`；Task 2 `getGrowthPolicyConfig`。
- Produces: 阴茎/阴道当前值走策略；`setPenisFlaccid` / `setVaginaResting` 写快照 + 重锚；硬度仍不缩放。

- [ ] **Step 1: 写失败测试**

```ts
it('阴茎：定型锚点 11 时当前 = 快照；硬度不缩放', async () => {
  makeChar('p_anchor', { base: { 性别: 1, 年龄: 11 }, body_shape: { 定型年龄: 11, 阴茎: { 成年基准长度: 15, 成年基准围度: 11, 长度膨胀系数: 1.6, 围度膨胀系数: 1.3, 最大硬度: 900 } } })
  const m = await bodyShapeQuery.getPenisMetrics('p_anchor')
  expect(m.常态勃起长度).toBeCloseTo(15, 6)
  expect(m.是否成年).toBe(false)
})

it('阴道：定型锚点 10 时静息 = 快照', async () => { /* 通道 depth */ })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/body-shape-system/body-shape-system.test.ts -t "定型锚点 11"`
Expected: FAIL

- [ ] **Step 3: 改 `penis.ts` / `vagina.ts`**

把：

```ts
const f = ageFactors(age, r.growth)   // 或 vaginaAgeFactors
const stage = growthStage(age, r.growth)
const scaledL = L83 * f.length
```

替换为：

```ts
const pL = projectFeature(char, r.mode, r.growth, 'length', L83, getGrowthPolicyConfig())
const pC = projectFeature(char, r.mode, r.growth, 'girth', C83, getGrowthPolicyConfig())
const stage = growthStage(age, r.growth)
const scaledL = pL.current
const scaledC = pC.current
```

阴道把 `depth` / `width` 两个通道分别投影。`setPenisFlaccid` / `setVaginaResting` 改为写快照 + `setAnchorAgeValue(char.id, age)`。

- [ ] **Step 4: 跑测试**

Run: `npx vitest run src/plugins/body-shape-system/body-shape-system.test.ts` → PASS（旧用例在缺省锚点 18 下等价旧公式；`jj_0~3` 档位不变）

- [ ] **Step 5: Commit**

```bash
git add src/plugins/body-shape-system/penis.ts src/plugins/body-shape-system/vagina.ts src/plugins/body-shape-system/body-shape-system.test.ts
git commit -m "feat(body-shape): apply growth policy to penis and vagina"
```

---

### Task 7: 投影上限与诊断

**Files:**
- Create: `src/plugins/body-shape-system/diagnostics.ts`
- Modify: `src/plugins/body-shape-system/load.ts`（配置校验）
- Modify: `src/plugins/body-shape-system/runtime.ts`（diagnose API）
- Test: `src/plugins/body-shape-system/diagnostics.test.ts`

**Interfaces:**
- Consumes: Task 1 `projectFeature`、`readCeiling`；Task 2 config。
- Produces:
  - `interface ProjectionDiagnostic { channel: string; projected: number; ceiling: number; warnAt: number | null; clamped: boolean; reason: 'ceiling' | 'warn' | 'correlation' }`
  - `diagnoseBodyShape(char: any, cfg: GrowthPolicyConfig): ProjectionDiagnostic[]`
  - `body-shape` API：`diagnose(charId): ProjectionDiagnostic[]`

- [ ] **Step 1: 写失败测试**

```ts
it('诊断：135cm / 下胸 66 / 罩杯 36 触发相关性告警，但不改数值', () => {
  const char = { id: 'd1', base: { 性别: 2, 年龄: 16 }, body_shape: { 定型年龄: 16, 成年基准身高: 135, 围度: { 成年基准: { 下胸围: 66, 罩杯差: 36 } } } }
  const ds = diagnoseBodyShape(char, CFG)
  expect(ds.some(d => d.reason === 'correlation')).toBe(true)
  expect(await bodyShapeQuery.getBust('d1')).toBe(102)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/body-shape-system/diagnostics.test.ts`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 实现 `diagnostics.ts`**

```ts
// 只读诊断：比较投影与可信上限/相关性；绝不改实体。
import type { GrowthPolicyConfig } from './growth-policy'
import type { FeatureGrowthDef } from './types'
import { readCeiling } from './growth-policy'

export interface ProjectionDiagnostic {
  channel: string
  projected: number
  ceiling: number
  warnAt: number | null
  clamped: boolean
  reason: 'ceiling' | 'warn' | 'correlation'
}

export function diagnoseBodyShape(
  char: any,
  cfg: GrowthPolicyConfig,
  growthOf: (channel: string) => FeatureGrowthDef | undefined,
): ProjectionDiagnostic[] {
  const out: ProjectionDiagnostic[] = []
  const snap = char?.body_shape ?? {}
  const projectedOf = (channel: string, snapshot: number | undefined): number | null => {
    if (typeof snapshot !== 'number') return null
    return projectFeature(char, char?.body_shape?.模式, growthOf(channel), channel, snapshot, cfg).projected
  }
  const channels: Array<[string, number | undefined]> = [
    ['height', snap.成年基准身高],
    ['under', snap.围度?.成年基准?.下胸围],
    ['cup', snap.围度?.成年基准?.罩杯差],
    ['hip', snap.围度?.成年基准?.臀围],
    ['thigh', snap.围度?.成年基准?.大腿围],
  ]
  for (const [channel, s] of channels) {
    const projected = projectedOf(channel, s)
    if (projected === null) continue
    const ceiling = readCeiling(char, channel, cfg)
    const warnAt = cfg.limits[channel]?.warnAt ?? null
    if (projected > ceiling) out.push({ channel, projected, ceiling, warnAt, clamped: true, reason: 'ceiling' })
    else if (warnAt !== null && projected > warnAt) out.push({ channel, projected, ceiling, warnAt, clamped: false, reason: 'warn' })
  }
  const under = projectedOf('under', snap.围度?.成年基准?.下胸围)
  const cup = projectedOf('cup', snap.围度?.成年基准?.罩杯差)
  const height = projectedOf('height', snap.成年基准身高)
  if (under !== null && cup !== null && height !== null && height > 0) {
    const ratio = (under + cup) / height
    const max = cfg.correlationBustHeightMax ?? 0.68
    if (ratio > max) out.push({ channel: 'bust/height', projected: ratio, ceiling: max, warnAt: max, clamped: false, reason: 'correlation' })
  }
  return out
}
```

> `growthOf` 由 `runtime.ts` 从 `buildDims()` 的运行时表提供（`growth-policy` 不持有表）。Task 7 同时给 `GrowthPolicyConfig` 增加可选字段 `correlationBustHeightMax?: number` 与 `correlationBmi?: [number, number]`，并在 `buildDims()` 里从 `def.projection` 读取。测试只需断言 `reason === 'correlation'` 与数值不变。

- [ ] **Step 4: 注册 API 并接诊断报告**

在 `runtime.ts`：

```ts
export function diagnoseImpl(charId: string): ProjectionDiagnostic[] {
  const char = entitySystem.get('character', charId) as any
  if (!char) return []
  const ds = diagnoseBodyShape(char, growthPolicyConfig)
  for (const d of ds) {
    errorReporter.report({
      source: 'body-shape-system',
      severity: 'warning',
      message: `角色 '${charId}' 通道 '${d.channel}' 投影 ${d.projected.toFixed(2)} 超过${d.reason === 'correlation' ? '相关性' : '可信'}上限 ${d.ceiling.toFixed(2)}`,
      suggestion: d.reason === 'correlation' ? '这是联合分布极尾；确认人设后可忽略，或在 [body_shape.projection] 调整阈值' : '可覆盖 body_shape.成年上限，或调整人设/定型数据',
    })
  }
  return ds
}
```

`applyAcgDesignImpl` 结尾调用 `diagnoseImpl(charId)`。

- [ ] **Step 5: 跑测试**

Run: `npx vitest run src/plugins/body-shape-system/diagnostics.test.ts` → PASS

- [ ] **Step 6: Commit**

```bash
git add src/plugins/body-shape-system/diagnostics.ts src/plugins/body-shape-system/diagnostics.test.ts src/plugins/body-shape-system/runtime.ts src/plugins/body-shape-system/index.ts
git commit -m "feat(body-shape): add projection ceiling diagnostics"
```

---

### Task 8: 导入语义

**Files:**
- Modify: `src/plugins/body-shape-system/acg.ts`（`deriveAcgDesign`）
- Modify: `src/plugins/body-shape-system/runtime.ts`（`applyAcgDesignImpl`）
- Test: `src/plugins/body-shape-system/acg.test.ts`

**Interfaces:**
- Consumes: Task 2 `setAnchorAgeValue`。
- Produces: `AcgDesignResult` 增加 `定型年龄: number`；`current=true` 时提供的字段原样落库。

- [ ] **Step 1: 写失败测试**

```ts
it('导入 current=true：14 岁数据原样存为快照，不再反推', async () => {
  makeChar('imp14', { base: { 性别: 2, 年龄: 14 } })
  const r = await bodyShapeQuery.applyAcgDesign('imp14', {
    身高: 155, 体重: 42, 下胸围: 65, 罩杯差: 15, 腰围: 55, 臀围: 80, 大腿围: 44, current: true,
  })
  expect(r?.定型年龄).toBe(14)
  expect(await bodyShapeQuery.getHeight('imp14')).toBeCloseTo(155, 6)
  expect(await bodyShapeQuery.getBust('imp14')).toBeCloseTo(80, 6)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/plugins/body-shape-system/acg.test.ts -t "原样存为快照"`
Expected: FAIL（当前值会被 155×0.978 提前缩放）。

- [ ] **Step 3: 改 `deriveAcgDesign`**

- `current=true`：输入中提供的字段直接作为快照；`fH/fW/...` 只用于**缺失字段**的补齐（补齐后乘以锚点因子，投影到定型年龄）。
- `current=false`：保持今天的路径（输入即成年基准）。
- 返回 `定型年龄 = age ?? defaultAnchorAge`。
- `warnings` 追加 `current=true 且输入年龄 < 14 时罩杯投影会失真` 的提示。

- [ ] **Step 4: 改 `applyAcgDesignImpl`**

```ts
const res = acg.deriveAcgDesign(acgDef, input, readBaseAge(char))
if (!res) return null
if (!char.body_shape || typeof char.body_shape !== 'object') char.body_shape = {}
char.body_shape.模式 = 'ACG'
char.body_shape.发育偏移 = res.发育偏移
char.body_shape.胸臀偏移 = res.胸臀偏移
char.body_shape.定型年龄 = res.定型年龄
height.setBase(char, acgHeightRuntime, res.成年基准身高)
// ...其余 setBase 不变
diagnoseImpl(charId)
eventBus.emit('character:changed', { id: charId })
return res
```

- [ ] **Step 5: 跑测试**

Run: `npx vitest run src/plugins/body-shape-system/acg.test.ts`
Expected: PASS；现有锚点用例（美琴/雏田/伊莉雅/英梨梨）中 `current=true` 的断言改为「当前精确、快照=输入」，`current=false` 的断言不变。

- [ ] **Step 6: Commit**

```bash
git add src/plugins/body-shape-system/acg.ts src/plugins/body-shape-system/runtime.ts src/plugins/body-shape-system/acg.test.ts
git commit -m "feat(body-shape): store imported non-adult designs verbatim at their anchor"
```

---

### Task 9: 重命名 canonical 字段 `成年基准 → 定型基准`

**Files:**
- Modify: `src/plugins/body-shape-system/**/*.ts`、`data/default/*.toml`、`mods/**/*.toml`
- 不修改：`docs/adr/**`（历史记录）

**Global rule:** 用 edit 工具的 `replaceAll`，逐文件替换 `成年基准` → `定型基准`。不要动 `是否成年`、`成长期`、`成年投影`（新概念）。

- [ ] **Step 1: 列出所有命中**

Run: `rg -l "成年基准" src mods`
Expected: 约 20–30 个文件（含测试与 TOML）。

- [ ] **Step 2: 逐文件 replaceAll**

对每个文件用 edit 工具：

```
oldString: 成年基准
newString: 定型基准
replaceAll: true
```

顺序：`types.ts` → 8 个 feature 模块 → `runtime.ts` → `acg.ts` → `generate.ts` → `load.ts` → `resolve-path.ts`/`query.ts` → 测试 → `data/default/body-shape.toml` → `mods/**`。

- [ ] **Step 3: 确认无残留**

Run: `rg -n "成年基准" src mods`
Expected: 无输出。

- [ ] **Step 4: 跑全量测试**

Run: `npm test`
Expected: 全绿（纯重命名，无行为变化）。

- [ ] **Step 5: Commit**

```bash
git add -A src mods
git commit -m "refactor(body-shape): rename canonical adult baseline fields to canonical snapshot"
```

---

### Task 10: 文档与全量验证

**Files:**
- Modify: `docs/body-shape-system.md`
- Modify: `docs/character-schema.md`
- Modify: `docs/plugin-author-guide.md`
- Create: `docs/adr/0034-body-shape-canonical-anchor-growth-policy.md`
- Modify: `docs/README.md`（ADR 索引如需要）

- [ ] **Step 1: 更新权威手册**

`docs/body-shape-system.md`：

- 第 1 节概述改为「定型态锚定」。
- 「年龄与成长」增加：`定型年龄`、`成长模式`、`P(a) = S × f(a)/f(A)`、三模式区间表。
- 各 feature 的存储字段改为 `定型基准*`。
- 增加「成年投影是只读视图」与「可信上限 / 相关性只告警」。

`docs/character-schema.md`：`body_shape` 一行改为定型语义 + 新字段。

`docs/plugin-author-guide.md`：`body-shape` namespace 增加 `getAnchorAge/setAnchorAge/getGrowthMode/setGrowthMode/diagnose` 的签名与说明。

- [ ] **Step 2: 写 ADR-0034**

结构：背景（典型态非成年）、决策（定型锚点、三模式、支持上界 clamp、相关性 warn-only）、被否方案、后果。Status: accepted。

- [ ] **Step 3: 全量验证**

Run: `npm test`
Run: `npm run typecheck`
Run: `npm run check:boundaries`
Run: `npm run lint`
Expected: 全部 PASS。

- [ ] **Step 4: Commit**

```bash
git add docs
git commit -m "docs(body-shape): document canonical-state anchoring and growth policy"
```

---

## Self-Review

**Spec coverage:**

| Spec 章节 | 任务 |
|---|---|
| 4.1 角色字段 | Task 2 |
| 4.2 插件配置 | Task 2、7 |
| 4.3 命名迁移 | Task 9、10 |
| 5.1–5.2 公式/三模式 | Task 1、3 |
| 5.3–5.4 性质/阶段 | Task 1、3 |
| 6.1 支持上界 | Task 7 |
| 6.2 角色覆盖 | Task 2、7 |
| 6.3 相关性只告警 | Task 7 |
| 6.4 第二关键帧 | 记为未来扩展，不实现 |
| 7 年龄指令 | Task 2（锚点/模式不被年龄改） |
| 8 导入 | Task 8 |
| 9 条件与查询 | Task 2、7、10 |
| 10 错误与报告 | 各任务 + Task 7 |
| 11 兼容与迁移 | Task 1（默认 18 等价）+ Task 9 |
| 12 测试要点 | 各任务测试 |

**Placeholder scan:** 无 TBD/TODO；未读文件的改动以「精确表达式 + 所在函数」给出，执行时按 grep 定位。

**Type consistency:** `GrowthMode`、`GrowthPolicyConfig`、`ProjectionResult` 在 Task 1 定义，Task 2–8 只引用；`定型年龄`、`成长模式`、`成年上限` 三个字段名全程一致。
