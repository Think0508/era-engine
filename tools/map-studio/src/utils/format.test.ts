import { describe, expect, it } from 'vitest'
import {
  CONDITION_TEMPLATES,
  TIME_PRESETS,
  conditionTemplateById,
  formatDiagnosticCategory,
  formatEdgeLabel,
  formatFileStatus,
  formatImpactAction,
  formatRouteReason,
  formatTimeCost,
} from './format'

const CJK = /[\u4e00-\u9fff]/

describe('format helpers', () => {
  it('exposes condition templates with exact expressions and faction hint', () => {
    expect(CONDITION_TEMPLATES.map((template) => template.id)).toEqual([
      'faction',
      'time',
      'player',
      'origin_tag',
      'destination_tag',
      'id',
      'access',
    ])
    const expressions = Object.fromEntries(
      CONDITION_TEMPLATES.map((template) => [template.id, template.expression]),
    )
    expect(expressions).toEqual({
      faction: 'traveler.factions.gumu != false',
      time: 'game.time.hour >= 20',
      player: 'player.talents.fly == 1',
      origin_tag: 'origin.tags.public == true',
      destination_tag: 'destination.tags.public == true',
      id: 'traveler.id == "player"',
      access: 'traveler.talents.key >= 1',
    })
    for (const template of CONDITION_TEMPLATES) {
      expect(template.label).toMatch(CJK)
      expect(template.hint).toMatch(CJK)
    }
    const faction = conditionTemplateById('faction')
    expect(faction).toBeDefined()
    expect(faction!.hint).toContain('非空字符串')
    expect(faction!.hint).toContain('false')
    expect(conditionTemplateById('missing')).toBeUndefined()
  })

  it('exposes time presets with Chinese labels', () => {
    expect(TIME_PRESETS.map((preset) => preset.value)).toEqual([null, 5, 15, 30, 120])
    expect(TIME_PRESETS[0]!.label).toBe('默认耗时')
    for (const preset of TIME_PRESETS) {
      expect(preset.label).toMatch(CJK)
    }
  })

  it('formats time costs without collapsing null into zero', () => {
    expect(formatTimeCost(null)).toBe('默认耗时')
    expect(formatTimeCost(null)).not.toContain('0 分钟')
    expect(formatTimeCost(null, 5)).toContain('默认耗时')
    expect(formatTimeCost(null, 5)).toContain('5 分钟')
    expect(formatTimeCost(0)).toBe('0 分钟')
    expect(formatTimeCost(15)).toBe('15 分钟')
  })

  it('formats file statuses and impact actions in Chinese', () => {
    expect(formatFileStatus('clean')).toBe('未修改')
    expect(formatFileStatus('modified')).toBe('已修改')
    expect(formatFileStatus('added')).toBe('新增')
    expect(formatFileStatus('deleted')).toBe('已删除')
    expect(formatFileStatus('locked')).toBe('已锁定')
    expect(formatImpactAction('update')).toBe('更新')
    expect(formatImpactAction('delete')).toBe('删除')
    expect(formatImpactAction('reparent')).toMatch(CJK)
    expect(formatImpactAction('cascade-delete')).toContain('级联')
  })

  it('formats route reasons, diagnostic categories, and edge labels', () => {
    expect(formatRouteReason('invalid_origin')).toContain('起点')
    expect(formatRouteReason('invalid_target')).toContain('目标')
    expect(formatRouteReason('no_route')).toMatch(CJK)
    expect(formatRouteReason(undefined)).toMatch(CJK)
    for (const category of [
      'compile',
      'condition_field',
      'condition_premise',
      'place_reference',
      'layout',
      'isolated',
      'meta',
    ] as const) {
      expect(formatDiagnosticCategory(category)).toMatch(CJK)
    }
    expect(formatEdgeLabel('curated_town_gate')).toBe('curated_town_gate')
  })
})
