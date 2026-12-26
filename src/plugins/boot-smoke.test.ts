// 注释：boot 冒烟测试——镜像 main.ts 的启动步骤（loadMod → bindings → condition → 插件全量加载）
// 目的：抓"单元测试各自通过但整体跑不通"的运行时断裂（插件 onEnable 抛错/指令注册冲突/校验误报）

import { readFileSync } from 'node:fs'
import { describe, it, expect, beforeAll } from 'vitest'
import { getItems } from './inventory-system/load'
import { getDefinition } from '../core/definition-registry'
import { entitySystem } from '../core/entity-system'
import { gameContext } from '../core/game-context'
import { commandRegistry } from '../core/command-registry'
import { errorReporter } from '../core/error-reporter'
import { conditionEngine } from '../core/condition-engine'
import { bootTestPlugins } from '../utils/test-helpers'

describe('引擎 boot 冒烟测试（全插件加载）', () => {
  beforeAll(async () => {
    await bootTestPlugins('test-mod')
  })

  it('无插件被禁用（onLoad/onEnable 无抛错）', () => {
    // 注释：daily_reset 为既有预期 warning；counter-system 的 test_pending 半成品 warning
    // （test-mod 故意放的 pending 测试用例，ADR-0016 半成品机制）；已声明但文本待补的叙事
    // 事件（内容由作者手写，catalog 标「待补」）同为预期 warning——均排除后应为 0
    const unexpected = errorReporter.getErrors().filter(e =>
      !e.message.includes('daily_reset') &&
      !e.message.includes('test_pending') &&
      !e.message.includes('没有任何叙事块'))
    expect(unexpected.length).toBe(0)
  })

  it('BootOptions/BootTestPluginsOptions 不暴露死参数 locationId', () => {
    const bootSource = readFileSync('src/core/boot.ts', 'utf8')
    const helperSource = readFileSync('src/utils/test-helpers.ts', 'utf8')
    expect(bootSource).not.toMatch(/locationId\??:/)
    expect(helperSource).not.toMatch(/locationId\??:/)
  })

  it('依赖插件的指令全部注册（插件 onEnable 实际执行成功）', () => {
    // 注释：插件 onEnable 失败只会 console.warn（不进 errorReporter），
    // 用各插件注册的指令存在性做强断言
    expect(commandRegistry.getById('move')).toBeDefined()      // map-system
    expect(commandRegistry.getById('talk')).toBeDefined()       // dialogue-system
    expect(commandRegistry.getById('do_h')).toBeDefined()       // h-core
    expect(commandRegistry.getById('end_h')).toBeDefined()      // h-core
  })

  it('指令加载器注册 test-mod 指令（rest/wait/test_judge_cmd）', () => {
    expect(commandRegistry.getById('rest')).toBeDefined()
    expect(commandRegistry.getById('wait')).toBeDefined()
    expect(commandRegistry.getById('test_judge_cmd')).toBeDefined()
    // 无 h_ 前缀残留
    expect(commandRegistry.getById('h_rest')).toBeUndefined()
  })

  it('物品迁移（Task 4）：h-core 默认层 H 物品加载，武侠失误物品已删', () => {
    // 注释：loadMod 生产路径（pluginDefaultModules 并入 rawTomlMap）——验证真实磁盘文件
    // Object.keys + toContain 断言（避免 ['中文'] 索引被扫描器当属性引用，见 example-mod-integration）
    const itemIds = Object.keys(getItems())
    // h-core 默认层（src/plugins/h-core/data/default/items/）——药物/玩具/避孕套
    expect(itemIds).toContain('媚药')
    expect(itemIds).toContain('润滑液')
    expect(itemIds).toContain('安眠药')
    expect(itemIds).toContain('避孕套')
    expect(itemIds).toContain('口球')
    // mod 层保留：非服装装备夹具 + 绳子 + 测试消耗品（回血丹补 healing_potion 缺口）
    expect(itemIds).toContain('测试护腕')
    expect(itemIds).toContain('绳子')
    expect(itemIds).toContain('回血丹')
    // 删除的 4 个武侠失误物品
    expect(itemIds).not.toContain('healing_potion')
    expect(itemIds).not.toContain('iron_sword')
    expect(itemIds).not.toContain('leather_armor')
    expect(itemIds).not.toContain('herb')
  })

  it('h-core 原生指令注册（do_h/end_h）', () => {
    expect(commandRegistry.getById('do_h')).toBeDefined()
    expect(commandRegistry.getById('end_h')).toBeDefined()
  })

  it('validateInstructionData（game:plugins_loaded 触发）无误报', () => {
    // 注释：h-core 监听 game:plugins_loaded → 校验指令 condition/premises/调整表
    // 无 error 即 test-mod 数据全部通过校验（premises 已注册、condition 字段合法）
    const errors = errorReporter.getErrors()
    const instructionErrors = errors.filter(e => e.message.includes('未注册字段') || e.message.includes('未注册前提'))
    expect(instructionErrors.length).toBe(0)
  })

  it('h-config [judge.adjustments] 修正条件通过校验', () => {
    const errors = errorReporter.getErrors()
    expect(errors.some(e => e.message.includes('修正条件引用了未注册字段'))).toBe(false)
  })

  it('条件引擎在 boot 状态可求值（selected/别名/根路径）', () => {
    // 位置由角色/地图派生：玩家经 initLocations → map.placeActor 落到起始地点
    const player = entitySystem.get('character', 'player') as any
    expect(player.current_location).toBe('town_square')
    expect(gameContext.getContext().location?.id).toBe('town_square')
    // 启动不预置 core legacy location：重置 core location 后仍从玩家位置派生
    gameContext.reset()
    gameContext.setPlayer('player')
    expect(gameContext.getContext().location?.id).toBe('town_square')
    // 恢复时间与玩家引用供后续用例使用
    gameContext.setTime({ minute: 0, hour: 8, day: 1, month: 1, year: 1 })
    expect(gameContext.getContext().location?.id).toBe('town_square')
    // 无选中 → selected != null 为 false
    expect(conditionEngine.evaluate('selected != null', gameContext.getContext())).toBe(false)
    // location 根路径
    expect(conditionEngine.evaluate('location.id == "town_square"', gameContext.getContext())).toBe(true)
    // status 别名（fieldAliases 由 status-system 注册）——角色无状态 → false 不抛
    expect(conditionEngine.evaluate('character.player.status.醉意 == true', gameContext.getContext())).toBe(false)
    // target 根路径（judge adjustments）不抛
    expect(conditionEngine.evaluate('target.first_times.virgin_V != true', gameContext.getContext())).toBe(true)
  })

  // 注释：内容管线端到端（test-mod 即 golden sample）——每个 owner 的 loader 都真的产出数据，
  // 而不是各自单元测试绿、拼起来缺一段。
  it('内容管线端到端：角色/地点/能力/秘籍/叙事/对话/任务全部加载', () => {
    // 角色：named 独立目录 + roster 批量
    expect(entitySystem.get('character', 'innkeeper')).toBeTruthy()
    expect(entitySystem.get('character', 'test_girl')).toBeTruthy()
    expect(entitySystem.get('character', 'test_named')).toBeTruthy()
    expect(entitySystem.get('character', 'player')).toBeTruthy()
    // 地点
    expect(entitySystem.get('location', 'town_square')).toBeTruthy()
    // 定义（各 owner 插件经 definition-registry 产出）
    expect(Object.keys(getDefinition<Record<string, unknown>>('ability') ?? {}).length).toBeGreaterThan(0)
    expect(Object.keys(getDefinition<Record<string, unknown>>('manual') ?? {}).length).toBeGreaterThan(0)
    const narrative = getDefinition<any>('narrative_catalog')
    expect(narrative?.events?.size).toBeGreaterThan(0)
    expect(narrative?.blocks?.size).toBeGreaterThan(0)
    const conversations = getDefinition<any>('conversation')
    expect(conversations?.character?.get('innkeeper')?.get('daily_chat')).toBeTruthy()
    expect(getDefinition<Map<string, any>>('quest')?.get('test_quest')).toBeTruthy()
  })

  it('B1：战斗指令条件 game.mode == "combat" 在战斗模式下可满足（攻击/逃跑不锁死）', async () => {
    // 探索模式：条件不满足
    expect(conditionEngine.evaluate("game.mode == 'combat'", gameContext.getContext())).toBe(false)
    // 进入战斗模式 → 条件满足（combat-base 攻击/逃跑指令依赖此门控）
    await gameContext.enterMode('combat')
    expect(conditionEngine.evaluate("game.mode == 'combat'", gameContext.getContext())).toBe(true)
    expect(conditionEngine.evaluate("game.mode != 'combat'", gameContext.getContext())).toBe(false)
    // 攻击/逃跑指令注册且条件改为 game.mode（不再引用已删除的 combat.in_progress）
    const attack = commandRegistry.getById('combat_attack')
    expect(attack).toBeDefined()
    expect(attack!.condition).toBe("game.mode == 'combat'")
    const flee = commandRegistry.getById('combat_flee')
    expect(flee).toBeDefined()
    await gameContext.exitMode()
  })
})
