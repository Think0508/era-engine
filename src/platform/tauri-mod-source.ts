// Tauri 平台适配（ADR-0032）：把磁盘 mods 目录接到 core 的 ModSource 接口。
// 依赖方向：platform → core（core 永不 import 本文件，也不认 Tauri）。
// 文件访问全部在 Rust 侧（src-tauri/src/lib.rs）：JS 只传相对路径，根目录由后端解析。
import { invoke, isTauri } from '@tauri-apps/api/core'
import { DiskModSource, type ModFileIO, type ModSource } from '../core/mod-source'

/** Tauri 外部 mods 根目录（用于展示/打开目录；读写路径不由此拼接）。 */
export async function getTauriModsDir(): Promise<string | null> {
  if (!isTauri()) return null
  return invoke<string>('mods_dir')
}

/**
 * 创建磁盘覆盖源；非 Tauri（Web/测试）→ null（只用打包内容）。
 * 第一批只加载 TOML：资源、JS 脚本、mod 插件代码仍来自构建期。
 */
export async function createTauriModSource(): Promise<ModSource | null> {
  if (!isTauri()) return null
  const io: ModFileIO = {
    listFiles: () => invoke<string[]>('list_mod_files'),
    readText: rel => invoke<string | null>('read_mod_file', { rel }),
  }
  return new DiskModSource(io)
}
