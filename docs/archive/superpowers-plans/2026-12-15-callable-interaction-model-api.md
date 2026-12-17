# 可调用交互模型 API 与版本化规则包实施计划

> 本轮规则：不创建 git commit；每个任务以测试/检查验收收尾。
> 目标：把 `interaction-system` 从「时间驱动竖切片」推进为可被其他系统调用的交互评价/决策/执行模型，并落版本化规则包 schema 与 NTR/暴露/威胁样例。

## Goal

- 纯查询 API：`interaction.evaluate`（情境评价）与 `interaction.decide`（行动空间 + 分数分解/依据/推荐/结果键/叙事契约 + trace），只读无副作用。
- 显式写路径：`interaction.attempt`（既有：外部行动尝试 → 事实/感知/排期）与 `interaction.execute`（执行调用方选中的 `actionId`；可完成则写行动事实/叙事，等待则落 pending）。
- `interaction.toml` 升级为 `schema_version = 1` 的规则包格式（`[rule_packs.<id>]` + 匹配条件 + 行动定义），默认层 + mod 覆盖；加载期结构校验 + 跨定义校验（evaluation 维度 / trait 角色）+ `game:plugins_loaded` 运行期引用校验（执行器 / 叙事事件 / 上下文提供者）。
- NTR / 暴露 / 威胁各一组规则包样例（`data/samples/`，不随默认加载），NTR 用真实 `stake` provider + 既有数值基线验证。
- 不另起平行系统、不写死进度/阶段字段、不修改目标关系/知识/服从；复用 `evaluation.evaluate` + context providers、kernel 执行器/pending/叙事。
- 非目标（下一阶段）：NTR 评价预设下沉规则包、多对象评价、独立 `schedule` API。

## Architecture

- 决策记录：`docs/adr/0040-callable-interaction-model-api.md`；设计契约更新：`docs/interaction-framework.md`。
- **查询/执行分层**：
  - 纯函数层：规则包匹配、行动评分分解、options 排序与推荐选择（无 I/O / 全局状态）。
  - 只读查询服务：解析 situation（`{ type: 'event', eventId }`）、调用 `evaluation.evaluate` / `trait.get` / `observation.getEventKnowledge`、按需解析 context providers；API 与 kernel 共用。
  - 写路径：`attempt` 保持现状；`execute` 复用执行器注册表/pending 存储/叙事发射；kernel `processPending` 改用同一决策函数。
- **状态归属不变**：仍只持久化 pending（`interaction-system` save provider）；评价/规则/trace 查询时计算；不存储阶段/进度。
- **规则包 schema v1**：
  - 顶层 `schema_version = 1`、`[rule_packs.<packId>]`；包字段 `label? / situation / match? / actions`。
  - `match`：`kinds / facets_all / facets_any / intents`，条件 AND；缺省匹配任意事件；命中包的行动按声明顺序取并集；行动 id 全局唯一。
  - 行动字段：`label? / executor / base? / threshold? / dimensions? / traits? / context? / result_keys? / narrative_event?`。
  - `context` 权重键 `<providerId>.<field>`，每次查询按 provider 解析一次并缓存；缺失贡献 0 记录 trace；provider 异常显式包装。
- **校验三层**：loader 结构（`interaction.toml:` 前缀）→ post-definition 跨定义（evaluation 维度 / trait 语义角色）→ `plugins_loaded` 运行期引用（执行器 / 叙事事件 / 上下文提供者，`errorReporter` 报错）。

## Tasks

- [x] Task 1：写短计划 + ADR-0040 + 登记 ADR 索引；更新 `docs/interaction-framework.md` 可调用 API 契约与规则包说明。
- [x] Task 2：TDD 实现规则包 schema v1（types / load / 默认数据迁移 / 跨定义与运行期校验辅助）+ 单测；更新既有 test fixture 为新结构。
- [x] Task 3：TDD 实现纯匹配/评分决策层 + 只读查询服务 `evaluate` / `decide`（trace、breakdown、context provider 解析、参数校验）+ 单测（无副作用/确定性/错误）。
- [x] Task 4：实现 `interaction.execute` 与 kernel 收敛（pending 共用决策、`narrative_event`）+ 真实 boot 集成测试（done/wait/cancel/错误/可见性/存档/只读）。
- [x] Task 5：新增 NTR/暴露/威胁样例规则包与测试（加载/校验/匹配/评分；NTR 真实 stake provider 手工基线；暴露/威胁匹配与行动空间）。
- [x] Task 6：更新 `docs/plugin-author-guide.md`、`docs/ownership.md`、`docs/README.md` / 版本号；跑全套验证并复核。

## Verification

- `npx vitest run src/plugins/interaction-system/*.test.ts`
- `npm test`
- `npm run typecheck`
- `npm run check:api`
- `npm run check:boundaries`
- `npm run check:catalog`
- `npm run check:narrative-catalog`
- `node scripts/scan-attr-refs.cjs`
