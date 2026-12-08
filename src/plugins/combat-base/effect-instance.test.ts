// 单元测试：运行时实例工厂（ZoneEffect / SkillEffectEntry）与快照投影
import { describe, it, expect } from 'vitest'
import {
  instantiate, instantiateSkill, instantiateZone, makeZoneEffect, toSnapshot,
} from './effect-instance'
import type { ResolvedEffect } from './effect-entry'

function makeEntry(overrides: Partial<ResolvedEffect> = {}): ResolvedEffect {
  return {
    id: '流血',
    name: '流血',
    delivery: 'zone',
    target: 'enemy',
    chance: 0.6,
    at: 'on_hit',
    action: 'mount_effect',
    apply: 'mount',
    applyArgs: { element: '火毒' },
    paramLabels: { value: '数值' },
    spec: {
      trigger: 'turn_start',
      action: 'periodic_damage',
      duration: { turns: 3 },
      category: 'debuff',
      merge: 'stack',
      maxStack: 4,
      stacks: 2,
      value: { flat: 2, percent: 0.05 },
      growth: 0.5,
      priority: 3,
      condition: 'target_has_debuff',
      whenSkill: '火毒掌',
      minLevel: 2,
      stat: 'damage_in',
      channel: '最终伤害',
      attr: '气血',
      skill: '反击',
      levelNames: ['轻', '重'],
      uses: 2,
      maxPerAction: 3,
    },
    ...overrides,
  }
}

describe('instantiate', () => {
  it('zone：执行字段与驻留字段全部贯通（漏拷任一字段即红）', () => {
    const z = instantiateZone(makeEntry(), { sourceId: 'src', origin: 'passive', originId: '内功' })
    expect(z).toEqual({
      kind: 'zone',
      id: '流血',
      name: '流血',
      trigger: 'turn_start',
      action: 'periodic_damage',
      target: 'enemy',
      value: { flat: 2, percent: 0.05 },
      growth: 0.5,
      stack: 2,
      maxStack: 4,
      priority: 3,
      category: 'debuff',
      condition: 'target_has_debuff',
      stat: 'damage_in',
      channel: '最终伤害',
      attr: '气血',
      whenSkill: '火毒掌',
      skill: '反击',
      levelNames: ['轻', '重'],
      maxPerAction: 3,
      origin: 'passive',
      originId: '内功',
      sourceId: 'src',
      duration: { turns: 3 },
      remainingTurns: 3,
      usesLeft: 2,
      displayName: '重',
    })
  })

  it('skill：不携带驻留字段，带 chance/resolved', () => {
    const entry = makeEntry()
    const s = instantiateSkill(entry, {
      id: '火毒掌#流血',
      chance: 0.3,
      trigger: 'on_hit',
      resolved: entry,
      origin: 'skill',
      originId: '火毒掌',
      sourceId: 'p1',
    })
    expect(s.kind).toBe('skill')
    expect(s.id).toBe('火毒掌#流血')
    expect(s.trigger).toBe('on_hit')
    expect(s.action).toBe('mount_effect')
    expect(s.chance).toBe(0.3)
    expect(s.resolved).toBe(entry)
    expect(s.stack).toBe(2)
    expect(s.value).toEqual({ flat: 2, percent: 0.05 })
    expect('remainingTurns' in s).toBe(false)
    expect('duration' in s).toBe(false)
    expect('usesLeft' in s).toBe(false)
    expect('displayName' in s).toBe(false)
  })

  it('instantiate 按 delivery 分派，kind 可强制覆盖（zone 条目作为技能词条执行）', () => {
    expect(instantiate(makeEntry()).kind).toBe('zone')
    expect(instantiate(makeEntry(), { kind: 'skill' }).kind).toBe('skill')
    expect(instantiate(makeEntry({ delivery: 'instant' })).kind).toBe('skill')
  })
})

describe('makeZoneEffect', () => {
  it('原始 API 输入补齐驻留默认值（duration=battle / stack=1 / maxStack=99 / origin=system）', () => {
    const z = makeZoneEffect({ id: 'x', action: 'modify_stat', stat: 'crit_rate' })
    expect(z.kind).toBe('zone')
    expect(z.duration).toBe('battle')
    expect(z.remainingTurns).toBe(0)
    expect(z.stack).toBe(1)
    expect(z.maxStack).toBe(99)
    expect(z.usesLeft).toBeNull()
    expect(z.origin).toBe('system')
    expect(z.displayName).toBe('x')
  })
})

describe('toSnapshot', () => {
  it('快照字段名与效果区投影保持稳定', () => {
    const z = instantiateZone(makeEntry(), { sourceId: 'src', origin: 'passive', originId: '内功' })
    expect(toSnapshot(z)).toEqual({
      id: '流血',
      name: '重',
      stack: 2,
      remainingTurns: 3,
      category: 'debuff',
      trigger: 'turn_start',
      action: 'periodic_damage',
      stat: 'damage_in',
      channel: '最终伤害',
      attr: '气血',
      value: { flat: 2, percent: 0.05 },
      growth: 0.5,
      usesLeft: 2,
      origin: 'passive',
      originId: '内功',
    })
  })
})
