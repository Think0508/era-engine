# 通用情境感知编排（situation-awareness 1.0）

> 最后核对：2026-12-16 · `src/plugins/situation-awareness/` · 决策：[ADR-0047](adr/0047-situation-awareness.md)
> 机制调研见 [reference/mechanism-research.md](reference/mechanism-research.md)；NTR 消费方见 [ntr-system.md](ntr-system.md)。
> API 速查见 `docs/plugin-author-guide.md` 的 `situation-awareness` 命名空间。

## 是什么

通用**自动感知与知识传播编排层**：把“正在进行/已发生的可观察事件/活动”与“同地点角色的观察、知识、待办反应”连起来；**不含 H/NTR/性癖语义**，暴露、群交、秘密、绯闻、普通社交事件都可以复用。

它只做编排，不替代原子能力：

- 可见性判定/观察力 vs 难度 → `observation.perceiveEvent / perceiveCue`；
- 信念与元知识存储 → `proposition-system`（`meta.ts` helper）；
- 待办反应/行动回环 → `interaction-system`；
- 评价/响应推导 → `evaluation-system` / `response-system`；
- 领域状态与可见性语义（如 H 隐藏模式、露出等级、群交活动）→ 领域插件/活动源（如 `h-scene-source`）。

## 不是什么

- 不是新的持久化场景系统：不存事件、信念、活动或场景表；活动源是领域状态的只读查询。
- 不是 NTR 专属；NTR 不再监听 H/时间/地点事件。
- 不是事件事实/观察系统的替代品；不定义 H 模式或性癖标签。

## API（`situation-awareness` 命名空间）

| 方法 | 签名 | 说明 |
|------|------|------|
| `registerActivitySource` | `(source: { id, listActiveAtLocation(locationId) => Array<{ eventId, locationId }> }) => boolean` | 注册领域活动源（只读查询）；`onLoad` 注册 test resettable 清空注册表 |
| `observeEventAtLocation` | `(eventId, locationId, excludeIds?) => string[]` | 让地点内所有非离线、非参与者/非 exclude 角色经 `interaction.ingest` 观察该事件；返回候选观察者列表（实际是否感知由 observation 判定） |
| `observeActivityForObserver` | `(eventId, observerId) => void` | 让单个观察者观察某活动事件（`interaction.ingest` 显式 observers） |
| `runKnowledgeDisplayPass` | `() => void` | 通用知识显示/泄漏判定：扫描已有事件命题的知情者，同地点观察者用观察力察觉其神态，写入元知识 `knowledge:<A>:event:<E>` |

### 自动监听

| 事件 | 行为 |
|------|------|
| `location:enter`（priority 200） | 取玩家为进入者，向所有活动源查询该地点进行中活动并观察；随后运行 `runKnowledgeDisplayPass` |
| `npc:arrived`（priority 200） | 同上，进入者为 `payload.character` |
| `game:time_advanced`（priority 200） | 运行知识显示/泄漏判定（在 interaction 待办处理之后） |

### 知识显示/泄漏（通用策略）

- 对象：`event:<id>` 命题的所有非 unknown 知情者 A。
- 难度：`clamp(30, 95, 70 + round((self_control(A) - 50) * 0.5))`（高自制更难看出；缺失 trait 按 50）。
- 观察者：与 A 同地点、非离线的其他角色；经 `observation.perceiveCue`（观察力 vs 难度）得到元命题 `knowledge:<A>:event:<id>` 的 `suspect/believe`（basis inference）。
- 元命题由 `proposition-system/meta.ts` 创建：category `meta.knowledge`，truth `true`，只显式到二层。
- 当前为**全事件统一策略**（默认较难，只有高观察力角色能察觉）；后续可按领域/命题声明显示策略（哪些知识容易外露、externalDisplay/response 影响），不要把“所有知识自动泄漏”固化为默认。

### 公开行动揭示知识

由 `interaction-system` 的 `outcome.reveals.sourceEvent` 处理，不在本插件：
- 规则声明 `outcome = { visibility = "present", perception = { difficulty = 20 }, reveals = { source_event = true } }`；
- 行动结果被观察者感知后，自动向该观察者写入“行动者知道源事件”的元知识（`believe/inference`，source=行动事实 id）；取代硬编码 action id 列表。

## 与各层关系

| 层 | 关系 |
|----|------|
| `event-fact-system` | 提供事件事实与 `locationId`；活动源通常按事件/活动状态查询 |
| `observation-system` | 执行观察力 vs 难度判定（`perceiveEvent` / `perceiveCue`）；不承担位置扫描 |
| `proposition-system` | 存储信念与元知识；`meta.ts` 提供通用元命题 id/ensure/set helper |
| `interaction-system` | `ingest` 写信念/排期待办；行动结果可见性与 `outcome.reveals` 产生二阶知情 |
| `intimacy-situation` | 查询时投影层（frame/视角/角色相对上下文）；不参与本编排层 |
| `h-scene-source` | H 领域适配器：`h:start` 写带 `locationId` 的 `h_scene` 并调用 `observeEventAtLocation`；注册活动源供进入地点者观察 |
| `ntr-system` | 纯消费方：读知识/事件/报告，不再读 `h_state`/`sp_flag`，不再监听 H/时间/地点事件 |
| 其他领域（暴露/群交/秘密等） | 注册自己的活动源或在事件产生时调用 `observeEventAtLocation`；可见性/难度语义由领域定义 |

## H 领域适配器（`h-scene-source`）

- 监听 `h:start` → 记录 `h_scene` 事实：`locationId` 顶层字段；`actors` 为 ally（actor,intentional）+ target（partner，按 `sp_flag.unconscious_h`/`sleeping` 推断 intent：1/3 或 sleeping → `unconscious`，2/4-7 → `induced`，否则未知）；`facets` `sexual`（隐奸加 `hidden`）；`difficulty` 非隐藏 30 / `hidden_sex_mode>=2` 80；`payload.hScene` 记录 allyId/targetId/hidden/targetIntent?。
- 记录后调用 `situation-awareness.observeEventAtLocation(eventId, locationId, [ally, target])`：同地点其他角色经 `interaction.ingest → observation.perceiveEvent` 自动发现（无需发现指令）。
- 注册活动源 `h-scene-source`：按 `locationId + kind=h_scene` 查询，且参与者仍 `h_state.is_h` 视为进行中；进入地点时由 `situation-awareness` 自动观察（撞见公开通奸即自动知情）。
- 注意：当前 `h_scene` 事件 visibility 仍记为 `public`（可观察性由同地点调用与难度控制）；跨地点直接 `perceiveEvent` 的理论绕过是已知缺口，后续引入位置作用域可见性。隐奸模式 2/3/4 的性别不对称语义目前仍用 `>=2` 近似，待 H 重做时细分。群交当前 `h:start` 只有单对，多参与者活动待 `h-group-sex` 重做接入。

## 已知缺口（后续实现方向，见机制调研）

- facet 级知识 / 部分观察 / 误认（现在事件知情为整事件级）。
- 逐观察者 awareness 累积与衰减（现在 `perceiveEvent` 为单次观察力 vs 难度；`h-hidden` 的发现度待重做接入）。
- 证词/流言传播（可信度/亲密度/复述强化/失真/衰减）与局部声誉。
- 自动 `response` 推导（新知情/目击自动触发 `evaluation → response.deriveState/setState`）；多轴响应（兴奋-抑制双控、wanting/liking、嫉妒-compersion、aftercare）。
- 知识显示策略按领域/命题声明（目前所有事件命题统一泄漏策略）。
- 位置作用域可见性（替代 `public` 近似）、活动源的生命周期事件/存档恢复。
- 玩家/角色知识差查询与叙事/UI 展示、知识检查器。
- 性能/LOD：只对相关角色做细粒度编排，避免每次时间推进全量扫描（当前为简化实现）。
