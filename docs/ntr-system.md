# NTR 领域模型（ntr-system 5.0）

> 最后核对：2026-12-16 · `src/plugins/ntr-system/`
> 决策记录：[ADR-0046](adr/0046-ntr-domain-model.md)；共享情境契约见 [intimacy-situation.md](intimacy-situation.md)；作者写法见 [ntr-authoring.md](ntr-authoring.md)。
> API 速查见 `docs/plugin-author-guide.md` 的 `ntr` 命名空间。

NTR 不是关系类型、角色卡字段、进度条或阶段机，而是一组**只读视角与结构事实**：某人对另一人的 stake 被第三方卷入威胁/压倒时，各角色基于自己的视角、关系、约定、特质、经历与当前状态如何理解、反应与行动。

`ntr-system` 只拥有：推导规则、只读报告、`ntr` 结构上下文 provider、反应编排与默认交互规则包。**不存任何运行时状态**（无存档 provider、无 NTR 线/角色位/进度/标签）。

## 不是什么

- 不是「每类 NTR 一个类型/视图字段」的枚举；变体是少数正交维度的组合。
- 不是 NTR 专属人格/进度系统；反应来自通用评价/响应/行动管线。
- 不是第二套规则模型：规则、评分、行动执行仍归 `interaction-system` / `evaluation-system`。
- 不按性癖标签分支：`bss` / `绿帽` / `隐奸` 等派生标签不进入规则门控。
- 不要求角色卡写 NTR 状态；不存公开度枚举、阶段链或固定路线。

## 五层与存储归属

| 层 | 所有者 | 记录什么 | 不记录什么 |
|----|--------|----------|------------|
| 角色卡 | mod 角色数据 | 个体值、天赋、经验、技术、性取向、一般关系、口上 | NTR 线、进度、stake、知情、协议、角色位、派生标签 |
| 投入 | `stake-system`（查询时派生） | `romantic / sexual / partner / exclusiveExpectation / investment / confidence` | 不写角色卡；不存 common agreement |
| 规范 | `relationship-system` | stance 四轴/显式角色/consent；agreement + `terms` | 不存派生标签、NTR 视图、违约结论 |
| 事件 | `event-fact-system` | 卷入/安排/披露/胁迫/群体事件；actors、intent、constraints、facets、perception、payload | 不记录实际谁知道了 |
| 认知 | `proposition-system` / `observation-system` | 命题真值、各角色 `KnowerState`（level/basis/source/evidenceRefs）、acknowledgment | 不存「发现阶段」；二阶知情用显式元命题 |
| 把柄 | `evidence-system` | 证据记录与查询时派生的 leverage | 不写「把柄」角色字段 |
| 响应 | `response-system` | 按 `(characterId, targetId)` 保存 `pain/comfort/arousal/acceptance/selfAwareness/externalDisplay` | 不存行动选项/行动家族 |
| 行动 | `interaction-system` | 行动空间、评分、结果事实、信念通知、待办 | 不直接写目标关系/内心/服从 |
| 见解 | `ntr-system`（查询时派生） | 报告、结构判断、provider 字段、默认规则包、反应编排 | 不存任何 NTR 状态 |

**没有“NTR 进度”字段。** “到哪一步了”是以下查询结果的组合：

```
卷入（事件/关系角色、realized/attempt、自愿性）
+ 知情（level/basis/source，焦点的视角）
+ 规范（stake/perceived claim、active agreement + terms、consent）
+ 响应（pain/comfort/arousal/acceptance/selfAwareness/externalDisplay）
+ 历史（事件先后与响应变化）
```

单次单元剧事件、逐步加深、一步到位（如当场觉醒）、可逆/回落都由同一组输入表达，不存在阶段跳转。

## 核心概念

### 1. 情境结构与角色位

- 一次报告围绕一个**焦点对** `(subject, bonded)`：`subject` 是被分析其 stake 与视角的角色，`bonded` 是其 stake 对象。任何角色都可以成为焦点对的 subject（NTR 苦主、被寝取者、黄毛/NTL 视角、旁观者均按同一结构查询）。
- 情境帧使用 `intimacy-situation` 的帧约定：
  - `stakeholder`：焦点角色（必须包含 `characterId`）；
  - `bonded`：被卷入的 stake 对象（可多持有人，需显式 `bondedId`）；
  - `third`：第三方（可多个持有人、可未知、可缺席）；
  - 可选 `audience` / `rival` / `arranger` 等角色位；同一角色可同时占据多个角色位（例如伴侣在场观看：`stakeholder` 与 `audience` 都是同一人）。
- 不再要求 `stakeholder / bonded / third` 是三个互不相同的角色；一方多人、多方、群体、缺席角色位都是合法数据。
- 第三方身份未知时（焦点视角不知道 `third` 角色位持有人），报告不泄露持有人 ID，也不凭空产生该第三方条目；焦点知道发生了什么但不知道是谁的部分认知目前受限于“事件知情是整事件级”，见「限制与延后」。

### 2. 卷入（Involvement）

卷入**不来自 stake**，来自实际记录：

- **事件来源**：事件 actors 同时包含 `bonded` 与另一个角色，且 facets 命中 `ntr.toml` 配置：
  - `realized_facets`（默认 `sexual / intimacy / romantic / affair / infidelity`）→ 既成卷入；
  - `attempt_facets`（默认 `flirt / attempt`）→ 未成事试探（仅在未命中 realized 时）。
- **关系来源**：`bonded → third` 的 active 显式角色命中 `ntr.toml` 的 `roles`（默认 `lover / paramour / fwb`）→ 持续卷入（视为 realized）。
- 事件是否与某第三方相关由 actors 判断；关系的持续卷入由 `relationship.get(bonded, third)` 的 active roles 判断。两者可并存，报告中 `relationshipRoles` 与 `events` 分列，`continuity` 为 `none / attempt / single / ongoing`。
- **自愿性**（三态 `true | false | 'unknown'`）：
  - 任一相关 actor 的 `intent` 为 `coerced` / `unconscious` / `induced`，或 `constraints[actor].coerced/restricted`，或事件 facets 含 `coerced/forced/unconscious` → `false`；
  - 所有 actor 都有明确意图且均为 `intentional/accidental` → `true`；
  - 缺失意图/约束信息 → `'unknown'`（**不默认自愿**）。
- 被胁迫/被欺骗/被催眠/无意识等只改变事件事实（intent/constraints/facets）与评价归因，不产生 NTR 专属状态字段；leverage/证据由 `evidence-system` 提供。

### 3. 投入、期待与规范（Stake / Perceived claim / Agreement / Consent）

四者分开，不能互相替代：

- **stake**（`stake-system`，A→B 有向）：
  - `romantic / sexual / partner / investment / confidence` 与 `roles` 由关系轴、显式角色、性取向推导；
  - `exclusiveExpectation` 固定表示 **A 自己的 perceived claim**（“我认为我们应当排他/我有优先权”），来自 A 的显式角色语义；**不等于共同约定**。NTR 报告将其暴露为 `perceivedClaim`（0..100）。
  - `stake` 不读取 agreement；约定单独由 NTR 报告/规则消费。
- **agreement**（`relationship-system`，共享记录）：
  - 唯一的共同规范来源；单方面以为约好不是 agreement；
  - 默认类型 `exclusive / open / permission`；NTR 领域通过 `terms` 解释许可/边界。
- **consent**（`relationship-system` 的长期明示立场 + 事件级意图/约束）：
  - 长期 `consent` 是允许/拒绝的边界，不是自动放行；
  - 某一次行为是否同意由当时事件与权威判定（`judge_check`/评价）决定。
- **判断分离**：
  - `exclusiveViolation`：既成卷入落入 active 排他条款且无许可/例外（**结构事实**，不因被胁迫而消失）；
  - `voluntaryInfidelity`：违反 + 明确自愿（voluntary === true）；被胁迫/被诱导/无意识时不判“自愿出轨”；信息不足为 `'unknown'`；
  - **感到被背叛**：主观认定（perceived claim 或已知约定 + 认知）+ 评价，不存为事实；`response`/`evaluation` 产出痛苦/规范冲突等维度。

#### Agreement terms schema

`terms` 由 NTR 领域解释；未知键保留在 `terms.raw` 中供消费方读取，不报错。

```toml
# 例：开放但有名单与边界
[[agreements]]
type = "open"
parties = ["a", "b"]
terms = { mode = "open", scope = "sexual", partners = ["c"], exceptions = [], disclosure = "optional", arranged = false }
```

| 字段 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `mode` | `exclusive \| open \| permission` | type 为三者之一时取 type；自定义 type 无 mode → `other` | 规范语义；自定义 type 必须写 `mode` 才参与判定，否则仅展示并产生 warning |
| `scope` | `sexual \| romantic \| both` | `both` | 覆盖的卷入范围（`sexual` 匹配 sexual/intimacy/infidelity；`romantic` 匹配 romantic/affair/romance） |
| `acts` | `string[]` | 不限 | 仅覆盖 facets 与列表相交的卷入（关系来源无 facets 时视为覆盖） |
| `partners` | `string[] \| "any"` | 不限 | 许可/限制的第三方名单；`open` 名单外第三方构成违反 |
| `exceptions` | `string[]` | — | 第三方 ID 或 facet；命中则排他条款豁免 |
| `disclosure` | `required \| optional \| secret` | — | 披露条款，供视图/规则读取；不单独决定违约 |
| `arranged` | `boolean` | `false` | 表示许可来自安排/鼓励（NTRS/送妻等派生依据之一） |

覆盖判定（`evaluateAgreementCoverage`）：

- `exclusive`：覆盖范围内且无例外的卷入 → **违反**；命中 `exceptions` → 许可。
- `open`：范围内、partner 匹配 → 许可；partner 不匹配且第三方已知 → **违反**（名单限制）。
- `permission`：范围内且 partner 匹配 → 许可；否则不许可（permission 本身不构成违反）。
- `other`：不参与判定。
- 无任何已识别协议时，`permitted = 'unknown'`、`violated = false`；有协议但不覆盖/不许可时 `permitted = false`。
- 同一焦对可同时存在多条协议：任一违反 → `exclusiveViolation = true`；无违反且至少一条许可 → `permitted = true`；`arranged` 只要存在带 `arranged` 的 open/permission 即真。
- `agreementMode` 汇总 active 协议：`none / exclusive / open / permission / mixed / other`。
- 格式非法的已知字段不会静默通过：`terms.warnings` 记录告警，报告 `evidence` 带 `agreement:<id>:warning:...`。

### 4. 认知、二阶知情与意图归因

- 知情一律来自 `proposition` / `observation` 的 `KnowerState`：`level ∈ unknown|suspect|believe|certain`、`basis ∈ witness|evidence|told|inference`、`source`、`evidenceRefs`；`acknowledgment`（accept/deny/unresolved）独立存储。
- 焦点对某次卷入的知情取所有相关事件/命题中最高的 level 及对应依据（`inspectSituation` 用 `intimacy.getPerspective` 裁剪；`inspectBond` 读观察/命题 + 可选 `propositionIds`）。
- 派生含义（不存阶段）：
  - `undisclosed`：realized 且 level 为 `unknown` 或 `suspect`（尚未达到相信/确定）；
  - `halfDiscovered`：realized 且 level 为 `suspect` 或 `believe`；
  - `confirmed`：realized 且 level 为 `certain`；
  - 「从头到尾没发现」「怀疑后安心」「看到了但没证据」「知道但装不知道」由历史/外显/响应/行动表达，不另设状态。
- **外显与自我认知**在 `response-system`：`selfAwareness ∈ unknown|recognized|denied`、`externalDisplay ∈ unspoken|hint|deny|state`，按 `(characterId, targetId)` 保存。例如“觉醒”（当场或逐渐）是 `selfAwareness` 的变化 + acceptance/arousal 响应，不是阶段；"擦边挑逗但不让对方确定"是外显 hint + 行动事实 + 对方的怀疑等级。
- **二阶知情**沿用现有约定：直接创建“某人知道命题 P”的元命题（`proposition.upsert`，由创建方维护 truth 与 knowers），只显式到二层；通过帧的 `occurrences` 纳入时，各角色视角分别裁剪。不做无限递归/自动共同知识推导。
- **第三方知情**（黄毛知道男方存在/知道男方知道/知道安排/以为单身等）与其他人一样按命题 + 视角查询；不额外存“黄毛状态”。
- **意图归因**：`intimacy` 帧的 `intentAttributions` 可让某角色对行动者意图的归因不同于客观事实；`ntr` 报告返回焦点视角的归因；`intimacy.evaluate/decide/execute` 额外注入 `intimacy.intent.<actorRole>`（编码 `intentional=1 / accidental=2 / induced=3 / coerced=4 / unconscious=5`）供规则/考虑项使用。

### 5. 正交判断（不做一个总分）

报告 `judgments` 字段（每项都带 `evidence`）：

| 判断 | 含义 |
|------|------|
| `ntrFamily` | subject 有 stake（romantic/sexual/partner/exclusiveExpectation > 0）且存在 realized 或 attempt 卷入 |
| `exclusiveViolation` | 存在 active 排他/受限协议被 realized 卷入违反（客观结构） |
| `voluntaryInfidelity` | `exclusiveViolation && 自愿性 === true`；自愿性为 unknown → `'unknown'`；无违反 → false |
| `permitted` | `true`：所有相关来源被许可；`false`：存在协议但不许可/违反；`'unknown'`：无协议或无卷入 |
| `arranged` | 存在带 `arranged` 的 active open/permission 协议 |
| `bss` | subject 有 stake、realized 卷入存在、且无共同 bond（无互相 partner 角色、无 active 已识别协议、双方未同时持有显式角色） |
| `rival` | subject 与某个 third 都对 bonded 有 romantic/sexual stake（可与 BSS 并存） |
| `undisclosed` / `halfDiscovered` / `confirmed` | 见「认知」；依赖 realized 与焦点知情等级 |
| `attemptOnly` | attempted 且未 realized |
| `multipleThirds` | third 条目多于一个 |

其他报告字段：`stake`、`bondedStake`、`perceivedClaim`、`rolesSubject/rolesBonded`、`recognizedBond`、`mutualPartner`、`agreements`、`agreementMode`、`others[]`、`involvement`、`knowledge`、`responses`、`evidence`。

### 6. 长期玩法与响应依赖标签

长期玩法（绿帽 / NTRS / 淫妻 / 绿奴 / 后宫等）**不是新对象**：

```
active agreement(terms) + 事件/行动（安排、鼓励、报告、挑逗、调教…）+ 知情命题 + 响应状态 + 泛用关系角色（如 mod 定义的主从/支配角色）
```

- 规范条款写在 `agreement.terms`（许可、边界、角色安排、披露、`arranged`）；玩法变化 = 结束旧协议/建立新协议 + 新事件，历史完整保留，不设阶段字段。
- 参与长期玩法的第三方若知情且愿意，可成为 agreement 的一方或另行建立协议；不知情的第三方不是协议当事人，协议只约束当事人。
- 响应依赖的标签只是**文档化的查询派生模式**（由 `inspect*` 报告 + `response` 状态组合得出），不存为布尔字段、不作为规则门控：
  - **绿帽 / 暖绿 / 平然 / 绿帽兴奋**：partner bond + 第三方卷入 + 已知 + subject 的响应（暖绿=低痛苦/高安心/接受；平然=低痛苦低唤起；兴奋=唤起+接受高）。
  - **绿主**：第三方被伴侣认可/接受为参与者（协议条款 + 知情 + 响应/事件）。
  - **绿奴**：需要支配/臣服结构或明确自我认同（关系角色/天赋/经验 + 响应 + 长期行为）；**不由“唤起高+羞辱高”的分数门槛推导**。
  - **NTRS / 寝取らせ / 送妻**：partner 位置 + 许可/安排协议 + 伴侣安排/鼓励行动事实 + 知情命题（行为人是否知道被安排另用命题）。
  - **淫妻 / 分享**：partner 接受并鼓励/参与，不限性别；不要求痛苦或羞辱。
  - **深绿**：强度/组合，不是类型或阶段。
  - **绿帽开发 / 调教**：反复行动与响应变化的历史；可由 `inspectBond.history` + 响应状态查询。
- 后宫 / 多人关系结构：多条焦对 bond/协议/知情并存；对每一对用 `inspectSituation/inspectBond` 查询；不建后宫关系系统。
- 响应对象约定（`response-system` 的 `targetId` 支持任意稳定非空 ID）：
  - 对伴侣/第三方的响应：`targetId = 对方角色 ID`；
  - 对玩法/协议的响应：`targetId = agreement.id`；
  - 对过去的响应等主题：使用稳定主题 ID（由内容/领域自行约定）。
- 响应状态更新：`ntr.react` 再次推导时保留已有 `selfAwareness/externalDisplay`（可用 `response.setState` 显式改变，如觉醒/开始隐瞒）；不把自我认知重置为 unknown。

## 反应闭环

```
事件事实（event-fact）
  → 感知/命题（observation/proposition） → 焦点视角（intimacy.getPerspective）
  → ntr.inspectSituation / inspectBond（只读报告）
  → ntr.react：intimacy.evaluate（含 ntr provider 结构上下文）
  → response.deriveState（保留 selfAwareness/externalDisplay）→ response.setState
  → intimacy.decide / execute（NTR 规则按结构字段门控与评分）
  → 结果事件/信念/待办 → 重新投影
```

- 评价/行动仍是通用管线；`ntr-system` 不另写评分器。
- **通用输入**：`trait.*`（19 项个体值与语义角色）、`experience.*`、`skill.*`、`talent.*`、`response.*`、`stake.*`、`relation.*`、`situation.*`、`evidence.*`/`leverage.*` 与 `ntr.*` 结构字段都可用于规则考虑项/条件；不需要为 NTR 增设专属人格字段。
- **背景待办**：`interaction` 内核从 `attempt/ingest` 调度的待办在决策时同样通过 `ntr` provider 读取结构字段（provider 只依赖请求的事件快照 + 关系/stake/观察），因此非玩家/NPC 的反应也可按角色门控。
- 行动只记录结果事实、信念线索/待办或叙事，不直接写目标关系、内心或服从；目标随后用自己的视角重新评价。

### `ntr` 上下文 provider

`onEnable` 注册 `ntr` provider（无状态）；请求为 `{ subjectId, otherId, situation }`，`situation` 为 `SituationSnapshot`。仅当事件是卷入事件（realized/attempt）且至少两个 actor 时返回字段，否则全部缺失（fail-closed）。字段均为数值：

| 字段 | 含义 |
|------|------|
| `role.stakeholder` | subject 是该事件的 stakeholder（非 actor 时对某个卷入 actor 有 stake/协议；actor 时对某个 bond 对象有 stake/协议且事件含其它 actor） |
| `role.bonded` | subject 是 actor 且存在 partner/claim/协议对象 |
| `role.third` | subject 是 actor 且另一个 actor 有除 subject 外的 partner/claim/协议对象 |
| `involvement.realized` / `involvement.attempt` | 事件卷入分类 |
| `involvement.actorCount` | 事件不重复 actor 数 |
| `knowledge.level` | subject 对该事件的知情等级（0..3） |
| `event.voluntary` | 事件卷入明确自愿（1/0） |
| `subject.violation` / `subject.permitted` | subject 任一关联 bond 的排他协议被本事件违反 / 被许可 |
| `pair.bonded` / `pair.third` | other 是 subject 的 bonded / 卷入 subject bond 的 third |
| `pair.partner` | other 是 subject 的 partner/claim 对象 |
| `pair.involved` | other 是事件 actor |
| `pair.agreement.exclusive/open/permission` | subject 与 other 之间存在对应 active 协议 |
| `pair.violation` / `pair.permitted` | subject 与 other 之间的协议被本事件违反 / 许可本事件 |
| `pair.perceivedClaim` | subject 对 other 的 exclusiveExpectation / 100 |
| `pair.voluntary` | 本事件对 subject 的卷入是否明确自愿（1/0） |

字段元数据由 `NTR_CONTEXT_FIELDS` 导出；未声明的 provider 字段按缺失处理。

### 默认规则包（`data/default/interaction.toml`）

规则包 `ntr`：`situations = ["event"]`，包级 `when = "ntr.involvement.realized == 1 || ntr.involvement.attempt == 1"`。行动按 subject 角色 `when` 门控、按 `targeting.when` 选择 pair 目标：

- **stakeholder**：`ntr_confront / ntr_confide / ntr_hide_deny / ntr_observe_probe / ntr_tease / ntr_arrange_encourage / ntr_leave`；
- **bonded**：`ntr_confess / ntr_report / ntr_continue / ntr_end`（以及共享的 `ntr_hide_deny / ntr_tease`）；
- **third**：`ntr_pursue / ntr_report / ntr_withdraw`。

评分继续使用评价维度 + 通用 `traits`/`context`（stake、response、ntr 结构字段）；行动只产生事实/信念/待办。领域执行器：

- `ntr_complete`：立即完成自我行动（`ntr_hide_deny / ntr_leave / ntr_continue / ntr_end / ntr_withdraw`）；
- `ntr_disclose`：把源事件定向告知 `targetIds`（`learnEvent told`）并调度其反应（`ntr_confess / ntr_report`）。

规则包/行动/执行器均可由 mod 的 `definitions/interaction.toml` 覆盖或扩展。

### 与通用自动机制的关系（ADR-0047）

自动发现、进入地点观察、知识显示/二阶知情、公开行动揭示知识属于**通用层**，NTR 只做消费方；`ntr-system` 不再监听 `h:start/location:enter/npc:arrived/game:time_advanced`，不读取 `h_state`/`sp_flag`：

- **H 领域源 `h-scene-source`**：监听 `h:start`，记录带顶层 `locationId` 的 `h_scene` 事实（target intent 由 `sp_flag.unconscious_h/sleeping` 推断；难度非隐藏 30 / 隐奸 80），并调用通用 `situation-awareness.observeEventAtLocation`；注册活动源（`h_state.is_h` 视为进行中）供进入地点者观察。
- **通用编排 `situation-awareness`**：同地点/进入地点自动观察（`interaction.ingest → observation.perceiveEvent` 观察力 vs 难度）、知识显示/神态泄漏（`knowledge:<A>:event:<E>` 元命题，难度由自制力决定）、并监听时间/地点事件。
- **通用交互 `interaction`**：公开行动的 `outcome.reveals.source_event = true` 让被感知的观察者自动得到“行动者知道源事件”的元知识（不再硬编码 NTR 行动 id）。
- **NTR 规则包**：`ntr_confront / ntr_confess / ntr_report / ntr_tease / ntr_arrange_encourage` 声明 `outcome = { visibility = "present", perception = { difficulty = 20 }, reveals = { source_event = true } }`；其余行动结果不公开。
- **摊牌/公开/隐奸**：由可见性、知情等级、行动事实与二阶知情组合派生，不是指令或阶段字段。待补通用项：自动 `response` 推导、facet 级知识/误认等（见 `docs/situation-awareness.md`）。

### 手动指令（玩家主动干预入口，不是机制本身）

`data/default/instructions/ntr-actions.toml` 提供：
  - `ntr_flirt`（挑逗试探；`obscenity`；`interaction_attempt` kind `flirt`、facets `flirt/attempt` 的 attempt 事件 + 叙事事件 `ntr:flirt`）；
  - `ntr_investigate`（暗中调查；`daily`；效果 `ntr_investigate` 找目标最近既成卷入事件并用 `observation.perceiveCue` 做观察力 vs 难度判定，以 `inference` 写入 `suspect/believe` 知情，不要求事件可见；叙事 `ntr:investigate`）；
  - `ntr_collect_evidence`（收集证据；`daily`；效果 `ntr_collect_evidence` 在已有/新获得知情的基础上，按知情等级生成 `ntr_involvement` 证据（suspect=30 / believe=60 / certain=90）并 `observation.applyEvidence` 将行动者知情升级为 `evidence/believe`；叙事 `ntr:evidence`）；
  - `ntr_threaten`（威胁要挟；`daily`；效果 `ntr_threaten` 汇总行动者针对目标持有的证据，调用 `interaction.attempt` 生成 `situationType: threat` 事件（facets `threat/coercion`、`payload.threat` 带 `demand/consequence/credibility/evidenceIds`、`payload.ntr.threat`），目标经感知获得待办反应；无证据时为低可信度空口威胁；叙事 `ntr:threaten`）；
  - `ntr_disclose`（摊牌挑明；`daily`；效果 `ntr_disclose_latest` 找目标参与且行动者已知的最近既成卷入事件，向目标 `learnEvent told/believe` 并记录 `disclosure` 事件（`relatedEventIds` 指向原事件、`payload.ntr.disclosure`），目标获得待办反应；叙事 `ntr:disclose`）。
- 玩法内容的现状矩阵、分组（C0–C6）、自动机制 vs 手动指令的设计规则见 [ntr-content-plan.md](ntr-content-plan.md)；通用自动机制见 [situation-awareness.md](situation-awareness.md)。

## API（`ntr` 命名空间）

### `ntr.inspectSituation({ frame, characterId, bondedId?, objective? })` → `NtrSituationReport`

- `frame`：`intimacy.compose` 输入；`roles` 至少包含 `stakeholder`（含 `characterId`）与 `bonded`；可选 `third` / `audience` 等。
- `bondedId`：`bonded` 唯一持有人时可省略；多持有人必须显式提供；不可等于 `characterId`。
- `objective` 默认 `false`：
  - `false`（**焦点视角**）：只使用 `intimacy.getPerspective(frame, characterId)` 中已知的角色位/事件/命题；未知的第三方不泄露；焦点不知道事件时报告不显示该卷入；
  - `true`（**全知结构**）：角色位取全部持有人、事件取帧内全部事件，供叙事/AI/调试；不用于角色反应（角色评价始终走视角）。
- 返回 `NtrSituationReport`（`NtrBondBaseReport` 字段 + `mode` + `focusEventId?`）；`others` 每个第三方一条（含 `involvement / permitted / rival / stakeByBonded / response`）。
- 校验错误前缀 `ntr.inspectSituation:`；事件/命题引用由 `intimacy.compose` 校验存在。

### `ntr.inspectBond({ characterId, bondedId, propositionIds?, includeEndedAgreements? })` → `NtrBondReport`

- 不依赖情境帧：扫描 `event-fact` 中 `bonded` 与其他角色（非 `characterId`）的卷入事件 + `bonded` 的持续关系角色（`ntr.toml` 的 `roles`），汇总长期报告。
- `propositionIds`：可选的知情命题（校验存在）；与事件观察知识一起聚合 subject 的知情；`includeEndedAgreements: true` 时包含 ended 协议。
- 返回 `NtrBondReport` = 基础报告 + `history`（卷入事件及 `relatedEventIds` 指向它们的行动事件，按 `occurredAt`/ID 排序）；`responses` 为该角色全部已存响应状态。
- 只读、查询时扫描，不建缓存/索引/存档段；性能优化留待后续，但不得变成第二真相源。

### `ntr.react({ frame, characterId, bondedId?, counterpartRoles?, persist? })` → `NtrReactionResult`

- 编排：构建焦点视角报告 → `intimacy.evaluate({ frame, characterId, counterpartRoles? })` → 对每个 `counterpartIds` 用 `response.deriveState({ situation, characterId, counterpartIds:[counterpartId], contextValues: evaluation.contextValues }, overrides)` 推导响应（`overrides` 保留该目标已存状态中的 `selfAwareness/externalDisplay`）→ 默认 `persist !== false` 时 `response.setState` 落库。
- 焦点不知道焦点事件时 `evaluation.known === false`、`responses = []`（不报错；与 `intimacy.evaluate` 一致）。
- 返回 `{ report, evaluation, responses, persisted }`；不写关系/协议/知识，自身不存状态。

### `ntr.toml`

插件默认层 `src/plugins/ntr-system/data/default/ntr.toml`，mod 覆盖 `definitions/ntr.toml`（按对象深合并，数组整体替换）：

```toml
schema_version = 1
[involvement]
realized_facets = ["sexual", "intimacy", "romantic", "affair", "infidelity"]
attempt_facets = ["flirt", "attempt"]
roles = ["lover", "paramour", "fwb"]
```

校验（错误前缀 `ntr.toml:`）：`schema_version` 必须为 1；顶层只允许 `schema_version/involvement`；`involvement` 只允许 `realized_facets/attempt_facets/roles`；均为非空字符串数组；`realized_facets` 至少一项。作者层与运行层分离，不写角色卡。

## 变体覆盖表

| 关键词/变体 | 在本模型中的表达 |
|-------------|------------------|
| NTR（寝取られ）/ NTL（寝取り） | 同一结构按焦点对查询；subject 可为苦主、被寝取者或第三方（黄毛视角由 pair/rival/响应组合表达），不建 NTL 专属系统 |
| BSS / 被截胡 | `stake` 存在 + realized 卷入 + 无共同 bond（`recognizedBond=false`）→ `bss=true`；无约定故不判违反；不是背叛/绿帽 |
| 情敌 | `rival=true`：subject 与 third 都对 bonded 有 romantic/sexual stake；可与 BSS 并存 |
| NTRS / 寝取らせ / 送妻 | `permission/open` 协议（`terms.arranged=true`）+ 安排/鼓励行动事实 + 知情命题（行为人是否知道被安排另用命题）+ 响应；`arranged=true` |
| 夫公认 | partner bond + 明示协议 + 共同知情（相关命题为共同知识/多角色已知）；不是单独类型 |
| 寝取报告 / NTRS 报告 | 披露事件/行动（如 `ntr_report` + `ntr_disclose` 写入知情）；历史报告可见 |
| 夫目前犯 | 多角色位帧：`bonded` 与第三方是 actor，`stakeholder`/`audience` 为在场伴侣；同意/强迫由事件 constraints/intent 区分；情境阶段由事件表达 |
| 隐奸 / 隐奸NTRS | 未确定知情：`knowledge.subject.level` 为 unknown/suspect → `undisclosed=true`；NTRS 安排本身是否被隐藏由披露条款与知情命题表达 |
| 半发现 / 怀疑 / 目击 / 抓到马脚 | `KnowerState.level + basis`（suspect/inference、believe/evidence、certain/witness 等）与历史；不存阶段 |
| 绿帽 / 暖绿 / 平然 / 绿帽兴奋 / 深绿 | partner bond + 卷入 + 已知/接受 + subject 的 `response`（痛苦/安心/唤起/接受度）；`深绿` 为强度/组合，非类别 |
| 绿主 | third 被伴侣认可/接受为参与者（协议条款 + 知情 + 响应/事件）；不新建关系类型 |
| 单男 | third 的社会/关系角色；不自动是情敌、不自动构成背弃 |
| 绿奴 | 需支配/臣服结构或明确自我认同（关系角色/天赋/经验 + 响应 + 长期行为）；不由分数门槛推导、不硬编码角色 ID |
| 绿帽开发 / 调教 / 女方绿帽调教 | 反复安排/挑逗/告知/调教行动 + 响应变化 + 协议更新历史；无阶段链 |
| 淫妻 / 分享 / 淫妻露出 | partner 接受并鼓励/参与（不限性别）；露出本身归暴露领域（`h-exposure`/服装等），只有存在 stake + 第三方卷入时才进入 NTR 视图 |
| 后宫 | 多 bond/多协议/多知情并存的结构；对每个焦对分别查询；不建后宫对象；不强行归并 |
| 夫妻交换 / 群交 / 乱交 / 路人 | 多持有人角色位 + 事件多 actor；多焦对报告；匿名/路人参与可用事件 actor 聚合，不要求每个参与者建关系 |
| NTR 尝试 | 仅 attempt 事件 → `attemptOnly=true`；无既成卷入 |
| 出轨 / 滥交 / 通奸 | 协议违反 + 自愿性（`voluntaryInfidelity`）+ 事件/关系历史；多对象由多 third 条目与历史表达 |
| 逼奸 / 半逼奸 / 半通奸 | 事件 intent/constraints（coerced/restricted/induced/unconscious）+ 响应/外显/行动史；区分客观违反与自愿性/主观接受；半推半就由响应状态与行动事实表达 |
| 催眠寝取 | `intent: induced/unconscious` 等事件事实 + 评价/归因；不设 NTR 专属状态 |
| NTR 觉醒 | `response.selfAwareness` 从 unknown → recognized/denied + acceptance/arousal 变化；可一步到位 |
| 破鞋控 | 对伴侣过去/历史的响应（`response` 的过去主题 ID）；无当前第三方，不进入当前卷入视图 |
| 刷锅 / 雪球 / BBC | H 行为/身体属性/事件 payload；不是 NTR 结构；可通过事件 facets/身体属性进入评价输入 |

## 限制与延后

- **错误持有人信念（认错第三者）**：当前接触/视角只支持角色位已知/未知与身份命题，尚不支持“subject 认为第三者是 X、实际是 Y”；需要亲密情境层的持有人信念扩展。
- **部分事件认知裁剪**：事件知情是整事件级；subject 知道事件但不知道某 actor 身份的部分认知目前不建模（未知角色位不泄露；事件整体不可见时报告不显示该卷入）。
- **客观可见性统一摘要**：仍由事件 perception 与领域状态分别提供。
- `h-exposure`、`h-group-sex`、服装系统：按各自重做计划接入亲密情境层与视图；本轮不迁移其状态。
- 场景种子加载器：事件/命题/响应状态的 mod 初始数据加载尚未实现；见 `docs/ntr-authoring.md` 的运行时事实清单与 API 路径。
- 完整变体标签目录/UI：当前只实现结构报告与关键判断；响应依赖标签按上文派生模式由消费方组合，不枚举为 API 布尔字段。
- NPC AI 自主倾向消费：后续使用 `inspect*` 报告 + `interaction.decide` 行动空间；本轮提供结构化只读输入。
- NTR 专属经验/技术/天赋数据：引擎已有 `experience.* / skill.* / talent.*` 通用 context；具体经验 ID、技术/天赋内容属于内容/数据工作，契约只定义消费方式。

## 测试

- `src/plugins/ntr-system/ntr-system.test.ts`：协议 terms/覆盖、自愿性三态、知情聚合、BSS/违约/开放/安排/多第三方/试探、`ntr.toml` 加载校验。
- `src/plugins/ntr-system/ntr-system.integration.test.ts`：真实 boot 下的视角不泄露、objective、react 响应与自我认知保留、trait 驱动行动差异、BSS/情敌、许可/arranged/胁迫、多第三方/角色重叠、隐奸/半发现/确认、未知第三方、意图归因、bonded/third 角色行动门控、坦白闭环、`inspectBond` 历史、`h:start` 事件接入与 `ntr_flirt` 指令注册。
- 相关：`interaction-samples.test.ts` 的 NTR 默认包门控与加权；`intimacy-situation` 的 `intimacy.intent.*` 上下文。
