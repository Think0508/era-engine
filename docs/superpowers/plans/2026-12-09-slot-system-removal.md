# 插槽系统删除实施计划（工作流 C）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 删除从未被渲染过的 `SlotRegistry` / `ctx.ui.registerSlot` 机制，让插件 UI 扩展回归明确路径（CommandRegistry 或 UI 直接读实体状态）。

**Architecture:** 先删消费方（4 个 H 插件注册 + 63 个测试 stub + 3 处 UI TODO），再删运行时管线（`types.ts` → `plugin-manager.ts` → `main.ts`/`AppLayout.vue`/`test-helpers.ts` → 注册表文件），最后清理文档。每一步结束都可编译、可测试。

**Tech Stack:** TypeScript、Vue 3、Vitest。

## Global Constraints

- 遵守 `AGENTS.md`：core 不依赖 plugins/mods；插件只 import 已声明依赖；属性名不硬编码；错误必须 `errorReporter.report(...)`；每改一个系统同步更新唯一权威文档。
- 工作区有大量未提交的既有改动：只改本计划列出的文件，不顺手整理其他改动。
- 不新增兼容层。
- **不提交**：工作区含用户未提交的工作，完成后由用户决定提交范围（本计划不含 commit 步骤）。
- 测试分层：先跑相关单测，再 `npm test`；完成前 `npm run typecheck` + 测试全绿。

---

### Task 1: 删除 4 个 H 插件的插槽注册

**Files:**
- Modify: `src/plugins/h-hidden/scene.ts:376-387`
- Modify: `src/plugins/h-exposure/scene.ts:258-270`
- Modify: `src/plugins/h-hypnosis/index.ts:464-472`
- Modify: `src/plugins/h-group-sex/index.ts:452-460`

**Interfaces:**
- Consumes: 现有 `ctx.ui.registerSlot`（Task 4 才删除）
- Produces: 这些插件不再向任何 UI 注册内容；`getMode` 等函数仍被其他代码使用，不要删

- [ ] **Step 1: 删除 h-hidden 的注册块**（保留文件末尾的 `}`）

```ts
  // 注释：注册 UI 插槽 — 隐奸状态标签
  try {
    ctx.ui.registerSlot('character-tag', {
      id: 'hidden-sex-tag',
      component: 'HiddenSexTag' as any,   // 注释：TODO — 创建 Vue 组件
      priority: 50,
      condition: (gameCtx: any) => {
        if (!gameCtx?.selectedCharacterId) return false
        return getMode(gameCtx.selectedCharacterId) >= 1
      },
    })
  } catch { /* UI 未就绪 */ }
```

- [ ] **Step 2: 删除 h-exposure 的注册块**

```ts
  // 注释：注册 UI 插槽 — 露出状态标签 `<露>`
  // TODO: 创建 Vue 组件（与 h-hidden HiddenSexTag 同为半成品占位，H UI 完整版落地）
  try {
    ctx.ui.registerSlot('character-tag', {
      id: 'exposure-tag',
      component: 'ExposureTag' as any,
      priority: 60,
      condition: (gameCtx: any) => {
        if (!gameCtx?.selectedCharacterId) return false
        return getMode(gameCtx.selectedCharacterId) >= 1
      },
    })
  } catch { /* UI 未就绪 */ }
```

- [ ] **Step 3: 删除 h-hypnosis 的注册块**

```ts
  // 注册 UI 插槽 — 催眠状态标签
  try {
    ctx.ui.registerSlot('character-tag', {
      id: 'hypnosis-tag',
      component: 'HypnosisTag' as any,
      priority: 40,
      condition: (gc: any) => gc?.selectedCharacterId ? (getUnconsciousH(gc.selectedCharacterId) >= 4 && getUnconsciousH(gc.selectedCharacterId) <= 7) : false,
    })
  } catch { /* UI 未就绪 */ }
```

- [ ] **Step 4: 删除 h-group-sex 的注册块**

```ts
  // 注释：Step 11 — 注册 UI 插槽 — 群交状态标签
  try {
    ctx.ui.registerSlot('character-tag', {
      id: 'group-sex-tag',
      component: 'GroupSexTag' as any,
      priority: 45,
      condition: () => groupSexMode,
    })
  } catch { /* UI 未就绪 */ }
```

- [ ] **Step 5: 验证**

Run: `npm run typecheck`
Expected: 通过（此时 `ctx.ui` 仍存在）。

Run: `Get-ChildItem src/plugins -Recurse -Filter *.ts | Where-Object { $_.Name -notlike '*.test.ts' } | Select-String -Pattern 'registerSlot'`
Expected: 无输出。

---

### Task 2: 删除 63 个测试文件中的 `ui: { registerSlot }` stub

**Files:**（每个文件只有一处，形态见下）

`src/plugins/body-shape-system/`：`acg.test.ts`、`attribute-table.test.ts`、`body-shape-system.test.ts`、`body-fat.test.ts`、`circumference.test.ts`、`height.test.ts`、`leg.test.ts`、`male-initials.test.ts`、`shoulder.test.ts`、`vagina.test.ts`、`weight.test.ts`

`src/core/`：`settle-fidelity.test.ts`

`src/plugins/` 其他：
`chain-flow.test.ts`、`dialogue-weight.test.ts`、`gain-rule-system/gain-rule-system.test.ts`、`character-system/character-system.test.ts`、`combat-base/combat-base.test.ts`、`combat-wuxia/battle-effects.test.ts`、`combat-wuxia/combat-wuxia.test.ts`、`confinement-system/confinement-system.test.ts`、`counter-system/counter-system.test.ts`、`effect-system/effect-system.test.ts`、`h-core/favorite.test.ts`、`h-core/persona-attributes.test.ts`、`h-mark.test.ts`、`h-time-stop/h-time-stop.test.ts`、`hidden-sex-realtime.test.ts`、`jj-premise.test.ts`、`manual-system/manual-demo-integration.test.ts`、`manual-system/manual-system.test.ts`、`orgasm-release.test.ts`、`phase-h-integration.test.ts`、`premise-instruct.test.ts`、`status-system/index.test.ts`、`talk-common-behavior.test.ts`、`talk-common-default-talk.test.ts`

`src/plugins/instruction-*.test.ts`（27 个）：
`instruction-apologize`、`instruction-ask-target-rest`、`instruction-birth-control-pills`、`instruction-chat`、`instruction-clomid`、`instruction-follow`、`instruction-foreplay-a`、`instruction-foreplay-b`、`instruction-foreplay-c`、`instruction-foreplay-d`、`instruction-insert-a`、`instruction-insert-b`、`instruction-insert-c`、`instruction-item`、`instruction-kiss-h`、`instruction-listen-complaint`、`instruction-philter`、`instruction-rest`、`instruction-sex-base-a`、`instruction-sex-base-b`、`instruction-sleeping-pills`、`instruction-sm`、`instruction-stroke`、`instruction-take-shower`、`instruction-touch-rest`、`instruction-touch-trio`、`instruction-wait-upon`

**Interfaces:**
- Consumes: 无
- Produces: 测试 stub 上下文不再声明 `ui` 成员

- [ ] **Step 1: 删除两种形态**

形态 A（单行对象，删除尾部成员）：

```ts
// 改前
const stubCtx: any = { api: apiSystem, events: eventBus, commands: commandRegistry, ui: { registerSlot: () => {} } }
// 改后
const stubCtx: any = { api: apiSystem, events: eventBus, commands: commandRegistry }
```

形态 B（多行对象，删除整行）：

```ts
// 删除这一行（含逗号）
  ui: { registerSlot: () => {} },
```

`phase-h-integration.test.ts:555` 属于形态 A 的变体，同样删除 `, ui: { registerSlot: () => {} }`。

- [ ] **Step 2: 验证为零**

Run: `Get-ChildItem src -Recurse -Filter *.test.ts | Select-String -Pattern 'registerSlot'`
Expected: 无输出。

- [ ] **Step 3: 验证编译与测试**

Run: `npm run typecheck`
Expected: 通过。

Run: `npm test`
Expected: 全部通过（此时运行时插槽机制仍在，删 stub 无行为影响）。

---

### Task 3: 删除 UI 组件里的插槽 TODO 注释

**Files:**
- Modify: `src/ui/components/DailyMenu.vue:88-89`
- Modify: `src/ui/components/LookSection.vue:69-70`
- Modify: `src/ui/components/StatusSection.vue:116-117`
- Modify: `src/ui/components/SystemPanel.vue:6`

**Interfaces:**
- Consumes: 无
- Produces: 无

- [ ] **Step 1: 删除 DailyMenu 的两行**

```html
    <!-- 注释：daily-menu 插槽（插件可注册更多菜单项） -->
    <!-- TODO(phase-6+): 插件通过 SlotRegistry 注册 daily-menu 插槽 -->
```

- [ ] **Step 2: 删除 LookSection 的两行**

```html
    <!-- 注释：look-extra 插槽（插件扩展） -->
    <!-- TODO(phase-6+): 插件通过 SlotRegistry 注册 look-extra -->
```

- [ ] **Step 3: 删除 StatusSection 的两行**

```html
      <!-- 注释：status-extra 插槽（插件扩展） -->
      <!-- TODO(phase-6+): 插件通过 SlotRegistry 注册 status-extra -->
```

- [ ] **Step 4: 改 SystemPanel 头注释**

```ts
// 改前
// 面板内容通过 slot registry 注册（system-panel-{id} 插槽）
// 改后
// 面板内容按 uiStore.activePanel 渲染
```

---

### Task 4: 删除运行时管线与注册表文件

**Files:**
- Modify: `src/core/types.ts:1,96-101,113-115`
- Modify: `src/core/plugin-manager.ts:7,9-14,41,47-57,294-301`
- Modify: `src/main.ts:20,115-117,179`
- Modify: `src/ui/layout/AppLayout.vue:4,7,18-20`
- Modify: `src/utils/test-helpers.ts:16,35,78`
- Modify: `src/plugins/phase-6-integration.test.ts:11,56,76-77`
- Delete: `src/ui/slots/slot-registry.ts`
- Delete: `src/ui/slots/slot-registry.test.ts`

**Interfaces:**
- Consumes: Task 1-3 已删除所有消费方
- Produces: `PluginManager` 构造签名变为 `(apiSystem, eventBus, commandRegistry?)`；`PluginContext` 不再有 `ui` 成员

- [ ] **Step 1: 删除 types.ts 的 UISlotItem 与 PluginContext.ui**

删除 `import type { Component } from 'vue'`（`Component` 只被 UISlotItem 使用）：

```ts
export interface UISlotItem {
  id: string
  component: Component
  priority: number
  condition?: (ctx: GameContext) => boolean
}
```

删除 `PluginContext` 中的：

```ts
  ui: {
    registerSlot: (slotName: string, item: UISlotItem) => void
  }
```

- [ ] **Step 2: 删除 plugin-manager.ts 的插槽管线**

删除 import：

```ts
import type { UISlotItem } from './types'
```

删除接口：

```ts
// 注释：SlotRegistry 最小结构接口——core 不依赖 ui 层实现，只声明所需方法
// 真实 SlotRegistry 类（src/ui/slots/slot-registry.ts）结构兼容此接口
export interface SlotRegistryLike {
  register(slotName: string, item: UISlotItem): void
  unregister(slotName: string, id: string): void
}
```

删除字段与构造参数：

```ts
  private slotRegistry: SlotRegistryLike | null
```

```ts
  constructor(
    apiSystem: ApiSystem,
    eventBus: EventBus,
    commandRegistry: CommandRegistry | null = null,
  ) {
```

（同时删除 `this.slotRegistry = slotRegistry`。）

删除 PluginContext 构造里的整个 `ui` 段：

```ts
      ui: {
        // 注释：registerSlot——真正注册到 SlotRegistry（当前空实现→真实注入）
        registerSlot: (slotName: string, item: any) => {
          if (this.slotRegistry) {
            this.slotRegistry.register(slotName, item)
          }
        },
      },
```

- [ ] **Step 3: 更新 main.ts**

删除 import：

```ts
import { SlotRegistry, SLOT_REGISTRY_KEY } from './ui/slots/slot-registry'
```

删除创建与 provide：

```ts
  // 注释：1. 创建 SlotRegistry 并 provide（供 UI 插槽用）
  const slotRegistry = new SlotRegistry()
  app.provide(SLOT_REGISTRY_KEY, slotRegistry)
```

构造改为：

```ts
  const pluginManager = new PluginManager(apiSystem, eventBus, commandRegistry)
```

- [ ] **Step 4: 更新 AppLayout.vue**

```ts
// 改前
import { computed, inject, provide } from 'vue'
// 改后
import { computed } from 'vue'
```

删除：

```ts
import { SlotRegistry, SLOT_REGISTRY_KEY } from '../slots/slot-registry'
```

删除：

```ts
// 注释：使用 main.ts 提供的 SlotRegistry（不存在时自己创建兜底）
const slotRegistry = inject<SlotRegistry>(SLOT_REGISTRY_KEY) ?? new SlotRegistry()
provide(SLOT_REGISTRY_KEY, slotRegistry)
```

- [ ] **Step 5: 更新 test-helpers.ts 与 phase-6-integration.test.ts**

`src/utils/test-helpers.ts`：删除 `import { SlotRegistry } from '../ui/slots/slot-registry'`；两处构造改为：

```ts
  const pluginManager = new PluginManager(apiSystem, eventBus, commandRegistry)
```

`src/plugins/phase-6-integration.test.ts`：删除 `import { SlotRegistry } from '../ui/slots/slot-registry'`、`let slotRegistry: SlotRegistry`、`slotRegistry = new SlotRegistry()`；构造改为：

```ts
    pluginManager = new PluginManager(apiSystem, eventBus, commandRegistry)
```

- [ ] **Step 6: 删除注册表文件**

Run: `git rm src/ui/slots/slot-registry.ts src/ui/slots/slot-registry.test.ts`
Expected: 目录 `src/ui/slots/` 变为空并被移除。

- [ ] **Step 7: 验证**

Run: `npm run typecheck`
Expected: 通过。

Run: `Get-ChildItem src -Recurse -Include *.ts,*.vue | Select-String -Pattern 'registerSlot|SlotRegistry|UISlotItem|SLOT_REGISTRY_KEY'`
Expected: 无输出。

Run: `npm test`
Expected: 全部通过。

---

### Task 5: 文档同步

**Files:**
- Modify: `AGENTS.md:106,176,211`
- Modify: `docs/developer-handbook.md:285-322`
- Modify: `docs/plugin-author-guide.md:52,79-85,94,114`
- Modify: `docs/mod-override.md:72`
- Modify: `CONTEXT.md:87-89`
- Modify: `docs/superpowers/specs/2026-12-08-remaining-structural-work.md:17`

**Interfaces:**
- Consumes: Task 4 已删除代码
- Produces: 文档中不再承诺插槽能力

- [ ] **Step 1: AGENTS.md 三处**

目录树删除 `│   └── slots/               # UI插槽注册系统`，并把上一行 `views/` 的 `├` 改为 `└`。

启动顺序：

```text
// 改前
10. Vue 应用挂载 → Pinia store 初始化 → UI插槽注册 → 首场景渲染
// 改后
10. Vue 应用挂载 → Pinia store 初始化 → 首场景渲染
```

机制文档索引行删除 `UI 插槽 / `（该主题已不存在）。

- [ ] **Step 2: developer-handbook.md 用新小节替换 UI 插槽小节**

删除从 `### UI插槽技术实现` 到 `UISlotItem` 代码块结束（含），替换为：

```markdown
### 插件如何扩展 UI

`SlotRegistry` 已于 2026-12-09 删除（从未有渲染方）。插件不直接扩展 UI：

- **行为入口**：通过 `ctx.commands.register()` 注册指令（见 CommandRegistry）。
- **展示**：UI 组件直接读取实体状态渲染；需要新界面时在 `src/ui/` 添加组件并由引擎接线。
```

保留其后的 `**GameContext 接口定义**`。

- [ ] **Step 3: plugin-author-guide.md 四处**

- 第 52 行：`// 开张期：mod 数据已加载，可以调用 API、注册指令、注册 UI 插槽` → 去掉 `、注册 UI 插槽`。
- 第 79-85 行：删除 `// 4. 注册 UI 插槽（自定义组件）` 及其后的 `ctx.ui.registerSlot(...)` 代码块。
- 第 94 行：`- onEnable：调用 API、注册指令、注册 UI 插槽、注册前提（mod 数据已加载）` → 去掉 `注册 UI 插槽、`。
- 第 114 行：删除表格行 `| UI 插槽 | ctx.ui.registerSlot('slotName', item) | 注册自定义组件 |`。

- [ ] **Step 4: mod-override.md**

删除表格行：

```markdown
| UI 插槽 | `ctx.ui.registerSlot(slotName, item)` 同名 `id` 覆盖 | 同上 |
```

- [ ] **Step 5: CONTEXT.md**

删除词条：

```markdown
**UI slot**:
A named extension point in the UI where plugins and mods register custom components. Managed by the SlotRegistry (ui layer) for non-command visual extensions (e.g. `location-panel` for custom location info, `status-extra` for extra status rows, `look-extra` for custom look content, `daily-menu` for daily menu items, `system-panel` for system panel tabs, `character-panel-tab` for character panel tabs). Commands do NOT use SlotRegistry — they use CommandRegistry. Slot items have id, component, priority, and optional condition; items are sorted by priority (ascending) and filtered by condition at render time.
_Avoid_: Using slots for commands, single global slot, slot without condition support
```

- [ ] **Step 6: spec 状态表**

`| C 插槽系统决策 | 待做（需用户裁决） | 无 |` → `| C 插槽系统决策 | 已完成（2026-12-09，选择删除） | 无 |`

- [ ] **Step 7: 验证**

Run:
`Get-ChildItem src,docs -Recurse -Include *.ts,*.vue,*.md | Where-Object { $_.FullName -notmatch '\\(archive|superpowers)\\' } | Select-String -Pattern 'registerSlot|SlotRegistry'; Select-String -Path AGENTS.md,CONTEXT.md,README.md -Pattern 'registerSlot|SlotRegistry'`
Expected: 无输出（历史归档与计划文档保留原文）。

---

### Task 6: 最终验证

**Files:** 无新增改动

- [ ] **Step 1: 全量验证**

Run: `npm run typecheck`
Expected: 通过。

Run: `npm test`
Expected: 全部通过。

Run: `npm run check:boundaries`
Expected: `[check-boundaries] 通过`。

Run: `npm run build`
Expected: 构建成功。

- [ ] **Step 2: 确认无残留**

Run: `Get-ChildItem src -Recurse -Include *.ts,*.vue | Select-String -Pattern 'registerSlot|SlotRegistry|UISlotItem|SLOT_REGISTRY_KEY'`
Expected: 无输出。

Run: `git status --short`
Expected: 只包含本计划涉及的删除/修改（外加用户原有的未提交改动）。
