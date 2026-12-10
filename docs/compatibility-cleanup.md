# 兼容层清理登记

> **原则：本项目是全新开发，没有真实玩家数据。** 兼容层不是资产，是债务。
> - 默认不写兼容。确有必要（作者输入便利、复刻追溯）必须在此登记。
> - 每条必须有：位置、新架构替代、删除条件。
> - 迁移完成后立即删除，**不留别名**。

## 登记表

| 兼容层 | 位置 | 新架构替代 | 状态 / 删除条件 |
|--------|------|-----------|----------------|
| 指令 `type` / `sub_type` 别名 | `plugins/h-core/instruction-loader.ts`、`core/mod-types.ts` | `category` / `sub_category` | ✅ 已删（2026-12-08） |
| `h_state.condom` 镜像 | `h-core/effects/body-item-effects.ts`、`h-core/premise/premise-instruct.ts` | `body_items['13'].active` | ✅ 已删（2026-12-08） |
| hunger `use` 字符串 schema | `hunger-system/index.ts` | `use` 数组 | ✅ 已删（2026-12-08） |
| `h-core/settle/position.ts` 旧体位喜好 | h-core | `favorite.positions` 分数 | ✅ 已删（2026-12-08） |
| `marks` 作者别名 / 读档归一化 | `core/save-system.ts`、`core/mod-parse.ts` | `abilities` canonical | ✅ 已删（2026-12-08，刻印直接写 `abilities`） |
| `favorite_position` 旧天赋映射 | `h-core/settle/favorite.ts` | `favorite.positions` 分数 | ✅ 已删（2026-12-08） |
| `remaining_duration` / `stack` 旧档迁移 | `status-system/index.ts` `normalizeEntry` | `expiresAt` / `base_stack` | ✅ 已删（2026-12-08） |
| quest-system 旧场景栈格式 `{sceneId, resumeStepId}` | `quest-system/persistence.ts`、`runtime.ts` | `{parent, child, resumeStepId}` | ✅ 已删（2026-12-08） |
| h-time-stop 旧存档冻结标记恢复 | `h-time-stop/index.ts` 读档校验 | 存档权威字段 | ✅ 已删（2026-12-08） |
| h-first-time 旧 abilities 同名键清理 | `h-first-time/index.ts` | 无（一次性数据修复） | ✅ 已删（2026-12-08） |
| h-hypnosis 玩家 id 兜底 | `h-hypnosis/index.ts` | `isPlayerChar` | ✅ 已删（2026-12-08） |
| 契约前存档跨命名空间查重 | `core/mod-parse.ts` `fillMissingAttributes` | canonical 命名空间补齐 | ✅ 已简化（2026-12-08） |
| `h_state.thick_semen` 旧标记 | h-core types / h-ejaculation / h-pregnancy | `talents['浓厚精液']` | ✅ 已删（2026-12-08） |
| `erark_id` / `erark_behavior` | 指令数据 + loader | 无（复刻追溯用） | 🟡 保留：指令复刻收尾时删 |
| `body_semen` 中文别名 | `h-ejaculation/index.ts` | 数字部位键 | 🟡 保留：条件路径仍支持中文部位名（`selected.body_semen.阴道…`）。旧口上数据已删；是否定为长期特性待定 |
| erArk 原名前提别名（`DR_*` 等） | `h-core/premise/*` | 可读前提名 | 🟡 保留：前提别名仍被条件/测试引用。旧口上数据已删，逐批核对后删 |

> 不是兼容层：
> - `h:shoot` 事件的 `condom` 字段是运行时语义（妊娠判定用），保留。
> - `status` 条目的 `stack` / `remaining_duration` **派生视图**是条件 API（真值在 `base_stack` / `expiresAt`），不是旧数据兼容。

## 清理步骤

1. 在此表找到该条，确认删除条件已满足。
2. 迁移全部数据引用（`grep` 旧名，TOML 也要改）。
3. 删除兼容代码**和**只为它存在的测试。
4. 更新本表为 ✅ 已删（写日期）。
5. `npm run typecheck && npm test`。

禁止：新增未登记的兼容层；以「以后可能有用」为由保留旧字段；以测试/示例 mod 的写法为由保留旧字段（它们不含真实数据，应跟随引擎改）。
