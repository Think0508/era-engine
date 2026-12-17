# Phase 2A：特质语义绑定与性取向接入实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> 本会话规则不创建 git commit；每个任务以测试与检查验收收尾。

**Goal:** 增加通用的 trait 语义角色与 mod 绑定层，并把性取向接入 stake 推断；不引入任何 NTR 专用角色字段。

**Architecture:** 新增无依赖的 `trait-system`：`trait.toml` 定义语义角色与取值范围，mod 通过 `bindings.toml` 的 `[bindings.trait-system]` 把角色绑到实际属性；API `trait.get` 返回规范化值或 `null`（未知/未绑定）。`character-system` 增加 `getSex`。`stake-system` 依赖 `trait-system`，用 `same_sex_orientation` 与双方性别计算 `orientationFactor`，只缩放由好感/情欲推导的 stake，不影响显式关系类型下限。

**Tech Stack:** TypeScript / Vitest / @iarna/toml，现有 definition-registry、binding-resolver、plugin API。

## Global Constraints

- 三层单向依赖；`trait-system` 不依赖任何插件；`stake-system` 只新增依赖 `trait-system`。
- 插件代码禁止硬编码中文属性名；语义角色名可以写在代码/数据中，实际属性名只通过 `bindings.toml` 绑定。
- 缺失绑定/缺失角色属性返回 `null`，不能默认成 0 或 50 当作确定事实。
- 非法角色定义、非法绑定值必须明确报错。
- 不引入 NTR 字段；不写角色卡、不存 stake。
- 本阶段不实现个体值全部字段，只建立绑定接口并用测试属性验证。
- Windows：写文件用 write/edit；测试用 `npx vitest run <file>`；检查用 `npm run check:api`、`npm run check:boundaries`。

## File Structure

**修改**
- `src/plugins/character-system/index.ts` — 新增 `getSex` API。
- `src/plugins/character-system/relation-api.test.ts` — 覆盖 `getSex`。
- `src/plugins/stake-system/plugin.toml` — 增加 `trait-system` 依赖。
- `src/plugins/stake-system/derive.ts` — 加入 `orientationFactor` 输入。
- `src/plugins/stake-system/index.ts` — 读取 trait 与性别，计算因子。
- `src/plugins/stake-system/stake-system.test.ts` — 扩展因子/显式类型测试。
- `docs/plugin-author-guide.md` — 增加 `character.getSex`、`trait` API 文档与 trait 绑定说明。
- `docs/ownership.md` — trait 定义 loader。
- `docs/README.md` — trait 手册入口。
- `docs/stake-system.md` — 性取向因子说明。
- `docs/ntr-system.md` — 若需要，说明 stake 因子来源。

**新建**
- `docs/trait-system.md`
- `src/plugins/trait-system/plugin.toml`
- `src/plugins/trait-system/types.ts`
- `src/plugins/trait-system/load.ts`
- `src/plugins/trait-system/index.ts`
- `src/plugins/trait-system/data/default/trait.toml`
- `src/plugins/trait-system/trait-system.test.ts`

---

### Task 1: `character.getSex`

**Files:**
- Modify: `src/plugins/character-system/index.ts`
- Test: `src/plugins/character-system/relation-api.test.ts`

**Interfaces:**
- Produces: `character.getSex(charId) → number`（0 未知 / 1 男 / 2 女；缺省 0）。

- [ ] **Step 1: 在 `relation-api.test.ts` 写失败测试**

在现有 `describe` 内追加：

```ts
it('getSex 读取 base 性别，缺省返回 0', () => {
  const a = entitySystem.get('character', 'a') as any
  a.base = { '性别': 2 }
  expect(api.getSex('a')).toBe(2)
  expect(api.getSex('missing')).toBe(0)
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run src/plugins/character-system/relation-api.test.ts`
Expected: FAIL，`api.getSex is not a function`。

- [ ] **Step 3: 在 `index.ts` 的 `getRelations` 后新增**

```ts
getSex: (charId: string): number => {
  const char = entitySystem.get<CharacterEntity>('character', charId)
  return char?.base?.[ATTR.SEX] ?? 0
},
```

- [ ] **Step 4: 运行测试**

Run: `npx vitest run src/plugins/character-system/relation-api.test.ts`
Expected: PASS。

---

### Task 2: `trait-system`

**Files:**
- Create: `src/plugins/trait-system/plugin.toml`
- Create: `src/plugins/trait-system/types.ts`
- Create: `src/plugins/trait-system/load.ts`
- Create: `src/plugins/trait-system/index.ts`
- Create: `src/plugins/trait-system/data/default/trait.toml`
- Test: `src/plugins/trait-system/trait-system.test.ts`

**Interfaces:**
- Produces: API `trait.get(charId, role) → number | null`、`trait.listRoles() → string[]`、`trait.getAll(charId) → Record<string, number | null>`。
- Consumes: `bindingResolver.getForPlugin('trait-system', charId, role)`（实际属性由 `bindings.toml` 提供）。
- Produces: definition type `trait`，`trait.toml` 的 `[roles.<id>] = { min, max }`。

- [ ] **Step 1: 写 `types.ts`**

```ts
export interface TraitRoleDef {
  min: number
  max: number
}

export interface TraitDefinitions {
  roles: Record<string, TraitRoleDef>
}
```

- [ ] **Step 2: 写 `data/default/trait.toml`**

```toml
# trait-system 默认语义角色（mod 可在 definitions/trait.toml 覆盖/增补）
# 实际属性由 mods/<mod>/bindings.toml 的 [bindings.trait-system] 绑定
[roles.same_sex_orientation]
min = 0
max = 100

[roles.perversion]
min = 0
max = 100

[roles.shame]
min = -100
max = 100

[roles.self_esteem]
min = 0
max = 100

[roles.resolve]
min = -100
max = 100

[roles.morality]
min = -100
max = 100

[roles.chastity]
min = -100
max = 100

[roles.self_control]
min = 0
max = 100

[roles.observation]
min = 0
max = 100

[roles.playfulness]
min = 0
max = 100

[roles.self_destruction]
min = 0
max = 100
```

- [ ] **Step 3: 写 `load.ts`**

```ts
import { createLoadMerged } from '../../core/mod-parse/shared'
import { getDefinition } from '../../core/definition-registry'
import type { RawTomlMap } from '../../core/mod-types'
import type { TraitDefinitions, TraitRoleDef } from './types'

export function loadTraitDefinitions(rawTomlMap: RawTomlMap, modName: string): TraitDefinitions {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const roles = loadMerged<Record<string, TraitRoleDef>>('trait.toml', 'roles') ?? {}
  for (const [role, def] of Object.entries(roles)) {
    if (!def || typeof def.min !== 'number' || typeof def.max !== 'number'
      || !Number.isFinite(def.min) || !Number.isFinite(def.max) || def.min > def.max) {
      throw new Error(`trait.toml: roles."${role}" 的 min/max 非法（需有限数字且 min <= max）`)
    }
  }
  return { roles }
}

export function getTraitDefinitions(): TraitDefinitions {
  const defs = getDefinition<TraitDefinitions>('trait')
  if (!defs) throw new Error('trait 定义尚未加载（缺少 trait.toml）')
  return defs
}
```

- [ ] **Step 4: 写 `index.ts`**

```ts
import type { PluginContext } from '../../core/types'
import { bindingResolver } from '../../core/binding-resolver'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { getTraitDefinitions, loadTraitDefinitions } from './load'

function readTrait(charId: string, role: string): number | null {
  const def = getTraitDefinitions().roles[role]
  if (!def) throw new Error(`trait: 未定义语义角色 '${role}'`)

  const raw = bindingResolver.getForPlugin('trait-system', charId, role)
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new Error(`trait: 角色 '${charId}' 的 '${role}' 绑定值不是有限数字`)
  }
  return Math.min(def.max, Math.max(def.min, raw))
}

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'trait',
    owner: 'trait-system',
    load: (raw, _mod, modName) => loadTraitDefinitions(raw, modName),
  })
}

export function onEnable(ctx: PluginContext): void {
  ctx.api.register('trait', {
    get: (charId: string, role: string): number | null => readTrait(charId, role),
    listRoles: (): string[] => Object.keys(getTraitDefinitions().roles),
    getAll: (charId: string): Record<string, number | null> => {
      const result: Record<string, number | null> = {}
      for (const role of Object.keys(getTraitDefinitions().roles)) {
        result[role] = readTrait(charId, role)
      }
      return result
    },
  })
}
```

- [ ] **Step 5: 写 `plugin.toml`**

```toml
[meta]
id = "trait-system"
name = "特质语义角色与绑定"
version = "1.0.0"
description = "把通用语义角色绑定到 mod 角色属性；不存角色数据、不定义玩法"
```

- [ ] **Step 6: 写测试**

```ts
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bindingResolver } from '../../core/binding-resolver'
import { entitySystem } from '../../core/entity-system'
import { putDefinition } from '../../core/definition-registry'
import { loadTraitDefinitions } from './load'
import { onEnable } from './index'

function loadDefaults() {
  const raw = readFileSync('src/plugins/trait-system/data/default/trait.toml', 'utf8')
  return loadTraitDefinitions({
    '/src/plugins/trait-system/data/default/trait.toml': raw,
  }, 'x')
}

describe('trait-system', () => {
  let api: any

  beforeEach(() => {
    entitySystem.clear()
    bindingResolver.loadBindings({
      'trait-system': {
        same_sex_orientation: '同性倾向',
        shame: '羞耻心',
      },
    })
    entitySystem.register('character', 'a', {
      id: 'a',
      base: { '同性倾向': 75, '羞耻心': 120 },
    })
    putDefinition('trait', loadDefaults())
    onEnable({
      api: { register: (ns: string, methods: any) => { if (ns === 'trait') api = methods } },
    } as any)
  })

  afterEach(() => bindingResolver.loadBindings({}))

  it('绑定存在：读取并钳制到角色范围', () => {
    expect(api.get('a', 'same_sex_orientation')).toBe(75)
    expect(api.get('a', 'shame')).toBe(100)
  })

  it('未绑定角色返回 null，不伪造 50', () => {
    expect(api.get('a', 'perversion')).toBeNull()
    expect(api.getAll('a').same_sex_orientation).toBe(75)
    expect(api.getAll('a').perversion).toBeNull()
  })

  it('未知角色语义抛错', () => {
    expect(() => api.get('a', 'nope')).toThrow('未定义语义角色')
  })

  it('非数字绑定值抛错', () => {
    entitySystem.get('character', 'a')!.base!['羞耻心'] = 'bad'
    expect(() => api.get('a', 'shame')).toThrow('不是有限数字')
  })

  it('listRoles 包含默认角色', () => {
    expect(api.listRoles()).toContain('same_sex_orientation')
    expect(api.listRoles()).toContain('perversion')
  })
})
```

- [ ] **Step 7: 运行测试**

Run: `npx vitest run src/plugins/trait-system/trait-system.test.ts`
Expected: PASS。

---

### Task 3: stake 接入性取向因子

**Files:**
- Modify: `src/plugins/stake-system/plugin.toml`
- Modify: `src/plugins/stake-system/derive.ts`
- Modify: `src/plugins/stake-system/index.ts`
- Modify: `src/plugins/stake-system/stake-system.test.ts`

**Interfaces:**
- Consumes: `trait.get(charId, 'same_sex_orientation')`、`character.getSex`。
- Produces: `deriveStake(relations, defs, { orientationFactor? })`；`orientationFactor` 缺省 100。
- 行为：因子只缩放由好感/情欲推导的 `baseRomantic` / `baseSexual`；显式关系类型的最低值不变。

- [ ] **Step 1: 在 `derive.ts` 增加 options**

```ts
import type { StakeDefinitions, StakeProfile } from './types'

export interface StakeOptions {
  orientationFactor?: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function deriveStake(
  relations: Record<string, number>,
  defs: StakeDefinitions,
  options: StakeOptions = {},
): StakeProfile {
  const rawFactor = options.orientationFactor ?? 100
  const factor = Number.isFinite(rawFactor) ? clamp(rawFactor, 0, 100) : 100
  // ... 保留现有读取与关系匹配逻辑 ...

  const bothThresholds = affection >= P && desire >= D
  const baseRomantic = bothThresholds
    ? Math.round(((affection + desire) / 2) * factor / 100)
    : 0
  const baseSexual = desire >= D ? Math.round(desire * factor / 100) : 0

  // 现有 romantic/sexual 计算保持：关系类型下限 max(P/D, base) 不受因子影响
  // evidence 追加 factor < 100 时：
  // ...(factor < 100 ? [`orientation:${factor}`] : []),
}
```

实现时保留原函数全部逻辑，只把 `baseRomantic`/`baseSexual` 改成上面的算法，并追加 evidence。

- [ ] **Step 2: `index.ts` 读取 trait 与性别**

在依赖类型中增加：

```ts
interface TraitApi {
  get: (charId: string, role: string) => number | null
}

interface CharacterApi {
  getRelations: (charId: string, targetId: string) => Record<string, number>
  getSex: (charId: string) => number
}
```

`onEnable` 增加：

```ts
const trait = ctx.api.bindSync<TraitApi>('trait')

const orientationFactor = (charId: string, targetId: string): number => {
  const orientation = trait.get(charId, 'same_sex_orientation')
  if (orientation === null) return 100
  const fromSex = character.getSex(charId)
  const toSex = character.getSex(targetId)
  if (fromSex === 0 || toSex === 0) return 100
  return fromSex === toSex ? orientation : 100 - orientation
}

ctx.api.register('stake', {
  get: (charId: string, targetId: string): StakeProfile =>
    deriveStake(character.getRelations(charId, targetId), getStakeDefinitions(), {
      orientationFactor: orientationFactor(charId, targetId),
    }),
})
```

- [ ] **Step 3: `plugin.toml` 增加依赖**

```toml
dependencies = [
  { plugin = "character-system", version = "^1.0.0" },
  { plugin = "trait-system", version = "^1.0.0" },
]
```

- [ ] **Step 4: 扩展测试**

在 `stake-system.test.ts` 增加：

```ts
it('orientationFactor 缩放无类型推断 base；显式夫妻下限不变', () => {
  const inferred = deriveStake({ '好感度': 70, '情欲度': 60 }, defs, { orientationFactor: 50 })
  expect(inferred.romantic).toBe(33)
  expect(inferred.sexual).toBe(30)
  expect(inferred.evidence).toContain('orientation:50')

  const spouse = deriveStake({ '好感度': 50, '情欲度': 10, '夫妻': 1 }, defs, { orientationFactor: 0 })
  expect(spouse.partner).toBe(100)
  expect(spouse.romantic).toBe(40)
})
```

更新 API 测试的 mock，新增 `getSex` 与 `trait` namespace，并断言同/异性因子：

```ts
onEnable({
  api: {
    bindSync: (ns: string) => ns === 'character'
      ? { getRelations: () => ({ '好感度': 70, '情欲度': 60 }), getSex: (id: string) => id === 'a' ? 1 : 1 }
      : { get: () => 20 },
    register: (ns: string, methods: any) => { if (ns === 'stake') api = methods },
  },
} as any)
expect(api.get('a', 'b').romantic).toBe(13)
```

- [ ] **Step 5: 运行测试**

Run: `npx vitest run src/plugins/stake-system/stake-system.test.ts`
Expected: PASS。

---

### Task 4: 文档与验证

**Files:**
- Create: `docs/trait-system.md`
- Modify: `docs/plugin-author-guide.md`
- Modify: `docs/README.md`
- Modify: `docs/ownership.md`
- Modify: `docs/stake-system.md`

- [ ] **Step 1: 写 `docs/trait-system.md`**

包含：

- 定位：通用语义角色 → mod 实际属性；不存角色数据、不定义玩法。
- `trait.toml` 角色定义格式（`[roles.<id>] = { min, max }`）与默认角色列表。
- `bindings.toml` 绑定格式示例：

```toml
[bindings.trait-system]
same_sex_orientation = "同性倾向"
shame = "羞耻心"
```

- API：`trait.get`、`trait.listRoles`、`trait.getAll`；缺失绑定返回 `null`；非法值/未知角色抛错。
- 不硬编码中文属性名；`same_sex_orientation` 的语义约定（0-100，越高同性吸引越强）。
- Phase 2A 范围：只建立绑定接口与 stake 性取向；个体值/事件/评价仍未实现。

- [ ] **Step 2: 更新 `docs/plugin-author-guide.md`**

- character API 增加 `getSex` 一行。
- 新增 `#### trait — 特质语义绑定（trait-system）`，列出 3 个 API。
- stake 段补充性取向因子说明，链接 `docs/trait-system.md`。
- 更新 `docs/README.md` 角色、属性与关系区增加 trait-system 条目。
- `docs/ownership.md` 的 definition loader 列表增加 `trait`（owner trait-system）。
- `docs/stake-system.md` 的推导公式/API 补充 `orientationFactor` 与显式关系类型不受缩放。

- [ ] **Step 3: 运行检查**

```bash
npx vitest run src/plugins/character-system/relation-api.test.ts src/plugins/trait-system/trait-system.test.ts src/plugins/stake-system/stake-system.test.ts
npm run check:api
npm run check:boundaries
npm run typecheck
```

Expected: 全部 PASS；如 `typecheck` 只报既有 `src/main.ts ./App.vue` 类问题，记录并区分。
