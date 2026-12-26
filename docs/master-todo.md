# era-engine 汇总 TODO

> 当前待办与推迟事项的唯一清单。
> 已完成系统的长篇记录、参考表与会话交接已于 2026-12-07 清理（git 历史可查）。
> 各系统完整说明见 `docs/README.md` 索引的对应手册。

## 待办（原 L2 未完成项）

### ~~NTR 领域级设计梳理~~（已完成，2026-12-16）

权威契约见 `docs/ntr-system.md`、决策见 `ADR-0046`、作者提示词见 `docs/ntr-authoring.md`；`ntr-system` 5.0 实现只读情境/长期报告、`ntr` 结构上下文 provider、按角色门控的默认规则包与 `inspectSituation / inspectBond / react` API（旧 `getView` 移除）。

### ~~抽象旅行与移动消费者迁移~~（已完成，2026-12-26）

`map-system` 独占 `character.current_location` / `character.travel` 写入（唯一提交点 `travel.ts`），统一发出 `map:departed` / `map:arrived`（状态提交 → `character:changed` → `map:*`），完成玩家/NPC/跟随/监禁/任务/口上/交互/UI 消费者迁移与存读档恢复；临时 legacy `map` API 与 `mod.locations` 投影已删除。权威说明见 `docs/map-system.md`、决策见 ADR-0051。

### NTR 玩法内容（逐组实现/接线）

现状矩阵、内容分组（C0–C6）、绑定形态（指令/自行行动）与完成定义见 `docs/ntr-content-plan.md`。**不再以“领域 API/测试通过”作为完成标准**。

- [ ] **C0 事件发生与接入**：H 场景事件接入（已移至 `h-scene-source`）、`ntr_flirt` 试探指令；待补隐奸/露出端到端、胁迫/欺骗/诱导/催眠/把柄事件模板、群交多人事件（依赖重做）
- [ ] **C1 发现与知情**：自动发现/进入地点观察/二阶知情已移入通用层 `situation-awareness` + `h-scene-source`；剩余 `peek/inquire/gossip` 等主动指令、误认/错误信念、玩家/角色知识差展示、擦边挑逗内容
- [ ] **C2 反应与行动**：stakeholder/bonded/third/audience 的玩家指令绑定 + NPC 自主行动 + 响应/口上内容
- [ ] **C3 约定与长期玩法**：协商/建立/结束协议，开放/NTRS/送妻/夫公认/寝取报告/淫妻/绿主/单男/夫妻交换/后宫内容
- [ ] **C4 绿帽/觉醒/调教开发/成长**：觉醒响应更新、绿帽开发/调教序列、D/s 与绿奴路径、NTR 经验/技术/天赋数据、破鞋控
- [ ] **C5 多人/露出/后宫**：依赖 `h-group-sex` / `h-exposure` / 服装系统（框架已落地，内容与露出接线待补），补群体/露出/后宫内容
- [ ] **C6 场景/作者/展示/AI**：通用场景种子加载器（事件/命题/响应状态）、报告展示/面板、变体查询 helper、NPC AI 自主倾向、错误持有人信念/部分事件认知

### 通用自动机制（来自机制调研；见 `docs/reference/mechanism-research.md`、ADR-0047）

- [ ] 自动 response 推导：新知情/目击后经 `evaluation → response.deriveState/setState` 自动落响应（按配置启用）
- [ ] facet 级知识 / 部分观察 / 误认（事件知情从整事件级升级）
- [ ] 逐观察者 awareness 累积与衰减（取代单次观察力判定与 `h-hidden` 发现度，统一可见性包络）
- [ ] 证词/流言传播（可信度/亲密度/复述强化/失真/衰减）与局部声誉
- [ ] 知识显示策略按领域/命题声明（不再所有事件统一泄漏）；response.externalDisplay/多轴响应（双控、wanting/liking、嫉妒-compersion、aftercare）
- [ ] 位置作用域可见性（替代 h_scene 的 `public` 近似）；活动源生命周期/存档恢复；性能 LOD 与知识检查器
- [ ] 协议条款扩展（duration/thirdPartyAwareness/publicity/watcher/veto/safeWord/aftercare/review 等）与报告剧披露协议

### @命令调试工具

- [ ] `@attrs`：显示选中角色完整属性
- [ ] `@setattr 属性名 值`：修改属性
- [ ] `@teleport 地点ID`：移动
- [ ] `@spawn 模板ID 地点ID`：生成角色
- [ ] `@startquest 任务ID`：开始任务
- [ ] `@additem 物品ID 数量`：加物品
- [ ] `@errors`：查看错误列表
- [ ] 完善骨架并接入真实数据

### Quest/Event 系统未实现功能

- [ ] combat step 的 `on_win` / `on_lose` 分支（需 `combat:end` 附带胜负信息）
- [ ] condition step 的条件求值（`executeStep` 中调 `evaluateCondition`，传入当前 GameContext）
- [ ] spawn step 的角色/物品创建（需 spawn-system + inventory API）
- [ ] `visible` 字段（quest-system 已存，任务面板 UI 未读）
- [ ] `scene.has_character()` 条件函数（在 `resolveValue` 中注册特殊函数）
- [ ] 更多 objective 类型：`use_instruction`（监听指令执行）、`character_present`（检测角色在场）

### Combat 系统缺口

- [ ] 队友系统（回合循环中的队友行动仍是 stub）
- [ ] `hit_check` 钩子（base 实现被注释掉）
- [ ] 动态指令（按角色能力注册指令，当前 stub）
- [x] 阴阳适性（2026-12-26 落地：倍率 = 1 + 招式适性×当前内功对应适性/10000；玩家按 equipped_abilities / NPC 自动选内功）
- [ ] mod override 系数（当前硬编码默认值）

### H-core 结算缺口

- [ ] 被发现面板（隐奸系 UI stub）
- [ ] 食物获取方式（后续）：商店购买 / 烹饪制作 / 采集打猎 / NPC 一起吃饭加好感 / 特殊食物效果
- [ ] 衣物精液追踪（`cloth_semen`）：
  - 涉及 h-arousal（射精时同步）、条件路径（`selected.cloth_semen.{slotName}.{索引}`）、clothing-system（容量/清洗）
  - 数据结构 `ch.cloth_semen[slotId] = [0, current_ml, level, total_ml]`（同 `body_semen`）
  - 条件路径 `selected.cloth_semen.{slotName}.{索引} > N`
  - 入口：射精时按部位关联的服装槽位增加精液；`update_semen_dirty` 对齐 erArk
  - 前置：clothing-system 已落地（部位/层序/部件实例）；剩余是把服装精液映射到部件湿润度与 `settle_semen_flow`
  - 背景：旧纸娃娃地文曾有 40 条 `CVP_A2_Dirty` 检查（数据已删除）；MVP 先做全身污染计数（角色 `semen` 数字字段），成熟后再拆 `body_semen[部位]` / `cloth_semen[槽位]`

### ~~talk-common 天赋条件迁移~~（已关闭，2026-12-11）

talk-common 及其纸娃娃数据已删除，本项不再需要迁移。现行叙事文本用 narrative 事件/短语，见 `docs/narrative-system.md`。

### ~~地图层级文档自动生成~~（已完成，2026-12-26）

由 `npm run gen:map-docs` 生成 `docs/generated/map/{world-overview,regions,hierarchy,route-diagnostics}.md`；`npm run check:map-docs` 校验生成物过期/缺失/编译 error；生成逻辑在 `scripts/map-docs/`，复用 `map-system` 的 `compileMap` 与导航条件校验器。

---

## L3 推迟池（已明确设计但暂不实施）

### H 子系统

待实现：

- h-confinement：监禁调教系统
- h-aromatherapy：香薰疗愈（多种每日 buff）
- 女儿成长→自订角色入口（h-pregnancy 扩展）
- 动态体位切换（15 体位 × 5 部位）
- NPC H AI → H 内自动行动
- 二段行为 → 绝顶/射精后连锁
- 宝珠系统 → 23 种宝珠睡眠结算

### 引擎深化

- LLM 口上（流式/上下文/token/降级）
- 天赋/套装钩子式效果（需沙箱）
- combat-wuxia 公式 mod override 完整机制（v1.1 已部分落地；仍缺公式整体替换）
- 战斗外精确分钟级 tick
- NPC 队友 AI 优化
- inventory-system tags 驱动指令完整实现（当前 stub）
- scene-system event 完整管线（events/ 目录、start_scene effect、嵌套场景）
- 限时/重复/日常任务
- 日志搜索/过滤
- 自动化脚本宏（Command ID 链式执行）
- onDisable/onUnload 插件生命周期
- semver 版本校验
- required_attributes 继承
- 标准事件契约完整发出
- getDefaultValue 类型感知默认值
- 深色模式算法反色优化

### 个体值后续（内容层）

- 威胁/绑架/哄骗指令按三轴引用（`character.{id}.坚定度 >= N` 等）；其余个体值由后续内容/规则按需接入
- 背景与边界见 `docs/individual-value-system.md`（3 项人设历史裁定见 `docs/archive/persona-attributes.md`）

### UI 剩余项

- 角色指令栏开关
- 大事志内容填充
- 复杂历法（当前 `day % 7`）
- 多图立绘 variants
- foldStates 存档持久化
- 侧栏三条杠手柄承载更多简要信息
- 目标选择菜单（仙剑式）
- 战斗 UI 美化（仙剑式布局）
- 全体技能 回复/buff
- 战斗中不可选中队友为攻击目标
- HP=0 后角色处理

### 属性面板值域约束（接入升级系统后重新检查）

- 背景：erArk 用 `AbilityUp.csv` 定义 0→…→7 的升级路径；我们当前没有运行时约束（`技巧 = 99999` 会如实显示）。
- [ ] 感觉/能力/刻印/技术/扩张是否需要 max 约束，强度如何（硬限制 vs 约定）
- [ ] 刻印合理范围是 0~3 还是 0~5
- [ ] 感觉值（如皮肤感度）的合理范围与每级阈值
- [ ] 约束写在 `attributes.toml` 的 `max`，还是由升级系统全权管理
- 细节讨论见 git 历史（2026-07-13「属性页签值域」）。

### settle 公式深化

- calcStateChange 追加素质修正/道具修正/extra_adjust
- 素质修正（char.talents 读取 + erArk talent mod 表乘算）
- 道具修正（装备/使用中道具）
- 永久感度（皮肤感度/胸部感度等）与 H 行为增长机制
