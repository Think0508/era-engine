# 子图拓扑布局与双模式切换 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让二级/子地点（非世界作用域）摆脱按 ID 填网格的多列表格，改为「网络力导向（默认）/ 年轮放射」可切换的拓扑布局，保留已保存与手动位置、支持一键可撤销自动重排，并把双向通道合并成单条清爽连线。

**Architecture:** 新建零 DOM 纯函数布局模块 `topo-layout.ts`（各向同性工作空间 + BFS 扇区初值 + 力场松弛 + AABB 零重叠分离 + `placeUnpinnedFallback` 兜底），`store.baseLayout` 仅非世界分支调用它。`graph-view.ts` 的 `nodeScopeView` 按 `declarationId` 合并双向有向边并输出真实编译边 ID。`MapCanvas` 非世界工具栏新增模式 switch 与「自动重排」按钮，事件经 `App.vue` 接到 store 的 `operations` 撤销栈。

**Tech Stack:** TypeScript、Vue 3（`<script setup>`）、Vitest（`tools/map-studio/vitest.config.ts`）、既有 `graph-layout.ts` 的 `placeUnpinnedFallback` 与 `layout-file.ts` 的 `buildLayoutUpdateOperation`。

## Global Constraints

- 不修改 `AGENTS.md`，提交时显式 `git add` 指定文件；原地提交到 `main`，不 `git push`。
- 世界总览作用域（`scope.kind === 'world'`）渲染、数据、`baseLayout` 计算逻辑与工具栏完全不变。
- 数据格式只支持 TOML；不写任何副职或 `ai-*` 占位文件；不联网搜索。
- 布局算法必须确定性（同输入或任意乱序输入产出逐字节相等结果），固定节点盒 `x/y/w/h` 严格等于输入锚点，非固定节点零重叠且在 `[0.02, 0.98]×[0.03, 0.97]` 安全界内。
- 「自动重排」与模式切换不直接写磁盘；只通过 `update_layout` 操作或 `baseLayout` 计算，可撤销、可预览保存。
- Studio 自检命令：`npm run typecheck:map-studio`、`npm run test:map-studio`、`npm run lint:map-studio`、`npm run build:map-studio`。根自检：`npm run typecheck`、`npm test`、`npm run lint -- --quiet`、`npm run build`、`npm run validate`、`npm run check:boundaries`、`npm run check:api`、`npm run check:map-docs`、`npm run check:narrative-catalog`。

---

### Task 1: 非世界双向通道合并（graph-view）

**Files:**
- Modify: `tools/map-studio/src/utils/graph-view.ts`（`GraphEdgeView` 接口与 `nodeScopeView` 边循环，约 1–60 行与 305–324 行）
- Test: `tools/map-studio/src/utils/graph-view.test.ts`

**Interfaces:**
- Consumes: `CompiledEdgeDto`（含 `id, declarationId, from, to, direction, timeCost, condition, blockedMessage`）与既有 `edgeGroupOf(id)`。
- Produces: `GraphEdgeView` 新增 `bidirectional?: boolean`；`buildGraphView(ws, scopeId).edges` 在非世界 scope 中每个 `baseId`（`declarationId`）至多出现一次。

- [ ] **Step 1: 写失败测试**
  在 `graph-view.test.ts` 的非世界 scope 测试中补断言（对现有 fixture 中双向声明，若无则加一个 `bidirectional: true` 的边声明到 fixture）：
  ```ts
  // 每个 declarationId 只出现一次
  const baseIds = view.edges.map((e) => e.baseId)
  expect(new Set(baseIds).size).toBe(baseIds.length)
  // 合并边的 id 是真实编译边 id，且双向优先 :forward
  for (const e of view.edges) {
    const compiled = workspace.compiled.edges.find((c) => c.id === e.id)
    expect(compiled).toBeDefined()
    expect(e.from).toBeLessThanOrEqual(e.to)
  }
  const bi = view.edges.find((e) => e.baseId === 'e_bi')
  expect(bi?.bidirectional).toBe(true)
  expect(bi?.id).toBe('e_bi:forward')
  const uni = view.edges.find((e) => e.baseId === 'e_uni')
  expect(uni?.bidirectional).toBe(false)
  ```
  同时把该文件里对非世界 `edges` 旧未合并条数（如 42 / 具体 `edge.id` 含 `:reverse`）的断言改为合并后口径。

- [ ] **Step 2: 运行确认失败**
  Run: `npx vitest run --config tools/map-studio/vitest.config.ts tools/map-studio/src/utils/graph-view.test.ts`
  Expected: FAIL（`bidirectional` 不存在 / `baseIds` 有重复）。

- [ ] **Step 3: 实现合并**
  - `GraphEdgeView` 加 `bidirectional?: boolean`（放在 `aggregateCount` 附近，带简短注释）。
  - 抽出非导出函数 `canonicalGroupChoice(group: { edge: CompiledEdgeDto; cardA: string; cardB: string }[])`（把 `worldView` 现有的 `cardA/cardB/oriented/pool/chosen` 选择逻辑提取复用），`worldView` 改调它（行为不变）。
  - `nodeScopeView` 中先构造 `candidates`（过滤条件保持 `includedPlaceIds.has(edge.from) && includedPlaceIds.has(edge.to) && touchesSubtree` 不变），按 `edge.declarationId` 分组；每组 canonical 得 `(cardA, cardB, chosen)`，push：
    ```ts
    {
      id: chosen.id,
      baseId: declarationId,
      from: cardA,
      to: cardB,
      timeCost: chosen.timeCost,
      condition: chosen.condition ?? null,
      blockedMessage: chosen.blockedMessage ?? null,
      kind: 'real',
      aggregateCount: 1,
      bidirectional: group.length > 1,
      editable: true,
      edgeGroup: edgeGroupOf(declarationId),
    }
    ```
    末尾 `edges.sort((a, b) => compareIds(a.id, b.id))` 保持排序稳定。

- [ ] **Step 4: 运行测试通过**
  Run: `npx vitest run --config tools/map-studio/vitest.config.ts tools/map-studio/src/utils/graph-view.test.ts`
  Expected: PASS（若有 `store.test.ts` 依赖非世界边条数，留到 Task 3 一并更新）。

- [ ] **Step 5: 提交**
  `git add tools/map-studio/src/utils/graph-view.ts tools/map-studio/src/utils/graph-view.test.ts && git commit -m "feat(map-studio): merge bidirectional edges in subgraph view"`

---

### Task 2: 双模式拓扑布局纯函数引擎

**Files:**
- Create: `tools/map-studio/src/utils/topo-layout.ts`
- Test: `tools/map-studio/src/utils/topo-layout.test.ts`

**Interfaces:**
- Consumes: `LayoutBox` 与 `GraphLayoutNode`、`placeUnpinnedFallback`（从 `./graph-layout` 导入，签名 `placeUnpinnedFallback(nodes, anchorsMap, boxesMap): boolean`，原地写归一化 `boxesMap`）。
- Produces:
  ```ts
  export type SubgraphLayoutMode = 'network' | 'radial'
  export interface TopoLayoutNode { id: string; kind: 'place' | 'region'; parent: string | null; isExternal: boolean; isEntry: boolean }
  export interface TopoLayoutEdge { from: string; to: string }
  export interface TopoLayoutInput {
    nodes: readonly TopoLayoutNode[]
    edges: readonly TopoLayoutEdge[]
    anchors?: Readonly<Record<string, LayoutBox>>
    mode: SubgraphLayoutMode
    preferredCenterId?: string | null
    iterations?: number
  }
  export function computeSubgraphLayout(input: TopoLayoutInput): Record<string, LayoutBox>
  ```

- [ ] **Step 1: 写失败测试（`topo-layout.test.ts`）**
  覆盖以下用例（测试辅助 `expectClean(boxes, anchors)` 遍历断言：非锚点 `x>=0.02-1e-6, y>=0.03-1e-6, x+w<=0.98+1e-6, y+h<=0.97+1e-6`，任意两非固定盒或一固定一非固定盒 AABB 不重叠；锚点盒输出严格 `toEqual` 输入锚点）：
  1. 确定性：26 节点（20 内部带星型+环状边 + 3 外部节点各连内部 + 3 孤立节点）与 2 个锚点，正序、逆序、随机 shuffle 三次调用结果 `toEqual`。
  2. 非网格：20 节点链/树无锚点时，`Object.values(boxes)` 的 `x` 值去重数 ≥ 15（不是矩阵列），且存在边的两端平均中心距离 < 随机无关节点对平均中心距离。
  3. 网络模式外部点在外圈：外部节点中心到画布中心 `(500,310)`（把归一化盒中心乘 `(1000,620)` 转像素）的距离中位数 > 内部节点中心到画布中心距离的中位数；固定锚点纹丝不动。
  4. 年轮模式按层分布：以 `hub` 为中心的星型 + 二跳链（`hub` 连 `l1_0..l1_5`，每个 `l1_i` 连 `l2_i`），`hub` 到圆心距离 < 一环节点平均到圆心距离 < 二环节点平均到圆心距离（允许 ±0.03 容差给分离微调）；外部节点平均半径大于内部非根节点平均半径。
  5. 锚点挤压压力测试：60 个内部节点 + 10 个外部节点 + 40 个固定锚点（部分留狭窄通道），两种模式均输出零重叠（非固定间、非固定与固定间）且非固定全部在界内；40ms–150ms 级性能（不断言硬耗时，只跑 20 次确认无超时死循环）。
  6. 空输入 `{}`、单节点（居中原位或安全位置）、全部外部节点不抛错且结果完整。

- [ ] **Step 2: 运行确认失败**
  Run: `npx vitest run --config tools/map-studio/vitest.config.ts tools/map-studio/src/utils/topo-layout.test.ts`
  Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 `topo-layout.ts`**
  按规格 §2.2–§2.5 写完整实现，内部拆小函数保持清晰（文件控制在 ~480 行内）：
  - 常量：`ASPECT = 1000 / 620`、`MIN_X = 0.02, MAX_X = 0.98, MIN_Y = 0.03, MAX_Y = 0.97`、默认 `ITERATIONS = 320`、`PRNG_SEED = 0x7f4a7c15`。
  - 工作盒接口 `WBox { cx: number; cy: number; w: number; h: number }`（`w = normW * ASPECT`，`h = normH`）。锚点转换 `toWBox(box)`，输出 `fromWBox(wb)` 为 `{ x: round6(wb.cx - wb.w/(2*ASPECT)), y: round6(wb.cy - wb.h/2), w: round6(wb.w/ASPECT), h: round6(wb.h) }`。
  - `cardSizeForCount(n)` 返回规格 §2.2 的四档 `{ normW, normH }`，未固定节点统一用该尺寸。
  - `buildTopology(input)`：排序去重节点 `ids`，无向邻接 `Map<string, string[]>`（排序），选 `rootId`（`preferredCenterId` 合法非外部 → 最高度非外部 `isEntry` → 最高度非外部 → 首节点），仅对非外部子图 BFS（队列按字典序稳定扩展）得 `layerOf`、`bfsParent`，孤立未达内部节点层号 `maxLayer + 1`；外部节点列表及各自 `internalNeighbors`（排序）。
  - `sectorAngles(rootIds: string[], childrenOf: (id: string) => string[]): Map<string, number>`：递归计算子树叶子/节点权重（节点自身权重 1 加上子节点权重和），在 `[0, 2π)` 递归切分扇区，节点理想角取扇区中点；根位于 `(rootId, 0)` 时把子树扇区总宽设为 `2π`。
  - **网络初值 `networkInit`**：未固定内部节点按 `layer` 半径 `r = layer === 0 ? 0 : Math.min(0.40, 0.12 * layer) + rand*0.02`、角度 `sectorAngle(id)` 放 `(refCx + r*cos(θ), refCy + r*sin(θ))`；外部节点角度取其内部邻居方向均值（无内部邻居时取均匀角度），初始半径 `outerR = min(0.42, maxInnerR + 0.12)`。
  - **网络力场 `relaxNetwork`**（每迭代）：
    1. 边弹簧：所有去重无向边，`dx, dy, dist` 取两盒中心差，`L0 = Math.max(0.27, (a.w + b.w) * 0.5 + 0.05)`，`f = (dist - L0) * 0.045`，沿 `(ux, uy)` 加到两端力累加器（锚点不加）。
    2. 矩形排斥（所有点对，`i < j`）：`ox = (a.w + b.w)/2 + padX - Math.abs(dx)`，`oy = (a.h + b.h)/2 + padY - Math.abs(dy)`，`padX` 从 `0.035` 退火到 `0.014`、`padY` 从 `0.03` 退火到 `0.014`；当 `ox > 0 && oy > 0` 时沿较小穿透轴推开（若 `ox < oy` 则推 `x` 方向 `±ox * 0.35` 力，否则推 `y` 方向 `±oy * 0.5` 力），`dx===0` 时用基于两 id 哈希符号的确定性方向。
    3. 同 `parent` 非空组（组内至少 2 个节点）弱向组质心力：`k = 0.006`（锚点不参与受力）。
    4. 外部节点外圈环带：计算内部节点质心 `ic`；对外部节点 `e`，求 `u` = 归一化（内部邻居质心 − `ic`）（若零向量则取 `e.pos - ic` 方向）；内城包络半径 `bound = max over 内部非孤立节点 (dot(pos - ic, u) + a.w*0.5*Math.abs(u.x) + a.h*0.5*Math.abs(u.y))`，目标点 `target = ic + u * (bound + a.w*0.5 + 0.05)`，对 `e` 施力 `kExt * (target - e.pos)`，`kExt = 0.08`（若 `e` 有固定锚点则不施力）。
    5. 向心/孤立疏散：内部有邻居未固定节点向 `refCenter` 弱引力 `0.012 * (refCenter - pos)`；无邻居孤立未固定节点向远离 `ic` 方向弱推力 `0.01`（保持在外圈）。
    6. 施加位移：`maxStep` 从 `0.06` 线性降到 `0.004`，单点位移超过 `maxStep` 时等比缩放；固定节点 `cx, cy` 永远重置为锚点原值。
  - **年轮位置 `radialInit`**：圆心 `C = (ASPECT/2, 0.5)`；内部未固定节点按 `layerOf` 分组为环数组（孤立层节点排最末环），角度由 `sectorAngles` 的 `θ_ideal` 排序后均分 `[0, 2π)`（第 0 环仅 1 个节点时半径 0 放圆心）；环半径由 `R_k = max(R_{k-1} + 0.18, m_k * chord / (2π))` 计算，`chord = 平均盒工作宽 + 0.045`，内部环总预算 `innerBudget`（有外部节点 `0.31`，无外部节点 `0.41`）超出时等比缩放所有内部环半径；外部未固定节点按内部邻居平均角度排序均匀放在外环 `R_ext = R_innerMax + 0.19`（若 `R_ext` 超过 `0.43` 则整体对 `C` 缩放至 `R_ext = 0.43`）。固定锚点盒不移动。
  - **严格分离与兜底 `finalize`**：
    - 先 clamp 所有非固定盒到 `[MIN_X*ASPECT + w/2, MAX_X*ASPECT - w/2]` 与 `[MIN_Y + h/2, MAX_Y - h/2]`。
    - 最多 60 轮确定性 AABB 分离（目标间隙 `gapX = 0.012*ASPECT` 的前 40 轮，最后 20 轮收紧到 `gap = 0.0005` 确保严格不重叠）：遍历排序后的节点对 `(i, j)`，若盒在含目标间隙意义下重叠，计算两轴穿透 `ox, oy`，沿较小轴推开（双方可动各半、单方固定推另一方、双方固定跳过），推完 clamp 可动盒入界。
    - 之后做一次精确重叠/越界检查（只检查非固定盒之间与非固定盒 vs 固定锚点；固定锚点相互重叠不改动锚点）：若存在残余重叠或越界，调用 `placeUnpinnedFallback(graphNodes, anchorMapNorm, normBoxesMap)`（传归一化盒，固定锚点保持不动，函数返回 true 后直接把 `boxesMap` 中的非固定盒 `x,y,w,h` 转回结果）。
  - 返回 `Record<string, LayoutBox>`（键按 `ids` 字典序写入）。

- [ ] **Step 4: 运行测试与微调至绿**
  Run: `npx vitest run --config tools/map-studio/vitest.config.ts tools/map-studio/src/utils/topo-layout.test.ts`
  Expected: PASS。若年轮半径在密环压力下出现残余重叠，`finalize` 的分离+`placeUnpinnedFallback` 必须兜住，不允许测试放宽重叠断言。

- [ ] **Step 5: 提交**
  `git add tools/map-studio/src/utils/topo-layout.ts tools/map-studio/src/utils/topo-layout.test.ts && git commit -m "feat(map-studio): add deterministic network and radial subgraph layouts"`

---

### Task 3: Store、画布 Switch 与「自动重排」接线

**Files:**
- Modify: `tools/map-studio/src/store.ts`（imports、`subgraphLayoutMode` ref、`baseLayout` 分支、`setSubgraphLayoutMode` / `autoArrangeCurrentScope` 函数与 return 导出）
- Modify: `tools/map-studio/src/components/MapCanvas.vue`（props/emits、非世界工具栏模板）
- Modify: `tools/map-studio/src/App.vue`（`<MapCanvas>` 属性与事件绑定，约 602–613 行）
- Test: `tools/map-studio/src/store.test.ts`、`tools/map-studio/src/components/MapCanvas.test.ts`（必要时更新 `App` 相关测试）

**Interfaces:**
- Consumes: Task 1 的 `GraphView`（非世界合并边、节点 `layoutPlaceId/isExternal/isEntry/parent`）与 Task 2 的 `computeSubgraphLayout`、`SubgraphLayoutMode`；`store` 内既有 `buildLayoutUpdateOperation`、`addOperation`、`operations`、`canEditLayout`、`scopeId`、`layoutsForScope`。
- Produces:
  - `store.subgraphLayoutMode: Ref<'network' | 'radial'>`（默认 `'network'`）
  - `store.setSubgraphLayoutMode(mode: 'network' | 'radial'): void`
  - `store.autoArrangeCurrentScope(): boolean`
  - `MapCanvas` props `subgraphMode?: 'network' | 'radial'`（默认 `'network'`）、`canAutoArrange?: boolean`（默认 `false`）；emits `'change-subgraph-mode': [mode: 'network' | 'radial']` 与 `'auto-arrange': []`。

- [ ] **Step 1: 写/更新失败测试**
  - `store.test.ts`：
    - 打开一个非世界 scope（如 fixture 中 `r1`），断言 `store.subgraphLayoutMode.value === 'network'`（注意 store 是 setup store，`subgraphLayoutMode` 是 Ref 自动解包为字符串，`store.subgraphLayoutMode` 在 `store.` 访问下即字符串值，与现有 `store.graphView` 用法一致）。
    - 保存锚点保留：预置 `existing` layout（或直接构造 `layoutOverrides` 通过 `recordLayoutMove` 移动节点 `x`）后调用 `setSubgraphLayoutMode('radial')`，断言手动移过的节点位置不变、未固定节点位置改变。
    - `autoArrangeCurrentScope()`：先 `recordLayoutMove` 给某节点设固定位置，再调用 `autoArrangeCurrentScope()`，断言返回 `true`、该节点位置不再等于手动设置值、节点全部零重叠；`const beforeUndo = store.layoutPositions`；调用 `store.undo()` 一次，断言 `layoutPositions` 完全恢复 `beforeUndo`（`toEqual`），且 `operationCount` 只增加 1。`scopeId` 切回世界（`null`）时 `autoArrangeCurrentScope()` 返回 `false` 且 `operationCount` 不变。`canEditLayout === false`（目标 layout 文件 `locked: true` fixture）时返回 `false`。
    - 更新旧测试中硬编码非世界默认网格坐标或旧边条数的断言（按新拓扑盒断言界内/零重叠/锚点一致）。
  - `MapCanvas.test.ts`：
    - 非世界 `mountCanvas`：存在 `button[role="switch"][aria-label="年轮放射布局开关"]`（初始 `aria-checked="false"`，文字含「网络力导向」）和 `button[aria-label="自动重排"]`；点击 switch emit `change-subgraph-mode` 为 `'radial'`；`props.subgraphMode = 'radial'` 后 `aria-checked` 为 `'true'`、文字含「年轮放射」；点击「自动重排」emit `auto-arrange`；传 `canAutoArrange: false` 时按钮 `disabled`；`isWorldScope` 下这两个控件均不存在，世界原有「标签原位模式开关」不变。

- [ ] **Step 2: 运行确认失败**
  Run: `npx vitest run --config tools/map-studio/vitest.config.ts tools/map-studio/src/store.test.ts tools/map-studio/src/components/MapCanvas.test.ts`
  Expected: FAIL（`setSubgraphLayoutMode` / 按钮不存在）。

- [ ] **Step 3: 实现 store、画布与 App**
  - `store.ts`：
    - import `computeSubgraphLayout, type SubgraphLayoutMode` from `'./utils/topo-layout'`。
    - `const subgraphLayoutMode = ref<SubgraphLayoutMode>('network')`（放在 `baseLayout` 定义之前，避免 TDZ）。
    - `baseLayout` 内：保留世界分支原调用；非世界分支：
      ```ts
      const scopeNode = scopeId.value
        ? ws.compiled.nodes.find((n) => n.id === scopeId.value) ?? null
        : null
      const preferredCenterId = scopeNode
        ? scopeNode.kind === 'place'
          ? scopeNode.id
          : scopeNode.defaultEntry ?? null
        : null
      const anchors: Record<string, LayoutBox> = {}
      const visiblePlaceIds = new Set(view.nodes.map((n) => n.layoutPlaceId))
      for (const layout of layoutsForScope(ws, scopeId.value)) {
        for (const node of layout.nodes) {
          if (visiblePlaceIds.has(node.place) && !anchors[node.place]) {
            anchors[node.place] = { x: node.x, y: node.y, w: node.w, h: node.h }
          }
        }
      }
      const computedBoxes = computeSubgraphLayout({
        nodes: view.nodes.map((n) => ({
          id: n.layoutPlaceId,
          kind: n.kind,
          parent: n.parent,
          isExternal: n.isExternal,
          isEntry: n.isEntry,
        })),
        edges: layoutEdges,
        anchors,
        mode: subgraphLayoutMode.value,
        preferredCenterId,
      })
      ```
      后续映射回 `node.id` 的循环共用不变。
    - `setSubgraphLayoutMode(mode)` 直接赋值 `subgraphLayoutMode.value = mode`。
    - `autoArrangeCurrentScope()`：
      ```ts
      function autoArrangeCurrentScope(): boolean {
        const ws = workspace.value
        const sid = scopeId.value
        if (!ws || sid === null || !canEditLayout.value) return false
        const view = graphView.value
        if (view.scope.kind !== 'node' || view.nodes.length === 0) return false
        const boxes = computeSubgraphLayout({
          nodes: view.nodes.map((n) => ({
            id: n.layoutPlaceId,
            kind: n.kind,
            parent: n.parent,
            isExternal: n.isExternal,
            isEntry: n.isEntry,
          })),
          edges: view.edges.map((e) => ({ from: e.from, to: e.to })),
          anchors: {},
          mode: subgraphLayoutMode.value,
          preferredCenterId: ws.compiled.nodes.find((n) => n.id === sid)?.kind === 'place'
            ? sid
            : ws.compiled.nodes.find((n) => n.id === sid)?.defaultEntry ?? null,
        })
        const operation = buildLayoutUpdateOperation(
          ws,
          sid,
          {
            nodes: view.nodes
              .map((n) => ({ place: n.layoutPlaceId, ...boxes[n.layoutPlaceId]! }))
              .sort((a, b) => (a.place < b.place ? -1 : a.place > b.place ? 1 : 0)),
          },
          operations.value,
        )
        addOperation(operation)
        return true
      }
      ```
      注意 `autoArrangeCurrentScope` 的 `edges` 要传 `layoutEdges`（以 `layoutPlaceId` 为键）而不是 `view.edges`（非世界虽然 `id === layoutPlaceId`，但统一用 `layoutEdges` 与 `baseLayout` 一致，`layoutEdges` 在 `baseLayout` 外需按同样规则算一次局部数组）。
    - return 对象中导出 `subgraphLayoutMode, setSubgraphLayoutMode, autoArrangeCurrentScope`。
  - `MapCanvas.vue`：
    - `withDefaults` props 加 `subgraphMode?: 'network' | 'radial'`、`canAutoArrange?: boolean`，默认值 `'network'`、`false`；`defineEmits` 加 `'change-subgraph-mode': [mode: 'network' | 'radial']`、`'auto-arrange': []`。
    - 在 `<template v-if="isWorldScope">...</template>` 之后加 `<template v-else>`：两个按钮（结构完全按规格 §4.2，`role="switch"` 复用 `.tag-mode-switch` / `.tag-switch-track` / `.tag-switch-thumb` 类）。`switch` 点击 emit `anchor` 模式翻转：`emit('change-subgraph-mode', props.subgraphMode === 'radial' ? 'network' : 'radial')`。
  - `App.vue` `<MapCanvas>` 增加：
    ```
    :subgraph-mode="store.subgraphLayoutMode"
    :can-auto-arrange="store.canEditLayout && store.graphView.scope.kind !== 'world'"
    @change-subgraph-mode="store.setSubgraphLayoutMode"
    @auto-arrange="store.autoArrangeCurrentScope()"
    ```

- [ ] **Step 4: 运行 Studio 全套门禁**
  Run: `npm run typecheck:map-studio; npm run test:map-studio; npm run lint:map-studio; npm run build:map-studio`
  Expected: 全绿（修复因非世界边合并或新默认位置引发的旧测试过时断言，不放宽安全/数据一致性断言）。

- [ ] **Step 5: 提交**
  显式 add `store.ts`、`store.test.ts`、`MapCanvas.vue`、`MapCanvas.test.ts`、`App.vue`（及确有改动的相关测试文件），提交 `feat(map-studio): wire dual-mode subgraph layout and auto-arrange`。

---

### Task 4: 全量门禁、真实浏览器验收、审查与收尾提交

**Files:**
- Modify: `docs/superpowers/specs/2026-12-29-subgraph-topo-layout-design.md`（若实施细节有偏差则同步，保持一致）
- Check: `.superpowers/sdd/progress.md`（gitignored 进度记录，若目录存在则追加）

- [ ] **Step 1: 根全量门禁**
  Run: `npm run typecheck`、`npm test`、`npm run lint -- --quiet`、`npm run build`、`npm run validate`、`npm run check:boundaries`、`npm run check:api`、`npm run check:map-docs`、`npm run check:narrative-catalog`（若 `gen-map-docs` 产物未变应直接通过）。
  Expected: 全部退出码 0。`world-layout.test.ts` 额外跑一遍确认世界未受影响。

- [ ] **Step 2: 真实 Chromium 验收（同一干净端口重启最新构建服务器）**
  安全停掉旧 `map-studio.mjs` node 进程（限定 `$_.Name -eq 'node.exe'`），用 `Start-Process -WindowStyle Hidden` 在固定端口 `5330` 启动 `node scripts/map-studio.mjs --no-open --port 5330`。在真实浏览器验证：
  1. 华山派（19 节点密网）：默认「网络力导向」连线明显清爽（合并后无 42 条重叠线，实际 DOM 边组数等于声明数）、无 3×6 网格、外部节点长安/洛阳在区域外圈；截图。切 switch 到「年轮放射」，截图；切回网络。
  2. 「自动重排」：先手动拖一个节点或用布局记录制造差异，点「自动重排」全部节点位置改变且零重叠，工具栏显示 `视觉位置待保存`；点「撤销」一次全部恢复原位（**绝不点「保存视觉位置」或「预览并保存」的确认落盘步骤**，确保 `mods/武侠` 磁盘文件零改动）。
  3. 大城市（如洛阳或长安，节点数较多的地方）与小门派（昆仑派 3 节点）：两种模式分别截图核验位置分布合理、卡片文字无溢出、点击合并双向边在右侧检查器正常显示基础 ID/正反向展开 ID/双向开关、路线试算紫色连线正常。
  4. 世界总览回归：91 锚点、108 干线、「标签原位」switch 正常。
  5. 全程 `browser.console` error 为 0；结束后关闭多余标签、停掉验收用临时服务器（或留一个干净的可用端口告知用户）。

- [ ] **Step 3: 只读代码审查与收尾**
  用 `subagent` 工具（`agent: 'general'`、`model: 'opencode-go/deepseek-v4.1-flash'`）做严格限 token 的只读 diff 审查（只给必要 diff 文件与新引擎路径），修复确认的真实 bug 后重跑相关测试。
  `git status --short` 确认没有多余文件；显式 add 剩余文档/修复文件并提交，确认工作树仅剩 `M AGENTS.md`。
