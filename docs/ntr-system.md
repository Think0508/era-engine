# NTR 关系系统（ntr-system 2.0）

> 最后核对：2026-12-15 · `src/plugins/ntr-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `ntr` 命名空间。

NTR 不是一个关系类型或角色卡字段，而是「某类 stake 被第三方卷入威胁/压倒」的只读视角。
通用的时间驱动交互解析（事实/信念/评价/内部行动/后台模拟，含非 NTR 的暴露、欺骗、胁迫等）见 [interaction-framework.md](interaction-framework.md)；NTR 是它的消费方之一。

## 边界

- 角色卡只写个体值、天赋、经验、一般关系；不写 NTR 线、stake、进度、知情、协议或角色位。
- stake 由 `stake-system` 从一般关系与好感/情欲自动推断（性取向经 `trait.get(charId, 'same_sex_orientation')` 读取，`null`（无 canonical 属性且未绑定）按中性 `100` 处理，用以缩放由数值推导的部分；显式关系类型下限不变）；不存储。
- NTR 视图由 `ntr-system` 查询时计算：读取 `stake.get` 与 `proposition.getKnower`。
- 没有 agreement 不判违约；BSS 是无共同约定的失落视角，不是背叛/绿帽。
- `ntr-system` 自身只提供只读视图；事件记录、观察/知情、评价、行动选项与响应状态由 Phase 2B/3 通用插件提供（见下），仍不回流角色卡。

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
- 事件、评价、行动选项与响应状态由 Phase 2B/3 通用事件链提供（见下），不回流成角色卡字段。

## Phase 2B 最小事件链

通用层把「发生了什么 → 谁知道 → 如何评价 → 可能怎么做」拆成四个不含 NTR 专属字段的通用插件：

```
event-fact-system → observation-system → evaluation-system → response-system
```

- `event-fact-system`：只追加事件事实与可见性（`private` / `witnessed` / `public` / `secret`），可由 `observation-system`、`evaluation-system` 读取；无角色卡写入。见 `docs/event-fact-system.md`。
- `observation-system`：目击/告知/察觉线索 → `proposition-system` 的 `event:<eventId>` 或自定义命题与 `KnowerState`；无自有状态。见 `docs/observation-system.md`。
- `evaluation-system`：事件 + `trait` 语义角色 + 可选上下文提供者（关系/NTR 场景由 `stake` 提供者提供 `stake.*`）→ 通用评价维度（`threat_loss` / `norm_conflict` / `arousal` / `social_face` / `curiosity_opportunity` / `attachment_love` / `agency` / `self_destruction`）；只派生，不存线/阶段/进度。见 `docs/evaluation-system.md`。
- `response-system`：评价 + 特质 → 少量通用行动家族选项（`hide_deny` / `observe_probe` / `tease` / `confront` / `arrange_encourage` / `leave`），`available = score >= threshold`；`choose` 记录 `action` 事件事实并持久化响应状态。见 `docs/response-system.md`。

`ntr-system` 不调用这四个插件，也不新增 NTR 专属枚举；它仍只读取 `stake.get` 与 `proposition.getKnower`（例如读取 `observation` 写入的 `event:<id>` 命题）。事件、评价、行动选项与响应状态全部是运行时通用数据：不存 NTR 线、阶段、进度、知情或协议，不写角色实体字段。

## Phase 3 最小闭环（行动执行 + 响应状态）

在 Phase 2B 选项之上增加最小可玩闭环：

```
choose 行动 → 记录 action 事件事实 → 推导并持久化响应状态 → 新事件进入下一轮观察/评价
```

- 行动执行：`response.choose({ characterId, eventId, actionFamily, counterpartId?, resultEventId?, summary?, visibility?, state? })` 校验家族可用性后，经 `event-fact` 记录 `kind: 'action'` 事件（默认 id 为 `action:<n>`，参与者 `actor` / `target`，默认 `visibility: private`、`intent: 'intentional'`、`facets: ['action', family]`）。
- 响应状态：按 `response.toml` 的 `[state]` 规则从评价维度推导 `pain / comfort / arousal / acceptance`（并支持 `state` 显式覆盖 `selfAwareness` / `externalDisplay` 等），按 `(characterId, targetId)` 以运行时状态持久化（存档 provider `response-system`，`{ states }`）；不写角色实体。
- 下一轮：新 `action:<n>` 事件可由 `observation` 观察/知情、由 `evaluation` 评价，再次进入 `response.getOptions` → `choose`。
- `h-exposure` / `h-hidden` 的真实暴露/发现事件经软依赖接入 `event-fact`（`exposure` / `discovery`），共同喂给该事件链。
- 边界不变：仍不存 NTR 线、阶段、角色位、进度、知情、协议或角色卡字段；响应状态与行动事件都是通用运行时数据。详见 `docs/response-system.md`、`docs/event-fact-system.md`。
