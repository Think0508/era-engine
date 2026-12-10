// 天赋 / 能力定义加载（owner: ability-progression）。
// 2026-12-10 从 core/mod-parse/definitions.ts 迁出：core 只提供 definition-registry 与加载阶段。
import { deepMerge } from '../../core/template'
import { errorReporter } from '../../core/error-reporter'
import { getDefinition } from '../../core/definition-registry'
import { createLoadMerged, parseFile } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'
import type { AbilityDef, JuelDef, TalentDef } from './types'

/** 插件默认层 + mod 定义层合并；talent-gains.toml 的 gain 字段按"已定义则不覆盖"并入。 */
export function loadTalents(rawTomlMap: RawTomlMap, modName: string): Record<string, TalentDef> {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const result = loadMerged<Record<string, TalentDef>>('talents.toml', 'talents') ?? {}

  // 注释：加载 talent-gains.toml（素质获得：gain_type + needs）——并入已有天赋定义的 gain 字段
  const talentGainData = loadMerged<Record<string, Partial<TalentDef>>>('talent-gains.toml', 'talents')
  if (talentGainData) {
    for (const [talentId, patch] of Object.entries(talentGainData)) {
      if (!patch || typeof patch !== 'object' || !patch.gain) continue
      if (!result[talentId]) {
        errorReporter.report({
          source: 'ability-progression',
          severity: 'warning',
          message: `talent-gains.toml 定义了未声明的素质 '${talentId}' 的获得条件（talents.toml 无此素质），跳过`,
        })
        continue
      }
      const target = result[talentId]
      // 注释：字段级"已定义则不覆盖"——mod 在 talents.toml 写的 gain 优先于
      // talent-gains.toml（插件默认层无条件覆盖会违反三层 override 铁律）
      target.gain = { ...target.gain }
      if (patch.gain.needs !== undefined && target.gain.needs === undefined) target.gain.needs = patch.gain.needs
      if (patch.gain.gain_type !== undefined && target.gain.gain_type === undefined) target.gain.gain_type = patch.gain.gain_type
      if (patch.gain.replace !== undefined && target.gain.replace === undefined) target.gain.replace = patch.gain.replace
    }
  }
  return result
}

/** 当前 mod 的天赋定义（注册表单一来源）。 */
export function getTalents(): Record<string, TalentDef> {
  return getDefinition<Record<string, TalentDef>>('talent') ?? {}
}

/** 能力定义：abilities.toml + 目录拆分（插件默认层 + mod 定义层深合并），再并入 ability-upgrades.toml。 */
export function loadAbilities(rawTomlMap: RawTomlMap, modName: string): Record<string, AbilityDef> {
  let result: Record<string, AbilityDef> = {}
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    const isPluginDefault = path.startsWith('/src/plugins/')
    const isModData = path.startsWith(`/mods/${modName}/`)
    if (!isPluginDefault && !isModData) continue
    const isAbilityFile = path.endsWith('/abilities.toml')
      || path.includes('/definitions/abilities/')
      || path.includes('/data/default/abilities/')
    if (!isAbilityFile || !path.endsWith('.toml')) continue
    const data = parseFile(path, raw)
    result = deepMerge(result, (data as any).abilities ?? {})
  }

  // 注释：ability-upgrades.toml（condition 模式升级路径）——只并入升级相关字段
  const upgradeData = createLoadMerged(rawTomlMap, modName)<Record<string, Partial<AbilityDef>>>(
    'ability-upgrades.toml', 'abilities',
  )
  if (upgradeData) {
    for (const [abilityId, patch] of Object.entries(upgradeData)) {
      if (!patch || typeof patch !== 'object') continue
      if (!result[abilityId]) {
        errorReporter.report({
          source: 'ability-progression',
          severity: 'warning',
          message: `ability-upgrades.toml 定义了未声明的能力 '${abilityId}' 的升级路径（abilities.toml 无此能力），跳过`,
        })
        continue
      }
      const target = result[abilityId]
      // 注释：patch 只在 mod（abilities.toml）未显式写该字段时应用——否则 mod override 失效
      // （插件默认层 ability-upgrades.toml 无条件覆盖 mod 的 mode/upgrades 会违反三层 override 铁律）
      if (patch.mode !== undefined && target.mode === undefined) target.mode = patch.mode
      if (patch.upgrades !== undefined && target.upgrades === undefined) target.upgrades = patch.upgrades
      if (patch.extra_needs !== undefined && target.extra_needs === undefined) target.extra_needs = patch.extra_needs
      if (patch.sex_need !== undefined && target.sex_need === undefined) target.sex_need = patch.sex_need
    }
  }
  return result
}

/** 当前 mod 的能力定义（注册表单一来源）。 */
export function getAbilities(): Record<string, AbilityDef> {
  return getDefinition<Record<string, AbilityDef>>('ability') ?? {}
}

/** 宝珠定义（juels.toml，插件默认层 + mod 覆盖）。 */
export function loadJuels(rawTomlMap: RawTomlMap, modName: string): Record<string, JuelDef> {
  return createLoadMerged(rawTomlMap, modName)<Record<string, JuelDef>>('juels.toml', 'juels') ?? {}
}

/** 当前 mod 的宝珠定义（注册表单一来源）。 */
export function getJuels(): Record<string, JuelDef> {
  return getDefinition<Record<string, JuelDef>>('juel') ?? {}
}
