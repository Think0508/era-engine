# ADR-0046：NTR 领域模型 —— 正交结构事实、视角派生与通用反应闭环

2026-12-16 决策。原 `ntr-system` 4.0 的 `getView` 只是早期只读视图：固定 `stakeholder / bonded / other` 三个不同角色、只看单命题知情、`breach` 由“互为 partner 且持排他显式角色”猜、`bss` 由“双方是否有任意显式角色”猜、`agreement` 完全未消费、`involvement` 直接读 `bonded→other` 的 stake 而非实际卷入。亲密情境层（ADR-0045）落地后，需要一次领域级重定义，使各类 NTR 变体共享同一结构与反应管线。

## 决策

1. **NTR 是只读视角家族，不是关系类型、角色卡字段或持久化状态。** 不存 NTR 线、进度、阶段、苦主/黄毛角色位、公开度枚举或派生标签。`ntr-system` 只拥有：推导规则、只读报告 API、结构上下文 provider、反应编排与默认规则包。
2. **五层分离**：情境结构（角色位、多第三方、参与者/观众、缺席）· 投入与规范（stake / perceived claim / agreement / consent）· 认知（命题信念、二阶知情、意图归因）· 规范判断（正交结构事实）· 响应与玩法（通用评价/响应/行动 + 长期玩法派生）。不做一个总分、一个 `ntrFamily` 布尔或单一阶段。
3. **stake 与 agreement 分开**：`stake.exclusiveExpectation` 固定为 A 自己的主观排他/优先期待（perceived claim），不吸收共同约定；`agreement` 是唯一的共同规范记录。`exclusiveViolation`（客观违反排他条款）、`voluntaryInfidelity`（违反 + 明确自愿）、感到被背叛（主观认定 + 评价）分开。被胁迫/被诱导/无意识改变的是自愿性与归因，不直接等同“出轨”。
4. **卷入来自事件与关系角色，不来自 stake**：事件 facets（配置化 realized/attempt）、actors、constraints、intent + 关系中的持续涉及角色（默认 `lover/paramour/fwb`）共同构成卷入；配置在 `ntr.toml`（插件默认层，mod 可覆盖）。事件信息不足时自愿性为 `unknown`，不默认为自愿。
5. **知情与视角由命题/观察提供**：卷入的知情来自 `observation`/`proposition` 的 `KnowerState`；隐奸/半发现/确认/伪装都是 level + basis + acknowledgment + 外显状态的派生，不存阶段。二阶知情按既有约定由显式元命题表达（只显式到二层）。焦点视角未知的角色位持有人不得泄露；认错人（错误持有人信念）留待亲密情境层后续扩展。
6. **多第三方/多人不是架构分支**：报告按 `(subject, bonded)` 焦对返回 `others[]`；角色位可多持有人、可缺席、可被同一角色重叠占用，不再要求三个角色互不相同。群交、夫妻交换、后宫通过多持有人角色位与多焦对查询表达，不强行归并成单一苦主/黄毛。
7. **长期玩法由 `agreement.terms` + 历史派生**：绿帽/NTRS/淫妻/绿奴/后宫等的规范条款（许可、边界、角色安排、披露、`arranged`）写入 `agreement.terms`；玩法是 active 约定 + 事件/行动 + 知情 + 响应状态 + 关系角色的派生模式，不新建持久化 practice/play 对象、不设阶段链。响应依赖的标签（绿帽、暖绿、绿奴等）只是文档化的查询派生模式，不落库、不作为规则开关；绿奴不由分数门槛推导。
8. **反应闭环复用通用管线**：`evaluation` / `response` / `interaction` 仍是唯一评价/响应/行动模型。`ntr-system` 注册 `ntr` 上下文 provider 暴露结构事实（角色位、卷入、pair 协议、违反/许可、知情等级等），供规则门控与评分；规则不读取 `bss/绿帽` 等派生标签。`ntr.react` 只做编排（`intimacy.evaluate` → `response.deriveState` → 可选 `response.setState`），不另写评价或行动模型。新增定向披露执行器 `ntr_disclose` 与即时完成执行器 `ntr_complete`，行动仍只产生事实/信念，不直接写目标关系或内心。
9. **API 分情境与长期两种报告**：`ntr.inspectSituation`（默认焦点视角、`objective: true` 才给全知结构）与 `ntr.inspectBond`（长期汇总、历史、响应、协议）；移除旧的 `getView`。报告不提供“NTR 进度”，进度感由卷入 + 知情 + 协议 + 响应 + 历史组合表达。
10. **作者边界不变**：角色卡只写通用输入（个体值、天赋、经验、技术、性取向、一般关系、口上），不写 NTR 线/进度/知情/协议/标签/stake。新增 `docs/ntr-authoring.md` 提供角色卡与场景中段初始状态的作者提示词；场景运行时事实通过现有 API/关系种子写入，事件/命题/响应状态的模组种子加载器列为后续项。

## 被否方案

| 方案 | 否决理由 |
|------|----------|
| 枚举 NTR/NTRS/绿帽/… 作为视图字段或类型 | 组合爆炸；同一情境可同时是 NTR/露出/群交；标签会变成规则分支与进度字段 |
| 新建持久化 NTR 线 / practice 对象 / 阶段链 | 形成第二真相源；与事件/协议/响应/历史重复；无法自然表达单元剧或一步到位 |
| 把长期玩法条款塞进角色卡或角色标签 | 角色卡是可复用人设；协议是双方共同记录，绿奴等需结构/自我认同而非标签 |
| 继续用 stake 代替卷入、用显式角色猜违约/BSS | 把“吸引/期待”与“实际发生”混为一谈；无约定与有约定不可区分；BSS 被误判 |
| 一个 `ntrFamily/breach/bss` 总布尔 | 客观卷入、约定违反、自愿性、主观认定、响应是不同问题，必须正交输出 |
| 在 core/evaluation 硬编码 NTR 字段或规则 | 违反分层；NTR 是领域消费方，通用层只通过 provider/contextValues 接收输入 |

## 后果

- `ntr-system` 升为 5.0.0：新增 `ntr.toml` 定义、`inspectSituation/inspectBond/react` API、`ntr` provider 字段、`ntr_complete/ntr_disclose` 执行器与按角色门控的默认规则包；旧 `getView` 与旧测试移除。依赖补 `relationship-system / event-fact-system / observation-system / response-system / interaction-system`。
- 通用小改动：`response.deriveState(subject, overrides?)` 支持可选覆盖（NTR 再反应时保留已有 `selfAwareness/externalDisplay`）；`intimacy` 角色相对上下文新增 `intimacy.intent.<actorRole>`（焦点事件意图归因编码）。不改 `stake` 推导公式。
- 权威契约见 `docs/ntr-system.md`；作者提示词见 `docs/ntr-authoring.md`；API 速查见 `docs/plugin-author-guide.md`。
- 延后项：错误持有人信念（认错第三者/部分事件认知裁剪）、客观可见性统一摘要、`h-exposure`/`h-group-sex`/服装系统接入及视图、事件/命题/响应状态的场景种子加载器、完整变体标签目录/UI、NPC AI 自主倾向消费。
