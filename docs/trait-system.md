# 个体值与特质语义角色系统（trait-system）

> 最后核对：2026-12-25 · `src/plugins/trait-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `trait` 命名空间；个体值字段说明见 `docs/individual-value-system.md`。
> 决策记录：[ADR-0037](adr/0037-universal-individual-values.md)。

## 是什么

`trait-system` 有两部分职责：

1. **20 项通用个体值默认属性**：提供 `data/default/attributes.toml`（所有 mod 默认继承，见 `docs/individual-value-system.md`）。
2. **通用语义角色 → 角色属性有效值**的只读读取层：插件用稳定语义角色 id（如 `observation`、`shame`、`same_sex_orientation`）表达需求；
   `data/default/trait.toml` 的每个角色用可选 `attr` 指向 canonical 属性名（默认直连，无需 bindings），mod 仍可用
   `[bindings.trait-system]` 显式重命名覆盖。

- **不存角色数据**：不创建实体字段、不写存档、不缓存；每次读取实时查询角色属性有效值。
- **不定义玩法**：不规定角色如何成长、事件如何触发、评价如何计算；只提供带取值范围的语义角色与读取接口。
- **不硬编码中文属性名**：插件代码只出现语义角色 id；canonical 属性名是 `trait.toml` 数据里的 `attr` 字段。
- **无插件依赖**：`onLoad` 注册定义类型 `trait`（owner `trait-system`），加载 `trait.toml`；`onEnable` 注册 `trait` API。

## 默认属性（20 项通用个体值）

`src/plugins/trait-system/data/default/attributes.toml` 定义 20 项（通用 16 + H 4），全部
`type = "number"`、`default = 50`、`category = "social"`、`display = true`、`display_group = "个体值"`。
角色加载时经 `applyAttributeDefaults` 落位为默认 `50`，条件路径 `character.{id}.{属性名}` 声明即注册。
原 `h-core` 的 3 项人设属性（坚定度/道德感/贞操观）已迁入此处，`h-core` 不再定义。
完整字段表、语义与交互见 `docs/individual-value-system.md`。

## 数据格式（trait.toml）

默认层：`src/plugins/trait-system/data/default/trait.toml`。mod 覆盖路径：`mods/<模组>/definitions/trait.toml`
（经 `createLoadMerged` 与默认层按对象深合并；只写差分即可，合并规则见 `docs/mod-override.md`）。

```toml
[roles.observation]
min = 0
max = 100
attr = "观察力"          # 可选：canonical 属性名（默认直连角色属性有效值）

[roles.same_sex_orientation]
min = 0
max = 100                # 无 attr、无默认属性：mod 定义属性并绑定，或在此补 attr
```

`[roles.<id>]` 等价于内联表。校验（`src/plugins/trait-system/load.ts`）：

- 每个角色条目必须是表，`min`/`max` 必须是有限数字且 `min <= max`；否则加载报错
  `trait.toml: roles."<role>" 的 min/max 非法（需有限数字且 min <= max）`。
- 只允许 `min` / `max` / `attr` 三个字段；出现未知字段报错
  `trait.toml: roles."<role>" 含未知字段 '<key>'（仅允许 min/max/attr）`。
- `attr` 可省略；存在时必须是非空字符串（trim 后非空，加载时 trim），否则报错
  `trait.toml: roles."<role>" 的 attr 非法（需非空字符串）`。
- `getTraitDefinitions()` 在定义未加载时抛错 `trait 定义尚未加载（缺少 trait.toml）`。

## 默认角色表（21 个）

| 语义角色 | canonical `attr` | 范围 | 语义约定 |
|----------|------------------|------|----------|
| `family_background` | 家境 | 0..100 | 家境/经济处境；低穷高富 |
| `intelligence` | 智力 | 0..100 | 聪明智慧/思考力 |
| `charm` | 魅力 | 0..100 | 颜值容貌/吸引力 |
| `aesthetics` | 审美 | 0..100 | 审美/艺术能力 |
| `curiosity` | 好奇心 | 0..100 | 对性及性探索的好奇 |
| `playfulness` | 玩乐心 | 0..100 | 找乐子/玩火/挑逗倾向 |
| `perversion` | 倒错度 | 0..100 | 性倒错潜力与压抑程度 |
| `self_destruction` | 自毁倾向 | 0..100 | 自毁/自我悲剧化倾向 |
| `self_confidence` | 自信心 | 0..100 | 对自身能力/价值的自信程度 |
| `self_esteem` | 自尊心 | 0..100 | 自尊高低（双刃剑） |
| `flexibility` | 变通程度 | 0..100 | 灵活/不认死理；过高易妥协 |
| `self_control` | 自制力 | 0..100 | 抵御欲望沉溺的能力 |
| `courage` | 勇气 | 0..100 | 面对威胁/骚扰的反抗勇气 |
| `justice` | 正义心 | 0..100 | 遇不义是否阻止 |
| `activity` | 好动程度 | 0..100 | 四处走动/历险倾向 |
| `observation` | 观察力 | 0..100 | 观察/注意/直觉察觉细节 |
| `resolve` | 坚定度 | -100..100 | 坚定/易被说服；负值 = 自发软弱屈服 |
| `morality` | 道德感 | -100..100 | 遵循道德/性伦理；负值 = 以违背道德为乐 |
| `chastity` | 贞操观 | -100..100 | 重视贞操/性排他；负值 = 以违背贞操观为乐 |
| `shame` | 羞耻心 | -100..100 | H 方面羞耻心；负值 = 越羞耻越自在 |
| `same_sex_orientation` | —（无默认属性） | 0..100 | 同性倾向：0 = 完全异性吸引，100 = 完全同性吸引 |

> 软区间是作者约定，引擎不钳制存储；`trait.get` 按角色 `min..max` 钳制读取结果。
> `羞耻心`（social 个体值，`shame`）≠ `羞耻`（h-core `parameter` 行动参数），不可合并。

## 读取语义与优先级

`trait.get(charId, role)` 的求值顺序（`src/plugins/trait-system/index.ts`）：

1. 语义角色未定义 → 抛错 `trait: 未定义语义角色 '<role>'`（角色实体不存在不抛错，按后续规则返回 `null`）。
2. **显式绑定优先**：若 `bindingResolver.hasForPlugin('trait-system', role)` 为真，用
   `getForPlugin('trait-system', charId, role)` 读取绑定属性有效值；绑定属性缺失或角色不存在 →
   返回 `null`，**不回退** canonical 属性。
3. **canonical 属性回退**：否则若角色定义有 `attr`，读取 `entitySystem.get('character', charId)`；
   角色或属性不存在（`!hasEntityAttr`）→ 返回 `null`；存在则取 `getEntityAttr` 有效值
   （含 compute/派生 + 修正栈）。
4. 无绑定且无 `attr` → 返回 `null`（如默认 `same_sex_orientation`）。
5. 读到的值不是有限数字 → 抛错 `trait: 角色 '<charId>' 的 '<role>' 绑定值不是有限数字`（绑定读取）
   或 `trait: 角色 '<charId>' 的 '<role>' 属性值不是有限数字`（canonical 读取）。
6. 按角色 `min..max` 钳制后返回（如 `倒错度 = 200` 读出 `100`，`贞操观 = -150` 读出 `-100`）。

缺失一律返回 `null`，不伪造 `0` 或 `50`；条件路径 `character.{id}.{属性名}` 直接读属性有效值，
不经 `trait` 角色范围钳制。`trait-system` 没有写入 API，也不发事件/缓存。

## 绑定格式（bindings.toml，可选覆盖）

20 项通用个体值默认直连 canonical 属性，**不需要** `[bindings.trait-system]`。只有以下情况需要绑定：
重命名属性（如 mod 把观察力叫「洞察力」）、`same_sex_orientation`（无默认属性）、或自定义角色。

```toml
# mods/<模组>/bindings.toml — 可选
[bindings.trait-system]
observation = "洞察力"        # 显式绑定优先于 canonical 属性
same_sex_orientation = "同性倾向"
```

- 绑定属性须在 `definitions/attributes.toml` 或角色数据中存在；缺失时读取返回 `null`（不回退 canonical）。
- trait-system 没有 `required_attributes`，缺绑定不会在启动时报错；由消费方决定缺失回退语义
  （例如 `stake-system` 将缺失的性取向视为中性因子 `100`）。
- 插件不校验 `attr` 或绑定属性是否已定义，拼写错误表现为读取恒为 `null`。

## API

```typescript
ctx.api.call('trait', 'get', charId, role) // → number | null
ctx.api.call('trait', 'listRoles')         // → string[]
ctx.api.call('trait', 'getAll', charId)    // → Record<string, number | null>
```

- `get(charId, role)`：按上节优先级读取并钳制到角色 `min..max`；缺失返回 `null`；未知角色或非有限值抛错。
- `listRoles()`：返回当前合并后已定义的全部语义角色 id 列表（默认 21 个）。
- `getAll(charId)`：返回 `{ [role]: number | null }`，覆盖全部已定义角色；单个角色取值语义与 `get` 相同；
  任一角色读到非法值时抛错。
- 全部同步、只读：不发事件、不写实体/存档、不缓存。

## `same_sex_orientation` 的语义约定

- 约定范围 `0..100`：`0` 表示完全异性吸引，`100` 表示完全同性吸引，越高同性吸引越强（mod 覆盖角色范围时应保持 0..100）。
- 无默认属性/默认 `attr`：mod 可定义属性（如「同性倾向」）并在 `[bindings.trait-system]` 绑定，或在 `trait.toml` 给该角色补 `attr`；未接入时返回 `null`。
- `stake-system` 用它计算 `orientationFactor`：
  - `trait.get(charId, 'same_sex_orientation')` 为 `null`，或任一方 `character.getSex` 为 `0`（未知）→ 因子 `100`（中性，不缩放）；
  - 同性别 → 因子 = 该角色性取向值；
  - 异性别 → 因子 = `100 - 该角色性取向值`。
- 该因子只缩放 `stake-system` 中由好感/情欲数值推导的 base stake；显式关系类型给出的下限不受缩放。详见 `docs/stake-system.md`。

## 范围与限制

- 当前范围（Phase 2C）：20 项通用个体值默认属性 + 21 个语义角色的 `attr` canonical 映射 + 绑定可选覆盖。
- 不存角色数据、不提供写入 API、不把既有属性自动迁移到角色卡（由 mod 角色数据写 `base` 覆盖）。
- 消费方：`stake-system` 读 `same_sex_orientation`；`observation-system` 读 `observation`；`evaluation-system` / `response-system` 按各自规则 `traits` 读取语义角色；其余个体值的玩法接入由后续规则/内容层按需使用。
- 新语义角色可由 mod 在 `trait.toml` 增补（可带 `attr` 或靠绑定），但只有调用方知道角色 id 的系统才会消费它；调用未定义角色会抛错。

## 测试

- `src/plugins/trait-system/trait-system.test.ts`：绑定读取/优先级/绑定属性缺失不回退、canonical 回退与范围钳制、缺失返回 `null`、未知角色与非有限值抛错、`attr` 校验/未知字段拒绝、21 个默认角色表。
- `src/plugins/trait-system/individual-values.test.ts`：真实 `bootTestPlugins('test-mod')` 集成——20 项属性进入 `mod.attributes`、默认 50 落位、条件路径求值、无绑定 `trait.get`/`getAll`、角色 `base` 覆盖与钳制、无默认属性角色返回 `null`；另以 `src/plugins/h-core/persona-attributes.test.ts` 回归原 3 项管线。

```bash
npx vitest run src/plugins/trait-system/trait-system.test.ts src/plugins/trait-system/individual-values.test.ts src/plugins/h-core/persona-attributes.test.ts
```
