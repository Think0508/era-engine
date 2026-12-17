# 命题与知情系统（proposition-system v2）

> 最后核对：2026-12-16 · `src/plugins/proposition-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `proposition` 命名空间。

## 是什么

`proposition-system` 是通用命题与逐角色信念记录器：命题是可引用的陈述（可真、可假或未验证），每个角色对某命题有一条纯认知 `KnowerState`。v2 增加真值/来源/证据引用/分类、信念修正、按角色反查，并把外显的 `acknowledgment` 从纯认知中拆出（独立存储）。

**不存什么**：不写角色实体、关系表或 `stake`，不存 NTR 线/进度/协议或标签；不校验角色 id 是否在实体池中。

## 数据模型

```typescript
type AwarenessLevel = 'unknown' | 'suspect' | 'believe' | 'certain'
type KnowledgeBasis = 'witness' | 'evidence' | 'told' | 'inference'
type Acknowledgment = 'accept' | 'deny' | 'unresolved'
type PropositionTruth = 'true' | 'false' | 'unknown'

interface KnowerState {
  level: AwarenessLevel
  basis?: KnowledgeBasis
  source?: string          // 信念来源引用（事件/证据/告知者）
  evidenceRefs?: string[]  // 支撑信念的证据引用（去重）
}
interface Proposition {
  id: string
  content: string
  category?: string
  truth: PropositionTruth      // 默认 'unknown'
  source?: string              // 世界真值来源引用
  evidenceRefs: string[]       // 命题级证据引用，默认 []
  knowers: Record<string, KnowerState>
  acknowledgments: Record<string, Acknowledgment>  // 与认知分离
}
```

- `knowers` 键为调用方给出的角色 ID（不校验存在性）；`level` 必填；其余无效字段丢弃；`evidenceRefs` 去重保序且不存空数组（`KnowerState` 无 evidenceRefs 时不写入该键）。
- `acknowledgments` 键角色 ID → `accept/deny/unresolved`。

## API 契约

```typescript
ctx.api.call('proposition', 'upsert', input)                  // → Proposition（深拷贝）
ctx.api.call('proposition', 'get', id)                        // → Proposition | null
ctx.api.call('proposition', 'setKnower', id, charId, state)   // → boolean
ctx.api.call('proposition', 'getKnower', id, charId)          // → KnowerState | null
ctx.api.call('proposition', 'reviseKnower', id, charId, rev)  // → KnowerState | null
ctx.api.call('proposition', 'revise', id, revision)           // → Proposition | null
ctx.api.call('proposition', 'setAcknowledgment', id, charId, ack) // → boolean
ctx.api.call('proposition', 'getAcknowledgment', id, charId)  // → Acknowledgment | null
ctx.api.call('proposition', 'remove', id)                     // → boolean
ctx.api.call('proposition', 'list', filter?)                  // → Proposition[]
ctx.api.call('proposition', 'listByCharacter', charId, opts?) // → CharacterBelief[]
```

- `upsert(input)`：校验并整体替换同 `id` 命题（旧 knowers/acknowledgments 不合并）；`id` trim 后非空；`content` 必须为字符串（允许空串）；`category`/`source` 提供时必须非空字符串；`truth` 枚举；`evidenceRefs` 字符串数组去重。返回深拷贝。所有按 `id` 的读取/修改 API 均对 id 做 trim。
- `setKnower` / `getKnower`：存在则替换/读取（`setKnower` 不校验角色存在性；命题不存在返回 `false`）。
- `reviseKnower(id, charId, revision)`：修改信念，支持**升级与降级**（如证据反驳）；`revision.level` 缺省时保留现有等级（角色尚无信念时必须提供 level，否则抛错）；`basis/source` 传 `null` 清除；`evidenceRefs` 传数组替换。命题不存在返回 `null`。
- `revise(id, { content?, category?, truth?, source?, evidenceRefs? })`：修正命题；`category/source` 传 `null` 清除；`truth` 枚举；`evidenceRefs` 替换；命题不存在返回 `null`。
- `setAcknowledgment` / `getAcknowledgment`：独立读写角色承认状态（不触碰 `KnowerState`）；命题不存在 `setAcknowledgment` 返回 `false`；非法枚举抛错。
- `list(filter?)`：支持 `{ category?, truth?, knowerId?, minLevel?, basis? }`（`minLevel`/`basis` 过滤至少有一条匹配信念的命题）。
- `listByCharacter(charId, { minLevel?, basis? }?)`：按角色反查 `CharacterBelief[] = { proposition, knower, acknowledgment? }`；默认包含所有存在该角色 knower 条目的命题（含 `unknown`），`minLevel` 过滤等级下限。
- `remove(id)` / `list()`：删除/深拷贝列出（Map 插入顺序）。
- 校验失败抛 `proposition: ...` 错误（如 `missing id` / `知情程度 '…' 非法` / `依据 '…' 非法` / `承认状态 '…' 非法` / `evidenceRefs` 非字符串数组等）。

## 存档（gameState provider）

- **provider id**：`proposition-system`；serialize `{ propositions: Proposition[] }`。
- restore：缺失 payload 或缺 `propositions` 清空；非数组抛 `proposition: restore 数据必须是数组`；逐条按 upsert 同规则校验并经 `normalizeInput` 规范化；同 id 后写覆盖；全部通过后原子替换（失败保留旧状态）。
- payload 无版本号/迁移步骤；与旧数据不兼容的 `acknowledgment` 字段会被规范化丢弃（不再作为认知状态）。

## 与谁交互

- 无插件依赖；不调用其他插件 API、不发事件总线事件、不写角色实体。
- `observation-system`：写入事件/线索/证据/告知带来的命题与 `KnowerState`，修正信念，写 `acknowledgment`。
- `evidence-system`：读取 `getKnower` 计算目标相信程度，派生 `leverage`。
- `interaction-system`：attempt/ingest/outcome 流程为 claim/deception 写命题真值/证据引用与 `told` 信念。
- `ntr-system`：`inspectSituation/inspectBond` 与 `ntr` provider 读取 `getKnower` 获取焦点角色知情程度（视角裁剪由 `intimacy.getPerspective` 完成）。
- 通用元知识：`proposition-system/meta.ts` 导出 `META_KNOWLEDGE_CATEGORY = 'meta.knowledge'`、`metaKnowledgePropositionId(knowerId, targetPropositionId)`（`knowledge:<A>:<prop>`，如 `knowledge:<A>:event:<E>`）、`ensureMetaKnowledge`、`setMetaKnowledge`；供 `situation-awareness`（神态泄漏）与 `interaction-system`（`outcome.reveals.source_event`）复用；只显式到二层，不做递归共同知识。

## 测试

`src/plugins/proposition-system/proposition-system.test.ts` 覆盖归一化、真值/来源/证据/分类、acknowledgment 分离、信念修正（升降级/清字段）、命题修正、按角色反查、过滤、存档往返与校验错误。
