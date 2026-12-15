# ADR-0040：可调用交互模型 API——纯查询评价/决策、显式执行与版本化规则包

2026-12-15 决策。交互框架要把「评价 → 行动空间 → 执行」做成其他系统（指令、任务、NPC AI、对话、场景脚本）可调用的稳定契约，而不是只服务后台自动反应；NTR、暴露、威胁等玩法作为规则包/视图接入同一结构，不能各自另起系统或写死进度字段。

## 背景

- `interaction-system` 目前只有竖切片：`attempt` 混合「写事实 + 感知 + 排期」，到期后内核按 `chooseReactionAction` 自己挑最高分行动；没有纯查询 API，其他部分拿不到结构化的评价维度、候选行动与依据，也无法执行自己选中的行动。
- `interaction.toml` 只有两个默认行动的最小格式，没有 schema 版本、情境匹配、结果键、叙事事件引用与加载期校验；mod 覆盖与跨定义引用是否有效只能等到运行时才暴露。
- 用户要求：查询与执行分开、输入输出显式可追溯、不硬编码进度/阶段、返回行动空间而非唯一剧本、规则包可覆盖且校验明确、NTR 不能为通用化而降级、状态归属与叙事/效果仍走现有系统。

## 决策

1. **纯查询与写入分离**：
   - `interaction.evaluate(input)` / `interaction.decide(input)` 为纯查询：只读不写，返回评价维度（复用 `evaluation.evaluate`）、候选行动空间（`score / threshold / available / breakdown / evidence / resultKeys / narrative`）、确定性推荐与 trace（情境快照、评价依据、缺失项、匹配包）。
   - 写入入口只有两类：`attempt`（外部行动尝试：记录事实 → 感知 → 写信念/排期）与新增 `execute`（调用方从行动空间选定 `actionId` 后执行：完成则写行动事实并在玩家可观察时输出叙事；执行器要求等待则落为带既定 `actionId` 的 pending；取消不产生行动）。`execute` 校验角色知晓情境、行动属于匹配空间且可用。
   - kernel 到期处理复用同一纯决策函数，不再维护第二套选择逻辑；字段/效果/叙事仍走现有系统，执行不直接写目标关系、知识或服从。
2. **显式 situation 引用与输出**：`situation` 为可辨识联合 `{ type: 'event', eventId }`，后续可扩 claim / offer / threat；输出含 `known` 标志（纯查询可假设性计算，执行路径强制信念门控）、规则包匹配结果与输入事件快照 trace；规则内部不读全局引用状态，上下文统一经 core context-registry 提供者解析。
3. **行动空间而非唯一剧本**：同一状态返回所有匹配行动的分数/门槛/分解与推荐（同分按声明顺序），供 NPC AI、场景或带种子的调用方策略选择；未达门槛项也返回但不可用。
4. **版本化规则包**：`interaction.toml` 升级为 `schema_version = 1` + `[rule_packs.<id>]`。规则包声明支持的 `situation`（目前 `event`）与可选事件匹配条件（`kinds / facets_all / facets_any / intents`，AND）；命中包的行动按声明顺序取并集，行动 id 跨包全局唯一。行动支持评价维度权重、特质语义角色权重、可选上下文键权重（`<providerId>.<field>`）、稳定 `result_keys` 与 `narrative_event`（默认 `interaction:reaction`）。默认层 + mod 覆盖沿用 `createLoadMerged` 深合并；旧 `[actions]` 格式不做兼容层，直接明确报错。
5. **三层加载校验**：loader 校验结构与格式（错误前缀 `interaction.toml:`）；post-definition 校验行动引用的评价维度与 trait 语义角色存在；`game:plugins_loaded` 校验执行器已注册、叙事事件已声明（narrative 未启用则跳过）、上下文提供者已注册，经 `errorReporter` 报告。评价维度定义仍归 `evaluation-system`，规则包只按名引用，不复制第二套维度定义。
6. **NTR 保留为规则包 + 既有上下文链**：NTR 仍通过 `evaluation.evaluate` + `stake` context provider 工作，不增加专用字段；`data/samples/` 提供 NTR / 暴露 / 威胁样例规则包（不随默认加载），NTR 样例用真实 stake provider 与既有数值基线验证。状态归属不变：交互层仍只持久化 pending 等最小运行态，不存进度/阶段字段。

## 被否方案

| 方案 | 否决理由 |
|------|----------|
| 只加查询 API，不提供 `execute` | 行动空间只能看不能用；调用方无法执行加权选择/剧情选定/ NPC 主动决策，回到内核单一最高分选择。 |
| 每个玩法一套专用查询/执行 API | 评价/行动/执行分叉，暴露、NTR、威胁之间逻辑重复；规则包才是差异所在。 |
| 在交互层存进度/阶段/响应状态字段 | 违反事实/信念/评价/行动/视图边界，角色卡与存档会固化玩法线。 |
| 规则包复制 evaluation 维度定义 | 两套维度来源漂移；维度归 evaluation-system，规则包引用并做引用校验。 |
| 把查询与执行都做成纯函数/或都用副作用 API | 纯函数拿不到评价/特质/上下文；副作用 API 难以调试与对比规则；显式分为只读查询与写入执行更清晰。 |
| 样例规则包直接并入默认数据 | 会改变既有暴露/威胁后台测试的默认选择结果；样例放 `data/samples/` 供参考与按需加载。 |

## 后果

- 新增 `evaluate` / `decide` / `execute` API 与规则包 schema v1；`interaction-system` 插件版本升至 2.0.0（无其他插件依赖它）。
- 既有 `attempt`、pending 存档 provider、默认 confront/gossip 反应语义保持；既有后台/NTR 事件链测试继续通过。
- 规则作者获得版本化 schema、三层校验报错、`data/samples/` 样例与 trace 调试信息；重点剧情仍可脚本直接写效果/叙事或绕开自动规则。
- 下一阶段再处理 NTR 评价预设下沉规则包、多对象评价与 NPC AI 目标/排期整合。
