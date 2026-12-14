# NTR 事件链 Phase 2B 实施计划（最小事件链）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> 本轮规则：不创建 git commit；每个任务以测试与检查验收收尾。

**Goal:** 在通用层搭出「事件事实 → 观察/知情 → 多维评价 → 少量行动家族」的最小链路，并用一条端到端测试串起：暴露/被占便宜 → 丈夫得知 → 丈夫评价 → 妻子察觉丈夫兴奋 → 妻子评价 → 试探/挑逗/安排选项。

**Architecture:** 新增 4 个通用插件：`event-fact-system`（只追加事件事实与可见性）、`evaluation-system`（从事件 + trait 语义角色 + stake 推导评价维度）、`observation-system`（事件可见性/告知/线索察觉 → 命题与知情）、`response-system`（从评价 + trait 推导行动家族选项）。现有 `proposition-system`/`trait-system`/`stake-system`/`ntr-system` 保持只读/派生语义；不存 NTR 线、不设阶段、不改角色卡字段。规则（评价维度与行动家族）放插件默认 `data/default/*.toml`，经 `definition-registry` 加载，mod 可覆盖。

**Tech Stack:** TypeScript、Vitest、@iarna/toml、现有 `apiSystem` / `bindingResolver` / `definition-registry` / `registerGameStateProvider` / `registerResettable`。

## Global Constraints

- 三层单向依赖：core ← plugins ← mods；插件只能 import core 与 `plugin.toml` 声明过的插件；运行时跨插件通信走 `ctx.api.call/bindSync`。
- 角色卡不写 NTR 线、stake、进度、知情、协议或标签；事件事实、命题、评价、行动选项全部是运行时通用数据，不回流角色实体。
- 插件代码禁止出现中文属性名字符串；个体值/特质只通过 `trait.get(charId, role)` 的语义角色读取，实际属性名由 mod `bindings.toml` 绑定。
- 不硬编码 NTR 专属枚举：事件 `kind`/`facets`、命题内容、行动家族 id 保持通用英文标识；不存 NTR line/阶段/角色位。
- 错误必须明确抛错或返回明确失败结果，禁止静默降级；Deep clone 隔离所有输入/返回对象。
- 新全局状态必须 `registerResettable`（test 域）；有存档数据必须注册 gameState provider 并支持 restore 往返。
- Windows：写文件一律用 write/edit 工具；测试命令用 `npx vitest run <file>`；全量检查 `npm run typecheck`、`npm test`、`npm run check:api`、`npm run check:boundaries`。
- 本轮不创建 git commit（沿用前两阶段会话规则）。

## File Structure

**新建插件（均在 `src/plugins/` 下）**

- `event-fact-system/`：`plugin.toml`、`types.ts`、`store.ts`、`index.ts`、`event-fact-system.test.ts`
- `evaluation-system/`：`plugin.toml`、`types.ts`、`load.ts`、`derive.ts`、`index.ts`、`data/default/evaluation.toml`、`evaluation-system.test.ts`
- `observation-system/`：`plugin.toml`、`types.ts`、`index.ts`、`observation-system.test.ts`
- `response-system/`：`plugin.toml`、`types.ts`、`load.ts`、`derive.ts`、`index.ts`、`data/default/response.toml`、`response-system.test.ts`
- 端到端：`src/plugins/ntr-system/ntr-event-chain.test.ts`

**文档**

- 新建：`docs/event-fact-system.md`、`docs/evaluation-system.md`、`docs/observation-system.md`、`docs/response-system.md`
- 修改：`docs/ntr-system.md`（Phase 2B 事件链组合与边界）、`docs/plugin-author-guide.md`（4 个新 namespace）、`docs/README.md`（索引）、`docs/ownership.md`（evaluation/response 定义 loader）

---

### Task 1: `event-fact-system` 通用事件事实

**Files:** Create `src/plugins/event-fact-system/{plugin.toml,types.ts,store.ts,index.ts,event-fact-system.test.ts}`

**Interfaces (Produces):**
- `types.ts`：
  - `EventVisibility = { type: 'private' } | { type: 'witnessed'; witnessIds: string[] } | { type: 'public' } | { type: 'secret' }`
  - `EventIntent = 'intentional' | 'accidental' | 'induced' | 'coerced' | 'unconscious'`
  - `EventParticipant = { characterId: string; role: string }`
  - `EventAgency = { couldPrevent?: boolean; couldLeave?: boolean; attemptedPrevent?: boolean; knewCouldPrevent?: boolean; coerced?: boolean; concealed?: boolean; restricted?: boolean; preventionCost?: number }`
  - `EventFactInput = { id; kind; summary; participants; visibility; intent?; facets?; intensity?; taboo?; agency?; results? }`
  - `EventFact = { id; kind; summary; participants; visibility; intent?; facets: string[]; intensity: number; taboo: number; agency: EventAgency; results?: Record<string, unknown> }`
  - `EventFactFilter = { participantId?: string; kind?: string; facet?: string }`
- API namespace `event-fact`：
  - `record(input: EventFactInput): EventFact`
  - `get(id: string): EventFact | null`
  - `list(filter?: EventFactFilter): EventFact[]`
  - `remove(id: string): boolean`
  - `canObserve(id: string, charId: string): boolean`
- 可见性规则：`private` = 仅参与者；`witnessed` = 参与者 + `witnessIds`；`public` = 任意非空角色 id；`secret` = 无人自动可见；事件不存在/空 id → `false`。
- 存档 provider `event-fact-system`：`serialize() → { events: EventFact[] }`；restore 缺失/缺 `events` → 清空；`events` 非数组抛 `event-fact: restore 数据必须是数组`；非法条目先完整校验再原子替换。
- `onLoad` 注册 resettable（`plugin:event-fact-system`，test 域清空 store）。

**Validation/存储：** id/kind/summary trim 后非空（id 存 trim 值）；participants 非空数组，每条 `characterId`/`role` 非空；visibility 必填并校验；intent 枚举校验；facets 字符串数组去重保序；intensity/taboo 省略默认 `0`，提供时须为 `0..100` 有限数；agency 仅允许上述字段并校验布尔/preventionCost 0..100；results 可选 plain object 深拷贝；重复 id 抛 `event-fact: 事件 '<id>' 已存在`。所有 get/list/record 返回深拷贝。

- [ ] **Step 1:** 先写 `event-fact-system.test.ts` 的失败测试：record/get 深拷贝、重复 id、校验矩阵（空 id/kind/summary、非法 visibility/意图/数值、未知 agency 键）、`list` 过滤（participant/kind/facet）、`canObserve` 四种可见性矩阵、`remove`、serialize/restore 往返与 restore 错误/原子性、API/provider/resettable 注册。
- [ ] **Step 2:** 运行 `npx vitest run src/plugins/event-fact-system/event-fact-system.test.ts`，确认因模块缺失失败。
- [ ] **Step 3:** 实现 `types.ts`、`store.ts`、`index.ts`、`plugin.toml`（id `event-fact-system`、version `1.0.0`、无依赖）。
- [ ] **Step 4:** 重跑测试 + `npm run check:api`，确认通过。

---

### Task 2: `evaluation-system` 最小评价维度

**Files:** Create `src/plugins/evaluation-system/{plugin.toml,types.ts,load.ts,derive.ts,index.ts,data/default/evaluation.toml,evaluation-system.test.ts}`

**Dependencies:** `event-fact-system ^1.0.0`、`trait-system ^1.0.0`、`stake-system ^1.0.0`。

**Interfaces (Produces):**
- `types.ts`：
  - `DimensionRule = { label?: string; base?: number; facets?: Record<string, number>; traits?: Record<string, number>; stake?: Record<string, number>; agency?: Record<string, number> }`
  - `EvaluationDefinitions = { dimensions: Record<string, DimensionRule> }`
  - `EvaluationProfile = { eventId: string; characterId: string; counterpartId: string | null; dimensions: Record<string, number>; missingTraits: string[]; evidence: string[] }`
- 定义 loader 类型 `evaluation`（owner `evaluation-system`），默认文件 `data/default/evaluation.toml`；`getEvaluationDefinitions()` 未加载抛 `evaluation 定义尚未加载（缺少 evaluation.toml）`。
- 纯函数 `deriveEvaluation(event, charId, counterpartId, definitions, readTrait, stakeProfile): EvaluationProfile`。
- API namespace `evaluation`：`evaluate(eventId: string, characterId: string, counterpartId?: string): EvaluationProfile`。
- 公式：每个维度 `score = base + Σ(facets[facet]) + Σ(traits[role] × 原始值) + Σ(stake[key] × StakeProfile[key]) + Σ(agency[key] when true)`；`traits`/`stake` 权重乘以原始值（trait 原始值签名含负；stake 0..100）；最终 clamp `0..100` 并 `Math.round`。缺失 trait（`trait.get` 返回 `null`）贡献 0 并收集到 `missingTraits`；未知 trait 角色由 `trait.get` 抛错。`counterpartId` 缺省取事件 participants 中第一个非 `characterId` 参与者；无则 `null`（跳过 stake）。缺事件抛 `evaluation.evaluate: 事件 '<id>' 不存在`。`evidence` 形如 `<dim>:facet:<facet>`、`<dim>:trait:<role>=<value>`、`<dim>:stake:<key>=<value>`、`<dim>:agency:<key>`。

**默认维度规则（`evaluation.toml`，可 mod 覆盖）：**

```toml
[dimensions.threat_loss]
label = "威胁/损失"
base = 0
facets = { exposure = 10, infidelity = 25, betrayal = 25, violation = 20, coercion = 20 }
stake = { partner = 0.2, exclusiveExpectation = 0.15, investment = 0.15 }

[dimensions.norm_conflict]
label = "规范冲突"
base = 0
facets = { sexual = 15, taboo = 20, infidelity = 20, exposure = 10, coercion = 15 }
traits = { chastity = 0.3, morality = 0.25, shame = 0.15 }

[dimensions.arousal]
label = "性唤起"
base = 0
facets = { sexual = 25, exposure = 10, taboo = 15, degradation = 15, humiliation = 10, partner_arousal = 15, opportunity = 5 }
traits = { perversion = 0.5, playfulness = 0.1 }

[dimensions.social_face]
label = "社交面子"
base = 0
facets = { public_exposure = 25, public = 15, humiliation = 20, exposure = 10 }
traits = { self_esteem = 0.3, shame = 0.2 }

[dimensions.curiosity_opportunity]
label = "好奇/机会"
base = 0
facets = { opportunity = 20, novelty = 15, partner_arousal = 15, exposure = 5, sexual = 5 }
traits = { playfulness = 0.35, observation = 0.15, perversion = 0.1 }

[dimensions.attachment_love]
label = "依恋/爱欲"
base = 0
facets = { infidelity = 15, partner_arousal = 15, intimacy = 15, exposure = 5 }
stake = { romantic = 0.2, sexual = 0.1, partner = 0.15, investment = 0.15 }

[dimensions.agency]
label = "能动性"
base = 50
facets = { coercion = -20, forced = -20 }
traits = { resolve = 0.1, self_control = 0.05 }
agency = { couldPrevent = 10, couldLeave = 10, attemptedPrevent = 5, knewCouldPrevent = 5, coerced = -30, concealed = -20, restricted = -25 }

[dimensions.self_destruction]
label = "自毁/贬低"
base = 0
facets = { humiliation = 15, degradation = 20, taboo = 10, exposure = 5 }
traits = { self_destruction = 0.5, perversion = 0.2 }
```

**加载校验（`load.ts`）：** `[dimensions]` 必须为非空表；每维只允许 `label/base/facets/traits/stake/agency`；`label` 字符串、`base` 有限数字、`facets`/`traits` 值为有限数字、`stake` 键限于 `romantic/sexual/partner/exclusiveExpectation/investment`、`agency` 键限于 `EventAgency` 的 7 个布尔字段；未知键/非法值抛错（带 `evaluation.toml: ...` 前缀）。

- [ ] **Step 1:** 写失败测试：默认 TOML 加载；维度公式与四舍五入/clamp；缺失 trait 进 `missingTraits` 且不贡献；stake 贡献使用 counterpart；counterpart 缺省推导；agency 维度；evidence 断言；非法定义（未知维度键/非法 stake 键/非法 agency 键/非数字）抛错；API 接线（缺失事件抛错、参数校验）。
- [ ] **Step 2:** 跑 `npx vitest run src/plugins/evaluation-system/evaluation-system.test.ts` 确认失败。
- [ ] **Step 3:** 实现 `types.ts`、`load.ts`、`derive.ts`、`index.ts`、`plugin.toml`、`evaluation.toml`。
- [ ] **Step 4:** 重跑测试通过。

---

### Task 3: `observation-system` 观察与知情

**Files:** Create `src/plugins/observation-system/{plugin.toml,types.ts,index.ts,observation-system.test.ts}`

**Dependencies:** `event-fact-system ^1.0.0`、`proposition-system ^1.0.0`、`trait-system ^1.0.0`。

**Interfaces (Produces):**
- `types.ts`：
  - `ObserveEventResult = { observed: boolean; propositionId: string; knower: KnowerState | null }`
  - `LearnEventInput = { eventId: string; knowerId: string; basis: KnowledgeBasis; level?: AwarenessLevel; acknowledgment?: Acknowledgment }`
  - `PerceiveCueInput = { observerId: string; subjectId: string; propositionId: string; content: string; difficulty: number; basis?: KnowledgeBasis }`
  - `PerceiveCueResult = { perceived: boolean; level: AwarenessLevel | null; propositionId: string; knower: KnowerState | null; observation: number | null }`
- API namespace `observation`：
  - `observeEvent(eventId, observerId): ObserveEventResult`
  - `learnEvent(input: LearnEventInput): { propositionId: string; knower: KnowerState }`
  - `perceiveCue(input: PerceiveCueInput): PerceiveCueResult`
  - `getEventKnowledge(eventId, charId): KnowerState | null`
- 事件命题 id 约定 `event:<eventId>`，内容 = `eventFact.summary`；已有命题不覆盖内容/knowers。
- `observeEvent`：事件不存在抛 `observation.observeEvent: 事件 '<id>' 不存在`；`eventFact.canObserve` 为 false 返回 `{ observed:false, propositionId, knower:null }`；可见则确保命题存在并 `setKnower(observer, { level:'certain', basis:'witness' })`。
- `learnEvent`：事件存在校验；`level` 缺省按 basis：`inference → suspect`，其余 → `believe`；保留可选 `acknowledgment`；校验/写入交给 proposition API。
- `perceiveCue`：校验 id/`propositionId` 非空、`content` 字符串、`difficulty` 为 `0..100` 有限数字、basis 合法（缺省 `inference`）；读 `trait.get(observerId, 'observation')`；`null` → 不创建命题、返回 `{ perceived:false, level:null, propositionId, knower:null, observation:null }`（不伪造）；`margin = observation - difficulty`；`margin < 0` → 未察觉（同上但 `observation` 为数值）；`margin >= 20 → believe`，`0 <= margin < 20 → suspect`；已有更高/同级 level 时不降级（rank: unknown<suspect<believe<certain），返回实际存储的 knower。
- 本插件不存状态、不发事件、无存档 provider。

- [ ] **Step 1:** 写失败测试（stub `event-fact`/`proposition`/`trait` 或真实 apiSystem mock）：可见性矩阵与 `observed:false`；命题创建与不覆盖已有 knowers；learnEvent 默认等级/自定义等级/acknowledgment；perceiveCue 边界（obs null、margin<0、suspect、believe、margin>=20）、不降级、非法输入抛错；`getEventKnowledge`。
- [ ] **Step 2:** 跑测试确认失败。
- [ ] **Step 3:** 实现 `types.ts`、`index.ts`、`plugin.toml`。
- [ ] **Step 4:** 重跑测试通过。

---

### Task 4: `response-system` 少量行动家族

**Files:** Create `src/plugins/response-system/{plugin.toml,types.ts,load.ts,derive.ts,index.ts,data/default/response.toml,response-system.test.ts}`

**Dependencies:** `evaluation-system ^1.0.0`、`trait-system ^1.0.0`。

**Interfaces (Produces):**
- `types.ts`：
  - `ActionFamilyRule = { label?: string; base?: number; threshold?: number; dimensions?: Record<string, number>; traits?: Record<string, number> }`
  - `ResponseDefinitions = { families: Record<string, ActionFamilyRule> }`
  - `ActionOption = { family: string; label: string; score: number; threshold: number; available: boolean; evidence: string[] }`
  - `ResponseOptions = { characterId: string; eventId: string; counterpartId: string | null; evaluation: EvaluationProfile; options: ActionOption[] }`
- 定义 loader 类型 `response`（owner `response-system`），默认 `data/default/response.toml`；未加载抛 `response 定义尚未加载（缺少 response.toml）`。
- API namespace `response`：`getOptions(characterId: string, eventId: string, counterpartId?: string): ResponseOptions`。
- 公式：`score = base + Σ(dimensions[dim] × evaluation.dimensions[dim]) + Σ(traits[role] × traitRawValue)`；clamp `0..100` 四舍五入；`available = score >= threshold`；缺失 trait 贡献 0；评价结果缺少规则引用的维度时显式抛错；返回全部家族按 score 降序（稳定排序），`evidence` 记录 `<family>:dimension:<dim>=<value>` / `<family>:trait:<role>=<value>`。

**默认家族（`response.toml`）：**

```toml
[families.hide_deny]
label = "隐藏、否认、装不知道"
base = 5
threshold = 30
dimensions = { norm_conflict = 0.4, social_face = 0.3, threat_loss = 0.2, arousal = -0.1 }
traits = { self_esteem = 0.15, shame = 0.1 }

[families.observe_probe]
label = "观察、试探、求证"
base = 10
threshold = 30
dimensions = { curiosity_opportunity = 0.5, threat_loss = 0.1 }
traits = { observation = 0.3, playfulness = 0.15 }

[families.tease]
label = "挑逗、试探性满足"
base = 5
threshold = 35
dimensions = { curiosity_opportunity = 0.3, arousal = 0.3, attachment_love = 0.1 }
traits = { playfulness = 0.25, perversion = 0.25 }

[families.confront]
label = "对质、摊牌"
base = 5
threshold = 35
dimensions = { norm_conflict = 0.3, threat_loss = 0.25, social_face = 0.15 }
traits = { resolve = 0.3, morality = 0.2 }

[families.arrange_encourage]
label = "安排、鼓励、参与"
base = 0
threshold = 40
dimensions = { curiosity_opportunity = 0.2, arousal = 0.25, attachment_love = 0.15, threat_loss = -0.1 }
traits = { perversion = 0.3, playfulness = 0.2, self_esteem = 0.05 }

[families.leave]
label = "回避、离开"
base = 5
threshold = 35
dimensions = { threat_loss = 0.3, norm_conflict = 0.2, attachment_love = -0.2 }
traits = { resolve = 0.1 }
```

**加载校验（`load.ts`）：** `[families]` 非空表；家族只允许 `label/base/threshold/dimensions/traits`；`label` 字符串、`base/threshold` 有限数字（threshold 0..100）、`dimensions/traits` 值为有限数字；未知键/非法值抛 `response.toml: ...`。

- [ ] **Step 1:** 写失败测试：默认 TOML 加载；公式/排序/available/evidence；缺失 trait 零贡献；评价缺维度时抛错；空行为/非法定义抛错；API 接线（调用 evaluation.get API、参数校验）。
- [ ] **Step 2:** 跑测试确认失败。
- [ ] **Step 3:** 实现 `types.ts`、`load.ts`、`derive.ts`、`index.ts`、`plugin.toml`、`response.toml`。
- [ ] **Step 4:** 重跑测试通过。

---

### Task 5: 最小事件链端到端测试

**Files:** Create `src/plugins/ntr-system/ntr-event-chain.test.ts`

**Setup:** 手工接线真实插件（`entitySystem` + `apiSystem` + `bindingResolver` + `putDefinition`），加载默认 trait/stake/evaluation/response 定义；角色 `husband` / `wife` / `other`，`character-system` 真实 onEnable 提供 `getRelations/getSex`，`stake-system`、`trait-system`、`proposition-system`、`event-fact-system`、`observation-system`、`evaluation-system`、`response-system` 真实 onEnable；trait 绑定用测试属性名（如 `observation: '观察力'`、`perversion: '倒错度'`、`playfulness: '玩乐心'` 等），角色 base 写入对应值；不写任何 NTR 字段。

**链断言：**
1. `event-fact.record` 记录「妻子暴露/被占便宜」事件（参与者 wife/other，private，facets 含 exposure/sexual/violation）。
2. `observation.observeEvent` 让 wife 目击；`observation.learnEvent` 让 husband 以 `told` 得知（proposition `event:<id>` knower 状态正确）。
3. `evaluation.evaluate('ev_exposed', 'husband', 'wife')`：husband（高贞操/道德/羞耻/倒错）`arousal` 高于阈值、`threat_loss`/`norm_conflict` 非零；evidence 含 facet/trait/stake。
4. 记录观察事件 `ev_discovery`（wife 观察 husband），`observation.perceiveCue`（wife observation 足够高，difficulty 适中）→ 创建命题 `cue:husband_aroused`，wife knower 为 `believe` + `basis:'inference'`。
5. `evaluation.evaluate('ev_discovery','wife','husband')`：wife `curiosity_opportunity` / `arousal` 高。
6. `response.getOptions('wife','ev_discovery','husband')`：`observe_probe`、`tease`、`arrange_encourage` 均可 `available: true`。
7. 断言角色实体未被写入 NTR/stake/progress/knowledge 字段（只保有测试设置的 base/relations）。

- [ ] **Step 1:** 写测试，先让断言在缺少插件 API 时失败。
- [ ] **Step 2:** 完成接线与必要调整后跑 `npx vitest run src/plugins/ntr-system/ntr-event-chain.test.ts` 通过。
- [ ] **Step 3:** 跑相关插件测试确认无回归。

---

### Task 6: 文档与总验证

**Files:**
- Create: `docs/event-fact-system.md`、`docs/evaluation-system.md`、`docs/observation-system.md`、`docs/response-system.md`（每份 ≤60 行，含“最后核对”行、是什么/数据格式/用法/与谁交互）。
- Modify: `docs/ntr-system.md`（补充 Phase 2B 最小事件链：通用事件事实 → 观察/知情 → 评价 → 行动家族；不存线/阶段/角色卡字段）。
- Modify: `docs/plugin-author-guide.md`（在 `ntr` 段前新增 `event-fact`、`observation`、`evaluation`、`response` 四节，列出全部方法与返回类型）。
- Modify: `docs/README.md`（角色/关系区或世界区增加 4 条索引）。
- Modify: `docs/ownership.md`（定义 loader 列表补 `evaluation`（owner evaluation-system）、`response`（owner response-system））。

- [ ] **Step 1:** 写/改文档。
- [ ] **Step 2:** 跑定向测试：4 个新插件测试 + `ntr-event-chain.test.ts` + 既有 `stake/trait/proposition/ntr` 测试。
- [ ] **Step 3:** 跑 `npm run check:api`、`npm run check:boundaries`、`npm run typecheck`、`npm test`。记录 typecheck 既有 `App.vue` 类问题与本次无关；其余必须通过。
- [ ] **Step 4:** 自查无旧 NTR 线/阶段/角色卡字段残留，`rg -n "ntr_lines|victim_state|cuckold_dynamics|progress" src/plugins/event-fact-system src/plugins/evaluation-system src/plugins/observation-system src/plugins/response-system` 无匹配。
