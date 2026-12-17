# 事件事实系统（event-fact-system v2）

> 最后核对：2026-12-16 · `src/plugins/event-fact-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `event-fact` 命名空间。
> 相关决策：[ADR-0038](adr/0038-time-driven-interaction-framework.md)、[ADR-0042](adr/0042-interaction-model-v3-situations-multi-target-outcome.md)。

## 是什么

`event-fact-system` 是通用事件事实记录器：只追加「发生了什么」的客观事实、结构化载荷与潜在可观察性；**不记录实际谁知道了**（知情在 `proposition-system` / `observation-system`），不写角色实体或关系，不存 NTR 线/阶段/进度。它同时拥有统一的 **SituationSnapshot**（五类情境只读视图）与 `situation.*` 输入目录解析，供 `observation` / `evaluation` / `interaction` 消费。

## EventFact v2 数据模型

类型见 `src/plugins/event-fact-system/types.ts`：

| 字段 | 规则 |
|------|------|
| `id` / `kind` / `summary` | 非空字符串，存 trim 值；重复 `id` 抛 `event-fact: 事件 '<id>' 已存在` |
| `actors` | 非空数组；每项 `{ characterId, role, intent? }`：`characterId`/`role` 非空 trim；`intent?` 为 `intentional / accidental / induced / coerced / unconscious`（trim 后校验） |
| `perception` | 必填 `{ visibility, difficulty? }`：`visibility` 为 `{ type:'private' }` / `{ type:'witnessed', witnessIds }`（去重保序）/ `{ type:'public' }` / `{ type:'secret' }`；`difficulty` 默认 `50`，须 `0..100` 有限数字；未知字段报错 |
| `constraints?` | 角色 id → `{ couldPrevent?, couldLeave?, attemptedPrevent?, knewCouldPrevent?, coerced?, concealed?, restricted? (boolean), preventionCost? (0..100) }`（原 EventAgency 按角色归属）；未知键/类型错误报错 |
| `facets?` | 非空字符串数组，trim 去重保序；默认 `[]` |
| `intensity?` / `taboo?` | `0..100` 有限数字；默认 `0` |
| `payload?` | plain object，记录时深拷贝；承载结构化段（`claim` / `offer` / `threat` / `deception`）与领域数据 |
| `results?` | plain object，深拷贝；行动结果等结果数据 |
| `relatedEventIds?` | 非空字符串数组，trim 去重保序；默认 `[]` |
| `causality?` | `{ rootEventId, parentEventId, depth, chain }`：`depth` 非负整数（根事件无 causality，直接派生 depth=1）；`chain` 非空字符串数组且末项必须等于 `parentEventId`（从根到父事件的 id 链） |
| `locationId?` | 非空字符串（trim）；事件发生地点，供同地点观察/活动查询（通用位置字段，不再只藏在 payload） |
| `occurredAt?` | 有限数字（游戏总分钟），用于冷却/追溯 |

校验失败一律抛 `event-fact: ...`。`record` / `get` / `list` 返回深拷贝；`get`/`remove` 的 id 去空白，空 id 返回 `null`/`false`。

## 怎么用

API：`record / get / list / remove / canObserve / nextId`。

- `list(filter?)` 支持 `{ actorId?, role?, kind?, facet?, relatedEventId?, locationId? }` 组合过滤（`actorId` 匹配 actors 中任一角色；`role` 匹配任一 actor 角色；`relatedEventId` 匹配 `relatedEventIds`；`locationId` 精确匹配事件 locationId）。
- `canObserve(id, charId)`：`private` = actors；`witnessed` = actors 或 `witnessIds`；`public` = 任意非空角色 id；`secret` = 恒 `false`；事件不存在或空 id → `false`。
- `nextId(prefix)`：prefix 去空白后须非空；匹配 `^<prefix>:(\d+)$` 最大序号 +1；不修改 store、不预留 id。
- 存档 provider `event-fact-system`：payload `{ events: EventFact[] }`；restore 缺失/无 `events` 清空，`events` 非数组抛 `event-fact: restore 数据必须是数组`，重复事件/非法条目先完整校验后原子替换；`onLoad` 注册 test 域 resettable `plugin:event-fact-system`。

## SituationSnapshot 与 situation.*

`src/plugins/event-fact-system/situation.ts` 定义统一只读视图：

- `SituationType = 'event' | 'claim' | 'offer' | 'threat' | 'deception'`；`SituationRef = { type, eventId }`。
- `createSituationSnapshot(event, type?)`：复制基础字段并提取 `payload.claim / payload.offer / payload.threat / payload.deception` 为顶层结构化段（字段按类型校验/保留有效字段）；`inferSituationType(event)` 从 payload 推断类型（`deception > threat > offer`；`payload.claim` 附着在事件上，不单独推断为 claim 情境，claim 情境由调用方显式声明）。
- `SituationSnapshot` 字段：`type/id/kind/summary/facets/intensity/taboo/actors/perception/constraints/payload/relatedEventIds/causality?/occurredAt?/claim?/offer?/threat?/deception?`；它是 `evaluation.evaluate` 与 context provider 的 `request.situation`。

`situation-fields.ts` 把快照暴露为只读字段（`resolveSituationField(snapshot, fieldPath, { subjectId?, otherId? })`）：

| 字段 | 值 | 归一化区间 |
|------|----|-----------|
| `type` / `kind` | 字符串 | — |
| `intensity` / `taboo` | 0..100 | 0..100 |
| `perception.difficulty` | 0..100 | 0..100 |
| `perception.visibility` | visibility.type 字符串 | — |
| `facets.<name>` | 0/1 | 0..1 |
| `self.intent` / `other.intent` | actor.intent 字符串（无 actor/无 intent → found=false） | — |
| `self.role` / `other.role` | actor.role 字符串 | — |
| `self.constraint.<key>` / `other.constraint.<key>` | 7 个布尔键 → 0/1；`preventionCost` 0..100（缺省 0） | 0..1 / 0..100 |
| `payload.<path>` / `claim.*` / `offer.*` / `threat.*` / `deception.*` | 动态标量遍历（number / boolean→0/1 / string） | 无固定元数据 |

`subjectId`/`otherId` 为空时 `self.*`/`other.*` 一律 `found=false`（缺字段 fail-closed）。旧 `situation.intent` / `situation.facet.*` / `situation.agency.*` 已移除。

## 与谁交互

- 无依赖；不调用其他插件 API、不发事件、不写角色实体/关系。
- `observation-system` 读取 `get`/`canObserve` 与 `perception.difficulty` 执行 `perceiveEvent`；`evaluation-system` 构造 `SituationSnapshot` 并读 `constraints` 计算 agency 维度；`interaction-system` 用 `nextId`/`record` 记录尝试/行动/结果事实并读取快照做情境匹配/条件/评分。
- `h-exposure` / `h-hidden` 通过软依赖守卫写入 `exposure`/`discovery` 事件（EventFact v2）并可经 `interaction.ingest` 入队。
- `evidence-system` 可用证据记录的 `eventId` 关联 `event:<id>` 命题（不直接调用 event-fact API）。
