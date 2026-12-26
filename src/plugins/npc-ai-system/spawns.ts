// 注释：NPC 生成（npc.toml 路人生成，归属 npc-ai-system，原 character-system 归位）。
// 职责：首次进入地点时按模板生成路人（AGENTS 第25 npc.toml 格式）；
// 生成后立即 initBehaviorBlock（npc-ai 行为块）——若直到首次结算 pass 才补，
// 刚生成角色会缺失行为块导致首个 pass 异常。
import type { CharacterEntity, EntityData } from '../../core/types'
import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { eventBus } from '../../core/event-bus'
import { modLoader } from '../../core/mod-loader'
import { finalizeCharacterData } from '../../core/mod-parse'
import { initBehaviorBlock } from './behavior-block'
import { getNpcSpawns } from './load'

// 注释：NPC spawns——首次进入地点时按模板生成路人。
// 生成经 map.placeActor 写入位置；失败回滚注册并报告，不写模板数据。
export async function handleNpcSpawns(locationId: string): Promise<void> {
  if (!locationId) return
  const mod = modLoader.getMod()
  if (!mod) return

  for (const spawn of getNpcSpawns()) {
    // 注释：查 spawns 中 at_locations 包含当前地点的条目
    if (!spawn.at_locations.includes(locationId)) continue

    // 注释：检查已生成记录（game-state 实体）
    // TODO: 用 game-state 实体记录已生成 NPC，当前简化——每次都生成（测试用）
    const count = randomInt(spawn.count.min, spawn.count.max)
    for (let i = 0; i < count; i++) {
      const npcId = `npc_${locationId}_${Date.now()}_${i}`
      // 注释：用 template 实例化 + overrides
      const templates = mod.entities.get('__templates_character__')
      let npcData: EntityData = { id: npcId, template: spawn.template }
      if (templates && templates.has(spawn.template)) {
        const template = templates.get(spawn.template)
        npcData = { ...template, ...npcData }
      }
      // 注释：应用 overrides
      if (spawn.overrides) {
        npcData = { ...npcData, ...spawn.overrides }
      }
      // 注释：生成姓名
      if (spawn.names && spawn.names.length > 0) {
        npcData.name = spawn.names[randomInt(0, spawn.names.length - 1)]
      }
      // 注释：位置由 map.placeActor 写入；模板/overrides 不得被污染
      npcData = { ...npcData, current_location: null, travel: null }
      // 注释：先克隆 finalize 会触及的命名空间——template 是共享对象，浅拷贝下
      // applyAttributeDefaults 会污染模板（base 被加默认键）；克隆后各自独立
      for (const ns of ['base', 'params', 'abilities', 'talents']) {
        if (npcData[ns] && typeof npcData[ns] === 'object') {
          npcData[ns] = { ...npcData[ns] }
        }
      }
      // 注释：契约最终化（标准角色契约 spec §10.1）——attributes 默认值落位 +
      // abilities 简写展开 + talents 初始化
      finalizeCharacterData(npcData as CharacterEntity, mod)
      // 注释：行为块初始化（npc-ai——首个结算 pass 决策行为）
      initBehaviorBlock(npcData)
      // 注释：注册到 entity-system
      entitySystem.register('character', npcId, npcData)
      const placed = await apiSystem.call('map', 'placeActor', {
        actorId: npcId,
        target: locationId,
        reason: 'npc_spawn',
      })
      if (!placed?.ok) {
        entitySystem.unregister('character', npcId)
        errorReporter.report({
          source: 'npc-ai-system',
          severity: 'error',
          message: `路人生成 '${npcId}' 放置到 '${locationId}' 失败：${placed?.reason ?? 'unknown'}`,
          suggestion: '检查地点是否为合法 place 与 map.placeActor 状态',
        })
        continue
      }
      eventBus.emit('character:changed', { id: npcId })
    }
  }
}

// 注释：随机整数 [min, max] 含两端
function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min
}
