import { describe, it, expect } from 'vitest'
import { loadArousalParams, loadStimulusTable, validateStimulusTable } from './load'

describe('h-arousal 数据加载', () => {
  it('参数默认值', () => {
    const p = loadArousalParams({
      '/src/plugins/h-arousal/data/default/arousal.toml': [
        'arousal_max = 100', 'decay_half_life_minutes = 120', 'hungry_for_h_threshold = 50',
        'post_ejaculation_factor = 0.5', 'refractory_base_minutes = 10', 'refractory_range_minutes = 50',
        'refractory_flaccid_start = 0.1', 'ejaculation_decay_per_minute = 10',
      ].join('\n'),
    } as any)
    expect(p.arousal_max).toBe(100)
    expect(p.decay_half_life_minutes).toBe(120)
  })

  it('参数：无数据 → 全默认；mod 层字段级覆盖', () => {
    const defaults = loadArousalParams({})
    expect(defaults.arousal_max).toBe(100)
    expect(defaults.decay_half_life_minutes).toBe(120)
    expect(defaults.hungry_for_h_threshold).toBe(50)
    expect(defaults.post_ejaculation_factor).toBe(0.5)
    expect(defaults.refractory_base_minutes).toBe(10)
    expect(defaults.refractory_range_minutes).toBe(50)
    expect(defaults.refractory_flaccid_start).toBe(0.1)
    expect(defaults.ejaculation_decay_per_minute).toBe(10)

    const overridden = loadArousalParams({
      '/src/plugins/h-arousal/data/default/arousal.toml': 'arousal_max = 100\ndecay_half_life_minutes = 120\n',
      '/mods/x/definitions/arousal.toml': 'decay_half_life_minutes = 60\n',
    })
    expect(overridden.decay_half_life_minutes).toBe(60)
    expect(overridden.arousal_max).toBe(100)
  })

  it('刺激表：saturate 换算与非法项报错', () => {
    const raw = {
      '/src/plugins/h-arousal/data/default/stimulus.toml': `
[stimulus.general_lust]
kind = "event"
arousal = { curve = "saturate", half = 60, cap = 4 }
ejaculation = { weight = 0.15 }
stays_in_lust = true
`,
    } as any
    const table = loadStimulusTable(raw)
    expect(table.general_lust.arousal?.cap).toBe(4)
    expect(() => validateStimulusTable({ bad: { kind: 'event', arousal: { curve: 'nope', cap: 1 } } } as any)).toThrow(/curve/)
  })

  it('参数：非法值（负半衰期/超 1 因子/非数）加载即报错', () => {
    const load = (line: string) => () => loadArousalParams({
      '/src/plugins/h-arousal/data/default/arousal.toml': line,
    } as any)
    expect(load('decay_half_life_minutes = -120')).toThrow(/decay_half_life_minutes/)
    expect(load('post_ejaculation_factor = 1.5')).toThrow(/post_ejaculation_factor/)
    expect(load('arousal_max = 0')).toThrow(/arousal_max/)
    expect(load('ejaculation_decay_per_minute = -10')).toThrow(/ejaculation_decay_per_minute/)
    expect(load('refractory_flaccid_start = 2')).toThrow(/refractory_flaccid_start/)
  })

  it('刺激表：无数据 → 空表', () => {
    expect(loadStimulusTable({})).toEqual({})
  })

  it('校验：kind / cap / half / weight 非法项均报错', () => {
    expect(() => validateStimulusTable({ s: { kind: 'nope' } } as any)).toThrow(/kind/)
    expect(() => validateStimulusTable({ s: { kind: 'event', arousal: { curve: 'linear', cap: -1 } } } as any)).toThrow(/cap/)
    expect(() => validateStimulusTable({ s: { kind: 'event', arousal: { curve: 'saturate', cap: 1 } } } as any)).toThrow(/half/)
    expect(() => validateStimulusTable({ s: { kind: 'event', ejaculation: { weight: 'x' } } } as any)).toThrow(/weight/)
    expect(() => validateStimulusTable({ s: { kind: 'event', ejaculation: { weight: 1, cap: NaN } } } as any)).toThrow(/cap/)
    expect(() => validateStimulusTable({ s: { kind: 'event', arousal: { curve: 'saturate', half: NaN, cap: 1 } } } as any)).toThrow(/half/)
    expect(() => validateStimulusTable({ s: { kind: 'event', arousal: { curve: 'linear', scale: NaN, cap: 1 } } } as any)).toThrow(/scale/)
    expect(() => validateStimulusTable({ s: { kind: 'event', arousal: { curve: 'linear', cap: 1 } } } as any)).not.toThrow()
  })

  it('随包默认数据文件经 loader 合法加载（插件默认层真实数据回归）', () => {
    const defaults = import.meta.glob('/src/plugins/h-arousal/data/default/**/*.toml', {
      import: 'default',
      eager: true,
    }) as Record<string, string>
    const params = loadArousalParams(defaults)
    expect(params.arousal_max).toBe(100)
    const stimuli = loadStimulusTable(defaults)
    expect(stimuli.general_lust?.kind).toBe('event')
    expect(stimuli.mark_baseline?.kind).toBe('modifier')
    // attributes.toml 不是本 loader 的输入文件，不会污染参数/刺激表
    expect(Object.keys(stimuli)).not.toContain('attributes')
  })
})
