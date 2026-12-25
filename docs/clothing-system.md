# 服装系统手册（clothing-system）

> 最后核对：2026-12-26 · `src/plugins/clothing-system/`

## 一、是什么

通用服装框架：样式库定义“标准衣服”，落地为带材质/厚度/合体度/耐久/湿润的部件实例；部件按固定槽位与数值层序穿在角色身上；每个部位按从外到内的层序合成直接可见度、轮廓度、暴露度；全身再汇总为可见正经值、真实色情值、真实反差、可见色情值、可见反差。

它已替换旧的 equipment 服装槽（胸罩/内裤/上下装/外套/袜鞋/饰品）。`equipment` 现在只承载非服装装备（武器、护腕等）。

## 二、数据怎么写

### 2.1 部位 `clothing-regions.toml`

```toml
[regions.chest]
name = "胸部"
exposure = true        # 算暴露度
silhouette = true      # 算轮廓度（只有 胸部/乳头/三角区前/三角区后/小穴）
weight = 1.0           # 汇总权重
# parent = "upper_body"  # 仅分组展示，不传播覆盖
# h_parts = ["breast"]   # 可选：映射 h-core 部位 key，不产生代码依赖
```

`silhouette = true` 只允许出现在 `chest` / `nipple` / `groin_front` / `groin_back` / `vulva`，以及男性的 `penis`（隆起本身就是显形）。大部位不自动覆盖小部位，样式必须显式列出。

### 2.2 材质 `clothing-materials.toml`

```toml
[materials."纯棉"]
name = "纯棉"
transparency = 0.05            # 加到整体透明度（可为负）
silhouette = -0.05            # 加到整体轮廓度（可为负 = 更不显形）
thickness_transparency = -0.2 # 厚度 → 透明度（材质系数）
thickness_silhouette = -0.15  # 厚度 → 轮廓度（刚性材质为负，贴身为正）
wet_transparency = 0.25       # 湿润额外透明度系数
durability_factor = 1.0
```

### 2.3 样式 `clothing-styles/*.toml`

```toml
[styles."蕾丝文胸"]
name = "蕾丝文胸"
category = "underwear_top"     # 见 §四
gender = "female"              # male | female | unisex
materials = ["纯棉", "丝绸", "蕾丝"] # 省略 = 不限
serious = 35                   # 0-100，额定且固定
erotic = 55                    # 0-100，额定，随后被透明度/轮廓度修正
transparency = 0.35           # 0-1
silhouette = 0.60             # 0-1
tags = ["bra", "sexy"]

[styles."蕾丝文胸".cover.chest]
coverage = 0.9                # 缺省 1.0
# transparency = 0.2         # 可选：绝对覆盖整体值
# silhouette = 0.8
# layer = 20                 # 可选：该部位单独层序
```

样式自带材质时写 `fixed_material = "牛仔"`（如牛仔丁字裤、皮鞋、金属流苏）：部件创建时自动采用该材质，并拒绝指定其他材质。`materials` 白名单与 `fixed_material` 同时存在时必须包含它。

**语义（内容作者必读）**

- `serious` 正经值：衣服本身多纯洁/正式（高中校服高，情趣内衣低）。
- `erotic` 色情值：**同种类内、主观感受上的“下流”程度**，不是露出度。泳装露出高但不令人联想到猥亵；乳贴被当作内衣时则很下流。
- `transparency` / `silhouette`：**不考虑材质时**，这种衣服天然的透明 / 凸显轮廓程度。材质只是修正，不改变样式的额定语义。

装饰可预设层：

```toml
[styles."珍珠项链"]
category = "decoration"
gender = "unisex"
serious = 55
erotic = 15
transparency = 0
silhouette = 0
default_layer = 85            # 不写 = 贴肉层 0
placeable_on = ["neck"]       # 可放置部位；多部位时 createPart 必须指定 placement
# text_template = "值 {value}" # 动态文字：getDecorationText(partId, { value = 3 })
```

装饰部件带 `placement`（放置部位），由 `createPart` 的 `placement` 指定；装饰没有 `cover`，不参与部位暴露，只参与汇总与文字展示。

### 2.4 调参 `clothing-tuning.toml`

所有公式系数在数据里：`shape_weight`、`fit_silhouette`、`erotic_*`、`erotic_aggregate`（`average` | `soft_or`）、`secondary_visual_weight`。材质/厚度/湿润相关的系数在材质库（每个材质自己的 `thickness_*` / `wet_transparency`）。

### 2.5 初始服装

```toml
starting_clothing = [{ style = "布衣", material = "纯棉" }, { style = "长裤", material = "纯棉" }]
```

clothing-system 在 onEnable 扫描角色；该角色已有 worn/wardrobe/stashed 时跳过（幂等）。

## 三、怎么用

- **API**：见 `docs/plugin-author-guide.md` 的 clothing-system 段（`getRegionState` / `getOutfitSummary` / `createPart` / `wear` / `takeOff` / `stashFiltered` / `unstashAll` / `listStyles({ category?, gender?, tag?, material? })` …）。
- **条件路径**：
  - `clothing.{id}.region.{region}.visibility | silhouette | exposure`
  - `clothing.{id}.outfit.visible_serious | true_erotic | true_contrast | visible_erotic | visible_contrast`
  - `{id}` 可写角色 ID 或 `selected`。
- **前提**：`CLOTHING_NUDE`、`CLOTHING_UNDERWEAR_TOP/BOTTOM/FULL`、`CLOTHING_OUTER_TOP/BOTTOM/FULL`、`CLOTHING_COAT`、`CLOTHING_SOCKS`、`CLOTHING_SHOES`、`CLOTHING_HAS_DECORATION`、`CLOTHING_SKIRT/SWIM/SEXY/KIMONO/CHILDISH`、`CHEST_EXPOSED`、`CROTCH_EXPOSED`、`ANUS_EXPOSED`。
- **效果**：`clothing_wear`、`clothing_take_off`、`clothing_take_off_all`、`clothing_wear_all`。
- **事件**：`clothing:part_worn`、`clothing:part_removed`、`clothing:changed`。
- **装饰文字**：`getDecorationText(partId, vars)` 渲染 `text_template`（如 `"插入 {value} 次"`）。
- **风格偏好**：`getAxes` / `getPreferences` / `setPreferences` / `derivePreferences` / `derivePreferenceProfile` / `getLinearModel` / `getLinearFeatureValues` / `scoreStyle` / `rankStyles` / `suggestStyle` / `getStickiness` / `setStickiness`（见 plugin-author-guide）。

## 四、槽位与层序

| category | 槽位 | 默认层 |
|----------|------|--------|
| `underwear_top` 内衣·上 | underwear_top | 20 |
| `underwear_bottom` 内衣·下 | underwear_bottom | 20 |
| `underwear_full` 内衣·组合 | 上 + 下 | 20 |
| `outer_top` 外衣·上 | outer_top | 50 |
| `outer_bottom` 外衣·下 | outer_bottom | 50 |
| `outer_full` 外衣·组合 | 上 + 下 | 50 |
| `coat` 外套 | coat | 80 |
| `socks` 袜 | socks | 10 |
| `shoes` 鞋 | shoes | 90 |
| `decoration` 装饰 | decoration（多件） | 0（可指定） |

- 普通槽每槽 1 件；组合款占上下两槽并与同层上下装互斥。
- 装饰不限件数，层序任意（0-100），同层按穿着顺序稳定排序。
- 层序数值越大越外；`cover.layer` 可覆盖单个部位的层序。

## 五、数值与公式

数值尺度：正经/色情/耐久/合体度 `0-100`；覆盖度/透明度/轮廓度/厚度/湿润 `0-1`。

**单件有效参数（统一规则）**

```
透明度修正 = 材质透明度 + 厚度 × 材质厚度透明系数 + 湿润 × 材质湿润系数
轮廓度修正 = 材质轮廓度 + 厚度 × 材质厚度轮廓系数 + (合体度/100 − 0.5) × 合体系数

T = clamp01(样式透明度 + 透明度修正)
S = clamp01(样式轮廓度 + 轮廓度修正)
色情 = clamp(额定色情 + k×(T−参考) + k×(S−参考), 0, 100)
```

- 样式值是基准；`cover` 的部位值是“样式在该部位的值”，材质修正仍叠加在它上面。
- 湿润**只**影响透明度；合体度**只**影响轮廓度。
- 破损不进入这两条公式：耐久度是独立状态（档位展示；以后按部位降低覆盖度）。

**单部位多层合成（外→内）**

```
o_i = 覆盖度 × (1 − 透明度)
V   = Π (1 − o_i)                        // 直接可见度
轮廓：remaining = 1
      contrib_i = 轮廓度 × o_i × remaining
      轮廓 = 1 − (1 − 轮廓) × (1 − contrib_i)
      remaining ×= (1 − o_i)
暴露度 = 1 − V × (1 − shape_weight × 轮廓)   // 只对需要轮廓的部位加轮廓项
```

**全身汇总**

- 可见权重：每部位从外到内分配，内层只吃外层透射余量。
- 真实权重：每件的覆盖质量（不看是否被遮住）。
- `可见正经值 = 加权平均(正经值, 可见权重)`
- `真实色情值 = 聚合(有效色情, 真实权重)`
- `可见色情值 = 聚合(有效色情, 可见权重)`
- `真实反差 = contrast(可见正经值, 真实色情值)`；`可见反差 = contrast(可见正经值, 可见色情值)`

公式系数全部在 `clothing-tuning.toml`；v0 公式以单调性测试冻结（覆盖↑→暴露↓、透明↑→暴露↑、外层不透明→内层轮廓↓）。

### 参数刻度（scale）

连续数值是唯一权威；档位读取时派生，**永不存档**。`clothing-scales.toml` 支持两种刻度：

- `ordered`：质量/状态轴（耐久度）。显式 `min/max`，min 闭 max 开；低于首档、高于末档收边。
- `centered`：中性描述轴（厚度、合体度）。中心 + 对称距离；两侧标签独立，某侧标签不足时沿用最后一个；中性带 `neutral = true`，UI 不显示。

```toml
[scales.fit]
kind = "centered"
min = 0
max = 100
center = 50
neutral_label = "合身"
neutral_radius = 10
distances = [30, 50]
low_labels = ["宽松的", "大了一号的"]
high_labels = ["紧身", "紧绷在身上的"]
```

耐久度用 `ordered`（0-100，七档：破到遮不住的 → 崭新）。厚度保持 0-1，合体度 0-100，二者用 `centered`。API：`getTier(scaleId, value)`、`getPartTier(partId, scaleId)`（见 plugin-author-guide）。逻辑用返回的 `id` / `side` / `band`，不要拿中文 `label` 当键。

### 风格偏好

样式是“描述”，角色是“权重”，选择是两者点积：

- `clothing-preference.toml` 定义轴：
  - `tag` 轴：样式 tags 提供 0/1（`from_tags` 是迁移期别名）。
  - `numeric` 轴：从样式数值取 0/1（`region_exposure` / `style_serious` / `style_erotic`）。
- `[trait_scales]` 声明哪些语义角色是 −100..100 的 H 字段（`bipolar`）。归一化：
  - 0..100：`(值 − 50) / 50`；
  - −100..100：50 为中性，正侧 `(值 − 50) / 50`，负侧 `(值 − 50) / 150`。
- `[archetypes.<id>]` 是偏好的“类型锚点”：`centroid` 是特质空间的中心，`preferences` 是该类型的轴向量。隶属度
  `p_g = softmax(−平均((x − μ_g)²) / τ)`，`τ = [model].archetype_temperature`。
- `[derive.<axis>]` 组合三种贡献：
  `raw = Σ 系数·x + Σ 交互系数·x_i·x_j + Σ p_g·原型系数`，
  再 `w = clamp(raw × gain + bias)`；`|w| < [model].soft_threshold` 时置 0。
- **性别调节**：`applies_to = "all" | "female" | "male"`（默认 all）限制规则只对对应性别生效；`trait_male` / `archetype_male` 覆盖男性系数。经 API 派生时性别从角色 `性别` 属性读取；直接调用函数可传第三个参数。
- 角色偏好存 `OutfitState.preferences`，原型标签存 `OutfitState.archetypes`（top-k 归一化，随存档）。
- `scoreStyle = Σ 权重 × 样式轴值 × 情境倍率`；`rankStyles` 排序；`suggestStyle` 优先用显式偏好，缺失时从 trait 派生。
- 优先级：显式权重 > 线性模型派生 > 旧原型/个体值派生。
- 套装是“当前/默认快照”，不是限制；替换时在同槽的任意部件里按偏好选，或购买新样式。
- **粘性 `stickiness`（0-1）**：选择层的加项，不是偏好轴。`selectionScore += stickiness × familiarity`；熟悉度来自默认套装、同槽默认部件、已拥有样式。越高越倾向熟悉的标配。`[stickiness]` 用同一套归一化个体值派生它。

#### 线性偏好模型（`clothing-preference-linear.toml`）

2026-12-26 起，`loadPreferenceCatalog` 额外加载同目录的 `clothing-preference-linear.toml`（mod 可放 `definitions/clothing-preference-linear.toml` 覆盖）。存在时 `derivePreferences` 优先使用线性模型；文件缺失则回退旧的 `[derive.*]` / 原型模型。

```toml
[linear_model]
soft_threshold = 0.0
default_setting = "wuxia"

[linear_model.features."trait.self_confidence"]
kind = "trait"
role = "self_confidence"
default = 50.0

[linear_model.features."technique.欲望"]
kind = "ability"
id = "欲望"
scale = 10.0

[linear_model.features."body.臀凸比"]
kind = "body"
field = "臀凸比"
default = 2.2

[linear_model.features."age.外表年龄"]
kind = "age"
attribute = "外表年龄"
fallback = "年龄"
default = 18.0

[linear_model.features."setting.zongman"]
kind = "setting"
value = "zongman"

[linear_model.female.axes."exposure_comfort"]
bias = 0.0
[linear_model.female.axes."exposure_comfort".coefficients]
"trait.shame" = -0.1
```

- 特征源：`trait`（trait-system 语义角色，按 `bipolarTraits` 归一化）、`ability`（`abilities.getLevel / scale`）、`body`（`body-shape` 快照围度字段）、`age`（`外表年龄` 属性，缺失回退 `年龄`）、`setting`（角色 `题材` 属性匹配值；未设置时用 `default_setting`）。`setting` 只写 `zongman` / `novel` 两个 dummy，武侠为基准。
- 权重：`w = clamp(bias + Σ coef × feature, -1, 1)`，`|w| < soft_threshold` 置 0。系数已折叠标准化，不必再存均值/方差；缺失特征用 `features.<id>.default`。
- 分性别系数：`[linear_model.female.axes.*]` / `[linear_model.male.axes.*]`，API 从角色 `性别` 选择；当前定稿特征见 ADR-0049。
- 调试 API：`clothing.getLinearModel()` 返回模型；`clothing.getLinearFeatureValues(charId)` 返回解析后的特征值（无线性模型时 `null`）。
- `h-core` 默认层提供模型使用的扩展能力 `暴露` / `NTL` / `NTR` / `NTRS` / `出轨` / `侍奉精神` 与默认属性 `外表年龄`。

## 六、与谁交互

- **h-core**：旧服装前提名保留，读 clothing API；H 开始把内衣 stash，H 结束 `unstashAll`。
- **h-exposure**：读 `getRegionState(...).exposure`。
- **inventory-system**：`equipment` 继续管非服装装备；服装不再走装备槽。
- **body-shape-system**：无硬依赖；`h_parts` 只是数据映射。
- **save-system**：部件表 + 每角色着装表经 `GameStateProvider('clothing-system')` 存档。
- **character-contract**：`starting_clothing` 是 L1 可写字段。

## 七、内容作者注意

- 同层只能穿一件上装/下装；组合款会同时占两个槽。
- 装饰、袜、鞋可以只写 `serious/erotic` 不写 `cover`；不写覆盖就不参与部位暴露，但仍参与着装汇总（`secondary_visual_weight` 兜底）。
- 鞋子不写 `thickness/fit`，装饰不写 `materials/thickness/fit/durability`（createPart 会忽略）。
- 湿润/破损目前是部件级；`cover` 级覆盖字段已预留。
