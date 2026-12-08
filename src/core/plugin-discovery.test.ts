import { describe, it, expect } from 'vitest'
import { buildPluginDiscovery } from './plugin-discovery'

describe('buildPluginDiscovery', () => {
  it('按目录聚合 plugin.toml 与 index 模块', () => {
    const moduleA = { onLoad: () => {} }
    const d = buildPluginDiscovery(
      { '/src/plugins/a/index.ts': moduleA },
      { '/src/plugins/a/plugin.toml': 'id="a"', '/src/plugins/b/plugin.toml': 'id="b"' },
    )
    expect([...d.enginePlugins.keys()]).toEqual(['a', 'b'])
    expect(d.enginePlugins.get('a')?.module).toBe(moduleA)
    expect(d.enginePlugins.get('b')?.module).toBeUndefined()
    expect(d.engineOrphans).toEqual([])
  })

  it('有 index.ts 无 plugin.toml 的目录进孤儿列表', () => {
    const d = buildPluginDiscovery(
      { '/src/plugins/a/index.ts': {}, '/src/plugins/orphan/index.ts': {} },
      { '/src/plugins/a/plugin.toml': 'id="a"' },
    )
    expect(d.engineOrphans).toEqual(['orphan'])
  })

  it('mod 专属插件同样检测孤儿', () => {
    const d = buildPluginDiscovery(
      {},
      {},
      { '/mods/m/plugins/x/index.ts': {}, '/mods/m/plugins/y/index.ts': {} },
      { '/mods/m/plugins/x/plugin.toml': 'id="x"' },
    )
    expect(d.modPluginOrphans).toEqual(['y'])
  })
})
