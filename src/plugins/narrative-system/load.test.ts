import { beforeEach, describe, expect, it } from 'vitest'
import { errorReporter } from '../../core/error-reporter'
import { loadNarrativeCatalog } from './load'

const raw = (): Record<string, string> => ({
  '/src/plugins/native-instructions/data/default/narrative/narrative-events.toml': `
[[events]]
id = "instruction:rest"
owner = "native-instructions"
description = "执行休息指令后"
roles = ["target"]
`,
  '/src/plugins/native-instructions/data/default/narrative/blocks/rest.toml': `
[[blocks]]
event = "instruction:rest"
when = "target.体力 < 50"
lines = [{ speaker = "target", text = "「歇会儿吧。」" }]
`,
  '/mods/test-mod/definitions/narrative/blocks/rest.toml': `
[[blocks]]
event = "instruction:rest"
weight = 3
lines = ["你坐下调息。"]
`,
  '/mods/test-mod/characters/named/test_girl/narrative/blocks/rest.toml': `
[[blocks]]
event = "instruction:rest"
priority = 10
lines = ["小师妹递来一壶水。"]
`,
  '/mods/test-mod/definitions/narrative/phrases/body.toml': `
variable = "breast_s"
[[entries]]
value = "平坦的胸部"
`,
  '/mods/test-mod/definitions/scene-dialogue.toml': `[[scene_lines]]\nscene = "rest"\ntext = "旧格式"`,
})

describe('loadNarrativeCatalog', () => {
  beforeEach(() => errorReporter.clear())

  it('按路径分层、按字段索引并归一化字符串行', () => {
    const catalog = loadNarrativeCatalog(raw(), {} as any, 'test-mod')
    expect(catalog.events.get('instruction:rest')?.owner).toBe('native-instructions')
    expect(catalog.blocks.get('instruction:rest')).toHaveLength(3)
    expect(catalog.blocks.get('instruction:rest')!.map(b => b.layer)).toEqual(['default', 'mod', 'character'])
    expect(catalog.blocks.get('instruction:rest')![1].lines[0]).toEqual({ speaker: 'narrator', text: '你坐下调息。' })
    expect(catalog.phrases.get('breast_s')?.entries[0].value).toBe('平坦的胸部')
    expect(errorReporter.getErrors()).toHaveLength(0)
  })

  it('重复事件声明报错，保留第一个', () => {
    const data = raw()
    data['/mods/test-mod/definitions/narrative/narrative-events.toml'] = '[[events]]\nid = "instruction:rest"\nowner = "test-mod"\n'
    const catalog = loadNarrativeCatalog(data, {} as any, 'test-mod')
    expect(catalog.events.get('instruction:rest')?.owner).toBe('native-instructions')
    expect(errorReporter.getErrors().some(e => e.message.includes("事件 'instruction:rest' 重复声明"))).toBe(true)
  })

  it('块引用未声明事件报错', () => {
    const data = raw()
    data['/mods/test-mod/definitions/narrative/blocks/ghost.toml'] = '[[blocks]]\nevent = "instruction:ghost"\nlines = ["幽灵"]\n'
    loadNarrativeCatalog(data, {} as any, 'test-mod')
    expect(errorReporter.getErrors().some(e => e.message.includes('instruction:ghost') && e.message.includes('未声明'))).toBe(true)
  })

  it('同名短语按层整体替换', () => {
    const data = raw()
    data['/src/plugins/x/data/default/narrative/phrases/body.toml'] = 'variable = "breast_s"\n[[entries]]\nvalue = "默认胸部"\n'
    const catalog = loadNarrativeCatalog(data, {} as any, 'test-mod')
    expect(catalog.phrases.get('breast_s')?.entries[0].value).toBe('平坦的胸部')
  })
})
