# ADR-0039：评价上下文提供者化——解除 evaluation 对 stake 的硬依赖

2026-12-15 决策。评价/响应/交互框架要继续服务暴露、乱交、NTL、欺骗、胁迫等玩法，不能把关系 stake 写死在通用评价系统里；同时 NTR 等既有需求必须继续通过同一结构工作。

## 背景

- `evaluation-system` 原先硬依赖 `stake-system`：`plugin.toml` 声明依赖、`onEnable` 绑定 `stake`、`deriveEvaluation` 专门处理 `stake` 字段。
- 这使通用评价能力与单一领域（关系/NTR）绑定：没有 counterpart 或没有 stake 插件时无法独立评价；新增上下文（状态、证据、把柄等）也只能继续往核心里加字段。
- 评价数据本身仍需要关系 stake 作为输入之一；NTR 不能因此退化或另起一套评价逻辑。

## 决策

1. **core 提供通用上下文提供者注册表**：新增 `src/core/context-registry.ts`，以 provider id 注册查询时函数：
   - `registerContextProvider(id, request => Record<string, number> | null)`；
   - `request = { subjectId, otherId, situation }`；重复 id 覆盖（插件重载）；返回值校验为「非空键 + 有限数字」；
   - 注册表纳入 core test/mod-switch 重置；不依赖任何插件 API 注册顺序。
2. **评价定义使用开放的 `context` 权重键**：`evaluation.toml` 维度规则以 `context = { "<providerId>.<field>" = weight }` 取代专用 `stake = {...}`；键格式在加载期校验。
3. **evaluation 只依赖 event-fact + trait**：`evaluate` 读取事件、特质，并只为定义实际引用的上下文键解析已注册提供者；同一提供者一次评价内只调用一次。未注册/未返回的键贡献 0 并去重收集到 `missingContexts`；提供者异常包装为 `evaluation: 上下文提供者 '<id>' 执行失败：...`。
4. **stake 成为可选上下文提供者**：`stake-system` 在 `onEnable` 注册 `stake` 提供者，返回原有数值字段；默认 `evaluation.toml` 的 NTR/关系权重迁移为 `stake.*` 上下文键。NTR 维度数值与视图行为保持不变，NTR 不再出现在 evaluation 的依赖图里。
5. **profile 增加 `missingContexts`**：与 `missingTraits` 对称，保留可追溯性；evidence 格式改为 `<dim>:context:<key>=<value>`。
6. **不给 evaluation 增加 provider 注册 API**：提供者是通用上下文注册表（core 中介），避免要求插件先 enable evaluation；后续上下文（状态/证据/权力等）沿用同一机制。

## 被否方案

| 方案 | 否决理由 |
|------|----------|
| 保留 evaluation 对 stake 的硬依赖，仅泛化字段命名 | 通用评价仍被关系领域绑定；独立使用与新增上下文都要继续改核心。 |
| 由各插件调用 `evaluation.registerContextProvider` 并声明 enable 顺序依赖 | 注册时序脆弱（onLoad/onEnable 顺序、手动测试启用顺序）；stake 等提供者本身又不需要依赖 evaluation 即可工作。 |
| 每个领域复制一套评价系统 | 维度公式、特质修正与证据口径分叉；NTR/暴露/说服应共享同一评价。 |
| 把 `stake` 直接改名但保留专用字段 | 伪通用：核心仍认知特定上下文形状；无法承载证据、把柄、状态等新上下文。 |

## 后果

- evaluation 可独立使用；NTR 通过 stake provider + `stake.*` 上下文键保持现有数值语义，并仍可被其他玩法复用同一评价。
- 新增评价输入 = 注册一个上下文提供者 + 在规则层引用 `<providerId>.<field>`，无需修改 evaluation 核心。
- `EvaluationProfile` 新增 `missingContexts`；响应/交互/测试 profile 复制与断言同步更新；evidence 中 stake 前缀改为 `context:stake.*`。
- `stake-system` 的 `onEnable` 现在向 core `context-registry` 注册提供者（无新增插件依赖）；context-registry 状态纳入 core 重试/重置管理。
