// 注释：status-system 插件——状态效果（中毒/醉意/buff等）
// 战斗内外都用——独立于 combat-base
//
// 计划三（2026-09-22）三项改造（设计见 docs/superpowers/specs/2026-09-22-runtime-attribute-modifiers-design.md）：
//   ① **到期存绝对时刻**（D3）：状态实例用 `expiresAt`（游戏分钟），判定一律 `now >= expiresAt`；
//      删除"每次 hour_changed 硬扣 60 分钟"（睡觉跨天/时间跳跃/非整点行动必然算错）。旧档
//      条目首触时就地换算（`remaining_duration → expiresAt`），幂等、不丢条目。
//   ② **层数三层模型**（D11/D12）：有效层数 = 基础层数 `base_stack` + Σ层数修正 `stack_mods` − 时间衰减
//      （下限 0）。「打到 N 层」/「+N 层」是两种运算（D5 ①/§5.1）。层数修正挂在**目标状态**上，
//      `from` = 来源状态 id；来源移除/到期 → 撤销它给出的修正，**基础层数分毫不动**。
//   ③ **属性修正走运行时清单**（D2/D7）：生效期间 push `char.attr_mods`（id = `status:<状态ID>`，
//      到期时刻 = 状态到期时刻），**基础值永不被污染**——这正是本设计的第一验收点。
//
// ⚠️ `on_apply_effects` / `on_remove_effects` 的定位（spec §7.1）：**仅用于"一次性、非属性/非层数"
//    的效果**。**禁止用它们做属性加成**——它们走 effect-system 的 `modify_attribute` 写的是**基础值**
//    （`readRawAttr` 不会回退），临时 buff 会永久沉淀成角色属性（本计划开篇 §2.1 的雷：迁移前的
//    「攻击增益」就是这么写的）。属性临时加成一律写 `attribute_mods`，永久成长由发起方直接写基础值。

import type { PluginContext } from '../../core/types'
// 注释：层数判据（isStackable / hasStackLevelConcept）是状态定义的**唯一一份**（owner: 本插件），
// 叠加分支、强度判定与加载期校验共用（2026-09-22 终审 Fix 2）。
import { isStackable, hasStackLevelConcept } from './types'
import type { StatusEffectDef } from './types'
import { getStatusEffects, loadStatusEffects, validateStatusEffects } from './load'
import { registerDefinitionLoader, registerPostDefinitionValidator } from '../../core/definition-registry'
import { registerContextProvider } from '../../core/context-registry'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { entitySystem } from '../../core/entity-system'
import { apiSystem } from '../../core/api'
import { errorReporter } from '../../core/error-reporter'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { registerRuntimeMod, removeRuntimeMod, readRuntimeMods, notifyAttrWrite, modStrength } from '../../core/attribute-eval'

/** 层数修正条目（挂在**目标状态**实例上；`from` = 来源状态 id，用于撤销与排查） */
export interface StatusStackMod {
  from: string
  value: number
  /** 绝对游戏分钟；缺省 = 跟随来源状态生灭（来源到期时也会被撤销） */
  expiresAt?: number
}

/** 状态实例（`char.status_effects[]` 的元素）——纯数据字段，随存档整对象往返 */
export interface StatusEntry {
  id: string
  /** 基础层数（招式给定：「打到 N」/「+N」；随状态实例存亡） */
  base_stack: number
  /** 绝对游戏分钟；undefined = 永久（def.duration === -1） */
  expiresAt?: number
  /** 其他状态给出的层数修正 */
  stack_mods: StatusStackMod[]
  /** 上次衰减落账时刻（绝对游戏分钟） */
  last_decay_at: number
  /** 上次 tick 时刻（绝对游戏分钟） */
  last_tick_game_time: number
}

export interface ApplyStatusOpts {
  /** 「打到 N 层」：`N <= 有效层数` → 无操作（不降级、**不刷新时长**）；`N >` → 顶上 + 重置时长 */
  stack?: number
  /** 「+N 层」：加法恒生效 + 重置时长（不受 D5 顶替判定约束） */
  stack_add?: number
}

/** 属性修正的来源 id 前缀（`status:<状态ID>`；移除/到期按前缀整批撤销） */
const STATUS_MOD_PREFIX = 'status:'
/** 兼容视图已装配标记（Symbol 不入 JSON → 存档往返后自动重新装配） */
const VIEW_MARK = Symbol('statusEntryViews')

// 注释：onLoad——注册定义 loader/校验器 + apply_status/remove_status effect type
export function onLoad(_ctx: PluginContext): void {
  // 注释：状态定义的 schema/loader/validator 归本插件；boot 在 onLoad 之后运行。
  registerDefinitionLoader({
    type: 'status_effect',
    owner: 'status-system',
    load: (raw, mod, modName) => loadStatusEffects(raw, mod, modName),
  })
  registerPostDefinitionValidator({
    owner: 'status-system',
    run: (mod) => validateStatusEffects(mod),
  })

  // 注释：apply_status——施加状态效果（params.stack = 打到 N / params.stack_add = 加 N）
  effectTypeRegistry.register('apply_status', async (params: any, ctx: any) => {
    const targetIds = ctx._targetIds as string[]
    // 注释：加载期校验（mod-validate）之外再兜一层——两者同给无语义（一个"打到几"、一个"加几"）
    if (params.stack !== undefined && params.stack_add !== undefined) {
      errorReporter.report({
        source: 'status-system',
        severity: 'warning',
        message: `apply_status 同时给了 stack 与 stack_add（状态 '${params.status}'）——已忽略 stack_add`,
        suggestion: '「打到几」与「加几」是两种运算，只写一个',
      })
    }
    const opts: ApplyStatusOpts = {
      stack: params.stack,
      stack_add: params.stack !== undefined ? undefined : params.stack_add,
    }
    for (const id of targetIds) applyStatus(id, params.status, opts)
    return true
  })

  // 注释：remove_status——移除状态效果（全层移除，触发 on_remove_effects）
  effectTypeRegistry.register('remove_status', async (params: any, ctx: any) => {
    const targetIds = ctx._targetIds as string[]
    for (const id of targetIds) removeStatus(id, params.status)
    return true
  })
}

// 注释：onEnable——注册 status API + 监听 hour_changed/game:load + condition 字段
export function onEnable(ctx: PluginContext): void {
  // 注释：注册条件路径字段别名（文档路径 status./remaining → 运行时字段名）
  // core 条件引擎保持通用，别名知识由本插件持有（AGENTS §32 条件集成）
  // `remaining` 指向条目上的派生视图（非枚举访问器）——真值在 expiresAt，永久状态返回 -1
  gameContext.setFieldAliases({
    status: 'status_effects',
    remaining: 'remaining_duration',
  })

  ctx.api.register('status', {
    hasStatus: (charId: string, statusId: string): boolean => {
      // 注释：findEntry 已把"已过期但未结算"的条目视为不存在并剪除 → 与条件存在性/层数读取一致。
      // （2026-09-23 审计 Fix 5：此处原有的 `!isExpired(entry, getCurrentGameMinutes())` 是**死守卫**
      //  ——findEntry 已剪除过期条目，它恒为 true，且多读一次时钟。已删；三者一致靠的是 findEntry
      //  的剪除，不是这个判据，勿再加回来。）
      return !!findEntry(charOf(charId), statusId)
    },
    // 注释：有效层数（含层数修正与待衰减）——spec §9「层数条件看有效层数」的读取入口
    getStack: (charId: string, statusId: string): number => effectiveStack(charId, statusId),
    getRemaining: (charId: string, statusId: string): number => {
      const entry = findEntry(charOf(charId), statusId)
      if (!entry) return 0
      return remainingMinutes(entry, getCurrentGameMinutes()) // 注释：与 remaining_duration 视图同一份公式
    },
    apply: (charId: string, statusId: string, opts?: ApplyStatusOpts): void => applyStatus(charId, statusId, opts),
    remove: (charId: string, statusId: string): void => removeStatus(charId, statusId),
    effectiveStack,
  })

  // 注释：状态只读上下文目录（status.<状态ID> = 有效层数，未生效为 0），供条件/考虑项引用
  registerContextProvider('status', () => null, {
    validateField: field => Object.prototype.hasOwnProperty.call(getStatusEffects(), field),
    describeField: field => {
      const def = getStatusEffects()[field]
      if (!def) return null
      const max = typeof def.max_stack === 'number' && def.max_stack > 0 ? def.max_stack : 1
      return { label: def.name ?? field, min: 0, max }
    },
    resolveField: (request, field) => {
      if (!Object.prototype.hasOwnProperty.call(getStatusEffects(), field)) return null
      // 注释：只读投影（不调用 effectiveStack/findEntry——它们会剪除过期条目/补全字段，属于写路径）
      const char = entitySystem.get('character', request.subjectId) as any
      if (!Array.isArray(char?.status_effects)) return 0
      const entry = char.status_effects.find((item: any) => item?.id === field)
      if (!entry) return 0
      const now = getCurrentGameMinutes()
      if (typeof entry.expiresAt === 'number' && now >= entry.expiresAt) return 0
      const def = getStatusEffects()[field]
      let value = (typeof entry.base_stack === 'number' && Number.isFinite(entry.base_stack)
        ? entry.base_stack
        : 1) - pendingDecay(entry, def, now)
      for (const mod of entry.stack_mods ?? []) {
        if (!mod || typeof mod.value !== 'number' || !Number.isFinite(mod.value)) continue
        if (typeof mod.expiresAt === 'number' && now >= mod.expiresAt) continue
        value += mod.value
      }
      return Math.max(0, value)
    },
  })

  // 注释：监听 game:hour_changed → 结算（到期副作用 + 衰减落账 + tick）
  // 2026-08-15 复查 I-3：时停守卫——时停中行动仍会真实推进到跨小时（回拨只发生在
  // execution_end），若在此 tick：冻结 NPC 的中毒等 tick_effects 照跑（扣血）、
  // 照减（时停中到期消失）——时钟回拨后副作用保留（世界被永久篡改）；且 last_tick_game_time
  // 超前会致跨小时行动重复 tick。时停中时间冻结 → 状态不结算（对齐 h-core settle_hp_mp
  // 的 isTimeStop 早退模式）。
  ctx.events.on('game:hour_changed', () => {
    let tsActive = false
    try { tsActive = !!apiSystem.callSync('h-time-stop', 'isActive') } catch { /* 插件缺失 */ }
    if (tsActive) return
    settleAll(true)
  })

  // 注释：监听 game:load（读档广播）——条目归一化：旧档 remaining_duration 就地换算成 expiresAt，
  // 兼容视图重新装配（JSON 往返会丢掉非枚举访问器；不重装 → 条件路径 status.X.stack/remaining 读不到）
  ctx.events.on('game:load', () => settleAll(false))
}

// ═══════════════════════════════════════════════════════════════════════
// 施加 / 移除
// ═══════════════════════════════════════════════════════════════════════

/** 施加状态（opts.stack = 打到 N；opts.stack_add = 加 N；都不给 = 沿用既有 stackable/max_stack 语义） */
export function applyStatus(charId: string, statusId: string, opts: ApplyStatusOpts = {}): void {
  const def = getStatusEffects()[statusId]
  if (!def) {
    errorReporter.report({
      source: 'status-system',
      severity: 'warning',
      message: `状态效果 '${statusId}' 不存在`,
      suggestion: '状态效果需先在 definitions/status-effects.toml 定义',
    })
    return
  }

  const char = entitySystem.get('character', charId) as any
  if (!char) return
  if (!Array.isArray(char.status_effects)) char.status_effects = []

  const now = getCurrentGameMinutes()
  const existing = findEntry(char, statusId)

  if (!existing) {
    // 注释：新施加——基础层数由招式给定（缺省 1 层），到期 = 现在 + 完整时长
    const entry: StatusEntry = {
      id: statusId,
      base_stack: initialStack(opts),
      expiresAt: def.duration === -1 ? undefined : now + def.duration,
      stack_mods: [],
      last_decay_at: now,
      // 注释：新施加的状态**下次结算就 tick 一次**（既有语义：原实现把 last_tick_game_time
      // 初始化成 0，等价于"立刻到期"）。迁移来的老条目相反——从 now 起算，见 normalizeEntry。
      last_tick_game_time: now - tickIntervalOf(def),
    }
    char.status_effects.push(entry)
    installViews(entry, char)
    // 注释：本状态声明的层数修正落到目标状态实例上（目标尚未出现 → 目标出现时由 retrofit 补）
    applyStackModsFromSource(char, statusId)
    retrofitStackMods(char, statusId)
    pushAttributeMods(char, entry, def, now)
    // 注释：on_apply_effects 仅限非属性效果（见文件头注释）
    if (def.on_apply_effects?.length) runEffects(charId, def.on_apply_effects)
    return
  }

  // 注释：已存在——「打到几」/「加几」/既有叠加语义（三选一）
  if (opts.stack !== undefined) {
    // D5 ①「打到几」：比较基准是**有效层数**（基础 + 层数修正 − 待衰减）；打不动 → 直接返回，
    // 连时长都不刷新（这是用户明确要的语义）。
    // ⚠️ 这条早退**连 on_apply_effects 都不跑**（「什么都不发生」的字面语义，2026-09-22 终审裁定：
    //    「被拒的『打到 2』不得造成伤害」）——作者若把"每次施加"的意图写进 on_apply_effects
    //    （如「命中时造成 5 点伤害」），被拒时就静默吞掉。加载期由 mod-validate 对"有层数概念 +
    //    有 on_apply_effects"的状态报 warning 点名该陷阱（要"每次都发生"请用 tick_effects/stack_add）。
    if (!(opts.stack > stackValueOf(existing, now))) return
    // 顶上成功：**先把投影出的待衰减量落账**，再写目标层数，并把衰减锚点重置到"现在"。
    // 若直接写 base_stack 而不管待衰减（曾经的写法）：投影出的层数会比目标少一截（刚"打到 3"
    // 却显示 2），且锚点还停在上次衰减时刻 → 下一次结算按陈旧锚点再扣一次，极端情形 base 归 0
    // → **刚施加的状态被自己删掉**（8:30 打 1 层、9:30 再打 1 层即复现）。
    // 语义：本条 = 「基础层数打到 N」（spec §5.1 的 `base_stack = max(base_stack, N)`）；
    // 层数修正（护体那类）仍叠在它之上 —— 打到 3 + 护体 −1 → 有效 2，护体到期后回到 3。
    existing.base_stack -= pendingDecay(existing, def, now)
    existing.base_stack = Math.max(existing.base_stack, opts.stack)
    existing.last_decay_at = now
  } else if (opts.stack_add !== undefined) {
    // 注释：加法类恒生效（不受顶替判定约束）
    existing.base_stack += opts.stack_add
  } else if (isStackable(def) && existing.base_stack < def.max_stack) {
    // 注释：既有语义——可叠则 +1 封顶；否则只刷新时长
    // （判据 isStackable = `stackable === true && max_stack > 1`，与强度判定共用一份，
    //   见 core/mod-types.ts；只写 stackable = true 而 max_stack ≤ 1 是自相矛盾声明 → 加载期 error）
    existing.base_stack += 1
  }

  // 注释：顶上/刷新 → 重置为**新的完整时长**，并让属性修正的到期时刻跟上（同强度 D5 顶替）
  if (def.duration !== -1) existing.expiresAt = now + def.duration
  pushAttributeMods(char, existing, def, now)
  // 注释：层数修正的到期时刻跟随来源（刷新来源 = 刷新修正寿命）
  applyStackModsFromSource(char, statusId)
}

/** 移除状态（全层移除）：撤销属性修正 + 撤销它给出的层数修正 + on_remove_effects（非属性） */
export function removeStatus(charId: string, statusId: string): void {
  const char = entitySystem.get('character', charId) as any
  if (!Array.isArray(char?.status_effects)) return
  const idx = char.status_effects.findIndex((s: any) => s?.id === statusId)
  if (idx === -1) return // 注释：没有该状态，静默跳过
  normalizeEntry(char.status_effects[idx], char)
  removeEntryAt(char, idx, getStatusEffects()[statusId])
}

// ═══════════════════════════════════════════════════════════════════════
// 层数三层模型
// ═══════════════════════════════════════════════════════════════════════

/** 有效层数 = max(0, 基础层数 − 待衰减 + Σ存活层数修正)。
 *  **衰减在读时投影**（`last_decay_at` 到 now 之间该扣几层现算），落账（改 base_stack、0 层结束）
 *  在 `game:hour_changed` 的结算里做——这样"读"永远不依赖"上次结算发生在何时"，
 *  也被 D5「打到 N」的比较基准复用（打不动的判定不受结算时机影响）。 */
export function effectiveStack(charId: string, statusId: string): number {
  const entry = findEntry(charOf(charId), statusId)
  if (!entry) return 0
  return stackValueOf(entry, getCurrentGameMinutes())
}

/** 有效层数（内部版：条目已在手，省一次查找） */
function stackValueOf(entry: StatusEntry, now: number): number {
  const def = getStatusEffects()[entry.id]
  let v = entry.base_stack - pendingDecay(entry, def, now)
  for (const m of entry.stack_mods ?? []) {
    if (!m || typeof m.value !== 'number') continue
    if (typeof m.expiresAt === 'number' && now >= m.expiresAt) continue
    v += m.value
  }
  return Math.max(0, v)
}

/** 待衰减层数（`stack_decay = { every, amount }`；读时投影，不写状态） */
function pendingDecay(entry: StatusEntry, def: StatusEffectDef | undefined, now: number): number {
  const decay = def?.stack_decay
  if (!decay || !(decay.every > 0) || !(decay.amount > 0)) return 0
  const due = Math.floor((now - entry.last_decay_at) / decay.every)
  return due > 0 ? due * decay.amount : 0
}

/** 衰减落账：扣 base_stack 并推进 last_decay_at；返回落账后的基础层数（<= 0 → 状态结束） */
function materializeDecay(entry: StatusEntry, def: StatusEffectDef, now: number): number {
  const decay = def.stack_decay!
  while (entry.base_stack > 0 && entry.last_decay_at + decay.every <= now) {
    entry.base_stack -= decay.amount
    entry.last_decay_at += decay.every
  }
  return entry.base_stack
}

/** 把来源状态声明（def.stack_mods）的层数修正落到目标状态实例上 */
function applyStackModsFromSource(char: any, sourceId: string): void {
  const def = getStatusEffects()[sourceId]
  if (!def?.stack_mods?.length) return
  const source = findEntry(char, sourceId)
  if (!source) return
  for (const m of def.stack_mods) {
    const target = findEntry(char, m.status)
    if (!target) continue // 注释：目标状态不在身上 → 无处可挂（目标出现时由 retrofit 补上）
    upsertStackMod(target, { from: sourceId, value: m.value, expiresAt: source.expiresAt })
  }
}

/** 目标状态新出现时补挂身上已有来源状态声明的层数修正（"恒 −1"与施加顺序无关）。
 *  · 只认**存活**来源（已过期未结算的来源不再补挂——它的修正本就该随之消失；否则会留下
 *    `expiresAt` 已过、纯残留的层数修正条目）；
 *  · 遍历**快照**：内部 `findEntry` 会顺手剪除死条目（改数组），直接 for...of 原数组会跳项。 */
function retrofitStackMods(char: any, targetId: string): void {
  const target = findEntry(char, targetId)
  if (!target) return
  const now = getCurrentGameMinutes()
  for (const raw of [...(char.status_effects as any[])]) {
    if (!raw || raw.id === targetId) continue
    const otherDef = getStatusEffects()[raw.id]
    if (!otherDef?.stack_mods?.length) continue
    const source = normalizeEntry(raw, char)
    if (!source || isExpired(source, now)) continue
    for (const m of otherDef.stack_mods) {
      if (m.status !== targetId) continue
      upsertStackMod(target, { from: source.id, value: m.value, expiresAt: source.expiresAt })
    }
  }
}

/** 同来源只留一条（重复施加 = 覆盖，不叠加）。
 *  ⚠️ 已知行为：同一状态定义的 `stack_mods` 里若对**同一目标状态**写了两条（如 −1 与 −2），
 *  这里是**后者覆盖前者**（upsert 合并），不会叠加——加载期未对此告警（mod-validate 只校验
 *  目标状态已定义与非零整数）。作者要"既 −1 又 −2"须写成一个 −3 或换两个来源状态。 */
function upsertStackMod(target: StatusEntry, entry: StatusStackMod): void {
  if (!Array.isArray(target.stack_mods)) target.stack_mods = []
  const i = target.stack_mods.findIndex(m => m?.from === entry.from)
  if (i >= 0) target.stack_mods[i] = entry
  else target.stack_mods.push(entry)
}

/** 撤销某来源给出的全部层数修正（来源移除/到期）——**基础层数分毫不动** */
function revokeStackMods(char: any, sourceId: string): void {
  for (const e of (char?.status_effects ?? []) as StatusEntry[]) {
    if (!Array.isArray(e?.stack_mods) || e.stack_mods.length === 0) continue
    e.stack_mods = e.stack_mods.filter(m => m?.from !== sourceId)
  }
}

// ═══════════════════════════════════════════════════════════════════════
// 属性修正（运行时清单）生灭
// ═══════════════════════════════════════════════════════════════════════

/** 施加/刷新该状态声明的属性修正（`char.attr_mods`）——**永不写基础值** */
function pushAttributeMods(char: any, entry: StatusEntry, def: StatusEffectDef, now: number): void {
  if (!def.attribute_mods?.length) return
  const id = `${STATUS_MOD_PREFIX}${entry.id}`
  for (const m of def.attribute_mods) {
    registerRuntimeMod(char, {
      id,
      attr: m.attr,
      flat: m.flat,
      percent: m.percent,
      set: m.set,
      // 注释：到期时刻 = 状态到期时刻（永久状态 → undefined = 由移除显式撤销）
      expiresAt: entry.expiresAt,
      source: id,
    }, modStrengthFor(char, id, def, entry, m, now))
  }
}

/** 状态属性修正的强度：**清单层不得降级**（D5）——状态层已经做过 D5 决策（打不动 → applyStatus
 *  早退；顶上/加层/刷新才走到这里），故这里取 `max(当前有效层数, 已存条目强度)`：
 *  只写"当前值"会踩到一个坑——层数被衰减掉一部分后再顶上时，新算出的强度可能**低于**已存条目
 *  的强度 → `registerRuntimeMod` 按 D5 拒绝 → 保留**旧的 expiresAt**，而状态时长已经刷新 →
 *  **buff 的属性效果比状态本身先过期**（例：5 层挂在 8:00、9:30 衰减到 3 层后打 4 层，强度 4 < 5）。 */
function modStrengthFor(
  char: any,
  id: string,
  def: StatusEffectDef,
  entry: StatusEntry,
  mod: any,
  now: number,
): number {
  const current = runtimeStrength(def, entry, mod, now)
  // readRuntimeMods 会顺手剪除过期条目（core 既有姿态），故拿到的一定是存活条目的强度
  const stored = readRuntimeMods(char).find(m => m?.id === id && m?.attr === mod?.attr)?.strength
  return typeof stored === 'number' && Number.isFinite(stored) ? Math.max(current, stored) : current
}

/** 运行时条目的强度（D5 顶替比较基准，随条目持久化）：
 *  有层数概念的状态 → **有效层数**（层数就是"这条状态多强"）；
 *  无层数概念 → 条目自身强度（core 的统一算式 `modStrength` = `set ?? flat ?? percent ?? 1`）。 */
function runtimeStrength(def: StatusEffectDef, entry: StatusEntry, mod: any, now: number): number {
  if (hasStackLevelConcept(def)) return stackValueOf(entry, now)
  return modStrength(mod, 1)
}

// ═══════════════════════════════════════════════════════════════════════
// 结算（game:hour_changed / game:load）
// ═══════════════════════════════════════════════════════════════════════

/** 全体角色结算（tick = 是否执行 tick_effects：读档只归一化/清理，不补 tick） */
function settleAll(tick: boolean): void {
  const now = getCurrentGameMinutes()
  for (const char of entitySystem.getAll('character')) settleChar(char as any, now, tick)
}

function settleChar(char: any, now: number, tick: boolean): void {
  const list = char?.status_effects
  if (!Array.isArray(list)) return
  const statusEffects = getStatusEffects()
  for (let i = list.length - 1; i >= 0; i--) {
    const entry = normalizeEntry(list[i], char)
    if (!entry) { list.splice(i, 1); continue } // 注释：畸形条目（无 id）剪除
    // 注释：到期——绝对时刻判定（now >= expiresAt 即失效）
    if (isExpired(entry, now)) { removeEntryAt(char, i, statusEffects[entry.id]); continue }
    const def = statusEffects[entry.id]
    if (!def) continue
    // 注释：衰减落账——到 0 层状态结束
    if (def.stack_decay && materializeDecay(entry, def, now) <= 0) { removeEntryAt(char, i, def); continue }
    // 注释：tick——tick_interval 检查；tick_effects 按**有效层数**缩放
    if (tick && def.tick_interval > 0 && entry.last_tick_game_time + def.tick_interval <= now) {
      entry.last_tick_game_time = now
      const stack = stackValueOf(entry, now)
      if (def.tick_effects?.length && stack > 0) runEffects(char.id, scaleEffectsByStack(def.tick_effects, stack))
    }
  }
}

/** 移除第 idx 条状态：撤销属性修正 + 撤销它给出的层数修正 + on_remove_effects（非属性） + 摘除 */
function removeEntryAt(char: any, idx: number, def: StatusEffectDef | undefined): void {
  const entry = char.status_effects[idx] as StatusEntry | undefined
  if (!entry) return
  // 注释：① 属性修正撤销（改的是运行时清单，基础值分毫不动）
  removeRuntimeMod(char, `${STATUS_MOD_PREFIX}${entry.id}`)
  // 注释：② 层数修正撤销（基础层数分毫不动）
  revokeStackMods(char, entry.id)
  // 注释：③ on_remove_effects 仅限非属性效果（见文件头注释）
  if (def?.on_remove_effects?.length) runEffects(char.id, def.on_remove_effects)
  char.status_effects.splice(idx, 1)
}

// ═══════════════════════════════════════════════════════════════════════
// 条目归一化（旧档就地迁移 + 兼容视图装配）
// ═══════════════════════════════════════════════════════════════════════

/** 取条目并按需归一化（首触迁移）；**已过期的条目一律视为不存在**（并顺手剪除）。
 *
 *  为什么把"过期"挡在查找之外（D3/D2 一致性）：
 *  到期是**绝对时刻**判定的，而副作用（撤修正、on_remove_effects）落在 `game:hour_changed`——
 *  于是"已过期但还没结算"的条目会在这个窗口里继续应答查找，造成两类问题：
 *   ① `apply_status` 拿死条目当 existing 比层数 → 「打到 3」被死条目的 5 层判"打不动"而**静默无效**
 *      （或带着陈旧的衰减锚点复活）；
 *   ② `hasStatus`（判到期）/ 条件存在性（core 引擎直接扫 `char.status_effects` 数组）/
 *      `getStack`（0）三者互相矛盾。
 *  故这里对齐 core 对 `attr_mods` 的既有姿态（spec §6「读时跳过过期条目并顺手剪除——任何读取都
 *  正确」）：读路径发现死条目就地走 `removeEntryAt`（撤属性修正 + 撤层数修正 + on_remove_effects）。
 *  ⚠️ 残留窗口（已知、可接受）：条件引擎直接扫原始数组，若它是**过期后第一个**读取方，仍能看到
 *  死条目（要彻底闭合得改 core 的条件引擎，不在本文件职责内）；任何一次 status-system 触碰之后
 *  数组即干净，三者一致。 */
function findEntry(char: any, statusId: string): StatusEntry | null {
  if (!Array.isArray(char?.status_effects)) return null
  const now = getCurrentGameMinutes()
  let found: StatusEntry | null = null
  // 倒序遍历（剪除用 splice 不破坏未访问下标）
  for (let i = char.status_effects.length - 1; i >= 0; i--) {
    const entry = normalizeEntry(char.status_effects[i], char)
    if (!entry) { char.status_effects.splice(i, 1); continue } // 注释：畸形条目（无 id）剪除
    if (isExpired(entry, now)) { removeEntryAt(char, i, getStatusEffects()[entry.id]); continue }
    if (entry.id === statusId) found = entry
  }
  return found
}

/** 归一化（**幂等**；就地改条目，不换对象 → 不丢条目）：
 *  ① 字段兜底：保证管线拿得到数字（base_stack/stack_mods/last_tick/last_decay）；
 *  ② 装配派生视图访问器（`stack` / `remaining_duration`：真值在 base_stack/expiresAt）。
 *  `char` = 该条目所属角色（透传给 installViews：视图 setter 要 `notifyAttrWrite(char)` 失效
 *  属性有效值缓存，见 installViews 注释）——所有调用方都在角色上下文里，故一律显式传入。 */
function normalizeEntry(raw: any, char: any): StatusEntry | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || raw.id.length === 0) return null
  const entry = raw as StatusEntry
  if (!(VIEW_MARK in entry)) {
    if (!Array.isArray(entry.stack_mods)) entry.stack_mods = []
    // 注释：`expiresAt` 卫生（对齐 attribute-eval 对 attr_mods 的同款姿态）——非有限数字
    // （字符串/NaN/Infinity，多为手改档或旧格式）会让 `isExpired` 恒 false = **静默变成永久状态**，
    // 且 `remaining_duration` 视图给不出有意义的剩余时长。此处去重上报并**按不自动到期处理**
    // （宁可不失效并留痕，也不静默失效——与 core 的取舍一致）。
    if (entry.expiresAt !== undefined && !(typeof entry.expiresAt === 'number' && Number.isFinite(entry.expiresAt))) {
      errorReporter.reportDedup(`status-expires:${entry.id}`, {
        source: 'status-system', severity: 'error',
        message: `状态 '${entry.id}' 的 expiresAt 不是有限数字（收到 ${typeof entry.expiresAt}）——该状态视为不自动到期`,
        suggestion: 'expiresAt 必须是有限 number（绝对游戏分钟）；写成字符串/NaN 会让状态永不失效（与 attribute-eval 对 attr_mods 的同款诊断）',
      })
    }
    installViews(entry, char)
  }
  if (typeof entry.base_stack !== 'number' || !Number.isFinite(entry.base_stack)) entry.base_stack = 1
  if (!Array.isArray(entry.stack_mods)) entry.stack_mods = []
  if (typeof entry.last_tick_game_time !== 'number') entry.last_tick_game_time = getCurrentGameMinutes()
  if (typeof entry.last_decay_at !== 'number') entry.last_decay_at = getCurrentGameMinutes()
  return entry
}

/** 装配兼容视图（**非枚举访问器** → 不入 JSON/存档，真值唯一）：
 *  - `stack` = 有效层数（含层数修正与待衰减）——AGENTS §8 的 `character.{id}.status.{id}.stack`
 *    条件路径与 spec §9「层数条件看有效层数」靠它对齐；setter 落回 `base_stack`（旧拼写的写入方
 *    不会静默失效：写 `stack` = 写基础层数）；
 *  - `remaining_duration` = 剩余分钟数（永久 = -1）——`remaining` 条件别名、example-mod 等
 *    既有读取方靠它继续工作；旧代码"逐次扣减"的写法已删除，这里是**推导值**；setter 把分钟数
 *    换算成绝对时刻写回 `expiresAt`。
 *
 *  「永不陈旧」的准确边界：**活对象上**不可能陈旧（每次读都从唯一真值现算，含待衰减投影）；
 *  但视图是**非枚举访问器**，任何克隆（`JSON.parse(JSON.stringify(char))` / 结构化克隆）都不带
 *  访问器 —— 克隆体上 `entry.stack` / `entry.remaining_duration` 为 `undefined`（
 *  `engine-ui-bridge.ts:117` 把 player 克隆进 UI store、`character-system/index.ts:204` 同理）。
 *  当前这些克隆只有读取真值字段的消费方，故 D6 的三处消费者仍成立；新增消费方请读真值字段
 *  （`base_stack` / `expiresAt`），或先经 status-system 触碰（`game:load` 会重装视图）。
 *
 *  ⚠️ setter 必须 `notifyAttrWrite(char)`（2026-09-22 终审 Fix 3）：两个 setter 改的是**属性有效值
 *  层的输入**（`base_stack` 进 D5 强度、`expiresAt` 决定属性修正条目的寿命），而有效值层靠
 *  `(裸值, 版本戳)` 缓存——**不 bump 版本戳就没有任何失效通道**。今天"恰好安全"只是因为实体一旦
 *  有 `attr_mods` 就整体不可缓存（`cacheable = all.length === 0`），即靠巧合而非构造：一旦缓存策略
 *  放宽（如运行时条目也进缓存），setter 就会静默留下陈旧有效值。故按其它所有属性写路径的规矩补通知。 */
function installViews(entry: StatusEntry, char: any): void {
  Object.defineProperty(entry, VIEW_MARK, { value: true, enumerable: false, configurable: true })
  Object.defineProperty(entry, 'stack', {
    enumerable: false,
    configurable: true,
    get: () => stackValueOf(entry, getCurrentGameMinutes()),
    set: (v: number) => { entry.base_stack = v; notifyAttrWrite(char) },
  })
  Object.defineProperty(entry, 'remaining_duration', {
    enumerable: false,
    configurable: true,
    get: () => remainingMinutes(entry, getCurrentGameMinutes()),
    set: (v: number) => {
      entry.expiresAt = (v === -1 || v === undefined) ? undefined : getCurrentGameMinutes() + v
      notifyAttrWrite(char)
    },
  })
}

/** 剩余分钟数（永久状态 = -1）——`getRemaining` API 与 `remaining_duration` 视图**共用这一份公式**
 *
 *  判据用 `Number.isFinite` 而非 `typeof === 'number'`（2026-09-23 审计 Fix 4）：`NaN`/`Infinity`
 *  经 typeof 同样是 `'number'`，会原样漏进视图 / `getRemaining` / 条件引擎（`remaining` 别名）——
 *  探针：`duration` 缺省时 `expiresAt = NaN`，视图返回 **NaN**。按文档契约，非有限时刻 = 不自动到期
 *  = **永久 = -1**（与 `isExpired` 对非有限值恒 false、`normalizeEntry` 的"按不自动到期处理 + 留痕"
 *  同一姿态），故这里也返回 -1 而不是把 NaN 传下去。 */
function remainingMinutes(entry: StatusEntry, now: number): number {
  return typeof entry.expiresAt === 'number' && Number.isFinite(entry.expiresAt)
    ? Math.max(0, entry.expiresAt - now)
    : -1
}

function isExpired(entry: StatusEntry, now: number): boolean {
  return typeof entry.expiresAt === 'number' && now >= entry.expiresAt
}

/** 新施加的基础层数：打到 N / 加 N（0 层 + N）/ 缺省 1 层（既有语义） */
function initialStack(opts: ApplyStatusOpts): number {
  if (opts.stack !== undefined) return opts.stack
  if (opts.stack_add !== undefined) return opts.stack_add
  return 1
}

/** tick 间隔（非正数/缺省 = 不 tick） */
function tickIntervalOf(def: StatusEffectDef): number {
  return typeof def.tick_interval === 'number' && def.tick_interval > 0 ? def.tick_interval : 0
}

function charOf(charId: string): any {
  return entitySystem.get('character', charId) as any
}

/** 执行非属性效果（fire-and-forget；失败上报而非静默吞掉） */
function runEffects(charId: string, effects: any[]): void {
  if (!effects?.length) return
  void apiSystem.call('effect-system', 'execute', effects, { sourceId: charId, _targetIds: [charId] })
    .catch((e: unknown) => {
      errorReporter.report({
        source: 'status-system',
        severity: 'warning',
        message: `状态效果执行失败：${e instanceof Error ? e.message : String(e)}`,
      })
    })
}

// 注释：stack 缩放——数值类(value 为 number)×stack，非数值类重复 stack 次
function scaleEffectsByStack(effects: any[], stack: number): any[] {
  const result: any[] = []
  for (const effect of effects) {
    if (effect.params && typeof effect.params.value === 'number') {
      // 注释：数值类——深拷贝 + value × stack
      const scaled = JSON.parse(JSON.stringify(effect))
      scaled.params.value = effect.params.value * stack
      result.push(scaled)
    } else {
      // 注释：非数值类——重复 stack 次
      for (let i = 0; i < stack; i++) {
        result.push(JSON.parse(JSON.stringify(effect)))
      }
    }
  }
  return result
}

// 注释：获取当前游戏时间（分钟）——2026-08-09 example-mod 验证修复：原实现恒返回 0
// （TODO 未接 gameContext）→ tick_interval 检查 `last_tick + interval <= 0` 永假 →
// 所有 tick_effects 静默死代码。改为真实游戏时间（gameTimeToTotalMinutes 跨年月日累计）。
function getCurrentGameMinutes(): number {
  return gameTimeToTotalMinutes(gameContext.getContext().time)
}
