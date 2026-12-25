# ADR-0041：交互规则模型 v2——统一评分 IR、纯作用域条件与类型化输入目录

2026-12-16 决策。ADR-0040 的 v1 规则包只有「事件过滤 + 线性加权和」：无法按个体值/关系/状态/天赋门控规则，无法表达阈值/曲线/条件修正/负值反转，规则能读到的输入只有事件 facets、20 项个体值与 `stake.*`。本决策把表达层升级为 v2，保持事实/信念/评价/行动/视图分层、纯查询/显式写入与归属不变。

## 决策

1. **schema v2，不保留 v1 兼容层**：
   - `interaction.toml` 顶层 `schema_version = 2`；旧 `schema_version = 1` 明确报错并提示迁移（默认数据/样例/测试同步迁移）。
   - `[rule_packs.<id>]` 新增 `when? / enabled?`；行动新增 `when? / enabled? / considerations? / modifiers?`；保留 `dimensions? / traits? / context?` 作为线性简写（语义不变：原始值×权重）。
2. **统一评分 IR（`src/core/scoring.ts`）**：
   - 规格 `{ base, terms[], modifiers[] }`；term = `{ source, weight, range?, when? }`：有 `range` → `clamp01((v-from)/(to-from)) × weight`；无 `range` → 原始值×权重（供 `dimensions/traits/context` 等简写表编译）；`when` 不满足跳过；来源缺失贡献 0 并记 `missingSources`。
   - modifier = `{ when?, add?, mul? }`：满足 `when` 时累加 add、累乘 mul；`score = clamp(0..100, round((base + Σterms + Σadd) × Πmul))`。
   - term/modifier 的条件在加载期编译（`compileScopedCondition`，复用条件引擎 tokenizer/parser 与比较语义，AST 缓存）；查询热路径复用已编译对象。
   - 评价与交互共享同一套纯作用域条件编译与 term/modifier 语义（评价维度保留原 `facets/traits/context/agency` 基础公式以保持既有基线，追加条件修正与天赋修正；交互行动评分使用 `evaluateScoreSpec`）。
3. **纯作用域条件（`compileScopedCondition`）**：
   - 语法复用条件引擎（比较、`&&/||/!`、括号），但只通过显式 resolver 读取输入作用域，**不读 GameContext、不支持 `premise()/count()`/聚合路径/算术**。
   - 所有引用先解析；任一字段缺失 → 整体 `pass = false`（即使表达式含 `!` 也不得变 true），并返回缺失字段列表供 trace。
   - `match` = 事件情境过滤；`when` = 角色/情境资格门控（pack/action/term/modifier 均可写）；`threshold` = 效用门槛。三者语义分离。
4. **输入目录与 QueryScope（`src/core/context-registry.ts` + `src/core/query-scope.ts`）**：
   - `registerContextProvider(id, resolve, options?)` 新增字段元数据（`fields`/`describeField`）、动态字段校验（`validateField`）、按字段惰性解析（`resolveField`）；新增 `hasContextField` / `getContextFieldMeta` / `getContextProviderFields` / `createContextValueScope`（一次查询内缓存，只读）。
   - `createInputScope` 统一解析内置字段（`situation.*` / `dim.*` / `trait.*`）与 `<providerId>.<field>`；交互/评价共享。
   - 首批 provider（按归属注册）：trait-system `trait.<role>`；character-system `relation.<type>` / `experience.<id>`；ability-progression `skill.<abilityId>` / `talent.<talentId>`；status-system `status.<状态ID>`；stake-system `stake.*` 保持原样。`situation.*` 由 `event-fact-system/situation-fields.ts` 提供（kind/intent/intensity/taboo/facet.\*/agency.\*）。
   - consideration 无显式 `range` 时取字段元数据 min/max（built-in `dim.*` 0..100；`situation.facet.*`/`agency.*` 0..1）；无元数据且无 `range` → 明确报错。
5. **结果与 trace**：
   - `decide` 的 `options` 只含通过 `when`/`enabled` 的候选（`available = score >= threshold`）；被拒 pack/action 进结构化 `trace.rejectedPacks` / `trace.rejectedActions`（`disabled` / `guard` / `missing_input`，带表达式与缺失字段）。
   - `evaluate` 只做评价（`{ situation, characterId, counterpartId, profile, known, trace.situationSnapshot }`），不再返回 `matchedRulePacks`；规则匹配归 `decide`。
   - `decide/evaluate` 接受可选 `{ detail: 'summary' | 'full' }`（默认 full）；summary 不构造 evidence 字符串，后台批量决策用 summary。
6. **评价层扩展**：
   - `evaluation.toml` 维度新增可选 `modifiers`（同一作用域 `when` + add/mul 语义，先 add 后 mul）；条件可引用 `situation.*`/`trait.*`/provider 键。
   - 天赋公式点 `evaluation.<dim>`：ability-progression 新增 `talents` API（`has/getLevel/list/getModifiers`）；`getModifiers(charId, formula, { facets })` 返回匹配天赋的 `plus/multiply`（按等级缩放，支持 `when_facet`/`when_facets_any` 过滤；带 `when_tag/when_type/when_ability/condition` 的 modifier 不进入评价公式点）。evaluation 通过 `apiSystem.has('talents','getModifiers')` 可选调用，不硬依赖 ability-progression。
   - 天赋修正接在维度条件修正之后：`(score) × (1 + Σmultiply) + Σplus` 等价写法按 `(score + plusTotal) × (1 + multiplyTotal)` 应用后再四舍五入/钳制 0..100。
7. **边界与取舍**：
   - 交互层仍只持久化 pending；不存进度/阶段；不引入 JS 规则表达式、优先级/互斥组、GOAP/行为树；复杂逻辑继续走插件 provider/executor。
   - mod 覆盖沿用 deepMerge 语义：数组整体替换、`null` 删除字段；不可复用 `enabled = false` 禁用继承 pack/action。

## 被否方案

| 方案 | 否决理由 |
|------|----------|
| 只加更多线性权重/行动 | 表达不了条件切换、非线性和负值反转；权重全局耦合，难调难 trace |
| 在 TOML 内嵌 JS 条件/评分表达式 | 不可校验、不可静态分析、难 AI 辅助编写；违背规则数据化边界 |
| 用 GOAP/HTN/BT 替换评分层 | 本层是短时反应选择，utility+guard 已是合适复杂度；长线目标归 NPC AI |
| 让 evaluation 硬依赖 ability-progression | 可选插件应可缺席；用可选 API + 空结果保持解耦 |
| 给 context provider 增加一整套新注册表 | 复用既有 context-registry，只是补元数据/字段级解析/作用域缓存 |

## 后果

- `interaction-system` 升 3.0.0、`evaluation-system` 升 3.0.0；`response-system` / `interaction-system` 的 evaluation 依赖范围同步到 `^3.0.0`。
- 默认 `interaction.toml` 公式权重不变（简写表仍为原始值×权重），既有行为与后台/NTR 基线继续成立；`data/samples/shame.toml` 提供 v2 表达力样例。
- 新增测试：core 条件作用域/上下文目录/ScoreSpec、交互 v2 规则（门控/考虑项/修正/trace/detail）、评价修正与天赋公式点、各 provider、羞耻样例真实 boot 集成。
