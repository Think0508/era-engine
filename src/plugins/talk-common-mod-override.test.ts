// 注释：mod 层 talk-common 索引必须在 onEnable 时构建。
// 生产启动时序：静态 import（模块求值）→ main() → loadMod → 插件 onEnable。
// 若索引在模块顶层构建，mod 尚未加载 → 空表 → mods/[mod]/definitions/talk-common
// 覆盖层静默失效（文档承诺的 mod 覆盖通道形同虚设）。

import { describe, it, expect, beforeAll } from 'vitest'
import { modLoader } from '../core/mod-loader'
import { apiSystem } from '../core/api'
import { onEnable } from './talk-common-system/index'

describe('talk-common mod 层覆盖', () => {
  beforeAll(async () => {
    await modLoader.loadMod('test-mod')
    await onEnable({ api: apiSystem } as any)
  })

  it('mod 独有的 talk-common 变量在启动后可见', async () => {
    const text = await apiSystem.call('talk-common', 'getText', 'mod_only_var', null, 'player')
    expect(text).toContain('mod 层文本')
  })
})
