// H 服装前提（owner: h-core）——保留旧前提名，数据源统一为 clothing API。
//
// 语义映射（旧槽位/标签 → 新模型）：
//   头/耳/颈/手/饰品  → 装饰 + 样式 tags（hat / earring / necklace / gloves）
//   上身/外套         → outer_top / outer_full / coat
//   胸罩              → underwear_top / underwear_full
//   下身              → outer_bottom / outer_full / coat
//   内裤              → underwear_bottom / underwear_full
//   脚                → socks / shoes（已分开）
//   cloth_tag 0-6     → 样式 tags（skirt / swimsuit / sexy / kimono / childish）
//
// 注：h-core 在 plugin.toml 声明对 clothing-system 的硬依赖，生产环境 API 必然存在；
// 这里的 has 守卫只服务不完整启动插件集的单元测试，避免 callSync 抛错。

import { apiSystem } from '../../../core/api'

const CLOTHING = 'clothing'

interface WornPart {
  styleId: string
  category: string
}

function clothingReady(): boolean {
  return apiSystem.has(CLOTHING, 'getWornParts')
}

function worn(charId: string | null): WornPart[] {
  if (!charId || !clothingReady()) return []
  return apiSystem.callSync(CLOTHING, 'getWornParts', charId) as WornPart[]
}

function styleTags(styleId: string): string[] {
  if (!apiSystem.has(CLOTHING, 'getStyleTags')) return []
  return apiSystem.callSync(CLOTHING, 'getStyleTags', styleId) as string[]
}

function hasCategory(charId: string | null, ...categories: string[]): boolean {
  return worn(charId).some(p => categories.includes(p.category))
}

function hasTag(charId: string | null, tag: string): boolean {
  return worn(charId).some(p => styleTags(p.styleId).includes(tag))
}

function targetId(ctx: any): string | null {
  return ctx.selectedCharacterId ?? ctx.uiStore?.selectedCharacterId ?? null
}

function selfId(ctx: any): string | null {
  return ctx.gameStore?.player?.id ?? ctx.playerId ?? ctx.player?.id ?? null
}

function negate(fn: (ctx: any) => boolean): (ctx: any) => boolean {
  return ctx => !fn(ctx)
}

/** 内衣是否“可见”：穿着该内衣且没有外衣/外套压在上面。 */
function underwearVisible(charId: string | null, categories: string[]): boolean {
  if (!charId || !hasCategory(charId, ...categories)) return false
  return !hasCategory(charId, 'outer_top', 'outer_bottom', 'outer_full', 'coat')
}

export function registerClothingPremises(registry: any): void {
  const reg = (id: string, fn: (ctx: any) => boolean): void => registry.registerPremise(id, fn)

  // ── 自己版 ──────────────────────────────────────────────
  reg('WEAR_HAT', ctx => hasTag(selfId(ctx), 'hat'))
  reg('WEAR_IN_EAR', ctx => hasTag(selfId(ctx), 'earring'))
  reg('WEAR_IN_NECK', ctx => hasTag(selfId(ctx), 'necklace'))
  reg('WEAR_IN_UP', ctx => hasCategory(selfId(ctx), 'outer_top', 'outer_full', 'coat'))
  reg('WEAR_BRA', ctx => hasCategory(selfId(ctx), 'underwear_top', 'underwear_full'))
  reg('WEAR_GLOVES', ctx => hasTag(selfId(ctx), 'gloves'))
  reg('WEAR_IN_DOWN', ctx => hasCategory(selfId(ctx), 'outer_bottom', 'outer_full', 'coat'))
  reg('WEAR_TROUSERS', ctx => hasCategory(selfId(ctx), 'outer_bottom', 'outer_full') && !hasTag(selfId(ctx), 'skirt'))
  reg('WEAR_PAN', ctx => hasCategory(selfId(ctx), 'underwear_bottom', 'underwear_full'))
  reg('WEAR_SOCKS', ctx => hasCategory(selfId(ctx), 'socks'))
  reg('WEAR_SHOES', ctx => hasCategory(selfId(ctx), 'shoes'))
  reg('WEAR_SKIRT', ctx => hasTag(selfId(ctx), 'skirt'))

  // ── 自己否定版 ──────────────────────────────────────────
  reg('NOT_WEAR_HAT', ctx => !hasTag(selfId(ctx), 'hat'))
  reg('NOT_WEAR_IN_EAR', ctx => !hasTag(selfId(ctx), 'earring'))
  reg('NOT_WEAR_IN_NECK', ctx => !hasTag(selfId(ctx), 'necklace'))
  reg('NOT_WEAR_IN_UP', ctx => !hasCategory(selfId(ctx), 'outer_top', 'outer_full', 'coat'))
  reg('NOT_WEAR_BRA', ctx => !hasCategory(selfId(ctx), 'underwear_top', 'underwear_full'))
  reg('NOT_WEAR_GLOVES', ctx => !hasTag(selfId(ctx), 'gloves'))
  reg('NOT_WEAR_IN_DOWN', ctx => !hasCategory(selfId(ctx), 'outer_bottom', 'outer_full', 'coat'))
  reg('NOT_WEAR_TROUSERS', ctx => !(hasCategory(selfId(ctx), 'outer_bottom', 'outer_full') && !hasTag(selfId(ctx), 'skirt')))
  reg('NOT_WEAR_PAN', ctx => !hasCategory(selfId(ctx), 'underwear_bottom', 'underwear_full'))
  reg('NOT_WEAR_SOCKS', ctx => !hasCategory(selfId(ctx), 'socks'))
  reg('NOT_WEAR_SHOES', ctx => !hasCategory(selfId(ctx), 'shoes'))
  reg('NOT_WEAR_SKIRT', ctx => !hasTag(selfId(ctx), 'skirt'))

  // ── 目标版 ──────────────────────────────────────────────
  reg('TARGET_WEAR_HAT', ctx => hasTag(targetId(ctx), 'hat'))
  reg('TARGET_WEAR_IN_EAR', ctx => hasTag(targetId(ctx), 'earring'))
  reg('TARGET_WEAR_IN_NECK', ctx => hasTag(targetId(ctx), 'necklace'))
  reg('TARGET_WEAR_IN_UP', ctx => hasCategory(targetId(ctx), 'outer_top', 'outer_full', 'coat'))
  reg('TARGET_WEAR_BRA', ctx => hasCategory(targetId(ctx), 'underwear_top', 'underwear_full'))
  reg('TARGET_WEAR_GLOVES', ctx => hasTag(targetId(ctx), 'gloves'))
  reg('TARGET_WEAR_IN_DOWN', ctx => hasCategory(targetId(ctx), 'outer_bottom', 'outer_full', 'coat'))
  reg('TARGET_WEAR_TROUSERS', ctx => hasCategory(targetId(ctx), 'outer_bottom', 'outer_full') && !hasTag(targetId(ctx), 'skirt'))
  reg('TARGET_WEAR_PAN', ctx => hasCategory(targetId(ctx), 'underwear_bottom', 'underwear_full'))
  reg('TARGET_WEAR_SOCKS', ctx => hasCategory(targetId(ctx), 'socks'))
  reg('TARGET_WEAR_SHOES', ctx => hasCategory(targetId(ctx), 'shoes'))
  reg('TARGET_WEAR_GLASS', (_ctx: any) => false)
  reg('TARGET_WEAR_IN_MOUSE', (_ctx: any) => false)

  // ── 目标否定版 ──────────────────────────────────────────
  reg('TARGET_NOT_WEAR_HAT', negate(ctx => hasTag(targetId(ctx), 'hat')))
  reg('TARGET_NOT_WEAR_IN_EAR', negate(ctx => hasTag(targetId(ctx), 'earring')))
  reg('TARGET_NOT_WEAR_IN_NECK', negate(ctx => hasTag(targetId(ctx), 'necklace')))
  reg('TARGET_NOT_WEAR_IN_UP', negate(ctx => hasCategory(targetId(ctx), 'outer_top', 'outer_full', 'coat')))
  reg('TARGET_NOT_WEAR_BRA', negate(ctx => hasCategory(targetId(ctx), 'underwear_top', 'underwear_full')))
  reg('TARGET_NOT_WEAR_GLOVES', negate(ctx => hasTag(targetId(ctx), 'gloves')))
  reg('TARGET_NOT_WEAR_IN_DOWN', negate(ctx => hasCategory(targetId(ctx), 'outer_bottom', 'outer_full', 'coat')))
  reg('TARGET_NOT_WEAR_TROUSERS', negate(ctx => hasCategory(targetId(ctx), 'outer_bottom', 'outer_full') && !hasTag(targetId(ctx), 'skirt')))
  reg('TARGET_NOT_WEAR_PAN', negate(ctx => hasCategory(targetId(ctx), 'underwear_bottom', 'underwear_full')))
  reg('TARGET_NOT_WEAR_SOCKS', negate(ctx => hasCategory(targetId(ctx), 'socks')))
  reg('TARGET_NOT_WEAR_SHOES', negate(ctx => hasCategory(targetId(ctx), 'shoes')))
  reg('TARGET_NOT_WEAR_GLASS', (_ctx: any) => true)
  reg('TARGET_NOT_WEAR_IN_MOUSE', (_ctx: any) => true)

  // ── 标签版（旧 cloth_tag）────────────────────────────────
  reg('TARGET_WEAR_SWIM', ctx => hasTag(targetId(ctx), 'swimsuit'))
  reg('TARGET_WEAR_SKIRT', ctx => hasTag(targetId(ctx), 'skirt'))
  reg('TARGET_WEAR_SEXY', ctx => hasTag(targetId(ctx), 'sexy'))
  reg('TARGET_WEAR_KIMONO', ctx => hasTag(targetId(ctx), 'kimono'))
  reg('TARGET_WEAR_CHILDISH', ctx => hasTag(targetId(ctx), 'childish'))
  reg('TARGET_NOT_WEAR_SWIM', negate(ctx => hasTag(targetId(ctx), 'swimsuit')))
  reg('TARGET_NOT_WEAR_SKIRT', negate(ctx => hasTag(targetId(ctx), 'skirt')))
  reg('TARGET_NOT_WEAR_SEXY', negate(ctx => hasTag(targetId(ctx), 'sexy')))
  reg('TARGET_NOT_WEAR_KIMONO', negate(ctx => hasTag(targetId(ctx), 'kimono')))
  reg('TARGET_NOT_WEAR_CHILDISH', negate(ctx => hasTag(targetId(ctx), 'childish')))

  // ── 复合状态 ────────────────────────────────────────────
  const mainWorn = (ctx: any): boolean =>
    worn(targetId(ctx)).some(p => p.category !== 'decoration')

  reg('CLOTH_OFF', ctx => !mainWorn(ctx))
  reg('NOT_CLOTH_OFF', ctx => mainWorn(ctx))
  reg('CLOTH_MOST_OFF', ctx =>
    !hasCategory(targetId(ctx), 'underwear_top', 'underwear_bottom', 'underwear_full',
      'outer_top', 'outer_bottom', 'outer_full', 'coat'))
  reg('NOT_CLOTH_MOST_OFF', negate(ctx =>
    !hasCategory(targetId(ctx), 'underwear_top', 'underwear_bottom', 'underwear_full',
      'outer_top', 'outer_bottom', 'outer_full', 'coat')))
  reg('NOW_WEAR_BRA_OR_PAN', ctx =>
    !hasCategory(selfId(ctx), 'underwear_top', 'underwear_full')
    || !hasCategory(selfId(ctx), 'underwear_bottom', 'underwear_full'))
  reg('BRA_VISIBLE', ctx => underwearVisible(targetId(ctx), ['underwear_top', 'underwear_full']))
  reg('PANTIES_VISIBLE', ctx => underwearVisible(targetId(ctx), ['underwear_bottom', 'underwear_full']))
}
