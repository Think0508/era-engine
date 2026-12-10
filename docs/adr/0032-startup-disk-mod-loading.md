# 启动时从磁盘加载 mod TOML（ADR 0032）

2026-12-10 决策。打包后的游戏从用户数据目录读取外部 mod 的 TOML 文本；不做热重载，重启生效。

## 背景

当前 mod 数据通过 Vite `import.meta.glob` 在**构建期**打进 bundle。开发时（`npm run dev`）改 TOML 立即生效，但安装后的 Tauri 游戏里，外部作者或玩家改游戏目录中的文件不会生效，必须重新构建。用户确认的需求是：**作者改文件 → 重新打开游戏 → 新内容生效**，不是运行中实时改变。

## 决策

### D1 只做 TOML 文本，作为覆盖层

- 只有 `mods/**/*.toml` 从磁盘读取，且作为**覆盖层**叠在打包内容之上（同名路径磁盘胜出）。
- 打包内容保持不变：Web/开发/测试没有磁盘源，行为与现在完全一致。
- 不在本阶段：图片/视频等资源、`mods/*/scripts/*.js`、`mods/*/plugins/*`（mod 插件代码）。它们仍来自构建期。

### D2 平台边界

| 层 | 职责 |
|----|------|
| `src/core/mod-source.ts` | `ModSource` / `ModFileIO` 接口 + 平台无关的 `DiskModSource`（前缀过滤、排序） |
| `src/platform/tauri-mod-source.ts` | Tauri 适配：`invoke('list_mod_files')` / `invoke('read_mod_file')` |
| `src-tauri/src/lib.rs` | 解析 mods 根目录、递归列文件、读取文件、路径越界防护 |
| `src/core/mod-loader.ts` | 在打包层之后叠加外部 TOML；不认 Tauri |

依赖方向仍是 platform → core；core 不 import 平台代码。

### D3 目录与语义

- 根目录 = Tauri 应用数据目录下的 `mods/`（可写，不随安装目录升级被覆盖）。
- 路径在引擎内部统一为 POSIX 风格 `/mods/...`；磁盘源必须**排序**（覆盖优先级是“后加载者赢”，不能依赖文件系统枚举顺序）。
- 重启生效：不监听文件变化，不处理运行中半写文件。
- 读文件在 Rust 侧先 `canonicalize`，必须仍在 mods 根目录内（防 `..` 与符号链接越界）。
- 本阶段面向“补充/覆盖已打包的 mod 内容”；**新增整个 mod** 暂不支持（模组选择界面仍读打包清单）。

### D4 安全与信任边界

- TOML 是数据：风险限于超大文件/深嵌套（DoS）与路径越界，后者由 Rust 侧拦截。
- JS 脚本是**代码**：本阶段不允许外部磁盘提供脚本，因此不扩大信任边界。将来开放需单独决策（沙箱、签名/信任提示）。

## 影响

- **性能**：I/O 不是主要成本，TOML 解析仍是。talk-common 的按文件惰性加载保持不变；磁盘源只做一次目录索引、按需读文件。启动耗时应加日志实测，不凭感觉。
- **正确性**：最大风险是路径排序、分隔符规范化和编码（UTF-8/BOM），不是速度；`mod-source.test.ts` 覆盖映射与覆盖层端到端。
- **兼容性**：Web 构建没有磁盘源，继续使用打包内容；存档与 mod 版本迁移机制不变。
- 已覆盖：主 TOML 层与 talk-common 自加载口上层。已知未覆盖：h-bondage / h-hypnosis / confinement 等其他自加载目录（后续按同一 `ModSource` 接入）。
