# 证据与把柄系统（evidence-system 1.0）

> 最后核对：2026-12-16 · `src/plugins/evidence-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `evidence` 命名空间。
> 决策记录：[ADR-0043](adr/0043-evidence-leverage-model.md)。

## 是什么

`evidence-system` 负责两件事：

1. **证据记录**：谁持有什么能证明什么的证据（`kind/summary/propositionId/eventId/holderIds/targetIds/strength/facets/payload/createdAt`）。
2. **leverage 查询时派生**：只由「持有证据 + 谁相信什么 + 能证明什么」计算把柄胁迫力，**不存储任何把柄/leverage 角色字段**。

同时注册 `evidence` / `leverage` 上下文提供者（ADR-0041 目录机制，带字段元数据与惰性解析），并提供 `evidence-system/data/default/interaction.toml` 默认威胁/把柄/欺骗规则包（`threat_* / leverage_* / deception_*`）。依赖 `proposition-system`；不写角色实体、不发事件总线事件。

## 数据模型

```typescript
interface EvidenceRecordInput {
  id?: string
  kind: string                 // 非空 trim
  summary: string              // 非空 trim
  propositionId?: string       // 能证明的命题
  eventId?: string             // 未给 propositionId 时关联 `event:<eventId>`
  holderIds: string[]          // 非空、去重
  targetIds?: string[]         // 默认 []：空 = 对任意目标适用
  strength?: number            // 0..100，默认 50
  facets?: string[]
  payload?: Record<string, unknown>
  createdAt?: number
}
interface EvidenceRecord extends Expected<EvidenceRecordInput> {
  id: string; targetIds: string[]; strength: number; facets: string[]
}
interface LeverageProfile {
  holderId: string; targetId: string
  total: number         // 0..100：最强单条证据贡献 = strength × 目标相信程度
  proof: number         // 0..100：适用证据最高证明力
  exposure: number      // 0..100：目标对被证明命题的最高相信程度
  evidenceCount: number
}
```

- 证据 id 缺省自动生成 `evidence:<n>`（扫描现有 id 最大序号 +1）；重复 id 抛 `evidence: 证据 '<id>' 已存在`。
- 校验：kind/summary 非空，holderIds 非空字符串数组去重，targetIds/facets 字符串数组去重，strength 0..100 有限数字，payload plain object，createdAt 有限数字；失败抛 `evidence: ...`。
- 所有读写返回深拷贝。

## leverage 派生公式

对 `holderId` 持有的每条适用证据（`holderIds` 含 holder 且 `targetIds` 为空或含 target）：

1. 关联命题 `propId = propositionId ?? (eventId ? 'event:' + eventId : null)`；
2. 目标相信程度 `factor = rank(target 对 propId 的 knower.level) / 3`（`unknown=0`、`suspect=1/3`、`believe=2/3`、`certain=1`；无命题或无 knower → 0）；
3. 贡献 `contribution = strength × factor`。

汇总：`total = round(max contribution)`（clamp 0..100）、`proof = round(max strength)`、`exposure = round(max factor × 100)`、`evidenceCount = 适用证据数`。证据记录本身没有 leverage 字段；目标不相信/不知情 → 无胁迫力。通过 `observation.learnEvent` 告知或 `observation.applyEvidence` 修正信念会自然改变 leverage。

## API

```typescript
ctx.api.call('evidence', 'record', input)                 // → EvidenceRecord
ctx.api.call('evidence', 'get', id)                       // → EvidenceRecord | null
ctx.api.call('evidence', 'list', filter?)                 // → EvidenceRecord[]
ctx.api.call('evidence', 'remove', id)                    // → boolean
ctx.api.call('evidence', 'nextId', prefix?)               // → string（默认 prefix 'evidence'）
ctx.api.call('evidence', 'getLeverage', holderId, targetId) // → LeverageProfile
ctx.api.call('evidence', 'hasLeverage', holderId, targetId, minTotal?) // → boolean（默认 minTotal=1）
```

- `list(filter?)` 支持 `{ holderId?, targetId?, propositionId?, eventId?, kind? }`；`targetId` 过滤包含 targetIds 为空（通用）或含该角色的证据。
- `getLeverage`/`hasLeverage` 校验 holderId/targetId 非空（前缀 `evidence.getLeverage:` / `evidence.hasLeverage:`）。`getLeverage(holder, target)` 为 holder→target 方向；反向可调用 `getLeverage(target, holder)`。
- 存档 provider `evidence-system`：`{ records: EvidenceRecord[] }`；restore 缺失/无 `records` 清空，非数组抛 `evidence: restore 数据必须是数组`，重复 id/非法条目原子失败保留旧状态；`onLoad` 注册 test 域 resettable `plugin:evidence-system`。

## 上下文提供者

- `evidence`（request `subjectId=holder, otherId=target, situation`）：
  - 静态字段 `count`（适用证据数）、`strength`（最强证明力）、`exposure`（目标最高相信程度×100），元数据 min 0 max 100；
  - 动态字段 `kind.<kind>`（对应种类适用证据数）、`proposition.<propositionId>`（关联该命题的最高证明力）；`validateField`/`describeField`（min 0 max 100）/`resolveField` 均提供；`otherId` 为空返回 null/未找到。
- `leverage`：
  - `total / proof / exposure / count` = subject→other（主体对对方的把柄）；
  - `incomingTotal / incomingProof / incomingExposure / incomingCount` = other→subject（对方对主体的把柄；被威胁目标评价后果时使用）；
  - 全部字段元数据 min 0 max 100，可用于 considerations 自动归一化（如 `leverage.incomingTotal`）。

## 与谁交互

- `proposition.getKnower` 读取目标信念；不修改命题/角色实体。
- `observation.applyEvidence` 可作为证据写入/修正信念的入口（由调用方或规则编排）；证据记录本身不强制自动写信念。
- `interaction` / `evaluation` 规则通过 `evidence.*` / `leverage.*` 上下文键引用，不直接依赖 evidence-system 代码（可选依赖；provider 未注册时字段缺失 fail-closed/贡献 0）。
- 默认域规则包 `evidence-system/data/default/interaction.toml`（schema v3）定义威胁/把柄/欺骗规则；mod 可在 `definitions/interaction.toml` 覆盖。

## 测试

`src/plugins/evidence-system/evidence-system.test.ts` 覆盖记录校验/自动 id/过滤/删除、leverage 双方向派生、provider 元数据与动态字段解析、存档/恢复，以及默认规则包在交互测试中的验证。
