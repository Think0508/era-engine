# 绑定系统 — bindings

> 插件说 `hp`，mod 说 `体力`——bindings 是两者之间的翻译层。

---

## 什么时候需要

**插件在 `plugin.toml` 中声明了 `required_attributes`，或 mod 改写了 trait-system 的 canonical 属性名、或使用无 canonical `attr` 的语义角色时，需要写 `bindings.toml`。**

`trait-system` 的 19 项通用个体值默认已直连 canonical 属性（`家境/智力/…/羞耻心` 等），**不需要绑定**；只在**重命名**属性（如 mod 把观察力叫「洞察力」）、或使用**没有 canonical `attr` 的角色**（如默认 `same_sex_orientation`）时才写 `[bindings.trait-system]`。自定义角色只要在 `trait.toml` 写了 `attr`，同样**不需要**绑定。
大多数引擎插件（h-core 等）直接引用 `ATTR` 常量中的中文属性名，**不走绑定系统**。
用这些插件的 mod **默认不需要写 `bindings.toml`**。

## 什么时候才写

### 场景 1：插件声明了 required_attributes

```toml
# combat-base/plugin.toml
[required_attributes]
hp = { type = "number", description = "生命值" }
mp = { type = "number", description = "内力值" }
```

你的 mod 不叫 `hp`，叫 `"气血"`：

```toml
# bindings.toml
[bindings.combat-base]
hp = "气血"
mp = "内力"
```

### 场景 2：你想统一改一批属性名

H 插件硬编码了 `ATTR.HP`（`'体力'`），但你全 mod 叫 `"气血"`。你想让所有走 bindings 的插件自动翻译：

```toml
[bindings.combat-base]
hp = "气血"
mp = "内力"
```

### 场景 3：trait-system 重命名/扩展（可选；19 项个体值默认不需要）

`trait-system` 不声明必绑属性。19 项通用个体值（家境/智力/…/羞耻心）默认直连 canonical 属性，
**无需 `[bindings.trait-system]`**。只有以下情况才写绑定：

- 重命名：mod 改了属性名（如观察力叫「洞察力」）→ `observation = "洞察力"`，显式绑定优先于 canonical；
- 无 canonical 属性的角色：如 `same_sex_orientation`（无默认属性）→ 绑定到 mod 定义的属性；
- 自定义角色：mod 在 `trait.toml` 增补的角色可写 `attr` 或走绑定。

```toml
# bindings.toml — 可选
[bindings.trait-system]
observation = "洞察力"
same_sex_orientation = "同性倾向"
```

无 canonical 且未绑定的角色通过 `trait.get` 返回 `null`（不报错、不伪造默认值）；绑定键存在但绑定属性缺失也返回 `null`（不回退 canonical）。说明见 `docs/trait-system.md` 与 `docs/individual-value-system.md`。

## 不写 bindings.toml 时

插件直接通过 `ATTR` 常量引用中文属性名。属性定义在 `attributes.toml` 中，
角色数据在 `templates/` 和 `roster.toml` 中。这时不需要 bindings 层介入。
`trait-system` 的 19 项通用个体值也走这条路径：角色 `attr` 直接指向默认属性，无需绑定。

## bindings 与 override 的区别

| | bindings | override |
|--|----------|----------|
| 解决什么问题 | 插件说 A，mod 说 B，翻译 | 同一份数据有多层来源，谁优先 |
| 文件 | `bindings.toml` | 多层数据源（plugin default → mod plugin → mod definitions）|
| 范围 | `required_attributes` 与 trait 语义角色（可选覆盖） | 所有定义数据 |
| 不改名时需要 | ❌ | ✅ 默认就需要 |

详见 `docs/mod-override.md`。
