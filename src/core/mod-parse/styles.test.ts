// 单元测试：styles 合并（插件默认层 → mod 层覆盖）
import { describe, expect, it } from 'vitest'
import { createEmptyMod } from './meta'
import { loadStyles } from './styles'

describe('loadStyles', () => {
  it('插件默认样式 + mod 同名键整体覆盖', () => {
    const mod = createEmptyMod()
    loadStyles({
      '/src/plugins/a/data/default/talk/styles.toml': '[styles]\nnarrator = { color = "#111" }\n',
      '/mods/x/definitions/talk/styles.toml': '[styles]\nnarrator = { color = "#222", font = "楷体" }\n',
    }, mod, 'x')
    expect(mod.styles.narrator).toEqual({ color: '#222', font: '楷体' })
  })
})
