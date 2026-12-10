# 宝珠转换与 need 求值归 ability-progression（ADR 0031）

2026-12-10 决策。收窄 ADR-0013 的“era-baseline 全归 core”边界：**属性词汇**留在 core，**玩法规则**回到 owner 插件。

## 背景

ADR-0013 把宝珠（juel）和 need 语义列为 core 的一部分。实际代码里：

- `src/core/juel-settle.ts` 实现宝珠转换率、特殊珠 17/18/19、反感珠 20 的抵消优先级——而宝珠定义与 loader 的 owner 是 `ability-progression`（`docs/ownership.md`）；
- `src/core/upgrade-needs.ts` 直接 `switch` 能力/天赋/宝珠/经验/好感/信赖，并读写角色命名空间；
- `src/core/realtime-settle.ts` 的射精欲消退直接读 `h_state.is_h`，而 `h_state` 的 owner 是 `h-core`（同文件已有“谓词由插件注册”的冻结规则先例）；
- 三个 UI 文件直接 import 插件内部模块，`check-boundaries` 不检查 `src/ui`。

这些不是“属性名”，是玩法语义。它们让 core 成为第二个游戏实现：换 mod 时仍要按插件配置，却由 core 承载规则。

## 决策

1. **core 只保留共享词汇与机制**：`ATTR`/`ATTR_CAPS`、实时身体结算的通用框架、共享数据形状（如 `UpgradeNeed`）。
2. **宝珠转换链迁到 `ability-progression`**（`juel-settle.ts`），由 `abilities.settleJuel` API 暴露；`sleep-system` 通过 API 调用。
3. **need 求值迁到 `ability-progression`**（`upgrade-needs.ts`）；`gain-rule-system` 作为已声明依赖直接 import 纯函数（AGENTS 允许 import 已声明依赖的公开代码）。
4. **core 不认 `h_state`**：射精欲消退抑制改为 owner 注册谓词（`registerEjaDecaySuppressor`），`h-core` 注册 `h_state.is_h` 判据。
5. **UI 只经公共 API / game-store 访问插件数据**；`check-boundaries` 增加 UI→插件/mod、插件→UI 两条规则。

## 影响

- ADR-0013 关于属性词汇、实时结算框架的结论仍有效；关于“宝珠/need 语义必须在 core”的部分由本 ADR 取代。
- 新增 era 机制时默认放 owner 插件；只有跨任意 era-like 世界共享的**词汇/纯机制**才进 core。
- core 的 `ATTR` 表仍是插件引用属性的唯一途径（不变）。
