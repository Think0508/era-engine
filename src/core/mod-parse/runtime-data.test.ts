// 单元测试：运行时数据桶（迁移/随机事件）——指令已迁至 h-core（instruction-load.test.ts）
import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../error-reporter'
import { createEmptyMod } from './meta'
import { loadRuntimeData } from './runtime-data'

beforeEach(() => errorReporter.clear())

describe('loadRuntimeData', () => {
  it('migrations / events 平铺合并', () => {
    const mod = createEmptyMod()
    loadRuntimeData({
      '/mods/x/migrations/a.toml': '[[migrations]]\nrename = "a"\ndefault = 1\n',
      '/mods/x/definitions/events/e.toml': '[[events]]\nid = "ev1"\nbehavior = "chat"\n',
    }, mod, 'x')
    expect(mod.migrations).toHaveLength(1)
    expect(mod.events[0].id).toBe('ev1')
  })
})
