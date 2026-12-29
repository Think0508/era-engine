import { describe, expect, it } from 'vitest'
import {
  computeWorldLabelLayout,
  type WorldLabelCategory,
  type WorldLabelItem,
} from './world-label-layout'

interface SimItem extends WorldLabelItem {
  lon: number
  lat: number
}

/** Build dense synthetic items around the Central Plains (many anchors within a few viewBox units). */
function makeDenseItems(): SimItem[] {
  const items: SimItem[] = []
  const names = [
    '洛阳', '开封', '长安', '襄阳', '南阳', '信阳', '许昌', '郑州',
    '嵩山派', '少林', '华山派', '崆峒派', '武当派', '青城派', '峨眉派',
    '全真教', '古墓派', '泰山派', '衡山派', '恒山派', '五台山',
    '终南山', '秦岭', '大巴山', '伏牛山', '太行山',
  ]
  const cats: WorldLabelCategory[] = ['city', 'mountain', 'sect', 'sect', 'sect']
  for (let i = 0; i < 40; i += 1) {
    const cat = i < 8 ? 'city' : i < 14 ? 'mountain' : cats[i % cats.length]
    // Deterministic tight scatter within 0..90 viewBox x and 0..60 viewBox y
    const x = 300 + ((i * 37) % 90)
    const y = 250 + ((i * 53) % 60)
    items.push({
      id: `n${i}`,
      name: names[i % names.length],
      category: cat,
      anchorX: x,
      anchorY: y,
      forceVisible: false,
      lon: x,
      lat: y,
    })
  }
  return items
}

function rectsOverlapInScreen(
  a: { cx: number; cy: number; w: number; h: number },
  b: { cx: number; cy: number; w: number; h: number },
  u: number,
): boolean {
  const halfWa = a.w / 2 / u - 1e-6
  const halfHa = a.h / 2 / u - 1e-6
  const halfWb = b.w / 2 / u - 1e-6
  const halfHb = b.h / 2 / u - 1e-6
  return (
    Math.abs(a.cx - b.cx) < halfWa + halfWb &&
    Math.abs(a.cy - b.cy) < halfHa + halfHb
  )
}

describe('computeWorldLabelLayout', () => {
  it('never overlaps placed tag pills in screen space and keeps all 91-scale items anchored', () => {
    const items = makeDenseItems()
    const viewport = { x: 0, y: 0, w: 1000, h: 620 }
    const map = computeWorldLabelLayout(items, viewport, 1000, 620)
    expect(map.size).toBe(items.length)
    const shown = items
      .map((it) => map.get(it.id)!)
      .filter((p) => p.showTag)
    for (let i = 0; i < shown.length; i += 1) {
      const u = 1
      for (let j = i + 1; j < shown.length; j += 1) {
        expect(
          rectsOverlapInScreen(shown[i], shown[j], u),
          `${shown[i].id} overlaps ${shown[j].id}`,
        ).toBe(false)
      }
      // Every shown tag must be near its anchor (bounded leader distance, no fly-away)
      const src = items.find((it) => it.id === shown[i].id)!
      const distVb = Math.hypot(shown[i].cx - src.anchorX, shown[i].cy - src.anchorY)
      expect(distVb * (1000 / viewport.w)).toBeLessThanOrEqual(260)
      // Leader must start at exact anchor if present
      if (shown[i].leaderFrom) {
        expect(shown[i].leaderFrom!.x).toBeCloseTo(src.anchorX, 6)
        expect(shown[i].leaderFrom!.y).toBeCloseTo(src.anchorY, 6)
      }
    }
  })

  it('never collapses forceVisible items even under extreme crowding, and keeps sects non-overlapping', () => {
    const items: WorldLabelItem[] = Array.from({ length: 30 }, (_, i) => ({
      id: `c${i}`,
      name: `密集城市${i}`,
      category: i % 3 === 0 ? 'city' : i % 3 === 1 ? 'mountain' : 'sect',
      anchorX: 500 + (i % 3),
      anchorY: 310 + (i % 2),
      forceVisible: i < 3,
    }))
    const map = computeWorldLabelLayout(items, { x: 0, y: 0, w: 1000, h: 620 }, 1000, 620)
    for (const item of items) {
      if (item.forceVisible) {
        expect(map.get(item.id)!.showTag, `${item.id} should never collapse`).toBe(true)
      }
    }
    const shown = items.map((it) => map.get(it.id)!).filter((p) => p.showTag)
    for (let i = 0; i < shown.length; i += 1) {
      for (let j = i + 1; j < shown.length; j += 1) {
        expect(rectsOverlapInScreen(shown[i], shown[j], 1)).toBe(false)
      }
    }
  })

  it('keeps screen pill size constant while zooming and reveals more labels at higher zoom', () => {
    const items = makeDenseItems().map((it) => ({ ...it, forceVisible: false, category: 'sect' as const }))
    const zoomedOut = computeWorldLabelLayout(items, { x: 0, y: 0, w: 1000, h: 620 }, 1000, 620)
    const zoomedIn = computeWorldLabelLayout(items, { x: 300, y: 200, w: 400, h: 248 }, 1000, 620)
    const countShown = (m: Map<string, { showTag: boolean }>) =>
      Array.from(m.values()).filter((p) => p.showTag).length
    expect(countShown(zoomedIn)).toBeGreaterThanOrEqual(countShown(zoomedOut))

    const p0 = Array.from(zoomedOut.values())[0]
    const p1 = zoomedIn.get(p0.id)!
    // On-screen pixel height stays 23px in both viewports
    expect(p0.h * (620 / 620)).toBeCloseTo(23, 5)
    expect(p1.h * (620 / 248)).toBeCloseTo(23, 5)
  })

  it('is deterministic regardless of input array order', () => {
    const items = makeDenseItems()
    const vp = { x: 0, y: 0, w: 900, h: 620 }
    const a = computeWorldLabelLayout(items, vp, 1100, 700)
    const b = computeWorldLabelLayout([...items].reverse(), vp, 1100, 700)
    for (const it of items) {
      expect(a.get(it.id)).toEqual(b.get(it.id))
    }
  })
})
