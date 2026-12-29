# Map Studio 地图工作台

Map Studio 是 era-engine 的本地地图工作台：浏览器端 Vue 3 + Pinia 界面（`tools/map-studio/`）配合 Node 服务（`scripts/map-studio/`），默认启动时用 Vite 程序化生产构建并静态托管 `tools/map-studio/dist`，另提供 `--dev` 可选的 Vite 中间件开发模式；直接读取当前激活模组的 TOML 地图与布局文件，提供拓扑编辑、视觉布局编辑、影响预览、原子写入、路线试算与 AI 操作 JSON 导入。

磁盘是唯一事实来源：每次预览都从重新读取的工作区计算，候选内容经根依赖 `@iarna/toml` v2 序列化、重新解析、走正式 `compileMap` 无头校验后，才生成一次性预览令牌。

## 使用命令

```bash
npm run map:studio                      # 默认生产静态构建 + 托管，自动打开浏览器
npm run map:studio -- --no-open         # 不自动打开浏览器
npm run map:studio -- --port 5180 --root <模组数据根目录>
npm run map:studio -- --dev             # 可选 Vite 开发模式（HMR 复用同一 HTTP 端口）
```

- 默认监听 `127.0.0.1:5180`（端口被占用时依次尝试后续端口）；终端只打印本地 URL，**不会把访问令牌打印到 URL 或终端**。
- 默认模式在启动时用 Vite 程序化 `build`（`configFile: tools/map-studio/vite.config.ts`，`outDir: tools/map-studio/dist`，`logLevel: 'silent'`，通常 <1s）生成生产包，再由 Node 服务托管 `dist/index.html` 与哈希资源；不创建 Vite dev server、不注入 `@vite/client`、不建立 WebSocket。`dist/index.html` 缺失时返回 500 并记录明确错误日志，不回退到源码模块。
- `--dev` 才启用 Vite middleware 开发模式：HMR/WebSocket 绑定到同一个 HTTP 服务与实际端口（不使用独立 24678 端口），继续保留 `/@id/`、`/@fs/` 与 `fs.allow: [tools/map-studio, viteClientDir]` 的严格校验。
- 前端代码目录 `studioRoot` 由服务模块位置解析为仓库 `tools/map-studio`（测试/嵌入可通过 `studioRoot` 选项覆盖）；`--root` / `rootDir` 只表示模组数据根（`mods/`、`era-engine.config.toml` 等），自定义模组根仍使用真实前端。
- 令牌由服务启动时随机生成：静态模式在响应 `dist/index.html` 时安全注入、开发模式经 Vite `transformIndexHtml` 注入页面 `<meta name="map-studio-token">`；客户端在每个 `/api/*` 请求携带 `X-Map-Studio-Token`。
- 服务仅接受 `Host` 为 `127.0.0.1:<port>` / `localhost:<port>` 且 `Origin`（若存在）匹配的请求；不发送 CORS 头；API 与 HTML 均带 `Cache-Control: no-store`，`dist/assets/` 下哈希资源带 `Cache-Control: public, max-age=31536000, immutable`；`/favicon.ico` 返回 204（`index.html` 内联 SVG data favicon）。
- 预览令牌 10 分钟内有效、**一次性使用**；`/apply` 前会校验输入清单（含目录项），发现外部修改返回 `409 conflict` 与冲突文件列表，不会静默覆盖。
- 写入前把待替换原文件字节备份到系统临时目录 `map-studio/<backupId>/`（含 `meta.json`），再以同目录 `.map-studio-*.tmp` 临时文件写入、fsync、rename；失败时回滚并保留备份/日志标识。
- 工作台只写入地图数据（`maps/places|regions|edges|layout/*.toml`），不会修改 `meta.toml`、角色或定义文件。

## 世界古风底图（原生 layout `background`）

- 底图文件放在 `mods/<模组>/assets/...` 下（仅 `.webp` / `.png` / `.jpg` / `.jpeg`），在地图布局 `maps/layout/<布局>.toml` 的 `[layout]` 写入 `background = "assets/..."`（也接受 `/mods/<模组>/assets/...` 或 `mods/<模组>/assets/...`，统一规范化为该模组 `assets/` 内的相对路径）。
- Map Studio 通过带 token 的只读接口 `GET /api/studio/mods/:mod/layout-background?layoutId=<id>` 读取工作区布局声明的底图；服务端校验路径位于该模组 `assets/` 真实目录内且为普通图片文件，避免穿越与符号链接逃逸。游戏端 `resolveAsset` 共用同一 `assets/...` 路径规则。
- 仅使用已有布局中 `background` 非空的条目；未配置底图时页面回退为无底图画布。

## TOML 规范与布局约束

- 序列化使用根 `@iarna/toml` v2 的 `parse` / `stringify`，但布局相关由 Studio 规范输出：`[layout]` 的 `points` 一律写成单行内联表数组（如 `points = [ { x = 0.1, y = 0.2 }, { x = 0.3, y = 0.4 } ]`），不允许 `[[layout.links.points]]` 子表。
- 数值通过 `safeNumber` 格式化，避免科学计数法与 `-0`，保证极端值经过 v2 解析再次序列化后保持一致；布局坐标为归一化视觉坐标，不参与拓扑与寻路。
- 写回的文件按规范字段顺序输出（可能发生 `canonicalized` 重写：注释、空行会被移除，保存预览会明确提示并展示差异）；未被操作触及的文件保持原字节不变。
- `layout` 只表达背景、缩放层级、节点（place / x / y / w / h / zoom）与连线（edge / points / zoom）；删除节点/边时布局引用会作为影响列出，清理以显式 `update_layout` 清理操作或在删除同批中处理，不静默移除。
- 游戏 `presentLayout` 只画 `layout.nodes` 里的节点与 `layout.links` 里的线（`edge` 需为真实编译边 ID：双向用展开后的 `:forward`，单向为声明 ID 本身），且 `getLayoutForPlace` 优先选包含当前地点且 `nodes` 数最少的局部 layout（无则回退文字地图）。为使 Studio 保存结果与游戏图形地图一致，点击「保存视觉位置」、「预览并保存」（含 `Ctrl+S`）前，Studio 会自动执行一次布局节点+连线快照同步（计入操作队列中尚未落盘的新增/删除地点与通道，新节点自动算避让位置、连线按边框交点更新并清理失效项），原地合并进同目标文件的 `update_layout`（没有则正式入队一条）：幂等、不打乱撤销顺序、apply 成功后未保存队列正常清零、可撤销；AI「加入操作栈并预览」和低层预览 API 保持纯净不改队列。子图 layout 文件不会误写进 `world.toml`。
- 旧版 `maps/layout/*.json`（legacy maps/layout JSON）只读加载并产生诊断，不写回、不迁移。

## 安全模型

- 仅本地回环绑定；严格的 `Host` / `Origin` 允许列表；无 CORS；非 `GET`/`HEAD` 静态请求拒绝。
- `/api/*` 必须携带正确令牌（常量时间比较）；POST 必须是 `application/json`，请求体流式读取并限制 5 MB。
- 错误响应统一为 `{ ok: false, code, message, details?, suggestions? }`，不返回绝对路径、用户名、堆栈或原始请求体。
- 默认静态模式只响应 `/`、`/index.html`（读取 `dist/index.html` 注入 token，`Cache-Control: no-store`）与 `/assets/<safe-file-name>`：资产名拒绝斜杠、反斜杠、`..`、控制字符、冒号与编码穿越（400/403/404），按扩展名设置 MIME（`.js/.mjs`、`.css`、`.svg`、`.png/.jpg/.webp`、`.woff2` 等），校验真实路径为 `dist/assets/` 内的常规文件；直接访问 `/mods/**`、`/scripts/**`、`/src/**`、`/@id/**`、`/@fs/**`、`/@vite/**`、`/.git`、`package.json`、dotfiles 一律 403/404。
- `--dev` 开发模式的静态文件请求按 Vite 白名单前缀（`/src/`、`/shared/`、`/@vite/`、`/@id/`、`/node_modules/.vite/`）与 `@fs` 根校验转发：`/@fs/` 只允许工作台根目录 `tools/map-studio` 和 Vite 内置客户端运行时目录（由 `createRequire(import.meta.url).resolve('vite/package.json')` 定位到 `dist/client`，Vite dev server 自身客户端环境模块必需；不开放整个 `node_modules` 或仓库根）；`/@id/` 虚拟模块 URL 在拒绝控制字符、反斜杠、`.`/`..` 段、双斜杠与超长 URL 后交给 Vite resolver（允许插件虚拟 ID 中的 `:`）。开发模式同样拒绝直接访问 `/mods/**`、`/scripts/**`、`.git` 等路径。
- 沙箱脚本与浏览器端不访问文件系统；所有写盘由 Node 服务在 `/apply` 中串行化执行（按模组互斥锁）。
- 不提供任意文件 API、不调用外部 LLM、不需要 API key。

## API 端点

| 方法与路径 | 说明 |
|---|---|
| `GET /api/studio/bootstrap` | 返回激活模组、可用模组摘要与会话信息（端口/主机） |
| `GET /api/studio/mods/:mod` | 读取模组工作区快照：文件记录、places/regions/edges/layouts、编译视图、诊断、输入清单 |
| `GET /api/studio/mods/:mod/layout-background?layoutId=<id>` | 只读返回当前工作区布局 `background` 指向的原始图片字节（需 token；未知布局、无 `background` 或文件不存在返回 404；非法路径、越界或不允许的扩展名返回 400/403；成功响应带 `Content-Type`、`Cache-Control: private, no-cache` 与 `X-Content-Type-Options: nosniff`） |
| `POST /api/studio/mods/:mod/preview` | 校验并预览操作列表；返回 `ready`（含 `previewId`、diff、影响、诊断）或 `impact_required`（无令牌，需确认影响/清理）或 4xx 错误 |
| `POST /api/studio/mods/:mod/apply` | 消费 `previewId`，复核清单并原子写入；成功返回 `workspace` 与新清单；过期/已用/不存在令牌返回 `409 preview_unavailable`；外部变更返回 `409 conflict` |
| `POST /api/studio/route` | 复用 `route-diagnostic` 服务计算路线（`modName` / `from` / `target` / `atMinutes` / 可选 `actorId` / `traveler` / `player`） |
| `POST /api/studio/ai/pack` | 生成包含原始文件原文、摘要、邻接关系、操作规则/schema 与禁止事项的 Markdown 任务包 |
| `POST /api/studio/ai/parse` | 解析整段 JSON 或唯一一个 ```` ```json ```` 代码块，按 AI 限制校验操作并返回 `summary` / `operations` / `warnings`；不生成预览令牌 |

## AI 工作流约束

- AI 任务包只包含当前上下文相关的原始文件、规范化摘要与邻接信息；浏览器端可复制或下载 `.md`，不直接调用模型。
- AI 解析只接受 `{ "summary"?: string, "operations": Operation[] }` 包装，支持 UTF-8 BOM 与唯一一个 ```json 代码块；位置错误带行列/偏移提示。
- AI 模式禁止 `delete_node` 与任何确认/权限/级联字段（`confirmImpact`、`confirm`、`confirmed`、`confirmation`、`cascadeChildren`、`allowEdgeCascade`、`permission`、`permissions`、`canConfirm`、`allowCascade`、`force`）。
- AI 结果从不直接写盘，也不携带确认标记；导入后作为普通操作加入本地操作栈，必须经过人工预览、影响确认（如需要）与最终确认保存。

## 已知限制

- 多文件写入不是操作系统级事务：通过清单锁、备份、临时文件 fsync/rename 与显式回滚尽量保证一致性，但进程崩溃或断电等极端情况仍需人工检查备份。
- 存在外部进程并发改名/替换文件的窗口：预览后到 `/apply` 前的任何输入变化会被清单比对捕获为 409；但清单检查与写入之间仍依赖本地单进程互斥约定。
- **无头校验声明**：Studio 使用 `compileMap`、`validateMapConditions`、`validateMapPlaceReferenceData` 等正式校验链，并临时向 `conditionRegistry` 播种 attributes 与各插件 `plugin.toml` 声明的 `condition_fields` 后清理；它不启动完整插件运行时（不执行插件 `onLoad`/`onEnable`、不加载实时角色与存档状态），因此无头校验通过不等同于游戏运行时全链路验证。
- 不包含 LLM 调用或 API key 管理；AI 生成内容由用户自行复制到外部工具并粘贴解析结果。
- 旧版 `maps/layout/*.json` 仅作只读诊断展示，不提供编辑或迁移写回。
- 视觉布局坐标与拖拽只影响呈现；布局不会产生拓扑或通路。

## 测试与代码布局

- 客户端：`tools/map-studio/src/`（`App.vue`、`store.ts`、`components/*`、`utils/*`）；共享纯契约在 `tools/map-studio/shared/contracts.ts`，不依赖 Node/DOM/Vue/Pinia。
- 服务端：`scripts/map-studio/*.ts`（工作区、TOML 规范序列化、操作与影响、预览存储、写入事务、HTTP API、路线/AI 功能路由、CLI、默认生产静态构建托管与可选 Vite 开发中间件）。
- 组件测试使用 `// @vitest-environment happy-dom`；服务端/API/文件系统测试使用 `// @vitest-environment node`。
- 常用命令：

```bash
npm run typecheck:map-studio
npm run test:map-studio
npm run lint:map-studio
npm run build:map-studio
```
