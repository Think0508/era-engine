# 通用个体值（individual values）

> 最后核对：2026-12-25 · `src/plugins/trait-system/data/default/attributes.toml`、`trait.toml`、`src/plugins/trait-system/index.ts`
> 决策记录：[ADR-0037](adr/0037-universal-individual-values.md)；语义角色/API/优先级细节见 `docs/trait-system.md`，API 速查见 `docs/plugin-author-guide.md`。

## 是什么

个体值是角色半永久性的性格底色与倾向：20 项**引擎通用底层属性**（外部设计文档 `个体值字段：通用.md` 16 项 + `个体值字段：H.md` 4 项），所有 mod 默认继承，**不是武侠专属**，也不需要每个 mod 写绑定。

- 归属：`trait-system` 默认层拥有 20 项属性定义与 21 个语义角色（20 个体值 + `same_sex_orientation`）。
- 属性定义 `category = "social"`，默认值落位在 `entity.social.*`（默认 `50`）；条件路径 `character.{id}.{属性名}` 声明即注册。
- 读取统一走语义角色：`ctx.api.call('trait', 'get', charId, role)`；默认直连 canonical 属性，不需要 `bindings.trait-system`。
- 引擎不存额外状态、不写角色卡、不发事件；软区间只是作者约定，**不钳制存储**。

## 20 项字段

| 属性名 | role id | 范围 | 默认 | 语义简述 |
|--------|---------|------|------|----------|
| 家境 | `family_background` | 0..100 | 50 | 按成长经历与当前经济处境算；低 = 穷，高 = 富（不按家族历史地位） |
| 智力 | `intelligence` | 0..100 | 50 | 聪明智慧、受教育与思考能力；低易被忽悠，高易识破 |
| 魅力 | `charm` | 0..100 | 50 | 颜值容貌与吸引力 |
| 审美 | `aesthetics` | 0..100 | 50 | 审美/艺术能力（副职、艺术类互动） |
| 好奇心 | `curiosity` | 0..100 | 50 | 对性及性探索的好奇程度，易被引诱试探 |
| 玩乐心 | `playfulness` | 0..100 | 50 | 喜欢找乐子/玩火、挑逗挑衅的倾向 |
| 倒错度 | `perversion` | 0..100 | 50 | 潜在性倒错与心理压抑程度；高者接触触发后冲击强 |
| 自毁倾向 | `self_destruction` | 0..100 | 50 | 潜意识走向自毁/自我悲剧化、自我贬低的倾向 |
| 自信心 | `self_confidence` | 0..100 | 50 | 对自身能力/价值的自信程度；高值敢应对、自信到狂妄，低值易自我怀疑 |
| 自尊心 | `self_esteem` | 0..100 | 50 | 自尊高低；双刃剑（高自尊难低头也可被挤兑） |
| 变通程度 | `flexibility` | 0..100 | 50 | 思想灵活、不认死理；过高易妥协松口 |
| 自制力 | `self_control` | 0..100 | 50 | 抵御欲望、避免沉溺的能力 |
| 勇气 | `courage` | 0..100 | 50 | 面对威胁/骚扰时站出来反抗的勇气 |
| 正义心 | `justice` | 0..100 | 50 | 遇到不义/骚扰时是否阻止 |
| 好动程度 | `activity` | 0..100 | 50 | 爱不爱四处走动（移动/寻路倾向） |
| 观察力 | `observation` | 0..100 | 50 | 观察注意与直觉察觉细节；用于 `perceiveCue` 等察觉判定 |
| 坚定度 | `resolve` | -100..100 | 50 | 坚强/坚定、是否易被说服动摇；负值 = 自发软弱屈服（性质反转） |
| 道德感 | `morality` | -100..100 | 50 | 遵循道德/性伦理的程度；负值 = 以违背道德/性伦理为乐 |
| 贞操观 | `chastity` | -100..100 | 50 | 对贞操/性排他的重视；负值 = 以违背贞操观为乐 |
| 羞耻心 | `shame` | -100..100 | 50 | H 方面羞耻心；负值 = 越羞耻越自在、以羞耻为乐 |

> 第 21 个默认角色 `same_sex_orientation`（同性倾向，0..100）**不属于 20 项**：没有默认属性，由 mod 定义属性并绑定或在 `trait.toml` 补 `attr`；见 `docs/trait-system.md`。
> `羞耻心`（个体值，social，默认 50，-100..100）≠ `羞耻`（h-core `parameter` 行动参数，默认 0，每日重置），不可合并。

## 刻度约定

- **默认 50 = 常人中性**；作者按阈值自行判定（如 `>= 75` 有该特质、`< 30` 缺乏）。
- 通用 16 项软区间 `0..100`：`0` = 完全无此特质，`100` = 极强/化身级别。
- H 4 项软区间 `-100..100`：`0..100` 为正向程度；**负值不是"更低"，而是性质反转**（正向的完全反面），运行时/叙事应作质变处理，不是平滑滑过零。
- 引擎**不钳制存储**（`base` / `social` 里可写入区间外数值）；`trait.get` 读取时按角色 `min..max` 钳制。条件路径直接读属性有效值，不经角色范围钳制。
- 单次事件不直接改个体值；长期漂移规则由内容/规则层决定，引擎不内置。
- `trait.sample()` 的相关结构（`trait-copula.toml`）目前基于 19 项统计；新增的 `自信心` 尚无统计边际，采样时按角色区间中点 `50` 取值。

## 数据怎么写

默认属性已由 `trait-system` 默认层提供；mod **不需要重新定义 20 项**（如确需覆盖属性定义，会按 deepMerge 覆盖默认层，应保持语义/范围一致）。角色卡在 `base = {...}` 写初始覆盖（落位默认值在 `entity.social`，读取跨命名空间且 `base` 覆盖优先）：

```toml
# characters/named/<id>/base.toml / roster 条目 / 模板（templates/character/）
base = { "观察力" = 80, "羞耻心" = -30, "家境" = 20 }
# 未写的 20 项角色加载时按 default=50 自动落位（entity.social，applyAttributeDefaults）
# npc.toml 路人在 [[spawns]].overrides 内写同样的 base 结构
```

- 模板继承、roster/named 覆盖链与普通属性相同（见 `docs/attributes-system.md`）。
- 条件直接引用属性名：`character.令狐冲.观察力 >= 75`、`character.令狐冲.道德感 == -60`（条件引擎支持负数字面量）。
- 角色需要替代属性名时（如改名"洞察力"），在 mod `bindings.toml` 写 `[bindings.trait-system] observation = "洞察力"` 做显式覆盖；或修改/覆盖角色定义的 `attr`。

## 怎么读

```typescript
ctx.api.call('trait', 'get', charId, role)   // → number | null
ctx.api.call('trait', 'getAll', charId)      // → Record<string, number | null>
ctx.api.call('trait', 'listRoles')           // → string[]
```

优先级与语义（详见 `docs/trait-system.md`）：

1. `[bindings.trait-system]` 显式绑定优先；绑定属性缺失/角色不存在 → `null`（**不回退** canonical）。
2. 否则用角色 `attr` 读取 canonical 属性**有效值**（含 compute/修正）；属性或角色缺失 → `null`（不伪造 0/50）。
3. 无 canonical 且无绑定 → `null`（`same_sex_orientation` 默认如此）。
4. 读取值钳制到角色 `min..max`；非有限数字/未知角色抛错。
5. 全部同步只读：无写入 API、不发事件、不缓存；写值走属性系统（`setEntityAttr` / `settlement.applyChange` / `set_attribute` effect）。

## 与各系统交互

- **属性系统**：20 项是普通 `social` 属性，走属性有效值管线（`attribute_mods`/修正/条件路径）。见 `docs/attributes-system.md`。
- **relationship-system**：关系记录（四轴数值/显式角色/约定/合意）本身不读取个体值；只有 `stake-system` 读取 `same_sex_orientation` 计算性取向因子。
- **evaluation-system**：`evaluation.toml` 的 `traits = { role = 权重 }` 经 `trait.get` 乘原始值；`null` 计缺失且贡献 0。
- **response-system**：行动家族 `traits` 同理读取语义角色并参与 score/evidence。
- **stake-system**：当前只读 `same_sex_orientation` 计算 `orientationFactor`；`null`（无默认属性/未绑定）按中性 `100` 处理。其余个体值尚未接入 stake 推导。
- **observation-system**：`perceiveCue` 读 `observation`；`null` 视为无观察特质不建立命题，`margin = observation - difficulty` 决定 `suspect`/`believe`。
- **trait-system**：拥有默认属性 + 语义角色定义/读取接口；不定义玩法、不存角色数据。

## 相关文档

- `docs/trait-system.md` — 21 个语义角色表、`attr` 校验、绑定优先级、错误语义
- `docs/attributes-system.md` — 属性定义/有效值/绑定全链路
- `docs/bindings.md` — 何时需要 bindings（个体值默认不需要）
- `docs/archive/persona-attributes.md` — 原 3 项人设属性的历史裁定记录
- `docs/adr/0037-universal-individual-values.md` — 为什么个体值归 trait-system 默认层
