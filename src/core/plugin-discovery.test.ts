import { describe, it, expect } from 'vitest'
import { buildPluginDiscovery, modPluginFilePairsOf } from './plugin-discovery'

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

describe('modPluginFilePairsOf', () => {
  it('只返回指定 mod 的 index/plugin.toml 成对文件', () => {
    const pairs = modPluginFilePairsOf(
      'm',
      [
        '/mods/m/plugins/x/index.ts',
        '/mods/other/plugins/x/index.ts',
        '/mods/m/plugins/orphan/index.ts',
      ],
      [
        '/mods/m/plugins/x/plugin.toml',
        '/mods/other/plugins/x/plugin.toml',
      ],
    )
    expect(pairs).toEqual([
      {
        id: 'x',
        indexPath: '/mods/m/plugins/x/index.ts',
        tomlPath: '/mods/m/plugins/x/plugin.toml',
      },
    ])
  })
})
