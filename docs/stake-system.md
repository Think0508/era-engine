# 关系 stake 推导系统（stake-system）

> 最后核对：2026-12-15 · `src/plugins/stake-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `stake` 命名空间。

## 是什么

`stake-system` 在**查询时**从一般关系（关系类型 + 好感/情欲数值）以及性取向（经 `trait.get(charId, 'same_sex_orientation')` 读取）推导某角色对目标角色的关系 stake 画像（`StakeProfile`），供 `ntr-system` 等系统消费。

- **只派生，不存储**：不写角色卡/实体，不建关系表、缓存或存档段，不发出事件；每次 `stake.get` 重新计算。
- 依赖 `character-system` 与 `trait-system`（`plugin.toml` 硬依赖 `^1.0.0`）；通过 `character.getRelations(charId, targetId)` 读取**有向**关系（角色 → 目标），通过 `character.getSex` 读取双方性别、通过 `trait.get(charId, 'same_sex_orientation')` 读取 charId 的性取向。
- `onLoad` 向 `definition-registry` 注册定义类型 `stake`（owner `stake-system`），加载 `stake.toml`；`onEnable` 注册 `stake` API。

## 数据模型（StakeProfile）

| 字段 | 类型/范围 | 含义 |
|------|-----------|------|
| `romantic` | number 0-100 | 浪漫 stake（关系语义与好感/情欲阈值共同推导） |
| `sexual` | number 0-100 | 性 stake（情欲阈值与关系语义推导） |
| `partner` | 0 \| 100 | 是否由关系类型声明为伴侣 |
| `exclusiveExpectation` | 0 \| 100 | 是否由关系类型声明排他期待 |
| `investment` | number 0-100 | 好感与情欲的均值（四舍五入；不受性取向因子缩放） |
| `confidence` | 0 / 60 / 80 / 100 | 该画像的证据置信度档位（不受性取向因子缩放） |
| `evidence` | string[] | 推导依据（关系类型、达到阈值的数值、性取向因子 < 100 时的 `orientation:<factor>`） |
| `relationTypes` | string[] | 命中的 `relation_types` 类型名（按定义顺序） |

## 推导公式

输入 `relations = character.getRelations(charId, targetId)`（有向 A→B）、`orientationFactor`（性取向因子，见下）；定义来自 `stake.toml`。

1. **数值读取**：`affection` 读取 `values.affection` 指定的键，`desire` 读取 `values.desire` 指定的键。仅有限数字有效，并钳制到 `0..100`；缺失/非数字/NaN/Infinity 按 `0` 处理。
2. **关系类型匹配**：遍历 `relation_types`；只要该类型名作为键存在于 `relations`（不检查档位值，值 `0`/`-1` 也算命中；键不存在则不命中），就加入 `relationTypes` 并累计对应布尔语义（任一命中即该语义为真）。
3. **性取向因子** `orientationFactor`：缺省 `100`；非有限数字按 `100`，并钳制到 `0..100`。`stake.get` 的计算方式：
   - `trait.get(charId, 'same_sex_orientation')` 返回 `null`（无 canonical 属性且未绑定）→ `100`；
   - `character.getSex(charId)` 或 `character.getSex(targetId)` 为 `0`（未知）→ `100`；
   - 双方同性别 → `orientation`；异性别 → `100 - orientation`。
   令 `F = orientationFactor / 100`（中性时为 `1`）。
4. 令 `P = thresholds.affection`、`D = thresholds.desire`，`A = affection`、`B = desire`：

| 输出 | 公式 |
|------|------|
| `bothThresholds` | `A >= P && B >= D` |
| `baseRomantic` | `bothThresholds ? round(((A + B) / 2) * F) : 0` |
| `baseSexual` | `B >= D ? round(B * F) : 0` |
| `romantic` | `clamp((romanticType \|\| partnerType) ? max(P, baseRomantic) : baseRomantic, 0, 100)` |
| `sexual` | `clamp(sexualType ? max(D, baseSexual) : baseSexual, 0, 100)` |
| `partner` | `partnerType ? 100 : 0` |
| `exclusiveExpectation` | `exclusiveType ? 100 : 0` |
| `investment` | `round((A + B) / 2)`（不乘 `F`） |
| `confidence` | 命中任意关系类型 → `100`；否则双阈值都达到 → `80`；否则仅一个阈值达到 → `60`；否则 `0` |
| `evidence` | 依次加入 `relation:<命中类型>`、`affection:<A>`（当 `A >= P`）、`desire:<B>`（当 `B >= D`）、`orientation:<factor>`（当 `factor < 100`） |

关键含义：

- 只有数值、没有关系类型时：`romantic > 0` 要求**好感与情欲同时**达到阈值；`sexual > 0` 只要求情欲达到阈值；两者都再乘 `F` 并四舍五入。
- `romanticType` 或 `partnerType` 为真时，`romantic` 下限为 `P`（即使双阈值未达到）；`sexualType` 为真时，`sexual` 下限为 `D`。**这些显式关系类型下限以及 `partner`/`exclusiveExpectation` 不受 `orientationFactor` 缩放**（例如 `partnerType` 且 `factor=0` 时仍为 `partner=100`、`romantic >= P`）。
- `same_sex_orientation` 的 `trait.get` 返回 `null`（无 canonical 属性且未绑定）或任一方性别未知 → 因子中性 `100`，不伪造性取向值。
- `partner` / `exclusiveExpectation` 只来自关系类型语义，不由数值单独产生。

示例（默认定义，`P = D = 40`；未特别注明时 `orientationFactor = 100`）：

| 输入关系 | 结果要点 |
|----------|----------|
| `好感度 50 / 情欲度 10 / 夫妻` | `partner=100`、`exclusiveExpectation=100`、`romantic=40`、`sexual=0`、`confidence=100` |
| `好感度 60 / 情欲度 70 / 炮友` | `sexual=70`、`partner=0`、`exclusiveExpectation=0` |
| `好感度 80 / 情欲度 10`（无关系类型） | `romantic=0`、`sexual=0`、`partner=0`、`confidence=60` |
| `好感度 70 / 情欲度 60`（无关系类型） | `romantic=65`、`sexual=60`、`confidence=80` |
| `好感度 70 / 情欲度 60`（无关系类型，`orientationFactor=50`） | `romantic=33`、`sexual=30`、`evidence` 含 `orientation:50` |
| `好感度 50 / 情欲度 10 / 夫妻`（`orientationFactor=0`） | `partner=100`、`romantic=40`（显式关系类型下限不受缩放） |

## 数据格式（stake.toml）

默认层：`src/plugins/stake-system/data/default/stake.toml`。mod 覆盖路径：`mods/<模组>/definitions/stake.toml`（经 `createLoadMerged` 与默认层按对象深合并；只写差分即可，`= null` 删除，合并规则见 `docs/mod-override.md`）。

```toml
# 数值名（角色关系表中的键名）
[values]
affection = "好感度"   # 必填：好感数值关系键
desire = "情欲度"      # 必填：情欲数值关系键

# 阈值（0-100）
[thresholds]
affection = 40         # 必填：好感阈值
desire = 40            # 必填：情欲阈值

# 关系类型语义（类型名应与 relations.toml 的 [types] 一致）
[relation_types."夫妻"]
partner = true         # → partner=100，并把 romantic 下限抬到 affection 阈值
exclusive = true       # → exclusiveExpectation=100
romantic = true        # → romantic 下限为 affection 阈值

[relation_types."恋人"]
partner = true
exclusive = true
romantic = true

[relation_types."情人"]
romantic = true
sexual = true          # → sexual 下限为 desire 阈值

[relation_types."炮友"]
sexual = true
```

字段与语义：

| 表/字段 | 类型 | 必填 | 默认层 | 说明 |
|---------|------|------|--------|------|
| `[values].affection` | string | ✅ | `"好感度"` | 作为好感数值读取的 `relations` 键名 |
| `[values].desire` | string | ✅ | `"情欲度"` | 作为情欲数值读取的 `relations` 键名 |
| `[thresholds].affection` | number 0-100 | ✅ | `40` | 好感阈值 `P` |
| `[thresholds].desire` | number 0-100 | ✅ | `40` | 情欲阈值 `D` |
| `[relation_types.<类型名>]` | 表 | — | — | 关系类型语义规则；表内只允许以下四个布尔键 |
| `partner` | boolean | — | `false` | 命中 → `partner=100`；并把 `romantic` 下限抬到 `P` |
| `exclusive` | boolean | — | `false` | 命中 → `exclusiveExpectation=100` |
| `romantic` | boolean | — | `false` | 命中 → `romantic` 下限为 `P` |
| `sexual` | boolean | — | `false` | 命中 → `sexual` 下限为 `D` |

加载校验（`src/plugins/stake-system/load.ts`，失败抛明确错误）：

- `[values]` 的 `affection`/`desire` 必须是字符串；`[thresholds]` 两项必须是 0-100 的有限数字。
- `relation_types` 必须是表（非对象/数组/标量报错）；每个规则条目必须是表（非对象报错）。
- 规则只允许 `partner`/`exclusive`/`romantic`/`sexual` 四个键，出现未知键报错；键值必须是布尔值。
- `relation_types` 先按原始层逐层校验再合并（避免标量/数组被 deepMerge 吞掉）；`[values]`/`[thresholds]` 在合并结果上校验。校验失败由 `definition-registry` 报错并阻止该定义加载。

## API

```typescript
ctx.api.call('stake', 'get', charId, targetId) // → StakeProfile
```

- 同步读取 `character.getRelations(charId, targetId)`、`character.getSex(charId/targetId)` 与 `trait.get(charId, 'same_sex_orientation')`，每次返回新的 `StakeProfile` 对象（不缓存、不写入）。
- 内部以 `{ orientationFactor }` 调用纯函数 `deriveStake(relations, defs, options)`；`orientationFactor` 缺省 `100`，非有限按 `100` 并钳制 `0..100`。
- 角色不存在、性取向读取为 `null`（无 canonical 属性且未绑定）或性别未知时：`getRelations` 返回 `{}`，所有数值字段 `0`、`confidence=0`、`evidence=[]`、`relationTypes=[]`；关系不存在但性取向因子 `< 100` 时，数值仍为 0，但 `evidence` 可含 `orientation:<factor>`。
- 不发出事件；依赖 `character` 与 `trait` API 在启用时已注册（`bindSync`，由 `plugin.toml` 的硬依赖保证顺序）。
- `onEnable` 同时向 core `context-registry` 注册 `stake` 上下文提供者：`request.otherId` 非空时返回 `{ romantic, sexual, partner, exclusiveExpectation, investment, confidence }`，否则 `null`。评价系统通过 `evaluation.toml` 的 `context = { "stake.partner" = ... }` 按需消费，不再硬依赖 stake-system（ADR-0039）。

## 与谁交互

- 读：`character-system` 的 `character.getRelations`、`character.getSex`（只读）。
- 读：`trait-system` 的 `trait.get(charId, 'same_sex_orientation')`（只读；无 canonical `attr` 且未绑定为 `null`，按中性因子处理）。
- 写：无（不修改关系、实体或存档）。
- 消费方：`ntr-system` 调用 `stake.get` 获取 stakeholder/bonded/卷入方画像（见 `docs/ntr-system.md`）；`evaluation-system` 经 core `context-registry` 的 `stake` 提供者读取数值上下文。
- 定义来源：`relations.toml`（关系类型/数值名） + `stake.toml`（stake 语义与阈值）+ `trait.toml`/`bindings.toml`（性取向语义角色；无 canonical `attr` 时可由 `attr` 或绑定提供，见 `docs/trait-system.md`）。

## Phase 2A 范围与限制

- **读取一般关系与好感/情欲，并接入性取向因子**（经 `trait.get(charId, 'same_sex_orientation')` 与 `character.getSex` 读取）；个体值其余字段、事件、评价/反应仍未接入。
- 性取向因子只缩放由好感/情欲推导的 base；显式关系类型下限（`P`/`D`）与 `partner`/`exclusiveExpectation` 不受缩放；`investment`/`confidence` 也不受缩放。
- 不存储、不缓存、不发事件、不写角色卡；不包含 NTR 判定语义（由 `ntr-system` 负责）。
- 关系类型按**键存在性**匹配，不检查三档值；数值 `0` 的关系键也会命中对应语义。
- 不交叉校验 `relation_types` 的键是否在 `relations.toml` 定义，也不校验 `values` 的键名是否存在；拼写错误表现为永不命中/数值恒为 `0`。
- 只支持两个数值维度（好感/情欲）与四类布尔语义；`confidence`/`investment` 为简单启发式，未校准。
- `getStakeDefinitions()` 在定义未加载时抛错（`stake 定义尚未加载（缺少 stake.toml）`）。

## 测试

`src/plugins/stake-system/stake-system.test.ts`：默认定义加载与公式用例（夫妻低数值仍 partner/排他、炮友、仅数值、双阈值）、性取向因子缩放与显式关系类型下限不受缩放、API 读取 `character.getRelations/getSex` 与 `trait.get`、非法 `relation_types`/规则/未知字段拒绝。

```bash
npx vitest run src/plugins/stake-system/stake-system.test.ts
```
