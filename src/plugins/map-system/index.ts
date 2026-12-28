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
import { registerGameStateProvider, registerRestoreHook } from '../../core/save-system'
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
import { registerMapLocationResolver, syncLocationEntities } from './projection'
import {
  getTravelPauseState,
  resetTravelRuntime,
  settleTravel,
  syncTravelPauseState,
} from './travel'
import { validateMapConditions, validateMapPlaceReferences } from './validate'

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

function savedFrozenAtMinutes(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  for (const key of ['year', 'month', 'day', 'hour', 'minute']) {
    if (typeof data[key] !== 'number' || !Number.isFinite(data[key])) return null
  }
  const total = gameTimeToTotalMinutes(raw as any)
  return Number.isInteger(total) && total >= 0 ? total : null
}

/** 读档唯一暂停协调点：h-time-stop 段（布尔 timeStopActive）权威 > map-travel-pause 段 > 未暂停。 */
function reconcileTravelPauseOnLoad(gameState: Record<string, any> | undefined, nowMinutes: number): void {
  const timeStop = gameState?.['h-time-stop']
  const mapPause = gameState?.['map-travel-pause']
  if (timeStop && typeof timeStop.timeStopActive === 'boolean') {
    if (!timeStop.timeStopActive) {
      syncTravelPauseState(false, nowMinutes)
      return
    }
    const pausedAt = savedFrozenAtMinutes(timeStop.frozenTime) ?? nowMinutes
    syncTravelPauseState(true, pausedAt)
    return
  }
  if (mapPause && typeof mapPause.paused === 'boolean') {
    if (!mapPause.paused) {
      syncTravelPauseState(false, nowMinutes)
      return
    }
    const pausedAt = typeof mapPause.pausedAt === 'number'
      && Number.isInteger(mapPause.pausedAt) && mapPause.pausedAt >= 0
      ? mapPause.pausedAt
      : nowMinutes
    syncTravelPauseState(true, pausedAt)
    return
  }
  syncTravelPauseState(false, nowMinutes)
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
      const issues = validateMapConditions(map, new Set(conditionEngine.getRegisteredPremiseIds()))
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

  // 注释：旅行暂停状态只持久化；读档不做 provider 写入，由下方单一 restore hook 统一协调
  registerGameStateProvider({
    id: 'map-travel-pause',
    serialize: () => getTravelPauseState(),
    restore: () => { /* 由 map-travel-pause-reconcile restore hook 统一裁决 */ },
  })

  // 注释：单一暂停协调点——在全部 gameState providers 恢复之后、地图位置/旅行恢复（order 100）之前
  registerRestoreHook({
    id: 'map-travel-pause-reconcile',
    order: 50,
    run: ({ data, nowMinutes }) => {
      reconcileTravelPauseOnLoad(data.gameState, nowMinutes)
    },
  })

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
    settleActorTravel: mapApi.settleActorTravel,
    pauseTravel: mapApi.pauseTravel,
    resumeTravel: mapApi.resumeTravel,
    syncTravelPauseState: mapApi.syncTravelPauseState,
    getTravelPauseState: mapApi.getTravelPauseState,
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
      const layout = apiSystem.callSync('map', 'getLayoutForPlace', loc.id)
      if (layout) {
        await gameContext.enterMode('map')
        return
      }
      narrativeLog.write(`地图：${loc.name}`, 'map', 'map-system', true, { locationId: loc.id })
    },
  }
  ctx.commands.register(moveCmd)
}
