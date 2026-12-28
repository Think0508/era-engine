# Map Studio 地图工作台设计

- 日期：2026-12-29（修订：默认生产静态构建托管、`--dev` 可选 Vite 开发模式、`studioRoot` 与 `rootDir` 解耦）
- 状态：已批准（用户明确选择“按你的想法做完整 Map Studio”，并弃用旧编辑器思路）
- 目标用户：游戏作者、地图策划、内容开发者，以及通过 AI 协助修改地图的人
- 替代范围：Phase 5 验收通过后替换并删除旧 `tools/map-editor`；Phase 1–4 期间旧工具只读保留，不新增功能

## 1. 目标与非目标

Map Studio 是一个本机运行、浏览器操作的地图工作台。开发者无需配置模型 API Key，也无需编译 Tauri，就能一键打开当前激活模组的地图，看懂世界结构，安全地新增、修改、删除地点/区域/通道，试算角色路线，并把自然语言修改需求交给 AI 后审查和落盘结果。

核心体验目标：

1. 一键打开就能看懂当前地图，而不是先手动导入再整理导出。
2. 所有编辑都以清楚的领域概念呈现，并预览影响范围。
3. 写回原模组不产生重复 ID，不破坏无关文件，不覆盖编辑器打开后发生的外部修改。
4. 人类编辑和 AI 编辑走同一套操作模型、同一套校验和预览；AI 不拥有确认/级联权限。
5. UI 简洁克制、层级清晰、中文术语准确，不做堆满按钮的技术后台。
6. 每个阶段（Phase 1–5）都有独立可执行的验收门禁，按阶段交付。

非目标：不做游戏内玩家 UI、不重做寻路或旅行引擎、不预填副职/AI 工种功能数据、不调用云端 LLM、不开放任意文件读写接口、不在 Studio 中编辑非地图文件（`meta.toml`、角色、AI 工种定义只读参与校验）。

## 2. 启动与运行架构

根命令：

```bash
npm run map:studio
```

入口脚本 `scripts/map-studio.mjs` 默认以**生产静态模式**运行独立前端 `tools/map-studio`：启动时用 Vite 程序化 `build`（`configFile: tools/map-studio/vite.config.ts`，`outDir: tools/map-studio/dist`，`logLevel: 'silent'`，耗时 <1s）生成静态包，再由 Node HTTP 服务托管 `dist/index.html` 与 `dist/assets/*` 并挂载本机 HTTP API；只有传入 `--dev`（或 `serveMode: 'vite'`）才启用 Vite middleware 开发模式，并将 HMR 绑定到同一 HTTP 服务/实际端口，不再使用独立 24678 WebSocket 端口。`studioRoot` 始终由服务模块位置解析为仓库 `tools/map-studio`（可由 `studioRoot` 选项覆盖），`rootDir` 仅是模组数据根（`mods/`、`era-engine.config.toml` 等），因此 `--root <自定义模组数据根>` 仍提供真实前端。服务只监听 `127.0.0.1`，从端口 5180 起自动选择空闲端口（bind 失败按顺序重试，不先探测再绑定），启动后在终端打印 URL，并尽力打开系统浏览器（失败不致命，URL 可直接复制）。测试时关闭自动开浏览器并监听随机端口（`port: 0`），入口导出可测试的 `createStudioServer({ rootDir, studioRoot?, serveMode?, buildStudio?, port, openBrowser, now, fs })` 工厂，返回 `{ url, port, token, close }`；测试不得依赖真实系统时钟或真实浏览器，静态模式测试通过临时 `studioRoot` + 注入 `buildStudio` 输出最小 `index.html`/哈希资源，不写真实仓库 `dist`。

### 2.1 安全（精确契约）

- 每次启动生成 256-bit 随机令牌（`crypto.randomBytes(32).toString('base64url')`），静态模式在响应 `dist/index.html` 时安全注入、开发模式通过 Vite `transformIndexHtml` 注入主页 `<meta name="map-studio-token" content="...">`；不写入 URL、日志或 API JSON。
- **所有 `/api/*` 请求**（含 GET）必须带 `X-Map-Studio-Token`，服务端用 `crypto.timingSafeEqual` 比较等长 Buffer；缺失/错误返回 403 `{ ok:false, code:'forbidden', ... }`。
- `Host` 必须严格等于允许列表中的 `127.0.0.1:<actualPort>` 或 `localhost:<actualPort>`（端口为实际绑定端口）；其他 Host（包括任意域名、缺端口、IPv6、尾部点）一律 403，防止 DNS rebinding。
- 请求带 `Origin` 时，必须严格等于与 Host 相同的 `http://127.0.0.1:<actualPort>` 或 `http://localhost:<actualPort>`；`Origin: null`、`file://`、其他源一律拒绝。不返回任何 CORS 允许头，不处理 `OPTIONS` 预检。
- `/api/*` 响应、HTML 响应与缺失/错误响应带 `Cache-Control: no-store`；`dist/assets/` 下带哈希的静态资源带 `Cache-Control: public, max-age=31536000, immutable`。
- 请求体以流式字节计数限制 5 MB，超过立即停止读取并返回 413 `payload_too_large`，不信任 `Content-Length`；POST/PUT 必须 `Content-Type: application/json`（允许 `; charset=utf-8`），严格 JSON 解析，错误响应详情带 `{ line, column, offset }`，不回显原文。
- **默认静态模式**不创建 Vite dev server（`viteServer` 保持 `null`）、不注入 `@vite/client`、不建立任何 WebSocket 连接。HTTP 仅响应 `GET`/`HEAD`：`/` 与 `/index.html` 读取构建后的 `dist/index.html` 并注入令牌 meta（缺失时打印明确错误日志并返回 500，绝不回退到 Vite 源码模块托管）；`/assets/<safe-file-name>` 只接受单段安全文件名，拒绝斜杠、反斜杠、`..`、控制字符、`:` 与编码穿越（400/403/404），按 MIME 类型返回（`.js/.mjs` 为 `text/javascript`、`.css` 为 `text/css`、`.svg`/`.png`/`.jpg`/`.webp`/`.woff2` 等常见类型），并用真实路径校验常规文件位于 `dist/assets/` 内；`/favicon.ico` 返回 204，`index.html` 内联 SVG data favicon 避免浏览器请求。`/mods`、`/scripts`、`/src`、`/@id`、`/@fs`、`/@vite`、`.git`、`package.json` 与 dotfiles 一律 403/404。
- **开发模式（`--dev` / `serveMode: 'vite'`）**才加载 Vite middleware：配置固定为 `appType: 'custom'`、`root: tools/map-studio`、`server.host: '127.0.0.1'`、`server.port: <实际端口>`，`middlewareMode`、`hmr` 与 `ws` 均绑定到同一个已监听的 `httpServer`（不另开 24678），`server.fs.allow: [tools/map-studio, viteClientDir]`，其中 `viteClientDir` 是通过 `createRequire(import.meta.url).resolve('vite/package.json')` 定位的精确 Vite 内置客户端运行时目录（`dist/client`，dev server 自身必需；不开放整个 `node_modules`，也不含仓库根）。开发模式前端模块只能来自 `tools/map-studio` 的转换模块图；中间件拒绝任何非静态资源路径、`/@fs` 越界、`/mods`、`/scripts`、`/src`、`.git` 等原始文件访问；`/@fs/` 允许列表同样仅含上述两个精确根（真实路径校验，拒绝符号链接逃逸）；`/@id/` 虚拟模块 URL 在拒绝控制字符、反斜杠、`.`/`..` 段、双斜杠和超长 URL 后交由 Vite resolver 解析（允许插件虚拟 ID 中的 `:`）。服务端 TypeScript 由入口脚本独立加载执行，不暴露为浏览器模块。
- 模组列表来自扫描 `mods/*/meta.toml`；`modName` 一律为**目录名**（URL 中用 `encodeURIComponent`，服务端按已发现模组精确匹配，不接受路径片段）。显示名优先级 `title ?? name ?? id ?? modName`。`meta.id` 存在时必须与目录名一致，否则该模组只读并报告 `meta_id_mismatch` 错误。
- API 不接受任意绝对路径；所有操作文件路径必须是 `mods/<modName>/maps/` 下的逻辑仓库相对 POSIX 路径（无前导 `/`），逐段校验并拒绝 `..`、`.`、空段、反斜杠、绝对盘符/UNC、NUL/控制字符（U+0000–U+001F、U+007F）。新文件名/目录段必须是 ASCII 安全标识（`^[A-Za-z0-9][A-Za-z0-9._-]*$`，扩展名必须小写 `.toml`），禁止 Windows 保留名（`CON/PRN/AUX/NUL/COM1-9/LPT1-9`，忽略大小写及带扩展名形式）、尾部点/空格、冒号 ADS（`name.toml:stream`）、无扩展名或 `.TOML`。按大小写不敏感规则检测目标文件与已有文件的碰撞。
- 写入路径必须验证真实路径：用 `path.relative(root, target)` 确认包含关系（禁止字符串前缀判断）；对目标及每一级祖先做 `lstat`/`realpath`，任何符号链接或 junction 逃逸都拒绝；创建新文件前验证最近存在祖先的真实路径；替换前再次验证目标不是符号链接。错误信息只含逻辑仓库相对路径，不含绝对 OS 路径、用户名、堆栈或原始请求体。
- 错误响应统一 `{ ok:false, code, message, details?, suggestions? }`，使用 400/403/404/409/413/422/500；服务端日志保留堆栈与绝对路径，响应不返回它们。`details` 只含契约定义的 JSON 数据。
- 进程内只保存短期预览快照（10 分钟过期，clock 可注入），不保存跨请求可变的模组工作区缓存；磁盘始终是事实来源（见 §3）。

## 3. 模组加载、文件模型与事实来源

打开/读取模组时：

1. 每次 `GET /mods/:mod` 都从磁盘重新读取并解析当前模组（可选内容哈希键控解析缓存，但必须每次校验全部输入哈希后才可复用）。没有 `POST /reload`；客户端“重新加载”= `GET /mods/:mod`，并保留本地操作栈，供 409 后重新应用。
2. 收集 `mods/<mod>/maps/{places,regions,edges,layout}/**/*.toml`（以及旧 `maps/layout/*.json` 键用于诊断与哈希），另读取 `meta.toml`、`definitions/move.toml`、`characters/**/*.toml`、`definitions/ai-work.toml`、`definitions/ai-entertainment.toml`、引擎默认 `src/plugins/map-system/data/default/move.toml`。文件缺失作为“预期不存在”输入进入 manifest。
3. 为每个 TOML 文件建立独立 `FileRecord`（**禁止把条目拍平成失去文件归属的单一树**）：

```ts
type MapFileKind = 'places' | 'regions' | 'edges' | 'layout'

interface FileRecord {
  path: string                 // 模组相对逻辑路径，如 maps/places/luoyang.toml
  kind: MapFileKind
  originalText: string         // 原字节解码前的原文（UTF-8 文本）
  originalHash: string         // SHA-256 of original bytes
  originalExists: boolean
  doc: MapFileDoc | null       // 锁定或删除时为 null
  lockedReason: string | null  // 解析/未知字段/结构错误时禁止改写
  status: 'clean' | 'modified' | 'added' | 'deleted' | 'locked'
}

interface PlacesDoc { kind: 'places'; entries: PlaceEntryDoc[] }
interface RegionsDoc { kind: 'regions'; entries: RegionEntryDoc[] }
interface EdgesDoc { kind: 'edges'; entries: EdgeEntryDoc[] }
interface LayoutDoc { kind: 'layout'; layout: LayoutEntryDoc } // 一个文件一个 layout，id = 文件名 stem
type MapFileDoc = PlacesDoc | RegionsDoc | EdgesDoc | LayoutDoc
```

4. 条目顺序必须保持原始文件顺序；新条目只追加到目标数组末尾。`tags` 顺序保留。每个条目记录 `sourceFile`、`sourceIndex`，供 UI 定位与影响计算。
5. **锁定规则**：TOML 解析失败、根结构/数组结构错误、顶层未知键、条目未知字段、字段类型/形状错误、混合类型数组、不支持的 TOML 值类型（如日期时间出现在本 schema 中）一律锁定该文件（`lockedReason` 非空），绝不改写、绝不丢弃未知数据；操作目标指向锁定文件时在操作校验阶段拒绝（422）。编辑器只展示锁定文件为只读并显示原因与编译诊断。`compileMap` 仍可对锁定文件产生正式诊断；锁定文件原字节始终保留。
6. 使用**根依赖** `@iarna/toml` v2.2.5（与引擎一致，TOML 0.5），从根包 named import `parse`、`stringify`（及其类型声明）；不引入/不依赖旧 editor 的 v3，不接受 v3 才支持的混合数组/TOML 1.0 特性。
7. 路线/邻接/世界视图由正式 `compileMap` 的 `CompiledMap` 派生，不根据文档树自行推断拓扑。

### 3.1 无头校验（Studio 预览与加载共用）

Studio 不启动完整插件运行时，但必须执行正式校验链，并明确其边界：

1. 用正式 `compileMap(rawTomlMap, modName, { defaultEdgeTimeCost, validateCondition })` 编译候选；`validateCondition` 只做 `validateNavigationConditionSyntax`（语法/根域/形状），字段与前提留到下一步统一检查。
2. 运行正式 `validateMapConditions(candidateMap, registeredPremiseIds)`，并先以**确定性无头种子**构建条件注册表：
   - `conditionRegistry` 内置字段 + 结构字段（始终存在）；
   - 目标模组声明的 `attributes`（调用现有 `registerFromAttributes`）以及模组/插件清单中声明的条件字段；
   - 测试/调用方可注入的额外字段与 premise IDs（`extraConditionFields`、`extraPremiseIds`）。
   - 每次校验前后清理/重建注入项，避免跨模组/跨测试污染。
   - 未出现在种子中的字段/前提作为 error 报告，并在诊断中明确注明“可能由运行时 JS 插件注册，无头环境未启动完整插件系统；请注入声明或使用完整引擎校验”，不得声称已完整启动插件。
3. 运行正式**地点引用校验**（从 `validateMapPlaceReferences` 抽出可复用的纯函数，运行时包装器与 Studio 共用，避免第二套规则）：检查 `meta.starting_location`（若存在）、角色 `behavior.home_locations`、当前 `ai_work_type.place`、`ai_entertainment_type.place` 是否均指向有效 place；空目录/缺失文件按现有规则处理。
4. 布局引用校验由 `compileMap` 完成（删除/改边/移动后必须保持所有 layout 引用有效，或由同一批操作显式清理）。
5. 孤立地点仍为 warning，不阻止 apply；所有 error 都可能被 apply 拒绝（见 §5）。
6. 预览和保存必须使用**候选序列化文本**重新构建 `RawTomlMap` 并用根 v2 `parse` 解析验证后再编译/校验，不能只校验内存对象（见 §5.2）。

## 4. 统一操作模型与共享契约

所有人类表单和 AI 修改都转换为 `tools/map-studio/shared/contracts.ts` 中定义的严格契约。该文件必须**平台无关、零运行时 Node/DOM 导入**，客户端与服务端都从它 import 类型/纯函数；服务端类型不得反向被客户端运行时导入。客户端、服务端、AI parser 使用同一个 `Operation` 校验器（`operations.ts` 调用 shared 中的纯校验函数）。

### 4.1 操作语义（精确）

- 判别字段固定为 `op`。未知字段、缺失必填字段、错误类型、空 ID/空字符串、负数/小数耗时、非整数/越界 zoom、区域作边端点、`default_entry` 不属于区域、非有限坐标、空 `points` 等一律拒绝。
- **upsert 是完全替换（complete replacement）**：`place` / `region` / `edge` 对象包含全部必填核心字段；可选字段“省略”与显式 `null` 等价，表示 TOML 中省略该键并清除旧值，绝不做 patch/保留旧可选值。`tags` 省略等价 `[]`，序列化时省略空 `tags`；`tags` 顺序保留。`edge.time_cost` 省略或 `null` 表示 TOML 省略该键（使用引擎 `move.edge_time_cost` 默认值，**不物化默认值**）；显式 `0` 必须保留。`bidirectional` 省略/`null`/`false` 表示省略该键（按单向处理）；只有 `true` 才写出。`condition`/`blocked_message` 省略或 `null` 表示省略。
- **ID 不可变**：upsert 的 `id` 只匹配已有条目或创建新条目，不支持“改 ID”；改 ID 必须显式 `delete_*` + 新建（两个操作可在同批），走完整影响预览。
- `targetFile` 只决定**新条目**的初始文件；upsert 已存在条目时 `targetFile` 必须等于其当前来源文件（否则 422，要求使用 `move_item`）。upsert 新条目写入其 `targetFile`。
- `move_item` 只用于 place / region / edge 声明的同类别移动（`place→place`、`region→region`、`edge→edge`），`sourceFile` 必须与当前来源一致，`targetFile` 同类别且非锁定；目标文件已有重复声明 ID 时拒绝；布局不参与 `move_item`。移动后源文件没有剩余条目时，**删除源文件**并在预览中显示为 deleted，绝不能写空数组文件；该移动的 impact `requiresConfirmation` 为 true。
- `delete_node`：`nodeId` 是 place/region 全局 ID；`childDisposition` 必须显式二选一：`{ kind:'reparent', parentId: string|null }`（`null` 表示提升为顶层；不得形成环）或 `{ kind:'cascade' }`（递归删除整个子树）。`allowEdgeCascade` 显式决定受影响边声明是否随之删除；false 时若仍有引用该节点的边存在，最终候选校验将报错（可在同批用 `delete_edge_declaration` 清除）。
- `delete_edge_declaration` 按 `sourceFile` + `baseId` 删除；`baseId` 对 `bidirectional=true` 是原始 base ID，对单向边是自身 ID。布局连线对该边的引用不静默清理（见 impact/更新布局）。
- `update_layout`：`targetFile` 指向布局文件，布局 scope ID = 文件名去掉 `.toml` 的 stem（不允许通过 `move_item` 改布局 ID）。`layout` 是**部分合并 patch**：省略的 section 完全保留；`nodes` 按 `place` 合并（已有节点只改给出的字段，未给字段保留；新节点必须最终具备 x/y/w/h）；`links` 按 `edge`（展开后 ID）合并；`removeNodePlaces`/`removeLinkEdges` 显式删除条目；`zoom: null` 删除该条 zoom；`background: null` 删除背景，省略保留；`zoom_levels` 省略保留。新建布局文件必须给出 `zoom_levels`（以及可用的 nodes/links）。`zoom` 必须为整数数组 `[min,max]` 且 `1 <= min <= max <= zoom_levels`。
- 批处理**按给定顺序依次应用**；每个操作只校验自身目标存在性/类型/锁定；中间状态允许暂时悬空引用，**整批完成后再做完整候选校验**。因此删除/改父级/改默认入口/删边/清布局可以在同一批显式组合，只要最终候选无 error。
- 删除影响必须**明确列出**：直接/间接子节点、所有受影响边声明与展开边、引用被删 place 的 region `default_entry`、`meta.starting_location`、角色 `home_locations`、`ai_work_type`/`ai_entertainment_type` 的 place 引用、所有 `maps/layout` 节点/连线引用。影响报告可给出建议的显式清理操作（`suggestedCleanupOperations`，如 `update_layout` 删除引用、`upsert_region` 重指默认入口、`delete_edge_declaration`），但服务端**绝不静默注入/执行**；必须由请求方把这些显式操作加入批处理并经用户确认。非地图文件（meta/角色/AI 定义）在 Studio 只读，若删除导致这些引用失效，最终校验为 error，无法通过 apply 解决（除非用户先手工修改这些文件并重新加载）。
- **确认标记 `confirmImpact` 只属于 Preview 请求顶层**，不属于 `Operation`，AI 输入中禁止出现。`preview` 请求若包含任何 `requiresConfirmation` 影响（删除节点、级联、删边、删除源文件的移动等）且 `confirmImpact !== true`，必须返回 `{ ok:true, status:'impact_required', impact, previewId:null }`，没有可 apply 的 token；只有带 `confirmImpact: true` 的再次预览才可能返回 `ready` 和单次 `previewId`；若带 `confirmImpact:true` 但最终仍存在未以显式操作纳入批处理的破坏性/需清理影响（例如缺少 layout 清理或 default_entry 重指），仍返回 `impact_required`（`previewId:null` 并列出 `suggestedCleanupOperations`），绝不静默补操作。任何未带确认的再次预览都会再次返回 `impact_required`。
- **AI 操作限制**：AI parser 复用同一 `Operation` 结构校验，但额外拒绝任何 `confirmImpact`、`cascadeChildren`、`allowEdgeCascade`、未知字段以及 confirmation/permission 类布尔标记（合法的 `condition`/`access_condition` 条件表达式字符串仍允许）；并拒绝 `delete_node`（其级联/子节点处置需要人类显式编辑）。AI 可提出 upsert、`delete_edge_declaration`、`move_item`、`update_layout` 等非级联操作，随后仍须走普通 impact preview 与人工确认。

### 4.2 操作 DTO

```ts
// tools/map-studio/shared/contracts.ts（平台无关、无 Node/DOM 运行时导入）

export interface PlaceInput {
  id: string
  name: string
  type: string
  tags?: string[] | null          // 省略/null 等价 []，写 TOML 时空数组省略
  parent?: string | null           // 省略/null = TOML 省略
  access_condition?: string | null
}

export interface RegionInput {
  id: string
  name: string
  type?: string | null
  tags?: string[] | null
  parent?: string | null
  default_entry: string
}

export interface EdgeDeclarationInput {
  id: string
  from: string
  to: string
  time_cost?: number | null        // 省略/null = 不写 time_cost；0 保留
  bidirectional?: boolean | null   // 仅 true 写出
  condition?: string | null
  blocked_message?: string | null
}

export type ChildDisposition =
  | { kind: 'reparent'; parentId: string | null }
  | { kind: 'cascade' }

export interface LayoutNodePatch {
  place: string
  x?: number
  y?: number
  w?: number
  h?: number
  zoom?: [number, number] | null
}

export interface LayoutLinkPatch {
  edge: string                     // 已展开边 ID，如 foo:forward
  points?: { x: number; y: number }[]
  zoom?: [number, number] | null
}

export interface LayoutPatch {
  background?: string | null
  zoom_levels?: number
  nodes?: LayoutNodePatch[]
  links?: LayoutLinkPatch[]
  removeNodePlaces?: string[]
  removeLinkEdges?: string[]
}

export type Operation =
  | { op: 'upsert_place'; targetFile: string; place: PlaceInput }
  | { op: 'upsert_region'; targetFile: string; region: RegionInput }
  | { op: 'upsert_edge_declaration'; targetFile: string; edge: EdgeDeclarationInput }
  | { op: 'delete_node'; nodeId: string; childDisposition: ChildDisposition; allowEdgeCascade: boolean }
  | { op: 'delete_edge_declaration'; sourceFile: string; baseId: string }
  | { op: 'move_item'; kind: 'place' | 'region' | 'edge_declaration'; declarationId: string; sourceFile: string; targetFile: string }
  | { op: 'update_layout'; targetFile: string; layout: LayoutPatch }
```

`sourceFile`/`targetFile` 是模组相对逻辑路径（如 `maps/places/luoyang.toml`）；所有进入 API 响应的文件字段（`file`、`sourceFile`、`layoutFile` 等）统一为仓库相对逻辑路径（如 `mods/武侠/maps/places/luoyang.toml`），由 API 边界转换，绝不出现绝对 OS 路径。

## 5. 预览、影响确认、备份与原子写入

### 5.1 固定流程

```text
本地操作栈修改（可撤销/重做，最多 50 步）
→ POST /preview（传操作列表 + 可选 confirmImpact）
→ 服务端按顺序应用操作到候选 FileRecord 模型
→ 序列化被改/新增文件（canonical），锁定文件/干净文件保持原样
→ 用根 v2 parse 回读候选 RawTomlMap，再 compile + 条件/前提/地点引用/布局校验 + 路线/孤立分析
→ 生成逐文件 diff、诊断、影响报告、输入哈希 manifest
→ 返回 impact_required（无 previewId）或 ready + 单次 previewId
→ 用户显式确认后 POST /apply（只传 previewId）
```

- `/preview` 请求顶层 `{ operations, label?, confirmImpact? }`。严格操作 schema 错误返回 422，不生成预览；语义/编译诊断（如 final candidate 缺引用）可在 `ready` 预览中返回 error，UI 禁用写入。
- 有 error 的候选不能 apply（`/apply` 再次检查并返回 422 + diagnostics）。
- `previewId` 是服务端内存快照的随机不可猜 token，不可变，10 分钟过期（可注入 clock）。`previewId` **只可成功消费一次**：第一次 `/apply` 尝试开始即原子消费（成功、409、422、500 后再次使用均返回 409 `preview_unavailable`）；`impact_required` 永不返回 `previewId`。
- 所有输入（包含所有 map TOML、旧 layout JSON 键、`meta.toml`、`definitions/move.toml`、所有读取到的 character TOMLs、AI 定义 TOML、引擎默认 move.toml）在预览时生成 `InputManifest`（每个文件当前 SHA-256 或明确 `null` 表示预期不存在；另含扫描目录的文件名列表摘要以发现新增/删除输入；新目标文件必须有 absence 期望）。`/apply` 在**每模组异步互斥锁**内重新读取并逐项核对整个 manifest，任意不一致返回 409 `conflict` + `conflictFiles`，不写盘；外部修改不被覆盖。
- 409 后客户端重新 `GET /mods/:mod` 保留本地操作栈，用户可重新应用；服务端不保留/更新工作区缓存。
- 每次保存摘要与备份记录追加到服务端内存日志（最近 50 条），并返回 `logId`、`backupId` 供 UI 查看最近记录。

### 5.2 TOML 安全改写与序列化（精确策略）

- **未修改文件逐字节原样保留**（含注释、空行、CRLF/BOM）；只有被操作实际改变内容或被新建的文件才重写。无操作或序列化后语义/字节未变的 upsert **不得标脏文件**（状态保持 clean，不进入 diff）。
- 重写文件采用**规范全文件序列化**：保留当前条目顺序，新条目追加末尾；被重写文件中的注释、空行、自定义键顺序与格式会被规范化（UI 预览 banner 与文档明确提示）。字段规范顺序：place `id,name,type,tags,parent,access_condition`；region `id,name,type,tags,parent,default_entry`；edge `id,from,to,time_cost,bidirectional,condition,blocked_message`；layout 节点 `place,x,y,w,h,zoom?`；link `edge,points,zoom?`。
- 省略规则：`tags` 空数组省略；`bidirectional` 仅 `true` 写出；`time_cost` 仅在操作显式给出时写出（`0` 保留），不得物化默认值；`null`/省略的可选字段写文档时直接不创建键，不依赖 stringify 自动滤 null；`tags` 内顺序保持。
- places/regions/edges 可用根 v2 `stringify` 输出由上述规则构建的规范对象；**layout 必须使用专用 schema renderer**：
  - 绝不调用 `stringify({ layout })`（根 v2 会把 `points` 表数组输出为 `[[layout.links.points]]` 子表，违反内联要求并被根 v2 parse 拒绝）；
  - 绝不复制/复用旧 `tools/map-editor` 的 `layoutExport`；
  - `points` 必须单行内联：`points = [ { x = <num>, y = <num> }, ... ]`，使用 `stringify.value(points)` 的内联表数组格式；坐标先经 `safeNumber` 校验，普通安全数字可直接 `stringify.value(points)`，含 `1e-7` 等 v2 会输出非法指数的极端数字时使用专用 safe inline point emitter 输出同一语法（不得把未经过 safeNumber 的坐标直接交给 v2 `stringify.value`），并用根 v2 parse 回读验证；
  - `zoom` 数组按整数安全输出；`points` 至少 2 个 `{x,y}`；`nodes`/`links` 用 `[[layout.nodes]]` / `[[layout.links]]`，不得生成 `[[layout.links.points]]`。
- **安全数字**（layout 全部坐标/尺寸/zoom 及 points）：只允许有限数字；整数用 `String(n)`；非整数用 `toPrecision(12)` 去尾零；若出现指数格式或过小值（如 `1e-7`、`1.5e-7`）必须展开为十进制小数或校验根 v2 `parse` 回读与 JS number 相等后输出，禁止产生 `1e-7.0` 之类非法 TOML。
- 每次重写前必须从**候选序列化文本**（不是旧对象）构建 `RawTomlMap`，用根 v2 `parse` 逐文件回读；任何解析失败/类型形状不符都以 422 `validation_failed` 阻止预览（带具体逻辑文件与原因，不生成 previewId），绝不写入。删除最后条目/移动后源文件为空时删除该文件（预览显示 deleted），绝不写 `places = []` 之类空数组文件。
- 锁定文件不可重写、不可移动、不可删除；目标文件不存在时可创建（ASCII 安全名称），父目录不存在时创建并在回滚时清理空目录。

### 5.3 备份、写入与回滚

- `/apply` 先验证 previewId、manifest（整个输入集）、候选仍无 error，再在互斥锁内执行；第一步即消费 previewId。
- 在系统临时目录创建本次备份目录 `map-studio/<backupId>`，保存所有将被修改/删除原文件的原字节，并记录新增文件“原先不存在”；返回给 UI 的是 `backupId`（不返回绝对 OS 路径）。临时文件必须与目标同目录且文件名以 `.map-studio-<id>.tmp` 结尾（**不得以 `.toml` 结尾**，避免被编译器/扫描读取），写入后 fsync 文件（父目录 fsync 尽力），再按清单逐一 rename 替换/新增；删除按清单执行。Windows rename 覆盖采用 Node/uv 的替换语义并在失败时明确报错，不静默改为先删后写。
- 任一 rename/写入/删除失败：按**逆序**回滚——删除本次已新增文件、用备份原字节恢复已修改/删除文件、删除本次新建且已空的目录。若回滚自身任一步失败，响应同时报告 `originalError` 与 `rollbackErrors`（含逻辑路径与原因），并保留备份；绝不掩盖原错误。
- 多文件替换不是单个 OS 事务；在 manifest 锁与每模组互斥锁下保证进程内一致，外部进程在 rename 窗口的并发修改属于已知限制并在文档声明。
- 输出清晰报告成功新增/修改/删除文件、`backupId`、`logId`，并返回重读磁盘得到的 `workspace`；不修改未涉及文件字节。
- `fs`（读写/rename/备份）与 `clock`（过期/时间戳）可注入，供集成测试模拟每一步失败与超时。

## 6. 路线试算

接口接收：

```ts
{ modName, from, target, atMinutes, actorId?, traveler?, player? }
```

- 服务端复用 `scripts/map-docs/route-diagnostic.ts` 的 `diagnoseRoute` / `createStaticNavigationRuntime`（或从中抽出的同一 runtime helper），不复制第二套寻路/条件求值逻辑；使用正式 `planRoute` 与 `NavigationRuntime` 快照。
- `actorId` 仅用于构造静态旅行者的 `id`（默认 `player`），**不查询模组角色卡**；`traveler` 为自定义 JSON 对象，覆盖静态默认 `{ id: actorId, base:{}, talents:{}, abilities:{}, current_location:null }` 中的字段；`player` 为自定义 JSON 对象或 `null`（默认 null）。三者均做严格 JSON 对象/标量校验。
- 势力 rank 必须是非空字符串（例如 `traveler.factions.gumu == "弟子"` 或 `!= false`）；数字/空串/对象不满足势力路径语义，需在 UI 与校验提示中说明。
- `atMinutes` 必须是非负整数。`from` 为有效 place；`target` 为 place 或 region（解析 default_entry）。
- 返回完整 `RouteDiagnosticResultDto`：成功含 destination 名称、totalMinutes、legs（edgeId、起终点名、timeCost、条件、blocked_message）；失败含 reason（`invalid_origin`/`invalid_target`/`no_route`）与去重排序后的 obstacles（edgeId、destination 名称、完整 condition、message）。开发者视图允许显示条件文本，玩家 UI 不显示。
- UI 表单：起点/目标搜索、时间预设或总分钟、旅行者模板（普通人、势力成员[势力 slug + 非空字符串 rank]、自定义 JSON、指定 ID=仅设置 traveler.id）；成功高亮路径节点/边并列出可点击段，失败显示障碍列表；跨作用域提供逐段定位。

## 7. AI 协作闭环

全部无需 API Key。

### 7.1 生成 AI 任务包

- 界面输入自然语言需求，勾选上下文：当前选中节点/边、当前作用域（区域或地点及其后代）、相关通道、当前校验错误、自定义节点。
- 服务端生成 Markdown，包含：用户原话与目标模组信息；相关 place/region/edge 的**原始文件文本（明确标注“原始文件原文，可能含注释/旧格式”）**，以及规范结构化摘要（当前顺序、ID、来源文件、有效默认耗时与显式字段）；邻接摘要（父级、默认入口、出入边及耗时）；准确规则：place/region 区别、parent 不通路、region 默认入口必须归属、双向简写与展开 ID、稳定英文/拼音 ID、时间成本非负整数或省略、权限条件域（`traveler.id`、`traveler.factions.<slug>` 非空字符串/`!= false`、`player.*`、`origin/destination.*`、`game.time.*`）、锁定文件不可改、注释/格式规范化提示、操作 DTO 完整 JSON Schema/示例；禁止事项（不直接写文件、不改非地图数据、不发明字段/权限、不得输出 `confirmImpact`/级联/确认字段、不得输出 `delete_node`）；要求返回 `{ summary?: string, operations: Operation[] }`。
- 界面提供“复制任务包”“下载 .md”。

### 7.2 导入 AI 返回结果（精确语法）

- 解析器先去除 BOM 并 `trim`；**要么整个去 BOM/trim 后的输入本身就是一个 JSON 对象，要么整个 trim 输入恰好是一个 ```json 代码块**（代码块前后不能有任何文字/空白以外内容；多个代码块、非 json 标签、前后说明文字均报格式错误）。错误带相对原始粘贴文本的 `{ line, column, offset }` 与修复提示。
- 解析后严格校验为 `{ summary?: string, operations: Operation[] }`，复用共享 `Operation` 校验器；拒绝未知字段、`confirmImpact`、任何级联/确认/permission 类布尔标记以及 `delete_node`（见 §4.1；合法的 `condition`/`access_condition` 字符串不是标记），给出具体操作索引、字段路径和位置。非 JSON/格式不符不进入预览。
- 成功结果直接转换为普通 `/preview` 请求（**永不带 `confirmImpact`**），进入与手动编辑完全相同的差异、影响、校验、冲突和人工确认流程；UI 必须展示 impact 并由人类显式确认后重新预览/apply。预览只接受 operations 数据，绝不执行 AI 文本/代码。

## 8. UI/UX 设计

### 视觉风格

现代工具型浅色界面：中性灰白背景、深灰正文、单一蓝色主色；绿/橙/红只用于明确语义（正常/警告/错误）。字号与间距统一，圆角适度，少阴影，所有关键按钮有清晰文案和快捷键提示。不使用 `window.alert`，错误内联显示或 toast 提示。支持键盘焦点与基本无障碍属性。

### 页面骨架

```text
顶部栏：Map Studio | 模组下拉 | 状态徽标 | 全局搜索 | 撤销/重做 | 校验 | AI 助手 | 预览并保存 (N)
左侧栏：地图树 / 筛选（区域分组、搜索、类型/受限/锁定过滤、数量）
中间区：面包屑 + 作用域标签 + 画布工具条 + 可平移缩放 SVG 地图
右侧栏：检查器（空态指南或选中 place/region/edge 详情与快捷编辑）
底部状态栏：当前作用域 | 选中数量 | 未保存操作数 | 当前文件版本/最近保存时间
```

### 地图浏览与编辑模型

- **作用域泛化到任意 place 或 region**：作用域显示该节点的直接/嵌套子节点（沿 `parent` 链归属）+ 与子树相邻的范围外“外部”小节点（可通过边往返/跳转）。面包屑可逐级进入/返回；世界总览额外显示顶层节点与 region 聚合卡。无子节点的 place 也可作为作用域。
- **世界总览**：顶层 place 节点 + region 聚合卡（区域名、默认入口名、递归内部地点数）。跨区域聚合连接只作导航展示，标注“聚合视图，非可直接编辑的边”；按区域对去重并显示计数，不创造真实边。
- **区域内部视图**：作用域内具体 place 与真实边；`default_entry` 显示“入口”徽标；范围外相邻地点显示“外部”节点。
- **布局算法**：自绘确定性力导向/分层混合布局（固定种子、有限迭代、稳定排序 tie-break，可重复）；读取 `maps/layout` 已有坐标优先。拖动节点临时调整位置，支持缩放、平移、适应视图；未保存的视觉位置与地图拓扑修改在 UI 中明确区分状态。
- **视觉语义**：place 实线卡片、region 聚合虚线卡片、道路斜纹标签、受限地点锁形徽标、默认入口绿色徽标；选中/路线高亮独立于类型颜色。边的 `curated_` 前缀仅作为**视图标签**（表示 `curated_` 明确人工审阅组，区分 `edge_` 原始组），不是 schema 字段；图例可区分分组，但不得声称所有 `edge_` 都经过 Mermaid/人工审计，除非审计标签明确存在。
- **编辑体验**：空白态检查器四张快捷卡（添加地点/区域、通道、路线试算）附结构提示；节点表单分组基本信息、空间关系（parent 中文路径）、通行权限（下拉模板+条件预览）、来源文件（显示将写回文件，可改目标文件仅用于新节点/移动操作）；边表单显示起终点、稳定 base ID、耗时预设（使用默认/5/15/30/120/自定义）、双向开关、条件模板、受阻文案、所在文件。新建节点建议放入父级所在 place 文件；新路径受 ASCII 安全规则约束并自动补 `.toml`。ID 字段创建后不可编辑（只读显示）。删除按钮先请求影响预览，弹窗列出所有级联/引用/建议清理操作，用户确认并把显式清理操作加入操作栈后再预览。
- 本地操作支持撤销/重做（Ctrl+Z/Ctrl+Shift+Z，50 步）；Ctrl+S 打开保存预览；锁定文件显示只读原因。
- 保存预览弹窗三栏：变更文件列表（新增/修改/删除/锁定提示）、带行号 diff（默认折叠未变化区块）、影响摘要与错误/警告；显示“重写文件注释/格式将被规范化”提示与备份 ID；错误未清零时禁用确认并定位第一项；未确认删除时展示 impact_required 面板与建议清理操作。状态栏显示当前文件版本/最近保存时间。

### 地图编辑与布局保存

`update_layout` 视觉坐标保存在 `maps/layout/<scope>.toml`，不参与拓扑但**参与编译校验**（节点必须引用有效 place，连线必须引用有效边，zoom 必须合法）。保存按钮区分“保存地图修改”和“保存视觉位置”（或统一预览但标清类型）；布局保存使用 §5.2 专用 layout renderer 与 safeNumber，不能破坏未指定的 nodes/links/background/zoom。

## 9. 模块结构、工具链与文档

### 9.1 文件布局

```text
scripts/
  map-studio.mjs                 # 薄入口、createStudioServer、端口与开浏览器
  map-studio/
    tsconfig.json                # server tsconfig（extends 根 node 配置，独立 include）
    types.ts                     # 仅服务端内部类型（不得被客户端运行时导入）
    workspace.ts                 # FileRecord 磁盘读取、v2 parse、锁定、哈希、manifest
    operations.ts               # 操作校验、顺序应用、影响计算（使用 shared 类型）
    toml-serialize.ts            # 规范序列化、layout 专用 renderer、safeNumber、回读验证
    validate.ts                  # 无头校验种子 + compile/conditions/place references 适配
    preview-store.ts             # 内存不可变快照、单次 token、过期（clock 注入）
    write-transaction.ts         # manifest 检查、备份、fsync/rename、回滚（fs 注入）
    route-service.ts             # 复用 scripts/map-docs/route-diagnostic.ts
    ai-pack.ts                   # 原始文件原文 + 规范摘要 + 规则
    ai-parse.ts                  # 精确 JSON/单 fence 语法 + AI 限制
    diff.ts                      # 稳定行级 diff
    http-api.ts                  # 路由、安全、错误信封、请求解析
tools/map-studio/
  index.html
  package.json                   # 无外部依赖，仅 scripts/元数据；依赖走根 node_modules
  tsconfig.json                  # client tsconfig（extends 根 app 配置，独立 include）
  vite.config.ts                 # Vue、appType/custom、root/fs.allow、构建
  vitest.config.ts               # happy-dom 默认、包含 Studio/服务端测试
  eslint.config 适配（通过根 lint 配置的 override/ignores）
  README.md
  shared/
    contracts.ts                 # 唯一平台无关 DTO/Operation/纯校验器（客户端+服务端）
  src/
    main.ts
    App.vue
    api.ts                       # 类型化 fetch 客户端、token 读取、超时/409 处理
    store.ts                     # Pinia 工作区、操作历史、选择、预览状态
    styles.css
    utils/
      graph-layout.ts            # 确定性布局与聚合视图转换
      graph-view.ts              # 作用域/世界/路径高亮视图模型
      format.ts                  # 中文标签、条件模板、耗时展示
    components/
      MapTree.vue
      MapCanvas.vue
      InspectorPanel.vue
      PlaceForm.vue
      RegionForm.vue
      EdgeForm.vue
      SavePreviewModal.vue
      RouteTesterPanel.vue
      AiAssistantModal.vue
```

- 客户端 `src/types.ts` 可从 shared `contracts.ts` 做 `export type *`（不引入服务端类型/Node 类型）。客户端与服务端统一使用**相对导入**，不依赖根 alias（`@/` 等）。
- 共享 `contracts.ts` 同时被客户端与服务端 tsconfig include；客户端 tsconfig 使用 DOM 库，服务端使用 Node 类型，二者都不把对方源码纳入类型环境。共享文件只含纯类型与纯函数（无 `node:*`、无 DOM、无 Vue/Pinia）。

### 9.2 根命令与工具链（精确）

根 `package.json` 增加/更新：

```json
{
  "scripts": {
    "map:studio": "node scripts/map-studio.mjs",
    "test:map-studio": "vitest run --config tools/map-studio/vitest.config.ts",
    "typecheck:map-studio": "npm run typecheck:map-studio:client && npm run typecheck:map-studio:server",
    "typecheck:map-studio:client": "vue-tsc -p tools/map-studio/tsconfig.json --noEmit",
    "typecheck:map-studio:server": "tsc -p scripts/map-studio/tsconfig.json --noEmit",
    "build:map-studio": "vite build --config tools/map-studio/vite.config.ts",
    "lint:map-studio": "eslint tools/map-studio scripts/map-studio"
  }
}
```

- `tools/map-studio/tsconfig.json` `extends: "../../tsconfig.app.json"` 并覆盖 include/compilerOptions（不修改根 tsconfig 的 references），include 自己的 `src/**/*.ts`、`src/**/*.vue`、`shared/**/*.ts` 与测试文件；`scripts/map-studio/tsconfig.json` `extends: "../../tsconfig.node.json"` 并覆盖为 ESM/bundler 解析（相对导入、允许 `.ts` 后缀、Node 类型），include `scripts/map-studio/**/*.ts` 与共享 `../tools/map-studio/shared/contracts.ts`（相对路径），不引入根 alias。
- `tools/map-studio/vitest.config.ts` 默认 `environment: 'happy-dom'`，挂 Vue 插件，include `tools/map-studio/**/*.test.ts` 与 `scripts/map-studio/**/*.test.ts`。所有组件测试文件顶部加 `// @vitest-environment happy-dom`；所有服务端 API/文件系统测试文件顶部加 `// @vitest-environment node`，确保根 `npm test`（默认 node 配置）也能直接运行全部 Studio 测试而不因环境错误失败。
- `lint:map-studio` 显式 lint 两个目录；根 eslint 配置增加对 `tools/map-studio/dist/**`、`.vite/**`、`node_modules/**` 的忽略，并允许 Vue/TS 文件；根 `lint` 仍只扫 `src`，不改其语义。
- 根 `typecheck`/`build` 不新增对 Studio 的引用；用 `typecheck:map-studio`/`build:map-studio` 独立检查。`test:map-studio` 独立运行；根 `npm test` 也会发现带环境头的测试。
- 依赖只使用根 `node_modules`（Vue 3、Pinia、TypeScript、Vite、Vitest、happy-dom、`@iarna/toml` v2.2.5）；`tools/map-studio/package.json` 不声明外部依赖、不提交独立 lockfile。

### 9.3 文档与旧工具退役

- Phase 5 验收后删除旧 `tools/map-editor`；Phase 1–5 期间旧工具保留但权威文档不再引导使用。
- 必须同步更新的权威文档（精确列表）：`docs/map-system.md`（§4 条件校验说明、§8.3 地图编辑器改为 Map Studio、工具命令）、`docs/developer-handbook.md`（地图工具命令段）、`docs/README.md`（索引；若新增 Studio 权威文档须加入索引）、根 `README.md`（若涉及工具/命令）、`package.json`（scripts）、`tools/map-studio/README.md`（使用/TOML 规范化/安全/已知限制）。历史 plan/spec 旧提及保留为历史记录，权威文档不得再出现旧 `tools/map-editor` 使用指引。

## 10. API 摘要与完整 DTO

所有成功响应包含 `ok: true`；错误响应为 `ApiErrorResponse`。API 路径中的 `:mod` 必须 `encodeURIComponent` 后使用，服务端解码一次并精确匹配已发现目录名。所有 POST 请求体必须是 JSON（含空对象 `{}` 的端点也显式发 JSON）；`X-Map-Studio-Token` 必需，Host/Origin 按 §2.1。

| 方法 | 路径 | 请求 DTO | 成功响应 DTO | 备注 |
|---|---|---|---|---|
| GET | `/api/studio/bootstrap` | — | `BootstrapResponse` | 激活模组、模组摘要、会话端口；不含 token |
| GET | `/api/studio/mods/:mod` | — | `ModWorkspaceResponse` | 每次从磁盘重读，返回文件模型/声明/编译数组/诊断/manifest |
| POST | `/api/studio/mods/:mod/preview` | `PreviewRequest` | `PreviewResponse` | 严格 schema 错 422；无确认的破坏性操作返回 `impact_required` |
| POST | `/api/studio/mods/:mod/apply` | `ApplyRequest` | `ApplyResponse` | 消费 previewId；409 冲突/预览不可用；422 诊断；500 写失败带回滚结果 |
| POST | `/api/studio/route` | `RouteRequestDto` | `RouteResponseDto` | 复用正式 route-diagnostic；不可达是 `ok:true` 内的 `result.ok:false` |
| POST | `/api/studio/ai/pack` | `AiPackRequest` | `AiPackResponse` | 原始文件原文 + 规范摘要 |
| POST | `/api/studio/ai/parse` | `AiParseRequest` | `AiParseResponse` | 严格格式/AI 限制；不产生 previewId |

**已删除的端点**：`/api/studio/mods/:mod/reload`（客户端用 GET 重新加载并保留操作栈）、`/api/studio/mods/:mod/generate-docs`（UI 只显示可复制命令 `npm run gen:map-docs`；不提供 HTTP 写文档端点）。

### 10.1 通用、操作结果与错误 DTO

```ts
export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }

export type ApiErrorCode =
  | 'bad_request' | 'forbidden' | 'not_found' | 'conflict' | 'payload_too_large'
  | 'invalid_operations' | 'invalid_ai_format' | 'validation_failed'
  | 'preview_unavailable' | 'internal_error'

export interface ApiErrorResponse {
  ok: false
  code: ApiErrorCode
  message: string
  details?: JsonValue
  suggestions?: string[]
}

export interface InputHashEntry {
  file: string                  // 仓库相对逻辑路径，如 mods/武侠/maps/places/luoyang.toml
  sha256: string | null         // null = 预览时明确预期不存在
}
export interface InputDirectoryEntry { dir: string; names: string[] } // 排序后的直接文件名，检测新增/删除输入
export interface InputManifest {
  files: InputHashEntry[]
  directories: InputDirectoryEntry[]
}

export type DiagnosticSeverity = 'error' | 'warning'
export type DiagnosticCategory =
  | 'compile' | 'condition_field' | 'condition_premise'
  | 'place_reference' | 'layout' | 'isolated' | 'meta'

export interface DiagnosticEntryRef {
  kind: 'place' | 'region' | 'edge_declaration' | 'layout' | 'layout_node' | 'layout_link' | 'file'
  id?: string
  index?: number
}

export interface DiagnosticDto {
  severity: DiagnosticSeverity
  category: DiagnosticCategory
  file: string                  // 仓库相对逻辑路径
  path: string                  // TOML 键路径或条目索引，如 places[0].parent
  entry?: DiagnosticEntryRef     // UI 跳转并高亮该文件+条目，不伪造 source line
  message: string
  suggestion: string
}

export interface ImpactNode {
  id: string
  kind: 'place' | 'region'
  action: 'update' | 'delete' | 'reparent' | 'cascade-delete'
}
export interface ImpactEdge {
  sourceFile: string
  baseId: string
  expandedEdgeIds: string[]
  action: 'update' | 'delete' | 'cascade-delete'
}
export interface ImpactDefaultEntry {
  regionId: string
  placeId: string
  resolution: 'repoint-in-batch' | 'blocking'
}
export interface ImpactPlaceReference {
  source: 'meta.starting_location' | 'character.home_locations' | 'ai_work_type.place' | 'ai_entertainment_type.place'
  ownerId: string | null
  file: string
  path: string
  placeId: string
  resolution: 'blocking'       // 非地图文件在 Studio 只读；删除引用它的地点必然阻断
}
export interface ImpactLayoutReference {
  layoutFile: string
  kind: 'node' | 'link'
  targetId: string
  resolution: 'cleanup-in-batch' | 'blocking'
}
export interface ImpactReport {
  nodes: ImpactNode[]
  edges: ImpactEdge[]
  defaultEntries: ImpactDefaultEntry[]
  placeReferences: ImpactPlaceReference[]
  layoutReferences: ImpactLayoutReference[]
  requiresConfirmation: boolean
  suggestedCleanupOperations: Operation[] // 仅建议，服务端永不自动注入
}

export interface FileChangeDto {
  file: string                  // 仓库相对逻辑路径
  status: 'added' | 'modified' | 'deleted'
  oldSha256: string | null
  newSha256: string | null
  oldText: string | null
  newText: string | null
  unifiedDiff: string
  canonicalized: boolean         // true = 该文件按规范重写，注释/格式被规范化
}

export interface PreviewRequest {
  operations: Operation[]
  label?: string
  confirmImpact?: boolean        // 仅预览请求确认标记；绝不进入 Operation/AI 输入
}

export interface PreviewSummary {
  operationCount: number
  addedFiles: number
  modifiedFiles: number
  deletedFiles: number
  errorCount: number
  warningCount: number
}

export interface ImpactRequiredResponse {
  ok: true
  status: 'impact_required'
  impact: ImpactReport
  diagnostics: DiagnosticDto[]
  previewId: null
}
export interface PreviewReadyResponse {
  ok: true
  status: 'ready'
  previewId: string
  expiresAt: number              // epoch ms（服务端 clock）
  label: string | null
  operations: Operation[]
  summary: PreviewSummary
  impact: ImpactReport
  files: FileChangeDto[]
  diagnostics: DiagnosticDto[]
  manifest: InputManifest
}
export type PreviewResponse = ImpactRequiredResponse | PreviewReadyResponse

export interface ApplyRequest { previewId: string }
export interface AppliedFileDto {
  file: string
  status: 'added' | 'modified' | 'deleted'
  sha256: string | null
}
export interface ApplyResponse {
  ok: true
  modName: string
  appliedAt: number
  files: AppliedFileDto[]
  backupId: string
  logId: string
  manifest: InputManifest
  workspace: ModWorkspaceDto   // 写后重新读取磁盘得到
}
```

错误 `details` 约定：JSON 解析/格式错误 `{ line, column, offset }`；字段校验错误 `{ operationIndex?, path, reason }`（AI 含输入位置）；冲突 `{ conflictFiles: string[] }`；apply 诊断拒绝 `{ diagnostics: DiagnosticDto[] }`；apply 回滚失败 `{ originalError, rollbackErrors: { file, reason }[] }`。均不含绝对 OS 路径/堆栈。

### 10.2 工作区 DTO（JSON 安全数组，绝无 Map/class 实例）

```ts
export interface ModSummaryDto {
  modName: string
  displayLabel: string           // title ?? name ?? id ?? modName
  metaId: string | null
  metaIdValid: boolean
  startingLocation: string | null
  hasMaps: boolean
}

export interface SessionInfoDto {
  apiVersion: 1
  port: number
  boundHost: '127.0.0.1'
}
export interface BootstrapResponse {
  ok: true
  activeMod: string | null
  mods: ModSummaryDto[]
  session: SessionInfoDto
}

export interface MapFileDto {
  file: string                   // 仓库相对逻辑路径
  logicalPath: string            // 模组相对逻辑路径 maps/...
  category: 'places' | 'regions' | 'edges' | 'layout' | 'legacy-layout-json'
  sha256: string
  originalText: string           // AI pack/预览原文来源
  locked: boolean
  lockedReason: string | null
}

export interface PlaceRecordDto {
  id: string; name: string; type: string; tags: string[]
  parent: string | null; access_condition: string | null
  sourceFile: string; sourceIndex: number
}
export interface RegionRecordDto {
  id: string; name: string; type: string | null; tags: string[]
  parent: string | null; default_entry: string
  sourceFile: string; sourceIndex: number
}
export interface EdgeDeclarationRecordDto {
  sourceFile: string; sourceIndex: number
  id: string; from: string; to: string
  time_cost: number | null       // null = TOML 省略（使用默认），不物化默认值
  bidirectional: boolean
  condition: string | null; blocked_message: string | null
  expandedEdgeIds: string[]
}

export interface LayoutNodeDto {
  place: string; x: number; y: number; w: number; h: number
  zoom?: [number, number]
}
export interface LayoutLinkDto {
  edge: string; points: { x: number; y: number }[]; zoom?: [number, number]
}
export interface LayoutDto {
  id: string; file: string
  background?: string; zoomLevels: number
  nodes: LayoutNodeDto[]; links: LayoutLinkDto[]
}

export interface CompiledNodeDto {
  kind: 'place' | 'region'
  id: string; name: string
  type?: string | null; tags: string[]; parent: string | null
  accessCondition?: string       // place
  defaultEntry?: string          // region
}
export interface CompiledEdgeDto {
  id: string; from: string; to: string; timeCost: number
  condition?: string; blockedMessage?: string
  sourceFile: string; declarationId: string; direction: 'single' | 'forward' | 'reverse'
}
export interface CompiledMapDto {
  nodes: CompiledNodeDto[]
  edges: CompiledEdgeDto[]
  layouts: LayoutDto[]
}

export interface ModWorkspaceDto {
  modName: string
  displayLabel: string
  metaId: string | null
  metaIdValid: boolean
  startingLocation: string | null
  version: string                 // 磁盘输入 manifest 摘要/加载时间生成的版本标识
  loadedAt: number
  mapFiles: MapFileDto[]
  places: PlaceRecordDto[]
  regions: RegionRecordDto[]
  edgeDeclarations: EdgeDeclarationRecordDto[]
  layouts: LayoutDto[]
  compiled: CompiledMapDto
  diagnostics: DiagnosticDto[]
  manifest: InputManifest
}
export interface ModWorkspaceResponse { ok: true; workspace: ModWorkspaceDto }
```

`GET /mods/:mod` 返回的 DOM 模型是 UI 视图；每个条目保留 `sourceFile`/`sourceIndex`，UI 不重建扁平拓扑树；编译视图 `compiled` 来自正式 `compileMap` 并转为上述 JSON 数组。

### 10.3 路线、AI 请求/响应 DTO

```ts
export interface RouteRequestDto {
  modName: string
  from: string
  target: string
  atMinutes: number
  actorId?: string               // 仅设置 traveler.id；默认 'player'
  traveler?: Record<string, JsonValue> | null
  player?: Record<string, JsonValue> | null
}
export interface RouteLegDto {
  edgeId: string; from: string; fromName: string; to: string; toName: string
  timeCost: number; condition?: string; blockedMessage?: string
}
export interface RouteObstacleDto {
  edgeId: string; destination: string; destinationName: string
  condition: string; message?: string
}
export interface RouteResultDto {
  ok: boolean
  actorId: string; atMinutes: number
  from: string; fromName: string | null
  target: string; targetName: string | null
  destination?: string; destinationName?: string
  totalMinutes?: number
  reason?: 'invalid_origin' | 'invalid_target' | 'no_route'
  legs?: RouteLegDto[]
  obstacles?: RouteObstacleDto[]
}
export interface RouteResponseDto { ok: true; result: RouteResultDto }

export interface AiContextSelection {
  selectedNodeIds?: string[]
  selectedEdgeIds?: string[]
  scopeId?: string | null        // place/region 作用域及其后代
  includeRelatedEdges: boolean
  includeDiagnostics: boolean
}
export interface AiPackRequest {
  modName: string
  userText: string
  selection: AiContextSelection
}
export interface AiPackResponse {
  ok: true
  markdown: string
  suggestedFilename: string      // 如 map-studio-task.md
  includedNodeIds: string[]
  includedEdgeIds: string[]
}

export interface AiParseRequest { text: string }
export interface AiParseResponse {
  ok: true
  summary: string | null
  operations: Operation[]        // 已通过共享校验与 AI 限制
  warnings: string[]
}
```

## 11. 测试、验收与分阶段实施

### 11.1 通用测试矩阵

**纯函数与安全**：
- 操作严格校验、完整替换/null 语义、ID 不可变、targetFile 不移动、顺序批处理（删除+替换默认入口/删边/更新布局同批通过）、禁止 silent cascade、AI 禁止项、所有 impact/confirm 状态机。
- 删除影响完整列出子节点/边/默认入口/starting/home/work/娱乐/layout 引用；未确认返回 `impact_required` 且无 previewId；确认后单次 token。
- TOML 策略：未触碰文件（含注释/CRLF）逐字节不变；规范字段顺序；保留条目顺序、新条目追加；空 `tags` 省略；`time_cost` 不物化默认值且 `0` 保留；tags 顺序保留；无操作 upsert 不标脏；空源文件移动/删除最后条目 -> 文件删除 diff，绝不写空数组。
- 根 v2 回读金测：真实武侠全部 map TOML `parse → canonical serialize → 根 v2 parse` 语义相等且幂等；quote/backslash/Unicode/多行条件字符串；tags 数组；注释规范化策略；混合类型数组被 v2 拒绝并锁定（v3 可过但引擎拒绝的案例）。
- layout：inline points 回归（绝不生成 `[[layout.links.points]]`）；`1e-7`、`1.5e-7`、`0.000001`、大数 safeNumber 回读相等；zoom 非法/非整数拒绝；points≥2；未知 layout 字段锁定不可改；旧 `layoutExport` 不被引用。
- 锁定文件（parse/未知字段/未知 schema/混合数组/错误结构）原字节保留，操作目标拒绝。
- 确定性布局可重复、聚合视图边仅展示且按区域对去重计数、`curated_` 仅视图标签。
- 行级 diff 稳定；AI 包含原始文件原文与规范摘要/准确规则；AI 解析覆盖 BOM、整段 JSON、唯一 ```json fence、前后文字/多 fence/未知字段/禁字段/畸形 JSON 的位置报告；根 v2 校验。
- 无头校验种子：内置+结构字段、模组 attributes、测试注入字段/premise；未注入外部 JS 字段明确报“需注入/完整引擎”，不静默放行也不冒充完整插件运行。

**API/文件安全集成（全部在系统临时目录副本，不改真实 mod；node 环境测试文件头）**：
- 模组发现、显示名优先级、`meta_id_mismatch`、真实 test-mod/武侠加载；武侠只读加载 0 error/0 warning。
- 预览→确认→apply 闭环；未改文件字节不变；新文件落指定 maps 子目录；empty source 删除；锁定文件不可改；写后 GET 重读一致。
- 预览后外部修改任意 manifest 输入（map/meta/move/character/AI 定义）触发 409，外部修改不被覆盖；新增文件/消失输入触发冲突；第二次 apply 409；过期/时钟注入 409；apply 在互斥锁下串行。
- 含 error 候选 422 不写盘；逐文件模拟写/rename/delete 失败按逆序回滚；回滚失败同时报告 originalError/rollbackErrors；temp 名不以 `.toml` 结尾且清理。
- 删除影响未确认拒绝/无 token；确认后显式清理操作使最终候选 0 error；layout 引用不静默清理。
- AI 文本→操作→普通预览（不带确认）→人工确认→apply 端到端。
- 路径穿越/绝对路径/反斜杠/ADS/Windows 保留名/尾部点空格/大小写碰撞/符号链接/junction、非 JSON、错误 Content-Type、缺 token、错误 Host/Origin、超大流式请求全部拒绝；错误响应无绝对 OS 路径/堆栈。
- 路线成功/失败/障碍/非法输入；actorId 不查角色卡；faction 非空字符串校验；复用 route-diagnostic 行为一致。

**前端组件（happy-dom，文件头标注）**：
- 默认激活模组、树/画布/检查器同步、作用域任意节点 nesting、世界/区域聚合、锁定只读展示。
- 添加/编辑地点和边进入操作栈、撤销/重做 50 步、ID 创建后只读、targetFile 不移动。
- 保存预览：diff、canonical 规范化 banner、impact_required 面板与建议清理操作、错误禁用确认、确认后 apply 清空未保存并刷新；409 保留操作栈提示重载。
- 删除必须经过影响确认；路线成功高亮/失败阻碍；AI 复制、下载、粘贴导入、普通预览确认；布局拖动临时位置与保存视觉位置区分。

### 11.2 五阶段实施与任务验收门禁

每个阶段结束时必须自身可测试、可运行、可回退；旧 `tools/map-editor` 仅在 Phase 5 删除。

**Phase 1 — 共享契约、只读工作区与安全外壳**
- 任务：创建 `tools/map-studio/shared/contracts.ts`、双 tsconfig/vitest/eslint 配置与根 scripts；实现 Vite `appType:'custom'`/root/fs.allow 安全中间件、token/Host/Origin/body 限制；实现 `workspace.ts` FileRecord 加载/v2 parse/锁定/manifest、`validate.ts` 无头校验种子与正式 compile/conditions/place references 适配；实现 bootstrap/GET 与只读前端壳（模组选择、树、作用域画布、检查器空态/只读、诊断列表、锁定提示、基础确定性布局）。
- 门禁：`npm run typecheck:map-studio`、`npm run test:map-studio`（Phase 1 读/安全/路径/校验/锁定测试）、`npm run lint:map-studio` 全绿；临时副本加载真实 `武侠` 只读 0 error/0 warning；安全集成测试覆盖 token/Host/Origin/超限/路径/无绝对路径；手工 `npm run map:studio` 能打开并浏览。

**Phase 2 — 安全编辑、影响预览与原子写入**
- 任务：实现 `operations.ts`、`toml-serialize.ts`（规范对象 + layout 专用 renderer + safeNumber + 根 v2 回读）、`preview-store.ts`、`write-transaction.ts`、`diff.ts` 与 preview/apply API；实现影响计算/确认状态机、顺序批处理、显式清理建议、manifest 全量冲突检查、单次 preview、互斥锁、备份/回滚、fs/clock 注入；前端编辑表单、操作历史/撤销重做、删除影响确认、保存预览 modal、409 重载保留操作栈、布局 partial merge/清理。
- 门禁：除 Phase 1 命令外，全部操作/影响/TOML 金测/layout 回归/mixed-type/锁定/写失败回滚/409/单次 token/回滚失败报告测试通过；在临时副本完成“新增地点→编辑边→删除节点（含显式布局/默认入口清理）→预览→apply→GET 重读”端到端；未改文件逐字节不变验证；旧 editor 未改。

**Phase 3 — 路线试算**
- 任务：实现 `route-service.ts` 复用 `scripts/map-docs/route-diagnostic.ts`、route API 与 DTO；前端 RouteTesterPanel、起点/目标搜索、时间/旅行者模板、成功路径高亮/失败障碍、跨作用域逐段定位；背包/角色卡不加载。
- 门禁：路线成功/失败/不可达障碍/非法 atMinutes/非法 JSON/actorId 不查卡/faction 非空字符串测试通过；与现有 `map:route` 对同一输入结果一致；UI 组件测试通过；`typecheck:map-studio`、`test:map-studio`、`lint:map-studio` 绿。

**Phase 4 — AI 任务包与受控导入**
- 任务：实现 `ai-pack.ts`（原始文件原文标注 + 规范摘要 + 邻接/规则/DTO Schema）、`ai-parse.ts`（BOM/整段 JSON/唯一 ```json fence/位置报告/共享校验/AI 禁止项）；前端 AiAssistantModal 复制、下载 .md、粘贴解析、普通预览与人工确认；绝不出现确认/级联字段或执行 AI 文本。
- 门禁：AI 包上下文/原文/规则测试；解析语法/格式错误位置/未知字段/禁字段/delete_node/mixed 数组/多 fence 测试；AI→普通预览（status ready 或 impact_required）→人工确认→apply 端到端通过；安全测试确认 AI 输入不能创建 preview 或写盘。

**Phase 5 — 布局编辑、视图完善与旧工具退役**
- 任务：完成 `update_layout` 前端拖动/背景/缩放/尺寸编辑与视觉位置保存、确定性布局/聚合适配定稿、图例 provenance（`edge_` vs `curated_` 仅视图标签）、任意 place/region 作用域与外部节点、世界聚合边计数；更新 §9.3 全部权威文档与 `tools/map-studio/README.md`；运行生成文档/检查；在验收通过后删除旧 `tools/map-editor` 并清理权威文档引用。
- 门禁：全套 `typecheck:map-studio`、`test:map-studio`、`build:map-studio`、`lint:map-studio` 通过；根 `npm run typecheck`、`npm test`、`npm run lint -- --quiet`、`npm run build`、`npm run validate`、`npm run check:boundaries`、`npm run check:api`、`npm run check:map-docs`、`npm run check:narrative-catalog` 通过；`docs/map-system.md`/`docs/developer-handbook.md`/`docs/README.md`/根 README/`package.json`/`tools/map-studio/README.md` 已更新且权威文档无旧工具使用指引；真实 `武侠` 地图只读 0 error/0 warning，并在临时副本完成“新增地点→路线试算→保存→重新加载”端到端；旧 `tools/map-editor` 已删除。
