import { describe, expect, it } from 'vitest'
import { buildNarrativeContext } from './context'

describe('buildNarrativeContext', () => {
  const gc = { player: { id: 'player' }, selectedCharacterId: 'npc1', getEntity: () => null } as any
  const getCharacter = (id?: string) => (id ? { id, name: id === 'npc2' ? '小师妹' : '某角色' } : undefined)

  it('角色 id 解析为实体，target 同步 selectedCharacterId', () => {
    const ctx = buildNarrativeContext({ target: 'npc2', params: { itemId: 'sword' } }, gc, getCharacter)
    expect(ctx.target?.name).toBe('小师妹')
    expect(ctx.selectedCharacterId).toBe('npc2')
    expect(ctx.params.itemId).toBe('sword')
  })

  it('未传 target 时沿用当前选中角色', () => {
    const ctx = buildNarrativeContext({}, gc, getCharacter)
    expect(ctx.target?.id).toBe('npc1')
    expect(ctx.selectedCharacterId).toBe('npc1')
  })
})
