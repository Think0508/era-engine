// 注释：npm run validate 入口（AGENTS §15）——脱离游戏独立校验全部 mod 数据文件
// 复用 mod-loader parseModData 全链路校验（TOML 解析 + 裸字段 + 分层 + 引用存在性 + 契约最终化），
// 零重复实现；插件默认层（src/plugins/*/data/default/）与 loadMod 一致地并入。
// 判定：parse 不 throw + errorReporter 无 severity=error；warning 打印供人工查看。

import { beforeAll, describe, it, expect } from 'vitest'
import { parseModData } from './mod-parse'
import { errorReporter } from './error-reporter'
import { getDefinition, putDefinition, runDefinitionLoaders } from './definition-registry'
import { loadMapWorld } from '../plugins/map-system/load'
import { projectLegacyLocations } from '../plugins/map-system/projection'
import { validateMapPlaceReferences } from '../plugins/map-system/validate'
import { onLoad as npcAiOnLoad } from '../plugins/npc-ai-system/index'

// 注释：eager 同步 glob（与 loadMod 组装逻辑一致）
const modMetaModules = import.meta.glob('/mods/*/meta.toml', {
  import: 'default',
  eager: true,
}) as Record<string, string>

const modTomlModules = import.meta.glob('/mods/**/*.toml', {
  import: 'default',
  eager: true,
}) as Record<string, string>

const pluginDefaultModules = import.meta.glob('/src/plugins/*/data/default/**/*.toml', {
  import: 'default',
  eager: true,
}) as Record<string, string>

const modNames = Object.keys(modMetaModules)
  .map(p => p.match(/\/mods\/([^/]+)\/meta\.toml$/)?.[1])
  .filter((name): name is string => !!name)

function buildRawMap(modName: string): Record<string, string> {
  return {
    ...pluginDefaultModules,
    ...Object.fromEntries(
      Object.entries(modTomlModules).filter(([path]) => path.startsWith(`/mods/${modName}/`)),
    ),
  }
}

describe('validate——全 mod 数据文件离线校验（npm run validate）', () => {
  beforeAll(() => {
    // 只注册 npc-ai 定义 loader（不 onEnable / boot 玩法系统），确保工作/娱乐地点引用真实被校验
    npcAiOnLoad({} as any)
  })

  it('发现 mod 列表（mods/*/meta.toml）', () => {
    expect(modNames.length).toBeGreaterThan(0)
  })

  for (const modName of modNames) {
    it(`${modName}：TOML 解析 + 结构校验无 error（warning 打印）`, () => {
      errorReporter.clear()
      const rawMap = buildRawMap(modName)
      const mod = parseModData(modName, rawMap)
      expect(mod).toBeDefined()
      expect(mod.id).toBe(modName)

      runDefinitionLoaders(rawMap, mod, modName)
      const workTypes = getDefinition<Record<string, unknown>>('ai_work_type')
      const entertainmentTypes = getDefinition<Record<string, unknown>>('ai_entertainment_type')
      const map = loadMapWorld(rawMap, mod, modName)
      putDefinition('map_world', map)
      projectLegacyLocations(mod, map)
      if (map.catalog.placeMap.size > 0) {
        expect(Object.keys(workTypes ?? {}).length).toBeGreaterThan(0)
        expect(Object.keys(entertainmentTypes ?? {}).length).toBeGreaterThan(0)
      }
      expect(validateMapPlaceReferences(mod, modName)).toEqual([])

      const errors = errorReporter.getErrors()
      const mapErrors = errors.filter(e => e.source === 'map-system' && e.severity === 'error')
      expect(mapErrors).toEqual([])
      const errs = errors.filter(e => e.severity === 'error')
      const warns = errors.filter(e => e.severity === 'warning')
      for (const w of warns) {
        console.info(`[validate:${modName}] warning: ${w.message}${w.suggestion ? ` → ${w.suggestion}` : ''}`)
      }
      expect(errs).toHaveLength(0)
    })
  }

})
