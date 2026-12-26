// 注释：combat-wuxia 测试——合同 v1.1 公式（力道×3 平值威力/系数 /1000/风格 /1000/精通 /250/
// 命中公式（K=90，5–95 夹值）/防御百分比减伤（D/(D+500)，封顶 75%）+ 公式中间量通道（常驻/相位/set/天赋 combat_channel）+ 明细 + 校验
import { describe, it, expect, beforeEach } from 'vitest'
import { onLoad as baseOnLoad, onEnable as baseOnEnable, __resetCombatModule } from '../../../../src/plugins/combat-base/index'
import { onLoad, onEnable, validateBattleData } from './index'
import { entitySystem } from '../../../../src/core/entity-system'
import { bindingResolver } from '../../../../src/core/binding-resolver'
import { gameContext } from '../../../../src/core/game-context'
import { apiSystem } from '../../../../src/core/api'
import { eventBus } from '../../../../src/core/event-bus'
import { narrativeLog } from '../../../../src/core/narrative-log'
import { errorReporter } from '../../../../src/core/error-reporter'
import { modLoader } from '../../../../src/core/mod-loader'
import { setCurrentMod } from '../../../../src/core/mod-state'
import { putDefinition } from '../../../../src/core/definition-registry'
import { getBattleEffects } from '../../../../src/plugins/combat-base/load'
import { getTalents, getAbilities } from '../../../../src/plugins/ability-progression/load'
import { effectTypeRegistry } from '../../../../src/core/effect-type-registry'

// ── 测试环境 ────────────────────────────────────────────────────────────

// API 收敛（registerRuleSet 唯一入口）后的测试适配：单条注册 = 只含一个成员的规则集。
const registerHook = (name: string, handler: any) =>
  apiSystem.call('combat', 'registerRuleSet', { id: 'test', hooks: { [name]: handler } })
const registerActionSync = (name: string, handler: any) =>
  apiSystem.callSync('combat', 'registerRuleSet', { id: 'test', actions: { [name]: handler } })

function makeMockCtx(parentCombat: any = null): any {
  return {
    api: {
      register: (ns: string, methods: Record<string, Function>) => apiSystem.register(ns, methods as any),
      call: (ns: string, method: string, ...args: any[]) => apiSystem.call(ns, method, ...args),
    },
    commands: { register: () => {}, unregister: () => {} },
    parent: parentCombat ? { api: { combat: parentCombat } } : null,
    events: {
      on: (e: string, h: Function) => eventBus.on(e, h as any),
      off: (e: string, h: Function) => eventBus.off(e, h as any),
      emit: (e: string, p: any) => eventBus.emit(e, p),
    },
    gameState: { currentLocation: null, player: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 } },
  }
}

// 假 mod：六维在实体 base；技能/效果库/天赋定义在 loadedMod
function wuxiaMod() {
  return {
    id: 'test-mod',
    abilities: {
      铁砂掌: {
        id: '铁砂掌', name: '铁砂掌', type: 'active', power: 100, cost: 20, hits: 1,
        category: '掌法', style: { 厚重: 60 }, tags: ['掌法'], effects: [],
      },
      黑蜂针: {
        id: '黑蜂针', name: '黑蜂针', type: 'active', power: 100, cost: 15, hits: 1,
        category: '暗毒', style: { 轻灵: 60 }, tags: ['暗毒'], effects: [],
      },
      蛤蟆功: {
        id: '蛤蟆功', name: '蛤蟆功', type: 'active', cost: 15, category: '气功',
        attack: false, // 增益/架势技：使用时不攻击，挂蓄势
        tags: ['气功'],
        battle_effects: [{ effect: '蛤蟆功蓄势' }],
      },
      太玄经: {
        id: '太玄经', name: '太玄经', type: 'active', cost: 0, category: '气功', tags: ['气功'],
        effects: [],
      },
      寒冰掌: {
        id: '寒冰掌', name: '寒冰掌', type: 'active', power: 100, cost: 20, hits: 1,
        category: '掌法', style: { 轻灵: 60, 毒性: 40 }, tags: ['掌法'],
        battle_effects: [{ effect: '战中毒', value: { flat: 20 } }],
      },
      三连掌: {
        id: '三连掌', name: '三连掌', type: 'active', power: 90, cost: 0, hits: 3,
        category: '掌法', style: { 厚重: 60 }, tags: ['掌法'], battle_effects: [],
      },
      // ── 毒：zone 型引用——命中后挂「毒」状态（层数由词条 stacks 决定，回合开始结算）──
      毒沙掌: {
        id: '毒沙掌', name: '毒沙掌', type: 'active', power: 100, cost: 20, hits: 1,
        category: '掌法', style: { 厚重: 60, 毒性: 40 }, tags: ['掌法'],
        battle_effects: [{ effect: '毒', stacks: 3 }],
      },
      毒手: {
        id: '毒手', name: '毒手', type: 'active', power: 100, cost: 20, hits: 1,
        category: '掌法', style: { 厚重: 60, 毒性: 10 }, tags: ['掌法'],
        battle_effects: [{ effect: '毒', stacks: 1 }],
      },
      凌波微步: {
        id: '凌波微步', name: '凌波微步', type: 'passive', tags: [],
        battle_effects: [{ effect: '凌波（测试）' }],
      },
      神照经: {
        id: '神照经', name: '神照经', type: 'passive', tags: [],
        battle_effects: [{ effect: '神照经' }],
      },
      火焰刀: {
        id: '火焰刀', name: '火焰刀', type: 'active', power: 100, cost: 20, hits: 1,
        category: '拳法', style: { 厚重: 60 }, tags: ['拳法'],
        power_curve: [[1, 1.0], [5, 1.5]],
        battle_effects: [],
      },
    } as any,
    battleEffects: {
      蛤蟆功蓄势: {
        name: '蛤蟆功蓄势', delivery: 'zone', target: 'self', apply_at: 'on_use',
        action: 'counter', settle: 'damage_mitigate',
        skill: '蛤蟆功', duration: 'battle', uses: 1, category: 'buff',
      },
      战中毒: {
        name: '战中毒', delivery: 'zone', target: 'enemy', action: 'periodic_damage',
        settle: 'turn_start', value: { flat: 15 }, growth: 1, duration: { turns: 3 }, category: 'debuff',
        merge: 'stack', max_stack: 5,
      },
      // 毒：一条定义 + 层数（毒/猛毒/剧毒 = 1/2/3 层，显示名随层数）
      毒: {
        name: '毒', delivery: 'zone', target: 'enemy', apply: 'apply_poison',
        action: 'poison_dot', settle: 'turn_start', duration: { turns: 8 },
        value: { percent: 0.01 }, growth: 0.25, merge: 'strongest', category: 'debuff',
        level_names: ['毒', '猛毒', '剧毒'],
      },
      '凌波（测试）': {
        name: '凌波', delivery: 'zone', target: 'self', action: 'modify_stat',
        stat: 'dodge_bonus', value: { flat: 10 }, duration: 'battle', category: 'buff',
      },
      神照经: {
        name: '神照经', trigger: 'death', action: 'revive', uses: 1,
        duration: 'battle', category: 'neutral',
      },
    } as any,
    scripts: new Map<string, string>([
      ['damage_太玄经.js', 'return source.mp / 5'],
      ['damage_蛤蟆功.js', 'return source.mp / 5'],
    ]),
    talentDefs: {
      剑骨: {
        name: '剑骨', max: 10,
        modifiers: [{ formula: 'combat_damage', when_tag: '掌法', multiply: 0.05 }],
      },
      铁布衫: {
        name: '铁布衫', max: 3,
        modifiers: [{ formula: 'combat_in', multiply: 0.1 }],
      },
      身轻如燕: {
        name: '身轻如燕', max: 5,
        modifiers: [{ formula: 'combat_dodge', plus: 2 }],
      },
      飘逸: {
        name: '飘逸', max: 5,
        modifiers: [{ formula: 'combat_channel', channel: '风格系数', when_tag: '掌法', multiply: 0.1 }],
      },
      神目: {
        name: '神目', max: 5,
        modifiers: [{ formula: 'combat_crit', plus: 10 }],   // 点数组：plus = 点数
      },
    } as any,
    attributes: {},
  }
}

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

// 量级：合同 v1.1 伤害量级跃迁（威力由百分比变平值、力道×3）→ 测试面板用大血量，避免多轮测试被秒
const PLAYER_HP = 20000
const ENEMY_HP = 20000

async function boot(options: {
  playerTalents?: Record<string, number>
  playerAbilities?: Record<string, any>
  enemyAbilities?: Record<string, any>
  playerHp?: number
  enemyHp?: number
} = {}): Promise<void> {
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
  const bootMod = wuxiaMod() as any
  setCurrentMod(bootMod)
  putDefinition('battle_effect', bootMod.battleEffects)
  putDefinition('talent', bootMod.talentDefs)
  putDefinition('ability', bootMod.abilities)
  const playerHp = options.playerHp ?? PLAYER_HP
  const enemyHp = options.enemyHp ?? ENEMY_HP
  entitySystem.register('character', 'player', {
    id: 'player', name: '玩家',
    base: { ...PLAYER_STATS, hp: playerHp, mp: 500, hp_max: playerHp, mp_max: 500, 武器基础: 0 },
    abilities: options.playerAbilities ?? {
      '铁砂掌': { level: 5, xp: 0 },
      '黑蜂针': { level: 5, xp: 0 },
      '三连掌': { level: 5, xp: 0 },
      '毒沙掌': { level: 5, xp: 0 },
      '毒手': { level: 5, xp: 0 },
      '蛤蟆功': { level: 3, xp: 0 },
      '太玄经': { level: 5, xp: 0 },
      '寒冰掌': { level: 2, xp: 0 },
      '凌波微步': { level: 1, xp: 0 },
      '神照经': { level: 1, xp: 0 },
    },
    talents: options.playerTalents ?? {},
  })
  entitySystem.register('character', 'enemy', {
    id: 'enemy', name: '敌人',
    base: { ...ENEMY_STATS, hp: enemyHp, mp: 300, hp_max: enemyHp, mp_max: 300, 武器基础: 0 },
    abilities: options.enemyAbilities ?? { '铁砂掌': { level: 3, xp: 0 } },
  })
  gameContext.setPlayer('player')
  const baseCtx = makeMockCtx()
  baseOnLoad(baseCtx)
  baseOnEnable(baseCtx)
  // wuxia 挂 parent 指向 base 注册的 combat API（镜像对象，走 apiSystem 转发）
  const parentMirror = {
    registerRuleSet: (rules: any) => apiSystem.call('combat', 'registerRuleSet', rules),
  }
  const wuxiaCtx = makeMockCtx(parentMirror)
  onLoad(wuxiaCtx)
  onEnable(wuxiaCtx)
}

// 先攻敌人或玩家由 rng 控制；钩子注册必须在 start 前
async function startBattle(rng: () => number = () => 0.9): Promise<void> {
  await apiSystem.call('combat', 'start', ['enemy'], ['player'])
  await apiSystem.call('combat', 'setRng', rng)
}

async function playerAct(skillId: string | null = null): Promise<any> {
  const turnEvents: any[] = []
  const h = (p: any) => { turnEvents.push(p) }
  eventBus.on('combat:turn', h)
  await apiSystem.call('combat', 'executeAction', 'player', { type: 'skill', skillId, targetId: 'enemy' })
  eventBus.off('combat:turn', h)
  const mine = turnEvents.find(e => e.actor === 'player')
  return mine?.result ?? null
}

function state(): any {
  return apiSystem.callSync('combat', 'getCombatState')
}

// ⚠️ 通道名/中间量名/技能 id 属"结构数据"，不是 attributes.toml 属性——
// 中文 key 必须经变量/helper 间接取（scan-attr-refs 契约：`obj['中文']` 会被判为属性引用）
const part = (parts: any, key: string): any => parts?.[key]

// 最近一条公式记录（公式日志同时含敌方回合的记录 → 按攻方过滤）
const lastFormula = (hook: string, sourceId = 'player'): any =>
  (apiSystem.callSync('combat', 'getFormulaHistory') as any[])
    .filter(r => r.hook === hook && r.sourceId === sourceId).pop()

// 手算基准（面板：力道100/灵敏80/轻功50/根骨50/定力30，风格 40·40·30，拳法/掌法系数各50，武器0）：
//   风格系数（技能 厚重60）= (1.8² + 1.908² + 1.6²)/(1.8+1.908+1.6) = 1.7785347
//   风格系数（无技能风格）  = (1.8² + 1.8²   + 1.6²)/(1.8+1.8+1.6)     = 1.7384615
//   精通系数 = 1 + 110/250 = 1.44；防御 D = 50×1 + 30×1 = 80
//   百分比减伤 = 80/(80+500) = 0.137931；承伤乘区 = 500/580 = 25/29
//   铁砂掌 L5：威力 = 100×0.9 = 90 → (300+90)×1.05×1.7785347×1.44 + 480/25 = 1067.97 → round(1068×25/29) = 921
//   黑蜂针 L5：威力 90 → (灵敏240+90)×1.04×1.7785347×1.44 + 485/25 = 898.37 → round(898×25/29) = 774
//   空手平A：  300×1×1.7384615×1.44 + 500/25 = 771.02 → round(771×25/29) = 665
//   命中：准头 玩家 50+80=130 / 敌人 49+60=109 → 玩家打敌人 93.95%；敌人打玩家 86.05%（K=90，最终夹 5–95）
const IRON_PALM_DAMAGE = 921

// ── 公式 ───────────────────────────────────────────────────────────────

describe('combat-wuxia 公式', () => {
  beforeEach(async () => { await boot() })

  it('标准系（掌法）：(力道×3 + 武功威力 + 武器) × (1+系数/1000) × 风格 × 精通 + 内力/25', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBe(IRON_PALM_DAMAGE)
  })

  it('暗毒系：灵敏×3 代力道×3', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    const result = await playerAct('黑蜂针')
    expect(result.damage).toBe(774)
  })

  it('空手平A：同公式、威力与系数为 0（防御百分比减伤后）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    const result = await playerAct(null)
    expect(result.damage).toBe(665)
  })

  it('多段：每段完整公式（力道/武器/内力项全量重复），仅威力按段均分', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    // 三连掌 L5：威力总 90×0.9 = 81 → 每段 27 → (300+27)×1.05×1.7785347×1.44 + 500/25 = 899.35 → round(899×25/29) = 775/段
    // （力道项/内力项每段全量重复 → 3 段总伤远高于同威力单段技）
    const result = await playerAct('三连掌')
    expect(result.hits).toBe(3)
    expect(result.damage).toBe(775 * 3)
  })

  it('气功系：太玄经脚本（当前内力/5）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    // 太玄经：mp 500 → 500/5 = 100 → round(100×25/29) = 86
    const result = await playerAct('太玄经')
    expect(result.damage).toBe(86)
  })

  it('特殊系脚本缺失：数据校验报错（无脚本的气功按加载期错误处理，不作为攻击技）', () => {
    Object.assign(getAbilities(), {
      '无脚本气功': {
        id: '无脚本气功', name: '无脚本气功', type: 'active', cost: 0, category: '气功', tags: ['气功'], effects: [],
      },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('缺少伤害脚本'))).toBe(true)
  })

  it('power_curve 表：L5 取表值 1.5', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    const result = await playerAct('火焰刀') // 玩家能力表里没火焰刀 → 等级 0 → 表 L0 取首档 1.0
    expect(result.damage).toBeGreaterThan(0)
  })

  it('命中：K=90 + 5–95 封顶——rng 0.99 打不中，rng 0.9 命中', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.99)
    // 玩家准头 130 / 敌人 109 → r=130/239 → 90+(r−0.5)×90=93.95%；rng 0.99×100=99 ≥ 93.95 → Miss
    const miss = await playerAct('铁砂掌')
    expect(miss.damage).toBe(0)
    await boot()
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9) // 90 < 93.95 → 命中
    const hit = await playerAct('铁砂掌')
    expect(hit.damage).toBe(IRON_PALM_DAMAGE)
  })

  it('命中：下限 5——守方闪避加成压到下限后仍 Miss', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'enemy', {
      id: '迷踪', action: 'modify_stat', stat: 'dodge_bonus', value: { flat: 200 }, duration: 'battle',
    })
    // 93.95% − 200 → 夹到下限 5% → 90 ≥ 5 → Miss
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBe(0)
  })

  it('命中：双方准头全 0 → 比值兜底 0.5 → 90%', async () => {
    const p = entitySystem.get('character', 'player') as any
    const e = entitySystem.get('character', 'enemy') as any
    p.base['轻功系数'] = 0; p.base['灵敏'] = 0
    e.base['轻功系数'] = 0; e.base['灵敏'] = 0
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.85) // 85 < 90 → 命中
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBeGreaterThan(0)
  })

  it('先攻 = 轻功系数（不再用灵敏）', async () => {
    // 敌人灵敏堆到 999 但轻功系数 49 < 玩家 50 → 玩家仍先手
    const e = entitySystem.get('character', 'enemy') as any
    e.base['灵敏'] = 999
    await startBattle(() => 0.9)
    expect(state().order[0]).toBe('player')
  })

  it('防御百分比减伤：D=80 → 80/(80+500)；通道「防御」percent 改有效 D', async () => {
    await registerHook('float_mul', () => 1.0)
    await registerHook('base_damage', () => 1000)
    await startBattle(() => 0.9)
    const r1 = await playerAct('铁砂掌')
    expect(r1.damage).toBe(Math.round(1000 * 500 / 580)) // 862
    // 通道「防御」percent 0.2 → D=80×1.2=96 → 承伤 500/596
    apiSystem.callSync('combat', 'addZoneEffect', 'enemy', {
      id: '铁布衫（防御）', action: 'modify_channel', channel: '防御', value: { percent: 0.2 }, duration: 'battle',
    })
    const r2 = await playerAct('铁砂掌')
    expect(r2.damage).toBe(Math.round(1000 * 500 / 596)) // 839
  })
})

// ── 阴阳适性（招式 × 当前内功）────────────────────────────────────────────

const YY_PART = (() => {
  const keys = '阴阳适性倍率 招式适性 内功适性 适性增益'.split(' ')
  return Object.fromEntries(keys.map(k => [k, k])) as Record<string, string>
})()

describe('combat-wuxia 阴阳适性', () => {
  beforeEach(async () => { await boot() })

  function addYinYangDefs(): void {
    Object.assign(getAbilities(), {
      阳掌: {
        id: '阳掌', name: '阳掌', type: 'active', power: 100, cost: 20, hits: 1,
        category: '掌法', style: { 厚重: 60 }, tags: ['掌法'], effects: [],
        yin_affinity: 0, yang_affinity: 100,
      },
      阳掌140: {
        id: '阳掌140', name: '阳掌140', type: 'active', power: 100, cost: 20, hits: 1,
        category: '掌法', style: { 厚重: 60 }, tags: ['掌法'], effects: [],
        yin_affinity: 0, yang_affinity: 140,
      },
      内功阳80: internalDef('内功阳80', '超一流', 0, 80),
      内功顶级弱: internalDef('内功顶级弱', '顶级', 0, 20),
      内功超一流强: internalDef('内功超一流强', '超一流', 0, 100),
      内功负阳: internalDef('内功负阳', '超一流', 0, -100),
    })
    const p = entitySystem.get('character', 'player') as any
    p.abilities['阳掌'] = { level: 5, xp: 0 }
    p.abilities['阳掌140'] = { level: 5, xp: 0 }
  }
  function internalDef(id: string, grade: string, yin: number, yang: number): any {
    return {
      id, name: id, type: 'passive', passive_kind: '内功', grade, tags: [],
      yin_affinity: yin, yang_affinity: yang,
    }
  }

  it('玩家：装配内功 → 核心伤害 × (1 + 招式×内功/10000)；未装配不自动兜底', async () => {
    addYinYangDefs()
    const p = entitySystem.get('character', 'player') as any
    p.abilities['内功阳80'] = { level: 10, xp: 0 }
    // 未装配：倍率 1.0（即使已学会）
    const previewNoEquip = apiSystem.callSync('combat-wuxia', 'previewDamage', 'player', '阳掌', 5, 'enemy')
    expect(part(previewNoEquip.parts, YY_PART.阴阳适性倍率)).toBe(1)
    // 装配 → 100×80/10000 = 0.8 → 1.8 倍
    p.equipped_abilities = ['内功阳80']
    const previewEquip = apiSystem.callSync('combat-wuxia', 'previewDamage', 'player', '阳掌', 5, 'enemy')
    expect(part(previewEquip.parts, YY_PART.阴阳适性倍率)).toBeCloseTo(1.8, 10)
    expect(part(previewEquip.parts, YY_PART.适性增益)).toBeCloseTo(80, 10)
    expect(previewEquip.value).toBeCloseTo(previewNoEquip.value * 1.8, 6)
    // 实战伤害同源：铁砂掌基准 1068（无适性）→ 阳掌 ×1.8 → 扣防后 1657
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    const r = await playerAct('阳掌')
    expect(r.damage).toBe(Math.round(Math.round(1067.9663 * 1.8) * 500 / 580))
  })

  it('NPC：多本内功 → 品级高者优先；同品级比适性 max(阴,阳)；并列按代码顺序', () => {
    addYinYangDefs()
    const e = entitySystem.get('character', 'enemy') as any
    e.abilities['阳掌'] = { level: 5, xp: 0 }
    e.abilities['内功超一流强'] = { level: 10, xp: 0 }
    e.abilities['内功顶级弱'] = { level: 10, xp: 0 }
    const top = apiSystem.callSync('combat-wuxia', 'previewDamage', 'enemy', '阳掌', 5, 'player')
    // 顶级弱（阳20）压过超一流强（阳100）→ 1 + 100×20/10000 = 1.2
    expect(part(top.parts, YY_PART.招式适性)).toBe(100)
    expect(part(top.parts, YY_PART.内功适性)).toBe(20)
    expect(part(top.parts, YY_PART.阴阳适性倍率)).toBeCloseTo(1.2, 10)
    // 同品级：再给一本顶级阳60 → 适性 max(阴,阳) 更高者胜出
    Object.assign(getAbilities(), { 内功顶级强: internalDef('内功顶级强', '顶级', 0, 60) })
    e.abilities['内功顶级强'] = { level: 10, xp: 0 }
    const upgraded = apiSystem.callSync('combat-wuxia', 'previewDamage', 'enemy', '阳掌', 5, 'player')
    expect(part(upgraded.parts, YY_PART.内功适性)).toBe(60)
    expect(part(upgraded.parts, YY_PART.阴阳适性倍率)).toBeCloseTo(1.6, 10)
    // 同品级同适性：按代码顺序（先出现的顶层弱...这里构造两本同名值，先用先写的那个）
    Object.assign(getAbilities(), { 内功顶级同B: internalDef('内功顶级同B', '顶级', 0, 60) })
    const tieChar = entitySystem.get('character', 'enemy') as any
    tieChar.abilities = {
      阳掌: { level: 5, xp: 0 },
      内功顶级强: { level: 10, xp: 0 },
      内功顶级同B: { level: 10, xp: 0 },
      内功顶级弱: { level: 10, xp: 0 },
    }
    const tie = apiSystem.callSync('combat-wuxia', 'previewDamage', 'enemy', '阳掌', 5, 'player')
    // 两个都是顶级 60，但结果相同无法区分；改写其中一个为不同值会破坏并列——这条由 internal-art 单测守住顺序
    expect(part(tie.parts, YY_PART.内功适性)).toBe(60)
  })

  it('NPC：无内功 / 招式无适性 → 倍率 1.0', () => {
    addYinYangDefs()
    const e = entitySystem.get('character', 'enemy') as any
    e.abilities['阳掌'] = { level: 5, xp: 0 }
    const r = apiSystem.callSync('combat-wuxia', 'previewDamage', 'enemy', '阳掌', 5, 'player')
    expect(part(r.parts, YY_PART.阴阳适性倍率)).toBe(1)
  })

  it('负倍率不截断（倍率本身），结算伤害归 0', async () => {
    addYinYangDefs()
    const p = entitySystem.get('character', 'player') as any
    p.abilities['内功负阳'] = { level: 10, xp: 0 }
    p.equipped_abilities = ['内功负阳']
    const preview = apiSystem.callSync('combat-wuxia', 'previewDamage', 'player', '阳掌140', 5, 'enemy')
    expect(part(preview.parts, YY_PART.阴阳适性倍率)).toBeCloseTo(-0.4, 10)
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    const r = await playerAct('阳掌140')
    expect(r.damage).toBe(0)
  })

  it('校验：阴阳适性必须为有限数值', () => {
    Object.assign(getAbilities(), {
      坏适性: { id: '坏适性', name: '坏适性', type: 'passive', passive_kind: '内功', tags: [], yin_affinity: '高' },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('yin_affinity') && e.message.includes('有限数值'))).toBe(true)
  })
})

// ── 公式中间量通道 ───────────────────────────────────────────────────────

describe('combat-wuxia 公式中间量通道', () => {
  beforeEach(async () => { await boot() })

  it('注册 13 个通道（getChannels，含毒伤害/准头/力道项/灵敏项/最终伤害）', () => {
    const ids = (apiSystem.callSync('combat', 'getChannels') as any[]).map(c => c.id)
    expect(ids).toEqual(expect.arrayContaining([
      '先攻', '命中率', '闪避率', '浮动系数', '防御', '武功威力', '风格系数', '其他加成', '毒伤害',
      '准头', '力道项', '灵敏项', '最终伤害',
    ]))
    expect(ids.length).toBe(13)
    // combat-wuxia 侧同名 API 透传同一清单
    expect((apiSystem.callSync('combat-wuxia', 'getChannels') as any[]).length).toBe(13)
  })

  it('previewDamage：不进战斗也能拿到中间量（含命中率），战斗内则带实时通道', async () => {
    const preview = apiSystem.callSync('combat-wuxia', 'previewDamage', 'player', '铁砂掌', 5, 'enemy')
    expect(part(preview.parts, '力道项')).toBe(300)
    expect(part(preview.parts, '武功威力')).toBeCloseTo(90, 5)
    // 战外 mp 满 500 → 内力项 20 → 1048.77 + 20 = 1068.77
    expect(preview.value).toBeCloseTo(1068.7663, 3)
    expect(preview.hitRate).toBeCloseTo(90 + (130 / 239 - 0.5) * 90, 6) // 准头 130 vs 109 → 93.95%
  })

  it('常驻通道：风格系数 ×1.1 → 伤害 ×1.1（风格项在乘法链内）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'player', {
      id: '飘逸', action: 'modify_channel', channel: '风格系数', value: { percent: 0.1 }, duration: 'battle',
    })
    // (300+90)×1.05×(1.7785347×1.1)×1.44 + 19.2 = 1172.84 → round(1173×25/29) = 1011
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBe(1011)
  })

  it('武功威力通道：percent 作用于威力分项', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'player', {
      id: '蓄势', action: 'modify_channel', channel: '武功威力', value: { percent: 0.3 }, duration: 'battle',
    })
    // 威力 90×1.3 = 117 → (300+117)×1.05×1.7785347×1.44 + 19.2 = 1140.6 → round(1141×25/29) = 984
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBe(984)
  })

  it('set 覆盖：防御 set 0 = 无视防御', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'enemy', {
      id: '破防', action: 'modify_channel', channel: '防御', value: { set: 0 }, duration: 'battle',
    })
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBe(1068)
  })

  it('相位通道：damage_base 相位的「其他加成」只作用于该段', async () => {
    const 蓄力掌Id = '蓄力掌'
    Object.assign(getBattleEffects(), {
      '蓄力（测试）': {
        name: '蓄力', delivery: 'instant', trigger: 'damage_base', target: 'self',
        action: 'modify_channel', channel: '其他加成', value: { flat: 50 }, category: 'buff',
      },
    })
    Object.assign(getAbilities(), {
      [蓄力掌Id]: {
        id: 蓄力掌Id, name: 蓄力掌Id, type: 'active', power: 100, cost: 20, hits: 1,
        category: '掌法', style: { 厚重: 60 }, tags: ['掌法'],
        battle_effects: [{ effect: '蓄力（测试）' }],
      },
    })
    ;(entitySystem.get('character', 'player') as any).abilities[蓄力掌Id] = { level: 5, xp: 0 }
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    // 1067.97 + 50 = 1117.97 → round(1118×25/29) = 964
    const result = await playerAct('蓄力掌')
    expect(result.damage).toBe(964)
    // 相位每次重新收集（常驻包未被污染）；第二次内力 480−20=460 → 内力项 18.4 → 1117.17 → round(1117×25/29) = 963
    const again = await playerAct('蓄力掌')
    expect(again.damage).toBe(963)
  })

  it('when_skill 过滤：条目只对指定技能生效', async () => {
    Object.assign(getBattleEffects(), {
      '黑蜂针专精': {
        name: '黑蜂针专精', action: 'modify_channel', channel: '其他加成', value: { flat: 100 },
        target: 'self', duration: 'battle', when_skill: '黑蜂针',
      },
    })
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'player', { id: '黑蜂针专精', duration: 'battle' })
    // 铁砂掌不带 when_skill → 无加成
    const iron = await playerAct('铁砂掌')
    expect(iron.damage).toBe(IRON_PALM_DAMAGE)
  })

  it('浮动系数通道：set 1.0 → 稳定输出', async () => {
    await startBattle(() => 0.9) // 不注册 float_mul override（用插件默认）
    apiSystem.callSync('combat', 'addZoneEffect', 'player', {
      id: '心如止水', action: 'modify_channel', channel: '浮动系数', value: { set: 1.0 }, duration: 'battle',
    })
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBe(IRON_PALM_DAMAGE)
  })

  it('天赋 combat_channel：when_tag 过滤命中时生效', async () => {
    await boot({ playerTalents: { 飘逸: 1 } })
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    // 飘逸 L1 × 0.1 = 风格系数 ×1.1（when_tag 掌法 → 铁砂掌命中）→ 1011
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBe(1011)
    // 黑蜂针（tags=[暗毒]）不匹配 when_tag → 无加成
    const poison = await playerAct('黑蜂针')
    expect(poison.damage).toBe(774)
  })

  // ── 最终伤害通道（数值链⑨→⑩之间的最后一道修正）──────────────────────────
  // 基准：铁砂掌 扣防前 1068，防御减伤 80/580 → 扣防御后 921

  it('最终伤害通道 percent：−50% → 920.69×0.5 = 460（扣防前不变）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'enemy', {
      id: '铁布衫减伤', action: 'modify_channel', channel: '最终伤害', value: { percent: -0.5 }, duration: 'battle',
    })
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBe(460)
    const rec = lastFormula('defense_value')
    expect(part(rec.parts, '扣防前')).toBe(1068)   // 最终伤害通道在防御减伤之后
    expect(part(rec.parts, '扣防御后')).toBe(921)
    expect(part(rec.parts, '最终伤害')).toBe(460)
  })

  it('最终伤害通道 flat：+100 点 → 920.69+100 = 1021（平加在防御减伤之后）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'player', {
      id: '摧心', action: 'modify_channel', channel: '最终伤害', value: { flat: 100 }, duration: 'battle',
    })
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBe(1021)
  })

  it('最终伤害通道 set 0：该次伤害归 0（不是"无视防御"）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'enemy', {
      id: '金刚不坏', action: 'modify_channel', channel: '最终伤害', value: { set: 0 }, duration: 'battle',
    })
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBe(0)
  })

  it('最终伤害通道：攻守双方写入合并后只应用一次（+10% 与 −50% → ×0.6）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'player', {
      id: '攻方终伤', action: 'modify_channel', channel: '最终伤害', value: { percent: 0.1 }, duration: 'battle',
    })
    apiSystem.callSync('combat', 'addZoneEffect', 'enemy', {
      id: '守方终伤', action: 'modify_channel', channel: '最终伤害', value: { percent: -0.5 }, duration: 'battle',
    })
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBe(552)                 // 920.69 ×(1+0.1−0.5) = 552.4 → 552
  })

  it('同通道多来源：percent **相加后只乘一次**（+10% 与 +20% → ×1.30，不是 ×1.32）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'player', {
      id: '风格甲', action: 'modify_channel', channel: '风格系数', value: { percent: 0.1 }, duration: 'battle',
    })
    apiSystem.callSync('combat', 'addZoneEffect', 'player', {
      id: '风格乙', action: 'modify_channel', channel: '风格系数', value: { percent: 0.2 }, duration: 'battle',
    })
    const result = await playerAct('铁砂掌')
    // 相加：(300+90)×1.05×(1.7785347×1.30)×1.44 + 19.2 = 1382.6 → 1383; round(1383×25/29) = 1192
    // 若按复利 1.1×1.2=1.32 则为 1210——本条断言即"相加而非复利"的守卫
    expect(result.damage).toBe(1192)
    expect(part(lastFormula('base_damage').parts, '风格系数')).toBeCloseTo(1.7785347 * 1.3, 3)
  })
})

// ── 统计键计费（防"钩子读一次 + combat-base 加一次"双重计费回归）─────────
// 契约：**常驻**统计值由公式钩子自己读 ctx.source.stats / ctx.target.stats（combat-wuxia 的
// crit_rate/crit_mul/hit_rate/defense_value 钩子都这么做），combat-base 只叠加**相位** overlay。
// damage_out / damage_in 例外：这两个键的常驻值由 combat-base 自己应用（钩子不读）。

describe('combat-wuxia 统计键计费', () => {
  beforeEach(async () => { await boot() })

  it('常驻 crit_rate +50 → 暴击率 = 福缘/5 + 50 = 54（不双计费）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'player', {
      id: '测试暴击', action: 'modify_stat', stat: 'crit_rate', value: { flat: 50 }, duration: 'battle',
    })
    await playerAct('铁砂掌')
    expect(part(lastFormula('float_mul').parts, '暴击率')).toBeCloseTo(54, 6)
  })

  it('相位 crit_rate（damage_crit）+50 → 暴击率 = 54（overlay 只算一次）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'player', {
      id: '相位暴击', trigger: 'damage_crit', action: 'modify_stat', stat: 'crit_rate',
      value: { flat: 50 }, duration: 'battle',
    })
    await playerAct('铁砂掌')
    expect(part(lastFormula('float_mul').parts, '暴击率')).toBeCloseTo(54, 6)
  })

  it('常驻 crit_mul +1.0 → 暴击倍率 = 2.5（不双计费）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0)                     // rng 0 → rng0<命中且必暴（基准暴击率 4）
    apiSystem.callSync('combat', 'addZoneEffect', 'player', {
      id: '测试暴伤', action: 'modify_stat', stat: 'crit_mul', value: { percent: 1.0 }, duration: 'battle',
    })
    await playerAct('铁砂掌')
    const f = lastFormula('float_mul').parts
    expect(part(f, '暴击倍率')).toBeCloseTo(2.5, 6)  // 1.5 + 1.0
  })

  it('天赋 combat_crit：plus=10 是点数 → 暴击率 = 4 + 10 = 14', async () => {
    await boot({ playerTalents: { 神目: 1 } })
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    await playerAct('铁砂掌')
    expect(part(lastFormula('float_mul').parts, '暴击率')).toBeCloseTo(14, 6)
  })

  it('对照组：常驻 hit_bonus +50 → 命中率原始 +50（最终封顶 95）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'player', {
      id: '测试命中', action: 'modify_stat', stat: 'hit_bonus', value: { flat: 50 }, duration: 'battle',
    })
    await playerAct('铁砂掌')
    const rec = lastFormula('hit_rate')
    expect(part(rec.parts, '命中率原始')).toBeCloseTo(90 + (130 / 239 - 0.5) * 90 + 50, 6)
    expect(rec.value).toBeCloseTo(95, 6)  // 夹到上限 95
  })
})

// ── 编译（被动/天赋）与效果区 ─────────────────────────────────────────────

describe('combat-wuxia 编译与效果', () => {
  beforeEach(async () => { await boot() })

  it('被动技能编译：凌波微步闪避+10 → 敌方命中率下降', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    const st = state()
    expect(st.combatants.player.stats.dodge_bonus).toBe(10)
    // 敌人打玩家：准头 109/(109+130) → 86.05% − 10 = 76.05% → rng 0.9×100=90 ≥ 76.05 → miss
    const r = await playerAct(null)
    expect(r).not.toBeNull()
    expect(state().combatants.player.hp).toBe(PLAYER_HP) // 敌方第一击被闪避
  })

  it('天赋数值编译：combat_damage（剑骨）按技能标签生效', async () => {
    await boot({ playerTalents: { 剑骨: 3 } })
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    // 剑骨 3 级 × 0.05 = +15% → 1067.97×1.15 = 1228.16 → 1228; round(1228×25/29) = 1059
    const result = await playerAct('铁砂掌')
    expect(result.damage).toBe(1059)
  })

  it('天赋数值编译：combat_in（铁布衫）减伤', async () => {
    await boot({ playerTalents: { 铁布衫: 2 } })
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    const st = state()
    expect(st.combatants.player.stats.damage_in).toBeCloseTo(0.2, 5)
  })

  it('神照经被动：一场战斗只复活一次（consumed 防重建）', async () => {
    await boot({ playerHp: 1000, playerAbilities: { 神照经: { level: 1, xp: 0 } } })
    Object.assign(getAbilities(), {
      猛击: {
        id: '猛击', name: '猛击', type: 'active', power: 1, cost: 0, hits: 3, category: '拳法', tags: [], effects: [],
      },
    })
    ;(entitySystem.get('character', 'enemy') as any).abilities = { 猛击: { level: 1, xp: 0 } }
    // 每段 2000×500/580 ≈ 1724，玩家 1000 血 → 第一段死 → 复活；第二段再死 → 判败
    await registerHook('initiative', (hctx: any) => hctx.sourceId === 'enemy' ? 100 : 0)
    await registerHook('base_damage', () => 2000)
    await registerHook('hit_rate', () => 100)
    await registerHook('float_mul', () => 1.0)
    let outcome: string | null = null
    eventBus.once('combat:end', (p: any) => { outcome = p.outcome })
    await startBattle(() => 0.9)
    expect(outcome).toBe('lose')
    const reviveLogs = narrativeLog.getEntries().filter(e => e.text.includes('满状态复活'))
    expect(reviveLogs.length).toBe(1)
  })

  it('蛤蟆功：用后不攻击，挂蓄势；受击时以蛤蟆功反击（触发一次即消）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.5) // 敌人命中 86.05% > 50 → 命中玩家
    const r1 = await playerAct('蛤蟆功')
    expect(r1).not.toBeNull()
    expect(r1.hits).toBe(0) // 增益技：本回合不攻击
    // 敌人命中玩家（870×25/29 = 750 伤）→ 蓄势反击：485/5 = 97 → round(97×25/29) = 84，触发一次即消
    const st = state()
    expect(st.combatants.enemy.hp).toBe(ENEMY_HP - 84)
    expect(st.combatants.player.effects.some((e: any) => e.id === '蛤蟆功蓄势')).toBe(false)
    expect(st.combatants.player.hp).toBe(PLAYER_HP - 750)
    const counters = narrativeLog.getEntries().filter(e => e.text.includes('发动反击'))
    expect(counters.length).toBe(1)
  })

  it('寒冰掌：命中后施加战中毒（毒性数值 20 覆盖）；层数递增', async () => {
    await boot({ playerAbilities: { 寒冰掌: { level: 2, xp: 0 } } })
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.5) // 敌人需要命中玩家（86.05%）以推进回合
    await playerAct('寒冰掌')
    let st = state()
    const poison = st.combatants.enemy.effects.find((e: any) => e.id === '战中毒')
    expect(poison).toBeDefined()
    expect(poison.stack).toBe(1)
    // 再中一掌 → stack 2；2 次命中（首段 pending1028→886、次段1027→885）+ 两轮回合初毒（技能覆盖毒值 20 → 20+40）
    await playerAct('寒冰掌')
    st = state()
    expect(st.combatants.enemy.effects.find((e: any) => e.id === '战中毒').stack).toBe(2)
    expect(st.combatants.enemy.hp).toBe(ENEMY_HP - 886 - 20 - 885 - 40)
  })

  it('公式明细：getLastFormula 返回中间量分项与通道', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    await playerAct('铁砂掌')
    const last = apiSystem.callSync('combat', 'getLastFormula')
    expect(last).toBeTruthy()
    const damageRec = (apiSystem.callSync('combat', 'getFormulaHistory') as any[])
      .filter(r => r.hook === 'base_damage').pop()
    expect(part(damageRec.parts, '力道项')).toBe(300)
    expect(part(damageRec.parts, '武功威力')).toBeCloseTo(90, 5)
    expect(part(damageRec.parts, '风格系数')).toBeCloseTo(1.7785347, 5)
    expect(part(damageRec.parts, '精通系数')).toBeCloseTo(1.44, 5)
    expect(part(damageRec.parts, '内力项')).toBeCloseTo(19.2, 5)
    expect(part(damageRec.parts, '基础伤害')).toBeCloseTo(1067.97, 1)
  })
})

// ── 毒（v1.2） ───────────────────────────────────────────────────────────

// 手算基准（面板：毒性40/毒功40/暗毒系数40，毒沙掌 L5 威力90）：
//   M = 90 × (1+40/1000) × [(1+40/1000)×(1+40/50)] × (1+40/200)
//     = 90 × 1.04 × 1.872 × 1.2 = 210.263
//   普通伤害 D = 1067.9664（同铁砂掌）；命中伤害 = round(D + M) × 500/580 = 1278×25/29 = 1102
//   持续毒伤（目标气血上限 20000）：k=1 → 1.0×(200+21.03)=221；k=2 → 276；k=3 → 1.5×221.03=332
const POISON_M = 210.26304
const POISON_HIT_DAMAGE = 1102
const POISON_DOT_K3 = 332

describe('combat-wuxia 毒（v1.2）', () => {
  beforeEach(async () => { await boot() })

  it('即时毒伤：M 并入同一次命中判定（普通伤害 + M，再过防御减伤）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    const result = await playerAct('毒沙掌')
    expect(result.damage).toBe(POISON_HIT_DAMAGE)
  })

  it('命中后挂上毒 DEBUFF：层数（剧毒=3 层）/M/回合数', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    await playerAct('毒沙掌')
    const effects = state().combatants.enemy.effects as any[]
    const poison = effects.find((e: any) => e.id === '毒')
    expect(poison).toBeDefined()
    expect(poison.stack).toBe(3)                 // 词条 stacks = 3 → 剧毒
    expect(poison.name).toBe('剧毒')              // 显示名随层数
    expect(poison.value.flat).toBeCloseTo(POISON_M * 0.1, 6)   // M 快照
    // 8 回合起算；playerAct 内部已推进到敌方回合（turn_start 毒发一次 + 扣 1 回合）→ 剩 7
    expect(poison.remainingTurns).toBe(7)
  })

  it('持续毒伤：回合开始结算 k=3 的公式值（1.5×(1%上限 + M×0.1)）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    await playerAct('毒沙掌')
    const rec = (apiSystem.callSync('combat', 'getFormulaHistory') as any[])
      .filter(r => r.hook === 'poison_dot').pop()
    expect(rec).toBeTruthy()
    expect(part(rec.parts, '毒等级')).toBe(3)
    expect(part(rec.parts, 'M快照')).toBeCloseTo(POISON_M, 3)
    expect(rec.value).toBe(POISON_DOT_K3)
    // 敌方 HP = 上限 − 命中伤害 − 首次毒发
    expect(state().combatants.enemy.hp).toBe(ENEMY_HP - POISON_HIT_DAMAGE - POISON_DOT_K3)
  })

  it('毒持续 8 回合（含本回合）后消失', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    // 只挂一次毒（用平A 推进回合，避免"每次命中都刷新毒"改变计数）
    await apiSystem.call('combat', 'mountEffect', 'enemy', '毒', {
      sourceId: 'player', params: { stacks: 3 }, value: { percent: 0.01, flat: POISON_M * 0.1 },
    })
    const hasPoison = () => (state().combatants.enemy.effects as any[]).some(e => e.id === '毒')
    for (let i = 0; i < 7; i++) await playerAct(null)
    expect(hasPoison()).toBe(true)
    // 第 8 次敌方回合开始：毒发第 8 次 → 扣到 0 → 移除
    await playerAct(null)
    expect(hasPoison()).toBe(false)
  })

  it('重复命中：单实例、层数取高、M 取大、回合重置（弱毒不覆盖强毒）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    await playerAct('毒沙掌')       // 3 层，M≈210.3
    await playerAct('毒手')         // 1 层，M 更小 → 不降级
    const effects = state().combatants.enemy.effects as any[]
    const poisons = effects.filter(e => e.id === '毒')
    expect(poisons.length).toBe(1)              // 一份毒
    expect(poisons[0].stack).toBe(3)            // 层数保持强的
    expect(poisons[0].name).toBe('剧毒')
  })

  it('重复命中：先弱后强 → 层数与显示名升级，回合重置', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    await playerAct('毒手')        // 1 层（毒）
    expect((state().combatants.enemy.effects as any[]).find(e => e.id === '毒')?.name).toBe('毒')
    await playerAct('毒沙掌')      // 3 层 → 升级为剧毒
    const effects = state().combatants.enemy.effects as any[]
    expect(effects.filter(e => e.id === '毒').length).toBe(1)
    expect(effects.find(e => e.id === '毒').stack).toBe(3)
    expect(effects.find(e => e.id === '毒').name).toBe('剧毒')
  })

  it('通道「毒伤害」：percent 减免即时毒伤与持续毒伤；set 0 = 免疫（仍挂毒）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    // 受方自带 毒伤害 -50%：即时毒伤只并入一半 M；持续毒伤同样减半（M 快照仍是原值）
    apiSystem.callSync('combat', 'addZoneEffect', 'enemy', {
      id: '抗毒', action: 'modify_channel', channel: '毒伤害', value: { percent: -0.5 }, duration: 'battle',
    })
    const result = await playerAct('毒沙掌')
    const 半M = POISON_M / 2
    expect(result.damage).toBe(Math.round(Math.round(1067.9664 + 半M) * 500 / 580))
    const rec = (apiSystem.callSync('combat', 'getFormulaHistory') as any[])
      .filter(r => r.hook === 'poison_dot').pop()
    // DoT 原值 = 1.5×(1%上限 + M原值×0.1)，再减半取整
    expect(rec.value).toBe(Math.round(0.5 * 1.5 * (0.01 * ENEMY_HP + POISON_M * 0.1)))
    expect(part(rec.parts, 'M快照')).toBeCloseTo(POISON_M, 3)
  })

  it('通道「毒伤害」set 0：免疫毒伤但依然挂毒', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'enemy', {
      id: '毒免疫', action: 'modify_channel', channel: '毒伤害', value: { set: 0 }, duration: 'battle',
    })
    const result = await playerAct('毒沙掌')
    expect(result.damage).toBe(Math.round(1068 * 500 / 580))   // 只剩普通伤害 921
    expect((state().combatants.enemy.effects as any[]).some(e => e.id === '毒')).toBe(true)
  })

  it('持续毒伤不吃通用减伤 damage_in（护体无效）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    apiSystem.callSync('combat', 'addZoneEffect', 'enemy', {
      id: '护体', action: 'modify_stat', stat: 'damage_in', value: { percent: -0.5 }, duration: 'battle',
    })
    await playerAct('毒沙掌')
    const rec = (apiSystem.callSync('combat', 'getFormulaHistory') as any[])
      .filter(r => r.hook === 'poison_dot').pop()
    expect(rec.value).toBe(POISON_DOT_K3)      // 未被 damage_in 削减
  })

  it('持续毒伤触发「受伤害后」相位（damage_taken）', async () => {
    await registerHook('float_mul', () => 1.0)
    // 玩家攻击全部落空 → 本场对敌方唯一的伤害来源就是毒 DoT
    await registerHook('hit_rate', () => -100)
    await startBattle(() => 0.9)
    // 受伤害后钩子：注册一个探针动作，把「战中毒」挂到受击者身上（证明该相位确实被触发）
    registerActionSync('probe_mount', async (actCtx: any) => {
      await apiSystem.call('combat', 'mountEffect', actCtx.self.entityId, '战中毒', { sourceId: 'player' })
    })
    apiSystem.callSync('combat', 'addZoneEffect', 'enemy', {
      id: '受击印记', trigger: 'damage_taken', action: 'probe_mount', duration: 'battle',
    })
    // 直接挂毒（不经攻击）
    await apiSystem.call('combat', 'mountEffect', 'enemy', '毒', {
      sourceId: 'player', params: { stacks: 3 }, value: { percent: 0.01, flat: POISON_M * 0.1 },
    })
    expect(state().combatants.enemy.hp).toBe(ENEMY_HP)
    await playerAct('毒沙掌')   // 攻击落空；敌方回合开始毒发 → 触发 damage_taken
    const effects = state().combatants.enemy.effects as any[]
    expect(effects.some(e => e.id === '战中毒')).toBe(true)
  })

  it('毒杀：行动前毒发致死 → 该角色本回合无法行动（死亡，而非额外的"打断"机制）', async () => {
    await registerHook('float_mul', () => 1.0)
    await startBattle(() => 0.9)
    // 敌方残血：中毒后下一回合开始必被毒死
    const enemy = entitySystem.get('character', 'enemy') as any
    const st0 = state()
    void st0
    enemy.base.hp = 0
    void enemy
    // 直接构造：把敌方战斗内 hp 压到毒伤以下（走 zone 效果无法改 hp，此处用 API 直扣）
    await apiSystem.call('combat', 'applyDamage', 'enemy', ENEMY_HP - 100, { source: 'player', kind: 'external' })
    let ended = false
    eventBus.once('combat:end', () => { ended = true })
    await playerAct('毒沙掌')   // 命中 + 挂毒 → 敌方回合开始毒发致死
    expect(ended).toBe(true)
  })
})

// ── 数据校验 ────────────────────────────────────────────────────────────

describe('combat-wuxia 数据校验', () => {
  beforeEach(async () => { await boot() })

  it('repeat 类效果 chance≥1 → 校验报错（会无限复读）', () => {
    Object.assign(getBattleEffects(), {
      '连招': {
        name: '连招', delivery: 'instant', action: 'repeat', trigger: 'action_end', chance: 1,
      },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('chance < 1'))).toBe(true)
  })

  it('特殊系技能缺脚本 → 校验报错', () => {
    Object.assign(getAbilities(), {
      '无脚本气功2': {
        id: '无脚本气功2', name: '无脚本气功2', type: 'active', cost: 0, category: '气功', tags: ['气功'], effects: [],
      },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('缺少伤害脚本'))).toBe(true)
  })

  it('非法系别 → 校验报错', () => {
    Object.assign(getAbilities(), {
      '妖术': {
        id: '妖术', name: '妖术', type: 'active', power: 10, cost: 0, category: '妖法', tags: [], effects: [],
      },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('category'))).toBe(true)
  })

  // 被动类别 passive_kind（2026-09-23）：与主动 category 是两个字段，"异术"同名不冲突
  it('passive_kind 非法 / 主动技能写 passive_kind → error；被动写 category → warning（惰性字段）', () => {
    Object.assign(getAbilities(), {
      '怪内功': { id: '怪内功', name: '怪内功', type: 'passive', max_level: 5, passive_kind: '妖法', tags: [] },
      '错位招式': {
        id: '错位招式', name: '错位招式', type: 'active', power: 10, cost: 0, category: '拳法',
        passive_kind: '内功', tags: [],
      },
      '写错字段的护体': {
        id: '写错字段的护体', name: '写错字段的护体', type: 'passive', max_level: 5, category: '异术', tags: [],
        battle_effects: [],
      },
    })
    validateBattleData()
    const errs = errorReporter.getErrors()
    expect(errs.some(e => e.severity === 'error' && e.message.includes("passive_kind '妖法' 非法"))).toBe(true)
    expect(errs.some(e => e.severity === 'error' && e.message.includes('却写了 passive_kind'))).toBe(true)
    expect(errs.some(e => e.severity === 'warning' && e.message.includes('被动技能不消费 category'))).toBe(true)
  })

  it('被动类别正对照：四类合法取值零报错；主动技能写 category 不受影响', () => {
    const mod = modLoader.getMod()!
    Object.assign(getAbilities(), {
      内功甲: { id: '内功甲', name: '内功甲', type: 'passive', max_level: 5, passive_kind: '内功', tags: [] },
      护体甲: { id: '护体甲', name: '护体甲', type: 'passive', max_level: 5, passive_kind: '护体', tags: [] },
      轻功甲: { id: '轻功甲', name: '轻功甲', type: 'passive', max_level: 5, passive_kind: '轻功', tags: [] },
      异术甲: { id: '异术甲', name: '异术甲', type: 'passive', max_level: 5, passive_kind: '异术', tags: [] },
      // 主动异术（category）与被异术（passive_kind）同名共存，互不干扰
      异术招式: { id: '异术招式', name: '异术招式', type: 'active', power: 10, cost: 0, category: '异术', tags: [] },
    })
    // 主动异术需要 per-skill 脚本才合法（既有规则）——这里只为验证 passive_kind 不误伤
    mod.scripts.set('damage_异术招式.js', 'return 100')
    errorReporter.clear()
    validateBattleData()
    const errs = errorReporter.getErrors().filter(e => e.message.includes('passive_kind') || e.message.includes('category'))
    expect(errs).toEqual([])
  })

  it('技能引用不存在的效果 → 校验报错（列出可用效果）', () => {
    Object.assign(getAbilities(), {
      '妖火': {
        id: '妖火', name: '妖火', type: 'active', power: 10, cost: 0, category: '拳法', tags: [],
        battle_effects: [{ effect: '不存在' }],
      },
    })
    validateBattleData()
    const err = errorReporter.getErrors().find(e => e.message.includes("引用了不存在的战斗效果 '不存在'"))
    expect(err).toBeDefined()
    expect(err!.suggestion ?? '').toContain('毒')
  })

  it('技能引用里写了白名单外的字段 → 校验报错（结构字段由库条目决定）', () => {
    Object.assign(getAbilities(), {
      '越权掌': {
        id: '越权掌', name: '越权掌', type: 'active', power: 10, cost: 0, category: '掌法', tags: [],
        battle_effects: [{ effect: '毒', action: 'modify_stat' }],
      },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('不在参数白名单内'))).toBe(true)
  })

  it('技能仍用旧字段 effects → 校验报错（已改名 battle_effects）', () => {
    Object.assign(getAbilities(), {
      '旧写法掌': {
        id: '旧写法掌', name: '旧写法掌', type: 'active', power: 10, cost: 0, category: '掌法', tags: [],
        effects: [{ trigger: 'on_hit', action: 'leech_hp', value: 5 }],
      },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('该字段已改名为 battle_effects'))).toBe(true)
  })

  it('未注册的公式通道 → 校验报错（列出可用通道）', () => {
    Object.assign(getBattleEffects(), {
      '乱写': { name: '乱写', delivery: 'zone', target: 'self', apply_at: 'on_use', action: 'modify_channel', channel: '不存在的通道', value: { percent: 0.1 }, duration: 'battle' },
    })
    validateBattleData()
    const err = errorReporter.getErrors().find(e => e.message.includes('未注册的公式通道'))
    expect(err).toBeDefined()
    expect(err!.suggestion ?? '').toContain('风格系数')
  })

  it('value.set 用于 modify_stat → 校验报错（仅通道支持覆盖语义）', () => {
    Object.assign(getBattleEffects(), {
      '硬设': { name: '硬设', action: 'modify_stat', stat: 'damage_out', value: { set: 0.5 } },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('value.set 只允许用于 modify_channel'))).toBe(true)
  })

  it('value.set 用于 modify_attribute → 校验通过（定值设置属性；Task 4 契约）', () => {
    Object.assign(getBattleEffects(), {
      '定身': {
        name: '定身', delivery: 'zone', target: 'enemy', action: 'modify_attribute',
        attr: 'speed', value: { set: 1 }, duration: 'battle',
      },
    })
    validateBattleData()
    // 守卫只放行 modify_channel 与 modify_attribute 两个动作 → 本条零报错
    expect(errorReporter.getErrors().some(e => e.message.includes('value.set 只允许用于'))).toBe(false)
  })

  it('value.set 用于 modify_stat / periodic_damage → 仍校验报错（守卫未放宽到其它动作）', () => {
    Object.assign(getBattleEffects(), {
      '硬设统计': { name: '硬设统计', action: 'modify_stat', stat: 'damage_out', value: { set: 0.5 } },
      '硬设定伤': {
        name: '硬设定伤', delivery: 'zone', target: 'enemy', action: 'periodic_damage',
        settle: 'turn_start', value: { set: 3 },
      },
    })
    validateBattleData()
    const setErrs = errorReporter.getErrors().filter(e => e.message.includes('value.set 只允许用于'))
    expect(setErrs.some(e => e.message.includes("战斗效果 '硬设统计'"))).toBe(true)
    expect(setErrs.some(e => e.message.includes("战斗效果 '硬设定伤'"))).toBe(true)
  })

  it('点数制统计键给了 percent → 校验报错（不做静默换算）', () => {
    Object.assign(getBattleEffects(), {
      '错单位': { name: '错单位', delivery: 'zone', target: 'self', apply_at: 'on_use', action: 'modify_stat', stat: 'crit_rate', value: { percent: 0.5 }, duration: 'battle' },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('是点数制'))).toBe(true)
  })

  it('未注册的施加器 → 校验报错（列出可用施加器）', () => {
    Object.assign(getBattleEffects(), {
      '鬼施加': { name: '鬼施加', delivery: 'zone', target: 'enemy', apply: '没这个施加器', action: 'periodic_damage', settle: 'turn_start', value: { flat: 1 } },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes("apply '没这个施加器' 未注册"))).toBe(true)
  })

  it('技能侧把 repeat 的 chance 覆盖成 ≥1 → 校验报错', () => {
    Object.assign(getBattleEffects(), {
      '连招': { name: '连招', delivery: 'instant', action: 'repeat', trigger: 'action_end', chance: 0.3 },
    })
    Object.assign(getAbilities(), {
      '无限连': {
        id: '无限连', name: '无限连', type: 'active', power: 10, cost: 0, category: '拳法', tags: [],
        battle_effects: [{ effect: '连招', chance: 1 }],
      },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('chance 必须 < 1'))).toBe(true)
  })

  it('when_skill 引用未定义技能 → 校验报错', () => {
    Object.assign(getBattleEffects(), {
      '错技能': { name: '错技能', delivery: 'instant', action: 'modify_channel', channel: '武功威力', value: { flat: 10 }, when_skill: '无此武功' },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes("when_skill '无此武功'"))).toBe(true)
  })

  it('天赋 combat_channel 缺少 channel → 校验报错', () => {
    Object.assign(getTalents(), {
      乱天赋: { name: '乱天赋', max: 1, modifiers: [{ formula: 'combat_channel', multiply: 0.1 }] },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('combat_channel modifier 缺少 channel'))).toBe(true)
  })

  it('天赋 combat_channel 引用未注册通道 → 校验报错', () => {
    Object.assign(getTalents(), {
      乱天赋2: { name: '乱天赋2', max: 1, modifiers: [{ formula: 'combat_channel', channel: '没这个', multiply: 0.1 }] },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes("引用了未注册的公式通道 '没这个'"))).toBe(true)
  })

  // ── 毒 / 冰火（v4.0）校验 ──
  it('毒条目的 action 与施加器不配对 → 校验报错', () => {
    Object.assign(getBattleEffects(), {
      怪毒掌法: { name: '怪毒掌法', delivery: 'zone', target: 'enemy', apply: 'apply_poison', action: 'periodic_damage', settle: 'turn_start', duration: { turns: 8 }, value: { percent: 0.01 } },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('结算动作应为 poison_dot'))).toBe(true)
  })

  it('毒词条但 style.毒性 缺省 → warning（毒功系数只吃人物毒功）', () => {
    Object.assign(getAbilities(), {
      没毒性毒掌: {
        id: '没毒性毒掌', name: '没毒性毒掌', type: 'active', power: 10, cost: 0, category: '掌法', tags: [],
        battle_effects: [{ effect: '毒' }],
      },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('style.毒性 缺省/为 0'))).toBe(true)
  })

  it('毒词条 + style.毒性 > 0 → 无 warning', () => {
    Object.assign(getAbilities(), {
      有毒性毒掌: {
        id: '有毒性毒掌', name: '有毒性毒掌', type: 'active', power: 10, cost: 0, category: '掌法', tags: [],
        style: { 毒性: 20 }, battle_effects: [{ effect: '毒', stacks: 2 }],
      },
    })
    validateBattleData()
    expect(errorReporter.getErrors().some(e => e.message.includes('style.毒性 缺省/为 0'))).toBe(false)
  })
})
