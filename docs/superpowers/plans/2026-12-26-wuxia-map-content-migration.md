# 武侠地图内容迁移（子计划 4）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `era武侠资料/地点/地点.md` 与元设计中的地点蓝图按统一裁决迁入 `mods/武侠/maps/{places,regions,edges}/*.toml`：先完成洛阳/长安/华山派垂直切片与校验底座，再分批迁移世界主干、门派、势力、内部地点、三级房间，最后接入权限、隐藏与密道连接并做全图路线审计。

**Architecture:** 本计划只写内容数据与内容测试，不改引擎/schema/算法/UI。`parent` 仅表达归属；所有可通行性来自带稳定 `id` 的显式 `[[edges]]`。有内部的节点建模为 `region`（`default_entry` 指向归属它的 `place`）；无内部的主图入口建模为单个 `place`；三级嵌套地点用 host 到 room 的显式 5 分钟边表达。每个区域一份 `places/<slug>.toml`、需要时一份 `regions/<slug>.toml` 与 `edges/<slug>.toml`；跨区主干边按批次放在明确的 trunk 文件里。TOML 是唯一事实来源，Mermaid/层级文档由子计划 3 的生成器从 TOML 生成，本计划不手写、不修改生成物。

**Tech Stack:** TypeScript、Vitest、TOML、`map-system/compile`、`map-system/conditions`、`map-system/navigation`（均来自子计划 1；运行时行为来自子计划 2）。

**Spec:** `docs/superpowers/specs/2026-12-26-map-location-navigation-design.md`
**Predecessor（按完成顺序）:** 子计划 1 `docs/superpowers/plans/2026-12-26-location-graph-navigation.md`；子计划 2 `docs/superpowers/plans/2026-12-26-abstract-movement-integration.md`；子计划 3（作者工具与 Mermaid/层级文档生成器）。开工时三者的测试必须全绿。

**Blueprint:** `C:\Users\d\Documents\era武侠资料\地点\地点.md`（唯一拓扑蓝本；下文行号均指该文件）；`C:\Users\d\Documents\era武侠资料\（不需做仅参考）元设计的思路.md` 的地点设计段仅作语义参考。

## Global Constraints

- 只创建/修改 `mods/武侠/maps/**` 下的 TOML、测试与测试 helper（以及本计划可明确列出的删除项），并仅在 Task 1 将 `mods/武侠/meta.toml` 的 `starting_location` 设为 `luoyang`，确保玩家初始位置有效。除此之外不改 `src/`（经控制器单独批准修正错误校验假设的 `src/core/mod-validate.test.ts` 除外）、其他 `mods/武侠/meta.toml` 字段、角色数据、插件、文档生成器；不新增插件、指令、天赋、势力数据、AI 工种/娱乐类型或条件字段名。地点功能性后期由副职系统对接，本计划不得为地图预填 `ai-work.toml`、`ai-entertainment.toml` 或任何副职/功能占位定义。
- TOML 只放在 `mods/武侠/maps/places/`、`regions/`、`edges/`；不新建 `layout/` 内容，不写旧 `maps/locations/*.toml` 或 `maps/graph/*.toml`。
- 一个区域/地点一个文件：`places/<slug>.toml`；有区域实体时 `regions/<slug>.toml`；区域内边 `edges/<slug>.toml`；跨区域主干边只放在本计划指定的 trunk 文件。同一 ID 只在唯一文件声明一次。
- `parent` 只表达包含关系，绝不产生通道；`region` 不能作为边端点，也不能成为 `current_location`；每个 `region.default_entry` 必须是归属该 region 的 `place`（其 `parent` 链经过该 region）。
- 所有可通行连接都写成显式 `[[edges]]`；`id` 全局唯一、稳定小写 ASCII；双向简写 `bidirectional = true`（展开为 `:forward` / `:reverse`）；每条边显式写 `time_cost`（非负整数），不依赖默认值。
- 边方向与 ID 统一由排序决定：每条双向边取两个 place id 的 ASCII 字典序，`from = min(a, b)`、`to = max(a, b)`；`:forward` 是 `from→to`，`:reverse` 是 `to→from`。**原图边** `id = "edge_<from>_<to>"`；**CURATED_CONNECTION 人工补边** `id = "curated_<from>_<to>"` 且只写在 `edges/curated_*.toml`。测试一律通过 `test-helpers.ts` 的 `routeLeg(from, to, timeCost, curated = false)` 与 `curatedEdgeBases(map)` 生成/审计 legs，不手写拼接前后缀。
- 时间成本硬约定：简单父子/三级 host 与嵌套 room/城市中心与直属子地点/正房浴池类附属小空间 = `5`；门派/势力内部 mermaid 与文字单链的相邻地点、内部网络补边 = `15`；涉及道路 place 的主干边 = `30`；两个普通 place（城市/山/湖/无内部入口）之间的主干边 = `120`；Task 6 的密道/捷径 = `15`。
- ID 使用小写英文/无声调拼音 `^[a-z][a-z0-9_]*$`，`place.id` 以所属区域前缀开头（表见“Top-level ID 映射”与各 Task 卡片）；显示名保留蓝图中文。`type` 与 `tags` 只用小写 ASCII 标识符（如 `city`、`mountain_trail`、`sect_entrance`、`shared`、`relic`），不写中文或空格。
- 全部保留、显式连接：除蓝本自身明确未决/暂不做的 `天门`（“要做吗？”）与 `辽国`（“暂不做”）外，蓝本中所有已声明地点（含无连线、孤立节点、括号内隐藏项、城市缩进子项、三级子项）都必须创建为 `place` 并接入显式边；不得静默删除。原图边（mermaid `<-->`、无歧义文字单链、第二张一级图主干、快速传送明示捷径）与人工补边分组：凡蓝本没有直接给出连接的地方，连接一律写成 `curated_` 前缀的 CURATED_CONNECTION 边，必须列入本计划“CURATED_CONNECTION 策划补边清单”并写明 parent、连接对、time_cost、权限/标签与理由；tests 必须能用 `edge_` / `curated_` 前缀把两类区分。任何提交时 `compileWuxiaMap()` 必须是 **0 error 且 0 warning**（因此不允许零关联边的 place）。
- 条件只使用子计划 1 校验通过的字段：`traveler.id`、`traveler.factions.<faction>`、`traveler.talents.<talent>`、`traveler.base.<attr>`、`origin/destination.{id,name,type,parent,tags.<tag>}`、`game.time.{minute,hour,day,month,year}`、`player.*`。本计划只新增 `traveler.id` 与 `traveler.factions.<slug>` 两类条件；不发明术数、断龙石、解锁变量等字段。
- 权限约定：具名权限用 `traveler.id == "<pinyin_lower>"` 的 OR 链；势力私有/势力地牢用 `traveler.factions.<slug> != false`，接受该势力的任意有效 rank，不虚构 `member` 等级。只放在 `places` 的 `access_condition`（所有入口统一检查）；路由测试用 helper 里的合成 traveler，不改角色数据。
- 所有边在本计划内容中均为双向（蓝本无任何单向箭头；Task 6 也断言不存在未成对的定向边）。不为了“测试有向边”伪造内容。
- Mermaid/地点层级文档由子计划 3 的生成器消费上述 TOML 产出；本计划不手写 Mermaid、不手改生成文档。执行新批次后可运行子计划 3 已提供的生成/校验命令确认可生成，但不得把生成物当事实来源回写 TOML。
- 每个 Task 独立提交；提交前必须跑该 Task 列出的 `npx vitest run ...` 与 `npm run typecheck`，全部通过才提交。提交信息使用各 Task 末尾给定文本。

---

## 蓝本审计与统一裁决（写任何 TOML 前必读）

### A. 蓝本断裂/未连边声明、保留清单与排除项（全部保留并补显式边）

蓝本中所有“已声明但无连线/孤立节点/括号隐藏项/城市缩进子项/顿号分叉”的地点均**保留**并按表补 `curated_` 显式边；无权限信息的不发明条件，具名权限在创建 place 的同一 Task 直接写 `access_condition`。唯一不创建的是蓝本自身明确未决/暂不做的 `天门` 与 `辽国`（见末行）。

| 蓝本位置 | 保留地点（ID/显示名/parent/tags） | CURATED_CONNECTION 连接（cost） | 权限/条件 | 所属 Task / 文件与理由 |
|---|---|---|---|---|
| 华山·`弟子寝房`（720 行）与华山 mermaid 孤立节点 `C`（741 行） | `huashan_dizi_dorm` 弟子寝房；parent `huashan_region`；tags `["huashan","dorm","faction_qi"]` | `huashan_training_ground ↔ huashan_dizi_dorm`（15） | 无 | Task 1 `edges/curated_slice.toml`；原 mermaid 孤立，按“气宗弟子日常区”挂练武场，门派内部 15，不接 region/default |
| 曼陀山庄·`浴池`（999 行）与 mermaid 孤立 `K`（1015 行） | `mantuo_bathhouse` 浴池；parent `mantuo_main_room`（正房）；tags `["mantuo","bath","private"]` | `mantuo_main_room ↔ mantuo_bathhouse`（5） | 无 | Task 5 `edges/curated_factions.toml`；浴池是正房内院私密附属小空间，按三级附属挂正房，5 分钟，不接 region/default |
| 铁掌帮（1141-1147 行，全部 5 地点） | `tiezhang_peak` 铁掌峰（default，parent `tiezhang_region`）；`tiezhang_hall` 铁掌帮大堂、`tiezhang_residence` 居所、`tiezhang_prison` 囚牢、`tiezhang_cave` 山洞（均 parent `tiezhang_region`） | `tiezhang_peak ↔ tiezhang_hall`（15）；`tiezhang_hall ↔ tiezhang_residence`（15）；`tiezhang_hall ↔ tiezhang_prison`（15）；`tiezhang_peak ↔ tiezhang_cave`（15） | 无 | Task 4 `edges/curated_south_sects.toml`；蓝本无内部图；铁掌峰为帮派入口，大堂为主建筑枢纽，居所/囚牢附于大堂，山洞开在峰侧，不机械全连默认或 region |
| 蒙古（1030-1035 行，默认点+悬崖+其余 3 地点） | `menggu_desert` 大漠（default，parent `menggu_region`）；`menggu_cliff` 悬崖（parent `menggu_desert`，tags `["menggu","third_level","cliff"]`）；`menggu_dwellings` 民居、`menggu_noble_yurt` 贵族蒙古包、`menggu_khan_tent` 蒙古大帐（均 parent `menggu_region`） | `menggu_desert ↔ menggu_cliff`（5）；`menggu_desert ↔ menggu_dwellings`（15）；`menggu_dwellings ↔ menggu_noble_yurt`（15）；`menggu_noble_yurt ↔ menggu_khan_tent`（15） | 无 | Task 5 `edges/curated_factions.toml`；悬崖按蓝本缩进作大漠三级子项 5；聚落按大漠→民居→贵族蒙古包→蒙古大帐逐渐深入，15 分钟，不全部挂默认入口 |
| 密宗（635-641 行，静室/僧舍） | `mizong_jingshi` 静室、`mizong_sengshe` 僧舍；均 parent `mizong_region` | `mizong_gongdengyou ↔ mizong_jingshi`（15）；`mizong_gongdengyou ↔ mizong_sengshe`（15） | 无 | Task 4 `edges/curated_south_sects.toml`；蓝本 `供灯油处-静室、僧舍` 的顿号分叉有歧义，按二者皆由供灯油处进入处理，门派内部 15 |
| 无量山·山谷/琅嬛福地（361-362 行） | `wuliang_valley` 无量山山谷；parent `wuliang_mountain`；`wuliang_langhuan_fudi` 琅嬛福地；parent `wuliang_valley`；tags `["wuliang","relic","hidden"]` | `wuliang_mountain ↔ wuliang_valley`（5）；`wuliang_valley ↔ wuliang_langhuan_fudi`（5） | 琅嬛福地 `access_condition = 'traveler.id == "li_canghai" || traveler.id == "wu_yazi" || traveler.id == "li_qiushui" || traveler.id == "ding_chunqiu"'`（362 行） | Task 5 `places/wuliang.toml` + `edges/curated_factions.toml`；山谷为无量山自然子地点 5；福地为谷中三级私密点 5 |
| 擂鼓山·天聋地哑谷/茅屋（371-373 行） | `leigushan_tianlong_diyagu` 天聋地哑谷、`leigushan_maowu` 茅屋；均 parent `leigushan`；茅屋 tags `["leigushan","residence","hidden"]` | `leigushan ↔ leigushan_tianlong_diyagu`（5）；`leigushan_tianlong_diyagu ↔ leigushan_maowu`（5） | 茅屋 `access_condition = 'traveler.id == "wu_yazi" || traveler.id == "su_xinghe"'`（373 行） | Task 3 `places/leigushan.toml` + `edges/curated_north_sects.toml`；天聋地哑谷为第一子地点 5，茅屋在谷中由谷进入 5；二者 parent 仍按蓝本平级挂擂鼓山 |
| 襄阳·`襄阳城外-（剑冢：隐藏→武藏）`（402-403 行） | `xiangyang_outskirts` 襄阳城外（parent `xiangyang`）；`xiangyang_sword_tomb` 剑冢（parent `xiangyang_outskirts`，tags `["hidden","relic"]`） | `xiangyang ↔ xiangyang_outskirts`（5）；`xiangyang_outskirts ↔ xiangyang_sword_tomb`（5） | 无（蓝本无权限名单，不发明条件） | Task 2 `edges/curated_trunk.toml`；襄阳城外为城市直属子地点，剑冢为城外隐藏三级点，5 分钟 |
| 姑苏·`嘉兴-铁枪庙`（419-421 行） | `gusu_jiaxing` 嘉兴（parent `gusu`）；`gusu_jiaxing_tieqiang_temple` 铁枪庙（parent `gusu_jiaxing`，tags `["third_level","temple"]`） | `gusu ↔ gusu_jiaxing`（5）；`gusu_jiaxing ↔ gusu_jiaxing_tieqiang_temple`（5） | 无 | Task 2 `edges/curated_trunk.toml`；歧义连字符城市 bullet 按“嘉兴为姑苏子城镇、铁枪庙在嘉兴内”的三级空间处理，5 分钟 |
| 丐帮（457 行“只在洛阳有丐帮总舵”） | `luoyang_gaibang_hq` 丐帮总舵；parent `luoyang`；tags `["city_child","gaibang","sect_hq"]` | `luoyang ↔ luoyang_gaibang_hq`（5） | 无 | Task 1 `edges/curated_slice.toml`；无主图节点/默认点/内部图，作为洛阳直属总舵 5 分钟连接，不建空 region |
| 燕京城外下 `完颜府`（435 行） | `yanjing_wanyan_mansion` 完颜府（parent `yanjing_outskirts`，tags `["third_level","yanjing"]`） | `yanjing_outskirts ↔ yanjing_wanyan_mansion`（5） | 无 | Task 5 `edges/curated_factions.toml`；蓝本三级缩进项 5 分钟 |
| 无量剑派三级子项（364-366 行） | `wuliang_sword_sect` 无量剑派（parent `wuliang_mountain`）；`wuliang_sword_sect_yubi` 无量玉壁、`wuliang_sword_sect_jianhu` 剑湖、`wuliang_sword_sect_jianhugong` 剑湖宫（均 parent `wuliang_sword_sect`） | `wuliang_sword_sect ↔` 三房间各 1 条（各 5） | 无 | Task 5 `edges/curated_factions.toml`；蓝本缩进三级子空间，host-room 5 分钟 |
| 城市/领地直属子地点（洛阳、襄阳、衡阳、荆州、山东、燕京、长白山、福州、扬州、姑苏、杭州） | 各城市 place 的直接子 place（洛阳 `luoyang_lvzhu_lane`/`luoyang_jindao_mansion`/`luoyang_gaibang_hq`；襄阳、姑苏含剑冢/嘉兴/铁枪庙；其余见 CURATED 表） | 城市 place ↔ 每个直属子地点各 1 条（各 5） | 无 | Task 1（洛阳）与 Task 2（其余）的 `edges/curated_*.toml`；蓝本只用缩进列出城市子地点，无内部边图；按城市中心到直属子地点的简单父子空间补 5 分钟，不接 region |
| 无量山 `天门（要做吗？）`（367 行） | **不创建**（蓝本自身未决） | 无 | 无 | 蓝本问号未决项，非断边丢弃；最终审计断言无名为“天门”的 place |
| 灵州 `辽国（暂不做…）`（439-440 行） | **不创建**（蓝本自身写明暂不做） | 无 | 无 | 蓝本暂不做项，非断边丢弃；最终审计断言无名为“辽国”的 place |

### B. 命名冲突与规范名

| 冲突/风险 | 规范裁决 |
|---|---|
| `思过崖后洞`（列表 722 行） vs `思过崖石洞`（mermaid 749 行、注 733 行） | 规范显示名 `思过崖石洞`，ID `huashan_sword_cliff_cave`；不使用“后洞”建 ID/名称 |
| `终南后山`（列表 596 行、快速传送 1305 行） vs `全真后山`（mermaid 613 行） | 规范显示名 `终南后山`，ID `quanzhen_back_mountain`；`全真后山` 不入 TOML |
| 主图节点 `古墓`（N44） vs 章节 `古墓派`（817 行） | region 名 `古墓派`，ID `gumu_region`，default `gumu_gate`（墓门） |
| 主图节点 `雪山派`（N40） vs 章节 `凌霄城（雪山派）`（780 行） | region 名 `雪山派`，ID `xueshan_region`，tags 含 `xueshan`、`lingxiao`；`凌霄城` 作为别名只出现在审计说明，不另建地点 |
| 恒山派 vs 衡山派同音 | 恒山派 `hengshan_north_region`（前缀 `hengshan_north_`）；衡山派 `hengshan_south_region`（前缀 `hengshan_south_`） |
| 华山主图节点 B 与章节“没有华山这个山类的大地点”（712 行） | B 直接映射 region `huashan_region`（名 华山派），default `huashan_trail`；不建“华山”山类 place |
| `无量剑派` 既是无量山 bullet 又是主图 N17 | 只建一个 place `wuliang_sword_sect`（parent `wuliang_mountain`），主图边 N1-N17 同时是显式通道 |
| 重名显示名（练武场出现在华山/缥缈峰；山门出现在多个门派；厨房/海滨等） | ID 一律带区域前缀；中文显示名保持蓝图原名，允许跨区域重名 |
| `金刀王府`（地点.md 397 行） | 采用 `金刀王府`，ID `luoyang_jindao_mansion`；不采用其他资料里的异名 |
| 华山 mermaid 多出的 `华山之巅`、`落雁峰` | 虽未出现在华山 bullet 列表，但被 mermaid 边引用；二者迁入，显示名取 mermaid，ID `huashan_zhidian` / `huashan_luoyan_peak` |
| 主图节点 `全真教` vs 快速传送文字 `全真` | 规范名 `全真教` |
| `无量山琅嬛福地` 与 `曼陀山庄琅嬛玉洞` | 不同地点：福地 `wuliang_langhuan_fudi`（parent `wuliang_valley`）；玉洞 `mantuo_langhuan_cave`（曼陀山庄 mermaid 节点） |
| `华山弟子寝房` vs `绝情谷弟子睡房` / `嵩山派与泰山派弟子居` | 不同区域各自保留原名与前缀 ID：`huashan_dizi_dorm`、`jueqing_*` 睡房、`songshan_pai_*` 弟子居、`taishan_*` 弟子居；不合并 |

### C. 抽象节点途经问题与裁决

1. 旧蓝图把门派/势力画成一级抽象节点，到达时零距离跳默认入口、途经时不跳（元设计 584-590 行）。新设计不允许 `region` 作边端点，也不允许 `parent` 产生通道，因此**所有主图边的主图端点按如下规则改写**：普通节点 → 其 place；有内部区域的节点 → 该 region 的 `default_entry` place；无内部单点门派/势力 → 该唯一 place。没有任何“形式一级节点”或零成本跳转边。
2. 途经语义：目标为 region 时由导航解析到 `default_entry`；途经该 place 的路线只是普通 Dijkstra 路线，中间节点不触发到达/占地/事件。例如主图 `衡阳—药王庄—成都` 变为 `衡阳↔yaowang_garden(花圃)↔成都`；`洛阳—华山—长安` 在切片中保留 `洛阳↔长安` 直达边，且另有 `洛阳↔huashan_trail`、`长安↔huashan_trail`，走华山只是候选路径，不强制进入。
3. 无内部细节的门派/势力节点（如 天龙寺、大理段氏、飞马镖局、光明顶、白驼山庄等）**建成单个 place**，不建只有一个空默认点的假 region；有内部 mermaid/文字链/默认点的 27 个区域建成 `region`（含蒙古、铁掌帮）。`丐帮总舵` 只是洛阳直属 place，不建丐帮 region。
4. 药王庄、少林寺等同时连多个一级地点的区域：主图边直接连到其 `default_entry` place（如 药王庄↔衡阳、药王庄↔成都 都落 `yaowang_garden`）。严禁通过 parent 推断这些连接；蓝本未给边的内部/子地点关系另由 CURATED_CONNECTION 显式补边，不用 parent 替代。
5. 三级/附属空间与城市子地点（蓝图 3-4 行说明三级为二级派生，364-366/435/1032 行用缩进；城市/领地 bullet 仅有归属无内部图）：新设计去掉隐式派生，统一写成显式 `curated_` 双向边。简单父子/三级 host-room/城市中心到直属子地点/正房浴池 = 5 分钟，势力内部网络 = 15 分钟；每条均列入 CURATED_CONNECTION 表，不建 region 端点、不机械挂默认入口。

### D. 两张一级图的差异

- 第一张 `一级核心地点`（19-92 行）与第二张 `一级地点（带门派地点和势力地点）`（100-354 行）不是同一张图；且第一张的 `N3` 是“荆州”，第二张的 `N3` 是“武当派”，`荆州` 改成了 `N54`。**只以第二张图的节点/边为准**；导入/测试不使用第一张图的字母编号。
- 只出现在第一张图的 9 条边（`长安↔成都`、`成都↔大理`、`雁门关↔燕京`、`洛阳↔燕京`、`雁门关↔蒙古`、`长安↔灵州`、`大理↔西藏`、`长安↔青海`、`成都↔武当派`）**不直接建边**：第二张图已用道路节点/新连接替代（蜀道、清溪道、太行道、雁门古道、灵州道、茶马古道、唐蕃古道、襄阳↔武当派）；连通性由 Task 2/3 的路线测试验证。
- 第二张图共 109 条 `<-->`：54 条涉及门派/势力节点（按 Task 3/4/5 归属落到各批次 trunk 文件），55 条普通—普通边中 5 条属 Task 1（A-B、B-C、C-A、C-N60、N60-G），另 3 条含蒙古 T（Q-T、T-S、N64-T）归 Task 5，Task 2 建剩余 47 条（列表见 Task 2）。350-354 行的游离 `mermaid-flow:pos` 注释是噪声，忽略。

### E. 特殊条件与动态语义

| 蓝本要求 | 可否用现有字段表达 | 裁决 |
|---|---|---|
| 思过崖石洞：风清扬、令狐冲权限（722 行） | 可 | `access_condition = 'traveler.id == "fengqingyang" || traveler.id == "linghuchong"'`，Task 1 随切片落地 |
| 无量山琅嬛福地：李沧海、无崖子、李秋水、丁春秋权限（362 行） | 可 | `access_condition = 'traveler.id == "li_canghai" || traveler.id == "wu_yazi" || traveler.id == "li_qiushui" || traveler.id == "ding_chunqiu"'`，Task 5 创建 `wuliang_langhuan_fudi` 时同步落地 |
| 擂鼓山茅屋：无崖子、苏星河权限（373 行） | 可 | `access_condition = 'traveler.id == "wu_yazi" || traveler.id == "su_xinghe"'`，Task 3 创建 `leigushan_maowu` 时同步落地 |
| 琅嬛玉洞：李秋水、丁春秋、李青萝、王语嫣权限（1001 行） | 可 | `access_condition = 'traveler.id == "li_qiushui" || traveler.id == "ding_chunqiu" || traveler.id == "li_qingluo" || traveler.id == "wang_yuyan"'`，Task 6 加入 `mantuo_langhuan_cave` |
| 古墓派：隐藏→势力私有（817 行） | 可（faction） | Task 6 给 `gumu_gate` 与 `gumu_coffin_chamber` 加 `access_condition = 'traveler.factions.gumu != false'` |
| 灵鹫宫石壁：未解锁→势力私有（1091 行） | 可（faction） | Task 6 给 `piaomiao_lingjiu_cliff` 加 `access_condition = 'traveler.factions.lingjiu != false'` |
| 梅庄地牢：未解锁→势力（1046 行） | 可（faction） | Task 6 给 `meizhuang_dungeon` 加 `access_condition = 'traveler.factions.meizhuang != false'` |
| 古墓密道：终南后山-古墓派；后山小溪-空棺石室（1305-1306、819-821 行） | 可 | Task 6 `edges/special.toml` 建双向 15 分钟捷径；墓门/空棺石室的 faction `access_condition` 自动阻止非成员进入，成员可进出 |
| 嵩山派·左冷禅居密道传送（855、1309 行） | 可（无权限声明） | Task 6 `edges/special.toml` 建 `左冷禅居↔嵩山` 双向 15 分钟密道，不设条件 |
| 古墓入口墓道：断龙石放下后不可通行（819 行） | 否（无状态字段） | 不发明字段；Task 3 保留 `墓门↔入口墓道↔起居室` 普通内部边，动态断龙石记录为 `NO_MAPPED_CONDITION` 审计项 |
| 桃花岛按条件才能去 / 桃林有术数条件（555、560 行） | 否（无术数字段） | 不发明术数字段；Task 4 按 mermaid 建全部双向边，条件需求记录为 `NO_MAPPED_CONDITION` |
| 襄阳剑冢（403 行）、姑苏嘉兴/铁枪庙（420 行）、金蛇秘洞（727 行）等“隐藏/未解锁”无权限名单 | 无可表达权限 | 不发明条件；全部按 CURATED/原图边正常迁移，剑冢/铁枪庙 tags 标 `hidden`/`temple`；记录为 `NO_MAPPED_CONDITION` |
| 华山气宗/剑宗/隐宗归属（729-734 行） | 无 faction 数据 | 不写通行条件；只在相关 place 的 `tags` 标 `faction_qi`/`faction_jian`/`faction_yin` 记录归属，不阻挡普通访问 |
| 单向连接 | 蓝本无任何单向声明 | 全部边用 `bidirectional = true`；Task 6 断言所有边 ID 均以 `:forward`/`:reverse` 成对结尾，不伪造单向边 |

### F. 原图边 vs CURATED_CONNECTION 分组规则

- **原图边（`edge_<min>_<max>`）**：仅指蓝本显式给出的连接——第二张一级图 109 条 `<-->`（端点按 C.1 解析到 place/default_entry）、门派/势力 mermaid 的全部 `<-->`、文字单链 `A-B-C` 的无歧义线性边、Task 6 由快速传送行明示的 3 条捷径（终南后山↔墓门、空棺石室↔后山小溪、左冷禅居↔嵩山）。这些写在各区域 `edges/<slug>.toml`、`edges/trunk_*.toml`、`edges/world_trunk.toml`、`edges/special.toml`。
- **人工补边（`curated_<min>_<max>`）**：仅指蓝本没有直接给出连接的补边（无连线地点、城市缩进子地点、三级嵌套、顿号歧义分叉、附属空间），只写在各 Task 的 `edges/curated_*.toml`。每条都必须在下面的 CURATED_CONNECTION 清单出现，测试通过 `curatedEdgeBases(map)` 与 `routeLeg(..., true)` 区分。全部 `bidirectional = true`、显式 `time_cost`（5 或 15）。
- **不伪造**：不新增单向边、不从 parent 推导通行、不把 `region` 当端点、不给无权限名单的地点加条件；`天门`、`辽国` 是蓝本自身未决/暂不做项，非断边丢弃。

---

## CURATED_CONNECTION 策划补边清单（全部 43 条，人工补边唯一批准表）

下表为全部 `curated_` 边的唯一来源：测试/审计必须验证实际 `curated_` 边集合与本表一致（43 条基边，展开 86 条有向边）。同一 Task 内文件不得重复声明同一边；每条 `id = "curated_<min(from,to)>_<max(from,to)>"`、`from = min`、`to = max`、`bidirectional = true`、`time_cost` 按下表。

### Task 1 `edges/curated_slice.toml`（4 条）

| # | 地点/子地点 | parent | 连接对（from ↔ to） | cost | 标签/权限 | 补边理由 |
|---|---|---|---|---|---|---|
| C1 | 绿竹巷 `luoyang_lvzhu_lane` | `luoyang` | `luoyang ↔ luoyang_lvzhu_lane` | 5 | `city_child` | 洛阳直属城市子地点，蓝本仅缩进无声明的 hub 边 |
| C2 | 金刀王府 `luoyang_jindao_mansion` | `luoyang` | `luoyang ↔ luoyang_jindao_mansion` | 5 | `city_child` | 同上 |
| C3 | 丐帮总舵 `luoyang_gaibang_hq` | `luoyang` | `luoyang ↔ luoyang_gaibang_hq` | 5 | `city_child,gaibang,sect_hq` | 蓝本只记“只在洛阳有丐帮总舵”，作为洛阳直属总舵 |
| C4 | 弟子寝房 `huashan_dizi_dorm` | `huashan_region` | `huashan_training_ground ↔ huashan_dizi_dorm` | 15 | `huashan,dorm,faction_qi` | 华山 mermaid 孤立节点；按气宗弟子日常区挂练武场，不接 region/default |

### Task 2 `edges/curated_trunk.toml`（19 条）

| # | 地点 | parent | 连接对 | cost | 标签/权限 | 补边理由 |
|---|---|---|---|---|---|---|
| C5 | 襄阳城外 `xiangyang_outskirts` | `xiangyang` | `xiangyang ↔ xiangyang_outskirts` | 5 | `city_child` | 城市直属子地点 |
| C6 | 剑冢 `xiangyang_sword_tomb` | `xiangyang_outskirts` | `xiangyang_outskirts ↔ xiangyang_sword_tomb` | 5 | `hidden,relic`；无条件 | 城外隐藏三级点，无权限名单不发明条件 |
| C7 | 群玉院 `hengyang_qunyuyuan` | `hengyang` | `hengyang ↔ hengyang_qunyuyuan` | 5 | `city_child` | 城市直属子地点 |
| C8 | 苗人凤居 `hengyang_miaorenfeng_residence` | `hengyang` | `hengyang ↔ hengyang_miaorenfeng_residence` | 5 | `city_child` | 城市直属子地点 |
| C9 | 荆州官府 `jingzhou_government_office` | `jingzhou` | `jingzhou ↔ jingzhou_government_office` | 5 | `city_child` | 城市直属子地点 |
| C10 | 荆州大牢 `jingzhou_prison` | `jingzhou` | `jingzhou ↔ jingzhou_prison` | 5 | `city_child` | 城市直属子地点 |
| C11 | 山东海滨 `shandong_seaside` | `shandong` | `shandong ↔ shandong_seaside` | 5 | `city_child` | 城市直属子地点 |
| C12 | 万安寺 `yanjing_wanan_temple` | `yanjing` | `yanjing ↔ yanjing_wanan_temple` | 5 | `city_child` | 城市直属子地点 |
| C13 | 汝阳王府 `yanjing_ruyang_mansion` | `yanjing` | `yanjing ↔ yanjing_ruyang_mansion` | 5 | `city_child` | 城市直属子地点 |
| C14 | 燕京城外 `yanjing_outskirts` | `yanjing` | `yanjing ↔ yanjing_outskirts` | 5 | `city_child` | 城市直属子地点 |
| C15 | 关外胡家 `changbaishan_guanwai_hu_family` | `changbaishan` | `changbaishan ↔ changbaishan_guanwai_hu_family` | 5 | `city_child` | 长白山直属子地点 |
| C16 | 向阳巷老宅 `fuzhou_xiangyang_alley_house` | `fuzhou` | `fuzhou ↔ fuzhou_xiangyang_alley_house` | 5 | `city_child` | 福州直属子地点 |
| C17 | 丽春院 `yangzhou_lichunyuan` | `yangzhou` | `yangzhou ↔ yangzhou_lichunyuan` | 5 | `city_child` | 扬州直属子地点 |
| C18 | 杏子林 `gusu_xingzi_forest` | `gusu` | `gusu ↔ gusu_xingzi_forest` | 5 | `city_child` | 姑苏直属子地点 |
| C19 | 嘉兴 `gusu_jiaxing` | `gusu` | `gusu ↔ gusu_jiaxing` | 5 | `city_child,town` | 歧义连字符城市 bullet，按姑苏子城镇 |
| C20 | 铁枪庙 `gusu_jiaxing_tieqiang_temple` | `gusu_jiaxing` | `gusu_jiaxing ↔ gusu_jiaxing_tieqiang_temple` | 5 | `third_level,temple`；无条件 | 嘉兴内三级空间 |
| C21 | 平一指居 `hangzhou_ping_yizhi_residence` | `hangzhou` | `hangzhou ↔ hangzhou_ping_yizhi_residence` | 5 | `city_child` | 杭州直属子地点 |
| C22 | 牛家村 `hangzhou_niujiacun` | `hangzhou` | `hangzhou ↔ hangzhou_niujiacun` | 5 | `city_child` | 杭州直属子地点 |
| C23 | 杭州海滨 `hangzhou_seaside` | `hangzhou` | `hangzhou ↔ hangzhou_seaside` | 5 | `city_child` | 杭州直属子地点 |

### Task 3 `edges/curated_north_sects.toml`（2 条）

| # | 地点 | parent | 连接对 | cost | 标签/权限 | 补边理由 |
|---|---|---|---|---|---|---|
| C24 | 天聋地哑谷 `leigushan_tianlong_diyagu` | `leigushan` | `leigushan ↔ leigushan_tianlong_diyagu` | 5 | `mountain_child,valley` | 擂鼓山第一子地点，简单父子 5 |
| C25 | 茅屋 `leigushan_maowu` | `leigushan` | `leigushan_tianlong_diyagu ↔ leigushan_maowu` | 5 | `hidden,residence`；权限 `traveler.id == "wu_yazi" || traveler.id == "su_xinghe"` | 茅屋在谷中，由天聋地哑谷进入；parent 仍按蓝本平级挂擂鼓山 |

### Task 4 `edges/curated_south_sects.toml`（6 条）

| # | 地点 | parent | 连接对 | cost | 标签/权限 | 补边理由 |
|---|---|---|---|---|---|---|
| C26 | 铁掌帮大堂 `tiezhang_hall` | `tiezhang_region` | `tiezhang_peak ↔ tiezhang_hall` | 15 | `tiezhang,hall` | 铁掌峰入口至大堂，门派内部 15 |
| C27 | 居所 `tiezhang_residence` | `tiezhang_region` | `tiezhang_hall ↔ tiezhang_residence` | 15 | `tiezhang,residence` | 大堂侧居所 |
| C28 | 囚牢 `tiezhang_prison` | `tiezhang_region` | `tiezhang_hall ↔ tiezhang_prison` | 15 | `tiezhang,prison` | 大堂侧囚牢 |
| C29 | 山洞 `tiezhang_cave` | `tiezhang_region` | `tiezhang_peak ↔ tiezhang_cave` | 15 | `tiezhang,cave` | 峰侧山洞，不挂默认/region 之外多连 |
| C30 | 静室 `mizong_jingshi` | `mizong_region` | `mizong_gongdengyou ↔ mizong_jingshi` | 15 | `mizong` | 文字 `供灯油处-静室、僧舍` 顿号分叉，二者均由供灯油处进入 |
| C31 | 僧舍 `mizong_sengshe` | `mizong_region` | `mizong_gongdengyou ↔ mizong_sengshe` | 15 | `mizong` | 同上 |

### Task 5 `edges/curated_factions.toml`（12 条）

| # | 地点 | parent | 连接对 | cost | 标签/权限 | 补边理由 |
|---|---|---|---|---|---|---|
| C32 | 浴池 `mantuo_bathhouse` | `mantuo_main_room` | `mantuo_main_room ↔ mantuo_bathhouse` | 5 | `mantuo,bath,private` | 正房内院私密附属小空间，5 分钟，不接 region/default |
| C33 | 悬崖 `menggu_cliff` | `menggu_desert` | `menggu_desert ↔ menggu_cliff` | 5 | `menggu,third_level,cliff` | 蓝本缩进三级子项 |
| C34 | 民居 `menggu_dwellings` | `menggu_region` | `menggu_desert ↔ menggu_dwellings` | 15 | `menggu,faction_territory` | 进入聚落第一站，势力内部 15 |
| C35 | 贵族蒙古包 `menggu_noble_yurt` | `menggu_region` | `menggu_dwellings ↔ menggu_noble_yurt` | 15 | `menggu,faction_territory` | 聚落内部骨架，避免全挂默认入口 |
| C36 | 蒙古大帐 `menggu_khan_tent` | `menggu_region` | `menggu_noble_yurt ↔ menggu_khan_tent` | 15 | `menggu,faction_territory` | 贵族蒙古包最内层 |
| C37 | 无量山山谷 `wuliang_valley` | `wuliang_mountain` | `wuliang_mountain ↔ wuliang_valley` | 5 | `wuliang,valley` | 无量山自然子地点，简单父子 5 |
| C38 | 琅嬛福地 `wuliang_langhuan_fudi` | `wuliang_valley` | `wuliang_valley ↔ wuliang_langhuan_fudi` | 5 | `wuliang,relic,hidden`；权限 `traveler.id == "li_canghai" || traveler.id == "wu_yazi" || traveler.id == "li_qiushui" || traveler.id == "ding_chunqiu"` | 谷中三级私密点，5 分钟 |
| C39 | 无量玉壁 `wuliang_sword_sect_yubi` | `wuliang_sword_sect` | `wuliang_sword_sect ↔ wuliang_sword_sect_yubi` | 5 | `wuliang,third_level` | 无量剑派三级子空间 |
| C40 | 剑湖 `wuliang_sword_sect_jianhu` | `wuliang_sword_sect` | `wuliang_sword_sect ↔ wuliang_sword_sect_jianhu` | 5 | `wuliang,third_level` | 同上 |
| C41 | 剑湖宫 `wuliang_sword_sect_jianhugong` | `wuliang_sword_sect` | `wuliang_sword_sect ↔ wuliang_sword_sect_jianhugong` | 5 | `wuliang,third_level` | 同上 |
| C42 | 完颜府 `yanjing_wanyan_mansion` | `yanjing_outskirts` | `yanjing_outskirts ↔ yanjing_wanyan_mansion` | 5 | `third_level,yanjing` | 燕京城外三级子项 |
| C43 | 断崖 `piaomiao_cliff` | `piaomiao_region` | `piaomiao_cliff ↔ piaomiao_tiesuoguqiao` | 15 | `piaomiao,cliff` | 蓝本 1076 行 bullet 列表声明但未进入 mermaid 网络；按“全部已声明地点保留”补边，连接铁索孤桥，门派内部 15 |

---

## Top-level ID 映射（所有任务共用，跨文件引用必须用这些 ID）

```text
# 普通 place（op-level，parent 省略）
A  洛阳        luoyang             [city]
C  长安        changan             [city]
D  嵩山        songshan_mountain   [mountain]
E  襄阳        xiangyang           [city]
F  衡阳        hengyang            [city]
G  成都        chengdu             [city]
H  大理        dali                [city]
I  广州        guangzhou           [city]
J  福州        fuzhou              [city]
K  扬州        yangzhou            [city]
L  姑苏        gusu                [city]
M  杭州        hangzhou            [city]
N  山东        shandong            [province]
O  雁门关      yanmenguan          [pass]
P  燕京        yanjing             [capital]
Q  张家口      zhangjiakou         [town]
R  长白山      changbaishan        [mountain]
S  灵州        lingzhou            [city]
U  青海        qinghai             [province]
V  昆仑山      kunlun_mountain     [mountain]
W  西藏        xizang              [province]
X  天山        tianshan            [mountain]
Y  西域        xiyu                [region]
Z  大雪山      daxueshan           [mountain]
N1 无量山      wuliang_mountain    [mountain]
N2 终南山      zhongnan_mountain   [mountain]
N54 荆州       jingzhou            [city]
N55 洞庭湖     dongting_lake       [lake]
N58 太湖       taihu_lake          [lake]
N59 西湖       xihu_lake           [lake]
N56 荆襄古道   jingxiang_road      [road]
N57 武关道     wuguan_road         [road]
N60 蜀道       shudao              [road]
N61 清溪道     qingxi_road         [road]
N62 茶马古道   chama_road          [road]
N63 灵州道     lingzhou_road       [road]
N64 雁门古道   yanmen_road         [road]
N65 唐蕃古道   tangfan_road        [road]
N66 太行道     taihang_road        [road]

# region（id → default_entry place；place 前缀同前缀）
B   华山派          huashan_region        → huashan_trail
N3  武当派          wudang_region         → wudang_jiejian_pool
N4  少林寺          shaolin_region        → shaolin_shaoshi_trail
N5  嵩山派          songshan_pai_region   → songshan_pai_chaotian_gate
N7  衡山派          hengshan_south_region → hengshan_south_gate
N8  桃花岛          taohua_region         → taohua_island_beach
N10 曼陀山庄        mantuo_region         → mantuo_camellia_garden
N11 梅庄            meizhuang_region      → meizhuang_front_gate
N12 铁掌帮          tiezhang_region       → tiezhang_peak
N20 全真教          quanzhen_region       → quanzhen_chongyang_gate
N21 五毒教          wudu_region           → wudu_ridge
N22 药王庄          yaowang_region        → yaowang_garden
N23 青城派          qingcheng_region      → qingcheng_gate
N24 峨嵋派          emei_region           → emei_gate
N25 绝情谷          jueqing_region        → jueqing_valley_mouth
N28 泰山派          taishan_region        → taishan_gate
N30 恒山派          hengshan_north_region → hengshan_north_jinlong_gorge
N32 黑木崖          heimuya_region        → heimuya_gorilla_beach
N39 星宿海          xingxiu_region        → xingxiu_peak
N40 雪山派          xueshan_region        → xueshan_plaza
N42 昆仑派          kunlun_pai_region     → kunlun_pai_sansheng_ao
N44 古墓派          gumu_region           → gumu_gate
N46 密宗            mizong_region         → mizong_gate
N49 天山缥缈峰      piaomiao_region       → piaomiao_foot
N51 侠客岛          xiake_region          → xiake_beach
N53 崆峒派          kongtong_region       → kongtong_tianti
T   蒙古            menggu_region         → menggu_desert

# 无 region 的入口 place（place，parent 省略；N6 擂鼓山与 N17 无量剑派的子地点见 Task 3/5 与 CURATED 表）
N6  擂鼓山     leigushan          N9  燕子坞     yanziwu
N13 台湾郑氏   taiwan_zheng       N14 大理段氏   dali_duan
N15 天龙寺     tianlong_temple    N16 沐王府     mu_prince_mansion
N17 无量剑派   wuliang_sword_sect N18 万劫谷     wanjie_valley
N19 神农帮     shennong_gang      N26 王屋山     wangwu_mountain
N27 飞马镖局   feima_escort       N29 商家堡     shangjia_fort
N31 清凉寺     qingliang_temple   N33 金国       jinguo
N34 满清       manqing            N35 天龙门     tianlong_sect
N36 神龙岛     shenlong_island    N37 西夏       xixia
N38 青海黑教   qinghai_black_sect N41 朱武连环庄 zhuwu_manor
N43 光明顶     guangming_peak     N45 大轮寺     dalun_temple
N47 金刚门     jingang_sect       N48 白驼山庄   baituo_manor
N50 回部       huibu              N52 罗刹       luocha
```

命名前缀约定：区域内的 place ID 以该 region 的 place 前缀开头（`huashan_`、`shaolin_`、`wudang_`、`songshan_pai_`、`quanzhen_`、`gumu_`、`hengshan_north_`、`taishan_`、`heimuya_`、`emei_`、`qingcheng_`、`kunlun_pai_`、`kongtong_`、`wudu_`、`xingxiu_`、`yaowang_`、`hengshan_south_`、`mizong_`、`xueshan_`、`taohua_`、`tiezhang_`、`mantuo_`、`meizhuang_`、`piaomiao_`、`jueqing_`、`xiake_`、`menggu_`）。非默认内部 place 的 ID = 前缀 + 该中文名的无声调拼音（小写，ü 写作 `u`，如“绿”= `lu`），同一区域内不得重名；Task 卡片中列出的特殊 ID 必须逐字使用。

---

### Task 1: 内容校验底座与垂直切片（洛阳 / 长安 / 华山派 / 蜀道）

**Files:**
- Create: `mods/武侠/maps/test-helpers.ts`
- Create: `mods/武侠/maps/map-world.test.ts`
- Create: `mods/武侠/maps/slice.test.ts`
- Create: `mods/武侠/maps/places/luoyang.toml`
- Create: `mods/武侠/maps/places/changan.toml`
- Create: `mods/武侠/maps/places/shudao.toml`
- Create: `mods/武侠/maps/places/chengdu.toml`
- Create: `mods/武侠/maps/places/huashan.toml`
- Create: `mods/武侠/maps/regions/huashan.toml`
- Create: `mods/武侠/maps/edges/curated_slice.toml`
- Create: `mods/武侠/maps/edges/huashan.toml`
- Create: `mods/武侠/maps/edges/slice_trunk.toml`
- Delete（若存在）: `mods/武侠/maps/locations/.gitkeep`
- Modify: `mods/武侠/meta.toml`（仅设置 `starting_location = "luoyang"`）

**Consumes / Produces:**
- Consumes: 子计划 1 的 `compileMap`、`CompiledMap`、`MapDiagnostic`、`validateNavigationCondition`、`planRoute`、`RoutePlan`、`NavigationRuntime`、`conditionEngine`（`../../../src/plugins/map-system/*` 与 `../../../src/core/*`）；`mods/武侠/maps/` 现有空目录。
- Produces:
  - `test-helpers.ts`：`loadWuxiaMapToml()`、`compileWuxiaMap(raw?)`、`TRAVELERS`（`ordinary` `linghuchong` `fengqingyang` `wang_yuyan` `li_canghai` `wu_yazi` `su_xinghe` `gumu_member` `lingjiu_member` `meizhuang_member`）、`routeLeg(from, to, timeCost, curated = false)`、`curatedEdgeBases(map)`、`planFor(map, traveler, from, target, atMinutes?)`。
  - 切片数据：`luoyang`+`luoyang_lvzhu_lane`（绿竹巷）+`luoyang_jindao_mansion`（金刀王府）+`luoyang_gaibang_hq`（丐帮总舵）；`changan`；`shudao`（蜀道）；`chengdu`（成都）；region `huashan_region`（华山派，default `huashan_trail`）及 `huashan_trail`（华山山道）、`huashan_training_ground`（练武场）、`huashan_jade_maiden_peak`（玉女峰）、`huashan_luoyan_peak`（落雁峰）、`huashan_sword_cliff`（思过崖）、`huashan_sword_cliff_cave`（思过崖石洞，受限）、`huashan_dizi_dorm`（弟子寝房）。
  - 原图切片边（按排序规则写 `from`/`to`/`id`、`bidirectional = true`）：`edge_huashan_trail_huashan_training_ground`、`edge_huashan_jade_maiden_peak_huashan_training_ground`、`edge_huashan_jade_maiden_peak_huashan_luoyan_peak`、`edge_huashan_luoyan_peak_huashan_sword_cliff`、`edge_huashan_sword_cliff_huashan_sword_cliff_cave`（15）；`edge_changan_luoyang`、`edge_huashan_trail_luoyang`、`edge_changan_huashan_trail`（120）；`edge_changan_shudao`、`edge_chengdu_shudao`（30）。
  - CURATED 切片边（`edges/curated_slice.toml`，4 条，`id = "curated_<from>_<to>"`、`bidirectional = true`）：`curated_luoyang_luoyang_lvzhu_lane`、`curated_luoyang_luoyang_jindao_mansion`、`curated_luoyang_luoyang_gaibang_hq`（5）；`curated_huashan_dizi_dorm_huashan_training_ground`（15）。

**真实 TOML 示例（必须按此结构写；其余切片文件照同一格式）**

`mods/武侠/maps/places/luoyang.toml`：

```toml
[[places]]
id = "luoyang"
name = "洛阳"
type = "city"
tags = ["city", "trunk"]

[[places]]
id = "luoyang_lvzhu_lane"
name = "绿竹巷"
type = "lane"
parent = "luoyang"
tags = ["city_child"]

[[places]]
id = "luoyang_jindao_mansion"
name = "金刀王府"
type = "residence"
parent = "luoyang"
tags = ["city_child"]

[[places]]
id = "luoyang_gaibang_hq"
name = "丐帮总舵"
type = "sect_hq"
parent = "luoyang"
tags = ["city_child", "gaibang", "sect_hq"]
```

`mods/武侠/maps/regions/huashan.toml`：

```toml
[[regions]]
id = "huashan_region"
name = "华山派"
type = "sect"
tags = ["sect", "huashan"]
default_entry = "huashan_trail"
```

`mods/武侠/maps/places/huashan.toml`：

```toml
[[places]]
id = "huashan_trail"
name = "华山山道"
type = "mountain_trail"
parent = "huashan_region"
tags = ["sect_entrance", "huashan"]

[[places]]
id = "huashan_training_ground"
name = "练武场"
type = "training"
parent = "huashan_region"
tags = ["huashan", "training"]

[[places]]
id = "huashan_jade_maiden_peak"
name = "玉女峰"
type = "peak"
parent = "huashan_region"
tags = ["huashan"]

[[places]]
id = "huashan_luoyan_peak"
name = "落雁峰"
type = "peak"
parent = "huashan_region"
tags = ["huashan"]

[[places]]
id = "huashan_sword_cliff"
name = "思过崖"
type = "cliff"
parent = "huashan_region"
tags = ["huashan", "shared"]

[[places]]
id = "huashan_sword_cliff_cave"
name = "思过崖石洞"
type = "cave"
parent = "huashan_region"
tags = ["huashan", "relic"]
access_condition = 'traveler.id == "fengqingyang" || traveler.id == "linghuchong"'

[[places]]
id = "huashan_dizi_dorm"
name = "弟子寝房"
type = "dorm"
parent = "huashan_region"
tags = ["huashan", "dorm", "faction_qi"]
```

`mods/武侠/maps/edges/huashan.toml`（节选；5 条内部边全部写全）：

```toml
[[edges]]
id = "edge_huashan_trail_huashan_training_ground"
from = "huashan_trail"
to = "huashan_training_ground"
time_cost = 15
bidirectional = true

[[edges]]
id = "edge_huashan_sword_cliff_huashan_sword_cliff_cave"
from = "huashan_sword_cliff"
to = "huashan_sword_cliff_cave"
time_cost = 15
bidirectional = true
```

`mods/武侠/maps/edges/slice_trunk.toml`（5 条全写，`from`/`to` 按 ID 字典序，均 `bidirectional = true`）：

```toml
[[edges]]
id = "edge_changan_luoyang"
from = "changan"
to = "luoyang"
time_cost = 120
bidirectional = true

[[edges]]
id = "edge_huashan_trail_luoyang"
from = "huashan_trail"
to = "luoyang"
time_cost = 120
bidirectional = true

[[edges]]
id = "edge_changan_huashan_trail"
from = "changan"
to = "huashan_trail"
time_cost = 120
bidirectional = true

[[edges]]
id = "edge_changan_shudao"
from = "changan"
to = "shudao"
time_cost = 30
bidirectional = true

[[edges]]
id = "edge_chengdu_shudao"
from = "chengdu"
to = "shudao"
time_cost = 30
bidirectional = true
```

`mods/武侠/maps/edges/curated_slice.toml`（4 条 CURATED_CONNECTION，`from`/`to` 按 ID 字典序）：

```toml
[[edges]]
id = "curated_luoyang_luoyang_lvzhu_lane"
from = "luoyang"
to = "luoyang_lvzhu_lane"
time_cost = 5
bidirectional = true

[[edges]]
id = "curated_luoyang_luoyang_jindao_mansion"
from = "luoyang"
to = "luoyang_jindao_mansion"
time_cost = 5
bidirectional = true

[[edges]]
id = "curated_luoyang_luoyang_gaibang_hq"
from = "luoyang"
to = "luoyang_gaibang_hq"
time_cost = 5
bidirectional = true

[[edges]]
id = "curated_huashan_dizi_dorm_huashan_training_ground"
from = "huashan_dizi_dorm"
to = "huashan_training_ground"
time_cost = 15
bidirectional = true
```

`places/changan.toml` 只含 `id="changan"` `name="长安"` `type="city"` `tags=["city","trunk"]`；`places/shudao.toml` 只含 `id="shudao"` `name="蜀道"` `type="road"` `tags=["road","trunk"]`；`places/chengdu.toml` 只含 `id="chengdu"` `name="成都"` `type="city"` `tags=["city","trunk"]`。全部无 parent。

**Step 1: 写 `test-helpers.ts`、`map-world.test.ts` 与 `slice.test.ts`（TOML 尚未创建）**

```ts
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { RawTomlMap } from '../../../src/core/mod-types'
import type { GameContext } from '../../../src/core/types'
import { conditionEngine } from '../../../src/core/condition-engine'
import { compileMap } from '../../../src/plugins/map-system/compile'
import { validateNavigationCondition } from '../../../src/plugins/map-system/conditions'
import { planRoute, type NavigationRuntime, type RoutePlan } from '../../../src/plugins/map-system/navigation'
import type { CompiledMap } from '../../../src/plugins/map-system/model'

const MAP_ROOT = __dirname
const CATEGORIES = ['places', 'regions', 'edges', 'layout'] as const

function walkToml(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walkToml(full))
    else if (name.endsWith('.toml')) out.push(full)
  }
  return out
}

export function loadWuxiaMapToml(): RawTomlMap {
  const raw: RawTomlMap = {}
  for (const category of CATEGORIES) {
    const dir = join(MAP_ROOT, category)
    for (const file of walkToml(dir)) {
      const rel = relative(dir, file).replaceAll('\\', '/')
      raw[`/mods/武侠/maps/${category}/${rel}`] = readFileSync(file, 'utf-8')
    }
  }
  return raw
}

export function compileWuxiaMap(raw: RawTomlMap = loadWuxiaMapToml()) {
  return compileMap(raw, '武侠', {
    defaultEdgeTimeCost: 10,
    validateCondition: (expression) => {
      const check = validateNavigationCondition(expression)
      if (check.ok) return { ok: true }
      const unknown = check.unknown.length > 0 ? `未知字段：${check.unknown.join(', ')}` : ''
      const syntax = check.error ? `语法错误：${check.error}` : ''
      return {
        ok: false,
        message: `导航条件不合法 '${expression}'（${[unknown, syntax].filter(Boolean).join('；') || '未通过校验'}）`,
        suggestion: '只使用 traveler.<字段>、origin/destination.{id,name,type,parent,tags.<tag>}、game.time.{minute,hour,day,month,year} 或 player.<字段>',
      }
    },
  })
}

export type TestTraveler = {
  id: string
  talents?: Record<string, number>
  factions?: Record<string, string>
}

export const TRAVELERS = {
  ordinary: { id: 'ordinary_guest', talents: {}, factions: {} },
  linghuchong: { id: 'linghuchong', talents: {}, factions: {} },
  fengqingyang: { id: 'fengqingyang', talents: {}, factions: {} },
  wang_yuyan: { id: 'wang_yuyan', talents: {}, factions: {} },
  li_canghai: { id: 'li_canghai', talents: {}, factions: {} },
  wu_yazi: { id: 'wu_yazi', talents: {}, factions: {} },
  su_xinghe: { id: 'su_xinghe', talents: {}, factions: {} },
  gumu_member: { id: 'gumu_member', talents: {}, factions: { gumu: 'member' } },
  lingjiu_member: { id: 'lingjiu_member', talents: {}, factions: { lingjiu: 'member' } },
  meizhuang_member: { id: 'meizhuang_member', talents: {}, factions: { meizhuang: 'member' } },
} satisfies Record<string, TestTraveler>

export function routeLeg(from: string, to: string, timeCost: number, curated = false) {
  const forward = from < to
  const prefix = curated ? 'curated' : 'edge'
  const base = forward ? `${prefix}_${from}_${to}` : `${prefix}_${to}_${from}`
  return { edgeId: `${base}:${forward ? 'forward' : 'reverse'}`, from, to, timeCost }
}

export function curatedEdgeBases(map: CompiledMap): string[] {
  const bases = new Set<string>()
  for (const edge of map.graph.edges()) {
    if (edge.id.startsWith('curated_')) bases.add(edge.id.replace(/:(forward|reverse)$/, ''))
  }
  return [...bases].sort()
}

export function planFor(
  map: CompiledMap,
  traveler: TestTraveler,
  from: string,
  target: string,
  atMinutes = 480,
): RoutePlan {
  const base = {
    player: { id: 'player', base: {}, talents: {} },
    location: null,
    time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
    scopes: {},
    getEntity: (type: string, id: string) =>
      type === 'character' && id === traveler.id ? traveler : null,
  } as unknown as GameContext
  const runtime: NavigationRuntime = {
    getTraveler: (actorId: string) => (actorId === traveler.id ? (traveler as unknown as Record<string, unknown>) : null),
    getBaseContext: () => base,
    evaluateCondition: (expression: string, context: GameContext) => conditionEngine.evaluate(expression, context),
  }
  return planRoute(map, { actorId: traveler.id, from, target, atMinutes }, runtime)
}
```

**Step 2: 运行测试确认失败**

Run: `npx vitest run mods/武侠/maps/slice.test.ts mods/武侠/maps/map-world.test.ts`
Expected: 失败：尚无 TOML，`slice.test.ts` 中 `huashan_region` 解析为 `undefined`、`planFor` 返回 `{ ok: false, reason: 'invalid_origin' }`，断言不通过。

**Step 3: 写 `map-world.test.ts` 与 `slice.test.ts` 的完整断言（若上一步已写入则保持），然后写全部切片 TOML**

`map-world.test.ts` 必须包含：

```ts
import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, loadWuxiaMapToml } from './test-helpers'

describe('武侠地图 TOML 全局不变量', () => {
  it('编译无 error、无 warning，region 默认入口可解析且归属该 region', () => {
    const { map, diagnostics } = compileWuxiaMap()
    expect(diagnostics).toEqual([])
    for (const node of map.catalog.nodeMap.values()) {
      if (node.kind === 'region') {
        expect(map.catalog.resolvePlace(node.id)?.id).toBe(node.defaultEntry)
      }
    }
  })

  it('ID/显示名/标签遵守约定，不含旧目录 TOML', () => {
    const { map } = compileWuxiaMap()
    for (const place of map.catalog.placeMap.values()) {
      expect(place.id).toMatch(/^[a-z][a-z0-9_]*$/)
      expect(place.name.trim()).not.toBe('')
      expect(place.type).toMatch(/^[a-z][a-z0-9_]*$/)
      for (const tag of place.tags) expect(tag).toMatch(/^[a-z][a-z0-9_]*$/)
    }
    for (const key of Object.keys(loadWuxiaMapToml())) {
      expect(key).toMatch(/^\/mods\/武侠\/maps\/(places|regions|edges|layout)\//)
    }
  })
})
```

`slice.test.ts` 必须包含：

```ts
import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, curatedEdgeBases, planFor, routeLeg, TRAVELERS } from './test-helpers'

const map = compileWuxiaMap().map

describe('武侠垂直切片：洛阳/长安/华山派/蜀道', () => {
  it('region 不是 place，default_entry 是归属它的具体 place；切片保留弟子寝房与丐帮总舵', () => {
    expect(map.catalog.getPlace('huashan_region')).toBeNull()
    expect(map.catalog.getRegion('huashan_region')?.defaultEntry).toBe('huashan_trail')
    expect(map.catalog.resolvePlace('huashan_region')?.id).toBe('huashan_trail')
    expect(map.catalog.placeMap.get('luoyang_lvzhu_lane')?.name).toBe('绿竹巷')
    expect(map.catalog.placeMap.get('luoyang_jindao_mansion')?.name).toBe('金刀王府')
    expect(map.catalog.placeMap.get('luoyang_gaibang_hq')).toMatchObject({ name: '丐帮总舵', parent: 'luoyang' })
    expect(map.catalog.placeMap.get('huashan_dizi_dorm')).toMatchObject({ name: '弟子寝房', parent: 'huashan_region' })
    expect(curatedEdgeBases(map)).toEqual(expect.arrayContaining([
      'curated_huashan_dizi_dorm_huashan_training_ground',
      'curated_luoyang_luoyang_gaibang_hq',
      'curated_luoyang_luoyang_jindao_mansion',
      'curated_luoyang_luoyang_lvzhu_lane',
    ]))
  })

  it('目标为 region 解析到华山山道；洛阳/长安入口边存在', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'huashan_region')).toEqual({
      ok: true,
      destination: 'huashan_trail',
      legs: [routeLeg('luoyang', 'huashan_trail', 120)],
      totalMinutes: 120,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'changan', 'huashan_region')).toEqual({
      ok: true,
      destination: 'huashan_trail',
      legs: [routeLeg('changan', 'huashan_trail', 120)],
      totalMinutes: 120,
    })
  })

  it('跨区道路样例：长安→成都经蜀道 60 分钟，洛阳→成都 180 分钟', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'changan', 'chengdu')).toEqual({
      ok: true,
      destination: 'chengdu',
      legs: [routeLeg('changan', 'shudao', 30), routeLeg('shudao', 'chengdu', 30)],
      totalMinutes: 60,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'chengdu')).toMatchObject({ ok: true, totalMinutes: 180 })
  })

  it('显式边与 parent 分离：城市子地点 5 分钟，华山内部与弟子寝房 15 分钟', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'luoyang_jindao_mansion')).toEqual({
      ok: true,
      destination: 'luoyang_jindao_mansion',
      legs: [routeLeg('luoyang', 'luoyang_jindao_mansion', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'luoyang_lvzhu_lane')).toMatchObject({ ok: true, totalMinutes: 5 })
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'luoyang_gaibang_hq')).toEqual({
      ok: true,
      destination: 'luoyang_gaibang_hq',
      legs: [routeLeg('luoyang', 'luoyang_gaibang_hq', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_training_ground', 'huashan_dizi_dorm')).toEqual({
      ok: true,
      destination: 'huashan_dizi_dorm',
      legs: [routeLeg('huashan_training_ground', 'huashan_dizi_dorm', 15, true)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_trail', 'huashan_training_ground')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_trail', 'huashan_dizi_dorm')).toEqual({
      ok: true,
      destination: 'huashan_dizi_dorm',
      legs: [
        routeLeg('huashan_trail', 'huashan_training_ground', 15),
        routeLeg('huashan_training_ground', 'huashan_dizi_dorm', 15, true),
      ],
      totalMinutes: 30,
    })
  })

  it('受限的思过崖石洞：令狐冲 195 分钟可达，普通旅行者被 access_condition 阻挡', () => {
    expect(planFor(map, TRAVELERS.linghuchong, 'luoyang', 'huashan_sword_cliff_cave')).toEqual({
      ok: true,
      destination: 'huashan_sword_cliff_cave',
      legs: [
        routeLeg('luoyang', 'huashan_trail', 120),
        routeLeg('huashan_trail', 'huashan_training_ground', 15),
        routeLeg('huashan_training_ground', 'huashan_jade_maiden_peak', 15),
        routeLeg('huashan_jade_maiden_peak', 'huashan_luoyan_peak', 15),
        routeLeg('huashan_luoyan_peak', 'huashan_sword_cliff', 15),
        routeLeg('huashan_sword_cliff', 'huashan_sword_cliff_cave', 15),
      ],
      totalMinutes: 195,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_sword_cliff', 'huashan_sword_cliff_cave')).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 'huashan_sword_cliff_cave',
      obstacles: [{
        edgeId: routeLeg('huashan_sword_cliff', 'huashan_sword_cliff_cave', 15).edgeId,
        destination: 'huashan_sword_cliff_cave',
        condition: 'traveler.id == "fengqingyang" || traveler.id == "linghuchong"',
      }],
    })
    expect(planFor(map, TRAVELERS.fengqingyang, 'huashan_sword_cliff', 'huashan_sword_cliff_cave').ok).toBe(true)
  })
})
```

`routeLeg` 按字典序自动给出 `:forward`/`:reverse`；`curated = true` 时前缀为 `curated_`，否则为 `edge_`。TOML 里的 `from`/`to`/`id` 必须与 `routeLeg` 推导的排序及前缀一致，否则测试会因边的实际方向/分组不同而失败。

**Step 4: 写全部切片 TOML 并跑测试**

Run: `npx vitest run mods/武侠/maps/slice.test.ts mods/武侠/maps/map-world.test.ts`
Expected: 2 个测试文件全部通过；`map-world` 诊断数组为 `[]`；无 skipped。

Run: `npm run typecheck`
Expected: 退出码 0，无类型错误。

**Step 5: 提交**

```bash
git add mods/武侠/maps/test-helpers.ts mods/武侠/maps/map-world.test.ts mods/武侠/maps/slice.test.ts \
  mods/武侠/maps/places mods/武侠/maps/regions mods/武侠/maps/edges
git rm -q mods/武侠/maps/locations/.gitkeep
git commit -m "feat(map): add wuxia map slice for luoyang changan huashan and shudao"
```

---

### Task 2: 世界主干（城市 / 山 / 湖 / 道路 / 城市子地点 / 47 条普通主干边）

**Files:**
- Create: `mods/武侠/maps/places/songshan_mountain.toml`
- Create: `mods/武侠/maps/places/xiangyang.toml`
- Create: `mods/武侠/maps/places/hengyang.toml`
- Create: `mods/武侠/maps/places/jingzhou.toml`
- Create: `mods/武侠/maps/places/shandong.toml`
- Create: `mods/武侠/maps/places/yanmenguan.toml`
- Create: `mods/武侠/maps/places/yanjing.toml`
- Create: `mods/武侠/maps/places/zhangjiakou.toml`
- Create: `mods/武侠/maps/places/changbaishan.toml`
- Create: `mods/武侠/maps/places/lingzhou.toml`
- Create: `mods/武侠/maps/places/qinghai.toml`
- Create: `mods/武侠/maps/places/xizang.toml`
- Create: `mods/武侠/maps/places/xiyu.toml`
- Create: `mods/武侠/maps/places/daxueshan.toml`
- Create: `mods/武侠/maps/places/kunlun_mountain.toml`
- Create: `mods/武侠/maps/places/tianshan.toml`
- Create: `mods/武侠/maps/places/wuliang.toml`
- Create: `mods/武侠/maps/places/zhongnan_mountain.toml`
- Create: `mods/武侠/maps/places/dali.toml`
- Create: `mods/武侠/maps/places/guangzhou.toml`
- Create: `mods/武侠/maps/places/fuzhou.toml`
- Create: `mods/武侠/maps/places/yangzhou.toml`
- Create: `mods/武侠/maps/places/gusu.toml`
- Create: `mods/武侠/maps/places/hangzhou.toml`
- Create: `mods/武侠/maps/places/dongting_lake.toml`
- Create: `mods/武侠/maps/places/taihu_lake.toml`
- Create: `mods/武侠/maps/places/xihu_lake.toml`
- Create: `mods/武侠/maps/places/jingxiang_road.toml`
- Create: `mods/武侠/maps/places/wuguan_road.toml`
- Create: `mods/武侠/maps/places/qingxi_road.toml`
- Create: `mods/武侠/maps/places/chama_road.toml`
- Create: `mods/武侠/maps/places/lingzhou_road.toml`
- Create: `mods/武侠/maps/places/yanmen_road.toml`
- Create: `mods/武侠/maps/places/tangfan_road.toml`
- Create: `mods/武侠/maps/places/taihang_road.toml`
- Create: `mods/武侠/maps/edges/world_trunk.toml`
- Create: `mods/武侠/maps/edges/curated_trunk.toml`
- Create: `mods/武侠/maps/trunk.test.ts`

**Consumes / Produces:**
- Consumes: Task 1 的 `compileWuxiaMap`/`planFor`/`curatedEdgeBases`/`TRAVELERS` 与切片地点 ID；蓝本 394-445 行城市列表、第二张一级图；Task 1 的 `luoyang`/`changan`/`chengdu`/`shudao`/`huashan_trail`。
- Produces: 上列 35 个 place 文件（含城市子地点与剑冢/嘉兴/铁枪庙）、`edges/world_trunk.toml` 的 47 条原图双向 120/30 分钟主干边、`edges/curated_trunk.toml` 的 19 条 CURATED_CONNECTION 边（C5–C23，5 分钟，`curated_` 前缀）、`trunk.test.ts`。区域新 place 前缀必须与下表完全一致：

| 文件（=slug） | 含有的 place 与 ID |
|---|---|
| `songshan_mountain` | 嵩山 `songshan_mountain` |
| `xiangyang` | 襄阳 `xiangyang`；襄阳城外 `xiangyang_outskirts`（parent `xiangyang`）；剑冢 `xiangyang_sword_tomb`（parent `xiangyang_outskirts`，tags `["hidden","relic"]`） |
| `hengyang` | 衡阳 `hengyang`；群玉院 `hengyang_qunyuyuan`；苗人凤居 `hengyang_miaorenfeng_residence` |
| `jingzhou` | 荆州 `jingzhou`；荆州官府 `jingzhou_government_office`；荆州大牢 `jingzhou_prison` |
| `shandong` | 山东 `shandong`；海滨 `shandong_seaside` |
| `yanmenguan` | 雁门关 `yanmenguan` |
| `yanjing` | 燕京 `yanjing`；万安寺 `yanjing_wanan_temple`；汝阳王府 `yanjing_ruyang_mansion`；燕京城外 `yanjing_outskirts` |
| `zhangjiakou` | 张家口 `zhangjiakou` |
| `changbaishan` | 长白山 `changbaishan`；关外胡家 `changbaishan_guanwai_hu_family` |
| `lingzhou` | 灵州 `lingzhou` |
| `qinghai` | 青海 `qinghai` |
| `xizang` | 西藏 `xizang` |
| `xiyu` | 西域 `xiyu` |
| `daxueshan` | 大雪山 `daxueshan` |
| `kunlun_mountain` | 昆仑山 `kunlun_mountain` |
| `tianshan` | 天山 `tianshan` |
| `wuliang` | 无量山 `wuliang_mountain`（无量剑派及房间由 Task 5 追加到本文件） |
| `zhongnan_mountain` | 终南山 `zhongnan_mountain` |
| `dali` | 大理 `dali` |
| `guangzhou` | 广州 `guangzhou` |
| `fuzhou` | 福州 `fuzhou`；向阳巷老宅 `fuzhou_xiangyang_alley_house` |
| `yangzhou` | 扬州 `yangzhou`；丽春院 `yangzhou_lichunyuan` |
| `gusu` | 姑苏 `gusu`；杏子林 `gusu_xingzi_forest`（parent `gusu`）；嘉兴 `gusu_jiaxing`（parent `gusu`，tags `["city_child","town"]`）；铁枪庙 `gusu_jiaxing_tieqiang_temple`（parent `gusu_jiaxing`，tags `["third_level","temple"]`） |
| `hangzhou` | 杭州 `hangzhou`；平一指居 `hangzhou_ping_yizhi_residence`；牛家村 `hangzhou_niujiacun`；海滨 `hangzhou_seaside` |
| `dongting_lake` | 洞庭湖 `dongting_lake` |
| `taihu_lake` | 太湖 `taihu_lake` |
| `xihu_lake` | 西湖 `xihu_lake` |
| `jingxiang_road`/`wuguan_road`/`qingxi_road`/`chama_road`/`lingzhou_road`/`yanmen_road`/`tangfan_road`/`taihang_road` | 各自同名 place（如 `taihang_road` 名 太行道，`type="road"`，`tags=["road","trunk"]`） |

**子代理可独立执行的数据包（按文件并行）：**

- 包 2A：上表前 6 个文件（`songshan_mountain` 至 `yanmenguan`）。
- 包 2B：上表接下来 6 个文件（`yanjing` 至 `xizang`）。
- 包 2C：上表接下来 6 个文件（`xiyu` 至 `zhongnan_mountain`）。
- 包 2D：上表接下来 6 个文件（`dali` 至 `hangzhou`）。
- 包 2E：湖泊 3 个与道路 8 个共 11 个文件 + `edges/world_trunk.toml`（47 条原图边由蓝本第二张图逐条转写，不得增删）。
- 包 2F：`edges/curated_trunk.toml`（严格按 CURATED_CONNECTION C5–C23 写 19 条人工补边，`curated_` 前缀、5 分钟、`from`/`to` 字典序）。
- 包 2G：`trunk.test.ts`。
各包只写自己列出的文件；包 2E 的 `world_trunk.toml` 与包 2F 的 `curated_trunk.toml` 是仅有的跨包边文件，其他包不得改它们。

**城市/领地子地点原图无边的显式补边（全部写入 `edges/curated_trunk.toml`，5 分钟，`bidirectional = true`，`from = min`、`to = max`、`id = "curated_<from>_<to>"`；理由与 parent 见 CURATED_CONNECTION C5–C23）：**

- `xiangyang ↔ xiangyang_outskirts`；`xiangyang_outskirts ↔ xiangyang_sword_tomb`（剑冢）
- `hengyang ↔ hengyang_qunyuyuan`；`hengyang ↔ hengyang_miaorenfeng_residence`
- `jingzhou ↔ jingzhou_government_office`；`jingzhou ↔ jingzhou_prison`
- `shandong ↔ shandong_seaside`
- `yanjing ↔ yanjing_wanan_temple`；`yanjing ↔ yanjing_ruyang_mansion`；`yanjing ↔ yanjing_outskirts`
- `changbaishan ↔ changbaishan_guanwai_hu_family`
- `fuzhou ↔ fuzhou_xiangyang_alley_house`
- `yangzhou ↔ yangzhou_lichunyuan`
- `gusu ↔ gusu_xingzi_forest`；`gusu ↔ gusu_jiaxing`；`gusu_jiaxing ↔ gusu_jiaxing_tieqiang_temple`
- `hangzhou ↔ hangzhou_ping_yizhi_residence`；`hangzhou ↔ hangzhou_niujiacun`；`hangzhou ↔ hangzhou_seaside`
- **不得**写进 `edges/world_trunk.toml`：该文件只放 47 条原图主干边（`edge_` 前缀）；剑冢/嘉兴/铁枪庙/城市子地点均为人工补边（`curated_` 前缀），最终审计可据此区分。

**`edges/world_trunk.toml` 必须恰好包含的 47 条蓝本边（用字母符号表示，按 Top-level ID 映射转写；每条 `id="edge_<fromid>_<toid>"`、`time_cost=120`，但含道路（N56/N57/N58? 不，含实际 road 的 N56、N57、N61、N62、N63、N64、N65、N66 与 N59/N58/N55 不算道路）的边为 30；所有 `bidirectional = true`）：**

```text
D-A, A-E, E-F, G-E, G-F, F-I, J-I, E-K, K-L, L-M, K-M, M-J, E-J, A-N, A-O,
P-R, P-Q, G-W, U-W, V-U, S-U, X-Y, Y-W, Y-V, H-N1, Z-V, N2-C, N55-N54, N55-F,
E-N56, N56-N54, N54-N57, N57-C, N58-L, M-N59, N61-H, N61-G, N62-W, N62-H,
N63-S, N63-C, N64-O, N64-Q, N65-U, N65-C, N66-A, N66-P
```

道路 place ID 对应：`N56=jingxiang_road`、`N57=wuguan_road`、`N61=qingxi_road`、`N62=chama_road`、`N63=lingzhou_road`、`N64=yanmen_road`、`N65=tangfan_road`、`N66=taihang_road`；其余按映射表。`time_cost=30` 的恰是含上述 8 个道路 place 的边：`E-N56`、`N56-N54`、`N54-N57`、`N57-C`、`N61-H`、`N61-G`、`N62-W`、`N62-H`、`N63-S`、`N63-C`、`N64-O`、`N64-Q`、`N65-U`、`N65-C`、`N66-A`、`N66-P`（16 条）；其余 31 条 `time_cost=120`。注意 `N55` 洞庭湖、`N58` 太湖、`N59` 西湖是湖泊 place，按普通 place 取 `120`。

**真实 TOML 示例**

`places/hengyang.toml`：

```toml
[[places]]
id = "hengyang"
name = "衡阳"
type = "city"
tags = ["city", "trunk"]

[[places]]
id = "hengyang_qunyuyuan"
name = "群玉院"
type = "residence"
parent = "hengyang"
tags = ["city_child"]

[[places]]
id = "hengyang_miaorenfeng_residence"
name = "苗人凤居"
type = "residence"
parent = "hengyang"
tags = ["city_child"]
```

`edges/curated_trunk.toml`（节选；全部 19 条按 CURATED C5–C23 写，前缀 `curated_`，5 分钟）：

```toml
[[edges]]
id = "curated_hengyang_hengyang_qunyuyuan"
from = "hengyang"
to = "hengyang_qunyuyuan"
time_cost = 5
bidirectional = true

[[edges]]
id = "curated_hengyang_hengyang_miaorenfeng_residence"
from = "hengyang"
to = "hengyang_miaorenfeng_residence"
time_cost = 5
bidirectional = true

[[edges]]
id = "curated_xiangyang_outskirts_xiangyang_sword_tomb"
from = "xiangyang_outskirts"
to = "xiangyang_sword_tomb"
time_cost = 5
bidirectional = true

[[edges]]
id = "curated_gusu_jiaxing_gusu_jiaxing_tieqiang_temple"
from = "gusu_jiaxing"
to = "gusu_jiaxing_tieqiang_temple"
time_cost = 5
bidirectional = true
```

`edges/world_trunk.toml`（两条示例：普通边 120、道路边 30）：

```toml
[[edges]]
id = "edge_luoyang_songshan_mountain"
from = "luoyang"
to = "songshan_mountain"
time_cost = 120
bidirectional = true

[[edges]]
id = "edge_luoyang_taihang_road"
from = "luoyang"
to = "taihang_road"
time_cost = 30
bidirectional = true
```

**`trunk.test.ts` 必须断言：**

```ts
import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, curatedEdgeBases, planFor, routeLeg, TRAVELERS } from './test-helpers'

const map = compileWuxiaMap().map

describe('世界主干', () => {
  it('样本地点与保留的剑冢/嘉兴/铁枪庙存在，仅蓝本自身排除项不在图中', () => {
    expect(map.catalog.getPlace('songshan_mountain')?.name).toBe('嵩山')
    expect(map.catalog.getPlace('hangzhou_seaside')?.parent).toBe('hangzhou')
    expect(map.catalog.placeMap.get('xiangyang_sword_tomb')).toMatchObject({ name: '剑冢', parent: 'xiangyang_outskirts' })
    expect(map.catalog.placeMap.get('gusu_jiaxing')).toMatchObject({ name: '嘉兴', parent: 'gusu' })
    expect(map.catalog.placeMap.get('gusu_jiaxing_tieqiang_temple')).toMatchObject({ name: '铁枪庙', parent: 'gusu_jiaxing' })
    for (const name of ['辽国', '天门']) {
      expect([...map.catalog.placeMap.values()].some(p => p.name === name), name).toBe(false)
    }
  })

  it('主干原图路径成本符合 120/30 约定与稳定边顺序', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'yanjing')).toEqual({
      ok: true,
      destination: 'yanjing',
      legs: [routeLeg('luoyang', 'taihang_road', 30), routeLeg('taihang_road', 'yanjing', 30)],
      totalMinutes: 60,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'changan', 'dali')).toEqual({
      ok: true,
      destination: 'dali',
      legs: [
        routeLeg('changan', 'shudao', 30),
        routeLeg('shudao', 'chengdu', 30),
        routeLeg('chengdu', 'qingxi_road', 30),
        routeLeg('qingxi_road', 'dali', 30),
      ],
      totalMinutes: 120,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'chengdu')).toMatchObject({ ok: true, totalMinutes: 180 })
  })

  it('城市子地点/剑冢/嘉兴/铁枪庙只走 curated_ 5 分钟边', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'hangzhou', 'hangzhou_seaside')).toEqual({
      ok: true,
      destination: 'hangzhou_seaside',
      legs: [routeLeg('hangzhou', 'hangzhou_seaside', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'xiangyang', 'xiangyang_sword_tomb')).toEqual({
      ok: true,
      destination: 'xiangyang_sword_tomb',
      legs: [
        routeLeg('xiangyang', 'xiangyang_outskirts', 5, true),
        routeLeg('xiangyang_outskirts', 'xiangyang_sword_tomb', 5, true),
      ],
      totalMinutes: 10,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'gusu', 'gusu_jiaxing_tieqiang_temple')).toEqual({
      ok: true,
      destination: 'gusu_jiaxing_tieqiang_temple',
      legs: [
        routeLeg('gusu', 'gusu_jiaxing', 5, true),
        routeLeg('gusu_jiaxing', 'gusu_jiaxing_tieqiang_temple', 5, true),
      ],
      totalMinutes: 10,
    })
    const curated = curatedEdgeBases(map)
    expect(curated).toEqual(expect.arrayContaining([
      'curated_xiangyang_outskirts_xiangyang_sword_tomb',
      'curated_gusu_gusu_jiaxing',
      'curated_gusu_jiaxing_gusu_jiaxing_tieqiang_temple',
    ]))
    expect(curated.every(id => id.startsWith('curated_'))).toBe(true)
  })
})
```

路线核对：`洛阳→成都` = `洛阳→长安 120 + 长安→蜀道 30 + 蜀道→成都 30 = 180`；`长安→大理` = `长安→蜀道 30 + 蜀道→成都 30 + 成都→清溪道 30 + 清溪道→大理 30 = 120`。若测试出现其他等价最短路径，按子计划 1 的 `(cost,nodeId,rank)` 顺序断言具体 legs，不要放宽为只断言 ok。

**Step 1-2: 先写 `trunk.test.ts` 并运行确认失败**

Run: `npx vitest run mods/武侠/maps/trunk.test.ts`
Expected: 失败，`songshan_mountain` 等地点不存在、`world_trunk.toml`/`curated_trunk.toml` 不存在。

**Step 3: 按子代理数据包写全部 TOML**

**Step 4: 运行测试与类型检查**

Run: `npx vitest run mods/武侠/maps/trunk.test.ts mods/武侠/maps/map-world.test.ts`
Expected: 2 个测试文件全部通过；`map-world` 诊断 `[]`。

Run: `npm run typecheck`
Expected: 退出码 0。

**Step 5: 提交**

```bash
git add mods/武侠/maps/places mods/武侠/maps/edges mods/武侠/maps/trunk.test.ts
git commit -m "feat(map): migrate wuxia world trunk places and explicit edges"
```

---

### Task 3: 门派（一）中原/北地 + 单点入口

**Files:**
- Modify: `mods/武侠/maps/places/huashan.toml`（追加 10 个地点）
- Modify: `mods/武侠/maps/edges/huashan.toml`（追加 13 条内部边）
- Create: `mods/武侠/maps/places/{shaolin,songshan_pai,wudang,quanzhen,gumu,hengshan_north,taishan,heimuya}.toml`
- Create: `mods/武侠/maps/regions/{shaolin,songshan_pai,wudang,quanzhen,gumu,hengshan_north,taishan,heimuya}.toml`
- Create: `mods/武侠/maps/edges/{shaolin,songshan_pai,wudang,quanzhen,gumu,hengshan_north,taishan,heimuya}.toml`
- Create: `mods/武侠/maps/places/{leigushan,qingliang_temple,wangwu_mountain,feima_escort,shangjia_fort,jinguo,manqing,tianlong_sect,shenlong_island,xixia}.toml`
- Create: `mods/武侠/maps/edges/trunk_north_sects.toml`
- Create: `mods/武侠/maps/edges/curated_north_sects.toml`
- Create: `mods/武侠/maps/sects-north.test.ts`

**Consumes / Produces:**
- Consumes: Task 1/2 helper 与现有 place ID；蓝本 447-549、580-1204 行相关章节；第二张一级图 18 条待建外部原图边；CURATED C24–C25。
- Produces: 8 个门派 region 的入口 place、内部 place/边、擂鼓山 3 个 place（`leigushan` + 天聋地哑谷 + 茅屋，含茅屋权限）、9 个单点入口 place、`edges/trunk_north_sects.toml` 18 条原图外部边、`edges/curated_north_sects.toml` 2 条 CURATED 边（C24–C25，5 分钟）、`sects-north.test.ts`。

**区域数据包（每个子代理只碰自己一组的三个文件；`huashan` 组额外追加已有文件；来源 mermaid/文字链行号见蓝本，边集合逐条转写，除蓝本 CURATED 表明确补边外不得漏/加）：**

| 包 slug | 名称/region id/default | 蓝本 | 必须写出的特殊 ID 与规则 | 区域内校验断言 |
|---|---|---|---|---|
| `huashan`（追加） | 华山派 `huashan_region` → `huashan_trail` | 712-777 行 mermaid；切片已建 7 place（含弟子寝房）/5 条原图内部边 | 追加 10 个地点：正气轩 `huashan_zhengqixuan`、瀑布 `huashan_pubu`、朝阳峰 `huashan_chaoyang_peak`、厨房 `huashan_chufang`、岳不群居 `huashan_yuebuqun_residence`、云台峰 `huashan_yuntai_peak`、华山绝壁 `huashan_juebi`、金蛇秘洞 `huashan_jinshe_cave`、莲花峰 `huashan_lianhua_peak`、华山之巅 `huashan_zhidian`；tags 按蓝本 729-734 行标 `faction_qi`/`faction_jian`/`faction_yin` 仅作记录；弟子寝房已在 Task 1 建为 `huashan_dizi_dorm` 并有 `curated_huashan_dizi_dorm_huashan_training_ground` 15 分钟边，本包不重复；追加剩余 13 条原图内部边（15 分钟，按字典序规则写 `from`/`to`/`id`） | `huashan_` 前缀 place 总数为 17；`huashan_trail→huashan_zhidian` 45 分钟（经云台峰、绝壁）；`huashan_trail→huashan_jinshe_cave` 45 分钟；`huashan_training_ground→huashan_dizi_dorm` 15 分钟（curated） |
| `shaolin` | 少林寺 `shaolin_region` → `shaolin_shaoshi_trail`（少室山道） | 460-545 行 mermaid，21 地点 | 全量 mermaid 边（每条 15，双向）；特殊 ID：少室山道 `shaolin_shaoshi_trail`、知客院 `shaolin_zhikeyuan`、天王殿 `shaolin_tianwangdian`、大雄宝殿 `shaolin_daxiongbaodian`；mermaid 节点字母必须都落成 place | `shaolin_` 前缀 place 恰 21 个；`shaolin_shaoshi_trail→shaolin_zhikeyuan` 15；`shaolin_shaoshi_trail→shaolin_daxiongbaodian` 45 |
| `songshan_pai` | 嵩山派 `songshan_pai_region` → `songshan_pai_chaotian_gate`（朝天门） | 851-886 行 mermaid，11 地点 | 特殊 ID：左冷禅居 `songshan_pai_zuo_residence`；全量 mermaid 边（15，双向） | `songshan_pai_` 前缀 place 恰 11 个；`朝天门→左冷禅居` 沿 mermaid 最短路径 90 分钟且 legs 全为 15 |
| `wudang` | 武当派 `wudang_region` → `wudang_jiejian_pool`（解剑池） | 643-671 行 mermaid，8 地点 | 全量 mermaid 边（15，双向） | `wudang_` 前缀 place 恰 8 个；`解剑池→紫霄宫` 30 分钟 |
| `quanzhen` | 全真教 `quanzhen_region` → `quanzhen_chongyang_gate`（重阳宫山门） | 582-632 行 mermaid，15 地点 | 规范名 `终南后山`，ID `quanzhen_back_mountain`；`后山小溪` ID `quanzhen_back_stream`；全量 mermaid 边（15，双向） | `quanzhen_` 前缀 place 恰 15 个；`山门→三清殿` 15；`终南后山→后山小溪` 15 |
| `gumu` | 古墓派 `gumu_region` → `gumu_gate`（墓门） | 817-848 行 mermaid，10 地点 | 特殊 ID：墓门 `gumu_gate`、入口墓道 `gumu_entrance_tunnel`、起居室 `gumu_living_room`、储藏室 `gumu_storage_room`、厨房 `gumu_kitchen`、练功石室 `gumu_training_chamber`、寒玉床石室 `gumu_cold_jade_chamber`、空棺石室 `gumu_coffin_chamber`、花丛 `gumu_flower_bushes`；全量 mermaid 边（15，双向）；Task 3 **先不写 access_condition** | `gumu_` 前缀 place 恰 10 个；用 `TRAVELERS.gumu_member` 断言 `终南山→古墓派` region 解析到 `gumu_gate` 120 分钟，以及 `墓门→空棺石室` 60 分钟（经入口墓道/起居室/寒玉床石室）；两处都用 `gumu_member`，Task 6 加条件后仍成立 |
| `hengshan_north` | 恒山派 `hengshan_north_region` → `hengshan_north_jinlong_gorge`（金龙峡） | 890-919 行 mermaid，8 地点 | 全量 mermaid 边（15，双向） | `hengshan_north_` 前缀 place 恰 8 个；`金龙峡→悬空寺` 15 |
| `taishan` | 泰山派 `taishan_region` → `taishan_gate`（山门） | 969-979 行文字单链 `山门-经石峪-斗母宫-十八盘-水帘洞-快活三-弟子居-玉皇顶-碧霞祠`，9 地点 | 单链按顺序 8 条双向边（15）；不添加链外边 | `taishan_` 前缀 place 恰 9 个；`山门→碧霞祠` 120 分钟（8 段） |
| `heimuya` | 黑木崖 `heimuya_region` → `heimuya_gorilla_beach`（猩猩滩） | 1149-1204 行 mermaid，16 地点 | 全量 mermaid 边（15，双向） | `heimuya_` 前缀 place 恰 16 个；`猩猩滩→石阶山道` 15 |

**入口 place 与单点子地点（9 个单点入口各写一个仅含 place 的文件，无 region、无内部边；擂鼓山单独见下；原图外部边统一放 `edges/trunk_north_sects.toml`，120 分钟，双向）：**

| 蓝本节点 | place 文件/ID/名 | 连接（原图主干边，120 分钟） |
|---|---|---|
| N31 清凉寺 | `places/qingliang_temple.toml` `qingliang_temple` 清凉寺 | 雁门关 `yanmenguan` ↔ `qingliang_temple` |
| N26 王屋山 | `places/wangwu_mountain.toml` `wangwu_mountain` 王屋山 | 洛阳 `luoyang` ↔ `wangwu_mountain` |
| N27 飞马镖局 | `places/feima_escort.toml` `feima_escort` 飞马镖局 | 长安 `changan` ↔ `feima_escort` |
| N29 商家堡 | `places/shangjia_fort.toml` `shangjia_fort` 商家堡 | 山东 `shandong` ↔ `shangjia_fort` |
| N33 金国 | `places/jinguo.toml` `jinguo` 金国 | 燕京 `yanjing` ↔ `jinguo` |
| N34 满清 | `places/manqing.toml` `manqing` 满清 | 长白山 `changbaishan` ↔ `manqing` |
| N35 天龙门 | `places/tianlong_sect.toml` `tianlong_sect` 天龙门 | 长白山 `changbaishan` ↔ `tianlong_sect` |
| N36 神龙岛 | `places/shenlong_island.toml` `shenlong_island` 神龙岛 | 长白山 `changbaishan` ↔ `shenlong_island` |
| N37 西夏 | `places/xixia.toml` `xixia` 西夏 | 灵州 `lingzhou` ↔ `xixia` |

**擂鼓山（N6，Task 3 同一 `places/leigushan.toml`，3 个 place；CURATED C24–C25）：**

- `leigushan` 擂鼓山（parent 省略，`tags = ["mountain"]`）；`leigushan_tianlong_diyagu` 天聋地哑谷（parent `leigushan`，`tags = ["mountain_child","valley"]`）；`leigushan_maowu` 茅屋（parent `leigushan`，`tags = ["leigushan","residence","hidden"]`，`access_condition = 'traveler.id == "wu_yazi" || traveler.id == "su_xinghe"'`）。
- 原图主干边：`songshan_mountain ↔ leigushan`（120，`edge_`，in `edges/trunk_north_sects.toml`）。
- CURATED 边（`edges/curated_north_sects.toml`，5 分钟，`curated_`）：`leigushan ↔ leigushan_tianlong_diyagu`、`leigushan_tianlong_diyagu ↔ leigushan_maowu`。不接 region；茅屋由天聋地哑谷进入，权限在 `places/leigushan.toml` 同步写入。

**`edges/trunk_north_sects.toml` 的外部边（8 条 region 入口 + 10 条单点 = 18 条，按字典序规则写 `from = min`、`to = max`、`id="edge_<from>_<to>"`，`time_cost=120`，`bidirectional=true`）：**

```text
xiangyang ↔ wudang_jiejian_pool
songshan_mountain ↔ shaolin_shaoshi_trail
songshan_mountain ↔ songshan_pai_chaotian_gate
zhongnan_mountain ↔ quanzhen_chongyang_gate
zhongnan_mountain ↔ gumu_gate
yanmenguan ↔ hengshan_north_jinlong_gorge
shandong ↔ taishan_gate
yanmenguan ↔ heimuya_gorilla_beach
songshan_mountain ↔ leigushan
yanmenguan ↔ qingliang_temple
luoyang ↔ wangwu_mountain
changan ↔ feima_escort
shandong ↔ shangjia_fort
yanjing ↔ jinguo
changbaishan ↔ manqing
changbaishan ↔ tianlong_sect
changbaishan ↔ shenlong_island
lingzhou ↔ xixia
```

**真实 TOML 示例**

`regions/taishan.toml`：

```toml
[[regions]]
id = "taishan_region"
name = "泰山派"
type = "sect"
tags = ["sect", "taishan"]
default_entry = "taishan_gate"
```

`places/taishan.toml`（节选，chain 全部 9 个地点都写）：

```toml
[[places]]
id = "taishan_gate"
name = "山门"
type = "gate"
parent = "taishan_region"
tags = ["sect_entrance", "taishan"]

[[places]]
id = "taishan_jingshiyu"
name = "经石峪"
type = "site"
parent = "taishan_region"
tags = ["taishan"]
```

`edges/taishan.toml`（节选，沿文字链顺序写 8 条）：

```toml
[[edges]]
id = "edge_taishan_gate_taishan_jingshiyu"
from = "taishan_gate"
to = "taishan_jingshiyu"
time_cost = 15
bidirectional = true
```

`edges/trunk_north_sects.toml`（节选；`gumu_gate` < `zhongnan_mountain`）：

```toml
[[edges]]
id = "edge_gumu_gate_zhongnan_mountain"
from = "gumu_gate"
to = "zhongnan_mountain"
time_cost = 120
bidirectional = true
```

`places/leigushan.toml`（完整 3 个 place，含茅屋权限）：

```toml
[[places]]
id = "leigushan"
name = "擂鼓山"
type = "mountain"
tags = ["mountain"]

[[places]]
id = "leigushan_tianlong_diyagu"
name = "天聋地哑谷"
type = "valley"
parent = "leigushan"
tags = ["mountain_child", "valley"]

[[places]]
id = "leigushan_maowu"
name = "茅屋"
type = "residence"
parent = "leigushan"
tags = ["leigushan", "residence", "hidden"]
access_condition = 'traveler.id == "wu_yazi" || traveler.id == "su_xinghe"'
```

`edges/curated_north_sects.toml`（2 条，字典序，5 分钟）：

```toml
[[edges]]
id = "curated_leigushan_leigushan_tianlong_diyagu"
from = "leigushan"
to = "leigushan_tianlong_diyagu"
time_cost = 5
bidirectional = true

[[edges]]
id = "curated_leigushan_maowu_leigushan_tianlong_diyagu"
from = "leigushan_maowu"
to = "leigushan_tianlong_diyagu"
time_cost = 5
bidirectional = true
```

**`sects-north.test.ts` 必须断言：**

```ts
import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, curatedEdgeBases, planFor, routeLeg, TRAVELERS } from './test-helpers'

const map = compileWuxiaMap().map

describe('北地/中原门派与入口', () => {
  it('区域目标解析到默认入口', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'shaolin_region')).toEqual({
      ok: true,
      destination: 'shaolin_shaoshi_trail',
      legs: [routeLeg('luoyang', 'songshan_mountain', 120), routeLeg('songshan_mountain', 'shaolin_shaoshi_trail', 120)],
      totalMinutes: 240,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'xiangyang', 'wudang_region')).toMatchObject({ ok: true, destination: 'wudang_jiejian_pool', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'yanmenguan', 'heimuya_region')).toMatchObject({ ok: true, destination: 'heimuya_gorilla_beach', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.gumu_member, 'zhongnan_mountain', 'gumu_region')).toMatchObject({ ok: true, destination: 'gumu_gate', totalMinutes: 120 })
  })

  it('华山全量内部路线（含弟子寝房）、单点入口与 region 不可作起点', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_trail', 'huashan_zhidian')).toEqual({
      ok: true,
      destination: 'huashan_zhidian',
      legs: [
        routeLeg('huashan_trail', 'huashan_yuntai_peak', 15),
        routeLeg('huashan_yuntai_peak', 'huashan_juebi', 15),
        routeLeg('huashan_juebi', 'huashan_zhidian', 15),
      ],
      totalMinutes: 45,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'luoyang', 'wangwu_mountain')).toMatchObject({ ok: true, totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'shaolin_region', 'wangwu_mountain')).toEqual({ ok: false, reason: 'invalid_origin' })
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('huashan_')).length).toBe(17)
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_training_ground', 'huashan_dizi_dorm')).toEqual({
      ok: true,
      destination: 'huashan_dizi_dorm',
      legs: [routeLeg('huashan_training_ground', 'huashan_dizi_dorm', 15, true)],
      totalMinutes: 15,
    })
  })

  it('擂鼓山保留天聋地哑谷/茅屋并补 CURATED 5 分钟边；茅屋具名权限生效', () => {
    expect(map.catalog.placeMap.get('leigushan_tianlong_diyagu')).toMatchObject({ name: '天聋地哑谷', parent: 'leigushan' })
    expect(map.catalog.placeMap.get('leigushan_maowu')).toMatchObject({ name: '茅屋', parent: 'leigushan' })
    expect(planFor(map, TRAVELERS.ordinary, 'songshan_mountain', 'leigushan')).toMatchObject({ ok: true, totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'leigushan', 'leigushan_tianlong_diyagu')).toEqual({
      ok: true,
      destination: 'leigushan_tianlong_diyagu',
      legs: [routeLeg('leigushan', 'leigushan_tianlong_diyagu', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'leigushan_tianlong_diyagu', 'leigushan_maowu')).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 'leigushan_maowu',
      obstacles: [{
        edgeId: routeLeg('leigushan_tianlong_diyagu', 'leigushan_maowu', 5, true).edgeId,
        destination: 'leigushan_maowu',
        condition: 'traveler.id == "wu_yazi" || traveler.id == "su_xinghe"',
      }],
    })
    for (const actor of [TRAVELERS.wu_yazi, TRAVELERS.su_xinghe]) {
      expect(planFor(map, actor, 'leigushan_tianlong_diyagu', 'leigushan_maowu')).toEqual({
        ok: true,
        destination: 'leigushan_maowu',
        legs: [routeLeg('leigushan_tianlong_diyagu', 'leigushan_maowu', 5, true)],
        totalMinutes: 5,
      })
    }
    expect(curatedEdgeBases(map)).toEqual(expect.arrayContaining([
      'curated_leigushan_leigushan_tianlong_diyagu',
      'curated_leigushan_maowu_leigushan_tianlong_diyagu',
    ]))
  })
})
```

每个区域数据包还必须在同一测试文件追加该包的“区域内校验断言”（见上表），且受限/私有检查只使用 helper 的合成 traveler。

**Step 1-2: 先写 `sects-north.test.ts` 并运行确认失败**

Run: `npx vitest run mods/武侠/maps/sects-north.test.ts`
Expected: 失败，区域与入口地点不存在。

**Step 3: 各子代理按区域数据包写 TOML；写 `trunk_north_sects.toml` 与 `curated_north_sects.toml`**

**Step 4: 运行测试与类型检查**

Run: `npx vitest run mods/武侠/maps/sects-north.test.ts mods/武侠/maps/map-world.test.ts`
Expected: 2 个测试文件全部通过；`map-world` 诊断 `[]`；所有新增 place 有至少一条边。

Run: `npm run typecheck`
Expected: 退出码 0。

**Step 5: 提交**

```bash
git add mods/武侠/maps/places mods/武侠/maps/regions mods/武侠/maps/edges mods/武侠/maps/sects-north.test.ts
git commit -m "feat(map): migrate wuxia north and central sects with explicit entries"
```

---

### Task 4: 门派（二）南/西南/西部 + 文字单链与单点入口

**Files:**
- Create: `mods/武侠/maps/places/{emei,qingcheng,kunlun_pai,kongtong,wudu,xingxiu,yaowang,hengshan_south,mizong,xueshan,taohua,tiezhang}.toml`
- Create: `mods/武侠/maps/regions/{emei,qingcheng,kunlun_pai,kongtong,wudu,xingxiu,yaowang,hengshan_south,mizong,xueshan,taohua,tiezhang}.toml`
- Create: `mods/武侠/maps/edges/{emei,qingcheng,kunlun_pai,kongtong,wudu,xingxiu,yaowang,hengshan_south,mizong,xueshan,taohua,tiezhang}.toml`
- Create: `mods/武侠/maps/places/{taiwan_zheng,dali_duan,tianlong_temple,mu_prince_mansion,wanjie_valley,shennong_gang,qinghai_black_sect,zhuwu_manor,guangming_peak,dalun_temple,jingang_sect,baituo_manor,huibu}.toml`
- Create: `mods/武侠/maps/edges/trunk_south_sects.toml`
- Create: `mods/武侠/maps/edges/curated_south_sects.toml`
- Create: `mods/武侠/maps/sects-south.test.ts`

**Consumes / Produces:**
- Consumes: Task 1/2 helper 与 ID；蓝本 449-454、548-553、555-641、674-709、780-815、922-985、1141-1147 行中列出的区域；第二张图 27 条原图外部边；CURATED C26–C31。
- Produces: 12 个区域（含 `tiezhang_region` 全部 5 个 place、`mizong_region` 5 个 place）、13 个单点 place、`edges/trunk_south_sects.toml` 27 条原图外部边、`edges/curated_south_sects.toml` 6 条 CURATED 边（C26–C31，15 分钟）、`sects-south.test.ts`。

**区域数据包：**

| 包 slug | 名称/region id/default | 来源 | 规则/特殊 ID | 区域校验断言 |
|---|---|---|---|---|
| `emei` | 峨嵋派 `emei_region` → `emei_gate`（山门） | 674-709 行 mermaid | 9 地点、全量 mermaid 边（15，双向） | `emei_` 前缀 place 恰 9；`山门→金顶` 30 |
| `qingcheng` | 青城派 `qingcheng_region` → `qingcheng_gate`（山门） | 962-967 行文字链 `山门-松风观-老君阁-天师洞` | 4 地点、3 条链边（15） | 前缀恰 4；`山门→天师洞` 45 |
| `kunlun_pai` | 昆仑派 `kunlun_pai_region` → `kunlun_pai_sansheng_ao`（三圣坳） | 981-985 行文字链 `三圣坳-三圣堂-居室` | 3 地点、2 条链边（15）；不使用 `kunlun_` 以外的其他前缀 | 前缀恰 3；`三圣坳→居室` 30 |
| `kongtong` | 崆峒派 `kongtong_region` → `kongtong_tianti`（天梯石阶） | 811-815 行文字链 `天梯石阶-雷声峰-药王洞` | 3 地点、2 条链边（15） | 前缀恰 3；`天梯石阶→药王洞` 30 |
| `wudu` | 五毒教 `wudu_region` → `wudu_ridge`（五毒岭） | 922-943 行 mermaid | 5 地点、全量 mermaid 边（15） | 前缀恰 5；`五毒岭→议事厅` 15 |
| `xingxiu` | 星宿海 `xingxiu_region` → `xingxiu_peak`（星宿海畔，默认点） | 548-553 行文字链 `星宿海湿地-星宿海畔-深谷-深处的山洞` | 4 地点、3 条链边（15）；默认点可在链中间 | 前缀恰 4；`星宿海畔→深处的山洞` 30；`星宿海湿地→星宿海畔` 15 |
| `yaowang` | 药王庄 `yaowang_region` → `yaowang_garden`（花圃） | 449-454 行文字链 `花圃-程灵素居-药田-铁铸大屋` | 4 地点、3 条链边（15） | 前缀恰 4；`花圃→铁铸大屋` 45 |
| `hengshan_south` | 衡山派 `hengshan_south_region` → `hengshan_south_gate`（山门） | 946-959 行 mermaid | 3 地点、2 条 mermaid 边（15） | 前缀恰 3；`山门→回雁峰` 30 |
| `mizong` | 密宗 `mizong_region` → `mizong_gate`（山门） | 635-641 行文字 `山门-大殿-供灯油处-静室、僧舍` | 5 地点；特殊 ID：山门 `mizong_gate`、大殿 `mizong_dadian`、供灯油处 `mizong_gongdengyou`、静室 `mizong_jingshi`、僧舍 `mizong_sengshe`（后三者 parent 均 `mizong_region`）；原图线性链 `山门-大殿-供灯油处` 写 2 条 `edge_`（15，在 `edges/mizong.toml`）；CURATED C30/C31：`供灯油处↔静室`、`供灯油处↔僧舍` 各 15（在 `edges/curated_south_sects.toml`） | 前缀恰 5；`山门→供灯油处` 30；`供灯油处→静室`/`僧舍` 各 15（curated）；`mizong_gongdengyou→mizong_jingshi` 15 |
| `xueshan` | 雪山派 `xueshan_region` → `xueshan_plaza`（广场） | 780-808 行 mermaid，标题“凌霄城（雪山派）” | 8 地点、全量 mermaid 边（15）；tags 含 `xueshan`、`lingxiao` | 前缀恰 8；`广场→弟子居` 30（经演武场） |
| `taohua` | 桃花岛 `taohua_region` → `taohua_island_beach`（海滩） | 555-578 行 mermaid | 6 地点、全量 mermaid 边（15）；Task 4 不写条件 | 前缀恰 6；`海滩→桃林` 15 |
| `tiezhang` | 铁掌帮 `tiezhang_region` → `tiezhang_peak`（铁掌峰） | 1141-1147 行，全部 5 个地点 | 5 地点，均 parent `tiezhang_region`：铁掌峰 `tiezhang_peak`、铁掌帮大堂 `tiezhang_hall`、居所 `tiezhang_residence`、囚牢 `tiezhang_prison`、山洞 `tiezhang_cave`；CURATED C26–C29（15）：`tiezhang_peak↔tiezhang_hall`、`tiezhang_hall↔tiezhang_residence`、`tiezhang_hall↔tiezhang_prison`、`tiezhang_peak↔tiezhang_cave`，在 `edges/curated_south_sects.toml` | 前缀恰 5；`衡阳→铁掌峰` 120；`铁掌峰→大堂` 15（curated）；`大堂→居所`/`囚牢` 15；`铁掌峰→山洞` 15 |

**单点入口 place（13 个；文件 `places/<id>.toml`，仅 `[[places]]`，无 region/内部边；外部边写 `edges/trunk_south_sects.toml`，120 分钟双向）：**

| 蓝本节点 | ID / 文件名 / 名 | 外部连接 |
|---|---|---|
| N13 台湾郑氏 | `taiwan_zheng` | 福州 `fuzhou` ↔ `taiwan_zheng` |
| N14 大理段氏 | `dali_duan` | 大理 `dali` ↔ `dali_duan`；`dali_duan` ↔ `tianlong_temple` |
| N15 天龙寺 | `tianlong_temple` | 大理 `dali` ↔ `tianlong_temple` |
| N16 沐王府 | `mu_prince_mansion` | 大理 `dali` ↔ `mu_prince_mansion` |
| N18 万劫谷 | `wanjie_valley` | 大理 `dali` ↔ `wanjie_valley` |
| N19 神农帮 | `shennong_gang` | 无量山 `wuliang_mountain` ↔ `shennong_gang` |
| N38 青海黑教 | `qinghai_black_sect` | 青海 `qinghai` ↔ `qinghai_black_sect` |
| N41 朱武连环庄 | `zhuwu_manor` | 昆仑山 `kunlun_mountain` ↔ `zhuwu_manor` |
| N43 光明顶 | `guangming_peak` | 昆仑山 `kunlun_mountain` ↔ `guangming_peak` |
| N45 大轮寺 | `dalun_temple` | 大雪山 `daxueshan` ↔ `dalun_temple` |
| N47 金刚门 | `jingang_sect` | 西域 `xiyu` ↔ `jingang_sect` |
| N48 白驼山庄 | `baituo_manor` | 西域 `xiyu` ↔ `baituo_manor` |
| N50 回部 | `huibu` | 天山 `tianshan` ↔ `huibu` |

**`edges/trunk_south_sects.toml` 必须恰好包含 27 条（13 条区域入口 + 14 条单点边；按字典序规则写 `from = min`、`to = max`、`id="edge_<from>_<to>"`，`time_cost=120`，`bidirectional=true`）：**

```text
chengdu ↔ emei_gate
chengdu ↔ qingcheng_gate
kunlun_mountain ↔ kunlun_pai_sansheng_ao
changan ↔ kongtong_tianti
hengyang ↔ wudu_ridge
qinghai ↔ xingxiu_peak
chengdu ↔ yaowang_garden
hengyang ↔ yaowang_garden
hengyang ↔ hengshan_south_gate
xizang ↔ mizong_gate
daxueshan ↔ xueshan_plaza
hangzhou ↔ taohua_island_beach
hengyang ↔ tiezhang_peak
fuzhou ↔ taiwan_zheng
dali ↔ dali_duan
dali_duan ↔ tianlong_temple
dali ↔ tianlong_temple
dali ↔ mu_prince_mansion
dali ↔ wanjie_valley
wuliang_mountain ↔ shennong_gang
qinghai ↔ qinghai_black_sect
kunlun_mountain ↔ zhuwu_manor
kunlun_mountain ↔ guangming_peak
daxueshan ↔ dalun_temple
xiyu ↔ jingang_sect
xiyu ↔ baituo_manor
tianshan ↔ huibu
```

**真实 TOML 示例**

`places/mizong.toml`：

```toml
[[places]]
id = "mizong_gate"
name = "山门"
type = "gate"
parent = "mizong_region"
tags = ["sect_entrance", "mizong"]

[[places]]
id = "mizong_dadian"
name = "大殿"
type = "hall"
parent = "mizong_region"
tags = ["mizong"]

[[places]]
id = "mizong_gongdengyou"
name = "供灯油处"
type = "room"
parent = "mizong_region"
tags = ["mizong"]

[[places]]
id = "mizong_jingshi"
name = "静室"
type = "room"
parent = "mizong_region"
tags = ["mizong"]

[[places]]
id = "mizong_sengshe"
name = "僧舍"
type = "room"
parent = "mizong_region"
tags = ["mizong"]
```

`edges/curated_south_sects.toml`（6 条：C26–C31，15 分钟，按字典序）：

```toml
[[edges]]
id = "curated_tiezhang_hall_tiezhang_peak"
from = "tiezhang_hall"
to = "tiezhang_peak"
time_cost = 15
bidirectional = true

[[edges]]
id = "curated_tiezhang_hall_tiezhang_residence"
from = "tiezhang_hall"
to = "tiezhang_residence"
time_cost = 15
bidirectional = true

[[edges]]
id = "curated_tiezhang_hall_tiezhang_prison"
from = "tiezhang_hall"
to = "tiezhang_prison"
time_cost = 15
bidirectional = true

[[edges]]
id = "curated_tiezhang_cave_tiezhang_peak"
from = "tiezhang_cave"
to = "tiezhang_peak"
time_cost = 15
bidirectional = true

[[edges]]
id = "curated_mizong_gongdengyou_mizong_jingshi"
from = "mizong_gongdengyou"
to = "mizong_jingshi"
time_cost = 15
bidirectional = true

[[edges]]
id = "curated_mizong_gongdengyou_mizong_sengshe"
from = "mizong_gongdengyou"
to = "mizong_sengshe"
time_cost = 15
bidirectional = true
```

`edges/mizong.toml`：

```toml
[[edges]]
id = "edge_mizong_dadian_mizong_gate"
from = "mizong_dadian"
to = "mizong_gate"
time_cost = 15
bidirectional = true

[[edges]]
id = "edge_mizong_dadian_mizong_gongdengyou"
from = "mizong_dadian"
to = "mizong_gongdengyou"
time_cost = 15
bidirectional = true
```

**`sects-south.test.ts` 必须断言：**

```ts
import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, curatedEdgeBases, planFor, routeLeg, TRAVELERS } from './test-helpers'

const map = compileWuxiaMap().map

describe('南/西南/西部门派与单点入口', () => {
  it('区域目标解析与主干入口成本', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'chengdu', 'emei_region')).toEqual({
      ok: true,
      destination: 'emei_gate',
      legs: [routeLeg('chengdu', 'emei_gate', 120)],
      totalMinutes: 120,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'hengyang', 'yaowang_region')).toMatchObject({ ok: true, destination: 'yaowang_garden', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'chengdu', 'yaowang_region')).toMatchObject({ ok: true, destination: 'yaowang_garden', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'xizang', 'mizong_region')).toMatchObject({ ok: true, destination: 'mizong_gate', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'changan', 'kongtong_region')).toMatchObject({ ok: true, destination: 'kongtong_tianti', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'hangzhou', 'taohua_region')).toMatchObject({ ok: true, destination: 'taohua_island_beach', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'hengyang', 'tiezhang_region')).toMatchObject({ ok: true, destination: 'tiezhang_peak', totalMinutes: 120 })
  })

  it('文字单链、保留的密宗/铁掌帮内部点与前缀计数', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'mizong_gate', 'mizong_gongdengyou')).toEqual({
      ok: true,
      destination: 'mizong_gongdengyou',
      legs: [routeLeg('mizong_gate', 'mizong_dadian', 15), routeLeg('mizong_dadian', 'mizong_gongdengyou', 15)],
      totalMinutes: 30,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'tianlong_temple', 'dali_duan')).toMatchObject({ ok: true, totalMinutes: 120 })
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('mizong_')).length).toBe(5)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('tiezhang_')).length).toBe(5)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('xueshan_')).length).toBe(8)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('taohua_')).length).toBe(6)
  })

  it('密宗静室/僧舍与铁掌帮 4 个内部连接为 CURATED 15 分钟边', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'mizong_gongdengyou', 'mizong_jingshi')).toEqual({
      ok: true,
      destination: 'mizong_jingshi',
      legs: [routeLeg('mizong_gongdengyou', 'mizong_jingshi', 15, true)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'mizong_gongdengyou', 'mizong_sengshe')).toEqual({
      ok: true,
      destination: 'mizong_sengshe',
      legs: [routeLeg('mizong_gongdengyou', 'mizong_sengshe', 15, true)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'tiezhang_peak', 'tiezhang_hall')).toEqual({
      ok: true,
      destination: 'tiezhang_hall',
      legs: [routeLeg('tiezhang_peak', 'tiezhang_hall', 15, true)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'tiezhang_peak', 'tiezhang_cave')).toEqual({
      ok: true,
      destination: 'tiezhang_cave',
      legs: [routeLeg('tiezhang_peak', 'tiezhang_cave', 15, true)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'tiezhang_peak', 'tiezhang_residence')).toEqual({
      ok: true,
      destination: 'tiezhang_residence',
      legs: [routeLeg('tiezhang_peak', 'tiezhang_hall', 15, true), routeLeg('tiezhang_hall', 'tiezhang_residence', 15, true)],
      totalMinutes: 30,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'tiezhang_peak', 'tiezhang_prison')).toEqual({
      ok: true,
      destination: 'tiezhang_prison',
      legs: [routeLeg('tiezhang_peak', 'tiezhang_hall', 15, true), routeLeg('tiezhang_hall', 'tiezhang_prison', 15, true)],
      totalMinutes: 30,
    })
    expect(curatedEdgeBases(map)).toEqual(expect.arrayContaining([
      'curated_tiezhang_hall_tiezhang_peak',
      'curated_tiezhang_hall_tiezhang_residence',
      'curated_tiezhang_hall_tiezhang_prison',
      'curated_tiezhang_cave_tiezhang_peak',
      'curated_mizong_gongdengyou_mizong_jingshi',
      'curated_mizong_gongdengyou_mizong_sengshe',
    ]))
  })
})
```

各区域数据包必须在同一测试文件追加上表的区块内断言（链式区域断言起终点成本，mermaid 区域至少一个两跳/一跳成本，单点入口至少一条路线 or 前缀存在性）。`taohua_` 等前缀只用于 placeMap 计数，不要拿边 ID 计数。

**Step 1-2: 先写 `sects-south.test.ts` 运行确认失败**

Run: `npx vitest run mods/武侠/maps/sects-south.test.ts`
Expected: 失败，`emei_gate` 等不存在、`trunk_south_sects.toml`/`curated_south_sects.toml` 不存在。

**Step 3: 按包写全部 TOML；写 `trunk_south_sects.toml` 与 `curated_south_sects.toml`**

**Step 4: 运行测试与类型检查**

Run: `npx vitest run mods/武侠/maps/sects-south.test.ts mods/武侠/maps/map-world.test.ts`
Expected: 2 个测试文件全部通过；`map-world` 诊断 `[]`。

Run: `npm run typecheck`
Expected: 退出码 0。

**Step 5: 提交**

```bash
git add mods/武侠/maps/places mods/武侠/maps/regions mods/武侠/maps/edges mods/武侠/maps/sects-south.test.ts
git commit -m "feat(map): migrate wuxia south and southwest sects with chained rooms"
```

---

### Task 5: 势力地点、三级房间与剩余入口（蒙古 / 无量山系 / 浴池 / 燕子坞 / 罗刹）

**Files:**
- Create: `mods/武侠/maps/places/{mantuo,meizhuang,piaomiao,jueqing,xiake,menggu}.toml`
- Create: `mods/武侠/maps/regions/{mantuo,meizhuang,piaomiao,jueqing,xiake,menggu}.toml`
- Create: `mods/武侠/maps/edges/{mantuo,meizhuang,piaomiao,jueqing,xiake}.toml`
- Modify: `mods/武侠/maps/places/wuliang.toml`（追加无量山山谷/琅嬛福地、无量剑派与其 3 个三级房间，共 6 个新 place，含琅嬛福地权限）
- Create: `mods/武侠/maps/places/yanziwu.toml`
- Create: `mods/武侠/maps/places/luocha.toml`
- Modify: `mods/武侠/maps/places/yanjing.toml`（追加完颜府）
- Create: `mods/武侠/maps/edges/trunk_factions.toml`
- Create: `mods/武侠/maps/edges/curated_factions.toml`
- Create: `mods/武侠/maps/factions.test.ts`

**Consumes / Produces:**
- Consumes: Task 1/2 helper 与 ID；Task 2 的 `yanjing_outskirts`/`wuliang_mountain`；蓝本 990-1138、1206-1299、361-367、435、1030-1035、1303-1309 行；第二张图 12 条原图外部边；CURATED C32–C43。
- Produces: 6 个势力 region（`menggu_region` 5 个 place、`mantuo_region` 11 个 place、其余 4 区域按 mermaid）、5 个完整 mermaid 势力、无量山系 7 个 place（无量山+山谷+福地+无量剑派+3 房间，其中 6 个新加）、完颜府、`yanziwu`/`luocha` 单点、`edges/trunk_factions.toml` 12 条原图外部边（11 条 120 分钟 + `yanmen_road↔menggu_desert` 30 分钟）、`edges/curated_factions.toml` 12 条 CURATED 边（C32–C43，5/15 分钟）、`factions.test.ts`。

**区域数据包：**

| 包 slug | 名称/region id/default | 来源 | 特殊 ID/规则 | 区域校验断言 |
|---|---|---|---|---|
| `mantuo` | 曼陀山庄 `mantuo_region` → `mantuo_camellia_garden`（山茶花圃） | 990-1028 行 mermaid（11 节点，含孤立 `浴池`）；CURATED C32 | 11 地点；特殊 ID：山茶花圃 `mantuo_camellia_garden`、后花园 `mantuo_back_garden`、琅嬛玉洞 `mantuo_langhuan_cave`、正房 `mantuo_main_room`、浴池 `mantuo_bathhouse`（parent `mantuo_main_room`，tags `["mantuo","bath","private"]`）；原图 mermaid 边 11 条（15，在 `edges/mantuo.toml`）；CURATED `mantuo_main_room↔mantuo_bathhouse` 5（在 `edges/curated_factions.toml`）；Task 5 先不写琅嬛玉洞条件 | 前缀恰 11；`山茶花圃→厅堂` 30（经云锦楼）；`后花园→琅嬛玉洞` 用 `TRAVELERS.wang_yuyan` 断言 15（Task 6 加条件后仍成立）；`mantuo_main_room→mantuo_bathhouse` 5（curated）；“浴池”存在且 parent 正房 |
| `meizhuang` | 梅庄 `meizhuang_region` → `meizhuang_front_gate`（正门） | 1037-1071 行 mermaid，10 地点 | 特殊 ID：正门 `meizhuang_front_gate`、内室 `meizhuang_inner_room`、地牢 `meizhuang_dungeon`；全量 mermaid 边（9 条，15，双向）；Task 5 先不写条件 | 前缀恰 10；`正门→厢房` 30（经小院）；`内室→地牢` 用 `TRAVELERS.meizhuang_member` 断言 15（Task 6 加条件后仍成立） |
| `piaomiao` | 天山缥缈峰 `piaomiao_region` → `piaomiao_foot`（缥缈峰下） | 1073-1138 行 mermaid 17 地点 + bullet-only 断崖，共 18 地点；CURATED C43 | 特殊 ID：缥缈峰下 `piaomiao_foot`、缥缈峰后山 `piaomiao_back_mountain`、灵鹫宫石壁 `piaomiao_lingjiu_cliff`、断崖 `piaomiao_cliff`（parent `piaomiao_region`，tags `["piaomiao","cliff"]`，CURATED C43）；全量 mermaid 边（15，双向）；Task 5 先不写条件 | 前缀恰 18；`缥缈峰下→铁索孤桥` 15；`铁索孤桥→断崖` 15（curated）；`缥缈峰后山→灵鹫宫石壁` 用 `TRAVELERS.lingjiu_member` 断言 15（Task 6 加条件后仍成立） |
| `jueqing` | 绝情谷 `jueqing_region` → `jueqing_valley_mouth`（谷口） | 1206-1264 行 mermaid，17 地点 | 全量 mermaid 边（17 条，15，双向） | 前缀恰 17；`谷口→水仙山庄大厅` 15；`寒潭→绝情谷底` 15 |
| `xiake` | 侠客岛 `xiake_region` → `xiake_beach`（海滩） | 1267-1299 行 mermaid，9 地点 | 全量 mermaid 边（8 条，15，双向） | 前缀恰 9；`海滩→山路` 15 |
| `menggu` | 蒙古 `menggu_region` → `menggu_desert`（大漠） | 1030-1035 行；全部 5 地点；CURATED C33–C36 | 5 地点：大漠 `menggu_desert`（parent `menggu_region`）；悬崖 `menggu_cliff`（parent `menggu_desert`，tags `["menggu","third_level","cliff"]`）；民居 `menggu_dwellings`、贵族蒙古包 `menggu_noble_yurt`、蒙古大帐 `menggu_khan_tent`（均 parent `menggu_region`）；CURATED：`大漠↔悬崖` 5、`大漠↔民居` 15、`民居↔贵族蒙古包` 15、`贵族蒙古包↔大帐` 15（均 `edges/curated_factions.toml`） | 前缀恰 5；`大漠→悬崖` 5（curated）；`大漠→蒙古大帐` 45（三段 15 curated）；存在民居/贵族蒙古包/大帐 |
| `wuliang`（追加） | 无量山系：无量山山谷 `wuliang_valley`、琅嬛福地 `wuliang_langhuan_fudi`、无量剑派 `wuliang_sword_sect`（均 place） | 361-367 行；`无量山山谷-琅嬛福地` 权限；无量剑派 3 个缩进房间；CURATED C37–C41 | 在 `places/wuliang.toml` 追加 6 个 place：山谷 `wuliang_valley`（parent `wuliang_mountain`，tags `["wuliang","valley"]`）、福地 `wuliang_langhuan_fudi`（parent `wuliang_valley`，tags `["wuliang","relic","hidden"]`，`access_condition = 'traveler.id == "li_canghai" || traveler.id == "wu_yazi" || traveler.id == "li_qiushui" || traveler.id == "ding_chunqiu"'`）、无量剑派 `wuliang_sword_sect`（parent `wuliang_mountain`）、无量玉壁 `wuliang_sword_sect_yubi`、剑湖 `wuliang_sword_sect_jianhu`、剑湖宫 `wuliang_sword_sect_jianhugong`（三房间 parent `wuliang_sword_sect`）；`edges/curated_factions.toml`：无量山↔山谷 5、山谷↔福地 5、无量剑派↔三房间各 5（C37–C41）；原图主图边 `无量山↔无量剑派` 120 在 `trunk_factions.toml` | `wuliang_` 前缀 place 恰 7；`wuliang_sword_sect` 前缀 place 恰 4；`无量山→无量剑派` 120；`无量山→无量山山谷` 5（curated）；`无量剑派→剑湖宫` 5（curated）；福地权限对 `li_canghai`/`wu_yazi` 放行、普通旅行者阻挡 |
| `yanjing`（追加） | 完颜府 `yanjing_wanyan_mansion`（place） | 433-435 行，三级缩进；CURATED C42 | `places/yanjing.toml` 追加 place（parent `yanjing_outskirts`，tags `["third_level","yanjing"]`）；`edges/curated_factions.toml` 写 `curated_yanjing_outskirts_yanjing_wanyan_mansion`（5，双向） | `燕京城外→完颜府` 5（curated） |
| 单点 `yanziwu` | 燕子坞 `yanziwu` | 主图 N9；内部无地图 | 仅 place 文件；无内部边；原图外部边见下 | 存在且 name=燕子坞 |
| 单点 `luocha` | 罗刹 `luocha` | 主图 N52；内部无地图 | 仅 place 文件 | 存在且 name=罗刹 |

**`edges/trunk_factions.toml` 必须恰好包含 12 条原图外部边（11 条 120 分钟，`yanmen_road ↔ menggu_desert` 因涉及道路 place 取 30 分钟；双向，按字典序规则写 `from`/`to`/`id="edge_<from>_<to>"`）：**

```text
taihu_lake ↔ mantuo_camellia_garden
mantuo_camellia_garden ↔ yanziwu
taihu_lake ↔ yanziwu
xihu_lake ↔ meizhuang_front_gate
chengdu ↔ jueqing_valley_mouth
fuzhou ↔ xiake_beach
tianshan ↔ piaomiao_foot
zhangjiakou ↔ menggu_desert
lingzhou ↔ menggu_desert
yanmen_road ↔ menggu_desert
menggu_desert ↔ luocha
wuliang_mountain ↔ wuliang_sword_sect
```

**真实 TOML 示例**

`places/menggu.toml`（完整 5 个 place）：

```toml
[[places]]
id = "menggu_desert"
name = "大漠"
type = "desert"
parent = "menggu_region"
tags = ["faction_territory", "menggu"]

[[places]]
id = "menggu_cliff"
name = "悬崖"
type = "cliff"
parent = "menggu_desert"
tags = ["menggu", "third_level", "cliff"]

[[places]]
id = "menggu_dwellings"
name = "民居"
type = "settlement"
parent = "menggu_region"
tags = ["menggu", "faction_territory"]

[[places]]
id = "menggu_noble_yurt"
name = "贵族蒙古包"
type = "yurt"
parent = "menggu_region"
tags = ["menggu", "faction_territory"]

[[places]]
id = "menggu_khan_tent"
name = "蒙古大帐"
type = "tent"
parent = "menggu_region"
tags = ["menggu", "faction_territory"]
```

`places/mantuo.toml`（追加/定义浴池与正房相关条目）：

```toml
[[places]]
id = "mantuo_main_room"
name = "正房"
type = "residence"
parent = "mantuo_region"
tags = ["mantuo"]

[[places]]
id = "mantuo_bathhouse"
name = "浴池"
type = "bath"
parent = "mantuo_main_room"
tags = ["mantuo", "bath", "private"]
```

`places/wuliang.toml`（追加部分，6 个新 place，含福地权限；另 2 个房间 `wuliang_sword_sect_jianhu` 剑湖、`wuliang_sword_sect_jianhugong` 剑湖宫按同构补齐）：

```toml
[[places]]
id = "wuliang_valley"
name = "无量山山谷"
type = "valley"
parent = "wuliang_mountain"
tags = ["wuliang", "valley"]

[[places]]
id = "wuliang_langhuan_fudi"
name = "琅嬛福地"
type = "relic_site"
parent = "wuliang_valley"
tags = ["wuliang", "relic", "hidden"]
access_condition = 'traveler.id == "li_canghai" || traveler.id == "wu_yazi" || traveler.id == "li_qiushui" || traveler.id == "ding_chunqiu"'

[[places]]
id = "wuliang_sword_sect"
name = "无量剑派"
type = "sect_site"
parent = "wuliang_mountain"
tags = ["sect", "wuliang"]

[[places]]
id = "wuliang_sword_sect_yubi"
name = "无量玉壁"
type = "room"
parent = "wuliang_sword_sect"
tags = ["wuliang", "third_level"]
```

`places/yanjing.toml`（追加部分）：

```toml
[[places]]
id = "yanjing_wanyan_mansion"
name = "完颜府"
type = "residence"
parent = "yanjing_outskirts"
tags = ["third_level", "yanjing"]
```

`edges/curated_factions.toml`（12 条 CURATED C32–C43；节选，完整对与 parent 见清单；`from`/`to` 均字典序）：

```toml
[[edges]]
id = "curated_mantuo_bathhouse_mantuo_main_room"
from = "mantuo_bathhouse"
to = "mantuo_main_room"
time_cost = 5
bidirectional = true

[[edges]]
id = "curated_menggu_cliff_menggu_desert"
from = "menggu_cliff"
to = "menggu_desert"
time_cost = 5
bidirectional = true

[[edges]]
id = "curated_menggu_desert_menggu_dwellings"
from = "menggu_desert"
to = "menggu_dwellings"
time_cost = 15
bidirectional = true

[[edges]]
id = "curated_menggu_dwellings_menggu_noble_yurt"
from = "menggu_dwellings"
to = "menggu_noble_yurt"
time_cost = 15
bidirectional = true

[[edges]]
id = "curated_menggu_khan_tent_menggu_noble_yurt"
from = "menggu_khan_tent"
to = "menggu_noble_yurt"
time_cost = 15
bidirectional = true

[[edges]]
id = "curated_wuliang_mountain_wuliang_valley"
from = "wuliang_mountain"
to = "wuliang_valley"
time_cost = 5
bidirectional = true

[[edges]]
id = "curated_wuliang_langhuan_fudi_wuliang_valley"
from = "wuliang_langhuan_fudi"
to = "wuliang_valley"
time_cost = 5
bidirectional = true

[[edges]]
id = "curated_wuliang_sword_sect_wuliang_sword_sect_yubi"
from = "wuliang_sword_sect"
to = "wuliang_sword_sect_yubi"
time_cost = 5
bidirectional = true

[[edges]]
id = "curated_yanjing_outskirts_yanjing_wanyan_mansion"
from = "yanjing_outskirts"
to = "yanjing_wanyan_mansion"
time_cost = 5
bidirectional = true
```

`edges/trunk_factions.toml`（节选；`mantuo_camellia_garden` < `taihu_lake`，`luocha` < `menggu_desert`）：

```toml
[[edges]]
id = "edge_mantuo_camellia_garden_taihu_lake"
from = "mantuo_camellia_garden"
to = "taihu_lake"
time_cost = 120
bidirectional = true

[[edges]]
id = "edge_luocha_menggu_desert"
from = "luocha"
to = "menggu_desert"
time_cost = 120
bidirectional = true
```

**`factions.test.ts` 必须断言：**

```ts
import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, curatedEdgeBases, planFor, routeLeg, TRAVELERS } from './test-helpers'

const map = compileWuxiaMap().map

describe('势力地点与三级房间', () => {
  it('势力目标解析到默认入口，跨区成本符合约定', () => {
    expect(planFor(map, TRAVELERS.ordinary, 'taihu_lake', 'mantuo_region')).toEqual({
      ok: true,
      destination: 'mantuo_camellia_garden',
      legs: [routeLeg('taihu_lake', 'mantuo_camellia_garden', 120)],
      totalMinutes: 120,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'hangzhou', 'meizhuang_region')).toEqual({
      ok: true,
      destination: 'meizhuang_front_gate',
      legs: [routeLeg('hangzhou', 'xihu_lake', 120), routeLeg('xihu_lake', 'meizhuang_front_gate', 120)],
      totalMinutes: 240,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'chengdu', 'jueqing_region')).toMatchObject({ ok: true, destination: 'jueqing_valley_mouth', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'fuzhou', 'xiake_region')).toMatchObject({ ok: true, destination: 'xiake_beach', totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'tianshan', 'piaomiao_region')).toMatchObject({ ok: true, destination: 'piaomiao_foot', totalMinutes: 120 })
  })

  it('保留的浴池/蒙古 5 点/无量山系与三级点由 CURATED 边连通，计数正确', () => {
    expect(map.catalog.placeMap.get('mantuo_bathhouse')).toMatchObject({ name: '浴池', parent: 'mantuo_main_room' })
    expect(planFor(map, TRAVELERS.ordinary, 'mantuo_main_room', 'mantuo_bathhouse')).toEqual({
      ok: true,
      destination: 'mantuo_bathhouse',
      legs: [routeLeg('mantuo_main_room', 'mantuo_bathhouse', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'yanjing_outskirts', 'yanjing_wanyan_mansion')).toEqual({
      ok: true,
      destination: 'yanjing_wanyan_mansion',
      legs: [routeLeg('yanjing_outskirts', 'yanjing_wanyan_mansion', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'menggu_desert', 'menggu_cliff')).toEqual({
      ok: true,
      destination: 'menggu_cliff',
      legs: [routeLeg('menggu_desert', 'menggu_cliff', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'menggu_desert', 'menggu_khan_tent')).toEqual({
      ok: true,
      destination: 'menggu_khan_tent',
      legs: [
        routeLeg('menggu_desert', 'menggu_dwellings', 15, true),
        routeLeg('menggu_dwellings', 'menggu_noble_yurt', 15, true),
        routeLeg('menggu_noble_yurt', 'menggu_khan_tent', 15, true),
      ],
      totalMinutes: 45,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'luocha', 'menggu_desert')).toMatchObject({ ok: true, totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'wuliang_mountain', 'wuliang_sword_sect')).toMatchObject({ ok: true, totalMinutes: 120 })
    expect(planFor(map, TRAVELERS.ordinary, 'wuliang_sword_sect', 'wuliang_sword_sect_jianhugong')).toEqual({
      ok: true,
      destination: 'wuliang_sword_sect_jianhugong',
      legs: [routeLeg('wuliang_sword_sect', 'wuliang_sword_sect_jianhugong', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'wuliang_mountain', 'wuliang_valley')).toEqual({
      ok: true,
      destination: 'wuliang_valley',
      legs: [routeLeg('wuliang_mountain', 'wuliang_valley', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'wuliang_valley', 'wuliang_langhuan_fudi')).toEqual({
      ok: false,
      reason: 'no_route',
      destination: 'wuliang_langhuan_fudi',
      obstacles: [{
        edgeId: routeLeg('wuliang_valley', 'wuliang_langhuan_fudi', 5, true).edgeId,
        destination: 'wuliang_langhuan_fudi',
        condition: 'traveler.id == "li_canghai" || traveler.id == "wu_yazi" || traveler.id == "li_qiushui" || traveler.id == "ding_chunqiu"',
      }],
    })
    for (const actor of [TRAVELERS.li_canghai, TRAVELERS.wu_yazi]) {
      expect(planFor(map, actor, 'wuliang_valley', 'wuliang_langhuan_fudi')).toEqual({
        ok: true,
        destination: 'wuliang_langhuan_fudi',
        legs: [routeLeg('wuliang_valley', 'wuliang_langhuan_fudi', 5, true)],
        totalMinutes: 5,
      })
    }
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('mantuo_')).length).toBe(11)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('meizhuang_')).length).toBe(10)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('piaomiao_')).length).toBe(18)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('jueqing_')).length).toBe(17)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('xiake_')).length).toBe(9)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('menggu_')).length).toBe(5)
    expect([...map.catalog.placeMap.values()].filter(p => p.id.startsWith('wuliang_')).length).toBe(7)
    expect(curatedEdgeBases(map)).toEqual(expect.arrayContaining([
      'curated_mantuo_bathhouse_mantuo_main_room',
      'curated_menggu_cliff_menggu_desert',
      'curated_menggu_desert_menggu_dwellings',
      'curated_menggu_dwellings_menggu_noble_yurt',
      'curated_menggu_khan_tent_menggu_noble_yurt',
      'curated_piaomiao_cliff_piaomiao_tiesuoguqiao',
      'curated_wuliang_mountain_wuliang_valley',
      'curated_wuliang_langhuan_fudi_wuliang_valley',
      'curated_wuliang_sword_sect_wuliang_sword_sect_yubi',
      'curated_wuliang_sword_sect_wuliang_sword_sect_jianhu',
      'curated_wuliang_sword_sect_wuliang_sword_sect_jianhugong',
      'curated_yanjing_outskirts_yanjing_wanyan_mansion',
    ]))
  })
})
```

各数据包还必须在 `factions.test.ts` 追加本包内部相邻边的一跳/两跳断言（成本按 15 分钟，原图边 legs 用 `routeLeg(..., 15)`；例如 `mantuo_back_garden → mantuo_langhuan_cave` 15、`meizhuang_front_gate →` 厢房经小院 30、`piaomiao_back_mountain → piaomiao_lingjiu_cliff` 15、`jueqing_valley_mouth →` 水仙山庄大厅 15、`xiake_beach →` 山路 15；其余内部 ID 由本包按拼音规则自行命名并同样用 `routeLeg` 断言；CURATED 边用 `routeLeg(..., true)`）。**受限目标在 Task 5 测试中必须使用对应合成 persona**（琅嬛玉洞用 `wang_yuyan`、琅嬛福地用 `li_canghai`/`wu_yazi`、地牢用 `meizhuang_member`、灵鹫宫石壁用 `lingjiu_member`），保证 Task 6 加 `access_condition` 后原有测试仍通过；不要对受限地点断言普通 traveler 可达。

**Step 1-2: 先写 `factions.test.ts` 运行确认失败**

Run: `npx vitest run mods/武侠/maps/factions.test.ts`
Expected: 失败，`mantuo_region`/`yanjing_wanyan_mansion`/`trunk_factions.toml`/`curated_factions.toml` 不存在。

**Step 3: 按数据包写 TOML；追加无量山山谷/福地/无量剑派、蒙古 5 点、浴池、完颜府，写 `trunk_factions.toml` 与 `curated_factions.toml`**

**Step 4: 运行测试与类型检查**

Run: `npx vitest run mods/武侠/maps/factions.test.ts mods/武侠/maps/map-world.test.ts`
Expected: 2 个测试文件全部通过；`map-world` 诊断 `[]`。

Run: `npm run typecheck`
Expected: 退出码 0。

**Step 5: 提交**

```bash
git add mods/武侠/maps/places mods/武侠/maps/regions mods/武侠/maps/edges mods/武侠/maps/factions.test.ts
git commit -m "feat(map): migrate wuxia factions third-level rooms and remaining entrances"
```

---

### Task 6: 隐藏/权限/密道连接与全图 CURATED/路线审计

**Files:**
- Modify: `mods/武侠/maps/places/gumu.toml`（给 `gumu_gate`、`gumu_coffin_chamber` 加 `access_condition`）
- Modify: `mods/武侠/maps/places/mantuo.toml`（给 `mantuo_langhuan_cave` 加 `access_condition`）
- Modify: `mods/武侠/maps/places/piaomiao.toml`（给 `piaomiao_lingjiu_cliff` 加 `access_condition`）
- Modify: `mods/武侠/maps/places/meizhuang.toml`（给 `meizhuang_dungeon` 加 `access_condition`）
- Create: `mods/武侠/maps/edges/special.toml`
- Create: `mods/武侠/maps/world-audit.test.ts`

**Consumes / Produces:**
- Consumes: Tasks 1-5 的全部 TOML 与 helper；既有 place ID：`gumu_gate`、`gumu_coffin_chamber`、`mantuo_langhuan_cave`、`piaomiao_lingjiu_cliff`、`meizhuang_dungeon`、`quanzhen_back_mountain`、`quanzhen_back_stream`、`songshan_pai_zuo_residence`、`songshan_mountain`、`mantuo_back_garden`、`piaomiao_back_mountain`、`meizhuang_inner_room`、`wuliang_valley`、`wuliang_langhuan_fudi`、`leigushan_tianlong_diyagu`、`leigushan_maowu`；`curatedEdgeBases` 与完整 43 条 CURATED 清单；子计划 3 的生成器（只读消费本任务后的 TOML）。
- Produces: 4 个受限 place 的 `access_condition`、`edges/special.toml` 3 条密道/捷径、`world-audit.test.ts` 的全图连通性、具名权限（含福地/茅屋）、成本、原图边 vs `curated_` 分组（43 条精确集合）与无单向边审计。

**真实 TOML 变更示例**

`places/gumu.toml`（修改已有条目，增加一行）：

```toml
[[places]]
id = "gumu_gate"
name = "墓门"
type = "gate"
parent = "gumu_region"
tags = ["sect_entrance", "gumu", "private"]
access_condition = 'traveler.factions.gumu != false'

[[places]]
id = "gumu_coffin_chamber"
name = "空棺石室"
type = "room"
parent = "gumu_region"
tags = ["gumu", "secret"]
access_condition = 'traveler.factions.gumu != false'
```

`places/mantuo.toml`（追加到 `mantuo_langhuan_cave` 条目）：

```toml
access_condition = 'traveler.id == "li_qiushui" || traveler.id == "ding_chunqiu" || traveler.id == "li_qingluo" || traveler.id == "wang_yuyan"'
```

`places/piaomiao.toml`（追加到 `piaomiao_lingjiu_cliff`）：

```toml
access_condition = 'traveler.factions.lingjiu != false'
```

`places/meizhuang.toml`（追加到 `meizhuang_dungeon`）：

```toml
access_condition = 'traveler.factions.meizhuang != false'
```

`edges/special.toml`（完整 3 条，按字典序规则写 `from = min`、`to = max`）：

```toml
[[edges]]
id = "edge_gumu_gate_quanzhen_back_mountain"
from = "gumu_gate"
to = "quanzhen_back_mountain"
time_cost = 15
bidirectional = true

[[edges]]
id = "edge_gumu_coffin_chamber_quanzhen_back_stream"
from = "gumu_coffin_chamber"
to = "quanzhen_back_stream"
time_cost = 15
bidirectional = true

[[edges]]
id = "edge_songshan_mountain_songshan_pai_zuo_residence"
from = "songshan_mountain"
to = "songshan_pai_zuo_residence"
time_cost = 15
bidirectional = true
```

说明：`gumu_gate`/`gumu_coffin_chamber` 的 `access_condition` 由目标地点统一检查：非成员从 `zhongnan_mountain` 或 `quanzhen_back_stream` 进入会被阻挡并返回结构化 obstacle；古墓成员从任一入口进入均放行。`左冷禅居↔嵩山` 无权限声明，故不设条件。

**`world-audit.test.ts` 必须全部断言：**

```ts
import { describe, expect, it } from 'vitest'
import { compileWuxiaMap, curatedEdgeBases, planFor, routeLeg, TRAVELERS, type TestTraveler } from './test-helpers'

const compiled = compileWuxiaMap()
const map = compiled.map

const EXPECTED_CURATED = [
  'curated_huashan_dizi_dorm_huashan_training_ground',
  'curated_luoyang_luoyang_gaibang_hq',
  'curated_luoyang_luoyang_jindao_mansion',
  'curated_luoyang_luoyang_lvzhu_lane',
  'curated_xiangyang_xiangyang_outskirts',
  'curated_xiangyang_outskirts_xiangyang_sword_tomb',
  'curated_hengyang_hengyang_qunyuyuan',
  'curated_hengyang_hengyang_miaorenfeng_residence',
  'curated_jingzhou_jingzhou_government_office',
  'curated_jingzhou_jingzhou_prison',
  'curated_shandong_shandong_seaside',
  'curated_yanjing_yanjing_wanan_temple',
  'curated_yanjing_yanjing_ruyang_mansion',
  'curated_yanjing_yanjing_outskirts',
  'curated_changbaishan_changbaishan_guanwai_hu_family',
  'curated_fuzhou_fuzhou_xiangyang_alley_house',
  'curated_yangzhou_yangzhou_lichunyuan',
  'curated_gusu_gusu_xingzi_forest',
  'curated_gusu_gusu_jiaxing',
  'curated_gusu_jiaxing_gusu_jiaxing_tieqiang_temple',
  'curated_hangzhou_hangzhou_ping_yizhi_residence',
  'curated_hangzhou_hangzhou_niujiacun',
  'curated_hangzhou_hangzhou_seaside',
  'curated_leigushan_leigushan_tianlong_diyagu',
  'curated_leigushan_maowu_leigushan_tianlong_diyagu',
  'curated_tiezhang_hall_tiezhang_peak',
  'curated_tiezhang_hall_tiezhang_residence',
  'curated_tiezhang_hall_tiezhang_prison',
  'curated_tiezhang_cave_tiezhang_peak',
  'curated_mizong_gongdengyou_mizong_jingshi',
  'curated_mizong_gongdengyou_mizong_sengshe',
  'curated_mantuo_bathhouse_mantuo_main_room',
  'curated_menggu_cliff_menggu_desert',
  'curated_menggu_desert_menggu_dwellings',
  'curated_menggu_dwellings_menggu_noble_yurt',
  'curated_menggu_khan_tent_menggu_noble_yurt',
  'curated_wuliang_mountain_wuliang_valley',
  'curated_wuliang_langhuan_fudi_wuliang_valley',
  'curated_wuliang_sword_sect_wuliang_sword_sect_yubi',
  'curated_wuliang_sword_sect_wuliang_sword_sect_jianhu',
  'curated_wuliang_sword_sect_wuliang_sword_sect_jianhugong',
  'curated_yanjing_outskirts_yanjing_wanyan_mansion',
]

describe('武侠地图全图审计', () => {
  it('全量编译 0 error / 0 warning；每个 region 默认入口合法；仅天门/辽国按蓝本自身排除', () => {
    expect(compiled.diagnostics).toEqual([])
    for (const node of map.catalog.nodeMap.values()) {
      if (node.kind === 'region') expect(map.catalog.resolvePlace(node.id)?.id).toBe(node.defaultEntry)
    }
    for (const name of ['天门', '辽国']) {
      expect([...map.catalog.placeMap.values()].some(p => p.name === name), name).toBe(false)
    }
  })

  it('所有 place 至少被一个合法 persona 从洛阳到达；受限地点阻挡普通 traveler', () => {
    const personas: TestTraveler[] = [
      TRAVELERS.ordinary,
      TRAVELERS.linghuchong,
      TRAVELERS.fengqingyang,
      TRAVELERS.wang_yuyan,
      TRAVELERS.li_canghai,
      TRAVELERS.wu_yazi,
      TRAVELERS.su_xinghe,
      TRAVELERS.gumu_member,
      TRAVELERS.lingjiu_member,
      TRAVELERS.meizhuang_member,
    ]
    const reachable = new Set<string>()
    for (const persona of personas) {
      for (const placeId of map.catalog.placeMap.keys()) {
        if (planFor(map, persona, 'luoyang', placeId).ok) reachable.add(placeId)
      }
    }
    const missing = [...map.catalog.placeMap.keys()].filter(id => !reachable.has(id))
    expect(missing).toEqual([])
  })

  it('具名权限：思过崖石洞/琅嬛玉洞/琅嬛福地/茅屋', () => {
    expect(planFor(map, TRAVELERS.linghuchong, 'huashan_sword_cliff', 'huashan_sword_cliff_cave')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, TRAVELERS.fengqingyang, 'huashan_sword_cliff', 'huashan_sword_cliff_cave')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, TRAVELERS.ordinary, 'huashan_sword_cliff', 'huashan_sword_cliff_cave')).toMatchObject({ ok: false, reason: 'no_route' })

    expect(planFor(map, TRAVELERS.wang_yuyan, 'mantuo_back_garden', 'mantuo_langhuan_cave')).toEqual({
      ok: true,
      destination: 'mantuo_langhuan_cave',
      legs: [routeLeg('mantuo_back_garden', 'mantuo_langhuan_cave', 15)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'mantuo_back_garden', 'mantuo_langhuan_cave')).toMatchObject({ ok: false, reason: 'no_route', destination: 'mantuo_langhuan_cave' })

    expect(planFor(map, TRAVELERS.li_canghai, 'wuliang_valley', 'wuliang_langhuan_fudi')).toEqual({
      ok: true,
      destination: 'wuliang_langhuan_fudi',
      legs: [routeLeg('wuliang_valley', 'wuliang_langhuan_fudi', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.wu_yazi, 'wuliang_valley', 'wuliang_langhuan_fudi')).toMatchObject({ ok: true, totalMinutes: 5 })
    expect(planFor(map, TRAVELERS.ordinary, 'wuliang_valley', 'wuliang_langhuan_fudi')).toMatchObject({ ok: false, reason: 'no_route', destination: 'wuliang_langhuan_fudi' })

    expect(planFor(map, TRAVELERS.su_xinghe, 'leigushan_tianlong_diyagu', 'leigushan_maowu')).toEqual({
      ok: true,
      destination: 'leigushan_maowu',
      legs: [routeLeg('leigushan_tianlong_diyagu', 'leigushan_maowu', 5, true)],
      totalMinutes: 5,
    })
    expect(planFor(map, TRAVELERS.wu_yazi, 'leigushan_tianlong_diyagu', 'leigushan_maowu')).toMatchObject({ ok: true, totalMinutes: 5 })
    expect(planFor(map, TRAVELERS.ordinary, 'leigushan_tianlong_diyagu', 'leigushan_maowu')).toMatchObject({ ok: false, reason: 'no_route' })
  })

  it('势力私有：古墓派/灵鹫宫石壁/梅庄地牢与密道', () => {
    const deniedGate = planFor(map, TRAVELERS.ordinary, 'zhongnan_mountain', 'gumu_region')
    expect(deniedGate).toMatchObject({ ok: false, reason: 'no_route', destination: 'gumu_gate' })
    if (!deniedGate.ok) {
      expect(deniedGate.obstacles).toEqual(expect.arrayContaining([{
        edgeId: routeLeg('zhongnan_mountain', 'gumu_gate', 120).edgeId,
        destination: 'gumu_gate',
        condition: 'traveler.factions.gumu != false',
      }]))
      expect(deniedGate.obstacles!.every(o => o.destination === 'gumu_gate' && o.condition === 'traveler.factions.gumu != false')).toBe(true)
    }
    expect(planFor(map, TRAVELERS.gumu_member, 'quanzhen_back_stream', 'gumu_coffin_chamber')).toEqual({
      ok: true,
      destination: 'gumu_coffin_chamber',
      legs: [routeLeg('quanzhen_back_stream', 'gumu_coffin_chamber', 15)],
      totalMinutes: 15,
    })
    expect(planFor(map, TRAVELERS.ordinary, 'quanzhen_back_stream', 'gumu_coffin_chamber')).toMatchObject({ ok: false, reason: 'no_route' })
    expect(planFor(map, TRAVELERS.gumu_member, 'quanzhen_back_mountain', 'gumu_gate')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, TRAVELERS.ordinary, 'quanzhen_back_mountain', 'gumu_gate')).toMatchObject({ ok: false, reason: 'no_route' })

    expect(planFor(map, TRAVELERS.lingjiu_member, 'piaomiao_back_mountain', 'piaomiao_lingjiu_cliff')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, TRAVELERS.ordinary, 'piaomiao_back_mountain', 'piaomiao_lingjiu_cliff')).toMatchObject({ ok: false, reason: 'no_route' })

    expect(planFor(map, TRAVELERS.meizhuang_member, 'meizhuang_inner_room', 'meizhuang_dungeon')).toMatchObject({ ok: true, totalMinutes: 15 })
    expect(planFor(map, TRAVELERS.ordinary, 'meizhuang_inner_room', 'meizhuang_dungeon')).toMatchObject({ ok: false, reason: 'no_route' })

    expect(planFor(map, TRAVELERS.ordinary, 'songshan_pai_zuo_residence', 'songshan_mountain')).toEqual({
      ok: true,
      destination: 'songshan_mountain',
      legs: [routeLeg('songshan_pai_zuo_residence', 'songshan_mountain', 15)],
      totalMinutes: 15,
    })
  })

  it('全图路线抽查、CURATED 精确集合与原图边分组、无单向边审计', () => {
    const checks: Array<[string, string, number]> = [
      ['luoyang', 'yanjing', 60],
      ['luoyang', 'chengdu', 180],
      ['changan', 'dali', 120],
      ['luoyang', 'shaolin_region', 240],
      ['xiangyang', 'wudang_region', 120],
      ['hangzhou', 'meizhuang_region', 240],
      ['chengdu', 'emei_region', 120],
      ['hengyang', 'yaowang_region', 120],
      ['fuzhou', 'xiake_region', 120],
      ['taihu_lake', 'mantuo_region', 120],
      ['changan', 'kongtong_region', 120],
      ['yanmenguan', 'heimuya_region', 120],
      ['xiangyang', 'xiangyang_sword_tomb', 10],
      ['gusu', 'gusu_jiaxing_tieqiang_temple', 10],
      ['luoyang', 'luoyang_gaibang_hq', 5],
      ['luoyang', 'huashan_dizi_dorm', 150],
      ['hengyang', 'tiezhang_cave', 135],
      ['xizang', 'mizong_jingshi', 165],
      ['zhangjiakou', 'menggu_khan_tent', 105],
    ]
    for (const [from, target, totalMinutes] of checks) {
      expect(planFor(map, TRAVELERS.ordinary, from, target), `${from}->${target}`).toMatchObject({ ok: true, totalMinutes })
    }
    const curated = curatedEdgeBases(map)
    expect(curated).toEqual([...EXPECTED_CURATED].sort())
    for (const edge of map.graph.edges()) {
      expect(edge.id.startsWith('edge_') || edge.id.startsWith('curated_'), edge.id).toBe(true)
      expect(edge.id.endsWith(':forward') || edge.id.endsWith(':reverse'), edge.id).toBe(true)
    }
  })
})
```

`gumu_gate`/`gumu_coffin_chamber` 的 `access_condition` 由目标地点统一检查；`edges/special.toml` 的三条捷径不写 `condition`、不复制 `access_condition`（进入受限地点的阻挡由目标 place 的 `access_condition` 产生）。`琅嬛玉洞`/`琅嬛福地`/`茅屋` 的具名权限已在 Task 5/Task 3 创建时写入，本任务不重复改；所有 legs/obstacles 使用 `routeLeg` 生成，CURATED 边的 legs 必须传 `curated = true`，实际方向由字典序规则决定。CURATED 精确集合与 `edge_` 原图边的区分在最后一条审计断言中强制。

**Step 1-2: 先写 `edges/special.toml` 与 `world-audit.test.ts`，运行确认失败/未通过**

Run: `npx vitest run mods/武侠/maps/world-audit.test.ts`
Expected: 失败或部分失败，受限地点仍对普通 traveler 可达、密道不存在。

**Step 3: 给 4 个 place 文件加 `access_condition`，写 `special.toml`**

**Step 4: 全量相关测试、类型检查与项目自检**

Run: `npx vitest run mods/武侠/maps`
Expected: `mods/武侠/maps/` 下全部测试文件通过（`slice`、`trunk`、`sects-north`、`sects-south`、`factions`、`map-world`、`world-audit` 共 7 个文件），无 skipped。

Run: `npm run typecheck`
Expected: 退出码 0。

Run: `npm run validate`
Expected: 退出码 0（`src/core/mod-validate.test.ts` 全部通过）。

Run: `npm run check:boundaries`
Expected: 退出码 0，无越层依赖。

Run: `npm run check:api`
Expected: 退出码 0，无 API 契约漂移。

子计划 3 的 Mermaid/层级文档生成器只读上述 TOML；如该生成器已注册校验脚本，按其脚本运行并以生成成功为准，本计划不手写、不提交手改的生成物。

**Step 5: 提交**

```bash
git add mods/武侠/maps/places/gumu.toml mods/武侠/maps/places/mantuo.toml \
  mods/武侠/maps/places/piaomiao.toml mods/武侠/maps/places/meizhuang.toml \
  mods/武侠/maps/edges/special.toml mods/武侠/maps/world-audit.test.ts
git commit -m "feat(map): add wuxia restricted access secret passages and world audit"
```
