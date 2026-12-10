/**
 * 数据路径常量——唯一集中地（2026-08-23 收敛审计）：
 * 此前 styles.toml / characters/named / SELF_LOADED_DATA_DIRS 等散落 mod-parse /
 * mod-loader 多处，靠注释维持隐含一致性契约。现集中到 core（core 不认识具体插件，只描述路径形态）。
 */

/**
 * 插件自加载 TOML（mod-loader 跳过）：
 * - bondage/types.toml：h-bondage 插件 eager glob（插件默认 + mod 层）
 * - h-hypnosis roleplay.toml：h-hypnosis 插件 eager glob
 * 这些文件 parseModData 不消费；留在 mod-loader glob 里只会造成同一模块
 * eager+dynamic 双所有权（INEFFECTIVE_DYNAMIC_IMPORT）与 raw 字符串死内存。
 */
export const SELF_LOADED_DATA_DIRS = [
  '/bondage/',
  '/h-hypnosis/data/default/roleplay.toml',
]

/** 插件默认层 glob：任何插件 data/default 下的 TOML（SELF_LOADED 除外） */
export const PLUGIN_DEFAULT_GLOB = '/src/plugins/*/data/default/**/*.toml'

/** 插件默认层 styles 精确路径（collectPluginDefaultStyles 的匹配形态） */
export const PLUGIN_DEFAULT_STYLES_RE =
  /^\/src\/plugins\/[^/]+\/data\/default\/narrative\/styles\.toml$/

export function modNarrativeStylesPath(modName: string): string {
  return `/mods/${modName}/definitions/narrative/styles.toml`
}

/** 角色专属口上/对话统一规范位置（2026-08-23 移除 dialogue/ 旧结构兼容） */
export function modNamedCharactersPrefix(modName: string): string {
  return `/mods/${modName}/characters/named/`
}
