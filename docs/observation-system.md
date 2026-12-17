# 观察与知情系统（observation-system v2）

> 最后核对：2026-12-16 · `src/plugins/observation-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `observation` 命名空间。

## 是什么

`observation-system` 把事件可观察性、事件 `perception` 与角色 `observation` 特质、被告知、证据与线索察觉转换为 `proposition-system` 的命题与 `KnowerState`（以及独立 acknowledgment）。本插件无自有状态、不发事件、无存档 provider / resettable；依赖 `event-fact-system`、`proposition-system`、`trait-system`。

## 数据格式

类型见 `src/plugins/observation-system/types.ts`：

- `ObserveEventResult = { observed, propositionId, knower: KnowerState | null }`
- `LearnEventInput = { eventId, knowerId, basis, level?, acknowledgment?, source?, evidenceRefs? }`
- `PerceiveCueInput = { observerId, subjectId, propositionId, content, difficulty, basis? }`
- `PerceiveCueResult = { perceived, level, propositionId, knower, observation: number | null }`
- `PerceiveEventOptions = { difficulty?, basis?, source?, evidenceRefs? }`
- `PerceiveEventResult = { perceived, level, propositionId, knower, observation, difficulty }`
- `ApplyEvidenceInput = { characterId, propositionId, content?, category?, truth?, source?, evidenceIds, direction?: 'support'|'refute', level? }`
- `ApplyEvidenceResult = { propositionId, knower, proposition }`

事件命题 id 约定为 `event:<eventId>`，内容 = 事件 `summary`，创建时写入 `category:'event'`、`truth:'true'`、`source:eventId`、`evidenceRefs:[eventId]`；命题已存在时不覆盖已有内容/真值/其他 knowers。

## 怎么用

- `perceiveEvent(eventId, observerId, options?)`：v2 主感知路径。
  - 校验 id 非空、事件存在、`options` 对象；`difficulty` 默认取 `event.perception.difficulty`（覆盖时须 0..100）；`basis` 默认 `witness`；可选 `source`/`evidenceRefs`（非空校验/去重）。
  - 先判 `eventFact.canObserve(eventId, observerId)`：不可观察返回 `{ perceived:false, level:null, knower:null, observation:null, difficulty }`。
  - 读取 `trait.get(observerId, 'observation')`：`null` → 未察觉（observation null）；非有限数字 → 明确抛错。
  - `margin = observation - difficulty`：`<0` 未察觉；`0<=margin<20` → `suspect`；`margin>=20` → `believe`。
  - 已有同级/更高级别不降级（返回现有 knower，保留 basis/source/evidenceRefs）；升级时写入 `{ level, basis, source: options.source ?? event.id, evidenceRefs: options.evidenceRefs ?? [event.id] }`。
- `observeEvent(eventId, observerId)`：可见性直通路径（不做特质判定）；`canObserve` false 返回 observed=false；可见则确保事件命题并写 `{ level:'certain', basis:'witness', source:event.id, evidenceRefs:[event.id] }`。
- `learnEvent(input)`：告知/证据/推理路径。校验 eventId/knowerId/basis/level/acknowledgment/source/evidenceRefs 与事件存在；**`basis === 'evidence'` 时必须提供非空 `evidenceRefs`**；`level` 缺省 `inference→suspect`，其余 `believe`；写入 knower（保留 source/evidenceRefs）；若提供 `acknowledgment` 经 `proposition.setAcknowledgment` 独立写入（`getKnower` 中不含该字段）。返回 `{ propositionId, knower }`。
- `applyEvidence(input)`：证据路径的信念写入/修正。
  - 校验 `characterId`/`propositionId` 非空、`evidenceIds` 非空字符串数组（去重）、`direction ∈ support|refute`（默认 support）、`truth` 枚举、可选 `category`/`source`/`level`。
  - 命题不存在时必须提供 `content`，创建命题（含可选 category/truth/source 与 evidenceRefs）；已存在则合并 `evidenceRefs` 并应用提供的 truth/category/source 修正。
  - 合并角色现有 evidenceRefs 与本次 evidenceIds；`support`：未指定 level 时至少 `believe`（若已有更高等级则保留，如 certain 不降级），basis `evidence`；`refute`：未指定 level 时降一级（`certain→believe→suspect→unknown`），basis `evidence`；`source` 沿用已有或首个 evidenceId。返回 `{ propositionId, knower, proposition }`。
- `perceiveCue(input)`：通用线索察觉路径（观察力与难度），创建 `truth:'unknown'` 命题 / 不降级写入；返回 `{ perceived, level, propositionId, knower, observation }`。
- `getEventKnowledge(eventId, charId)`：读取 `event:<eventId>` 的 knower 副本；id 校验非空。
- 所有写入失败均明确抛错（不静默成功）；返回对象均为独立拷贝。

## 与谁交互

- 绑定 `event-fact.get/canObserve`、`proposition.get/upsert/setKnower/getKnower/revise/setAcknowledgment/list`、`trait.get(observerId,'observation')`。
- 事件链：`event-fact` → `observation` → `evaluation` → `interaction`；`ntr-system` 的 `inspectSituation/inspectBond` 与 `ntr` provider 仍通过 `getEventKnowledge/proposition.getKnower` 读取知情程度。
- `interaction-system` 用 `perceiveEvent` 做行动尝试/outcome 感知，用 `learnEvent` 传播告知，用 `applyEvidence`（或由领域插件调用）做证据修正信念。
- `h-exposure`/`h-hidden` 经 `interaction.ingest` 间接进入感知链。
