// 实时结算——每次指令执行后自动触发
// 对齐 erark Script/Settle/realtime_settle.py

import { getEntityAttr, setEntityAttr, readRawAttr, applyAttrDelta, ATTR, ATTR_CAPS, clampAttrValue } from './entity-utils'
import { gameContext, gameTimeToTotalMinutes } from './game-context'
import { getCurrentMod } from './mod-state'

export interface SettleOptions {
  /** 是否为休息/睡眠行为——不积累疲劳、改为恢复 HP/MP */
  isRest?: boolean
  /** 是否为睡眠行为——加速疲劳减少 + 积累熟睡值 */
  isSleep?: boolean
}

// ── 实时结算冻结规则（2026-08-15 复查轮 3）──
// core 通用机制：插件可注册"实体结算冻结"谓词（skip-registry 同款先例——
// core 不认知具体玩法字段，谓词由插件提供）。命中 = 该实体的实时身体结算
// （疲劳/饥饿/尿意/精液/射精欲）整体跳过。h-time-stop 注册时停冻结
// （erArk realtime_settle.py:306：时停中疲劳不结算；时间冻结 → 身体数值冻结）。
const bodySettleFreezeRules: ((entity: any) => boolean)[] = []

export function registerBodySettleFreezeRule(fn: (entity: any) => boolean): void {
  bodySettleFreezeRules.push(fn)
}

/** 测试/重启用：清空冻结规则（插件在下一次启动重新注册）。 */
export function clearBodySettleFreezeRules(): void {
  bodySettleFreezeRules.length = 0
}

export function isBodySettleFrozen(entity: any): boolean {
  return bodySettleFreezeRules.some(fn => {
    try { return !!fn(entity) } catch { return false }
  })
}

// ── 射精欲消退抑制规则 ──
// settleEjaDecay 只负责"射精欲自然消退"这一条结算；H 中不消退的判据由 h-core 提供，
// core 不认知 h_state。不能复用整体冻结：H 中疲劳/饥饿/尿意等仍要照常结算。
// 按 owner 注册（幂等，重复 onEnable 不叠加）。
const ejaDecaySuppressors = new Map<string, (entity: any) => boolean>()

export function registerEjaDecaySuppressor(owner: string, fn: (entity: any) => boolean): void {
  ejaDecaySuppressors.set(owner, fn)
}

export function clearEjaDecaySuppressors(owner?: string): void {
  if (owner) ejaDecaySuppressors.delete(owner)
  else ejaDecaySuppressors.clear()
}

function isEjaDecaySuppressed(entity: any): boolean {
  for (const fn of ejaDecaySuppressors.values()) {
    try { if (fn(entity)) return true } catch { /* 谓词失败不阻断结算（同冻结规则） */ }
  }
  return false
}

// ── 疲劳 ──
// 注释：opts.isRest/isSleep 时跳过——玩家侧（指令休息/睡眠不积累疲劳，恢复走指令 effect）。
// erArk 原义（realtime_settle.py:326-357）：仅 SLEEP 行为跳过，REST 行为照常积累——
// NPC 侧由 npc-ai-system 用 opts={} 调用（休息也积累，erArk 同构）。
//
// ⚠️ 2026-09-23「读-加-写回」型清扫（全文件同一改动）：本文件所有累积/衰减的**操作数**一律
// 从 `readRawAttr`（基础值域）出发。原实现读 `getEntityAttr`（有效值）再加增量写回基础值 →
// 把属性上的临时修正（状态/装备/战斗 modify_attribute 的 attr_mods）**烘进基础值**并逐次复利
// （探针：疲劳度 raw 0 + {attr:'疲劳度',flat:+20} → 一次结算后 raw ≥ 21，修正撤掉仍 21）。
// 上限判据（`clampAttrValue` / 提前返回的 cap）**刻意保留有效值语义**——「上限 +N」这类修正的
// 意义就是抬高上限，判超限时必须看到加成后的上限（与 core `applyAttrDelta` 的规则一致）。
export function settleTired(entity: any, minutes: number, opts: SettleOptions = {}): void {
  // 休息/睡眠时不积累疲劳
  if (opts.isRest || opts.isSleep) return
  const tired = readRawAttr(entity, '疲劳度')
  if (typeof tired !== 'number' || !Number.isFinite(tired)) return
  const tiredCap = ATTR_CAPS[ATTR.FATIGUE]?.cap ?? 160
  if (tired >= tiredCap) return
  const add = Math.max(1, Math.floor(minutes / 6))
  setEntityAttr(entity, '疲劳度', clampAttrValue(entity, '疲劳度', tired + add))
}
// ── 睡眠快感清零（G4 决策 2026-08-09）──
// erArk sleep_settle.py:124-128：睡眠结算时清零快感（type=0 部位，性别过滤）；
// 转宝珠部分因宝珠系统已砍（对账表 juel 有意删减）只留清零。
// 实现：按 attributes.toml daily_reset=true 标记清零（契约字段语义，mod 可控——
// daily_reset 标记首次有消费方）；对全员执行由 sleep-system 插件 updateSleepAll 编排
// （erArk update_sleep 对 npc_id_got + 玩家全量跑），core 只提供机制
export function settleDailyReset(entity: any): void {
  const attributes = getCurrentMod()?.attributes
  if (!attributes) return
  for (const [attrName, def] of Object.entries(attributes)) {
    if (!def.daily_reset) continue
    const cur = getEntityAttr(entity, attrName)
    if (typeof cur === 'number' && cur !== 0) {
      setEntityAttr(entity, attrName, 0)
    }
  }
}

// ── 睡眠体力/气力恢复（erArk settle_sleep，realtime_settle.py:388-391）──
// hp_base = 体力上限×0.0025 + 3；mp_base = 气力上限×0.005 + 6；恢复 = base × 分钟
// 方舟世界观修正（天赋 351/352、监禁、宿舍设施、管理员知识）为世界观专属，不搬（Q4 定案）
function sleepRecovery(entity: any, minutes: number): void {
  const hpMax = getEntityAttr(entity, ATTR.HP_MAX)          // 上限用有效值：`上限+N` 应当真抬高上限
  const hp = readRawAttr(entity, ATTR.HP)                  // 操作数用基础值：增量不烘修正（见 settleTired 注释）
  if (typeof hpMax === 'number' && hpMax > 0 && typeof hp === 'number' && Number.isFinite(hp) && hp < hpMax) {
    const hpBase = hpMax * 0.0025 + 3
    // 2026-09-23 末轮：写入改走 `applyAttrDelta(…, { clamp: true })` —— 它新增的「非负增量不反噬基础值」
    // 守卫把本处原先手写的 `Math.max(hp, Math.min(有效上限, hp + 增益))` 收进了 core（判据仍读有效上限、
    // 操作数仍是基础值，与手写版逐位等价）：正增量绝不把「高于有效上限的基础气血」截断——那正是把临时
    // 上限减益沉淀进 base 的形态；临时上限减益只能让值不再增长。
    applyAttrDelta(entity, ATTR.HP, Math.floor(hpBase * minutes), { clamp: true })
  }
  const mpMax = getEntityAttr(entity, ATTR.MP_MAX)
  const mp = readRawAttr(entity, ATTR.MP)
  if (typeof mpMax === 'number' && mpMax > 0 && typeof mp === 'number' && Number.isFinite(mp) && mp < mpMax) {
    const mpBase = mpMax * 0.005 + 6
    applyAttrDelta(entity, ATTR.MP, Math.floor(mpBase * minutes), { clamp: true })   // 同上（守卫在 core）
  }
}

// ── 睡眠中的逐段结算（erArk realtime_settle.settle_sleep，:347-391）──
// 玩家睡眠（isSleep 分支）与 NPC 睡眠行为窗口（npc-ai-system windowSettle）共用：
// 疲劳 2 倍削减 + 熟睡值积累 + 体力/气力公式恢复。
// 熟睡积累（I6 修复 2026-08-11）：erArk 源码无 tired_adjust 系数（:362-367
// `add = int(t×1.5)` / `randint(int(t×-0.3), int(t×0.6))`）——2026-08-09 G6 旧决策
// 引用的 :409-418 行号在权威源码中对应不存在的系数，已修正为无系数（忠实源码）
// wake 侧（daily_reset 清零/愤怒重置/精液累积）不在本函数——erArk 只在 update_sleep 里跑
// （玩家睡眠时对全员执行），NPC 自然醒（玩家没睡）不触发 wake 侧（sleep-system 编排）。
export function sleepPassSettle(entity: any, minutes: number): void {
  if (!entity || minutes <= 0) return
  const tired = readRawAttr(entity, ATTR.FATIGUE)
  if (typeof tired === 'number' && Number.isFinite(tired) && tired > 0) {
    const reduce = Math.max(1, Math.floor(minutes / 6) * 2)
    setEntityAttr(entity, ATTR.FATIGUE, Math.max(0, tired - reduce))
  }
  const sleepVal = readRawAttr(entity, ATTR.SLEEP)
  if (typeof sleepVal === 'number' && Number.isFinite(sleepVal)) {
    const add = sleepVal <= 60
      ? Math.floor(minutes * 1.5)
      : Math.floor(minutes * (-0.3 + Math.random() * 0.9))
    setEntityAttr(entity, ATTR.SLEEP, Math.min(100, Math.max(0, sleepVal + add)))
  }
  sleepRecovery(entity, minutes)
}

// ── 休息/睡眠恢复体力气力（erark settle_rest/settle_sleep）──
function settleRestRecovery(entity: any, minutes: number, opts: SettleOptions): void {
  // 注释：休息的 HP/MP 恢复由指令 effect 处理（recover_permil），实时结算不重复恢复；
  // 睡眠例外——erArk settle_sleep 按公式恢复（上限×0.0025+3 / 上限×0.005+6 每分钟）
  if (opts.isSleep) {
    sleepPassSettle(entity, minutes)
  }
}

// ── 饥饿 ──
// G1 决策 2026-08-09：行动级唯一增长源（hunger-system 的 hour_changed 增长已删——双轨=双倍）。
// erArk realtime_settle.py:126-135：rand(0.8~1.2×t) × 体力比例系数(2-hp/max) × 气力比例系数(2-mp/max)，
// 上限 240；体力/气力越低系数越高（无体力时 2 倍，满时 1 倍）
export function settleHunger(entity: any, minutes: number): void {
  const hunger = readRawAttr(entity, '饥饿值')
  if (typeof hunger !== 'number' || !Number.isFinite(hunger)) return
  const hungerCap = ATTR_CAPS[ATTR.HUNGER]?.cap ?? 240
  if (hunger >= hungerCap) return
  // 系数按**有效值**算（体力/气力越低系数越高——这是"当前状态"的读数，不是被写回的基础值），
  // 但被写回的只有 `hunger + add` 这一项，且 hunger 取自基础值域
  const hp = getEntityAttr(entity, '体力')
  const hpMax = getEntityAttr(entity, '体力上限')
  const mp = getEntityAttr(entity, '气力')
  const mpMax = getEntityAttr(entity, '气力上限')
  const hpCoeff = typeof hp === 'number' && typeof hpMax === 'number' && hpMax > 0 ? 2 - hp / hpMax : 1
  const mpCoeff = typeof mp === 'number' && typeof mpMax === 'number' && mpMax > 0 ? 2 - mp / mpMax : 1
  const variance = 0.8 + Math.random() * 0.4
  const add = Math.floor(minutes * variance * hpCoeff * mpCoeff)
  if (add <= 0) return
  setEntityAttr(entity, '饥饿值', clampAttrValue(entity, '饥饿值', hunger + add))
}

// ── 尿意 ──
// G6 决策 2026-08-09：上限对齐 erArk 实际行为 300（realtime_settle.py:122 min(...,300)——
// game_type.py:1512 注释"4h=240 max"与代码矛盾，以代码为准）
export function settleUrine(entity: any, minutes: number): void {
  const urine = readRawAttr(entity, '尿意')
  if (typeof urine !== 'number' || !Number.isFinite(urine)) return
  const urineCap = ATTR_CAPS[ATTR.URINE]?.cap ?? 300
  if (urine >= urineCap) return
  const variance = 0.8 + Math.random() * 0.4
  const add = Math.max(1, Math.floor(minutes * variance))
  setEntityAttr(entity, '尿意', clampAttrValue(entity, '尿意', urine + add))
}

// ── 精液量恢复 ──
function settleSemen(entity: any, minutes: number): void {
  const semen = readRawAttr(entity, '精液量')
  const max = getEntityAttr(entity, '精液量上限')     // 上限 = 有效值（`上限+N` 抬高上限）
  if (typeof semen !== 'number' || !Number.isFinite(semen) || typeof max !== 'number') return
  if (semen >= max) return
  const add = Math.max(1, Math.floor(minutes / 20))
  setEntityAttr(entity, '精液量', clampAttrValue(entity, '精液量', semen + add))
}

// ── 体力/气力钳位 ──
// 2026-09-23「快照-回写」型清扫：原实现读**有效值**再钳制写回基础值——base 体力 100 + `体力+50`
// 修正、上限 120 时，写回的是 `clampAttrValue(150) = 120`：+50 修正有一半被烙进 base（撤掉修正后
// 仍是 120）。钳位是**基础值域不变量**（base 体力 ≤ base 体力上限），故两端都读裸值。
// 副作用（已知、有意）：临时性的上限减益不再截断基础体力——修正期间有效体力可高于有效上限
// （与 hp/mp 回写、applyAttrDelta 的"修正只在判据里出现"同一姿态）。
export function clampHpMp(entity: any): void {
  const hp = readRawAttr(entity, '体力')
  const hpMax = readRawAttr(entity, '体力上限')
  if (typeof hp === 'number' && Number.isFinite(hp) && typeof hpMax === 'number' && hp > hpMax) {
    setEntityAttr(entity, '体力', Math.max(0, hpMax))
  }
  const mp = readRawAttr(entity, '气力')
  const mpMax = readRawAttr(entity, '气力上限')
  if (typeof mp === 'number' && Number.isFinite(mp) && typeof mpMax === 'number' && mp > mpMax) {
    setEntityAttr(entity, '气力', Math.max(0, mpMax))
  }
}

// ── 射精欲自然消退（G3 决策 2026-08-09，erArk realtime_settle.py:144-149）──
// 仅玩家、非 H、距上次射精 >30 分钟 → 射精欲 -10/分钟（下限 0）。
// 30 分钟门控依赖 action_info.last_eaj_add_time（h-ejaculation 射精时写入）
function settleEjaDecay(entity: any, minutes: number): void {
  // 注释：仅玩家（2026-08-13 审计——原硬编码 'player'/'0'，meta.toml player_character
  // 自定义 id 时射精欲永不衰减；改用 gameContext 玩家 id 判定）
  const playerId = gameContext.getContext().player?.id
  if (!playerId || entity.id !== playerId) return
  if (isEjaDecaySuppressed(entity)) return
  const last = entity.action_info?.last_eaj_add_time
  if (typeof last !== 'number') return
  const now = gameTimeToTotalMinutes(gameContext.getContext().time)
  if (now - last <= 30) return
  const eja = readRawAttr(entity, '射精欲')
  if (typeof eja !== 'number' || !Number.isFinite(eja) || eja <= 0) return
  // 2026-09-23 末轮清扫：**去掉写入端的上限钳制**（原 `clampAttrValue(entity, '射精欲', …)`）。
  // 它是本文件最后一个没加上限判据的写回点：`clampAttrValue` 按**有效**「射精欲上限」解析，
  // 于是临时 `射精欲上限 −N` 会把裸值截断（裸值 500 / 上限修正 −900 → 有效上限 100 → 写成 100，
  // 撤修正仍 100 = 永久 −400）——与 R1 同一个通道。消退是**减量**路径，故不需要
  // `applyAttrDelta` 的「非负增量不反噬」守卫，只需下限 0：上限的约束由**读时封顶投影**
  // （attribute-eval.applyCapProjection）负责——裸值留在基础值域，读出来的有效值不超有效上限。
  setEntityAttr(entity, '射精欲', Math.max(0, eja - minutes * 10))
}

// ── 入口 ──
export function realtimeSettle(entity: any, minutes: number, opts: SettleOptions = {}): void {
  if (!entity || minutes <= 0) return
  // 2026-08-15 复查轮 3：冻结规则命中（时停等）→ 身体数值不结算——
  // 时间随后被回拨但副作用不回滚，必须在结算入口拦截
  if (isBodySettleFrozen(entity)) return
  settleTired(entity, minutes, opts)
  settleRestRecovery(entity, minutes, opts)
  settleHunger(entity, minutes)
  settleUrine(entity, minutes)
  settleSemen(entity, minutes)
  settleEjaDecay(entity, minutes)
  clampHpMp(entity)
}
