# ADR 索引

> ADR 记录的是**决策历史（为什么）**，不是使用手册。现行手册见 `docs/README.md`；一个主题的权威说明在对应系统文档。
> 状态：accepted = 已采纳；superseded = 被后续 ADR 取代；未标注 = 旧记录，默认视为已采纳。

| ADR | 标题 | 状态 |
|-----|------|------|
| [0001-array-merge-template-inheritance.md](0001-array-merge-template-inheritance.md) | ARRAY MERGE IN TEMPLATE INHERITANCE: replace by default, `[template_append]` for append | 未标注 |
| [0002-body-item-slots.md](0002-body-item-slots.md) | BODY_ITEM: separate physical H-item slots alongside equipment | 未标注 |
| [0003-mod-override-priority-layers.md](0003-mod-override-priority-layers.md) | 0003 — Mod data override: three-layer ID-based priority | 未标注 |
| [0004-urethra-engine-support-default-off.md](0004-urethra-engine-support-default-off.md) | 尿道：引擎泛化支持，默认内容不做（方案A） | accepted |
| [0005-oral-throat-arousal-own-sensitivity.md](0005-oral-throat-arousal-own-sensitivity.md) | 口喉欲情用自身感度（不复制 erArk 上游 bug） | accepted |
| [0006-ejaculation-accumulation-second-settle.md](0006-ejaculation-accumulation-second-settle.md) | 射精欲积累：对齐 erArk 现行二段结算机制（per-character 泛化） | accepted |
| [0007-character-field-authoring-layers.md](0007-character-field-authoring-layers.md) | 角色字段作者分层（L1/L2/L3）：谁有权在角色数据里写什么 | accepted |
| [0008-random-event-system.md](0008-random-event-system.md) | 行为期随机事件系统：core 机制 + 插件挂钩，统一行为 ID 挂载 | 未标注 |
| [0009-growth-system-replication.md](0009-growth-system-replication.md) | 成长系统完整复刻：结算点升级链 + 宝珠三通道（能力/素质/精力） | 未标注 |
| [0010-confinement-hpmp-bindings.md](0010-confinement-hpmp-bindings.md) | 监禁系统：hp/mp 经绑定系统读取（ADR 0010） | 未标注 |
| [0011-confinement-content-ownership.md](0011-confinement-content-ownership.md) | 监禁系统：地点/道具/数据归属（ADR 0011） | 未标注 |
| [0012-confinement-escape-and-pursuit.md](0012-confinement-escape-and-pursuit.md) | 监禁系统：逃脱结算形式与追捕委托（ADR 0012） | 未标注 |
| [0013-era-baseline-is-core.md](0013-era-baseline-is-core.md) | era-baseline 属于核心层（ADR 0013） | 部分被 0031 收窄 |
| [0014-exposure-system-replication.md](0014-exposure-system-replication.md) | 露出系统复刻与成就结构契约（ADR 0014） | 未标注 |
| [0015-time-stop-talent-gating.md](0015-time-stop-talent-gating.md) | ADR-0015: 时停素质门槛 — 彻底无门槛（erArk 分级设计未实装）
 | 未标注 |
| [0016-counter-system.md](0016-counter-system.md) | ADR-0016: 计数器系统（counter-system）— 独立插件 + 混合边界 + 声明式事件驱动 | 未标注 |
| [0017-talk-behavior-text-dual-role.md](0017-talk-behavior-text-dual-role.md) | ADR-0017: 口上行为地文（纸娃娃）双轨定位 — 混合共存 + 空池兜底 | superseded by 0034 |
| [0018-behavior-talk-display-fields.md](0018-behavior-talk-display-fields.md) | ADR-0018: 行为轨口上整体修饰（style/trigger/display/speed/…） | superseded by 0034 |
| [0019-body-feature-state-model.md](0019-body-feature-state-model.md) | ADR-0019：身体特征状态模型（疲软/常态勃起 + 膨胀系数 + 兴奋度 S） | accepted |
| [0020-penis-potential-and-growth.md](0020-penis-potential-and-growth.md) | ADR-0020：阴茎成年基准值 + 年龄成长投影（随机生成 / 儿童成长） | accepted |
| [0021-female-vaginal-model.md](0021-female-vaginal-model.md) | ADR-0021：女性阴道模型（成年基准静息值 + 静息/兴奋双状态 + 三段腔径 + 女性成长） | accepted |
| [0022-female-height-model.md](0022-female-height-model.md) | ADR-0022：女性身高模型（成年基准 + 90/5/5 随机 + 0–15 成长，15 岁成人） | accepted |
| [0023-female-weight-model.md](0023-female-weight-model.md) | ADR-0023：女性体重模型（成年基准 + 90/5/5 随机 + 0–18 成长，18 岁成人；不耦合 BMI/体脂率） | accepted |
| [0024-female-body-fat-model.md](0024-female-body-fat-model.md) | ADR-0024：女性体脂率模型（成年基准 + 90/5/5 随机 + 0–16 成长，16 岁成人；独立于身高/体重） | accepted |
| [0025-female-shoulder-width-model.md](0025-female-shoulder-width-model.md) | ADR-0025：女性肩宽模型（成年基准 + 90/5/5 随机 + 0–18 成长，18 岁成人；骨架代理/肩宽比派生） | accepted |
| [0026-female-circumference-model.md](0026-female-circumference-model.md) | ADR-0026：女性围度算法库（胸/下胸/罩杯差/腰/臀/大腿/臀凸比；独立存储；旧胸臀档位映射 TODO） | accepted（旧胸/臀档位映射 TODO 另立） |
| [0027-female-leg-length-model.md](0027-female-leg-length-model.md) | ADR-0027：女性腿长模型（身高锚点 × 腿身比 D 因子 + 高尾；0–15 成长，15 岁成熟） | accepted |
| [0028-male-four-body-features.md](0028-male-four-body-features.md) | ADR-0028：男性四量模型（身高/体重/肩宽/体脂率；18 岁成熟、不对称 ACG 尾部、BMI/BFP 软校验） | accepted |
| [0029-acg-fantasy-female-body-model.md](0029-acg-fantasy-female-body-model.md) | ADR-0029：ACG 幻想女角色身材模型（双模式 + 统一 canonical 字段 + 年龄驱动成长 + 可选人设先验） | accepted |
| [0030-acg-archetype-class-bias.md](0030-acg-archetype-class-bias.md) | ADR-0030：ACG 人设先验 = 生成偏置区间 + 数值区间判定（无档位） | accepted |
| [0031-juel-and-need-settlement-ownership.md](0031-juel-and-need-settlement-ownership.md) | ADR-0031：宝珠转换与 need 求值归 ability-progression（收窄 0013） | accepted |
| [0032-startup-disk-mod-loading.md](0032-startup-disk-mod-loading.md) | ADR-0032：启动时从磁盘加载 mod TOML（覆盖层、仅 Tauri、重启生效） | accepted |
| [0033-runtime-state-registry.md](0033-runtime-state-registry.md) | ADR-0033：全局可变状态登记表 + 分域 reset + 二次启动指纹 | accepted |
| [0034-narrative-text-system.md](0034-narrative-text-system.md) | ADR-0034：叙事文本系统（事件/块/行/层/变量）——取代 0017/0018 | accepted |
| [0035-body-shape-canonical-anchor-growth-policy.md](0035-body-shape-canonical-anchor-growth-policy.md) | ADR-0035：身材定型态锚定与成长策略（三模式 + 可信上限 + 只读成年投影） | accepted |
| [0036-body-shape-shape-classification-and-sexual-traits.md](0036-body-shape-shape-classification-and-sexual-traits.md) | ADR-0036：形状分类与性功能特征（胸型/八字奶/阴唇形状、阴茎持久度/恢复力；生成即定、无成长、写实/ACG 相同） | accepted |
| [0037-universal-individual-values.md](0037-universal-individual-values.md) | ADR-0037：通用个体值（20 项）底层化 —— trait-system 默认属性 + canonical 角色属性 | accepted |
| [0038-time-driven-interaction-framework.md](0038-time-driven-interaction-framework.md) | ADR-0038：时间驱动的通用交互解析 —— 事实/信念/评价/行动/视图分层与后台模拟（先竖切片再迁移） | accepted |
| [0039-evaluation-context-providers.md](0039-evaluation-context-providers.md) | ADR-0039：评价上下文提供者化 —— 解除 evaluation 对 stake 的硬依赖，NTR 经 stake provider 继续工作 | accepted |
| [0040-callable-interaction-model-api.md](0040-callable-interaction-model-api.md) | ADR-0040：可调用交互模型 API —— 纯查询评价/决策、显式执行与版本化规则包 | accepted |
| [0041-interaction-rule-model-v2-scoring-ir.md](0041-interaction-rule-model-v2-scoring-ir.md) | ADR-0041：交互规则模型 v2 —— 统一评分 IR、纯作用域条件与类型化输入目录 | accepted |
| [0042-interaction-model-v3-situations-multi-target-outcome.md](0042-interaction-model-v3-situations-multi-target-outcome.md) | ADR-0042：交互模型 v3 —— 五类情境、多目标 targeting/outcome、行动回环与 response 收敛 | accepted |
| [0043-evidence-leverage-model.md](0043-evidence-leverage-model.md) | ADR-0043：证据/把柄/leverage 模型 —— 把柄只由持有证据 + 谁相信什么 + 能证明什么派生 | accepted |
| [0044-relationship-model.md](0044-relationship-model.md) | ADR-0044：关系系统 v1 —— stance/pair/agreement 三层记录与作者层编译 | accepted |
| [0045-intimacy-situation-layer.md](0045-intimacy-situation-layer.md) | ADR-0045：亲密情境层 —— 与人数无关的角色化情境、焦点视角与只读视图 | accepted |
| [0046-ntr-domain-model.md](0046-ntr-domain-model.md) | ADR-0046：NTR 领域模型 —— 正交结构事实、视角派生与通用反应闭环 | accepted |
| [0047-situation-awareness.md](0047-situation-awareness.md) | ADR-0047：通用情境感知编排层 —— 自动观察/知识传播归通用层，领域插件只做源与消费 | accepted |
| [0048-clothing-framework.md](0048-clothing-framework.md) | ADR-0048：服装系统框架 —— 部位覆盖/层序/外观参数归 clothing-system，直接替换旧 equipment 服装槽 | accepted |
| [0049-linear-clothing-preference-model.md](0049-linear-clothing-preference-model.md) | ADR-0049：服装偏好线性模型 —— 个体值 + 技术 + 臀凸比 + 外表年龄 + 题材，分性别系数 | accepted |
| [0050-location-graph-navigation.md](0050-location-graph-navigation.md) | ADR-0050：地点图与导航 —— place/region/edge 分离、显式边与确定性 Dijkstra、导航条件作用域 | accepted |
| [0051-abstract-travel-and-movement-events.md](0051-abstract-travel-and-movement-events.md) | ADR-0051：抽象旅行与统一移动事件 —— map-system 独占位置写入、删除 legacy map API 与 mod.locations 投影 | accepted |

## 说明

- 0019-0030 是身体特征系统的实现规格系列；现行实现说明以 `docs/body-shape-system.md` 为准。
- 新决策请新增 ADR，并在上表登记；被取代的 ADR 把状态改为 `superseded by NNNN`。
