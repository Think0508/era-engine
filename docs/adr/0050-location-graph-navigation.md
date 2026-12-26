# ADR-0050：地点图与导航（place / region / edge）

状态：accepted
日期：2026-12-26

## 背景

旧地图模型把 `parent` 同时当作层级包含与无条件通道，`maps/graph/*.toml` 与 `maps/locations/*.toml` 分开表达拓扑，`mod.locations` 与 location 实体池并存；导航条件只能按玩家上下文求值，无法表达“正在查询路线的角色”的权限。地点解析、布局文档与实际加载行为已漂移，需要建立唯一地点目录、显式边图与确定性寻路地基。

## 决策

1. **数据模型分离 `place` / `region` / `edge`**
   - `place` 是可成为 `current_location` 的具体地点，也是导航图节点；必填 `id` / `name` / `type`，可选 `tags`（默认 `[]`）、`parent`、`access_condition`。
   - `region` 只表达归属、分组、内容组织与目的地解析：不能成为 `current_location`，不能作为边端点；可选 `type` / `tags`（默认 `[]`），必须声明一个通过 `parent` 链归属该区域的 `default_entry` place。
   - `parent` 只表达包含关系，可为任意 place/region，可跨任意深度，**不产生任何可通行边**。
   - `edge` 是唯一通行事实：全局唯一稳定 `id`、`from` / `to` 必须是 place、非负整数 `time_cost`（省略用 `move_config.edge_default_time_cost`，默认 10）、可选 `condition` 与 `blocked_message`。
   - 双向边用 `bidirectional = true` 写一次，加载时展开为 `<id>:forward`（`from → to`）与 `<id>:reverse`（`to → from`）；展开后 ID 仍冲突必须报错，不得覆盖或静默顶替。

2. **区域目标解析**
   - 目标是 place 时直接作为目的地；目标是 region 时解析为其 `default_entry` 后再寻路；`default_entry` 必须是归属该区域的 place。

3. **唯一目录/图归 `map-system`，定义加载保持纯函数**
   - `CompiledMap`（只读 `MapCatalog` + `NavigationGraph` + 布局表）作为 `definition-registry` 的 `map_world` 定义由 `map-system` 拥有；`move_config` 同样归 `map-system`。
   - 定义 loader（`loadMapWorld` / `loadMoveConfig`）只解析、校验并返回定义，不修改 `mod`。
   - post-definition 阶段的 `projectLegacyLocations` 把 `mod.locations` 设为 `CompiledMap.catalog.placeMap` 的同一对象引用，作为临时只读兼容视图供下一子计划前未迁移的消费者使用；它不是事实来源，不新增兼容字段。
   - 旧 core 地图解析已移除；旧移动 API 只保留在 `legacy-api.ts`，全部委托新目录/图/规划器，作为临时门面在下一子计划迁移消费者后删除，不保留永久兼容层。
   - 旧路径 `maps/locations/*.toml`、`maps/graph/*.toml`、`maps/layout/*.json` 加载时报迁移错误，不提供旧格式解析。

4. **确定性编译与校验**
   - 编译按文件路径排序处理，诊断显式携带文件、TOML 路径、原因与修复建议；校验覆盖重复 ID、未知字段/类型、条件字段、parent 缺失/成环、`default_entry`、边端点、非法成本、双向冲突、布局引用、孤立地点告警；post-definition 再校验起始地点、角色家、工作/娱乐地点引用。
   - 孤立地点（无任何入边/出边）只产生 warning；compile 仍是纯函数，由 loader 经 `errorReporter`（`source: 'map-system'`）上报诊断。
   - `src/plugins/map-system/content-validation.test.ts` 用 `compileMap` + `validateNavigationCondition` 对所有模组地图 TOML 做无 error 的回归门禁。

5. **确定性 Dijkstra 导航**
   - 规划是纯查询，不修改目录/图/角色状态；支持有向边、平行边、环路与零成本边，拒绝负数与非整数/非有限成本。
   - 使用二叉堆；优先队列与松弛以 `(cost, nodeId, pathRank)` 稳定决策，`pathRank` 按每段 `(toPlaceId, edgeId)` 字典序比较；邻接与边按 ID 稳定排序。
   - 起点等于终点仍先验证输入（`from` 是 place、`target` 可解析），再返回空路径零耗时。
   - 失败返回 `reason: 'invalid_origin' | 'invalid_target' | 'no_route'`；`no_route` 的 `obstacles` 收集可达边界上失败的条件，按 `edgeId + condition` 去重、按 `edgeId` 再 `condition` 排序；边的 `blocked_message` 投影为对应 obstacle 的 `message`（未声明则省略）。

6. **导航条件作用域**
   - 纯查询按旅行者 `traveler` 求值；上下文提供 `traveler.*`、`origin.*`、`destination.*`、`game.time.*`（`minute` / `hour` / `day` / `month` / `year` 五字段）以及显式 `player.*`（始终只表示玩家）。
   - 每次经过一条边同时检查边的 `condition` 与目标地点的 `access_condition`。
   - core 只提供通用 `GameContext.scopes` 根域扩展机制：插件可注入命名根域快照，内置根（`player` / `location` / `game` / `character` 等）优先于同名 scope；地图语义留在 `map-system` 的 `conditions.ts`。
   - 条件表达式语法/引用校验在编译期由 `validateNavigationCondition` 完成；未注册前提在 `game:plugins_loaded` 统一报错。

7. **布局 TOML 只做视觉引用**
   - `maps/layout/*.toml` 仅声明背景、缩放层级、place 节点坐标与 edge 样条连线，引用必须指向有效 place 与 edge；布局不参与连通性/寻路，也不生成拓扑。

## 后果

- 通行权限无法再经 `parent` 绕过；同一对地点可用不同 ID 的平行边表达正门/密道等不同成本与条件。
- `mod.locations` 的旧消费者在本子计划仍可读到只读 Map 视图，但必须知道它指向目录的 `placeMap`（只有 place）；下一子计划迁移消费者后删除该投影与 `legacy-api.ts`。
- 旧的 `maps/locations/*.toml`、`maps/graph/*.toml`、`maps/layout/*.json` 与 `move.toml` 的旧字段会直接加载失败，需要按迁移建议改写。
- 抽象旅行状态、位置事件 `map:departed` / `map:arrived`、旅行 UI 与全量内容迁移不在本 ADR 范围内；导航接口为这些后续子计划提供只读规划基础。
