# 世界一级干线与古风地理地图 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让世界总览按中国地理与武侠格局呈现古风山水地图、清晰可编辑的 108 条一级干线与可开关密道，并与游戏原生 layout/`MapView` 共用。

**Architecture:** 世界视图直接把“一级代表 place（顶层 place 或区域 `default_entry`）”之间的跨桶真实边投影为可编辑 `real` 干线、其他跨桶边投影为 `shortcut`；视觉坐标与底图路径存入原生 `mods/武侠/maps/layout/world.toml`（`layout.nodes[].place` 存一级代表 place ID）；底图文件存 `mods/武侠/assets/map/world-bg.webp`，经 Map Studio token 鉴权的只读接口按 layout `background` 字段提供。Tasks 1–4 文件完全不相交并行实施，Task 5 由主代理合并接线与端到端验收。

**Tech Stack:** Vue 3 SFC + SVG、TypeScript、Vitest（happy-dom/node）、`@iarna/toml` v2、`@iarna/toml` 序列化器 `serializeLayoutDoc`、Node http（仅监听 127.0.0.1）。

## Global Constraints

- `main` 原地提交、不推送、不建 worktree；`AGENTS.md` 永不修改、永不 `git add`（提交一律显式列出文件路径）。
- 严格遵守 TDD：先写失败测试并确认失败原因正确，再写最小实现使测试通过。
- 文件互斥纪律（并行期间绝不修改分配给其他任务的文件；跨任务集成缺口留给 Task 5 主代理）：
  - Task 1：`scripts/map-studio/layout-background.ts`（新）、`scripts/map-studio/layout-background.test.ts`（新）、`scripts/map-studio/http-api.ts`（仅注册与二进制响应支持）、`scripts/map-studio/server.ts`（仅二进制响应支持）、`tools/map-studio/src/api.ts`、`tools/map-studio/src/api.test.ts`、`tools/map-studio/README.md`。
  - Task 2：`tools/map-studio/src/utils/graph-view.ts`、`tools/map-studio/src/utils/graph-view.test.ts`、`tools/map-studio/src/utils/layout-file.ts`、`tools/map-studio/src/utils/layout-file.test.ts`、`tools/map-studio/src/store.ts`、`tools/map-studio/src/store.test.ts`（如确需改 `store.integration.test.ts` 只改断言、最终测试留给 Task 5）。
  - Task 3：`tools/map-studio/src/components/MapCanvas.vue`、`tools/map-studio/src/components/MapCanvas.test.ts`（仅此两个文件！）。
  - Task 4：`mods/武侠/assets/map/world-bg.webp`（或实际压缩格式扩展名，与 `background` 字段一致）、`mods/武侠/maps/layout/world.toml`、`mods/武侠/maps/world-layout.test.ts`（仅此 `mods/武侠/` 下内容文件；临时生成脚本放 `C:\Users\d\AppData\Local\Temp\opencode\`，不进仓库）。
  - 任何并行任务都不要改 `App.vue`、`App.test.ts`、`package.json`、`tools/map-studio/shared/contracts.ts`、`graph-layout.ts`。
- 并行期测试隔离：运行各自任务的定向 vitest 文件与 eslint；`npm run typecheck:map-studio` 全量类型检查与 `store.integration.test.ts`/`App.test.ts` 留给 Task 5 合并后跑。
- 不添加任何副职、`ai-work.toml`、`ai-entertainment.toml` 或 AI 工种/娱乐占位文件。
- 提交前跑各自范围的测试与 `eslint`，显式 `git add <具体文件>` 提交，报告 commit SHA 与测试输出。

## 跨任务固定接口（所有任务严格遵守，不得改名）

```ts
// graph-view.ts（Task 2 落地）
export interface GraphNodeView {
  // 既有字段保留，新增：
  layoutPlaceId: string
}
export interface GraphEdgeView {
  // 既有字段保留（含 aggregateCount: number，新模型恒为 1）
  kind: 'real' | 'shortcut' // 'aggregate' 移除
}

// layout-file.ts（Task 2 新增导出）
export function layoutsForScope(workspace: ModWorkspaceDto, scopeId: string | null): LayoutDto[]

// store.ts（Task 2 新增暴露给模板/测试）
// store.backgroundUrl: Readonly<ShallowRef<string | null>> 或 ComputedRef<string | null>

// api.ts（Task 1 在 StudioApiClient 新增）
getLayoutBackground(modName: string, layoutId: string): Promise<Blob | null>

// MapCanvas.vue（Task 3 新增 prop、导出纯函数）
// props.backgroundUrl?: string | null（withDefaults 默认 null）
export function borderAnchor(rect: ViewBoxLike, towardX: number, towardY: number): { x: number; y: number }
export function worldTagCategory(node: GraphNodeView): 'city' | 'mountain' | 'sect' | 'water-road' | 'estate'

// MapCanvas.vue move-node emit（Task 3）
// emit('move-node', { place: node.layoutPlaceId, x, y, w, h })  // payload.place 是 layoutPlaceId
```

---

### Task 1: 服务端 layout 底图只读接口与前端 `getLayoutBackground`

**Files:**
- Create: `scripts/map-studio/layout-background.ts`、`scripts/map-studio/layout-background.test.ts`
- Modify: `scripts/map-studio/http-api.ts`（注册路由；若 `StudioHttpResponse` 不支持二进制则最小扩展）、`scripts/map-studio/server.ts`（仅当响应写回不支持 Buffer 时最小扩展）、`tools/map-studio/src/api.ts`、`tools/map-studio/src/api.test.ts`、`tools/map-studio/README.md`

**Interfaces:**
- Consumes: `http-api.ts` 中 `router.register(method, '/api/...', handler)` 路由注册方式与既有 `handleGetMod` 的工作区加载依赖（子代理先读 `http-api.ts` 约 200–320 行与 740–780 行确认 `StudioRouteHandler` 的 `request`/`response` 形状、`request.url`/query 读取方式、工作区缓存加载函数）。
- Produces: `GET /api/studio/mods/:mod/layout-background?layoutId=<id>`；`StudioApiClient.getLayoutBackground(modName: string, layoutId: string): Promise<Blob | null>`。

**规格要点（与 spec §6 完全一致）：**
- `layoutId` 在 `ws.layouts` 找不到或对应布局 `background` 为空：返回 HTTP 404 JSON `{ ok: false, code: 'not_found', message: '...' }`，绝不读文件。
- `background` 允许形式：`"assets/<rel>"`、`"/mods/<mod>/assets/<rel>"`、`"mods/<mod>/assets/<rel>"`（`<mod>` 为 `ws.modName`）。规范化后必须落在 `assets/` 根下；拒绝 `\`、控制字符、空段、`.` 或 `..` 段（400 或 403 JSON，消息含原因）。
- 扩展名仅允许 `.webp`（`image/webp`）、`.png`（`image/png`）、`.jpg`/`.jpeg`（`image/jpeg`），否则 403/400。
- 路径解析基准 `path.resolve(rootDir, 'mods', ws.modName, 'assets')`；对 `assets` 根与候选文件分别 `realpath`，要求 `realCandidate` 严格位于 `realAssets + path.sep` 之内且为普通文件（符号链接逃逸 403；ENOENT 返回 404）。
- 成功响应原始字节 + 上述 MIME + `Cache-Control: private, no-cache` + `X-Content-Type-Options: nosniff`。既有 token/Host/Origin 安全中间件对该路由照常生效（未带 token 请求必须 403）。
- `api.ts` 新增方法：带 token 头请求 `/api/studio/mods/${encodeURIComponent(modName)}/layout-background?layoutId=${encodeURIComponent(layoutId)}`，遵守 `timeoutMs` 超时与取消（参考类内 `request` 方法）；`404` 返回 `null`；其他非 2xx 抛 `ApiClientError`（带 status/code）；2xx 返回 `await res.blob()`。

- [ ] 写失败测试：
  - `layout-background.test.ts`（用临时 `rootDir` 写 `mods/demo/maps/places/a.toml`、合法 layout TOML `background = "assets/map/bg.webp"`、`mods/demo/assets/map/bg.webp` 二进制字节 + 非法逃逸布局变体；用真实 `startStudioServer` 请求）：
    1. 无 token 请求 → 403；
    2. 合法 token + 合法 `layoutId` → 200、`content-type` 为 `image/webp`、响应字节与文件完全一致、含 `nosniff`；
    3. 未知 `layoutId` 或未配置 `background` 的 layout → 404 JSON；
    4. `background` 分别指向 `../secret.png`、`assets/../../meta.toml`、`assets/sub\\evil.png`、`assets/pic.svg`、`assets/pic.exe` → 非 200 且无敏感字节外泄；
    5. 符号链接测试：在临时 `assets/link.png` 创建指向 `assets` 外秘密 PNG 的符号链接（Windows 若无 symlink 权限可跳过该单条断言并在报告中说明），请求其 `layoutId` → 403/404 且不返回秘密字节。
  - `api.test.ts`：mock fetch 验证 URL 编码与 `X-Map-Studio-Token` 头、200 返回 `Blob`、404 返回 `null`、500 抛 `ApiClientError`。
- [ ] 运行 RED → 实现 → GREEN：
  - `npx vitest run --config tools/map-studio/vitest.config.ts scripts/map-studio/layout-background.test.ts tools/map-studio/src/api.test.ts scripts/map-studio/server.test.ts`
  - `npx eslint scripts/map-studio/layout-background.ts scripts/map-studio/layout-background.test.ts scripts/map-studio/http-api.ts tools/map-studio/src/api.ts tools/map-studio/src/api.test.ts`
- [ ] 在 `tools/map-studio/README.md` 增补「世界古风底图（原生 layout `background`）」小段：文件放 `mods/<模组>/assets/...`、layout 写 `background = "assets/..."`、Map Studio 通过带 token 接口读取、游戏 `resolveAsset` 共用同一路径。
- [ ] 显式 `git add` 本任务文件并提交 `feat(map-studio): serve layout background images securely`。

---

### Task 2: 世界真实干线/密道 graph-view、作用域布局隔离与 store 底图状态

**Files:**
- Modify: `tools/map-studio/src/utils/graph-view.ts`、`tools/map-studio/src/utils/graph-view.test.ts`、`tools/map-studio/src/utils/layout-file.ts`、`tools/map-studio/src/utils/layout-file.test.ts`、`tools/map-studio/src/store.ts`、`tools/map-studio/src/store.test.ts`
- 仅在必要时改断言：`tools/map-studio/src/store.integration.test.ts`（但**不要在并行期跑它**，留给 Task 5）

**Interfaces:**
- Produces: `GraphNodeView.layoutPlaceId`、`GraphEdgeView.kind: 'real' | 'shortcut'`、`layoutsForScope`、`store.backgroundUrl`（见跨任务接口）。

**规格要点（与 spec §2、§5、§6 完全一致）：**
- `worldView` 节点：顶层 place `layoutPlaceId = node.id`；顶层 region `layoutPlaceId = node.defaultEntry ?? node.id`。`nodeScopeView` 节点 `layoutPlaceId = node.id`。
- 世界 `edges`：按 `topBucketId` 映射卡 ID，忽略桶内边；按 `declarationId` 分组去重，每组取无序卡对 `cardA = min(fromCard,toCard)`、`cardB = max(...)` 中 `from` 属于 `cardA`、`to` 属于 `cardB` 的真实编译边（并列优先 `direction === 'forward'`）。两端均为世界卡 `layoutPlaceId` 成员 → `kind: 'real'`，否则 → `kind: 'shortcut'`。字段 `from = cardA`、`to = cardB`、`id = chosen.id`、`baseId = declarationId`、`timeCost = chosen.timeCost`、`condition = chosen.condition ?? null`、`blockedMessage = chosen.blockedMessage ?? null`、`editable = true`、`aggregateCount = 1`、`edgeGroup = edgeGroupOf(declarationId)`，按 `id` 排序。
- 用真实武侠 `mods/武侠` workspace（或在测试中编译真实武侠）可加一条集成断言：世界视图 `real` 边恰好 **108** 条、`shortcut` 边恰好 **3** 条，且 `real` 边全部是 `edge_` 前缀（`edgeGroup === 'edge'`）。
- `layoutsForScope(workspace, scopeId)` 只返回文件路径解析为 `layoutTargetFileForScope(workspace, scopeId)` 的 layout（用文件内既有 `layoutLogicalPath` 比对）。
- `store.baseLayout`：传 `existing: layoutsForScope(ws, scopeId.value)`；以 `n.layoutPlaceId` 作为布局键调用 `computeDeterministicLayout`（边 `from/to` 也从卡 ID 转成对应 `layoutPlaceId`），最后重映射为以画布 `node.id` 为键的 `Record<string, LayoutBox>`。
- `store.layoutOverrides` 与 `layoutPositions`：`custom` 仍按 `update_layout` 的 `node.place`（`layoutPlaceId`）记录，`removeNodePlaces` 先删再部分合并；合成 `layoutPositions` 时遍历 `view.nodes` 用 `custom[node.layoutPlaceId]` 覆盖 `base[node.id]` 输出为画布 `node.id` 键。部分合并时 `base` 查找也要按 `layoutPlaceId → node.id → baseLayout[node.id]` 找当前基盒，不能直接用 `base[node.place]`（当 `node.place` 是区域 `default_entry` 而画布键是区域卡 ID 时会漏掉基盒）。确保 `graph-layout` 的默认回退不会因此变成 `{0,0}`。
- `store.backgroundUrl`：
  - `shallowRef<string | null>(null)` + 缓存键 ref + 递增请求序号 `let bgSeq = 0`；`watch` 监听 `scopeId`、`workspace`、`activeMod`（用 `{ immediate: true }` 或在 `loadWorkspace` 完成处调用同步函数均可，注意 immediate watch 在创建 store 时 workspace 为 null 无副作用）。
  - 仅 `scopeId.value === null && workspace.value !== null` 时，在 `layoutsForScope(ws, null)` 找第一个 `background` 非空的 layout；找到且 `typeof api.value.getLayoutBackground === 'function'` 时请求 `api.value.getLayoutBackground(ws.modName, layout.id)`；否则置空并释放旧 Blob URL。
  - 防竞态：`const seq = ++bgSeq` 捕获；await 回来后 `if (seq !== bgSeq) { 释放新创建的临时 URL; return }`；同缓存键且已有 URL 不重复请求。
  - 失败（reject）时若仍是最新序号则置 `backgroundUrl.value = null`，不 `console.error`。替换或清空时调用 `URL.revokeObjectURL(old)`（仅当旧 URL 存在且 `typeof URL.revokeObjectURL === 'function'`）。
  - 在 store return 对象中暴露 `backgroundUrl`（测试与 Task 5 用 `store.backgroundUrl` 读取，Vue 模板自动解包 ref）。

- [ ] 测试用例（先 RED 后 GREEN）：
  - `graph-view.test.ts`：构造顶层 place `a`、顶层 region `r1`（`defaultEntry: 'b'`，place `b` 的 `parent='r1'`）与另一区域内部 place `c2`（非入口，`parent='r2'`）：断言 `b` 卡的 `layoutPlaceId === 'b'`；`a↔b` 双向声明在 world `edges` 里**只出现一次**、`kind==='real'`、`editable===true`、真实 `timeCost`（不是累加值）、`id` 在 `workspace.compiled.edges` 中存在；非入口跨桶边归入 `kind==='shortcut'`；输入边顺序打乱结果完全一致；真实武侠编译产物断言 108 `real` + 3 `shortcut`。
  - `layout-file.test.ts`（若该测试文件不存在则新建并随任务提交）：`layoutsForScope` 不把其他作用域 layout 或 `world.toml` 混进区域作用域。
  - `store.test.ts`：
    - `world.toml` 里有 `place = "b"`（区域 `r` 的入口 place，`r` 的世界卡 ID 为 `r`）坐标 `(0.7, 0.4, 0.098, 0.05)` → 世界视图 `store.layoutPositions.r` 等于该坐标，而切到 `scopeId = 'r'` 内部图时内部节点 `b` 的位置**不**等于 `(0.7, 0.4)`（隔离生效）；
    - `recordLayoutMove('b', ...)`（模拟拖动 `r` 卡发来的 `layoutPlaceId`）产生 `update_layout` 目标 `maps/layout/world.toml` 且 `store.layoutPositions.r` 更新，`undo` 后恢复；
    - `backgroundUrl`：fake `api.getLayoutBackground` 返回 Blob，世界作用域且 layout 有 `background` 时填充非空 `backgroundUrl`；切到非世界作用域或 layout 无 `background` 时变回 `null` 并 revoke；慢请求 A 被快请求 B 超越时 A 结果被丢弃并 revoke；fake api 无 `getLayoutBackground` 时不报错、`backgroundUrl` 为 `null`。
  - 定向运行：`npx vitest run --config tools/map-studio/vitest.config.ts tools/map-studio/src/utils/graph-view.test.ts tools/map-studio/src/utils/layout-file.test.ts tools/map-studio/src/store.test.ts` 与针对文件的 `eslint`。
- [ ] 显式 `git add` 本任务文件并提交 `feat(map-studio): model world trunk edges and scoped layout anchors`。

---

### Task 3: MapCanvas 古风小签、边界锚点连线、古风底图与开关

**Files:**
- Modify ONLY: `tools/map-studio/src/components/MapCanvas.vue`、`tools/map-studio/src/components/MapCanvas.test.ts`
- 不修改 `App.vue`、不修改 `graph-view.ts`（通过 props/导出纯函数与固定接口对接）。

**规格要点（与 spec §3、§4、§6 完全一致）：**
- 新增 prop `backgroundUrl?: string | null`（`withDefaults` 默认 `null`）；新增本地 `showBackground = ref(true)`、`showShortcuts = ref(false)`。
- 导出 `borderAnchor(rect, towardX, towardY)` 与 `worldTagCategory(node)`（颜色与形状映射严格按 spec §4）。
- `renderEdges`：
  - 计算边框锚点 `(x1,y1)`、`(x2,y2)`（用各自 `toRect` 盒，中心连中心后求 `borderAnchor(from, to.cx, to.cy)` 与 `borderAnchor(to, from.cx, from.cy)`）。
  - 对 `kind === 'shortcut'` 且同一无序卡对数量 >1 的边按组内排序索引分配法向偏移 `offset = (i - (n-1)/2) * 22` 生成 `Q` 曲线，其余用直线 `M x1 y1 L x2 y2`；`pathD` 供 `edge-line` 与 `edge-hit` `<path>` 使用；`midX/midY` 用曲线 t=0.5 点（直线即中点）。
  - `visibleEdges` 过滤 `shortcut`（仅 `showShortcuts || is-selected || route-edge || route-obstacle` 时保留）；模板 `v-for="edge in visibleEdges"`。
  - 世界路线高亮：`highlightedEdgeIds` 直接命中 `edge.id` 或其 `baseId` 在 `highlightedEdgeIds` 对应的真实编译边 `declarationId` 集合中（从 `props.workspace.compiled.edges` 建 ID→declarationId Map 反查）；节点路线高亮 `highlightedNodeIds.has(node.id) || highlightedNodeIds.has(node.layoutPlaceId)`。
  - CSS：按 spec §3 设置 `.edge-real .edge-line` 与 `.shortcut-edge .edge-line`，确保 hover/selected/route/obstacle 优先级正确覆盖宽度、透明度与 dasharray；`edgeLabelText` 对 `shortcut` 返回 `` `${edge.timeCost} 分·密道` ``，否则 `` `${edge.timeCost} 分` ``；`edgeTitle` 与 `edgeAriaLabel` 对 `shortcut` 加“秘密捷径/跨区支线”说明。
  - 删除 `.aggregate-note` 块与相关 CSS（世界干线不再是聚合假边）。
- 世界小签（`isWorldScope`）：
  - 模板分支渲染 `.node-box.world-tag-box`（`rx=5`，region `stroke-dasharray="4 2"`）、左侧色标形状组（带 `data-category` 属性）、`.world-tag-title` 文本（`x = rect.x + 22`、基线居中、`font-size` 绑定 `12.5` 并用 style 同步防 CSS 覆盖、`displayName` 按 `Math.max(2, Math.floor((rect.w - 28) / 12.5))` 截断），以及上缘外侧紧凑徽标（高 14、`y` 使底边 ≤ `rect.y + 7`，右对齐排列、字号 9.5，保留完整 tooltip/aria）。不渲染 meta/secondary 行。小签 CSS 背景 `rgba(250,246,235,0.93)`、边框 `#6b5d4f`、标题 `#2b2520`，并保证 `route-node` / `is-selected` 状态在 `.world-tag-box` 上可见。
- 底图与开关：
  - `<svg>` 内最前渲染 `<image v-if="isWorldScope && backgroundUrl && showBackground" class="world-map-bg" x="0" y="0" width="1000" height="620" preserveAspectRatio="none" :href="backgroundUrl" aria-hidden="true" />`；外层壳或 `<svg>` 加 `has-world-bg` class（暖宣纸留白背景）。
  - 工具栏在「连线标签」按钮旁（`v-if="isWorldScope"`）加 `古风底图`（`aria-pressed` 绑定 `showBackground`，`!backgroundUrl` 时 disabled）与 `密道捷径`（`aria-pressed` 绑定 `showShortcuts`）。
  - `fitView()`：当 `isWorldScope.value && props.backgroundUrl && showBackground.value` 时以 `[{ x: 0, y: 0, w: VIEW_W, h: VIEW_H }]` 作为内容盒调用 `computeContentFitViewport`，否则沿用 `renderNodes` 盒适配。
- 图例：`<details v-if="isWorldScope" class="world-legend" open><summary>图例</summary>…5 项色标 + 虚线框说明…</details>` 放在 `.map-canvas-shell` 内，CSS 定位左下角。
- 拖拽：世界作用域允许 region 小签拖动；`dragBox` 的键保持画布 `node.id`（供 `effectivePositions` 合并），`DragState` 另存 `layoutPlace: node.layoutPlaceId`，`finishDrag` 发射 `place: state.layoutPlace`；非世界作用域保持只允许非聚合 place。

- [ ] 测试注意：现有 `MapCanvas.test.ts` 中世界测试原来期待 `buildGraphView` 返回 `aggregate` 边——因为 Task 2 并行改 `graph-view.ts`，本任务测试中涉及世界边/节点的 fixtures **直接手写 `GraphView` 字面量**（显式含 `layoutPlaceId`、`kind: 'real'` 或 `'shortcut'`），不要依赖并行期的 `buildGraphView` 输出（区域作用域测试仍可保留原有用法或同样手写）。用 `vitest` 跑本文件测试（`vitest` 不做跨文件类型检查，类型一致性由 Task 5 统一 `vue-tsc` 验证）与 `eslint`。
  - 必测断言：
    - `borderAnchor` 对水平/垂直/对角射线交点精确在边框上；
    - `worldTagCategory` 覆盖 5 类映射；
    - 世界干线 `<path class="edge-line">` 起点/终点落在两卡矩形边框上（不在卡片内部），样式类含 `edge-real` 不含 `aggregate-edge`；
    - `shortcut` 默认不渲染，点击 `密道捷径` 后出现 3 条且选中/路线密道在开关关闭时也显示；`showShortcuts` 切换 `aria-pressed`；
    - 世界 `real` 路线边（`highlightedEdgeIds` 给 `:reverse` 而视图边是 `:forward` 同 `baseId` 也能亮）与节点 `layoutPlaceId` 命中高亮；
    - 传 `backgroundUrl` 时 `<image class="world-map-bg">` 存在、`href` 正确、默认 `古风底图` `aria-pressed=true`；点击 `古风底图` 隐藏 image 且节点 `transform`/盒坐标不变；无 `backgroundUrl` 时按钮 disabled 且无 image；非世界作用域不显示 `古风底图` 与 `密道捷径` 按钮也不显示图例；
    - 世界小签渲染 5 字中文名 `朱武连环庄` 不截断（`textContent` 完整）、不渲染 meta 副标题、5 类色标 `data-category` 正确、徽标 y 区间不与标题字顶重叠；
    - 世界 region 小签开启 `canDrag` 可拖动且 `move-node` 发出的 `place` 等于其 `layoutPlaceId`（非 region 卡 ID），拖动结束后 `viewBox` 不意外跳动。
  - 定向运行：`npx vitest run --config tools/map-studio/vitest.config.ts tools/map-studio/src/components/MapCanvas.test.ts` 与 `npx eslint tools/map-studio/src/components/MapCanvas.vue tools/map-studio/src/components/MapCanvas.test.ts`。
- [ ] 显式 `git add` 这两个文件并提交 `feat(map-studio): render ancient-map world tags and border-anchored trunk edges`。

---

### Task 4: 武侠古风底图资产与 `world.toml` 地理坐标布局

**前置：** 主代理已完成 AI 底图生成（通知给出实际文件路径）并确认无文字/红标/印章，且将图片规格与地貌 landmark 像素位置（如海岸线大致 x、台湾岛/海南位置、主要山脉位置）交代给 Task 4 子代理。Task 4 与 Tasks 1–3 代码文件零重叠，可与其并行跑（如图片尚未生成完成，Task 4 先写 `world-layout.test.ts` 与坐标脚本，等主代理发来图片路径后再落盘图片与 `world.toml`）。

**Files:**
- Create ONLY: `mods/武侠/assets/map/world-bg.webp`（若压缩工具产 PNG/JPG 则对应改为 `world-bg.png` / `world-bg.jpg`，与 `background` 完全一致；目标体积 ≤ 700 KB）、`mods/武侠/maps/layout/world.toml`、`mods/武侠/maps/world-layout.test.ts`。
- 临时脚本放 `C:\Users\d\AppData\Local\Temp\opencode\`，不提交进仓库；绝不修改 `tools/`、`scripts/`、`package.json`、其他地图 TOML。

**规格要点（与 spec §5、§7 完全一致）：**
- 用 `serializeLayoutDoc`（从 `scripts/map-studio/toml-serialize.ts` 导入，注意根 node 可用 `node --experimental-strip-types` 或 `tsx`/vitest 运行 TS 导入，若直接 node 加载 TS 受限可用 `npx tsx` 或 vitest 内生成后保存；优先用 `node --experimental-strip-types` 试项目现有 TS 直接导入方式——本仓库 `scripts/map-studio.mjs` 就是直接 import `.ts`）。
- 生成前用 `@iarna/toml` 读 `mods/武侠/maps/places/*.toml` 与 `regions/*.toml` 和 `edges/*.toml` 校验：
  - 91 个顶层节点（`parent` 省略/null）映射出 91 个 `layoutPlaceId`（顶层 place 取 `id`、顶层 region 取 `default_entry`），断言恰好 91 个互不相同的 place ID，且每个都在 `catalog` 中存在为 place。
  - 108 条干线：两端都在 91 个 `layoutPlaceId` 集合内、且 `topBucket(from) !== topBucket(to)` 的边声明（实测应恰为 108 条，`edgeGroup` 全为 `edge_`）。断言数量 = 108、无序卡对唯一数 = 108。
- 坐标表：子代理编写 91 个明确 `(cx, cy)` 中心坐标（再换算 `x = round6(cx - w/2)`、`y = round6(cy - h/2)`，`w = 0.098`、`h = 0.05`）。坐标依据：
  1. 城市与山按真实经纬投影（经度范围建议 `73..130` → `x 0.05..0.95`，纬度范围 `18..52` → `y 0.95..0.05`，留出左右海面/西域边距并按底图海岸线实际位置微调）；
  2. 门派按蓝本连接的城市/山依傍落位（先打印每个门派 `default_entry` 所在 region 在一级图上的相邻干线节点列表辅助判断其依傍对象！蓝本一级图连接本身就是用户“门派依傍城市/山”的直接证据——用邻接干线端点加权质心 + 真实地理方位约束确定门派位置，比凭空猜门派位置准确得多）；
  3. 湖与道路放在相邻干线邻居的几何走廊/中点附近（湖与道路节点的干线邻居就是它们连接的城市/山，用邻居位置插值 + 少量垂直偏移避开干线直线）；
  4. 应用蓝本游戏性修正：曼陀山庄近太湖/燕子坞（姑苏一带）、药王庄在衡阳与成都连线走廊、少林与嵩山派在嵩山两侧错开、大理段氏与天龙寺依傍大理、海岛节点（桃花岛、侠客岛、台湾郑氏、神龙岛）放到东侧海面区域（`x` 约 0.88–0.95 海域或对应岛屿位置，结合底图实际海陆位置微调）；
  5. 自动做确定性碰撞消除：保持已固定的城市/山/海岛骨架尽量不移动，对过近的标签做最小位移推开，迭代直到 91 盒两两水平或垂直净间距 ≥ 0.0035 且全部在 `[0.02,0.98]×[0.03,0.97]` 内（写独立脚本断言输出每个被推动节点的位移距离，最大位移不得超过 `0.06`，若超出必须调整初始种子而不是强行推开导致错位）。同时输出一个ASCII 或 SVG 预览图到临时目录供主代理审阅相对方位与干线穿插效果。
- `[[layout.links]]`：108 条，每条 `edge` 选该声明展开后两端都在 91 节点内的编译边 ID（优先 `:forward`；从图编译结果 `edges` 列表取真实存在的 `id`），`points` 为两节点盒按 `borderAnchor` 同样算法求得的两个边框交点 `{ x, y }`（`round6`）。
- `world-layout.test.ts`（放在 `mods/武侠/maps/` 下，参考 `world-audit.test.ts` 的 `compileWuxiaMap()` 帮助函数读取编译结果）：
  1. `compileWuxiaMap()` 的地图编译诊断无 error，layout 进入编译 `layouts`（校验失败时 `parseLayoutFile` 返回 `null` 导致 layout 不进集合——测试必须断言 `world` layout 在编译结果中存在！注意 `compileWuxiaMap()` 返回结构先看 `test-helpers.ts`，可结合 `compileMap`/`compileMap` 原始加载或 `loadMap` 确认 0 error）；
  2. `world.toml` 节点恰 91 个且集合恰等于 91 个一级代表 place ID（用 region `default_entry` 与顶层 place 重算期望集合）；
  3. 全部盒在界内、两两净间距 ≥ 0.003（水平或垂直间距满足其一即可）；
  4. `background` 非空、以 `assets/` 开头，且 `mods/武侠/<background>` 文件存在、非空、大小 ≤ 700 KB；
  5. `links` 恰 108 条，`edge` 均在 `map.graph.getEdge` 中存在，`points` ≥ 2 且坐标在 `[0,1]` 内；转换后经 `toLayoutView` 等价处理或 `presentLayout` 保留 **91 节点与 108 连线**（`presentLayout` 从 `src/ui/utils/map-presentation.ts` 导入，传入 `lookupPlace` 从编译 catalog 取 place `{ id, name, type, tags }`）；
  6. 游戏 API 一致性：`getLayoutForPlace` 逻辑（遍历编译 layouts 找包含 `'luoyang'` 且按 id 排序首个）找到 `world` 且节点 91、连线 108。

- [ ] 运行：
  - `npx vitest run mods/武侠/maps/world-layout.test.ts mods/武侠/maps/world-audit.test.ts mods/武侠/maps/trunk.test.ts`
  - `npx eslint mods/武侠/maps/world-layout.test.ts`
- [ ] 显式 `git add mods/武侠/assets/map/world-bg.webp mods/武侠/maps/layout/world.toml mods/武侠/maps/world-layout.test.ts`（若扩展名不同以实际为准）并提交 `feat(map): add wuxia world layout and ancient map background`。

---

### Task 5: 合并接线、全量门禁、真实浏览器与游戏地图验收（主代理负责）

- [ ] 主代理合并/确认 Tasks 1–4 全部提交后，修改 `tools/map-studio/src/App.vue` 给 `<MapCanvas>` 传 `:background-url="store.backgroundUrl"`（仅此一处接线，必要时在 `App.test.ts` 加一条断言）。
- [ ] 检查 `graph-layout.ts` 在带保存锚点且锚点间距 < 默认卡尺寸时的表现：世界锚点盒已是 `w=0.098, h=0.05`，确认 `computeDeterministicLayout` 对所有保存锚点原样保留（不被 `separateBoxes` 缩放或改动），若 `savedAnchors` 之间有 `<0.003` 间距冲突在 Task 4 已被测试禁掉。
- [ ] 全量 Studio 门禁：`npm run typecheck:map-studio`、`npm run test:map-studio`、`npm run lint:map-studio`、`npm run build:map-studio`（修复合并后类型/旧断言问题）。
- [ ] 全量根门禁：`npm run typecheck`、`npm test`、`npm run lint -- --quiet`、`npm run build`、`npm run validate`、`npm run check:boundaries`、`npm run check:api`、`npm run check:map-docs`、`npm run check:narrative-catalog`。
- [ ] 独立复审子代理审查 Task 1–4 各提交（安全边界、并发/资源释放、类型一致、无回归），问题按 TDD 修复。
- [ ] 真实 Chromium 验收（静态默认模式）：
  - 世界视图底图显示、91 小签落在合理地理与山河/海岛位置上、中文名完整、干线清晰可见、密道默认隐藏且开启后 3 条可见（古墓↔全真两条分开）、古风底图开关正常；
  - 点击干线在右侧打开真实通道；试算路线（如 洛阳→大理 或 洛阳→华山派）世界图紫色干线与小签高亮正确；
  - 控制台 0 error；保存 `screenshot` 供主代理逐张视觉检查并据此微调坐标或底图（如需微调坐标，直接更新 `world.toml` 后重跑测试与截图）。
- [ ] 临时副本 `--root` 下实测拖动门派小签 → 「保存视觉位置」→ 确认写入 → `world.toml` 在副本中更新且 `compile` 无误，真实仓库 `mods/武侠` 未被意外改动（除非用户明确要求改的位置调整）。
- [ ] 游戏 `MapView` 冒烟或组件测试确认 `getLayoutForPlace` 路径正常显示底图、节点与连线。
- [ ] 确认 `git status` 只剩用户的 `M AGENTS.md`，关闭所有测试服务器与浏览器标签，更新 `.superpowers/sdd/progress.md`。
