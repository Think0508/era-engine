// 服装效果（owner: clothing-system）：
//   clothing_wear        { partId }
//   clothing_take_off    { categories?, excludeCategories?, tags?, excludeTags?, maxLayer? }
//   clothing_take_off_all{ excludeCategories?（默认 ["decoration"]）, excludeTags? }
//   clothing_wear_all    {}
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { stashFiltered, unstashAll, wear } from './instance'
import type { PartFilter } from './instance'

export function registerClothingEffects(): void {
  effectTypeRegistry.register('clothing_wear', (params: any, execCtx: any) => {
    for (const charId of execCtx._targetIds ?? []) {
      if (params.partId) wear(charId, params.partId)
    }
    return true
  })

  effectTypeRegistry.register('clothing_take_off', (params: any, execCtx: any) => {
    const filter: PartFilter = {
      categories: params.categories,
      excludeCategories: params.excludeCategories,
      tags: params.tags,
      excludeTags: params.excludeTags,
      maxLayer: params.maxLayer,
    }
    for (const charId of execCtx._targetIds ?? []) stashFiltered(charId, filter)
    return true
  })

  effectTypeRegistry.register('clothing_take_off_all', (params: any, execCtx: any) => {
    const filter: PartFilter = {
      excludeCategories: params.excludeCategories ?? ['decoration'],
      excludeTags: params.excludeTags,
    }
    for (const charId of execCtx._targetIds ?? []) stashFiltered(charId, filter)
    return true
  })

  effectTypeRegistry.register('clothing_wear_all', (_params: any, execCtx: any) => {
    for (const charId of execCtx._targetIds ?? []) unstashAll(charId)
    return true
  })
}
