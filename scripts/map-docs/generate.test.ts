import { describe, expect, it } from 'vitest'
import { compileMap } from '../../src/plugins/map-system/compile'
import { validateNavigationCondition } from '../../src/plugins/map-system/conditions'
import { generateMapDocs } from './generate'
import type { LoadedModMap } from './load-maps'

const HEADER_NOTE =
  '> 自动生成：`npm run gen:map-docs`（`scripts/gen-map-docs.mjs`）；**勿手改**。校验：`npm run check:map-docs`。'
const DIAGNOSTICS_NOTE =
  '> 本文件包含完整条件表达式，仅供开发者调试；玩家 UI 只显示 `blocked_message` 或通用提示。'

function doc(...lines: string[]): string {
  return lines.join('\n').replace(/\n+$/, '') + '\n'
}

function expectCanonicalMarkdown(content: string): void {
  expect(content.charCodeAt(0)).not.toBe(0xfeff)
  expect(content.includes('\r')).toBe(false)
  expect(content.endsWith('\n')).toBe(true)
  expect(content.endsWith('\n\n')).toBe(false)
}

function compileForTest(modName: string, rawTomlMap: Record<string, string>): LoadedModMap {
  const result = compileMap(rawTomlMap, modName, {
    validateCondition: (expression) => {
      const check = validateNavigationCondition(expression)
      return {
        ok: check.ok,
        message: check.ok ? undefined : (check.error ?? `未知条件字段：${check.unknown.join('、')}`),
        suggestion: '使用 traveler/origin/destination/game.time/player 条件字段',
      }
    },
  })
  return { modName, rawTomlMap, result }
}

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
  return compileForTest(modName, rawTomlMap)
}

function detailedMod(modName: string): LoadedModMap {
  const rawTomlMap = {
    [`/mods/${modName}/maps/places/main.toml`]: [
      '[[places]]',
      'id = "alpha_hall"',
      'name = "甲殿"',
      'type = "hall"',
      'tags = ["public", "sword"]',
      'parent = "alpha"',
      '',
      '[[places]]',
      'id = "alpha_cliff"',
      'name = "悬崖"',
      'type = "scenic"',
      'tags = ["secluded"]',
      'parent = "alpha_hall"',
      'access_condition = "traveler.talents.fly >= 1"',
      '',
      '[[places]]',
      'id = "beta_inn"',
      'name = "乙客栈"',
      'type = "inn"',
      'tags = ["rest"]',
      'parent = "beta"',
      '',
      '[[places]]',
      'id = "beta_kitchen"',
      'name = "后厨"',
      'type = "kitchen"',
      'parent = "beta_inn"',
      '',
      '[[places]]',
      'id = "gamma_room"',
      'name = "静室"',
      'type = "room"',
      'tags = ["quiet"]',
      'parent = "gamma"',
      '',
      '[[places]]',
      'id = "orphan"',
      'name = "孤岛"',
      'type = "scenic"',
    ].join('\n'),
    [`/mods/${modName}/maps/regions/main.toml`]: [
      '[[regions]]',
      'id = "alpha"',
      'name = "甲区域"',
      'type = "sect"',
      'tags = ["main"]',
      'default_entry = "alpha_hall"',
      '',
      '[[regions]]',
      'id = "beta"',
      'name = "乙区域"',
      'default_entry = "beta_inn"',
      '',
      '[[regions]]',
      'id = "gamma"',
      'name = "丙区域"',
      'type = "zone"',
      'tags = ["quiet"]',
      'default_entry = "gamma_room"',
    ].join('\n'),
    [`/mods/${modName}/maps/edges/main.toml`]: [
      '[[edges]]',
      'id = "alpha-inner"',
      'from = "alpha_hall"',
      'to = "alpha_cliff"',
      'time_cost = 7',
      'bidirectional = true',
      'condition = "traveler.talents.fly >= 1"',
      'blocked_message = "轻功不足"',
      '',
      '[[edges]]',
      'id = "beta-walk"',
      'from = "beta_inn"',
      'to = "beta_kitchen"',
      'time_cost = 3',
      'bidirectional = true',
      '',
      '[[edges]]',
      'id = "cross"',
      'from = "alpha_cliff"',
      'to = "beta_inn"',
      'time_cost = 30',
      '',
      '[[edges]]',
      'id = "to-gamma"',
      'from = "orphan"',
      'to = "gamma_room"',
      'time_cost = 9',
    ].join('\n'),
    [`/mods/${modName}/maps/layout/alpha.toml`]: [
      '[layout]',
      'background = "assets/alpha.png"',
      'zoom_levels = 2',
      '[[layout.nodes]]',
      'place = "alpha_hall"',
      'x = 0.1',
      'y = 0.2',
      'w = 0.1',
      'h = 0.1',
      '[[layout.links]]',
      'edge = "alpha-inner:forward"',
      'points = [{ x = 0.1, y = 0.2 }, { x = 0.3, y = 0.4 }]',
    ].join('\n'),
    [`/mods/${modName}/maps/layout/beta.toml`]: [
      '[layout]',
      'zoom_levels = 1',
      '[[layout.nodes]]',
      'place = "beta_inn"',
      'x = 0',
      'y = 0',
      'w = 0.2',
      'h = 0.1',
      '[[layout.nodes]]',
      'place = "beta_kitchen"',
      'x = 0.2',
      'y = 0',
      'w = 0.2',
      'h = 0.1',
    ].join('\n'),
  }
  return compileForTest(modName, rawTomlMap)
}

function diagnosticMod(modName: string): LoadedModMap {
  const rawTomlMap = {
    [`/mods/${modName}/maps/places/base.toml`]: [
      '[[places]]',
      'id = "room_a"',
      'name = "甲室"',
      'type = "room"',
      '',
      '[[places]]',
      'id = "room_b"',
      'name = "乙室"',
      'type = "room"',
    ].join('\n'),
    [`/mods/${modName}/maps/edges/a.toml`]: [
      '[[edges]]',
      'id = "bad-2"',
      'from = "room_b"',
      'to = "room_a"',
      'time_cost = 8',
      'condition = "bogus.beta >= 1"',
      'blocked_message = "另一提示"',
    ].join('\n'),
    [`/mods/${modName}/maps/edges/z.toml`]: [
      '[[edges]]',
      'id = "a-b"',
      'from = "room_a"',
      'to = "room_b"',
      'time_cost = 4',
      '',
      '[[edges]]',
      'id = "bad-1"',
      'from = "room_a"',
      'to = "room_b"',
      'time_cost = 6',
      'condition = "bogus.alpha >= 1"',
      'blocked_message = "未观测"',
    ].join('\n'),
  }
  return compileForTest(modName, rawTomlMap)
}

function orderingMod(modName: string): LoadedModMap {
  const rawTomlMap = {
    [`/mods/${modName}/maps/places/base.toml`]: [
      '[[places]]',
      'id = "Zeta"',
      'name = "大Z"',
      'type = "room"',
      '',
      '[[places]]',
      'id = "alpha"',
      'name = "小a"',
      'type = "room"',
    ].join('\n'),
    [`/mods/${modName}/maps/edges/base.toml`]: [
      '[[edges]]',
      'id = "Zeta-edge"',
      'from = "Zeta"',
      'to = "alpha"',
      'time_cost = 1',
      '',
      '[[edges]]',
      'id = "alpha-edge"',
      'from = "alpha"',
      'to = "Zeta"',
      'time_cost = 2',
    ].join('\n'),
  }
  return compileForTest(modName, rawTomlMap)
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
    for (const content of Object.values(result.files)) expectCanonicalMarkdown(content)
  })

  it('多区域/多布局时精确渲染区域过滤、别名顺序与无出边注释', () => {
    const result = generateMapDocs([detailedMod('详细测试')])
    expect(result.hasErrors).toBe(false)
    expect(result.files['world-overview.md']).toBe(doc(
      '# 地图世界概览（生成物，勿手改）',
      '',
      HEADER_NOTE,
      '',
      '## 汇总',
      '',
      '| 模组 | 地点 | 区域 | 有向边 | 布局 | error | warning |',
      '|---|---:|---:|---:|---:|---:|---:|',
      '| 详细测试 | 6 | 3 | 6 | 2 | 0 | 0 |',
      '',
      '## 详细测试',
      '',
      '### 区域',
      '',
      '| 区域 ID | 名称 | 默认入口 | 归属地点数 |',
      '|---|---|---|---:|',
      '| `alpha` | 甲区域 | `alpha_hall` | 2 |',
      '| `beta` | 乙区域 | `beta_inn` | 2 |',
      '| `gamma` | 丙区域 | `gamma_room` | 1 |',
      '',
      '### 地点类型',
      '',
      '| type | 数量 |',
      '|---|---:|',
      '| hall | 1 |',
      '| inn | 1 |',
      '| kitchen | 1 |',
      '| room | 1 |',
      '| scenic | 2 |',
      '',
      '### 布局',
      '',
      '| 布局 ID | 节点 | 连线 | 背景 |',
      '|---|---:|---:|---|',
      '| `alpha` | 1 | 1 | assets/alpha.png |',
      '| `beta` | 2 | 0 | — |',
      '',
    ))
    expect(result.files['regions.md']).toBe(doc(
      '# 地图区域 Mermaid（生成物，勿手改）',
      '',
      HEADER_NOTE,
      '',
      '## 详细测试',
      '',
      '### 甲区域（`alpha`）',
      '',
      '默认入口：`alpha_hall`',
      '',
      '```mermaid',
      'flowchart TD',
      '  p0["悬崖（alpha_cliff）"]',
      '  p1["甲殿（alpha_hall） · 默认入口"]',
      '  p2["乙客栈（beta_inn） · 区域外"]',
      '  p1 -->|"7 分钟 · alpha-inner:forward"| p0',
      '  p0 -->|"7 分钟 · alpha-inner:reverse"| p1',
      '  p0 -->|"30 分钟 · cross"| p2',
      '```',
      '',
      '### 乙区域（`beta`）',
      '',
      '默认入口：`beta_inn`',
      '',
      '```mermaid',
      'flowchart TD',
      '  p0["乙客栈（beta_inn） · 默认入口"]',
      '  p1["后厨（beta_kitchen）"]',
      '  p0 -->|"3 分钟 · beta-walk:forward"| p1',
      '  p1 -->|"3 分钟 · beta-walk:reverse"| p0',
      '```',
      '',
      '### 丙区域（`gamma`）',
      '',
      '默认入口：`gamma_room`',
      '',
      '```mermaid',
      'flowchart TD',
      '  p0["静室（gamma_room） · 默认入口"]',
      '  %% 该区域没有从归属地点出发的边',
      '```',
      '',
    ))
    expect(result.files['hierarchy.md']).toBe(doc(
      '# 地图地点层级（生成物，勿手改）',
      '',
      HEADER_NOTE,
      '',
      '## 详细测试',
      '',
      '- [区域] 甲区域 `alpha` · type=sect · 默认入口=`alpha_hall` · tags=main',
      '  - [地点] 甲殿 `alpha_hall` · type=hall · tags=public,sword',
      '    - [地点] 悬崖 `alpha_cliff` · type=scenic · tags=secluded · 有进入条件',
      '- [区域] 乙区域 `beta` · 默认入口=`beta_inn`',
      '  - [地点] 乙客栈 `beta_inn` · type=inn · tags=rest',
      '    - [地点] 后厨 `beta_kitchen` · type=kitchen',
      '- [区域] 丙区域 `gamma` · type=zone · 默认入口=`gamma_room` · tags=quiet',
      '  - [地点] 静室 `gamma_room` · type=room · tags=quiet',
      '- [地点] 孤岛 `orphan` · type=scenic',
      '',
    ))
    expect(result.files['route-diagnostics.md']).toBe(doc(
      '# 地图路线诊断（开发者视图）（生成物，勿手改）',
      '',
      HEADER_NOTE,
      '',
      DIAGNOSTICS_NOTE,
      '',
      '## 详细测试',
      '',
      '### 校验诊断',
      '',
      '- 无 error / warning。',
      '',
      '### 边与条件',
      '',
      '| 边 ID | 起点 | 终点 | 耗时 | 条件 | 阻挡提示 |',
      '|---|---|---|---:|---|---|',
      '| `alpha-inner:forward` | 甲殿（`alpha_hall`） | 悬崖（`alpha_cliff`） | 7 | `traveler.talents.fly >= 1` | 轻功不足 |',
      '| `alpha-inner:reverse` | 悬崖（`alpha_cliff`） | 甲殿（`alpha_hall`） | 7 | `traveler.talents.fly >= 1` | 轻功不足 |',
      '| `beta-walk:forward` | 乙客栈（`beta_inn`） | 后厨（`beta_kitchen`） | 3 | — | — |',
      '| `beta-walk:reverse` | 后厨（`beta_kitchen`） | 乙客栈（`beta_inn`） | 3 | — | — |',
      '| `cross` | 悬崖（`alpha_cliff`） | 乙客栈（`beta_inn`） | 30 | — | — |',
      '| `to-gamma` | 孤岛（`orphan`） | 静室（`gamma_room`） | 9 | — | — |',
      '',
    ))
    for (const content of Object.values(result.files)) expectCanonicalMarkdown(content)
  })

  it('条件诊断按文件/路径排序并精确输出修复建议', () => {
    const result = generateMapDocs([diagnosticMod('诊断测试')])
    expect(result.hasErrors).toBe(true)
    expect(result.files['world-overview.md']).toContain('| 诊断测试 | 2 | 0 | 1 | 0 | 2 | 0 |')
    expect(result.files['world-overview.md']).toContain('> （无视觉布局）')
    expect(result.files['route-diagnostics.md']).toBe(doc(
      '# 地图路线诊断（开发者视图）（生成物，勿手改）',
      '',
      HEADER_NOTE,
      '',
      DIAGNOSTICS_NOTE,
      '',
      '## 诊断测试',
      '',
      '### 校验诊断',
      '',
      '- **error** `/mods/诊断测试/maps/edges/a.toml` `edges[0].condition`：未知条件字段：bogus.beta（修复：使用 traveler/origin/destination/game.time/player 条件字段）',
      '- **error** `/mods/诊断测试/maps/edges/z.toml` `edges[1].condition`：未知条件字段：bogus.alpha（修复：使用 traveler/origin/destination/game.time/player 条件字段）',
      '',
      '### 边与条件',
      '',
      '| 边 ID | 起点 | 终点 | 耗时 | 条件 | 阻挡提示 |',
      '|---|---|---|---:|---|---|',
      '| `a-b` | 甲室（`room_a`） | 乙室（`room_b`） | 4 | — | — |',
      '',
    ))
    for (const content of Object.values(result.files)) expectCanonicalMarkdown(content)
  })

  it('使用码点顺序排序模组、地点与边（localeCompare 会得到相反顺序）', () => {
    // 码点：'Z' (0x5A) < 'a' (0x61)；localeCompare 会把 'alpha'/'amod' 排在前面。
    const result = generateMapDocs([orderingMod('amod'), orderingMod('ZMod')])
    const overview = result.files['world-overview.md']
    const zModAt = overview.indexOf('## ZMod')
    const amodAt = overview.indexOf('## amod')
    expect(zModAt).toBeGreaterThanOrEqual(0)
    expect(amodAt).toBeGreaterThanOrEqual(0)
    expect(zModAt).toBeLessThan(amodAt)

    const hierarchy = result.files['hierarchy.md']
    const zetaAt = hierarchy.indexOf('- [地点] 大Z `Zeta` · type=room')
    const alphaAt = hierarchy.indexOf('- [地点] 小a `alpha` · type=room')
    expect(zetaAt).toBeGreaterThanOrEqual(0)
    expect(alphaAt).toBeGreaterThanOrEqual(0)
    expect(zetaAt).toBeLessThan(alphaAt)

    const diagnostics = result.files['route-diagnostics.md']
    const zetaEdgeAt = diagnostics.indexOf('| `Zeta-edge` |')
    const alphaEdgeAt = diagnostics.indexOf('| `alpha-edge` |')
    expect(zetaEdgeAt).toBeGreaterThanOrEqual(0)
    expect(alphaEdgeAt).toBeGreaterThanOrEqual(0)
    expect(zetaEdgeAt).toBeLessThan(alphaEdgeAt)
    for (const content of Object.values(result.files)) expectCanonicalMarkdown(content)
  })

  it('输入模组顺序不影响输出；无误报 error', () => {
    const a = generateMapDocs([demoMod('乙'), demoMod('甲')])
    const b = generateMapDocs([demoMod('甲'), demoMod('乙')])
    expect(a.files).toEqual(b.files)
    expect(a.hasErrors).toBe(false)
  })
})
