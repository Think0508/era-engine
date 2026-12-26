// 注释：map-system 插件——地图与移动系统
// 职责：注册 move 指令、提供 map API、MapView 渲染（interactive log entry）
// 不参与口上触发——只管移动 + 事件发射
// tags 驱动指令不属于 map-system——消费 tag 的插件自己注册

import type { PluginContext } from '../../core/types'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'
import { narrativeLog } from '../../core/narrative-log'
import { commandRegistry } from '../../core/command-registry'
import type { CommandDef } from '../../core/command-registry'
import { conditionEngine } from '../../core/condition-engine'
import { errorReporter } from '../../core/error-reporter'
import { registerDefinitionLoader, registerPostDefinitionValidator } from '../../core/definition-registry'
import { modLoader } from '../../core/mod-loader'
import { registerRestoreHook } from '../../core/save-system'
import { registerResettable } from '../../core/runtime-registry'
import { registerWorldResetHook } from '../../core/world-hooks'
import { apiSystem } from '../../core/api'
import { createMapApi } from './api'
import { recoverSavedPresence } from './recovery'
import {
  getMapWorld,
  loadMapWorld,
  loadMoveConfig,
  MAP_WORLD_DEFINITION,
} from './load'
import type { EdgeDef } from './model'
import { registerMapLocationResolver, syncLocationEntities } from './projection'
import { resetTravelRuntime, settleTravel } from './travel'
import { validateMapPlaceReferences, validateMapPremises } from './validate'

// 注释：game:plugins_loaded 监听器只注册一次；onEnable 在启用/重载切换时会重复执行。
let mapPluginsLoadedListener = false

function syncCatalogLocationEntities(): void {
  syncLocationEntities(getMapWorld()?.catalog)
}

// 注释：onLoad——注册移动配置、地图世界定义 loader 与定义后引用校验
export function onLoad(_ctx: PluginContext): void {
  registerResettable({
    id: 'plugin:map-system',
    scopes: ['test'],
    reset: () => {
      mapPluginsLoadedListener = false
    },
  })
  registerResettable({
    id: 'plugin:map-system:travel',
    scopes: ['test'],
    reset: resetTravelRuntime,
  })
  registerDefinitionLoader({
    type: 'move_config',
    owner: 'map-system',
    load: (raw, _mod, modName) => loadMoveConfig(raw, modName),
  })
  registerDefinitionLoader({
    type: MAP_WORLD_DEFINITION,
    owner: 'map-system',
    load: loadMapWorld,
  })
  registerWorldResetHook(syncCatalogLocationEntities)
  registerPostDefinitionValidator({
    owner: 'map-system',
    run: (mod, modName) => {
      const map = getMapWorld()
      if (!map) return
      const issues = validateMapPlaceReferences(mod, modName)
      for (const d of issues) {
        errorReporter.report({
          source: 'map-system',
          severity: d.severity,
          file: d.file,
          message: `${d.path}: ${d.message}`,
          suggestion: d.suggestion,
        })
      }
    },
  })
}

// 注释：onEnable——注册 map API + move 指令
export function onEnable(ctx: PluginContext): void {
  registerMapLocationResolver()
  syncCatalogLocationEntities()
  // 注释：前提注册在所有插件 onEnable 之后才完整，延迟到 plugins_loaded 校验地图条件前提
  if (!mapPluginsLoadedListener) {
    mapPluginsLoadedListener = true
    ctx.events.on('game:plugins_loaded', () => {
      const map = getMapWorld()
      if (!map) return
      const issues = validateMapPremises(map, new Set(conditionEngine.getRegisteredPremiseIds()))
      for (const d of issues) {
        errorReporter.report({
          source: 'map-system',
          severity: d.severity,
          file: d.file,
          message: `${d.path}: ${d.message}`,
          suggestion: d.suggestion,
        })
      }
    })
  }

  // 注释：读档恢复 hook——在存档角色/时间/玩家与 gameState providers 恢复后、game:load 前
  // 修复地图位置与旅行状态（不发射 map/character 事件）
  registerRestoreHook({
    id: 'map-travel-recovery',
    order: 100,
    run: ({ data, nowMinutes }) => {
      const mod = modLoader.getMod()
      recoverSavedPresence({
        characters: data.characters,
        nowMinutes,
        modName: mod?.id ?? data.modId,
        startingLocation: mod?.startingLocation ?? null,
        playerId: mod?.playerCharacter ?? null,
      })
    },
  })

  // 注释：到达调度只由时间推进驱动，priority -1000 保证先于整点/时间推进的其他监听者结算
  ctx.events.on('game:hour_changed', async () => {
    await settleTravel(gameTimeToTotalMinutes(gameContext.getContext().time))
  }, -1000)
  ctx.events.on('game:time_advanced', async () => {
    await settleTravel(gameTimeToTotalMinutes(gameContext.getContext().time))
  }, -1000)

  // 注释：注册 map API（目录/寻路查询 + 抽象旅行/传送/摆放）
  const mapApi = createMapApi()
  ctx.api.register('map', {
    planRoute: mapApi.planRoute,
    getPlace: mapApi.getPlace,
    getRegion: mapApi.getRegion,
    getNode: mapApi.getNode,
    getNodeChildren: mapApi.getNodeChildren,
    getNodeAncestors: mapApi.getNodeAncestors,
    resolvePlace: mapApi.resolvePlace,
    listEdgesFrom: mapApi.listEdgesFrom,
    listPlaces: mapApi.listPlaces,
    getLayoutForPlace: mapApi.getLayoutForPlace,
    startTravel: mapApi.startTravel,
    teleport: mapApi.teleport,
    cancelTravel: mapApi.cancelTravel,
    settleTravel: mapApi.settleTravel,
    getTravel: mapApi.getTravel,
    getPresence: mapApi.getPresence,
    placeActor: mapApi.placeActor,
    leaveWorld: mapApi.leaveWorld,
    movePlayer: mapApi.movePlayer,
  })

  // 注释：注册 move 指令（从 native-commands 移除占位）
  commandRegistry.unregister('move')
  const moveCmd: CommandDef = {
    id: 'move',
    label: '移动',
    group: 'location_commands',
    modes: ['exploration'],
    priority: 5,
    source: 'plugin:map-system',
    handler: async () => {
      const loc = gameContext.getContext().location
      if (!loc) return
      // 有视觉布局则进入地图模式；否则输出文本可达列表
      const hasLayout = apiSystem.callSync('map', 'getLayoutForPlace', loc.id) !== null
      if (hasLayout) {
        await gameContext.enterMode('map')
      } else {
        const edges = apiSystem.callSync('map', 'listEdgesFrom', loc.id) as readonly EdgeDef[]
        const byTarget = new Map<string, { target: string; name: string; time_cost: number; via: 'edge' }>()
        for (const edge of edges) {
          const place = apiSystem.callSync('map', 'getPlace', edge.to) as { name?: string } | null
          const previous = byTarget.get(edge.to)
          if (!previous || edge.timeCost < previous.time_cost) {
            byTarget.set(edge.to, {
              target: edge.to,
              name: place?.name ?? edge.to,
              time_cost: edge.timeCost,
              via: 'edge',
            })
          }
        }
        const reachable = [...byTarget.values()]
        narrativeLog.write('地图', 'map', 'map-system', true, {
          locationId: loc.id,
          locationName: loc.name,
          locationType: loc.type,
          reachable,
        })
      }
    },
  }
  ctx.commands.register(moveCmd)
}
