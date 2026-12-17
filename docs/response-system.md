# 响应状态系统（response-system 2.0）

> 最后核对：2026-12-16 · `src/plugins/response-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `response` 命名空间。
> 决策记录：[ADR-0042](adr/0042-interaction-model-v3-situations-multi-target-outcome.md)。

## 是什么

`response-system` 已收敛为纯「响应状态」服务：

1. **状态存储**：按 `(characterId, targetId)` 保存响应状态（`pain/comfort/arousal` 0..100 与 `acceptance/selfAwareness/externalDisplay` 枚举），运行时持久化、不写角色卡。
2. **状态规则服务**：`deriveState(subject)` 从 `evaluation.evaluate(EvaluationSubject)` 的画像按 `[state]` 规则推导响应状态（不写 store）。
3. **`response` 上下文提供者**：带字段元数据/动态校验，按 `(subject, other)` 读取已存状态并编码为数值，供评价/交互规则使用。

**不再提供**：`getOptions` / `choose`、行动家族、行动事实写入。原 6 个行动家族已迁入 `ntr-system` 域默认规则包（`ntr_*`），行动选择/执行统一归 `interaction-system`。旧 `response.toml` 的 `families` 字段会报迁移错误。

依赖 `evaluation-system`（^4.0.0）仅此一项；不绑定 event-fact / trait。

## 数据模型

```typescript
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

状态按 `(characterId, targetId)` 分键（null 用空键）；同键覆盖；所有读写/返回深拷贝。

## 定义数据

默认规则：`src/plugins/response-system/data/default/response.toml`；mod 覆盖 `definitions/response.toml`（深合并 `[state]` 子表）。`onLoad` 注册定义类型 `response`（owner `response-system`）。

```toml
[state]
pain = { threat_loss = 0.4, norm_conflict = 0.4, social_face = 0.2 }
comfort = { attachment_love = 0.5, agency = 0.3, curiosity_opportunity = 0.2 }
arousal = { arousal = 1.0 }
[state.acceptance]
encourage = 50
accept = 20
endure = -10
```

- 顶层只允许 `state`（`families` 报 `含已移除字段 'families'`，其余未知字段报错）；`state` 必填为表，只允许 `pain / comfort / arousal / acceptance`；三者权重表为 `{ 评价维度名: 有限数字 }`；`acceptance` 必须为对象且 `encourage > accept > endure` 三个有限数字。错误前缀 `response.toml:`。

## 公式

`deriveResponseStateValues(evaluation, rules, overrides?)`：

- `pain/comfort/arousal`：`clamp(Math.round(Σ weight × evaluation.dimensions[dim]), 0, 100)`；规则引用的每个维度都必须存在且有限（含权重 0），否则抛 `response: 响应状态 '<name>' 引用的评价维度 '<dim>' 不存在/非法`。
- `acceptance`：`score = comfort - pain`（取覆盖后值），按阈值映射 `oppose/endure/accept/encourage`。
- 默认 `selfAwareness='unknown'`、`externalDisplay='unspoken'`；overrides 仅允许状态值键并逐项校验（错误 `response: 状态覆盖 ...`）。

## API

```typescript
ctx.api.call('response', 'deriveState', subject, overrides?)     // → ResponseState（不写 store）
ctx.api.call('response', 'setState', input)                     // → ResponseState
ctx.api.call('response', 'getState', characterId, targetId?)    // → ResponseState | null
ctx.api.call('response', 'listStates', characterId?)            // → ResponseState[]
```

- `deriveState(subject: EvaluationSubject, overrides?: Partial<ResponseStateValues>)`：`subject = { situation: { type, eventId }, characterId, counterpartIds?, contextValues? }`。校验 input 对象/characterId/situation 对象（前缀 `response.deriveState:`）；读取定义后调用 `evaluation.evaluate(subject)`，取首个 `counterpartId !== null` 的画像（否则第一个画像），按 `[state]` 推导；`overrides` 可覆盖任意状态值键（复用 `deriveResponseStateValues` 校验，非法值抛 `response: 状态覆盖 ...`；NTR 再反应时用它保留已有 `selfAwareness/externalDisplay`）；返回 `{ characterId, targetId: profile.counterpartId, sourceEventId: profile.situationId, ...values }`；不写 store。
- `setState(input: ResponseStateInput)`：归一化并覆盖同键（错误前缀 `response: ...`）：characterId trim 非空；targetId/sourceEventId 省略/null→null，否则 trim 非空；pain/comfort/arousal 0..100 有限数字；枚举合法；多余字段忽略。
- `getState(characterId, targetId?)`：characterId 非空（前缀 `response.getState:`）；targetId 省略/null 表示无目标；未找到返回 `null`。
- `listStates(characterId?)`：省略返回全部；按 characterId 精确过滤（前缀 `response.listStates:`）；按写入顺序返回深拷贝数组。

## response 上下文提供者

`onEnable` 注册 `response` provider：

- 字段元数据（`RESPONSE_CONTEXT_FIELDS`）：`pain/comfort/arousal` min 0 max 100；`acceptance` 0..3（`oppose=0,endure=1,accept=2,encourage=3`）；`selfAwareness` 0..2（`unknown=0,recognized=1,denied=2`）；`externalDisplay` 0..3（`unspoken=0,hint=1,deny=2,state=3`）。
- 按 `(request.subjectId, request.otherId)` 读取状态；无 `otherId` 或状态不存在返回 `null`（字段缺失，条件 fail-closed/考虑项贡献 0）；`resolveField` 按字段惰性返回编码数值；`validateField` 校验已知字段；`describeField` 返回元数据。
- 纯查询不写状态、不发事件。

## 持久化

- 状态存于模块级 `state.ts` Map；`onLoad` 注册 test 域 resettable `plugin:response-system`。
- `onEnable` 注册 gameState provider `response-system`：`serialize() → { states: ResponseState[] }`；restore 缺失/缺 `states` 清空，非数组抛 `response: restore 数据必须是数组`，逐条校验、重复 `(characterId,targetId)` 抛错，先建新 Map 后原子替换（失败保留旧状态）。

## 与谁交互

- `onEnable` 仅绑定 `evaluation`；`deriveState` 调用 `evaluation.evaluate`。
- 其他系统经 API 读写状态；评价/交互规则经 `response.*` 上下文键读取；不再写事件事实或调用 observation/proposition/ntr。
