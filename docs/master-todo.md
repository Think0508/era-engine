# era-engine 汇总 TODO

> 当前待办与推迟事项的唯一清单。
> 已完成系统的长篇记录、参考表与会话交接已于 2026-12-07 清理（git 历史可查）。
> 各系统完整说明见 `docs/README.md` 索引的对应手册。

## 待办（原 L2 未完成项）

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
- [ ] 阴阳属性（当前硬编码 `1.0`）
- [ ] mod override 系数（当前硬编码默认值）

### H-core 结算缺口

- [ ] 被发现面板（隐奸系 UI stub）
- [ ] 食物获取方式（后续）：商店购买 / 烹饪制作 / 采集打猎 / NPC 一起吃饭加好感 / 特殊食物效果
- [ ] 目标榨精 ability[77]：`calcSemenAmount` 因子 6 需要目标角色 ID 与 `abilities.榨精.level`
- [ ] 精液存量检查：`calcSemenAmount` 因子 7，射精量不超过 `semen_point + extra_semen_point`
- [ ] 衣物精液追踪（`cloth_semen`）：
  - 涉及 h-ejaculation（射精时同步）、talk-common CVP 检查、clothing-system（容量/清洗）
  - 数据结构 `ch.cloth_semen[slotId] = [0, current_ml, level, total_ml]`（同 `body_semen`）
  - 条件路径 `selected.cloth_semen.{slotName}.{索引} > N`
  - 入口：射精时按部位关联的服装槽位增加精液；`update_semen_dirty` 对齐 erArk
  - 前置：clothing-system 完整（24 槽位）、服装精液扩散（`settle_semen_flow`）
  - 背景：纸娃娃地文有 40 条 `CVP_A2_Dirty` 检查；MVP 先做全身污染计数（角色 `semen` 数字字段），成熟后再拆 `body_semen[部位]` / `cloth_semen[槽位]`

### talk-common 天赋条件迁移（未确认完成）

- 背景：纸娃娃数据引用约 223 个 erArk 天赋 ID（`CVP_A2_T|{id}`），未注册时被静默跳过。
- 目标：体质类进 `talents.toml` 默认层；状态标记注册为条件捷径；全部注册后 `pickEntry` 才能精准匹配。
- 完整 ID 对照表与实现步骤见 git 历史（旧 master-todo L2.12）。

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
- 口上三层加权随机 → 通用/角色/特殊情境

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
- 地图层级文档自动生成
- 深色模式算法反色优化

### 人设三属性后续（内容层）

- 威胁/绑架/哄骗指令按三轴引用（`character.{id}.坚定度 >= N` 等）
- 背景与边界见 `docs/persona-attributes.md`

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
