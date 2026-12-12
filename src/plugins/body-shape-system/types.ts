// body-shape 数据 schema（owner: body-shape-system）。
// 2026-12-09 从 src/core/mod-types.ts 迁出：定义类型跟着拥有它的系统走，core 不再认识 body-shape 字段。

// 注释：身材系统（body-shape-system 消费）——body-shape.toml 档位表
// 胸/臀：无档位；数值唯一来源 = body_shape.围度.胸围/臀围 当前值，内容直接做区间比较。
//   旧 body_shape.胸围/臀围 静态数值字段、胸/臀档位与天赋均已删除（不做兼容层）。
// 档位表仅用于身高/阴茎：档名是纯派生标签，不写回任何天赋或 base 镜像。
export interface BodyShapeTierDef {
  min: number        // 闭区间下界
  max: number        // 开区间上界（min ≤ value < max；越界收边）
}
export interface BodyShapeDimDef {
  default: string    // 默认档名（档位表兜底；胸/臀理想值由围度派生）
  tiers: Record<string, BodyShapeTierDef>
  sex?: 'female' | 'male'   // 维度级性别闸（缺省 = body_shape.sex_to_apply；身高=女，阴茎=男）
}

// 注释：阴茎状态模型（S=相对硬度 0–100，即硬度百分比）
// authored 存「定型基准值」（S=reference_state 的成年常态勃起）+ 两系数 + 最大硬度；
// 当前值 = 定型基准值 × 年龄因子（growth）；硬度 = 最大硬度 × S/100（无曲线、不随年龄缩放）。
export interface BodyShapePenisChannelDef {
  s0: number          // 通道开始响应的 S
  k: number           // Hill 半饱和参数
  n: number           // Hill 陡峭度
  super_delta: number // 超常额外比例（0.20 = +20%）
}
export interface BodyShapePenisModelDef {
  reference_state: number    // authored 基准的 S（默认 83 = RigiScan 持续状态）
  anchor_normal_max: number  // 正常最大 S（默认 91，档位基座）
  theoretical_max: number    // 理论上限 S（默认 100）
  length: BodyShapePenisChannelDef
  girth: BodyShapePenisChannelDef
}
export interface BodyShapePenisFallbackDef {
  定型基准长度: number  // cm，S=83 成年常态勃起
  定型基准围度: number  // cm 周长
  长度膨胀系数: number  // ≥ 1（正常最大 / 疲软）
  围度膨胀系数: number  // ≥ 1（正常最大 / 疲软）
  最大硬度: number      // gf，S=100 的绝对硬度
  持久度: number        // 0–100 软区间，默认 50；越高越持久（h-arousal：修正有效射精欲上限）
  恢复力: number        // 0–100 软区间，默认 50；越高恢复越快（h-arousal：不应期越短）
}

// 注释：随机生成（成人通用）——初始量在出生时一次抽定，儿童/成人共用。
export interface PenisPopulationDef {
  length_mean: number
  length_sd: number
  girth_mean: number
  girth_sd: number
}
export interface PenisCoefficientGenDef {
  main: { weight: number; mean: number; sd: number; min: number; max: number }
  low: { weight: number; min: number; max: number }
  high: { weight: number; min: number; max: number }
}
export interface PenisHardnessGenDef {
  p_exception: number
  p_low_tail: number
  low_tail: { min: number; max: number }
  p_high_tail: number
  high_tail: { min: number; max: number }
  main: { mean: number; sd: number; min: number; max: number }
  exception: { min: number; max: number }
}
// 0–100 有界功能特征的截断正态参数（持久度/恢复力）。
export interface TraitGenerationDef {
  mean: number
  sd: number
  min: number
  max: number
}
export interface PenisTraitGenerationDef {
  持久度: TraitGenerationDef
  恢复力: TraitGenerationDef
}
export interface PenisGenerationDef {
  population_weights: Record<string, number>
  tail_mode: boolean
  tail_prob: number
  length_bounds: [number, number]
  girth_bounds: [number, number]
  length_tail_low: [number, number]
  length_tail_high: [number, number]
  girth_tail_low: [number, number]
  girth_tail_high: [number, number]
  populations: Record<string, PenisPopulationDef>
  kL: PenisCoefficientGenDef
  kC: PenisCoefficientGenDef
  hardness: PenisHardnessGenDef
  traits?: PenisTraitGenerationDef  // 有界性功能特征（0–100）；不随年龄成长
}

// 注释：通用成长契约（每 feature 独立）——
// 存「定型基准值」，孩子当前 = 定型基准 × growthFactor(age, channel)；年龄 >= age_mature 因子=1。
// 没有全局成人年龄；阴茎 16 / 阴道 12 / 未来胸部等各自定义 age_mature 与 factors。
export interface GrowthPhaseDef {
  id: string
  from: number
  to: number
}
export interface FeatureGrowthDef {
  age_start: number
  age_mature: number
  factors: Record<string, Record<string, number>>  // 通道 → 年龄 → 因子
  phases?: GrowthPhaseDef[]
}
export interface BodyShapePenisDimDef extends BodyShapeDimDef {
  model?: BodyShapePenisModelDef
  fallback?: BodyShapePenisFallbackDef
  generation?: PenisGenerationDef
  growth?: FeatureGrowthDef
}

// 注释：女性阴道模型（静息/兴奋双状态；无 S/Hill）。
// 存定型基准静息深度/腔径 + 三系数 + 状态；当前 = 定型基准 × 女性年龄因子 × 状态系数。
// 中段=基准；内/外段由固定比例得出；外段兴奋收缩。
export interface BodyShapeVaginaFallbackDef {
  定型基准静息深度: number  // cm
  定型基准静息腔径: number  // cm 直径（中段）
  深度膨胀系数: number      // ≥ 1
  内段膨胀系数: number      // ≥ 1
  外段收缩系数: number      // 0 < k ≤ 1
}
export interface VaginaCoefficientGenDef {
  mean: number
  sd: number
  min: number
  max: number
}
export interface VaginaGenerationDef {
  depth_mean: number
  depth_sd: number
  depth_bounds: [number, number]
  depth_tail_prob?: number          // 高尾概率（ACG 深腔；可选）
  depth_tail?: { min: number; max: number }
  cavity_mean: number
  cavity_sd: number
  cavity_bounds: [number, number]
  cavity_tail_prob?: number         // 高尾概率（宽松腔径；可选）
  cavity_tail?: { min: number; max: number }
  depth_k_tail_prob: number
  depth_k_main: VaginaCoefficientGenDef
  depth_k_tail: { min: number; max: number }
  inner_k: VaginaCoefficientGenDef
  inner_k_tail_prob?: number        // 高尾概率（内段扩张；可选）
  inner_k_tail?: { min: number; max: number }
  outer_k: { min: number; max: number }
  outer_k_tail_prob?: number        // 低尾概率（紧致入口；可选）
  outer_k_tail?: { min: number; max: number }
}
export interface BodyShapeVaginaDef {
  sex?: 'female' | 'male'
  inner_ratio?: number
  outer_ratio?: number
  fallback?: BodyShapeVaginaFallbackDef
  generation?: VaginaGenerationDef
  growth?: FeatureGrowthDef
}

// 注释：女性身高——定型基准 + 随机分布 + 0–15 儿童因子（出生=1 岁，15 岁成人）。
export interface BodyShapeHeightFallbackDef {
  定型基准身高: number
}
export interface HeightGenerationDef {
  main_mean: number
  main_sd: number
  main_bounds: [number, number]
  tail_prob: number                 // 每侧尾部默认概率（女性 5%）；男性用下面的不对称覆盖
  low_tail_prob?: number            // 可选：低尾概率（不填=tail_prob）
  high_tail_prob?: number           // 可选：高尾概率（不填=tail_prob）
  low_tail: [number, number]
  high_tail: [number, number]
}
export interface BodyShapeHeightDef extends BodyShapeDimDef {
  fallback?: BodyShapeHeightFallbackDef
  generation?: HeightGenerationDef
  growth?: FeatureGrowthDef
}

// 注释：女性体重——定型基准 + 随机分布 + 0–18 儿童因子（出生=1 岁，18 岁成人）。
// 体重不耦合身高/BMI/体脂率：独立 feature；体脂率后续 feature 再读身高+体重。
export interface BodyShapeWeightFallbackDef {
  定型基准体重: number
}
export interface WeightGenerationDef {
  main_mean: number
  main_sd: number
  main_bounds: [number, number]
  tail_prob: number                 // 每侧尾部默认概率（女性 5%）；男性用不对称覆盖
  low_tail_prob?: number
  high_tail_prob?: number
  low_tail: [number, number]
  high_tail: [number, number]
}
export interface BodyShapeWeightDef {
  sex?: 'female' | 'male'
  fallback?: BodyShapeWeightFallbackDef
  generation?: WeightGenerationDef
  growth?: FeatureGrowthDef
}

// 注释：女性体脂率——定型基准 + 随机分布 + 0–16 儿童因子（出生=1 岁，16 岁成人）。
// 体脂率独立生成：不读身高/体重、不算 BMI；体成分/BMI 一致性留给后续 feature。
export interface BodyShapeBodyFatFallbackDef {
  定型基准体脂率: number
}
export interface BodyFatGenerationDef {
  main_mean: number
  main_sd: number
  main_bounds: [number, number]
  tail_prob: number                 // 每侧尾部默认概率（女性 5%）；男性用不对称覆盖
  low_tail_prob?: number
  high_tail_prob?: number
  low_tail: [number, number]
  high_tail: [number, number]
}
export interface BodyShapeBodyFatDef {
  sex?: 'female' | 'male'
  fallback?: BodyShapeBodyFatFallbackDef
  generation?: BodyFatGenerationDef
  growth?: FeatureGrowthDef
}

// 注释：女性肩宽——定型基准 + 随机分布 + 0–18 儿童因子（出生=1 岁，18 岁成人）。
// 单位 cm（源数据 mm ÷10）；1–5 岁为 6 岁锚点上的合理推论；肩宽独立，不读身高；
// 肩宽比（肩宽/身高）仅派生指标，联合可行性留给后续围度/体成分 feature。
export interface BodyShapeShoulderFallbackDef {
  定型基准肩宽: number
}
export interface ShoulderGenerationDef {
  main_mean: number
  main_sd: number
  main_bounds: [number, number]
  tail_prob: number                 // 每侧尾部默认概率（女性 5%）；男性用不对称覆盖
  low_tail_prob?: number
  high_tail_prob?: number
  low_tail: [number, number]
  high_tail: [number, number]
}
export interface BodyShapeShoulderDef {
  sex?: 'female' | 'male'
  fallback?: BodyShapeShoulderFallbackDef
  generation?: ShoulderGenerationDef
  growth?: FeatureGrowthDef
}

// 注释：女性围度生成模块（独立算法库）——胸/下胸/罩杯差/腰/臀/大腿/臀凸比。
// 输入四量定型基准；D 因子出生时抽定；儿童当前=定型基准×年龄因子；旧胸/臀静态档位映射后续 TODO。
export interface BodyShapeCircumferenceFallbackDef {
  下胸围: number
  罩杯差: number
  腰围: number
  臀围: number
  大腿围: number
  臀凸比: number
}
export interface CircumferenceDFactorDef {
  sd: number
  bounds: [number, number]
  hip_waist_corr: number
  hip_proj_corr: number
  thigh_flesh_sd: number
  thigh_flesh_bounds: [number, number]
  under_sd: number
  under_bounds: [number, number]
  low_fm_lambda: number
  low_fm_cap: number
}
export interface AcgCupClassDef {
  weight: number
  mean: number
  sd: number
  min: number
  max: number
}
export interface CircumferenceGenerationDef {
  height_bar: number
  shoulder_bar: number
  fm_bar: number
  ffm_bar: number
  under_base: number
  under_coef_h: number
  under_coef_s: number
  under_coef_fm: number
  under_coef_ffm: number
  under_coef_d: number
  under_noise_sd: number
  under_main_bounds: [number, number]
  under_low_tail: [number, number]
  under_low_tail_prob: number
  cup_zero_prob: number
  cup_superflat_prob: number
  cup_superflat_bounds: [number, number]
  cup_high_tail: [number, number]
  cup_high_tail_prob: number
  cup_base: number
  cup_coef_fm: number
  cup_coef_d: number
  cup_noise_sd: number
  cup_bounds: [number, number]
  cup_classes?: AcgCupClassDef[]   // ACG 专用：类混合（绝壁/贫乳/普通/巨乳/爆乳）；写实则走单峰 + 尾
  waist_base: number
  waist_coef_h: number
  waist_coef_s: number
  waist_coef_fm: number
  waist_coef_ffm: number
  waist_coef_d: number
  waist_noise_sd: number
  waist_main_bounds: [number, number]
  waist_main_prob: number
  waist_low_tail: [number, number]
  waist_low_tail_prob: number
  waist_high_tail: [number, number]
  waist_high_tail_prob: number
  hip_base: number
  hip_coef_h: number
  hip_coef_fm: number
  hip_coef_ffm: number
  hip_coef_d: number
  hip_noise_sd: number
  hip_main_bounds: [number, number]
  hip_main_prob: number
  hip_low_tail: [number, number]
  hip_low_tail_prob: number
  hip_high_tail: [number, number]
  hip_high_tail_prob: number
  thigh_base: number
  thigh_link: number
  thigh_link_high: number
  thigh_link_low: number
  thigh_flesh: number
  thigh_coef_fm: number
  thigh_coef_ffm: number
  thigh_noise_sd: number
  thigh_main_bounds: [number, number]
  thigh_main_prob: number
  thigh_low_tail: [number, number]
  thigh_low_tail_prob: number
  thigh_high_tail: [number, number]
  thigh_high_tail_prob: number
  proj_base: number
  proj_coef_d: number
  proj_noise_sd: number
  proj_main_bounds: [number, number]
  proj_main_prob: number
  proj_high_tail: [number, number]
  proj_high_tail_prob: number
  max_attempts: number
}
export interface CircumferenceChildDef {
  waist: FeatureGrowthDef
  hip: FeatureGrowthDef
  under: FeatureGrowthDef
  cup: FeatureGrowthDef
  thigh: FeatureGrowthDef
}
export interface BodyShapeCircumferenceDef {
  sex?: 'female' | 'male'
  fallback?: BodyShapeCircumferenceFallbackDef
  generation?: CircumferenceGenerationDef
  d?: CircumferenceDFactorDef
  child?: CircumferenceChildDef
}

// 注释：女性腿长——定型基准 + 身高锚点×腿身比 D 因子 + 0–15 儿童因子（出生=1 岁，15 岁成人）。
// 只读定型基准身高；不读体重/体脂率/肩宽；高尾覆盖 ACG 大长腿。
export interface BodyShapeLegFallbackDef {
  定型基准腿长: number
}
export interface LegGenerationDef {
  height_bar: number
  ratio_base: number
  beta_h: number
  d_coef: number
  d_sd: number
  d_bounds: [number, number]
  ratio_sd: number
  ratio_bounds: [number, number]
  high_tail_prob: number
  high_tail: [number, number]
}
export interface BodyShapeLegDef {
  sex?: 'female' | 'male'
  fallback?: BodyShapeLegFallbackDef
  generation?: LegGenerationDef
  growth?: FeatureGrowthDef
}

// 注释：男性四量——与女性同构（定型基准 + 主体/尾部 + 儿童因子），单独段并存；按角色性别分派。
// 成人 18 岁成熟；尾部概率不对称（身高 6/4、体重 5/7、肩宽 6/7、体脂 9/9）。
export interface BodyShapeMaleDef {
  height?: BodyShapeHeightDef
  weight?: BodyShapeWeightDef
  body_fat?: BodyShapeBodyFatDef
  shoulder?: BodyShapeShoulderDef
}

// ===== ACG 幻想女角色模型（body-shape-system 消费）=====
// 注释：双模式：默认「写实」；mod 可设 default_mode="ACG"，角色可写 body_shape.模式 覆盖。
// ACG 与写实共用同一套 canonical 字段（定型基准身高/体重/体脂率/肩宽/腿长 + 围度.定型基准.*）；
// 只多出模式/发育偏移/胸臀偏移三个算法特征量（生成器自动写；mod 作者可忽略）。
export type BodyShapeMode = '写实' | 'ACG'

// ACG 早熟时间轴：正数 = 提前发育；16 岁 clamp 回 16，不延长增长期。
export interface AcgTimingOffsetDef {
  weight: number
  value: number
}
export interface AcgTimingDef {
  global_offsets: AcgTimingOffsetDef[]
  bust_hip_offsets: AcgTimingOffsetDef[]
  max_global?: number
  max_bust_hip?: number
}

// 人设先验（默认关闭；开启后先抽人设，再按区间权重偏置采样；不暴露档位/条件）。
export type AcgHeightFineClass = '萝莉' | '娇小' | '标准下' | '标准上' | '高挑' | '极高'
export type AcgChestFineClass = '绝壁' | '超贫乳' | '贫乳' | '偏小' | '标准' | '偏大' | '巨乳' | '爆乳' | '超爆乳'
export type AcgHipFineClass =
  | '稚臀' | '小臀' | '娇小的臀部' | '紧致的翘臀' | '匀称的翘臀' | '圆润的翘臀'
  | '结实的肉臀' | '柔软的肉臀' | '结实的肥臀' | '软弹的肥臀' | '柔软的肥臀'
  | '夸张的肥臀' | '圆滚滚的结实巨臀' | '棉花般的柔软巨臀' | '沉甸甸的夸张巨臀'
export type AcgSoftnessClass = '纤细' | '标准' | '丰满'
export type AcgProjClass = '平臀' | '标准' | '翘臀'
export type AcgThighClass = '细腿' | '标准' | '肉腿'

// 注释：生成偏置区间（仅用于人设先验的抽样权重；不是条件/档位）。
// 1 = 不改变；>1 提高该类权重；<1 降低；0 压制；多层乘算。
export interface AcgBiasDef {
  height?: Partial<Record<AcgHeightFineClass, number>>
  bfp?: Partial<Record<AcgSoftnessClass, number>>
  bust?: Partial<Record<AcgChestFineClass, number>>
  cup?: Partial<Record<AcgChestFineClass, number>>
  hip?: Partial<Record<AcgHipFineClass, number>>
  proj?: Partial<Record<AcgProjClass, number>>
  thigh?: Partial<Record<AcgThighClass, number>>
}
export interface AcgOptionalBiasDef {
  name: string
  probability: number
  bias: AcgBiasDef
}
export interface AcgArchetypeDef {
  weight: number
  examples?: string[]
  bias?: AcgBiasDef
  optional?: AcgOptionalBiasDef[]
  global_offset?: number
  chest_offset?: number
}

// ACG 体脂：三分类混合（纤细/标准/丰满）。
export interface AcgBodyFatClassDef {
  weight: number
  mean: number
  sd: number
  min: number
  max: number
}
export interface AcgBodyFatGenerationDef {
  classes: AcgBodyFatClassDef[]
}
export interface BodyShapeAcgBodyFatDef {
  sex?: 'female' | 'male'
  fallback?: BodyShapeBodyFatFallbackDef
  generation?: AcgBodyFatGenerationDef
  growth?: FeatureGrowthDef
}

// ACG 体重：由体脂 → BMI → 体重（不是独立单峰体重分布）。
export interface AcgWeightGenerationDef {
  bmi_base: number
  bmi_bfp_coef: number
  bmi_noise_sd: number
  bmi_bounds: [number, number]
  bmi_low_tail_prob?: number
  bmi_low_tail?: [number, number]
  bmi_high_tail_prob?: number
  bmi_high_tail?: [number, number]
  weight_bounds: [number, number]
}
export interface BodyShapeAcgWeightDef {
  sex?: 'female' | 'male'
  fallback?: BodyShapeWeightFallbackDef
  generation?: AcgWeightGenerationDef
  growth?: FeatureGrowthDef
}

// ACG 肩宽：身高条件项（height_coef × (H − height_bar)）。
export interface AcgShoulderGenerationDef extends ShoulderGenerationDef {
  height_bar: number
  height_coef: number
}
export interface BodyShapeAcgShoulderDef {
  sex?: 'female' | 'male'
  fallback?: BodyShapeShoulderFallbackDef
  generation?: AcgShoulderGenerationDef
  growth?: FeatureGrowthDef
}

// ACG 段：身高/围度/腿长复用既有子类型；体重/体脂/肩宽用 ACG 生成规则。
export interface BodyShapeAcgDef {
  timing?: AcgTimingDef
  archetypes_enabled?: boolean
  archetypes?: Record<string, AcgArchetypeDef>
  height?: BodyShapeHeightDef
  weight?: BodyShapeAcgWeightDef
  body_fat?: BodyShapeAcgBodyFatDef
  shoulder?: BodyShapeAcgShoulderDef
  circumference?: BodyShapeCircumferenceDef
  leg?: BodyShapeLegDef
}

// 投影配置：可信上限（support_ceiling）/相关性告警（correlation）与每通道上限。
export interface BodyShapeProjectionLimitDef {
  plausible_max?: number
  warn_at?: number
}
export interface BodyShapeProjectionDef {
  support_ceiling?: 'clamp' | 'warn' | 'off'
  correlation?: 'warn' | 'clamp' | 'off'
  correlation_bust_height_max?: number
  correlation_bmi?: [number, number]
  limits?: Record<string, BodyShapeProjectionLimitDef>
}

// 注释：女性形状分类（胸型/八字奶/阴唇形状）——出生或生成即定，全年龄不变（不参与成长）；
// 写实/ACG 共用同一套数据与算法。胸型存基础三型（水滴/圆润/竹笋），大小只影响显示名；
// 八字奶是基础三型之外都可能存在的外扩布尔值。
export interface ShapeFallbackDef {
  胸型: string
  八字奶: boolean
  阴唇形状: string
}
export interface BreastShapeGenerationDef {
  type_weights: Record<string, number>
  outer_prob: number
}
export interface LabiaShapeGenerationDef {
  weights: Record<string, number>
}
export interface ShapeGenerationDef {
  breast: BreastShapeGenerationDef
  labia: LabiaShapeGenerationDef
}
export interface BodyShapeShapeDef {
  sex?: 'female' | 'male'
  fallback?: ShapeFallbackDef
  generation?: ShapeGenerationDef
}

export interface BodyShapeDef {
  sex_to_apply?: 'female' | 'male'   // 性别闸（缺省 female）；本引擎 性别 1=男 2=女
  default_mode?: BodyShapeMode       // 写实/ACG 默认模式（缺省 写实）；角色 body_shape.模式 覆盖
  default_anchor_age?: number       // 定型快照缺省年龄（缺省 18）
  projection?: BodyShapeProjectionDef // 投影配置：可信上限/相关性/每通道上限
  height?: BodyShapeHeightDef   // 身高：定型基准 + 随机分布 + 0–15 成长；当前档派生标签
  weight?: BodyShapeWeightDef   // 体重：定型基准 + 随机分布 + 0–18 成长；无档位/镜像
  body_fat?: BodyShapeBodyFatDef // 体脂率：定型基准 + 随机分布 + 0–16 成长；无档位/镜像
  shoulder?: BodyShapeShoulderDef // 肩宽：定型基准 + 随机分布 + 0–18 成长；骨架代理/比值派生
  circumference?: BodyShapeCircumferenceDef // 围度：独立算法库；胸/臀唯一 canonical 数值源
  leg?: BodyShapeLegDef         // 腿长：身高锚点 × 腿身比 D 因子 + 0–15 成长；15 岁成熟
  male?: BodyShapeMaleDef       // 男性四量：独立段，按角色性别分派；女性段零改动
  acg?: BodyShapeAcgDef         // ACG 女角色：独立段，按模式分派；写实段零改动
  shape?: BodyShapeShapeDef     // 女性形状分类（胸型/八字奶/阴唇形状）：生成即定，无成长；写实/ACG 共用
  penis?: BodyShapePenisDimDef  // 阴茎：定型基准 + 膨胀系数 + 最大硬度；normal max 档派生镜像
  vagina?: BodyShapeVaginaDef   // 阴道：定型基准静息值 + 三系数 + 状态；成年/儿童按各自成长数据
}

