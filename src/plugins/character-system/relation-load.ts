// 关系定义加载与校验（owner: character-system）。
// 2026-12-10 从 core/mod-parse/definitions.ts 与 core/mod-validate.ts 迁出：
// relations.toml 的 types/pairs/groups 是角色关系系统的数据模型，由本插件拥有。
import { errorReporter } from '../../core/error-reporter'
import { getDefinition } from '../../core/definition-registry'
import { gameContext } from '../../core/game-context'
import { conditionRegistry } from '../../core/condition-registry'
import { entitySystem } from '../../core/entity-system'
import { normalizeRelations } from '../../core/mod-validate'
import { createLoadMerged } from '../../core/mod-parse/shared'
import type { LoadedMod, RawTomlMap } from '../../core/mod-types'
import type {
  RelationDefinitions, RelationGroupDef, RelationPairDef, RelationTypeDef,
} from './relation-types'

/** 从原始 TOML 层加载 relations.toml 三段（插件默认层 + mod 定义层），展开并校验。 */
export function loadRelationDefinitions(rawTomlMap: RawTomlMap, modName: string): RelationDefinitions {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const types = loadMerged<Record<string, RelationTypeDef>>('relations.toml', 'types') ?? {}
  const pairs = loadMerged<Record<string, RelationPairDef>>('relations.toml', 'pairs') ?? {}
  const rawGroups = loadMerged<Record<string, RelationGroupDef>>('relations.toml', 'groups') ?? {}
  const groups = normalizeRelationGroups(types, pairs, rawGroups, modName)
  validateRelations(types, pairs, groups, modName)
  return { types, pairs, groups }
}

/** 当前 mod 的关系定义（注册表单一来源）。 */
export function getRelationDefinitions(): RelationDefinitions {
  return getDefinition<RelationDefinitions>('relation') ?? { types: {}, pairs: {}, groups: {} }
}

export function getRelationTypes(): Record<string, RelationTypeDef> {
  return getRelationDefinitions().types
}

export function getRelationPairs(): Record<string, RelationPairDef> {
  return getRelationDefinitions().pairs
}

export function getRelationGroups(): Record<string, string[]> {
  return getRelationDefinitions().groups
}

/** 定义就绪后的运行时注入：条件聚合路径 + 角色关系三档归一化（幂等）。 */
export function applyRelationRuntime(mod: LoadedMod): void {
  const { types, groups } = getRelationDefinitions()
  // 注释：关系组注入（关系系统 v2）——条件引擎聚合路径 any(group:xxx) 求值用
  gameContext.setRelationGroups(groups)
  // 注释：关系数据注入条件注册器（聚合路径参数校验用）
  conditionRegistry.setRelationData(types, groups)
  // 注释：关系三档转换补全（关系系统 v2）——角色加载先于 relations.toml，
  // 定义就绪后补转换（幂等：数值不变，字符串 "正面"→1 等）。
  // 两处都要：entitySystem 是活实体（registerEntities 深拷贝发生在 post 校验之前），
  // mod.entities 是 resetWorld/新游戏的干净模板来源。
  const file = `mods/${mod.id}/characters/`
  for (const [, char] of mod.entities.get('character') ?? []) {
    normalizeRelations(char as any, types, file)
  }
  for (const char of entitySystem.getAll('character')) {
    normalizeRelations(char as any, types, file)
  }
}

/** 关系组展开（关系系统 v2）——组元素 { pair } 引用展开为引用该 pair 的
 * 所有已定义类型名（这样内置组（血亲等）不依赖 mod 的具体类型命名）。
 * 未知 pair 引用 → throw（阻止加载）。 */
export function normalizeRelationGroups(
  types: Record<string, RelationTypeDef>,
  pairs: Record<string, RelationPairDef>,
  rawGroups: Record<string, RelationGroupDef>,
  modName: string,
): Record<string, string[]> {
  const file = `mods/${modName}/definitions/relations.toml`
  const result: Record<string, string[]> = {}
  for (const [groupName, items] of Object.entries(rawGroups)) {
    const flat: string[] = []
    for (const item of items ?? []) {
      if (typeof item === 'string') {
        flat.push(item)
      } else if (item && typeof item === 'object' && typeof item.pair === 'string') {
        if (!pairs[item.pair]) {
          throw new Error(`${file}: 关系组 '${groupName}' 引用了不存在的 pair '${item.pair}'`)
        }
        for (const [typeName, def] of Object.entries(types)) {
          if (def.pair === item.pair) flat.push(typeName)
        }
      }
    }
    result[groupName] = flat
  }
  return result
}

/** 关系定义校验（关系系统 v2）——引用错误 throw（阻止加载）
 * ① kind/side 取值合法 ② relation 型的 pair 引用存在 ③ reverse 指向存在 ④ 组内类型/pair 存在 */
export function validateRelations(
  types: Record<string, RelationTypeDef>,
  pairs: Record<string, RelationPairDef>,
  groups: Record<string, string[]>,
  modName: string,
): void {
  const file = `mods/${modName}/definitions/relations.toml`
  for (const [typeName, def] of Object.entries(types)) {
    if (def.kind !== undefined && def.kind !== 'sentiment' && def.kind !== 'relation') {
      throw new Error(`${file}: 关系类型 '${typeName}' 的 kind='${def.kind}' 非法（sentiment 数值型 / relation 三档型）`)
    }
    if (def.side !== undefined && def.side !== 'big' && def.side !== 'small') {
      throw new Error(`${file}: 关系类型 '${typeName}' 的 side='${def.side}' 非法（big 大端 / small 小端；对称类型省略）`)
    }
    if (def.pair !== undefined && !pairs[def.pair]) {
      throw new Error(`${file}: 关系类型 '${typeName}' 引用了不存在的 pair '${def.pair}'（请先在 [pairs] 段定义）`)
    }
    if (def.reverse !== undefined && !types[def.reverse]) {
      throw new Error(`${file}: 关系类型 '${typeName}' 的 reverse 指向了不存在的类型 '${def.reverse}'`)
    }
  }
  for (const [pairName] of Object.entries(pairs)) {
    // pairs 是称呼词表资源——不强制被类型引用（mod 可先定义词表后定义类型）
    void pairName
  }
  // 注释：组校验——展开后的组是纯类型名列表（{pair} 引用已在 normalizeRelationGroups 校验）
  for (const [groupName, typeNames] of Object.entries(groups)) {
    for (const typeName of typeNames) {
      if (!types[typeName]) {
        throw new Error(`${file}: 关系组 '${groupName}' 引用了不存在的类型 '${typeName}'`)
      }
    }
  }
}

/** 反向类型推导：显式 reverse 优先，否则按「（为大）/（为小）」后缀自动换端。 */
export function resolveReverseType(typeName: string, def: RelationTypeDef | undefined): string | undefined {
  if (def?.reverse) return def.reverse
  if (typeName.endsWith('（为大）')) return `${typeName.slice(0, -4)}（为小）`
  if (typeName.endsWith('（为小）')) return `${typeName.slice(0, -4)}（为大）`
  return undefined
}

/** 角色数据的 relation 引用校验（原 core validateCharacterContract 的关系段，2026-12-10 迁入）。 */
export function validateCharacterRelations(mod: LoadedMod): void {
  const characters = mod.entities.get('character')
  if (!characters) return
  const types = getRelationTypes()

  for (const [charId, rawChar] of characters) {
    const char = rawChar as Record<string, any>
    if (!char.relations || typeof char.relations !== 'object') continue
    for (const [targetId, relType] of Object.entries(char.relations)) {
      if (!relType || typeof relType !== 'object') continue
      for (const typeName of Object.keys(relType)) {
        if (!types[typeName]) {
          errorReporter.report({
            source: 'character-system',
            severity: 'warning',
            file: `mods/${mod.id}/characters/`,
            message: `角色 '${charId}' 使用了未定义的关系类型 '${typeName}'`,
            suggestion: '关系类型需在 definitions/relations.toml 定义',
          })
          continue
        }
        // 注释：reverse 不对称检查（关系系统 v2）——A 有 kind=relation 类型 T 对 B，
        // T.reverse（或同名换端自动推导）=R → 提示 B 侧是否应有 R（单方面关系合法——仅提示确认，不阻止）
        const def = types[typeName]
        const rev = def?.kind === 'relation' ? resolveReverseType(typeName, def) : undefined
        if (rev) {
          const targetChar = characters.get(targetId) as Record<string, any> | undefined
          if (targetChar && !targetChar.relations?.[charId]?.[rev]) {
            errorReporter.report({
              source: 'character-system',
              severity: 'warning',
              file: `mods/${mod.id}/characters/`,
              message: `角色 '${charId}' 视 '${targetId}' 为 '${typeName}'，但 '${targetId}' 侧没有对 '${charId}' 的 '${rev}'`,
              suggestion: `若是单方面关系（如单恋/失散）可忽略；若应双向，请在 '${targetId}' 的 relations 中补写`,
            })
          }
        }
      }
    }
  }
}
