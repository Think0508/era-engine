// 战斗单位（Combatant）的构建、聚合与回写（2026-12-10 从 index.ts 拆出）。
// 职责：入场快照 → 效果区聚合（stats/channels + 属性运行时清单同步）→ 战后增量回写。
// 不拥有当前战斗场景，也不跑相位；只处理单个 Combatant。
import { bindingResolver } from '../../core/binding-resolver'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { errorReporter } from '../../core/error-reporter'
import { registerRuntimeMod, removeRuntimeModsByPrefix, modStrength } from '../../core/attribute-eval'
import type { RuntimeAttrMod } from '../../core/attribute-eval'
import { zeroChannelBag } from './formula-channels'
import { accumulateChannelValue, accumulateStat, effValue, zeroStats } from './effect-instance'
import { getCharName } from './runtime'
import { getCurrentCombat } from './combat-state'
import type { Combatant } from './types'

// 战斗实体构建（战斗隔离值：hp/mp 入场快照；战斗中只改 combatant，结束按**增量**回写基础值）
export function buildCombatant(entityId: string): Combatant | null {
  const entity = entitySystem.get('character', entityId)
  if (!entity) return null
  // 入场读**有效值**（有意为之）：气血−50 的减益必须真的让人以 50 点气血参战
  const hp = bindingResolver.get(entityId, 'hp')
  const mp = bindingResolver.get(entityId, 'mp')
  const hpMax = bindingResolver.get(entityId, 'hp_max')
  const mpMax = bindingResolver.get(entityId, 'mp_max')
  const curHp = typeof hp === 'number' ? hp : 0
  const curMp = typeof mp === 'number' ? mp : 0
  return {
    entityId,
    hp: curHp,
    maxHp: typeof hpMax === 'number' && hpMax > 0 ? hpMax : curHp,
    initialHp: curHp,   // 回写增量基准（见 Combatant.initialHp 注释）
    mp: curMp,
    maxMp: typeof mpMax === 'number' && mpMax > 0 ? mpMax : curMp,
    initialMp: curMp,
    absorbedMaxMp: 0,
    dead: curHp <= 0,
    stats: zeroStats(),
    channels: zeroChannelBag(),
    zone: [],
    talentDamageMods: [],
    talentChannelMods: [],
    consumedEffects: [],
    counters: {},
    categoryHistory: [],
    copiedSkills: {},
  }
}

// 聚合常驻修正（效果区无 trigger 的 modify_stat / modify_channel 条目；数值已含层数缩放）
// 并把本场 modify_attribute 效果同步进实体运行时清单（见 syncAttributeMods）
export function recalcStats(c: Combatant): void {
  const s = zeroStats()
  const bag = zeroChannelBag()
  for (const inst of c.zone) {
    if (inst.trigger) continue
    if (inst.action === 'modify_stat' && inst.stat) {
      accumulateStat(s, inst.stat, effValue(inst))
    } else if (inst.action === 'modify_channel' && inst.channel) {
      accumulateChannelValue(bag, inst.channel, effValue(inst))
    }
  }
  c.stats = s
  c.channels = bag
  syncAttributeMods(c)
}

/** 把本场常驻 modify_attribute 效果同步进实体运行时清单（`char.attr_mods`）。
 *
 *  挂点：`recalcStats`——它已是"效果区一有变化就被调用"的唯一聚合点（挂载/合并/到期/复活/API 重算），
 *  且已在本函数里全量遍历效果区，故不新增钩子、不做"挂载注册/卸下注销"的配对逻辑（那种配对一旦漏一处
 *  就永久漏一条修正）。本函数同样是**全量推导 + 幂等**：实体清单里属于本场的内容恒等于效果区里的条目。
 *
 *  增量守门（关键）：先算"本场需要哪些修正"的签名，签名未变 → **完全不碰实体**（不删不写、不 bump
 *  属性缓存版本）。否则每次 recalcStats（每回合、每次无关效果挂载）都会重写清单，
 *  运行时清单就没必要做版本/剪除那套设计了。
 *
 *  幂等依据：签名由 (实例 id, 属性名, 数值三元组) 组成 → 同签名必然推出同清单内容，
 *  故"签名相同则跳过"不会漏更新；数值/层数/属性任一变化都会改变签名。
 */
function syncAttributeMods(c: Combatant): void {
  const entity = entitySystem.get('character', c.entityId)
  if (!entity) return
  // 去重键 = (id, attr)：同 id 同属性只留最后一条（清单本身按 (id, attr) 顶替，重复登记无意义）
  const want = new Map<string, RuntimeAttrMod>()
  for (const inst of c.zone) {
    if (inst.trigger) continue                                   // 相位条目无处落地（handler 已报 warning）
    if (inst.action !== 'modify_attribute' || !inst.attr) continue
    const v = effValue(inst)
    const id = `combat:${inst.id}`
    // 去重键 = (id, attr) 的 JSON 元组：id/属性名里若含分隔符（如 `|`）也不会把两条不同的修正
    // 塌成一条（用 `|` 裸拼时 `a|b`+`c` 与 `a`+`b|c` 同键 → 静默少一条修正）
    want.set(JSON.stringify([id, inst.attr]), {
      id, attr: inst.attr, flat: v.flat, percent: v.percent, set: v.set, source: 'combat',
    })
  }
  // 签名：按 key 排序后把 key 与数值绑在一起（两者分开排序会在顺序变化时错配）
  const sig = JSON.stringify(
    [...want.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([key, m]) => [key, m.flat ?? null, m.percent ?? null, m.set ?? null]),
  )
  if (c.attrModSig === sig) return
  c.attrModSig = sig
  // 先清本场旧条目（含已从效果区消失的），再按当前值登记：强度算式 = modStrength（core 唯一一份，
  // set ?? flat ?? percent ?? 0）——本处曾与 status-system 各写一遍且默认值分叉（2026-09-22 终审 Fix 4）
  removeRuntimeModsByPrefix(entity, 'combat:')
  for (const m of want.values()) {
    registerRuntimeMod(entity, m, modStrength(m, 0))
  }
}

export function getSkillLevel(actorId: string, skillId: string): number {
  const char = entitySystem.get('character', actorId) as any
  const own = char?.abilities?.[skillId]?.level
  if (typeof own === 'number') return own
  // 移花接木：本场复制来的技能没有写进实体，等级从战斗单位取
  return getCurrentCombat()?.combatants.get(actorId)?.copiedSkills?.[skillId] ?? 0
}

export async function writeBackCombatant(c: Combatant): Promise<void> {
  // hp/mp 回写——**只结算增量，且两端都在基础值域**（2026-09-23「快照-回写」型读-改-写清扫）。
  // 入场快照读的是**有效值**（气血−50 的减益必须真的让人以 50 点参战），而写回写的是**基础值**：
  // 直接把 c.hp 写回去 = 把入场时生效的临时修正烘进 base，且**逐场复利**
  // （探针：base 100 + {attr:'hp',flat:-50} → 入场 50 → 战后 raw 50；撤掉修正仍 50；第二场 raw 0）。
  // 增量式：raw 不动时净变化为 0；打过多少伤害/回过多少血，基础值才动多少。
  // 因此顺序必须"读 raw → 加增量 → 写 raw"，与同一函数里 mp_max 的处理同一模式。
  try {
    const rawHp = bindingResolver.getRaw(c.entityId, 'hp')
    if (typeof rawHp === 'number') {
      // 死亡照旧持久：c.hp = 0 → 增量 = −initialHp → base 归零（正修正下超杀被 Math.max(0,…) 夹到 0）。
      // 负修正（初始 50 / base 100）下 base 落到 100−50 = 50：那只等于"本次真的掉了 50 点"，
      // 修正期间有效值仍是 0（仍死）；修正撤除后以 50 点复起——修正本身从不沉淀进 base（正是本类缺陷）。
      bindingResolver.set(c.entityId, 'hp', Math.max(0, rawHp + (c.hp - c.initialHp)))
    }
    const rawMp = bindingResolver.getRaw(c.entityId, 'mp')
    if (typeof rawMp === 'number') {
      // 上限判据用**基础值域**的 mp_max：用战斗内 c.maxMp（可能含 `mp_max` 临时修正）判上限，
      // 等于让该修正经 clamp 沉淀进 base——base mp 50 + `mp_max −30` 的减益、战斗中掉 10 点内力的
      // 例子里，`min(c.maxMp=20, 50−10) = 20` 会把 −30 的修正烘成 base 的 30 点损失（本类缺陷的
      // 同一形态）。故 clamp 也锁在基础值域：`min(raw mp_max, raw + Δ)`。
      // 代价（已知、可接受）：`mp_max +N` 正修正期间战斗内回蓝超过 base 上限的部分不回写
      // （宁少写 ≤N 点，不让临时修正沉淀）；无修正时 c.maxMp === base mp_max，本分支与原行为等价。
      // mp_max 未绑定 → 退回 c.maxMp（= 入场 mp 快照，与原 `Math.min(c.maxMp, c.mp)` 的兜底一致）。
      const rawMax = bindingResolver.getRaw(c.entityId, 'mp_max')
      const cap = typeof rawMax === 'number' && rawMax > 0 ? rawMax : c.maxMp
      // 顺序后果（2026-09-23 记录，非行为变更）：本回写在下方 `absorbedMaxMp` 永久吸收**之前**执行，
      // 故同一场战斗里吸到的内力上限不参与这次钳制 —— 回蓝可能被**旧的**基础上限截断（吸收在回写之后
      // 才落账，下一场战斗才吃到新上限）。
      bindingResolver.set(c.entityId, 'mp', Math.max(0, Math.min(cap, rawMp + (c.mp - c.initialMp))))
    }
  } catch (err) {
    errorReporter.reportDedup(`combat-writeback:${c.entityId}`, {
      source: 'combat-base', severity: 'warning',
      message: `战斗结束回写失败（${getCharName(c.entityId)}）：${err instanceof Error ? err.message : String(err)}`,
      suggestion: '检查 bindings.toml 是否绑定了 hp/mp',
    })
  }
  // permanent 吸收（内力上限）：实体 mp_max 累加（负数 = 被吸收流失）
  if (c.absorbedMaxMp !== 0) {
    try {
      // mp_max 本身就是「上限」，此处无上限可判；但读必须是**基础值**——
      // 读有效值再加会把修正烘焙进 base 并反复叠加（2026-09-22 属性有效值层清扫）
      const cur = bindingResolver.getRaw(c.entityId, 'mp_max')
      if (typeof cur === 'number') {
        bindingResolver.set(c.entityId, 'mp_max', Math.max(0, cur + c.absorbedMaxMp))
      } else {
        errorReporter.reportDedup(`combat-absorb:${c.entityId}`, {
          source: 'combat-base', severity: 'warning',
          message: `${getCharName(c.entityId)} 的永久吸收（+${c.absorbedMaxMp} 内力上限）无法回写：mp_max 未绑定`,
          suggestion: '在 bindings.toml 为 combat-base 绑定 mp_max（如 内力上限）',
        })
      }
    } catch (err) {
      errorReporter.report({
        source: 'combat-base', severity: 'warning',
        message: `永久吸收回写失败：${err instanceof Error ? err.message : String(err)}`,
      })
    }
  }
  await eventBus.emit('character:changed', { id: c.entityId })
}
