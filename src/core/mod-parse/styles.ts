// styles.toml 合并：插件默认层（data/default/talk/styles.toml）→ mod 层同名键整体覆盖。
import type { LoadedMod, RawTomlMap } from '../mod-types'
import { modTalkStylesPath, PLUGIN_DEFAULT_STYLES_RE } from '../data-paths'
import { parseFile } from './shared'

/**
 * 插件默认层 [styles] 收集（2026-08-23）：
 * 各插件 data/default/talk/styles.toml（随 pluginDefaultModules glob 进入 rawTomlMap，
 * Layer 1 优先级；mod 层同名键整体覆盖）。多插件同名键按 rawTomlMap 顺序后者覆盖前者。
 * 路径形态：/src/plugins/{插件}/data/default/talk/styles.toml
 */
export function collectPluginDefaultStyles(rawTomlMap: RawTomlMap): Record<string, Record<string, any>> {
  const defaultStyles: Record<string, Record<string, any>> = {}
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!PLUGIN_DEFAULT_STYLES_RE.test(path)) continue
    const data = parseFile(path, raw)
    const styles = data.styles as Record<string, Record<string, any>> | undefined
    if (styles && typeof styles === 'object') {
      for (const [name, fields] of Object.entries(styles)) {
        if (fields && typeof fields === 'object') defaultStyles[name] = fields
      }
    }
  }
  return defaultStyles
}

export function loadStyles(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  // 注释：加载 styles.toml（命名样式注册表）
  // 合并语义（2026-08-23 实现默认层）：插件默认层（各插件 data/default/talk/styles.toml，
  // 同属 pluginDefaultModules glob，随 rawTomlMap Layer 1 进入）→ mod 层覆盖。
  // 多插件同名样式键：按 rawTomlMap 顺序后者覆盖前者（glob 字典序 = 插件目录字母序）。
  const stylesPath = modTalkStylesPath(modName)
  const modStyles = stylesPath in rawTomlMap
    ? ((parseFile(stylesPath, rawTomlMap[stylesPath]).styles as Record<string, Record<string, any>>) ?? {})
    : {}
  mod.styles = { ...collectPluginDefaultStyles(rawTomlMap), ...modStyles }
}
