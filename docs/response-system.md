# 行动家族选项与响应状态系统（response-system）

> 最后核对：2026-12-15 · `src/plugins/response-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `response` 命名空间。

## 是什么

`response-system` 有两部分能力：

1. **行动家族选项**：从 `EvaluationProfile` 与角色语义特质推导 `ActionOption[]`，供事件链上层筛选可用反应。
2. **响应状态（Phase 3）**：从评价结果按 `[state]` 规则推导 `ResponseStateValues`，并支持 `choose` 执行一次选择——通过 `event-fact` 记录 `action` 事件事实、持久化响应状态，使新事件可进入下一轮观察/评价。

默认含隐藏/试探/挑逗/对质/安排/离开 6 个通用行动家族。响应状态是运行时通用数据：不写角色卡、不存 NTR 线/阶段/进度/知情/协议或角色位、不发事件总线事件。依赖 `evaluation-system`、`event-fact-system`、`trait-system`。

## 数据模型

```ts
type AcceptanceLevel = 'oppose' | 'endure' | 'accept' | 'encourage'
type SelfAwarenessLevel = 'unknown' | 'recognized' | 'denied'
type ExternalDisplay = 'unspoken' | 'hint' | 'deny' | 'state'

interface ResponseStateValues {
  pain: number; comfort: number; arousal: number        // 0..100
  acceptance: AcceptanceLevel
  selfAwareness: SelfAwarenessLevel
  externalDisplay: ExternalDisplay
}
interface ResponseState extends ResponseStateValues {
  characterId: string
  targetId: string | null
  sourceEventId: string | null
}
interface ResponseStateInput extends ResponseStateValues {
  characterId: string
  targetId?: string | null
  sourceEventId?: string | null
}
```

状态按 `(characterId, targetId)` 分键（`targetId ?? ''`）；同一键再次写入即覆盖。所有读写/返回值均为深拷贝。

## 定义数据

默认规则：`src/plugins/response-system/data/default/response.toml`；mod 覆盖路径：`mods/<模组>/definitions/response.toml`（经 `createLoadMerged` 按家族与 `[state]` 子表深合并）。`onLoad` 注册定义类型 `response`（owner `response-system`）。

```toml
[families.observe_probe]
label = "观察、试探、求证"
base = 10
threshold = 30
dimensions = { curiosity_opportunity = 0.5, threat_loss = 0.1 }
traits = { observation = 0.3, playfulness = 0.15 }

[state]
pain = { threat_loss = 0.4, norm_conflict = 0.4, social_face = 0.2 }
comfort = { attachment_love = 0.5, agency = 0.3, curiosity_opportunity = 0.2 }
arousal = { arousal = 1.0 }

[state.acceptance]
encourage = 50
accept = 20
endure = -10
```

- `[families]` 必须非空；每个家族只允许 `label` / `base` / `threshold` / `dimensions` / `traits`。`label` 字符串；`base` 有限数字；`threshold` 为 `0..100` 有限数字；`dimensions` / `traits` 值为有限数字。缺省兜底：`label` = 家族 id、`base` = 0、`threshold` = 50。
- `[state]` **必填且必须为表**；只允许 `pain` / `comfort` / `arousal` / `acceptance`。`pain` / `comfort` / `arousal` 必填为对象（评价维度名 → 有限数字权重；维度名来自 `evaluation.toml`）。`acceptance` 必填为对象，只允许 `encourage` / `accept` / `endure` 三个有限数字且必须严格递减 `encourage > accept > endure`。
- 校验错误统一带 `response.toml: ` 前缀，例如 `state 必须是表（对象）`、`state 含未知字段 'foo'（仅支持 pain/comfort/arousal/acceptance）`、`state.pain."a" 必须是有限数字`、`state.acceptance 阈值必须满足 encourage > accept > endure`。
- 默认 6 家族：`hide_deny`、`observe_probe`、`tease`、`confront`、`arrange_encourage`、`leave`。
- 未加载时 `getResponseDefinitions()` 抛 `response 定义尚未加载（缺少 response.toml）`。

## 公式

**行动选项**（每家族）：`score = base + Σ(dimensions[dim] × evaluation.dimensions[dim]) + Σ(traits[role] × 原始值)`；`Math.round` 并 clamp `0..100`；`available = score >= threshold`。返回全部家族，按 `score` 降序稳定排序（同分保持定义顺序）；`evaluation` 字段为输入 profile 的深拷贝。`evidence` 记录 `<family>:dimension:<dim>=<value>` 与 `<family>:trait:<role>=<value>`：仅权重非 0 且值可用时写入；维度权重 0 跳过（但先校验维度存在且有限）；traits 权重 0 不读取、缺失 trait（`null`）贡献 0 不写 evidence、读出的 `0` 仍写 evidence；同一角色/语义角色只读一次。规则引用但 profile 缺少/非有限的维度显式抛错；非有限 trait 值抛错。

**响应状态**（`deriveResponseStateValues(evaluation, rules, overrides?)`）：

- `pain` / `comfort` / `arousal`：对各自权重表计算 `clamp(Math.round(Σ weight × evaluation.dimensions[dim]), 0, 100)`。规则引用的每个维度都必须存在且为有限数字（包括权重为 0 的维度），否则抛 `response: 响应状态 '<name>' 引用的评价维度 '<dim>' 不存在/非法`；权重 0 在维度校验通过后跳过。权重表缺失/非对象抛 `response: 响应状态规则 '<name>' 必须是对象`，非有限权重抛错。
- `acceptance`：`score = comfort - pain`（取覆盖后的数值），`>= encourage` → `encourage`，`>= accept` → `accept`，`>= endure` → `endure`，否则 `oppose`。默认阈值 `50 / 20 / -10`。
- 缺省：`selfAwareness = 'unknown'`，`externalDisplay = 'unspoken'`。
- `overrides`：仅允许 `ResponseStateValues` 的键。非对象 → `response: 状态覆盖必须是对象`；未知键 → `response: 状态覆盖含未知字段 '<key>'`；`pain/comfort/arousal` 必须是 `0..100` 有限数字；枚举值必须合法，否则抛 `response: 状态覆盖 <field> ...`。`pain/comfort/arousal` 覆盖会替代推导值并据此重新计算 `acceptance`；显式覆盖 `acceptance` / `selfAwareness` / `externalDisplay` 时以覆盖值为准。不修改输入，每次返回新对象（具体非法值错误示例：`response: 状态覆盖 pain 必须是 0..100 的有限数字`、`response: 状态覆盖 acceptance 'love' 非法`）。
- 示例（默认规则）：维度 `threat_loss=45, norm_conflict=5, social_face=21, attachment_love=58, agency=57, curiosity_opportunity=80, arousal=58` → `pain=24, comfort=62, arousal=58, acceptance='accept'`。

## API

```ts
ctx.api.call('response', 'getOptions', characterId, eventId, counterpartId?) // → ResponseOptions
ctx.api.call('response', 'deriveState', characterId, eventId, counterpartId?) // → ResponseState（不写 store）
ctx.api.call('response', 'choose', input)                                    // → ActionResult
ctx.api.call('response', 'setState', input)                                  // → ResponseState
ctx.api.call('response', 'getState', characterId, targetId?)                 // → ResponseState | null
ctx.api.call('response', 'listStates', characterId?)                         // → ResponseState[]
```

- `getOptions(characterId, eventId, counterpartId?)`：校验 id 非空且 counterpart ≠ character（`response.getOptions: ...`）；先读取定义（未加载立即抛，不调用评价），再调用 `evaluation.evaluate` 与 `trait.get`。事件不存在等评价错误原样传播。`getOptions` 不读写状态 store、不写事件。
- `deriveState(characterId, eventId, counterpartId?)`：参数校验同 `getOptions`（错误前缀 `response.deriveState: ...`）；读取定义后调用 `evaluation.evaluate`，用 `definitions.state` 推导（不支持 overrides），返回 `{ characterId, targetId: profile.counterpartId ?? null, sourceEventId: profile.eventId, ...values }`。不写 store、不调用 `response` 的 trait 绑定；每次返回新对象。
- `choose(input: ChooseActionInput)`：`ChooseActionInput = { characterId, eventId, actionFamily, counterpartId?, resultEventId?, summary?, visibility?, state? }`；返回 `ActionResult = { characterId, sourceEventId, actionFamily, counterpartId, actionEvent, state }`（`actionEvent` 由 `event-fact.record` 归一化后深拷贝；`state` 为持久化状态副本）。语义与校验顺序：
  1. 参数校验：`input` 非对象 → `response.choose: input 必须是对象`；`characterId` / `eventId` / `actionFamily` 必须是非空字符串（trim）；`counterpartId` 若提供必须是非空字符串且不能等于 `characterId`；`resultEventId` / `summary` 若提供必须去空白后非空。错误前缀 `response.choose:`。
  2. 读取定义（缺失先抛）并计算 `getOptions` 等价选项（`evaluation.evaluate` + `trait.get`）。
  3. 家族必须在 `definitions.families` 中，否则 `response.choose: 未定义行动家族 '<family>'`；选项必须存在且 `available === true`，否则 `response.choose: 行动 '<family>' 当前不可用（缺少选项）` 或 `response.choose: 行动 '<family>' 当前不可用（score <score> < threshold <threshold>）`（实际消息形如 `response.choose: 行动 'confront' 当前不可用（score 45 < threshold 100）`）。
  4. 用 `options.evaluation`、`definitions.state` 与 `input.state` 推导并校验状态（非法覆盖在记录事件前抛错，无副作用）。
  5. 结果事件 id：采用显式 `resultEventId`（trim），否则 `eventFact.nextId('action')`（即 `action:1`、`action:2`…）。随后归一化待持久化状态（`sourceEventId = resultEventId`，`targetId = options.counterpartId`）。
  6. 记录行动事件：`kind = 'action'`、`summary = input.summary?.trim() || 'action:' + actionFamily`、`participants = [{ characterId, role: 'actor' }, ...(counterpartId ? [{ characterId: counterpartId, role: 'target' }] : [])]`、`visibility = input.visibility ?? { type: 'private' }`、`intent = 'intentional'`、`facets = ['action', actionFamily]`、`agency = {}`（`intensity` / `taboo` 由 event-fact 默认 0）。`visibility` 与重复 id 等由 event-fact 校验/拒绝；失败不写状态、不留下事件。
  7. 记录成功后写入状态 store（覆盖同键）并返回结果。`ActionResult.sourceEventId` 是**被评价的原事件 id**；`state.sourceEventId` 与 `actionEvent.id` 是结果行动事件 id。
- `setState(input)`：归一化并写入 store，错误统一 `response: ...`（非 `response.setState:`）。`characterId` trim 非空；`targetId` / `sourceEventId` 省略或 `null` → `null`，否则 trim 非空字符串；`pain/comfort/arousal` 为 `0..100` 有限数字；枚举必须合法；未知额外字段被忽略。不校验角色存在、不发事件。
- `getState(characterId, targetId?)`：`characterId` 非空（错误前缀 `response.getState: ...`）；`targetId` 省略/`null` 表示无目标；未找到返回 `null`，否则返回深拷贝。
- `listStates(characterId?)`：省略返回全部状态；提供 `characterId` 时按精确 id 过滤（错误前缀 `response.listStates: ...`）；返回值数组按写入顺序，元素为深拷贝。

## 持久化与运行态

- 状态存于模块级 `state.ts` Map（不写角色实体），`onLoad` 注册 test 域 resettable `plugin:response-system`（清空全部状态）。
- `onEnable` 注册 gameState provider `response-system`：`serialize()` 返回 `{ states: ResponseState[] }`（深拷贝）；`restore(data)` 在缺失 payload 或缺 `states` 时清空，`states` 非数组抛 `response: restore 数据必须是数组`，逐条按 `normalizeResponseState` 校验（错误 `response: ...`），按 `(characterId, targetId)` 检测重复键并抛 `response: restore 数据包含重复状态 '<characterId>:<targetId ?? ''>'`；先构建新 Map 再原子替换，失败保留旧状态。

## 与谁交互

- `onEnable` 经 `ctx.api.bindSync` 绑定 `evaluation`（`evaluate`）、`event-fact`（`nextId` / `record`）、`trait`（`get`）；依赖见 `plugin.toml`。
- 读取 `evaluation.evaluate` 与 `trait.get(characterId, role)`；`choose` 调用 `event-fact.nextId` / `event-fact.record`。
- 位于事件链末端：`event-fact` → `observation` → `evaluation` → `response`（`choose` 产生的 `action` 事件可回到 `observation` / `evaluation` 进入下一轮）。不调用 `observation` / `proposition` / `ntr`，不改角色实体，不发事件总线事件。
