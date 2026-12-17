// 穿着槽位、默认层序与冲突规则（owner: clothing-system）
import type { ClothCategory, ClothingPart, OutfitState, WearSlot } from './types'

export const CATEGORY_SLOTS: Record<ClothCategory, WearSlot[]> = {
  underwear_top: ['underwear_top'],
  underwear_bottom: ['underwear_bottom'],
  underwear_full: ['underwear_top', 'underwear_bottom'],
  outer_top: ['outer_top'],
  outer_bottom: ['outer_bottom'],
  outer_full: ['outer_top', 'outer_bottom'],
  coat: ['coat'],
  socks: ['socks'],
  shoes: ['shoes'],
  decoration: ['decoration'],
}

export const DEFAULT_LAYER: Record<ClothCategory, number> = {
  underwear_top: 20,
  underwear_bottom: 20,
  underwear_full: 20,
  outer_top: 50,
  outer_bottom: 50,
  outer_full: 50,
  coat: 80,
  socks: 10,
  shoes: 90,
  decoration: 0,
}

export function slotsOf(category: ClothCategory): WearSlot[] {
  return CATEGORY_SLOTS[category]
}

/** 每槽 1 件；组合款占上下两槽；装饰多件不冲突。 */
export function canWear(
  outfit: OutfitState,
  part: ClothingPart,
  getPartById: (id: string) => ClothingPart | undefined,
): { ok: boolean; reason?: string } {
  if (outfit.worn.includes(part.id)) return { ok: false, reason: '已穿着' }
  const target = slotsOf(part.category)
  if (target.includes('decoration')) return { ok: true }
  for (const wornId of outfit.worn) {
    const worn = getPartById(wornId)
    if (!worn) continue
    const occupied = slotsOf(worn.category)
    if (occupied.some(s => s !== 'decoration' && target.includes(s))) {
      return { ok: false, reason: `槽位被 '${worn.styleId}' 占用` }
    }
  }
  return { ok: true }
}
