// 参数刻度解析（纯函数）：连续数值 → 展示档位。档位永不存档。
import type { ScaleDef, Tier } from '../types'

/**
 * ordered  ：min 闭 max 开；低于首档收边到首档，高于末档收边到末档。
 * centered ：按 |value - center| 落带；中性带内返回 neutral，两侧标签各自取。
 *            距离超过最后一个距离时沿用最后一档标签（收边）。
 */
export function tierOf(scale: ScaleDef, value: number): Tier | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null

  if (scale.kind === 'ordered') {
    const list = scale.brackets
    if (!list.length) return null
    const hit = list.find(b => value >= b.min && value < b.max)
    const bracket = hit ?? (value < list[0].min ? list[0] : list[list.length - 1])
    return {
      kind: 'ordered',
      scale: scale.id,
      id: bracket.id,
      label: bracket.label,
      index: list.indexOf(bracket),
      min: bracket.min,
      max: bracket.max,
    }
  }

  const distance = Math.abs(value - scale.center)
  if (distance < scale.neutralRadius) {
    return {
      kind: 'centered',
      scale: scale.id,
      label: scale.neutralLabel,
      side: 'neutral',
      band: 0,
      distance,
      neutral: true,
    }
  }
  const side = value < scale.center ? 'low' : 'high'
  const labels = side === 'low' ? scale.lowLabels : scale.highLabels
  let band = 1
  for (const d of scale.distances) {
    if (distance >= d) band += 1
  }
  band = Math.min(band, scale.distances.length)
  return {
    kind: 'centered',
    scale: scale.id,
    label: labels[Math.min(band - 1, labels.length - 1)],
    side,
    band,
    distance,
    neutral: false,
  }
}
