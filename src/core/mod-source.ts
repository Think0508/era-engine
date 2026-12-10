// 外部模组数据源（2026-12-10，ADR-0032）。
// 第一阶段只加载 TOML 文本：磁盘上的 mods 目录作为**覆盖层**叠加在打包内容之上，
// 不处理资源、JS 脚本与 mod 插件代码（它们仍在构建期内）。
//
// core 只定义接口与通用磁盘实现；真正的文件 IO（Tauri / Node / 测试）由平台层注入，
// core 不 import 任何平台 API。

/** 列出/读取仓库内 POSIX 路径（如 /mods/武侠/characters/roster.toml）。 */
export interface ModSource {
  /** 返回 prefix 下的路径，已排序（覆盖优先级依赖确定顺序）。 */
  list(prefix: string): Promise<string[]>
  /** 读取原始文本；不存在 → null（不抛错）。 */
  read(path: string): Promise<string | null>
}

/** 平台文件 IO：root 下的相对 POSIX 路径。 */
export interface ModFileIO {
  /** 递归列出 root 下全部文件（相对路径，POSIX 分隔符）。 */
  listFiles(): Promise<string[]>
  /** 读取 root 下的相对路径；不存在 → null。 */
  readText(relPath: string): Promise<string | null>
}

/**
 * 磁盘数据源：把平台 IO 的相对路径映射到引擎内部的 `/mods/...` 路径。
 * IO 负责路径安全（只能在 root 内），本类只做前缀过滤与排序。
 */
export class DiskModSource implements ModSource {
  private readonly io: ModFileIO
  private readonly mountPrefix: string

  constructor(io: ModFileIO, mountPrefix = '/mods/') {
    this.io = io
    this.mountPrefix = mountPrefix
  }

  async list(prefix: string): Promise<string[]> {
    const files = await this.io.listFiles()
    return files
      .map(f => `${this.mountPrefix}${f}`)
      .filter(p => p.startsWith(prefix))
      .sort()
  }

  async read(path: string): Promise<string | null> {
    if (!path.startsWith(this.mountPrefix)) return null
    return this.io.readText(path.slice(this.mountPrefix.length))
  }
}
