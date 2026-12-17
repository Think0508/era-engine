// 单个部位的多层合成（纯函数）：直接可见度、轮廓度、暴露度。
//
// 层序从外到内：
//   可见度  V = Π (1 - o_i)，o_i = 覆盖度 × (1 - 透明度)   （乘法可交换，顺序无关）
//   轮廓度  外层先分配，内层只吃外层的透射余量：
//            remaining = 1
//            contrib_i = s_i × o_i × remaining
//            shape     = 1 - (1 - shape) × (1 - contrib_i)
//            remaining ×= (1 - o_i)
//   暴露度  E = 1 - V × (1 - kShape × shape)（只需暴露度的部位省略 shape 项）
import type { CoverLayer, RegionDef, RegionState, Tuning } from '../types'

const byOuterFirst = (a: CoverLayer, b: CoverLayer): number =>
  b.layer - a.layer || b.order - a.order

export function composeRegion(layers: CoverLayer[], region: RegionDef, tuning: Tuning): RegionState {
  if (!region.exposure && !region.silhouette) {
    return { visibility: 1, skinExposure: 0, silhouette: 0, exposure: 0 }
  }
  const sorted = [...layers].sort(byOuterFirst)

  let visibility = 1
  for (const l of sorted) visibility *= 1 - l.coverage * (1 - l.transparency)

  let silhouette = 0
  if (region.silhouette) {
    let remaining = 1
    for (const l of sorted) {
      const opacity = l.coverage * (1 - l.transparency)
      const contribution = l.silhouette * opacity * remaining
      silhouette = 1 - (1 - silhouette) * (1 - contribution)
      remaining *= 1 - opacity
    }
  }

  const skinExposure = 1 - visibility
  const exposure = region.exposure
    ? 1 - visibility * (1 - tuning.shapeWeight * silhouette)
    : 0
  return { visibility, skinExposure, silhouette, exposure }
}
