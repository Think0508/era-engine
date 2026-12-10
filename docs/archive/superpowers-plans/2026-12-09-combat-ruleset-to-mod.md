# 战斗规则集下沉 mod 层 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把武侠战斗规则集（combat-wuxia）从引擎插件层整体迁入 `mods/武侠/plugins/combat-wuxia/`，打通 mod 专属插件的发现/加载，让 `src/plugins/` 只保留通用战斗管线 combat-base。

**Architecture:** `combat-base` 继续提供与题材无关的战斗管线（相位、效果区、钩子/动作/施加器/通道注册表）。`combat-wuxia` 的代码、测试、武侠属性与战斗效果数据整体归 武侠 mod：代码作为 mod 插件（`extends = "combat-base"`），数据放 `mods/武侠/definitions/`（Layer 3）。`plugin-discovery.ts` 用 lazy glob 按 active mod 过滤出该 mod 的插件源码，`main.ts` 与测试基座共用同一条加载路径。`test-mod` 保持为引擎测试 fixture，不加载武侠规则集。

**Tech Stack:** Vue 3 + TypeScript + Vite 8 + Vitest 4 + `@iarna/toml`。

## 设计决议

- **测试加载方式（用户 2026-12-09 裁定）**：combat-wuxia 的测试跟着 武侠 mod 走；集成测试用 `bootTestPlugins('武侠')` 启动。`test-mod` 不加载武侠规则集，这正好成为“其它 mod 不启用就不加载”的反向断言。
- **test-mod 去留**：本工作流不删除 test-mod。它是引擎层的通用 fixture（大量引擎测试默认 `bootTestPlugins('test-mod')`），而 武侠 mod 是真实内容 mod；把两者合并会让引擎测试耦合具体 mod。留待以后单独评估。
- **数据归属**：武侠属性与战斗效果条目是 mod 内容，迁到 `mods/武侠/definitions/attributes.toml` 与 `mods/武侠/definitions/battle-effects.toml`（Layer 3），不再留在插件默认层。
- **mod 插件加载**：只加载 active mod 的插件；其它 mod 的插件 TOML/模块保持 lazy，不进入 PluginManager。

## Global Constraints

- 不改战斗公式、数值平衡、`battle-effects.toml` 数据格式；现有战斗断言必须逐位通过。
- 不新增兼容层；不保留 `src/plugins/combat-wuxia` 的转发壳。
- 工作区有大量未提交改动：不要回滚/重写不属于 G 的改动。移动文件用 `git mv`，不要 `git add -A`；每个 commit 只包含本工作流列出的文件。
- 每改一个系统同步更新其唯一权威文档；API 文档与 `ctx.api.register()` 保持一致。
- 每个 Task 结束必须：相关测试通过 + `npm run typecheck` 通过。
- 最终验收：`npm run typecheck`、`npm test`、`npm run build`、`npm run check:catalog`、`npm run check:boundaries`、`npm run lint` 全绿；`grep combat-wuxia src/plugins` 为零。

---

### Task 1: 武侠 mod 可加载（meta / bindings / theme）

**Files:**
- Create: `mods/武侠/meta.toml`
- Create: `mods/武侠/bindings.toml`
- Create: `mods/武侠/theme.toml`
- Test: `mods/武侠/mod-load.test.ts`

**Interfaces:**
- Consumes: `modLoader.loadMod(modName)`（`src/core/mod-loader.ts:85`）、`entitySystem.clear()`。
- Produces: `loadMod('武侠')` 成功返回 `LoadedMod`，`mod.id === '武侠'`、`mod.bindings['combat-base'].hp === '体力'`。

- [ ] **Step 1: 写失败测试**

创建 `mods/武侠/mod-load.test.ts`：

```ts
// 武侠 mod 的可加载性：meta/bindings 是最小启动契约（loadMod 找不到 meta.toml 会直接抛错）。
import { describe, it, expect, beforeEach } from 'vitest'
import { modLoader } from '../../src/core/mod-loader'
import { entitySystem } from '../../src/core/entity-system'

describe('武侠 mod 可加载', () => {
  beforeEach(() => { entitySystem.clear() })

  it('loadMod 读取 meta 与 bindings', async () => {
    const mod = await modLoader.loadMod('武侠')
    expect(mod.id).toBe('武侠')
    expect(mod.playerCharacter).toBe('player')
    expect(mod.bindings['combat-base']?.hp).toBe('体力')
    expect(mod.bindings['combat-base']?.mp).toBe('气力')
  })
})
```

- [ ] **Step 2: 运行并确认失败**

Run: `npx vitest run mods/武侠/mod-load.test.ts`
Expected: FAIL，错误信息含 `模组 '武侠' 不存在：找不到 /mods/武侠/meta.toml`。

- [ ] **Step 3: 创建 meta.toml**

```toml
# 武侠同人 ERA 模组入口。id 与目录名一致；没有 starting_location 时由加载器取第一个地点兜底。
[meta]
id = "武侠"
name = "武侠"
version = "0.1.0"
player_character = "player"
title = "武侠"
description = "武侠同人 ERA 模组"
```

- [ ] **Step 4: 创建 bindings.toml**

```toml
# 引擎通用插件需要的绑定：武侠世界沿用原生 体力/气力 命名。
[bindings.combat-base]
hp = "体力"
mp = "气力"
hp_max = "体力上限"
mp_max = "气力上限"

# 监禁系统的逃脱对抗公式需要 hp/mp（ADR confinement-0002）。
[bindings.confinement-system]
hp = "体力"
mp = "气力"
hp_max = "体力上限"
mp_max = "气力上限"

[bindings.sleep-system]
sanity = "精力"

[bindings.h-time-stop]
sanity = "精力"

# 武侠战斗规则集是 mod 插件：可选属性走绑定。
[bindings.combat-wuxia]
weapon_base = "武器基础"
```

- [ ] **Step 5: 创建 theme.toml**

```toml
[colors]
primary = "#8B5E34"
secondary = "#6B8E23"
background = "#F5F0E6"
surface = "#FFFDF7"
text = "#2B2118"
text_secondary = "#6B5D4F"
border = "#D6C7B0"
success = "#4F8A4F"
danger = "#B0413E"
warning = "#C08A2E"

[typography]
font_body = "serif"
font_title = "serif"
font_size_base = "16px"

[spacing]
radius_button = "4px"
radius_panel = "8px"
gap_small = "8px"
gap_medium = "16px"
gap_large = "32px"
```

- [ ] **Step 6: 运行并确认通过**

Run: `npx vitest run mods/武侠/mod-load.test.ts`
Expected: PASS（1 个用例）。

- [ ] **Step 7: 类型检查**

Run: `npm run typecheck`
Expected: 通过。若 `mods/**/*.ts` 尚未纳入 tsconfig，本 Task 以 vitest 通过为准，Task 2 统一纳入。

- [ ] **Step 8: Commit（只提交本 Task 文件）**

```bash
git add mods/武侠/meta.toml mods/武侠/bindings.toml mods/武侠/theme.toml mods/武侠/mod-load.test.ts
git commit -m "feat(mod): make 武侠 mod loadable"
```

---

### Task 2: 战斗规则集整体迁入 武侠 mod（代码 + 测试 + 数据）

**Files:**
- Move: `src/plugins/combat-wuxia/` → `mods/武侠/plugins/combat-wuxia/`
- Move: `mods/武侠/plugins/combat-wuxia/data/default/attributes.toml` → `mods/武侠/definitions/attributes.toml`
- Move: `mods/武侠/plugins/combat-wuxia/data/default/battle-effects.toml` → `mods/武侠/definitions/battle-effects.toml`
- Modify: `src/plugins/combat-base/formula-channels.test.ts`
- Modify: `mods/武侠/plugins/combat-wuxia/formula.test.ts`
- Modify: `mods/武侠/plugins/combat-wuxia/battle-effects.test.ts`
- Modify: `mods/武侠/plugins/combat-wuxia/combat-wuxia.test.ts`
- Modify: `mods/武侠/plugins/combat-wuxia/index.ts`
- Modify: `src/core/character-contract.test.ts:315`
- Modify: `mods/武侠/mod-load.test.ts`
- Modify: `tsconfig.app.json`
- Modify: `scripts/test-tiers.cjs`

**Interfaces:**
- Consumes: `combat-base` 的公开 API（`../../../../src/plugins/combat-base/index`）、`effect-entry`（`../../../../src/plugins/combat-base/effect-entry`）、`formula-channels`（仅测试交叉断言）。
- Produces: mod 插件 `combat-wuxia`（id 不变、API 命名空间不变）；`mod.attributes['力道']` 与 `mod.battleEffects['火毒']` 由 武侠 mod 定义层提供。

- [ ] **Step 1: 先扩展 mod-load 测试（失败）**

在 `mods/武侠/mod-load.test.ts` 的第一个用例里追加：

```ts
    // 武侠规则集数据现在属于 mod 定义层（Layer 3）
    expect(mod.attributes['力道']).toBeDefined()
    expect(mod.battleEffects['火毒']).toBeDefined()
```

Run: `npx vitest run mods/武侠/mod-load.test.ts`
Expected: FAIL（`mod.attributes['力道']` 为 undefined）。

- [ ] **Step 2: 移动插件目录（保留历史）**

```bash
git mv src/plugins/combat-wuxia mods/武侠/plugins/combat-wuxia
```

- [ ] **Step 3: 移动武侠数据到 mod 定义层**

```bash
git mv mods/武侠/plugins/combat-wuxia/data/default/attributes.toml mods/武侠/definitions/attributes.toml
git mv mods/武侠/plugins/combat-wuxia/data/default/battle-effects.toml mods/武侠/definitions/battle-effects.toml
```

若 `data/` 已空，删除空目录：`Remove-Item -Recurse mods/武侠/plugins/combat-wuxia/data`。

- [ ] **Step 4: 修正插件源码 import（index.ts）**

在 `mods/武侠/plugins/combat-wuxia/index.ts` 中：
- 所有 `'../../core/` → `'../../../../src/core/`
- `'../combat-base/effect-entry'` → `'../../../../src/plugins/combat-base/effect-entry'`
- `'./formula'` 保持不变

- [ ] **Step 5: 修正测试 import 与数据路径**

在 `mods/武侠/plugins/combat-wuxia/combat-wuxia.test.ts`：
- 所有 `'../../core/` → `'../../../../src/core/`
- `'../combat-base/index'` → `'../../../../src/plugins/combat-base/index'`

在 `mods/武侠/plugins/combat-wuxia/battle-effects.test.ts`：
- 同上两类替换
- 数据路径改为：

```ts
const DEFAULT_PATH = '/mods/武侠/definitions/battle-effects.toml'
const defaultRaw = import.meta.glob(
  '/mods/武侠/definitions/battle-effects.toml',
  { query: '?raw', import: 'default', eager: true },
)[DEFAULT_PATH] as string
```

并把文件头注释的 `plugins/combat-wuxia/data/default/battle-effects.toml` 改为 `mods/武侠/definitions/battle-effects.toml`。

`mods/武侠/plugins/combat-wuxia/formula.test.ts` 只 import `./formula`，无需改路径。

- [ ] **Step 6: 把跨插件语义交叉断言移到 mod 侧**

在 `src/plugins/combat-base/formula-channels.test.ts`：
- 删除 `import { applyChannel as wuxiaApplyChannel } from '../combat-wuxia/formula'`
- 注册表测试里的 `source: 'combat-wuxia'` 两处改为 `source: 'test-source'`
- 删除整个 `describe('公式通道：与 combat-wuxia 本地实现语义一致（不跨插件 import 的守卫）', ...)`（文件末尾）

在 `mods/武侠/plugins/combat-wuxia/formula.test.ts`：
- import 中加入 `applyChannel`
- 新增：

```ts
import { applyChannel as baseApplyChannel } from '../../../../src/plugins/combat-base/formula-channels'

describe('formula：与 combat-base 通用通道实现语义一致', () => {
  it('applyChannel 两处结果一致（规则集不得漂移）', () => {
    const cases: { base: number; mod: any }[] = [
      { base: 100, mod: undefined },
      { base: 100, mod: { flat: 0, percent: 0 } },
      { base: 0, mod: { flat: 10, percent: 0 } },
      { base: 1.7785347, mod: { flat: 0, percent: 0.1 } },
      { base: 55, mod: { flat: 5, percent: 0.2, set: 40 } },
      { base: -3, mod: { flat: 3, percent: 1 } },
    ]
    for (const c of cases) expect(applyChannel(c.base, c.mod)).toBe(baseApplyChannel(c.base, c.mod))
  })
})
```

- [ ] **Step 7: 移除引擎测试对武侠插件数据的读取**

`src/core/character-contract.test.ts` 的 `mergeAttrs([...])` 列表删除第 315 行：

```ts
      'src/plugins/combat-wuxia/data/default/attributes.toml',
```

（`DEFAULT_NPC_BASE`/`DEFAULT_PLAYER_BASE` 不含武侠六维，删除后契约仍完整。）

- [ ] **Step 8: 让 typecheck 与测试分层覆盖 mods**

`tsconfig.app.json`：

```json
  "include": ["src/**/*.ts", "src/**/*.tsx", "src/**/*.vue", "mods/**/*.ts"]
```

`scripts/test-tiers.cjs`：

```js
const SCAN_DIRS = ['src', 'tools', 'mods']
```

- [ ] **Step 9: 生成并校验原生词条目录**

```bash
npm run gen:catalog
npm run check:catalog
```

Expected: `check:catalog` 退出码 0；`docs/native-entries-catalog.md` 中不再出现 `combat-wuxia/data/default`。

- [ ] **Step 10: 运动相关测试**

Run: `npx vitest run mods/武侠 src/plugins/combat-base src/core/character-contract.test.ts`
Expected: PASS（含迁移后的 combat-wuxia 全部用例）。

Run: `npm run typecheck`
Expected: 通过。

- [ ] **Step 11: Commit**

```bash
git add mods/武侠 src/plugins/combat-base/formula-channels.test.ts src/core/character-contract.test.ts tsconfig.app.json scripts/test-tiers.cjs docs/native-entries-catalog.md
git commit -m "refactor(combat): move wuxia ruleset into 武侠 mod"
```

---

### Task 3: mod 专属插件发现与加载接线

**Files:**
- Modify: `src/core/plugin-discovery.ts`
- Modify: `src/main.ts:17,178-182`
- Modify: `src/utils/test-helpers.ts:74-78`
- Test: `src/core/plugin-discovery.test.ts`
- Test: `mods/武侠/plugins/combat-wuxia/mod-loading.test.ts`

**Interfaces:**
- Produces: `modPluginFilePairsOf(modName, indexPaths, tomlPaths): ModPluginFilePair[]`（纯函数）与 `loadModPlugins(modName): Promise<Map<string, DiscoveredPlugin>>`。
- Consumes: `PluginManager.loadPlugins(enginePlugins, modPlugins)`（`src/core/plugin-manager.ts:101`）。

- [ ] **Step 1: 写失败测试（纯函数）**

在 `src/core/plugin-discovery.test.ts` 追加：

```ts
import { buildPluginDiscovery, modPluginFilePairsOf } from './plugin-discovery'

describe('modPluginFilePairsOf', () => {
  it('只返回指定 mod 的 index/plugin.toml 成对文件', () => {
    const pairs = modPluginFilePairsOf(
      '武侠',
      [
        '/mods/武侠/plugins/combat-wuxia/index.ts',
        '/mods/test-mod/plugins/x/index.ts',
        '/mods/武侠/plugins/orphan/index.ts',
      ],
      [
        '/mods/武侠/plugins/combat-wuxia/plugin.toml',
        '/mods/test-mod/plugins/x/plugin.toml',
      ],
    )
    expect(pairs).toEqual([
      {
        id: 'combat-wuxia',
        indexPath: '/mods/武侠/plugins/combat-wuxia/index.ts',
        tomlPath: '/mods/武侠/plugins/combat-wuxia/plugin.toml',
      },
    ])
  })
})
```

（若文件顶部已 import `buildPluginDiscovery`，只补 `modPluginFilePairsOf`，不要重复 import。）

Run: `npx vitest run src/core/plugin-discovery.test.ts`
Expected: FAIL（`modPluginFilePairsOf` 未导出）。

- [ ] **Step 2: 实现 plugin-discovery 扩展**

在 `src/core/plugin-discovery.ts` 增加模块级 lazy glob（原来在 `discoverPlugins()` 内）：

```ts
// 注释：mod 专属插件保持 lazy——只有 active mod 的插件会被 import。
const modIndexModules = import.meta.glob('/mods/*/plugins/*/index.ts') as Record<string, () => Promise<unknown>>
const modPluginTomls = import.meta.glob('/mods/*/plugins/*/plugin.toml', {
  import: 'default',
}) as Record<string, () => Promise<unknown>>
```

增加类型与函数：

```ts
export interface ModPluginFilePair {
  id: string
  indexPath: string
  tomlPath: string
}

/** 纯函数：某个 mod 的插件文件对（index.ts 与 plugin.toml 必须成对） */
export function modPluginFilePairsOf(
  modName: string,
  indexPaths: string[],
  tomlPaths: string[],
): ModPluginFilePair[] {
  const prefix = `/mods/${modName}/plugins/`
  const tomlByPlugin = new Map<string, string>()
  for (const p of tomlPaths) {
    if (!p.startsWith(prefix) || !p.endsWith('/plugin.toml')) continue
    const id = p.slice(prefix.length).split('/')[0]
    if (id) tomlByPlugin.set(id, p)
  }
  const pairs: ModPluginFilePair[] = []
  for (const p of indexPaths) {
    if (!p.startsWith(prefix) || !p.endsWith('/index.ts')) continue
    const id = p.slice(prefix.length).split('/')[0]
    const tomlPath = id ? tomlByPlugin.get(id) : undefined
    if (id && tomlPath) pairs.push({ id, indexPath: p, tomlPath })
  }
  return pairs
}

/** 真实环境：加载某个 mod 的专属插件源码（lazy import，只加载该 mod） */
export async function loadModPlugins(modName: string): Promise<Map<string, DiscoveredPlugin>> {
  const result = new Map<string, DiscoveredPlugin>()
  for (const { id, indexPath, tomlPath } of modPluginFilePairsOf(
    modName,
    Object.keys(modIndexModules),
    Object.keys(modPluginTomls),
  )) {
    const [toml, module] = await Promise.all([
      modPluginTomls[tomlPath](),
      modIndexModules[indexPath](),
    ])
    result.set(id, { toml: toml as string, module })
  }
  return result
}
```

`discoverPlugins()` 改为复用模块级 glob：

```ts
export function discoverPlugins(): PluginDiscovery {
  const pluginModules = import.meta.glob('/src/plugins/*/index.ts', { eager: true }) as Record<string, unknown>
  const pluginTomls = import.meta.glob('/src/plugins/*/plugin.toml', {
    import: 'default',
    eager: true,
  }) as Record<string, string>
  return buildPluginDiscovery(pluginModules, pluginTomls, modIndexModules, modPluginTomls)
}
```

- [ ] **Step 3: main.ts 接线**

`src/main.ts` import 改为：

```ts
import { discoverPlugins, loadModPlugins, warnMissingPluginTomls } from './core/plugin-discovery'
```

替换加载调用：

```ts
  const discovery = discoverPlugins()
  warnMissingPluginTomls(discovery)
  const modPlugins = await loadModPlugins(activeModName)

  // 注释：8. 加载插件（onLoad → onEnable，含 data_dependencies topo-sort）
  await pluginManager.loadPlugins(discovery.enginePlugins, modPlugins)
```

- [ ] **Step 4: 测试基座接线**

`src/utils/test-helpers.ts` 的 `bootTestPlugins`：

```ts
  const { discoverPlugins, loadModPlugins, warnMissingPluginTomls } = await import('../core/plugin-discovery')
  const discovery = discoverPlugins()
  warnMissingPluginTomls(discovery)
  const pluginManager = new PluginManager(apiSystem, eventBus, commandRegistry)
  await pluginManager.loadPlugins(discovery.enginePlugins, await loadModPlugins(modName))
```

`loadAllTestPlugins()` 保持只加载引擎插件（无 mod 上下文）。

- [ ] **Step 5: 写 mod 装载集成测试**

创建 `mods/武侠/plugins/combat-wuxia/mod-loading.test.ts`：

```ts
// 武侠 mod 的规则集只在加载该 mod 时进入 PluginManager；test-mod 不启用它。
import { describe, it, expect } from 'vitest'
import { bootTestPlugins } from '../../../../src/utils/test-helpers'
import { loadModPlugins } from '../../../../src/core/plugin-discovery'
import { apiSystem } from '../../../../src/core/api'
import { entitySystem } from '../../../../src/core/entity-system'

const WUXIA_STATS = {
  力道: 100, 根骨: 50, 定力: 30, 灵敏: 80, 福缘: 20, 悟性: 30,
  拳掌系数: 50, 轻功系数: 50, 轻灵: 40, 厚重: 40, 巧技: 30, 毒功: 40,
}

function registerFighters(): void {
  entitySystem.register('character', 'player', {
    id: 'player', name: '玩家',
    base: { ...WUXIA_STATS, 体力: 1000, 体力上限: 1000, 气力: 500, 气力上限: 500, 武器基础: 0 },
    abilities: {}, talents: {},
  })
  entitySystem.register('character', 'enemy', {
    id: 'enemy', name: '敌人',
    base: { ...WUXIA_STATS, 体力: 1000, 体力上限: 1000, 气力: 300, 气力上限: 300, 武器基础: 0 },
    abilities: {}, talents: {},
  })
}

describe('武侠 mod 插件装载', () => {
  it('只有 武侠 mod 发现 combat-wuxia，test-mod 不加载', async () => {
    expect((await loadModPlugins('test-mod')).size).toBe(0)
    expect((await loadModPlugins('武侠')).has('combat-wuxia')).toBe(true)
  })

  it('bootTestPlugins(武侠) 启用规则集并跑通一场战斗', async () => {
    const pm = await bootTestPlugins('武侠')
    expect(pm.getDisabledPlugins()).not.toContain('combat-wuxia')
    expect(pm.getPluginDef('combat-wuxia')).toBeDefined()

    registerFighters()
    await apiSystem.call('combat', 'start', ['enemy'], ['player'])
    await apiSystem.call('combat', 'setRng', () => 0.9)
    await apiSystem.call('combat', 'executeAction', 'player', 'attack', 'enemy')

    const state = apiSystem.callSync('combat', 'getCombatState') as any
    expect(state.combatants.enemy.hp).toBeLessThan(1000)
    const history = apiSystem.callSync('combat', 'getFormulaHistory') as any[]
    expect(history.some((r) => r.hook === 'base_damage' && r.sourceId === 'player')).toBe(true)
  })
})
```

- [ ] **Step 6: 运行测试**

Run: `npx vitest run src/core/plugin-discovery.test.ts mods/武侠/plugins/combat-wuxia/mod-loading.test.ts`
Expected: PASS。若 `bootTestPlugins('武侠')` 因缺少其它 mod 数据而禁用 combat-wuxia，先看 errorReporter 输出；规则集只依赖 combat-base，不得为此给 武侠 mod 加无关内容。

- [ ] **Step 7: 回归**

Run: `npx vitest run mods/武侠 src/plugins/combat-base src/core/plugin-discovery.test.ts`
Expected: PASS。

Run: `npm run typecheck`
Expected: 通过。

- [ ] **Step 8: Commit**

```bash
git add src/core/plugin-discovery.ts src/core/plugin-discovery.test.ts src/main.ts src/utils/test-helpers.ts mods/武侠/plugins/combat-wuxia/mod-loading.test.ts
git commit -m "feat(plugin): load active mod's plugins"
```

---

### Task 4: 清理引擎层残留引用 + 文档同步 + 全量验收

**Files:**
- Modify: `src/plugins/combat-base/index.ts`（注释 7-8、18、152、269、353）
- Modify: `src/plugins/combat-base/effect-validate.ts`（注释 3、12、19）
- Modify: `src/plugins/combat-base/formula-channels.ts`（注释 4）
- Modify: `src/core/entity-utils.ts`（删除 37-38 行武侠 ATTR 常量）
- Modify: `src/core/mod-types.ts`（注释 873、950、953、1361）
- Modify: `src/core/mod-parse/definitions.ts`（注释 29）
- Modify: `src/ui/components/CharacterPanel.vue`（注释 284）
- Modify: `scripts/gen-native-catalog.cjs`（171、201、241）
- Modify: `docs/combat-system.md`
- Modify: `docs/plugin-author-guide.md:442-454`
- Modify: `docs/mod-author-guide.md`
- Modify: `docs/developer-handbook.md:89,222-237`
- Modify: `docs/attributes-system.md:516,525-527,717-724,768`
- Modify: `docs/bindings.md:11,19-32`
- Modify: `docs/character-schema.md:122`
- Modify: `docs/talent-system.md:51-53`
- Modify: `docs/manual-system.md:92`
- Modify: `docs/README.md:35`
- Modify: `AGENTS.md:89`
- Modify: `docs/superpowers/specs/2026-12-08-remaining-structural-work.md`（状态表 G → 已完成）
- Regenerate: `docs/native-entries-catalog.md`

**Interfaces:** 无新增接口；只清理命名与文档，行为不变。

- [ ] **Step 1: 清理 combat-base 注释**

| 文件:位置 | 旧 | 新 |
|---|---|---|
| `combat-base/index.ts:7-8` | `通用战斗机制层：combat-wuxia extends 本插件，覆盖 …` | `通用战斗机制层：上层战斗规则集插件 extends 本插件，覆盖 …` |
| `combat-base/index.ts:18` | `由上层插件（combat-wuxia）读取` | `由上层规则集插件读取` |
| `combat-base/index.ts:152` | `（如 combat-wuxia 的 apply_poison …）` | `（如上层规则集的 apply_poison …）` |
| `combat-base/index.ts:269` | `（combat-wuxia 的可用技列表与指令标签）` | `（上层规则集插件的可用技列表与指令标签）` |
| `combat-base/index.ts:353` | `如 combat-wuxia 的 风格系数/准头/防御` | `如上层规则集的 风格系数/准头/防御` |
| `combat-base/effect-validate.ts:3` | `由消费方 combat-wuxia 的 validateBattleData 负责` | `由消费方规则集插件的 validateBattleData 负责` |
| `combat-base/effect-validate.ts:12` | `见 combat-wuxia/index.ts` | `见上层规则集插件` |
| `combat-base/effect-validate.ts:19` | `与 combat-wuxia 的 validateBattleData 对齐` | `与上层规则集插件的 validateBattleData 对齐` |
| `combat-base/formula-channels.ts:4` | `由上层插件（combat-wuxia）` | `由上层规则集插件` |

- [ ] **Step 2: 删除 core 里的武侠属性常量**

`src/core/entity-utils.ts` 删除：

```ts
  // 武侠战斗（combat-wuxia 独有，不走绑定）
  STR: '力道', CON: '根骨', WILL: '定力', AGI: '灵敏', FORT: '福缘',
```

（全仓库无 `ATTR.STR/CON/WILL/AGI/FORT` 引用；武侠规则集自己用属性名。）

- [ ] **Step 3: 清理 core / UI 注释**

- `mod-types.ts:873`：`（combat-wuxia 战斗系统消费；core 仅作通用数据桶）` → `（战斗规则集插件消费；core 仅作通用数据桶）`
- `mod-types.ts:950`：`（combat-wuxia 的七系…` → `（能力类别的取值由战斗规则集插件校验…`
- `mod-types.ts:953`：`取值由 combat-wuxia 校验` → `取值由战斗规则集插件校验`
- `mod-types.ts:1361`：`（combat-wuxia 消费；…` → `（战斗规则集插件消费；…`
- `mod-parse/definitions.ts:29`：`（战斗效果定义库，combat-wuxia 消费）` → `（战斗效果定义库，战斗规则集插件消费）`
- `CharacterPanel.vue:284`：`（manual-system/combat-wuxia）` → `（manual-system/战斗规则集）`

- [ ] **Step 4: 更新生成器注释与产物**

`scripts/gen-native-catalog.cjs`：
- 第 171 行 note → `` `h-core/attributes.toml ·\n定义权威：条件字段 player.{属性}/character.{ID}.{属性} 自动生成；绑定同名` ``
- 第 201 行注释 → `// ═══ 战斗效果 battle-effects（技能可引用的命名效果库；由战斗规则集提供） ═══`
- 第 241 行 note → `` `战斗效果库由战斗规则集插件/模组提供（引擎默认层当前无条目；mod 可覆盖/新增）·\n技能引用：abilities[].battle_effects = [{ effect = "效果名", chance = 0.3 }]（只覆盖参数白名单）` ``

然后：

```bash
npm run gen:catalog
npm run check:catalog
```

- [ ] **Step 5: 更新 combat-system.md**

- 第 12-14 行：
  - `唯一权威公式实现：src/plugins/combat-wuxia/formula.ts` → `唯一权威公式实现：mods/武侠/plugins/combat-wuxia/formula.ts`
  - 保留 `src/plugins/combat-base/formula-channels.ts`、`effect-entry.ts`、`effect-instance.ts`
- 第 20 行：`combat-wuxia extends combat-base，覆盖武侠公式钩子…` → `武侠 mod 的 combat-wuxia 插件 extends combat-base，覆盖武侠公式钩子…（只在加载武侠 mod 时启用）`
- 第 269/276/277 行：把 `（combat-wuxia）` / `combat-wuxia 注册` 改为 `（武侠规则集）` / `武侠规则集注册`
- 第 394/399/418/451/464 行：路径与归属改为 `mods/武侠/plugins/combat-wuxia/...`
- 第 493 行 `# combat-wuxia` → `# combat-wuxia（武侠 mod 插件）`
- 第 501-506 行「Mod 作者使用」补一句：`武侠属性与战斗效果库在 mods/武侠/definitions/attributes.toml、battle-effects.toml；规则集代码在 mods/武侠/plugins/combat-wuxia/。`

- [ ] **Step 6: 更新 plugin-author-guide.md**

第 442 行标题改为：

```md
#### combat-wuxia — 武侠战斗规则集（武侠 mod 提供，extends combat-base）

> 只在加载 `武侠` mod 时启用；API 命名空间仍为 `combat-wuxia`。
```

- [ ] **Step 7: 更新 mod-author-guide.md**

在目录结构代码块补 `plugins/` 一行：

```
├── plugins/                  # 【可选】mod 专属插件（只在加载本 mod 时启用）
```

并在「核心概念」后加一小节：

```md
**Mod 专属插件**：代码放 `mods/[mod]/plugins/[plugin]/`（含 `plugin.toml` 与 `index.ts`），
只在加载该 mod 时发现并启用；插件默认数据镜像到 `mods/[mod]/plugins/[plugin]/data/`，
mod 内容层仍优先（见 `docs/mod-override.md`）。例子：武侠 mod 的 `combat-wuxia`。
```

- [ ] **Step 8: 更新 developer-handbook.md**

- 删除第 89 行 combat-wuxia 表行；在战斗一行后加注：
  `| combat-wuxia（武侠 mod 插件） | combat-wuxia:ready | combat-wuxia | 武侠规则集：六维公式/毒/元素/天赋编译，仅 武侠 mod 启用 |`
- 第 222-225 行 meta.toml 示例去掉 combat-wuxia 依赖（改为 `map-system` 示例即可）；第 230-237 行插件示例的 id 改为通用示例或标注“mod 插件同样声明 extends/dependencies”。

- [ ] **Step 9: 更新其余文档**

| 文件 | 修改 |
|---|---|
| `attributes-system.md:516` | `大多数插件（h-core、combat-wuxia 等）…` → `h-core 等引擎插件直接引用 ATTR 常量…；武侠规则集是 mod 插件，自己声明武侠属性名` |
| `attributes-system.md:525-527` | 绑定示例改为 `[bindings.combat-base]` + `hp/mp` |
| `attributes-system.md:717` | `比如 combat-wuxia 需要 attack` → `比如 combat-base 需要 hp/mp`；第 722 行示例改 `[bindings.combat-base]` |
| `attributes-system.md:768` | 示例改 `[bindings.combat-base]` |
| `bindings.md:11` | 去掉 combat-wuxia：`大多数插件（h-core 等）…` |
| `bindings.md:19-32` | 场景 1 的示例改为 combat-base 的 `hp/mp` |
| `character-schema.md:122` | `combat-wuxia 六维面板` → `武侠 mod 战斗规则集六维面板` |
| `talent-system.md:51-53` | 调用位置 `combat-wuxia` → `武侠 mod 的 combat-wuxia` |
| `manual-system.md:92` | `combat-wuxia.getPassivesByKind` → `武侠规则集的 combat-wuxia.getPassivesByKind` |
| `README.md:35` | `战斗系统（combat-base + combat-wuxia）` → `战斗系统（combat-base + 规则集插件）` |

- [ ] **Step 10: 更新 AGENTS.md 目录树**

第 89 行删除：

```
│   ├── combat-wuxia/        # 武侠战斗（extends combat-base，用 optional_ability_tags 适应不同武侠 mod）
```

（`combat-base` 行保留；武侠规则集改由 mod 目录承载。）

- [ ] **Step 11: 更新交接规格状态**

`docs/superpowers/specs/2026-12-08-remaining-structural-work.md` 状态表：

```md
| G 战斗规则集下沉 mod 层 | 已完成（2026-12-09） | 无 |
```

- [ ] **Step 12: 验收 grep**

Run:

```powershell
Get-ChildItem src/plugins -Recurse -File | Select-String -Pattern 'combat-wuxia'
```

Expected: 无输出（0 处）。

Run:

```powershell
Get-ChildItem src/core -Recurse -File | Select-String -Pattern 'combat-wuxia'
```

Expected: 无输出（测试里的 mod 数据路径也应已移除）。

- [ ] **Step 13: 全量验收**

Run: `npm run typecheck`
Expected: 通过。

Run: `npm test`
Expected: 全绿（约 105s）。

Run: `npm run build`
Expected: 构建成功，无 `INEFFECTIVE_DYNAMIC_IMPORT`。

Run: `npm run check:catalog`
Expected: 退出码 0。

Run: `npm run check:boundaries`
Expected: `[check-boundaries] 通过`。

Run: `npm run lint`
Expected: 退出码 0（允许既有 warning）。

- [ ] **Step 14: Commit**

```bash
git add src/plugins/combat-base src/core/entity-utils.ts src/core/mod-types.ts src/core/mod-parse/definitions.ts src/ui/components/CharacterPanel.vue scripts/gen-native-catalog.cjs docs AGENTS.md
git commit -m "docs(combat): retire wuxia references from engine layer"
```
