# ADR-0049：服装偏好线性模型（个体值 + 技术 + 身材 + 外表年龄 + 题材）

状态：accepted
日期：2026-12-26

## 背景

原 `clothing-preference.toml` 的 `[derive.*]` 模型拟合于 19 项个体值时代，既没有 `自信心`，也没有角色的 H 技术字段/刻印、身材、外表年龄与题材。之后又在 `authoring-character-wardrobes` 技能里出现过一组固定数值公式，那是批次生成用的启发式，不是拟合模型。

2026-12-25～26 在外部角色数据库（`era武侠资料` / `era综漫资料` / `era小说资料`）上做了 976 人偏好重生成与拟合实验：

- 样本：三个库中全部带衣柜档案的角色：武侠 400（女 141、男 259）、综漫 511（女 500、男 11）、小说 65（女，全部）→ 976 人；女性 706、男性 270。非人形或无衣柜档案的角色不生成偏好，也不进入拟合。
- 先为这批角色补齐 `self_confidence` 与年龄（`基础.apparent_age` 外表年龄 / `actual_age` 实际年龄，长生角色两者可不同）；拟合只用 `apparent_age`。
- 目标值**从零重生成**：AI 按修订后的 rubric 只看角色档案（个体值、H 技术评估、身材、外表年龄、人设与题材）逐人生成偏好，不参考旧偏好；每人生成 3 个数值轴 + 4–8 个 tag 轴。rubric 去掉了会分散注意力的机械约束式提示，明确外表年龄只影响风格成熟度，H 相关轴仍按个体值、技术与角色人设判断。
- 结果（5 折 × 5 种子重复交叉验证，sparse MAE；只在 AI 选中的轴/非零目标上评估，越低越好）：

| 模型 | 女性（706） | 男性（270） |
|---|---:|---:|
| 旧引擎模型 | 0.3540 | 0.4304 |
| 个体值 20 项 | 0.1327 | 0.1309 |
| + 10 个技术评估字段 | 0.1307 | 0.1307 |
| + 臀凸比 | 0.1283 | — |
| + 外表年龄 + 题材（定稿） | **0.1269 ± 0.0003** | **0.1300 ± 0.0011** |

女性定稿特征：20 个体值 + 10 个 `tech_eval_*`（欲望/施虐/受虐/暴露/露出/NTL/NTR/NTRS/出轨/侍奉精神）+ 臀凸比 + 外表年龄 + 题材。
男性定稿特征：20 个体值 + 10 个 `tech_eval_*` + 外表年龄 + 题材（技术字段对男性增益很小，但保留以保持男女特征一致；不含臀凸比）。
其他身材字段（身高/体重/肩宽/下胸围/罩杯差/腰围/臀围/体脂率）、刻印字段、交互项在 976 样本上未提升交叉验证，暂不进入模型。
年龄系数口径：女性外表年龄对 H 轴系数接近 0，对 `formality_preference` 有正系数（约 +0.039/岁）；男性对 H 轴约 −0.03～−0.04/岁，主要来自样本构成（年轻高 H 特质角色仍可落在正向），不是简单的“年龄越大越保守”规则。

## 决策

1. **新增独立数据文件 `clothing-preference-linear.toml`**（插件默认层，mod 可用同名文件覆盖）。`clothing-preference.toml` 继续承载轴注册、旧派生规则与原型；`loadPreferenceCatalog` 同时加载线性模型。
2. **线性模型 schema**：
   - `[linear_model]`：`soft_threshold`、`default_setting`。
   - `[linear_model.features.<id>]`：`kind = "trait" | "ability" | "body" | "age" | "setting"`，声明特征源。
   - `[linear_model.female.axes.<axis>]` / `[linear_model.male.axes.<axis>]`：`bias` + `coefficients`。
   - 预测：`weight = clamp(bias + Σ coef × baseFeature, -1, 1)`；`|weight| < soft_threshold` 置 0。系数在拟合后已把标准化折叠进原始特征尺度，引擎无需再做均值/方差。
3. **特征基础归一化**：
   - `trait`：`normalizeTrait(value, bipolar)`（0–100 用 `(v-50)/50`；H 4 项按双极 150 半幅）；缺失用 `default`。
   - `ability`：`abilities.getLevel(charId, id) / scale`（`scale = 10`）。
   - `body`：`body-shape.getSnapshot(charId, { only: ['circumference'] }).circumference.<field>`；缺失用 `default`。
   - `age`：读 `外表年龄` 属性，缺失回退 `年龄`，再缺失用 `default = 18`。
   - `setting`：角色 `题材` 属性（字符串）匹配则 1，否则 0；无 `题材` 时用模型 `default_setting`（当前 `"wuxia"`；`zongman` / `novel` 为两个 dummy，武侠为基准）。
4. **优先级**：显式存储偏好 > 线性模型派生 > 旧 trait/原型派生（若 `clothing-preference-linear.toml` 不存在或没有可用规则）。主要角色保留 AI 手写偏好，次要角色走模型派生。
5. **低样本轴回退**：训练中按轴只拟合观测样本 ≥ 5 人的轴（女性 83 个轴、男性 38 个轴）；未入表的轴在引擎里没有规则，派生值按 0 处理，不臆造系数。
6. **引擎内容补齐**：`h-core` 默认层新增 `暴露`、`NTL`、`NTR`、`NTRS`、`出轨`、`侍奉精神` 能力定义与属性；默认属性新增 `外表年龄`（默认 18，未设回退 `年龄`）。
7. **API**：`clothing.getLinearModel()`、`clothing.getLinearFeatureValues(charId)` 暴露给调试/测试；`derivePreferences` / `derivePreferenceProfile` 自动优先线性模型。

## 后果

- 偏好派生从“19 项个体值 + 原型”升级为“个体值 + 技术 + 身材 + 外表年龄 + 题材”的可复现线性模型；训练数据来自 976 人外部样本。
- 旧 `[derive.*]` 与原型数据保留，作为无线性模型时的回退与历史对照；不再作为主模型。
- `tech_eval_*` 与刻印字段中未进入模型的部分（刻印、技巧等）仍保留在角色数据中，后续如有更多样本可重新拟合。
- 模型系数文件约 4300 行，属于拟合产物；重训/替换时整体重生成，不手改系数。
- 主要角色显式偏好与模型派生并存时，以显式偏好为准（现有优先级不变）。

## 置信度与局限

- **目标含 AI 噪声**：训练目标是 AI 按 rubric 生成的偏好，不是真人标注；CV MAE 衡量的是模型复现 AI 口径的能力，不等于真人偏好精度。AI 对同一角色多次生成也会有波动，低样本轴系数尤其不稳定。
- **样本不均衡**：小说库仅有 65 名女性且不再扩样；男性样本 270 人但综漫男性只有 11 人（男性题材哑变量主要由武侠支撑）；女性以综漫 500 人居多。题材系数泛化到新题材时需谨慎。
- **特征覆盖**：模型只用 20 项个体值、10 个 H 技术评估、臀凸比（仅女）、外表年龄与题材；未纳入人设文本、衣着历史、关系/NTR 状态等。身材数据缺失时回退训练集女性臀凸比中位数 2.2。
- **候选新轴未注册**：重生成过程中出现但当前轴表未注册的候选 tag 轴，如 `vibe:androgynous`、`vibe:musical` / `motif:music`、`motif:ice`、`motif:clock`、`motif:vampire`、`motif:panda` / `motif:animal`、`motif:jewelry`、`vibe:ascetic`、`motif:medicine`、`motif:poison`、`motif:paper`、`culture:european`、`culture:tibetan`、`vibe:cool`、`motif:snake`，本轮未注册进 `clothing-preference.toml`，其目标值未进入拟合；后续若要启用需先注册轴并重新生成/拟合。
- **年龄口径**：模型用外表年龄而非实际年龄；长生/跨年龄角色请维护 `apparent_age`。未设 `外表年龄` 时引擎回退 `年龄`，两者都缺省时用 18。角色数据由外部库维护，引擎只读取属性。

## 候选新 tag 轴：暂不注册（2026-12-26）

结论：候选新轴（`vibe:cool`、`motif:snake`、`vibe:musical`/`motif:music`、`motif:ice`、`motif:clock`、`motif:vampire`、`motif:panda`/`motif:animal`、`motif:jewelry`、`vibe:ascetic`、`motif:medicine`、`motif:poison`、`motif:paper`、`culture:european`、`culture:tibetan` 等）**不是当前模型的精度必需品；不注册不会降低拟合精度**，因此本轮不注册。

理由：

1. **目标数据本来就没有它们**：最终 976 人的目标只有 100 个已注册轴；生成时这些语义已被映射到现有轴（如冷感 → `vibe:noir`/`vibe:elegant`，蛇主题 → `vibe:mystic`）。当前 CV 与 `[linear_model]` 系数只覆盖这些已注册轴，候选轴从未进入评估范围，因此不存在“缺了它精度下降”的问题。
2. **各轴独立拟合**：Ridge 按轴分别回归，增删某个轴的目标不会改变其他轴的特征与系数；以后注册新轴也只是增加新维度，不会提高/改变现有轴的精度。
3. **低样本不可靠**：候选轴大多只对应个别角色；样本不足 5 人时拟合不出稳定系数，强行加入只会引入噪声（引擎对无系数轴按 0 回退）。当前注册但未出现在 976 目标中的 `motif:egyptian`、`motif:mirror`、`vibe:lucha` 同理走 0 回退，不影响整体。
4. **它们是表达力扩展，不是精度修复**：只有当需要区分更细风格（冷感酷系 vs 黑色电影风、音乐/演奏、蛇/白蛇主题等），或要让样式里已有标签（如 `music`、`paper`、`jewelry`）参与偏好匹配时，才需要注册新轴。届时需先在 `clothing-preference.toml` 注册轴并配置 `from_tags`，再补齐角色目标（样本尽量充足）并重新拟合该轴系数；既有角色、样式与现有轴系数无需推倒重来。
