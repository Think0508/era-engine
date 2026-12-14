# 行动家族选项系统（response-system）

> 最后核对：2026-12-15 · `src/plugins/response-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `response` 命名空间。

## 是什么

`response-system` 在查询时从 `EvaluationProfile` 与角色语义特质推导「行动家族」选项（`ActionOption[]`），供事件链上层筛选可用反应；默认含隐藏/试探/挑逗/对质/安排/离开 6 个通用家族。不存储、不发事件、不写角色卡；依赖 `evaluation-system`、`trait-system`。

## 数据怎么写

默认规则：`src/plugins/response-system/data/default/response.toml`；mod 覆盖路径：`mods/<模组>/definitions/response.toml`（经 `createLoadMerged` 按家族与子表深合并）。`onLoad` 注册定义类型 `response`（owner `response-system`）。

```toml
[families.observe_probe]
label = "观察、试探、求证"
base = 10
threshold = 30
dimensions = { curiosity_opportunity = 0.5, threat_loss = 0.1 }
traits = { observation = 0.3, playfulness = 0.15 }
```

- `[families]` 必须非空；每个家族只允许 `label` / `base` / `threshold` / `dimensions` / `traits`。
- `label` 字符串；`base` 有限数字；`threshold` 为 `0..100` 有限数字；`dimensions` / `traits` 值为有限数字。未知键/非法值抛错，前缀 `response.toml:`。
- 缺省兜底：`label` 缺省 = 家族 id；`base` 缺省 = 0；`threshold` 缺省 = 50（规则定义省略这些字段时）。
- 默认 6 家族：`hide_deny`、`observe_probe`、`tease`、`confront`、`arrange_encourage`、`leave`。
- 未加载时 `getResponseDefinitions()` 抛 `response 定义尚未加载（缺少 response.toml）`。

## 怎么用

公式（每家族）：`score = base + Σ(dimensions[dim] × evaluation.dimensions[dim]) + Σ(traits[role] × 原始值)`；`Math.round` 并 clamp `0..100`；`available = score >= threshold`。

- 返回全部家族，按 `score` 降序稳定排序（同分保持定义顺序）；`evaluation` 字段为输入 profile 的深拷贝。
- `evidence` 记录 `<family>:dimension:<dim>=<value>` 与 `<family>:trait:<role>=<value>`：仅权重非 0 且值可用时写入；维度权重 0 跳过；traits 权重 0 不读取、缺失 trait（`null`）贡献 0 不写 evidence、读出的 `0` 仍写 evidence；同一角色/语义角色只读一次。
- 规则引用但 profile 缺少的评价维度 → 显式抛错；非有限维度/trait 值抛错。
- `getOptions(characterId, eventId, counterpartId?)` 校验 id 非空且 counterpart ≠ character；先读取 `getResponseDefinitions()`（未加载立即抛 `response 定义尚未加载（缺少 response.toml）`，不调用评价），再调用 `evaluation.evaluate(eventId, characterId, counterpartId)` 与 `trait.get`。事件不存在等评价错误原样传播。
- 无状态：不注册 provider / resettable，不缓存（仅单次调用内的 trait 缓存）。

## 与谁交互

- 读取 `evaluation.evaluate` 与 `trait.get(characterId, role)`（经 `ctx.api.bindSync`）。
- 位于事件链末端：`event-fact` → `observation` → `evaluation` → `response`。
