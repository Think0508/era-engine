import { describe, it, expect, beforeEach } from 'vitest'
import { conditionEngine, inspectCondition } from './condition-engine'
import type { GameContext } from './types'

const ctx: GameContext = {
  player: { base: { hp: 50, mp: 100 }, id: 'player' },
  location: { id: 'tavern', name: '酒馆', parent: null, type: 'building', tags: ['rest', 'has_drink'] },
  time: { minute: 0, hour: 20, day: 1, month: 1, year: 1 },
  mode: 'exploration',
  selectedCharacterId: 'npc1',
  fieldAliases: { status: 'status_effects', remaining: 'remaining_duration' },
  getEntity: (type: string, id: string) => {
    if (type === 'character' && id === 'npc1') {
      return {
        base: { hp: 80, attack: 15 },
        id: 'npc1',
        body_semen: { '0': [0, 5, 1, 10], '6': [0, 3, 1, 5] },
        talents: { '幼女': 1, '人妻': 0 },
        abilities: { '舌技': { level: 3, xp: 0 } },
        status_effects: [
          { id: '醉意', remaining_duration: 120, stack: 2, last_tick_game_time: 1 },
        ],
      }
    }
    if (type === 'character' && id === 'npc2') {
      return {
        base: { hp: 30 },
        id: 'npc2',
      }
    }
    return null
  },
}

describe('conditionEngine.evaluate', () => {
  it('should evaluate simple numeric comparison', () => {
    expect(conditionEngine.evaluate('player.hp < 100', ctx)).toBe(true)
    expect(conditionEngine.evaluate('player.hp > 100', ctx)).toBe(false)
    expect(conditionEngine.evaluate('player.hp >= 50', ctx)).toBe(true)
    expect(conditionEngine.evaluate('player.hp <= 49', ctx)).toBe(false)
  })

  it('should evaluate && combinations', () => {
    expect(conditionEngine.evaluate('player.hp < 100 && player.mp > 50', ctx)).toBe(true)
    expect(conditionEngine.evaluate('player.hp < 100 && player.mp < 50', ctx)).toBe(false)
  })

  it('should evaluate || combinations', () => {
    expect(conditionEngine.evaluate('player.hp < 10 || player.mp > 50', ctx)).toBe(true)
    expect(conditionEngine.evaluate('player.hp < 10 || player.mp < 50', ctx)).toBe(false)
  })

  it('should evaluate parentheses', () => {
    expect(conditionEngine.evaluate('(player.hp < 100 || player.mp < 0) && game.time.hour >= 18', ctx)).toBe(true)
  })

  it('should evaluate string equality', () => {
    expect(conditionEngine.evaluate('location.id == "tavern"', ctx)).toBe(true)
    expect(conditionEngine.evaluate('location.id != "town"', ctx)).toBe(true)
    expect(conditionEngine.evaluate('location.type == "building"', ctx)).toBe(true)
    expect(conditionEngine.evaluate("location.id == 'tavern'", ctx)).toBe(true)
  })

  it('should evaluate array contains check', () => {
    expect(conditionEngine.evaluate('location.tags.rest == true', ctx)).toBe(true)
    expect(conditionEngine.evaluate('location.tags.has_drink == true', ctx)).toBe(true)
    expect(conditionEngine.evaluate('location.tags.nonexistent == true', ctx)).toBe(false)
  })

  it('should evaluate game.time fields', () => {
    expect(conditionEngine.evaluate('game.time.hour >= 18', ctx)).toBe(true)
    expect(conditionEngine.evaluate('game.time.hour < 18', ctx)).toBe(false)
    expect(conditionEngine.evaluate('game.time.day == 1', ctx)).toBe(true)
  })

  it('should evaluate character fields via getEntity', () => {
    expect(conditionEngine.evaluate('character.npc1.hp > 50', ctx)).toBe(true)
    expect(conditionEngine.evaluate('character.npc1.hp < 50', ctx)).toBe(false)
  })

  it('should evaluate ! negation', () => {
    expect(conditionEngine.evaluate('!(player.hp > 100)', ctx)).toBe(true)
    expect(conditionEngine.evaluate('!false', ctx)).toBe(true)
  })

  it('should return default values for missing fields (never throw)', () => {
    expect(conditionEngine.evaluate('player.nonexistent > 10', ctx)).toBe(false)
    expect(conditionEngine.evaluate('player.nonexistent == 0', ctx)).toBe(true)
    expect(conditionEngine.evaluate('character.nonexistent.hp > 10', ctx)).toBe(false)
  })

  it('should reject arithmetic in conditions', () => {
    expect(() => conditionEngine.evaluate('player.hp + 10 > 50', ctx)).toThrow()
    expect(() => conditionEngine.evaluate('player.hp - 10 > 50', ctx)).toThrow()
    expect(() => conditionEngine.evaluate('player.hp * 2 > 50', ctx)).toThrow()
    expect(() => conditionEngine.evaluate('player.hp / 2 > 50', ctx)).toThrow()
  })

  it('负数字面量：- 后紧跟数字 = 负数，可直接比较（2026-08-25）', () => {
    expect(conditionEngine.evaluate('-5 < 0', ctx)).toBe(true)
    expect(conditionEngine.evaluate('-5 >= 0', ctx)).toBe(false)
    expect(conditionEngine.evaluate('-0.5 < 0', ctx)).toBe(true)
    expect(conditionEngine.evaluate('5 > -100', ctx)).toBe(true)
    expect(conditionEngine.evaluate('player.hp > -100', ctx)).toBe(true)
  })

  it('负数字面量不放开二元算术：- 后非数字仍拒绝', () => {
    // 二元减（- 后跟空格再数字）→ 算术错误
    expect(() => conditionEngine.evaluate('player.hp - 10 > 50', ctx)).toThrow()
    // 路径后直接跟 -数字 → 无运算符的 parse 错误（同样拒绝）
    expect(() => conditionEngine.evaluate('player.hp -10 > 50', ctx)).toThrow()
    // 连续负号 → 算术错误
    expect(() => conditionEngine.evaluate('--5 < 0', ctx)).toThrow()
    // 其他算术仍全禁
    expect(() => conditionEngine.evaluate('player.hp + 10 > 50', ctx)).toThrow()
    expect(() => conditionEngine.evaluate('player.hp * 2 > 50', ctx)).toThrow()
  })

  it('should handle complex nested expressions', () => {
    expect(conditionEngine.evaluate(
      '(player.hp < 100 && location.tags.rest == true) || game.time.hour >= 22',
      ctx
    )).toBe(true)
  })

  it('should not false-positive arithmetic check on string content with dashes', () => {
    expect(() => conditionEngine.evaluate('location.name == "酒馆-分店"', ctx)).not.toThrow()
  })

  it('should not hang on unbalanced parens in string literals', () => {
    expect(() => conditionEngine.evaluate('location.name == "酒馆(分店"', ctx)).not.toThrow()
  })

  it('should evaluate selected character fields', () => {
    expect(conditionEngine.evaluate('selected.base.hp > 50', ctx)).toBe(true)
    expect(conditionEngine.evaluate('selected.base.hp > 100', ctx)).toBe(false)
  })

  it('should evaluate selected talents (L2.12 style)', () => {
    expect(conditionEngine.evaluate('selected.talents.幼女 == 1', ctx)).toBe(true)
    expect(conditionEngine.evaluate('selected.talents.幼女 == 1', ctx)).toBe(true)
    expect(conditionEngine.evaluate('selected.talents.人妻 == 1', ctx)).toBe(false)
  })

  it('should evaluate selected abilities', () => {
    expect(conditionEngine.evaluate('selected.abilities.舌技.level > 2', ctx)).toBe(true)
    expect(conditionEngine.evaluate('selected.abilities.舌技.level > 5', ctx)).toBe(false)
  })

  it('should evaluate selected body_semen numeric array access', () => {
    expect(conditionEngine.evaluate('selected.body_semen.0.1 > 1', ctx)).toBe(true)
    expect(conditionEngine.evaluate('selected.body_semen.0.1 == 5', ctx)).toBe(true)
    expect(conditionEngine.evaluate('selected.body_semen.6.1 > 2', ctx)).toBe(true)
    expect(conditionEngine.evaluate('selected.body_semen.6.1 > 5', ctx)).toBe(false)
  })

  it('should return default values for selected without selectedCharacterId', () => {
    const ctxNoSelected = { ...ctx, selectedCharacterId: undefined }
    expect(conditionEngine.evaluate('selected.base.hp > 10', ctxNoSelected)).toBe(false)
  })

  it('target 根路径与 selected 同解（judge adjustments 用）', () => {
    expect(conditionEngine.evaluate('target.base.hp > 50', ctx)).toBe(true)
    expect(conditionEngine.evaluate('target.first_times.virgin_KISS != true', ctx)).toBe(true)
    expect(conditionEngine.evaluate('target.talents.人妻 == 1', ctx)).toBe(false)
    const ctxNoTarget = { ...ctx, selectedCharacterId: undefined }
    expect(conditionEngine.evaluate('target.base.hp > 10', ctxNoTarget)).toBe(false)
  })

  it('null/undefined 右值——存在性检查（selected != null 惯用法）', () => {
    expect(conditionEngine.evaluate('selected != null', ctx)).toBe(true)
    expect(conditionEngine.evaluate('selected == null', ctx)).toBe(false)
    const ctxNoSel = { ...ctx, selectedCharacterId: undefined }
    expect(conditionEngine.evaluate('selected != null', ctxNoSel)).toBe(false)
    expect(conditionEngine.evaluate('selected == null', ctxNoSel)).toBe(true)
  })

  it('能力记录终端解包为等级（AGENTS §36 数据契约）', () => {
    expect(conditionEngine.evaluate('selected.abilities.舌技 >= 3', ctx)).toBe(true)
    expect(conditionEngine.evaluate('selected.abilities.舌技 >= 4', ctx)).toBe(false)
    expect(conditionEngine.evaluate('selected.abilities.舌技.level >= 3', ctx)).toBe(true)
  })

  it('status 别名路径（fieldAliases：status→status_effects, remaining→remaining_duration）', () => {
    expect(conditionEngine.evaluate('selected.status.醉意 == true', ctx)).toBe(true)
    expect(conditionEngine.evaluate('selected.status.中毒 == true', ctx)).toBe(false)
    expect(conditionEngine.evaluate('selected.status.醉意.stack == 2', ctx)).toBe(true)
    expect(conditionEngine.evaluate('selected.status.醉意.remaining >= 60', ctx)).toBe(true)
    expect(conditionEngine.evaluate('selected.status.醉意.remaining < 60', ctx)).toBe(false)
    const ctxNoAlias = { ...ctx, fieldAliases: undefined }
    expect(conditionEngine.evaluate('selected.status.醉意 == true', ctxNoAlias)).toBe(false)
  })

  it('game.mode 根路径（B1：战斗模式门控）', () => {
    expect(conditionEngine.evaluate('game.mode == "exploration"', ctx)).toBe(true)
    expect(conditionEngine.evaluate('game.mode == "combat"', ctx)).toBe(false)
    const combatCtx = { ...ctx, mode: 'combat' }
    expect(conditionEngine.evaluate('game.mode == "combat"', combatCtx)).toBe(true)
    expect(conditionEngine.evaluate('game.mode == "exploration"', combatCtx)).toBe(false)
    expect(conditionEngine.evaluate('game.mode != "combat"', combatCtx)).toBe(false)
  })

  it('B2：status 容器缺失——character.x.status.中毒 == false 为 true（undefined 存在性语义）', () => {
    expect(conditionEngine.evaluate('character.npc2.status.中毒 == false', ctx)).toBe(true)
    expect(conditionEngine.evaluate('character.npc2.status.中毒 == true', ctx)).toBe(false)
    expect(conditionEngine.evaluate('character.npc1.status.中毒 == false', ctx)).toBe(true)
    expect(conditionEngine.evaluate('character.npc1.status.醉意 == false', ctx)).toBe(false)
    expect(conditionEngine.evaluate('character.npc1.status.醉意 == true', ctx)).toBe(true)
    expect(conditionEngine.evaluate('character.npc2.status.中毒 != true', ctx)).toBe(true)
  })

  it('B2：裸 ! 求反——!character.npc2.status.中毒 不抛且为 true', () => {
    expect(conditionEngine.evaluate('!character.npc2.status.中毒', ctx)).toBe(true)
    expect(conditionEngine.evaluate('!character.npc1.status.中毒', ctx)).toBe(true)
    expect(conditionEngine.evaluate('!character.npc1.status.醉意', ctx)).toBe(false)
    expect(conditionEngine.evaluate('!player.hp', ctx)).toBe(false)
    expect(conditionEngine.evaluate('!player.不存在的属性', ctx)).toBe(true)
  })

  it('左值字面量——(true && true) == true 场景不把 true 当字段路径', () => {
    expect(conditionEngine.evaluate('(player.hp < 100 && player.mp > 50) == true', ctx)).toBe(true)
    expect(conditionEngine.evaluate('(player.hp < 10 && player.mp > 50) == true', ctx)).toBe(false)
  })

  it('旧 premises: 前缀语法已删除——直接抛错', () => {
    expect(() => conditionEngine.evaluate('premises:high_1', ctx)).toThrow()
    expect(() => conditionEngine.evaluate('premises:high_1&sys_0', ctx)).toThrow()
  })

  it('非根形态裸路径抛错；非根形态比较走默认值不抛', () => {
    expect(() => conditionEngine.evaluate('foo.bar', ctx)).toThrow()
    expect(() => conditionEngine.evaluate('foo', ctx)).toThrow()
    expect(conditionEngine.evaluate('foo.bar == 1', ctx)).toBe(false)
    expect(conditionEngine.evaluate('foo == "x"', ctx)).toBe(false)
  })

  it('残缺表达式——友好报错而非裸 TypeError（M-1）', () => {
    // 注释（M-1）："a ==" 在比较右值处 token 耗尽 → parseOperand 读 undefined token——
    // 原实现 switch (tok.type) 抛裸 TypeError「Cannot read properties of undefined」；
    // 修复后抛可读的 "Condition expression is invalid" 错误
    expect(() => conditionEngine.evaluate('a ==', ctx)).toThrow(/Condition expression is invalid/)
    expect(() => conditionEngine.evaluate('player.气血 >=', ctx)).toThrow(/Condition expression is invalid/)
    expect(() => conditionEngine.evaluate('a !=', ctx)).toThrow(/Condition expression is invalid/)
    expect(() => conditionEngine.evaluate('', ctx)).toThrow(/Condition expression is invalid/)
  })

  it('clear 后求值仍正确（幂等）', () => {
    conditionEngine.clear()
    expect(conditionEngine.evaluate('player.hp < 100', ctx)).toBe(true)
    conditionEngine.clear()
  })

  it('字符串右值不支持大小比较——抛错', () => {
    expect(() => conditionEngine.evaluate('location.id > "tavern"', ctx)).toThrow()
  })

  it('inventory 根路径——背包数组按 itemId 匹配', () => {
    const invCtx: GameContext = {
      ...ctx,
      player: {
        id: 'player',
        inventory: [
          { itemId: '回气丹', count: 3 },
          { itemId: '酒', count: 1 },
        ],
      },
    }
    expect(conditionEngine.evaluate('inventory.回气丹.count >= 2', invCtx)).toBe(true)
    expect(conditionEngine.evaluate('inventory.回气丹.count >= 5', invCtx)).toBe(false)
    expect(conditionEngine.evaluate('inventory.不存在.count == 0', invCtx)).toBe(true)
  })

  it('count(path)——数组长度 / 对象键数 / 缺失返回 0', () => {
    const countCtx: GameContext = {
      ...ctx,
      player: {
        id: 'player',
        inventory: [
          { itemId: '回气丹', count: 3 },
          { itemId: '酒', count: 1 },
          { itemId: '剑', count: 1 },
        ],
        records: { h_partners: ['npc1', 'npc2', 'npc3'] },
      },
    }
    expect(conditionEngine.evaluate('count(player.inventory) >= 3', countCtx)).toBe(true)
    expect(conditionEngine.evaluate('count(player.inventory) == 3', countCtx)).toBe(true)
    expect(conditionEngine.evaluate('count(player.inventory) > 3', countCtx)).toBe(false)
    expect(conditionEngine.evaluate('count(player.records.h_partners) >= 3', countCtx)).toBe(true)
    expect(conditionEngine.evaluate('count(player.records.h_partners) >= 4', countCtx)).toBe(false)
    // 缺失路径 → 0
    expect(conditionEngine.evaluate('count(player.records.nonexistent) == 0', countCtx)).toBe(true)
    expect(conditionEngine.evaluate('count(player.nonexistent) >= 1', countCtx)).toBe(false)
  })

  it('count(path)——与逻辑运算组合', () => {
    const countCtx: GameContext = {
      ...ctx,
      player: {
        id: 'player',
        records: { h_partners: ['npc1', 'npc2', 'npc3', 'npc4'] },
      },
    }
    expect(conditionEngine.evaluate('count(player.records.h_partners) >= 3 && player.hp < 100', countCtx)).toBe(true)
    expect(conditionEngine.evaluate('count(player.records.h_partners) >= 5 || player.hp > 100', countCtx)).toBe(false)
    expect(conditionEngine.evaluate('!(count(player.records.h_partners) < 3)', countCtx)).toBe(true)
  })
})

describe('conditionEngine 前提注册表', () => {
  beforeEach(() => { conditionEngine.clear() })

  it('premise(X) 命名引用——注册后求值、大小写不敏感、后注册覆盖', () => {
    conditionEngine.registerPremise('NOT_H', () => true)
    expect(conditionEngine.evaluate('premise(NOT_H) && player.hp < 100', ctx)).toBe(true)
    conditionEngine.registerPremise('not_h', () => false)
    expect(conditionEngine.evaluate('premise(NOT_H) == true', ctx)).toBe(false)
  })

  it('未知前提求值抛错（严格——校验层拦截漏网）', () => {
    expect(() => conditionEngine.evaluate('premise(UNKNOWN) == true', ctx)).toThrow()
    expect(() => conditionEngine.evaluate('premise(UNKNOWN)', ctx)).toThrow()
  })

  it('premise(X) 参与比较与逻辑组合', () => {
    conditionEngine.registerPremise('HAVE_TARGET', () => true)
    conditionEngine.registerPremise('IS_H', () => false)
    expect(conditionEngine.evaluate('premise(HAVE_TARGET) && !premise(IS_H)', ctx)).toBe(true)
    expect(conditionEngine.evaluate('premise(IS_H) == true', ctx)).toBe(false)
  })

  it('number 返回前提——truthy 判定（>0 通过）', () => {
    conditionEngine.registerPremise('N', () => 2)
    conditionEngine.registerPremise('ZERO', () => 0)
    expect(conditionEngine.evaluate('premise(N) >= 1', ctx)).toBe(true)
    expect(conditionEngine.evaluate('premise(N)', ctx)).toBe(true)
    expect(conditionEngine.evaluate('premise(ZERO) == true', ctx)).toBe(false)
    expect(conditionEngine.evaluate('premise(ZERO)', ctx)).toBe(false)
  })

  it('premise handler 收到完整 GameContext（含 sourceId）', () => {
    let seen: any = null
    conditionEngine.registerPremise('SELF', (c: GameContext) => { seen = c; return c.sourceId === 'npc1' })
    const withSource = { ...ctx, sourceId: 'npc1' }
    expect(conditionEngine.evaluate('premise(SELF)', withSource)).toBe(true)
    expect(seen?.time?.hour).toBe(20)
    expect(seen?.selectedCharacterId).toBe('npc1')
  })

  it('evaluatePremises——数组简写（全部 truthy；空数组 true）', () => {
    conditionEngine.registerPremise('A', () => true)
    conditionEngine.registerPremise('B', () => 1)
    conditionEngine.registerPremise('C', () => 0)
    expect(conditionEngine.evaluatePremises(['A', 'B'], ctx)).toBe(true)
    expect(conditionEngine.evaluatePremises(['A', 'C'], ctx)).toBe(false)
    expect(conditionEngine.evaluatePremises([], ctx)).toBe(true)
    expect(() => conditionEngine.evaluatePremises(['UNKNOWN'], ctx)).toThrow()
  })

  it('getPremiseValue——原始返回值（权重场景）', () => {
    conditionEngine.registerPremise('HIGH_5', () => 5)
    conditionEngine.registerPremise('BOOL_P', () => true)
    expect(conditionEngine.getPremiseValue('HIGH_5', ctx)).toBe(5)
    expect(conditionEngine.getPremiseValue('BOOL_P', ctx)).toBe(true)
    expect(() => conditionEngine.getPremiseValue('UNKNOWN', ctx)).toThrow()
  })

  it('registerPremiseFromExpression——TOML 前提（命名表达式）', () => {
    conditionEngine.registerPremiseFromExpression('IN_TAVERN', 'location.id == "tavern"')
    expect(conditionEngine.evaluate('premise(IN_TAVERN)', ctx)).toBe(true)
    const otherLoc = { ...ctx, location: { id: 'town', name: '城', parent: null, type: 'city', tags: [] } }
    expect(conditionEngine.evaluate('premise(IN_TAVERN)', otherLoc)).toBe(false)
  })

  it('getRegisteredPremiseIds——注册清单（lower 化）', () => {
    conditionEngine.registerPremise('NOT_H', () => true)
    conditionEngine.registerPremise('HAVE_TARGET', () => true)
    const ids = conditionEngine.getRegisteredPremiseIds()
    expect(ids).toContain('not_h')
    expect(ids).toContain('have_target')
  })

  it('clear——清空前提与 AST 缓存', () => {
    conditionEngine.registerPremise('TMP', () => true)
    expect(conditionEngine.evaluate('premise(TMP)', ctx)).toBe(true)
    conditionEngine.clear()
    expect(() => conditionEngine.evaluate('premise(TMP)', ctx)).toThrow()
    expect(conditionEngine.evaluate('player.hp < 100', ctx)).toBe(true)
  })

  // ═══════ B-M-3：quest 域段数/字段守卫（audit-b M-3）═══════
  it('B-M-3：quest 裸根 / 未知字段段 / var 缺键——不抛错返回默认值语义', () => {
    // quest（裸根）——恒 undefined（数值比较走默认值 0，字符串比较恒 false）
    expect(conditionEngine.evaluate('quest == "active"', ctx)).toBe(false)
    expect(conditionEngine.evaluate('quest != null', ctx)).toBe(false)
    // 未知字段段（quest.xxx.zzz）——不被当作 status 解析
    expect(conditionEngine.evaluate('quest.xxx.zzz == "active"', ctx)).toBe(false)
    // var 缺变量键（quest.xxx.var）——undefined
    expect(conditionEngine.evaluate('quest.xxx.var == "y"', ctx)).toBe(false)
    // 合法 3 段 status 不误伤（quest-system 未启用 → callSync 容错 undefined）
    expect(conditionEngine.evaluate('quest.find_master.status == "active"', ctx)).toBe(false)
  })
})

import { resolvePathValue } from './condition-engine'

describe('resolvePathValue', () => {
  it('复用条件路径解析（player / character.{id} / selected 别名）', () => {
    expect(resolvePathValue('player.hp', ctx)).toBe(50)
    expect(resolvePathValue('character.npc1.hp', ctx)).toBe(80)
    expect(resolvePathValue('target.hp', ctx)).toBe(80)
    expect(resolvePathValue('location.name', ctx)).toBe('酒馆')
  })

  it('非路径输入返回 undefined', () => {
    expect(resolvePathValue('a && b', ctx)).toBeUndefined()
  })

  it('factions 缺失对象时返回 undefined 并拒绝 != false', () => {
    const scoped: GameContext = { ...ctx, scopes: { traveler: { id: 'no_factions' } } }
    expect(resolvePathValue('traveler.factions.gumu', scoped)).toBeUndefined()
    expect(conditionEngine.evaluate('traveler.factions.gumu != false', scoped)).toBe(false)
  })

  it('factions 空对象时返回 undefined 并拒绝 != false', () => {
    const scoped: GameContext = { ...ctx, scopes: { traveler: { id: 'empty_factions', factions: {} } } }
    expect(resolvePathValue('traveler.factions.gumu', scoped)).toBeUndefined()
    expect(conditionEngine.evaluate('traveler.factions.gumu != false', scoped)).toBe(false)
  })

  it('factions 有效 rank 字符串返回原字符串并允许 != false', () => {
    const scoped: GameContext = { ...ctx, scopes: { traveler: { id: 'member', factions: { gumu: '弟子' } } } }
    expect(resolvePathValue('traveler.factions.gumu', scoped)).toBe('弟子')
    expect(conditionEngine.evaluate('traveler.factions.gumu != false', scoped)).toBe(true)
  })

  it('factions 显式 false 保留 false 并拒绝 != false', () => {
    const scoped: GameContext = { ...ctx, scopes: { traveler: { id: 'non_member', factions: { gumu: false } } } }
    expect(resolvePathValue('traveler.factions.gumu', scoped)).toBe(false)
    expect(conditionEngine.evaluate('traveler.factions.gumu != false', scoped)).toBe(false)
  })

  it('factions 显式 0/null/空串/true/对象都归一为 undefined 并拒绝 != false', () => {
    for (const value of [0, null, '', true, {}, []]) {
      const scoped: GameContext = { ...ctx, scopes: { traveler: { id: 'invalid_rank', factions: { gumu: value } } } }
      expect(resolvePathValue('traveler.factions.gumu', scoped), String(value)).toBeUndefined()
      expect(conditionEngine.evaluate('traveler.factions.gumu != false', scoped), String(value)).toBe(false)
    }
  })

  it('factions 路径中非对象中间段也返回 undefined 而不是数值 0', () => {
    const scoped: GameContext = { ...ctx, scopes: { traveler: { id: 'bad_factions', factions: 'bad' } } }
    expect(resolvePathValue('traveler.factions.gumu', scoped)).toBeUndefined()
    expect(resolvePathValue('character.missing.factions.gumu', scoped)).toBeUndefined()
    expect(conditionEngine.evaluate('traveler.factions.gumu != false', scoped)).toBe(false)
  })

  it('玩家门派字段：成员 rank 字符串满足 != false，非成员/缺失/空值不满足', () => {
    const member: GameContext = { ...ctx, player: { ...(ctx.player as any), factions: { gumu: '弟子' } } }
    expect(conditionEngine.evaluate('player.factions.gumu != false', member)).toBe(true)
    const missing: GameContext = { ...ctx, player: { ...(ctx.player as any), factions: {} } }
    expect(conditionEngine.evaluate('player.factions.gumu != false', missing)).toBe(false)
    const explicitFalse: GameContext = { ...ctx, player: { ...(ctx.player as any), factions: { gumu: false } } }
    expect(conditionEngine.evaluate('player.factions.gumu != false', explicitFalse)).toBe(false)
    const noFactions: GameContext = { ...ctx, player: { id: 'player' } }
    expect(conditionEngine.evaluate('player.factions.gumu != false', noFactions)).toBe(false)
  })

  it('非 factions 路径缺失字段仍默认返回数值 0', () => {
    const scoped: GameContext = { ...ctx, scopes: { traveler: { id: 'plain', talents: {} } } }
    expect(resolvePathValue('player.nonexistent', ctx)).toBe(0)
    expect(resolvePathValue('traveler.talents.missing', scoped)).toBe(0)
    expect(conditionEngine.evaluate('player.nonexistent == 0', ctx)).toBe(true)
  })
})



import { compileScopedCondition, type ScopedConditionResolver } from './condition-engine'

describe('compileScopedCondition（纯作用域条件）', () => {
  const resolver = (values: Record<string, unknown>): ScopedConditionResolver =>
    path => (Object.prototype.hasOwnProperty.call(values, path)
      ? { found: true, value: values[path] }
      : { found: false })

  it('提取引用并求值比较/逻辑/字符串/布尔', () => {
    const compiled = compileScopedCondition(
      'trait.shame >= 55 && (situation.intent == "accidental" || !(dim.threat_loss < 55))',
    )
    expect(compiled.references).toEqual(['trait.shame', 'situation.intent', 'dim.threat_loss'])
    expect(compiled.evaluate(resolver({ 'trait.shame': 70, 'situation.intent': 'accidental', 'dim.threat_loss': 40 })))
      .toEqual({ pass: true, missing: [] })
    expect(compiled.evaluate(resolver({ 'trait.shame': 70, 'situation.intent': 'intentional', 'dim.threat_loss': 60 })))
      .toEqual({ pass: true, missing: [] })
    expect(compiled.evaluate(resolver({ 'trait.shame': 10, 'situation.intent': 'accidental', 'dim.threat_loss': 40 })))
      .toEqual({ pass: false, missing: [] })
  })

  it('引用缺失时整体 fail-closed（即使带 ! 也不得变 true），并列出缺失字段', () => {
    const negated = compileScopedCondition('!(trait.shame >= 55)')
    expect(negated.evaluate(resolver({}))).toEqual({ pass: false, missing: ['trait.shame'] })
    const orExpr = compileScopedCondition('trait.a == 1 || trait.b == 1')
    expect(orExpr.evaluate(resolver({ 'trait.a': 1 }))).toEqual({
      pass: false,
      missing: ['trait.b'],
    })
  })

  it('拒绝 premise()/count()/聚合路径，语法错误直接抛', () => {
    expect(() => compileScopedCondition('premise(HIGH)')).toThrow('does not support premise()')
    expect(() => compileScopedCondition('count(character.x) > 0')).toThrow('does not support count()')
    expect(() => compileScopedCondition('trait.shame >=')).toThrow()
    expect(() => compileScopedCondition('   ')).toThrow('non-empty string')
  })
})

describe('conditionEngine.evaluate + scopes 扩展根域', () => {
  it('求值 traveler/origin/destination 与 game.time 五个字段，player 始终读真实玩家', () => {
    const scoped: GameContext = {
      ...ctx,
      player: { id: 'player', base: { hp: 50 }, talents: { fly: 0 } },
      time: { minute: 30, hour: 20, day: 2, month: 3, year: 4 },
      scopes: {
        traveler: { id: 'traveler', base: { hp: 99 }, talents: { fly: 1 } },
        origin: { id: 'origin_place', tags: ['guard'] },
        destination: { id: 'dest_place', tags: ['night'] },
        player: { id: 'impostor', base: { hp: 999 }, talents: { fly: 0 } },
      },
    }
    expect(conditionEngine.evaluate(
      'traveler.talents.fly == 1 && traveler.hp == 99 && player.talents.fly == 0 && player.hp == 50 && origin.tags.guard == true && destination.id == "dest_place" && game.time.minute == 30 && game.time.hour == 20 && game.time.day == 2 && game.time.month == 3 && game.time.year == 4',
      scoped,
    )).toBe(true)
    expect(conditionEngine.evaluate('player.talents.fly == 1', scoped)).toBe(false)
    expect(conditionEngine.evaluate('traveler.talents.fly == 0', scoped)).toBe(false)
    expect(conditionEngine.evaluate('location.id == "tavern"', scoped)).toBe(true)
    expect(() => conditionEngine.evaluate('foo.bar', scoped)).toThrow()
  })

  it('inspectCondition 的 scopes 选项只识别调用方传入的根域', () => {
    expect(inspectCondition('traveler.flag', { scopes: ['traveler'] }).ok).toBe(true)
    expect(inspectCondition('traveler.flag').ok).toBe(false)
    const ok = inspectCondition('traveler.talents.fly >= 1 && premise(HAS_KEY) && origin.tags.public == true', { scopes: ['traveler', 'origin'] })
    expect(ok.ok).toBe(true)
    expect(ok.fields).toEqual(expect.arrayContaining(['traveler.talents.fly', 'origin.tags.public']))
    expect(ok.premises).toEqual(['HAS_KEY'])
    const bad = inspectCondition('location.id ==')
    expect(bad.ok).toBe(false)
    expect(bad.error).toBeTruthy()
  })
})
