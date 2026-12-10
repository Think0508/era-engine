// 模组数据校验 + 关系/字符规范化（2026-08-15 E1 拆分——mod-loader 校验段独立）
// 依赖方向：mod-types ← mod-validate ← mod-parse ← mod-loader
// 当前 mod 的读取走 mod-state 叶子（2026-12-09：不再反向 import mod-loader）。
import { errorReporter } from './error-reporter'
import { getCharacterValidators, validateTopLevelLayers } from './character-contract'
import { getCurrentMod } from './mod-state'
import type { LoadedMod, Quest } from './mod-types'
import type { AttributeModSource } from './attribute-eval'

export function validateCharacterContract(mod: LoadedMod, modName: string): void {
  const characters = mod.entities.get('character')
  if (!characters) return

  const knownAttrs = new Set(Object.keys(mod.attributes))

  // category 命名空间（social/economy/combat…）动态纳入分层已知集
  const categoryNamespaces = new Set<string>()
  const attrNsMap: Record<string, string> = { parameter: 'params', ability: 'abilities' }
  for (const def of Object.values(mod.attributes)) {
    categoryNamespaces.add(attrNsMap[def.category] ?? def.category)
  }

  // 属性承载命名空间：只允许已定义键（裸字段 = 契约违规）
  const attributeNamespaces: Array<[string, Set<string>]> = [
    ['base', knownAttrs],
    ['params', knownAttrs],
  ]

  for (const [charId, rawChar] of characters) {
    const char = rawChar as Record<string, any>

    // ① 裸字段检查
    for (const [ns, known] of attributeNamespaces) {
      const container = char[ns]
      if (!container || typeof container !== 'object') continue
      for (const key of Object.keys(container)) {
        if (known.has(key)) continue
        errorReporter.report({
          source: 'mod-loader',
          severity: 'warning',
          file: `mods/${modName}/characters/`,
          message: `角色 '${charId}' 使用了未定义的属性 '${key}'（命名空间 ${ns}）`,
          suggestion: `契约铁律：角色数据禁止裸字段——请先在 definitions/attributes.toml（或 abilities/talents.toml）定义 '${key}'，或在角色数据中删除该键`,
        })
      }
    }
    // ①.5 字段分层检查（ADR-0007：L3 引擎独占 / L2 非平凡 / 未知顶层键）
    validateTopLevelLayers(charId, rawChar, mod, categoryNamespaces)

    // ② 插件注册的校验器（具体字段契约在插件层）
    for (const validator of getCharacterValidators()) {
      try {
        validator.validate(charId, rawChar, mod)
      } catch (e) {
        // 校验器自身异常不允许拖垮加载（契约：校验失败 warning，不 throw）
        errorReporter.report({
          source: `character-contract:${validator.id}`,
          severity: 'warning',
          message: `角色 '${charId}' 契约校验异常：${e instanceof Error ? e.message : String(e)}`,
        })
      }
    }
  }
}

/**
 * 角色契约校验补跑（启动顺序兼容，spec §10.1 决策 11a）：
 * main.ts 实际顺序 = loadMod（先）→ 插件 onLoad（后）——首次加载时插件校验器未注册，
 * 必需集校验永不执行。插件（h-core）注册校验器后调用本函数补跑已加载 mod 的角色。
 * 插件先行的启动顺序（AGENTS 文档序）无需补跑（parseModData 时校验器已注册）。
 */
export function revalidateCharacterContract(): void {
  const mod = getCurrentMod()
  if (!mod) return
  validateCharacterContract(mod, mod.id)
}

export function validateSceneSteps(scene: Quest, file?: string): number {
  if (!Array.isArray(scene.steps)) return 0
  let errCount = 0
  const stepIds = new Set<string>()
  for (const step of scene.steps) {
    if (step && typeof step === 'object' && typeof step.id === 'string') stepIds.add(step.id)
  }
  // 注释：步骤 id 重复检查
  const seenIds = new Set<string>()
  for (const step of scene.steps) {
    if (!step || typeof step !== 'object') {
      errorReporter.report({
        source: 'mod-loader', severity: 'error', file,
        message: `任务 '${scene.id}' 的 steps 含有非法条目（非表对象）`,
        suggestion: 'steps 数组的每个条目必须是表（{ id, type, ... }）',
      })
      errCount++
      continue
    }
    if (typeof step.id !== 'string' || !step.id) {
      errorReporter.report({
        source: 'mod-loader', severity: 'error', file,
        message: `任务 '${scene.id}' 存在缺 id 的步骤`,
        suggestion: '每个步骤必须有唯一 id（executeStep 按 id 定位）',
      })
      errCount++
      continue
    }
    if (seenIds.has(step.id)) {
      errorReporter.report({
        source: 'mod-loader', severity: 'error', file,
        message: `任务 '${scene.id}' 存在重复的步骤 id '${step.id}'`,
        suggestion: '同场景内步骤 id 必须唯一（advanceToStep/executeStep 按 id 定位）',
      })
      errCount++
      continue
    }
    seenIds.add(step.id)
    // 注释：引用字段校验——next/on_win/on_lose 空串 = 显式结束标记（合法）；
    // 非空引用必须指向存在的步骤（原静默：next 失效走"提前完成"、combat 胜利走
    // 挂起、else/goto 失效走挂起——作者无感知，audit-e I3）
    const refs: Record<string, string | undefined> = {
      next: step.next,
      on_win: (step as any).on_win,
      on_lose: (step as any).on_lose,
      else: (step as any).else,
      on_fail: (step as any).on_fail,
      'goto.target': step.type === 'goto' ? (step as any).target : undefined,
    }
    const obj = step.objective as any
    // 注释：F-6——objective.on_fail 存在时（无论类型）加入引用校验——
    // 原仅 string 才查：数字/对象 on_fail 漏检 → 运行时 truthy 推进到不存在的
    // 步骤 → 静默完成（错误完成而非走失败分支）
    if (step.type === 'objective' && obj && typeof obj === 'object' && obj.on_fail != null) {
      refs['objective.on_fail'] = obj.on_fail
    }
    for (const [field, ref] of Object.entries(refs)) {
      if (ref === undefined || ref === null) continue
      if (typeof ref !== 'string') {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file,
          message: `任务 '${scene.id}' 步骤 '${step.id}' 的 ${field} 必须是字符串（当前是 ${typeof ref}）`,
          suggestion: `${field} 应指向本场景内已定义的步骤 id`,
        })
        errCount++
        continue
      }
      const isEndMarker = (field === 'next' || field === 'on_win' || field === 'on_lose') && ref === ''
      if (isEndMarker) continue
      // 注释：F-10——goto.target 空串只报"缺 target"一条（missing-target 检查
      // 已覆盖空串语义），避免与"引用了不存在的步骤 ''"双报
      if (field === 'goto.target' && ref === '') continue
      if (!stepIds.has(ref)) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file,
          message: `任务 '${scene.id}' 步骤 '${step.id}' 的 ${field} 引用了不存在的步骤 '${ref}'`,
          suggestion: `${field} 必须指向本场景内已定义的步骤 id（可用：${Array.from(stepIds).join('、')}）；显式结束场景请用空字符串（next = ""）`,
        })
        errCount++
      }
    }
    // 注释：objective 步骤的 objective 字段必须是含 string type 的表对象——
    // 原只拦 falsy：objective = "foo"（非空字符串）通过校验，运行时 obj.type
    // undefined → 永不匹配 → 场景挂起零诊断（audit-f F-6）
    if (step.type === 'objective') {
      if (!obj || typeof obj !== 'object' || typeof obj.type !== 'string' || !obj.type) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file,
          message: `任务 '${scene.id}' 的 objective 步骤 '${step.id}' 的 objective 字段非法（需为含 string type 的表对象）`,
          suggestion: 'objective = { type = "reach_location", ... }（否则目标永不达成，场景挂起）',
        })
        errCount++
      }
    }
    // 注释：dialogue 步骤的 lines 必须为数组（audit-f F-7——字符串 lines 运行时
    // 逐字符输出零报错；内嵌对话节点已有同类校验，此处补步骤级）
    if (step.type === 'dialogue' && (step as any).lines != null && !Array.isArray((step as any).lines)) {
      errorReporter.report({
        source: 'mod-loader', severity: 'error', file,
        message: `任务 '${scene.id}' 的 dialogue 步骤 '${step.id}' 的 lines 必须是数组（当前是 ${typeof (step as any).lines}）`,
        suggestion: 'lines = ["旁白文本", ...]（字符串会逐字符输出）',
      })
      errCount++
    }
    // 注释：combat 步骤必须有出路（next 或 on_win/on_lose）——否则胜利后静默挂起
    if (step.type === 'combat') {
      // 注释：F-2——空串结束标记也是出路（next="" 胜即结束场景）——原 !! 判定
      // 把 "" 误判为无出路（加载期假阳性，运行时 next != null 完全支持）
      const hasWayOut = step.next != null || (step as any).on_win != null || (step as any).on_lose != null
      if (!hasWayOut) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file,
          message: `任务 '${scene.id}' 的 combat 步骤 '${step.id}' 未声明 next / on_win / on_lose 任一`,
          suggestion: '战斗结束后需要出路——声明 next（通用推进）或 on_win/on_lose（分胜负推进），否则胜利后任务挂起',
        })
        errCount++
      }
      // 注释：combat 步骤 enemies 非空（audit-e I10——空/缺失 enemies → 战斗秒胜直通，数据错误静默成功）
      if (!Array.isArray((step as any).enemies) || (step as any).enemies.length === 0) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error', file,
          message: `任务 '${scene.id}' 的 combat 步骤 '${step.id}' 的 enemies 为空或缺失`,
          suggestion: 'combat 步骤需声明 enemies = ["角色ID", ...]（空敌人列表会秒胜直通）',
        })
        errCount++
      }
    }
    // 注释：goto 步骤必须有 target（缺失 → 静默挂起）
    if (step.type === 'goto' && !(step as any).target) {
      errorReporter.report({
        source: 'mod-loader', severity: 'error', file,
        message: `任务 '${scene.id}' 的 goto 步骤 '${step.id}' 缺少 target 字段`,
        suggestion: 'goto 步骤需声明 target = 目标步骤 id（否则静默挂起）',
      })
      errCount++
    }
  }
  return errCount
}

// 注释：展开角色 abilities 简写（数字→{level, xp:0}），已是对象则保持
// 2026-08-11（ADR-0009 后续批）：按需展开——不再全量注入所有能力定义（几百技能 × NPC 会
// 撑爆存档）。角色卡能力（感度/刻印/性技）由 attributes.toml category=ability 条目的默认值
// 落位保证（applyAttributeDefaults 先于本函数执行）；mod 技能仅当角色数据写了才存在；
// 存档读档不经过本函数（存档权威，全量条目保留）。未拥有的能力在 getByTag/checkUpgrade/
// 条件路径中语义 = 0 级（缺失即 0）。
// 例外（2026-08-11 联动修复）：mode="condition" 的能力**必须全量注入 0 级条目**——
// checkUpgrade 遍历 char.abilities 做条件升级（经验/宝珠门槛），无条目 = 永不升级（静默）。
// 经验→能力升级链路依赖此保证；xp 模式按需（获得/解锁时才建条目）。
// per-char 版本（运行时生成角色也走同一逻辑，见 finalizeCharacterData）
// 注释：关系三档转换（关系系统 v2，2026-08-10）——
// kind=relation 类型：角色数据写 "正面"/"中立"/"负面"（推荐）或 1/0/-1（脚本用），
// 统一存 -1/0/1。非法值 → errorReporter error（禁止静默失败），值原样保留。
// 关系定义由 character-system 拥有（getDefinition('relation')）；本函数只做通用转换。
const SENTIMENT_MAP: Record<string, number> = { '正面': 1, '中立': 0, '负面': -1 }

export function normalizeRelations(char: any, relationTypes: Record<string, { kind?: string }>, file?: string): void {
  if (!char.relations || typeof char.relations !== 'object') return
  const reportFile = file ?? ''
  for (const rels of Object.values(char.relations) as Record<string, any>[]) {
    if (!rels || typeof rels !== 'object') continue
    for (const [type, value] of Object.entries(rels)) {
      const def = relationTypes[type]
      // kind 未声明 = 默认 sentiment（数值型，兼容现有好感度）——不转换
      if (!def || (def.kind ?? 'sentiment') === 'sentiment') continue
      if (typeof value === 'string') {
        const num = SENTIMENT_MAP[value]
        if (num !== undefined) {
          rels[type] = num
        } else {
          errorReporter.report({
            source: 'mod-loader',
            severity: 'error',
            file: reportFile,
            message: `关系 '${type}' 的档位值 '${value}' 非法（kind=relation 类型只接受 正面/中立/负面 或 1/0/-1）`,
            suggestion: '修正角色数据中的关系档位值',
          })
        }
      } else if (typeof value === 'number' && value !== -1 && value !== 0 && value !== 1) {
        errorReporter.report({
          source: 'mod-loader',
          severity: 'error',
          file: reportFile,
          message: `关系 '${type}' 的档位值 ${value} 非法（kind=relation 类型只接受 正面/中立/负面 或 1/0/-1）`,
          suggestion: '修正角色数据中的关系档位值',
        })
      }
    }
  }
}

// 注释：校验 location parent 和 graph edge 引用存在
export function validateLocations(mod: LoadedMod, modName: string): void {
  // Validate parent exists
  for (const [id, loc] of mod.locations) {
    if (loc.parent !== null && !mod.locations.has(loc.parent)) {
      throw new Error(
        `mods/${modName}/maps/locations/: 地点 '${id}' 的 parent '${loc.parent}' 不存在`,
      )
    }
  }

  // Validate graph edges reference existing locations
  for (const edge of mod.graph) {
    if (!mod.locations.has(edge.from)) {
      throw new Error(
        `maps/graph/: edge from='${edge.from}' 引用的地点不存在（可用：${[...mod.locations.keys()].slice(0, 5).join(', ')}...）`,
      )
    }
    if (!mod.locations.has(edge.to)) {
      throw new Error(
        `maps/graph/: edge to='${edge.to}' 引用的地点不存在`,
      )
    }
  }

  // Unreachable warning
  const referencedByOthers = new Set<string>()
  for (const edge of mod.graph) {
    referencedByOthers.add(edge.to)
  }
  for (const [, loc] of mod.locations) {
    if (loc.parent !== null) {
      referencedByOthers.add(loc.id)
    }
  }
  for (const [id, loc] of mod.locations) {
    if (!referencedByOthers.has(id) && loc.parent === null) {
      errorReporter.report({
        source: 'mod-loader',
        severity: 'warning',
        message: `mods/${modName}/maps/locations/: 地点 '${id}' 不可达（无 graph 边指向它，也无 parent）——可能是设计遗漏`,
        suggestion: '检查地图数据：其他地点的 exit 或 parent 应指向它；若为顶级孤立区域，考虑加 parent 或连线',
      })
    }
  }
}

// 注释：声明式属性修正（attribute_mods）加载期校验（属性有效值层 计划二）——
// 校验引擎真正消费的那份数据（合并后的 items/abilities/talentDefs）。
// 只上报、不抛错：坏声明在运行时被 collectDeclarativeMods 静默跳过（形状不对即忽略），
// 若加载期不留痕，"属性名拼错 / flat 拼成 flats / 装备写了 per_level" 全是无声失效。
// per_level 只允许用在有等级概念的来源（被动技能/天赋）；装备写 → error（不静默当 1 级）。
export function validateAttributeModList(
  owner: string,
  list: unknown,
  allowPerLevel: boolean,
  field: string,
  attributes: Record<string, unknown> | undefined,
): void {
  // field：校验的字段名（attribute_mods / equipped_mods）——两者形状与消费方式完全相同
    if (list === undefined) return
    if (!Array.isArray(list)) {
      errorReporter.report({
        source: 'mod-loader', severity: 'error',
        message: `${owner} 的 ${field} 必须是数组`,
      })
      return
    }
    for (const entry of list) {
      const m = entry as AttributeModSource | null | undefined
      const attr: unknown = m?.attr
      if (typeof attr !== 'string' || !attributes?.[attr]) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error',
          message: `${owner} 的 ${field} 引用了未定义属性 '${String(attr)}'`,
          suggestion: '该属性需先在 attributes.toml 定义（属性有效值层的闸门以定义为前提，未定义 = 静默不生效）',
        })
        continue
      }
      if (typeof m?.flat !== 'number' && typeof m?.percent !== 'number' && typeof m?.set !== 'number') {
        errorReporter.report({
          source: 'mod-loader', severity: 'error',
          message: `${owner} 的 ${field}['${attr}'] 至少要给 flat/percent/set 之一`,
          suggestion: '只写 attr 的条目没有任何修正量，运行时会被跳过',
        })
      }
      if (m?.per_level !== undefined && !allowPerLevel) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error',
          message: `${owner} 的 ${field}['${attr}'] 用了 per_level，但该来源没有等级概念`,
          suggestion: 'per_level 只能用在被动技能/天赋这类有等级的定义上',
        })
      }
      // per_level 的类型：非有限数字 = 运行期被 scaleByLevel 当"无缩放"静默吞掉
      // （最可能是 TOML 里写成了字符串 "2"）—— 与本校验器要消灭的 flats/静默失效同一类
      if (m?.per_level !== undefined && (typeof m.per_level !== 'number' || !Number.isFinite(m.per_level))) {
        errorReporter.report({
          source: 'mod-loader', severity: 'error',
          message: `${owner} 的 ${field}['${attr}'] 的 per_level 不是有限数字（收到 ${typeof m.per_level}）`,
          suggestion: 'per_level 必须是数字（最可能是 TOML 里写成了字符串 "2"）；非数字不会参与等级缩放，运行时按无缩放静默处理',
        })
      }
    }
  }


