# NTR 事件链 Phase 3 实施计划（行动执行 + 响应状态持久化 + 真实事件接入）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> 本轮规则：不创建 git commit；每个任务以测试与检查验收收尾。

**Goal:** 把 Phase 2B 的最小事件链从“只给选项”推进到最小可玩闭环：选择行动 → 记录行动事件 → 推导并持久化响应状态 → 新事件进入下一轮；同时把 h-exposure / h-hidden 的真实暴露与发现接入 `event-fact.record`。

**Architecture:** 扩展现有 `event-fact-system`（增加 `nextId`）与 `response-system`（响应状态模型、`[state]` 规则、gameState provider、`choose` 行动执行）；`h-exposure` / `h-hidden` 通过软依赖守卫调用 `event-fact` API 记录暴露/发现事件。仍然不存 NTR 线/阶段/角色卡字段，不硬编码中文属性名，规则放 `data/default/*.toml`。

**Tech Stack:** TypeScript、Vitest、@iarna/toml、现有 `apiSystem` / `definition-registry` / `registerGameStateProvider` / `registerResettable`。

## Global Constraints

- 三层单向依赖：core ← plugins ← mods；插件只能 import core 与 `plugin.toml` 声明过的插件；运行时跨插件通信走 `ctx.api.call/bindSync`（软依赖用 `apiSystem.has` 守卫，并对真实错误 `errorReporter.report`）。
- 角色卡不写 NTR 线、stake、进度、知情、协议或标签；响应状态/行动事件属于运行时通用数据。
- 插件代码禁止出现中文属性名字符串；个体值/特质只通过 `trait.get(charId, role)` 的语义角色读取。
- 错误必须明确抛错/返回明确失败结果；深拷贝隔离输入/返回；新全局状态 `registerResettable`（test 域）+ gameState provider 原子 restore。
- 不存 NTR 阶段/角色位；事件/行动家族/状态值用通用英文标识。
- Windows：写文件用 write/edit 工具；测试命令 `npx vitest run <files>`；全量检查 `npm test`、`npm run typecheck`、`npm run check:api`、`npm run check:boundaries`。
- 本轮不创建 git commit。

## File Structure

**修改**
- `src/plugins/event-fact-system/index.ts` + `store.ts` + `event-fact-system.test.ts` — `nextId(prefix)`。
- `src/plugins/response-system/{types.ts,load.ts,derive.ts,index.ts,plugin.toml,response-system.test.ts}`。
- `src/plugins/h-exposure/effects.ts`、`src/plugins/h-hidden/scene.ts`。

**新建**
- `src/plugins/response-system/state.ts`（状态 store/校验/序列化）
- `src/plugins/response-system/response-state.test.ts`
- `src/plugins/response-system/response-choose.test.ts`
- `src/plugins/h-exposure/event-facts.ts`、`src/plugins/h-exposure/h-exposure-event-fact.test.ts`
- `src/plugins/h-hidden/event-facts.ts`、`src/plugins/h-hidden/h-hidden-event-fact.test.ts`
- `src/plugins/ntr-system/ntr-event-chain-phase3.test.ts`（或扩展现有 `ntr-event-chain.test.ts`）

**文档**
- 修改：`docs/event-fact-system.md`、`docs/response-system.md`、`docs/plugin-author-guide.md`、`docs/h-exposure.md`、`docs/h-hidden.md`、`docs/ntr-system.md`、`docs/ownership.md`（如需要）。

---

### Task 1: `event-fact.nextId(prefix)`

**Files:** Modify `src/plugins/event-fact-system/{index.ts,store.ts,event-fact-system.test.ts}`

**Interfaces (Produces):** `ctx.api.call('event-fact', 'nextId', prefix) → string`；store 导出 `nextEventFactId(prefix: string): string`。
**Behavior:** 校验 prefix 字符串且 trim 后非空（否则抛 `event-fact: nextId 需要非空 prefix`）；扫描现有事件 id 中匹配 `^${escapeRegExp(prefix)}:(\d+)$` 的最大整数；无匹配返回 `${prefix}:1`，否则 `${prefix}:${max+1}`。不修改 store。非字符串/空/空白抛错。

- [ ] **Step 1:** 在 `event-fact-system.test.ts` 写失败测试：空/非字符串/空白前缀抛错；空 store 返回 `x:1`；已有 `x:1`/`x:3`/`y:9`/`x:abc` 后返回 `x:4`；不修改事件列表；API 接线能调用 `nextId`。
- [ ] **Step 2:** 跑 `npx vitest run src/plugins/event-fact-system/event-fact-system.test.ts` 确认 RED（`nextId` 未注册/未导出）。
- [ ] **Step 3:** 实现 `nextEventFactId` + API 注册；导出辅助函数；保持现有 API 方法不变。
- [ ] **Step 4:** 重跑测试 + `npm run check:api` 通过。

---

### Task 2: `response-system` 响应状态 + 推导 + 持久化

**Files:** Modify `response-system/{types.ts,load.ts,derive.ts,index.ts,response-system.test.ts}`；Create `response-system/state.ts`、`response-system/response-state.test.ts`。

**Interfaces (Produces):**
- `types.ts`：
  - `AcceptanceLevel = 'oppose' | 'endure' | 'accept' | 'encourage'`
  - `SelfAwarenessLevel = 'unknown' | 'recognized' | 'denied'`
  - `ExternalDisplay = 'unspoken' | 'hint' | 'deny' | 'state'`
  - `ResponseStateRules = { pain: Record<string, number>; comfort: Record<string, number>; arousal: Record<string, number>; acceptance: { encourage: number; accept: number; endure: number } }`
  - `ResponseStateValues = { pain: number; comfort: number; arousal: number; acceptance: AcceptanceLevel; selfAwareness: SelfAwarenessLevel; externalDisplay: ExternalDisplay }`
  - `ResponseState extends ResponseStateValues { characterId: string; targetId: string | null; sourceEventId: string | null }`
  - `ResponseStateInput extends ResponseStateValues { characterId: string; targetId?: string | null; sourceEventId?: string | null }`
  - `ResponseDefinitions` 增加 `state: ResponseStateRules`（`families` 保持不变）。
- `data/default/response.toml` 追加：
  ```toml
  [state]
  pain = { threat_loss = 0.4, norm_conflict = 0.4, social_face = 0.2 }
  comfort = { attachment_love = 0.5, agency = 0.3, curiosity_opportunity = 0.2 }
  arousal = { arousal = 1.0 }

  [state.acceptance]
  encourage = 50
  accept = 20
  endure = -10
  ```
- `load.ts`：校验 `[state]` 必填且为对象；只允许 `pain/comfort/arousal/acceptance`；`pain/comfort/arousal` 必须是对象且值为有限数字；`acceptance` 必须是对象且只允许 `encourage/accept/endure` 有限数字且 `encourage > accept > endure`；错误带 `response.toml: ` 前缀。返回 `{ families, state }`（现有测试相应更新）。
- `derive.ts` 新增 `deriveResponseStateValues(evaluation: EvaluationProfile, rules: ResponseStateRules, overrides?: Partial<ResponseStateValues>): ResponseStateValues`：
  - 对 `pain/comfort/arousal`：`clamp(round(Σ weight × evaluation.dimensions[dim]), 0, 100)`；规则引用的维度缺失或非有限数字抛 `response: 响应状态 '<name>' 引用的评价维度 '<dim>' 不存在/非法`；权重 0 跳过。
  - `acceptance`：`score = comfort - pain`；`>= encourage → encourage`，`>= accept → accept`，`>= endure → endure`，否则 `oppose`。
  - 默认 `selfAwareness = 'unknown'`、`externalDisplay = 'unspoken'`；`overrides` 仅允许 `ResponseStateValues` 的键（未知键抛错），合并后校验枚举/范围；非法抛明确错误。
- `state.ts`：
  - 纯校验/规范化 `normalizeResponseState(input)`：`characterId` trim 非空；`targetId` 缺省/null → null，字符串 trim 非空（空串抛错）；`sourceEventId` 同上；`pain/comfort/arousal` 有限 `0..100`；枚举值合法；错误带 `response: ` 前缀。
  - 状态键：`${characterId}\u0000${targetId ?? ''}`；store Map；导出 `setResponseState / getResponseState / listResponseStates / serializeResponseStates / restoreResponseStates / clearResponseStates`；所有返回深拷贝。
  - `restoreResponseStates(data: unknown)`：非数组抛 `response: restore 数据必须是数组`；逐条 normalize，重复键抛 `response: restore 数据包含重复状态 '<characterId>:<targetId>'`；先构建新 Map 再原子替换；失败保留旧状态。
- `index.ts`：
  - API 新增：`deriveState(characterId, eventId, counterpartId?) → ResponseState`（调用 evaluation.evaluate + deriveResponseStateValues；`targetId = profile.counterpartId`，`sourceEventId = profile.eventId`；不写 store；参数校验同 getOptions，错误前缀 `response.deriveState: ...`）。
  - `setState(input) → ResponseState`、`getState(characterId, targetId?) → ResponseState | null`、`listStates(characterId?) → ResponseState[]`（校验 characterId 非空；返回副本）。
  - `onLoad` 增加 `registerResettable({ id: 'plugin:response-system', scopes: ['test'], reset: clearResponseStates })`；`onEnable` 注册 gameState provider `response-system`：`serialize() → { states }`，restore 缺失/缺 `states` → 清空，否则 `restoreResponseStates`。
- 不写角色实体；不发事件；`getOptions` 行为与返回形状保持不变。

- [ ] **Step 1:** 写 `response-state.test.ts`（及更新 `response-system.test.ts` 定义加载断言）：默认 `[state]` 加载；`deriveResponseStateValues` 精确公式/四舍五入/clamp/边界阈值（score=50→encourage、20→accept、-10→endure、-11→oppose）/缺失维度抛错/零权重/override 校验；state 校验矩阵与 deep copy；`set/get/list` 按 `(characterId,targetId)` 分键与覆盖；serialize/restore 往返、缺 payload 清空、非数组/非法条目/重复键抛错且保留旧状态；provider/resettable/API 注册；`deriveState` API 返回 `sourceEventId=eventId` 且不写入 store。
- [ ] **Step 2:** 跑 `npx vitest run src/plugins/response-system/response-state.test.ts src/plugins/response-system/response-system.test.ts` 确认 RED。
- [ ] **Step 3:** 实现 `types.ts`、`response.toml`、`load.ts`、`derive.ts`、`state.ts`、`index.ts`。
- [ ] **Step 4:** 重跑测试 + `npm run check:api` 通过。

---

### Task 3: `response.choose` 行动执行

**Files:** Modify `response-system/{types.ts,index.ts,plugin.toml}`；Create `response-system/response-choose.test.ts`。

**Dependencies:** `plugin.toml` 增加 `{ plugin = "event-fact-system", version = "^1.0.0" }`。

**Interfaces (Produces):**
- `ChooseActionInput = { characterId: string; eventId: string; actionFamily: string; counterpartId?: string; resultEventId?: string; summary?: string; visibility?: EventVisibility; state?: Partial<ResponseStateValues> }`
- `ActionResult = { characterId: string; sourceEventId: string; actionFamily: string; counterpartId: string | null; actionEvent: EventFact; state: ResponseState }`
- API `response.choose(input: ChooseActionInput): ActionResult`

**Behavior:**
1. 校验 `characterId/eventId/actionFamily` 非空 trim；`counterpartId` 若提供非空且不与 `characterId` 相同；错误前缀 `response.choose: ...`。`input` 非对象/缺字段明确抛错。
2. 读取 response 定义（缺失先抛），调用 evaluation（经 `bindSync('event-fact')`、`bindSync('evaluation')`、`bindSync('trait')` 共用现有选项逻辑）得到 `ResponseOptions`。
3. 家族必须存在于 `definitions.families`（否则 `response.choose: 未定义行动家族 '<family>'`）且 `available === true`（否则 `response.choose: 行动 '<family>' 当前不可用（score <threshold>...）`）。
4. 用 `evaluation` profile + `definitions.state` + `input.state` 推导/校验 `ResponseStateValues`（复用 Task 2 校验；必须在记录事件前完成，非法覆盖不留下副作用）。
5. 结果事件 id：`input.resultEventId` 提供则 trim 非空使用；否则 `eventFact.nextId('action')`。
6. 调用 `eventFact.record({ id: resultEventId, kind: 'action', summary: input.summary?.trim() || 'action:' + actionFamily, participants: [{characterId, role:'actor'}, ...(counterpartId ? [{characterId: counterpartId, role:'target'}] : [])], visibility: input.visibility ?? { type:'private' }, intent: 'intentional', facets: ['action', actionFamily], agency: {} })`。summary 若提供为非字符串/空串明确抛错；其余由 event-fact 校验，失败不写状态。
7. 持久化状态：`setState({ characterId, targetId: options.counterpartId, sourceEventId: resultEventId, ...stateValues })`；返回 `{ characterId, sourceEventId: eventId, actionFamily, counterpartId: options.counterpartId, actionEvent, state }`（深拷贝）。
8. 不修改角色实体；不改 `getOptions/deriveState/getState/setState/listStates` 行为。

- [ ] **Step 1:** 写 `response-choose.test.ts` 失败测试：成功 choose（按真实/模拟 evaluation+trait+event-fact 接线）：事件 id 缺省用 `nextId('action')`、显式 `resultEventId/summary/visibility` 被采用、participants/facets/intent/kind 精确；状态推导+override（如 `selfAwareness:'recognized', externalDisplay:'hint'`）+ `sourceEventId=resultEventId` 写入并可由 `getState` 读取；未知家族/不可用行动/非法 state override/非法 visibility/重复显式 id 抛错且状态不被写入/事件不被部分创建；参数校验（空 id、counterpart 等于 self、非对象 input）；onEnable 绑定 event-fact/evaluation/trait 且 API 方法齐全。
- [ ] **Step 2:** 跑 `npx vitest run src/plugins/response-system/response-choose.test.ts` 确认 RED。
- [ ] **Step 3:** 实现 types/index/plugin.toml。
- [ ] **Step 4:** 重跑测试 + `npm run check:api` + `npm run check:boundaries` 通过。

---

### Task 4: h-exposure / h-hidden 接入 `event-fact`

**Files:** Create `h-exposure/event-facts.ts`、`h-exposure/h-exposure-event-fact.test.ts`、`h-hidden/event-facts.ts`、`h-hidden/h-hidden-event-fact.test.ts`；Modify `h-exposure/effects.ts`、`h-hidden/scene.ts`。

**Interfaces / Rules:**
- 两个插件**不新增硬依赖**：通过 `apiSystem.has('event-fact', 'record') && apiSystem.has('event-fact', 'nextId')` 软依赖守卫；缺失时静默跳过该可选集成（保留现有手动接线测试可运行）；存在但记录失败时 `errorReporter.report({ source: 'h-exposure'|'h-hidden', severity: 'warning', message: '记录事件事实失败：...' })`，不抛出破坏主流程。
- 事件 id 用 `apiSystem.callSync('event-fact', 'nextId', prefix)`；事件记录用 `callSync('event-fact', 'record', input)`。
- **h-exposure 暴露事件**（`exposure_set_level` 中 `level >= 1`）：`kind:'exposure'`，`facets:['exposure','sexual', ...(level>=3?['public_exposure']:[])]`，`intent:'intentional'`，`intensity=Math.min(100,level*20)`，`taboo=Math.min(100,level*15)`，`summary=\`${name ?? id} 进入露出模式 ${level}\``；参与者：subject（角色）、可选 partner（`h_state?.target_character_id ?? sp_flag?.target_character_id`，排除 self）、同地点其他角色为 witness（排除 self/partner）；可见性：`level >= 3 && witnessIds.length > 0 ? { type:'witnessed', witnessIds } : { type:'private' }`；id 前缀 `'exposure'`。
- **h-exposure 被发现事件**（`exposure_discovered` 效果）：`kind:'discovery'`，`facets:['exposure','sexual','discovered', ...(level>=3?['public_exposure']:[])]`，`intent:'accidental'`，`intensity:50`，`taboo:50`，`summary=\`${name ?? id} 的露出被发现\``；参与者/可见性规则同上（witnesses = 同地点除 self 外的其他角色，排除 partner 作为 witness 但保留为 participant partner；若有 witnesses → witnessed，否则 private）；id 前缀 `'discovery'`。
- **h-hidden 发现事件**（`settleDiscovered(charId)` 末尾）：`kind:'discovery'`，`facets:['discovered','sexual','hidden']`，`intent:'accidental'`，`intensity:50`，`taboo:50`，`summary=\`${name ?? id} 的隐奸被发现\``；参与者 subject + partner（`sp_flag.target_character_id` 若存在且非 self）+ 同地点其他角色中排除 self/partner 为 witness；可见性 witnesses 非空 → witnessed 否则 private；id 前缀 `'discovery'`。
- 参与者对象 `{ characterId, role }`；witnessIds 去重；不修改角色实体字段（只记录到 event-fact store）。
- 测试：用 `bootTestPlugins('test-mod')` 或等价真实接线，验证 exposure_set_level 记录 exposure 事件（mode 3 时 witnessed/witnessIds、facets 含 public_exposure、participants/partner/witness、精确数值字段）；exposure_discovered 记录 discovery；h-hidden `checkAndSettleDiscovery`（stub `Math.random` 使发现成立）记录 discovery 事件并包含 partner/witness；验证没有 event-fact 时（可单独手动接线/清除 API）不抛错；现有 `exposure-system.test.ts`、`hidden-sex-realtime.test.ts` 与相关指令测试保持通过。

- [ ] **Step 1:** 写两个事件集成测试（先 RED）。
- [ ] **Step 2:** 实现 `event-facts.ts` 并在 `effects.ts`/`scene.ts` 调用。
- [ ] **Step 3:** 跑新测试 + 现有 exposure/hidden/instruction 相关测试通过。

---

### Task 5: Phase 3 端到端链测试

**Files:** Create `src/plugins/ntr-system/ntr-event-chain-phase3.test.ts`（或扩展现有 `ntr-event-chain.test.ts`，复用其 setup 模式）。

**Flow:** 复用 Phase 2B 真实接线（角色 husband/wife/other + trait/stake/proposition/event-fact/observation/evaluation/response），走完 `ev_exposed → 知情 → 丈夫评价 → ev_discovery → 妻子察觉 → 妻子评价 → getOptions`，然后：
1. `response.choose({ characterId:'wife', eventId:'ev_discovery', actionFamily:'tease', counterpartId:'husband', state:{ selfAwareness:'recognized', externalDisplay:'hint' } })`（不传 `resultEventId`，验证 `nextId` 自动 id `action:1`）。
2. 断言 `actionEvent`：id `action:1`、kind `action`、summary `action:tease`、participants `[wife actor, husband target]`、visibility private、intent intentional、facets `['action','tease']`。
3. 断言 `state`：pain `24`、comfort `62`、arousal `58`、acceptance `accept`、`selfAwareness:'recognized'`、`externalDisplay:'hint'`、characterId `wife`、targetId `husband`、sourceEventId `action:1`。
4. `response.getState('wife','husband')` 等于返回 state；通过 `getGameStateProviders()` 找 `response-system` provider，serialize → 清空/restore → 断言状态往返恢复。
5. 新事件进入下一轮：`observation.observeEvent('action:1','husband')` 成功（husband 是 target 参与者，private 可见）→ 命题 `event:action:1` content `action:tease`、husband `{level:'certain',basis:'witness'}`；`evaluation.evaluate('action:1','husband','wife')` 可正常计算。
6. 仍断言角色实体未被写入 NTR/stake/progress/knowledge 字段（快照相等）。

- [ ] **Step 1:** 写测试，先确认 RED（`choose`/state API 缺失时失败）。
- [ ] **Step 2:** 调整接线（新 provider/API/stores 清理）后跑 `npx vitest run src/plugins/ntr-system/ntr-event-chain-phase3.test.ts` 通过；原 `ntr-event-chain.test.ts` 仍通过。

---

### Task 6: 文档与总验证

**Files:**
- Modify `docs/event-fact-system.md`（`nextId` API/行为）。
- Modify `docs/response-system.md`（响应状态模型/`[state]`/推导公式/API/持久化/`choose` 行动事件语义）。
- Modify `docs/plugin-author-guide.md`（event-fact 补 `nextId`；response 增补 `deriveState/choose/getState/setState/listStates` 与返回类型）。
- Modify `docs/h-exposure.md`、`docs/h-hidden.md`（真实事件接入段落：软依赖、事件 kind/facets/可见性、失败上报）。
- Modify `docs/ntr-system.md`（Phase 3 最小闭环：选择行动→行动事件→响应状态持久化→新事件；仍不存线/阶段/角色卡字段）。
- 视需要更新 `docs/ownership.md`（响应状态 owner）与 `docs/README.md` 描述。

- [ ] **Step 1:** 更新文档（保持每份手册简洁、含“最后核对”与与代码一致的 API/默认值/错误说明）。
- [ ] **Step 2:** 定向测试：新测试 + `event-fact-system`/`response-system`/`ntr-event-chain*` + `exposure-system.test.ts` + `hidden-sex-realtime.test.ts`。
- [ ] **Step 3:** 运行 `npm run check:api`、`npm run check:boundaries`、`npm run typecheck`、`npm test`；修复回归。
- [ ] **Step 4:** 自查无 NTR 线/阶段/角色卡写入残留；`rg -n "ntr_lines|victim_state|cuckold_dynamics" src/plugins/response-system src/plugins/event-fact-system src/plugins/h-exposure/event-facts.ts src/plugins/h-hidden/event-facts.ts` 无匹配。
