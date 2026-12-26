import { describe, expect, it } from 'vitest'
import { compileMap } from '../../src/plugins/map-system/compile'
import { validateNavigationCondition } from '../../src/plugins/map-system/conditions'
import { generateMapDocs } from './generate'
import type { LoadedModMap } from './load-maps'

function demoMod(modName: string): LoadedModMap {
  const rawTomlMap = {
    [`/mods/${modName}/maps/places/base.toml`]: [
      '[[places]]',
      'id = "sect_hall"',
      'name = "大殿"',
      'type = "hall"',
      'tags = ["public", "sword"]',
      'parent = "huashan"',
      '',
      '[[places]]',
      'id = "cliff"',
      'name = "思过崖"',
      'type = "scenic"',
      'tags = ["secluded"]',
      'parent = "sect_hall"',
      'access_condition = "traveler.talents.fly >= 1"',
      '',
      '[[places]]',
      'id = "inn"',
      'name = "山脚客栈"',
      'type = "inn"',
      'tags = ["rest"]',
    ].join('\n'),
    [`/mods/${modName}/maps/regions/base.toml`]: [
      '[[regions]]',
      'id = "huashan"',
      'name = "华山派"',
      'type = "sect"',
      'tags = ["sword"]',
      'default_entry = "sect_hall"',
    ].join('\n'),
    [`/mods/${modName}/maps/edges/base.toml`]: [
      '[[edges]]',
      'id = "hall-cliff"',
      'from = "sect_hall"',
      'to = "cliff"',
      'time_cost = 12',
      'bidirectional = true',
      'condition = "traveler.talents.fly >= 1"',
      'blocked_message = "轻功不足"',
      '',
      '[[edges]]',
      'id = "cliff-inn"',
      'from = "cliff"',
      'to = "inn"',
      'time_cost = 5',
      'bidirectional = true',
    ].join('\n'),
    [`/mods/${modName}/maps/layout/base.toml`]: [
      '[layout]',
      'background = "assets/huashan.png"',
      'zoom_levels = 2',
      '[[layout.nodes]]',
      'place = "sect_hall"',
      'x = 0.1',
      'y = 0.2',
      'w = 0.1',
      'h = 0.1',
      '[[layout.links]]',
      'edge = "hall-cliff:forward"',
      'points = [{ x = 0.1, y = 0.2 }, { x = 0.3, y = 0.4 }]',
    ].join('\n'),
  }
  const result = compileMap(rawTomlMap, modName, {
    validateCondition: (expression) => ({ ok: validateNavigationCondition(expression).ok }),
  })
  return { modName, rawTomlMap, result }
}

describe('generateMapDocs', () => {
  it('生成世界概览/区域 Mermaid/层级/路线诊断四份确定性文档', () => {
    const result = generateMapDocs([demoMod('武侠测试')])
    expect(result.hasErrors).toBe(false)
    expect(Object.keys(result.files).sort()).toEqual(['hierarchy.md', 'regions.md', 'route-diagnostics.md', 'world-overview.md'])
    const overview = result.files['world-overview.md']
    expect(overview).toContain('| 武侠测试 | 3 | 1 | 4 | 1 | 0 | 0 |')
    expect(overview).toContain('| `huashan` | 华山派 | `sect_hall` | 2 |')
    expect(overview).toContain('| `base` | 1 | 1 | assets/huashan.png |')
    const regions = result.files['regions.md']
    expect(regions).toContain('### 华山派（`huashan`）')
    expect(regions).toContain('flowchart TD')
    expect(regions).toContain('默认入口')
    expect(regions).toContain('12 分钟 · hall-cliff:forward')
    expect(regions).toContain('区域外')
    const hierarchy = result.files['hierarchy.md']
    expect(hierarchy).toContain('- [区域] 华山派 `huashan` · type=sect · 默认入口=`sect_hall` · tags=sword')
    expect(hierarchy).toContain('  - [地点] 大殿 `sect_hall` · type=hall · tags=public,sword')
    expect(hierarchy).toContain('    - [地点] 思过崖 `cliff` · type=scenic · tags=secluded · 有进入条件')
    expect(hierarchy).toContain('- [地点] 山脚客栈 `inn` · type=inn · tags=rest')
    const diagnostics = result.files['route-diagnostics.md']
    expect(diagnostics).toContain('开发者视图')
    expect(diagnostics).toContain('traveler.talents.fly >= 1')
    expect(diagnostics).toContain('轻功不足')
    expect(diagnostics).toContain('hall-cliff:reverse')
    for (const content of Object.values(result.files)) expect(content.endsWith('\n')).toBe(true)
  })

  it('输入模组顺序不影响输出；无误报 error', () => {
    const a = generateMapDocs([demoMod('乙'), demoMod('甲')])
    const b = generateMapDocs([demoMod('甲'), demoMod('乙')])
    expect(a.files).toEqual(b.files)
    expect(a.hasErrors).toBe(false)
  })
})
