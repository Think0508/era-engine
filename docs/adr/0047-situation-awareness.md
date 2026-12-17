# ADR-0047：通用情境感知编排层 —— 自动观察/知识传播归通用层，领域插件只做源与消费

2026-12-16 决策。上一轮把“H 场景自动记录 + 同地点/进入地点发现 + 知情泄漏/二阶知情 + 公开行动揭示知识”直接实现在 `ntr-system` 的 `automatic.ts` 中。用户指出这些机制对暴露、群交、秘密、绯闻、各种亲密/性癖内容同样成立，属于通用交互/亲密情境体系的职责，NTR 不应拥有；同时要求先做机制级调研再设计。Web 机制调研（`docs/reference/mechanism-research.md`）与代码分层调研一致认为：应抽出通用编排层，NTR 只做消费方。

## 决策

1. **新增通用编排插件 `situation-awareness`**（不依赖 H/NTR/intimacy-situation）：
   - **活动源协议**：领域插件通过 `registerActivitySource({ id, listActiveAtLocation })` 提供“某地点进行中的可观察活动”（只读查询，不复制领域状态）；
   - **地点观察**：`observeEventAtLocation(eventId, locationId, excludeIds?)` / `observeActivityForObserver`，按同地点角色调用 `interaction.ingest`（观察力 vs 难度判定与待办排期仍由 observation/interaction 完成）；
   - **进入地点自动观察**：监听 `location:enter` / `npc:arrived`，向活动源查询并进行中活动观察；
   - **知识显示/泄漏**：`runKnowledgeDisplayPass()` 在时间推进/进入地点后运行：对已形成事件命题的知情者，按自制力计算观察难度（`70 + round((self_control-50)*0.5)`，30..95），同地点观察者通过 `observation.perceiveCue` 得到元知识 `knowledge:<A>:event:<E>`（通用“神态泄漏”，不限 NTR）；
   - 不含任何 H/NTR 语义、不读 `h_state`/`sp_flag`、不持有事件/信念/响应状态。
2. **新增 H 领域适配器 `h-scene-source`**：拥有 H 场景语义：
   - 监听 `h:start` → 记录带顶层 `locationId` 的 `h_scene` 事件事实（`sexual`；隐奸加 `hidden`；difficulty 非隐藏 30 / `hidden_sex_mode>=2` 80；目标意图由 `sp_flag.unconscious_h/sleeping` 推断为 `unconscious/induced` 否则未知）；
   - 记录后调用 `situation-awareness.observeEventAtLocation` 让同地点可能观察者自动判定；注册活动源（`h_scene` + actors 仍 `h_state.is_h` 为进行中），供进入地点的人自动观察。
   - H 模式→可见性/难度映射留在 H 领域；NTR 不再读 `sp_flag`/`h_state`。
3. **通用原语补齐**：
   - `event-fact-system`：`EventFact`/`EventFactInput`/`EventFactFilter` 增加顶层 `locationId?: string`；`SituationSnapshot` 携带 `locationId`；不再把地点只藏在 `payload.hScene.locationId`。
   - `proposition-system`：新增 `meta.ts` 通用元知识 helper（`META_KNOWLEDGE_CATEGORY = 'meta.knowledge'`、`metaKnowledgePropositionId(knowerId, targetPropositionId)`、`ensureMetaKnowledge`、`setMetaKnowledge`），id 约定 `knowledge:<knowerId>:<targetPropositionId>`（事件命题 `event:<id>` → `knowledge:<A>:event:<id>`），只到显式二层。
   - `interaction-system`：`InteractionOutcome` 增加通用 `reveals: { sourceEvent?: boolean }`（TOML：`reveals = { source_event = true }`，在 `outcome` 内）；`handleOutcomePerception` 在观察者感知结果事实后，若规则声明 `reveals.sourceEvent`，通过元知识 helper 写入“行动者知道源事件”的二阶信念（`believe/inference`，source=行动事实 id）。取代 NTR 硬编码 `OVERT_ACTION_IDS`。
4. **`intimacy-situation` 定位不变**：仍是查询时投影的领域适配层（frame/视角/角色相对上下文），不拥有事件监听、活动生命周期、知识写入；后续可补客观可见性摘要、从源构建 frame、误认输入投影。
5. **NTR 收缩为消费方**：删除 `ntr-system/automatic.ts` 及 `h:start/location:enter/npc:arrived/game:time_advanced` 监听与 H 场景读取/记录代码；保留 NTR 卷入分类、stake/协议判断、`inspectSituation/inspectBond/react` 报告、NTR 规则包与内容执行器；NTR 规则对公开行动声明 `outcome.reveals.source_event = true`，不再在代码中硬编码行动 id 集合。
6. **自动机制优先于指令**：发现、公开撞见、二阶知情、公开行动揭示属于自动机制；玩家指令（ flirt/investigate/collect_evidence/threaten/disclose ）只是主动干预入口，不替代自动机制。

## 被否方案

| 方案 | 否决理由 |
|------|----------|
| 继续把自动机制留在 `ntr-system` | 暴露/群交/秘密/绯闻无法复用；NTR 读取 H 内部状态，分层越界 |
| 把自动机制全部塞进 `intimacy-situation` | 违反其“查询时投影、不写状态、不做状态所有者”的定位；会让它依赖 h-* 并承担监听/写入 |
| 把位置感知塞进 `observation-system` | observation 是纯认知算子层，不依赖 entity/location；会让纯认知层承担位置/持续状态/活动生命周期 |
| 先彻底重写 H 多人/活动模型 | 代价高、易回归；当前 `h-scene-source` 可先用现有 h_state/hidden 模式适配，群交/露出重做后再扩展活动源 |
| `public` 可见性继续全局语义 | 目前 h_scene 仍用 `public` + 同地点调用控制（已知近似）；后续应引入位置作用域可见性，避免跨地点 `perceiveEvent` 绕过 |

## 后果

- 新增插件 `situation-awareness`（通用编排）与 `h-scene-source`（H 领域源）；`ntr-system` 不再监听 H/时间/地点事件、不再读写 `h_state`/`sp_flag`。
- `situation-awareness:observeEventAtLocation/observeActivityForObserver/registerActivitySource/runKnowledgeDisplayPass` 成为通用 API；后续暴露/群交/秘密/绯闻插件只需注册活动源或依赖知识显示机制。
- 机制级调研的后续项（尚未实现，记入 `docs/master-todo.md`）：facet 级知识/部分观察/误认；逐观察者 awareness 累积（取代单次判定/发现度）；证词/流言（可信度/亲密度/衰减/失真）；自动 `response` 推导；多轴响应（双控/嫉妒-compersion/wanting-liking/aftercare）；协议条款扩展；玩家/角色知识差查询；位置作用域可见性。
- 文档：`docs/situation-awareness.md`（通用层手册）、`docs/reference/mechanism-research.md`（调研参考）；更新 `docs/ntr-system.md`、`docs/ntr-content-plan.md`、`docs/plugin-author-guide.md` 等。
