// 注释：当前内功选择（internal-art.ts）纯逻辑测试——玩家 equipped_abilities / NPC 自动选
import { describe, it, expect } from 'vitest'
import {
  internalAffinityMax, internalGradeRank, selectCurrentInternalArt,
  skillAffinities, internalAffinities,
} from './internal-art'

const internal = (extra: Record<string, any> = {}) => ({
  type: 'passive', passive_kind: '内功', ...extra,
})

describe('internal-art：品级与适性', () => {
  it('品级顺序：不入流 < 三流 < 二流 < 一流 < 超一流 < 顶级 < 绝世；未知最低', () => {
    expect(internalGradeRank({ grade: '不入流' })).toBeLessThan(internalGradeRank({ grade: '三流' }))
    expect(internalGradeRank({ grade: '一流' })).toBeLessThan(internalGradeRank({ grade: '超一流' }))
    expect(internalGradeRank({ grade: '超一流' })).toBeLessThan(internalGradeRank({ grade: '顶级' }))
    expect(internalGradeRank({ grade: '顶级' })).toBeLessThan(internalGradeRank({ grade: '绝世' }))
    expect(internalGradeRank({ grade: '不存在' })).toBe(-1)
    expect(internalGradeRank({ xp_tier: '一流' })).toBe(internalGradeRank({ grade: '一流' }))
  })

  it('适性 = max(阴, 阳)（不是绝对值、也不是两项相加）', () => {
    expect(internalAffinityMax({ yin_affinity: 100, yang_affinity: -100 })).toBe(100)
    expect(internalAffinityMax({ yin_affinity: 40, yang_affinity: 60 })).toBe(60)
    expect(internalAffinityMax({ yin_affinity: 80, yang_affinity: 80 })).toBe(80)
    // 负值按原值比较（不是绝对值）：-100/20 → max = 20
    expect(internalAffinityMax({ yin_affinity: -100, yang_affinity: 20 })).toBe(20)
    expect(internalAffinityMax({})).toBe(0)
  })
})

describe('internal-art：玩家按 equipped_abilities', () => {
  const defs: Record<string, any> = {
    内功甲: internal({ grade: '一流', yin_affinity: 100, yang_affinity: 20 }),
    内功乙: internal({ grade: '顶级', yin_affinity: 0, yang_affinity: 90 }),
    招式: { type: 'active', category: '掌法' },
  }

  it('取 equipped_abilities 中第一本已学会的内功', () => {
    const char = {
      abilities: { 内功甲: { level: 5 }, 内功乙: { level: 5 } },
      equipped_abilities: ['内功乙', '内功甲'],
    }
    expect(selectCurrentInternalArt(char, defs, true)?.id).toBe('内功乙')
    expect(selectCurrentInternalArt({ ...char, equipped_abilities: ['内功甲'] }, defs, true)?.id).toBe('内功甲')
  })

  it('没装配 / 装配未学会 / 装配非内功 → null（不会自动兜底选已学内功）', () => {
    const learned = { abilities: { 内功甲: { level: 5 }, 招式: { level: 5 } } }
    expect(selectCurrentInternalArt(learned, defs, true)).toBeNull()
    expect(selectCurrentInternalArt({ ...learned, equipped_abilities: ['内功甲'] }, { ...defs, 内功甲: internal({ grade: '一流' }) }, true)?.id).toBe('内功甲')
    expect(selectCurrentInternalArt({
      abilities: { 内功甲: { level: 0 }, 招式: { level: 5 } },
      equipped_abilities: ['内功甲', '招式'],
    }, defs, true)).toBeNull()
  })
})

describe('internal-art：NPC 自动选择', () => {
  const defs: Record<string, any> = {
    甲: internal({ grade: '超一流', yin_affinity: 100, yang_affinity: 0 }),
    乙: internal({ grade: '顶级', yin_affinity: 10, yang_affinity: 10 }),
    丙: internal({ grade: '一流', yin_affinity: 0, yang_affinity: 90 }),
  }

  it('只有一本 → 用它', () => {
    expect(selectCurrentInternalArt({ abilities: { 甲: { level: 1 } } }, defs, false)?.id).toBe('甲')
  })

  it('多本 → 品级高的优先（即使适性更低）', () => {
    const char = { abilities: { 甲: { level: 5 }, 乙: { level: 5 } } }
    expect(selectCurrentInternalArt(char, defs, false)?.id).toBe('乙')
  })

  it('同品级 → 适性 max(阴,阳) 高的优先（不是绝对值）；负值照常比较', () => {
    const localDefs = {
      葵花: internal({ grade: '超一流', yin_affinity: 100, yang_affinity: -100 }),
      易筋: internal({ grade: '超一流', yin_affinity: 90, yang_affinity: 90 }),
    }
    const char = { abilities: { 易筋: { level: 5 }, 葵花: { level: 5 } } }
    expect(selectCurrentInternalArt(char, localDefs, false)?.id).toBe('葵花')
    // 双 80 不能靠两项相加压过单项 100
    const peakDefs = {
      双八十: internal({ grade: '超一流', yin_affinity: 80, yang_affinity: 80 }),
      单一百: internal({ grade: '超一流', yin_affinity: 100, yang_affinity: 0 }),
    }
    expect(selectCurrentInternalArt(
      { abilities: { 双八十: { level: 5 }, 单一百: { level: 5 } } },
      peakDefs, false,
    )?.id).toBe('单一百')
    // 负值不取绝对值：-100/20 的适性 = 20，低于 30/5 的 30
    const negDefs = {
      负一百: internal({ grade: '超一流', yin_affinity: -100, yang_affinity: 20 }),
      三十: internal({ grade: '超一流', yin_affinity: 30, yang_affinity: 5 }),
    }
    expect(selectCurrentInternalArt(
      { abilities: { 负一百: { level: 5 }, 三十: { level: 5 } } },
      negDefs, false,
    )?.id).toBe('三十')
  })

  it('品级与适性都相同 → 按角色 abilities 代码顺序选第一个', () => {
    const localDefs = {
      后位: internal({ grade: '一流', yin_affinity: 50, yang_affinity: 50 }),
      前位: internal({ grade: '一流', yin_affinity: 50, yang_affinity: 50 }),
    }
    const char = { abilities: { 后位: { level: 5 }, 前位: { level: 5 } } }
    expect(selectCurrentInternalArt(char, localDefs, false)?.id).toBe('后位')
  })

  it('未学会 / 非内功 / 无内功 → 不参与或 null', () => {
    const char = {
      abilities: { 甲: { level: 0 }, 丙: { level: 5 } },
      equipped_abilities: ['丙'],
    }
    expect(selectCurrentInternalArt({ abilities: { 丙: { level: 5 } } }, defs, false)?.id).toBe('丙')
    expect(selectCurrentInternalArt({ abilities: {} }, defs, false)).toBeNull()
    expect(selectCurrentInternalArt(char, { ...defs, 丙: { type: 'passive', passive_kind: '轻功' } }, false)).toBeNull()
  })
})

describe('internal-art：适性读取', () => {
  it('缺省/非数按 0；招式与内功均可读', () => {
    expect(skillAffinities({ yin_affinity: 100 })).toEqual({ skillYin: 100, skillYang: 0 })
    expect(skillAffinities({ yin_affinity: 'x', yang_affinity: 140 })).toEqual({ skillYin: 0, skillYang: 140 })
    expect(internalAffinities(null)).toEqual({ internalYin: 0, internalYang: 0 })
    expect(internalAffinities({ id: 'x', def: { yin_affinity: -50, yang_affinity: 100 } }))
      .toEqual({ internalYin: -50, internalYang: 100 })
  })
})
