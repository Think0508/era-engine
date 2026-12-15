# 观察与知情系统（observation-system）

> 最后核对：2026-12-15 · `src/plugins/observation-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `observation` 命名空间。

## 是什么

`observation-system` 把事件可见性、被告知与线索察觉转换为 `proposition-system` 的命题与 `KnowerState`：目击事件 → `event:<eventId>` 命题；察觉线索 → 自定义命题。本插件无自有状态、不发事件、无存档 provider / resettable；依赖 `event-fact-system`、`proposition-system`、`trait-system`。

## 数据格式

类型见 `src/plugins/observation-system/types.ts`（运行时输入，无 TOML 定义）：

- `ObserveEventResult = { observed, propositionId, knower: KnowerState | null }`
- `LearnEventInput = { eventId, knowerId, basis, level?, acknowledgment? }`
- `PerceiveCueInput = { observerId, subjectId, propositionId, content, difficulty, basis? }`
- `PerceiveCueResult = { perceived, level, propositionId, knower, observation: number | null }`

事件命题 id 约定为 `event:<eventId>`，内容 = 事件 `summary`；命题已存在时不覆盖已有内容与 `knowers`。`basis` 取 `witness` / `evidence` / `told` / `inference`。

## 怎么用

- `observeEvent(eventId, observerId)`：校验 id 非空与事件存在（不存在抛 `observation.observeEvent: 事件 '<id>' 不存在`）；`eventFact.canObserve` 为 false 返回 `{ observed:false, propositionId, knower:null }`（不建命题）；可见则确保命题存在并写入 `{ level:'certain', basis:'witness' }`。
- `learnEvent(input)`：校验 `eventId` / `knowerId` 非空、`basis` 非空且为合法枚举、`level` / `acknowledgment` 为合法枚举、事件存在；非法输入在任何命题创建前抛 `observation.learnEvent: ...`，不会留下 `event:<eventId>` 命题。`level` 缺省 `inference → suspect`，其余 `→ believe`；`acknowledgment` 可选保留。
- `perceiveCue(input)`：校验 id 非空（含 `subjectId`；`subjectId` 当前仅校验必填、不参与推导）、`content` 为字符串、`difficulty` 为 `0..100` 有限数字、`basis` 为合法枚举（缺省 `inference`，非法在任何下游读取或命题写入前抛 `observation.perceiveCue: basis '...' 非法`）。读取 `trait.get(observerId, 'observation')`：
  - 返回 `null` → 视为无观察特质：返回 `perceived:false`、`observation:null`，不建命题；
  - `margin = observation - difficulty`；`margin < 0` → `perceived:false`（不建/不改命题）；`0 <= margin < 20` → `suspect`；`margin >= 20` → `believe`。
  - 不降级：已有同级或更高 `level`（`unknown < suspect < believe < certain`）时不写入，返回实际存储的 `knower`（保留原 basis/acknowledgment）；升级时写入新 `{ level, basis }`（不保留旧 `acknowledgment`）。命题已存在时不覆盖内容与其他 `knowers`。
- `getEventKnowledge(eventId, charId)`：读取 `event:<eventId>` 的 knower 副本；无则 `null`。
- 写入命题/知情失败均明确抛错（不静默成功）；返回对象均为独立拷贝。

## 与谁交互

- 读取 `event-fact.get` / `canObserve`、`proposition.get` / `upsert` / `setKnower` / `getKnower`、`trait.get(observerId, 'observation')`。
- 事件链：`event-fact` → `observation` → `evaluation` → `response`；`ntr.getView` 仍可读取 `proposition.getKnower`。
- `interaction-system` 通过 `perceiveCue` 实际注意到者写信念、通过 `learnEvent` 传播告知；可见性/知情分离的目标设计见 `docs/interaction-framework.md`。
