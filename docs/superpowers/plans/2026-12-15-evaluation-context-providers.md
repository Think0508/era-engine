# 评价上下文提供者化实施计划

> 本轮规则：不创建 git commit；保持 NTR 经 stake 上下文继续工作。

## Goal

解除 `evaluation-system` 对 `stake-system` 的硬依赖，让评价输入可通过上下文提供者扩展；NTR 作为消费方继续通过 `stake.*` 上下文获得原有数值。

## Tasks

- [x] core 新增 `context-registry.ts`（provider id → 查询时数值上下文），纳入 test/mod-switch 重置。
- [x] evaluation 定义 `stake` 字段改为开放 `context = { "<providerId>.<field>" = weight }`；profile 增加 `missingContexts`；evidence 使用 `context:<key>`；仅依赖 event-fact/trait。
- [x] stake-system 在 onEnable 注册 `stake` 提供者，默认 evaluation.toml 改为 `stake.*` 上下文键；NTR/response 数值与测试保持通过。
- [x] 更新测试（evaluation 重构、context-registry、stake provider、response profile 字段、NTR evidence 断言）。
- [x] 文档：evaluation-system.md、plugin-author-guide、stake-system.md、ntr-system.md、ownership、developer-handbook、ADR-0039。

## Verification

- `npm test`
- `npm run typecheck`
- `npm run check:api`
- `npm run check:boundaries`
- `npm run check:catalog`
- `node scripts/scan-attr-refs.cjs`
