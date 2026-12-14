# 特质语义绑定系统（trait-system）

> 最后核对：2026-12-15 · `src/plugins/trait-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `trait` 命名空间。

## 是什么

`trait-system` 是「通用语义角色 → mod 实际属性」的只读绑定层：插件用稳定的语义角色 id（如 `same_sex_orientation`、`shame`）表达「需要某种角色特质」，mod 在 `bindings.toml` 里把角色 id 绑到自己的属性名。

- **不存角色数据**：不创建实体字段、不写存档、不缓存；每次读取实时查询角色属性有效值。
- **不定义玩法**：不规定角色如何成长、事件如何触发、评价如何计算；只提供带取值范围的语义角色与读取接口。
- **不硬编码中文属性名**：插件代码只出现语义角色 id；实际属性名来自 mod 的 `[bindings.trait-system]`。
- **无插件依赖**：`onLoad` 向 `definition-registry` 注册定义类型 `trait`（owner `trait-system`），加载 `trait.toml`；`onEnable` 注册 `trait` API。

## 数据格式（trait.toml）

默认层：`src/plugins/trait-system/data/default/trait.toml`。mod 覆盖路径：`mods/<模组>/definitions/trait.toml`（经 `createLoadMerged` 与默认层按对象深合并；只写差分即可，合并规则见 `docs/mod-override.md`）。

```toml
[roles.same_sex_orientation]
min = 0
max = 100

[roles.shame]
min = -100
max = 100
```

`[roles.<id>]` 等价于 `{ min = ..., max = ... }` 内联表。校验（`src/plugins/trait-system/load.ts`）：

- 每个角色条目必须是表，`min`/`max` 必须是有限数字，且 `min <= max`；否则加载报错
  `trait.toml: roles."<role>" 的 min/max 非法（需有限数字且 min <= max）`。
- `getTraitDefinitions()` 在定义未加载时抛错（`trait 定义尚未加载（缺少 trait.toml）`）。

默认角色（mod 可覆盖范围或增补新角色）：

| 语义角色 | 范围 | 语义约定 |
|----------|------|----------|
| `same_sex_orientation` | 0..100 | 同性倾向：越高同性吸引越强；`0` = 完全异性吸引，`100` = 完全同性吸引 |
| `perversion` | 0..100 | 倒错度 |
| `shame` | -100..100 | 羞耻心 |
| `self_esteem` | 0..100 | 自尊心 |
| `resolve` | -100..100 | 坚定度 |
| `morality` | -100..100 | 道德感 |
| `chastity` | -100..100 | 贞操观 |
| `self_control` | 0..100 | 自制力 |
| `observation` | 0..100 | 观察力 |
| `playfulness` | 0..100 | 玩乐心 |
| `self_destruction` | 0..100 | 自毁倾向 |

## 绑定格式（bindings.toml）

角色 id → mod 实际属性名（属性须在 `definitions/attributes.toml` 或角色数据中存在）：

```toml
# mods/<模组>/bindings.toml
[bindings.trait-system]
same_sex_orientation = "同性倾向"
shame = "羞耻心"
```

- 读取走 `bindingResolver.getForPlugin('trait-system', charId, role)` —— 只查本插件的映射，读取角色属性**有效值**（基础值 + 派生 + 修正栈）。
- **未绑定 / 属性不存在 / 角色不存在 → 返回 `null`**，不伪造 `0` 或 `50` 当作确定事实。
- trait-system 没有 `required_attributes`，缺绑定不会在启动时报错；由消费方决定缺失时的回退语义（例如 `stake-system` 将缺失的性取向视为中性因子 `100`）。
- 绑定值不是有限数字 → 抛错 `trait: 角色 '<charId>' 的 '<role>' 绑定值不是有限数字`。
- 未知语义角色 → 抛错 `trait: 未定义语义角色 '<role>'`。

## API

```typescript
ctx.api.call('trait', 'get', charId, role) // → number | null
ctx.api.call('trait', 'listRoles')         // → string[]
ctx.api.call('trait', 'getAll', charId)    // → Record<string, number | null>
```

- `get(charId, role)`：读取语义角色对应属性值，并钳制到该角色的 `min..max`；未绑定/无此属性/角色不存在返回 `null`；未知角色或绑定的值不是有限数字抛错。
- `listRoles()`：返回当前合并后已定义的全部语义角色 id 列表。
- `getAll(charId)`：返回 `{ [role]: number | null }`，覆盖全部已定义角色；单个角色的取值语义与 `get` 相同（未绑定为 `null`）。任一已绑定角色的值非法时抛错。
- 全部同步、只读：不发事件、不写实体/存档、不缓存。

## `same_sex_orientation` 的语义约定

- 约定范围 `0..100`：`0` 表示完全异性吸引，`100` 表示完全同性吸引，越高同性吸引越强（mod 覆盖角色范围时应保持 0..100）。
- `stake-system` 用它计算 `orientationFactor`：
  - `trait.get(charId, 'same_sex_orientation')` 为 `null`（未绑定），或任一方 `character.getSex` 为 `0`（未知）→ 因子 `100`（中性，不缩放）；
  - 同性别 → 因子 = 该角色性取向值；
  - 异性别 → 因子 = `100 - 该角色性取向值`。
- 该因子只缩放 `stake-system` 中由好感/情欲数值推导的 base stake；显式关系类型给出的下限不受缩放。详见 `docs/stake-system.md`。

## Phase 2A 范围与限制

- 本阶段只建立**绑定接口**与 **`stake-system` 性取向缩放**；个体值完整字段、事件、评价/反应仍未实现。
- 不存角色数据、不提供写入 API、不自动把既有属性映射到角色（必须由 mod 显式绑定）。
- 插件不校验绑定属性是否已在 `attributes.toml` 定义；拼写错误表现为读取恒为 `null`。
- 新语义角色可由 mod 在 `trait.toml` 增补，但只有调用方知道角色 id 的系统才会消费它；调用未定义角色会抛错。

## 测试

`src/plugins/trait-system/trait-system.test.ts`：绑定读取与范围钳制、未绑定返回 `null`、未知角色/非数字绑定值抛错、`listRoles` 包含默认角色。

```bash
npx vitest run src/plugins/trait-system/trait-system.test.ts
```
