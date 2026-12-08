// 单元测试：body-shape loader 独立入口（合并/校验细节由 body-shape-system 既有测试覆盖）
import { describe, expect, it } from 'vitest'
import type { LoadedMod } from '../mod-types'
import { loadBodyShape } from './body-shape'

// 本 loader 只写 mod.bodyShape、不读其它字段 → 最小 fake 即可
const makeMod = (): LoadedMod => ({}) as LoadedMod

describe('loadBodyShape', () => {
  it('无 body-shape.toml → 空对象', () => {
    const mod = makeMod()
    loadBodyShape({}, mod, 'x')
    expect(mod.bodyShape).toEqual({})
  })

  it('最小身高段 → 合并且默认档保留', () => {
    const mod = makeMod()
    loadBodyShape({
      '/mods/x/definitions/body-shape.toml': [
        '[body_shape.height]',
        'default = "标准"',
        '[body_shape.height.tiers]',
        '"标准" = { min = 150, max = 170 }',
        '[body_shape.height.fallback]',
        '"成年基准身高" = 160',
      ].join('\n'),
    }, mod, 'x')
    expect(mod.bodyShape!.height?.default).toBe('标准')
    expect(mod.bodyShape!.height?.tiers?.标准).toEqual({ min: 150, max: 170 })
  })
})
