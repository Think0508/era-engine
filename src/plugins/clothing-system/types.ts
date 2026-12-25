// 服装系统领域类型（owner: clothing-system）
// 数值尺度：正经/色情/耐久/合体度 0-100；覆盖度/透明度/轮廓度/厚度/湿润 0-1。

export type ClothCategory =
  | 'underwear_top' | 'underwear_bottom' | 'underwear_full'
  | 'outer_top' | 'outer_bottom' | 'outer_full'
  | 'coat' | 'socks' | 'shoes' | 'decoration'

export type WearSlot =
  | 'underwear_top' | 'underwear_bottom'
  | 'outer_top' | 'outer_bottom'
  | 'coat' | 'socks' | 'shoes' | 'decoration'

export type Gender = 'male' | 'female' | 'unisex'

/** 部位目录条目：视觉身体区域的语义与展示。 */
export interface RegionDef {
  key: string
  name: string
  /** 是否计算暴露度 */
  exposure: boolean
  /** 是否计算轮廓度（只有 胸部/乳头/三角区前/三角区后/小穴） */
  silhouette: boolean
  /** 汇总权重 */
  weight: number
  /** 仅分组展示，不传播覆盖 */
  parent?: string
  /** 可选：映射 h-core 部位 key（单向数据映射，不产生代码依赖） */
  hParts: string[]
}

/** 材质：对透明度/轮廓度的修正。 */
export interface MaterialDef {
  key: string
  name: string
  /** UI 是否显示该材质名（通用聚酯纤维这类兜底材质不显示；缺省视为显示） */
  display?: boolean
  /** 加到样式整体透明度（可为负） */
  transparency: number
  /** 加到样式整体轮廓度（可为负 = 更不显形） */
  silhouette: number
  /** 厚度 → 透明度的材质系数（通常为负：越厚越不透明） */
  thicknessTransparency: number
  /** 厚度 → 轮廓度的材质系数（刚性材质为负，贴身材质为正） */
  thicknessSilhouette: number
  /** 湿润 → 额外透明度的系数 */
  wetTransparency: number
  durabilityFactor: number
}

/** 一件样式对某个部位的覆盖。 */
export interface CoverDef {
  region: string
  coverage: number
  /** 绝对覆盖整体透明度（缺省 = 部件整体值） */
  transparency?: number
  /** 绝对覆盖整体轮廓度（缺省 = 部件整体值） */
  silhouette?: number
  /** 该部位单独层序（缺省 = 部件层序） */
  layer?: number
}

/** 服装样式：只读模板。 */
export interface StyleDef {
  id: string
  name: string
  category: ClothCategory
  gender: Gender
  /** null = 不限材质 */
  materials: string[] | null
  /** 固定材质（牛仔丁字裤、皮鞋、金属流苏等自带材质的样式）；指定时 constraining 实例材质 */
  fixedMaterial?: string
  /** 0-100：多纯洁/正式（衣服本身的身份、场合、情景意义；高中校服高） */
  serious: number
  /** 0-100：同种类内、主观感受上的“下流”程度——不看露出度（泳装露出高但不淫猥；乳贴当内衣则很下流） */
  erotic: number
  /** 0-1：不考虑材质时，这种衣服天然的透明程度 */
  transparency: number
  /** 0-1：不考虑材质时，这种衣服天然凸显轮廓的程度（可对部位单独覆盖） */
  silhouette: number
  tags: string[]
  defaultLayer?: number
  visualWeight?: number
  cover: CoverDef[]
  /** 仅装饰：可以出现在哪些部位（region key） */
  placeableOn?: string[]
  /** 仅装饰：动态文字模板，`{key}` 由 getDecorationText 的 vars 替换 */
  textTemplate?: string
}

/** 服装部件实例：样式 + 本件的材质/厚度/合体度/耐久/湿润。 */
export interface ClothingPart {
  id: string
  styleId: string
  category: ClothCategory
  layer: number
  material?: string
  thickness?: number
  fit?: number
  durability?: number
  wetness: number
  order: number
  /** 仅装饰：放置部位（region key） */
  placement?: string
}

/** 角色着装表 + 风格偏好权重（axis id → -1..1）。 */
export interface OutfitState {
  worn: string[]
  wardrobe: string[]
  stashed: string[]
  preferences: Record<string, number>
  /** 原型隶属度（archetype id → 0..1，top-k 归一化）。 */
  archetypes: Record<string, number>
  /** 0-1：越接近 1 越倾向熟悉的默认套装/部件（0 = 总想换新的） */
  stickiness: number
}

/** 单部位派生状态。 */
export interface RegionState {
  visibility: number
  skinExposure: number
  silhouette: number
  exposure: number
}

/** 全身着装汇总。 */
export interface OutfitSummary {
  visibleSerious: number
  trueErotic: number
  trueContrast: number
  visibleErotic: number
  visibleContrast: number
}

/** 公式系数（数据驱动，见 clothing-tuning.toml）。 */
export interface Tuning {
  shapeWeight: number
  fitSilhouette: number
  eroticTransparency: number
  eroticSilhouette: number
  eroticTransparencyRef: number
  eroticSilhouetteRef: number
  eroticAggregate: 'average' | 'soft_or'
  secondaryVisualWeight: number
}

// ── 参数刻度（scale）：连续数值 → 展示档位，档位不存档 ──────────────

/** ordered：质量/状态轴（耐久度）——显式区间，允许语义上的不均匀。 */
export interface OrderedBracket {
  id: string
  label: string
  min: number
  max: number
}

export interface OrderedScale {
  kind: 'ordered'
  id: string
  name: string
  min: number
  max: number
  brackets: OrderedBracket[]
}

/** centered：中性描述轴（厚度/合体度）——中心 + 对称距离，两侧标签独立。 */
export interface CenteredScale {
  kind: 'centered'
  id: string
  name: string
  min: number
  max: number
  center: number
  neutralLabel: string
  neutralRadius: number
  distances: number[]
  lowLabels: string[]
  highLabels: string[]
}

export type ScaleDef = OrderedScale | CenteredScale

export interface OrderedTier {
  kind: 'ordered'
  scale: string
  id: string
  label: string
  index: number
  min: number
  max: number
}

export interface CenteredTier {
  kind: 'centered'
  scale: string
  label: string
  side: 'low' | 'neutral' | 'high'
  band: number
  distance: number
  neutral: boolean
}

export type Tier = OrderedTier | CenteredTier

// ── 风格偏好轴：样式描述 × 角色权重 ─────────────────────────

export type AxisKind = 'tag' | 'numeric'

/** 数值轴的取值来源。 */
export type AxisSource = 'region_exposure' | 'style_serious' | 'style_erotic'

export interface AxisDef {
  id: string
  kind: AxisKind
  group: string
  /** 仅 numeric 轴：从样式的哪个数值取轴值 0-1 */
  source?: AxisSource
  /** 仅 tag 轴：除轴 id 本身外，还从这些旧样式 tags 取值（迁移期别名） */
  fromTags?: string[]
}

/** 从 trait 语义角色派生偏好权重的一项交互：两个语义角色的乘积。 */
export interface InteractionTermDef {
  traits: [string, string]
  coefficient: number
}

/** 从 trait 语义角色派生偏好权重：weight = calibrate(clamp(Σ 系数 × 个体值))。 */
export interface DerivationRule {
  axis: string
  coefficients: Record<string, number>
  interactions: InteractionTermDef[]
  /** 原型混合贡献（archetype id → -1..1 的轴向量） */
  archetypeCoefficients: Record<string, number>
  /** 适用性别：非对应性别直接跳过该规则（默认 all） */
  appliesTo: 'all' | 'female' | 'male'
  /** 男性专用线性系数（覆盖 coefficients；仅 appliesTo=all 时有意义） */
  maleCoefficients?: Record<string, number>
  /** 男性专用原型贡献（覆盖 archetypeCoefficients） */
  maleArchetypeCoefficients?: Record<string, number>
  /** 校准：w = clamp(raw × gain + bias) */
  bias: number
  gain: number
}

/** 偏好原型：特质空间中的一个中心 + 它对各轴的偏好向量。 */
export interface ArchetypeDef {
  id: string
  name: string
  /** 原始个体值尺度的中心（未写的 trait 不参与距离） */
  centroid: Record<string, number>
  preferences: Record<string, number>
  /** 男性专用偏好向量（覆盖 preferences） */
  malePreferences?: Record<string, number>
}

/** 偏好生成模型参数。 */
export interface PreferenceModel {
  /** 原型隶属度 softmax 温度：越小越接近硬分类 */
  archetypeTemperature: number
  /** 绝对权重低于该值的轴置 0，避免满屏噪声 */
  softThreshold: number
}

/** 粘性派生规则：stickiness = base + gain × σ(Σ 系数 × 归一化个体值)。 */
export interface StickinessRule {
  base: number
  gain: number
  coefficients: Record<string, number>
}

/** 线性偏好模型的特征源：把角色运行态数据归一化为 0-1 / 原始数值。 */
export type LinearFeatureDef =
  | { id: string; kind: 'trait'; role: string; defaultValue: number }
  | { id: string; kind: 'ability'; abilityId: string; scale: number }
  | { id: string; kind: 'body'; field: string; defaultValue: number }
  | { id: string; kind: 'age'; attribute: string; fallback?: string; defaultValue: number }
  | { id: string; kind: 'setting'; value: string }

/** 单个轴在某个性别下的线性规则：weight = clamp(bias + Σ coef × feature, -1, 1)。 */
export interface LinearAxisRule {
  axis: string
  bias: number
  coefficients: Record<string, number>
}

/** 拟合后的线性偏好模型（clothing-preference-linear.toml）；特征已是基础归一化值。 */
export interface LinearPreferenceModel {
  softThreshold: number
  defaultSetting: string
  features: Map<string, LinearFeatureDef>
  female: Map<string, LinearAxisRule>
  male: Map<string, LinearAxisRule>
}

export interface PreferenceCatalog {
  axes: Map<string, AxisDef>
  derivations: DerivationRule[]
  archetypes: Map<string, ArchetypeDef>
  model: PreferenceModel
  stickiness: StickinessRule
  /** 采用分段归一化的 −100..100 个体值角色（其余按 0..100）。 */
  bipolarTraits: Set<string>
  /** 可选：拟合线性模型；存在时 derivePreferences 优先使用它。 */
  linearModel?: LinearPreferenceModel
}

/** 一次偏好派生：轴权重 + 原型隶属度。 */
export interface PreferenceProfile {
  preferences: Record<string, number>
  archetypes: Record<string, number>
}

export type TraitGender = 'male' | 'female'

/** 全部服装定义（一个 definition-registry 类型）。 */
export interface ClothingCatalog {
  regions: Map<string, RegionDef>
  materials: Map<string, MaterialDef>
  styles: Map<string, StyleDef>
  scales: Map<string, ScaleDef>
  preference: PreferenceCatalog
  tuning: Tuning
}

/** 部位合成输入的一层。 */
export interface CoverLayer {
  partId: string
  layer: number
  order: number
  coverage: number
  transparency: number
  silhouette: number
}

/** 一个部位上的全部层。 */
export interface RegionLayers {
  region: RegionDef
  layers: CoverLayer[]
}

/** 单件有效参数。 */
export interface PartEffective {
  transparency: number
  silhouette: number
  erotic: number
}

/** 汇总用的一件视图。 */
export interface OutfitPartView {
  part: ClothingPart
  style: StyleDef
  material?: MaterialDef
  effective: PartEffective
}
