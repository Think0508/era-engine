// 单元测试：拆分后的共享解析工具（TOML 解析 + 插件默认层/mod 层合并）
import { describe, expect, it } from 'vitest'
import { createLoadMerged, parseFile } from './shared'

describe('parseFile', () => {
  it('合法 TOML 解析为对象', () => {
    expect(parseFile('/mods/x/a.toml', 'a = 1\n[b]\nc = "d"')).toEqual({ a: 1, b: { c: 'd' } })
  })

  it('语法错误 → 带文件路径的 Error', () => {
    expect(() => parseFile('/mods/x/broken.toml', 'broken = {')).toThrow(/TOML 解析失败：\/mods\/x\/broken\.toml/)
  })
})

describe('createLoadMerged', () => {
  it('插件默认层 + mod 定义层：同名键 deepMerge，mod 覆盖', () => {
    const loadMerged = createLoadMerged({
      '/src/plugins/p/data/default/talents.toml': '[talents."甲"]\nname = "插件甲"\nrank = 1\n',
      '/mods/x/definitions/talents.toml': '[talents."甲"]\nname = "模组甲"\n[talents."乙"]\nname = "模组乙"\n',
    }, 'x')
    expect(loadMerged('talents.toml', 'talents')).toEqual({
      甲: { name: '模组甲', rank: 1 },
      乙: { name: '模组乙' },
    })
  })

  it('skipDeepMerge：后读文件整体替换', () => {
    const loadMerged = createLoadMerged({
      '/src/plugins/p/data/default/equipment.toml': '[[slots]]\nid = "a"\n',
      '/mods/x/definitions/equipment.toml': '[[slots]]\nid = "b"\n',
    }, 'x')
    expect(loadMerged('equipment.toml', 'slots', true)).toEqual({ slots: [{ id: 'b' }] })
  })

  it('无匹配文件 → undefined', () => {
    expect(createLoadMerged({}, 'x')('nope.toml', 'nope')).toBeUndefined()
  })
})
