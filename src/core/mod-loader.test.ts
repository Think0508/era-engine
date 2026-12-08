import { describe, it, expect, beforeEach } from 'vitest'
import { parseModData, ModLoader, modLoader, revalidateItemUses, tomlModules, pluginDefaultModules, type LoadedMod } from './mod-loader'
import { SELF_LOADED_DATA_DIRS } from './data-paths'
import { entitySystem } from './entity-system'
import { bindingResolver } from './binding-resolver'
import { getEntityAttr, setEntityAttr, readRawAttr } from './entity-utils'
import { registerRuntimeMod } from './attribute-eval'
import { gameContext, gameTimeToTotalMinutes } from './game-context'
import { conditionRegistry } from './condition-registry'
import { errorReporter } from './error-reporter'
import { checkUpgrade } from '../plugins/ability-progression/index'

const rawTomlMap = import.meta.glob('/mods/test-mod/**/*.toml', {
  import: 'default',
  eager: true,
}) as Record<string, string>

function makeMap(overrides: Record<string, string> = {}): Record<string, string> {
  return { ...rawTomlMap, ...overrides }
}

describe('parseModData', () => {
  let mod: LoadedMod

  it('parses meta.toml correctly', () => {
    mod = parseModData('test-mod', rawTomlMap)
    expect(mod.id).toBe('test-mod')
    expect(mod.name).toBe('测试模组')
    expect(mod.version).toBe('1.0.0')
    // 注释：Phase 5 移除 combat-base 依赖，插件未实现
    expect(mod.dependencies).toEqual([])
  })

  it('parses attributes.toml correctly (display/display_group/daily_reset)', () => {
    // 注释：原有5个 + 体力/气力/精力 + 情绪/理性 + 7 Parameter + 金钱 = 16
    expect(Object.keys(mod.attributes).length).toBeGreaterThanOrEqual(16)
    expect(mod.attributes.hp.type).toBe('number')
    expect(mod.attributes.hp.default).toBe(100)
    expect(mod.attributes.hp.display).toBe(true)
    expect(mod.attributes.hp.display_group).toBe('status')
    expect(mod.attributes.attack.category).toBe('combat')
    // 注释：Parameter 属性有 daily_reset
    expect(mod.attributes['皮肤'].daily_reset).toBe(true)
    expect(mod.attributes['皮肤'].display_group).toBe('身体快感')
    expect(mod.attributes['恭顺'].display_group).toBe('行为参数')
    // 注释：非 Parameter 属性无 daily_reset
    expect(mod.attributes.hp.daily_reset).toBeUndefined()
  })

  it('parses equipment.toml correctly (9 slots)', () => {
    expect(mod.equipmentSlots).toHaveLength(9)
    expect(mod.equipmentSlots[0].id).toBe('head')
    expect(mod.equipmentSlots[0].name).toBe('头')
    expect(mod.equipmentSlots[0].category).toBe('clothing')
    expect(mod.equipmentSlots[8].id).toBe('accessory')
  })

  it('parses calendar.toml correctly', () => {
    expect(mod.calendar).not.toBeNull()
    expect(mod.calendar!.month_names).toHaveLength(12)
    expect(mod.calendar!.month_names[0]).toBe('一月')
    expect(mod.calendar!.weekday_names).toHaveLength(7)
    // 注释：hour_names 可选——不设则 fallback 24 小时制
    expect(mod.calendar!.hour_names).toBeUndefined()
  })

  it('parses bindings.toml correctly', () => {
    expect(mod.bindings['combat-base']).toEqual({
      hp: 'hp',
      mp: 'mp',
      attack: 'attack',
    })
  })

  it('parses roster.toml correctly (6 characters + 1 pending, equipment, assets)', () => {
    const m = parseModData('test-mod', rawTomlMap)
    const characters = m.entities.get('character')!
    // 注释：6 roster（含契约示范角色 contract_demo）+ 1 named（test_named，覆盖之前没有同名 roster 条目，作为新增角色）
    expect(characters.size).toBe(7)
    // 注释：有 spawn_condition 的角色在 pendingSpawns 里
    expect((m as any).pendingSpawns).toHaveLength(1)
    expect((m as any).pendingSpawns[0].id).toBe('test_spawn')
    expect(characters.get('player')?.name).toBe('玩家')
    expect(characters.get('player')?.base).toMatchObject({
      hp: 200,
      mp: 80,
      attack: 15,
      defense: 5,
      speed: 5,
      "体力": 1200,
      "气力": 800,
      "体力上限": 2500,
      "气力上限": 2000,
      "精力": 100,
      "性别": 1,
    })
    expect(characters.get('player')?.equipment).toEqual({
      upper: '布衣',
      lower: '长裤',
    })
    expect(characters.get('player')?.assets).toEqual({
      portrait: 'assets/char/player.png',
    })
    expect(characters.get('innkeeper')?.name).toBe('酒馆老板')
    expect(characters.get('guard')?.behavior?.activity).toBe(0.3)
    expect(characters.get('guard')?.equipment).toBeDefined()
    expect(characters.get('test_girl')?.name).toBe('小师妹')
    expect(characters.get('test_girl')?.equipment).toEqual({
      upper: '布衣',
      lower: '裙子',
    })
  })

  it('loads named characters from characters/named/{id}/base.toml', () => {
    const m = parseModData('test-mod', rawTomlMap)
    const characters = m.entities.get('character')!
    // 注释：named 角色覆盖 roster 同名 ID
    const named = characters.get('test_named')
    expect(named).toBeDefined()
    expect(named!.name).toBe('命名测试角色（覆盖版）')
    // 注释：template 继承正确
    expect(named!.base.hp).toBe(999)
    expect(named!.base.mp).toBe(50)
    // 注释：talents 正确（named 设定值 + 插件默认初始化为 0）
    expect(named!.talents['剑骨']).toBe(1)
    // 注释：named 不增加 counts（只覆盖已存在的 ID，或新增不存在的 ID）
    expect(characters.size).toBe(7)  // 6 roster + 1 named（test_named 在 roster 中没有，而是新增）
  })

  it('parses locations correctly (2 locations, parent chain, graph)', () => {
    // 注释：2026-08-14 confinement-system 测试数据——新增微型关押区 4 地点（走廊/牢1/牢2/调教室）
    expect(mod.locations.size).toBe(6)
    const tavern = mod.locations.get('tavern')!
    expect(tavern.name).toBe('酒馆')
    expect(tavern.parent).toBe('town_square')
    expect(tavern.type).toBe('building')
    expect(tavern.tags).toContain('has_drink')
    // exits field is deleted by loadLocations — new format uses parent + graph
    expect((tavern as any).exits).toBeUndefined()
    const square = mod.locations.get('town_square')!
    expect(square.name).toBe('城镇广场')
    expect(square.parent).toBeNull()
    expect((square as any).exits).toBeUndefined()
    // 微型关押区（confinement-system 测试数据）
    expect(mod.locations.get('detention_corridor')!.tags).toContain('detention')
    expect(mod.locations.get('prison_cell_1')!.tags).toContain('prison')
    expect(mod.locations.get('prison_cell_2')!.tags).toContain('prison')
    expect(mod.locations.get('humiliation_room')!.tags).toContain('humiliation_room')
    // graph（test-mod/maps/graph/test.toml——反向边避免顶级地点"不可达"warning + 关押区连通）
    expect(mod.graph).toContainEqual({ from: 'town_square', to: 'tavern', time_cost: 5 })
    expect(mod.graph).toContainEqual({ from: 'town_square', to: 'detention_corridor', time_cost: 30 })
    expect(mod.graph).toContainEqual({ from: 'detention_corridor', to: 'prison_cell_1', time_cost: 5 })
  })

  it('parses theme.toml correctly', () => {
    expect(mod.theme.colors?.primary).toBe('#3B82F6')
    expect(mod.theme.colors?.danger).toBe('#EF4444')
    expect(mod.theme.typography?.font_body).toBe('sans-serif')
    expect(mod.theme.spacing?.gap_small).toBe('8px')
  })

  it('parses character templates correctly (2 templates)', () => {
    const templates = mod.entities.get('__templates_character__')!
    expect(templates.size).toBe(2)
    expect(templates.get('base-human')?.name).toBe('基础人类')
    expect(templates.get('base-human')?.base).toEqual({
      hp: 100,
      mp: 50,
      attack: 10,
      defense: 5,
      speed: 5,
      "体力": 100,
      "气力": 100,
      "精力": 100,
    })
    expect(templates.get('test-hero')?.extends).toBe('base-human')
    expect(templates.get('test-hero')?.base).toEqual({ hp: 150, attack: 15 })
  })

  it('throws when mod not found (missing meta.toml)', () => {
    expect(() => parseModData('nonexistent', {})).toThrow(
      /nonexistent.*meta\.toml/,
    )
  })

  it('throws when meta.toml missing [meta] section', () => {
    const badMap = makeMap({ '/mods/test-mod/meta.toml': 'id = "test"' })
    expect(() => parseModData('test-mod', badMap)).toThrow(/\[meta\]/)
  })

  it('throws on invalid TOML syntax with file path in error', () => {
    const badMap = makeMap({
      '/mods/test-mod/meta.toml': 'this is = = invalid',
    })
    expect(() => parseModData('test-mod', badMap)).toThrow(
      '/mods/test-mod/meta.toml',
    )
  })

  it('handles missing optional files gracefully', () => {
    const minimalMap: Record<string, string> = {
      '/mods/test-mod/meta.toml': [
        '[meta]',
        'id = "mini"',
        'name = "最小模组"',
        'version = "0.1.0"',
      ].join('\n'),
    }
    const result = parseModData('test-mod', minimalMap)
    expect(result.id).toBe('mini')
    expect(result.attributes).toEqual({})
    expect(result.bindings).toEqual({})
    expect(result.theme).toEqual({})
    expect(result.locations.size).toBe(0)
    expect(result.entities.get('character')!.size).toBe(0)
  })

  it('LoadedMod 的默认桶始终存在（不再用可选字段表达“总是有默认值”）', () => {
    const mod = parseModData('test-mod', rawTomlMap)
    expect(mod.bodyShape).toBeDefined()
    expect(mod.effectBlocks).toBeDefined()
    expect(mod.modItemLayerIds).toBeInstanceOf(Set)
    expect(mod.migrations).toBeDefined()
  })
})

describe('mod-loader integration', () => {
  beforeEach(() => {
    entitySystem.clear()
    bindingResolver.loadBindings({})
    conditionRegistry.clear()
  })

  it('should resolve template inheritance when loading roster', () => {
    const mod = parseModData('test-mod', rawTomlMap)
    const player = mod.entities.get('character')!.get('player')!
    expect(player.base.hp).toBe(200)
    expect(player.base.mp).toBe(80)
    expect(player.base.defense).toBe(5)
    expect(player.base.attack).toBe(15)
    expect(player.base.speed).toBe(5)
  })

  it('should resolve templates for all roster entries', () => {
    const mod = parseModData('test-mod', rawTomlMap)
    const innkeeper = mod.entities.get('character')!.get('innkeeper')!
    expect(innkeeper.base.hp).toBe(80)
    expect(innkeeper.base.attack).toBe(5)
    expect(innkeeper.base.mp).toBe(50)
    expect(innkeeper.base.defense).toBe(5)
    const guard = mod.entities.get('character')!.get('guard')!
    expect(guard.base.hp).toBe(120)
    expect(guard.base.attack).toBe(12)
    expect(guard.base.defense).toBe(5)
  })

  it('should register characters to entity system via loadMod', async () => {
    const loader = new ModLoader()
    await loader.loadMod('test-mod')
    expect(entitySystem.get('character', 'player')).not.toBeNull()
    expect(entitySystem.get('character', 'innkeeper')).not.toBeNull()
    expect(entitySystem.get('character', 'guard')).not.toBeNull()
    const player = entitySystem.get('character', 'player')!
    expect(player.base.hp).toBe(200)
    expect(player.base.attack).toBe(15)
  })

  // 注释：B1 回归测试（2026-08-15）——插件自加载数据目录（SELF_LOADED_DATA_DIRS，
  // 如 talk-common 168 文件 / 73MB）不得进入 pluginDefaultCache：既防 73MB 死内存回潮，
  // 也防登记表误删后其他插件默认数据仍正常消费（误伤防护）
  it('B1: 插件自加载数据不驻留 pluginDefaultCache，其他默认数据照常缓存', async () => {
    const loader = new ModLoader()
    await loader.loadMod('test-mod')
    const cache = (loader as any).pluginDefaultCache as Map<string, string>
    const selfLoaded = [...cache.keys()].filter(k => k.includes('/talk-common/'))
    expect(selfLoaded).toEqual([])
    // 其他插件默认数据（parseModData 消费的）必须仍被缓存：h-core attributes/items + confinement instructions
    expect([...cache.keys()].some(k => k.includes('/data/default/attributes.toml'))).toBe(true)
    expect([...cache.keys()].some(k => k.includes('/data/default/items.toml'))).toBe(true)
    expect([...cache.keys()].some(k => k.includes('/data/default/instructions/'))).toBe(true)
    // h-bondage（插件默认 + mod 层）与 h-hypnosis roleplay 由插件自己 eager glob，
    // mod-loader 不得再动态 glob 同一模块（否则 INEFFECTIVE_DYNAMIC_IMPORT + raw 死内存）
    expect([...cache.keys()].some(k => k.includes('/bondage/'))).toBe(false)
    expect([...cache.keys()].some(k => k.includes('/h-hypnosis/data/default/roleplay.toml'))).toBe(false)
  })

  // 注释：B1 补充（2026-12-09 审查）——上面的 cache 断言在两道防线同时存在时对单个机制是空断言：
  // 去掉登记表或负模式任一边，cache 仍然干净。本用例按机制分别锁定所有权（改哪一边都会红）。
  it('B1: TOML 所有权按机制各自锁定（登记表 / 插件默认层 / mod 层）', () => {
    // ① 运行时登记表：pluginDefaultCache 跳过（bondage 与 h-hypnosis roleplay）
    expect(SELF_LOADED_DATA_DIRS).toContain('/bondage/')
    expect(SELF_LOADED_DATA_DIRS).toContain('/h-hypnosis/data/default/roleplay.toml')
    // ② 插件默认层：构建期 glob 不得包含插件自加载 TOML（否则 eager+dynamic 双所有权）
    expect(Object.keys(pluginDefaultModules).some(k => k.includes('/bondage/'))).toBe(false)
    expect(Object.keys(pluginDefaultModules).some(k => k.includes('/h-hypnosis/data/default/roleplay.toml'))).toBe(false)
    // ③ mod 层：h-bondage 自己 eager glob /mods/<mod>/bondage/types.toml，mod-loader 不得重复拥有
    expect(Object.keys(tomlModules).some(k => k.includes('/bondage/'))).toBe(false)
  })

  // 注释：⚠️ 2026-08-14 第四轮审查——深拷贝注册 + resetWorld（退出到标题→新游戏干净世界）
  it('运行时修改实体不污染 mod 静态数据（深拷贝注册）', async () => {
    const loader = new ModLoader()
    await loader.loadMod('test-mod')
    // 运行时修改 entitySystem 里的 player（模拟移动/拿物品）
    const runtime = entitySystem.get('character', 'player') as any
    runtime.current_location = 'tavern'
    runtime.inventory = [{ itemId: '回血丹', count: 99 }]
    // mod.entities 的初始数据不受影响
    const initial = loader.getMod()!.entities.get('character')!.get('player') as any
    expect(initial.current_location).toBeUndefined()
    expect(initial.inventory).toBeUndefined()
  })

  it('resetWorld 重建干净世界（旧会话运行时数据不残留）', async () => {
    const loader = new ModLoader()
    await loader.loadMod('test-mod')
    // 制造旧会话污染
    const runtime = entitySystem.get('character', 'player') as any
    runtime.current_location = 'tavern'
    runtime.base.hp = 1
    // 重建
    loader.resetWorld()
    const fresh = entitySystem.get('character', 'player') as any
    expect(fresh).not.toBeNull()
    expect(fresh.current_location).toBeUndefined()
    expect(fresh.base.hp).toBe(200)
    expect(entitySystem.get('location', 'town_square')).not.toBeNull()
  })

  it('should load bindings into bindingResolver via loadMod', async () => {
    const loader = new ModLoader()
    await loader.loadMod('test-mod')
    expect(bindingResolver.get('player', 'hp')).toBe(200)
    expect(bindingResolver.get('player', 'mp')).toBe(80)
    expect(bindingResolver.get('player', 'attack')).toBe(15)
  })

  // ── 属性有效值层 × 真实 loadMod（2026-09-22 全分支审查补：此前该缝零覆盖）────────
  // 覆盖三件事：① 属性定义注入（哪些属性允许 compute）② scripts.get(fileName) 键位解析
  // ③ 经真实 mod 数据拿到派生值。夹具 = test-mod 的 "派生测试值" + scripts/calc_derived_test.js
  // （脚本：base + attrs.get("根骨")×10）。直接调 configureAttributeEval 的单测无法覆盖这条缝。
  it('属性有效值层：compute 脚本经真实 loadMod 解析并派生（含跨属性读取与写后失效）', async () => {
    const loader = new ModLoader()
    await loader.loadMod('test-mod')
    const player = entitySystem.get('character', 'player') as any
    player.base['根骨'] = 50
    player.base['派生测试值'] = 0
    // 派生 = 裸值 0 + 根骨 50×10 = 500。
    // 若定义未注入（闸门不认 compute）或脚本未解析（回退裸值）→ 这里会得到 0。
    expect(getEntityAttr(player, '派生测试值')).toBe(500)
    // 写**依赖**属性（派生属性自己的裸值仍为 0）：只有 setEntityAttr 的版本自增能让缓存失效。
    setEntityAttr(player, '根骨', 60)
    expect(getEntityAttr(player, '派生测试值')).toBe(600)
  })

  // ── 属性有效值层 × 声明式来源（计划二）：装备/被动技能/天赋的 attribute_mods ─────────
  // 夹具 = test-mod 的属性「修正测试值」(default 100) + 物品「测试护腕」(flat 5)
  // + 能力「修正测试棍法」(flat 10 / per_level 2) + 天赋「修正测试天赋」(flat 20 / per_level 5)。
  // 单测 collectDeclarativeMods 覆盖不到「loadMod 是否把 mod 定义快照注入 core」这条缝。
  describe('属性修正声明 attribute_mods（声明式来源 E2E）', () => {
    it('装备/被动技能/天赋经真实 loadMod 生效（含 per_level 等级缩放与撤销后无漂移）', async () => {
      errorReporter.clear()   // ⑤ 断言全局上报表 → 不依赖本文件其他用例的残留
      const loader = new ModLoader()
      await loader.loadMod('test-mod')
      const p = entitySystem.get('character', 'player') as any
      // 闸门：属性已定义但无任何修正来源 → 裸值
      expect(readRawAttr(p, '修正测试值')).toBe(100)
      expect(getEntityAttr(p, '修正测试值')).toBe(100)

      // ① 装备（accessory = equipment.toml 的真实槽位）
      p.equipment.accessory = '测试护腕'
      expect(getEntityAttr(p, '修正测试值')).toBe(105)          // 100 + 5

      // ② 被动技能：1 级 = flat 本身（玩家本来没有这个技能 → setEntityAttr 落不到 abilities，直接写状态）
      p.abilities.修正测试棍法 = { level: 1, xp: 0 }
      expect(getEntityAttr(p, '修正测试值')).toBe(115)          // 100 + 5 + 10
      // 3 级 = flat + per_level×(3−1) = 14 → 只有等级真的流进管线才可能得到 119（等级被忽略则仍是 115）
      p.abilities.修正测试棍法.level = 3
      expect(getEntityAttr(p, '修正测试值')).toBe(119)          // 100 + 5 + 14

      // ③ 天赋（1 级 = flat；2 级 = flat + per_level×(2−1)）
      p.talents.修正测试天赋 = 1
      expect(getEntityAttr(p, '修正测试值')).toBe(139)          // 100 + 5 + 14 + 20
      p.talents.修正测试天赋 = 2
      expect(getEntityAttr(p, '修正测试值')).toBe(144)          // 100 + 5 + 14 + 25

      // ④ 撤销：脱下装备 + 技能掉 0 级 + 失去天赋 → 立即回裸值（推导式，无通知、无注销路径）
      delete p.equipment.accessory
      p.abilities.修正测试棍法.level = 0
      delete p.talents.修正测试天赋
      expect(getEntityAttr(p, '修正测试值')).toBe(100)
      // 再写一次裸值（版本自增 → 缓存必须失效）仍为 100：证明不是"命中撤销前的旧缓存"
      setEntityAttr(p, '修正测试值', 100)
      expect(getEntityAttr(p, '修正测试值')).toBe(100)

      // ⑤ 合法声明（含能力/天赋的 per_level）不得被加载期校验误报
      expect(errorReporter.getErrors().filter(e => e.message.includes('attribute_mods'))).toEqual([])
    })
  })

  // ── 运行时修正清单 × 注入游戏时钟（计划三）──────────────────────────────────
  // 修正能挂上去（125）不算难点，难的是**到点自己消失**：core 不 import game-context，
  // 时钟由 loadMod 注入（configureAttributeEval({ nowMinutes })）。未注入 = 条目一律不过期，
  // 下面两条断言会双双停在 125（D3 隐形失效）。
  describe('运行时修正的时钟注入（计划三）', () => {
    it('时钟注入：真实 loadMod 后，带到期时刻的运行时修正按游戏时间生效/失效', async () => {
      const loader = new ModLoader()
      await loader.loadMod('test-mod')
      const p = entitySystem.get('character', 'player') as any
      expect(getEntityAttr(p, '修正测试值')).toBe(100)

      registerRuntimeMod(p, { id: 'status:测试', attr: '修正测试值', flat: 25, expiresAt: 1e15 }, 25)
      expect(getEntityAttr(p, '修正测试值')).toBe(125)

      registerRuntimeMod(p, { id: 'status:测试', attr: '修正测试值', flat: 25, expiresAt: 0 }, 25)
      // expiresAt = 0 → 立即过期；强度相等 → 顶上（换成已过期的那条）
      expect(getEntityAttr(p, '修正测试值')).toBe(100)
    })

    // 注释：上一条只能证明"时钟被接上了"，证不了"时钟被**惰性**读取"。若注入的是
    // loadMod 时刻的快照（nowMinutes = () => 快照值），上一条照样绿——本条是那条缺陷的唯一探针：
    // 同一进程内推进游戏时间，中间不重新 loadMod、不重挂条目、不手动通知，只有每次求值现读时钟
    // 才可能让 now >= expiresAt 成立。
    it('时钟是惰性读取：推进游戏时间到点后修正自动失效（快照时钟会红）', async () => {
      const loader = new ModLoader()
      await loader.loadMod('test-mod')
      const p = entitySystem.get('character', 'player') as any
      const t0 = gameContext.getContext().time
      // 固定到一个整点起点，让 29/1 分钟的推进不跨小时（避开 hour_changed 的噪声）
      gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
      try {
        const now = gameTimeToTotalMinutes(gameContext.getContext().time)
        registerRuntimeMod(p, { id: 'status:计时', attr: '修正测试值', flat: 25, expiresAt: now + 30 }, 25)
        expect(getEntityAttr(p, '修正测试值')).toBe(125)

        // 未到点：+29 分钟仍生效
        await gameContext.advanceTime(29)
        expect(getEntityAttr(p, '修正测试值')).toBe(125)

        // 到点：now = t0 + 30 = expiresAt（now >= expiresAt 即失效）→ 回裸值 100
        await gameContext.advanceTime(1)
        expect(getEntityAttr(p, '修正测试值')).toBe(100)
        // 过期条目被就地剪除（不留残骸随存档往返）
        expect(p.attr_mods).toEqual([])
      } finally {
        gameContext.setTime(t0)
      }
    })
  })

  // ── attribute_mods 加载期校验（作者写错的四类声明）──────────────────────────
  // 用 makeMap 注入合成 TOML（同「item 校验」「quest 加载期校验」惯例）：坏数据不进真实文件，
  // 否则每次 loadMod 都报错并污染全量测试。走 parseModData = loadMod 的同一加载期校验入口。
  describe('attribute_mods 加载期校验', () => {
    beforeEach(() => {
      errorReporter.clear()
    })

    const modErrors = () => errorReporter.getErrors()
      .filter(e => e.severity === 'error' && e.source === 'mod-loader')

    it('attribute_mods 不是数组 → error', () => {
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/abilities/bad-mods.toml': [
          '[abilities]',
          '[abilities."坏声明棍法"]',
          'name = "坏声明棍法"',
          'type = "passive"',
          'max_level = 5',
          'tags = ["combat_passive"]',
          'attribute_mods = "不是数组"',
        ].join('\n'),
      }))
      expect(modErrors().some(e => e.message.includes('坏声明棍法') && e.message.includes('attribute_mods 必须是数组'))).toBe(true)
    })

    it('attribute_mods 引用未定义属性 → error（属性有效值层的闸门以定义为前提）', () => {
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/items/bad-mod-attr.toml': [
          '[items]',
          '[items."坏护腕"]',
          'id = "坏护腕"',
          'name = "坏护腕"',
          'type = "clothing"',
          'stackable = false',
          'use = "equip"',
          'attribute_mods = [ { attr = "不存在的属性", flat = 1 } ]',
        ].join('\n'),
      }))
      expect(modErrors().some(e => e.message.includes('坏护腕') && e.message.includes('不存在的属性'))).toBe(true)
    })

    it('attribute_mods 没给 flat/percent/set → error（字段名拼错 = 静默失效）', () => {
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/abilities/empty-mods.toml': [
          '[abilities]',
          '[abilities."空修正棍法"]',
          'name = "空修正棍法"',
          'type = "passive"',
          'max_level = 5',
          'tags = ["combat_passive"]',
          'attribute_mods = [ { attr = "修正测试值" } ]',
        ].join('\n'),
      }))
      expect(modErrors().some(e => e.message.includes('空修正棍法') && e.message.includes('至少要给 flat/percent/set 之一'))).toBe(true)
    })

    it('装备用 per_level → error；能力用 per_level → 合法（有等级概念，只拦装备那条）', () => {
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/items/bad-per-level.toml': [
          '[items]',
          '[items."坏等级护腕"]',
          'id = "坏等级护腕"',
          'name = "坏等级护腕"',
          'type = "clothing"',
          'stackable = false',
          'use = "equip"',
          'attribute_mods = [ { attr = "修正测试值", flat = 1, per_level = 2 } ]',
        ].join('\n'),
        '/mods/test-mod/definitions/abilities/ok-per-level.toml': [
          '[abilities]',
          '[abilities."合法等级棍法"]',
          'name = "合法等级棍法"',
          'type = "passive"',
          'max_level = 5',
          'tags = ["combat_passive"]',
          'attribute_mods = [ { attr = "修正测试值", flat = 1, per_level = 2 } ]',
        ].join('\n'),
      }))
      // Fix 3：只筛本用例自己种下的那两个定义 —— 不筛的话断言会耦合到整个夹具清单的
      // per_level 用量（将来任何物品夹具一用 per_level 就红，而规则本身没坏）
      const perLevelErrs = modErrors().filter(e =>
        e.message.includes('per_level')
        && (e.message.includes('坏等级护腕') || e.message.includes('合法等级棍法')))
      expect(perLevelErrs.some(e => e.message.includes('坏等级护腕'))).toBe(true)
      // 正对照：能力（有等级）用 per_level 不报 → 本用例种下的两条定义里只有装备那一条
      expect(perLevelErrs).toHaveLength(1)
      expect(perLevelErrs.some(e => e.message.includes('合法等级棍法'))).toBe(false)
    })

    // 注释：per_level 类型校验（Fix wave 2026-09-22）——`per_level = "2"`（TOML 字符串）原先
    // 过了加载期、运行期被 scaleByLevel 当"无缩放"静默吞掉（无声失效，正是本校验器存在的理由）
    it('per_level 是字符串（TOML 写成 "2"）→ error（原先静默不缩放）', () => {
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/abilities/bad-per-level-type.toml': [
          '[abilities]',
          '[abilities."字符串等级棍法"]',
          'name = "字符串等级棍法"',
          'type = "passive"',
          'max_level = 5',
          'tags = ["combat_passive"]',
          'attribute_mods = [ { attr = "修正测试值", flat = 1, per_level = "2" } ]',
        ].join('\n'),
      }))
      const errs = modErrors().filter(e => e.message.includes('字符串等级棍法'))
      expect(errs.some(e => e.message.includes('per_level') && e.message.includes('不是有限数字'))).toBe(true)
      // 报错须点名 owner + 属性 id，并给出「per_level 必须是数字（TOML 字符串最可能）」的建议
      expect(errs.some(e => e.message.includes('修正测试值') && e.suggestion?.includes('per_level'))).toBe(true)
    })

    // 正对照：数字 per_level（含非整数）在能力/天赋上都不得报 —— 校验只拦非数字
    it('per_level 是数字（能力 + 天赋，含小数）→ 不报', () => {
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/abilities/ok-per-level-type.toml': [
          '[abilities]',
          '[abilities."数值等级棍法"]',
          'name = "数值等级棍法"',
          'type = "passive"',
          'max_level = 5',
          'tags = ["combat_passive"]',
          'attribute_mods = [ { attr = "修正测试值", flat = 1, per_level = 2.5 } ]',
        ].join('\n'),
        '/mods/test-mod/definitions/per-level-type-check/talents.toml': [
          '[talents]',
          '[talents."数值等级天赋"]',
          'name = "数值等级天赋"',
          'description = "per_level 类型校验正对照（数字 → 不报）"',
          'max = 5',
          'attribute_mods = [ { attr = "修正测试值", flat = 2, per_level = 3 } ]',
        ].join('\n'),
      }))
      const errs = modErrors().filter(e =>
        e.message.includes('数值等级棍法') || e.message.includes('数值等级天赋'))
      expect(errs).toEqual([])
    })

    // ── 状态定义侧（计划三）：attribute_mods / stack_mods / stack_decay ──────────────
    it('状态定义的 attribute_mods/stack_mods 加载期校验：per_level 报错、未知状态报错', () => {
      errorReporter.clear()
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/status-effects.toml': [
          '[status-effects."坏状态"]',
          'name = "坏状态"',
          'description = "x"',
          'category = "debuff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'attribute_mods = [ { attr = "修正测试值", flat = 1, per_level = 2 } ]',
          'stack_mods = [ { status = "不存在的状态", value = -1 } ]',
        ].join('\n'),
      }))
      const errs = errorReporter.getErrors().filter(e => e.severity === 'error')
      expect(errs.some(e => e.message.includes('per_level'))).toBe(true)
      expect(errs.some(e => e.message.includes('不存在的状态'))).toBe(true)
    })

    it('stack_mods.value / stack_decay 非法值 → error；真实夹具零误报（正对照）', () => {
      errorReporter.clear()
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/status-effects.toml': [
          '[status-effects."坏层数状态"]',
          'name = "坏层数状态"',
          'description = "x"',
          'category = "debuff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          // 自引用（已定义）→ 只测 value 这一条分支；0 层 = 没写
          'stack_mods = [ { status = "坏层数状态", value = 0 } ]',
          // every = 0 → 永不衰减（等于没写）；amount = -1 → 反向增长
          'stack_decay = { every = 0, amount = -1 }',
        ].join('\n'),
      }))
      const errs = errorReporter.getErrors().filter(e => e.severity === 'error')
      expect(errs.some(e => e.message.includes('坏层数状态') && e.message.includes('非零整数'))).toBe(true)
      expect(errs.some(e => e.message.includes('stack_decay.every'))).toBe(true)
      expect(errs.some(e => e.message.includes('stack_decay.amount'))).toBe(true)

      // 正对照：真实夹具（修正测试护体 → 修正测试层数 的 stack_mods、修正测试层数 的 stack_decay）
      // 是合法声明，加载期不得报任何 error —— 拦住"校验写得太严把所有夹具都判死"这类过报
      errorReporter.clear()
      parseModData('test-mod', makeMap())
      const real = errorReporter.getErrors().filter(e => e.severity === 'error')
      expect(real.filter(e => e.message.includes('修正测试'))).toEqual([])
    })

    // 2026-09-23 审计 Fix 3：同一声明里同一 attr 出现两条 → registerRuntimeMod 按 (id, attr) 顶替，
    // **只有最后一条生效**（探针：flat 25 + percent 0.5 → 有效值 150，而非装备那样的累加 187.5），
    // 且存活条目还带着被丢弃那条的 strength。一个概念两种结局 → 加载期 error。
    it('状态 attribute_mods 重复属性 → error（静默只留最后一条）', () => {
      errorReporter.clear()
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/status-effects.toml': [
          '[status-effects."重复修正状态"]',
          'name = "重复修正状态"',
          'description = "x"',
          'category = "buff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'attribute_mods = [ { attr = "修正测试值", flat = 25 }, { attr = "修正测试值", percent = 0.5 } ]',
        ].join('\n'),
      }))
      const errs = errorReporter.getErrors().filter(e => e.severity === 'error')
      const dup = errs.find(e => e.message.includes('重复修正状态') && e.message.includes('顶替'))
      expect(dup).toBeDefined()
      expect(dup!.message).toContain('修正测试值')
      expect(dup!.suggestion).toContain('flat')          // 建议必须给出口（合并成一条 / 拆两个属性）
      expect(dup!.suggestion).toContain('累加')           // 点明与装备定义的语义差异

      // 正对照①：同一状态里**不同**属性的两条 → 合法，零 error
      errorReporter.clear()
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/status-effects.toml': [
          '[status-effects."双属性状态"]',
          'name = "双属性状态"',
          'description = "x"',
          'category = "buff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'attribute_mods = [ { attr = "修正测试值", flat = 25 }, { attr = "attack", flat = 3 } ]',
        ].join('\n'),
      }))
      expect(errorReporter.getErrors().filter(e => e.severity === 'error')).toEqual([])

      // 正对照②：现役夹具（每种状态最多一条/属性）整体零 error
      errorReporter.clear()
      parseModData('test-mod', makeMap())
      expect(errorReporter.getErrors().filter(e => e.severity === 'error')).toEqual([])
    })

    // 2026-09-23 审计 Fix 4：规格要求「状态 duration 必须是有限数字（-1 = 永久）」。
    // 判据 = Number.isFinite(duration) && (duration === -1 || duration > 0)：
    // 缺省 → expiresAt = now + undefined = NaN（状态永不到期 + 视图 NaN）；字符串 "360" →
    // 字符串拼接 → 同样永不到期；0/负数（-1 之外）→ 施加即过期。
    it('状态 duration 缺省 / 字符串 / 0 / 非 -1 负数 → error；正数与 -1 零误报', () => {
      const bad = (name: string, line: string | null): void => {
        const lines = [
          `[status-effects."${name}"]`,
          `name = "${name}"`,
          'description = "x"',
          'category = "buff"',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
        ]
        if (line !== null) lines.splice(4, 0, line)   // duration 写在 category 之后（位置不影响校验）
        parseModData('test-mod', makeMap({
          '/mods/test-mod/definitions/status-effects.toml': lines.join('\n'),
        }))
      }
      for (const [name, line] of [
        ['缺时长状态', null],
        ['字符串时长状态', 'duration = "360"'],
        ['零时长状态', 'duration = 0'],
        ['负时长状态', 'duration = -5'],
        ['NaN时长状态', 'duration = nan'],
      ] as [string, string | null][]) {
        errorReporter.clear()
        bad(name, line)
        const errs = errorReporter.getErrors().filter(e => e.severity === 'error')
        expect(errs.some(e => e.message.includes(name) && e.message.includes('duration'))).toBe(true)
      }

      // 正对照：正数（真实夹具 120/180/300/360/600）+ 永久 -1 都合法
      errorReporter.clear()
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/status-effects.toml': [
          '[status-effects."合法永久状态"]',
          'name = "合法永久状态"',
          'description = "x"',
          'category = "buff"',
          'duration = -1',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
        ].join('\n'),
      }))
      expect(errorReporter.getErrors().filter(e => e.severity === 'error')).toEqual([])
      errorReporter.clear()
      parseModData('test-mod', makeMap())
      expect(errorReporter.getErrors().filter(e => e.severity === 'error')).toEqual([])
    })

    // 计划三加固（2026-09-22）：状态钩子改属性 = 写基础值 → 临时加成永久沉淀（探针实证：    // buff 期间一次 ×2 成长把 +10 烘死，raw 30→40）。on_apply/on_remove 判 error；
    // tick_effects 是**逐次增量**（伤害/回复的本义）→ 刻意放行，见 validateAttributeMods 注释。
    it('on_apply_effects / on_remove_effects 用 modify_attribute 改属性 → error（临时加成永久沉淀）', () => {
      errorReporter.clear()
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/status-effects.toml': [
          '[status-effects."坏施加状态"]',
          'name = "坏施加状态"',
          'description = "x"',
          'category = "buff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'on_apply_effects = [ { type = "modify_attribute", params = { attr = "修正测试值", value = 10, target = "self" } } ]',
          'on_remove_effects = [ { type = "modify_attribute", params = { attr = "修正测试值", value = -10, target = "self" } } ]',
        ].join('\n'),
      }))
      const errs = errorReporter.getErrors().filter(e => e.severity === 'error' && e.source === 'mod-loader')
      // 两个钩子各自点名（消息含状态名 + 钩子名 + 后果）
      expect(errs.some(e => e.message.includes('坏施加状态') && e.message.includes('on_apply_effects') && e.message.includes('永久污染基础值'))).toBe(true)
      expect(errs.some(e => e.message.includes('坏施加状态') && e.message.includes('on_remove_effects') && e.message.includes('永久污染基础值'))).toBe(true)
      // 建议必须指路：attribute_mods（临时修正）
      expect(errs.some(e => e.message.includes('坏施加状态') && e.suggestion?.includes('attribute_mods'))).toBe(true)
    })

    it('含 permanent = true → 放行（作者显式声明"一次性永久改变"）；permanent = false 仍报', () => {
      errorReporter.clear()
      const mod = parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/status-effects.toml': [
          '[status-effects."合法永久状态"]',
          'name = "合法永久状态"',
          'description = "x"',
          'category = "debuff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          // 施加瞬间造成 50 点伤害：有意的一次性永久改变，不是"生效期间的临时加成"
          'on_apply_effects = [ { type = "modify_attribute", params = { attr = "hp", value = -50, permanent = true } } ]',
          '[status-effects."坏非永久状态"]',
          'name = "坏非永久状态"',
          'description = "x"',
          'category = "buff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          // permanent = false（或漏写）= 没声明意图 → 默认安全，仍判 error
          'on_apply_effects = [ { type = "modify_attribute", params = { attr = "hp", value = 10, permanent = false } } ]',
        ].join('\n'),
      }))
      const errs = errorReporter.getErrors().filter(e => e.severity === 'error' && e.source === 'mod-loader')
      // ① 显式永久意图 → 零 error，且数据真的加载进来了（params 未被吞）
      expect(errs.filter(e => e.message.includes('合法永久状态'))).toEqual([])
      expect(mod.statusEffects['合法永久状态']?.on_apply_effects?.[0]?.params?.permanent).toBe(true)
      // ② permanent = false 不等于声明了永久意图 → 仍报，且建议里给出 permanent = true 这条出口
      const bad = errs.filter(e => e.message.includes('坏非永久状态'))
      expect(bad.some(e => e.message.includes('on_apply_effects') && e.message.includes('永久污染基础值'))).toBe(true)
      expect(bad.some(e => e.suggestion?.includes('permanent = true'))).toBe(true)
      expect(bad.some(e => e.suggestion?.includes('attribute_mods'))).toBe(true)
    })

    it('tick_effects 用 modify_attribute **不报**（逐次增量 = 伤害/回复，非临时修正沉淀）', () => {
      errorReporter.clear()
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/status-effects.toml': [
          '[status-effects."坏tick状态"]',
          'name = "坏tick状态"',
          'description = "x"',
          'category = "debuff"',
          'duration = 60',
          'tick_interval = 60',
          'stackable = false',
          'max_stack = 1',
          'tick_effects = [ { type = "modify_attribute", params = { attr = "hp", value = -5, target = "self" } } ]',
        ].join('\n'),
      }))
      expect(errorReporter.getErrors().filter(e => e.message.includes('modify_attribute'))).toEqual([])
      // 现役内容同形（h-core 默认 中毒 / test-mod 中毒 都是 tick_effects + modify_attribute）：
      // 真实夹具整体加载也不得因本规则报一条
      errorReporter.clear()
      parseModData('test-mod', makeMap())
      expect(errorReporter.getErrors().filter(e => e.message.includes('modify_attribute'))).toEqual([])
    })

    it('正对照：只用 attribute_mods 的合法状态 + 现役三个修正测试夹具 → 零 error', () => {
      errorReporter.clear()
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/status-effects.toml': [
          '[status-effects."合法修正状态"]',
          'name = "合法修正状态"',
          'description = "x"',
          'category = "buff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'attribute_mods = [ { attr = "修正测试值", flat = 25 } ]',
        ].join('\n'),
      }))
      expect(errorReporter.getErrors().filter(e => e.severity === 'error')).toEqual([])

      // 现役夹具（修正测试状态/护体/层数 = attribute_mods + stack_mods + stack_decay）整体加载零 error
      errorReporter.clear()
      parseModData('test-mod', makeMap())
      const real = errorReporter.getErrors().filter(e => e.severity === 'error')
      expect(real.filter(e => e.message.includes('修正测试'))).toEqual([])
    })

    // ── 2026-09-22 终审 Fix 2：叠加声明自洽性（stackable = true 与 max_stack <= 1 自相矛盾）──
    it('stackable = true 但 max_stack <= 1 → error（自相矛盾声明；可叠的正对照零 error）', () => {
      errorReporter.clear()
      const mod = parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/status-effects.toml': [
          '[status-effects."坏叠加状态"]',
          'name = "坏叠加状态"',
          'description = "x"',
          'category = "buff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = true',
          'max_stack = 1',
          '[status-effects."好叠加状态"]',
          'name = "好叠加状态"',
          'description = "x"',
          'category = "buff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = true',
          'max_stack = 3',
        ].join('\n'),
      }))
      const errs = errorReporter.getErrors().filter(e => e.severity === 'error' && e.source === 'mod-loader')
      const bad = errs.filter(e => e.message.includes('坏叠加状态'))
      expect(bad.some(e => e.message.includes('max_stack') && e.message.includes('自相矛盾'))).toBe(true)
      expect(bad.some(e => e.suggestion?.includes('max_stack = 3') && e.suggestion?.includes('打到 N'))).toBe(true)
      // 正对照：stackable = true + max_stack = 3（真可叠）不得报错，且两条数据都真的加载进来
      expect(errs.filter(e => e.message.includes('好叠加状态'))).toEqual([])
      expect(mod.statusEffects['好叠加状态']?.max_stack).toBe(3)
      // 现役夹具（醉意 = stackable true + max_stack 3）整体加载零 error —— 不误伤真可叠的状态
      errorReporter.clear()
      parseModData('test-mod', makeMap())
      expect(errorReporter.getErrors().filter(e => e.severity === 'error')).toEqual([])
    })

    // ── 2026-09-22 终审 Fix 1：D5 拒绝路径静默吞掉 on_apply_effects（加载期 warning 点名陷阱）──
    // 裁定：**不**让拒绝路径跑副作用（D5「什么都不发生」是字面语义），改为把这个陷阱显式化。
    it('有层数概念 + on_apply_effects → warning（含 stack_decay 形态）；无层数概念 → 不报', () => {
      errorReporter.clear()
      const mod = parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/status-effects.toml': [
          // ① 可叠（isStackable：stackable = true + max_stack > 1）
          '[status-effects."层数钩子状态"]',
          'name = "层数钩子状态"',
          'description = "x"',
          'category = "debuff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = true',
          'max_stack = 3',
          'on_apply_effects = [ { type = "modify_attribute", params = { attr = "hp", value = -5, permanent = true } } ]',
          // ② 会衰减（stack_decay）——层数概念的另一条理由
          '[status-effects."衰减钩子状态"]',
          'name = "衰减钩子状态"',
          'description = "x"',
          'category = "debuff"',
          'duration = 600',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'stack_decay = { every = 60, amount = 1 }',
          'on_apply_effects = [ { type = "modify_attribute", params = { attr = "hp", value = -5, permanent = true } } ]',
          // ③ 无层数概念（不可叠、不衰减）→ 走不到"打不动"分支，不报
          '[status-effects."无层数钩子状态"]',
          'name = "无层数钩子状态"',
          'description = "x"',
          'category = "debuff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'on_apply_effects = [ { type = "modify_attribute", params = { attr = "hp", value = -5, permanent = true } } ]',
        ].join('\n'),
      }))
      const warns = errorReporter.getErrors().filter(e => e.severity === 'warning' && e.message.includes('on_apply_effects'))
      expect(warns).toHaveLength(2)                                  // 恰好两条（③ 不报）
      expect(warns.some(e => e.message.includes('层数钩子状态') && e.message.includes('被拒'))).toBe(true)
      expect(warns.some(e => e.message.includes('衰减钩子状态'))).toBe(true)
      expect(warns.every(e => !e.message.includes('无层数钩子状态'))).toBe(true)
      // 建议必须指路：tick_effects（周期性）或 stack_add（加法恒生效）
      expect(warns.every(e => e.suggestion?.includes('tick_effects') && e.suggestion?.includes('stack_add'))).toBe(true)
      // 三个状态的数据都真的加载进来（warning 不拦加载）
      expect(Object.keys(mod.statusEffects)).toEqual(expect.arrayContaining(['层数钩子状态', '衰减钩子状态', '无层数钩子状态']))
      // 现役内容（h-core/test-mod 的状态都没有 on_apply_effects）整体加载零 warning
      errorReporter.clear()
      parseModData('test-mod', makeMap())
      expect(errorReporter.getErrors().filter(e => e.severity === 'warning' && e.message.includes('on_apply_effects'))).toEqual([])
    })

    // 2026-09-22 终审 M-3：`params.permanent === true` 的放行分支此前只被真实数据间接走到
    it('params.permanent = true 的状态钩子 → 零 error（作者显式声明"一次性永久改变"）', () => {
      errorReporter.clear()
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/status-effects.toml': [
          '[status-effects."永久钩子状态"]',
          'name = "永久钩子状态"',
          'description = "x"',
          'category = "debuff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'on_apply_effects = [ { type = "modify_attribute", params = { attr = "hp", value = -50, permanent = true } } ]',
        ].join('\n'),
      }))
      expect(errorReporter.getErrors().filter(e => e.severity === 'error')).toEqual([])
    })
  })

  it('should populate condition registry after loading mod', async () => {
    const loader = new ModLoader()
    await loader.loadMod('test-mod')
    const fields = conditionRegistry.getAllFields()
    expect(fields.some(f => f.path === 'player.hp' && f.source === 'attributes.toml')).toBe(true)
    expect(fields.some(f => f.path === 'character.{id}.hp' && f.source === 'attributes.toml')).toBe(true)
    expect(fields.some(f => f.path === 'player.hp' && f.source === 'bindings:combat-base')).toBe(true)
    expect(fields.some(f => f.path === 'player.attack' && f.source === 'bindings:combat-base')).toBe(true)
    expect(fields.some(f => f.path === 'location.id' && f.source === 'engine')).toBe(true)
    expect(fields.some(f => f.path === 'game.time.hour' && f.source === 'engine')).toBe(true)
    expect(fields.some(f => f.path === 'player.defense' && f.source === 'attributes.toml')).toBe(true)
  })

  it('should throw with file path when template resolution fails', () => {
    const badMap = makeMap({
      '/mods/test-mod/characters/roster.toml': [
        '[[roster]]',
        'id = "orphan"',
        'template = "nonexistent_template"',
        'name = "孤儿"',
      ].join('\n'),
    })
    expect(() => parseModData('test-mod', badMap)).toThrow(
      /roster\.toml.*nonexistent_template/,
    )
  })

  describe('random event data loading', () => {
    beforeEach(() => {
      errorReporter.clear()
    })

    it('loads events from definitions/events/*.toml accumulatively', () => {
      const mod = parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/events/move.toml': [
          '[[events]]',
          'id = "move_see_swordsman"',
          'behavior = "move"',
          'type = 0',
          'text = "遇到剑客"',
          'effects = [{ type = "modify_attribute", params = { attr = "体力", value = -5, target = "self" } }]',
        ].join('\n'),
      }))
      const moveEvents = (mod.events ?? []).filter(e => e.behavior === 'move')
      expect(moveEvents).toHaveLength(1)
      expect(moveEvents[0].id).toBe('move_see_swordsman')
      expect(moveEvents[0].type).toBe(0)
      expect(moveEvents[0].text).toBe('遇到剑客')
      expect(moveEvents[0].effects).toHaveLength(1)
    })

    it('reports error for event missing id', () => {
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/events/bad.toml': [
          '[[events]]',
          'behavior = "move"',
          'type = 0',
        ].join('\n'),
      }))
      const errs = errorReporter.getErrorsBySource('mod-loader')
      expect(errs.some(e => e.severity === 'error' && e.message.includes('id'))).toBe(true)
    })

    it('reports error for event missing behavior', () => {
      parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/events/bad2.toml': [
          '[[events]]',
          'id = "no_behavior"',
          'type = 0',
        ].join('\n'),
      }))
      const errs = errorReporter.getErrorsBySource('mod-loader')
      expect(errs.some(e => e.severity === 'error' && e.message.includes('behavior'))).toBe(true)
    })
  })

  // ═══════ 能力存储架构（2026-08-11 批：目录拆分 + 按需展开）═══════
  describe('ability storage（目录拆分 + 按需展开）', () => {
    it('definitions/abilities/ 目录拆分合并 + 单文件兼容 + mod 覆盖插件默认', () => {
      const mod = parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/abilities/sword.toml': [
          '[abilities]',
          '[abilities."青峰剑法"]',
          'name = "青峰剑法"',
          'type = "passive"',
          'max_level = 5',
          'tags = ["combat_active", "sword"]',
        ].join('\n'),
        '/mods/test-mod/definitions/abilities/internal.toml': [
          '[abilities]',
          '[abilities."混元劲"]',
          'name = "混元劲"',
          'type = "passive"',
          'max_level = 10',
          'tags = ["internal"]',
        ].join('\n'),
      }))
      expect(mod.abilities['青峰剑法']).toBeDefined()  // 目录文件 1
      expect(mod.abilities['混元劲']).toBeDefined()    // 目录文件 2
      expect(mod.abilities['华山剑法']).toBeDefined()  // 单文件兼容（test-mod abilities.toml）
    })

    it('按需展开：角色只拥有数据写了的能力（卡能力由 attributes 落位）', () => {
      const mod = parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/abilities/condition.toml': [
          '[abilities]',
          '[abilities."房中术"]',
          'name = "房中术"',
          'type = "passive"',
          'max_level = 3',
          'tags = ["abl"]',
          'mode = "condition"',
          '[[abilities."房中术".upgrades]]',
          'needs = [{ type = "experience", id = 80, value = 5 }]',
        ].join('\n'),
        '/mods/test-mod/characters/roster.toml': [
          '[[roster]]',
          'id = "on_demand_demo"',
          'template = "base-human"',
          'name = "按需示范"',
          'abilities = { "华山剑法" = 3 }',
        ].join('\n'),
      }))
      const char = mod.entities.get('character')!.get('on_demand_demo') as any
      // 数据写了 → 展开
      expect(char.abilities['华山剑法']).toEqual({ level: 3, xp: 0 })
      // 未写的 xp 模式能力 → 无条目（按需，2026-08-11）
      expect(char.abilities['采药']).toBeUndefined()
      // condition 模式能力 → 全量注入 0 级（checkUpgrade 升级遍历入口，经验→升级联动依赖）
      expect(char.abilities['房中术']).toEqual({ level: 0, xp: 0 })
    })

    it('经验→能力升级联动：condition 能力有经验门槛时无条目也能被 checkUpgrade 遍历', () => {
      const mod = parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/abilities/condition.toml': [
          '[abilities]',
          '[abilities."房中术"]',
          'name = "房中术"',
          'type = "passive"',
          'max_level = 3',
          'tags = ["abl"]',
          'mode = "condition"',
          '[[abilities."房中术".upgrades]]',
          'needs = [{ type = "experience", id = 80, value = 5 }]',
        ].join('\n'),
        '/mods/test-mod/characters/roster.toml': [
          '[[roster]]',
          'id = "link_demo"',
          'template = "base-human"',
          'name = "联动示范"',
        ].join('\n'),
      }))
      const char = mod.entities.get('character')!.get('link_demo') as any
      // 角色数据没写房中术——但 condition 注入保证条目存在（升级入口）
      expect(char.abilities['房中术']).toEqual({ level: 0, xp: 0 })
    })

    it('注入链路端到端：目录 condition 能力 → 角色注入 → checkUpgrade 真实升级（经验门槛）', () => {
      const map = makeMap({
        '/mods/test-mod/definitions/abilities/condition.toml': [
          '[abilities]',
          '[abilities."房中术"]',
          'name = "房中术"',
          'type = "passive"',
          'max_level = 3',
          'tags = ["abl"]',
          'mode = "condition"',
          '[[abilities."房中术".upgrades]]',
          'needs = [{ type = "experience", id = 80, value = 5 }]',
        ].join('\n'),
        '/mods/test-mod/characters/roster.toml': [
          '[[roster]]',
          'id = "link_e2e"',
          'template = "base-human"',
          'name = "联动端到端"',
          'experience = { "80" = 5 }',
        ].join('\n'),
      })
      const mod = parseModData('test-mod', map)
      ;(modLoader as any).loadedMod = mod
      const char = mod.entities.get('character')!.get('link_e2e') as any
      entitySystem.register('character', 'link_e2e', char)
      // 注入条目存在 → checkUpgrade 遍历 → 经验门槛满足 → 升级
      checkUpgrade('link_e2e')
      expect(char.abilities['房中术'].level).toBe(1)
    })
  })
})

// ═══════ 物品存储（2026-08-12：目录拆分 + 插件默认 + 重复校验）═══════
describe('item storage（目录拆分 + 覆盖 + 重复校验）', () => {
  it('definitions/items/ 目录拆分合并 + 单文件兼容 + 插件默认覆盖', () => {
    const mod = parseModData('test-mod', makeMap({
      '/src/plugins/h-core/data/default/items/h-drugs.toml': [
        '[items]',
        '[items."媚药"]',
        'name = "媚药"',
        'type = "consumable"',
        'use = ["h_drug"]',
        'body_slot = -1',
        'price = 100',
      ].join('\n'),
      '/mods/test-mod/definitions/items/drugs.toml': [
        '[items]',
        '[items."金疮药"]',
        'name = "金疮药"',
        'type = "consumable"',
        'use = ["self"]',
        'effects = [{ type = "modify_attribute", params = { attr = "hp", value = 20, target = "self" } }]',
      ].join('\n'),
      '/mods/test-mod/definitions/items/misc.toml': [
        '[items]',
        '[items."江湖令"]',
        'name = "江湖令"',
        'type = "key"',
        'use = []',
      ].join('\n'),
    }))
    expect(mod.items['金疮药']).toBeDefined()   // 目录文件 1
    expect(mod.items['江湖令']).toBeDefined()   // 目录文件 2
    expect(mod.items['媚药']).toBeDefined()     // 插件默认
    expect(mod.items['媚药'].price).toBe(100)
    // 单文件 items.toml 兼容（test-mod items.toml 现有物品）
    expect(mod.items['布衣']).toBeDefined()
  })

  it('mod 覆盖插件默认：同 id 深合并 mod 优先', () => {
    const mod = parseModData('test-mod', makeMap({
      '/src/plugins/h-core/data/default/items/h-drugs.toml': [
        '[items]',
        '[items."媚药"]',
        'name = "媚药"',
        'type = "consumable"',
        'price = 100',
      ].join('\n'),
      '/mods/test-mod/definitions/items/drugs.toml': [
        '[items]',
        '[items."媚药"]',
        'name = "媚药"',
        'price = 200',
      ].join('\n'),
    }))
    expect(mod.items['媚药'].price).toBe(200)
  })

  it('插件默认 + 两个 mod 文件同 id → 第二个报重复 error（插件层 id 也需 mod 层去重）', () => {
    errorReporter.clear()
    parseModData('test-mod', makeMap({
      '/src/plugins/h-core/data/default/items/h-drugs.toml': [
        '[items]',
        '[items."媚药"]',
        'name = "媚药"',
        'type = "consumable"',
        'price = 100',
      ].join('\n'),
      '/mods/test-mod/definitions/items/drugs.toml': [
        '[items]',
        '[items."媚药"]',
        'name = "媚药"',
        'price = 200',
      ].join('\n'),
      '/mods/test-mod/definitions/items/food.toml': [
        '[items]',
        '[items."媚药"]',
        'name = "媚药"',
        'price = 300',
      ].join('\n'),
    }))
    const err = errorReporter.getErrors().find(e => e.severity === 'error' && e.message.includes('媚药') && e.message.includes('重复'))
    expect(err).toBeDefined()
  })

  it('mod 文件间同 id 重复 → error 上报', () => {
    errorReporter.clear()
    parseModData('test-mod', makeMap({
      '/mods/test-mod/definitions/items/drugs.toml': [
        '[items]',
        '[items."金疮药"]',
        'name = "金疮药"',
        'type = "consumable"',
      ].join('\n'),
      '/mods/test-mod/definitions/items/food.toml': [
        '[items]',
        '[items."金疮药"]',
        'name = "金疮药"',
        'type = "consumable"',
      ].join('\n'),
    }))
    const err = errorReporter.getErrors().find(e => e.severity === 'error' && e.message.includes('金疮药') && e.message.includes('重复'))
    expect(err).toBeDefined()
  })
})

// ═══════ 模板共享引用（audit-a C1——同模板角色/模板缓存零共享）═══════
describe('模板共享引用（audit-a C1）', () => {
  it('同模板未写 base 字段的两个角色：base 对象零共享，写一方不影响另一方', () => {
    const mod = parseModData('test-mod', makeMap({
      '/mods/test-mod/characters/roster.toml': [
        '[[roster]]',
        'id = "twin_a"',
        'template = "base-human"',
        'name = "双生A"',
        '[[roster]]',
        'id = "twin_b"',
        'template = "base-human"',
        'name = "双生B"',
      ].join('\n'),
    }))
    const a = mod.entities.get('character')!.get('twin_a') as any
    const b = mod.entities.get('character')!.get('twin_b') as any
    expect(a.base).toBeDefined()
    expect(a.base).not.toBe(b.base)
    a.base['hp'] = 42
    expect(b.base['hp']).toBe(100)
  })

  it('模板缓存不被角色写污染：实体与模板原始对象零共享，两次解析结果独立', () => {
    const map = makeMap({
      '/mods/test-mod/characters/roster.toml': [
        '[[roster]]',
        'id = "twin_c"',
        'template = "base-human"',
        'name = "双生C"',
      ].join('\n'),
    })
    const mod = parseModData('test-mod', map)
    const templates = mod.entities.get('__templates_character__')!
    const c = mod.entities.get('character')!.get('twin_c') as any
    expect(c.base).not.toBe(templates.get('base-human')!.base)
    c.base['hp'] = 777
    expect((templates.get('base-human')!.base as any)['hp']).toBe(100)
    // 再次解析同一模组 → 新实体与旧实体零共享
    const mod2 = parseModData('test-mod', map)
    const c2 = mod2.entities.get('character')!.get('twin_c') as any
    expect(c2.base).not.toBe(c.base)
    c2.base['hp'] = 3
    expect(c.base['hp']).toBe(777)
  })

  it('模板内数组的元素对象零共享：inventory 元素不被同模板角色共用', () => {
    const mod = parseModData('test-mod', makeMap({
      '/mods/test-mod/templates/character/base-human.toml': [
        'id = "base-human"',
        'name = "基础人类"',
        'base = { hp = 100, mp = 50 }',
        'inventory = [{ itemId = "布衣", count = 1 }]',
      ].join('\n'),
      '/mods/test-mod/characters/roster.toml': [
        '[[roster]]',
        'id = "inv_a"',
        'template = "base-human"',
        'name = "背包A"',
        '[[roster]]',
        'id = "inv_b"',
        'template = "base-human"',
        'name = "背包B"',
      ].join('\n'),
    }))
    const a = mod.entities.get('character')!.get('inv_a') as any
    const b = mod.entities.get('character')!.get('inv_b') as any
    expect(a.inventory).toBeDefined()
    expect(a.inventory[0]).not.toBe(b.inventory[0])
    a.inventory[0].count = 99
    expect(b.inventory[0].count).toBe(1)
  })
})

// ═══════ 物品加载校验（2026-08-12：body_auto_remove 必填 / use 未注册 warning / 类型校验）═══════
describe('item 校验', () => {
  it('body_slot≥0 无 body_auto_remove → error', () => {
    errorReporter.clear()
    parseModData('test-mod', makeMap({
      '/mods/test-mod/definitions/items/drugs.toml': [
        '[items]',
        '[items."迷魂香"]',
        'name = "迷魂香"',
        'type = "consumable"',
        'use = ["h_drug"]',
        'body_slot = 15',
      ].join('\n'),
    }))
    const err = errorReporter.getErrors().find(e => e.severity === 'error' && e.message.includes('迷魂香') && e.message.includes('body_auto_remove'))
    expect(err).toBeDefined()
  })

  it('use 未注册 → parseModData 不警告；插件注册 use 后 revalidateItemUses 补报 warning', () => {
    errorReporter.clear()
    const mod = parseModData('test-mod', makeMap({
      '/mods/test-mod/definitions/items/misc.toml': [
        '[items]',
        '[items."不明物品"]',
        'name = "不明物品"',
        'type = "tool"',
        'use = ["some_custom_use"]',
      ].join('\n'),
    }))
    expect(mod.items['不明物品']).toBeDefined()
    // 解析阶段：插件 use 注册晚于 mod 数据加载（main.ts = loadMod 先、插件 onLoad 后）——不误报
    expect(errorReporter.getErrors().find(e => e.message.includes('不明物品'))).toBeUndefined()
    // 插件注册 use 后补跑（h-core onLoad 先 register 再 revalidate——同 revalidateCharacterContract 模式）
    ;(modLoader as any).loadedMod = mod
    revalidateItemUses()
    const warn = errorReporter.getErrors().find(e => e.severity === 'warning' && e.message.includes('不明物品'))
    expect(warn).toBeDefined()
    ;(modLoader as any).loadedMod = null
  })

  it('use 非法类型（数字）→ warning 不抛异常，物品正常加载', () => {
    errorReporter.clear()
    let mod!: LoadedMod
    expect(() => {
      mod = parseModData('test-mod', makeMap({
        '/mods/test-mod/definitions/items/misc.toml': [
          '[items]',
          '[items."怪药"]',
          'name = "怪药"',
          'type = "consumable"',
          'use = 123',
        ].join('\n'),
      }))
    }).not.toThrow()
    expect(mod.items['怪药']).toBeDefined()
    const warn = errorReporter.getErrors().find(e => e.severity === 'warning' && e.message.includes('怪药'))
    expect(warn).toBeDefined()
  })

  it('mod 覆盖 body_slot 但插件默认有 body_auto_remove → 合并结果合法不误报 error', () => {
    errorReporter.clear()
    const mod = parseModData('test-mod', makeMap({
      '/src/plugins/h-core/data/default/items/h-drugs.toml': [
        '[items]',
        '[items."媚药"]',
        'name = "媚药"',
        'type = "consumable"',
        'body_slot = 2',
        'body_auto_remove = "manual"',
      ].join('\n'),
      '/mods/test-mod/definitions/items/drugs.toml': [
        '[items]',
        '[items."媚药"]',
        'name = "媚药"',
        'type = "consumable"',
        'body_slot = 3',
      ].join('\n'),
    }))
    expect(mod.items['媚药'].body_slot).toBe(3)
    expect(mod.items['媚药'].body_auto_remove).toBe('manual')
    const err = errorReporter.getErrors().find(e => e.severity === 'error' && e.message.includes('媚药') && e.message.includes('body_auto_remove'))
    expect(err).toBeUndefined()
  })

  it('角色 equipment 引用不存在的物品 → error（不静默穿不存在的衣服）', () => {
    errorReporter.clear()
    parseModData('test-mod', makeMap({
      '/mods/test-mod/characters/roster.toml': [
        '[[roster]]',
        'id = "ghost_wear"',
        'name = "幽灵穿着"',
        'template = "base-human"',
        'equipment = { upper = "幽灵外衣", lower = "布衣" }',
      ].join('\n'),
    }))
    const err = errorReporter.getErrors().find(e => e.severity === 'error' && e.message.includes('幽灵外衣') && e.message.includes('equipment'))
    expect(err).toBeDefined()
    // 合法引用（布衣存在）不报错
    const err2 = errorReporter.getErrors().find(e => e.severity === 'error' && e.message.includes('布衣'))
    expect(err2).toBeUndefined()
  })
})

// ═══════ 批次 1：quest 加载期校验（audit-b I-1/I-2/I-3 + C2-M + B-M-4）═══════
// makeMap 可注入任意路径的 TOML——新文件路径直接加入 rawTomlMap，无需改动真实文件
describe('quest 加载期校验（批次 1）', () => {
  beforeEach(() => {
    errorReporter.clear()
  })

  function questErrors(msgPart: string) {
    return errorReporter.getErrors().filter(e => e.severity === 'error' && e.message.includes(msgPart))
  }

  it('B-I-1：steps.conversation 引用不存在 → error（含文件路径）', () => {
    parseModData('test-mod', makeMap({
      '/mods/test-mod/quests/main/bad_ref.toml': [
        'id = "bad_ref_quest"',
        'type = "main"',
        '[[steps]]',
        'id = "s1"',
        'type = "dialogue"',
        'conversation = "character:ghost_char/ghost_dlg"',
        'next = "final"',
        '[[steps]]',
        'id = "final"',
        'type = "reward"',
        'effects = []',
      ].join('\n'),
    }))
    const errs = questErrors('对话引用不存在')
    expect(errs.some(e => e.message.includes('bad_ref_quest') && e.file?.includes('bad_ref.toml'))).toBe(true)
    // 合法引用（test-mod 真实数据）不误报
    expect(questErrors('对话引用不存在').some(e => e.message.includes('test_quest'))).toBe(false)
  })

  it('B-I-2：内嵌对话 choices.next 指向不存在节点 → error（含 scene+dialogue id）', () => {
    parseModData('test-mod', makeMap({
      '/mods/test-mod/quests/main/bad_dlg.toml': [
        'id = "bad_dlg_quest"',
        'type = "main"',
        '[[dialogues]]',
        'id = "broken"',
        '[[dialogues.nodes]]',
        'id = "start"',
        'lines = ["x"]',
        '[[dialogues.nodes.choices]]',
        'text = "跳"',
        'next = "ghost_node"',
        '[[steps]]',
        'id = "s1"',
        'type = "reward"',
        'effects = []',
      ].join('\n'),
    }))
    const errs = questErrors('ghost_node')
    expect(errs.some(e => e.message.includes('bad_dlg_quest') && e.message.includes('broken'))).toBe(true)
  })

  it('B-I-2：内嵌对话缺 start 节点 / 空 nodes → error', () => {
    parseModData('test-mod', makeMap({
      '/mods/test-mod/quests/main/bad_dlg2.toml': [
        'id = "bad_dlg2_quest"',
        'type = "main"',
        '[[dialogues]]',
        'id = "nostart"',
        '[[dialogues.nodes]]',
        'id = "other"',
        'lines = ["x"]',
        '[[dialogues]]',
        'id = "empty_nodes"',
        '[[steps]]',
        'id = "s1"',
        'type = "reward"',
        'effects = []',
      ].join('\n'),
    }))
    expect(questErrors("缺少 'start' 节点").some(e => e.message.includes('nostart'))).toBe(true)
    expect(questErrors('没有节点').some(e => e.message.includes('empty_nodes'))).toBe(true)
  })

  it('B-I-3：command 触发器缺 command 字段 / dialogue_end 缺 character → error', () => {
    parseModData('test-mod', makeMap({
      '/mods/test-mod/quests/main/bad_trigger.toml': [
        'id = "bad_trigger_quest"',
        'type = "event"',
        'triggers = [',
        '  { type = "command" },',
        '  { type = "dialogue_end" },',
        ']',
        '[[steps]]',
        'id = "s1"',
        'type = "reward"',
        'effects = []',
      ].join('\n'),
    }))
    expect(questErrors('缺少 command 字段').some(e => e.message.includes('bad_trigger_quest'))).toBe(true)
    expect(questErrors('缺少 character 字段').some(e => e.message.includes('bad_trigger_quest'))).toBe(true)
  })

  it('M2（audit-i）：custom objective 结构校验（缺 event 字段 → error；事件名合法性由 quest-system 延迟校验，core 不认事件名）', () => {
    parseModData('test-mod', makeMap({
      '/mods/test-mod/quests/main/bad_obj.toml': [
        'id = "bad_obj_quest"',
        'type = "main"',
        '[[steps]]',
        'id = "s1"',
        'type = "objective"',
        'objective = { type = "custom", script = "x.js" }',
      ].join('\n'),
    }))
    expect(questErrors('缺少 event 字段').some(e => e.message.includes('bad_obj_quest'))).toBe(true)
    // 结构校验不认具体事件名（h:orgasm 是 h-core 插件领域事件——core 零玩法名词铁律）
    expect(questErrors('h:unknown_event').length).toBe(0)
    // fail_event 与 event 同名属结构问题（遮蔽主计数路径）→ 仍由 core 校验
    parseModData('test-mod', makeMap({
      '/mods/test-mod/quests/main/bad_obj2.toml': [
        'id = "bad_obj2_quest"',
        'type = "main"',
        '[[steps]]',
        'id = "s1"',
        'type = "objective"',
        'objective = { type = "custom", event = "h:orgasm", script = "x.js", fail_event = "h:orgasm" }',
      ].join('\n'),
    }))
    expect(questErrors('与 event 相同').some(e => e.message.includes('bad_obj2_quest'))).toBe(true)
  })

  it('C2-M：triggers/dialogues 非数组 → error（不抛裸 TypeError 崩溃加载）', () => {
    parseModData('test-mod', makeMap({
      '/mods/test-mod/quests/main/bad_shape.toml': [
        'id = "bad_shape_quest"',
        'type = "main"',
        'triggers = { type = "command", command = "x" }',
        'dialogues = { id = "d" }',
        '[[steps]]',
        'id = "s1"',
        'type = "reward"',
        'effects = []',
      ].join('\n'),
    }))
    expect(questErrors('triggers 字段必须是数组').some(e => e.message.includes('bad_shape_quest'))).toBe(true)
    expect(questErrors('dialogues 字段必须是数组').some(e => e.message.includes('bad_shape_quest'))).toBe(true)
  })

  it('B-M-4：scene id 含 "." → error + 拒绝注册', () => {
    const mod = parseModData('test-mod', makeMap({
      '/mods/test-mod/quests/main/dot_id.toml': [
        'id = "main.spar"',
        'type = "main"',
        '[[steps]]',
        'id = "s1"',
        'type = "reward"',
        'effects = []',
      ].join('\n'),
    }))
    expect(questErrors("含 '.' 字符").some(e => e.message.includes('main.spar'))).toBe(true)
    expect(mod.quests.has('main.spar')).toBe(false)
  })

  it('合法 quest 数据零 error（对照——真实 embed_quest/test_quest 不误报）', () => {
    parseModData('test-mod', rawTomlMap)
    const errs = errorReporter.getErrors().filter(e => e.severity === 'error')
    expect(errs).toHaveLength(0)
  })
})
