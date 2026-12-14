# NTR 关系系统（ntr-system 2.0）

> 最后核对：2026-12-15 · `src/plugins/ntr-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `ntr` 命名空间。

NTR 不是一个关系类型或角色卡字段，而是「某类 stake 被第三方卷入威胁/压倒」的只读视角。

## 边界

- 角色卡只写个体值、天赋、经验、一般关系；不写 NTR 线、stake、进度、知情、协议或角色位。
- stake 由 `stake-system` 从一般关系与好感/情欲自动推断（性取向经 trait 绑定缩放由数值推导的部分；显式关系类型下限不变）；不存储。
- NTR 视图由 `ntr-system` 查询时计算：读取 `stake.get` 与 `proposition.getKnower`。
- 没有 agreement 不判违约；BSS 是无共同约定的失落视角，不是背叛/绿帽。
- `ntr-system` 自身只提供只读视图；事件记录、观察/知情、评价与行动选项由 Phase 2B 通用插件提供（见下），仍不回流角色卡。

## API

```typescript
const view = await ctx.api.call('ntr', 'getView', stakeholderId, bondedId, otherId, propositionId?)
```

返回 `NtrView`：

- `ntrFamily`：stakeholder 对 bonded 有 stake，且 bonded 与 other 有卷入；
- `bss`：NTR 家族内、但没有被识别的一般关系类型（单向/未确认）；
- `breach`：双方为互相 partner 且排他，发生第三方卷入；
- `mutualPartner`：stakeholder 与 bonded 双方都达到 partner stake；
- `objective`：等同 `ntrFamily`（客观三角存在）；
- `subjective`：`ntrFamily && awareness !== 'unknown'`（stakeholder 已感知）；
- `awareness`：stakeholder 对给定命题的认知程度，缺省为 `unknown`；
- `stakeholderStake`：stakeholder→bonded 的 stake 画像；
- `involvement`：bonded→other 的 romantic/sexual/partner 分量；只看被卷入方对第三方的实际关系，不采信第三方对 bonded 的单向欲望。

## 数据来源

- `character.getRelations` — 一般关系与好感/情欲；
- `character.getSex` 与 `trait.get(charId, 'same_sex_orientation')` — stake 的性取向因子来源（`stake-system` 内部读取，不直接成为 NtrView 字段；见 `docs/trait-system.md`）；
- `stake.get` — 关系类型语义与画像（已含性取向缩放）；
- `proposition.getKnower` — 知情程度；
- 事件、评价与行动选项由 Phase 2B 通用事件链提供（见下），不回流成角色卡字段。

## Phase 2B 最小事件链

通用层把「发生了什么 → 谁知道 → 如何评价 → 可能怎么做」拆成四个不含 NTR 专属字段的通用插件：

```
event-fact-system → observation-system → evaluation-system → response-system
```

- `event-fact-system`：只追加事件事实与可见性（`private` / `witnessed` / `public` / `secret`），可由 `observation-system`、`evaluation-system` 读取；无角色卡写入。见 `docs/event-fact-system.md`。
- `observation-system`：目击/告知/察觉线索 → `proposition-system` 的 `event:<eventId>` 或自定义命题与 `KnowerState`；无自有状态。见 `docs/observation-system.md`。
- `evaluation-system`：事件 + `trait` 语义角色 + `stake` 画像 → 通用评价维度（`threat_loss` / `norm_conflict` / `arousal` / `social_face` / `curiosity_opportunity` / `attachment_love` / `agency` / `self_destruction`）；只派生，不存线/阶段/进度。见 `docs/evaluation-system.md`。
- `response-system`：评价 + 特质 → 少量通用行动家族选项（`hide_deny` / `observe_probe` / `tease` / `confront` / `arrange_encourage` / `leave`），`available = score >= threshold`；不存选择结果。见 `docs/response-system.md`。

`ntr-system` 不调用这四个插件，也不新增 NTR 专属枚举；它仍只读取 `stake.get` 与 `proposition.getKnower`（例如读取 `observation` 写入的 `event:<id>` 命题）。事件、评价与行动选项全部是运行时通用数据：不存 NTR 线、阶段、进度、知情或协议，不写角色实体字段。
