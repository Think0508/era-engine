# ADR-0043：证据/把柄/leverage 模型——把柄只由「持有证据 + 谁相信什么 + 能证明什么」派生

2026-12-16 决策。交互模型 v3 需要支持威胁、胁迫、揭露与欺骗修正，但「把柄」不是角色卡字段，也不应固化成 NTR/胁迫专属状态。需要一种通用证据记录与查询时派生的 leverage 能力，让规则据此评估「目标是否会被证据胁迫」，同时保持角色实体只含一般关系/个体值/口上与经验等作者数据。

## 决策

1. **新增 `evidence-system` 插件（无把柄角色字段）**：
   - 证据记录 `EvidenceRecord = { id, kind, summary, propositionId?, eventId?, holderIds, targetIds, strength(0..100), facets, payload?, createdAt? }`；`holderIds` 谁持有、`targetIds` 对谁构成把柄（空 = 任意目标）、`propositionId` 或 `eventId`（按 `event:<id>` 关联命题）说明能证明什么、`strength` 证明力。
   - 状态归属 `evidence-system`：模块级 Map + gameState provider `evidence-system`（`{ records }`）+ test 域 resettable `plugin:evidence-system`；不写角色实体，不发事件总线事件。
   - API：`record / get / list(filter?) / remove / nextId(prefix?) / getLeverage(holderId, targetId) / hasLeverage(holderId, targetId, minTotal?)`。
2. **leverage 查询时派生（不存储）**：
   - 对每条 `holderIds` 含 holder、且 `targetIds` 为空或含 target 的证据：
     - 关联命题 = `propositionId ?? (eventId ? 'event:'+eventId : null)`；
     - 目标相信程度 `factor = rank(proposition.getKnower(prop, target).level)/3`（unknown 0 / suspect 1/3 / believe 2/3 / certain 1），无命题或无信念为 0；
     - 贡献 = `strength × factor`。
   - `LeverageProfile = { holderId, targetId, total(最强单条贡献,0..100), proof(最强 proof,0..100), exposure(最大信念程度×100), evidenceCount }`。证据记录上不存在 `leverage` 字段；角色实体上不存在把柄字段。
   - `proposition` 是唯一知识来源：目标不相信/不知情 → 证据无胁迫力；传播告知、证据修正（`observation.applyEvidence`）会自然改变 leverage。
3. **上下文提供者（ADR-0041 目录机制）**：
   - `evidence.*`：静态字段 `count/strength/exposure`（元数据 min 0 max 100），动态字段 `kind.<kind>`（对应种类持有数）、`proposition.<id>`（关联该命题的最高证明力）；`validateField/describeField/resolveField` 均提供，惰性按字段解析。
   - `leverage.*`：`total/proof/exposure/count` 表示 subject→other（主体持有的对对方把柄）；`incomingTotal/incomingProof/incomingExposure/incomingCount` 表示 other→subject（对方对主体的把柄，供被威胁方评价后果）。均带 min 0 max 100 元数据，可供 considerations 自动归一化。
4. **域规则联动**：`evidence-system/data/default/interaction.toml` 提供 `threat_*`、`leverage_*`、`deception_*` 规则包（schema v3）；威胁/把柄响应规则使用 `leverage.incomingTotal/incomingExposure`，欺骗规则用 `claim_truths = ["false"]` 匹配并可用 `evidence.*` 上下文。规则是域默认层数据，mod 可覆盖。
5. **与观察/命题协作**：`observation.applyEvidence`（证据路径）负责写命题真值/证据引用与修正角色信念（支持升级与反驳降级）；`evidence-system` 只保存证据记录并读取命题信念，不重复写角色卡。

## 被否方案

| 方案 | 否决理由 |
|------|----------|
| 在角色实体/存档存 `leverage` 或 `把柄` 字段 | 把柄是关系性派生量，会随知情/证据/真值变化；存储会与信念漂移并污染角色卡 |
| 在 evidence 记录上存「目标是否害怕」 | 谁相信什么属于 proposition/observation；证据只描述可证明什么与谁持有 |
| 把 leverage 计算写进 interaction/evaluation 核心 | 领域状态归 evidence-system；通过 context provider 与规则数据接入，public API 可查 |
| 只提供 subject→other 单向字段 | 被威胁目标评价「对方对我的把柄」需要反向；双方向字段避免规则作者自行反转 provider 语义 |
| 新增强制阈值自动判定服从 | 即时/长期接受仍由规则评分与执行器决定；证据只提供数值输入与 trace |

## 后果

- 新增插件 `evidence-system`（依赖 `proposition-system ^2.0.0`），`docs/evidence-system.md` 为权威手册；`evidence` / `leverage` provider 进入上下文目录文档。
- 威胁/把柄/欺骗规则成为 `evidence-system` 默认数据层；NTR/暴露/offer 规则分属各自插件/默认层。
- 目标可通过告知/证据修正改变信念，从而降低或提高 leverage；无需专门的把柄清理逻辑——删除证据记录或修正真值/信念即可。
- 存档需包含 `evidence-system` provider；旧存档缺失该段时清空证据（不影响其他系统）。
