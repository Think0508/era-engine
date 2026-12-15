# 事件评价系统（evaluation-system）

> 最后核对：2026-12-15 · `src/plugins/evaluation-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `evaluation` 命名空间。
> 决策记录：[ADR-0039](adr/0039-evaluation-context-providers.md)。

## 是什么

`evaluation-system` 在查询时把「事件事实 + 角色语义特质 + 可选上下文」推导为一组 `0..100` 的评价维度（`EvaluationProfile`）。不存储、不写角色卡、不发事件；依赖 `event-fact-system`、`trait-system`，**不硬依赖关系/stake 或任何具体领域插件**。

**不存什么**：不写事件/角色/关系，不存 NTR 线、阶段、进度或知情；结果由调用方使用。

## 数据怎么写

默认规则：`src/plugins/evaluation-system/data/default/evaluation.toml`；mod 覆盖路径：`mods/<模组>/definitions/evaluation.toml`（经 `createLoadMerged` 按维度与子表深合并，只写差分即可）。`onLoad` 注册定义类型 `evaluation`（owner `evaluation-system`）。

```toml
[dimensions.threat_loss]
label = "威胁/损失"
base = 0
facets = { exposure = 10, infidelity = 25 }
traits = { shame = 0.3 }
context = { "stake.partner" = 0.2 }
agency = { coerced = -30 }
```

- `[dimensions]` 必须非空；每个维度只允许 `label`（字符串）/ `base`（有限数字）/ `facets` / `traits` / `context` / `agency`。
- `facets` / `traits` 的值为有限数字；`context` 的键必须是 `<providerId>.<field>`（两段均非空），值为有限数字；`agency` 键限于 `EventAgency` 的 7 个布尔字段。未知键/非法值抛错，前缀 `evaluation.toml:`。
- 默认 8 维：`threat_loss`、`norm_conflict`、`arousal`、`social_face`、`curiosity_opportunity`、`attachment_love`、`agency`、`self_destruction`。
- 未加载时 `getEvaluationDefinitions()` 抛 `evaluation 定义尚未加载（缺少 evaluation.toml）`。

## 上下文提供者（context providers）

评价维度可以通过 `context` 引用**任意注册的数值上下文**，不把关系/stake 写死在评价系统里：

- 注册表：`src/core/context-registry.ts`（通用机制，core 提供；“上下文提供者 = 查询时产出 `Record<string, number>` 的插件实现”）。
- 提供者注册：
  ```ts
  import { registerContextProvider } from '../../core/context-registry'

  registerContextProvider('stake', request => ({ partner: 100, investment: 20 }))
  ```
  `request = { subjectId, otherId, situation }`；`otherId` 可能为 `null`（无 counterpart）；提供者返回 `null`/`undefined` 表示不适用。
- 评价只解析定义中实际引用到的提供者，并在一次 `evaluate` 内缓存同一提供者的结果；未注册/未产出的键贡献 0，并去重记入 `missingContexts`。
- 提供者返回非对象值或非有限数字 → 明确抛错（注册表校验；评价侧包装为 `evaluation: 上下文提供者 '<id>' 执行失败：...`）。
- 关系 stake 由 `stake-system` 在 `onEnable` 注册提供者 `stake`（返回 `romantic / sexual / partner / exclusiveExpectation / investment / confidence`）。**stake 只是 `stake.*` 这套规则数据的提供者，不是 evaluation 的依赖。** 其他上下文（当前状态、证据/把柄、关系/信任等）后续同样通过提供者接入。
- 提供者是查询时纯计算；不得在 `resolve` 中写状态或发事件（评价系统本身无状态）。

## 怎么用

公式（每维）：`score = base + Σ(facets[facet]) + Σ(traits[role] × 原始值) + Σ(context[key] × 值) + Σ(agency[key] when true)`；最终 `Math.round` 并 clamp `0..100`。

- `facets` 只计事件 `facets` 中命中的键；`traits` 缺失时贡献 0 并去重收入 `missingTraits`：`trait.get` 对不存在的角色返回 `null`（计入缺失），对未知语义角色则直接抛错；`context` 缺失时贡献 0 并去重收入 `missingContexts`。
- `counterpartId` 缺省取事件参与者中第一个非 `characterId` 角色；无则 `null`（传给提供者的 `otherId` 为 `null`）。显式传入必须不同于 `characterId`。
- `evidence` 顺序：`<dim>:facet:<facet>`、`<dim>:trait:<role>=<value>`、`<dim>:context:<key>=<value>`、`<dim>:agency:<key>`；缺失项不写。
- 错误：事件不存在抛 `evaluation.evaluate: 事件 '<id>' 不存在`；空/非字符串 id、self counterpart、非有限 trait/context 值均抛错。
- 无状态：不注册 provider / resettable，不缓存；每次调用返回独立对象。

## 与谁交互

- 读取 `event-fact.get`、`trait.get(charId, role)`（经 `ctx.api.bindSync`）；上下文通过 `src/core/context-registry.ts` 解析（不通过 API 硬绑定具体插件）。
- `stake-system` 注册 `stake` 上下文提供者（NTR/关系评价仍通过 `context = { "stake.partner" = ... }` 取得同等效果，NTR 只是消费方之一）。
- `response-system` / `interaction-system` 调用 `evaluation.evaluate` 获取评价画像；其他领域可继续注册上下文提供者扩展评价输入。
