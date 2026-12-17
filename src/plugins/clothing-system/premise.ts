// 服装前提（owner: clothing-system）
// 说明：premiseParam 目前没有生产者（core 从未注入），所以 v1 只注册固定前提；
// 带参数的部位查询请用条件路径 clothing.{id}.region.{region}.exposure。
import { conditionEngine } from '../../core/condition-engine'
import { getStyle } from './catalog'
import { getRegionState } from './query'
import { getOutfit, getPart } from './state'
import type { ClothCategory, ClothingPart } from './types'

function actorId(ctx: any): string | null {
  return ctx.sourceId ?? ctx.player?.id ?? null
}

function worn(charId: string | null): ClothingPart[] {
  if (!charId) return []
  return getOutfit(charId).worn.map(getPart).filter((p): p is ClothingPart => !!p)
}

function hasCategory(charId: string | null, ...categories: ClothCategory[]): boolean {
  return worn(charId).some(p => categories.includes(p.category))
}

function hasTag(charId: string | null, tag: string): boolean {
  return worn(charId).some(p => getStyle(p.styleId)?.tags.includes(tag))
}

function exposed(charId: string | null, region: string, threshold = 0.5): boolean {
  return !!charId && getRegionState(charId, region).exposure >= threshold
}

export function registerClothingPremises(): void {
  const reg = (id: string, fn: (ctx: any) => boolean): void => {
    conditionEngine.registerPremise(id, fn)
  }

  reg('CLOTHING_NUDE', ctx => worn(actorId(ctx)).length === 0)
  reg('CLOTHING_UNDERWEAR_TOP', ctx => hasCategory(actorId(ctx), 'underwear_top', 'underwear_full'))
  reg('CLOTHING_UNDERWEAR_BOTTOM', ctx => hasCategory(actorId(ctx), 'underwear_bottom', 'underwear_full'))
  reg('CLOTHING_UNDERWEAR_FULL', ctx => hasCategory(actorId(ctx), 'underwear_full'))
  reg('CLOTHING_OUTER_TOP', ctx => hasCategory(actorId(ctx), 'outer_top', 'outer_full'))
  reg('CLOTHING_OUTER_BOTTOM', ctx => hasCategory(actorId(ctx), 'outer_bottom', 'outer_full'))
  reg('CLOTHING_OUTER_FULL', ctx => hasCategory(actorId(ctx), 'outer_full'))
  reg('CLOTHING_COAT', ctx => hasCategory(actorId(ctx), 'coat'))
  reg('CLOTHING_SOCKS', ctx => hasCategory(actorId(ctx), 'socks'))
  reg('CLOTHING_SHOES', ctx => hasCategory(actorId(ctx), 'shoes'))
  reg('CLOTHING_HAS_DECORATION', ctx => hasCategory(actorId(ctx), 'decoration'))
  reg('CLOTHING_SKIRT', ctx => hasTag(actorId(ctx), 'skirt'))
  reg('CLOTHING_SWIM', ctx => hasTag(actorId(ctx), 'swimsuit'))
  reg('CLOTHING_SEXY', ctx => hasTag(actorId(ctx), 'sexy'))
  reg('CLOTHING_KIMONO', ctx => hasTag(actorId(ctx), 'kimono'))
  reg('CLOTHING_CHILDISH', ctx => hasTag(actorId(ctx), 'childish'))
  reg('CHEST_EXPOSED', ctx => exposed(actorId(ctx), 'chest'))
  reg('CROTCH_EXPOSED', ctx => exposed(actorId(ctx), 'vulva'))
  reg('ANUS_EXPOSED', ctx => exposed(actorId(ctx), 'anus'))
}
