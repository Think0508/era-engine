# 二级/子地点拓扑布局与双模式切换设计

日期：2026-12-29
状态：用户已批准设计（网络+年轮双模式切换；保留已存位置+自动重排按钮；合并双向线）

## 1. 背景与现状根因

非世界作用域（`scope.kind === 'node'`）当前存在三个问题：

1. `computeDeterministicLayout` 的 `initialPositions` 按 ID 字典序把未固定节点填入 3–7 列网格（仅 15% 微抖动），后续力场松弛步长与迭代强度不足，节点最终保持整齐多行多列的“麻将表格”形态。
2. `nodeScopeView` 把子树内所有层级的 `place` 与 `externalIds`（区域外部相邻城市/地点）放进同一节点池，外部节点参与网格填列，连线长距离横穿内部区域。
3. 非世界 `edges` 把每条编译有向边都放进 `GraphEdgeView`：同一双向声明展开的 `:forward` / `:reverse` 在两端卡片间画两条完全重合的线（华山派 19 节点出现 42 条有向边连线叠加），线条粗黑且标签重叠。

## 2. 纯函数布局引擎（新建 `tools/map-studio/src/utils/topo-layout.ts`）

不改动现有 `graph-layout.ts` 的默认行为（世界作用域继续走原 `computeDeterministicLayout` 且 91 锚点全固定；原 `graph-layout.test.ts` 零回归）。

### 2.1 接口

```ts
export type SubgraphLayoutMode = 'network' | 'radial'
export interface TopoLayoutNode {
  id: string
  kind: 'place' | 'region'
  parent: string | null
  isExternal: boolean
  isEntry: boolean
}
export interface TopoLayoutEdge { from: string; to: string }
export interface TopoLayoutInput {
  nodes: readonly TopoLayoutNode[]
  edges: readonly TopoLayoutEdge[]
  anchors?: Readonly<Record<string, LayoutBox>> // 固定锚点：位置与尺寸严格不动
  mode: SubgraphLayoutMode
  preferredCenterId?: string | null // 进入的 place 自身或 region defaultEntry
  iterations?: number // 网络模式力场迭代次数，默认 320
}
export function computeSubgraphLayout(input: TopoLayoutInput): Record<string, LayoutBox>
```

### 2.2 坐标与尺寸约定

- 力场与碰撞在各向同性工作空间计算：纵坐标 `py` 即归一化 `y`（画布高 = 1），横坐标 `px = x * ASPECT`（`ASPECT = 1000 / 620`），使圆环与角度在屏幕上为真实正圆/真实角度而非横向拉伸椭圆。输出转回归一化盒 `LayoutBox` 并 `round6`。
- 画布安全范围：`x ∈ [0.02, 0.98 - w]`、`y ∈ [0.03, 0.97 - h]`（固定锚点不改动其给定值）。
- 非锚点节点默认尺寸按节点总数 `n` 自适应（未固定节点统一尺寸，锚点保留 `anchors[id].w/h`）：
  - `n <= 12`：`w = 0.19, h = 0.10`
  - `13 <= n <= 30`：`w = 0.165, h = 0.088`
  - `31 <= n <= 60`：`w = 0.145, h = 0.08`
  - `n > 60`：`w = 0.12, h = 0.072`

### 2.3 拓扑预处理（确定性）

- 无向简单图邻接表：忽略自环与端点不在 `nodes` 中的边，去重后邻接表与节点列表按 `id` 字典序排列。固定种子 PRNG（mulberry32，固定常量种子）保证字节级确定性，与输入数组顺序无关。
- 推荐中心 `rootId` 选择顺序：`preferredCenterId`（在 `nodes` 内且 `!isExternal`）→ 无向度数最高的非外部 `isEntry` 节点（同度按 ID 字典序）→ 无向度数最高的非外部节点 → 首节点。
- 内部 BFS：只经非外部节点之间的无向边从 `rootId` 做 BFS（同层多父时取字典序最小父节点为 `bfsParent`），得 `layerOf` 与 `bfsParent`；不可达的非外部节点归入孤立组（层号 `maxReachableLayer + 1`）。
- 外部节点（`isExternal`）不参与内部 BFS 分层，记录其连接的非外部邻居集合 `internalNeighbors`。

### 2.4 网络模式（`network`，默认）

1. **初始位置**（未固定节点）：
   - 参考中心 `refCenter`：`rootId` 为固定锚点时用锚点中心，否则为画布中心（工作空间 `(ASPECT/2, 0.5)`）。
   - 内部节点按 BFS 树做递归扇区角度分配（每个子节点获得与其子树大小成正比的角度扇区，叶/节点放扇区中点），半径按层号递增（第 0 层在 `refCenter` 附近，第 `k` 层初始半径 `min(0.42, 0.13 * k)` 加确定性小角度偏移防完全对称重叠）。
   - 孤立内部节点放在外圈环带初始位置。
   - 外部节点初始放在其内部邻居相对 `refCenter` 方位外侧的外圈环带（角度取内部邻居质心方位，加同邻居外部点间小角度错开）。
2. **力场松弛**（默认 320 次，只更新非固定节点位置，固定节点受力恒 0、位置不动）：
   - 边弹簧：目标中心距 `L0` 由两端盒尺寸推导（约 `bw_avg + 0.05` 工作单位，不低于 `0.28`），沿连线方向拉向/推离静长。
   - AABB 矩形排斥：盒对间距小于目标间隙（水平 `padX`、垂直 `padY`，随退火收敛至接近零穿透）时沿穿透较小轴施加排斥力。
   - 同 `parent`（非空且同属内部）弱聚集力：拉向同组质心（幅度弱于边弹簧）。
   - 外部节点外圈环带力：对每一外部节点，取从当前内部质心 `ic` 指向其内部邻居质心的单位方向 `u`（重合时用该外部点相对 `ic` 方向），期望位置为沿 `u` 的内城包络半径之外（留卡片半宽与通道间隙的外圈位置），施加指向该期望位置的力（大于普通向心力、保证外部点稳定呆在外圈且不横穿内城）。
   - 弱向心力与孤立节点疏散：普通内部节点受微弱指向 `refCenter` 的向心力防漂移；无邻居孤立内部节点不受向心力而受缓慢外推分散力，避免聚在正中心。
   - 退火最大步长从 `0.06` 线性降至 `0.004`（工作单位）。
3. **严格零重叠分离与兜底**：
   - 多轮确定性最小位移分离（固定节点不动，两个可动节点各承担一半位移），保证非固定节点之间及与固定锚点之间满足最小间隙（目标 `gapX ≈ 0.012 * ASPECT`、`gapY ≈ 0.012` 工作空间，若极端拥挤收敛为严格不重叠），并 clamp 非固定节点盒在画布安全界内。
   - 若 60 轮后仍有非固定节点重叠或越界（例如被密集固定锚点围死），调用 `graph-layout.ts` 已导出的 `placeUnpinnedFallback(graphNodes, anchorMap, boxes)` 做确定性无重叠槽位重放（保留尽量大的盒尺寸，必要时按该函数既有契约缩小未固定盒），确保零重叠、不越界。

### 2.5 年轮模式（`radial`）

1. 圆心 `C`：固定为工作空间画布中心 `(ASPECT/2, 0.5)`（`rootId` 若为固定锚点则保留在锚点位置不动，其余环仍以 `C` 为中心）。
2. 内部节点按 BFS `layerOf` 分环：
   - 第 0 层（仅 `rootId` 且无第 0 层其他节点）位于圆心（无固定锚点时）。
   - 角度分配：按 BFS 树递归计算每个内部节点的 tidy 扇区中点角 `θ_ideal`（与网络模式初值同一扇区函数），同环内未固定节点按 `θ_ideal` 升序（同角按 `id`）排序后，在其环半径上均匀分布于 `[0, 2π)`（相对扇区序保持不变，交叉最少；孤立层节点排最末环外圈）。
   - 环半径：由内向外累加，第 1 环起 `R_k = max(R_{k-1} + gapRing, m_k * chordMin / (2π))`（`chordMin` 由卡片切向有效宽度加间隙得出，`gapRing` 为径向通道间距）；若内部最大环半径加上卡片半高超过内环预算上限（无外部节点时 `0.41`，有外部节点时 `0.32`），对所有内部环半径等比压缩至预算内，靠后续矩形分离微调防重叠。
3. 外部节点放在最外圈之外的「外环光环」：按各外部节点「内部邻居平均角度」（围绕 `C` 计算）升序排列（同角按 `id`）后均匀分布在外环圆上；外环半径为内部最大环半径加外环间距（总半径超出安全椭圆范围时，统一对整个排布做向画布中心的收缩并由分离 pass 保证零重叠）。
4. 与网络模式共用同一套「固定锚点不动 + 非固定节点矩形分离 + 界内 clamp + `placeUnpinnedFallback` 兜底」后处理。

## 3. 双向边合并（`graph-view.ts` `nodeScopeView`）

- `GraphEdgeView` 新增可选字段 `bidirectional?: boolean`（不改 `aggregateCount` 语义，保持 `1`）。
- `nodeScopeView` 把通过现有可见性过滤（两端均在 `includedPlaceIds` 且至少一端触及 `subtreePlaceIds`）的编译边按 `declarationId` 分组：
  - 组内选 canonical 展示边（复用与 `worldView` 相同的规范方向规则：`cardA` 为 `from/to` 中字典序较小者，`from/to` 设为 `(cardA, cardB)`，在 `cardA→cardB` 方向候选中优先 `direction === 'forward'` 再按 `edge.id` 选 `chosen`）。
  - 输出 `id: chosen.id`（真实编译边 ID，故 `store.selectedEdge` 与 Inspector 编辑原样可用）、`baseId: declarationId`、`timeCost/condition/blockedMessage/sourceFile` 取 `chosen`、`editable: true`、`aggregateCount: 1`、`bidirectional: group.length > 1`、`edgeGroup: edgeGroupOf(declarationId)`。
  - 结果按 `edge.id` 字典序排序。
- 连线文案（`edgeSummaryParts` / `edgeLabelText`）保持不变以避免破坏现有断言；路线高亮因 `renderEdges` 已支持 `routeDeclarations.has(edge.baseId)` 自动兼容合并后的边。

## 4. Store 与交互（`store.ts`、`MapCanvas.vue`、`App.vue`）

### 4.1 Store

- 新增导出状态 `subgraphLayoutMode: Ref<SubgraphLayoutMode>`（默认 `'network'`）与函数：
  - `setSubgraphLayoutMode(mode: SubgraphLayoutMode): void`：设置模式；只影响非世界 `baseLayout` 中未固定节点的排布。已保存 `existing` 锚点不动，已有 `layoutOverrides`（手动拖动或自动重排产生）继续覆盖在上层不动。
  - `autoArrangeCurrentScope(): boolean`：仅在 `workspace` 存在、`scopeId !== null`（非世界）且 `canEditLayout` 为真时执行，否则返回 `false` 不做任何修改。用当前 `subgraphLayoutMode`、空锚点 `{}` 计算当前作用域全部节点的新位置与尺寸，通过一次 `buildLayoutUpdateOperation(ws, scopeId, { nodes: [...] }, operations)` + `addOperation` 压入单条 `update_layout` 操作返回 `true`。
- `baseLayout` 分支：
  - 非世界作用域：用 `computeSubgraphLayout`（输入 `nodes` 的 `layoutPlaceId` 作为布局键并传 `isExternal/isEntry/parent`，边传全部连接对由引擎去重，`anchors` 为该 scope `layoutsForScope` 中节点已有的 `place → {x,y,w,h}` 固定盒，`mode = subgraphLayoutMode.value`，`preferredCenterId = scopeNode.kind === 'place' ? scopeNode.id : (scopeNode.defaultEntry ?? null)`），输出映射回画布 `node.id`。
  - 世界作用域：保持调用原 `computeDeterministicLayout` 不变。

### 4.2 画布与 App 接线

- `MapCanvas.vue` 新增可选 props：`subgraphMode?: 'network' | 'radial'`（默认 `'network'`）、`canAutoArrange?: boolean`（默认 `false`）。新增 emits：`'change-subgraph-mode': [mode: 'network' | 'radial']`、`'auto-arrange': []`。
- 非世界作用域工具栏（`v-if="!isWorldScope"`）新增：
  - `role="switch"` 按钮：`aria-label="年轮放射布局开关"`，`:aria-checked="subgraphMode === 'radial' ? 'true' : 'false'"`，复用现有 `.tag-mode-switch` 滑块样式，显示文本 `{{ subgraphMode === 'radial' ? '年轮放射' : '网络力导向' }}`，点击 emit `change-subgraph-mode`（`network` ↔ `radial` 切换）。
  - 「自动重排」按钮：`class="canvas-button"`、`aria-label="自动重排"`、`:disabled="!canAutoArrange"`，`title` 说明“按当前模式重排全部节点（含已保存位置），可撤销，预览保存后生效到文件”，点击 emit `auto-arrange`。
- `App.vue` 绑定：`:subgraph-mode="store.subgraphLayoutMode"`、`:can-auto-arrange="store.canEditLayout && store.graphView.scope.kind !== 'world'"`、`@change-subgraph-mode="store.setSubgraphLayoutMode"`、`@auto-arrange="store.autoArrangeCurrentScope()"`。
- 非世界卡片视觉模板不改（沿用现有圆角卡片、`compact` 文本规则、`borderAnchor` 连线）。非世界连线本已走 `borderAnchor`（`renderEdges` 非世界分支不变），合并双向边后同一对卡片间只画一条直线与最多一个标签。世界作用域零变化。

## 5. 测试与验收

- 新增 `topo-layout.test.ts`：同输入/乱序输入字节级确定性；输出键完整；非固定节点零重叠且在安全界内；固定锚点 `x/y/w/h` 严格等于输入；相连节点平均中心距小于不相连节点平均距离（有连接拓扑的样本）；网络模式无“多列整齐矩阵”感（不出现超过 4 个共享完全相同 x 坐标且等距排布的列，且无锚点时 x 坐标值种类丰富）；年轮模式各 BFS 层到圆心距离总体按层递增；外部节点到画布中心距离大于内部节点距离中位数；100+ 节点与大量锚点挤压压力下零重叠不越界、单次耗时合理。
- 更新/新增 `graph-view.test.ts`（双向合并、`bidirectional` 标记、`id` 在 `compiled.edges` 中真实存在且优先 forward 方向、单向不标双向）、`store.test.ts`（非世界使用新拓扑引擎、切换模式只动未固定节点、已存锚点不动、`autoArrangeCurrentScope` 为单次操作可一次撤销且忽略旧锚点、锁定文件与世界作用域拒绝）、`MapCanvas.test.ts`（非世界 switch/按钮渲染、emit、禁用态；世界不显示非世界控件）、`App.vue` 接线验证。
- 全量 Studio 与根项目门禁全过；真实 Chromium 在华山派（19 节点密网）、大型城市（洛阳或长安）和小门派（昆仑派 3 节点）分别截图核验网络/年轮两种模式、保留锚点、自动重排与撤销、路线高亮与边选中编辑；`deepseek-v4.1-flash` 只读代码审查后原地提交（不推送、不改不暂存 `AGENTS.md`）。
