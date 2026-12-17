// H 衣物效果（owner: h-core）——旧 cloth_* 名保留，操作转交 clothing API。
// H 的脱/穿生命周期由 h-core 决定（哪些衣服在 H 中自动脱、装饰不脱），
// clothing-system 只提供通用的 stash / unstash 机制。
import { apiSystem } from '../../../core/api'
import { effectTypeRegistry } from '../../../core/effect-type-registry'

const CLOTHING = 'clothing'

function clothingReady(): boolean {
  return apiSystem.has(CLOTHING, 'stashFiltered')
}

export function registerClothEffects(): void {
  // cloth_remove { categories? | tags? }：按过滤条件脱下并暂存
  effectTypeRegistry.register('cloth_remove', (p: any, execCtx: any) => {
    if (!clothingReady()) return false
    const filter = p.categories ? { categories: p.categories }
      : p.tags ? { tags: p.tags }
        : {}
    for (const id of execCtx._targetIds ?? []) {
      apiSystem.callSync(CLOTHING, 'stashFiltered', id, filter)
    }
    return true
  })

  // cloth_wear：把暂存的衣服全部穿回
  effectTypeRegistry.register('cloth_wear', (_p: any, execCtx: any) => {
    if (!clothingReady()) return false
    for (const id of execCtx._targetIds ?? []) apiSystem.callSync(CLOTHING, 'unstashAll', id)
    return true
  })

  // cloth_remove_all：全脱（装饰默认不脱）
  effectTypeRegistry.register('cloth_remove_all', (_p: any, execCtx: any) => {
    if (!clothingReady()) return false
    for (const id of execCtx._targetIds ?? []) {
      apiSystem.callSync(CLOTHING, 'stashFiltered', id, { excludeCategories: ['decoration'] })
    }
    return true
  })

  // cloth_wear_all：全部穿回
  effectTypeRegistry.register('cloth_wear_all', (_p: any, execCtx: any) => {
    if (!clothingReady()) return false
    for (const id of execCtx._targetIds ?? []) apiSystem.callSync(CLOTHING, 'unstashAll', id)
    return true
  })
}
