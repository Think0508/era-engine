# 关系系统（relationship-system v1）

> 实现：`src/plugins/relationship-system/` · 决策：[ADR-0044](adr/0044-relationship-model.md) · 作者写法见 [relationship-authoring.md](relationship-authoring.md)
> API 速查见 [plugin-author-guide.md](plugin-author-guide.md) 的 `relationship` 命名空间。

## 是什么

关系系统保存角色之间**中长期的源数据**，只回答「A 如何看待/承诺 B」和「A 与 B 之间发生过哪些对称统计」。它不负责行为推导，也不保存任何自动派生的标签或状态。

```
一个关系视图 =
  stance(A→B)   A 的私人立场：四轴数值 + 显式角色 + 明示持续合意
  stance(B→A)   B 的私人立场（可不对称）
  pair(A,B)     无序共享的成对事实指标
  agreement(s)  各方共同约定
  外部事实       血缘/势力/婚姻登记等由各自系统拥有，不存入本系统
  命题/事件      谁知道了什么、发生过什么，归 proposition / event-fact 系统
```

**不属于关系系统的内容**：单恋/互有好感/好友/仇人/情敌/前任等自动标签、NTR 状态与视图、stake、知情/公开度、表白/拒绝等历史标志、`flags`、槽位/互斥组。需要时由查询方从「数值 + 显式角色 + 约定 + 事件」派生。

## 三类记录

### 1. stance（有向，A→B）

读取 `relationship.get(A, B)` 返回：

```ts
{
  actorId, targetId,
  values: Record<string, number>,       // 已按定义补齐默认值
  roles: RoleGrant[],                   // 仅 active 角色
  consents: ConsentRecord[],            // 仅当前明示合意
}
```

#### 关系轴 values

默认四轴定义在 `data/default/relationship.toml`，可被 mod 覆盖显示名，可新增轴（核心四轴必须保留且类型不可改）：

| 轴 ID | 显示名 | 类型 | 范围 | 语义 |
|-------|--------|------|------|------|
| `affection` | 好感 | gauge | 0-100 | 喜欢/亲近/欣赏；与情欲独立 |
| `desire` | 情欲 | gauge | 0-100 | 性吸引/性兴趣；与好感独立 |
| `grudge` | 仇怨 | gauge | 0-100 | 反感/怨恨/敌意；与好感并存 |
| `favor` | 恩义 | ledger | 有符号有限数字 | 正=我欠对方；负=对方欠我 |

- 读缺失值返回定义 `default`（默认 0）；读不会创建记录。
- `setValue` 对 gauge 越界报错（不静默钳制）；`adjustValue` 对 gauge 钳制到范围。
- ledger 不受范围约束，只拒绝 NaN/Infinity；`set`/`adjust` 都接受任意有限数。
- 轴 ID 由 `/^[A-Za-z][A-Za-z0-9_-]*$/` 约束；`role` / `consent` / `agreement` 为保留字，不能作轴 ID。
- 不预置信任/畏惧/依赖等第二批轴；某个判定确实需要时由 mod 扩展并更新消费规则。

#### 显式角色 roles

角色记录表示 **A 认定 B 是自己的某角色**（`spouse` = B 是 A 的配偶；`master` = B 是 A 的师父）。存储仍有向；不自动镜像（A 持有 `spouse` 不代表 B 持有）。对称关系用初始数据 `[[mutual]]` 或指令/事件两侧同时授予即可。

```ts
interface RoleGrant {
  role: string
  since: number       // 游戏分钟
  origin: string      // 如 'initial' / 'manual' / 'event:evt_1'
  endedAt?: number    // 结束时间；记录保留作为历史
  endReason?: string
}
```

- `addRole` 对同一 (actor, target, role) 已有 active 时为幂等，返回现有记录；不会重复授予。
- `endRole` 把 active 记录标记 `endedAt`，不删除；之后可再次 `addRole` 产生新记录。`getRoles(..., { includeEnded: true })` 返回历史。
- 数值变化**不会**自动解除显式角色；关系解除必须由事件/指令显式 `endRole`。
- 默认只提供四个通用情爱显式角色 `spouse` / `lover` / `paramour` / `fwb`（名称/称呼由定义提供）。其余角色（师徒、结义、主仆、仇敌等）由 mod 在 `definitions/relationship.toml` 定义。
- 一个目标可同时持有多个不同角色；不同目标可各有一个相同角色（例如多位配偶对象）。不实现互斥组/槽位/自动 `on_remove` 后继；`ex-lover` 若需要，由「存在 ended 的 `lover`」派生或查询 `includeEnded`。

#### 明示持续合意 consents

`consent` 只保存**明示的长期允许/拒绝**：`{ act, policy: 'allow'|'deny', since, origin }`。

- 缺省 = 未表态（不推断同意，也不推断拒绝）。
- `setConsent(A, B, act, 'allow'|'deny')` 写入/覆盖；`clearConsent` 撤回。
- **某一次行为是否同意**仍由当时的权威判定（`judge_check` / 交互评价）结合清醒/胁迫/压力/事件判断；`consent` 是判定输入与边界，不是自动放行或自动定罪的开关。条件性同意不存表达式，由领域规则按情境求值。
- 与好感/情欲/关系角色无关：高好感也可 `deny`，低好感也可 `allow`。
- 行为 ID 在 `[acts]` 定义；默认有 `kiss/caress/intercourse/oral/anal/bondage/group/public/pregnancy`。

### 2. pair（无序共享事实）

`relationship.getPair(A, B)` → `{ parties: [A, B], metrics }`；同一对无论参数顺序都命中同一条记录。

- `metrics` 只记录**对称**的成对统计（默认 `met` 见面 / `talk` 交谈 / `fight` 交手 / `sex` 行房）；指标定义带 `kind: 'count' | 'amount'`。
- count 必须是整数，所有指标结果必须 ≥ 0；`recordPairFact(a, b, metric, delta)` 增量，`setPairFact` 绝对值。
- **不记录**有方向的身体状态/次数/量（如射精量、某部位经验）；这些归 h-core/experience/counter 等原系统。关系层也不自动从事件推导指标。

### 3. agreement（共享约定）

```ts
interface Agreement {
  id: string
  type: string                  // [agreement_types] 中定义
  parties: string[]             // ≥2 个不同角色
  terms: Record<string, unknown>// 由创建方/领域规则解释；核心只存结构
  status: 'active' | 'ended'
  since: number
  origin: string
  endedAt?: number
  endReason?: string
}
```

- 约定是**各方共同的记录**；单方面「我以为我们约好了」不是 agreement（属于该角色的立场/命题或感知，归别的层）。
- 默认类型：`exclusive`（排他约定）/ `open`（开放约定）/ `permission`（许可）；mod 可扩展。核心不解释 `terms`；创建方保证术语形状，领域规则消费。NTR 领域解释的 `terms` 字段（`mode/scope/acts/partners/exceptions/disclosure/arranged`）、覆盖判定与长期玩法边界见 `docs/ntr-system.md`；自定义 type 若需 NTR 语义须写 `terms.mode`。
- 违约/出轨**不存储**：由规则读取 active agreement + 事件事实（+ 知情/响应）推导。`endAgreement` 保留 ended 记录。
- `listAgreements({ party?, otherParty?, type?, status? })`：`otherParty` 需同时提供 `party` 且两者都在 parties 中。
- 初始数据中声明的 agreement 在启动/新游戏重放时以 `origin='initial'`、`since=0`（或作者指定）创建。

## 定义文件

- 插件默认层：`src/plugins/relationship-system/data/default/relationship.toml`
- mod 覆盖层：`mods/<模组>/definitions/relationship.toml`（按对象深合并；数组整体替换；`= null` 删除键）
- 必需 `schema_version = 1`；缺少核心四轴或类型错误会阻止定义加载并报错。

```toml
schema_version = 1

[axes.desire]                 # 可覆盖 name / 范围 / default（核心四轴 kind 不可改）
name = "情欲"

[roles.master]                # 新增显式角色
name = "师父"
category = "mentor"
address = { male = "师父", female = "师父" }

[metrics.kiss]                # 新增成对指标
name = "接吻"
kind = "count"

[acts.touch]                  # 新增合意行为
name = "触碰"

[agreement_types.ds_contract] # 新增约定类型
name = "主奴契约"

[presets.crush]               # 作者预设（仅初始数据展开用）
axes = { affection = 80, desire = 40 }
```

校验规则（加载失败报错）：

- 轴：`name` 非空；`kind` 合法；gauge 有 `min < max` 且 `default` 在范围内；ledger 不允许 `min/max`；未知字段拒绝。
- 角色/指标/行为/约定类型：ID 合法、`name` 非空、未知字段拒绝；指标 `kind` 默认 `count`。
- 预设：只能含 `axes` / `roles` / `description`；引用的轴/角色必须存在；gauge 预设值必须在范围内。

## 初始数据（作者层）

初始关系不写角色卡，放在：

```
mods/<模组>/relationships/
  stances/<characterId>.toml   # 该角色对别人的有向立场
  shared.toml                  # 成对指标、约定、mutual 辅助声明
```

完整格式、预设与 AI 提示词模板见 [relationship-authoring.md](relationship-authoring.md)。编译结果（`RelationshipData.seed`）在插件 `onEnable` 重放；新游戏/世界重置时由 `relationship.resetToInitial` 清空运行时数据并重放种子。存档恢复会覆盖种子。

## API（`relationship` 命名空间）

全部同步；定义未加载时抛错。参数中的角色 ID 必须非空且双方不相同（单角色操作除外）。

| 方法 | 签名 | 返回/说明 |
|------|------|-----------|
| `get` | `(actorId, targetId)` | `StanceSnapshot`（values 补齐默认、active roles、consents） |
| `getValue` | `(actorId, targetId, axis)` | number（缺失取默认） |
| `setValue` | `(actorId, targetId, axis, value, options?)` | number；gauge 越界抛错；options `{ since?, origin? }` |
| `adjustValue` | `(actorId, targetId, axis, delta, options?)` | number；gauge 钳制；options `{ origin? }` |
| `getRoles` | `(actorId, targetId, options?)` | `RoleGrant[]`；options `{ includeEnded? }` |
| `hasRole` | `(actorId, targetId, role)` | boolean（仅 active） |
| `listTargets` | `(actorId, role?, options?)` | string[]；actor 持有该角色（或任一 active 角色）的目标列表；options `{ includeEnded? }` |
| `addRole` | `(actorId, targetId, role, options?)` | `RoleGrant`；重复 active 幂等；options `{ since?, origin? }` |
| `endRole` | `(actorId, targetId, role, options?)` | `RoleGrant \| null`；options `{ at?, reason?, origin? }` |
| `getConsent` | `(actorId, targetId, act)` | `ConsentRecord \| null` |
| `setConsent` | `(actorId, targetId, act, policy, options?)` | `ConsentRecord`；policy `allow\|deny` |
| `clearConsent` | `(actorId, targetId, act)` | boolean |
| `getPair` | `(actorId, targetId)` | `PairSnapshot`（parties 按字典序规范化） |
| `getPairFact` | `(actorId, targetId, metric)` | number（缺失 0） |
| `recordPairFact` | `(actorId, targetId, metric, delta, options?)` | number（新值）；count 需整数、结果为负报错；options `{ origin? }` |
| `setPairFact` | `(actorId, targetId, metric, value, options?)` | number；非负校验 |
| `createAgreement` | `(input)` | `Agreement`；input `{ id?, type, parties, terms?, since?, origin? }` |
| `endAgreement` | `(id, options?)` | `Agreement \| null`；已结束/不存在返回 null；options `{ at?, reason?, origin? }` |
| `getAgreement` | `(id)` | `Agreement \| null` |
| `listAgreements` | `(filter?)` | `Agreement[]`；filter `{ party?, otherParty?, type?, status? }` |
| `getDefinitions` | `()` | 当前定义快照（克隆） |
| `resolvePath` | `(parts[])` | 条件代理域 resolver（见下） |
| `resetToInitial` | `()` | 清空运行时记录并重放初始种子 |

默认 `origin`：运行时 API 写入为 `'manual'`；初始种子为 `'initial'`；效果写入为 `'effect'`。

## 事件

关系插件发出（eventBus，payload 均含 actor/party 信息）：

| 事件 | 触发 | 主要 payload |
|------|------|--------------|
| `relation:value_changed` | `setValue`；`adjustValue` 实际变化 | `{ actorId, targetId, axis, oldValue, value, delta, origin }` |
| `relation:role_added` | 新 active 角色 | `{ actorId, targetId, role, grant }` |
| `relation:role_ended` | 角色结束 | `{ actorId, targetId, role, grant, origin }` |
| `relation:consent_changed` | set/clear 明示合意 | `{ actorId, targetId, act, previousPolicy, policy, origin }`（clear 时 policy=null） |
| `relation:pair_fact_changed` | 共享指标变化 | `{ parties, metric, oldValue, value, delta, origin }` |
| `relation:agreement_created` | 创建约定 | `{ agreement }` |
| `relation:agreement_ended` | 结束约定 | `{ agreement, origin }` |

旧 `relation:added/changed/removed`（关系 v2 类型级事件）已不存在。

## 条件路径

条件引擎代理域 `relationship`：

```
relationship.<actor>.<target>.<axis>             # 数值（如 relationship.hufei.cheng.affection >= 40）
relationship.<actor>.<target>.role.<roleId>      # 显式角色 active（boolean）
relationship.<actor>.<target>.consent.<actId>    # 1=allow / -1=deny / 0=未表态（number）
relationship.<actor>.<target>.agreement.<typeId> # 双方之间存在 active 约定（boolean）
```

- 这些路径在插件 `onEnable` 通过 `conditionRegistry.registerFromPlugin` 注册，按当前定义校验；未定义 ID 在加载期条件校验中报未知字段。
- 旧的 `character.{A}.relations.{B}.{type}` 与 `any/any_positive/any_negative(...)` 聚合路径已从 core 移除。需要跨角色查询时在规则/脚本中循环 `listTargets` 或写多个条件。

## 评价/交互上下文

`relation` 上下文提供者（evaluation/interaction 上下文目录使用），请求 `subject→other`：

- 数值字段：四轴及 mod 新增轴（`affection`、`desire`、`grudge`、`favor`，元数据带范围）。
- 动态字段：`role.<id>`（0/1）、`consent.<act>`（1/-1/0）、`agreement.<type>`（0/1，双方之间存在 active 约定）。
- 无 `otherId` 时返回 `null`（字段不适用）。`validateField`/`describeField` 按当前定义校验与给范围。

## 效果类型

由关系插件在 `onLoad` 注册（`effectTypeRegistry`）。执行上下文 `sourceId` 是 A（未提供时可用 `params.actor`），效果目标（`_targetIds`，通常是 `selected` 解析出的角色）是 B：

| 效果 | params | 说明 |
|------|--------|------|
| `relationship_set_value` | `{ axis, value, origin?, actor? }` | 对每个目标设值 |
| `relationship_adjust_value` | `{ axis, delta, origin?, actor? }` | 对每个目标增减 |
| `relationship_add_role` | `{ role, since?, origin?, actor? }` | 授予显式角色 |
| `relationship_end_role` | `{ role, at?, reason?, origin?, actor? }` | 结束 active 角色 |
| `relationship_set_consent` | `{ act, policy: 'allow'\|'deny'\|null, since?, origin?, actor? }` | policy=null 等同撤回 |
| `relationship_record_pair_fact` | `{ metric, delta?, origin?, actor? }` | 与每个目标累计共享指标（delta 默认 1） |
| `relationship_create_agreement` | `{ type, parties?, terms?, id?, since?, origin?, actor? }` | parties 省略时 `[actor, 第一个目标]` |
| `relationship_end_agreement` | `{ id, at?, reason?, origin? }` | 结束约定 |

参数/目标非法时通过 `errorReporter` 报 warning 并返回 false；至少一个目标成功返回 true。

## 存档与重置

- `registerGameStateProvider('relationship-system')` 序列化 `{ version: 1, stances, pairs, agreements, nextAgreementId }`；读档恢复校验结构，缺失该段时清空。
- `registerResettable('plugin:relationship-system')` 在测试/mod-switch 域清空。
- 启动 `onEnable` 重放种子；`src/ui/services/character-creation.ts` 的新游戏流程调用 `relationship.resetToInitial`，防止旧会话关系残留。
- 旧关系 v2 的 `character.relations` 字段不再读取；旧存档中的该字段会被忽略，不会自动迁移。

## 当前落地边界（对照关系领域设计稿）

当前 `relationship-system` 是**关系源数据层**，不是完整社会关系类型系统。对照关系领域设计稿（`关系字段.md` / 旧稿 `关系种类.md`），现状是：

- **已落地**：四轴数值、默认 `spouse / lover / paramour / fwb` 四个显式角色、mod 自定义显式角色 ID、明示持续合意、共享统计、共享约定、初始数据编译/校验、查询 API、条件与上下文 provider。
- **可手写但无自动语义**：父母子女、祖孙、兄弟姐妹、义父母、师徒、主仆、主人/奴隶、同门、结义等，只能由 mod 先定义角色 ID 后作为显式角色写入；需要自行处理两侧不一致/大小端，没有血缘或势力系统投影、自动对称镜像、槽位/互斥组、契约档位或 `on_remove`。
- **只有数值、未实现完整派生**：单恋/暗恋、有好感/互有好感、挚友、仇人/互仇、恩人/亏欠等可由 `affection / desire / grudge / favor` 表达并参与条件和 stake；尚无完整四态好感矩阵、`love_declared` 等 flags、正反向视图或自动关系标签。
- **未落地**：情敌（需对同一对象的第三方 stake 查询）、后宫关系结构；NTR/绿帽/绿奴/NTRS 等按设计不是关系类型，见 [ntr-system.md](ntr-system.md) 的当前现状。

因此，按现有提示词与默认定义写角色卡时，能直接生成并正常加载的主要是四个默认情爱角色 + 四轴数值 + 合意 + 共享约定/统计；其他显式角色必须先补充 `definitions/relationship.toml` 并提供给提示词的“已定义角色”列表。提示词会要求用数值表达单恋、暗恋、互有好感、好友、仇人、情敌、前任等，不把它们写成关系 ID；这些状态的完整派生视图也不在当前实现中。

## 与其他系统的边界

| 系统 | 交互 |
|------|------|
| `stake-system` | 依赖本插件；`stake.get(A,B)` 读取 `relationship.get(A,B)` 的 values/roles，结合性取向因子推导 stake；不写关系 |
| `ntr-system` | 通过 stake/proposition 派生只读视图；本轮不新增 NTR 视图字段 |
| `counter-system` | `view.relation = { role = "<id>" }` 通过 `relationship.listTargets` 统计目标数；名单 API 同源 |
| `evaluation` / `interaction` | 通过 `relation` context provider 读取数值/角色/合意/约定；行动结果不直接写关系（由效果/指令/执行器决定） |
| `proposition` / `observation` | 知情/公开度/关系相关命题留在命题系统，不写进关系记录；二阶认知与披露不在此层 |
| 事件/响应 | `response-system` 等保存响应状态；关系层只提供源数据，违约/BSS/NTR 等由领域规则结合事件派生 |
| 血缘 | 未来独立 `kinship-system` 维护客观血缘图并投影称谓；本轮不实现，不把血缘写进 stance |
| 存档 | 独立 provider `relationship-system`（见上） |

## 测试

- `src/plugins/relationship-system/relationship-system.test.ts`：定义/作者层编译/存储/角色生命周期/合意/共享指标/约定/序列化/种子重放。
- `src/plugins/relationship-system/relationship-system.integration.test.ts`：真实启动 test-mod，验证种子、条件路径与代理域、`relation` provider、效果处理器。
- 相关迁移测试：stake、ntr、counter、new-game-flow、boot-smoke、condition-smoke。
