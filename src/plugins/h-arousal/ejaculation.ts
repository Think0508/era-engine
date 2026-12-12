// 注释：h-arousal 射精域（自旧射精插件迁入）——对齐 erArk 射精系统
// - 射精积累：二段结算 ADD_SMALL_P_FEEL（Second_effect.py:657-679 + 04-射精系统.md:50-54）——
//   每次 P 部位快感产生时 eja_point += 100 + int(eja_point×0.4)；由 h-core orgasmJudge
//   读 pending_orgasm_feel[3] 后经本插件 API（getEja/addEja）写入（2026-08-08 重构：
//   原内联在 h-core tech_adjust/settle_state 的 (tc+50)×技巧+P快/8 公式已废弃——来源不明）
// - ejaculation_check: 射精欲上限 + 忍耐判定 + shoot（原 eja_climax）
// - ejaculate: 直接 shoot（原 eja_shoot，TOML 手动触发）
// - force_ejaculate: 跳过忍耐判定强制 shoot（原 stop_endurance_shoot）
// - shoot: 唯一的射精后处理（精液扣减/避孕套/精液追踪/事件/状态更新/不应期）
// - absorbSemen: 精液吸收（对齐 realtime_settle.py:231-260）
// - penis_dirty_dict: 阴茎精液污浊追踪

import { entitySystem } from '../../core/entity-system'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { applyAttrDelta, readRawAttr, ATTR } from '../../core/entity-utils'
import { eventBus } from '../../core/event-bus'
import { narrativeLog } from '../../core/narrative-log'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { getDefinition } from '../../core/definition-registry'
import { patchHState } from '../h-core/h-state'
import { insertPositionToBodyCid } from '../h-core/settle/orgasm'
import { removeCondom } from '../h-core/effects/body-item-effects'
import { getHConfig } from '../h-core/load-config'
import { BODY_PART_CID } from './body-parts'
import { getEjaculationLimit, hasPenis, startRefractory } from './erection'
import type { ArousalParams } from './types'

// 身体部位最大容量(ml)——对齐 erArk config_body_part
const BODY_PART_MAX_VOLUME: Record<number, number> = {
  8: 200,   // 肛
  15: 500,  // 胃/体内
}

/** 玩家实体——玩家 id 由 meta.toml player_character 决定，禁止硬编码 '0'/'player' */
function getPlayerEntity(): any {
  const playerId = gameContext.getContext().player?.id
  return playerId ? entitySystem.get('character', playerId) : null
}

export interface AbsorbResult {
  absorbed: number
  remaining: number
  newLevel: number
  newHunger: number
}

// 注释：精液等级——对齐 erArk attr_calculation.py:716 get_semen_now_level
// 等级阈值: L1=1% L2=5% L3=10% L4=20% L5+=20%+每15%+1 最高10级
export function calcSemenLevel(value: number, maxVolume: number): number {
  if (value <= 0 || maxVolume <= 0) return 0
  const ratio = value / maxVolume
  if (ratio >= 1.0) return 10
  if (ratio >= 0.2) return Math.min(10, 4 + Math.floor((ratio - 0.2) / 0.15))
  if (ratio >= 0.1) return 3
  if (ratio >= 0.05) return 2
  if (ratio >= 0.01) return 1
  return 0
}

// 注释：精液吸收——对齐 erArk realtime_settle.py:231-260
// 每5分钟1ml或当前量1%取较大值，<3ml清零
// hunger削减留待饥饿系统实现
export function calcSemenAbsorb(
  currentMl: number,
  addTime: number,
  maxVolume: number,
  currentHunger: number,
): AbsorbResult | null {
  if (currentMl <= 0) return null
  let absorb = Math.max(Math.floor(addTime / 5), Math.floor(currentMl * 0.01))
  absorb = Math.min(absorb, currentMl)
  let remaining = currentMl - absorb
  if (remaining < 3) remaining = 0
  const newLevel = calcSemenLevel(remaining, maxVolume)
  const newHunger = Math.max(0, currentHunger - absorb)
  // 注释：erArk 同时削减 hunger_point，留待饥饿系统接入
  return { absorbed: absorb, remaining, newLevel, newHunger }
}

// 注释：设置玩家阴茎精液污浊标志
function setPenisSemenDirty(char: any, dirty: boolean): void {
  if (!char.dirty) char.dirty = {}
  if (!char.dirty.penis_dirty_dict) char.dirty.penis_dirty_dict = {}
  char.dirty.penis_dirty_dict.semen = dirty
}

// 注释：精液等级重算——对齐 erArk get_semen_now_level 百分位阈值
function recalcSemenLevel(char: any, positionId: number): void {
  if (!char.body_semen?.[positionId]) return
  const currentMl = char.body_semen[positionId][1] ?? 0
  const maxVol = BODY_PART_MAX_VOLUME[positionId] ?? 100
  char.body_semen[positionId][2] = calcSemenLevel(currentMl, maxVol)
}

// 注释：射精欲增加时写上次增加时间（B6 修复，audit-b I5）——
// erArk add_eaj 语义：last_eaj_add_time 在射精欲增加时写入
function touchLastEajAddTime(char: any): void {
  if (!char) return
  if (!char.action_info) char.action_info = {}
  char.action_info.last_eaj_add_time = gameTimeToTotalMinutes(gameContext.getContext().time)
}

// ── 射精欲读写（跨插件唯一写入口；h-core 经 arousal API 调用）──────────────

/** 读射精欲**基础值**（与 addEja/setEja 的写入域一致；展示用有效值见 getEjaculationGauge） */
export function getEja(charId: string): number {
  const char = entitySystem.get('character', charId) as any
  return char?.base?.[ATTR.EJA_GAUGE] ?? 0
}

/** 射精欲绝对值写入（非有限值拒绝：NaN 会永久卡死衰减与射精判定） */
export function setEja(charId: string, val: number): void {
  if (!Number.isFinite(val)) return
  const char = entitySystem.get('character', charId) as any
  if (char?.base) char.base[ATTR.EJA_GAUGE] = Math.max(0, val)
}

/** 射精欲增加（delta 可为负）——射精欲字段的唯一写入口；
 *  增加时写 last_eaj_add_time（erArk add_eaj 语义） */
export function addEja(charId: string, delta: number): void {
  if (!Number.isFinite(delta)) return
  const char = entitySystem.get('character', charId) as any
  if (char?.base) {
    char.base[ATTR.EJA_GAUGE] = Math.max(0, (char.base[ATTR.EJA_GAUGE] ?? 0) + delta)
    if (delta > 0) touchLastEajAddTime(char)
  }
}

/** body_semen 分布（{partId: [名, 当前ml, 等级, 总ml]}） */
export function getSemenOnBody(charId: string): Record<string, any> {
  const char = entitySystem.get('character', charId) as any
  return char?.body_semen ?? {}
}

/** 清玩家阴茎精液污浊标记 */
export function resetPenisDirty(): void {
  const player = getPlayerEntity()
  if (player?.dirty?.penis_dirty_dict) player.dirty.penis_dirty_dict.semen = false
}

// ── 射精 ────────────────────────────────────────────────────────────

export interface ShootOptions {
  level?: 'small' | 'normal' | 'strong'
  positionId?: number
}

export interface ShootResult {
  amount: number
  noSemen: boolean
}

/** 射精部位：优先被射者 h_state.insert_position（经 insertPositionToBodyCid 映射到 body_part cid）；
 *  无目标/目标无记录回退自己，再回退 6（阴道，erArk 默认）。 */
function resolveShootPosition(char: any): number {
  const targetId = char.h_state?.target_character_id
  const target = targetId ? entitySystem.get('character', targetId) as any : null
  // -1 = 未插入哨兵：跳过，取第一个有效候选（被射者优先，其次射精者自己）
  for (const ip of [target?.h_state?.insert_position, char?.h_state?.insert_position]) {
    if (typeof ip === 'number' && ip >= 0) return insertPositionToBodyCid(ip)
  }
  return 6
}

/** 忍耐次数 → 射精强度（erArk：0→small, ≥4→strong, 其他→normal） */
function levelFromEndurance(endureCount: number): 'small' | 'normal' | 'strong' {
  return endureCount === 0 ? 'small' : (endureCount >= 4 ? 'strong' : 'normal')
}

/**
 * 唯一射精实现（合并原 eja_climax / eja_shoot 的重复后处理，两次漂移的教训）。
 * 顺序：精液量计算 → 部位/被射者 → 避孕套或精液追踪 → h:shoot（await）→
 *       h_state 更新 → 精液扣减/首射标记/时间 → 射精后兴奋度削减 + 不应期。
 */
export async function shoot(char: any, opts: ShootOptions = {}): Promise<ShootResult> {
  const semen = calcSemenAmount(char, opts.level ?? 'normal')
  // 精液≤2 → 只流前列腺液，射精流程完全不走（erArk common_ejaculation 直接 return）
  if (semen.noSemen) {
    narrativeLog.write(`${char.name} 只流出了些许前列腺液，已经射不出精液了`, 'system', 'h-arousal')
    patchHState(char.id, { endure_not_shoot_count: 0 })
    return semen
  }
  const positionId = opts.positionId ?? resolveShootPosition(char)
  // 注释：确定被射者（erArk ejaculation_flow：精液记到 target_character_id，无目标时记自己）
  const targetId = char.h_state?.target_character_id ?? char.id
  const targetChar = entitySystem.get('character', targetId) as any
  const hasCondom = char.body_items?.['13']?.active === true
  if (hasCondom) {
    const hstate = char.h_state
    if (hstate) {
      patchHState(char.id, {
        condom_count: [(hstate.condom_count?.[0] ?? 0) + 1, (hstate.condom_count?.[1] ?? 0) + semen.amount],
      })
    }
    removeCondom(char.id)
    narrativeLog.write(`${char.name} 射精了！(避孕套 ${semen.amount}ml)`, 'system', 'h-arousal')
  } else {
    // 注释：精液记到被射者身上（erArk update_semen_dirty(target_character_id, ...)）
    trackSemen(targetChar ?? char, positionId, semen.amount)
    // 注释：无意识期间射精部位记录（erArk ejaculation_panel.py:263-273）——
    // 目标无意识（睡奸/时停等）时记入 body_semen_in_unconscious，醒来触发专属口上
    recordUnconsciousSemen(targetChar ?? char, positionId)
    // 注释：设置被射者的射精部位（erArk update_semen_dirty: shoot_position_body = part_cid）
    if (targetChar?.h_state) patchHState(targetChar.id, { shoot_position_body: positionId })
    // 注释：射精者有阴茎 → 设置阴茎精液污浊（erArk ejaculation_panel.py:193）
    if (hasPenis(char.id)) setPenisSemenDirty(char, true)
    narrativeLog.write(`${char.name} 射精了！(${semen.amount}ml)`, 'system', 'h-arousal')
  }
  // 注释：h:await 保证监听方（counter-system/h-pregnancy 等）在返回前收到（原 eja_climax 未 await）
  await eventBus.emit('h:shoot', {
    character: char.id,
    target: targetId,
    amount: semen.amount,
    position: positionId,
    condom: hasCondom,
  })
  // 注释：射精后状态更新（erArk common_ejaculation 尾部）
  // shoot_semen_amount 记射精者（erArk ejaculation_flow）；trackSemen 记被射者的 body_semen，不冲突
  if (char.h_state) {
    const hs = char.h_state
    const orgasmLevel = { ...(hs.orgasm_level ?? {}) }
    orgasmLevel[3] = (orgasmLevel[3] ?? 0) + 1  // 射精次数
    patchHState(char.id, {
      orgasm_level: orgasmLevel,
      just_shoot: 1,
      endure_not_shoot_count: 0,
      shoot_semen_amount: (hs.shoot_semen_amount ?? 0) + semen.amount,
      // 注释：射精后重置插入位置（erArk ejaculation_flow 尾部重置双方）
      ...(hs.insert_position !== undefined ? { insert_position: -1 } : {}),
    })
    if (targetChar?.h_state && targetChar !== char) {
      if (targetChar.h_state.insert_position !== undefined) {
        patchHState(targetChar.id, { insert_position: -1 })
      }
    }
  }
  // 注释：精液量扣减（erArk：优先扣临时额外精液，再扣基础精液）
  deductSemen(char, semen.amount)
  // 注释：每日首射标记 + 上次射精时间。last_eaj_add_time 是 erArk 元数据字段
  // （原 30 分钟消退门控已随衰减迁移删除，当前无运行时读取方；保留供存档/内容条件使用）
  if (char.action_info) {
    char.action_info.day_first_shoot_semen = false
    char.action_info.last_eaj_add_time = gameTimeToTotalMinutes(gameContext.getContext().time)
  }
  // 注释：射精后射精欲清零、兴奋度大幅削减（不清零）、进入不应期
  setEja(char.id, 0)
  const curArousal = Number(readRawAttr(char, ATTR.AROUSAL_STATE) ?? 0)
  if (curArousal > 0) {
    const factor = (getDefinition('arousal_parameters') as Partial<ArousalParams> | undefined)?.post_ejaculation_factor ?? 0.5
    applyAttrDelta(char, ATTR.AROUSAL_STATE, -curArousal * factor)
  }
  startRefractory(char.id)
  return semen
}

/** 注册射精域 effect：ejaculation_check（原 eja_climax）、ejaculate（原 eja_shoot）、
 *  force_ejaculate（原 stop_endurance_shoot）、淋浴/精液清理。 */
export function registerEjaculationEffects(): void {
  // 注释：射精欲判定 + 忍耐判定（对齐 erArk orgasm_judge 射精分支 + show_endure_ejaculation_panel）
  effectTypeRegistry.register('ejaculation_check', async (params: any, ctx: any) => {
    const targetIds = ctx._targetIds as string[]
    for (const id of targetIds) {
      const char = entitySystem.get('character', id) as any
      if (!char?.base) continue
      const eja = char.base[ATTR.EJA_GAUGE] ?? 0
      // 有效上限：持久度修正（body-shape 阴茎特征）；无 body-shape 时等于基准上限
      const ejaMax = getEjaculationLimit(id)
      if (eja < ejaMax) continue
      setEja(id, 0)
      // 无精液（≤2ml）：不进入忍耐判定，直接走 shoot 的前列腺液分支（erArk 语义）
      if ((char.base[ATTR.SEMEN] ?? 0) + (char.base[ATTR.EXTRA_SEMEN] ?? 0) <= 2) {
        await shoot(char, { positionId: params?.positionId })
        continue
      }
      // 注释：忍耐射精判定（erArk show_endure_ejaculation_panel）
      // 概率: now_count <= 技巧 → 100%；超出后 rate = 100 - over×(50 - 技巧×5)，下限 0
      // 手动弹窗模式（系统设置11==2）未实现（依赖 UI 弹窗），默认自动概率判定
      const endureCount = char.h_state?.endure_not_shoot_count ?? 0
      const techLv = char.abilities?.[ATTR.TECHNIQUE]?.level ?? 0
      let endureRate = 100
      if (endureCount > techLv) {
        const downRate = Math.max(0, 50 - techLv * 5)
        endureRate = Math.min(100, Math.max(0, 100 - (endureCount - techLv) * downRate))
      }
      // 忍住的结算（erArk：endure_not_shoot_count+1，eja_point=0，本次不射精）
      if (Math.random() * 100 <= endureRate) {
        if (char.h_state) patchHState(char.id, { endure_not_shoot_count: endureCount + 1 })
        narrativeLog.write(`${char.name} 忍住了射精`, 'dialogue', 'h-arousal')
        continue
      }
      // 射出——按忍耐次数决定强度（erArk：0→small, ≥4→strong, 其他→normal）
      await shoot(char, { level: levelFromEndurance(endureCount), positionId: params?.positionId })
    }
    return true
  })

  // 注释：射精量计算（直接 effect 版）
  effectTypeRegistry.register('ejaculate', async (params: any, ctx: any) => {
    for (const id of ctx._targetIds as string[]) {
      const char = entitySystem.get('character', id) as any
      if (!char?.base) continue
      await shoot(char, { level: params?.level ?? 'normal', positionId: params?.positionId })
    }
    return true
  })

  // 注释：force_ejaculate——停止忍耐，强制射精（erArk 1722：orgasm_judge skip_undure=true）：
  // 跳过射精欲未满的判定与忍耐判定，直接 shoot
  effectTypeRegistry.register('force_ejaculate', async (params: any, ctx: any) => {
    const targetIds = ctx._targetIds as string[]
    const sourceId = ctx.sourceId
    for (const id of targetIds.length ? targetIds : (sourceId ? [sourceId] : [])) {
      const char = entitySystem.get('character', id) as any
      if (!char?.base) continue
      const endureCount = char.h_state?.endure_not_shoot_count ?? 0
      await shoot(char, { level: params?.level ?? levelFromEndurance(endureCount), positionId: params?.positionId })
    }
    return true
  })

  // 注释：clean_penis_semen——清洗玩家阴茎精液（erArk default.py:4174）
  effectTypeRegistry.register('clean_penis_semen', (_p: any, _execCtx: any) => {
    const player = getPlayerEntity()
    if (player?.dirty?.penis_dirty_dict) {
      player.dirty.penis_dirty_dict.semen = false
    }
    return true
  })

  // 注释：clear_body_semen——清空指定部位精液（含中文别名清理）
  effectTypeRegistry.register('clear_body_semen', (params: any, execCtx: any) => {
    const partId = params.partId as number | undefined
    for (const id of execCtx._targetIds as string[]) {
      const ch = entitySystem.get('character', id) as any
      if (!ch?.body_semen) continue
      if (partId !== undefined) {
        // 注释：同时删除中文别名（如 阴道、后穴 等）
        for (const [name, cid] of Object.entries(BODY_PART_CID)) {
          if (cid === partId) delete ch.body_semen[name]
        }
        delete ch.body_semen[partId]
      } else {
        ch.body_semen = {}
      }
    }
    return true
  })

  // 注释：dirty_reset_in_shower——淋浴清洗（erArk 525 DIRTY_RESET_IN_SHOWER，default.py:6685-6733）
  // - 保留比例：6 阴道=0.2 / 7 子宫=0.7 / 8 后穴=0.3 / 15 胃=1；
  //   body_manage[21]（ask_not_wash_semen）未实装 → 默认不升比例（TODO）
  // - 保留后 <5ml 归零；等级用 calcSemenLevel 重算
  // - 其他 body_semen / cloth_semen / penis_dirty_dict / a_clean / enema_capacity 清零
  effectTypeRegistry.register('dirty_reset_in_shower', (_p: any, execCtx: any) => {
    const keepRate: Record<number, number> = { 6: 0.2, 7: 0.7, 8: 0.3, 15: 1 }
    const seen = new Set<any>()
    const resetBodySemen = (container: any): void => {
      if (!container) return
      for (const [key, arr] of Object.entries(container) as [string, any][]) {
        if (!Array.isArray(arr) || seen.has(arr)) continue
        seen.add(arr)
        const numericKey = Number(key)
        const partId = Number.isFinite(numericKey) ? numericKey : BODY_PART_CID[key]
        const rate = partId !== undefined ? keepRate[partId] : undefined
        if (rate !== undefined) {
          const kept = (arr[1] ?? 0) * rate
          arr[1] = kept < 5 ? 0 : kept
          arr[2] = calcSemenLevel(arr[1], BODY_PART_MAX_VOLUME[partId] ?? 100)
        } else {
          arr[1] = 0
          arr[2] = 0
        }
      }
    }
    for (const id of execCtx._targetIds as string[]) {
      const ch = entitySystem.get('character', id) as any
      if (!ch) continue
      seen.clear()
      resetBodySemen(ch.body_semen)
      if (ch.dirty?.body_semen && ch.dirty.body_semen !== ch.body_semen) resetBodySemen(ch.dirty.body_semen)
      if (ch.dirty?.cloth_semen) {
        for (const arr of Object.values(ch.dirty.cloth_semen) as any[]) {
          if (!Array.isArray(arr)) continue
          arr[1] = 0
          arr[2] = 0
        }
      }
      if (ch.dirty?.penis_dirty_dict) {
        for (const key of Object.keys(ch.dirty.penis_dirty_dict)) ch.dirty.penis_dirty_dict[key] = false
      }
      if (ch.dirty?.a_clean !== undefined) ch.dirty.a_clean = 0
      if (ch.dirty?.enema_capacity !== undefined) ch.dirty.enema_capacity = 0
    }
    return true
  })

  // 注释：record_shower_time——记录当前淋浴时间（erArk 702 RECORD_SHOWER_TIME，default.py:9594-9612）
  effectTypeRegistry.register('record_shower_time', (_p: any, execCtx: any) => {
    const now = gameContext.getContext().time
    for (const id of execCtx._targetIds as string[]) {
      const ch = entitySystem.get('character', id) as any
      if (!ch) continue
      if (!ch.action_info) ch.action_info = {}
      ch.action_info.last_shower_time = now
    }
    return true
  })
}

// 注释：射精量计算——完整对齐 erArk ejaculation_panel.py common_ejaculation()
// 流程：
//   1. 精液量 ≤ 2ml → 只流出前列腺液，射精量 0（handle_pl_semen_le_2）
//   2. 基础射精量（small=10/normal=20/strong=50，Semen_Shoot_Amount.csv）× 随机权重(0.8~1.2)
//      普通/强射精 × (endure_not_shoot_count + 1)
//   3. 目标榨精调整：× get_ability_adjust(目标.榨精)（ability[77]）
//   4. 每日首射 × 2（action_info.day_first_shoot_semen）
//   5. 精力剂 × 2（h_state.used_semen_energy_agent，用后清零）
//   6. 积攒精液 × 2（semen_point ≥ semen_point_max）
//   7. 浓厚精液 × 2（talent 浓厚精液）
//   8. 射精量 ≤ 剩余精液量
// 注：香薰疗愈（aromatherapy_flag_7）不用（无香薰系统）
interface SemenResult {
  amount: number
  noSemen: boolean  // 精液不足，只流前列腺液
}

function calcSemenAmount(char: any, level: string): SemenResult {
  const baseMap: Record<string, number> = { small: 10, normal: 20, strong: 50 }
  // 1. 精液量 ≤ 2 → 无精液可射
  const semenPoint = char.base?.[ATTR.SEMEN] ?? 0
  const extraSemen = char.base?.[ATTR.EXTRA_SEMEN] ?? 0
  if (semenPoint + extraSemen <= 2) {
    return { amount: 0, noSemen: true }
  }

  // 2. 基础值 × 随机权重
  const randomWeight = 0.8 + Math.random() * 0.4
  let amount = baseMap[level] ?? 20
  if (level !== 'small') {
    const endure = char.h_state?.endure_not_shoot_count ?? 0
    amount = Math.floor(amount * randomWeight) * (endure + 1)
  } else {
    amount = Math.floor(amount * randomWeight)
  }

  // 3. 目标榨精调整（erArk ability[77]；目标无榨精能力 → ×1）
  const targetId = char.h_state?.target_character_id
  if (targetId) {
    const target = entitySystem.get('character', targetId) as any
    const squeezeLv = target?.abilities?.['榨精']?.level ?? 0
    const hc = getHConfig()
    const tbl = hc.ability_lv_adjust ?? [1.0, 1.1, 1.25, 1.4, 1.6, 1.8, 2.1, 2.4, 2.8, 3.2, 4.0]
    amount *= tbl[Math.min(squeezeLv, 10)] ?? 4.0
  }

  // 4. 每日首射 ×2（erArk action_info.day_first_shoot_semen）
  if (char.action_info?.day_first_shoot_semen) {
    amount *= 2
  }

  // 5. 精力剂 ×2（erArk handle_self_semen_energy_agent，用后清零）
  if (char.h_state?.used_semen_energy_agent) {
    amount *= 2
    patchHState(char.id, { used_semen_energy_agent: false })
  }

  // 6. 积攒精液 ×2（erArk handle_pl_semen_tmp_ge_max：额外精液量 ≥ 最大精液量）
  if (extraSemen >= (char.base?.[ATTR.SEMEN_MAX] ?? 100)) {
    amount *= 2
  }

  // 7. 浓厚精液 ×2（erArk talent[33] 浓厚精液：睡眠累积满额外精液获得）
  if (char.talents?.['浓厚精液']) {
    amount *= 2
  }

  // 8. 不超出剩余精液量（erArk min(semen_count, semen_point + tem_extra_semen_point)）
  amount = Math.min(amount, semenPoint + extraSemen)

  return { amount: Math.max(0, Math.floor(amount)), noSemen: false }
}

// 注释：精液量扣减（erArk common_ejaculation 尾部：优先扣临时额外精液，再扣基础精液）
function deductSemen(char: any, amount: number): void {
  let remaining = amount
  const extraSemen = char.base?.[ATTR.EXTRA_SEMEN] ?? 0
  if (extraSemen > remaining) {
    char.base[ATTR.EXTRA_SEMEN] = extraSemen - remaining
    return
  }
  remaining -= extraSemen
  char.base[ATTR.EXTRA_SEMEN] = 0
  char.base[ATTR.SEMEN] = Math.max(0, (char.base[ATTR.SEMEN] ?? 0) - remaining)
}

// 注释：无意识期间射精部位记录（erArk ejaculation_panel.py:263-273——目标无意识
// （unconscious_h>=1，含睡奸1/时停3/醉酒2/催眠4-7）时，射精部位追加进
// dirty.body_semen_in_unconscious，醒来由 h-npc-ai settle_unconscious_semen_and_cloth
// 触发专属口上（in_unconscious_cum_on_body_*）后清空。部位编号 = 引擎 BODY_PART_CID 体系
function recordUnconsciousSemen(targetChar: any, positionId: number): void {
  if (!targetChar) return
  if ((targetChar.sp_flag?.unconscious_h ?? 0) < 1) return
  if (!targetChar.dirty) targetChar.dirty = {}
  if (!Array.isArray(targetChar.dirty.body_semen_in_unconscious)) {
    targetChar.dirty.body_semen_in_unconscious = []
  }
  const list = targetChar.dirty.body_semen_in_unconscious as number[]
  if (!list.includes(positionId)) list.push(positionId)
}

// 注释：精液追踪——对齐 erArk 索引：[0]=未使用, [1]=当前量, [2]=等级, [3]=总量
// 等级使用 erArk 百分位阈值公式
// 自动填充中文名别名（如 body_semen.阴道 = body_semen.6），让条件表达式支持
//   selected.body_semen.阴道.1 > 50  代替 selected.body_semen.6.1 > 50
function trackSemen(char: any, positionId: number, amount: number): void {
  if (!char.body_semen) char.body_semen = {}
  const existing = char.body_semen[positionId]
  if (existing) {
    existing[1] = (existing[1] ?? 0) + amount
    existing[3] = (existing[3] ?? 0) + amount
  } else {
    char.body_semen[positionId] = [0, amount, 0, amount]
    // 注释：同时注册中文名别名（如 body_semen['阴道'] = body_semen[6]）
    for (const [name, cid] of Object.entries(BODY_PART_CID)) {
      if (cid === positionId) {
        char.body_semen[name] = char.body_semen[positionId]
        break
      }
    }
  }
  // 注释：等级用 erArk 百分位公式（含阈值 L1=1% L5=20%+每15%+1）
  recalcSemenLevel(char, positionId)
  // 注：shoot_semen_amount 是射精者字段（erArk ejaculation_flow），由 shoot 统一累加，
  //     trackSemen 只负责被射者的 body_semen 记录，不在此处理
}

/** 精液吸收（erArk realtime_settle.py:130-139 / :231-260）：仅 body_part 8(肛)/15(胃)；
 *  每 5 分钟 1ml 或当前量 1% 取较大值，剩余 <3ml 清零。 */
export function absorbSemenOf(char: any, addTime: number = 10): void {
  if (!char?.body_semen) return
  for (const partId of [8, 15]) {
    const currentMl = char.body_semen[partId]?.[1] ?? 0
    if (currentMl <= 0) continue
    const maxVol = BODY_PART_MAX_VOLUME[partId] ?? 100
    const hunger = char.base?.[ATTR.HUNGER] ?? 0
    const result = calcSemenAbsorb(currentMl, addTime, maxVol, hunger)
    if (!result) continue
    char.body_semen[partId][1] = result.remaining
    char.body_semen[partId][2] = result.newLevel
    // TODO: hunger 削减（留待饥饿系统）
  }
}
