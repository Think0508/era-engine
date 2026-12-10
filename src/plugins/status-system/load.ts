// status-effects.toml 加载与定义校验（owner: status-system）。
// 2026-12-10 从 core/mod-parse/definitions.ts 与 core/mod-validate.ts 迁出：
// core 只提供 definition-registry 与加载阶段，schema/loader/validator 归本插件。
import { errorReporter } from '../../core/error-reporter'
import { getDefinition } from '../../core/definition-registry'
import { createLoadMerged } from '../../core/mod-parse/shared'
import { validateAttributeModList } from '../../core/mod-validate'
import type { AttributeModSource } from '../../core/attribute-eval'
import type { LoadedMod, RawTomlMap } from '../../core/mod-types'
import { hasStackLevelConcept, isStackable } from './types'
import type { StatusEffectDef } from './types'

/** 插件默认层 + mod 定义层合并，并校验角色 status_effects 引用。 */
export function loadStatusEffects(
  rawTomlMap: RawTomlMap,
  mod: LoadedMod,
  modName: string,
): Record<string, StatusEffectDef> {
  const loadMerged = createLoadMerged(rawTomlMap, modName)
  const statusData = loadMerged<Record<string, StatusEffectDef>>('status-effects.toml', 'status-effects') ?? {}

  // 注释：角色 status_effects 引用定义（原 validateCharacterContract 的一部分）——
  // 状态定义现在归本插件，引用存在性校验随 owner 一起迁走。
  for (const [charId, rawChar] of mod.entities.get('character') ?? []) {
    for (const eff of (((rawChar as any).status_effects ?? []) as any[])) {
      if (eff?.id && !statusData[eff.id]) {
        errorReporter.report({
          source: 'status-system',
          severity: 'warning',
          file: `mods/${modName}/characters/`,
          message: `角色 '${charId}' 使用了未定义的状态效果 '${eff.id}'`,
          suggestion: '状态效果需在 definitions/status-effects.toml 定义',
        })
      }
    }
  }
  return statusData
}

/** 当前 mod 的状态定义（注册表单一来源）。 */
export function getStatusEffects(): Record<string, StatusEffectDef> {
  return getDefinition<Record<string, StatusEffectDef>>('status_effect') ?? {}
}

/** 状态定义字段校验（post-definition：状态 × 属性 × 状态引用都要已就绪）。 */
export function validateStatusEffects(mod: LoadedMod): void {
  const statusEffects = getStatusEffects()
  // 状态定义（计划三）：生效期间的属性临时修正 + 对其他状态层数的修正 + 层数衰减。
  // 状态**没有等级概念** → attribute_mods 里写 per_level 一律 error（与装备同待遇：不静默当 1 级）。
  for (const [id, def] of Object.entries(statusEffects)) {
    validateAttributeModList(`状态 '${id}'`, def?.attribute_mods, false, 'attribute_mods', mod.attributes)
    // 同一声明里同一 attr 出现多条 → **静默只留最后一条**（2026-09-23 审计 Fix 3）：
    // status-system 的 pushAttributeMods 逐条走 `registerRuntimeMod`，其顶替键是 `(id, attr)`
    // 而 id = `status:<状态ID>` → 同一 attr 的第二条把第一条顶掉（探针：flat 25 + percent 0.5
    // 得到有效值 150，且存活条目还带着被丢弃那条的 strength: 25）。
    // 而**装备/天赋**定义的同样两行是**累加**的（collectDeclarativeMods 把每个 attr 条目都 push 进
    // 清单，applyMods 逐条叠加 → 187.5）——一个概念两种结局，且两种写法都"看起来对"。
    // 判 error 而不是静默按最后一条处理：合并成一条与拆成两属性是两种不同的设计意图，只有作者知道要哪个。
    if (Array.isArray(def?.attribute_mods)) {
      const seen = new Set<string>()
      const dups = new Set<string>()
      for (const m of def.attribute_mods) {
        const attr = (m as AttributeModSource | null | undefined)?.attr
        if (typeof attr !== 'string') continue
        if (seen.has(attr)) dups.add(attr)
        else seen.add(attr)
      }
      for (const attr of dups) {
        errorReporter.report({
          source: 'status-system', severity: 'error',
          message: `状态 '${id}' 的 attribute_mods 对属性 '${attr}' 声明了多条修正——运行时按 (id, attr) 顶替，只有**最后一条**生效`,
          suggestion: `合并成一条（同一条里 flat/percent/set 可以并存：{ attr = "${attr}", flat = 25, percent = 0.5 }），`
            + '或改写成两个不同属性。注意装备/天赋定义里的同名多条是**累加**的，状态不是——别按累加的直觉写状态',
        })
      }
    }
    // duration：规格要求「状态 duration 必须是有限数字（或 -1 = 永久）」（2026-09-23 审计 Fix 4）。
    // 判据 = `Number.isFinite(duration) && (duration === -1 || duration > 0)`：
    //   · 缺省 → applyStatus 算 `now + undefined` = NaN → expiresAt = NaN → isExpired 恒 false
    //     （**静默永久**），而 remaining 视图也给不出数字（NaN 漏进 UI/条件/API）；
    //   · 字符串 "360" → `now + "360"` 是字符串拼接，同样恒不到期（静默永久）；
    //   · 0 / 负数（-1 之外）→ expiresAt ≤ now = 施加即过期（"配了时长却一挂就没"）。
    // 三种都写成 error：它们在数据上都"看起来配了时长"，结局却与 `-1`（永久）无异或更糟。
    const duration: unknown = def?.duration
    if (!(typeof duration === 'number' && Number.isFinite(duration) && (duration === -1 || duration > 0))) {
      errorReporter.report({
        source: 'status-system', severity: 'error',
        message: `状态 '${id}' 的 duration 非法（${duration === undefined ? '缺省' : `收到 ${typeof duration} ${String(duration)}`}）——必须是正有限数字（分钟）或 -1（永久）`,
        suggestion: 'duration = 360（360 分钟后到期）/ duration = -1（永久，剩余时长视图返回 -1）。'
          + '缺省或写成字符串会让 expiresAt 变成 NaN/字符串 = 状态永不到期（静默变永久）；0/负数是"施加即过期"',
      })
    }
    // 叠加声明自洽性（2026-09-22 终审 Fix 2）：`stackable = true` + `max_stack <= 1` 是自相矛盾
    // 的声明——运行时按 isStackable 判（两者必须同时成立）→ 该状态**实际不可叠**，作者写了
    // "可叠"却得到"只刷时长"，且旧的强度判据（只看 stackable）会把它当有层数概念 → 强度取层数。
    // 报 error 而不是静默按不可叠处理：两种解读（改 max_stack / 改 stackable）差一层语义，
    // 只有作者知道要哪个。
    if (def?.stackable === true && !isStackable(def)) {
      errorReporter.report({
        source: 'status-system', severity: 'error',
        message: `状态 '${id}' 声明 stackable = true，但 max_stack = ${String(def.max_stack)}（≤ 1）——自相矛盾，运行时按"不可叠"处理`,
        suggestion: '要可叠就把 max_stack 写成 > 1（如 max_stack = 3）；不可叠就删掉 stackable = true（或改为 false）并保留 max_stack = 1。'
          + '注意「打到 N 层」与叠加无关（apply_status 的 stack/stack_add 照常生效），本字段只影响"再施加一次会不会 +1 层"',
      })
    }
    // on_apply_effects 的陷阱显式化（2026-09-22 终审 Fix 1，**裁定：拒绝路径不跑副作用**）：
    // 「打到 N」被拒（N ≤ 当前有效层数）时 applyStatus 直接早退 = 「什么都不发生」（D5 语义，
    // 用户明确要的），**on_apply_effects 一笔都不跑**。spec §7.1 把这两个钩子限定为"一次性、
    // 非属性/非层数"的效果，作者因此很容易把"每次施加都该发生"的意图（如「命中时造成 5 点伤害」）
    // 写进去——一旦被拒就静默吞掉，没有任何运行期信号。这里给加载期 warning 点名该陷阱
    // （不改成拒绝时跑副作用：那会违背 D5「什么都不发生」，且"被拒的攻击仍然扣血"更难解释）。
    // 判据 = 「有层数概念」（可叠 或 会衰减，与 status-system 的强度判定同一份 isStackable/
    // hasStackLevelConcept）：无层数概念的状态走不到"打不动"分支，故不报。
    if (def?.on_apply_effects?.length && hasStackLevelConcept(def)) {
      errorReporter.report({
        source: 'status-system', severity: 'warning',
        message: `状态 '${id}' 既有层数概念（可叠/会衰减）又声明了 on_apply_effects——「打到 N」被拒（N ≤ 当前有效层数）时该钩子不会执行（D5「什么都不发生」）`,
        suggestion: 'on_apply_effects 只在**真的施加/顶上**时跑。若意图是"每次施加都发生"，用 tick_effects（周期性）'
          + '或 apply_status 的 stack_add（加法恒生效、不受顶替判定约束）；若只想在被拒时也有反馈，得由发起方（招式/脚本）自己处理',
      })
    }
    // stack_mods：被修正的状态 id 必须已定义（写错 = 一条恒不生效的静默修正），
    // 层数增减必须是非零整数（0 = 没写；小数 = 半层）。
    if (def?.stack_mods !== undefined) {
      if (!Array.isArray(def.stack_mods)) {
        errorReporter.report({
          source: 'status-system',
          severity: 'error',
          message: `状态 '${id}' 的 stack_mods 必须是数组`,
        })
      } else {
        for (const entry of def.stack_mods) {
          const target: unknown = entry?.status
          const value: unknown = entry?.value
          if (typeof target !== 'string' || !statusEffects[target]) {
            errorReporter.report({
              source: 'status-system',
              severity: 'error',
              message: `状态 '${id}' 的 stack_mods 引用了未定义状态 '${String(target)}'`,
              suggestion: '被修正层数的状态需先在 definitions/status-effects.toml 定义（未定义 = 该条层数修正静默不生效）',
            })
          }
          if (typeof value !== 'number' || !Number.isInteger(value) || value === 0) {
            errorReporter.report({
              source: 'status-system',
              severity: 'error',
              message: `状态 '${id}' 的 stack_mods['${String(target)}'] 的 value 必须是非零整数（收到 ${String(value)}）`,
              suggestion: '层数是整数：0 等于没写这条修正，小数会让层数出现半层',
            })
          }
        }
      }
    }
    // stack_decay：每 every 分钟 −amount 层 → 两者都必须是正有限数
    // （0/负数 = 永不衰减或层数反向增长，都是"看起来配了其实没配"的静默失效）。
    if (def?.stack_decay !== undefined) {
      const every: unknown = def.stack_decay?.every
      const amount: unknown = def.stack_decay?.amount
      if (typeof every !== 'number' || !Number.isFinite(every) || every <= 0) {
        errorReporter.report({
          source: 'status-system',
          severity: 'error',
          message: `状态 '${id}' 的 stack_decay.every 必须是正有限数（收到 ${String(every)}）`,
          suggestion: 'every 是衰减间隔的分钟数；0/负数/非数字会让层数永不衰减',
        })
      }
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
        errorReporter.report({
          source: 'status-system',
          severity: 'error',
          message: `状态 '${id}' 的 stack_decay.amount 必须是正有限数（收到 ${String(amount)}）`,
          suggestion: 'amount 是每次衰减扣掉的层数；0 等于没有这个字段，负数会让层数反向增长',
        })
      }
    }
    // 计划三加固：on_apply_effects / on_remove_effects 里的 modify_attribute **按意图判**（不看 hook 名）。
    // 该写法经 effect-system 的 modify_attribute（effect-system/index.ts:52）落到**基础值域**
    // （无 settlement → bindingResolver.getRaw + delta 写回裸值 / char.base）：
    //   · 作者想表达「生效期间 +10」→ 变成「永久 +10」，且生效期间任何一次读-改-写（升级/突破的
    //     成长结算）会把临时值按比例烘死（2026-09-22 探针实证：buff 期间一次 ×2 成长把 +10
    //     永久留在身上，raw 30→40）；
    //   · 作者想表达「施加瞬间造成 50 点伤害」→ 那是**有意的永久改变**，写基础值本来就对。
    // 二者在数据上无法自动区分，故**默认 error**（默认安全：绝大多数手写用法是想加个临时 buff），
    // 由作者用 `params.permanent = true` 显式声明"我要的是永久改变"来放行——
    //   `{ type = "modify_attribute", params = { attr = "hp", value = -50, permanent = true } }`
    // 该字段是**作者意图声明**（供加载期校验判读）；运行期路径不变（照旧写基础值）。
    // 属性临时加成一律写 attribute_mods（运行时清单：到期/移除自动消失，基础值分毫不动）。
    // 效果条目的判别字段是 `type`（Effect 形状，见 effect-type-registry.ts:7-14）；
    // battle-effects.toml 的 `action` 是另一份数据（BattleEffectDef），状态钩子不使用它。
    for (const hook of ['on_apply_effects', 'on_remove_effects'] as const) {
      const list: unknown = def?.[hook]
      if (!Array.isArray(list)) continue
      for (const entry of list) {
        const e = entry as { type?: unknown; params?: { permanent?: unknown } } | null | undefined
        if (e?.type !== 'modify_attribute') continue
        if (e.params?.permanent === true) continue // 显式声明的永久意图（伤害/成长）→ 放行
        errorReporter.report({
          source: 'status-system', severity: 'error',
          message: `状态 '${id}' 的 ${hook} 用 modify_attribute 改属性会永久污染基础值`,
          suggestion: '生效期间的临时加成改用 attribute_mods（到期/移除自动消失、基础值分毫不动）；'
            + '确实要一次性永久改变属性（伤害/成长，不随状态到期回退）→ 在 params 上写 permanent = true 显式声明意图'
            + '（如 { attr = "hp", value = -50, permanent = true }），或走显式永久写入路径（set_attribute / 脚本 / 任务奖励）',
        })
      }
    }
    // tick_effects **刻意放行**（2026-09-22 查证后的裁定，勿随手改成 error）：
    // ① 路径事实：tick_effects 经 status-system.runEffects → effect-system 的 modify_attribute
    //    （无 settlement → 写基础值），与 on_apply_effects 同一条路径；
    // ② 但 tick 的 value 是**逐次增量**（中毒 −5/60 分钟、振奋 +5/60 分钟）——写基础值正是
    //    "伤害/回复"的本义，不是"临时修正沉淀"；引擎内也没有不写基础值的周期伤害替代路径
    //    （combat-base 的 damage effect-type 同样 bindingResolver.set('hp', …)，见 combat-base/index.ts:351-353）；
    // ③ 现役内容依赖它（h-core 默认 中毒、example-mod 振奋），且既有测试同时钉住"tick 真的生效"
    //    （example-mod-integration.test.ts:278 气血+5）与"启动零 error"（同文件 :58）——
    //    判为 error 会把引擎自带内容判成非法。故规则只覆盖 on_apply/on_remove 两个钩子。
  }
}
