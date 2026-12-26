// map:arrived → character:greet 发出策略：保留旧 talk 管线的无意识 / 版本 0 屏蔽。
// 用唯一标记行归属日志（test-mod 的 greet fixture 文本是通用的，无法按角色区分）。
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { gameContext } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { getNarrativeCatalog } from '../narrative-system/runtime'
import { bootTestPlugins } from '../../utils/test-helpers'

const GIRL = 'test_girl'
const MARK = '[greet-test]'

describe('map:arrived → character:greet 发出策略', () => {
  let locationId = ''
  let originalBlocks: any

  beforeAll(async () => {
    await bootTestPlugins('test-mod')
    locationId = gameContext.getContext().location?.id ?? 'town_square'
    const catalog = getNarrativeCatalog()!
    originalBlocks = catalog.blocks.get('character:greet')
    catalog.blocks.set('character:greet', [
      { event: 'character:greet', lines: [{ speaker: 'narrator', text: MARK }], file: 'test', layer: 'mod' },
    ])
  })

  afterAll(() => {
    const catalog = getNarrativeCatalog()!
    if (originalBlocks) catalog.blocks.set('character:greet', originalBlocks)
    else catalog.blocks.delete('character:greet')
  })

  beforeEach(() => {
    narrativeLog.clear()
    // 只留 test_girl 与玩家在当前地点，其余角色移走 → 标记行数量可归属
    for (const raw of entitySystem.getAll('character') as any[]) {
      if (raw.id === GIRL || raw.id === 'player') continue
      raw.current_location = 'tavern'
    }
    const girl = entitySystem.get('character', GIRL) as any
    girl.current_location = locationId
    girl.sp_flag = {}
    girl.character_text_version = 1
  })

  async function emitArrival(overrides: Record<string, any> = {}): Promise<string[]> {
    await eventBus.emit('map:arrived', {
      actorId: 'player',
      from: 'tavern',
      to: locationId,
      method: 'travel',
      reason: 'eta',
      occurredAt: 0,
      ...overrides,
    })
    return narrativeLog.getEntries().map(e => String(e.text)).filter(t => t.includes(MARK))
  }

  it('玩家旅行到达正常角色：发出 greet', async () => {
    expect(await emitArrival()).toHaveLength(1)
  })

  it('睡眠/无意识（unconscious_h >= 1）：不发 greet', async () => {
    (entitySystem.get('character', GIRL) as any).sp_flag = { unconscious_h: 1 }
    expect(await emitArrival()).toHaveLength(0)
  })

  it('character_text_version = 0（不启用角色口上）：不发 greet', async () => {
    (entitySystem.get('character', GIRL) as any).character_text_version = 0
    expect(await emitArrival()).toHaveLength(0)
  })

  it('teleport / cancel / NPC 到达不发 greet', async () => {
    expect(await emitArrival({ method: 'teleport' })).toHaveLength(0)
    expect(await emitArrival({ method: 'cancel' })).toHaveLength(0)
    expect(await emitArrival({ actorId: 'innkeeper' })).toHaveLength(0)
  })
})
