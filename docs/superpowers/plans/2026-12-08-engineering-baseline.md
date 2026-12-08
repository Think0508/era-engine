# 工程基线（lint / 边界检查 / CI / 测试基座）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给仓库补上可持续的工程安全网：三层边界静态检查、统一的插件发现实现、统一测试 boot 基座、ESLint/Prettier 基线、GitHub Actions CI。

**Architecture:** 边界检查是一个零依赖 Node 脚本（`scripts/check-boundaries.cjs`），已登记的跨插件 import 例外集中在脚本内并写明理由。插件发现收敛到 `src/core/plugin-discovery.ts` 的 `discoverPlugins()`，`main.ts` 与测试基座共用同一实现；测试基座 `src/utils/test-helpers.ts` 提供 `bootTestPlugins()`（完整启动）和 `loadAllTestPlugins()`（只加载全部插件），22 个测试文件里手写的 glob/boot 副本全部删除。ESLint 使用 flat config，Prettier 只格式化本次新增/改写的文件。

**Tech Stack:** Node 24、Vite 8、Vitest 4、TypeScript 6.0、ESLint 10（flat config）+ typescript-eslint 8 + eslint-plugin-vue 10、Prettier 3、GitHub Actions。

## Global Constraints

- 遵守 `AGENTS.md` 三层铁律：`src/core/` 不依赖 `src/plugins/`、`src/ui/`、`mods/`；插件之间不直接 import；属性名不硬编码；错误必须 `errorReporter.report(...)`；每改一个系统同步更新对应唯一权威文档。
- 工作区有大量**未提交的既有改动**（body-shape、talk-common 数据、docs）。每个 commit 只 `git add` 本任务触碰的文件，绝不回滚或顺手整理无关改动。
- 不新增兼容层。必须兼容时登记到 `docs/compatibility-cleanup.md`。
- `mods/test-mod` 是 fixture：需要时直接改，不为它保留兼容代码。
- 测试分层：改动先跑相关单测，再跑 `npm test`（约 105s）。每个 commit 前 `npm run typecheck` 与相关测试必须全绿。
- 本计划不改变任何 TOML 数据格式、不改变战斗数值、不改变运行时行为；测试迁移只允许「行为逐位不变」。
- 禁止全仓库 `prettier --write`（污染 git blame）。Prettier 只跑本计划新增/改写的文件。

---

## 文件结构

| 文件 | 动作 | 职责 |
|------|------|------|
| `scripts/check-boundaries.cjs` | 新建 | 三层边界静态检查（零依赖，例外登记表） |
| `src/core/plugin-discovery.ts` | 新建 | 插件发现唯一实现 + 孤儿插件检测 |
| `src/core/plugin-discovery.test.ts` | 新建 | `buildPluginDiscovery` 纯函数单测 |
| `src/core/plugin-manager.ts` | 修改 | 删除 `warnMissingPluginTomls`（迁到 plugin-discovery） |
| `src/plugins/confinement-system/index.ts` | 修改 | 去掉 `skip-registry` 动态 import（消除构建警告） |
| `src/main.ts` | 修改 | 改用 `discoverPlugins()`，删除重复 glob |
| `src/utils/test-helpers.ts` | 修改 | `bootTestPlugins` 选项 + `loadAllTestPlugins` |
| `eslint.config.js` | 新建 | ESLint flat config |
| `.prettierrc.json` / `.prettierignore` | 新建 | Prettier 配置 |
| `.github/workflows/ci.yml` | 新建 | PR/push CI |
| `package.json` | 修改 | lint/format/check:boundaries 脚本 + devDependencies |
| `src/core/character-contract.test.ts` 等 22 个测试 | 修改 | 删除各自 boot 副本，改用测试基座 |
| `docs/developer-handbook.md` 等 | 修改 | 同步工程基线文档 |

---

## Task 1: 三层边界检查脚本

**Files:**
- Create: `scripts/check-boundaries.cjs`
- Modify: `package.json`（scripts）

**Interfaces:**
- Produces: `npm run check:boundaries`，退出码 0 = 通过，1 = 有违规；例外表 `EXCEPTIONS` 供后续工作流增删。

- [ ] **Step 1: 写脚本**

创建 `scripts/check-boundaries.cjs`：

```js
#!/usr/bin/env node
/**
 * check-boundaries.cjs —— 三层边界静态检查（工作流 E，2026-12-08）
 *
 * 规则（AGENTS.md「最高架���铁律」）：
 *   1. src/core 不得 import src/plugins、src/ui、mods
 *   2. src/plugins/<A> 不得 import src/plugins/<B>（例外见 EXCEPTIONS）
 *   3. src/plugins 不得 import mods
 *
 * 测试文件（*.test.ts）不在检查范围：集成测试必须能同时接线多个插件。
 * 用法：node scripts/check-boundaries.cjs
 */
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')
const EXTENSIONS = ['.ts', '.tsx', '.vue']

/** 已登记的跨插件 import 例外（必须写明理由；解决后删除条目） */
const EXCEPTIONS = [
  {
    from: 'src/plugins/combat-wuxia/index.ts',
    to: 'src/plugins/combat-base/effect-entry.ts',
    reason: '战斗效果词条契约（ResolvedEffect/取值工具）由 combat-base 提供；工作流 A 拆分实例模型时复查',
  },
]

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (
      EXTENSIONS.includes(path.extname(entry.name)) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.d.ts')
    ) {
      out.push(full)
    }
  }
  return out
}

function toPosix(p) {
  return p.split(path.sep).join('/')
}

function relPosix(p) {
  return toPosix(path.relative(ROOT, p))
}

/** 解析 import 说明符到仓库内文件；裸包名/外部资源返回 null */
function resolveImport(fromFile, spec) {
  let base
  if (spec.startsWith('@/')) base = path.join(SRC, spec.slice(2))
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(fromFile), spec)
  else return null
  const candidates = [base, ...EXTENSIONS.map(e => base + e), ...EXTENSIONS.map(e => path.join(base, 'index' + e))]
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c
  }
  return base
}

function ownerOf(rel) {
  if (rel.startsWith('src/core/')) return { kind: 'core' }
  if (rel.startsWith('src/plugins/')) return { kind: 'plugin', name: rel.split('/')[2] }
  if (rel.startsWith('src/ui/')) return { kind: 'ui' }
  if (rel.startsWith('src/utils/')) return { kind: 'utils' }
  return { kind: 'other' }
}

function checkFile(file, violations) {
  const rel = relPosix(file)
  const owner = ownerOf(rel)
  if (owner.kind !== 'core' && owner.kind !== 'plugin') return
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  lines.forEach((line, i) => {
    // 注释行不参与（避免把「禁止 import ...」之类的说明当成真实 import）
    if (/^\s*(\/\/|\*)/.test(line)) return
    const m = line.match(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/)
    if (!m) return
    const target = resolveImport(file, m[1])
    if (!target) return
    const targetRel = relPosix(target)
    const targetOwner = ownerOf(targetRel)
    const at = `${rel}:${i + 1}`
    if (owner.kind === 'core' && ['plugin', 'ui'].includes(targetOwner.kind)) {
      violations.push({
        at,
        rule: `core 不得 import ${targetOwner.kind} 层`,
        target: targetRel,
        suggestion: '把通用机制下沉 core，或由插件通过 API/事件反向调用',
      })
    }
    if (owner.kind === 'core' && targetRel.startsWith('mods/')) {
      violations.push({
        at,
        rule: 'core 不得 import mod',
        target: targetRel,
        suggestion: '模组内容只能由加载器读入，不能编译进 core',
      })
    }
    if (owner.kind === 'plugin' && targetOwner.kind === 'plugin' && targetOwner.name !== owner.name) {
      const allowed = EXCEPTIONS.some(e => e.from === rel && targetRel === e.to)
      if (!allowed) {
        violations.push({
          at,
          rule: `插件 ${owner.name} 不得 import 插件 ${targetOwner.name}`,
          target: targetRel,
          suggestion: '走 ctx.api.call() 或事件总线；确属共享契约则登记例外并写明理由',
        })
      }
    }
    if (owner.kind === 'plugin' && targetRel.startsWith('mods/')) {
      violations.push({
        at,
        rule: '插件不得 import mod',
        target: targetRel,
        suggestion: '插件只消费通过模组加载器传入的数据',
      })
    }
  })
}

const violations = []
for (const file of walk(SRC)) checkFile(file, violations)

if (violations.length === 0) {
  console.log(`[check-boundaries] 通过（${EXCEPTIONS.length} 条已登记例外）`)
  process.exit(0)
}
console.error(`[check-boundaries] 发现 ${violations.length} 处边界违规：`)
for (const v of violations) {
  console.error(`  ${v.at}\n    规则：${v.rule}\n    目标：${v.target}\n    建议：${v.suggestion}`)
}
process.exit(1)
```

- [ ] **Step 2: 注册 npm 脚本**

`package.json` 的 `scripts` 增加（放在 `scan:erark` 之后）：

```json
"check:boundaries": "node scripts/check-boundaries.cjs"
```

- [ ] **Step 3: 跑基线**

Run: `npm run check:boundaries`
Expected: `[check-boundaries] 通过（1 条已登记例外）`，退出码 0。

- [ ] **Step 4: 验证它能抓到违规**

创建临时探针 `src/core/__boundary_probe.ts`：

```ts
import '../ui/slots/slot-registry'
```

Run: `node scripts/check-boundaries.cjs`
Expected: 退出码 1，输出包含 `src/core/__boundary_probe.ts:1` 与 `core 不得 import ui 层`。

再创建 `src/plugins/combat-wuxia/__boundary_probe.ts`：

```ts
import '../combat-base/index'
```

Run: `node scripts/check-boundaries.cjs`
Expected: 退出码 1，输出同时包含两个探针，其中 combat-wuxia 探针报 `插件 combat-wuxia 不得 import 插件 combat-base`。

删除两个探针文件，再跑一次确认退出 0。

- [ ] **Step 5: 提交**

```bash
git add scripts/check-boundaries.cjs package.json
git commit -m "chore(eng): 三层边界静态检查脚本 + check:boundaries"
```

---

## Task 2: 统一插件发现（`discoverPlugins`）

**Files:**
- Create: `src/core/plugin-discovery.ts`
- Create: `src/core/plugin-discovery.test.ts`
- Modify: `src/core/plugin-manager.ts:18-54`（删除 `warnMissingPluginTomls`）
- Modify: `src/main.ts:16`、`src/main.ts:184-200`、`src/main.ts:203`
- Modify: `src/plugins/boot-smoke.test.ts:14`、`:41`
- Modify: `src/plugins/condition-smoke.test.ts:17`、`:41`

**Interfaces:**
- Produces:
  - `discoverPlugins(): PluginDiscovery`
  - `buildPluginDiscovery(pluginModules, pluginTomls, modIndexModules?, modPluginTomls?): PluginDiscovery`
  - `warnMissingPluginTomls(discovery: PluginDiscovery): void`
  - `PluginDiscovery = { enginePlugins: Map<string, { toml: string; module?: any }>; engineOrphans: string[]; modPluginOrphans: string[] }`
- Consumes: 无。

- [ ] **Step 1: 写失败测试**

创建 `src/core/plugin-discovery.test.ts`：

```ts
import { describe, it, expect } from 'vitest'
import { buildPluginDiscovery } from './plugin-discovery'

describe('buildPluginDiscovery', () => {
  it('按目录聚合 plugin.toml 与 index 模块', () => {
    const moduleA = { onLoad: () => {} }
    const d = buildPluginDiscovery(
      { '/src/plugins/a/index.ts': moduleA },
      { '/src/plugins/a/plugin.toml': 'id="a"', '/src/plugins/b/plugin.toml': 'id="b"' },
    )
    expect([...d.enginePlugins.keys()]).toEqual(['a', 'b'])
    expect(d.enginePlugins.get('a')?.module).toBe(moduleA)
    expect(d.enginePlugins.get('b')?.module).toBeUndefined()
    expect(d.engineOrphans).toEqual([])
  })

  it('有 index.ts 无 plugin.toml 的目录进孤儿列表', () => {
    const d = buildPluginDiscovery(
      { '/src/plugins/a/index.ts': {}, '/src/plugins/orphan/index.ts': {} },
      { '/src/plugins/a/plugin.toml': 'id="a"' },
    )
    expect(d.engineOrphans).toEqual(['orphan'])
  })

  it('mod 专属插件同样检测孤儿', () => {
    const d = buildPluginDiscovery(
      {},
      {},
      { '/mods/m/plugins/x/index.ts': {}, '/mods/m/plugins/y/index.ts': {} },
      { '/mods/m/plugins/x/plugin.toml': 'id="x"' },
    )
    expect(d.modPluginOrphans).toEqual(['y'])
  })
})
```

Run: `npx vitest run src/core/plugin-discovery.test.ts`
Expected: FAIL，报 `Cannot find module './plugin-discovery'`。

- [ ] **Step 2: 实现插件发现**

创建 `src/core/plugin-discovery.ts`：

```ts
// 注释：插件发现的唯一实现（2026-12-08，工作流 E）——main.ts 与测试基座共用。
// 只使用 eager glob：plugin.toml 若同时被 eager 与 lazy 引入，Vite 会报
// INEFFECTIVE_DYNAMIC_IMPORT（构建警告）。mod 专属插件目前只做孤儿检测，保持 lazy。

import { errorReporter } from './error-reporter'

export interface DiscoveredPlugin {
  toml: string
  module?: any
}

export interface PluginDiscovery {
  enginePlugins: Map<string, DiscoveredPlugin>
  engineOrphans: string[]
  modPluginOrphans: string[]
}

const ENGINE_DIR_RE = /\/src\/plugins\/([^/]+)\//
const MOD_PLUGIN_DIR_RE = /\/mods\/[^/]+\/plugins\/([^/]+)\//

function dirOf(filePath: string, re: RegExp): string | undefined {
  return filePath.match(re)?.[1]
}

/** 纯函数：由 glob 结果构建发现结果，便于单测 */
export function buildPluginDiscovery(
  pluginModules: Record<string, unknown>,
  pluginTomls: Record<string, string>,
  modIndexModules: Record<string, unknown> = {},
  modPluginTomls: Record<string, unknown> = {},
): PluginDiscovery {
  const enginePlugins = new Map<string, DiscoveredPlugin>()
  for (const [p, toml] of Object.entries(pluginTomls)) {
    const dir = dirOf(p, ENGINE_DIR_RE)
    if (!dir) continue
    enginePlugins.set(dir, { toml, module: pluginModules[`/src/plugins/${dir}/index.ts`] })
  }
  const engineOrphans = Object.keys(pluginModules)
    .map(p => dirOf(p, ENGINE_DIR_RE))
    .filter((d): d is string => !!d && !enginePlugins.has(d))

  const modWithToml = new Set(
    Object.keys(modPluginTomls)
      .map(p => dirOf(p, MOD_PLUGIN_DIR_RE))
      .filter((d): d is string => !!d),
  )
  const modPluginOrphans = Object.keys(modIndexModules)
    .map(p => dirOf(p, MOD_PLUGIN_DIR_RE))
    .filter((d): d is string => !!d && !modWithToml.has(d))

  return { enginePlugins, engineOrphans, modPluginOrphans }
}

/** 真实环境：唯一的 import.meta.glob 声明处 */
export function discoverPlugins(): PluginDiscovery {
  const pluginModules = import.meta.glob('/src/plugins/*/index.ts', { eager: true }) as Record<string, unknown>
  const pluginTomls = import.meta.glob('/src/plugins/*/plugin.toml', {
    import: 'default',
    eager: true,
  }) as Record<string, string>
  const modIndexModules = import.meta.glob('/mods/*/plugins/*/index.ts') as Record<string, unknown>
  const modPluginTomls = import.meta.glob('/mods/*/plugins/*/plugin.toml') as Record<string, unknown>
  return buildPluginDiscovery(pluginModules, pluginTomls, modIndexModules, modPluginTomls)
}

/** 孤儿插件目录（有 index.ts 无 plugin.toml → 永远不会被加载）统一上报 */
export function warnMissingPluginTomls(discovery: PluginDiscovery): void {
  const orphans = [
    ...discovery.engineOrphans,
    ...discovery.modPluginOrphans.map(d => `${d}（mod 插件）`),
  ]
  if (orphans.length === 0) return
  errorReporter.report({
    source: 'plugin-discovery',
    severity: 'warning',
    message: `发现孤儿插件目录（有 index.ts 无 plugin.toml，永远不会被加载）：${orphans.join(', ')}`,
    suggestion: '为这些目录补 plugin.toml（[meta] id/name/version 必填），或删除目录',
  })
}
```

- [ ] **Step 3: 运行测试确认通过**

Run: `npx vitest run src/core/plugin-discovery.test.ts`
Expected: PASS（3 个用例）。

- [ ] **Step 4: 删除 plugin-manager 里的旧实现**

在 `src/core/plugin-manager.ts` 删除第 18-54 行整段（注释 + `warnMissingPluginTomls` 函数）。保留 `SlotRegistryLike` 与 `errorReporter` import（`plugin-manager` 自身错误上报仍在用；若 typecheck 报 `errorReporter` 未使用则一并删除该 import）。

- [ ] **Step 5: 改 main.ts**

第 16 行改为两行：

```ts
import { PluginManager } from './core/plugin-manager'
import { discoverPlugins, warnMissingPluginTomls } from './core/plugin-discovery'
```

第 184-200 行（孤儿检测 + 两处 glob + 构建 `enginePlugins` 的循环）整段替换为：

```ts
  // 注释：插件发现唯一实现（main.ts 与测试基座共用）：
  // eager glob 只此一处，避免 plugin.toml 同时 eager/lazy 触发 INEFFECTIVE_DYNAMIC_IMPORT
  const discovery = discoverPlugins()
  warnMissingPluginTomls(discovery)
```

第 203 行改为：

```ts
  await pluginManager.loadPlugins(discovery.enginePlugins, new Map())
```

- [ ] **Step 6: 修正两个冒烟测试的旧 API 调用**

`src/plugins/boot-smoke.test.ts`：
- 第 14 行 `import { PluginManager, warnMissingPluginTomls } from '../core/plugin-manager'` → 改成 `import { PluginManager } from '../core/plugin-manager'`
- 加 `import { discoverPlugins, warnMissingPluginTomls } from '../core/plugin-discovery'`
- 第 41 行 `warnMissingPluginTomls()` → `warnMissingPluginTomls(discoverPlugins())`

`src/plugins/condition-smoke.test.ts`：
- 第 17 行同理拆分 import。
- 第 41 行同理改为 `warnMissingPluginTomls(discoverPlugins())`。

（这两个文件的 boot 副本在 Task 5 删除；本任务只保证 API 迁移后仍可运行。）

- [ ] **Step 7: 跑相关测试**

Run: `npx vitest run src/core/plugin-discovery.test.ts src/plugins/boot-smoke.test.ts src/plugins/condition-smoke.test.ts`
Expected: 全部 PASS。

- [ ] **Step 8: 修掉最后一条 `skip-registry` 动态 import 警告**

基线构建（2026-12-08）里还有一条与插件发现无关的 `INEFFECTIVE_DYNAMIC_IMPORT`：
`src/core/skip-registry.ts is dynamically imported by src/plugins/confinement-system/index.ts but also statically imported by src/plugins/combat-base/index.ts ...`。

在 `src/plugins/confinement-system/index.ts` 顶部 import 区加入：

```ts
import { registerSkipRule } from '../../core/skip-registry'
```

把第 371-384 行改成（保留原 try/catch 错误上报，只去掉动态 import）：

```ts
  // 注释：逃跑中角色跳过 AI 结算（escaping = 位7 离线语义——藏匿点上线但 AI 不决策）
  // npc-ai skip-registry 通用机制（core 中介；静态 import 避免 INEFFECTIVE_DYNAMIC_IMPORT）
  try {
    registerSkipRule('escaping', (_entityId: string, entity: any) => {
      return entity?.sp_flag?.escaping === true
    })
  } catch (err) {
    errorReporter.report({
      source: 'confinement-system',
      severity: 'warning',
      message: `注册逃跑跳过规则失败：${err instanceof Error ? err.message : String(err)}`,
    })
  }
```

- [ ] **Step 9: 确认构建警告消失**

Run: `npm run build`
Expected: 构建成功，输出中 `INEFFECTIVE_DYNAMIC_IMPORT` 数量为 0。

- [ ] **Step 10: 提交**

```bash
git add src/core/plugin-discovery.ts src/core/plugin-discovery.test.ts src/core/plugin-manager.ts src/main.ts src/plugins/boot-smoke.test.ts src/plugins/condition-smoke.test.ts src/plugins/confinement-system/index.ts
git commit -m "refactor(core): 插件发现收敛为 discoverPlugins 单一实现，消除重复 glob"
```

---

## Task 2b: 清理剩余无效动态 import（构建警告收尾）

**背景：** Task 2 已消除 `plugin.toml` 与 `skip-registry` 的 `INEFFECTIVE_DYNAMIC_IMPORT`。`npm run build` 还剩 8 条既有警告：6 条是无意义的动态 import（模块本来就在主 chunk），2 条是数据加载所有权重叠。用户目标（2026-12-08）是结构清晰、管线合理，因此 6 条在本任务修掉；2 条数据所有权属于工作流 D，登记转交。

**Files:**
- Modify: `src/plugins/confinement-system/index.ts:45,63`
- Modify: `src/ui/views/ModSelect.vue:41`
- Modify: `src/ui/native-commands.ts:137,151,156,213,226`
- Modify: `src/main.ts:62-65,87-90`
- Modify: `src/ui/engine-ui-bridge.ts:196,200,248`（实现中发现的同类残留）
- Modify: `src/ui/components/SavePanel.vue:73,119,139,158,172,199`（实现中发现的同类残留）

**非目标：** 不改 `mod-loader.ts` / `h-bondage` / `h-hypnosis` 的数据加载方式；不改任何行为、数值、TOML。

**验收：** `npm run build` 的 `INEFFECTIVE_DYNAMIC_IMPORT` 只剩 3 条 TOML 数据文件警告（`bondage/types.toml` 插件默认与 mod 各一条、`h-hypnosis roleplay.toml` 一条；在 Task 10 的 spec 状态里注明转交 D）；`npm run typecheck`、相关测试、`npm run check:boundaries` 通过。

- [ ] **Step 1: confinement-system 静态引入 TOML**

文件顶部 import 区加：

```ts
import { parse as parseTOML } from '@iarna/toml'
```

第 45、63 行的：

```ts
      const parsed = (await import('@iarna/toml')).parse(raw) as { modes?: TrainingModeDef[] }
```

改为：

```ts
      const parsed = parseTOML(raw) as { modes?: TrainingModeDef[] }
```

- [ ] **Step 2: ModSelect.vue 静态引入 TOML**

`<script setup>` 顶部加：

```ts
import { parse as parseTOML } from '@iarna/toml'
```

删除第 41 行 `const { parse: parseTOML } = await import('@iarna/toml')`。若 `onMounted` 内已无 `await`，去掉回调的 `async`。

- [ ] **Step 3: native-commands 静态引入 core 模块**

`src/ui/native-commands.ts` 顶部加：

```ts
import { autoSave } from '../core/save-system'
import { gameContext } from '../core/game-context'
import { modLoader } from '../core/mod-loader'
import { conditionEngine } from '../core/condition-engine'
import { eventBus } from '../core/event-bus'
```

删除以下 5 行（调用点改用顶部 import）：

```ts
        const { autoSave } = await import('../core/save-system')        // :137
      const { gameContext } = await import('../core/game-context')      // :151
      const { modLoader } = await import('../core/mod-loader')          // :156
      const { conditionEngine } = await import('../core/condition-engine') // :213
      const { eventBus } = await import('../core/event-bus')            // :226
```

`@premises` 的 handler 去掉 `async`（已无 `await`）；`exit_to_title`（仍有 `await autoSave`）与 `@testcombat`（仍有 `await eventBus.emit`）保持 `async`。

- [ ] **Step 4: main.ts 去掉无效动态 import**

顶部 import 区加：

```ts
import { saveGame, autoSave } from './core/save-system'
```

`registerCrashSave` 内（原 62-65 行）改为：

```ts
    void saveGame('99', uiStore.toSaveData(), '崩溃存档')
      .then(() => {
        errorReporter.report({
          source: 'main',
          severity: 'error',
          message: '发生错误，当前游戏状态已存入 99 号存档位（可读回继续/排查）',
          suggestion: '99 槽为崩溃专用存档；如需手动存档请使用 SAVE 面板',
        })
      })
      .catch(() => {
        // 注释：崩溃存档失败静默（尽力而为，禁止再抛）
      })
```

`registerPagehideAutoSave` 内（原 87-90 行）改为：

```ts
    autoSave(uiStore.toSaveData(), '页面关闭自动存档')
      .catch(() => {
        // 注释：尽力而为，失败静默
      })
```

- [ ] **Step 4b: 清理 UI 桥与存档面板的同类动态 import**

`src/ui/engine-ui-bridge.ts`：
- 顶部静态引入 `import { autoSave } from '../core/save-system'` 与 `import { errorReporter } from '../core/error-reporter'`。
- 删除第 196 行 `const { autoSave } = await import('../core/save-system')`、第 200 行 `const { errorReporter } = await import('../core/error-reporter')`，改用静态符号。
- 第 248 行 `import('../core/error-reporter').then(({ errorReporter }) => {` 改为直接使用静态 `errorReporter`（保留回调内原有逻辑）。

`src/ui/components/SavePanel.vue`：
- `<script setup>` 顶部静态引入：

```ts
import { getSaveSlots, getSaveMemory, saveGame, setSaveMemory, loadAndRestoreSave, deleteSave, exportSave, importSave } from '../../core/save-system'
```

- 删除第 73、119、139、158、172、199 行的 6 处 `await import('../../core/save-system')` 解构，改用上面的静态符号。

行为必须逐位不变；不得改业务逻辑。

- [ ] **Step 5: 验证**

Run: `npm run typecheck`
Expected: 通过。

Run: `npx vitest run src/plugins/confinement-system/confinement-system.test.ts src/plugins/boot-smoke.test.ts src/plugins/e2e-flow.test.ts`
Expected: 全部 PASS。

Run: `npm run check:boundaries`
Expected: 通过（1 条已登记例外）。

Run: `npm run build`
Expected: 构建成功；`INEFFECTIVE_DYNAMIC_IMPORT` 只剩 3 条 TOML 数据文件警告（`bondage/types.toml` 插件默认与 mod 各一条、`h-hypnosis roleplay.toml` 一条）。

- [ ] **Step 6: 提交**

```bash
git add src/plugins/confinement-system/index.ts src/ui/views/ModSelect.vue src/ui/native-commands.ts src/main.ts
git commit -m "refactor(eng): 移除无效动态 import，构建警告仅剩数据所有权两条"
```

---

## Task 3: 测试基座扩展（`loadAllTestPlugins` + boot 选项）

**Files:**
- Modify: `src/utils/test-helpers.ts:5-16`（imports）、`:18-53`（boot 函数）

**Interfaces:**
- Produces:
  - `loadAllTestPlugins(): Promise<PluginManager>`
  - `BootTestPluginsOptions = { playerId?: string; bindings?: Record<string, Record<string, string>>; locationId?: string | null; selectedCharacterId?: string | null; beforePlugins?: () => void | Promise<void> }`
  - `bootTestPlugins(modName?: string, options?: BootTestPluginsOptions): Promise<PluginManager>`
- Consumes: Task 2 的 `discoverPlugins()`。

- [ ] **Step 1: 改 test-helpers**

在 `src/utils/test-helpers.ts`：
- 删除对 `PluginManager` 之外不再需要的 import 时以 typecheck 为准；新增：

```ts
import { discoverPlugins, warnMissingPluginTomls } from '../core/plugin-discovery'
import type { LoadedMod } from '../core/mod-loader'
```

- 把第 23-53 行的 `bootTestPlugins` 整体替换为：

```ts
export interface BootTestPluginsOptions {
  /** 覆盖玩家角色 id；默认 mod.playerCharacter ?? 'player' */
  playerId?: string
  /** 传给 bindingResolver 的绑定表；默认 mod.bindings（个别测试传 {} 隔离绑定） */
  bindings?: Record<string, Record<string, string>>
  /** 覆盖起始地点 id；null = 不设置地点；默认 mod.startingLocation ?? 第一个地点 */
  locationId?: string | null
  /** 设置选中角色；undefined = 不触碰 */
  selectedCharacterId?: string | null
  /** 插件加载前的测试专属准备（注册实体/地点等） */
  beforePlugins?: () => void | Promise<void>
}

/** 只做「发现全部引擎插件 → loadPlugins」；调用方自己完成 mod 加载与上下文准备 */
export async function loadAllTestPlugins(): Promise<PluginManager> {
  const pluginManager = new PluginManager(apiSystem, eventBus, new SlotRegistry(), commandRegistry)
  const { enginePlugins } = discoverPlugins()
  await pluginManager.loadPlugins(enginePlugins, new Map())
  return pluginManager
}

/**
 * 真实启动一遍引擎插件集（与 main.ts 同源：loadMod → bindings/condition → PluginManager）。
 * 集成测试统一复用，避免各自手写 boot 或手工镜像前提注册（镜像会漂移）。
 * 调用方负责按需重置额外状态（时间、选中角色等）。
 */
export async function bootTestPlugins(
  modName = 'test-mod',
  options: BootTestPluginsOptions = {},
): Promise<PluginManager> {
  entitySystem.clear()
  commandRegistry.clear()
  errorReporter.clear()
  conditionEngine.clear()

  await modLoader.loadMod(modName)
  const mod = modLoader.getMod() as LoadedMod | null
  if (!mod) throw new Error(`测试模组加载失败：${modName}`)
  bindingResolver.loadBindings(options.bindings ?? mod.bindings)
  conditionRegistry.clear()
  conditionRegistry.registerFromAttributes(mod.attributes)
  conditionRegistry.registerFromBindings(mod.bindings)

  gameContext.setPlayer(options.playerId ?? mod.playerCharacter ?? 'player')
  if (options.locationId !== null) {
    const startLoc: any = options.locationId
      ? entitySystem.get('location', options.locationId)
      : entitySystem.get('location', mod.startingLocation ?? '') ?? mod.locations.values().next().value
    if (startLoc) gameContext.setLocation(startLoc)
  }
  if (options.selectedCharacterId !== undefined) {
    gameContext.setSelectedCharacterId(options.selectedCharacterId)
  }

  await options.beforePlugins?.()
  const discovery = discoverPlugins()
  warnMissingPluginTomls(discovery)
  const pluginManager = new PluginManager(apiSystem, eventBus, new SlotRegistry(), commandRegistry)
  await pluginManager.loadPlugins(discovery.enginePlugins, new Map())
  return pluginManager
}
```

> 注：`config.gameContext` 的 `setSelectedCharacterId` 已存在（`src/core/game-context.ts:72`）。

- [ ] **Step 2: 跑现有两个消费方**

Run: `npx vitest run src/plugins/talk-common-data.test.ts src/plugins/premise-ownership.test.ts`
Expected: 全部 PASS。

- [ ] **Step 3: 类型检查**

Run: `npm run typecheck`
Expected: 通过。

- [ ] **Step 4: 提交**

```bash
git add src/utils/test-helpers.ts
git commit -m "test(eng): 测试基座支持完整 boot 与插件全量加载两种入口"
```

---

## Task 4: 迁移「完整 boot」测试副本（批次 A：冒烟/根目录集成）

**Files（4 个）:**
- Modify: `src/plugins/boot-smoke.test.ts`
- Modify: `src/plugins/condition-smoke.test.ts`
- Modify: `src/plugins/exposure-system.test.ts`
- Modify: `src/plugins/follow-system.test.ts`

**Interfaces:**
- Consumes: Task 3 的 `bootTestPlugins`。

**通用替换规则：** 每个文件的 `beforeAll` 中，从全局状态 clear / `loadMod` 开始，到 `await pluginManager.loadPlugins(...)` 结束的整段，替换为下表的单行调用；保留 `beforeAll` 之后与该测试自身相关的准备（注册 NPC、`registerNoSaveMode`、设置选中角色等）。随后加 `import { bootTestPlugins } from '../utils/test-helpers'`，跑 `npm run typecheck` 删除它报告为未使用的 import。

| 文件 | 替换为 |
|------|--------|
| `src/plugins/boot-smoke.test.ts` | `await bootTestPlugins('test-mod')` |
| `src/plugins/condition-smoke.test.ts` | `await bootTestPlugins('test-mod')`，随后补 `mod = modLoader.getMod() as LoadedMod` 与 `gc = gameContext.getContext()`（文件后面的用例还要用 `mod`/`gc`） |
| `src/plugins/exposure-system.test.ts` | `await bootTestPlugins('test-mod', { locationId: 'town_square' })`（NPC 注册保留在 boot 之后） |
| `src/plugins/follow-system.test.ts` | `await bootTestPlugins('test-mod', { bindings: {}, beforePlugins: () => { entitySystem.register('location', 'forest', { id: 'forest', name: '森林', parent: 'town_square', type: 'field', tags: [] }) } })` |

> `condition-smoke` 的 `mod` 原本在 boot 中赋值；`bootTestPlugins` 不返回 mod，所以 boot 后补一行读取。`boot-smoke` 原本自己调用 `warnMissingPluginTomls()`，现在 `bootTestPlugins` 内部已调用，删除该行即可。

- [ ] **Step 1: 迁移 boot-smoke**
- [ ] **Step 2: 跑它**：`npx vitest run src/plugins/boot-smoke.test.ts` → PASS
- [ ] **Step 3: 迁移 condition-smoke**
- [ ] **Step 4: 跑它**：`npx vitest run src/plugins/condition-smoke.test.ts` → PASS
- [ ] **Step 5: 迁移 exposure-system**
- [ ] **Step 6: 跑它**：`npx vitest run src/plugins/exposure-system.test.ts` → PASS
- [ ] **Step 7: 迁移 follow-system**
- [ ] **Step 8: 跑它**：`npx vitest run src/plugins/follow-system.test.ts` → PASS
- [ ] **Step 9: 类型检查 + 提交**

Run: `npm run typecheck`
Expected: 通过（若有未使用 import 报错，只删除该文件里被报的 import）。

```bash
git add src/plugins/boot-smoke.test.ts src/plugins/condition-smoke.test.ts src/plugins/exposure-system.test.ts src/plugins/follow-system.test.ts
git commit -m "test(eng): 冒烟/暴露/跟随测试改用 bootTestPlugins"
```

---

## Task 5: 迁移「完整 boot」测试副本（批次 B：插件目录 + core 契约）

**Files（6 个）:**
- Modify: `src/core/character-contract.test.ts`
- Modify: `src/plugins/confinement-system/confinement-system.test.ts`
- Modify: `src/plugins/h-npc-ai/h-npc-ai.test.ts`
- Modify: `src/plugins/npc-ai-system/npc-ai-system.test.ts`
- Modify: `src/plugins/random-event-system/random-event-system.test.ts`
- Modify: `src/plugins/sleep-system/sleep-system.test.ts`

**通用替换规则：** 同 Task 4。import 路径：core 测试 `'../utils/test-helpers'`，插件测试 `'../../utils/test-helpers'`。

| 文件 | 替换为 |
|------|--------|
| `src/core/character-contract.test.ts` | `await bootTestPlugins('test-mod')`（该文件用动态 import 拼 boot，整段删除） |
| `src/plugins/confinement-system/confinement-system.test.ts` | `await bootTestPlugins('test-mod')` |
| `src/plugins/h-npc-ai/h-npc-ai.test.ts` | `await bootTestPlugins('test-mod')` |
| `src/plugins/npc-ai-system/npc-ai-system.test.ts` | `await bootTestPlugins('test-mod')` |
| `src/plugins/random-event-system/random-event-system.test.ts` | `await bootTestPlugins('test-mod')` |
| `src/plugins/sleep-system/sleep-system.test.ts` | `await bootTestPlugins('test-mod', { locationId: 'tavern', selectedCharacterId: null })` |

- [ ] **Step 1: 逐个迁移并跑对应测试**

每迁移一个文件立即运行它（`npx vitest run <file>`），必须 PASS 才进入下一个：
`src/core/character-contract.test.ts` → `src/plugins/confinement-system/confinement-system.test.ts` → `src/plugins/h-npc-ai/h-npc-ai.test.ts` → `src/plugins/npc-ai-system/npc-ai-system.test.ts` → `src/plugins/random-event-system/random-event-system.test.ts` → `src/plugins/sleep-system/sleep-system.test.ts`

- [ ] **Step 2: 类型检查**

Run: `npm run typecheck`
Expected: 通过（未使用 import 按报错逐个删除）。

- [ ] **Step 3: 提交**

```bash
git add src/core/character-contract.test.ts src/plugins/confinement-system/confinement-system.test.ts src/plugins/h-npc-ai/h-npc-ai.test.ts src/plugins/npc-ai-system/npc-ai-system.test.ts src/plugins/random-event-system/random-event-system.test.ts src/plugins/sleep-system/sleep-system.test.ts
git commit -m "test(eng): 插件目录与角色契约测试改用 bootTestPlugins"
```

---

## Task 6: 迁移「局部 boot」测试副本（批次 A：H/物品/饥饿）

**Files（7 个）:**
- Modify: `src/plugins/h-core/anger-system.test.ts`
- Modify: `src/plugins/h-core/index.test.ts`
- Modify: `src/plugins/h-ejaculation/index.test.ts`
- Modify: `src/plugins/h-group-sex/index.test.ts`
- Modify: `src/plugins/h-pregnancy/index.test.ts`
- Modify: `src/plugins/hunger-system/index.test.ts`
- Modify: `src/plugins/inventory-system/index.test.ts`

**Interfaces:**
- Consumes: Task 3 的 `loadAllTestPlugins`。

**通用替换规则：** 这些文件的 `beforeAll` 自己完成 `loadMod`/上下文准备，只在局部 `bootPlugins()` 里重复 glob。把 `bootPlugins()` 的函数体（从 `const pluginManager = new PluginManager(...)` 到 `await pluginManager.loadPlugins(...)`）整体替换为：

```ts
  await loadAllTestPlugins()
```

加 `import { loadAllTestPlugins } from '../../utils/test-helpers'`。函数名与调用点保持不变（最小 diff）。若 `bootPlugins` 因此只剩一行，可把调用点直接改成 `await loadAllTestPlugins()` 并删除函数。

- [ ] **Step 1: 逐个迁移并跑对应测试**

每迁移一个立即 `npx vitest run <file>`，必须 PASS：
`h-core/anger-system.test.ts` → `h-core/index.test.ts` → `h-ejaculation/index.test.ts` → `h-group-sex/index.test.ts` → `h-pregnancy/index.test.ts` → `hunger-system/index.test.ts` → `inventory-system/index.test.ts`

- [ ] **Step 2: 类型检查 + 提交**

Run: `npm run typecheck`
Expected: 通过。

```bash
git add src/plugins/h-core/anger-system.test.ts src/plugins/h-core/index.test.ts src/plugins/h-ejaculation/index.test.ts src/plugins/h-group-sex/index.test.ts src/plugins/h-pregnancy/index.test.ts src/plugins/hunger-system/index.test.ts src/plugins/inventory-system/index.test.ts
git commit -m "test(eng): H/物品/饥饿测试删除重复插件 glob"
```

---

## Task 7: 迁移「局部 boot」测试副本（批次 B：任务/端到端/状态）

**Files（5 个）:**
- Modify: `src/plugins/quest-system/quest-system.test.ts`
- Modify: `src/plugins/audit-i-regression.test.ts`
- Modify: `src/plugins/e2e-flow.test.ts`
- Modify: `src/plugins/new-game-flow.test.ts`
- Modify: `src/plugins/unconscious-experience.test.ts`

**通用替换规则：** 同 Task 6（把局部 boot 的 glob 段替换为 `await loadAllTestPlugins()`；直接位于 `src/plugins/` 的文件 import `'../utils/test-helpers'`，子目录文件 import `'../../utils/test-helpers'`）。

- [ ] **Step 1: 逐个迁移并跑对应测试**

每迁移一个立即 `npx vitest run <file>`，必须 PASS：
`quest-system/quest-system.test.ts` → `audit-i-regression.test.ts` → `e2e-flow.test.ts` → `new-game-flow.test.ts` → `unconscious-experience.test.ts`

- [ ] **Step 2: 全局确认没有漏网的 boot 副本**

Run: `grep -rn "import.meta.glob('/src/plugins/\*" src --include="*.ts"`（Windows 用 `Select-String` 等价命令）
Expected: 只剩 `src/core/plugin-discovery.ts` 一处（`test-helpers.ts` 不再自己 glob）。

- [ ] **Step 3: 类型检查 + 提交**

Run: `npm run typecheck`
Expected: 通过。

```bash
git add src/plugins/quest-system/quest-system.test.ts src/plugins/audit-i-regression.test.ts src/plugins/e2e-flow.test.ts src/plugins/new-game-flow.test.ts src/plugins/unconscious-experience.test.ts
git commit -m "test(eng): 任务/端到端/状态测试删除重复插件 glob"
```

---

## Task 8: ESLint + Prettier

**Files:**
- Create: `eslint.config.js`
- Create: `.prettierrc.json`
- Create: `.prettierignore`
- Modify: `package.json`

**Interfaces:**
- Produces: `npm run lint`、`npm run lint:fix`、`npm run format`。

- [ ] **Step 1: 安装依赖**

```bash
npm install -D eslint @eslint/js typescript-eslint eslint-plugin-vue vue-eslint-parser globals prettier eslint-config-prettier
```

截至 2026-12-08 查询到的解析版本：eslint 10.16.0、typescript-eslint 8.75.0、eslint-plugin-vue 10.13.0、vue-eslint-parser 10.5.1、prettier 3.10.2、eslint-config-prettier 10.1.9、globals 17.15.0。typescript-eslint 的 peer 范围是 `typescript >=4.8.4 <6.1.0`，项目 TS 6.0.2 在范围内。

- [ ] **Step 2: 写 ESLint 配置**

创建 `eslint.config.js`：

```js
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import pluginVue from 'eslint-plugin-vue'
import globals from 'globals'
import prettier from 'eslint-config-prettier'

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'docs/**', 'mods/**', 'coverage/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    files: ['**/*.{ts,tsx,vue}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      // 现有代码有大量 any（工作流 D 收敛），先保留为 warning 不阻塞
      '@typescript-eslint/no-explicit-any': 'warn',
      // tsc 的 noUnusedLocals/noUnusedParameters 已覆盖，避免双重报错
      '@typescript-eslint/no-unused-vars': 'off',
      'no-unused-vars': 'off',
      // 现有空 catch 块都有注释说明
      'no-empty': ['error', { allowEmptyCatch: true }],
      // App.vue 等既有单词组件名
      'vue/multi-word-component-names': 'off',
    },
  },
  prettier,
)
```

- [ ] **Step 3: 写 Prettier 配置**

创建 `.prettierrc.json`：

```json
{
  "semi": false,
  "singleQuote": true,
  "printWidth": 120,
  "trailingComma": "all"
}
```

创建 `.prettierignore`：

```
dist
node_modules
docs
mods
package-lock.json
```

- [ ] **Step 4: 注册脚本**

`package.json` 的 `scripts` 增加：

```json
"lint": "eslint src",
"lint:fix": "eslint src --fix",
"format": "prettier --write"
```

- [ ] **Step 5: 跑 lint 并分级处理**

Run: `npm run lint`

处理策略（不得跳过 error）：
1. `@typescript-eslint/no-explicit-any`、`@typescript-eslint/no-unused-vars` 已按配置降级/关闭。
2. 正确性类 error（`no-undef`、`no-unreachable`、`no-dupe-keys`、`vue/no-parsing-error`、`vue/no-dupe-keys` 等）**必须修代码**。
3. 同一风格类规则出现 >20 处时，降到 `warn` 并在 `eslint.config.js` 该规则上写一行理由注释；<20 处则修掉。
4. 处理完再跑 `npm run lint`，Expected: 退出码 0（允许 warning）。

- [ ] **Step 6: 只格式化新增/改写文件**

```bash
npx prettier --write eslint.config.js .prettierrc.json scripts/check-boundaries.cjs src/core/plugin-discovery.ts src/core/plugin-discovery.test.ts
```

Run: `npx prettier --check eslint.config.js .prettierrc.json scripts/check-boundaries.cjs src/core/plugin-discovery.ts src/core/plugin-discovery.test.ts`
Expected: `All matched files use Prettier code style!`

- [ ] **Step 7: 提交**

```bash
git add eslint.config.js .prettierrc.json .prettierignore package.json package-lock.json
git commit -m "chore(eng): ESLint flat config + Prettier 基线"
```

---

## Task 9: GitHub Actions CI

**Files:**
- Create: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: `check:boundaries`（Task 1）、`lint`（Task 8）、既有 `typecheck/test/check:catalog/validate`。

- [ ] **Step 1: 写 workflow**

创建 `.github/workflows/ci.yml`：

```yaml
name: CI

on:
  pull_request:
  push:
    branches: [main]

jobs:
  verify:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - run: npm run typecheck
      - run: npm run lint
      - run: npm run check:boundaries
      - run: npm test
      - run: npm run check:catalog
      - run: npm run validate
```

- [ ] **Step 2: 本地模拟 CI（除 GitHub runner 环境外全部命令）**

Run:
```bash
npm run typecheck
npm run lint
npm run check:boundaries
npm test
npm run check:catalog
npm run validate
```
Expected: 全部退出码 0。

- [ ] **Step 3: 提交**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: typecheck + lint + 边界检查 + 全量测试 + catalog/validate"
```

> CI 真正跑绿只能在 push/PR 后验证；本地以上命令全绿是推送前提。

---

## Task 10: 文档同步 + 全量验证

**Files:**
- Modify: `docs/developer-handbook.md`（测试分层一节附近 + 核心模块表）
- Modify: `开发检查清单.md`（架构层一致性）
- Modify: `docs/plugin-author-guide.md`（注意事项）
- Modify: `docs/superpowers/specs/2026-12-08-remaining-structural-work.md`（状态表 E 行）

- [ ] **Step 1: 更新 developer-handbook**

在「测试分层（2026-09-11）」一节之后追加：

```md
### 测试基座与插件发现（2026-12-08）

- 全量插件 boot：`bootTestPlugins(modName?, options?)`（`src/utils/test-helpers.ts`）——与 `main.ts` 同源（loadMod → bindings/condition → player/location → 插件）。选项：`bindings`（覆盖绑定表，默认 mod.bindings）、`locationId`（`null` = 不设地点）、`selectedCharacterId`、`beforePlugins`（插件加载前的测试专属准备）。
- 自定义 boot 流程：`loadAllTestPlugins()` 只负责「创建 PluginManager + 发现全部引擎插件 + loadPlugins」，测试自己完成 mod 加载与上下文准备。
- 插件发现只有一份实现：`src/core/plugin-discovery.ts` 的 `discoverPlugins()`；禁止在 main/测试里再写 `import.meta.glob('/src/plugins/...')`。
- 三层边界：`npm run check:boundaries`（`scripts/check-boundaries.cjs`）。跨插件 import 例外必须登记在脚本的 `EXCEPTIONS` 并写明理由。
```

核心模块表加一行：

```md
| plugin-discovery | core/plugin-discovery.ts | 插件发现（唯一实现）/孤儿插件检测 |
```

- [ ] **Step 2: 更新开发检查清单**

在「架构层一致性」小节末尾追加：

```md
- [ ] `npm run check:boundaries` 通过（core 不 import plugins/ui/mods；插件之间无未登记 import）
- [ ] 新增跨插件 import 例外已登记在 `scripts/check-boundaries.cjs` 的 `EXCEPTIONS` 并写明理由
```

- [ ] **Step 3: 更新 plugin-author-guide**

把「注意事项」里的：

```md
- 禁止直接 import 其他插件源文件——走事件总线 + 公共 API
```

改为：

```md
- 禁止直接 import 其他插件源文件——走事件总线 + 公共 API（`npm run check:boundaries` 会拦截；确需例外时登记到 `scripts/check-boundaries.cjs` 并写明理由）
```

- [ ] **Step 4: 更新交接 spec 状态**

`docs/superpowers/specs/2026-12-08-remaining-structural-work.md` 状态表：

```md
| E 工程基线（lint/边界检查/CI/测试基座） | 已完成（2026-12-08） | 无 |
```

- [ ] **Step 5: 全量验证**

依次运行，全部必须退出 0：

```bash
npm run typecheck
npm run lint
npm run check:boundaries
npm test
npm run check:catalog
npm run validate
npm run build
```

`npm run build` 的输出中不得再出现 `INEFFECTIVE_DYNAMIC_IMPORT`。

- [ ] **Step 6: 提交**

```bash
git add docs/developer-handbook.md 开发检查清单.md docs/plugin-author-guide.md docs/superpowers/specs/2026-12-08-remaining-structural-work.md
git commit -m "docs(eng): 同步插件发现/测试基座/边界检查/CI 工程基线"
```

---

## 验收对照（spec E）

| spec 验收标准 | 对应任务 |
|--------------|----------|
| `npm run lint` 可运行、不跳过 error | Task 8 |
| `npm run check:boundaries` 通过；故意违规会失败 | Task 1 |
| CI 在 PR 上运行且主分支为绿 | Task 9（本地模拟；push 后验证） |
| `npm run build` 无 `INEFFECTIVE_DYNAMIC_IMPORT` | Task 2 |
| 统一插件发现、推广 `bootTestPlugins()` | Task 2、3、4-7 |
