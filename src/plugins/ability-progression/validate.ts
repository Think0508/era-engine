// 天赋 / 能力定义校验与角色补全（owner: ability-progression）。
// 2026-12-10 从 core/mod-validate.ts 迁出。
import { errorReporter } from '../../core/error-reporter'
import type { LoadedMod, UpgradeNeed } from '../../core/mod-types'
import { validateAttributeModList } from '../../core/mod-validate'
import { finalizeAbilityDefaults, finalizeTalentDefaults } from '../../core/mod-parse/characters'
import { getAbilities, getTalents } from './load'

/** 角色引用的天赋必须在 talents.toml 定义（运行时生成角色也走同一逻辑）。 */
export function validateTalents(mod: LoadedMod, modName: string): void {
  const defs = getTalents()
  if (Object.keys(defs).length === 0) return
  const characters = mod.entities.get('character')
  if (!characters) return
  for (const [charId, char] of characters) {
    const charTalents = (char as any).talents as Record<string, number> | undefined
    if (!charTalents) continue
    for (const talentId of Object.keys(charTalents)) {
      if (!defs[talentId]) {
        errorReporter.report({
          source: 'ability-progression',
          severity: 'error',
          message: `mods/${modName}/characters/: 角色 '${charId}' 使用了未定义的天赋 '${talentId}'（可用：${Object.keys(defs).slice(0, 10).join(', ')}）`,
          suggestion: '天赋需在 definitions/talents.toml 定义，或从角色数据中删除该键',
        })
      }
    }
  }
}

/** 定义加载后的天赋收尾：补全角色缺失天赋键 + 引用校验。 */
export function onTalentDefinitionsLoaded(mod: LoadedMod, modName: string): void {
  finalizeTalentDefaults(mod)
  validateTalents(mod, modName)
}

// 注释：能力升级路径校验（2026-08-11 成长系统）——
// ① upgrades 条数超过 max_level → error（值域越界）
// ② needs 引用的 ability/talent id 不存在 → error（对齐 §37 跨文件 ID 引用校验）
// ③ needs 引用的 experience id / ability_sum 的 tag 无匹配 → warning（数字 id 直通无定义文件可查）
export function validateAbilityUpgrades(): void {
  const defs = getAbilities()
  for (const [abilityId, def] of Object.entries(defs)) {
    if (def.mode !== 'condition') continue
    if (!def.upgrades || def.upgrades.length === 0) continue
    if (def.max_level > 0 && def.upgrades.length > def.max_level) {
      errorReporter.report({
        source: 'ability-progression',
        severity: 'error',
        message: `能力 '${abilityId}' 的升级路径 ${def.upgrades.length} 条超过 max_level=${def.max_level}（值域越界，检查 ability-upgrades.toml 或 abilities.toml）`,
      })
    }
    const checkNeed = (need: UpgradeNeed, where: string): void => {
      if (!need) return
      if (need.type === 'ability') {
        if (!defs[need.id as string]) {
          errorReporter.report({
            source: 'ability-progression',
            severity: 'error',
            message: `能力 '${abilityId}' 升级需求引用了不存在的能力 '${need.id}'（${where}）`,
            suggestion: `检查 abilities.toml 是否定义了该能力（可用：${Object.keys(defs).slice(0, 10).join(', ')}）`,
          })
        }
      } else if (need.type === 'talent') {
        if (!getTalents()[need.id as string]) {
          errorReporter.report({
            source: 'ability-progression',
            severity: 'error',
            message: `能力 '${abilityId}' 升级需求引用了不存在的素质 '${need.id}'（${where}）`,
          })
        }
      } else if (need.type === 'experience') {
        // 数字 id 直通（erArk Experience.csv，与 experience 命名空间同序）——无定义文件可机器校验，
        // 常规数据不报（E 需求是 erArk AbilityUp.csv 全量常态；报错只会刷屏）
      } else if (need.type === 'ability_sum') {
        // 聚合过滤二选一：`kind` = 按被动类别（passive_kind：内功/护体/轻功/异术）；`tag` = 按横切标签
        if (typeof need.kind === 'string') {
          const hasKind = Object.values(defs).some(d => (d as any).passive_kind === need.kind)
          if (!hasKind) {
            errorReporter.report({
              source: 'ability-progression',
              severity: 'warning',
              message: `能力 '${abilityId}' 的聚合判定引用被动类别 '${need.kind}'，但没有任何能力声明该 passive_kind（聚合结果恒 0）`,
              suggestion: '被动类别写在能力定义的 passive_kind（内功/护体/轻功/异术）；若想按横切标签聚合请改用 tag',
            })
          }
        } else {
          const hasTag = Object.values(defs).some(d => d.tags?.includes(need.tag as string))
          if (!hasTag) {
            errorReporter.report({
              source: 'ability-progression',
              severity: 'warning',
              message: `能力 '${abilityId}' 的聚合判定引用 tag '${need.tag}'，但没有任何能力带此标签（聚合结果恒 0）`,
            })
          }
        }
      }
    }
    for (const [idx, entry] of def.upgrades.entries()) {
      for (const need of entry.needs ?? []) checkNeed(need, `第 ${idx} 级`)
      for (const need of entry.backup_needs ?? []) checkNeed(need, `第 ${idx} 级备选`)
    }
    for (const need of def.extra_needs ?? []) checkNeed(need, '能力级附加判定')
  }
}

// 注释：能力成长曲线校验（2026-09-23 秘籍-技能系统）——
// 此前 `xp_curve` 无任何加载期校验，未知值在运行期被 `getXpRequired` 静默当 100
// （"写了 curve 却按 100 XP 升级"，无声无息）。现按四种合法值分别校验形状：
//   linear/exponential → xp_per_level 数字（缺省按 100）；custom → 数字数组；
//   geometric → 对象 { base, ratio? }（第 n 级 = base × ratio^(n-1)）。
// 判 error（不是 warning）：曲线写错 = 全部升级数值错，且没有任何运行时信号。
export function validateAbilityXpGrowth(): void {
  const CURVES = ['linear', 'exponential', 'custom', 'geometric']
  for (const [abilityId, def] of Object.entries(getAbilities())) {
    const curve = def.xp_curve
    const xp = def.xp_per_level
    if (curve === undefined) {
      // 缺省 linear：只校验显式写过的 xp_per_level（数字或对象都可能是笔误）
      if (xp !== undefined && typeof xp !== 'number') {
        errorReporter.report({
          source: 'ability-progression', severity: 'error',
          message: `能力 '${abilityId}' 未声明 xp_curve（缺省 linear），但 xp_per_level 不是数字（收到 ${Array.isArray(xp) ? 'array' : typeof xp}）`,
          suggestion: 'linear 用 xp_per_level = 100；要按数组/几何曲线请显式写 xp_curve',
        })
      }
      continue
    }
    if (!CURVES.includes(curve)) {
      errorReporter.report({
        source: 'ability-progression', severity: 'error',
        message: `能力 '${abilityId}' 的 xp_curve '${curve}' 未知（可用：${CURVES.join(' / ')}）`,
        suggestion: '未知曲线在运行期会被当成 100 XP/级（静默错值），故判 error',
      })
      continue
    }
    if (curve === 'custom') {
      if (!Array.isArray(xp) || !xp.every(v => typeof v === 'number' && Number.isFinite(v))) {
        errorReporter.report({
          source: 'ability-progression', severity: 'error',
          message: `能力 '${abilityId}' 的 xp_curve = "custom" 需要 xp_per_level 为有限数字数组`,
          suggestion: '例：xp_per_level = [100, 200, 400, 800]',
        })
      }
    } else if (curve === 'geometric') {
      const spec = xp as { base?: unknown; ratio?: unknown } | undefined
      const base = spec?.base
      const ratio = spec?.ratio
      const badBase = typeof base !== 'number' || !Number.isFinite(base) || base <= 0
      const badRatio = ratio !== undefined && (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0)
      if (badBase || badRatio) {
        errorReporter.report({
          source: 'ability-progression', severity: 'error',
          message: `能力 '${abilityId}' 的 xp_curve = "geometric" 需要 xp_per_level = { base = 正数, ratio = 正数（可省，缺省 1.15） }`
            + `（收到 base=${String(base)} ratio=${String(ratio)}）`,
        })
      }
    } else if (typeof xp !== 'number' && xp !== undefined) {
      errorReporter.report({
        source: 'ability-progression', severity: 'error',
        message: `能力 '${abilityId}' 的 xp_curve = "${curve}" 需要 xp_per_level 为数字（收到 ${Array.isArray(xp) ? 'array' : typeof xp}）`,
      })
    }
  }
}

/** 角色 abilities 键必须是已定义能力或 attributes.toml 中的能力属性（原 core 契约检查的一半）。 */
export function validateCharacterAbilityRefs(mod: LoadedMod, modName: string): void {
  const known = new Set([...Object.keys(getAbilities()), ...Object.keys(mod.attributes)])
  for (const [charId, rawChar] of mod.entities.get('character') ?? []) {
    const abilities = (rawChar as any)?.abilities
    if (!abilities || typeof abilities !== 'object') continue
    for (const key of Object.keys(abilities)) {
      if (known.has(key)) continue
      errorReporter.report({
        source: 'ability-progression',
        severity: 'warning',
        file: `mods/${modName}/characters/`,
        message: `角色 '${charId}' 使用了未定义的属性 '${key}'（命名空间 abilities）`,
        suggestion: `契约铁律：角色数据禁止裸字段——请先在 definitions/abilities.toml（或 attributes.toml）定义 '${key}'，或在角色数据中删除该键`,
      })
    }
  }
}

/** 能力定义加载后的收尾：简写展开 + 曲线/升级路径/属性修正/角色引用校验。 */
export function onAbilityDefinitionsLoaded(mod: LoadedMod, modName: string): void {
  finalizeAbilityDefaults(mod)
  validateAbilityUpgrades()
  validateAbilityXpGrowth()
  validateCharacterAbilityRefs(mod, modName)
  for (const [id, def] of Object.entries(getAbilities())) {
    validateAttributeModList(`能力 '${id}'`, def?.attribute_mods, true, 'attribute_mods', mod.attributes)
    validateAttributeModList(`能力 '${id}'`, def?.equipped_mods, true, 'equipped_mods', mod.attributes)
  }
}
