# 关系 stake 推导系统（stake-system v2）

> 最后核对：2026-12-16 · `src/plugins/stake-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `stake` 命名空间。

## 是什么

`stake-system` 在**查询时**从关系系统的有向立场（四轴数值 + active 显式角色）以及性取向推导某角色对目标角色的关系 stake 画像（`StakeProfile`），供 `ntr-system` 等系统消费。

- **只派生，不存储**：不写角色卡/关系记录/实体，不建缓存或存档段，不发出事件；每次 `stake.get` 重新计算。
- 依赖 `character-system`、`trait-system`、`relationship-system`；通过 `relationship.get(charId, targetId)` 读取 A→B 的 stance（values + active roles），通过 `character.getSex` 读取双方性别、通过 `trait.get(charId, 'same_sex_orientation')` 读取 charId 的性取向。
- `onLoad` 向 `definition-registry` 注册定义类型 `stake`（owner `stake-system`），加载 `stake.toml`；`onEnable` 注册 `stake` API 与上下文提供者。

## 数据模型（StakeProfile）

| 字段 | 类型/范围 | 含义 |
|------|-----------|------|
| `romantic` | number 0-100 | 浪漫 stake（显式角色语义与好感/情欲阈值共同推导） |
| `sexual` | number 0-100 | 性 stake（情欲阈值与显式角色语义推导） |
| `partner` | 0 \| 100 | 是否由显式角色声明为伴侣 |
| `exclusiveExpectation` | 0 \| 100 | subject 自己的主观排他/优先期待（perceived claim，来自显式角色语义；不读取 agreement） |
| `investment` | number 0-100 | 好感与情欲的均值（四舍五入；不受性取向因子缩放） |
| `confidence` | 0 / 60 / 80 / 100 | 该画像的证据置信度档位（不受性取向因子缩放） |
| `evidence` | string[] | 推导依据（`role:<id>`、达到阈值的数值、性取向因子 < 100 时的 `orientation:<factor>`） |
| `roles` | string[] | 命中的 active 显式角色 ID（按输入顺序） |

## 推导公式

输入 `{ values, roles }`（来自 `relationship.get(A,B)` 的 `values` 与 active `roles[].role`）、`orientationFactor`（性取向因子，见下）；定义来自 `stake.toml`。

1. **数值读取**：`affection` 读取 `values[defs.values.affection]`、`desire` 读取 `values[defs.values.desire]`；仅有限数字有效并钳制 `0..100`，缺失/非法按 `0`。
2. **显式角色匹配**：遍历 `roles`；若 `roles[roleId]` 在 `stake.toml` 有定义则加入 `roles` 结果并累计布尔语义（任一命中即该语义为真）。未在 `stake.toml` 配置语义的 active 角色不命中。
3. **性取向因子** `orientationFactor`：缺省 `100`；非有限按 `100` 并钳制 `0..100`。`stake.get` 计算方式：
   - `trait.get(charId, 'same_sex_orientation')` 返回 `null`（无 canonical 属性且未绑定）→ `100`；
   - 任一方 `character.getSex` 为 `0`（未知）→ `100`；
   - 双方同性别 → `orientation`；异性别 → `100 - orientation`。
4. 令 `P = thresholds.affection`、`D = thresholds.desire`、`A = affection`、`B = desire`、`F = orientationFactor / 100`：

| 输出 | 公式 |
|------|------|
| `bothThresholds` | `A >= P && B >= D` |
| `baseRomantic` | `bothThresholds ? round(((A + B) / 2) * F) : 0` |
| `baseSexual` | `B >= D ? round(B * F) : 0` |
| `romantic` | `clamp((romanticRole \|\| partnerRole) ? max(P, baseRomantic) : baseRomantic, 0, 100)` |
| `sexual` | `clamp(sexualRole ? max(D, baseSexual) : baseSexual, 0, 100)` |
| `partner` | `partnerRole ? 100 : 0` |
| `exclusiveExpectation` | `exclusiveRole ? 100 : 0` |
| `investment` | `round((A + B) / 2)`（不乘 `F`） |
| `confidence` | 命中任意角色语义 → `100`；否则双阈值都达到 → `80`；否则仅一个阈值达到 → `60`；否则 `0` |
| `evidence` | 依次加入 `role:<命中 ID>`、`affection:<A>`（当 `A >= P`）、`desire:<B>`（当 `B >= D`）、`orientation:<factor>`（当 `factor < 100`） |

关键含义：

- 只有数值、没有匹配显式角色时：`romantic > 0` 要求好感与情欲同时达到阈值；`sexual > 0` 只要求情欲达到阈值；两者再乘 `F` 并四舍五入。
- `romanticRole` 或 `partnerRole` 为真时，`romantic` 下限为 `P`；`sexualRole` 为真时，`sexual` 下限为 `D`；`partner`/`exclusiveExpectation` 只由角色语义声明。**这些显式角色下限不受 `orientationFactor` 缩放**。
- 性取向未知/未接入 → 中性因子 100，不伪造取向值。
- agreement（排他/开放约定）不参与 stake 推导：`exclusiveExpectation` 是 A 自己的 perceived claim；共同约定由 NTR 领域直接读取 `relationship.listAgreements` 并与 perceived claim 分开判定（见 `docs/ntr-system.md`）。

## 数据格式（stake.toml）

默认层：`src/plugins/stake-system/data/default/stake.toml`。mod 覆盖路径：`mods/<模组>/definitions/stake.toml`（经 `createLoadMerged` 与默认层按对象深合并）。

```toml
[values]
affection = "affection"   # 必填：好感关系轴 ID（relationship.toml [axes]）
desire = "desire"         # 必填：情欲关系轴 ID

[thresholds]
affection = 40
desire = 40

[roles.spouse]
partner = true
exclusive = true
romantic = true

[roles.lover]
partner = true
exclusive = true
romantic = true

[roles.paramour]
romantic = true
sexual = true

[roles.fwb]
sexual = true
```

| 表/字段 | 类型 | 必填 | 默认层 | 说明 |
|---------|------|------|--------|------|
| `[values].affection` / `.desire` | string | ✅ | `"affection"` / `"desire"` | 读取哪两个关系轴 ID（须匹配 `^[A-Za-z][A-Za-z0-9_-]*$`） |
| `[thresholds].affection` / `.desire` | number 0-100 | ✅ | `40` | 阈值 `P` / `D` |
| `[roles.<角色ID>]` | 表 | — | — | 显式角色语义；表内只允许 `partner/exclusive/romantic/sexual` 布尔键 |

加载校验（`src/plugins/stake-system/load.ts`）：`values` 必须是合法轴 ID 字符串；阈值必须是 0-100 有限数字；`roles` 必须是表、规则条目必须是表、只允许四个布尔键，未知键/非布尔报错。按原始层先校验再合并，失败由 `definition-registry` 报错并阻止该定义加载。

## API

```typescript
ctx.api.call('stake', 'get', charId, targetId) // → StakeProfile
```

- 每次读取 `relationship.get(charId, targetId)`、`character.getSex`、`trait.get` 实时计算；返回新对象。
- `onEnable` 同时向 core `context-registry` 注册 `stake` 上下文提供者：`request.otherId` 非空时返回 `{ romantic, sexual, partner, exclusiveExpectation, investment, confidence }`，否则 `null`。评价系统通过 `evaluation.toml` 的 `context = { "stake.partner" = ... }` 按需读取，不硬依赖 stake。
- 不发出事件；依赖 API 在启用时已注册（`bindSync`，由 `plugin.toml` 的硬依赖保证顺序）。

## 与谁交互

- 读：`relationship.get`（四轴与 active 显式角色）、`character.getSex`、`trait.get`。
- 写：无。
- 消费方：`ntr-system` 调用 `stake.get`；`evaluation-system` 经 `stake` context provider 读取数值。
- 定义来源：`relationship.toml`（轴/角色）+ `stake.toml`（stake 语义与阈值）+ `trait.toml`/`bindings.toml`（性取向角色）。

## 限制

- 只支持两轴（好感/情欲）与四类角色布尔语义；`confidence`/`investment` 为简单启发式，未校准。
- 不校验 `values` 的轴 ID / `roles` 的键在 `relationship.toml` 是否存在；拼写错误表现为数值恒 0 / 角色不命中。
- agreement/consent/事件/个体值其余字段尚未接入 stake；`exclusiveExpectation` 仍只来自角色语义（不读取 agreement，见上）。
- 不交叉校验 `roles` 角色是否在关系定义中存在。

## 测试

`src/plugins/stake-system/stake-system.test.ts`：默认定义、伴侣/炮友/无角色公式、性取向因子缩放与角色下限不缩放、API 读取 `relationship.get` + 性别/取向、上下文提供者、非法 `roles`/未知字段拒绝。
