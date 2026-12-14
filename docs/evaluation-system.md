# 事件评价系统（evaluation-system）

> 最后核对：2026-12-15 · `src/plugins/evaluation-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `evaluation` 命名空间。

## 是什么

`evaluation-system` 在查询时把「事件事实 + 角色语义特质 + 关系 stake」推导为一组 `0..100` 的通用评价维度（`EvaluationProfile`）。不存储、不写角色卡、不发事件；依赖 `event-fact-system`、`trait-system`、`stake-system`。

**不存什么**：不写事件/角色/关系，不存 NTR 线、阶段、进度或知情；结果由调用方使用。

## 数据怎么写

默认规则：`src/plugins/evaluation-system/data/default/evaluation.toml`；mod 覆盖路径：`mods/<模组>/definitions/evaluation.toml`（经 `createLoadMerged` 按维度与子表深合并，只写差分即可）。`onLoad` 注册定义类型 `evaluation`（owner `evaluation-system`）。

```toml
[dimensions.threat_loss]
label = "威胁/损失"
base = 0
facets = { exposure = 10, infidelity = 25 }
traits = { shame = 0.3 }
stake = { partner = 0.2 }
agency = { coerced = -30 }
```

- `[dimensions]` 必须非空；每个维度只允许 `label`（字符串）/ `base`（有限数字）/ `facets` / `traits` / `stake` / `agency`。
- `facets` / `traits` 的值为有限数字；`stake` 键限于 `romantic` / `sexual` / `partner` / `exclusiveExpectation` / `investment`；`agency` 键限于 `EventAgency` 的 7 个布尔字段。未知键/非法值抛错，前缀 `evaluation.toml:`。
- 默认 8 维：`threat_loss`、`norm_conflict`、`arousal`、`social_face`、`curiosity_opportunity`、`attachment_love`、`agency`、`self_destruction`。
- 未加载时 `getEvaluationDefinitions()` 抛 `evaluation 定义尚未加载（缺少 evaluation.toml）`。

## 怎么用

公式（每维）：`score = base + Σ(facets[facet]) + Σ(traits[role] × 原始值) + Σ(stake[key] × StakeProfile[key]) + Σ(agency[key] when true)`；最终 `Math.round` 并 clamp `0..100`。

- `facets` 只计事件 `facets` 中命中的键；`traits` 缺失时贡献 0 并去重收入 `missingTraits`：`trait.get` 对不存在的角色返回 `null`（计入缺失），对未知语义角色则直接抛错；`stake` 仅在 counterpart 与 profile 均存在时计入。
- `counterpartId` 缺省取事件参与者中第一个非 `characterId` 角色；无则 `null`（跳过 stake）。显式传入必须不同于 `characterId`。
- `evidence` 顺序：`<dim>:facet:<facet>`、`<dim>:trait:<role>=<value>`、`<dim>:stake:<key>=<value>`、`<dim>:agency:<key>`；缺失项不写。
- 错误：事件不存在抛 `evaluation.evaluate: 事件 '<id>' 不存在`；空/非字符串 id、self counterpart、非有限 trait/stake 值均抛错。
- 无状态：不注册 provider / resettable，不缓存。

## 与谁交互

- 读取 `event-fact.get`、`trait.get(charId, role)`、`stake.get(charId, counterpart)`（全部经 `ctx.api.bindSync`）。
- `response-system` 调用 `evaluation.evaluate` 生成行动家族选项。
