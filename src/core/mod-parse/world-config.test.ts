// 单元测试：世界显示配置（move / theme / equipment / calendar）
import { describe, expect, it } from 'vitest'
import { createEmptyMod } from './meta'
import { loadWorldConfig } from './world-config'

describe('loadWorldConfig', () => {
  it('theme / equipment / calendar / move 全部落位', () => {
    const mod = createEmptyMod()
    loadWorldConfig({
      '/mods/x/theme.toml': '[colors]\nprimary = "#fff"\n',
      '/mods/x/definitions/equipment.toml': '[[slots]]\nid = "upper"\nname = "上装"\ncategory = "upper"\n',
      '/mods/x/definitions/calendar.toml': '[calendar]\nmonth_names = ["一月"]\nweekday_names = ["周一"]\n',
      '/mods/x/definitions/move.toml': '[move]\nparent_time_cost = 20\n',
    }, mod, 'x')
    expect(mod.theme.colors.primary).toBe('#fff')
    expect(mod.equipmentSlots).toEqual([{ id: 'upper', name: '上装', category: 'upper' }])
    expect(mod.calendar?.month_names).toEqual(['一月'])
    expect(mod.moveConfig.parent_time_cost).toBe(20)
  })
})
