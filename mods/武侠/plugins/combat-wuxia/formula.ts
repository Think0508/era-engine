// 注释：combat-wuxia 公式层（纯函数 + 中间量通道词表）——2026-12-26 修订（毒 v1.2 / 防御·命中·连动·阴阳）
//
// ⚠️ 侧前缀命名铁律（2026-09-11）：技能侧与人物侧存在**同名维度**，一律带侧前缀，杜绝
//    "用人物厚重去改技能厚重"这类串线：
//      技能侧四维：技能轻灵 / 技能厚重 / 技能巧技 / 技能毒性   ← 技能 style 表（可缺省 = 0）
//      人物侧四维：人物轻灵 / 人物厚重 / 人物巧技 / 人物毒功   ← 角色 base 属性（人物毒功=第四维积累值）
//    风格系数只用前三维（技能三维 × 人物三维）；精通系数只吃人物三维；
//    技能毒性 / 人物毒功 走独立毒线（毒功系数、毒功精通系数）——**不进风格系数与精通系数**。
//    除数差异也是绊线：技能侧 /1000、人物侧 /50、毒功精通 /200。
//
// 公式（唯一权威定义；index.ts 的钩子只做取值与接线）：
//   命中：准头 = 轻功系数×1 + 灵敏×1（各自下限 0）
//         比率 r = 准头攻 /(准头攻 + 准头守)（双方全 0 → 0.5）
//         命中率 = clamp(90 + (r − 0.5)×90 + 攻方 hit_bonus − 守方 dodge_bonus
//                        + 通道「命中率」(0 基准) − 通道「闪避率」(0 基准), 5, 95)
//   伤害（每段一次；标准系/暗毒系）：
//         力道项 = 力道×3（暗毒系：灵敏×3）
//         武功威力 = power × 威力曲线(L) / 段数
//         阴阳适性倍率 = 1 + (招式适性 × 当前内功对应适性) / 10000
//                    （阴招取内功阴 / 阳招取内功阳 / 调和取内功 max(阴,阳)；
//                      无适性或无内功 = 1.0；负值不截断倍率）
//         伤害 = [(力道项 + 武功威力 + 武器项) × (1 + 武功系数/1000) × 风格系数 × 精通系数
//                + 当前内力/25] × 阴阳适性倍率 + 其他加成
//   毒（v1.2）：
//         M = 该段武功威力 × (1 + 暗毒系数/1000) × 毒功系数 × 毒功精通系数
//         毒功系数 = (1 + 技能毒性/1000) × (1 + 人物毒功/50)
//         毒功精通系数 = 1 + 人物毒功/200
//         即时：M′ = M 过通道「毒伤害」→ 并入该段基础伤害（同一次判定）
//         持续：每回合开始 (1 + 0.25×(k−1)) × (1%×目标气血上限 + M×0.1) → 过「毒伤害」→ 扣血
//   防御：D = (根骨×1 + 定力×1) × (1+defense_mult) 再过通道「防御」
//         减伤率 = min(75%, D / (D + 500))；最终伤害 ×(1 − 减伤率)
//
// ⚠️ 本文件不 import combat-base（父插件源文件——引擎在加载时建立链接，不跨插件 import）。
//    通道读取/应用在此按 combat-base/formula-channels.ts 的同一语义本地实现（3 行），
//    语义一致性由 formula-channels.test.ts 的交叉断言守住。

export type ChannelMode = 'flat' | 'percent' | 'set'

export interface ChannelMod { flat: number; percent: number; set?: number }
export type ChannelBag = Record<string, ChannelMod>

/** 通道应用：base' = set ?? base ；value = (base' + flat) × (1 + percent) */
export function applyChannel(base: number, mod: ChannelMod | undefined): number {
  if (!mod) return base
  const b = mod.set !== undefined ? mod.set : base
  return (b + (mod.flat ?? 0)) * (1 + (mod.percent ?? 0))
}

export function channelOf(bag: ChannelBag | undefined, channel: string): ChannelMod | undefined {
  return bag?.[channel]
}

// ── 通道词表（天赋/效果常改、且改属性达不到的介入点）─────────────────────
// 判据：① 天赋常改 ② 改属性达不到 ③ 改完影响本次计算
// 被剪掉的（改属性即可表达、或已有统计键落点）：武器项/武功系数/精通系数/内力项/
//   基础命中率/K/准头比率（属性或常量）、基础伤害/受伤/暴击率/暴击倍率（= damage_out/damage_in/
//   crit_rate/crit_mul 既有统计键）。要加回来 = 注册表加一行 + 公式里读一行。
//   （注：力道项/灵敏项曾在此列，后为「截脉」加回并注册——见下面 CH.STAT_POWER / CH.STAT_AGI）

export const CH = {
  /** 先攻值（initiative） */
  INIT: '先攻',
  /** 最终命中率附加（攻方，0 基准） */
  HIT: '命中率',
  /** 命中率扣减（守方，0 基准） */
  DODGE: '闪避率',
  /** 浮动系数（默认 0.9–1.1 随机） */
  FLOAT: '浮动系数',
  /** 防御值（set 0 = 无视防御） */
  DEFENSE: '防御',
  /** 最终伤害（扣防御**之后**的最后一道修正；攻守双方写入合并后只应用一次。set 0 = 免疫该次伤害） */
  FINAL: '最终伤害',
  /** 该段武功威力 */
  POWER: '武功威力',
  /** 风格系数 */
  STYLE: '风格系数',
  /** 公式末尾平加伤害（只认 flat/set） */
  EXTRA: '其他加成',
  /** 毒伤害减免（v1.2：即时毒伤与持续毒伤共用；set 0 = 免疫毒伤） */
  POISON: '毒伤害',
  /** 准头（攻/守两侧，0 基准之上的比例修正）：失势 = 守方 ×0.5、致盲 = 攻方 ×0.7 */
  AIM: '准头',
  /** 伤害公式的属性分项（力道×3 / 灵敏×3）：截脉 = 力道项 ×0.7 */
  STAT_POWER: '力道项',
  STAT_AGI: '灵敏项',
} as const

export interface WuxiaChannelDef {
  id: string
  label: string
  description: string
}

/** 失血先攻：把带 `lostHpScale` 的「先攻」天赋修正按失血比例换算成 flat/percent。
 *  数据侧：天赋 modifier `formula = "combat_initiative"`，`multiply` = 满血损耗时的比例增量。 */
export function lostHpInitiative(
  mods: Array<{ channel?: string; flat?: number; percent?: number; lostHpScale?: boolean }> | undefined,
  lostHpRatio: number,
): { flat: number; percent: number } {
  let flat = 0
  let percent = 0
  const ratio = Math.max(0, Math.min(1, lostHpRatio))
  for (const m of mods ?? []) {
    if (m?.channel !== CH.INIT || !m.lostHpScale) continue
    flat += (m.flat ?? 0) * ratio
    percent += (m.percent ?? 0) * ratio
  }
  return { flat, percent }
}

export const WUXIA_CHANNEL_DEFS: WuxiaChannelDef[] = [
  { id: CH.INIT, label: '先攻', description: '先攻比较值（默认 = 轻功系数）：flat/percent/set' },
  { id: CH.HIT, label: '命中率', description: '最终命中率附加（攻方，0 基准；flat=点数，percent=倍率，set=覆盖贡献；最终命中率夹在 5–95）' },
  { id: CH.DODGE, label: '闪避率', description: '守方侧命中率扣减（0 基准；与「命中率」相减）' },
  { id: CH.FLOAT, label: '浮动系数', description: '伤害浮动（默认 0.9–1.1；set 1.0 = 稳定输出）' },
  { id: CH.DEFENSE, label: '防御', description: '防御值 D（根骨×1+定力×1；flat=平加，percent=倍率，set 0 = 无视防御）；减伤率 = D/(D+500)，封顶 75%' },
  { id: CH.FINAL, label: '最终伤害', description: '扣防御**之后**的最后一道修正（flat=平加，percent=倍率，set 0 = 该次伤害归 0）；攻守双方的修正合并后只应用一次' },
  { id: CH.POWER, label: '武功威力', description: '该段武功威力（power×威力曲线/段数）：flat/percent/set' },
  { id: CH.STYLE, label: '风格系数', description: '风格系数 (轻²+厚²+巧²)/(轻+厚+巧)：flat=平加，percent=×1.1 类加成，set=覆盖' },
  { id: CH.EXTRA, label: '其他加成', description: '公式末尾平加伤害（只认 flat/set；percent 对 0 基准无效）' },
  { id: CH.POISON, label: '毒伤害', description: '毒伤害减免（即时毒伤与持续毒伤共用；flat 平减、percent 百分比、set 0 = 免疫毒伤。只作用于伤害数字，不阻止挂毒）' },
  { id: CH.AIM, label: '准头', description: '准头（轻功系数+灵敏）的比例修正：percent -0.5 = 闪避/命中能力减半（失势/致盲用它；「命中率/闪避率」是 0 基准，percent 对它们无效）' },
  { id: CH.STAT_POWER, label: '力道项', description: '伤害公式的力道项（力道×3）的比例修正：percent -0.3 = 力道减三成（截脉用它）' },
  { id: CH.STAT_AGI, label: '灵敏项', description: '暗毒系伤害公式的灵敏项（灵敏×3）的比例修正' },
]

// ── 侧前缀类型（技能侧四维 / 人物侧四维）────────────────────────────────

/** 技能 style 表四维（可缺省；武功无该系风格 = 0） */
export interface SkillStyleValues {
  轻灵?: number
  厚重?: number
  巧技?: number
  毒性?: number
}

/** 人物四维（角色 base 属性；人物毒功 = 与轻灵/厚重/巧技同档的第四维积累值） */
export interface CharStyleValues {
  轻灵?: number
  厚重?: number
  巧技?: number
  毒功?: number
}

// ── 公式常量（常量即不注册通道；要变成可被天赋改，注册通道再读即可）────────

export const BASE_HIT_RATE = 90      // 基础命中率（%）
export const HIT_K = 90              // 准头比率修正幅度（%）；命中率再做 5–95 截断
export const HIT_RATE_FLOOR = 5      // 实际命中率下限（%）
export const HIT_RATE_CEIL = 95      // 实际命中率上限（%）
export const AIM_W_QINGGONG = 1      // 准头 = 轻功系数×1 + 灵敏×1
export const AIM_W_AGI = 1
export const DEFENSE_K = 500         // 减伤率 = D / (D + 500)
export const DEFENSE_DR_CAP = 0.75   // 防御减伤上限 75%
export const COEFF_DIVISOR = 1000    // 武功系数 → 1 + 系数/1000
export const SKILL_STYLE_DIVISOR = 1000   // 技能风格/技能毒性除数
export const CHAR_STYLE_DIVISOR = 50      // 人物风格/人物毒功除数
export const MASTERY_DIVISOR = 250        // 精通系数 = 1 + 人物三值和/250
export const POISON_MASTERY_DIVISOR = 200 // 毒功精通系数 = 1 + 人物毒功/200
export const POISON_HP_RATE = 0.01        // 持续毒伤：1% × 目标气血上限
export const POISON_M_RATE = 0.1          // 持续毒伤：M × 0.1
export const POISON_K_STEP = 0.25         // 持续毒伤：k 每级 +25%
export const DEF_CON = 1.0
export const DEF_WILL = 1.0
export const MP_DIVISOR = 25

/** 人物风格三维（风格系数/精通系数的输入维度——毒功不在此列） */
export const STYLE_KEYS = ['轻灵', '厚重', '巧技'] as const
/** 技能风格四维（技能 style 表允许的键；毒性走独立毒线，不进风格/精通系数） */
export const SKILL_STYLE_KEYS = ['轻灵', '厚重', '巧技', '毒性'] as const

/** 准头 = 轻功系数×1 + 灵敏×1（各项下限 0——负值属性不应反向加权） */
export function aimValue(qinggong: number, agi: number): number {
  return Math.max(0, qinggong) * AIM_W_QINGGONG + Math.max(0, agi) * AIM_W_AGI
}

// ── 命中公式 ─────────────────────────────────────────────────────────────

export interface HitRateInput {
  attacker: { qinggong: number; agi: number; hitBonus: number }
  defender: { qinggong: number; agi: number; dodgeBonus: number }
  channels: { source: ChannelBag; target: ChannelBag }
}

export function computeHitRate(input: HitRateInput): { value: number; parts: Record<string, number> } {
  const atkAimBase = aimValue(input.attacker.qinggong, input.attacker.agi)
  const defAimBase = aimValue(input.defender.qinggong, input.defender.agi)
  // 通道「准头」：对现算准头做比例修正（percent -0.5 = 准头减半 → 失势/致盲的落点）
  const atkAim = Math.max(0, applyChannel(atkAimBase, channelOf(input.channels.source, CH.AIM)))
  const defAim = Math.max(0, applyChannel(defAimBase, channelOf(input.channels.target, CH.AIM)))
  const total = atkAim + defAim
  const ratio = total > 0 ? atkAim / total : 0.5
  const base = BASE_HIT_RATE + (ratio - 0.5) * HIT_K
  // 命中率/闪避率通道以 0 为基准（纯加值/覆盖），不覆盖整条公式
  const hitChannel = applyChannel(0, channelOf(input.channels.source, CH.HIT))
  const dodgeChannel = applyChannel(0, channelOf(input.channels.target, CH.DODGE))
  const raw = base + input.attacker.hitBonus - input.defender.dodgeBonus + hitChannel - dodgeChannel
  const value = Math.min(HIT_RATE_CEIL, Math.max(HIT_RATE_FLOOR, raw))
  return {
    value,
    parts: {
      准头攻基准: atkAimBase,
      准头攻: atkAim,
      准头守基准: defAimBase,
      准头守: defAim,
      准头比率: ratio,
      基础命中: base,
      攻方命中加成: input.attacker.hitBonus,
      守方闪避加成: input.defender.dodgeBonus,
      命中率通道: hitChannel,
      闪避率通道: dodgeChannel,
      命中率原始: raw,
      命中率: value,
    },
  }
}

// ── 风格 / 精通 / 威力曲线 ───────────────────────────────────────────────

/** 风格三项得分：(1 + 技能值/1000) × (1 + 人物值/50)；武功无该系风格 → 技能值 0 */
export function styleScores(技能风格: SkillStyleValues | undefined, 人物风格: CharStyleValues | undefined): number[] {
  return STYLE_KEYS.map(k => {
    const 技能值 = typeof 技能风格?.[k] === 'number' ? 技能风格[k]! : 0
    const 人物值 = typeof 人物风格?.[k] === 'number' ? 人物风格[k]! : 0
    return (1 + 技能值 / SKILL_STYLE_DIVISOR) * (1 + 人物值 / CHAR_STYLE_DIVISOR)
  })
}

/** 风格系数 = (轻²+厚²+巧²)/(轻+厚+巧)（全 0 → 1.0）；只用前三维，毒不参与 */
export function styleCoefficient(技能风格: SkillStyleValues | undefined, 人物风格: CharStyleValues | undefined): number {
  const [a, b, c] = styleScores(技能风格, 人物风格)
  const sumSq = a * a + b * b + c * c
  const sum = a + b + c
  return sum > 0 ? sumSq / sum : 1
}

/** 精通系数 = 1 + (人物轻灵 + 人物厚重 + 人物巧技) / 250（单次乘法；只吃人物三维，毒功不参与） */
export function masteryCoefficient(人物风格: CharStyleValues | undefined): number {
  let sum = 0
  for (const k of STYLE_KEYS) sum += typeof 人物风格?.[k] === 'number' ? 人物风格[k]! : 0
  return 1 + sum / MASTERY_DIVISOR
}

/** 威力曲线：默认 0.7+0.05×(L−1)；power_curve 表（[[L, 系数],...]）取 ≤L 的最大档，超出取末档 */
export function powerCurve(def: any, level: number): number {
  const curve = def?.power_curve as [number, number][] | undefined
  if (Array.isArray(curve) && curve.length > 0) {
    let best = curve[0][1]
    for (const [lv, coef] of curve) {
      if (lv <= level) best = coef
      else break
    }
    return best
  }
  return 0.7 + 0.05 * (Math.max(1, level) - 1)
}

/** 防御基准值 D = 根骨×1 + 定力×1 */
export function defenseBase(con: number, will: number): number {
  return con * DEF_CON + will * DEF_WILL
}

/** 防御值 D → 减伤率（边际递减）：D/(D+K)，封顶 75%。负值/非数按 0 处理。 */
export function defenseReduction(defense: number): number {
  if (!Number.isFinite(defense) || defense <= 0) return 0
  return Math.min(DEFENSE_DR_CAP, defense / (defense + DEFENSE_K))
}

/**
 * 阴阳适性输入（招式侧 + 当前内功侧；缺省/无 = 0）
 * 招式类型由数值自身决定：阴/阳单边、阴=阳（调和）、双 0（无适性）
 */
export interface YinYangInput {
  skillYin: number
  skillYang: number
  internalYin: number
  internalYang: number
}

export interface YinYangResult {
  /** 最终伤害倍率 = 1 + (招式适性 × 内功对应适性 / 100) / 100 */
  multiplier: number
  /** 适性增益 G = 招式适性 × 内功对应适性 / 100（百分比数值） */
  gain: number
  /** 招式侧取用的适性值 */
  skillAffinity: number
  /** 内功侧取用的适性值 */
  internalAffinity: number
  type: 'none' | 'yin' | 'yang' | 'harmony'
}

/** 阴阳适性倍率：1 + 招式适性×内功对应适性/10000；无适性/无内功 = 1.0；负值不截断 */
export function computeYinYangMultiplier(input: YinYangInput): YinYangResult {
  const skillYin = Number.isFinite(input.skillYin) ? input.skillYin : 0
  const skillYang = Number.isFinite(input.skillYang) ? input.skillYang : 0
  const internalYin = Number.isFinite(input.internalYin) ? input.internalYin : 0
  const internalYang = Number.isFinite(input.internalYang) ? input.internalYang : 0
  if (skillYin === 0 && skillYang === 0) {
    return { multiplier: 1, gain: 0, skillAffinity: 0, internalAffinity: 0, type: 'none' }
  }
  let type: YinYangResult['type']
  let skillAffinity: number
  if (skillYin === skillYang) {
    type = 'harmony'; skillAffinity = skillYin
  } else if (skillYang > skillYin) {
    type = 'yang'; skillAffinity = skillYang
  } else {
    type = 'yin'; skillAffinity = skillYin
  }
  const internalAffinity = type === 'yang' ? internalYang
    : type === 'yin' ? internalYin
      : Math.max(internalYin, internalYang)
  const gain = skillAffinity * internalAffinity / 100
  return { multiplier: 1 + gain / 100, gain, skillAffinity, internalAffinity, type }
}

// ── 伤害公式 ─────────────────────────────────────────────────────────────

export interface DamageInput {
  /** 标准系 = 力道；暗毒系 = 灵敏 */
  stat: number
  /** true = 暗毒系（属性项名用「灵敏项」，且 stat 传灵敏） */
  dark: boolean
  /** 该段武功威力 = power × 威力曲线(L) / 段数 */
  power: number
  weaponBase: number
  /** 系别系数原值（公式内 /1000） */
  categoryCoeff: number
  /** 技能风格四维（缺省 = 武功无该系风格 → 0） */
  skillStyle?: SkillStyleValues
  /** 人物风格四维（轻/厚/巧；毒功不参与本式） */
  charStyle: CharStyleValues | undefined
  /** 当前内力（已扣技能消耗） */
  mp: number
  /** 攻击方通道包 */
  channels: ChannelBag | undefined
  /** 阴阳适性（招式 × 当前内功；缺省 = 不乘，等价倍率 1.0） */
  yinYang?: YinYangInput
}

export interface DamageResult {
  value: number
  parts: Record<string, number>
}

export function computeStandardDamage(input: DamageInput): DamageResult {
  const statChannelName = input.dark ? CH.STAT_AGI : CH.STAT_POWER
  // 通道「力道项/灵敏项」：对属性分项做比例修正（percent -0.3 = 力道减三成 → 截脉的落点）
  const statTermBase = input.stat * 3
  const statTerm = Math.max(0, applyChannel(statTermBase, channelOf(input.channels, statChannelName)))
  const styleBase = styleCoefficient(input.skillStyle, input.charStyle)
  const mastery = masteryCoefficient(input.charStyle)

  // 通道：威力 / 风格系数 / 其他加成（其余分项不注册通道 → 原值）
  const power = applyChannel(input.power, channelOf(input.channels, CH.POWER))
  const style = applyChannel(styleBase, channelOf(input.channels, CH.STYLE))
  const extra = applyChannel(0, channelOf(input.channels, CH.EXTRA))
  const mpTerm = input.mp / MP_DIVISOR
  const coeffFactor = 1 + input.categoryCoeff / COEFF_DIVISOR

  const subtotal = statTerm + power + input.weaponBase
  const base = subtotal * coeffFactor * style * mastery + mpTerm
  const yy = input.yinYang ? computeYinYangMultiplier(input.yinYang) : null
  const value = (yy ? base * yy.multiplier : base) + extra

  return {
    value,
    parts: {
      [statChannelName]: statTerm,
      武功威力: power,
      武器项: input.weaponBase,
      三项小计: subtotal,
      武功系数倍率: coeffFactor,
      风格系数: style,
      精通系数: mastery,
      内力项: mpTerm,
      ...(yy ? {
        招式适性: yy.skillAffinity,
        内功适性: yy.internalAffinity,
        适性增益: yy.gain,
        阴阳适性倍率: yy.multiplier,
      } : {}),
      其他加成: extra,
      基础伤害: value,
    },
  }
}

/** 空手平A：同一标准公式，武功威力 = 0、武功系数 = 0（暗毒不适用——平A按力道轴） */
export function computeDefaultAttack(input: Omit<DamageInput, 'power' | 'dark'>): DamageResult {
  return computeStandardDamage({ ...input, power: 0, dark: false })
}

// ── 毒伤害公式（v1.2；毒线：技能毒性 × 人物毒功） ────────────────────────

export interface PoisonBaseInput {
  /** 该段武功威力 = power × 威力曲线(L) / 段数 */
  技能威力: number
  /** 人物暗毒系数（毒固定吃暗毒系数，与技能自身系别无关） */
  人物暗毒系数: number
  /** 技能毒性（技能 style.毒性；缺省 0） */
  技能毒性: number
  /** 人物毒功（人物第四维积累值；缺省 0） */
  人物毒功: number
  /** 攻击方通道包（通道「毒伤害」减免） */
  channels?: ChannelBag
}

export interface PoisonBaseResult {
  /** M：基础毒伤害**原值**——写进毒 DEBUFF（持续毒伤每回合各自再减免一次） */
  M: number
  /** M′：过通道「毒伤害」后的值——并入本次命中的基础伤害 */
  M应用: number
  parts: Record<string, number>
}

export function computePoisonBase(input: PoisonBaseInput): PoisonBaseResult {
  const 暗毒倍率 = 1 + input.人物暗毒系数 / COEFF_DIVISOR
  const 毒功系数 = (1 + input.技能毒性 / SKILL_STYLE_DIVISOR) * (1 + input.人物毒功 / CHAR_STYLE_DIVISOR)
  const 毒功精通系数 = 1 + input.人物毒功 / POISON_MASTERY_DIVISOR
  const M = input.技能威力 * 暗毒倍率 * 毒功系数 * 毒功精通系数
  const M应用 = Math.max(0, applyChannel(M, channelOf(input.channels, CH.POISON)))
  return {
    M,
    M应用,
    parts: {
      技能威力: input.技能威力,
      暗毒倍率: 暗毒倍率,
      毒功系数: 毒功系数,
      毒功精通系数: 毒功精通系数,
      基础毒伤害: M,
      毒伤害减免后: M应用,
    },
  }
}

export interface PoisonDotInput {
  /** 毒等级 k（1=毒 / 2=猛毒 / 3=剧毒） */
  k: number
  /** 施加时快照的基础毒伤害原值 */
  M: number
  /** 目标气血上限 */
  maxHp: number
  /** 目标通道包（通道「毒伤害」减免） */
  channels?: ChannelBag
}

/** 毒伤原值 → 过通道「毒伤害」→ 取整（即时毒伤与持续毒伤共用同一减免落点） */
export function applyPoisonMitigation(raw: number, channels?: ChannelBag): number {
  return Math.max(0, Math.round(applyChannel(raw, channelOf(channels, CH.POISON))))
}

/** 单层持续毒伤基准 = 1%×气血上限 + M×0.1（层数倍率由实例的 growth 负责） */
export function poisonDotBase(maxHp: number, M: number): number {
  return maxHp * POISON_HP_RATE + M * POISON_M_RATE
}

/** 持续毒伤 = (1 + 0.25×(k−1)) × (1%×气血上限 + M×0.1) → 过通道「毒伤害」→ 取整 */
export function computePoisonDot(input: PoisonDotInput): DamageResult {
  const 等级倍率 = 1 + POISON_K_STEP * (input.k - 1)
  const 上限项 = input.maxHp * POISON_HP_RATE
  const M项 = input.M * POISON_M_RATE
  const raw = 等级倍率 * (上限项 + M项)
  const value = applyPoisonMitigation(raw, input.channels)
  return {
    value,
    parts: {
      毒等级: input.k,
      等级倍率: 等级倍率,
      上限项: 上限项,
      M项: M项,
      毒伤害原值: raw,
      毒伤害减免后: value,
      M快照: input.M,
    },
  }
}
