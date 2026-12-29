# 世界一级干线与古风地理地图设计

日期：2026-12-29
状态：已实现并验收（含古风地名小签 + 色标、双模式标签开关「标签避让 / 标签原位」、用户指定地形原图直出 WebP 底图 + 阿尔伯斯配准、108 干线 + 可开关密道口径）
关联：`2026-12-29-map-studio-design.md`（Map Studio 总规格）、`docs/map-system.md`（原生 layout 格式）

## 1. 背景与已核实事实

- 武侠蓝本第二张一级图连接全部已落盘为显式边：跨顶层归属桶（`parent === null` 节点）的真实边声明中，两端均为“一级代表 place”（顶层 place 自身，或顶层 region 的 `default_entry` place）的有 **108 条**（`world_trunk.toml` 47、`trunk_north_sects.toml` 18、`trunk_south_sects.toml` 27、`trunk_factions.toml` 11、`slice_trunk.toml` 5），对应 **108 个互不相同的无序一级卡对**，无一条 `curated_` 补边。另有 3 条 `special.toml` 密道捷径（古墓派↔全真派 2 条、嵩山派↔嵩山 1 条）跨一级桶但不是一级代表端点之间的边。1 条蓝本一级边 `无量山↔无量剑派` 两端属于同一顶层归属，不跨桶。
- 91 个世界一级卡（64 个顶层 place + 27 个顶层 region）与 91 个一级代表 place **一一对应**。
- 旧世界视图缺陷：把上述真实干线全转成 `kind: 'aggregate'` 合成边，`1.2px` / 45% 不透明度 / `#b6c0cd` 虚线，中心到中心连线被不透明卡片遮住绝大部分；标签把双向边计为 `2 条连接`；`editable=false`；路线试算 `highlightedEdgeIds`（真实边 ID）与 `aggregate:...` ID 不匹配导致世界图路线不高亮。
- 原生 layout 约束（`src/plugins/map-system/compile.ts`、`api.ts`、`src/ui/components/MapView.vue`、`src/ui/utils/asset-resolver.ts`）：
  - `maps/layout/<name>.toml` 的 `[layout]` 原生支持 `background`（素材路径字符串）、`zoom_levels`、`[[layout.nodes]]`（`place/x/y/w/h`，`place` **必须是 place id，不能是 region id**）、`[[layout.links]]`（`edge` 为已存在展开边 ID 如 `...:forward`，`points` 为 ≥2 个 `{x,y}` 归一化坐标）。
  - `x/y` 为节点左上角，`w/h` 为宽高；`toPolylinePoints` 将 `points` 乘 100 画入 `viewBox="0 0 100 100"`。
  - 游戏 `getLayoutForPlace(placeId)` 返回 `id` 字典序最小且 `nodes` 含该 `placeId` 的 layout；`move` 命令在 `getLayoutForPlace` 非空时进入图形 `MapView` 模式；`presentLayout` **只绘制 `layout.links`** 且仅保留两端都在 `layout.nodes` 中的连线。
  - `resolveAsset` 通过 `import.meta.glob('/mods/**/assets/**/*.{png,jpg,jpeg,webp,gif,svg}')` 解析 `"assets/..."` 路径。当前 `mods/武侠` 没有任何 layout 文件（游戏内显示文字出口列表）。

## 2. 世界视图数据模型（`tools/map-studio/src/utils/graph-view.ts`）

### 类型变更

```ts
export interface GraphNodeView {
  // 既有字段全部保留
  layoutPlaceId: string // 新增：写 layout 时使用的 place ID；节点作用域恒等于 id
  // ...
}

export interface GraphEdgeView {
  // 既有字段全部保留（含 aggregateCount: number，新模型恒为 1）
  kind: 'real' | 'shortcut' // 'aggregate' 退役
  // ...
}
```

- 世界节点（`parent === null`）`layoutPlaceId`：place 节点取 `node.id`；region 聚合节点取 `node.defaultEntry ?? node.id`。`nodeScopeView` 节点 `layoutPlaceId = node.id`。
- 世界 `edges` 生成规则：
  - 卡 ID 由 `topBucketId(placeId, nodesById)` 映射到顶层卡 ID；只考虑 `fromCard !== toCard` 且两端卡都在世界节点集合内的编译边。
  - 按 `declarationId`（`baseId`）去重：每组选规范代表方向——令 `cardA = min(fromCard, toCard)`、`cardB = max(fromCard, toCard)`（字符串字典序），优先选 `from` 所属卡为 `cardA`、`to` 所属卡为 `cardB` 的编译边（同向并列优先 `direction === 'forward'`）。视图边 `from = cardA`、`to = cardB`，`id` 为该真实编译边 `id`（如 `edge_...:forward` 或 `:reverse`），`baseId = declarationId`，`timeCost = chosen.timeCost`，`condition = chosen.condition ?? null`，`blockedMessage = chosen.blockedMessage ?? null`，`editable = true`，`aggregateCount = 1`，`edgeGroup = edgeGroupOf(declarationId)`。
  - 分类：声明两端 place 都是世界卡的 `layoutPlaceId` 集合成员（一级代表端点）→ `kind: 'real'`（干线，实测武侠 108 条）；否则（跨桶非一级端点，如 `special.toml` 密道或以后新增的跨桶支线）→ `kind: 'shortcut'`（实测武侠 3 条，其中古墓派↔全真派占同一卡对的 2 个 `declarationId` 各自成一条线）。按 `id` 排序输出。
- 由于 `GraphEdgeView.id` 是真实编译边 ID，点击世界连线后现有 `selectedEdge` 查找、右侧通道表单编辑、`selectionExists` 均直接复用。

## 3. 连线渲染与交互（`MapCanvas.vue`）

- 所有作用域连线改为**矩形边界锚点**：从 `fromRect` 中心向 `toRect` 中心作射线与矩形边框求交得到 `(x1,y1)`，反向得 `(x2,y2)`。
  - 纯函数 `borderAnchor(rect: ViewBoxLike, towardX: number, towardY: number): { x: number; y: number }` 导出供测试。
- 统一以 `<path class="edge-line" :d="...">` 与 `<path class="edge-hit" :d="...">` 渲染（替换原 `<line>`）：
  - 无平行重叠时 `M x1 y1 L x2 y2`；同一无序卡对有多条 `shortcut` 时按索引分配法向偏移 `offset = (i - (n-1)/2) * 22` 生成二次贝塞尔 `M x1 y1 Q cx cy x2 y2`，控制点取中点加垂直法向偏移。
  - 连线标签与条件徽标中点取曲线中点（二次贝塞尔 t=0.5 点或直线中点），保证落在连线上。
- 样式：
  - 干线/普通真实边 `.edge-real .edge-line`：`stroke: #5c4f42`、`stroke-width: 1.6`、`opacity: 0.8`（去虚线）；悬停 `2.6px`、不透明度 1。
  - 密道 `.shortcut-edge .edge-line`：`stroke: #9c5a4a`、`stroke-dasharray: 5 4`、`stroke-width: 1.4`、`opacity: 0.85`。
  - 选中、路线、受阻优先级高于上述默认色与虚线（路线紫色实线、受阻红虚线、选中主题色实线），选中/路线边即使密道开关关闭也必须显示。
- 可见性：`shortcut` 边只在 `showShortcuts || isSelected || isRoute || isObstacle` 时渲染。工具栏在世界作用域新增按钮 `密道捷径`（`aria-label="密道捷径"`，`:aria-pressed="showShortcuts"`，默认 `false`，`ref` 初值 `false`，切换作用域重置为 `false`）。
- 标签文案：干线 `${timeCost} 分`；密道 `${timeCost} 分·密道`；悬停 `<title>` 与 `aria-label` 标明起终点、耗时与条件（密道标注“秘密捷径/跨区支线”）。保留既有「连线标签」开关（默认关，选中/路线边仍显示标签）。
- 旧 `.aggregate-note`（“聚合视图，非可直接编辑的边”）从世界视图移除（世界干线已是真实可编辑边），相关测试同步更新。
- **世界路线高亮**：
  - 节点卡路线高亮：`highlight.highlightedNodeIds` 包含 `node.id` **或** `node.layoutPlaceId` 即视为路线节点。
  - 边路线高亮：`highlight.highlightedEdgeIds` 包含 `edge.id`，或其 `baseId` 属于路线边 ID 对应的真实编译边 `declarationId` 集合（由 `workspace.compiled.edges` 反查 `declarationId`），即正反向无关匹配。

## 4. 古风地名小签、色标与图例（世界作用域）

- 世界作用域统一使用小签渲染（切换底图开关不改小签坐标锚点）；非世界作用域保持既有卡片渲染不变。
- **双模式标签 switch（`role="switch"`，`aria-label="标签原位模式开关"`，仅世界作用域显示）**：
  - **标签避让（默认，`aria-checked="false"`）**：采用纯函数标注引擎 `utils/world-label-layout.ts`（`computeWorldLabelLayout`）。每个一级地点的**真实经纬锚点**上永远绘制一颗带宣纸光晕的类型色标锚点（`.world-anchor-marker`，位置精确不偏移）；小签在屏幕上尺寸恒定（高 23px、宽 `24 + max(2, 字数) × 11.5` px，字号恒定 `11.5px`），优先放在锚点正上方/下方/四周候选位，偏离锚点时画细引线（`.world-tag-leader`）指回锚点。
    - 碰撞按屏幕像素做 AABB 检测（留 3px/2px 间距），非强制小签之间**绝不重叠**，且非强制小签限制在底图矩形内；当前缩放摆不下的门派/湖路/庄园小签折叠为「只显示精确锚点色标」，滚轮/按钮放大后自动浮现。选中、路线高亮（`forceVisible`）优先放置且不折叠。缩放时保持视口当前宽高比，连线与小签描边使用 `vector-effect: non-scaling-stroke` 保持屏幕像素线宽恒定。
  - **标签原位（`aria-checked="true"`）**：所有 91 个小签一律显示、中心精确钉在各自真实经纬锚点上、无引线，便于直观对照地理相对位置；重叠时鼠标悬停任一标签即浮到最上层。
  - 两种模式下，鼠标悬停折叠态锚点都会临时在其上方浮现小签并置顶（不影响其他小签排布）。
- 小签视觉：
  - 盒 `.node-box.world-tag-box`：`rx = 5*u`，宣纸底，边框 `#6b5d4f`；region 小签 `stroke-dasharray` 为 `4u 2u`；路线/选中沿用高亮规则。折叠态只画锚点，不渲染非世界卡片框（非世界 `.node-box` 使用独立 `v-if="!isWorldScope"`）。
  - 左侧色标 `worldTagCategory(node)`（导出纯函数供测试）：
    - `city | capital | town` → `'city'`：朱砂方印（`#b54534`）
    - `mountain | peak` → `'mountain'`：青黛三角（`#3d5a5b`）
    - `lake | road | pass` → `'water-road'`：茶青菱点（`#4d7a6e`）
    - `node.kind === 'region'` 或 `type ∈ ['sect','faction','temple']` → `'sect'`：墨青圆点（`#2f4858`）
    - 其余 → `'estate'`：赭石小方点（`#8a6b45`）
  - 地名 `<text class="node-name node-title world-tag-title">`：`x = rect.x + 16*u`、字号 `11.5*u`（屏幕上恒 11.5px），中文名完整显示不截断；不渲染英文 `type` / meta 副标题；完整类型、入口、内部地点数、通行条件保留在组 `aria-label` 与 `<title>`。
  - 入口/受限/外部徽标放小签上缘外侧小标签（宽自适应压缩确保多个徽标不越界），不压地名文字。
- 世界干线连线端点：标签可见时连到**可见小签的边框交点**（`borderAnchor`），标签折叠时连到**锚点圆点中心**；所有连线绘制在锚点与小签之下；路线高亮/选中的连线排在普通连线之后绘制（上层连线），紫色 `3.2px` 线宽清晰可见。
- 左下角 HTML 图例 `<details class="world-legend" open>`：`<summary>图例</summary>`，5 个色标图例项（城池、山岳、门派势力、湖泽道路、庄园地界）及说明“虚线框＝可下钻区域；朱砂虚线＝密道捷径”。`.map-canvas-shell` 保证 `position: relative`，图例 `position: absolute; left: 12px; bottom: 12px`。
- 拖拽：世界作用域下所有小签（含 region 聚合小签）在 `canDrag` 时可拖动。`dragBox` 本地预览键仍用画布 `node.id`，`move-node` 事件 payload 的 `place` 发送 `node.layoutPlaceId`。非世界作用域保持仅可拖普通 place。

## 5. 原生 layout 与 store 布局解析

- `store.baseLayout` 只使用当前作用域对应的 layout 文件作为锚点来源：在 `utils/layout-file.ts` 新增导出 `layoutsForScope(workspace: ModWorkspaceDto, scopeId: string | null): LayoutDto[]`，内部按 `layoutTargetFileForScope(workspace, scopeId)` 找到目标逻辑路径，返回 `workspace.layouts` 中文件路径解析为该逻辑路径的布局（没有则 `[]`）。`baseLayout` 将其传给 `computeDeterministicLayout` 的 `existing`（以 `layoutPlaceId` 作为计算键），再把结果映射回画布 `node.id` 键。这样 `world.toml` 中 `huashan_trail` 的世界锚点不会串到华山派内部图。
- `layoutOverrides` / `layoutPositions`：`custom` 以 `update_layout.nodes[].place`（即 `layoutPlaceId`）存储；查找 base 盒与合成 `layoutPositions` 时通过当前 `graphView.nodes` 的 `layoutPlaceId → node.id` 映射回画布键。`removeNodePlaces` 先删 `custom[place]` 再合并部分 `x/y/w/h` 字段的顺序保持不变。
- `recordLayoutMove(place, box, scopeId)` 保持不变（接收到的 `place` 已是 `layoutPlaceId`，世界作用域 `targetScopeId = null` 写入 `maps/layout/world.toml`）。

### `mods/武侠/maps/layout/world.toml` 内容契约

- 由项目现有 `serializeLayoutDoc` 序列化生成（保证 inline `points` 等格式与引擎一致）：
  - `[layout]`：`background = "assets/map/world-bg.webp"`，`zoom_levels = 1`。
  - `[[layout.nodes]]`：恰好 91 个，按 `place` ID 排序；每个 `place` 是 91 个一级代表 place ID 之一；`x, y` 为归一化左上角坐标，盒中心 `(x + w/2, y + h/2)` 为该节点经纬种子投影到原图的归一化坐标 `(fx, fy)`，`w, h` 为有效盒尺寸元数据；所有中心落在图幅 `(0.01, 0.99)` 内。不写 `zoom`（默认全层级可见）。Studio 画布的小签屏幕尺寸由前端屏幕定尺寸公式计算，不依赖 `w, h` 像素值，因此地理落点可以精确忠实于真实经纬（重叠交由标签引擎处理）。
  - `[[layout.links]]`：恰好 108 条（对应 108 条一级干线声明，每个 `declarationId` 一条），每条 `edge` 为两端都在 91 个 `layout.nodes` 中的真实编译边 ID（`:forward` 或 `:reverse` 其一），`points` 为该两节点盒的**边框交点** 2 点（避免游戏 `MapView` 连线穿在按钮底下）。不写密道进 `world.toml`（其非一级端点不在 91 节点内，本就会被 `presentLayout` 过滤）。
- 地理摆放规则（用户设计顺序：城市与山骨架 → 门派依傍 → 湖与道路）：
  - 以真实经纬投影到归一化坐标（经度约 73°E–130°E 映射 `x` 0.04–0.96，纬度约 18°N–52°N 映射 `y` 0.96–0.04），再按蓝本游戏性位置修正：
    - 曼陀山庄依蓝本邻接太湖与燕子坞放姑苏/太湖一带近燕子坞处（虽现实曼陀山庄在大理）；
    - 药王庄依蓝本邻接衡阳与成都放在两者间的湘中/川东走廊；
    - 少林与嵩山派同处嵩山两侧微错开（少室/太室）；大理段氏、天龙寺近大理城；华山派傍华山；武当傍襄阳西南；青城派在成都西北；峨眉派在成都西南；其他门派就近依傍对应城市/山并避免标签重叠；
    - 道路节点（蜀道、清溪道、荆襄古道、太行道、灵州道、雁门古道、武关道、茶马古道、唐蕃古道）放在其蓝本相邻端点之间的走廊位置（参考 `world_trunk.toml` 30 分钟道路边的端点）；
    - 海岛节点（桃花岛、侠客岛、台湾郑氏、神龙岛）落在底图对应海岛/近海位置，坐标配准以实际生成底图的海岸线与岛屿位置为准微调。

## 6. 古风底图与原生 `background`

- 图像（最终方案，用户直接指定）：使用用户提供的分层设色中国地形原图 `wiki-china-relief.jpg`（`1968×1567`，等距/阿尔伯斯圆锥投影，含真实黄绿交织分层设色、蓝色河湖与深灰国界/省界线，无文字标注）**原图直转 WebP**（PIL `quality=86, method=6`，642,776 字节）存为 `mods/武侠/assets/map/world-bg.webp`（`1968×1567`）。**不裁切、不拉伸、不在右侧拼接海水色带**，保证零接缝与真实地形原貌。游戏内 `resolveAsset` 与 Map Studio 底图接口共用这一份文件。
- 经纬配准（阿尔伯斯圆锥闭式模型 + 残差 TPS）：
  - 通过 OpenCV Hough 直线求得多条经线（间距 2.932°，对应 5° 经网）的共同极点 `(983.2, -2311.06)` 与圆锥常数初值 `n ≈ 0.586`，再用 7 个高置信地理锚点（青海湖、呼伦湖、乌伦古湖、太湖质心精确像素 + 成山头、海南南端、台湾南端）拟合精确阿尔伯斯参数（`lon0 ≈ 104.03°E`，`n ≈ 0.5796`），并在残差（最大约 6–18px）上叠加轻量薄板样条（TPS）局部修正。
  - 经 30 个著名城市（北京、西安、洛阳、成都、广州、苏州、大理等）落点图人工核验：全部落在真实省份/水系/海湾对应位置，最大偏差折到屏幕仅数像素。生成器 `toNorm(lon, lat)` 输出相对原图 `W=1968, H=1567` 的归一化分数坐标。
- Map Studio 服务端只读接口：
  - `GET /api/studio/mods/:mod/layout-background?layoutId=<layoutId>`，走 `/api/studio/*` 既有 token 中间件。
  - `layoutId` 必须存在于当前工作区 `workspace.layouts` 且该布局 `background` 非空，否则 `404`（JSON `{ ok:false, code:'not_found', message }`，不读盘）。
  - 路径安全：只接受解析后位于 `assets/` 之下的相对路径（接受 `"assets/x.webp"`、`"/mods/<mod>/assets/x.webp"`、`"mods/<mod>/assets/x.webp"`，规范化为 `assets` 根下的 `<rel>`）；拒绝反斜杠、NUL/控制字符、空段、`.`/`..` 段；扩展名白名单 `.webp`、`.png`、`.jpg`、`.jpeg`；`realpath` 校验目标真实路径严格位于该模组 `assets` 目录 realpath 之内且为普通文件（符号链接逃逸返回 `403`，文件不存在返回 `404`）。
  - 响应：原始图片字节，正确 `Content-Type`（`image/webp`/`image/png`/`image/jpeg`），`Cache-Control: private, no-cache`，`X-Content-Type-Options: nosniff`。若现有 `http-api.ts`/`server.ts` 响应写回只支持 JSON，需最小扩展二进制响应支持且不改变既有 JSON 行为。
- 前端 `StudioApiClient` 新增 `getLayoutBackground(modName: string, layoutId: string): Promise<Blob | null>`：带 `X-Map-Studio-Token` 头与超时请求，404 返回 `null`，其他非 2xx 抛 `ApiClientError`，2xx 返回 `response.blob()`。
- `store` 管理 `backgroundUrl: string | null`：仅在世界作用域（`scopeId === null`）且 `layoutsForScope(ws, null)` 中存在 `background` 非空的布局时请求；带递增请求序号防慢响应竞态、按 `(modName, layoutId, workspace.version)` 缓存复用避免每次切换重拉；替换或清空时用 `URL.revokeObjectURL` 释放旧 Blob URL；加载失败静默回退为无底图（不抛错、不 `console.error` 刷屏，画布照常可用）；兼容测试中没有 `getLayoutBackground` 方法的假 API client。
- `MapCanvas.vue` 新增可选 prop `backgroundUrl?: string | null`（默认 `null`）。世界作用域且 `backgroundUrl && showBackground` 时：
  - `MapCanvas` 内部通过 `new Image()` 读取底图 `naturalWidth / naturalHeight` 得 `bgNaturalSize`；画布世界高度固定为 `VIEW_H = 620`，地图框宽 `mapVbWidth = 620 * naturalW / naturalH`（未读得尺寸时回退 `1000`）。`<image class="world-map-bg" x="0" y="0" :width="mapVbWidth" :height="620" preserveAspectRatio="none">` 的宽高比与原图严格一致，**任意模组任意比例底图均零拉伸**；世界节点归一化 `(box.x, box.y)` 同步按 `mapVbWidth` / `620` 映射到 viewBox，像素级对准经纬锚点；拖拽 `clientDeltaToNormalized` 也同步使用 `mapVbWidth` 换算。
  - 画布容器加 `has-world-bg` class，底图外的留白区域背景为暖宣纸色（装裱留白）；「适应视图」与底图首次加载完成后自动以完整底图框 `{x:0, y:0, w:mapVbWidth, h:620}` 适配画布实际像素比例。
- `App.vue` 只需把 `:background-url="store.backgroundUrl"` 传给 `<MapCanvas>`（集成阶段由主代理在合并后接线）。

## 7. 验收标准

1. 数据与原生编译：`mods/武侠/maps/layout/world.toml` 经 `compileMap` / `compileWuxiaMap` 零错误诊断，全部 `place` 为合法 place ID，`links` 全部引用存在边且通过 `presentLayout` 过滤后剩 91 节点、108 连线；游戏 `getLayoutForPlace('luoyang')` 返回该布局（91 节点、108 连线、`background` 正确）。全部 91 小签盒两两间距 ≥ 0.003 且在界内。
2. 世界干线：世界视图 91 节点，`real` 干线 108 条且 `editable=true`、真实 `timeCost`、真实编译边 ID；`shortcut` 默认隐藏，开启「密道捷径」后显示 3 条（其中古墓↔全真两条分开曲线）；点击干线可选中并在右侧编辑；试算路线在世界图上点亮相关小签与紫色干线。
3. 视觉与底图：真实 Chromium 下古风底图显示正常、配色沉稳无文字红标；小签落在对应地理方位与岛屿/山河位置上、中文名完整可读、色标清晰；控制台 0 error；关闭「古风底图」或「密道捷径」行为符合规格；拖动门派小签产生 `update_layout`（写 `layoutPlaceId` 到 `maps/layout/world.toml`），预览/保存链路测试通过（真实 apply 在临时副本测，不动真实武侠地图）。
4. 回归与安全：底图接口未授权 403、未知 `layoutId`/无 `background` 404、穿越/反斜杠/扩展名/符号链接逃逸被拒；所有既有 Studio 与根测试、typecheck、lint、build、validate、check:boundaries、check:api、check:map-docs、check:narrative-catalog 通过。
5. 仓库约束：`main` 原地提交、不推送；`AGENTS.md` 永不改动或暂存；不添加任何副职/`ai-work`/`ai-entertainment` 文件。
