# 时间驱动交互解析竖切片实施计划

> 本轮规则：不创建 git commit；每个任务以测试/检查验收收尾。
> 目标：先落设计契约，再用最小竖切片证明「玩家不操作时世界仍在按时间运转」。

## Goal

在现有插件架构上增加最小的通用交互调度层（`interaction-system`）：

- 事实记录后按角色观察力与实际难度决定谁真的注意到（不是「在场=知道」）；
- 被注意到的角色在之后的时间点按自己的评价/特质形成反应意图，由 `game:time_advanced` 驱动处理；
- 后台可发生 NPC→NPC 的信息传递（告知），被告诉者获得信念并可形成自己的后续反应；
- 玩家只有回到可感知场景/相遇时才看到自然叙事反馈；
- 待处理意图与信念跨存档保留，时间推进按确定性顺序、只处理相关角色，不做全图全员细粒度 tick。

这不是完整重构：`event-fact` / `proposition` / `observation` / `evaluation` / `response` 的 NTR 中心假设仍按设计文档后续迁移；本轮只实现证明闭环所需的最小接口。

## Architecture

- **设计契约**：`docs/interaction-framework.md` + `docs/adr/0038-time-driven-interaction-framework.md`。
  - 前台：指令/事件/对话/叙事；后台：时间驱动的事实→感知/信念→评价→行动/反应→新事实。
  - 游戏时间驱动、可暂停；首期不默认真实时间实时模拟。
  - 分层：前景完整解析；后台相关角色按决策点/事件触发；远处不逐 tick 跑完整评价。
  - 与现有系统：直接物理/H 指令的即时判定仍归 `judge_check`；通用层负责感知/信念/社会后果与后台反应；效果走 effect-system，文本走 narrative-system，日常行为/移动/排程复用 npc-ai-system。
- **最小插件** `src/plugins/interaction-system/`：
  - `attempt`：记录事件事实 → 对候选观察者做观察力/难度感知判定 → 仅对实际注意到者写入信念并调度反应机会；
  - 反应定义（`interaction.toml`，mod 可覆盖）：按 evaluation 维度 + trait 语义角色评分选择内部反应；
  - 调度器：监听 `game:time_advanced`（排在 npc-ai 结算后）与 `location:enter`，处理到期/等待机会；结果只生成事实/信念/叙事，不直接写目标服从或关系；
  - 反应执行器（最小两种）：`confront`（等待与当事人同场景后在有玩家可见性时叙事）、`gossip`（把源事件告知同场景另一位 NPC，使其获得 `told` 信念并调度其后续反应）；
  - 存档 provider `interaction-system` + test resettable；确定性排序、幂等、异常隔离。
- **真实指令样例**：`mods/test-mod/definitions/instructions/interaction-test.toml` 的指令通过 `interaction_attempt` 效果进入通用层。
- **默认叙事**：`interaction:reaction` 事件与最小文本块，玩家可见时输出。

## Tasks

- [x] Task 1：写设计文档 + ADR-0038 + 文档索引；明确阶段边界、判定唯一权威、信息边界、时间驱动与 LOD、存档/调试要求。
- [x] Task 2：TDD 实现 `interaction-system` 的规则加载、状态/存档、感知与调度内核、反应执行与 API；接入 effect 类型与默认叙事。
- [x] Task 3：集成测试（真实 boot + test-mod）：故意暴露被/不被注意到；不同角色因评价/特质选择不同反应；玩家离开后 NPC 在后台传递信息，玩家回来后自然看到后续反应；未察觉者无信念/无反应；读档后上下文延续；无开天眼。
- [x] Task 4：性能/预算验证：大量无关 NPC 时时间推进只评估有 pending 的相关角色；批量 pending 的推进完成在预算内；docs/API/catalog/boundaries 检查。
- [x] Task 5：更新 `docs/plugin-author-guide.md`、`docs/ownership.md`、`docs/README.md`、索引与既有 NTR/观察文档中的消费方说明，运行全套检查。

## Verification

- `npx vitest run src/plugins/interaction-system/*.test.ts`
- `npm test`
- `npm run typecheck`
- `npm run check:api`
- `npm run check:boundaries`
- `npm run check:catalog`（若新增默认数据目录需要，先 `npm run gen:catalog`）
- `node scripts/scan-attr-refs.cjs`
