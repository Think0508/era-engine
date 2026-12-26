# 地图系统（map-system）

> 最后核对：2026-12-26 · `src/plugins/map-system/`

地点图与导航的权威使用手册：`place` / `region` / `edge` / 布局 TOML schema、校验、唯一编译目录与图、确定性路线规划及公共 API。本手册只描述当前已实现行为（子计划 1 地基）；抽象旅行、`map:departed` / `map:arrived` 与 UI 地图工具不在本阶段。

## 1. 数据与所有权

- `map-system` 经 `definition-registry` 拥有两个定义类型：
  - `map_world`：`CompiledMap = { catalog: MapCatalog, graph: NavigationGraph, layouts: ReadonlyMap<string, MapLayoutDef> }`，定义加载器为 `loadMapWorld`。
  - `move_config`：`{ edge_default_time_cost: number }`，定义加载器为 `loadMoveConfig`。
- 数据目录固定：
  - `maps/places/*.toml`（`[[places]]`）
  - `maps/regions/*.toml`（`[[regions]]`）
  - `maps/edges/*.toml`（`[[edges]]`）
  - `maps/layout/*.toml`（`[layout]` + `[[layout.nodes]]` + `[[layout.links]]`）
  - `definitions/move.toml`（`[move]`）
- 加载器是**纯解析/校验**：`loadMapWorld(rawTomlMap, mod, modName)` 不修改 `mod`；它返回只读 `CompiledMap`，诊断经 `errorReporter.report({ source: 'map-system', ... })` 上报。
- 唯一事实来源是 `CompiledMap`：`MapCatalog` 是构造后不可变的只读目录，`NavigationGraph` 是只读显式边图；其他插件通过 `map` 公共 API 查询，不直接读取 `mod.locations` / `mod.graph` / `mod.layouts`。
- `mod.locations` 仅是过渡只读视图：post-definition 阶段由 `projectLegacyLocations(mod, map)` 赋值为 `map.catalog.placeMap` 的**同一对象引用**（只含 place），供下一子计划前未迁移的消费者使用；下一子计划迁移消费者时移除，不新增兼容字段。

### 加载顺序

1. 插件 `onLoad`：`map-system` 注册 `move_config` / `map_world` loader、post-definition validator 与可重置标记。
2. 全部插件 `onLoad` 完成后运行 `applyDefinitionLoaders()`：
   - 定义 loader 按注册顺序执行（`move_config`、`map_world`）。
   - post-definition validator 执行：`projectLegacyLocations(mod, map)` 投影 `mod.locations`，再运行 `validateMapPlaceReferences` 检查起始/家/工作/娱乐地点引用。
   - 随后 `syncLocationEntities(mod)` 从 `mod.locations` 同步 location 实体。
3. `boot` 在定义加载器与 post-definition 投影之后设置初始地点。
4. 插件 `onEnable` 注册 `map` API（新方法 + 下一子计划移除的旧方法临时门面）；`game:plugins_loaded` 时运行 `validateMapPremises` 检查未注册前提。

### 旧路径（已移除）

`maps/locations/*.toml`、`maps/graph/*.toml`、`maps/layout/*.json` 不再加载也不解析：`compileMap` 会为这些文件产生 error 诊断并给出迁移建议（地点→`maps/places/`、区域→`maps/regions/`、边→`maps/edges/`、布局→`maps/layout/*.toml`），不存在兼容层。

## 2. 数据文件与字段表

地图 TOML 的根都是表，但结构不同：`maps/places/*.toml`、`maps/regions/*.toml`、`maps/edges/*.toml` 的根表分别只包含 `places` / `regions` / `edges` 表数组（`[[places]]` / `[[regions]]` / `[[edges]]`）；`maps/layout/*.toml` 的根表只包含单个 `[layout]` 表；`definitions/move.toml` 只包含单个 `[move]` 表（由 `loadMoveConfig` 校验，见 §2.5）。未知顶层键、未知字段、缺失必填字段、类型错误均为 error；`compileMap` 返回 `MapDiagnostic { severity, file, path, message, suggestion }`，`loadMapWorld` 把每条诊断上报给 `errorReporter`（`source: 'map-system'`）。error 都会被上报并使内容校验门禁失败，但**并非所有 error 都会排除条目**——各校验的实际影响见 §6。

### 2.1 `maps/places/*.toml` —— 具体地点

顶层仅允许 `places`，内容为 `[[places]]` 数组。

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | string | ✅ | 非空，place/region 全局唯一节点 ID |
| `name` | string | ✅ | 非空显示名 |
| `type` | string | ✅ | 非空地点类型（`town`/`room`/`building`…引擎不预设） |
| `tags` | string[] | — | 默认 `[]`；功能标签，条件可用 `origin.tags.{tag}` / `destination.tags.{tag}` |
| `parent` | string | — | 已声明的 place/region ID；省略 = 顶级。只表达包含，不产生通行边 |
| `access_condition` | string | — | 进入该地点的通行条件；每次经过边进入时检查 |

```toml
# mods/<模组>/maps/places/town.toml
[[places]]
id = "town_square"
name = "城镇广场"
type = "town"
tags = ["public"]
parent = "town_area"

[[places]]
id = "tavern"
name = "酒馆"
type = "building"
tags = ["has_drink", "rest"]
parent = "town_square"
```

旧字段 `exits` / `edges` / `connections` / `neighbors` 是未知字段错误，修复建议会提示改用 `maps/edges/*.toml` 的显式 `[[edges]]`。

### 2.2 `maps/regions/*.toml` —— 组织区域

顶层仅允许 `regions`，内容为 `[[regions]]` 数组。`region` 不能成为 `current_location`、不能作为边端点，也不参与同地点判断；只用于归属、UI/内容组织和目的地解析。

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | string | ✅ | 非空，place/region 全局唯一节点 ID |
| `name` | string | ✅ | 非空显示名 |
| `default_entry` | string | ✅ | 必须是通过 `parent` 链归属该区域的已声明 place ID |
| `type` | string | — | 可选非空类型名（如 `sect` / `district`） |
| `tags` | string[] | — | 默认 `[]` |
| `parent` | string | — | 已声明的 place/region ID；省略 = 顶级；可挂在 place 或其他 region 下 |

```toml
# mods/<模组>/maps/regions/town.toml
[[regions]]
id = "town_area"
name = "城镇"
type = "district"
tags = ["civil"]
default_entry = "town_square"

[[regions]]
id = "town_inn"
name = "客栈区域"
parent = "town_area"
default_entry = "tavern"
```

### 2.3 `maps/edges/*.toml` —— 显式通道

顶层仅允许 `edges`，内容为 `[[edges]]` 数组。所有移动通行都来自显式边；`parent` 不生成边。

| 字段 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `id` | string | ✅ | — | 全局唯一稳定边 ID（按展开后 ID 校验唯一） |
| `from` | string | ✅ | — | 起点必须是有效 place（region 与不存在/被排除节点报错） |
| `to` | string | ✅ | — | 终点必须是有效 place（region 与不存在/被排除节点报错） |
| `time_cost` | integer | — | `move_config.edge_default_time_cost`（默认 10） | 必须 ≥ 0 的整数（分钟） |
| `bidirectional` | boolean | — | `false` | `true` 时展开为 `<id>:forward`（`from → to`）与 `<id>:reverse`（`to → from`） |
| `condition` | string | — | — | 非空条件表达式；不满足时该边不可通行 |
| `blocked_message` | string | — | — | 非空提示文本；边因条件失败时投影为 `RouteObstacle.message` |

```toml
# mods/<模组>/maps/edges/town.toml
[[edges]]
id = "town_square_tavern"
from = "town_square"
to = "tavern"
time_cost = 5
bidirectional = true
condition = "origin.tags.public == true"
blocked_message = "守卫封路"

[[edges]]
id = "town_square_vault"
from = "town_square"
to = "vault"
time_cost = 0
condition = "traveler.talents.key == 1"
```

- `bidirectional = true` 的 `town_square_tavern` 生成 `town_square_tavern:forward`（`town_square → tavern`）与 `town_square_tavern:reverse`（`tavern → town_square`），两端属性（`time_cost` / `condition` / `blocked_message`）相同。不对称成本或条件必须拆成两条单向边。
- 声明 ID 与任何已声明 ID / 双向展开 ID 冲突即报错；不得靠覆盖或顺序静默顶替。平行边必须使用不同 ID。

### 2.4 `maps/layout/*.toml` —— 视觉布局

布局只用于视觉呈现，**不参与连通性/寻路**，也不会生成边；引用必须指向有效 place 与 edge。布局 `id` 取文件名去掉 `.toml`；不同子目录下同名文件视为 ID 重复报错（按扫描顺序先到的文件照常解析，后者报错并忽略）。

顶层仅允许 `layout` 表；`[layout]` 字段：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `zoom_levels` | integer | ✅ | 正整数，最大缩放层级（布局校验失败则整个布局不进入 `layouts`） |
| `background` | string | — | 非空素材路径 |
| `nodes` | `[[layout.nodes]]` 数组 | — | 视觉节点，每个节点必须引用 place（不能是 region） |
| `links` | `[[layout.links]]` 数组 | — | 视觉连线，每条必须引用已存在的边 ID（双向边用展开后的 `:forward` / `:reverse`） |

`[[layout.nodes]]`：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `place` | string | ✅ | 已声明且校验通过的 place ID（不能是 region） |
| `x` / `y` / `w` / `h` | number | ✅ | 有限数字坐标/尺寸 |
| `zoom` | `[min, max]` | — | 两个有限数字，满足 `1 <= min <= max <= zoom_levels` |

`[[layout.links]]`：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `edge` | string | ✅ | 已存在的边 ID |
| `points` | 表数组 | ✅ | 至少 2 个 `{ x, y }`（每项仅允许 `x` / `y` 两个有限数字） |
| `zoom` | `[min, max]` | — | 两个有限数字，满足 `1 <= min <= max <= zoom_levels` |

```toml
# mods/<模组>/maps/layout/town.toml → 布局 id = "town"
[layout]
background = "assets/town.png"
zoom_levels = 3

[[layout.nodes]]
place = "town_square"
x = 0.1
y = 0.1
w = 0.2
h = 0.1
zoom = [1, 3]

[[layout.links]]
edge = "town_square_tavern:forward"
points = [
  { x = 0.1, y = 0.1 },
  { x = 0.3, y = 0.2 },
]
```

### 2.5 `definitions/move.toml` —— 移动配置

插件默认层 `src/plugins/map-system/data/default/move.toml` 提供 `edge_default_time_cost = 10`；mod 在 `definitions/move.toml` 覆盖。`[move]` 仅允许以下字段，其余键（含旧字段 `parent_time_cost` / `child_time_cost`）抛出含文件、字段、原因与修复建议的加载错误：

| 字段 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `edge_default_time_cost` | integer | — | `10` | 省略 `time_cost` 的边使用的默认耗时；必须 ≥ 0 整数（分钟） |

```toml
# mods/<模组>/definitions/move.toml
[move]
edge_default_time_cost = 10
```

## 3. 语义规则

- `place` 是唯一可站立/成为 `current_location` 的节点；`region` 不能成为 `current_location`、不能作为边端点。
- `parent` 只表达包含关系，不限深度，不产生可通行边，也不自动补反向边；通行只来自显式 `edge`。
- 目标是 place 时直接寻路；目标是 region 时解析为其 `default_entry` place 后再寻路（`resolvePlace(regionId)`）。
- 每次试图经过一条边时同时检查边的 `condition` 与目标地点的 `access_condition`；任一失败该边本轮不可通行。
- 不可达时返回结构化的 `obstacles`（见 §5），边上的 `blocked_message` 作为对应 obstacle 的 `message`；未声明则省略 `message` 字段。
- 地点定义是非存档内容；编译结果为只读。加载校验阶段不接受任何旧目录/旧字段兼容解析。

## 4. 导航条件与作用域

导航条件是纯查询，不写状态。条件表达式语法/操作符与通用条件引擎一致（`> < >= <= == != && || !`、括号、`premise(X)` 等），但**作用域按旅行者求值**：

| 根域 | 含义 |
|------|------|
| `traveler.*` | 正在查询路线的角色（`actorId` 对应实体；字段按 `character.*` 规则校验，如 `traveler.talents.fly`、`traveler.base.xxx`、`traveler.青囊术`） |
| `origin.*` | 当前边起点 place：`id` / `name` / `type` / `parent` / `tags.{tag}` |
| `destination.*` | 当前边终点 place：`id` / `name` / `type` / `parent` / `tags.{tag}` |
| `game.time.*` | 查询时刻，恰好五字段：`minute` / `hour` / `day` / `month` / `year` |
| `player.*` | 始终只表示玩家（与 `traveler` 分离；玩家/NPC 共用条件语义） |

- 条件中**不允许** `location.*`（导航上下文 `location` 为 null）、`character.*` 等其他根域；`validateNavigationCondition(expr)` 只接受上述根域与字段，未知字段/非法语法返回 `{ ok: false, error / unknown }`。
- 每次边尝试使用 `traveler = runtime.getTraveler(actorId)`、`origin = edge.from` place、`destination = edge.to` place、`time = totalMinutesToGameTime(atMinutes)` 构造上下文；`player` 为当前玩家快照。
- 通用核心机制 `GameContext.scopes` 提供插件命名根域快照（解析 `<scope>.<field>`）；**内置根优先于同名 scope**（`player` / `location` / `game` / `character` / `selected` / `target` 等不会被 scope 覆盖）。地图只通过该机制注入 `traveler` / `origin` / `destination`，不把地图语义写进 core。
- 条件校验分两阶段：编译期 `validateNavigationCondition` 检查语法、根域与字段（place 的 `access_condition` 非法会使该节点被排除并连带排除其后代；边的 `condition` 非法使该边不进入图）；`game:plugins_loaded` 时 `validateMapPremises` 检查 `place.access_condition` 与 `edge.condition` 引用的前提是否已注册，未注册报 error（含文件与路径 `places.<id>.access_condition` / `edges.<id>.condition`）。

```toml
condition = "traveler.talents.key == 1 && origin.id == 'town_square' && destination.tags.public == true && game.time.hour >= 20 && player.talents.fly == 1"
```

## 5. 导航规划（确定性 Dijkstra）

`planRoute(map, { actorId, from, target, atMinutes }, runtime)`（公共 API 为 `ctx.api.call('map', 'planRoute', query)`）是纯查询：不修改目录、图或角色状态，动态条件在查询时求值。

- 输入：`RouteQuery = { actorId: string, from: string, target: string, atMinutes: number }`；`atMinutes` 必须是 ≥ 0 的整数（否则抛 `RangeError`）。
- 边权必须是非负整数；规划器会再次断言所有边的 `timeCost`（损坏数据抛 `RangeError`）。
- 算法：二叉堆优先队列；邻接按 edge ID 稳定排序；状态按 `(cost, nodeId, pathRank)` 比较，`pathRank` 是按每段 `(toPlaceId, edgeId)` 字典序比较的序列；支持有向边、平行边、环路与零成本边；起点等于终点时仍先校验 `from` 为有效 place、`target` 可解析，再返回空路径零耗时。
- 成功返回：

```ts
{ ok: true, destination: string, legs: { edgeId, from, to, timeCost }[], totalMinutes: number }
```

- 失败返回：

```ts
{
  ok: false,
  reason: 'invalid_origin' | 'invalid_target' | 'no_route',
  destination?: string,
  obstacles?: { edgeId, destination, condition, message? }[],
}
```

  - `invalid_origin`：`from` 不是有效 place（如不存在或为 region）。
  - `invalid_target`：`target` 既不是 place 也不能解析为有效 region 默认入口。
  - `no_route`：带 `destination`（解析后的目标 place id）；`obstacles` 收集已访问可达边界上因 `condition` / `access_condition` 失败的阻碍，按 `edgeId + condition` 去重，并按 `edgeId`、再按 `condition` 升序排序；每次边尝试只记录首个失败条件（先检查边 `condition`，再检查目标 `access_condition`），`destination` 为该边终点，`message` 取自该边 `blocked_message`（未声明则省略）。
- 规划器不缓存全局路线，不虚构 A* 启发式。

## 6. 加载校验清单

`compileMap` 是纯函数，对每个问题产生带 `file`、`path`（TOML 键路径或条目索引，如 `places[0].parent`、`edges[0].time_cost`）、`message`、`suggestion` 的诊断。`loadMapWorld` 把全部诊断经 `errorReporter`（`source: 'map-system'`）上报；**任何 error 都会上报并使内容校验门禁失败**（`content-validation.test.ts` 对全部 mod 地图 TOML 断言零 error 且至少一个 place），warning 仅提示。

**error 不总是把条目移出目录/图**：`compileMap` 仍返回已完成部分，只有下表“实际影响”明确写为排除/跳过/不进入的类别才会丢弃条目或整张布局；其余 error（如未知字段、`tags` 类型/元素错误、`bidirectional` 类型错误）只上报但保留有效部分。几个易误读的实际行为：

- **`bidirectional` 为非 boolean（字符串/数字等）**：报 error，但代码只把 `bidirectional === true` 当双向；该边仍按**单向边**（按 `from → to`、`id` 不展开）保留进入图。
- **`region.default_entry` 指向非法目标**（非空字符串但指向不存在/被排除节点、region，或未通过 `parent` 链归属该 region 的 place）：报 error，但 **region 仍保留在目录中**（`getRegion` 可取，`getNode` 可取）；`resolvePlace(regionId)` 返回 `null`，规划以该 region 为目标返回 `invalid_target`。若 `default_entry` 缺失/为空/非字符串，则该 region 声明本身被跳过（不入目录）。
- **未知顶层键 / 未知字段 / `tags` 非数组或含非字符串元素**：只报 error，不移除节点或边；已解析的有效字段照常生效（`tags` 非数组按 `[]` 处理，数组中的非字符串元素被忽略并报错，节点保留）。旧字段 `exits` / `edges` / `connections` / `neighbors` 也属于未知字段，仅报错并给迁移建议。
- **边 ID 占位**：边声明在字段解析后、最终决定是否入图前登记其声明 ID（含双向展开 ID）；即使该边随后因成本/`condition`/`blocked_message` 类型/端点/必填字段错误被跳过，只要 `id` 有效，其声明 ID 仍占位，后续同 ID 声明会报冲突并跳过。
- **布局**：布局文件内出现任一 error 时整个布局不进入 `layouts`；布局文件名（ID）重复时后扫描文件报错并跳过，先扫描文件照常解析。
- **孤立地点**只有 warning，不阻止加载。

| 校验 | 级别 | 实际影响 |
|------|------|----------|
| TOML 语法 / 根非表 | error | 报文件与 `<root>`；该文件不解析，其中条目全部跳过 |
| 顶层未知键 | error | 仅报错；同文件已知数组（如 `places`）继续解析 |
| `places` / `regions` / `edges` 不是表数组 | error | 跳过该文件的该类型条目（报路径 `places` / `regions` / `edges`） |
| 数组条目不是表 | error | 仅跳过该条目，其余条目继续 |
| 节点/边未知字段 | error | 仅报错；节点/边仍按已识别字段处理 |
| place 必填 `id`/`name`/`type` 或 region 必填 `id`/`name`/`default_entry` 缺失/空/非字符串 | error | 该节点声明跳过（不入目录） |
| 节点 `tags` 非数组或元素非字符串 | error | 仅报错，节点保留；非数组按 `[]`，非法元素被忽略 |
| `parent` 字段非字符串或空串 | error | 仅报错；`parent` 视为省略（节点保留为顶级） |
| 节点 ID 重复（place 与 region 共用全局 ID） | error | 每个重复声明都报错并列出其他位置；仅保留首条声明，其余重复声明跳过（首条仍按其他校验决定去留） |
| `parent` 引用不存在 | error | 该节点排除；`parent` 链经过它的后代各自报“经过已排除祖先”并排除 |
| `parent` 链成环 | error | 环上节点及依赖该链的后代排除，诊断含环链 |
| `place.access_condition` 非法（空/非字符串/条件语法或字段非法） | error | 该 place 排除并连带排除其后代 |
| `region.default_entry` 引用非法 | error | region 保留在目录；`resolvePlace(regionId)` 返回 `null`（见上文说明；`default_entry` 缺失/空则 region 声明跳过） |
| 边 `from`/`to` 字段缺失/空/非字符串 | error | 该边声明跳过（不入图；`id` 有效时声明 ID 仍占位） |
| 边 `from`/`to` 引用非法 | error | 指向 region、不存在或被排除节点；该边跳过（不入图） |
| 边 `time_cost` 非法 | error | 该边声明跳过（不入图；`id` 有效时声明 ID 仍占位） |
| 边 `id` 缺失/空/非字符串 | error | 该边声明跳过（不入图） |
| 边 `bidirectional` 非 boolean | error | 仅报错；该边按单向边保留进入图 |
| 边 `condition` 类型非法（非字符串/空串）或条件校验失败 | error | 该边跳过（不入图；`id` 有效时声明 ID 仍占位） |
| 边 `blocked_message` 类型非法（非字符串/空串） | error | 该边声明跳过（不入图；`id` 有效时声明 ID 仍占位） |
| 边 ID 冲突 | error | 全局唯一并按双向展开后的 `:forward` / `:reverse` 判重；冲突声明跳过（先声明者按自身校验决定是否保留） |
| 条件引用的前提未注册 | error | `game:plugins_loaded` 后由 `validateMapPremises` 报 `places.<id>.access_condition` / `edges.<id>.condition`；只上报，不改变已编译目录/图 |
| 布局顶层未知键、未知字段、缺少 `[layout]`、`layout` 非表 | error | 该布局文件不进入 `layouts` |
| 布局字段类型/引用非法（`background`、`zoom_levels`、节点 `place`/坐标/`zoom`、连线 `edge`/`points`/`zoom`，或节点 `place` 指向 region） | error | 该布局不进入 `layouts`；必须是有效 place、有效边 ID、`points` ≥ 2 个 `{x,y}` 有限数字、`zoom` 满足 `1 <= min <= max <= zoom_levels` |
| 布局文件 ID（文件名）重复 | error | 后扫描到的文件报重复并跳过；先扫描到的文件照常解析（自身错误另按布局规则处理） |
| 孤立地点（无任何入边或出边） | warning | 仅提示；`parent` 不计算为边 |
| 起始 / 家 / 工作 / 娱乐地点引用不存在 | error | post-definition `validateMapPlaceReferences` 上报（`meta.starting_location`、角色 `behavior.home_locations`、`ai_work_type.place`、`ai_entertainment_type.place` 必须是已声明 place，仅在目录非空时检查）；不改已编译目录/图 |
| 旧路径 `maps/locations/*.toml`、`maps/graph/*.toml`、`maps/layout/*.json` | error | 旧文件不解析/不加载并给迁移建议；不影响新目录条目 |

## 7. 公共 API（`map`）

类型定义见 `src/plugins/map-system/api-types.ts`；`ctx.api.call('map', method, ...args)` 调用，全部方法为同步返回（经 `call` 包装为 Promise）。类型门面用 `apiSystem.bindSync<MapApi>('map')`。

### 新 API（当前权威查询/规划接口）

| 方法 | 参数 | 返回 | 说明 |
|------|------|------|------|
| `planRoute` | `query: RouteQuery` | `RoutePlan` | 确定性 Dijkstra 规划（见 §5）；`map_world` 未加载返回 `{ ok: false, reason: 'invalid_origin' }` |
| `getPlace` | `id: string` | `PlaceDef \| null` | 按 ID 查具体地点 |
| `getRegion` | `id: string` | `RegionDef \| null` | 按 ID 查区域 |
| `getNode` | `id: string` | `MapNodeDef \| null` | 按 ID 查 place 或 region |
| `getNodeChildren` | `id: string` | `MapNodeDef[]` | 直接子节点（按 ID 排序） |
| `getNodeAncestors` | `id: string` | `MapNodeDef[]` | 沿 `parent` 链的祖先（由近到远，防环） |
| `resolvePlace` | `targetId: string` | `PlaceDef \| null` | place 直接返回；region 仅当 `default_entry` 归属该 region 时返回该 place |
| `listEdgesFrom` | `placeId: string` | `readonly EdgeDef[]` | 从该 place 出发的出边（按 edge ID 排序） |

### 旧 API（临时门面，下一子计划移除）

`src/plugins/map-system/legacy-api.ts` 中的旧方法**仅供尚未迁移的消费者过渡使用**，委托 `CompiledMap` 与 `planRoute`，不读取 `mod.locations` / `mod.graph` / `mod.layouts`；下一子计划迁移消费者后删除，不新增兼容字段。旧 API **不支持任意旅行者视角**：`getReachable`、`findPath` 与 `moveTo` 都以当前玩家（`runtime.getTraveler(base.player?.id ?? '')` / `planRoute` 的 `actorId = base.player?.id ?? ''`）作为 `traveler` 求值条件——即使 `getReachable(locationId)` 传入 NPC 相关或其他地点、无玩家实体时 `traveler` 为 `null`，也不会改用该地点的占用者。

| 旧方法 | 委托行为 |
|--------|----------|
| `getCurrentLocation()` | 返回 `gameContext` 当前地点 |
| `getReachable(locationId?)` | 以当前 place（或指定 place）的出边逐条按**当前玩家**的 `traveler` 条件（及目标 `access_condition`）检查，按目标去重返回 `{ target, name, time_cost, via: 'graph' }`；不再沿 `parent` 自动到达 |
| `findPath(fromId, toId)` | 调用 `planRoute`（当前玩家为 `actorId`、当前游戏时间为 `atMinutes`），成功返回 `{ path: [fromId, ...legs.to], total_minutes }`，否则 `null` |
| `getChildren(locationId)` / `getAncestors(locationId)` / `getLocation(locationId)` | 查询目录并转换为旧 `LocationData` 视图 |
| `hasTag(locationId, tag)` | 查该 place 是否含 tag |
| `getMapLayout(locationId?)` | 从 `layouts` 只读生成旧 `MapLayout` 视图（沿 `parent` 链找最近有布局的祖先；视觉连线来自布局定义） |
| `moveTo(targetLocationId)` | 以当前玩家为 `actorId` 调用 `planRoute` 校验单段直达（`plan.legs.length === 1` 且目标相等），再走旧 `gameContext.moveTo` 与 `h-time-stop.moveStart` 集成；失败抛错 |

## 8. 回归守卫

`src/plugins/map-system/content-validation.test.ts`：

- 用 `import.meta.glob('/mods/**/maps/**/*.toml')` 按 mod 分组，对每个 mod 调 `compileMap`（带 `validateNavigationCondition` 条件校验），断言 error 诊断为 0 且至少有一个 place。
- 额外锁定 `test-mod` 的六个地点、`town_area.default_entry = town_square` 与 `town_square_tavern:reverse`（`tavern → town_square`，`timeCost = 5`）。
- 修改地图 schema、test-mod 地图数据或条件规则后必须运行该测试；若真实 mod 数据出现 error 应修复数据，不放宽断言。
