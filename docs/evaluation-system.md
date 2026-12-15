# 事件评价系统（evaluation-system v4）

> 最后核对：2026-12-16 · `src/plugins/evaluation-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `evaluation` 命名空间。
> 决策记录：[ADR-0039](adr/0039-evaluation-context-providers.md)、[ADR-0041](adr/0041-interaction-rule-model-v2-scoring-ir.md)、[ADR-0042](adr/0042-interaction-model-v3-situations-multi-target-outcome.md)。

## 是什么

`evaluation-system` 在查询时把「统一 SituationSnapshot + 角色语义特质 + 可选上下文」推导为每个 counterpart 一组 `0..100` 的评价维度（`EvaluationProfile`）。不存储、不写角色卡、不发事件；依赖 `event-fact-system`、`trait-system`，**不硬依赖关系/stake 或任何具体领域插件**。

## 数据怎么写

默认规则：`src/plugins/evaluation-system/data/default/evaluation.toml`；mod 覆盖 `definitions/evaluation.toml`（经 `createLoadMerged` 深合并）。`onLoad` 注册定义类型 `evaluation`（owner `evaluation-system`）。

```toml
[dimensions.threat_loss]
label = "威胁/损失"
base = 0
facets = { exposure = 10, infidelity = 25 }
traits = { shame = 0.3 }
context = { "stake.partner" = 0.2 }
agency = { coerced = -30 }
modifiers = [
  { when = "trait.shame >= 60", add = 10 },
  { when = "situation.facets.sexual == 1", mul = 0.5 },
]
```

- `[dimensions]` 必须非空；每个维度只允许 `label` / `base` / `facets` / `traits` / `context` / `agency` / `modifiers`。
- `facets` 对照快照 `facets` 中命中的键加分；`traits` 值为有限数字（× 原始语义角色值）；`context` 键须为 `<providerId>.<field>`；`agency` 键限于 7 个约束布尔键（读 `snapshot.constraints[characterId]`，true 时加分）；`modifiers` 为 `{ when?, add?, mul? }`（至少 add/mul 之一，`mul>=0`，when 为纯作用域条件）。
- 默认 8 维：`threat_loss / norm_conflict / arousal / social_face / curiosity_opportunity / attachment_love / agency / self_destruction`。
- 未加载时 `getEvaluationDefinitions()` 抛 `evaluation 定义尚未加载（缺少 evaluation.toml）`。

## 输入与输出

```typescript
interface EvaluationSubject {
  situation: SituationRef              // { type: 'event'|'claim'|'offer'|'threat'|'deception', eventId }
  characterId: string
  counterpartIds?: string[]            // 省略 = 由快照 actors 推导全部其他角色；[] = 仅主体
  contextValues?: Record<string, number> // 额外 provider 字段值（非内置路径；优先于 provider 解析）
}
interface EvaluationProfile {
  situationId: string
  situationType: SituationType
  characterId: string
  counterpartId: string | null
  dimensions: Record<string, number>
  missingTraits: string[]
  missingContexts: string[]
  evidence: string[]
}
interface EvaluationResult { situation: SituationRef; characterId: string; profiles: EvaluationProfile[] }
```

`ctx.api.call('evaluation', 'evaluate', subject)` → `EvaluationResult`：

- 校验 subject 对象、situation 类型/eventId、characterId 非空、事件存在；`counterpartIds` 若提供必须是字符串数组、去重、非空且不含 characterId 自身；`contextValues` 若提供必须是有限数字的 `<providerId>.<field>` 映射。
- 省略 `counterpartIds` 时取快照 actors 中除 characterId 外的全部去重角色（按 actor 顺序）；无其他角色时返回一份 `counterpartId: null` 画像；显式 `[]` 也返回唯一 null 画像；显式列表为每个 counterpart 返回独立画像。
- 每个 counterpart 使用独立的 `InputScope` / context provider request：`{ subjectId: characterId, otherId: counterpartId, situation: SituationSnapshot }`；provider 按字段惰性解析并在该画像内缓存；`contextValues` 在非内置路径上优先于 provider。
- 只读、无状态、不写事件/实体；每次返回新对象。

## 公式

每维：`score = base + Σ(facets[facet]) + Σ(traits[role] × 原始值) + Σ(context[key] × 值) + Σ(agency[key] when true)`。

- 条件修正 `modifiers`：`when` 用纯作用域条件（`compileScopedCondition`，只读 `situation.*` / `trait.*` / provider 键；缺字段 fail-closed，即使带 `!` 也不反转）；应用顺序：基础公式 → 累加通过条件的 `add` → 累乘 `mul`。缺失字段（含 provider 键）去重记入 `missingContexts`。
- 天赋修正 `evaluation.<dim>`：若 `apiSystem.has('talents','getModifiers')`，调用 `talents.getModifiers(charId, 'evaluation.' + dim, { facets: snapshot.facets })` 得 `{ plus?, multiply? }[]`；按 `(score + Σplus) × (1 + Σmultiply)` 应用（在维度 modifiers 之后、最终钳制之前）；evidence 追加 `<dim>:talent:plus=...:multiply=...`。未启用 ability-progression 时为空。
- 最终 `Math.round` 并 clamp `0..100`。
- `facets` 来自快照 facets；`traits` 缺失贡献 0 并去重收入 `missingTraits`；`context` 缺失贡献 0 并收入 `missingContexts`（modifier 条件缺失引用也收入）。
- `evidence` 顺序：`<dim>:facet:<facet>`、`<dim>:trait:<role>=<value>`、`<dim>:context:<key>=<value>`、`<dim>:agency:<key>`、`<dim>:modifier[i]:add=...:mul=...:applied=...`、`<dim>:talent:plus=...:multiply=...`；缺失项不写。
- provider 异常包装为 `evaluation: 上下文提供者 '<id>' 执行失败：...`；trait 非有限值抛 `evaluation: 语义角色 '<role>' 的读取值不是有限数字`；事件不存在抛 `evaluation.evaluate: 事件 '<id>' 不存在`。

## 上下文提供者（context providers）

- 注册表 `src/core/context-registry.ts`：`registerContextProvider(id, resolve, options?)`，`options` 支持 `fields`（静态/惰性元数据 label/description/min/max）、`validateField`、`describeField`、`resolveField`（按字段惰性解析，优先于整表 resolve）。
- 评价只为定义中实际引用到的字段解析 provider（`createInputScope` 统一内置字段与 `<providerId>.<field>`）；同一画像内按字段缓存；未注册/未产出字段贡献 0 并记入 `missingContexts`。
- `stake-system` 注册 `stake` 提供者；`trait-system` 注册 `trait.*`；`character-system` 注册 `experience.*`、`relationship-system` 注册 `relation.*`；`ability-progression` 注册 `skill.*/talent.*`；`status-system` 注册 `status.*`；`event-fact-system` 提供内置 `situation.*`（按快照 + subject/other 解析）；`evidence-system` 注册 `evidence.*/leverage.*`；`response-system` 注册 `response.*`；`intimacy-situation` 注册 `intimacy.*` 字段校验（角色相对关系/同意/约定/stake 由 `contextValues` 注入）。
- 提供者为查询时纯计算；不得写状态或发事件。

## 与谁交互

- 绑定 `event-fact.get` 与 `trait.get`；上下文经 core `context-registry` 解析（不硬绑定具体插件）。
- `interaction-system` 调用 `evaluation.evaluate` 获取主体基础画像与每目标画像；`response-system` 的 `deriveState(EvaluationSubject)` 复用评价结果推导响应状态。
- 规则包中 `dim.*` 条件/权重引用评价维度，但维度定义只归 evaluation-system。
