import { describe, expect, it } from 'vitest'
import { validateNavigationCondition } from './conditions'

describe('validateNavigationCondition', () => {
  it('接受 traveler/origin/destination/game.time 五字段与 player 字段', () => {
    const check = validateNavigationCondition(
      'traveler.talents.fly >= 1 && origin.tags.public == true && destination.id == "inn" && game.time.minute >= 0 && game.time.hour >= 20 && game.time.day >= 1 && game.time.month >= 1 && game.time.year >= 1 && player.talents.fly == 1',
    )
    expect(check).toEqual({ ok: true, unknown: [], premises: [] })
  })

  it('拒绝未知根域与未知字段', () => {
    const check = validateNavigationCondition('location.id == "inn" || character.player.talents.fly == 1')
    expect(check.ok).toBe(false)
    expect(check.unknown).toEqual(expect.arrayContaining(['location.id', 'character.player.talents.fly']))
  })

  it('语法错误返回错误信息', () => {
    const check = validateNavigationCondition('traveler.talents.fly >=')
    expect(check.ok).toBe(false)
    expect(check.error).toBeTruthy()
  })
})
