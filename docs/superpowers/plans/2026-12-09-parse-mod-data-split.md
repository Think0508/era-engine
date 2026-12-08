# parseModData 拆分 + 数据边界校验 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 2500 行的 `parseModData` 拆成按数据类型分工的独立 loader（`mod-parse/` 目录），在 TOML 边界加一层手写 schema 校验，并收敛 `LoadedMod` 的可选字段。

**Architecture:** `src/core/mod-parse.ts` 目录化为 `src/core/mod-parse/index.ts`，只保留编排；每个数据类型一个 loader 文件，统一接口 `(rawTomlMap, mod, modName) => void`，共享 `shared.ts`（TOML 解析/合并）与 `schema.ts`（零依赖结构校验）。`mod-loader.ts` 继续 `export *` 透传，外部 import 面零变化。

**Tech Stack:** Vue 3 + TypeScript + Vite + Vitest + `@iarna/toml`；不引入任何 schema 库。

## Global Constraints

- **用户裁决（2026-12-09）**：schema 校验手写实现，零依赖（不引 zod/valibot）。
- **用户裁决（2026-12-09）**：schema 校验失败 = `errorReporter` 报 error + 跳过该条目，不中止整个 mod 加载；`meta.toml`/`[meta]` 缺失仍按现状 throw。
- 统一 loader 接口为 `(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string) => void`。spec 写的是 `(rawTomlMap, mod)`；多一个 `modName` 是因为文件路径前缀用**请求的 mod 目录名**而不是 `meta.id`（两者不一致时保持现状行为），不能从 `mod.id` 反推。
- **行为必须不变**：`npm run validate` 对现有 mod 的 error/warning 集合不变；全量测试通过；`getMod()` 产出的数据结构等价。
- 不改任何 TOML 文件格式；不把加载改成异步/流式。
- 遵守三层铁律：所有新文件都在 `src/core/`，不得 import `src/plugins/`、`src/ui/`、`mods/`；属性名不得硬编码。
- 错误必须带**文件 + 键路径 + 原因 + 建议**。注意：`@iarna/toml` 只在语法错误时给行号，schema 错误给不出行号，统一用 TOML 键路径定位（如 `attributes.体力.type`）。
- 每个任务结束：相关测试通过 + `npm run typecheck` 通过 + 提交一次；提交信息用 `refactor(mod-parse): ...` / `feat(mod-parse): ...`。
- 基线（2026-12-09 本会话验证）：`npm run typecheck` ✅；`npm run validate` 1 文件 / 2 用例 ✅；全量基线按交接规格 155 文件 / 2024 用例（5 skipped）。
- 行号均来自 2026-12-09 快照，仅作定位参考；**执行时以内容锚点为准**，前序任务会让行号漂移。
- 纯搬家步骤不重复粘贴原文（2500 行），按「内容锚点 + 目标函数签名 + 调用点替换」执行；每个搬家的验收是既有测试继续通过。

## File Structure

| 文件 | 职责 |
|---|---|
| `src/core/mod-parse/index.ts` | `parseModData` 编排（≤300 行）+ 对 `mod-loader` 的既有导出面（`finalizeCharacterData` / `fillMissingAttributes` / `collectPluginDefaultStyles`） |
| `src/core/mod-parse/shared.ts` | `parseFile`、`createLoadMerged` |
| `src/core/mod-parse/schema.ts` | 手写 schema 校验器（`S` / `validateSchema`），零依赖 |
| `src/core/mod-parse/meta.ts` | `createEmptyMod`、`loadMeta`（meta.toml / ui_text / upgrade 开关） |
| `src/core/mod-parse/attributes.ts` | `loadAttributes`（合并后校验）、`loadBindings` |
| `src/core/mod-parse/characters.ts` | 角色模板 / roster / named / npc spawns；`finalizeCharacterData`、`fillMissingAttributes`、`finalizeCharacterDefinitions` |
| `src/core/mod-parse/maps.ts` | locations / graph / layout |
| `src/core/mod-parse/world-config.ts` | move / theme / equipment / calendar |
| `src/core/mod-parse/conversations.ts` | 三类口上 + 4 类 conversation |
| `src/core/mod-parse/items.ts` | items 三层合并 + 合并后校验 + 装备引用校验 |
| `src/core/mod-parse/definitions.ts` | sets / status-effects / battle-effects / abilities / manuals / manual-tiers / manual-config / juels / ability-upgrades / relations / talents / talent-gains / gain-rules / achievements / counters |
| `src/core/mod-parse/body-shape.ts` | body-shape.toml 合并 + 校验（原 ~1440 行整体迁出） |
| `src/core/mod-parse/styles.ts` | `collectPluginDefaultStyles` + `loadStyles` |
| `src/core/mod-parse/scenes.ts` | quests/events → scenes、内嵌对话、trigger/objective、scene 引用校验 |
| `src/core/mod-parse/runtime-data.ts` | h-config / instructions / migrations / npc-ai / sleep / events |
| 各 loader 旁的 `*.test.ts` | 每个 loader 至少一个独立 describe 或独立文件 |

---

### Task 1: 目录化搬家（纯移动 + 相对 import 修正）

**Files:**
- Move: `src/core/mod-parse.ts` → `src/core/mod-parse/index.ts`
- Modify: 移动后文件顶部的相对 import（`./` → `../`）

**Interfaces:**
- Consumes: 无。
- Produces: `./mod-parse` 仍解析到 `parseModData` 等既有导出（目录 `index.ts`），`mod-loader.ts` 无需改。

- [ ] **Step 1: 建立基线**

Run:
```powershell
npm run typecheck
npm run validate
```
Expected: 两者均通过（validate：1 文件 / 2 用例）。

- [ ] **Step 2: 移动文件**

Run:
```powershell
New-Item -ItemType Directory -Force src/core/mod-parse | Out-Null
git mv src/core/mod-parse.ts src/core/mod-parse/index.ts
```

- [ ] **Step 3: 修正相对 import**

把 `src/core/mod-parse/index.ts` 顶部所有指向 core 同级文件的 `./xxx` 改成 `../xxx`（`types`、`effect-type-registry`、`template`、`entity-utils`、`error-reporter`、`data-paths`、`mod-types`、`mod-validate`）。`@iarna/toml` 不动。

- [ ] **Step 4: 验证解析路径**

Run:
```powershell
npm run typecheck
npx vitest run src/core/mod-loader.test.ts src/plugins/styles-default-layer.test.ts
```
Expected: 全部通过（后者 import `../core/mod-parse`，验证目录 index 解析）。

- [ ] **Step 5: 提交**

```powershell
git add -A src/core/mod-parse
git commit -m "refactor(mod-parse): move parser into mod-parse/ directory"
```

---

### Task 2: 手写 schema 校验器基座

**Files:**
- Create: `src/core/mod-parse/schema.ts`
- Test: `src/core/mod-parse/schema.test.ts`

**Interfaces:**
- Consumes: `errorReporter`（`../error-reporter`）。
- Produces:
  - `type Schema`、`type FieldSpec`
  - `const S`：`any/string/number/boolean/enum/array/record/object/required/optional`
  - `validateSchema(value: unknown, schema: Schema, ctx: SchemaContext): boolean`

- [ ] **Step 1: 写失败测试**

`src/core/mod-parse/schema.test.ts`：

```ts
// 单元测试：手写 schema 校验器（零依赖；只做 TOML 边界结构校验）
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { S, validateSchema } from './schema'

const CTX = { file: '/mods/x/definitions/items.toml', path: 'items.回血丹' }

beforeEach(() => errorReporter.clear())

describe('validateSchema', () => {
  it('合法值通过且零上报', () => {
    const schema = S.object({
      type: S.required(S.string()),
      use: S.optional(S.array(S.string())),
      consume: S.optional(S.boolean()),
    })
    expect(validateSchema({ type: 'consumable', use: ['self'], consume: true }, schema, CTX)).toBe(true)
    expect(errorReporter.getErrors()).toHaveLength(0)
  })

  it('缺必填字段 → error，消息含文件与键路径，带建议', () => {
    const schema = S.object({ type: S.required(S.string()) })
    expect(validateSchema({}, schema, CTX)).toBe(false)
    const [err] = errorReporter.getErrors()
    expect(err.severity).toBe('error')
    expect(err.file).toBe(CTX.file)
    expect(err.message).toContain(`${CTX.file}: 缺少必填字段 'items.回血丹.type'`)
    expect(err.suggestion).toBeTruthy()
  })

  it('类型不符 → error，实际类型写进消息', () => {
    expect(validateSchema(123, S.string(), CTX)).toBe(false)
    expect(errorReporter.getErrors()[0].message).toContain('实际是 number')
  })

  it('数组逐元素校验，路径带下标', () => {
    expect(validateSchema(['a', 2], S.array(S.string()), CTX)).toBe(false)
    expect(errorReporter.getErrors()[0].message).toContain("'items.回血丹[1]'")
  })

  it('record 逐键校验，路径带键名', () => {
    const schema = S.record(S.object({ type: S.required(S.string()) }))
    expect(validateSchema({ 好: { type: 'number' }, 坏: {} }, schema, { file: CTX.file, path: 'attributes' })).toBe(false)
    expect(errorReporter.getErrors()[0].message).toContain("'attributes.坏.type'")
  })

  it('enum 只接受声明值', () => {
    expect(validateSchema('写实', S.enum('写实', 'ACG'), CTX)).toBe(true)
    expect(validateSchema('其它', S.enum('写实', 'ACG'), CTX)).toBe(false)
  })

  it('非表值进 object → error（不抛异常）', () => {
    expect(validateSchema([], S.object({ id: S.required(S.string()) }), CTX)).toBe(false)
    expect(errorReporter.getErrors()[0].message).toContain('需要 表')
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/mod-parse/schema.test.ts`
Expected: FAIL（`./schema` 不存在）。

- [ ] **Step 3: 实现**

`src/core/mod-parse/schema.ts`：

```ts
// 手写轻量 schema 校验（工作流 D，用户裁决：零依赖，不引 zod/valibot）。
// 只做 TOML 边界处的结构校验（类型/必填/数组元素）；语义校验仍在 mod-validate.ts 与各 loader。
// 失败策略（用户裁决）：errorReporter 报 error；调用方决定跳过条目（不中止整个 mod 加载）。
import { errorReporter } from '../error-reporter'

export interface SchemaContext {
  /** rawTomlMap 的文件路径（如 /mods/test-mod/definitions/items.toml） */
  file: string
  /** TOML 键路径（如 attributes.体力.type、roster[2].id） */
  path: string
  /** 该字段的修复建议（缺省用通用建议） */
  suggestion?: string
}

export interface FieldSpec {
  schema: Schema
  required?: boolean
}

export type Schema =
  | { kind: 'any' }
  | { kind: 'string' }
  | { kind: 'number' }
  | { kind: 'boolean' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'array'; items?: Schema }
  | { kind: 'record'; values?: Schema }
  | { kind: 'object'; fields: Record<string, FieldSpec> }

export const S = {
  any: (): Schema => ({ kind: 'any' }),
  string: (): Schema => ({ kind: 'string' }),
  number: (): Schema => ({ kind: 'number' }),
  boolean: (): Schema => ({ kind: 'boolean' }),
  enum: (...values: string[]): Schema => ({ kind: 'enum', values }),
  array: (items?: Schema): Schema => ({ kind: 'array', items }),
  record: (values?: Schema): Schema => ({ kind: 'record', values }),
  object: (fields: Record<string, FieldSpec>): Schema => ({ kind: 'object', fields }),
  required: (schema: Schema): FieldSpec => ({ schema, required: true }),
  optional: (schema: Schema): FieldSpec => ({ schema }),
}

function typeName(v: unknown): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  return typeof v
}

function isTable(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function report(ctx: SchemaContext, expected: string, actual: unknown): void {
  errorReporter.report({
    source: 'mod-loader',
    severity: 'error',
    file: ctx.file,
    message: `${ctx.file}: 字段 '${ctx.path || '<根>'}' 需要 ${expected}，实际是 ${typeName(actual)}`,
    suggestion: ctx.suggestion ?? '按 docs/mod-file-guide.md 的字段表修正该字段',
  })
}

/** 校验 value 是否符合 schema；报告所有可定位的错误。返回是否全部通过。 */
export function validateSchema(value: unknown, schema: Schema, ctx: SchemaContext): boolean {
  switch (schema.kind) {
    case 'any':
      return true
    case 'string':
      if (typeof value === 'string') return true
      report(ctx, 'string', value)
      return false
    case 'number':
      if (typeof value === 'number' && Number.isFinite(value)) return true
      report(ctx, '有限 number', value)
      return false
    case 'boolean':
      if (typeof value === 'boolean') return true
      report(ctx, 'boolean', value)
      return false
    case 'enum':
      if (typeof value === 'string' && schema.values.includes(value)) return true
      report(ctx, `以下之一：${schema.values.join(' / ')}`, value)
      return false
    case 'array': {
      if (!Array.isArray(value)) {
        report(ctx, '数组', value)
        return false
      }
      let ok = true
      const items = schema.items
      if (items) {
        value.forEach((item, i) => {
          if (!validateSchema(item, items, { ...ctx, path: `${ctx.path}[${i}]` })) ok = false
        })
      }
      return ok
    }
    case 'record': {
      if (!isTable(value)) {
        report(ctx, '表（key → 值）', value)
        return false
      }
      let ok = true
      const values = schema.values
      if (values) {
        for (const [key, item] of Object.entries(value)) {
          if (!validateSchema(item, values, { ...ctx, path: ctx.path ? `${ctx.path}.${key}` : key })) ok = false
        }
      }
      return ok
    }
    case 'object': {
      if (!isTable(value)) {
        report(ctx, '表', value)
        return false
      }
      let ok = true
      for (const [key, spec] of Object.entries(schema.fields)) {
        const path = ctx.path ? `${ctx.path}.${key}` : key
        if (!(key in value)) {
          if (spec.required) {
            errorReporter.report({
              source: 'mod-loader',
              severity: 'error',
              file: ctx.file,
              message: `${ctx.file}: 缺少必填字段 '${path}'`,
              suggestion: ctx.suggestion ?? '按 docs/mod-file-guide.md 的字段表补齐该字段',
            })
            ok = false
          }
          continue
        }
        if (!validateSchema(value[key], spec.schema, { ...ctx, path })) ok = false
      }
      return ok
    }
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/core/mod-parse/schema.test.ts`
Expected: PASS（7 用例）。

- [ ] **Step 5: typecheck + 提交**

Run: `npm run typecheck`
Expected: 通过。

```powershell
git add src/core/mod-parse/schema.ts src/core/mod-parse/schema.test.ts
git commit -m "feat(mod-parse): add zero-dependency schema validator"
```

---

### Task 3: 共享解析工具 `shared.ts`

**Files:**
- Create: `src/core/mod-parse/shared.ts`
- Test: `src/core/mod-parse/shared.test.ts`
- Modify: `src/core/mod-parse/index.ts`（`parseFile` 删除，改从 `./shared` import；局部 `loadMerged` 改为 `createLoadMerged(rawTomlMap, modName)`）

**Interfaces:**
- Consumes: `@iarna/toml`、`deepMerge`。
- Produces:
  - `parseFile(path: string, raw: string): Record<string, any>`
  - `createLoadMerged(rawTomlMap: RawTomlMap, modName: string): <T>(file: string, key: string, skipDeepMerge?: boolean) => T | undefined`

- [ ] **Step 1: 写失败测试**

`src/core/mod-parse/shared.test.ts`：

```ts
// 单元测试：拆分后的共享解析工具（TOML 解析 + 插件默认层/mod 层合并）
import { describe, expect, it } from 'vitest'
import { createLoadMerged, parseFile } from './shared'

describe('parseFile', () => {
  it('合法 TOML 解析为对象', () => {
    expect(parseFile('/mods/x/a.toml', 'a = 1\n[b]\nc = "d"')).toEqual({ a: 1, b: { c: 'd' } })
  })

  it('语法错误 → 带文件路径的 Error', () => {
    expect(() => parseFile('/mods/x/broken.toml', 'broken = {')).toThrow(/TOML 解析失败：\/mods\/x\/broken\.toml/)
  })
})

describe('createLoadMerged', () => {
  it('插件默认层 + mod 定义层：同名键 deepMerge，mod 覆盖', () => {
    const loadMerged = createLoadMerged({
      '/src/plugins/p/data/default/talents.toml': '[talents."甲"]\nname = "插件甲"\nrank = 1\n',
      '/mods/x/definitions/talents.toml': '[talents."甲"]\nname = "模组甲"\n[talents."乙"]\nname = "模组乙"\n',
    }, 'x')
    expect(loadMerged('talents.toml', 'talents')).toEqual({
      甲: { name: '模组甲', rank: 1 },
      乙: { name: '模组乙' },
    })
  })

  it('skipDeepMerge：后读文件整体替换', () => {
    const loadMerged = createLoadMerged({
      '/src/plugins/p/data/default/equipment.toml': '[[slots]]\nid = "a"\n',
      '/mods/x/definitions/equipment.toml': '[[slots]]\nid = "b"\n',
    }, 'x')
    expect(loadMerged('equipment.toml', 'slots', true)).toEqual({ slots: [{ id: 'b' }] })
  })

  it('无匹配文件 → undefined', () => {
    expect(createLoadMerged({}, 'x')('nope.toml', 'nope')).toBeUndefined()
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/mod-parse/shared.test.ts`
Expected: FAIL（`./shared` 不存在）。

- [ ] **Step 3: 实现**

`src/core/mod-parse/shared.ts`：

```ts
// parseModData 拆分后的共享工具：TOML 文件解析 + 插件默认层/mod 定义层合并。
import { parse as parseTOML } from '@iarna/toml'
import { deepMerge } from '../template'
import type { RawTomlMap } from '../mod-types'

export function parseFile(path: string, raw: string): Record<string, any> {
  try {
    return parseTOML(raw) as unknown as Record<string, any>
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    throw new Error(`TOML 解析失败：${path}\n${reason}`, { cause: err })
  }
}

/** 插件默认层（Layer 1）+ mod 定义层（Layer 3）合并；同名 key deepMerge，skipDeepMerge 时后写覆盖。 */
export function createLoadMerged(rawTomlMap: RawTomlMap, modName: string) {
  return function loadMerged<T>(file: string, key: string, skipDeepMerge?: boolean): T | undefined {
    const paths = Object.keys(rawTomlMap).filter(p => p.endsWith('/' + file) || p === `/mods/${modName}/definitions/${file}`)
    if (paths.length === 0) return undefined
    let result: any = {}
    for (const path of paths) {
      const data = parseFile(path, rawTomlMap[path])
      if (skipDeepMerge) {
        result[key] = data[key] ?? result[key]
      } else {
        result = deepMerge(result, (data as any)[key] ?? {})
      }
    }
    return result as T
  }
}
```

- [ ] **Step 4: 在 index.ts 接线**

删除 `index.ts` 顶部的 `parseFile` 函数，改为 `import { createLoadMerged, parseFile } from './shared'`；删除 `parseModData` 内的局部 `function loadMerged...`，在它原来的位置之前加：

```ts
const loadMerged = createLoadMerged(rawTomlMap, modName)
```

其余调用点（`loadMerged<...>(...)`）不动。

- [ ] **Step 5: 验证**

Run:
```powershell
npx vitest run src/core/mod-parse/shared.test.ts src/core/mod-loader.test.ts
npm run typecheck
```
Expected: 全绿。

- [ ] **Step 6: 提交**

```powershell
git add src/core/mod-parse
git commit -m "refactor(mod-parse): extract shared TOML helpers"
```

---

### Task 4: 拆出 body-shape loader（最大件）

**Files:**
- Create: `src/core/mod-parse/body-shape.ts`
- Test: `src/core/mod-parse/body-shape.test.ts`
- Modify: `src/core/mod-parse/index.ts`（删除 `function loadBodyShape()` 整块与 `mod.bodyShape = loadBodyShape()`，改为调用新 loader）

**Interfaces:**
- Consumes: `parseFile`（`./shared`）、`errorReporter`（`../error-reporter`）、`RawTomlMap`/`LoadedMod`/`BodyShapeDef`/`BodyShapeTierDef`（`../mod-types`）。
- Produces: `loadBodyShape(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void`（内部给 `mod.bodyShape` 赋值）。

- [ ] **Step 1: 写失败测试**

`src/core/mod-parse/body-shape.test.ts`：

```ts
// 单元测试：body-shape loader 独立入口（合并/校验细节由 body-shape-system 既有测试覆盖）
import { describe, expect, it } from 'vitest'
import type { LoadedMod } from '../mod-types'
import { loadBodyShape } from './body-shape'

// 本 loader 只写 mod.bodyShape、不读其它字段 → 最小 fake 即可
const makeMod = (): LoadedMod => ({}) as LoadedMod

describe('loadBodyShape', () => {
  it('无 body-shape.toml → 空对象', () => {
    const mod = makeMod()
    loadBodyShape({}, mod, 'x')
    expect(mod.bodyShape).toEqual({})
  })

  it('最小身高段 → 合并且默认档保留', () => {
    const mod = makeMod()
    loadBodyShape({
      '/mods/x/definitions/body-shape.toml': [
        '[body_shape.height]',
        'default = "标准"',
        '[body_shape.height.tiers]',
        '标准 = { min = 150, max = 170 }',
        '[body_shape.height.fallback]',
        '成年基准身高 = 160',
      ].join('\n'),
    }, mod, 'x')
    expect(mod.bodyShape.height?.default).toBe('标准')
    expect(mod.bodyShape.height?.tiers?.标准).toEqual({ min: 150, max: 170 })
  })
})
```



- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/mod-parse/body-shape.test.ts`
Expected: FAIL（`./body-shape` 不存在）。

- [ ] **Step 3: 搬移**

1. 新建 `src/core/mod-parse/body-shape.ts`，头部：

```ts
// body-shape.toml 合并 + 结构/语义校验（工作流 D 从 mod-parse/index.ts 整体迁出）。
import { errorReporter } from '../error-reporter'
import type { BodyShapeDef, BodyShapeTierDef, LoadedMod, RawTomlMap } from '../mod-types'
import { parseFile } from './shared'
```

2. 把 `index.ts` 中 `function loadBodyShape(): BodyShapeDef {`（含���到 `mod.bodyShape = loadBodyShape()`（不含）之间的**整个函数**搬过来，改签名为：

```ts
export function loadBodyShape(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
```

3. 函数体最后一行 `return result` 改成 `mod.bodyShape = result`。
4. 删除 `index.ts` 里的 `mod.bodyShape = loadBodyShape()`，改成在新 loader 被调用处（原位置）写：

```ts
loadBodyShape(rawTomlMap, mod, modName)
```

5. `index.ts` 顶部加 `import { loadBodyShape } from './body-shape'`，并删除只被搬走代码使用的类型 import（`BodyShapeDef`/`BodyShapeTierDef` 等，以 typecheck 的 noUnusedLocals 为准）。

- [ ] **Step 4: 验证搬家逐位一致**

Run:
```powershell
npx vitest run src/plugins/body-shape-system src/core/mod-parse/body-shape.test.ts
npm run typecheck
```
Expected: body-shape-system 既有测试全绿；新增 2 用例绿。

- [ ] **Step 5: 提交**

```powershell
git add src/core/mod-parse
git commit -m "refactor(mod-parse): extract body-shape loader"
```

---

### Task 5: 拆出 meta / attributes / bindings

**Files:**
- Create: `src/core/mod-parse/meta.ts`、`src/core/mod-parse/attributes.ts`
- Test: `src/core/mod-parse/meta.test.ts`、`src/core/mod-parse/attributes.test.ts`
- Modify: `src/core/mod-parse/index.ts`

**Interfaces:**
- Consumes: `parseFile`、`deepMerge`、`S`/`validateSchema`、`errorReporter`。
- Produces:
  - `createEmptyMod(): LoadedMod`
  - `loadMeta(rawTomlMap, mod, modName): void`（缺 meta.toml / [meta] 仍 throw）
  - `loadAttributes(rawTomlMap, mod, modName): void`（合并后逐条校验，失败跳过）
  - `loadBindings(rawTomlMap, mod, modName): void`

- [ ] **Step 1: 写失败测试**

`src/core/mod-parse/meta.test.ts`：

```ts
// 单元测试：meta.toml → LoadedMod 基本字段 / ui_text / upgrade 开关
import { describe, expect, it } from 'vitest'
import { createEmptyMod, loadMeta } from './meta'

const META = [
  '[meta]',
  'id = "x"',
  'name = "测试模组"',
  'version = "1.2.3"',
  'starting_location = "town"',
  'upgrade_on_player_sleep = false',
  '[ui_text]',
  'save = "存档"',
  'empty = ""',
].join('\n')

describe('loadMeta', () => {
  it('meta 字段 + ui_text + upgrade 开关（空文案视为未配置）', () => {
    const mod = createEmptyMod()
    loadMeta({ '/mods/x/meta.toml': META }, mod, 'x')
    expect(mod.id).toBe('x')
    expect(mod.name).toBe('测试模组')
    expect(mod.startingLocation).toBe('town')
    expect(mod.uiTexts).toEqual({ save: '存档' })
    expect(mod.upgradeSettings).toEqual({ player_sleep: false, npc_sleep: true, npc_h_end: true })
  })

  it('缺 meta.toml → 抛错并提示 active_mod', () => {
    expect(() => loadMeta({}, createEmptyMod(), 'x')).toThrow(/active_mod/)
  })

  it('缺 [meta] 段 → 抛错并提示补 [meta]', () => {
    expect(() => loadMeta({ '/mods/x/meta.toml': '[ui_text]\na = "b"\n' }, createEmptyMod(), 'x')).toThrow(/\[meta\]/)
  })
})
```

`src/core/mod-parse/attributes.test.ts`：

```ts
// 单元测试：attributes.toml 合并后校验 + bindings.toml
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { createEmptyMod } from './meta'
import { loadAttributes, loadBindings } from './attributes'

beforeEach(() => errorReporter.clear())

describe('loadAttributes', () => {
  it('插件默认 + mod 定义合并；mod 只写 default 也合法（继承 type）', () => {
    const mod = createEmptyMod()
    loadAttributes({
      '/src/plugins/p/data/default/attributes.toml': '[attributes]\nhp = { type = "number", default = 1, category = "base" }\n',
      '/mods/x/definitions/attributes.toml': '[attributes]\nhp = { default = 2 }\n',
    }, mod, 'x')
    expect(mod.attributes.hp).toEqual({ type: 'number', default: 2, category: 'base' })
  })

  it('合并后仍缺 type → error + 跳过该属性（其余照常）', () => {
    const mod = createEmptyMod()
    loadAttributes({
      '/mods/x/definitions/attributes.toml': '[attributes]\n坏 = { default = 1 }\n好 = { type = "number", default = 1, category = "base" }\n',
    }, mod, 'x')
    expect(mod.attributes.坏).toBeUndefined()
    expect(mod.attributes.好).toBeDefined()
    const err = errorReporter.getErrors().find(e => e.severity === 'error')
    expect(err?.message).toContain('attributes.坏')
    expect(err?.file).toBe('/mods/x/definitions/attributes.toml')
  })
})

describe('loadBindings', () => {
  it('bindings.toml → mod.bindings', () => {
    const mod = createEmptyMod()
    loadBindings({ '/mods/x/bindings.toml': '[bindings.h-core]\nhp = "气血"\n' }, mod, 'x')
    expect(mod.bindings).toEqual({ 'h-core': { hp: '气血' } })
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/mod-parse/meta.test.ts src/core/mod-parse/attributes.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 `meta.ts`**

从 `index.ts` 搬出：
- 212-303 的 meta 读取 + `LoadedMod` 初始化对象 → 拆成 `createEmptyMod()`（返回初始化对象）与 `loadMeta()`（缺文件/[meta] 的 throw + meta 字段赋值）。
- `parseUiTexts` 一起搬。

骨架：

```ts
// meta.toml → LoadedMod 基本字段 + ui_text + upgrade 开关。
import type { LoadedMod, ModDependency, RawTomlMap } from '../mod-types'
import { parseFile } from './shared'

export function createEmptyMod(): LoadedMod {
  return {
    id: '',
    name: '',
    version: '',
    dependencies: [],
    upgradeSettings: { player_sleep: true, npc_sleep: true, npc_h_end: true },
    uiTexts: {},
    counterDefs: {},
    counterViews: {},
    entities: new Map(),
    locations: new Map(),
    graph: [],
    layouts: new Map(),
    bindings: {},
    theme: {},
    attributes: {},
    equipmentSlots: [],
    calendar: null,
    npcSpawns: [],
    sceneDialogue: [],
    characterDialogue: [],
    characterSpecificDialogue: new Map(),
    conversations: { character: new Map(), global: new Map(), quest: new Map(), event: new Map(), scene: new Map() },
    items: {},
    sets: [],
    statusEffects: {},
    battleEffects: {},
    juelDefs: {},
    abilities: {},
    manuals: {},
    manualTiers: {},
    manualConfig: {},
    quests: new Map(),
    scripts: new Map(),
    talentDefs: {},
    gainRules: {},
    achievements: {},
    styles: {},
    relationTypes: {},
    relationPairs: {},
    relationGroups: {},
    moveConfig: { parent_time_cost: 10, child_time_cost: 5, edge_default_time_cost: 10 },
    hConfig: {},
    instructions: [],
    aiTargets: [],
    aiBehaviors: {},
    aiWorkTypes: {},
    aiEntertainmentTypes: {},
    events: [],
    sleepConfig: {},
  }
}

function parseUiTexts(metaSection: Record<string, any>): Record<string, string> { /* 原文搬入 */ }

export function loadMeta(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  const metaPath = `/mods/${modName}/meta.toml`
  if (!(metaPath in rawTomlMap)) {
    throw new Error(`模组 '${modName}' 不存在：找不到 ${metaPath}（请检查 era-engine.config.toml 中的 active_mod 是否指向有效的模组目录）`)
  }
  const meta = parseFile(metaPath, rawTomlMap[metaPath])
  const metaSection = meta.meta
  if (!metaSection) {
    throw new Error(`${metaPath}：缺少 [meta] 段，请添加 [meta] 并包含 id、name、version 字段`)
  }
  mod.id = (metaSection.id as string) ?? ''
  mod.name = (metaSection.name as string) ?? ''
  mod.version = (metaSection.version as string) ?? ''
  mod.dependencies = (metaSection.dependencies as ModDependency[]) ?? []
  mod.startingLocation = (metaSection.starting_location as string) ?? undefined
  mod.playerCharacter = (metaSection.player_character as string) ?? undefined
  mod.title = (metaSection.title as string) ?? undefined
  mod.description = (metaSection.description as string) ?? undefined
  mod.titleImage = (metaSection.title_image as string) ?? undefined
  mod.loadingImage = (metaSection.loading_image as string) ?? undefined
  mod.loadingVideo = (metaSection.loading_video as string) ?? undefined
  mod.upgradeSettings = {
    player_sleep: (metaSection.upgrade_on_player_sleep as boolean | undefined) ?? true,
    npc_sleep: (metaSection.upgrade_on_npc_sleep as boolean | undefined) ?? true,
    npc_h_end: (metaSection.upgrade_on_npc_h_end as boolean | undefined) ?? true,
  }
  mod.uiTexts = parseUiTexts(meta)
}
```

> `counterDefs/counterViews` 在 `LoadedMod` 里是必填，初始化放 `createEmptyMod`。

- [ ] **Step 4: 实现 `attributes.ts`**

```ts
// attributes.toml（合并后逐条校验）+ bindings.toml。
import { deepMerge } from '../template'
import { S, validateSchema } from './schema'
import { parseFile } from './shared'
import type { AttributeDefinition, LoadedMod, RawTomlMap } from '../mod-types'

// 只校验结构；语义（category 命名空间等）由 character-contract 负责。
const ATTRIBUTE_SCHEMA = S.object({
  type: S.required(S.string()),
  category: S.optional(S.string()),
  default: S.optional(S.any()),
  compute: S.optional(S.string()),
  display: S.optional(S.boolean()),
  display_group: S.optional(S.string()),
  daily_reset: S.optional(S.boolean()),
  level_thresholds: S.optional(S.array(S.number())),
  sex: S.optional(S.enum('male', 'female')),
})

export function loadAttributes(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  const paths = Object.keys(rawTomlMap).filter(p =>
    p.endsWith('/attributes.toml') &&
    (p.startsWith('/src/plugins/') || p === `/mods/${modName}/definitions/attributes.toml`))
  let merged: Record<string, AttributeDefinition> = {}
  const origin = new Map<string, string>()
  for (const path of paths) {
    const data = parseFile(path, rawTomlMap[path])
    const attrs = data.attributes
    if (attrs && typeof attrs === 'object' && !Array.isArray(attrs)) {
      for (const key of Object.keys(attrs)) origin.set(key, path)
    }
    merged = deepMerge(merged, attrs ?? {}) as Record<string, AttributeDefinition>
  }
  for (const [name, def] of Object.entries(merged)) {
    const file = origin.get(name)
    if (!file) continue
    if (!validateSchema(def, ATTRIBUTE_SCHEMA, {
      file,
      path: `attributes.${name}`,
      suggestion: '属性定义至少需要 type（如 "number"）；见 docs/mod-file-guide.md §4',
    })) continue
    mod.attributes[name] = def
  }
}

export function loadBindings(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  const bindPath = `/mods/${modName}/bindings.toml`
  if (!(bindPath in rawTomlMap)) return
  const data = parseFile(bindPath, rawTomlMap[bindPath])
  mod.bindings = (data.bindings as Record<string, Record<string, string>>) ?? {}
}
```

- [ ] **Step 5: 在 index.ts 接线**

在 `parseModData` 开头：

```ts
const mod = createEmptyMod()
loadMeta(rawTomlMap, mod, modName)
loadAttributes(rawTomlMap, mod, modName)
loadBindings(rawTomlMap, mod, modName)
```

删除原来的 212-318 段。`parseUiTexts` 从 index 删除。顶部删除 `AttributeDefinition` 等不再使用的 import（以 typecheck 为准）。

- [ ] **Step 6: 验证**

Run:
```powershell
npx vitest run src/core/mod-parse src/core/mod-loader.test.ts src/core/character-contract.test.ts
npm run typecheck
npm run validate
```
Expected: 全绿；validate 仍无 error。

- [ ] **Step 7: 提交**

```powershell
git add src/core/mod-parse
git commit -m "refactor(mod-parse): extract meta and attributes loaders"
```

---

### Task 6: 拆出 characters loader

**Files:**
- Create: `src/core/mod-parse/characters.ts`
- Test: `src/core/mod-parse/characters.test.ts`
- Modify: `src/core/mod-parse/index.ts`

**Interfaces:**
- Consumes: `parseFile`、`S`/`validateSchema`、`deepMerge`、`resolveTemplate`、`errorReporter`、`ATTR`、`normalizeRelations`（`../mod-validate`）。
- Produces:
  - `loadCharacterData(rawTomlMap, mod, modName): void`（模板 + roster + named + 注册 `character` 与 `__templates_*`）
  - `loadNpcSpawns(rawTomlMap, mod, modName): void`
  - `finalizeCharacterDefinitions(mod): void`（abilities 展开 + talents 初始化 + pendingSpawns 补全）
  - `finalizeCharacterData(char, mod): void`
  - `fillMissingAttributes(char, attributes, source): number`

- [ ] **Step 1: 写失败测试**

`src/core/mod-parse/characters.test.ts`：

```ts
// 单元测试：角色加载（模板/roster/named）与边界 schema
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { createEmptyMod } from './meta'
import { loadCharacterData } from './characters'

beforeEach(() => errorReporter.clear())

describe('loadCharacterData', () => {
  it('roster 条目经模板解析后注册', () => {
    const mod = createEmptyMod()
    loadCharacterData({
      '/mods/x/templates/character/base.toml': 'name = "模板名"\nbase = { hp = 10 }\n',
      '/mods/x/characters/roster.toml': '[[roster]]\nid = "a"\ntemplate = "base"\n',
    }, mod, 'x')
    const chars = mod.entities.get('character')!
    expect(chars.get('a')?.name).toBe('模板名')
    expect((chars.get('a') as any).base.hp).toBe(10)
  })

  it('named base.toml 覆盖 roster 同名 id', () => {
    const mod = createEmptyMod()
    loadCharacterData({
      '/mods/x/characters/roster.toml': '[[roster]]\nid = "a"\nname = "roster 名"\n',
      '/mods/x/characters/named/a/base.toml': 'name = "named 名"\n',
    }, mod, 'x')
    expect(mod.entities.get('character')!.get('a')?.name).toBe('named 名')
  })

  it('roster 条目缺 id → error + 跳过（其余照常）', () => {
    const mod = createEmptyMod()
    loadCharacterData({
      '/mods/x/characters/roster.toml': '[[roster]]\nname = "无 id"\n[[roster]]\nid = "ok"\nname = "正常"\n',
    }, mod, 'x')
    const chars = mod.entities.get('character')!
    expect(chars.has('ok')).toBe(true)
    expect(chars.size).toBe(1)
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes('roster[0].id'))).toBe(true)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/mod-parse/characters.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 搬移**

1. 新建 `characters.ts`，头部 import 按需从 index 搬。
2. 搬入以下内容（保持顺序与逻辑逐字不变）：
   - `applyAttributeDefaults`（原 151-171）
   - `fillMissingAttributes`（原 173-202，导出）
   - 角色模板 + roster + named 段（原 320-397）→ 包成 `loadCharacterData`
   - `npc.toml` spawns（原 458-463）→ 包成 `loadNpcSpawns`
   - `expandCharacterAbilitiesForChar` / `expandCharacterAbilities` / `finalizeCharacterData` / `normalizeInventoryToArray` / `initializeTalentsForChar` / `initializeTalents`（原 2738-2821）
   - 原 2588-2598 的最终化段 → 包成 `finalizeCharacterDefinitions`
3. 在 roster 循环里加 schema：

```ts
const ROSTER_ENTRY_SCHEMA = S.object({
  id: S.required(S.string()),
  template: S.optional(S.string()),
  name: S.optional(S.string()),
  spawn_condition: S.optional(S.string()),
  base: S.optional(S.record(S.any())),
  params: S.optional(S.record(S.any())),
  abilities: S.optional(S.record(S.any())),
  talents: S.optional(S.record(S.any())),
  relations: S.optional(S.record(S.any())),
  equipment: S.optional(S.record(S.string())),
  inventory: S.optional(S.any()), // 数组或旧对象写法都合法（运行时归一化）
})
```

对每个 roster 条目：

```ts
if (!validateSchema(entry, ROSTER_ENTRY_SCHEMA, {
  file: rosterPath,
  path: `roster[${i}]`,
  suggestion: 'roster 条目至少需要唯一 id；字段表见 docs/mod-file-guide.md',
})) continue
```

（需要把原来的 `for (const entry of roster)` 改成带下标的 `for (const [i, entry] of roster.entries())`。）

对 named `base.toml`：

```ts
const NAMED_CHARACTER_SCHEMA = S.object({
  id: S.optional(S.string()),
  template: S.optional(S.string()),
  name: S.optional(S.string()),
  base: S.optional(S.record(S.any())),
  params: S.optional(S.record(S.any())),
  abilities: S.optional(S.record(S.any())),
  talents: S.optional(S.record(S.any())),
  relations: S.optional(S.record(S.any())),
  equipment: S.optional(S.record(S.string())),
  inventory: S.optional(S.any()),
})
```

失败 → error + `continue`（跳过该角色文件）。

4. `index.ts` 调用点：

```ts
loadCharacterData(rawTomlMap, mod, modName)
// ...（原 maps/world-config/conversations/items/definitions/body-shape/styles/scenes 顺序不变）
loadNpcSpawns(rawTomlMap, mod, modName)   // 原 npc.toml 位置
// ...
finalizeCharacterDefinitions(mod)        // 原 2588-2598 位置
```

- [ ] **Step 4: 导出面不变**

`index.ts` 顶部加：

```ts
export { finalizeCharacterData, fillMissingAttributes } from './characters'
```

（`mod-loader.ts` 的 `export *` 因此保持不变。）

- [ ] **Step 5: 验证**

Run:
```powershell
npx vitest run src/core/mod-parse/characters.test.ts src/core/character-contract.test.ts src/core/mod-loader.test.ts src/plugins/audit-i-regression.test.ts
npm run typecheck
npm run validate
```
Expected: 全绿（`audit-i-regression.test.ts` 覆盖 pendingSpawns 的 world 重建）。

- [ ] **Step 6: 提交**

```powershell
git add src/core/mod-parse
git commit -m "refactor(mod-parse): extract character loaders and finalization"
```

---

### Task 7: 拆出 maps / world-config

**Files:**
- Create: `src/core/mod-parse/maps.ts`、`src/core/mod-parse/world-config.ts`
- Test: `src/core/mod-parse/maps.test.ts`、`src/core/mod-parse/world-config.test.ts`
- Modify: `src/core/mod-parse/index.ts`

**Interfaces:**
- Produces:
  - `loadMaps(rawTomlMap, mod, modName): void`
  - `loadWorldConfig(rawTomlMap, mod, modName): void`

- [ ] **Step 1: 写失败测试**

`src/core/mod-parse/maps.test.ts`：

```ts
// 单元测试：地图数据（locations / graph / layout）加载
import { describe, expect, it } from 'vitest'
import { createEmptyMod } from './meta'
import { loadMaps } from './maps'

describe('loadMaps', () => {
  it('locations + graph 进入 LoadedMod', () => {
    const mod = createEmptyMod()
    loadMaps({
      '/mods/x/maps/locations/a.toml': '[[locations]]\nid = "a"\nname = "甲"\n',
      '/mods/x/maps/graph/g.toml': '[[edges]]\nfrom = "a"\nto = "b"\n',
    }, mod, 'x')
    expect(mod.locations.get('a')?.name).toBe('甲')
    expect(mod.graph).toEqual([{ from: 'a', to: 'b' }])
  })

  it('location 缺 id → 抛错并带文件路径', () => {
    expect(() => loadMaps({
      '/mods/x/maps/locations/bad.toml': '[[locations]]\nname = "无名"\n',
    }, createEmptyMod(), 'x')).toThrow(/bad\.toml/)
  })
})
```

`src/core/mod-parse/world-config.test.ts`：

```ts
// 单元测试：世界显示配置（move / theme / equipment / calendar）
import { describe, expect, it } from 'vitest'
import { createEmptyMod } from './meta'
import { loadWorldConfig } from './world-config'

describe('loadWorldConfig', () => {
  it('theme / equipment / calendar / move 全部落位', () => {
    const mod = createEmptyMod()
    loadWorldConfig({
      '/mods/x/theme.toml': '[colors]\nprimary = "#fff"\n',
      '/mods/x/definitions/equipment.toml': '[[slots]]\nid = "upper"\nname = "上装"\ncategory = "upper"\n',
      '/mods/x/definitions/calendar.toml': '[calendar]\nmonth_names = ["一月"]\nweekday_names = ["周一"]\n',
      '/mods/x/definitions/move.toml': '[move]\nparent_time_cost = 20\n',
    }, mod, 'x')
    expect(mod.theme.colors.primary).toBe('#fff')
    expect(mod.equipmentSlots).toEqual([{ id: 'upper', name: '上装', category: 'upper' }])
    expect(mod.calendar?.month_names).toEqual(['一月'])
    expect(mod.moveConfig.parent_time_cost).toBe(20)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/mod-parse/maps.test.ts src/core/mod-parse/world-config.test.ts`
Expected: FAIL（模块不���在）。

- [ ] **Step 3: 搬移**

`maps.ts`：把 `loadLocations`、`loadGraph`（原 98-142）与 layout 段（原 402-409）搬入：

```ts
// 地图数据：locations（平铺 + parent）/ graph 边 / 可视 layout JSON。
import type { Edge, LocationData, LoadedMod, MapLayout, RawTomlMap } from '../mod-types'
import { parseFile } from './shared'

export function loadMaps(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  mod.locations = loadLocations(rawTomlMap, modName)
  mod.graph = loadGraph(rawTomlMap, modName)
  // layout 循环原文搬入
}
// loadLocations / loadGraph 原文（不导出）
```

`world-config.ts`：把 move（原 411-413）、theme（415-421）、equipment/calendar（441-456）搬入：

```ts
// 世界显示配置：move / theme / equipment / calendar。
import type { CalendarConfig, EquipmentSlot, LoadedMod, MoveConfig, RawTomlMap } from '../mod-types'
import { createLoadMerged, parseFile } from './shared'

export function loadWorldConfig(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  // move / theme / equipment / calendar 原文
}
```

- [ ] **Step 4: index.ts 接线**

```ts
loadMaps(rawTomlMap, mod, modName)
loadWorldConfig(rawTomlMap, mod, modName)
```

删除原段。注意：原 `loadMerged` 是局部函数，Task 3 已改为 `createLoadMerged`；`world-config` 和 `definitions` 各自创建自己的 `loadMerged` 即可。

- [ ] **Step 5: 验证**

Run:
```powershell
npx vitest run src/core/mod-parse src/core/mod-loader.test.ts src/plugins/map-system
npm run typecheck
```
Expected: 全绿。

- [ ] **Step 6: 提交**

```powershell
git add src/core/mod-parse
git commit -m "refactor(mod-parse): extract map and world-config loaders"
```

---

### Task 8: 拆出 conversations loader

**Files:**
- Create: `src/core/mod-parse/conversations.ts`
- Test: `src/core/mod-parse/conversations.test.ts`
- Modify: `src/core/mod-parse/index.ts`

**Interfaces:**
- Produces: `loadConversations(rawTomlMap, mod, modName): void`

- [ ] **Step 1: 写失败测试**

```ts
// 单元测试：口上与交互式对话加载
import { describe, expect, it } from 'vitest'
import { createEmptyMod } from './meta'
import { loadConversations } from './conversations'

describe('loadConversations', () => {
  it('角色 conversation / 全局 conversation / 口上分别落位', () => {
    const mod = createEmptyMod()
    loadConversations({
      '/mods/x/characters/named/alice/conversations/greet.toml': '[[nodes]]\nid = "start"\nlines = ["你好"]\n',
      '/mods/x/conversations/global_chat.toml': '[[nodes]]\nid = "start"\nlines = ["全局"]\n',
      '/mods/x/definitions/scene-dialogue.toml': '[[scene_lines]]\nscene = "s"\ntext = "场景口上"\n',
      '/mods/x/definitions/character-dialogue.toml': '[[character_lines]]\nscene = "s"\ntext = "角色口上"\n',
    }, mod, 'x')
    expect(mod.conversations.character.get('alice')?.get('greet')?.nodes[0].lines).toEqual(['你好'])
    expect(mod.conversations.global.get('global_chat')?.nodes[0].lines).toEqual(['全局'])
    expect(mod.sceneDialogue[0].text).toBe('场景口上')
    expect(mod.characterDialogue[0].text).toBe('角色口上')
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/mod-parse/conversations.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 搬移**

把原 465-546 整体搬入 `conversations.ts`（`modSceneDialoguePath` / `modCharacterDialoguePath` / `modNamedCharactersPrefix` 的 import 一并搬），把局部 `parseConversation`、`loadDialogueForPrefix` 保持为文件内私有函数：

```ts
// 口上（scene/character/specific）与交互式对话（4 种来源）。
import type { Conversation, ConversationNode, LoadedMod, RawTomlMap, ReactiveLine } from '../mod-types'
import { modCharacterDialoguePath, modNamedCharactersPrefix, modSceneDialoguePath } from '../data-paths'
import { parseFile } from './shared'

export function loadConversations(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  // 原 465-546 原文
}
```

- [ ] **Step 4: index.ts 接线**

```ts
loadConversations(rawTomlMap, mod, modName)
```

删除原段与不再使用的 import。

- [ ] **Step 5: 验证**

Run:
```powershell
npx vitest run src/core/mod-parse/conversations.test.ts src/core/mod-loader.test.ts
npm run typecheck
```
Expected: 全绿。

- [ ] **Step 6: 提交**

```powershell
git add src/core/mod-parse
git commit -m "refactor(mod-parse): extract conversations loader"
```

---

### Task 9: 拆出 items loader

**Files:**
- Create: `src/core/mod-parse/items.ts`
- Test: `src/core/mod-parse/items.test.ts`
- Modify: `src/core/mod-parse/index.ts`

**Interfaces:**
- Produces: `loadItems(rawTomlMap, mod, modName): void`（设置 `mod.items`、`mod.modItemLayerIds`，并做装备引用校验）

- [ ] **Step 1: 写失败测试**

```ts
// 单元测试：items 三层合并 + 合并后边界校验 + 装备引用
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { createEmptyMod } from './meta'
import { loadItems } from './items'

beforeEach(() => errorReporter.clear())

describe('loadItems', () => {
  it('插件默认 + mod 覆盖合并；mod 层 id 进入 modItemLayerIds', () => {
    const mod = createEmptyMod()
    loadItems({
      '/src/plugins/p/data/default/items.toml': '[items."药"]\nname = "插件药"\ntype = "consumable"\nstackable = true\n',
      '/mods/x/definitions/items.toml': '[items."药"]\nname = "模组药"\n',
    }, mod, 'x')
    expect(mod.items['药'].name).toBe('模组药')
    expect(mod.items['药'].type).toBe('consumable')
    expect(mod.modItemLayerIds?.has('药')).toBe(true)
  })

  it('非表条目 → error + 跳过该物品，其余照常', () => {
    const mod = createEmptyMod()
    loadItems({
      '/mods/x/definitions/items.toml': '[items]\n坏 = 1\n[items."好"]\nname = "好"\ntype = "consumable"\n',
    }, mod, 'x')
    expect(mod.items['坏']).toBeUndefined()
    expect(mod.items['好']).toBeDefined()
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes('items.坏'))).toBe(true)
  })

  it('角色 equipment 引用不存在的物品 → error', () => {
    const mod = createEmptyMod()
    mod.entities.set('character', new Map([['a', { id: 'a', equipment: { upper: '不存在的衣服' } } as any]]))
    loadItems({}, mod, 'x')
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes('不存在的衣服'))).toBe(true)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/mod-parse/items.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 搬移 + 合并后校验**

1. 把原 548-651 整体搬入 `items.ts`（`loadItemDefs` 保持私有）。
2. 在合并循环里维护 `const origin = new Map<string, string>()`：每次 `result[id] = ...` 时 `origin.set(id, path)`（后写文件即最终来源，供报错定位）。
3. 把现有循环内的字段检查（body_slot/body_auto_remove、use、consume、price/level/time_cost）移到**合并完成后**的统一循环，保持同样的 severity（warning/error）与文案（文件定位改用 `origin.get(id)`）。
4. 新增 `ITEM_SCHEMA` 并在合并后校验：

```ts
const ITEM_SCHEMA = S.object({
  effects: S.optional(S.array(S.any())),
  tags: S.optional(S.array(S.string())),
  body_slot: S.optional(S.number()),
  body_auto_remove: S.optional(S.string()),
  manual_access: S.optional(S.object({
    manual: S.required(S.string()),
    cap: S.optional(S.number()),
  })),
})
```

失败时：

```ts
if (!validateSchema(def, ITEM_SCHEMA, {
  file: origin.get(id) ?? '',
  path: `items.${id}`,
  suggestion: 'effects/tags 必须是数组，body_slot 是数字；见 docs/mod-file-guide.md 物品节',
})) {
  delete result[id]
  modLayerIds.delete(id)
  continue
}
```

> `use`/`consume`/`price` 等继续走原 warning 检查（既有测试 `use = 123 → warning 且物品正常加载` 必须保持通过），不要塞进 schema。

- [ ] **Step 4: index.ts 接线**

```ts
loadItems(rawTomlMap, mod, modName)
```

删除原段。

- [ ] **Step 5: 验证**

Run:
```powershell
npx vitest run src/core/mod-parse/items.test.ts src/core/mod-loader.test.ts src/core/character-contract.test.ts
npm run typecheck
npm run validate
```
Expected: 全绿（特别是 `use 非法类型（数字）→ warning 不抛异常，物品正常加载`）。

- [ ] **Step 6: 提交**

```powershell
git add src/core/mod-parse
git commit -m "refactor(mod-parse): extract items loader with boundary schema"
```

---

### Task 10: 拆出 definitions loader（数据桶合集）

**Files:**
- Create: `src/core/mod-parse/definitions.ts`
- Test: `src/core/mod-parse/definitions.test.ts`
- Modify: `src/core/mod-parse/index.ts`

**Interfaces:**
- Produces: `loadDefinitions(rawTomlMap, mod, modName): void`

- [ ] **Step 1: 写失败测试**

```ts
// 单元测试：definitions 数据桶（能力/天赋/计数器/关系）
import { describe, expect, it } from 'vitest'
import { createEmptyMod } from './meta'
import { loadDefinitions } from './definitions'

describe('loadDefinitions', () => {
  it('abilities / talents / counters 落位', () => {
    const mod = createEmptyMod()
    loadDefinitions({
      '/mods/x/definitions/abilities.toml': '[abilities."技能甲"]\nname = "技能甲"\ntype = "active"\n',
      '/mods/x/definitions/talents.toml': '[talents."天赋甲"]\nname = "天赋甲"\n',
      '/mods/x/definitions/counters.toml': '[[counters]]\nid = "c1"\nscope = "character"\n[[views]]\nid = "v1"\n',
    }, mod, 'x')
    expect(mod.abilities['技能甲']).toBeDefined()
    expect(mod.talentDefs['天赋甲']).toBeDefined()
    expect(mod.counterDefs['character:c1']).toBeDefined()
    expect(mod.counterViews['v1']).toBeDefined()
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/mod-parse/definitions.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 搬移**

把原 653-896 整体搬入（顺序原样：sets → status-effects → battle-effects → abilities → manuals → manual-tiers/config → juels → ability-upgrades → relations（含 `validateRelations` + 角色 `normalizeRelations` 补转换）→ talents → talent-gains → gain-rules → achievements → counters）：

```ts
// definitions/ 数据桶合集：物品/能力之外的全部静态定义（sets/status/battle/abilities/
// manuals/relations/talents/gain-rules/achievements/counters），保持原加载顺序。
import { errorReporter } from '../error-reporter'
import { deepMerge } from '../template'
import { normalizeRelationGroups, normalizeRelations, validateRelations } from '../mod-validate'
import type { /* 原 index 用到的类型 */ } from '../mod-types'
import { createLoadMerged, parseFile } from './shared'

export function loadDefinitions(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  // 原 653-896 原文
}
```

- [ ] **Step 4: index.ts 接线**

```ts
loadDefinitions(rawTomlMap, mod, modName)
```

删除原段与不再使用的 import（`normalizeRelationGroups`/`normalizeRelations`/`validateRelations` 等）。

- [ ] **Step 5: 验证**

Run:
```powershell
npx vitest run src/core/mod-parse/definitions.test.ts src/core/mod-loader.test.ts src/core/relation-system.test.ts src/plugins/ability-progression
npm run typecheck
npm run validate
```
Expected: 全绿。

- [ ] **Step 6: 提交**

```powershell
git add src/core/mod-parse
git commit -m "refactor(mod-parse): extract definitions loader"
```

---

### Task 11: 拆出 styles loader

**Files:**
- Create: `src/core/mod-parse/styles.ts`
- Test: `src/core/mod-parse/styles.test.ts`
- Modify: `src/core/mod-parse/index.ts`

**Interfaces:**
- Produces:
  - `collectPluginDefaultStyles(rawTomlMap): Record<string, Record<string, any>>`（从 index 迁出，继续由 index re-export）
  - `loadStyles(rawTomlMap, mod, modName): void`

- [ ] **Step 1: 写失败测试**

```ts
// 单元测试：styles 合并（插件默认层 → mod 层覆盖）
import { describe, expect, it } from 'vitest'
import { createEmptyMod } from './meta'
import { loadStyles } from './styles'

describe('loadStyles', () => {
  it('插件默认样式 + mod 同名键整体覆盖', () => {
    const mod = createEmptyMod()
    loadStyles({
      '/src/plugins/a/data/default/talk/styles.toml': '[styles]\nnarrator = { color = "#111" }\n',
      '/mods/x/definitions/talk/styles.toml': '[styles]\nnarrator = { color = "#222", font = "楷体" }\n',
    }, mod, 'x')
    expect(mod.styles.narrator).toEqual({ color: '#222', font: '楷体' })
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/mod-parse/styles.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 搬移**

把 `collectPluginDefaultStyles`（原 55-68）与原 2347-2355 段搬入：

```ts
// styles.toml 合并：插件默认层（data/default/talk/styles.toml）→ mod 层同名键整体覆盖。
import type { LoadedMod, RawTomlMap } from '../mod-types'
import { modTalkStylesPath, PLUGIN_DEFAULT_STYLES_RE } from '../data-paths'
import { parseFile } from './shared'

export function collectPluginDefaultStyles(rawTomlMap: RawTomlMap): Record<string, Record<string, any>> { /* 原文 */ }

export function loadStyles(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void { /* 原 2347-2355 */ }
```

- [ ] **Step 4: index.ts 接线**

```ts
loadStyles(rawTomlMap, mod, modName)
```

并在 index 顶部：

```ts
export { collectPluginDefaultStyles } from './styles'
```

- [ ] **Step 5: 验证**

Run:
```powershell
npx vitest run src/core/mod-parse/styles.test.ts src/plugins/styles-default-layer.test.ts
npm run typecheck
```
Expected: 全绿。

- [ ] **Step 6: 提交**

```powershell
git add src/core/mod-parse
git commit -m "refactor(mod-parse): extract styles loader"
```

---

### Task 12: 拆出 scenes loader

**Files:**
- Create: `src/core/mod-parse/scenes.ts`
- Test: `src/core/mod-parse/scenes.test.ts`
- Modify: `src/core/mod-parse/index.ts`

**Interfaces:**
- Consumes: `parseFile`、`errorReporter`、`validateSceneSteps`（`../mod-validate`）、`parseConversationRef`/`resolveConversation`（`../mod-types`）。
- Produces: `loadScenes(rawTomlMap, mod, modName): void`

- [ ] **Step 1: 写失败测试**

```ts
// 单元测试：scene（quests/events）注册 + 内嵌对话 + 引用校验
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { createEmptyMod } from './meta'
import { loadScenes } from './scenes'

beforeEach(() => errorReporter.clear())

describe('loadScenes', () => {
  it('quest 文件注册为 scene；内嵌对话进入 conversations.scene', () => {
    const mod = createEmptyMod()
    loadScenes({
      '/mods/x/quests/main/q1.toml': [
        'id = "q1"',
        'type = "main"',
        '[[steps]]',
        'id = "s1"',
        'type = "reward"',
        '[[dialogues]]',
        'id = "d1"',
        '[[dialogues.nodes]]',
        'id = "start"',
        'lines = ["你好"]',
      ].join('\n'),
    }, mod, 'x')
    expect(mod.quests.get('q1')).toBeDefined()
    expect(mod.conversations.scene.get('q1')?.get('d1')?.nodes[0].lines).toEqual(['你好'])
  })

  it('scene id 重复 → error', () => {
    const mod = createEmptyMod()
    loadScenes({
      '/mods/x/quests/main/a.toml': 'id = "dup"\n[[steps]]\nid = "s"\ntype = "reward"\n',
      '/mods/x/quests/main/b.toml': 'id = "dup"\n[[steps]]\nid = "s"\ntype = "reward"\n',
    }, mod, 'x')
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes("Scene ID 'dup' 重复"))).toBe(true)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/mod-parse/scenes.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 搬移**

把原 2357-2586 整体搬入（scene 主循环 + triggers/dialogues 校验 + custom objective 校验 + scene 引用校验），保持 `scenePrefixes`、`sceneConversations`、`scenePaths` 为函数内局部变量：

```ts
// scenes（quests/ + events/）加载、内嵌对话收集与引用校验。
import { errorReporter } from '../error-reporter'
import { parseConversationRef, resolveConversation } from '../mod-types'
import type { Conversation, ConversationRef, LoadedMod, Quest, RawTomlMap } from '../mod-types'
import { validateSceneSteps } from '../mod-validate'
import { parseFile } from './shared'

export function loadScenes(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  // 原 2357-2586 原文
}
```

- [ ] **Step 4: index.ts 接线**

```ts
loadScenes(rawTomlMap, mod, modName)
```

删除原段。

- [ ] **Step 5: 验证**

Run:
```powershell
npx vitest run src/core/mod-parse/scenes.test.ts src/core/mod-loader.test.ts src/plugins/quest-system
npm run typecheck
npm run validate
```
Expected: 全绿。

- [ ] **Step 6: 提交**

```powershell
git add src/core/mod-parse
git commit -m "refactor(mod-parse): extract scenes loader"
```

---

### Task 13: 拆出 runtime-data loader（含 instructions schema）

**Files:**
- Create: `src/core/mod-parse/runtime-data.ts`
- Test: `src/core/mod-parse/runtime-data.test.ts`
- Modify: `src/core/mod-parse/index.ts`

**Interfaces:**
- Produces: `loadRuntimeData(rawTomlMap, mod, modName): void`（h-config / instructions + effect_blocks / migrations / npc-ai / sleep / events）

- [ ] **Step 1: 写失败测试**

```ts
// 单元测试：运行时数据桶（指令/迁移/NPC AI/睡眠/随机事件/H 配置）
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { createEmptyMod } from './meta'
import { loadRuntimeData } from './runtime-data'

beforeEach(() => errorReporter.clear())

describe('loadRuntimeData', () => {
  it('instructions + effect_blocks 落位', () => {
    const mod = createEmptyMod()
    loadRuntimeData({
      '/mods/x/definitions/instructions/a.toml': [
        '[[instructions]]',
        'id = "i1"',
        'label = "指令一"',
        '[effect_blocks.blk]',
        'type = "modify_attribute"',
      ].join('\n'),
    }, mod, 'x')
    expect(mod.instructions).toHaveLength(1)
    expect(mod.effectBlocks?.blk).toBeDefined()
  })

  it('instruction 缺 id → error + 跳过（其余照常）', () => {
    const mod = createEmptyMod()
    loadRuntimeData({
      '/mods/x/definitions/instructions/b.toml': '[[instructions]]\nlabel = "无 id"\n[[instructions]]\nid = "ok"\nlabel = "有 id"\n',
    }, mod, 'x')
    expect(mod.instructions.map(i => i.id)).toEqual(['ok'])
    expect(errorReporter.getErrors().some(e => e.severity === 'error' && e.message.includes('instructions[0].id'))).toBe(true)
  })

  it('migrations / sleep / events 平铺合并', () => {
    const mod = createEmptyMod()
    loadRuntimeData({
      '/mods/x/migrations/a.toml': '[[migrations]]\nrename = "a"\ndefault = 1\n',
      '/mods/x/definitions/sleep.toml': '[sleep]\nplan_to_wake_time = [6, 0]\n',
      '/mods/x/definitions/events/e.toml': '[[events]]\nid = "ev1"\nbehavior = "chat"\n',
    }, mod, 'x')
    expect(mod.migrations).toHaveLength(1)
    expect(mod.sleepConfig.plan_to_wake_time).toEqual([6, 0])
    expect(mod.events[0].id).toBe('ev1')
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/core/mod-parse/runtime-data.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 搬移 + instruction schema**

把原 2600-2713 整体搬入。instructions 循环里加 schema：

```ts
const INSTRUCTION_SCHEMA = S.object({
  id: S.required(S.string()),
  label: S.optional(S.string()),
  effects: S.optional(S.array(S.any())),
  modes: S.optional(S.array(S.string())),
  premises: S.optional(S.array(S.string())),
  tags: S.optional(S.array(S.string())),
  time_cost: S.optional(S.number()),
  priority: S.optional(S.number()),
  condition: S.optional(S.string()),
})
```

在 `for (const inst of instructions)` 内、`if (!inst?.id) continue` 处替换为：

```ts
if (!validateSchema(inst, INSTRUCTION_SCHEMA, {
  file: path,
  path: `instructions[${i}]`,
  suggestion: '每条指令必须有唯一 id；字段表见 docs/mod-file-guide.md 指令节',
})) continue
```

（循环改带下标。）

```ts
// 运行时数据桶：h-config / instructions + effect_blocks / migrations / npc-ai / sleep / events。
import { errorReporter } from '../error-reporter'
import { deepMerge } from '../template'
import type { /* ... */ } from '../mod-types'
import { createLoadMerged, parseFile } from './shared'
import { S, validateSchema } from './schema'

export function loadRuntimeData(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  // 原 2600-2713 原文（instructions 循环加 schema）
}
```

- [ ] **Step 4: index.ts 接线**

```ts
loadRuntimeData(rawTomlMap, mod, modName)
```

删除原段。

- [ ] **Step 5: 验证**

Run:
```powershell
npx vitest run src/core/mod-parse/runtime-data.test.ts src/core/mod-loader.test.ts src/plugins/instruction-chat.test.ts
npm run typecheck
npm run validate
```
Expected: 全绿（`instruction-chat.test.ts` 覆盖 instruction-loader 的校验路径）。

- [ ] **Step 6: 提交**

```powershell
git add src/core/mod-parse
git commit -m "refactor(mod-parse): extract runtime-data loader with instruction schema"
```

---

### Task 14: 编排收口 + 规模守护测试

**Files:**
- Modify: `src/core/mod-parse/index.ts`（只剩编排 + re-export）
- Test: `src/core/mod-parse/parse-mod-data.test.ts`

**Interfaces:**
- Consumes: 前 13 个任务的全部 loader。
- Produces: `parseModData(modName, rawTomlMap): LoadedMod`（≤300 行）。

- [ ] **Step 1: 写守护测试（先失败或先通过均可，取决于当前行数）**

`src/core/mod-parse/parse-mod-data.test.ts`：

```ts
// 编排规模守护：parseModData 只做编排，具体解析在各 loader。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('parseModData 编排规模', () => {
  it('parseModData 本体 ≤ 300 行', () => {
    const lines = readFileSync('src/core/mod-parse/index.ts', 'utf8').split(/\r?\n/)
    const start = lines.findIndex(l => /^export function parseModData\b/.test(l))
    expect(start).toBeGreaterThanOrEqual(0)
    const end = lines.findIndex((l, i) => i > start && l === '}')
    expect(end).toBeGreaterThan(start)
    expect(end - start + 1).toBeLessThanOrEqual(300)
  })
})
```

- [ ] **Step 2: 收口 index.ts**

目标形态（顺序与基线一致）：

```ts
// 模组数据解析入口：本文件只做编排；具体 loader 在同目录各文件。
// 依赖方向：mod-types ← mod-validate ← mod-parse/* ← mod-parse/index ← mod-loader（无环）
import type { LoadedMod, RawTomlMap } from '../mod-types'
import {
  validateAttributeMods,
  validateCharacterContract,
  validateAbilityUpgrades,
  validateAbilityXpGrowth,
  validateLocations,
  validateManualDefs,
  validateTalents,
} from '../mod-validate'
import { createEmptyMod, loadMeta } from './meta'
import { loadAttributes, loadBindings } from './attributes'
import { loadCharacterData, loadNpcSpawns, finalizeCharacterDefinitions } from './characters'
import { loadMaps } from './maps'
import { loadWorldConfig } from './world-config'
import { loadConversations } from './conversations'
import { loadItems } from './items'
import { loadDefinitions } from './definitions'
import { loadBodyShape } from './body-shape'
import { loadStyles } from './styles'
import { loadScenes } from './scenes'
import { loadRuntimeData } from './runtime-data'

export { finalizeCharacterData, fillMissingAttributes } from './characters'
export { collectPluginDefaultStyles } from './styles'

export function parseModData(modName: string, rawTomlMap: RawTomlMap): LoadedMod {
  const mod = createEmptyMod()
  loadMeta(rawTomlMap, mod, modName)
  loadAttributes(rawTomlMap, mod, modName)
  loadBindings(rawTomlMap, mod, modName)
  loadCharacterData(rawTomlMap, mod, modName)
  loadMaps(rawTomlMap, mod, modName)
  loadWorldConfig(rawTomlMap, mod, modName)
  loadNpcSpawns(rawTomlMap, mod, modName)
  loadConversations(rawTomlMap, mod, modName)
  loadItems(rawTomlMap, mod, modName)
  loadDefinitions(rawTomlMap, mod, modName)
  loadBodyShape(rawTomlMap, mod, modName)
  validateAbilityUpgrades(mod, modName)
  validateAbilityXpGrowth(mod)
  loadStyles(rawTomlMap, mod, modName)
  loadScenes(rawTomlMap, mod, modName)
  finalizeCharacterDefinitions(mod)
  loadRuntimeData(rawTomlMap, mod, modName)
  validateLocations(mod, modName)
  validateTalents(mod, modName)
  validateAttributeMods(mod)
  validateManualDefs(mod)
  validateCharacterContract(mod, modName)
  return mod
}
```

> 与基线的唯一顺序差异：`npc.toml` 的 spawn 列表在 maps/world-config 之后、conversations 之前加载（原来是 characters 之后）。它是纯赋值，无加载期依赖；如审查要求严格同序，可把 `loadNpcSpawns` 调用挪回 `loadCharacterData` 之后。

- [ ] **Step 3: 验证**

Run:
```powershell
npx vitest run src/core/mod-parse/parse-mod-data.test.ts
npm run typecheck
npm run validate
```
Expected: 守护测试通过（函数 ≤300 行），typecheck/validate 绿。

- [ ] **Step 4: 提交**

```powershell
git add src/core/mod-parse
git commit -m "refactor(mod-parse): reduce parseModData to orchestration"
```

---

### Task 15: 收敛 LoadedMod 可选字段

**Files:**
- Modify: `src/core/mod-types.ts`（LoadedMod）
- Modify: `src/core/mod-parse/meta.ts`（createEmptyMod 初始化）
- Modify: `src/core/mod-parse/index.ts`（若 `bodyShape` 等赋值点需要调整）
- Test: `src/core/mod-loader.test.ts` 既有断言 + `npm run typecheck`

**Interfaces:**
- Produces: `LoadedMod` 中 `bodyShape` / `effectBlocks` / `modItemLayerIds` / `migrations` 变为必填；`pendingSpawns` 与 meta 展示字段保持可选。

- [ ] **Step 1: 先加类型断言测试（失败）**

在 `src/core/mod-loader.test.ts` 的 `describe('parseModData')` 内加：

```ts
it('LoadedMod 的默认桶始终存在（不再用可选字段表达“总是有默认值”）', () => {
  const mod = parseModData('test-mod', rawTomlMap)
  expect(mod.bodyShape).toBeDefined()
  expect(mod.effectBlocks).toBeDefined()
  expect(mod.modItemLayerIds).toBeInstanceOf(Set)
  expect(mod.migrations).toBeDefined()
})
```

Run: `npx vitest run src/core/mod-loader.test.ts -t "默认桶始终存在"`
Expected: 现在也通过（运行时已赋值）——本测试是回归锁，真正的失败来自下一步的类型改动。

- [ ] **Step 2: 改类型**

`src/core/mod-types.ts`（LoadedMod）：

```ts
bodyShape: BodyShapeDef
...
effectBlocks: Record<string, Effect>
...
modItemLayerIds: Set<string>
migrations: MigrationStep[]
```

保留 `pendingSpawns?: PendingSpawn[]`（spawn-system 运行时会 `delete`，属真正的“可能缺失”）。

- [ ] **Step 3: 初始化**

`createEmptyMod()` 增加：

```ts
bodyShape: {},
effectBlocks: {},
modItemLayerIds: new Set(),
migrations: [],
```

- [ ] **Step 4: 清理已死的防御分支**

- `src/core/mod-validate.ts` `revalidateItemUses`：`const modLayerIds = mod.modItemLayerIds; if (!modLayerIds) return` → 删掉 `if (!modLayerIds) return`。
- `src/core/instruction-loader.ts:64`：`const blocks = mod.effectBlocks ?? {}` → `const blocks = mod.effectBlocks`。
- 其余 `?.`/`??` 若是对 `modLoader.getMod()` 可空的防御，保留。

- [ ] **Step 5: 验证**

Run:
```powershell
npm run typecheck
npx vitest run src/core src/plugins/body-shape-system
```
Expected: 全绿。

- [ ] **Step 6: 提交**

```powershell
git add src/core/mod-types.ts src/core/mod-parse src/core/mod-validate.ts src/core/instruction-loader.ts src/core/mod-loader.test.ts
git commit -m "refactor(mod-types): make always-defaulted LoadedMod fields required"
```

---

### Task 16: 数据所有权边界（消除 INEFFECTIVE_DYNAMIC_IMPORT）

**Files:**
- Modify: `src/core/data-paths.ts`（SELF_LOADED_DATA_DIRS）
- Test: `src/core/mod-loader.test.ts`（扩展 B1 回归测试）

**Interfaces:**
- Produces: mod-loader 的 glob 不再消费插件自加载的 TOML，同一模块只有 eager 一个所有者。

- [ ] **Step 1: 扩展回归测试（失败）**

在 `mod-loader.test.ts` 的 B1 测试末尾加：

```ts
// h-bondage（插件默认 + mod 层）与 h-hypnosis roleplay 由插件自己 eager glob，
// mod-loader 不得再动态 glob 同一模块（否则 INEFFECTIVE_DYNAMIC_IMPORT + raw 死内存）
expect([...cache.keys()].some(k => k.includes('/bondage/'))).toBe(false)
expect([...cache.keys()].some(k => k.includes('/h-hypnosis/data/default/roleplay.toml'))).toBe(false)
```

Run: `npx vitest run src/core/mod-loader.test.ts -t "B1"`
Expected: FAIL（当前 bondage 数据在 cache 里）。

- [ ] **Step 2: 修改登记表**

`src/core/data-paths.ts`：

```ts
/**
 * 插件自加载 TOML（mod-loader 跳过）：
 * - talk-common：168 文件 / 73MB 口上数据
 * - bondage/types.toml：h-bondage 插件 eager glob（插件默认 + mod 层）
 * - h-hypnosis roleplay.toml：h-hypnosis 插件 eager glob
 * 这些文件 parseModData 不消费；留在 mod-loader glob 里只会造成同一模块
 * eager+dynamic 双所有权（INEFFECTIVE_DYNAMIC_IMPORT）与 raw 字符串死内存。
 */
export const SELF_LOADED_DATA_DIRS = [
  '/talk-common/',
  '/bondage/',
  '/h-hypnosis/data/default/roleplay.toml',
]
```

- [ ] **Step 3: 验证**

Run:
```powershell
npx vitest run src/core/mod-loader.test.ts -t "B1"
npm run build 2>&1 | Select-String -Pattern "INEFFECTIVE_DYNAMIC_IMPORT|built in|error"
```
Expected: B1 通过；build 输出中 `INEFFECTIVE_DYNAMIC_IMPORT` 出现 0 次。

- [ ] **Step 4: 全量测试**

Run: `npm test`
Expected: 全绿（bondage/hypnosis 插件测试自己加载数据，不受影响）。

- [ ] **Step 5: 提交**

```powershell
git add src/core/data-paths.ts src/core/mod-loader.test.ts
git commit -m "fix(mod-loader): give plugin-owned TOML a single owner"
```

---

### Task 17: 文档同步 + 最终验证

**Files:**
- Modify: `docs/developer-handbook.md`（模块表 + 数据加载技术实现）
- Modify: `docs/mod-file-guide.md`（“怎么用”里的校验说明）
- Modify: `docs/superpowers/specs/2026-12-08-remaining-structural-work.md`（状态表 D → 已完成）

- [ ] **Step 1: 更新 developer-handbook**

- 模块表 `mod-loader | core/mod-loader.ts` 一行改为同时指出 `core/mod-parse/`（编排 + 各 loader）。
- 在「数据加载技术实现」附近加一段：

```md
### 数据边界校验（mod-parse）

`src/core/mod-parse/index.ts` 只做编排；每个数据类型一个 loader：
`meta / attributes / characters / maps / world-config / conversations / items / definitions /
body-shape / styles / scenes / runtime-data`，共享 `shared.ts`（TOML 解析与三层合并）与
`schema.ts`（手写零依赖结构校验）。

边界校验只检查 TOML 结构（类型/必填/数组元素），语义校验仍在 `mod-validate.ts` 与各 loader。
校验失败通过 `errorReporter` 报 **文件 + TOML 键路径 + 原因 + 建议**，并跳过该条目
（不中止整个 mod 加载；`meta.toml` 缺失仍是致命错误）。注意 `@iarna/toml` 不保留键的行号，
因此 schema 错误用键路径定位，行号只出现在 TOML 语法错误里。
```

- [ ] **Step 2: 更新 mod-file-guide**

在“怎么用”第 3 步后补一句：

```md
结构错误（字段类型不对、数组写成了表等）会报 `文件 + 键路径 + 原因 + 建议` 并跳过该条目；
其余条目继续加载。修完后重跑 `npm run validate`。
```

- [ ] **Step 3: 更新交接状态**

spec 状态表：`| D parseModData 拆分 + 数据边界校验 | 已完成（2026-12-09） | 无 |`。

- [ ] **Step 4: 最终验证**

Run:
```powershell
npm run typecheck
npm run check:boundaries
npm run validate
npm test
npm run build
```
Expected: 全部通过；build 无 `INEFFECTIVE_DYNAMIC_IMPORT`。

- [ ] **Step 5: 提交**

```powershell
git add docs
git commit -m "docs(mod-parse): document parser split and boundary schema"
```

---

## 执行顺序说明

按任务编号顺序执行。Task 16（数据所有权）只碰 `data-paths.ts` 与 `mod-loader.test.ts`，在 Task 14 之后任意时刻做都可以，但放在最后便于一次性跑 build。

每个任务结束时仓库必须可 typecheck、相关测试全绿。

## 完成标准（对照 spec D）

- [ ] `parseModData` 本体 ≤ 300 行（Task 14 守护测试）。
- [ ] 每个 loader 有独立测试文件（File Structure 表）。
- [ ] attributes / characters / items / instructions 四类走 schema 校验（Task 5/6/9/13）。
- [ ] `npm run validate` 对现有 mod 的 error/warning 集合不变。
- [ ] 手写 validator，零新依赖（用户裁决）。
- [ ] schema 失败 = error + 跳过条目（用户裁决）。
- [ ] `LoadedMod` 可选字段收敛（Task 15）。
- [ ] `npm run build` 无 `INEFFECTIVE_DYNAMIC_IMPORT`（Task 16）。
- [ ] `docs/developer-handbook.md` / `docs/mod-file-guide.md` 同步。
