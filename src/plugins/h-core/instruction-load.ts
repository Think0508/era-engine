// 指令定义加载（owner: h-core）。
// 2026-12-10 从 core/mod-parse/runtime-data.ts 迁出：指令是 H 系统的数据，
// h-core 在 onLoad 注册 loader，boot 在 onLoad 之后、onEnable 之前运行。
import { errorReporter } from '../../core/error-reporter'
import { getDefinition } from '../../core/definition-registry'
import { parseFile } from '../../core/mod-parse/shared'
import { S, validateSchema } from '../../core/mod-parse/schema'
import type { RawTomlMap } from '../../core/mod-types'
import type { HInstruction, InstructionDefinitions } from './instruction-types'

// 指令条目边界结构（语义校验仍在 instruction-loader / validateInstructionData）
const INSTRUCTION_SCHEMA = S.object({
  id: S.required(S.string()),
  label: S.optional(S.string()),
  effects: S.optional(S.array(S.any())),
  modes: S.optional(S.array(S.string())),
  premises: S.optional(S.array(S.string())),
  tags: S.optional(S.array(S.string())),
  time_cost: S.optional(S.number()),
  priority: S.optional(S.number()),
  condition: S.optional(S.string()),
})

/** 从原始 TOML 层加载指令与 effect_blocks（插件默认层 + mod 定义层，按 id 去重）。 */
export function loadInstructionDefinitions(rawTomlMap: RawTomlMap, modName: string): InstructionDefinitions {
  // 注释：加载指令——单路径 instructions/，插件默认层（Layer 1）+ mod 定义层（Layer 3）
  // 按 id 去重：mod 覆盖插件默认（rawTomlMap 中插件默认先插入，mod 后插入，Map.set 后写胜出）
  const instructionsMap = new Map<string, HInstruction>()
  let effectBlocks: InstructionDefinitions['effectBlocks'] = {}
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    const isPluginDefault = path.startsWith('/src/plugins/')
    const isModData = path.startsWith(`/mods/${modName}/`)
    if (!isPluginDefault && !isModData) continue
    if (!path.includes('/instructions/') || !path.endsWith('.toml')) continue
    const data = parseFile(path, raw)
    const blocks = (data as any).effect_blocks as InstructionDefinitions['effectBlocks'] | undefined
    if (blocks) effectBlocks = { ...effectBlocks, ...blocks }
    const instructions = (data.instructions as HInstruction[]) ?? []
    for (const [i, inst] of instructions.entries()) {
      if (!validateSchema(inst, INSTRUCTION_SCHEMA, {
        file: path,
        path: `instructions[${i}]`,
        suggestion: '每条指令必须有唯一 id；字段表见 docs/mod-file-guide.md 指令节',
      })) continue
      if (instructionsMap.has(inst.id)) {
        // 注释：同层重复 id → 后读文件胜出，警告提示作者（跨层覆盖是预期行为，不警告）
        errorReporter.report({
          source: 'h-core',
          severity: 'warning',
          file: path,
          message: `指令 id '${inst.id}' 重复（已在其他 instructions/ 文件中定义），后读文件覆盖`,
          suggestion: '同层指令 id 必须唯一；mod 覆盖插件默认请用同 id 但只在 mod 层定义',
        })
      }
      instructionsMap.set(inst.id, inst)
    }
  }
  return { instructions: [...instructionsMap.values()], effectBlocks }
}

/** 当前 mod 的指令定义（注册表单一来源）。 */
export function getInstructionDefinitions(): InstructionDefinitions {
  return getDefinition<InstructionDefinitions>('instruction') ?? { instructions: [], effectBlocks: {} }
}

export function getInstructions(): HInstruction[] {
  return getInstructionDefinitions().instructions
}

export function getEffectBlocks(): InstructionDefinitions['effectBlocks'] {
  return getInstructionDefinitions().effectBlocks
}
