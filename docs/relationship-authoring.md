# 初始关系数据作者指南（含 AI 提示词）

> 权威数据结构见 [relationship-system.md](relationship-system.md)。本页只讲**怎么写**初始关系；角色卡本身不写 `relations` 字段。
> NTR 相关的角色卡倾向写法与场景中段初始状态提示词见 [ntr-authoring.md](ntr-authoring.md)；角色卡不写 NTR 状态/stake/知情/协议/标签。

## 目录

```
mods/<模组>/
├── definitions/relationship.toml     # 可选：覆盖显示名，新增轴/角色/指标/行为/约定类型/预设
└── relationships/
    ├── stances/<角色ID>.toml          # 该角色对别人的有向立场（好感/角色/明示合意）
    └── shared.toml                   # 成对共享指标、约定、可选的 mutual 声明
```

- 文件名 `<角色ID>.toml` 必须对应已加载的角色 ID；不存在的角色/目标是加载错误。
- 一个角色只写一张 stance 文件；文件里按目标分段。没有写到的目标 = 默认值/无角色/无明示合意（稀疏数据）。
- `shared.toml` 只写无序共享事实（`pairs`）、各方共同约定（`agreements`）和双向同值/同角色的简写（`mutual`）。
- 如需新增关系角色词汇，先在 `definitions/relationship.toml` 的 `[roles]` 定义，再在关系文件里引用。

## 角色 stance 文件

```toml
# mods/武侠/relationships/stances/cheng_lingsu.toml

[to.hufei]
preset = "crush"            # 可选：先套预设基线
affection = 85              # 显式数值覆盖预设
# desire / grudge / favor 都可直接写；favor 正=我欠对方、负=对方欠我
roles = ["lover"]           # 可选：显式角色 ID 列表（A 认定 B 是自己的某角色）
consents = { intercourse = "deny" }   # 可选：明示持续拒绝/允许
```

也可以用子表逐个写合意：`[to.hufei.consents]` 下写 `kiss = "allow"`（内联表与子表二选一，避免重复定义同一个键）。

字段规则：

- 顶层只允许 `[to.<目标ID>]`；每个目标段里除 `preset`、`roles`、`consents` 外，其余键都必须是已定义的关系轴 ID（默认 `affection/desire/grudge/favor`）。
- `preset` 是作者层缩写（默认见下），展开为轴值/角色；同段里显式轴值会覆盖预设的轴值，`roles` 合并去重。
- `roles` 是显式角色的**认定**：写 `spouse` 表示「这个角色认定对方是自己的配偶」；不自动镜像到对方文件。
- `consents` 的值只能是 `"allow"` 或 `"deny"`；这只表示长期明示立场，不表示某一次行为一定发生/不发生。
- 不要写自动标签、表白/拒绝标志、NTR 状态、stake、知情、历史事件：这些要么由查询派生，要么归事件/命题系统。
- 不想手动算数值时用预设；预设不合适的，直接写轴的明确数字（例如 `favor = 30` 表示欠对方恩义）。

默认预设（`relationship.toml` 中可改/可增）：

| 预设 | 展开 |
|------|------|
| `friendly` | `affection = 50` |
| `close` | `affection = 70` |
| `crush` | `affection = 80, desire = 40` |
| `deep_love` | `affection = 90, desire = 60` |
| `lover` | `affection = 75, desire = 60` + 角色 `lover` |
| `spouse` | `affection = 60, desire = 50` + 角色 `spouse` |
| `hostile` | `grudge = 60` |
| `enmity` | `grudge = 80` |
| `indebted` | `favor = 30`（我欠对方） |

> 预设是**初始状态基线**，不是关系类型；运行时不会保存 `crush` 这种名字。单恋/互有好感/仇人等「叫什么」由数值、显式角色和事件按需派生。

## shared.toml

```toml
# 成对共享事实（无序对一份；指标必须是 metrics 中定义的）
[[pairs]]
between = ["hufei", "cheng_lingsu"]
metrics = { met = 3, talk = 5 }

# 各方共同约定（terms 由创建方/领域规则解释）
[[agreements]]
type = "exclusive"
parties = ["hufei", "cheng_lingsu"]
terms = { scope = "both" }
since = 0
# id 可省略；显式写时全局唯一

# 双向简写：两侧 stance 都应用同一预设的轴值与角色（仅适合同向含义的预设）
[[mutual]]
between = ["hufei", "cheng_lingsu"]
preset = "spouse"
```

- `mutual` 先展开，随后角色文件里的显式值/角色覆盖或合并；需要不对称（只有一方认为是夫妻、只有一方有好感）时，不写 `mutual`，分别写两侧角色文件。
- `pairs` 同一对角色只能出现一次，多个指标合并写在同一个 `metrics` 里；计数指标必须是整数，一律 ≥ 0。
- `agreements` 至少两个不同角色；单方面期待/认为约好不写在这里（它不是共同约定）。
- `mutual` 只接受 `between`（恰好两个角色 ID）和 `preset`；同一个无序对只能写一次。

## 加载与报错

所有初始数据在 mod 加载（启动/新游戏重放）时由同一个 loader 解析并校验，任何错误都会带文件路径与原因，例如：

- `mods/x/relationships/stances/a.toml: [to.missing] 目标 引用了不存在的角色 'missing'（检查角色 ID / 是否已由角色卡加载）`
- `... [to.b].affection = 101 超出轴 'affection' 的范围 0..100`
- `... 含未知字段 'nope'（应为关系轴 ID、preset、roles 或 consents）`

不要依赖旧关系 v2 的 `character.relations` 写法；它已移除。

## AI 生成一段角色初始关系的提示词

把下面模板连同目标角色的设定/与其它角色的关系说明、以及 `definitions/relationship.toml` 中的角色/轴/预设列表一起发给 AI：

```text
你在为时代引擎（era-engine）写一个模组的“初始关系数据”。角色卡只写人设，不写 relations。
请根据下面的角色设定与人物关系描述，输出：
1) mods/<模组>/relationships/stances/<角色ID>.toml 的完整内容（只写这个角色 → 其他角色的有向立场）
2) 如果描述里有双方共同认可的关系或约定，再给出 shared.toml 的 [[mutual]] / [[agreements]] 片段；如果描述里有“双方共同经历的次数/事实”，给出 [[pairs]] 片段

必须遵守的规则：
- 角色文件格式：
  [to.<目标角色ID>]
  preset = "<可选，必须来自给定预设表>"
  <关系轴ID> = <数字>            # 只能写给定的关系轴 ID
  roles = ["<显式角色ID>", ...]  # 只能写给定的角色 ID；表示“这个角色认定对方是自己的某角色”，不要自动镜像
  consents = { <行为ID> = "allow" | "deny" }  # 只写明确、长期的立场；没有明确说明就不要写
- “单恋/暗恋/互有好感/好友/仇人/情敌/前任”等不是可写角色，不要造角色 ID；用数值（或预设）表达感受，关系状态由系统派生。
- 不要写 NTR 状态、stake、进度、知情、表白/拒绝标志、历史事件、条件表达式。历史事件和知情属于事件/命题系统，不属于这里。
- “夫妻/恋人/情人/炮友”等已定义角色可以写，但只有角色确实如此认定时才写；双方都认可时优先用 shared.toml 的 [[mutual]]，或分别写两侧。
- “是救命恩人/欠了人情”先用 favor（正=我欠对方）和/或 mod 定义的角色表达；不要编造未定义的角色名。
- 只输出 TOML，并在文件顶部用注释说明不确定/需要人工确认的条目。

输入：
- 角色 ID：<char_id>
- 角色设定：<...>
- 与其他角色的关系描述：<...>
- 已定义关系轴：affection(0-100), desire(0-100), grudge(0-100), favor(有符号: 正=我欠对方)
- 已定义角色：...
- 可用预设：...
- 已定义行为：...
```

生成后由模组的正常加载校验兜底；若报错，按错误中的文件、字段与提示修正。作者不需要写任何代码。
