// 服装运行时状态（owner: clothing-system）：部件注册表 + 每角色着装表。
// 只保存原始状态；派生值（RegionState / OutfitSummary）永不落盘。
import { registerGameStateProvider } from '../../core/save-system'
import type { ClothingPart, OutfitState } from './types'

const parts = new Map<string, ClothingPart>()
const outfits = new Map<string, OutfitState>()
const revisions = new Map<string, number>()
let seq = 0

export function resetClothingState(): void {
  parts.clear()
  outfits.clear()
  revisions.clear()
  seq = 0
}

export function createPartId(): string {
  seq += 1
  return `cp_${String(seq).padStart(6, '0')}`
}

export function getPart(id: string): ClothingPart | undefined {
  return parts.get(id)
}

export function putPart(part: ClothingPart): void {
  parts.set(part.id, part)
}

export function allParts(): ClothingPart[] {
  return [...parts.values()]
}

export function removePart(id: string): void {
  parts.delete(id)
  for (const [charId, outfit] of outfits) {
    const before = outfit.worn.length + outfit.wardrobe.length + outfit.stashed.length
    outfit.worn = outfit.worn.filter(v => v !== id)
    outfit.wardrobe = outfit.wardrobe.filter(v => v !== id)
    outfit.stashed = outfit.stashed.filter(v => v !== id)
    const after = outfit.worn.length + outfit.wardrobe.length + outfit.stashed.length
    if (after !== before) bumpRevision(charId)
  }
}

export function getOutfit(charId: string): OutfitState {
  let outfit = outfits.get(charId)
  if (!outfit) {
    outfit = { worn: [], wardrobe: [], stashed: [], preferences: {}, archetypes: {}, stickiness: 0.5 }
    outfits.set(charId, outfit)
  }
  return outfit
}

export function allOutfits(): [string, OutfitState][] {
  return [...outfits.entries()]
}

export function bumpRevision(charId: string): void {
  revisions.set(charId, (revisions.get(charId) ?? 0) + 1)
}

export function getRevision(charId: string): number {
  return revisions.get(charId) ?? 0
}

export function clearRevisions(): void {
  revisions.clear()
}

/** 存档段：部件表 + 着装表 + id 计数。读档按 id 分发，单段失败不影响其他插件。 */
export function registerClothingSave(): void {
  registerGameStateProvider({
    id: 'clothing-system',
    serialize: () => ({
      seq,
      parts: allParts(),
      outfits: allOutfits(),
    }),
    restore: (data) => {
      resetClothingState()
      seq = typeof data.seq === 'number' ? data.seq : 0
      for (const part of (data.parts ?? []) as ClothingPart[]) parts.set(part.id, part)
      for (const [charId, outfit] of (data.outfits ?? []) as [string, OutfitState][]) {
        outfits.set(charId, {
          worn: [...(outfit.worn ?? [])],
          wardrobe: [...(outfit.wardrobe ?? [])],
          stashed: [...(outfit.stashed ?? [])],
          preferences: { ...(outfit.preferences ?? {}) },
          archetypes: { ...(outfit.archetypes ?? {}) },
          stickiness: typeof outfit.stickiness === 'number' ? outfit.stickiness : 0.5,
        })
      }
    },
  })
}
