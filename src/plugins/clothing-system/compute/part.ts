// 单件服装部件的有效参数（纯函数）
//
// 统一规则（2026-12-17 语义收口）：
//   透明度修正 = 材质 + 厚度(材质系数) + 湿润
//   轮廓度修正 = 材质 + 厚度(材质系数) + 合体度
// 样式的额定值是基准（部位级 cover 覆盖的是“样式在该部位的值”），材质修正永远叠加在它之上。
// 破损不混入这两条公式：耐久度是独立状态（档位展示；以后按部位降低覆盖度）。
import type { ClothingPart, CoverDef, MaterialDef, PartEffective, StyleDef, Tuning } from '../types'

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v
}

/** 材质/厚度/湿润/合体度对部件整体值的修正量。 */
export interface MaterialEffect {
  transparency: number
  silhouette: number
}

export function materialEffect(
  part: ClothingPart,
  material: MaterialDef | undefined,
  tuning: Tuning,
): MaterialEffect {
  const thickness = part.thickness ?? 0
  const wetness = clamp01(part.wetness ?? 0)
  const fit = part.fit === undefined ? 0.5 : clamp01(part.fit / 100)
  return {
    transparency:
      (material?.transparency ?? 0)
      + thickness * (material?.thicknessTransparency ?? 0)
      + wetness * (material?.wetTransparency ?? 0),
    silhouette:
      (material?.silhouette ?? 0)
      + thickness * (material?.thicknessSilhouette ?? 0)
      + (fit - 0.5) * tuning.fitSilhouette,
  }
}

/** 部件整体有效参数（用于汇总）。 */
export function effectivePart(
  part: ClothingPart,
  style: StyleDef,
  material: MaterialDef | undefined,
  tuning: Tuning,
): PartEffective {
  const effect = materialEffect(part, material, tuning)
  const transparency = clamp01(style.transparency + effect.transparency)
  const silhouette = clamp01(style.silhouette + effect.silhouette)
  const erotic = clamp(
    style.erotic
    + tuning.eroticTransparency * (transparency - tuning.eroticTransparencyRef)
    + tuning.eroticSilhouette * (silhouette - tuning.eroticSilhouetteRef),
    0,
    100,
  )
  return { transparency, silhouette, erotic }
}

/** 部位级有效参数：cover 覆盖样式的额定值，材质修正仍在其上叠加。 */
export function effectiveCover(
  cover: CoverDef,
  part: ClothingPart,
  style: StyleDef,
  material: MaterialDef | undefined,
  tuning: Tuning,
): { transparency: number; silhouette: number } {
  const effect = materialEffect(part, material, tuning)
  return {
    transparency: clamp01((cover.transparency ?? style.transparency) + effect.transparency),
    silhouette: clamp01((cover.silhouette ?? style.silhouette) + effect.silhouette),
  }
}
