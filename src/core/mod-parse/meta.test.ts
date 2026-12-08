// 单元测试：meta.toml → LoadedMod 基本字段 / ui_text / upgrade 开关
import { describe, expect, it } from 'vitest'
import { createEmptyMod, loadMeta } from './meta'

const META = [
  '[meta]',
  'id = "x"',
  'name = "测试模组"',
  'version = "1.2.3"',
  'starting_location = "town"',
  'upgrade_on_player_sleep = false',
  '[ui_text]',
  'save = "存档"',
  'empty = ""',
].join('\n')

describe('loadMeta', () => {
  it('meta 字段 + ui_text + upgrade 开关（空文案视为未配置）', () => {
    const mod = createEmptyMod()
    loadMeta({ '/mods/x/meta.toml': META }, mod, 'x')
    expect(mod.id).toBe('x')
    expect(mod.name).toBe('测试模组')
    expect(mod.startingLocation).toBe('town')
    expect(mod.uiTexts).toEqual({ save: '存档' })
    expect(mod.upgradeSettings).toEqual({ player_sleep: false, npc_sleep: true, npc_h_end: true })
  })

  it('缺 meta.toml → 抛错并提示 active_mod', () => {
    expect(() => loadMeta({}, createEmptyMod(), 'x')).toThrow(/active_mod/)
  })

  it('缺 [meta] 段 → 抛错并提示补 [meta]', () => {
    expect(() => loadMeta({ '/mods/x/meta.toml': '[ui_text]\na = "b"\n' }, createEmptyMod(), 'x')).toThrow(/\[meta\]/)
  })
})
