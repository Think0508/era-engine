// h-arousal 数据 schema（TOML 键保持 snake_case）。

/** 兴奋管线数值参数（data/default/arousal.toml，mod 可覆盖）。 */
export interface ArousalParams {
  arousal_max: number
  decay_half_life_minutes: number
  hungry_for_h_threshold: number
  post_ejaculation_factor: number
  refractory_base_minutes: number
  refractory_range_minutes: number
  refractory_flaccid_start: number
  ejaculation_decay_per_minute: number
}

/** 刺激来源条目（data/default/stimulus.toml 的 [stimulus.<name>]）。 */
export interface StimulusEntry {
  kind: 'event' | 'continuous' | 'modifier'
  intensity_unit?: string
  arousal?: {
    curve: 'linear' | 'saturate'
    scale?: number
    half?: number
    cap: number
  }
  ejaculation?: {
    weight: number
    cap?: number
  }
  stays_in_lust?: boolean
}
