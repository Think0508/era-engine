import { describe, it, expect } from 'vitest'
import { loadSleepConfig } from './load'

describe('loadSleepConfig', () => {
  it('无 sleep.toml → 空配置', () => {
    expect(loadSleepConfig({})).toEqual({})
  })

  it('插件默认层 + mod 层字段级合并（mod 胜出）', () => {
    const cfg = loadSleepConfig({
      '/src/plugins/sleep-system/data/default/sleep.toml': 'plan_to_wake_time = [6, 0]\nplan_to_sleep_time = [18, 0]\n',
      '/mods/x/definitions/sleep.toml': 'plan_to_wake_time = [7, 30]\n',
    })
    expect(cfg.plan_to_wake_time).toEqual([7, 30])
    expect(cfg.plan_to_sleep_time).toEqual([18, 0])
  })
})
