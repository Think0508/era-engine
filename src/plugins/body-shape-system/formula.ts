// 注释：身体特征状态模型——纯数学层（零 core/entity 依赖，可直接单测）。
//
// 约定：
//   - S 为百分制 0–100（性兴奋度 = 相对硬度百分比）；所有通道参数与 S 同单位。
//   - 长度/围度 = 正常通道（Hill，锚点 S_anchor 归一为 1）+ 超常通道（smoothstep，S>S_anchor 才生效）。
//   - authored 基准存 S_reference（默认 83）的值；由它反推疲软基准 D0 = D_ref / A(S_ref)。
//   - 硬度不在这里：相对硬度 = S，当前硬度 = A_max × S / 100（见 penis.ts）。

export interface ChannelModel {
  s0: number          // 通道开始响应的 S
  k: number           // Hill 半饱和参数
  n: number           // Hill 陡峭度
  superDelta: number  // 超常额外比例（0.20 = +20%）
}

export interface FeatureStateModel {
  reference: number   // S_ref（authored 基准，默认 83）
  anchor: number      // S_anchor（正常最大，默认 91）
  theory: number      // S_theory（理论上限，默认 100）
  length: ChannelModel
  girth: ChannelModel
}

export function clampState(s: number, theory: number): number {
  if (!Number.isFinite(s)) return 0
  if (s <= 0) return 0
  if (s >= theory) return theory
  return s
}

// Hill：H(S) = x^n / (x^n + K^n)，x = max(S - s0, 0)。
// 用 1/(1+(K/x)^n) 的等价写法，避免 x^n 下溢导致 0/0。
export function hill(s: number, ch: ChannelModel): number {
  const x = Math.max(s - ch.s0, 0)
  if (x <= 0) return 0
  return 1 / (1 + Math.pow(ch.k / x, ch.n))
}

// 正常通道归一：f(S) = min(1, H(S) / H(S_anchor))；S ≥ anchor 恒为 1。
export function normalFactor(s: number, ch: ChannelModel, anchor: number): number {
  const ha = hill(anchor, ch)
  if (!(ha > 0)) return 0
  return Math.min(1, hill(s, ch) / ha)
}

// 超常通道：t = clamp((S-anchor)/(theory-anchor), 0, 1)；h = 3t² - 2t³。
export function superFactor(s: number, anchor: number, theory: number): number {
  if (!(theory > anchor)) return 0
  const t = Math.min(1, Math.max(0, (s - anchor) / (theory - anchor)))
  return 3 * t * t - 2 * t * t * t
}

// A(S) = 1 + (k-1)·f(S)
export function advanceFactor(s: number, k: number, ch: ChannelModel, anchor: number): number {
  return 1 + (k - 1) * normalFactor(s, ch, anchor)
}

// 由 authored 参考值反推疲软基准：D0 = D_ref / A(S_ref)
export function flaccidFromReference(refValue: number, k: number, ch: ChannelModel, model: FeatureStateModel): number {
  const a = advanceFactor(model.reference, k, ch, model.anchor)
  return a > 0 ? refValue / a : refValue
}

// D(S) = D0 · A(S) · B(S)，B(S) = 1 + δ·h(S)
export function resolveFromBase(base: number, k: number, ch: ChannelModel, s: number, model: FeatureStateModel): number {
  const a = advanceFactor(s, k, ch, model.anchor)
  const b = 1 + ch.superDelta * superFactor(s, model.anchor, model.theory)
  return base * a * b
}

// 由 authored 参考值直接算任意 S（等价于 flaccidFromReference + resolveFromBase）
export function resolveFromReference(refValue: number, k: number, ch: ChannelModel, s: number, model: FeatureStateModel): number {
  return resolveFromBase(flaccidFromReference(refValue, k, ch, model), k, ch, s, model)
}

// 正常最大（S=anchor，超常项为 0）
export function normalMaxFromReference(refValue: number, k: number, ch: ChannelModel, model: FeatureStateModel): number {
  return resolveFromReference(refValue, k, ch, model.anchor, model)
}

// 超常最大（S=theory）
export function superMaxFromReference(refValue: number, k: number, ch: ChannelModel, model: FeatureStateModel): number {
  return resolveFromReference(refValue, k, ch, model.theory, model)
}

// 模型合法性（供测试/运行时防御；加载期由 mod-parse 做同名校验并带文件路径报错）
export function validateModel(m: FeatureStateModel): string[] {
  const errs: string[] = []
  const finite = (v: any): boolean => typeof v === 'number' && Number.isFinite(v)
  if (!finite(m.reference) || !finite(m.anchor) || !finite(m.theory)) {
    return ['reference/anchor/theory must be finite numbers']
  }
  if (!(m.reference > 0 && m.reference < m.anchor && m.anchor < m.theory)) {
    errs.push(`需满足 0 < reference(${m.reference}) < anchor(${m.anchor}) < theory(${m.theory})`)
  }
  const channels: [string, ChannelModel][] = [['length', m.length], ['girth', m.girth]]
  for (const [name, ch] of channels) {
    if (!finite(ch.s0) || !finite(ch.k) || !finite(ch.n) || !finite(ch.superDelta)) {
      errs.push(`${name} 参数必须是有限数字`)
      continue
    }
    if (!(ch.s0 >= 0 && ch.s0 < m.anchor)) errs.push(`${name}.s0 需满足 0 ≤ s0 < anchor`)
    if (!(ch.k > 0)) errs.push(`${name}.k 必须 > 0`)
    if (!(ch.n > 0)) errs.push(`${name}.n 必须 > 0`)
    if (!(ch.superDelta >= 0)) errs.push(`${name}.super_delta 必须 ≥ 0`)
    if (hill(m.anchor, ch) <= 0) errs.push(`${name} 在 anchor 处 H=0（s0 必须小于 anchor）`)
  }
  return errs
}
