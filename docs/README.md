# era-engine 文档索引

> **唯一入口。** 一个主题只保留一份权威文档；历史计划与一次性报告归档在 `archive/`（git 历史可查）。
> `docs/adr/` 是决策记录（为什么），`docs/skills/` 是操作技能，`docs/instruction-replication/` 是指令复刻工作区。
> 待办事项只看 `docs/master-todo.md`。

| 主题 | 权威文档 |
|------|----------|
| **总览与开发流程** | |
| 开发者交接手册 | [developer-handbook.md](developer-handbook.md) |
| 三层所有权契约（数据/状态/schema 归谁） | [ownership.md](ownership.md) |
| era-engine 汇总 TODO | [master-todo.md](master-todo.md) |
| 插件作者指南 | [plugin-author-guide.md](plugin-author-guide.md) |
| Mod 作者指南 | [mod-author-guide.md](mod-author-guide.md) |
| Mod 文件字段字典（mod-file-guide） | [mod-file-guide.md](mod-file-guide.md) |
| Mod Override 规范 | [mod-override.md](mod-override.md) |
| Mod 开发工作流 | [mod-workflow.md](mod-workflow.md) |
| 设计新指令手册（含实行判定链管线） | [designing-new-instructions.md](designing-new-instructions.md) |
| 指令→文字端到端路线图 | [instruction-to-narrative.md](instruction-to-narrative.md) |
| 原生词条速查表（Native Default Entries Catalog） | [native-entries-catalog.md](native-entries-catalog.md) |
| 兼容层清理登记 | [compatibility-cleanup.md](compatibility-cleanup.md) |
| **角色、属性与关系** | |
| 属性系统全链路 | [attributes-system.md](attributes-system.md) |
| 绑定系统 — bindings | [bindings.md](bindings.md) |
| 标准角色契约（Character Schema） | [character-schema.md](character-schema.md) |
| 实体命名空间 — entity-namespaces.md | [entity-namespaces.md](entity-namespaces.md) |
| 通用个体值（20 项，trait-system 默认属性） | [individual-value-system.md](individual-value-system.md) |
| 天赋系统 — talent-system | [talent-system.md](talent-system.md) |
| 身体特征系统 body-shape-system（2026-11 ACG 双模式 + 数值区间判定） | [body-shape-system.md](body-shape-system.md) |
| 关系系统（relationship-system v1：stance/pair/agreement） | [relationship-system.md](relationship-system.md) |
| 初始关系数据作者指南（含 AI 提示词） | [relationship-authoring.md](relationship-authoring.md) |
| 命题与知情系统（proposition-system v2：真值/来源/证据/信念修正/按角色反查） | [proposition-system.md](proposition-system.md) |
| 证据与把柄系统（evidence-system：证据记录 + leverage 派生 + providers） | [evidence-system.md](evidence-system.md) |
| 个体值与特质语义角色（trait-system） | [trait-system.md](trait-system.md) |
| 关系 stake 推导（stake-system） | [stake-system.md](stake-system.md) |
| 事件事实系统（event-fact-system v2：actors/intent/constraints/perception/payload + SituationSnapshot） | [event-fact-system.md](event-fact-system.md) |
| 观察与知情系统（observation-system v2：perceiveEvent + 证据路径 + 信念修正） | [observation-system.md](observation-system.md) |
| 事件评价系统（evaluation-system v4；EvaluationSubject 多对象 + 上下文提供者化） | [evaluation-system.md](evaluation-system.md) |
| 响应状态系统（response-system 2.0：状态存储 + 状态规则服务 + response provider） | [response-system.md](response-system.md) |
| 通用交互解析框架（时间驱动后台模拟/感知信念/内部行动；可调用 `evaluate`/`decide`/`execute`/`attempt`/`ingest` + schema v3 多默认层规则包） | [interaction-framework.md](interaction-framework.md) |
| 通用情境感知编排（situation-awareness 1.0：活动源、进入地点观察、知识显示泄漏、自动感知编排） | [situation-awareness.md](situation-awareness.md) |
| 亲密情境层（设计契约 + 核心实现：人数无关的角色化情境、焦点视角、角色相对上下文与按角色位行动） | [intimacy-situation.md](intimacy-situation.md) |
| NTR 领域模型（ntr-system 5.0：只读情境/长期报告 + 结构 context provider + 反应闭环；无存储） | [ntr-system.md](ntr-system.md) |
| NTR 玩法内容现状与分组设计（内容/接线缺口、C0–C6 分组与完成定义） | [ntr-content-plan.md](ntr-content-plan.md) |
| NTR 作者指南（角色卡/场景初始状态提示词） | [ntr-authoring.md](ntr-authoring.md) |
| 跟随系统（follow-system）使用手册 | [follow-system.md](follow-system.md) |
| npc-ai-system — NPC 行为系统使用手册 | [npc-ai-system.md](npc-ai-system.md) |
| **世界与玩法系统** | |
| 地图系统（map-system） | [map-system.md](map-system.md) |
| Map Studio 地图工作台 | [../tools/map-studio/README.md](../tools/map-studio/README.md) |
| 地图生成物（概览/Mermaid/层级/路线诊断） | [generated/map/world-overview.md](generated/map/world-overview.md) |
| 叙事文本系统（事件/块/短语/变量） | [narrative-system.md](narrative-system.md) |
| 对话树格式与展示参数 | [dialogue-format.md](dialogue-format.md) |
| 战斗系统（combat-base + 规则集插件） | [combat-system.md](combat-system.md) |
| 状态效果系统（status-system） | [status-system.md](status-system.md) |
| 任务系统（quest-system） | [quest-system.md](quest-system.md) |
| Scene 系统 — 事件/任务统一管理 | [scene-system.md](scene-system.md) |
| random-event-system — 行为期随机事件系统使用手册 | [random-event-system.md](random-event-system.md) |
| 套装系统（set-system） | [set-system.md](set-system.md) |
| counter-system（计数器系统）使用手册 | [counter-system.md](counter-system.md) |
| 效果系统（effect-system） | [effect-system.md](effect-system.md) |
| 前提系统 — premises.md | [premises.md](premises.md) |
| 条件获得规则系统 — gain-rule-system | [gain-rule-system.md](gain-rule-system.md) |
| 监禁调教系统（confinement-system）使用手册 | [confinement-system.md](confinement-system.md) |
| sleep-system —— 睡眠系统 | [sleep-system.md](sleep-system.md) |
| 饥饿系统手册（hunger-system） | [hunger-system.md](hunger-system.md) |
| 存档系统使用手册 | [save-system.md](save-system.md) |
| 能力升级系统（ability-progression） | [ability-progression.md](ability-progression.md) |
| 秘籍-技能系统（manual-system） | [manual-system.md](manual-system.md) |
| **物品与装备** | |
| 道具系统手册（P1.3） | [item-system.md](item-system.md) |
| 背包系统（inventory-system） | [inventory-system.md](inventory-system.md) |
| 服装系统手册 | [clothing-system.md](clothing-system.md) |
| **H 系统** | |
| H 核心系统（h-core） | [h-core.md](h-core.md) |
| H 兴奋-勃起-射精管线（h-arousal） | [h-arousal.md](h-arousal.md) |
| H 妊娠系统（h-pregnancy） | [h-pregnancy.md](h-pregnancy.md) |
| H 初次系统（h-first-time） | [h-first-time.md](h-first-time.md) |
| H 刻印系统（h-mark） | [h-mark.md](h-mark.md) |
| H 露出系统（h-exposure） | [h-exposure.md](h-exposure.md) |
| H 隐奸系统（h-hidden） | [h-hidden.md](h-hidden.md) |
| h-time-stop — 时停系统 | [h-time-stop.md](h-time-stop.md) |
| h-npc-ai —— H 内 NPC AI 系统 | [h-npc-ai.md](h-npc-ai.md) |
| 紧缚系统手册（h-bondage） | [bondage-system.md](bondage-system.md) |

## 子目录

| 目录 | 用途 |
|------|------|
| `adr/` | 架构决策记录（ADR），索引见 `adr/README.md` |
| `skills/` | 可复用操作技能（含指令复刻检查清单） |
| `instruction-replication/` | 指令复刻的规划、状态与 SOP |
| `agents/` | 代理配置说明（issue tracker / triage labels / domain docs） |
| `reference/` | 外部参考资料与需求原文（含 `ui-requirements.md`） |
| `generated/` | 自动生成的产物（如 `narrative-catalog.*`、`map/*.md`），**生成，勿手改**，由脚本重新生成 |
| `superpowers/specs/` | 设计规格存档（仍被 ADR/代码引用的保留） |
| `archive/` | **非权威**：历史/派生/未引用文档，不要作为开发依据（见 `archive/README.md`） |

## 项目根目录文档

| 文件 | 用途 |
|------|------|
| [`../AGENTS.md`](../AGENTS.md) | 开发约定：默认约定 / 参考 / 反例（代理必读） |
| [`../CONTEXT.md`](../CONTEXT.md) | 领域术语表（ubiquitous language） |
| [`../README.md`](../README.md) | 项目简介与快速开始 |
