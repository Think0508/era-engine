import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { entitySystem } from '../../core/entity-system'
import { narrativeLog } from '../../core/narrative-log'
import { putDefinition } from '../../core/definition-registry'
import { emitNarrative } from './runtime'
import type { NarrativeCatalog } from './types'

function install(blocks: NarrativeCatalog['blocks']): void {
  const catalog: NarrativeCatalog = { events: new Map(), blocks, phrases: new Map() }
  putDefinition('narrative_catalog', catalog)
}

describe('emitNarrative', () => {
  beforeEach(() => {
    errorReporter.clear()
    narrativeLog.clear()
    entitySystem.unregister('character', 'npc_1')
    entitySystem.register('character', 'npc_1', { name: '小师妹' } as any)
  })

  it('输出块内全部行，角色说话加前缀，旁白不加', async () => {
    install(new Map([['e', [{
      event: 'e', file: 'f.toml', layer: 'mod',
      lines: [
        { speaker: 'narrator', text: '风起了。' },
        { speaker: 'target', text: '「走吧。」' },
      ],
    }]]]))
    await emitNarrative('e', { target: 'npc_1' })
    expect(narrativeLog.getEntries().map(e => e.text)).toEqual(['风起了。', '小师妹：「走吧。」'])
  })

  it('无候选时静默', async () => {
    install(new Map())
    await emitNarrative('e')
    expect(narrativeLog.getEntries()).toHaveLength(0)
  })
})
