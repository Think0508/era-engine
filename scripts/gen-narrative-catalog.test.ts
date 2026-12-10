// 叙事需求目录生成器测试（scripts/gen-narrative-catalog.cjs 的纯函数部分）。
// 用内存中的合成 TOML 数据（已解析对象）覆盖：三层合并、narrative_emit 关联、
// 变体归组、条件维度、零事件渲染、旧口上映射。
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const gen = require('./gen-narrative-catalog.cjs')

describe('gen-narrative-catalog', () => {
  it('collectNarrativeFiles 按层合并事件与块', () => {
    const { events, blocks } = gen.collectNarrativeFiles([
      {
        file: 'src/plugins/x/data/default/narrative/events.toml', layer: 'default', data: {
          events: [{ id: 'instruction:rest', owner: 'x', roles: ['target'], params: [] }],
          blocks: [{ event: 'instruction:rest', lines: [{ text: '默认' }] }],
        },
      },
      {
        file: 'mods/m/definitions/narrative/events.toml', layer: 'mod', data: {
          events: [{ id: 'instruction:rest', owner: 'x', roles: ['target'], params: [] }],
          blocks: [{ event: 'instruction:rest', when: 'target.好感度 > 0', lines: [{ text: '通用' }] }],
        },
      },
    ])
    expect(events.get('instruction:rest').layers).toEqual(new Set(['default', 'mod']))
    expect(blocks.get('instruction:rest')).toHaveLength(2)
    expect(blocks.get('instruction:rest').map((b: any) => b.layer).sort()).toEqual(['default', 'mod'])
  })

  it('collectEmitSources 关联 narrative_emit 与指令 id/文件', () => {
    const sources = gen.collectEmitSources([
      {
        file: 'src/plugins/x/data/default/instructions/daily.toml', data: {
          instructions: [{ id: 'rest', effects: [{ type: 'narrative_emit', params: { event: 'instruction:rest' } }] }],
          effect_blocks: { rest_chain: [{ type: 'narrative_emit', params: { event: 'instruction:rest' } }] },
        },
      },
    ])
    expect([...sources.get('instruction:rest')]).toEqual([
      'instruction:rest (src/plugins/x/data/default/instructions/daily.toml)',
      'effect_block:rest_chain (src/plugins/x/data/default/instructions/daily.toml)',
    ])
  })

  it('variantGroups 同文本块归组，conditionDimensions 汇总维度并集', () => {
    const blocks = [
      { when: 'target.好感度 > 10', lines: [{ text: 'a' }] },
      { when: 'target.好感度 > 20', lines: [{ text: 'a' }] },
      { when: 'target.unconscious_h == 1', lines: [{ text: 'b' }] },
      { lines: [{ text: 'a' }] },
    ]
    expect(gen.variantGroups(blocks).map((g: unknown[]) => g.length)).toEqual([3, 1])
    expect(gen.conditionDimensions(blocks)).toEqual([
      { key: 'target.好感度', variantCount: 2 },
      { key: 'target.unconscious_h', variantCount: 1 },
    ])
  })

  it('renderCatalog 零事件也稳定输出；无块事件标待补', () => {
    expect(gen.renderCatalog(new Map(), new Map(), new Map())).toContain('事件 0 个')
    const events = new Map([
      ['instruction:rest', { id: 'instruction:rest', owner: 'x', roles: ['target'], params: [], layers: new Set(['default']) }],
    ])
    const sources = new Map([['instruction:rest', new Set(['instruction:rest (a.toml)'])]])
    const md = gen.renderCatalog(events, new Map(), sources)
    expect(md).toContain('## instruction:rest ⚠ 待补')
    expect(md).toContain('- 触发来源: instruction:rest (a.toml)')
  })

  it('未声明事件：emit 引用但无 [[events]] 声明 → MD/JSON 均标 undeclared 并带来源', () => {
    const sources = gen.collectEmitSources([
      {
        file: 'src/plugins/x/data/default/instructions/a.toml',
        data: { instructions: [{ id: 'rest', effects: [{ type: 'narrative_emit', params: { event: 'instruction:ghost' } }] }] },
      },
      {
        file: 'src/plugins/x/data/default/instructions/b.toml',
        data: { instructions: [{ id: 'wait', effects: [{ type: 'narrative_emit', params: { event: 'instruction:ghost' } }] }] },
      },
    ])
    const md = gen.renderCatalog(new Map(), new Map(), sources)
    expect(md).toContain('## instruction:ghost ⚠ 未声明（被 2 处引用）')
    expect(md).toContain('a.toml')
    expect(md).toContain('1 个未声明·待补')
    const json = JSON.parse(gen.serializeCatalog(new Map(), new Map(), sources))
    expect(json.events).toContainEqual(expect.objectContaining({ id: 'instruction:ghost', undeclared: true, sourceCount: 2 }))
    expect(json.events[0].sources).toHaveLength(2)
    // 已声明事件不重复出现在 undeclared 里
    const declared = new Map([['instruction:rest', { id: 'instruction:rest', layers: new Set(['default']) }]])
    const declaredSources = new Map([['instruction:rest', new Set(['instruction:rest (a.toml)'])]])
    expect(gen.collectUndeclaredEvents(declared, declaredSources)).toEqual([])
  })

  it('parseTomlFile 解析失败时抛出带文件名与原因的错误（主流程据此退出码 1）', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'narrative-catalog-'))
    const file = path.join(dir, 'broken.toml')
    fs.writeFileSync(file, '[broken\n')
    try {
      let message = ''
      try {
        gen.parseTomlFile(file)
      } catch (err) {
        message = err instanceof Error ? err.message : String(err)
      }
      expect(message).toContain('broken.toml')
      expect(message).toContain('TOML 解析失败')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('fileEquals 容忍 CRLF checkout，但拒绝内容差异', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'narrative-catalog-'))
    const file = path.join(dir, 'out.md')
    fs.writeFileSync(file, 'a\r\nb\r\n')
    try {
      expect(gen.fileEquals(file, 'a\nb\n')).toBe(true)
      expect(gen.fileEquals(file, 'a\nc\n')).toBe(false)
      expect(gen.fileEquals(path.join(dir, 'missing.md'), 'a\n')).toBe(false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('conditionDimensions 捕获 premise 与裸字段', () => {
    expect(gen.conditionDimensions([
      { when: 'unconscious_h >= 1', lines: [] },
      { when: 'premise(high_1)', lines: [] },
    ])).toEqual([
      { key: 'unconscious_h', variantCount: 1 },
      { key: 'premise:high_1', variantCount: 1 },
    ])
  })

  it('输出对输入顺序不敏感（确定性）', () => {
    const narrativeFiles = [
      {
        file: 'src/plugins/x/data/default/narrative/b.toml', layer: 'default', data: {
          events: [{ id: 'instruction:rest', owner: 'x', roles: ['target'], params: [] }],
          blocks: [{ event: 'instruction:rest', when: 'target.好感度 > 0', lines: [{ text: '早安' }] }],
        },
      },
      {
        file: 'src/plugins/x/data/default/narrative/a.toml', layer: 'default', data: {
          events: [{ id: 'instruction:rest', owner: 'x', roles: ['target'], params: [] }],
          blocks: [{ event: 'instruction:rest', when: 'target.好感度 > 10', lines: [{ text: '早安' }] }],
        },
      },
      {
        file: 'mods/m/definitions/narrative/c.toml', layer: 'mod', data: {
          blocks: [{ event: 'instruction:rest', lines: [{ text: '晚安' }] }],
        },
      },
    ]
    const instructionFiles = [
      {
        file: 'src/plugins/x/data/default/instructions/b.toml', data: {
          instructions: [{ id: 'rest', effects: [{ type: 'narrative_emit', params: { event: 'instruction:rest' } }] }],
        },
      },
      {
        file: 'src/plugins/x/data/default/instructions/a.toml', data: {
          instructions: [{ id: 'rest', effects: [{ type: 'narrative_emit', params: { event: 'instruction:rest' } }] }],
        },
      },
    ]
    const build = (files: any[], instructions: any[]) => {
      const { events, blocks } = gen.collectNarrativeFiles(files)
      return {
        md: gen.renderCatalog(events, blocks, gen.collectEmitSources(instructions)),
        json: gen.serializeCatalog(events, blocks),
      }
    }
    const expected = build(narrativeFiles, instructionFiles)
    expect(build([...narrativeFiles].reverse(), [...instructionFiles].reverse())).toEqual(expected)
    expect(build([narrativeFiles[1], narrativeFiles[2], narrativeFiles[0]], [instructionFiles[1], instructionFiles[0]])).toEqual(expected)
  })

  it('buildLegacyRows 旧 scene → 旧文件 → 当前指令 → 拟映射事件', () => {
    const rows = gen.buildLegacyRows(
      [{ file: 'mods/m/definitions/scene-dialogue.toml', scenes: ['rest', 'greet'] }],
      new Map([['rest', ['instruction:rest']]]),
    )
    expect(rows).toEqual([
      { scene: 'rest', file: 'mods/m/definitions/scene-dialogue.toml', instructions: ['instruction:rest'], proposedEvent: 'instruction:rest' },
      { scene: 'greet', file: 'mods/m/definitions/scene-dialogue.toml', instructions: [], proposedEvent: 'scene:greet' },
    ])
  })
})
