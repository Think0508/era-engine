// 单元测试：世界显示配置（theme / calendar）
import { describe, expect, it } from 'vitest'
import { createEmptyMod } from './meta'
import { loadWorldConfig } from './world-config'

describe('loadWorldConfig', () => {
  it('theme / calendar 全部落位', () => {
    const mod = createEmptyMod()
    loadWorldConfig({
      '/mods/x/theme.toml': '[colors]\nprimary = "#fff"\n',
      '/mods/x/definitions/calendar.toml': '[calendar]\nmonth_names = ["一月"]\nweekday_names = ["周一"]\n',
    }, mod, 'x')
    expect(mod.theme.colors.primary).toBe('#fff')
    expect(mod.calendar?.month_names).toEqual(['一月'])
  })
})
