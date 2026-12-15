# 事件事实系统（event-fact-system）

> 最后核对：2026-12-15 · `src/plugins/event-fact-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `event-fact` 命名空间。

## 是什么

`event-fact-system` 是通用事件事实记录器：只追加「发生了什么」的事实数据与可见性，不写入角色实体或关系，不存 NTR 线、阶段、进度或角色位。它无插件依赖，供 `observation-system`、`evaluation-system` 消费。

## 数据怎么写

运行时由 `event-fact.record(input)` 写入 `EventFactInput`（无 TOML 定义；类型见 `src/plugins/event-fact-system/types.ts`）：

| 字段 | 规则 |
|------|------|
| `id` / `kind` / `summary` | 去首尾空白后非空，均存 trim 值；重复 `id` 抛 `event-fact: 事件 '<id>' 已存在` |
| `participants` | 非空数组；每项 `{ characterId, role }` 均非空并存 trim 值 |
| `visibility` | 必填：`{ type: 'private' }` / `{ type: 'witnessed', witnessIds: string[] }` / `{ type: 'public' }` / `{ type: 'secret' }`；`witnessIds` 每项 trim 后去重保序 |
| `intent?` | `intentional` / `accidental` / `induced` / `coerced` / `unconscious` |
| `facets?` | 非空字符串数组，每项 trim 后去重保序；省略为 `[]` |
| `intensity?` / `taboo?` | `0..100` 有限数字；省略默认 `0` |
| `agency?` | 仅允许 `couldPrevent` / `couldLeave` / `attemptedPrevent` / `knewCouldPrevent` / `coerced` / `concealed` / `restricted`（布尔）与 `preventionCost`（`0..100` 有限数） |
| `results?` | plain object，记录时深拷贝 |

校验失败一律抛 `event-fact: ...` 错误（含未知 `agency` 字段）。`record` / `get` / `list` 返回深拷贝；`get` / `remove` 的 id 去空白，空 id 返回 `null` / `false`。

## 怎么用

API：`record` / `get` / `list` / `remove` / `canObserve` / `nextId`（签名见 `plugin-author-guide.md`）。`list(filter?)` 支持 `participantId` / `kind` / `facet` 组合过滤。`canObserve(id, charId)`：`private` = 参与者；`witnessed` = 参与者或 `witnessIds`；`public` = 任意非空字符 id；`secret` = 恒 `false`；事件不存在或任一 id 为空 → `false`。

`nextId(prefix)` 生成下一个事件 id：`prefix` 必须是非空字符串（去首尾空白后非空，否则抛 `event-fact: nextId 需要非空 prefix`）；对现有事件 id 做整串匹配 `^<转义后的 prefix>:(\d+)$`（前缀中的正则特殊字符已转义，仅 ASCII 数字，超出安全整数范围的序号忽略），取匹配到的最大整数 +1；无匹配返回 `<prefix>:1`。不修改 store、不预留 id（重复 id 仍由 `record` 拒绝）。

存档：provider id `event-fact-system`，payload `{ events: EventFact[] }`；restore 缺失/无 `events` → 清空，`events` 非数组抛 `event-fact: restore 数据必须是数组`，非法条目先完整校验后原子替换（失败保留原状态）。`onLoad` 注册 test 域 resettable `plugin:event-fact-system`。

## 与谁交互

- 无依赖；不调用其他插件 API、不发事件；不写角色实体/关系。
- `observation-system` 读取 `get` / `canObserve` 生成命题与知情；`evaluation-system` 读取 `get` 推导评价维度；`response-system` 经 `nextId` / `record` 写入行动事件。
- `interaction-system` 用 `nextId` / `record` 记录行动尝试与反应行动；其 `visibility.witnessIds` 当前作为潜在目击候选，实际知情由观察力/难度判定；目标架构的可见性/知情分离见 `docs/interaction-framework.md`。
- `h-exposure` / `h-hidden` 通过软依赖守卫（`apiSystem.has`）可选调用 `nextId` / `record` 记录暴露/发现事件，缺失时跳过、失败只上报 warning。
