# ADR-0037：通用个体值（20 项）底层化 —— trait-system 默认属性 + canonical 角色属性

2026-12-15 决策；2026-12-25 增补通用个体值 `self_confidence`（自信心），合计 20 项（通用 16 + H 4）。
外部设计文档 `个体值字段：通用.md`（16 项）与 `个体值字段：H.md`（4 项）
列出 20 个个体值字段，它们是**全 mod 通用的角色底层个体值**，不是武侠 mod 专属内容。

## 背景

- 个体值表达角色的半永久性格底色（家境/智力/魅力/… 与 H 的坚定度/道德感/贞操观/羞耻心），
  由评价/回应/观察/stake 等系统按**语义角色**读取。
- 此前只有 3 项「人设属性」（坚定度/道德感/贞操观）落在 `h-core` 默认属性里；`trait-system`
  只有绑定接口，要求每个 mod 在 `[bindings.trait-system]` 手写角色 → 属性映射。
- 20 项本身不依赖任何世界观。让每个 mod 重复定义属性名并手写绑定，会把引擎通用基线变成
  mod 样板，且漏写/拼写错误表现为读取恒 `null` 的静默缺口。
- 这些属性也不适合塞进 core `ATTR`/`ATTR_CAPS`：core 只登记足够底层的原生结算属性（ADR-0013），
  个体值属于通用玩法默认数据，应归插件默认层（`src/plugins/`），由所有 mod 默认继承。

## 决策

### 1. 20 项默认属性归 trait-system

`src/plugins/trait-system/data/default/attributes.toml` 定义 20 项通用个体值属性，全部
`type = "number"`、`default = 50`、`category = "social"`、`display = true`、
`display_group = "个体值"`，所有 mod 默认继承（可 override）：

- 通用 16 项：`家境`、`智力`、`魅力`、`审美`、`好奇心`、`玩乐心`、`倒错度`、`自毁倾向`、
  `自信心`、`自尊心`、`变通程度`、`自制力`、`勇气`、`正义心`、`好动程度`、`观察力`；
- H 4 项：`坚定度`、`道德感`、`贞操观`、`羞耻心`。

软区间是作者约定、引擎不钳制存储：通用 16 项 `0..100`（`0` = 完全无此特质，`100` = 极强）；
H 4 项 `-100..100`（负值 = 性质反转，不是简单"更低"）。

### 2. 语义角色用 `attr` 记录 canonical 属性名

`src/plugins/trait-system/data/default/trait.toml` 定义 21 个语义角色（20 个体值 +
`same_sex_orientation`），每个角色 `{ min, max, attr? }`：

- `attr` 是可选的非空字符串，指向 canonical 属性名（如 `observation` → `"观察力"`）；
- 角色范围与 `attr` 全部是数据，插件代码只读 role/attr 字段，不硬编码中文属性名。

### 3. 读取优先级：显式绑定 > canonical 属性 > null

`trait.get(charId, role)`：

1. 未知角色 → 抛错 `trait: 未定义语义角色 '<role>'`；
2. 若 mod 在 `[bindings.trait-system]` 显式绑定了该 role → 读取绑定属性有效值（**绑定优先**；
   绑定属性缺失/角色缺失 → 返回 `null`，**不回退** canonical）；
3. 否则若角色定义有 `attr` → 读取角色实体上的 canonical 属性有效值（属性或角色缺失 → `null`）；
4. 否则 → `null`；
5. 读到的值按角色 `min..max` 钳制；非有限数字抛错。

### 4. h-core 不再定义 3 项人设属性

`h-core/data/default/attributes.toml` 移除原「人设」3 项（坚定度/道德感/贞操观）；这 3 项与新增的
`羞耻心` 一起统一由 trait-system 提供，避免属性 id 重复定义；显示分组由「人设」改为「个体值」。
`docs/archive/persona-attributes.md` 保留为 3 项的历史裁定记录。

### 5. `same_sex_orientation` 保持无默认属性

它不预设性取向数值：没有 `attr`、没有默认属性，mod 可定义属性并绑定，或在
`definitions/trait.toml` 给它补 `attr`；未接入时 `trait.get` 返回 `null`（消费方按中性处理）。

### 6. `羞耻心` 与 `羞耻` 是两个属性

`羞耻心`（social 个体值，`-100..100`，`trait.get` 角色 `shame`）与既有 parameter
`羞耻`（行动参数，默认 `0`、每日重置）不可合并；文档与测试专门区分。

## 被否方案

| 方案 | 否决理由 |
|------|----------|
| 20 项放 `mods/武侠/` 定义 | 其他 mod（哈利波特/仙侠…）也需要同一套个体值；通用基线不应绑定单一世界观，否则每个 mod 重复定义且无法共享默认 |
| 每个 mod 手写 `[bindings.trait-system]` 20 项 | 重复样板；漏写/拼写错误静默返回 `null`；开箱不可用 |
| 把 20 项塞进 core `ATTR`/`ATTR_CAPS` 逐项硬编码 | 违反「core 不认不通用属性名」澄清；个体值是玩法默认数据而非 core 结算常量，会让 core 维护膨胀的中文属性名表 |
| 要求 trait 角色必须显式绑定 | 默认角色无法开箱使用，所有 mod 都必须写绑定；canonical `attr` fallback 已足够 |
| 让 h-core 继续保留 3 项人设属性 | 与 20 项统一归属冲突；同一属性 id 在两个默认层重复定义 |

## 后果

- 所有 mod（不写 `bindings.trait-system`）默认获得 20 项个体值：角色加载即按默认 `50` 落位，
  条件路径 `character.{id}.{属性名}` 可登记/求值，`trait.get` / `trait.getAll` 直接可读。
- 角色卡用 `base = { "观察力" = 80, "羞耻心" = -30 }` 等覆盖初始值；`trait.get` 按角色范围钳制
  读取结果（如 `倒错度 = 200` 读出 `100`），但引擎不钳制存储。
- mod 仍可选择性写 `[bindings.trait-system]` 做重命名覆盖（如 `observation = "洞察力"`），或给
  `same_sex_orientation` / 自定义角色配置绑定或 `attr`。
- `h-core` 默认层不再提供 3 项人设属性；旧文档与 catalog 需同步（见 `docs/individual-value-system.md`）。
- 插件消费方保持语义角色不变：`observation-system` 读 `observation`、`evaluation`/`response`
  按规则读 `traits`、`stake-system` 读 `same_sex_orientation`；未接入的角色返回 `null` 不伪造数值。
- 风险：mod 若自行重新定义同名 20 项属性会覆盖默认（deepMerge），需保持语义/范围一致；
  `羞耻心` 与 `羞耻` 易混淆，已以文档与集成测试固定区分。

Status: accepted
