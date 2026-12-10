import { describe, expect, it } from 'vitest'
import { weightedRandom } from './weighted-random'

describe('weightedRandom', () => {
  it('rng 可注入：固定序列决定选择', () => {
    const seq = [0.1, 0.9]
    const rng = () => seq.shift()!
    expect(weightedRandom(['a', 'b'], [1, 1], { rng })).toBe('a')
    expect(weightedRandom(['a', 'b'], [1, 1], { rng })).toBe('b')
  })
})
