# NTR 关系系统（ntr-system 4.0）

> 最后核对：2026-12-16 · `src/plugins/ntr-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `ntr` 命名空间。

NTR 不是一个关系类型或角色卡字段，而是「某类 stake 被第三方卷入威胁/压倒」的只读视角。通用的时间驱动交互解析（事实/信念/评价/内部行动/后台模拟，覆盖暴露、欺骗、胁迫等）见 [interaction-framework.md](interaction-framework.md)；NTR 是它的消费方与域规则提供者之一。

## 与亲密情境层

[亲密情境层](intimacy-situation.md) 提供共享情境帧与焦点视角（`intimacy-situation` 1.0）；NTR 是其中一个只读视图消费方。`getView` 通过 `intimacy.compose` 构造 `stakeholder / bonded / other` 角色位与命题发生项，再从 `intimacy.getPerspective` 读取焦点角色的知情程度；stake 画像仍由 `stake-system` 直接提供。

- 完整 NTR 组合枚举不作为前置架构；共享契约后续按界面与内容需要派生只读查询目录与测试矩阵。
- NTR 标签不驱动行动规则；规则读取结构事实（角色位、知情、约定、卷入）与评价维度。

## 边界

- 角色卡只写个体值、天赋、经验与口上，初始关系在 `relationships/` 独立数据；**不写 NTR 线、stake、进度、知情、协议或角色位**。
- stake 由 `stake-system` 从关系系统的四轴与 active 显式角色自动推断（性取向经 `trait.get(charId, 'same_sex_orientation')` 读取，`null` 按中性 `100`）；不存储。
- NTR 视图由 `ntr-system` 查询时计算：读取 `stake.get` 与 `intimacy` 的焦点视角；`ntr-system` 自身不存任何运行时状态。
- 没有 agreement 不判违约；BSS 是无共同约定的失落视角，不是背叛/绿帽。

## API（只读视图）

```typescript
const view = await ctx.api.call('ntr', 'getView', stakeholderId, bondedId, otherId, propositionId?)
```

返回 `NtrView`：

- `ntrFamily`：stakeholder 对 bonded 有 stake，且 bonded 与 other 有卷入；
- `bss`：NTR 家族内但没有双方都持有的显式角色（单向/未确认）；
- `breach`：双方为互相 partner 且排他（当前来自显式角色语义），发生第三方卷入；完整违约判定后续消费 agreement 与事件；
- `mutualPartner`：stakeholder 与 bonded 双方都达到 partner stake；
- `objective`：等同 `ntrFamily`；
- `subjective`：`ntrFamily && awareness !== 'unknown'`；
- `awareness`：stakeholder 对给定命题的认知程度（经 `intimacy.getPerspective` 从命题信念读取），缺省 `unknown`；
- `stakeholderStake`：stakeholder→bonded 的 stake 画像；
- `involvement`：bonded→other 的 romantic/sexual/partner 分量（只认被卷入方对第三方的实际关系）。

## 数据来源

- `relationship.get`、`character.getSex`、`trait.get`（stake-system 内部）；`relationship` 由 relationship-system 拥有，角色实体上不再有 relations 字段。
- `stake.get`（显式角色语义与画像，含性取向缩放）。
- `intimacy.compose` / `intimacy.getPerspective`（共享情境帧与焦点视角；其内部读取 `proposition.getKnower`，例如 `observation` 写入的 `event:<id>` 命题、`interaction`/`evidence` 写入的 claim 命题）。

## 域默认交互规则包（`data/default/interaction.toml`）

`ntr-system` 作为域插件提供默认 schema v3 规则包（所有 mod 继承、mod 的 `definitions/interaction.toml` 可覆盖）：

- 规则包 `ntr`，`situations = ["event"]`，`match = { facets_any = ["infidelity", "betrayal", "partner_arousal", "violation"] }`。
- 行动（统一 `ntr_*` 前缀）：
  - 原 `response-system` 6 个行动家族迁入并重写：`ntr_hide_deny`、`ntr_observe_probe`、`ntr_tease`、`ntr_confront`、`ntr_arrange_encourage`、`ntr_leave`；
  - 另保留 NTR 倾诉 `ntr_confide`（`share_information`）。
- 规则通过 `dimensions`（评价维度）、`traits`（语义角色）、`context`（`stake.partner/romantic/investment`）评分；`ntr_confront` 用 `wait_for_target`，`ntr_confide` 用 `share_information`；`result_keys` 为 `ntr_*` 结果键，叙事事件 `interaction:reaction`（`data/default/narrative/blocks/ntr-reactions.toml` 提供口上）。
- 通过亲密情境层决策时，规则还可引用 `intimacy.relation.<from>.<to>.<axis>` / `intimacy.consent.*` / `intimacy.agreement.*` / `intimacy.stake.*`（如 `intimacy.stake.bonded.other.sexual`）；这些字段只在调用方经 `intimacy.evaluate/decide/execute` 注入 `contextValues` 时存在，直接调用 interaction 时贡献 0。
- 行动只记录事实/信念/待办/叙事，不直接写目标关系/服从；关系与 stake 仍由所属领域系统与执行器/效果决定。

## 与谁交互

- 读取 `stake.get`（依赖 stake-system）与 `intimacy.compose/getPerspective`（依赖 intimacy-situation；其内部读取 observation/proposition）。
- 作为数据层被 `interaction-system` 的规则加载器读取（`interaction-system` 默认层 → `ntr-system` 等域默认层 → mod 层）；`ntr-system` 代码不调用 `interaction` API，不产生行动或响应状态。
- 旧 `response.getOptions` / `response.choose` 与 NTR 事件链测试已移除；NTR 测试只覆盖只读视图与域规则包数据。
