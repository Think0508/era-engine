import { describe, it, expect, beforeEach } from 'vitest'
import { ModLoader, tomlModules, pluginDefaultModules, legacyLayoutModules } from './mod-loader'
import { parseModData } from './mod-parse'
import { onLoad as inventoryOnLoad } from '../plugins/inventory-system/index'
import { onLoad as abilityOnLoad } from '../plugins/ability-progression/index'
import type { LoadedMod } from './mod-types'
import { setCurrentMod } from './mod-state'
import { SELF_LOADED_DATA_DIRS } from './data-paths'
import { entitySystem } from './entity-system'
import { bindingResolver } from './binding-resolver'
import { getEntityAttr, setEntityAttr, readRawAttr } from './entity-utils'
import { registerRuntimeMod } from './attribute-eval'
import { gameContext, gameTimeToTotalMinutes } from './game-context'
import { conditionRegistry } from './condition-registry'
import { errorReporter } from './error-reporter'
import { checkUpgrade } from '../plugins/ability-progression/index'
import { putDefinition, getDefinition } from './definition-registry'
import { loadAbilities, loadTalents } from '../plugins/ability-progression/load'
import { loadQuestDefinitions } from '../plugins/quest-system/quest-load'
import { onAbilityDefinitionsLoaded, onTalentDefinitionsLoaded } from '../plugins/ability-progression/validate'
import { onLoad as mapOnLoad } from '../plugins/map-system/index'
import type { CompiledMap } from '../plugins/map-system/model'

const rawTomlMap = import.meta.glob('/mods/test-mod/**/*.toml', {
  import: 'default',
  eager: true,
}) as Record<string, string>

function makeMap(overrides: Record<string, string> = {}): Record<string, string> {
  return { ...rawTomlMap, ...overrides }
}

/** parseModData 不跑插件定义管线；能力/天赋定义与校验现归 ability-progression，测试手动补跑。 */
function parseWithDefinitions(overrides: Record<string, string> = {}): LoadedMod {
  const map = makeMap(overrides)
  const mod = parseModData('test-mod', map)
  putDefinition('ability', loadAbilities(map, 'test-mod'))
  putDefinition('talent', loadTalents(map, 'test-mod'))
  onAbilityDefinitionsLoaded(mod, 'test-mod')
  onTalentDefinitionsLoaded(mod, 'test-mod')
  return mod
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
    expect(characters.get('player')?.starting_clothing).toEqual([
      { style: '布衣', material: '纯棉' },
      { style: '长裤', material: '纯棉' },
    ])
    expect(characters.get('player')?.assets).toEqual({
      portrait: 'assets/char/player.png',
    })
    expect(characters.get('innkeeper')?.name).toBe('酒馆老板')
    expect(characters.get('guard')?.behavior?.activity).toBe(0.3)
    expect(characters.get('guard')?.starting_clothing).toBeDefined()
    expect(characters.get('test_girl')?.name).toBe('小师妹')
    expect(characters.get('test_girl')?.starting_clothing).toEqual([
      { style: '素色长裙', material: '纯棉' },
      { style: '布鞋', material: '纯棉' },
    ])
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
    expect('locations' in result).toBe(false)
    expect(result.entities.get('character')!.size).toBe(0)
  })

  it('LoadedMod 的默认桶始终存在（不再用可选字段表达“总是有默认值”）', () => {
    const mod = parseModData('test-mod', rawTomlMap)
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

  // 注释：B1 回归测试（2026-08-15）——插件自加载数据目录（SELF_LOADED_DATA_DIRS）
  // 不得进入 pluginDefaultCache：既防 raw 字符串死内存回潮，
  // 也防登记表误删后其他插件默认数据仍正常消费（误伤防护）
  it('B1: 插件自加载数据不驻留 pluginDefaultCache，其他默认数据照常缓存', async () => {
    const loader = new ModLoader()
    await loader.loadMod('test-mod')
    const cache = (loader as any).pluginDefaultCache as Map<string, string>
    for (const dir of SELF_LOADED_DATA_DIRS) {
      expect([...cache.keys()].filter(k => k.includes(dir))).toEqual([])
    }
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
    mapOnLoad({} as any)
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

  it('resetWorld 保留 beforePlugins 预注册的非目录地点，且目录定义在冲突时权威', async () => {
    const loader = new ModLoader()
    mapOnLoad({} as any)
    entitySystem.register('location', 'forest', {
      id: 'forest',
      name: '森林',
      parent: 'town_square',
      type: 'field',
      tags: ['wild'],
    })
    await loader.loadMod('test-mod')
    // 模拟同名冲突：目录 town_square 必须覆盖预注册的旧数据
    entitySystem.unregister('location', 'town_square')
    entitySystem.register('location', 'town_square', {
      id: 'town_square',
      name: '旧广场',
      parent: null,
      type: 'old',
      tags: [],
    })
    loader.resetWorld()
    expect(entitySystem.get('location', 'forest')).toMatchObject({
      id: 'forest',
      name: '森林',
      parent: 'town_square',
      type: 'field',
      tags: ['wild'],
    })
    expect(entitySystem.get('location', 'town_square')).toMatchObject({
      id: 'town_square',
      name: '城镇广场',
      parent: 'town_area',
      type: 'town',
      tags: ['public'],
    })
  })

  it('loadMod 将打包的旧 maps/layout/*.json 交给 map-system 迁移诊断且不解析布局', async () => {
    const key = '/mods/test-mod/maps/layout/legacy.json'
    const hadKey = Object.prototype.hasOwnProperty.call(legacyLayoutModules, key)
    const original = legacyLayoutModules[key]
    legacyLayoutModules[key] = async () => '{ not json'
    try {
      const loader = new ModLoader()
      errorReporter.clear()
      mapOnLoad({} as any)
      await loader.loadMod('test-mod')
      const diagnostics = errorReporter.getErrorsBySource('map-system')
      const migration = diagnostics.filter(e => e.severity === 'error' && e.file === key)
      expect(migration).toHaveLength(1)
      expect(migration[0].message).toContain('maps/layout')
      expect(migration[0].suggestion).toContain('maps/layout/*.toml')
      expect((loader.getMod() as any).locations).toBeUndefined()
      expect(getDefinition<CompiledMap>('map_world')!.catalog.placeMap.size).toBe(6)
    } finally {
      if (hadKey) legacyLayoutModules[key] = original
      else delete legacyLayoutModules[key]
    }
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
      inventoryOnLoad({} as any)
      abilityOnLoad({} as any)
      await loader.loadMod('test-mod')
      const p = entitySystem.get('character', 'player') as any
      // 闸门：属性已定义但无任何修正来源 → 裸值
      expect(readRawAttr(p, '修正测试值')).toBe(100)
      expect(getEntityAttr(p, '修正测试值')).toBe(100)

      // ① 装备（wrist = equipment.toml 的真实槽位；角色没有初始装备时先建容器）
      p.equipment = {}
      p.equipment.wrist = '测试护腕'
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
      delete p.equipment.wrist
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
      parseWithDefinitions({
        '/mods/test-mod/definitions/abilities/bad-mods.toml': 'abilities = { "坏声明棍法" = { name = "坏声明棍法", type = "passive", max_level = 5, tags = ["combat_passive"], attribute_mods = "不是数组" } }',
      })
      expect(modErrors().some(e => e.message.includes('坏声明棍法') && e.message.includes('attribute_mods 必须是数组'))).toBe(true)
    })

    it('attribute_mods 没给 flat/percent/set → error（字段名拼错 = 静默失效）', () => {
      parseWithDefinitions({
        '/mods/test-mod/definitions/abilities/empty-mods.toml': 'abilities = { "空修正棍法" = { name = "空修正棍法", type = "passive", max_level = 5, tags = ["combat_passive"], attribute_mods = [ { attr = "修正测试值" } ] } }',
      })
      expect(modErrors().some(e => e.message.includes('空修正棍法') && e.message.includes('至少要给 flat/percent/set 之一'))).toBe(true)
    })

    // 注释：per_level 类型校验（Fix wave 2026-09-22）——`per_level = "2"`（TOML 字符串）原先
    // 过了加载期、运行期被 scaleByLevel 当"无缩放"静默吞掉（无声失效，正是本校验器存在的理由）
    it('per_level 是字符串（TOML 写成 "2"）→ error（原先静默不缩放）', () => {
      parseWithDefinitions({
        '/mods/test-mod/definitions/abilities/bad-per-level-type.toml': 'abilities = { "字符串等级棍法" = { name = "字符串等级棍法", type = "passive", max_level = 5, tags = ["combat_passive"], attribute_mods = [ { attr = "修正测试值", flat = 1, per_level = "2" } ] } }',
      })
      const errs = modErrors().filter(e => e.message.includes('字符串等级棍法'))
      expect(errs.some(e => e.message.includes('per_level') && e.message.includes('不是有限数字'))).toBe(true)
      // 报错须点名 owner + 属性 id，并给出「per_level 必须是数字（TOML 字符串最可能）」的建议
      expect(errs.some(e => e.message.includes('修正测试值') && e.suggestion?.includes('per_level'))).toBe(true)
    })

    // 正对照：数字 per_level（含非整数）在能力/天赋上都不得报 —— 校验只拦非数字
    it('per_level 是数字（能力 + 天赋，含小数）→ 不报', () => {
      parseWithDefinitions({
        '/mods/test-mod/definitions/abilities/ok-per-level-type.toml': 'abilities = { "数值等级棍法" = { name = "数值等级棍法", type = "passive", max_level = 5, tags = ["combat_passive"], attribute_mods = [ { attr = "修正测试值", flat = 1, per_level = 2.5 } ] } }',
        '/mods/test-mod/definitions/per-level-type-check/talents.toml': 'talents = { "数值等级天赋" = { name = "数值等级天赋", description = "per_level 类型校验正对照（数字 → 不报）", max = 5, attribute_mods = [ { attr = "修正测试值", flat = 2, per_level = 3 } ] } }',
      })
      const errs = modErrors().filter(e =>
        e.message.includes('数值等级棍法') || e.message.includes('数值等级天赋'))
      expect(errs).toEqual([])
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
    it('按需展开：角色只拥有数据写了的能力（卡能力由 attributes 落位）', () => {
      const mod = parseWithDefinitions({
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
      })
      const char = mod.entities.get('character')!.get('on_demand_demo') as any
      // 数据写了 → 展开
      expect(char.abilities['华山剑法']).toEqual({ level: 3, xp: 0 })
      // 未写的 xp 模式能力 → 无条目（按需，2026-08-11）
      expect(char.abilities['采药']).toBeUndefined()
      // condition 模式能力 → 全量注入 0 级（checkUpgrade 升级遍历入口，经验→升级联动依赖）
      expect(char.abilities['房中术']).toEqual({ level: 0, xp: 0 })
    })

    it('经验→能力升级联动：condition 能力有经验门槛时无条目也能被 checkUpgrade 遍历', () => {
      const mod = parseWithDefinitions({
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
      })
      const char = mod.entities.get('character')!.get('link_demo') as any
      // 角色数据没写房中术——但 condition 注入保证条目存在（升级入口）
      expect(char.abilities['房中术']).toEqual({ level: 0, xp: 0 })
    })

    it('注入链路端到端：目录 condition 能力 → 角色注入 → checkUpgrade 真实升级（经验门槛）', () => {
      const mod = parseWithDefinitions({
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
      setCurrentMod(mod)
      const char = mod.entities.get('character')!.get('link_e2e') as any
      entitySystem.register('character', 'link_e2e', char)
      // 注入条目存在 → checkUpgrade 遍历 → 经验门槛满足 → 升级
      checkUpgrade('link_e2e')
      expect(char.abilities['房中术'].level).toBe(1)
    })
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

  /** 任务定义 owner = quest-system（2026-12-10）：测试直接跑 owner loader，core 不再解析 scenes。 */
  function loadQuests(_modName: string, map: Record<string, string>) {
    return loadQuestDefinitions(map, _modName)
  }

  it('B-I-2：内嵌对话 choices.next 指向不存在节点 → error（含 scene+dialogue id）', () => {
    loadQuests('test-mod', makeMap({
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
    loadQuests('test-mod', makeMap({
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
    loadQuests('test-mod', makeMap({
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
    loadQuests('test-mod', makeMap({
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
    loadQuests('test-mod', makeMap({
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
    loadQuests('test-mod', makeMap({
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
    const quests = loadQuests('test-mod', makeMap({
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
    expect(quests.has('main.spar')).toBe(false)
  })

  it('合法 quest 数据零 error（对照——真实 embed_quest/test_quest 不误报）', () => {
    loadQuests('test-mod', rawTomlMap)
    const errs = errorReporter.getErrors().filter(e => e.severity === 'error')
    expect(errs).toHaveLength(0)
  })
})
