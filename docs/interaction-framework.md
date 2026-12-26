# 通用交互解析框架（Interaction Framework v3）

> 最后核对：2026-12-16 · `src/plugins/interaction-system/`
> 决策记录：[ADR-0038](adr/0038-time-driven-interaction-framework.md)、[ADR-0040](adr/0040-callable-interaction-model-api.md)、[ADR-0041](adr/0041-interaction-rule-model-v2-scoring-ir.md)、[ADR-0042](adr/0042-interaction-model-v3-situations-multi-target-outcome.md)、[ADR-0043](adr/0043-evidence-leverage-model.md)。
> 当前实现：时间驱动感知/后台反应、纯查询 `evaluate`/`decide`、写路径 `attempt`/`ingest`/`execute`、schema v3 多默认层规则包（`situations` 五类联合、`when`/`considerations`/`modifiers`、`targeting` 多目标、`outcome` 行动事实与回环防护）。
> API 速查见 `docs/plugin-author-guide.md` 的 `interaction` 命名空间。

## 定位

交互框架是**后台的交互解析层**，不是另一套前台游戏循环：

- **前台**：玩家继续使用指令、对话选项、事件触发与叙事文本行动；玩家不需要知道评分、权重与判定细节。
- **后台**：游戏时间推进时，事实、感知/信念、逐角色评价、内部行动/反应意图与叙事结果持续运行；玩家指令只是一个输入源。
- 覆盖暴露（有意/无意/看到/擦边未被注意）、乱交/群交/多目标、NTL、欺骗、威胁、把柄胁迫、道德绑架、偷换概念、趁人之危等；NTR/NTL/暴露状态/说服局面只是视图或领域规则，不是核心专属字段或独立系统。

## 与亲密情境层的关系

通用 interaction 是事实、信念、评价与行动的基础层；[亲密情境层](intimacy-situation.md) 是领域适配契约（ADR-0045），不是第二套评价或行动模型。它把事件与领域状态投影为角色位和焦点视角，再调用本框架的评价与行动；首个只读实现由 `intimacy-situation` 提供。

- 通用层不依赖亲密情境层：普通社交与关系变化无需构造情境帧。
- 性/亲密内容只有一条入口：一对一、单人与多人共用同一流程，单对象便捷接口只能是门面。
- NTR/露出/群交是只读视图；完整 NTR 视图枚举待该契约的后续实现按需派生，不作为前置架构。
- 当前只读实现提供情境帧与焦点视角，尚未接入评价/行动的作用域；评价与行动仍以事件快照和 subject/other 作用域运行。

## 五个边界

> **意图在行动，可见性在事实，知情在信念，评价在个人，后果在响应。**

### 1. 事实（Fact）——`event-fact-system` v2

- 记录客观发生了什么或尝试了什么：`actors[]`（各行动者 `role` 与 `intent`）、`perception`（`visibility` + `difficulty`）、按角色归属的 `constraints`（阻止机会/代价）、`facets/intensity/taboo`、结构化 `payload`、`results`、`relatedEventIds`、`causality`、`occurredAt`。
- **不记录实际谁知道了**；`visibility` 只是潜在可观察性，实际知情由 `observation.perceiveEvent`（`perception.difficulty` + `observation` 特质）判定。
- 统一 `SituationSnapshot`（`event/claim/offer/threat/deception`）与 `situation.*` 输入目录归 event-fact-system（见 `docs/event-fact-system.md`）。

### 2. 主张与信念（Claim / Belief）——`proposition-system` v2 + `observation-system` v2 + `evidence-system`

- 命题记录 `content/category/truth/source/evidenceRefs`；真假由事实/证据决定，不因被相信而变真。
- 信念是每个角色对命题的纯认知 `KnowerState`：`level`（unknown/suspect/believe/certain）、`basis`（witness/evidence/told/inference）、`source`、`evidenceRefs`；`acknowledgment` 独立存储，不混同认知。
- 信念支持升级与降级修正（`reviseKnower` / `observation.applyEvidence` 的 support/refute），支持按角色反查（`listByCharacter`）。
- 把柄/胁迫来自「持有证据 + 谁相信什么 + 能证明什么」：`evidence-system` 记录证据并查询时派生 `leverage`（不存把柄角色字段）；见 `docs/evidence-system.md`。

### 3. 评价（Appraisal）——`evaluation-system` v4

- `evaluation.evaluate(EvaluationSubject)` 接受 `{ situation: SituationRef, characterId, counterpartIds?, contextValues? }`，对每个 counterpart 输出独立 `EvaluationProfile`（维度/缺失特质/缺失上下文/依据）；`contextValues` 为调用方提供的额外 provider 字段值，优先于 provider。
- 输入：统一情境快照、个体值语义角色、可选上下文（`stake.*`、`evidence.*`、`leverage.*`、`response.*` 等经 context-registry）。
- 输出：命名的多维评价（默认为威胁/损失、规范冲突、性唤起、社交面子、好奇/机会、依恋/爱欲、能动性、自毁/贬低）+ trace；查询时计算，不存固定 schema。
- 保留维度 `modifiers`（条件 add/mul）与 `evaluation.<dim>` 天赋公式点；provider 按 counterpart 独立请求与缓存。

### 4. 内部行动/反应（Action / Response）——`interaction-system` v4

- 行动空间由数据定义（schema v3 规则包）：行动 id、执行器、评分维度/考虑项/修正、targeting（`self/single/all` + 聚合 + per-target `when`）、outcome、门槛、结果键、叙事事件。
- 玩家指令、对话/任务分支、NPC 日程/目标、事件触发的反应机会都进入同一套内部解析；`interaction_attempt` 效果与 `interaction.ingest` 把真实入口/外部事实接入。
- 选择行动只产生**行动尝试/结果事实**及主张/信息/可观察线索，或生成待办意图；**绝不直接写目标的知识、关系或服从**；目标随后用自己的感知、评价与行动空间回应。
- 行动结果可配置可感知性（outcome），经 `perceiveEvent` → 信念 → 待办形成回环；因果链深度/链长/冷却与待办去重防循环。
- 技能/即时判定只影响行动参数或由 `judge_check` 权威裁定；同一交互只有一个权威即时判定。

### 5. 视图与领域状态（View / Domain State）——`response-system` 2.0 等

- NTR/NTL：读取事实、信念、关系、stake 的只读视角；NTL 不是新系统。
- 暴露模式、关系数值、H 状态等由所属领域系统持有，通过上下文输入评价/行动。
- `response-system` 收敛为响应状态存储 + 状态规则服务 + `response.*` provider；不存行动家族/选项/执行。
- 通用层只持久化事实、信念、证据、响应状态与待办等最小运行态；不固化 `pain/comfort/arousal/acceptance` 到通用 interaction 规则层。

## 时间驱动模拟内核

- 时间源与玩家指令解耦（指令耗时/等待/休息/自动推进）；相位顺序确定性：时间推进 → NPC 日常行为/移动（`npc-ai-system`）→ 到期社交机会/待办意图（`interaction-system` 监听 `game:time_advanced` priority 100 与 `map:arrived`）→ 产生新事实/信念 → 后续调度；不重入时间推进。
- 调度队列按 `dueAt + id` 排序；随机选择使用可注入确定性来源；单条异常 `errorReporter` 隔离上报。
- 存档包含待办/信念/事实/证据/响应状态等 provider；读档后继续运行。
- LOD：只处理事件相关/有到期机会的角色；远处角色不逐 tick 全细节评价；不可把后台全知日志直接呈现给玩家。
- 信息边界：未达观察门槛不写信念不调度；告知（`learnEvent`）与证据（`applyEvidence`）是独立信息路径。

## 可调用交互模型 API（`interaction` 命名空间）

- **纯查询（只读、无副作用）**：
  - `interaction.evaluate({ situation: { type, eventId }, characterId, counterpartIds? }, options?)` → `InteractionAppraisal`：`{ situation, situationSnapshot, characterId, known, profile（主体基础画像）, counterparts: [{ counterpartId, profile, known }], trace: { situationSnapshot } }`。`situation.type ∈ event|claim|offer|threat|deception`；`counterpartIds` 省略时由快照 actors 推导全部其他角色，`[]` 表示无目标。`known = observation.getEventKnowledge(eventId, characterId) !== null`。只做评价。
  - `interaction.decide(input, options?)` → `InteractionDecision`：`{ appraisal, options, recommended: { actionId, targetIds } | null, trace: { missingContexts, rejectedPacks, rejectedActions, detail } }`。`options` 只含通过 `enabled` + `when` 的候选；`available = score >= threshold`；同分按声明顺序。`options.detail` 可为 `summary`（不构造 evidence 字符串）或 `full`。
- **行动空间选项**：
  - `InteractionActionOption`：`{ actionId, rulePackId, label, executor, score, threshold, available, breakdown: ScoreBreakdown, evidence, targetIds, targets: [{ targetId, score, threshold, available, breakdown, evidence }], resultKeys, narrative: { event, params } }`。
  - `targeting.mode = self`：`targetIds: []`、`targets: []`，用主体基础画像评分；`single`：在每个合格目标的独立作用域评分并按最高分选一个目标（同分先目标顺序）；`all`：评估全部合格目标，保留全部 `targets`，按 `aggregate`（`max` 默认 / `mean` / `min` / `sum`）聚合 `score`（`max/min` 取对应目标 breakdown；`mean/sum` 合并 breakdown trace，score 钳制 0..100 并判 threshold）。
  - `action.when` / `pack.when` 是 subject/situation 级（base scope，`otherId=null`）；目标相关条件放 `targeting.when`，在每目标独立 `QueryScope`/provider request 求值（`situation.self`=行动者、`situation.other`=目标、`dim.*`/provider 按目标画像）。targeting 全失败进 `trace.rejectedActions`：`reason: 'target_guard' | 'target_missing_input'`（带 `expression` / `missing`）。
- **写路径**：
  - `interaction.attempt(input)`：`{ actorId?, kind, summary, observers?, targetIds?, difficulty?, reactionDelayMinutes?, intent?, facets?, intensity?, taboo?, constraints?, payload?, results?, relatedEventIds?, situationType?, claim?, offer?, threat?, deception? }`。记录 EventFact v2（actors[].intent、perception、payload 结构化段、occurredAt）、对候选观察者调用 `observation.perceiveEvent` → 实际感知者写事件信念与 claim/deception 的 `told` 信念并获得待办反应；返回 `{ event, perceivedBy, scheduledReactionIds }`。
  - `interaction.ingest({ eventId, observers?, reactionDelayMinutes?, situationType? })`：把外部写入的 EventFact 接入同一感知/信念/排期链（默认观察者：显式 observers；witnessed → witnessIds；否则 actors 中除首要 actor 外）；返回同形结果。
  - `interaction.execute({ situation, characterId, actionId, targetIds?, contextValues? })`：校验角色知晓情境、行动属于通过门控的行动空间且 `available`；`targetIds` 可选（须与选项目标集合一致；`self` 模式不允许指定目标）；`contextValues` 与决策时一致并随延迟待办保存。执行器立即完成 → 记录结果事实（`outcome` 配置）并在玩家可观察时输出叙事，消费同源待办；要求等待 → 以既定 `actionId/targetIds` 落 pending（`dueAt=now`）；取消 → `{ status:'cancelled', actionId, targetIds }`。结果：`{ status:'done', actionId, targetIds, actionEvent }` / `{ status:'waiting', actionId, targetIds, pending }`。
  - 绝不直接写目标关系/知识/服从。
- **评分模型（统一 ScoreSpec，见 ADR-0041）**：
  - `term = { source, weight, range?, when? }`；有 range → `clamp01((v-from)/(to-from)) × weight`，无 range → 原始值×weight；when 不满足跳过；缺失贡献 0 并记 `missingSources`。
  - `modifier = { when?, add?, mul? }`：满足时累加 add、累乘 mul。
  - `score = clamp(0..100, round((base + Σterms + Σadd) × Πmul))`；`threshold` 0..100 比较 `available`。
  - 条件 `when` 为纯作用域表达式（`compileScopedCondition`）：只读输入作用域（`situation.*` / `dim.*` / `trait.*` / `<providerId>.<field>`），不读 GameContext/`premise()`/聚合/算术；缺失字段整体 false（带 `!` 也不反转）并记 trace。
- **规则包 schema v3（`interaction.toml`）**：
  - 多默认层加载：`interaction-system/data/default/interaction.toml` → 各域插件 `data/default/interaction.toml`（按路径排序）→ `mods/<mod>/definitions/interaction.toml`。每层必须 `schema_version = 3`；v1/v2 明确报迁移错误；跨默认层规则包/行动 id 冲突报错（域包使用 `ntr_* / exposure_* / threat_* / leverage_* / deception_*` 等前缀）；mod 层按深合并覆盖（数组整体替换、`null` 删除字段）并可新增 pack/action。
  - `[rule_packs.<id>]`：`label?`、`situations`（非空，五类联合数组）、`match?`（`kinds / facets_all / facets_any / intents（任一 actor）/ roles（任一 actor）/ claim_truths` AND）、`when?`、`enabled?`、`actions`（非空）。命中包的行动按声明顺序取并集；行动 id 全局唯一。
  - 行动：`label? / executor / base? / threshold? / enabled? / when? / targeting? / outcome? / dimensions? / traits? / context? / considerations? / modifiers? / result_keys? / narrative_event?`。
    - `targeting = { mode: self|single|all, aggregate?: max|mean|min|sum, when? }`（aggregate 仅 mode=all；默认 mode single）。
    - `outcome = { kind?, facets?, visibility?: private|present|public|secret, perception?: { difficulty? }, payload?, results?, reveals?: { source_event?: boolean } }`；默认 kind `action`、facets `['action', <actionId>]`、visibility `private`、difficulty 50；`present` 用行动者同地点他人作为 witnessed 候选，`public` 同地点候选可感知，`private/secret` 不触发 outcome 感知回环。`reveals.source_event = true`（TOML：`reveals = { source_event = true }`）表示行动被感知时向观察者揭示“行动者知道源事件”：kernel 经 `proposition-system/meta.ts` 写入元知识 `knowledge:<actor>:event:<sourceEventId>`（`believe/inference`，source=行动事实 id），不再硬编码具体 action id。
    - `considerations` 无显式 `range` 取字段元数据（`situation.*` 数值字段按 event-fact 目录；`dim.*` 0..100；provider 字段需声明 min/max；动态 `situation.payload.*` 等需显式 range）。
    - `result_keys` 非空去重；`narrative_event` 默认 `interaction:reaction`。
  - 三层校验：loader 结构/格式/`when` 语法（错误前缀 `interaction.toml:`）→ post-definition 跨定义（dim/trait/situation 字段/source 引用）→ `game:plugins_loaded` 运行期引用（executor 已注册、narrative 事件已声明（narrative 未启用时跳过）、context provider/字段存在、considerations 归一化范围；经 `errorReporter` 报错）。
  - 默认数据：
    - `interaction-system`：`default`（`confront` / `gossip`）与通用 `offer`（`offer_accept / offer_decline / offer_negotiate`）；
    - `ntr-system`：`ntr`（stakeholder：`ntr_confront / ntr_confide / ntr_hide_deny / ntr_observe_probe / ntr_tease / ntr_arrange_encourage / ntr_leave`；bonded：`ntr_confess / ntr_report / ntr_continue / ntr_end`；third：`ntr_pursue / ntr_report / ntr_withdraw`；按 `ntr.role.*` / `ntr.pair.*` 结构 context 门控，执行器 `ntr_complete / ntr_disclose`）；
    - `h-exposure`：`exposure`（`exposure_confront / exposure_spread / exposure_probe / exposure_tease / exposure_join`）；
    - `evidence-system`：`threat`（`threat_defy / threat_seek_help / threat_comply`）、`leverage`（`leverage_comply / leverage_defy / leverage_expose`）、`deception`（`deception_believe / deception_doubt / deception_verify`）；
    - `data/samples/shame.toml` 保留为 v3 样例（不随默认加载）。
- **输入目录（core `context-registry` + `query-scope`）**：
  - provider 注册字段元数据（`fields`/`describeField`）、动态校验（`validateField`）与按字段惰性解析（`resolveField`）；一次查询/画像构造只读作用域并缓存字段值。
  - 目录：`trait.<role>`、`relation.<axis|role.<id>|consent.<act>|agreement.<type>>` / `experience.<id>`、`skill.<id>` / `talent.<id>`、`status.<id>`、`stake.*`（含 incoming? 否，stake 为 subject→other）、`evidence.*`（含动态 `kind.*`/`proposition.*`）、`leverage.*`（含 `incoming*` 反向字段）、`response.*`（数值编码）、`situation.*`（event-fact 快照，subject/other 作用域）、`dim.*`（查询内置画像）。
- **行动回环与循环防护**：
  - 结果事实记录：`actors` = actor + targets（`intent:'intentional'`）、`perception` 由 outcome 派生、`payload` = outcome.payload 合并执行器 payload、`results` = `{ actionId, executor, sourceEventId, targetIds, resultKeys?, ...outcome.results, ...执行器 results }`、`relatedEventIds:[sourceEventId]`、`causality` 从源事件派生（root/parent/depth/chain）、`occurredAt` 游戏分钟。
  - outcome 可感知时对同地点/可见候选调用 `perceiveEvent`，为实际感知者处理结构化 claim/deception 信念并调度后续待办（延迟 = 当前待办延迟 >0 ? 其值 : 30 分钟）。
  - 默认防护常量（`types.ts`）：`MAX_CAUSAL_DEPTH = 3`（事件因果 depth 超过不再排期）、`MAX_CAUSAL_CHAIN = 8`（chain 长度达到不再排期）、`REACTION_COOLDOWN_MINUTES = 10`（同一 root 链内角色在该窗口内有 action 事实则跳过）；同角色同源事件或同 root 链已有待办时去重。
- **执行器契约**：`InteractionActionExecutor = (context) => { status: 'wait' } | { status: 'cancel' } | { status: 'done', targetIds?, summary?, results?, payload?, narrate?, narrativeParams? }`。`context = { actionId, rule, pending, actorId, targetIds, primaryTargetId, sourceEvent, situation: SituationSnapshot, profile（主体基础画像）, targetProfiles, now, services }`；`services` 提供 `now/getPlayerId/getCharacter/getLocation/charactersAt/playerCanObserve/hasBelief/learnEvent/hasPending/scheduleReaction（经循环防护，可返回 null）`。内置 `wait_for_target`（等待全部目标同地点后完成/无目标取消）与 `share_information`（告知同地点一位不知情 NPC 并排期其反应）。领域插件经 `registerExecutor(id, fn)` 注册（重复 id 报错）。
- **驱动**：监听 `game:time_advanced`（priority 100）与 `map:arrived`（忽略 `method === 'cancel'`）；到期处理按 `dueAt + id` 排序；kernel 到期复用同一纯决策（`pending.actionId` 为 null 时采用 `recommended` 的 `{actionId,targetIds}`，否则用既定 actionId/targetIds）；单条异常隔离上报。待办存档 provider `interaction-system` `{ pending: PendingReaction[] }`（`PendingReaction = { id, characterId, sourceEventId, targetIds, situationType, dueAt, reactionDelayMinutes, actionId, rootEventId, causalDepth, createdAt, contextValues? }`）；resettable `plugin:interaction-system`。
- **真实入口**：
  - `interaction_attempt` 效果委托 `attempt`，支持 `target: "selected"` 把选中角色纳入 `targetIds` 与感知候选、以及结构化 claim/offer/threat/deception 参数；
  - h-core 代表性触摸/亲吻指令（`touch_head/touch_breast/touch_buttocks/kiss`）经 `interaction_attempt` 记录事实/信念/待办/叙事，不直接写目标关系/知识/服从；
  - `h-exposure` / `h-hidden` 写入 EventFact v2 后软调用 `interaction.ingest`；
  - 即时接受判定仍以 `judge_check` 为唯一权威。

## 非目标

- 不默认做真实时间无暂停模拟；不做全图全员全细节 tick。
- 不在通用 interaction 层固化 `/comfort/arousal/acceptance` 等响应 schema（响应状态模式归领域/响应系统）。
- 完整关系字段已由 `relationship-system` v1 承接（四轴/显式角色/pair/agreement/明示持续合意）；血缘家系图谱与完整 NTR 视图枚举仍留待后续。NTR 视图枚举将在[亲密情境层](intimacy-situation.md) 的后续实现落地后按界面/内容需要派生，不先于共享模型。
- 不保留旧 `response.getOptions/choose` 兼容层；不重写 `judge_check` 即时接受判定；不改角色卡 NTR 字段语义。
