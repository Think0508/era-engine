// 服装部件实例操作（owner: clothing-system）：创建、穿、脱、暂存、穿回。
import { bindingResolver } from '../../core/binding-resolver'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { eventBus } from '../../core/event-bus'
import { getMaterial, getStyle } from './catalog'
import { clamp01 } from './compute/part'
import { canWear, DEFAULT_LAYER } from './slots'
import {
  bumpRevision, createPartId, getOutfit, getPart, putPart, removePart as removePartState,
} from './state'
import type { ClothCategory, ClothingPart, StyleDef } from './types'

export interface CreatePartSpec {
  styleId: string
  material?: string
  thickness?: number
  fit?: number
  durability?: number
  layer?: number
  wetness?: number
  /** 仅装饰：放置部位（region key） */
  placement?: string
}

export function createPart(spec: CreatePartSpec): ClothingPart {
  const style = getStyle(spec.styleId)
  if (!style) throw new Error(`未知服装样式 '${spec.styleId}'`)
  if (style.fixedMaterial) {
    if (spec.material && spec.material !== style.fixedMaterial) {
      throw new Error(`样式 '${style.id}' 固定材质为 '${style.fixedMaterial}'，不能指定 '${spec.material}'`)
    }
  } else if (spec.material) {
    if (!getMaterial(spec.material)) throw new Error(`未知服装材质 '${spec.material}'`)
    if (style.materials && !style.materials.includes(spec.material)) {
      throw new Error(`样式 '${style.id}' 不允许材质 '${spec.material}'`)
    }
  }
  const material = style.fixedMaterial ?? spec.material
  let placement: string | undefined
  if (style.category === 'decoration') {
    placement = spec.placement ?? (style.placeableOn?.length === 1 ? style.placeableOn[0] : undefined)
    if (style.placeableOn?.length) {
      if (!placement) {
        throw new Error(`装饰样式 '${style.id}' 需要指定 placement（可选：${style.placeableOn.join(' / ')}）`)
      }
      if (!style.placeableOn.includes(placement)) {
        throw new Error(`装饰样式 '${style.id}' 不能放在部位 '${placement}'`)
      }
    }
  }
  const noBodyShape = style.category === 'shoes' || style.category === 'decoration'
  const part: ClothingPart = {
    id: createPartId(),
    styleId: style.id,
    category: style.category,
    layer: spec.layer ?? style.defaultLayer ?? DEFAULT_LAYER[style.category],
    material,
    thickness: noBodyShape ? undefined : (spec.thickness ?? 0.5),
    fit: noBodyShape ? undefined : (spec.fit ?? 50),
    durability: style.category === 'decoration' ? undefined : (spec.durability ?? 100),
    wetness: clamp01(spec.wetness ?? 0),
    order: 0,
    placement,
  }
  putPart(part)
  return part
}

function nextOrder(charId: string): number {
  const orders = getOutfit(charId).worn.map(id => getPart(id)?.order ?? 0)
  return orders.length ? Math.max(...orders) + 1 : 1
}

/** 性别门：样式 female/male 时按可选绑定 gender（1 男 / 2 女）拒绝；未绑定则跳过。 */
function genderAllows(charId: string, style: StyleDef): boolean {
  if (style.gender === 'unisex') return true
  const raw = bindingResolver.getForPlugin('clothing-system', charId, 'gender')
  if (raw === null || raw === undefined) return true
  const value = Number(raw)
  if (value === 1) return style.gender === 'male'
  if (value === 2) return style.gender === 'female'
  return true
}

export function wear(charId: string, partId: string): boolean {
  const part = getPart(partId)
  if (!part) return false
  const style = getStyle(part.styleId)
  if (!style || !genderAllows(charId, style)) return false
  const outfit = getOutfit(charId)
  const check = canWear(outfit, part, getPart)
  if (!check.ok) return false
  part.order = nextOrder(charId)
  outfit.worn.push(partId)
  outfit.wardrobe = outfit.wardrobe.filter(id => id !== partId)
  outfit.stashed = outfit.stashed.filter(id => id !== partId)
  bumpRevision(charId)
  eventBus.emit('clothing:part_worn', { character: charId, partId })
  eventBus.emit('clothing:changed', { character: charId, partId, reason: 'worn' })
  return true
}

export function takeOff(charId: string, partId: string, opts: { stash?: boolean } = {}): boolean {
  const outfit = getOutfit(charId)
  if (!outfit.worn.includes(partId)) return false
  outfit.worn = outfit.worn.filter(id => id !== partId)
  if (opts.stash) outfit.stashed.push(partId)
  else outfit.wardrobe.push(partId)
  bumpRevision(charId)
  eventBus.emit('clothing:part_removed', { character: charId, partId, stashed: !!opts.stash })
  eventBus.emit('clothing:changed', { character: charId, partId, reason: opts.stash ? 'stashed' : 'removed' })
  return true
}

export interface PartFilter {
  categories?: ClothCategory[]
  excludeCategories?: ClothCategory[]
  tags?: string[]
  excludeTags?: string[]
  maxLayer?: number
}

function matches(part: ClothingPart, filter: PartFilter): boolean {
  const style = getStyle(part.styleId)
  if (!style) return false
  if (filter.categories && !filter.categories.includes(part.category)) return false
  if (filter.excludeCategories && filter.excludeCategories.includes(part.category)) return false
  if (filter.maxLayer !== undefined && part.layer > filter.maxLayer) return false
  if (filter.tags && !filter.tags.some(t => style.tags.includes(t))) return false
  if (filter.excludeTags && filter.excludeTags.some(t => style.tags.includes(t))) return false
  return true
}

/** 按过滤条件脱下并放进 stash（H/监禁等临时脱衣）；返回被脱下的部件 id。 */
export function stashFiltered(charId: string, filter: PartFilter): string[] {
  const outfit = getOutfit(charId)
  const removed: string[] = []
  for (const id of [...outfit.worn]) {
    const part = getPart(id)
    if (part && matches(part, filter) && takeOff(charId, id, { stash: true })) removed.push(id)
  }
  return removed
}

/** 把 stash 里的部件全部穿回；穿不回的进 wardrobe。返回穿回数量。 */
export function unstashAll(charId: string): number {
  const outfit = getOutfit(charId)
  let count = 0
  for (const id of [...outfit.stashed]) {
    outfit.stashed = outfit.stashed.filter(v => v !== id)
    if (wear(charId, id)) count += 1
    else outfit.wardrobe.push(id)
  }
  return count
}

export function addToWardrobe(charId: string, partId: string): void {
  if (!getPart(partId)) return
  const outfit = getOutfit(charId)
  if (!outfit.wardrobe.includes(partId) && !outfit.worn.includes(partId) && !outfit.stashed.includes(partId)) {
    outfit.wardrobe.push(partId)
    bumpRevision(charId)
  }
}

export function removePart(partId: string): void {
  removePartState(partId)
}

/**
 * 角色初始化服装：`starting_clothing = [{ style = "布衣", material = "棉" }]`。
 * 幂等：该角色已有 worn/wardrobe/stashed 时跳过（存档恢复后不会被重置）。
 */
export function applyStartingClothing(): void {
  for (const charId of entitySystem.getAllIds('character')) {
    const char = entitySystem.get('character', charId) as any
    const specs = char?.starting_clothing
    if (!Array.isArray(specs)) continue
    const outfit = getOutfit(charId)
    if (outfit.worn.length || outfit.wardrobe.length || outfit.stashed.length) continue
    for (const spec of specs) {
      if (!spec?.style) continue
      try {
        const part = createPart({
          styleId: spec.style,
          material: spec.material,
          thickness: spec.thickness,
          fit: spec.fit,
          layer: spec.layer,
        })
        if (!wear(charId, part.id)) {
          removePartState(part.id)
          errorReporter.report({
            source: 'clothing-system',
            severity: 'warning',
            message: `角色 '${charId}' 的 starting_clothing 样式 '${spec.style}' 穿不上（槽位冲突）`,
            suggestion: '检查同层是否已有上下装/组合款；组合款会同时占用上下两个槽',
          })
        }
      } catch (err) {
        errorReporter.report({
          source: 'clothing-system',
          severity: 'warning',
          message: `角色 '${charId}' 的 starting_clothing 无效：${err instanceof Error ? err.message : String(err)}`,
          suggestion: '检查样式/材质是否存在，以及样式是否允许该材质',
        })
      }
    }
  }
}
