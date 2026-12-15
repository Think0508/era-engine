# ADR-0042：交互模型 v3——五类情境、多目标 targeting/outcome、行动回环与 response 收敛

2026-12-16 决策。ADR-0040/0041 落地后，规则表达层具备统一 ScoreSpec、纯作用域条件与类型化输入目录，但仍停留在「已知事件 + 单一 counterpart + 薄切片 claim」：无法表达 claim/offer/threat/deception 情境、多目标/群交、per-target 条件与聚合，行动完成后不能重新进入感知/信念/排期形成循环，且 `response-system` 仍持有行动家族/选项/执行，与 `interaction-system` 形成第二套行动模型。本决策在 ADR-0041 之上把交互模型升级为 v3，并收敛 `response-system`。

## 决策

1. **schema v3，不保留 v1/v2 兼容层**：
   - 规则包顶层 `schema_version = 3`；v1/v2 明确报错并提示迁移。旧 `situation = "event"` 报错并提示改用 `situations = [...]`。
   - 沿用并扩展 ADR-0041 的 `when`（纯作用域条件）、`considerations`（归一化项）、`modifiers`（条件 add/mul）、`enabled`、线性简写、统一 ScoreSpec；**不新增独立 `guards`**。
   - 规则包新增：`situations`（`event / claim / offer / threat / deception` 非空联合）、扩展 `match`（`kinds/facets_all/facets_any/intents/roles/claim_truths`）、行动 `targeting`、行动 `outcome`；保留 action 级 `result_keys` 与 `narrative_event`。
2. **统一情境快照（SituationSnapshot）**：
   - 归属 `event-fact-system`：由事件事实按情境类型构造统一只读视图，包含基础字段、actors/perception/constraints/payload 与从 payload 提取的 `claim/offer/threat/deception` 结构化段。
   - `situation.*` 字段目录迁移到 EventFact v2：`kind/type/intensity/taboo`、`perception.difficulty/visibility`、`facets.*`、`self.intent/role/constraint.*`、`other.intent/role/constraint.*`、动态 `payload.*/claim.*/offer.*/threat.*/deception.*`。旧 `situation.intent`、`situation.facet.*`、`situation.agency.*` 移除。
   - `evaluation` / `interaction` / context provider 的 `request.situation` 统一为该快照；`EvaluationSubject` 以 `{ situation, characterId, counterpartIds? }` 产出每 counterpart 独立画像，保留维度 `modifiers` 与 `evaluation.<dim>` 天赋公式点。
3. **多目标与目标作用域**：
   - `action.when` 与 `pack.when` 是 subject/situation 级资格门控；目标相关条件写 `targeting.when`，在每个目标的独立作用域求值（`situation.self` = 行动者、`situation.other` = 目标、`dim.*` 与 provider request 按目标画像）。
   - `targeting = { mode: self|single|all, aggregate?: max|mean|min|sum, when? }`：`self` 无目标；`single` 选最高分合格目标；`all` 评估全部合格目标并按 `aggregate`（默认 `max`）聚合，保留每目标 `targets: InteractionTargetBreakdown[]` 与 `targetIds`。
   - `InteractionAppraisal` 返回 `profile`（主体基础画像）与 `counterparts`（每目标独立 `EvaluationProfile` + `known`）；每个目标独立 `QueryScope` / provider request / 缓存。
   - `recommended` 改为 `{ actionId, targetIds } | null`；`execute` 接受 `targetIds` 并校验与选项目标一致；`PendingReaction` 用 `targetIds: string[]` 取代单数 `counterpartId`。
4. **结果事实与行动回环**：
   - 行动可配置 `outcome = { kind, facets, visibility, perception, payload, results }`；`visibility` 为 `private / present / public / secret`（`present` 由行动者同地点他人构成 witnessed 候选）。
   - 行动事实仍由内核统一记录（actors: actor + 各 target；causality 从源事件派生；results 含 actionId/executor/sourceEventId/targetIds/resultKey 与 outcome.results/执行器结果）。
   - 行动完成后按 outcome 可感知性对候选观察者调用 `observation.perceiveEvent` → 写信念 → 为实际感知者调度后续待办（含结构化 claim/deception 的 told 信念），形成「行动→感知→信念→新事实」回环。
   - 循环防护：因果链 `depth` 超过 `MAX_CAUSAL_DEPTH`（3）或 `chain` 长度达到 `MAX_CAUSAL_CHAIN`（8）不再排期；同一因果链内角色在冷却窗口（`REACTION_COOLDOWN_MINUTES` = 10 分钟）内已有行动事实则跳过；同角色同源事件/同 root 链已有待办时去重。
5. **attempt / ingest 结构化输入**：
   - `attempt` 支持 `targetIds`、`constraints`、通用 `payload`、结构化 `claim / offer / threat / deception`、`situationType`；事件事实写入 actors[].intent、perception、payload，claim/deception 生成命题（真值/来源/证据引用）并对实际感知者写 `told` 信念。
   - 新增 `interaction.ingest({ eventId, observers?, reactionDelayMinutes?, situationType? })`：把外部写入的 EventFact 接入同一感知/信念/排期链（`h-exposure` / `h-hidden` 软调用）。`interaction_attempt` 效果支持 `target: "selected"` 等参数，h-core 代表性触摸/亲吻指令已接入。
6. **多默认层规则包**：
   - 加载顺序：`interaction-system` 默认层 → 其他域插件 `data/default/interaction.toml`（按路径排序）→ mod `definitions/interaction.toml`。
   - 每层必须 `schema_version = 3`；跨默认层规则包 id 或行动 id 冲突报错（域包使用 `ntr_*` / `exposure_*` / `threat_*` / `leverage_*` / `deception_*` 前缀）；mod 层按深合并覆盖同 pack/action 字段并可新增。
   - 规则落地：`interaction-system` 默认层提供 `default`（confront/gossip）与通用 `offer_*`；`ntr-system` 提供原 6 行动家族 + NTR 对质/倾诉的 `ntr_*` 包；`h-exposure` 提供 `exposure_*`；`evidence-system` 提供 `threat_* / leverage_* / deception_*`；`data/samples/{ntr,exposure,threat}.toml` 迁入域默认层后删除，`samples/shame.toml` 保留为 v3 样例。
7. **response-system 收敛**：
   - 删除 `getOptions` / `choose` / 行动家族 / action 事实写入；`response.toml` 只保留 `[state]`，旧 `families` 明确报迁移错误。
   - 保留响应状态存储（`setState/getState/listStates` + save provider/resettable）、`deriveState(EvaluationSubject)` 状态规则服务，以及 `response` 上下文提供者（字段元数据：`pain/comfort/arousal` 0..100，`acceptance/selfAwareness/externalDisplay` 按枚举顺序 0..n-1；按 `(subject, other)` 读状态）。不再依赖 event-fact/trait。
   - 原 6 个行动家族迁入 `ntr-system` 域规则包，行动选项/执行统一归 `interaction-system`。

## 被否方案

| 方案 | 否决理由 |
|------|----------|
| 新增独立 `guards` 字段 | 与 ADR-0041 的 `when` 作用域条件/`considerations`/`modifiers` 语义重复，形成两套条件模型 |
| 保留 response 的 getOptions/choose 并另建 interaction 行动层 | 两套行动选择/执行与行动事实写入会漂移，违反唯一交互模型 |
| 目标条件写在 action.when | 多目标下没有明确的目标作用域；`action.when` 只应是 subject/situation 资质 |
| 在事件顶层保留单一 intent/agency | 无法表达多行动者各自意图与按角色的阻止机会/代价 |
| 把把柄/进度存成角色字段或 NTR 专线 | 违反事实/信念/派生视图边界，角色卡被玩法污染（见 ADR-0043） |
| 保留 v2 兼容解析层 | 旧格式与字段语义（单一 counterpart/旧 situation 字段）会长期分叉数据与文档 |

## 后果

- `interaction-system` 4.0.0、`evaluation-system` 4.0.0、`response-system` 2.0.0、`event-fact-system` 2.0.0、`proposition-system` 2.0.0、`observation-system` 2.0.0、`ntr-system` 3.0.0；新增 `evidence-system` 1.0.0。
- `EventFact` v2 迁移所有写入方（interaction、h-exposure、h-hidden 等）与测试；`evaluation`/`interaction` 查询统一使用 `SituationSnapshot` 与多 counterpart。
- 规则作者获得五类情境、多目标（含群交场景的 `all` 聚合与每目标 trace）、outcome 回环与多层默认规则包；NTR/暴露/威胁/欺骗规则成为域默认数据，mod 可覆盖。
- 行动回环有因果链/深度/链长/冷却防护；后台处理仍按 `dueAt + id` 确定性排序与单条错误隔离。
- response-system 不再能产生行动；旧 response/NTR 事件链测试删除或迁移，NTR 仅保留只读视图测试。
