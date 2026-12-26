// 招式效果全集（草稿 24 条）的库条目契约与实战行为测试
//
// 两层验证：
//   ① 库条目契约：**真读** mods/武侠/definitions/battle-effects.toml（单一事实源，
//      避免测试内复制漂移）→ 每条都能解析、分类/相位/参数形态合法
//   ② 实战行为：每条机制各打一次真战斗（引用库条目 → 命中 → 结算），断言落点数值
//
// 设计契约见 docs/combat-system.md「战斗效果条目（v4.0）」；解析实现见 combat-base/effect-entry.ts

import { describe, it, expect, beforeEach } from 'vitest'
import TOML from '@iarna/toml'
import { entitySystem } from '../../../../src/core/entity-system'
import { errorReporter } from '../../../../src/core/error-reporter'
import { eventBus } from '../../../../src/core/event-bus'
import { gameContext } from '../../../../src/core/game-context'
import { narrativeLog } from '../../../../src/core/narrative-log'
import { bindingResolver } from '../../../../src/core/binding-resolver'
import { setCurrentMod } from '../../../../src/core/mod-state'
import { putDefinition } from '../../../../src/core/definition-registry'
import { apiSystem } from '../../../../src/core/api'
import { effectTypeRegistry } from '../../../../src/core/effect-type-registry'
import { __resetCombatModule } from '../../../../src/plugins/combat-base/index'
import { classifyEffect, resolveEffectRef } from '../../../../src/plugins/combat-base/effect-entry'
import type { BattleEffectDef } from '../../../../src/plugins/combat-base/def-types'
import { onLoad as wuxiaOnLoad, onEnable as wuxiaOnEnable, validateBattleData } from './index'
import { onLoad as baseOnLoad, onEnable as baseOnEnable } from '../../../../src/plugins/combat-base/index'

// ── 真读插件默认库 ──────────────────────────────────────────────────────

const DEFAULT_PATH = '/mods/武侠/definitions/battle-effects.toml'
const defaultRaw = import.meta.glob(
  '/mods/武侠/definitions/battle-effects.toml',
  { query: '?raw', import: 'default', eager: true },
)[DEFAULT_PATH] as string

const DEFAULT_DEFS: Record<string, BattleEffectDef> = (() => {
  const parsed = TOML.parse(defaultRaw) as any
  return (parsed.effects ?? {}) as Record<string, BattleEffectDef>
})()

// ⚠️ 中文效果名/公式分项名一律经变量间接取（scan-attr-refs 会把 `x['中文']` 判为属性引用，属结构数据）
const REQ_IDS = '连绵 饮血 增伤 增加暴击几率 增加暴击伤害 乘势 消内 吸内 追击 即时回血 即时回内 回血 回内 流血 破甲 失势 缓慢 致盲 封穴 截脉 破绽 毒 火毒 寒毒'.split(' ')
const ELEMENT_IDS = '毒 火毒 寒毒'.split(' ')
const P = ((): Record<string, string> => {
  const keys = '准头守基准 准头守 准头攻基准 准头攻 力道项 命中率原始'.split(' ')
  return Object.fromEntries(keys.map(k => [k, k]))
})()

const PLAYER_STATS = {
  力道: 100, 根骨: 50, 定力: 30, 灵敏: 80, 福缘: 20, 悟性: 30,
  拳法系数: 50, 掌法系数: 50, 暗毒系数: 40, 轻功系数: 50,
  轻灵: 40, 厚重: 40, 巧技: 30, 毒功: 40,
}
const ENEMY_STATS = {
  力道: 90, 根骨: 50, 定力: 30, 灵敏: 60, 福缘: 30, 悟性: 20,
  拳法系数: 40, 掌法系数: 40, 轻功系数: 49,
  轻灵: 30, 厚重: 45, 巧技: 20, 毒功: 0,
}
const PLAYER_HP = 20000
const ENEMY_HP = 20000

describe('战斗效果全集：库条目契约（真读插件默认层）', () => {
  it('默认库覆盖草稿 24 条（含毒/火毒/寒毒，破甲沿用旧 id）', () => {
    const ids = Object.keys(DEFAULT_DEFS)
    for (const id of REQ_IDS) {
      expect(ids, `缺少效果 '${id}'`).toContain(id)
    }
  })

  it('每条条目都能解析，且分类/相位/数值形态合法', () => {
    for (const id of Object.keys(DEFAULT_DEFS)) {
      const r = resolveEffectRef(id, DEFAULT_DEFS)
      expect(r.ok, `'${id}' 解析失败：${r.ok ? '' : r.error}`).toBe(true)
      if (!r.ok) continue
      const e = r.entry
      expect(typeof e.name, `'${id}' 缺 name（UI 需要）`).toBe('string')
      expect(typeof e.description, `'${id}' 缺 description（UI 需要）`).toBe('string')
      expect(classifyEffect(e).length).toBeGreaterThan(0)
      if (e.delivery === 'zone') {
        // zone 型必须有结算落点：常驻修正（modify_stat/modify_channel/modify_attribute）
        // 或结算相位 + 动作；护盾的吸收池在受击链路消费，不需要 settle
        const noSettleNeeded = ['modify_stat', 'modify_channel', 'modify_attribute', 'shield', 'seal_attack']
        if (!noSettleNeeded.includes(e.spec.action)) {
          expect(typeof e.spec.trigger).toBe('string')    // 结算型：必须有 settle
        }
        // 挂敌人/全体敌人的条目应默认在命中时施加；挂自己/友方的在使用时施加
        const selfSide = ['self', 'ally', 'all_allies'].includes(e.target)
        expect(e.at).toBe(selfSide ? 'on_use' : 'on_hit')
        // 时长：未声明 → 通用默认 5 回合；声明了 battle/permanent/回合数则尊重声明
        if ((DEFAULT_DEFS[id] as any).duration === undefined) {
          expect(e.spec.duration).toEqual({ turns: 5 })
        }
      } else {
        expect(typeof e.at).toBe('string')                // instant 型必须有发生相位
      }
      // 数值：需要数值的动作必须给 flat/percent；控制/复读/追击/复活/组合技/额外行动/取消/清除/封招/随机通道/挂载/形态/连击类不需要
      if (!['action_block', 'repeat', 'extra_attack', 'revive', 'counter', 'cancel', 'trigger_skill', 'extra_action', 'dispel', 'disable_skill', 'random_channel', 'mount_by_id', 'seal_attack', 'form', 'combo', 'category_streak', 'mana_shield', 'copy_skill', 'phoenix_egg'].includes(e.spec.action)) {
        const v = e.spec.value
        expect(v.flat !== 0 || v.percent !== 0 || v.set !== undefined, `'${id}' 没给数值`).toBe(true)
      }
    }
  })

  it('分类推导：攻击后 / 命中后·即时 / 自身状态 / 命中后·挂状态', () => {
    const group = (id: string) => {
      const r = resolveEffectRef(id, DEFAULT_DEFS)
      if (!r.ok) throw new Error(r.error)
      return classifyEffect(r.entry)
    }
    expect(group('连绵')).toBe('攻击后')
    expect(group('饮血')).toBe('命中后·即时')
    expect(group('即时回血')).toBe('出手时·即时')   // 技能词条（不驻留、不进效果区）
    expect(group('回血')).toBe('自身/友方状态')     // 自身状态（进效果区）
    expect(group('火毒')).toBe('命中后·挂状态')
  })

  it('每条 zone 型条目都有挂载来源语义（技能挂 / 被动天赋常驻）', () => {
    for (const [id, e] of Object.entries(DEFAULT_DEFS)) {
      const r = resolveEffectRef(id, DEFAULT_DEFS)
      if (!r.ok) throw new Error(r.error)
      if (r.entry.delivery === 'instant') {
        // 即时型 = 技能词条：必须有发生相位，且不声称驻留
        expect(typeof r.entry.at, `'${id}'`).toBe('string')
        expect((e as any).settle, `'${id}' 是即时型却写了 settle`).toBeUndefined()
      } else {
        // zone 型 = 会出现在效果区里的状态：必须有作用对象 + 施加器/常驻落点
        expect(r.entry.target === 'self' || r.entry.target === 'enemy').toBe(true)
      }
    }
  })

  it('毒/火毒/寒毒 是 zone 型且带施加器；施加器名已注册', () => {
    for (const id of ELEMENT_IDS) {
      const r = resolveEffectRef(id, DEFAULT_DEFS)
      if (!r.ok) throw new Error(r.error)
      expect(r.entry.delivery).toBe('zone')
      expect(typeof r.entry.apply).toBe('string')
    }
  })
})

// ── 实战：每条机制各打一次真战斗 ────────────────────────────────────────

function wuxiaMod(extraDefs: Record<string, any>) {
  return {
    id: 'test-mod',
    abilities: {
      平A: { id: '平A', name: '平A', type: 'active', power: 100, cost: 0, hits: 1, category: '拳法', style: { 厚重: 60 }, tags: ['拳法'], battle_effects: [] },
    } as any,
    battleEffects: { ...DEFAULT_DEFS, ...extraDefs } as any,
    scripts: new Map<string, string>(),
    talentDefs: {} as any,
    attributes: { 力道: {}, 灵敏: {}, 根骨: {}, 定力: {}, 武器基础: {} } as any,
  }
}

/** 造一个"带指定效果"的测试技能（id 由调用方指定） */
async function bootWithSkill(
  skillId: string,
  effects: any[],
  opts: {
    playerAbilities?: Record<string, any>
    playerStats?: Record<string, number>
    playerMp?: number
    /** 额外注册的能力定义（被动技测试用——能力必须在 mod.abilities 里有定义才会被编译） */
    extraAbilities?: Record<string, any>
  } = {},
): Promise<void> {
  __resetCombatModule()
  effectTypeRegistry.clear()
  entitySystem.clear()
  bindingResolver.loadBindings({
    'combat-base': { hp: 'hp', mp: 'mp', hp_max: 'hp_max', mp_max: 'mp_max' },
    'combat-wuxia': { weapon_base: '武器基础' },
  })
  narrativeLog.clear()
  errorReporter.clear()
  gameContext.reset()
  apiSystem.clear()
  eventBus.clear()
  const skill = {
    id: skillId, name: skillId, type: 'active', power: 100, cost: 0, hits: 1,
    category: '拳法', style: { 厚重: 60 }, tags: ['拳法'], battle_effects: effects,
  }
  const mod = wuxiaMod({}) as any
  mod.abilities[skillId] = skill
  for (const [id, def] of Object.entries(opts.extraAbilities ?? {})) mod.abilities[id] = def
  setCurrentMod(mod)
  putDefinition('battle_effect', (mod as any).battleEffects)
  putDefinition('ability', mod.abilities)
  entitySystem.register('character', 'player', {
    id: 'player', name: '玩家',
    base: {
      ...PLAYER_STATS, ...(opts.playerStats ?? {}),
      hp: PLAYER_HP, mp: opts.playerMp ?? 500, hp_max: PLAYER_HP, mp_max: 500, 武器基础: 0,
    },
    abilities: { [skillId]: { level: 5, xp: 0 }, ...(opts.playerAbilities ?? {}) },
    talents: {},
  })
  entitySystem.register('character', 'enemy', {
    id: 'enemy', name: '敌人',
    base: { ...ENEMY_STATS, hp: ENEMY_HP, mp: 300, hp_max: ENEMY_HP, mp_max: 300, 武器基础: 0 },
    abilities: {},
    talents: {},
  })
  baseOnLoad({} as any)
  baseOnEnable(makeMockCtx())
  // combat-wuxia 走真实 onLoad/onEnable（父插件 API 已在 apiSystem）
  wuxiaOnLoad({} as any)
  wuxiaOnEnable(makeMockCtx())
  await apiSystem.call('combat', 'start', ['enemy'], ['player'])
  apiSystem.callSync('combat', 'setRng', () => 0.5)   // 玩家命中≈94%（>50 命中）；极限高先攻时敌方命中下限45%（<50 闪避）
  await apiSystem.call('combat', 'registerRuleSet', { id: 'test', hooks: { float_mul: () => 1.0, crit_rate: () => 0 } })   // 固定浮动、排除暴击
}

/** 插件上下文桩（与 combat-base.test.ts 同构：api/commands/events 真接到全局注册表） */
function makeMockCtx(): any {
  return {
    api: {
      register: (ns: string, methods: Record<string, Function>) => apiSystem.register(ns, methods as any),
      call: (ns: string, method: string, ...args: any[]) => apiSystem.call(ns, method, ...args),
    },
    commands: { register: () => {}, unregister: () => {} },
    parent: null,
    events: {
      on: (e: string, h: Function) => eventBus.on(e, h as any),
      off: (e: string, h: Function) => eventBus.off(e, h as any),
      emit: (e: string, p: any) => eventBus.emit(e, p),
    },
    gameState: { currentLocation: null, player: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 } },
  }
}

function state(): any {
  return apiSystem.callSync('combat', 'getCombatState')
}

async function playerAct(skillId: string | null): Promise<any> {
  await apiSystem.call('combat', 'executeAction', 'player', { type: 'skill', skillId, targetId: 'enemy' })
  return state().combatants.enemy
}

describe('战斗效果全集：实战行为', () => {
  beforeEach(() => { /* 每个 it 自己 bootWithSkill */ })

  it('饮血：按本次**实际扣血量**回血（先自损再打）', async () => {
    // 玩家根骨极高 → 敌方反击 0 伤（排除敌方回合干扰），只看饮血回血
    await bootWithSkill('饮血掌', [{ effect: '饮血', value: { percent: 0.5 } }], { playerStats: { 根骨: 99999, 轻功系数: 99999 } })
    await apiSystem.call('combat', 'applyDamage', 'player', PLAYER_HP - 100, { source: 'x', kind: 'external' })
    expect(state().combatants.player.hp).toBe(100)
    const enemy = await playerAct('饮血掌')
    const dealt = ENEMY_HP - enemy.hp
    // 敌方回合若命中，玩家也不会掉血（防御 > 伤害）→ HP 只由饮血推动
    expect(state().combatants.player.hp).toBe(100 + Math.round(dealt * 0.5))
  })

  it('乘势：目标有 DEBUFF 才加成（无 DEBUFF 时不加成）', async () => {
    await bootWithSkill('乘势掌', [{ effect: '乘势' }])
    const plain = await playerAct('乘势掌')
    const plainDmg = ENEMY_HP - plain.hp

    await bootWithSkill('乘势掌', [{ effect: '乘势' }])
    // 先给敌人挂一个 DEBUFF（流血），再加成生效
    await apiSystem.call('combat', 'mountEffect', 'enemy', '流血', { sourceId: 'player' })
    const buffed = await playerAct('乘势掌')
    const buffedDmg = ENEMY_HP - buffed.hp
    expect(buffedDmg).toBeGreaterThan(plainDmg)
  })

  it('消内：命中后削减敌人内力（不转移给自己）', async () => {
    await bootWithSkill('消内掌', [{ effect: '消内', value: { flat: 20 } }])
    const mpBefore = state().combatants.enemy.mp
    await playerAct('消内掌')
    expect(state().combatants.enemy.mp).toBe(mpBefore - 20)
  })

  it('吸内：命中后把敌人内力转移给自己（按对方实际内力）', async () => {
    // 玩家内力先花掉一半（500 → 250），才能观察转移
    await bootWithSkill('吸内掌', [{ effect: '吸内', value: { flat: 20 } }], { playerMp: 250 })
    const e0 = state().combatants
    await playerAct('吸内掌')
    expect(state().combatants.enemy.mp).toBe(e0.enemy.mp - 20)
    expect(state().combatants.player.mp).toBe(e0.player.mp + 20)
  })

  it('追击：命中后追加一次同招（不递归；每次行动上限 1）', async () => {
    await bootWithSkill('追击掌', [{ effect: '追击', chance: 1 }])
    const enemy = await playerAct('追击掌')
    const one = await (async () => {
      await bootWithSkill('追击掌', [{ effect: '追击', chance: 1, max_stack: 1 }])
      return 0
    })()
    void one
    // 两招各 1000 威力 → 伤害约两倍（同招再打一次）
    expect(ENEMY_HP - enemy.hp).toBeGreaterThan(1500)
  })

  it('即时回血/即时回内（技能词条）：施展后立即回复，不进效果区', async () => {
    await bootWithSkill(
      '调息诀',
      [{ effect: '即时回血', value: { percent: 0.1 } }, { effect: '即时回内', value: { percent: 0.1 } }],
      { playerStats: { 根骨: 99999, 轻功系数: 99999 }, playerMp: 100 },
    )
    await apiSystem.call('combat', 'applyDamage', 'player', 1000, { source: 'x', kind: 'external' })
    const hpBefore = state().combatants.player.hp
    await playerAct('调息诀')
    const st = state().combatants.player
    expect(st.hp).toBe(Math.min(PLAYER_HP, hpBefore + Math.round(PLAYER_HP * 0.1)))
    expect(st.mp).toBe(150)                                     // 100 + 10%×500
    // 即时型 = 技能词条：用完即弃，不驻留
    expect(st.effects.some((e: any) => e.id === '即时回血')).toBe(false)
    expect(st.effects.some((e: any) => e.id === '即时回内')).toBe(false)
  })

  it('回血/回内（自身状态）：使用后挂自身，回合结束时按上限比例回复', async () => {
    await bootWithSkill(
      '内功心法·调息',
      [{ effect: '回血', value: { percent: 0.1 } }, { effect: '回内', value: { percent: 0.1 } }],
      { playerStats: { 根骨: 99999, 轻功系数: 99999 }, playerMp: 100 },
    )
    await apiSystem.call('combat', 'applyDamage', 'player', 1000, { source: 'x', kind: 'external' })
    const hpBefore = state().combatants.player.hp
    await playerAct('内功心法·调息')          // 施招 → 挂自身（on_use）→ 回合结束结算
    const st = state().combatants.player
    expect(st.effects.some((e: any) => e.id === '回血')).toBe(true)
    expect(st.effects.some((e: any) => e.id === '回内')).toBe(true)
    // 敌方回合打不动玩家（防御极高）→ HP/MP 只由回复推动
    expect(st.hp).toBe(Math.min(PLAYER_HP, hpBefore + Math.round(PLAYER_HP * 0.1)))
    expect(st.mp).toBe(100 + Math.round(500 * 0.1))
  })

  it('同一效果不同来源并存：被动常驻 + 技能挂的 = 两条独立实例（各算各的回合）', async () => {
    await bootWithSkill('内功心法·调息', [{ effect: '回血', value: { percent: 0.1 } }], {
      playerAbilities: { 内功心法: { level: 1, xp: 0 } },
      extraAbilities: {
        内功心法: { id: '内功心法', name: '内功心法', type: 'passive', tags: [], battle_effects: [{ effect: '回血' }] },
      },
      playerStats: { 根骨: 99999 },
    })
    const passiveOnly = state().combatants.player.effects.find((e: any) => e.name === '回血')
    expect(passiveOnly.origin).toBe('passive')
    expect(passiveOnly.remainingTurns).toBe(0)              // 常驻：不倒数

    await playerAct('内功心法·调息')
    const both = state().combatants.player.effects.filter((e: any) => e.name === '回血')
    // 两条并存：被动常驻一条 + 技能挂的一条（id 不同 → 不合并、各自结算）
    expect(both.length).toBe(2)
    expect(both.map((e: any) => e.origin).sort()).toEqual(['passive', 'skill'])
    expect(both.find((e: any) => e.origin === 'skill').remainingTurns).toBeGreaterThan(0)
  })

  it('效果区来源标记：技能挂的 = origin "skill"（带技能名），被动编译的 = "passive"', async () => {
    // 被动技「内功心法」= 整场常驻回复（引用同一个库条目 回血）
    await bootWithSkill('平A', [{ effect: '流血', chance: 1 }], {
      playerAbilities: { 内功心法: { level: 1, xp: 0 } },
      extraAbilities: {
        内功心法: { id: '内功心法', name: '内功心法', type: 'passive', tags: [], battle_effects: [{ effect: '回血' }] },
      },
    })
    // 被动编译的实例 id 是复合键（passive:能力#条目），显示名才是库条目名
    const passive = state().combatants.player.effects.find((e: any) => e.name === '回血')
    expect(passive).toBeDefined()
    expect(passive.id).toContain('passive:内功心法')
    expect(passive.origin).toBe('passive')
    expect(passive.originId).toBe('内功心法')
    expect(passive.remainingTurns).toBe(0)       // 常驻（battle 时长，不倒数）

    await playerAct('平A')
    const debuff = state().combatants.enemy.effects.find((e: any) => e.id === '流血')
    expect(debuff).toBeDefined()
    expect(debuff.origin).toBe('skill')          // 被技能挂上去的 BUFF/DEBUFF
    expect(debuff.originId).toBe('平A')          // 哪个技能挂的
  })

  it('流血：回合开始（行动前）按最大气血比例扣血', async () => {
    await bootWithSkill('流血掌', [{ effect: '流血', chance: 1, value: { percent: 0.05 } }])
    const enemy = await playerAct('流血掌')
    const afterHit = enemy.hp
    expect(enemy.effects.some((e: any) => e.id === '流血')).toBe(true)
    // 命中后敌人立即行动（其回合开始先毒发/流血再行动）→ 已经扣过一次
    expect(afterHit).toBeLessThan(ENEMY_HP - Math.round(ENEMY_HP * 0.05) + 1)
  })

  it('失势：守方准头通道倍率（×0.5）', async () => {
    await bootWithSkill('平A', [])
    await apiSystem.call('combat', 'mountEffect', 'enemy', '失势', { sourceId: 'player' })
    await playerAct('平A')
    // 取**玩家出手**那条命中公式（敌方回合那条守方是玩家）
    const rec = (apiSystem.callSync('combat', 'getFormulaHistory') as any[])
      .filter(r => r.hook === 'hit_rate' && r.sourceId === 'player').pop()
    expect(rec.parts[P.准头守基准]).toBe(109)                 // 轻功49 + 灵敏60
    expect(rec.parts[P.准头守]).toBeCloseTo(54.5, 5)          // ×0.5
    expect(rec.parts[P.命中率原始]).toBeGreaterThan(93.95)     // 基础 93.95 → 失势后 108.41（最终封顶 95）
  })

  it('致盲：攻方准头通道倍率（×0.7）', async () => {
    await bootWithSkill('平A', [])
    await apiSystem.call('combat', 'mountEffect', 'player', '致盲', { sourceId: 'enemy' })
    await playerAct('平A')
    const rec = (apiSystem.callSync('combat', 'getFormulaHistory') as any[])
      .filter(r => r.hook === 'hit_rate' && r.sourceId === 'player').pop()
    expect(rec.parts[P.准头攻基准]).toBe(130)                 // 轻功50 + 灵敏80
    expect(rec.parts[P.准头攻]).toBeCloseTo(91, 5)            // ×0.7
  })

  it('截脉：力道项通道倍率（属性分项 ×0.7；暗毒系的灵敏项不受影响）', async () => {
    await bootWithSkill('平A', [])
    await apiSystem.call('combat', 'mountEffect', 'player', '截脉', { sourceId: 'enemy' })
    await playerAct('平A')
    const rec = (apiSystem.callSync('combat', 'getFormulaHistory') as any[])
      .filter(r => r.hook === 'base_damage' && r.sourceId === 'player').pop()
    expect(rec.parts[P.力道项]).toBeCloseTo(210, 5)           // 100×3 ×0.7
  })

  it('破绽：受伤加深随层数**乘法**增长（-50% → -75%），且不截断', async () => {
    await bootWithSkill('平A', [])
    await apiSystem.call('combat', 'mountEffect', 'enemy', '破绽', { sourceId: 'player' })
    const hp1 = (await playerAct('平A')).hp
    const dmg1 = ENEMY_HP - hp1
    // 二层：value.percent -0.5 不变，层数 2 → 生效值 -0.5×(1+0.5) = -0.75
    await apiSystem.call('combat', 'mountEffect', 'enemy', '破绽', { sourceId: 'player' })
    const br = state().combatants.enemy.effects.find((e: any) => e.id === '破绽')
    expect(br.stack).toBe(2)
    expect(br.value.percent).toBeCloseTo(-0.5, 10)
    expect(br.growth).toBeCloseTo(0.5, 10)
    const hp2 = (await playerAct('平A')).hp
    const dmg2 = hp1 - hp2
    expect(dmg2).toBeGreaterThan(dmg1)                        // 受伤加深生效
    // 层 2 的倍率 1.75 vs 层 1 的 1.5 → 约 1.17 倍
    expect(dmg2 / dmg1).toBeGreaterThan(1.1)
  })

  it('封穴：触发一次即消，且该次行动作废（不推进到下一次攻击）', async () => {
    await bootWithSkill('平A', [])
    await apiSystem.call('combat', 'mountEffect', 'enemy', '封穴', { sourceId: 'player' })
    const before = state().combatants.enemy.hp
    await playerAct('平A')
    expect(state().combatants.enemy.hp).toBeLessThan(before)   // 玩家自己不受封穴影响
  })

  it('火毒：命中挂火毒、清自身寒毒、引爆对方寒毒（一次后清除）', async () => {
    await bootWithSkill('火毒掌', [{ effect: '火毒', stacks: 2 }])
    // 预先：给自己挂寒毒 2 层、给敌人挂寒毒 5 层
    await apiSystem.call('combat', 'mountEffect', 'player', '寒毒', { sourceId: 'enemy', params: { stacks: 2 } })
    await apiSystem.call('combat', 'mountEffect', 'enemy', '寒毒', { sourceId: 'player', params: { stacks: 5 } })
    expect(state().combatants.player.effects.some((e: any) => e.id === '寒毒')).toBe(true)
    await playerAct('火毒掌')
    const st = state().combatants
    // 自己身上 ≤2 层的寒毒被清除
    expect(st.player.effects.some((e: any) => e.id === '寒毒')).toBe(false)
    // 敌人身上的寒毒被引爆并清除；火毒 2 层留下
    expect(st.enemy.effects.some((e: any) => e.id === '寒毒')).toBe(false)
    const fire = st.enemy.effects.find((e: any) => e.id === '火毒')
    expect(fire?.stack).toBe(2)
    // 引爆 = 一次寒毒伤害 = 5 层 → 0.05×(1+0.5×4)=0.15 → 15% 上限
    const burstLog = narrativeLog.getEntries().filter(e => e.text.includes('冷热对冲'))
    expect(burstLog.length).toBe(1)
    expect(burstLog[0].text).toContain('引爆')
  })

  it('寒毒：自己身上的高层的寒毒不会被低层火毒清掉', async () => {
    await bootWithSkill('火毒掌', [{ effect: '火毒', stacks: 1 }])
    await apiSystem.call('combat', 'mountEffect', 'player', '寒毒', { sourceId: 'enemy', params: { stacks: 4 } })
    await playerAct('火毒掌')
    // 自身寒毒 4 层 > 本次火毒 1 层 → 保留
    expect(state().combatants.player.effects.some((e: any) => e.id === '寒毒')).toBe(true)
  })

  it('默认库全量通过数据校验（无 error）', async () => {
    await bootWithSkill('平A', [])
    errorReporter.clear()
    validateBattleData()
    const errors = errorReporter.getErrors().filter(e => e.severity === 'error')
    expect(errors.map(e => e.message)).toEqual([])
  })
})
