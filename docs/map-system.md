# 地图系统（map-system）

> 最后核对：2026-12-29 · `src/plugins/map-system/`、`src/ui/components/MapView.vue`、`scripts/map-docs/`、`scripts/map-studio/`、`tools/map-studio/`

地点图、导航与抽象旅行的权威使用手册：`place` / `region` / `edge` / 布局 TOML schema、校验、唯一编译目录与图、确定性路线规划、抽象旅行状态、统一移动事件、存读档恢复、公共 API、地图呈现、作者工具与文档生成。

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
- 唯一事实来源是 `CompiledMap`：`MapCatalog` 是构造后不可变的只读目录，`NavigationGraph` 是只读显式边图；其他插件通过 `map` 公共 API 查询，不直接读取 `mod` 上已不存在的地图数据。
- 运行时地点事实是 `character.current_location: string | null` 与 `character.travel: TravelState | null`，归 `map-system` 所有；生产代码唯一写入点是 `src/plugins/map-system/travel.ts` 的提交函数。其他插件不得直接赋值 `current_location` / `travel`，只走 `map` 公共 API（测试夹具 `setTestLocation` 除外）。
- `CharacterEntity.current_location` 只在驻留时是合法 place id；抽象旅行中为 `null`，`travel` 记录进行中的旅行。`gameContext.location` 是派生只读视图（先走 resolver，否则由玩家 `current_location` 读取地点实体池；离线/旅行/非法地点返回 `null`）。
- 地点实体池（`entitySystem` 的 `location` 类型）是 `projection.ts` 维护的只读投影：`syncLocationEntities(catalog)` 在不存在时注册、已存在时以目录字段为准更新，并保留外部测试预注册的非目录地点；它不是地点事实来源。

### 加载顺序

1. 插件 `onLoad`：`map-system` 注册 `move_config` / `map_world` loader、post-definition validator、世界重置 hook 与可重置标记。
2. 全部插件 `onLoad` 完成后运行 `applyDefinitionLoaders()`：
   - 定义 loader 按注册顺序执行（`move_config`、`map_world`）。
   - post-definition validator 执行 `validateMapPlaceReferences` 检查起始/家/工作/娱乐地点引用（不再修改或投影 `mod`）。
3. `map-system.onEnable`：注册地点 resolver，调用 `syncLocationEntities(getMapWorld()?.catalog)` 初始化地点实体池，注册 `map` API 与 `move` 指令；restore hook 在存读档时再次同步目录与恢复角色位置。
4. `game:plugins_loaded` 时运行 `validateMapConditions` 检查未注册条件字段与前提（此时所有插件的 `condition_fields`/前提已注册）。
5. 世界重建（`modLoader.resetWorld()`）先重建角色，再运行 `world-hooks` 注册的 hook（`map-system` 重新投影地点实体）；`core-resettables` 负责清理 world reset hooks。

### 旧路径（已移除）

旧版地点/旧图 TOML 与旧版 JSON 布局路径不再加载也不解析（已移除）：`compileMap` 会为这些旧路径文件产生 error 诊断并给出迁移建议（地点→`maps/places/`、区域→`maps/regions/`、边→`maps/edges/`、布局→`maps/layout/*.toml`），不存在兼容层。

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

- 条件中**不允许** `location.*`（导航上下文 `location` 为 null）、`character.*` 等其他根域；`validateNavigationCondition(expr)` 只接受上述根域与已注册字段，未知字段/非法语法返回 `{ ok: false, error / unknown }`；编译期改用 `validateNavigationConditionSyntax(expr)`，只校验语法、根域与形状，未注册的插件字段留给加载后校验。
- 势力路径 `*.factions.<slug>`（如 `traveler.factions.gumu`）有专门求值语义：路径缺失或中间段不是对象时返回 `undefined`（而非普通未知路径的默认数值 `0`）；终端值只保留 `false` 与非空排名字符串，其余值（缺失、空串/纯空白、`0`、`true`、对象等）一律归一为 `undefined`。因此 `traveler.factions.<slug> != false` 仅由非空排名字符串满足；缺失、空串、`0`、`false` 均拒绝（`undefined` 在布尔比较中按 false 处理）。
- 每次边尝试使用 `traveler = runtime.getTraveler(actorId)`、`origin = edge.from` place、`destination = edge.to` place、`time = totalMinutesToGameTime(atMinutes)` 构造上下文；`player` 为当前玩家快照。
- 通用核心机制 `GameContext.scopes` 提供插件命名根域快照（解析 `<scope>.<field>`）；**内置根优先于同名 scope**（`player` / `location` / `game` / `character` / `selected` / `target` 等不会被 scope 覆盖）。地图只通过该机制注入 `traveler` / `origin` / `destination`，不把地图语义写进 core。
- 条件校验分两阶段：编译期 `validateNavigationConditionSyntax` 检查语法、根域与字段形状（place 的 `access_condition` 语法/根域/形状非法会使该节点被排除并连带排除其后代；边的 `condition` 同理使该边不进入图；尚未注册的插件条件字段不在此阶段排除）；`game:plugins_loaded` 时 `validateMapConditions` 检查 `place.access_condition` 与 `edge.condition` 引用的字段和前提是否已注册，未注册报 error（含文件与路径 `places.<id>.access_condition` / `edges.<id>.condition`）。`player.factions.{faction}` 与 `character.{id}.factions.{faction}` 为内置结构字段，`traveler.factions.<slug>` 经 `character.__traveler__` 映射校验。地图作者工具（Map Studio、`gen:map-docs` / `check:map-docs`、`map:route`）在各自最终校验阶段同样检查条件字段与前提引用（见 §8）。
- Map Studio 的 `/preview` 在候选快照上走同一无头 validate 链：`validateCandidateMap` 先 `conditionRegistry.clear()`，再注册 `definitions/attributes.toml` 字段、各引擎/模组插件 `plugin.toml` 声明的 `condition_fields`，运行正式 `compileMap` 后执行 `validateMapConditions` 与 `validateMapPlaceReferenceData`，并在 `finally` 清理条件注册表。**无头校验声明**：该链路不启动完整插件运行时（不执行插件 `onLoad`/`onEnable`，不加载实时角色/存档），条件字段与前提来自声明清单；通过无头校验不等同于游戏运行时全链路验证。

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
- **边 ID 占位**：边声明在字段解析后、最终决定是否入图前登记其声明 ID（双向边同时占位基础 `id` 与展开的 `:forward` / `:reverse`）；即使该边随后因成本/`condition`/`blocked_message` 类型/端点/必填字段错误被跳过，只要 `id` 有效，其声明 ID 仍占位，后续同 ID 声明会报冲突并跳过。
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
| `place.access_condition` 非法（空/非字符串/条件语法、根域或字段形状非法） | error | 该 place 排除并连带排除其后代；未注册的插件字段不在此排除，由加载后校验报告 |
| `region.default_entry` 引用非法 | error | region 保留在目录；`resolvePlace(regionId)` 返回 `null`（见上文说明；`default_entry` 缺失/空则 region 声明跳过） |
| 边 `from`/`to` 字段缺失/空/非字符串 | error | 该边声明跳过（不入图；`id` 有效时声明 ID 仍占位） |
| 边 `from`/`to` 引用非法 | error | 指向 region、不存在或被排除节点；该边跳过（不入图） |
| 边 `time_cost` 非法 | error | 该边声明跳过（不入图；`id` 有效时声明 ID 仍占位） |
| 边 `id` 缺失/空/非字符串 | error | 该边声明跳过（不入图） |
| 边 `bidirectional` 非 boolean | error | 仅报错；该边按单向边保留进入图 |
| 边 `condition` 类型非法（非字符串/空串）或语法/根域/字段形状校验失败 | error | 该边跳过（不入图；`id` 有效时声明 ID 仍占位）；未注册的插件字段由加载后校验报告 |
| 边 `blocked_message` 类型非法（非字符串/空串） | error | 该边声明跳过（不入图；`id` 有效时声明 ID 仍占位） |
| 边 ID 冲突 | error | 全局唯一：双向边同时占用基础 `id` 与展开后的 `:forward` / `:reverse`，任一关系冲突都报错；冲突声明跳过（先声明者按自身校验决定是否保留） |
| 条件引用的字段或前提未注册 | error | `game:plugins_loaded` 后由 `validateMapConditions` 报 `places.<id>.access_condition` / `edges.<id>.condition`；只上报，不改变已编译目录/图 |
| 布局顶层未知键、未知字段、缺少 `[layout]`、`layout` 非表 | error | 该布局文件不进入 `layouts` |
| 布局字段类型/引用非法（`background`、`zoom_levels`、节点 `place`/坐标/`zoom`、连线 `edge`/`points`/`zoom`，或节点 `place` 指向 region） | error | 该布局不进入 `layouts`；必须是有效 place、有效边 ID、`points` ≥ 2 个 `{x,y}` 有限数字、`zoom` 满足 `1 <= min <= max <= zoom_levels` |
| 布局文件 ID（文件名）重复 | error | 后扫描到的文件报重复并跳过；先扫描到的文件照常解析（自身错误另按布局规则处理） |
| 孤立地点（无任何入边或出边） | warning | 仅提示；`parent` 不计算为边 |
| 起始 / 家 / 工作 / 娱乐地点引用不存在 | error | post-definition `validateMapPlaceReferences` 上报（`meta.starting_location`、角色 `behavior.home_locations`、`ai_work_type.place`、`ai_entertainment_type.place` 必须是已声明 place，仅在目录非空时检查）；不改已编译目录/图 |
| 旧版地点/旧图 TOML 与旧版 JSON 布局路径（已移除） | error | 旧文件不解析/不加载并给迁移建议；不影响新目录条目 |

## 7. 公共 API（`map`）

类型定义见 `src/plugins/map-system/api-types.ts` 与 `travel-types.ts`；`ctx.api.call('map', method, ...args)` 调用。只读查询/规划与 `placeActor` / `leaveWorld` 同步返回（`call` 包装为 Promise；同步消费用 `callSync`），会派发事件的旅行/传送写入方法为异步。类型门面用 `apiSystem.bindSync<MapApi>('map')`。

### 7.1 查询/规划 API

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
| `listPlaces` | `filter?: { tag?: string }` | `readonly PlaceDef[]` | 按 id 排序的全部 place 快照，可按 tag 过滤 |
| `getLayoutForPlace` | `placeId: string` | `MapLayoutView \| null` | 包含该 place 的布局视图（按布局 id 排序取首个；仅视觉，不参与寻路） |

### 7.2 抽象旅行与显式移动 API

| 方法 | 参数 | 返回 | 说明 |
|------|------|------|------|
| `startTravel` | `{ actorId, target, atMinutes, reason, deferCompletion? }` | `Promise<StartTravelResult>` | 校验合法 place/region 目标、经 `planRoute` 固化 `edgeId[]` 路线并进入旅行；`target` 为 region 解析到 `default_entry`；`atMinutes` 非负整数、`reason` 非空；ETA 已到立即按 actor 结算；`deferCompletion: true` 时只提交出发态并入队事件，由调用方随后 `settleActorTravel` 完成/派发；起点=终点返回 `travel: null, arrived: true`；地图旅行暂停中返回 `{ ok: false, reason: 'travel_paused' }` 且不写状态/事件 |
| `teleport` | `{ actorId, target, atMinutes, reason }` | `Promise<TeleportResult>` | 只接受合法 place（拒绝 region），必须非空 `reason`；绕过通行条件；清空进行中旅行并直接到达；同地点返回 `changed: false` 不发事件 |
| `cancelTravel` | `{ actorId, atMinutes, reason }` | `Promise<CancelTravelResult>` | 取消进行中旅行，回到 `origin`，发 `map:arrived`（`method: 'cancel'`，保留调用方 reason） |
| `settleTravel` | `atMinutes?: number` | `Promise<void>` | 幂等结算所有 `arriveAt <= atMinutes` 的旅行（缺省当前游戏时间）；按 `(arriveAt, id)` 排序；终点/起点缺失时按合法起点→家→模组起始地点恢复或清空并报告 |
| `settleActorTravel` | `actorId, atMinutes?: number` | `Promise<void>` | actor-specific 幂等完成并派发事件（不扫描全员；用于立即到达与延迟提交收尾） |
| `pauseTravel` / `resumeTravel` | `atMinutes?: number` | `void` | 同步暂停/恢复旅行时钟（时停协调，同步 API）：暂停期间不结算抵达；恢复时按当前时钟差平移所有在途 `startedAt`/`arriveAt`，保持各自剩余时长；暂停时已到期的旅行在恢复时刻到达（不提前/不回填过去事件） |
| `syncTravelPauseState` | `paused: boolean, pausedAtMinutes?: number` | `void` | 读档同步专用幂等直设：只设置暂停标志/暂停时刻，**不平移任何旅行时间轴**（不走 pause/resume 差值） |
| `getTravelPauseState` | — | `{ paused: boolean; pausedAt: number \| null }` | 查询当前地图旅行暂停状态 |
| `getTravel` | `actorId` | `TravelState \| null` | 返回旅行记录深拷贝（含 route 副本） |
| `getPresence` | `actorId` | `MapPresence` | `offline` / `traveling` / `present` / `unplaced` 结构化在场状态；目录中不存在的位置返回 `unplaced` |
| `placeActor` | `{ actorId, target, reason }` | `PlaceActorResult` | 非旅行状态下直接放置到合法 place（不走事件、不花时间）；供初始化/生成/恢复使用 |
| `leaveWorld` | `{ actorId, reason }` | `LeaveWorldResult` | 清空位置与旅行（离线/离开世界）；返回 `hadPlace` |
| `movePlayer` | `{ target, reason? }` | `Promise<PlayerMoveResult>` | 玩家相邻移动收口：`EXECUTING` 生命周期、单段 `planRoute`、`h-time-stop.moveStart`（时停走 `teleport(reason:'time_stop')`）、普通旅行推进耗时并结算到达；非相邻返回 `not_adjacent`；地图旅行暂停时返回 `{ ok: false, reason: 'travel_paused' }`（不改位置、不报不可达错误） |

`startTravel` 失败原因（`TravelFailureReason`）：`actor_not_found` / `offline` / `already_traveling` / `not_present` / `invalid_time` / `missing_reason` / `map_not_loaded` / `invalid_origin` / `invalid_target` / `no_route` / `travel_paused`。玩家 `movePlayer` 在 `travel_paused` 时直接透传该结构化原因且不写 `map-system` 错误。

### 7.3 `TravelState` 字段

```typescript
interface TravelState {
  id: string          // travel:${actorId}:${startedAt}:${ordinal}
  origin: string      // 出发地 place id
  destination: string // 解析后的目的地 place id
  route: string[]     // 出发时固化的 edgeId 序列
  startedAt: number   // 出发累计分钟
  arriveAt: number    // 计划到达累计分钟（startedAt + 路线总耗时）
}
```

旅行记录不保存 `legIndex`、中间节点或边内进度；到达前角色不占地点。

### 7.4 统一移动事件与写入顺序

`MapMoveEvent = { actorId, from: string | null, to: string, method: 'travel' | 'teleport' | 'cancel', reason: string, route?: string[], occurredAt: number }`。

- 每次状态提交固定顺序：提交一致的 `current_location` / `travel` → `character:changed { id }` → `map:departed` 或 `map:arrived`；事件 handler 必须能观察到提交后的最终状态。
- `map:departed`：只在进入抽象旅行时发出（`method: 'travel'`，带 `route`，`occurredAt = startedAt`）。
- `map:arrived`：旅行完成（`method: 'travel'`、`reason: 'eta'`、`occurredAt = arriveAt`，带 `route`）；取消（`method: 'cancel'`、`from === origin === to`、`reason` 为调用方原因）；传送（`method: 'teleport'`、`reason` 为调用方语义原因）。
- 事件经 `map-system` 内部 outbox 串行 drain；handler 内重入调用 `startTravel` / `teleport` / `cancelTravel` 只入队，不递归发同种事件，不触发 same-tick 警告。
- 时停协调：`h-time-stop` 在冻结期调用 `pauseTravel`，恢复时调用 `resumeTravel`；冻结期间不产生 `map:arrived`，恢复后按原剩余时长继续。NPC 行为补算移动可延迟地图事件派发到行为宣告之后（先 `npc:behavior_started`，再 `map:departed` / `map:arrived`）。

### 7.5 消费者过滤表

| 消费者 | 事件/优先级 | 过滤 | 行为 |
|--------|-------------|------|------|
| `follow-system` | `map:arrived` -100 | 玩家 actor、`travel`/`teleport`、`from !== to` | 跟随者经 `map.teleport(reason:'follow')` 同步 |
| `dialogue-system` | `map:arrived` 0 | 玩家 actor、`method === 'travel'`、非时停 | 场景口上 + 附近角色 `character:greet` |
| `quest-system` | `map:arrived` 0 | 玩家 actor、`travel`/`teleport`、非时停 | `reach_location` objective + `checkAutoStart` |
| `random-event-system` | `map:arrived` 0 | 非时停、玩家 actor、`method === 'travel'` | 清挂起选项 + 玩家 `move` 事件 |
| `interaction-system` | `map:arrived` 100 | `method !== 'cancel'` | 到期待办 `processDue()` |
| `situation-awareness` | `map:arrived` 200 | actor/to 有效、`travel`/`teleport` | 观察到达地活动 + 排期知识显示 |
| `h-time-stop` | `map:arrived` 0 | 时停中、玩家 actor、`travel`/`teleport`、`from !== to` | 搬运目标经 `map.teleport(reason:'time_stop_carry')` 同步 |
| `npc-ai-system` | `map:arrived` 0 | 玩家 actor、`travel`/`teleport`、非时停 | 到达地 NPC 生成 |
| `ui/engine-ui-bridge` | `map:arrived` | 任意；玩家到达时用派生 `gameContext.location` 更新 store | 刷新在场角色/清选中 |

### 7.6 存读档恢复与旧档迁移

- `save-system.restoreFromSave` 在恢复角色/时间/玩家/gameState providers 之后、`game:load` 之前按 order 运行 restore hooks；`map-system` 的 hook（order 100）开头 `syncLocationEntities(catalog)`，再逐角色恢复位置/旅行，不发任何 `map:*` / 口上 / 任务事件。
- 合法未到期旅行保留（深拷贝 `route`，`current_location = null`）；已到期直接提交目的地——但 `travelPaused` 为真（时停冻结中读档）时，即使 `arriveAt <= now` 也保留为冻结的在途旅行，待恢复后再结算；非法路线/终点报 `errorReporter` 并按“原起点 → 合法家地点（最高权重） → 模组起始地点”修复。
- 旅行暂停状态由 game-state provider `map-travel-pause` 持久化（`{ paused, pausedAt }`），其 `restore` 不写地图暂停状态；`h-time-stop` provider 也只恢复自己的时停字段。两者都不在 provider 恢复阶段调用 `syncTravelPauseState`，因此结果与 provider 注册顺序无关。
- 唯一的读档暂停协调点是 `map-system` 的 restore hook `map-travel-pause-reconcile`（**order 50**，晚于全部 gameState providers、早于 `map-travel-recovery` order 100）：严格按以下优先级裁决一次并调用 `syncTravelPauseState`（只设状态、不移动任何 `startedAt`/`arriveAt`）：
  1. 若 `data.gameState['h-time-stop']` 存在且 `timeStopActive` 为 boolean，**该值权威**（时停拥有时间冻结权）：`true` → 暂停，`pausedAt` 取有效 `frozenTime` 的累计分钟，否则取存档当前时间；`false` → 未暂停。
  2. 否则若 `data.gameState['map-travel-pause']` 存在且 `paused` 为 boolean，使用该值；暂停时 `pausedAt` 取有效 `pausedAt`，否则取存档当前时间（保证无 h-time-stop 时手动 map 暂停仍可往返）。
  3. 否则设为未暂停（以存档当前时间为基准）。
  协调完成后才执行 `map-travel-recovery`，因此暂停中 `arriveAt <= now` 的冻结旅行仍按暂停态保留。
- 旧档中 `ai_behavior.type === 'move'` 且带 `move_path` / `move_final_target` 的未完成移动一次性安全取消到合法起点/原位置/fallback，清除旧字段并重置过期 wait；不将旧节点序列映射为新边。
- 离线角色无位置/旅行；普通 NPC 合法空位置保持 unplaced，玩家空位置按 `starting_location` 落位；非法非空位置报错并 fallback。

### 7.7 已移除 legacy

子计划 1 的 `legacy-api.ts` 临时旧 `map` API 门面、`projectLegacyLocations` 与 `mod.locations` 投影已全部删除，不存在兼容层。迁移读者请改用本表查询/规划/旅行 API：地点/目录用 `getPlace` / `getRegion` / `getNode*` / `listPlaces`，出边用 `listEdgesFrom`，布局用 `getLayoutForPlace`，移动用 `movePlayer` / `startTravel` / `teleport` / `cancelTravel`。`event` 方面只使用 `map:departed` / `map:arrived`。

## 8. 呈现、作者工具与文档生成

### 8.1 MapView 两态

- **有布局**：`getLayoutForPlace(placeId)` 返回布局且布局至少有一个可解析节点时，MapView 渲染视觉地图——节点名称/类型/标签一律经 `getPlace` 从目录读取（布局只提供坐标/尺寸/背景/缩放），布局连线只把点集渲染为合法 `<polyline>`，不产生拓扑。
- **无布局或布局为空**（无可解析节点）：按 `listEdgesFrom(placeId)` 渲染文本出口，目标名称来自 `getPlace`；可直达出口显示耗时，受阻出口显示 `blocked_message` / 障碍 `message` 文本，没有消息时显示固定文案 `暂不可通行`；需绕行出口显示绕行耗时且不可点击。
- 玩家可见 UI（视觉与文本两种模式）绝不展示 `condition` / `access_condition` 表达式或无障碍条件原文；完整条件只允许出现在 `docs/generated/map/route-diagnostics.md` 与 `map:route` 开发者输出。
- 节点点击与文本出口点击统一走 `map.movePlayer`；移动失败（`result.ok !== true` 或异常）只写固定文案 `无法到达该地点`。`parent` / `children` 只表达包含关系，不生成出口或推断可达性。
- 连线不变量：`presentLayout` 只保留两端都解析到 `PresentedLayout.nodes` 的连线；MapView 仅按连线自身 zoom 过滤，不做额外端点猜测。
- 宿主契约：默认（`MapLayout` / 核心 `map` 模式）的 MapView 在关闭或移动成功后调用 `gameContext.exitMode()`；`embedded`（`LogEntryBody` 日志/全屏输出中的 interactive map 条目）只 emit `close`，由所属外壳消费条目（`consume` → `gameStore.markLogConsumed`），绝不弹出核心模式栈。

### 8.2 `move` 指令与日志

- 当前地点有布局时进入 interactive `map` 模式，由 `MapView` 渲染视觉地图。
- 无布局时写入 interactive `map` 日志条目（`narrativeLog.write(..., 'map', 'map-system', true, { locationId })`），由 `LogEntryBody` → 嵌入 MapView 渲染文本模式；关闭或移动成功消费该条目后回退为其文本，历史只读条目退化为普通文本。

### 8.3 地图工作台（Map Studio）

- 权威工具是 **Map Studio**：`tools/map-studio/`（Vue 3 + Pinia 独立前端）与 `scripts/map-studio/`（Node 服务，默认用 Vite 程序化生产构建并静态托管 `tools/map-studio/dist`；`--dev` 可选 Vite 中间件开发模式，HMR 绑定同一 HTTP 端口）；详细使用、安全模型、API 与限制见 [`tools/map-studio/README.md`](../tools/map-studio/README.md)。
- 启动命令：`npm run map:studio`（默认生产静态模式并打开浏览器；可加 `--no-open`、`--port <n>`、`--root <模组数据根目录>`、`--dev`；前端目录 `studioRoot` 由服务模块位置解析到仓库 `tools/map-studio`，与 `--root` 模组数据根解耦）。服务仅绑定 `127.0.0.1`，访问令牌注入页面 meta，不打印到 URL/终端；预览令牌 10 分钟有效且一次性，写入前备份原文件到系统临时目录并在同目录临时文件 fsync + rename，冲突返回 409 并列出冲突文件。
- 读写范围仅限当前模组 `maps/places/*.toml`、`maps/regions/*.toml`、`maps/edges/*.toml`、`maps/layout/*.toml`；所有操作先经预览（差异、诊断、影响与清理建议），影响确认后人工最终确认才写入；不修改 `meta.toml`、角色或定义文件。旧版 `maps/layout/*.json` 只读展示并产生诊断，不写回、不迁移。
- 校验直接调用正式 `compileMap`（`src/plugins/map-system/compile.ts`）、`validateNavigationConditionSyntax` / `validateNavigationCondition`（`src/plugins/map-system/conditions.ts`）、`validateMapConditions` 与 `validateMapPlaceReferenceData`（`src/plugins/map-system/validate.ts`），不复制第二套 schema/条件/引用规则；未知条件字段与未注册前提报 error 并带文件、路径、原因与修复建议，且覆盖未经过的边。无头校验的注册/清理与免责声明见 §4。
- 布局模型只含背景、缩放层级、节点（place/坐标/尺寸/zoom）与连线（edge/点集/zoom）；`points` 输出为单行内联表数组，数值使用 `safeNumber` 规范化；布局仍只贡献视觉坐标，不贡献拓扑。删除节点/边时布局引用作为影响列出，清理以显式 `update_layout` 清理操作完成。
- 布局快照同步与游戏内图形地图呈现：游戏 `presentLayout` 只绘制 `layout.nodes` 中的节点与 `layout.links` 中列出的连线（`edge` 须为真实编译边 ID：双向为展开后的 `:forward` / `:reverse`，单向为声明 ID 本身）。为此 Map Studio 在用户通过**保存入口**（顶栏「预览并保存」、「保存视觉位置」或 `Ctrl+S`）发起预览前，自动执行一次 `syncScopeLayoutLinks()` 同步当前作用域的布局节点与连线：把队列中尚未落盘的 `upsert_place` / `upsert_edge_declaration` / `delete_node` / `delete_edge_declaration` 也计入有效节点与连线（新增无位置节点用拓扑布局在已有节点锚点旁计算位置，连线 `points` 取最终节点盒边框交点，清理已删节点/旧残线），通过**原地合并进已有同 `targetFile` `update_layout`（或必要时正式入队一条）**进入操作队列：幂等不重复、不打乱用户撤销目标、与 `operations` 完全一致使 apply 成功后队列正常清零、可撤销。低层 `buildPreview` / `buildVisualPreview` 与 AI「加入操作栈并预览」保持纯净不改队列。世界作用域只同步 `real` 干线（不含密道）。子图作用域 `targetFile` 不会指向 `world.toml`。
- 游戏 `getLayoutForPlace(placeId)` 在 `nodes` 包含该 place 的候选布局中**优先选 `nodes.length` 最小（最局部）的子图布局**，节点数相同再按 `id` 字典序，避免 `world` 世界全图覆盖燕京等局部子图；没有匹配布局时回退为按真实 `edge` 生成的文字地图（新增地点与连线自动出现）。
- 集成路线试算（`/api/studio/route` 复用同一 `routeService` / `diagnoseRoute` 服务，见 §8.5）与 AI 辅助：生成含原始文件、规则与 schema 的任务包，解析整段 JSON 或唯一 ```` ```json ```` 代码块；AI 模式禁止 `delete_node` 与任何确认/级联/权限字段，解析结果不携带确认标记、不直接写盘，仍走人工预览与确认流程。
- 验证命令：`npm run typecheck:map-studio`、`npm run test:map-studio`、`npm run lint:map-studio`、`npm run build:map-studio`。

### 8.4 文档生成

- `npm run gen:map-docs` 从各模组 TOML 生成 `docs/generated/map/world-overview.md`、`regions.md`、`hierarchy.md`、`route-diagnostics.md`；`collectModMaps` 在编译诊断后追加正式 `validateMapPremises` 诊断，因此 `gen:map-docs` 与 `npm run check:map-docs` 都会拒绝未注册前提（含不经过的边）。`check:map-docs` 检查生成文件缺失/过期与 error（缺失、内容差异或存在 error 诊断返回退出码 1，容忍 checkout 的 CRLF 但拒绝内容差异）。
- 生成物位于 `docs/generated/map/`，**生成，勿手改**；修改地图数据或文档生成逻辑后必须重新生成并校验再提交。生成遍历使用码点比较器、UTF-8 + LF、结尾单个换行、逻辑 `/` 路径，支持中文目录/ID/名称。

### 8.5 开发者路线诊断（`map:route`）

```bash
npm run map:route -- --mod <模组> --from <起点place> --to <目标place|region> \
  [--actor player] [--at 480] [--traveler <json>] [--player <json>]
```

- 选项同时支持 `--key value` 与 `--key=value`；`--actor` 默认 `player`，`--at` 默认累计 `480` 分钟（非负整数）；`--traveler` / `--player` 为 JSON 对象或 `null`，`--traveler` 缺省时使用 `id = actorId`、空 `base` / `talents` / `abilities`、`current_location = null` 的静态旅行者。`--mod` 缺省取按码点排序的首个有地图数据的模组。
- 路线诊断通过正式编译产物 `CompiledMap` 与 `planRoute` / `conditionEngine.evaluate` 计算，不修改地图、导航或旅行状态，也不接入玩家 UI。
- 成功输出起止与目标名称、actor/时刻、目的地、总耗时，以及每段的 `edgeId`、起止名称、耗时、完整 `condition` 与 `blocked_message`；失败输出 `reason`（`invalid_origin` / `invalid_target` / `no_route`）以及去重后的障碍边 `edgeId`、目标名称、完整失败条件与 `blocked_message` 提示。
- 退出码：`0` 可达；`1` 模组地图不存在、存在编译/前提校验 error 或路线失败（不可达）；`2` 参数缺失/未知/取值非法（含非法 `--at` 与非法 JSON）。路线计算前先拒绝全部编译与未注册前提诊断（含路线不经过的边），报告文件、TOML 路径、原因与修复建议。
- 仅供开发者排查，玩家可见界面不输出此诊断文本或条件表达式。
- Map Studio 复用同一路线诊断服务：`/api/studio/route` 调用 `routeService`（内部加载最新工作区并调用 `diagnoseRoute`），界面提供路线试算面板、失败障碍与点击通道定位高亮；不写盘、不修改旅行状态。
- Map Studio 相关命令：`npm run map:studio`、`npm run typecheck:map-studio`、`npm run test:map-studio`、`npm run lint:map-studio`、`npm run build:map-studio`。

### 8.6 导航性能基准（`npm run benchmark:map`）

- 运行 `npm run benchmark:map` 执行 `scripts/benchmark-map-navigation.mjs`，对当前地图数据（或脚本参数指定的模组/场景）测量 `planRoute` 在典型批量查询下的耗时与结果稳定性，用于路线规划优化（代价上限截断、延迟条件求值等）的回归对比。
- 基准只读调用正式 `compileMap` / `planRoute` / 条件求值，不修改游戏状态、不驱动事件，也不属于运行时依赖；CI 门禁仍是单测/类型检查/边界与 API 契约检查。

## 9. 回归守卫

`src/plugins/map-system/content-validation.test.ts`：

- 用 `import.meta.glob('/mods/**/maps/**/*.toml')` 按 mod 分组，对每个 mod 调 `compileMap`（带 `validateNavigationCondition` 条件校验），断言编译 error 诊断为 0，并调正式延迟校验 `validateMapConditions`（带 `conditionEngine.getRegisteredPremiseIds()`）断言无未注册条件字段/前提错误，且至少有一个 place；另有合成用例证明 `premise(MISSING)` 会被该门禁拒绝。
- 额外锁定 `test-mod` 的六个地点、`town_area.default_entry = town_square` 与 `town_square_tavern:reverse`（`tavern → town_square`，`timeCost = 5`）。
- 修改地图 schema、test-mod 地图数据或条件规则后必须运行该测试；若真实 mod 数据出现 error 应修复数据，不放宽断言。
