// styles.toml 合并（owner: narrative-system）。
// 2026-12-10 从 core/mod-parse/styles.ts 迁出；2026-12-11 随叙事系统迁移到 narrative-system。
// 插件默认层（data/default/narrative/styles.toml）→ mod 层同名键整体覆盖。
import { getDefinition } from '../../core/definition-registry'
import { modNarrativeStylesPath, PLUGIN_DEFAULT_STYLES_RE } from '../../core/data-paths'
import { parseFile } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'

export type TalkStyleMap = Record<string, Record<string, any>>

/**
 * 插件默认层 [styles] 收集（2026-08-23）：
 * 各插件 data/default/narrative/styles.toml（随 pluginDefaultModules glob 进入 rawTomlMap，
 * Layer 1 优先级；mod 层同名键整体覆盖）。多插件同名键按 rawTomlMap 顺序后者覆盖前者。
 * 路径形态：/src/plugins/{插件}/data/default/narrative/styles.toml
 */
export function collectPluginDefaultStyles(rawTomlMap: RawTomlMap): TalkStyleMap {
  const defaultStyles: TalkStyleMap = {}
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!PLUGIN_DEFAULT_STYLES_RE.test(path)) continue
    const data = parseFile(path, raw)
    const styles = data.styles as TalkStyleMap | undefined
    if (styles && typeof styles === 'object') {
      for (const [name, fields] of Object.entries(styles)) {
        if (fields && typeof fields === 'object') defaultStyles[name] = fields
      }
    }
  }
  return defaultStyles
}

/** 从原始 TOML 层加载样式注册表（插件默认层 + mod 层覆盖）。 */
export function loadStyles(rawTomlMap: RawTomlMap, modName: string): TalkStyleMap {
  // 注释：加载 styles.toml（命名样式注册表）
  // 合并语义（2026-08-23 实现默认层）：插件默认层（各插件 data/default/narrative/styles.toml，
  // 同属 pluginDefaultModules glob，随 rawTomlMap Layer 1 进入）→ mod 层覆盖。
  // 多插件同名样式键：按 rawTomlMap 顺序后者覆盖前者（glob 字典序 = 插件目录字母序）。
  const stylesPath = modNarrativeStylesPath(modName)
  const modStyles = stylesPath in rawTomlMap
    ? ((parseFile(stylesPath, rawTomlMap[stylesPath]).styles as TalkStyleMap) ?? {})
    : {}
  return { ...collectPluginDefaultStyles(rawTomlMap), ...modStyles }
}

/** 当前 mod 的样式注册表（注册表单一来源）。 */
export function getStyles(): TalkStyleMap {
  return getDefinition<TalkStyleMap>('style') ?? {}
}
