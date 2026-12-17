// 单件服装部件的有效参数（纯函数）
import type { ClothingPart, MaterialDef, PartEffective, StyleDef, Tuning } from '../types'

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v
}

/** 有效透明度/轮廓度/色情值 = 样式额定 + 材质/厚度/湿润/破损/合体度修正。 */
export function effectivePart(
  part: ClothingPart,
  style: StyleDef,
  material: MaterialDef | undefined,
  tuning: Tuning,
): PartEffective {
  const thickness = part.thickness ?? 0
  const wetness = clamp01(part.wetness ?? 0)
  const damage = part.durability === undefined ? 0 : clamp01(1 - part.durability / 100)
  const fit = part.fit === undefined ? 0.5 : clamp01(part.fit / 100)

  // 厚度 → 透明度的系数归材质（材质缺失时用全局兜底）。
  const thicknessCoeff = material ? material.thicknessTransparency : tuning.thicknessTransparency
  const transparency = clamp01(
    style.transparency
    + (material?.transparency ?? 0)
    + thickness * thicknessCoeff
    + wetness * (material?.wetTransparency ?? 0)
    + damage * tuning.damageTransparency,
  )

  const silhouette = clamp01(
    style.silhouette
    + (material?.silhouette ?? 0)
    + (fit - 0.5) * tuning.fitSilhouette
    + thickness * tuning.thicknessSilhouette
    - wetness * tuning.wetSilhouette
    - damage * tuning.damageSilhouette,
  )

  const erotic = clamp(
    style.erotic
    + tuning.eroticTransparency * (transparency - tuning.eroticTransparencyRef)
    + tuning.eroticSilhouette * (silhouette - tuning.eroticSilhouetteRef),
    0,
    100,
  )

  return { transparency, silhouette, erotic }
}
