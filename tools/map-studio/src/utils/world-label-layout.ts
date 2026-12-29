export interface ViewBoxLike {
  x: number
  y: number
  w: number
  h: number
}

export type WorldLabelCategory = 'city' | 'mountain' | 'water-road' | 'sect' | 'estate'

export interface WorldLabelItem {
  id: string
  name: string
  category: WorldLabelCategory
  /** Geographic anchor in viewBox units (layout position center). */
  anchorX: number
  anchorY: number
  /** Selected / route-highlighted labels are always shown and placed first. */
  forceVisible: boolean
}

export interface ScreenPoint {
  x: number
  y: number
}

export interface WorldLabelPlacement {
  id: string
  /** When false only the geographic anchor marker is drawn (until user zooms in). */
  showTag: boolean
  /** Tag pill center in viewBox units. */
  cx: number
  cy: number
  /** Tag pill size in viewBox units. */
  w: number
  h: number
  /** Optional leader line from anchor to pill edge, in viewBox units. */
  leaderFrom: ScreenPoint | null
  leaderTo: ScreenPoint | null
}

interface ScreenRect {
  x: number
  y: number
  w: number
  h: number
}

const TAG_FONT_PX = 11.5
const TAG_H_PX = 23
const GAP_X_PX = 3
const GAP_Y_PX = 2
const SCREEN_PAD_PX = 6

export function worldTagScreenWidth(name: string): number {
  return 24 + Math.max(2, [...name].length) * TAG_FONT_PX
}

function tierOf(item: WorldLabelItem): number {
  if (item.forceVisible) return 0
  switch (item.category) {
    case 'city':
      return 1
    case 'mountain':
      return 2
    case 'water-road':
      return 3
    case 'sect':
      return 4
    default:
      return 5
  }
}

/**
 * Candidate pill-center offsets from the anchor (screen px).
 * Ordered by cartographic preference: directly above, below, diagonals, sides, then widening rings.
 */
function candidateOffsets(wPx: number, wide: boolean): { dx: number; dy: number; dist: number }[] {
  const hw = wPx / 2
  const near: [number, number][] = [
    [0, -20.5],
    [0, 20.5],
    [hw + 10, -20.5],
    [-hw - 10, -20.5],
    [hw + 10, 20.5],
    [-hw - 10, 20.5],
    [hw + 11, 0],
    [-hw - 11, 0],
  ]
  const mid: [number, number][] = [
    [0, -44],
    [0, 44],
    [hw + 26, -40],
    [-hw - 26, -40],
    [hw + 26, 40],
    [-hw - 26, 40],
    [hw + 34, 0],
    [-hw - 34, 0],
  ]
  const far: [number, number][] = []
  for (let ring = 0; ring < 3; ring += 1) {
    const ry = 68 + ring * 28
    const extra = 52 + ring * 30
    const dirs: [number, number][] = [
      [0, -1],
      [0.7, -0.7],
      [1, 0],
      [0.7, 0.7],
      [0, 1],
      [-0.7, 0.7],
      [-1, 0],
      [-0.7, -0.7],
    ]
    for (const [ux, uy] of dirs) {
      far.push([ux === 0 ? 0 : ux * (hw + extra), uy * ry])
    }
  }
  const extraRings: [number, number][] = []
  if (wide) {
    for (let ring = 0; ring < 5; ring += 1) {
      const ry = 150 + ring * 36
      const extra = 115 + ring * 42
      for (let k = 0; k < 16; k += 1) {
        const a = (k / 16) * Math.PI * 2 - Math.PI / 2
        extraRings.push([Math.cos(a) * (hw + extra), Math.sin(a) * ry])
      }
    }
  }
  return [...near, ...mid, ...far, ...extraRings].map(([dx, dy]) => ({
    dx,
    dy,
    dist: Math.hypot(dx, dy),
  }))
}

function intersectsWithMargin(a: ScreenRect, b: ScreenRect): number {
  const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  if (overlapX <= 0 || overlapY <= 0) return 0
  return overlapX * overlapY
}

function overlapsAny(rect: ScreenRect, placed: readonly ScreenRect[]): boolean {
  for (const p of placed) {
    if (intersectsWithMargin(rect, p) > 0) return true
  }
  return false
}

function overlapAreaSum(rect: ScreenRect, placed: readonly ScreenRect[]): number {
  let sum = 0
  for (const p of placed) sum += intersectsWithMargin(rect, p)
  return sum
}

function insideScreen(rect: ScreenRect, sw: number, sh: number): boolean {
  return (
    rect.x >= SCREEN_PAD_PX &&
    rect.y >= SCREEN_PAD_PX &&
    rect.x + rect.w <= sw - SCREEN_PAD_PX &&
    rect.y + rect.h <= sh - SCREEN_PAD_PX
  )
}

function leaderEdgePoint(rect: ScreenRect, fromX: number, fromY: number): ScreenPoint {
  const cx = rect.x + rect.w / 2
  const cy = rect.y + rect.h / 2
  const dx = cx - fromX
  const dy = cy - fromY
  if (dx === 0 && dy === 0) return { x: fromX, y: fromY }
  const sx = dx !== 0 ? rect.w / 2 / Math.abs(dx) : Infinity
  const sy = dy !== 0 ? rect.h / 2 / Math.abs(dy) : Infinity
  const t = Math.min(sx, sy)
  return { x: fromX + dx * t, y: fromY + dy * t }
}

/**
 * Pure screen-space label placement for world tags:
 * - Anchors stay at exact geographic positions; pills have constant screen size.
 * - Pills avoid overlapping already-placed pills and connect back via a thin leader when displaced.
 * - Non-backbone tags that cannot fit at the current zoom collapse to their anchor dot and reappear on zoom in.
 * - forceVisible, city and mountain tags never collapse.
 */
export function computeWorldLabelLayout(
  items: readonly WorldLabelItem[],
  viewport: ViewBoxLike,
  screenWidth: number,
  screenHeight: number,
  mapRect: ViewBoxLike = { x: 0, y: 0, w: 1000, h: 620 },
): Map<string, WorldLabelPlacement> {
  const sw = screenWidth > 0 ? screenWidth : viewport.w
  const sh = screenHeight > 0 ? screenHeight : viewport.h
  const scale = Math.min(sw / viewport.w, sh / viewport.h) || 1
  const ox = (sw - viewport.w * scale) / 2 - viewport.x * scale
  const oy = (sh - viewport.h * scale) / 2 - viewport.y * scale
  const u = 1 / scale
  const toVbX = (px: number) => (px - ox) / scale
  const toVbY = (py: number) => (py - oy) / scale
  const mapScreen: ScreenRect = {
    x: mapRect.x * scale + ox,
    y: mapRect.y * scale + oy,
    w: mapRect.w * scale,
    h: mapRect.h * scale,
  }
  const insideMap = (r: ScreenRect): boolean =>
    r.x >= mapScreen.x + SCREEN_PAD_PX &&
    r.y >= mapScreen.y + SCREEN_PAD_PX &&
    r.x + r.w <= mapScreen.x + mapScreen.w - SCREEN_PAD_PX &&
    r.y + r.h <= mapScreen.y + mapScreen.h - SCREEN_PAD_PX

  const ordered = [...items].sort((a, b) => {
    const ta = tierOf(a)
    const tb = tierOf(b)
    if (ta !== tb) return ta - tb
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  const placedRects: ScreenRect[] = []
  const result = new Map<string, WorldLabelPlacement>()

  for (const item of ordered) {
    const wPx = worldTagScreenWidth(item.name)
    const axPx = item.anchorX * scale + ox
    const ayPx = item.anchorY * scale + oy
    const tier = tierOf(item)
    const candidates = candidateOffsets(wPx, tier <= 2)

    const toRect = (dx: number, dy: number): ScreenRect => ({
      x: axPx + dx - wPx / 2,
      y: ayPx + dy - TAG_H_PX / 2,
      w: wPx,
      h: TAG_H_PX,
    })

    const pickRect = (pool: typeof candidates, allowOutsideMap: boolean): ScreenRect | null => {
      for (const c of pool) {
        const r = toRect(c.dx, c.dy)
        if (insideMap(r) && !overlapsAny(r, placedRects)) return r
      }
      if (!allowOutsideMap) return null
      for (const c of pool) {
        const r = toRect(c.dx, c.dy)
        if (insideScreen(r, sw, sh) && !overlapsAny(r, placedRects)) return r
      }
      return null
    }

    // Non-forced tags must never overlap any placed pill and stay on the map image.
    // ForceVisible may also extend slightly past the map frame (never off-screen).
    let chosen = pickRect(candidates, item.forceVisible)
    if (!chosen && item.forceVisible) {
      let bestScore = Infinity
      for (const c of candidates) {
        const r = toRect(c.dx, c.dy)
        const outPenalty = insideScreen(r, sw, sh) ? 0 : 1e6
        const score = overlapAreaSum(r, placedRects) * 100 + c.dist * c.dist + outPenalty
        if (score < bestScore) {
          bestScore = score
          chosen = r
        }
      }
    }

    if (!chosen) {
      result.set(item.id, {
        id: item.id,
        showTag: false,
        cx: item.anchorX,
        cy: item.anchorY,
        w: wPx * u,
        h: TAG_H_PX * u,
        leaderFrom: null,
        leaderTo: null,
      })
      continue
    }

    // Inflated rect reserves breathing space between adjacent tags
    placedRects.push({
      x: chosen.x - GAP_X_PX,
      y: chosen.y - GAP_Y_PX,
      w: chosen.w + GAP_X_PX * 2,
      h: chosen.h + GAP_Y_PX * 2,
    })

    const cxPx = chosen.x + chosen.w / 2
    const cyPx = chosen.y + chosen.h / 2
    const anchorInsidePill =
      axPx >= chosen.x && axPx <= chosen.x + chosen.w && ayPx >= chosen.y && ayPx <= chosen.y + chosen.h

    result.set(item.id, {
      id: item.id,
      showTag: true,
      cx: toVbX(cxPx),
      cy: toVbY(cyPx),
      w: wPx * u,
      h: TAG_H_PX * u,
      leaderFrom: anchorInsidePill ? null : { x: item.anchorX, y: item.anchorY },
      leaderTo: anchorInsidePill
        ? null
        : (() => {
            const p = leaderEdgePoint(chosen, axPx, ayPx)
            return { x: toVbX(p.x), y: toVbY(p.y) }
          })(),
    })
  }

  return result
}
