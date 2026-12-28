# map-editor

era-engine 的可视化地图编辑器：编辑地点（`maps/places/*.toml`）、区域（`maps/regions/*.toml`）、通道（`maps/edges/*.toml`）和视觉布局（`maps/layout/*.toml`）。

## 开发运行

```bash
cd tools/map-editor
npm install
npm run tauri dev   # 桌面应用（Tauri）
# 或纯浏览器调试：
npm run dev
```

## 测试 / 构建

```bash
npm test        # Vitest
npm run build   # vue-tsc 类型检查 + Vite 构建
```

## 快捷键

| 操作 | 按键 |
|---|---|
| 新建根节点 | 双击画布空白处 |
| 新建子节点 | 选中节点后 `Tab` |
| 重命名 | `F2` / 双击节点 / `Space`（Enter 提交，Esc 取消） |
| 删除节点/边 | `Delete` / `Backspace`（节点删除会确认） |
| 多选 | `Shift`/`Ctrl`/`Cmd` 单击节点 |
| 撤销 / 重做 | `Ctrl+Z` / `Ctrl+Shift+Z` 或 `Ctrl+Y` |
| 折叠/展开 | 右键节点 → 折叠/展开 |
| 聚焦子树 | 右键节点 → 聚焦到此节点；面包屑返回 |

## 数据格式

- **地点**：`maps/places/*.toml`，使用 `[[places]]`，字段 `id`、`name`、`type`、`tags`、`parent`、可选 `access_condition`。
- **区域**：`maps/regions/*.toml`，使用 `[[regions]]`，字段 `id`、`name`、可选 `type`、`tags`、`parent`、必填 `default_entry`。
- **通道**：`maps/edges/*.toml`，使用 `[[edges]]`，字段 `id`、`from`、`to`、`time_cost`、可选 `bidirectional`、`condition`、`blocked_message`。
- **视觉布局**：`maps/layout/*.toml`，布局只含坐标、尺寸、背景与缩放，不含拓扑；校验复用引擎 `compileMap`。
- **模式 A（拓扑）**：导出 `maps/places/exported.toml`、`maps/regions/exported.toml` 与 `maps/edges/exported.toml`
- **模式 B（视觉）**：每张视觉地图跟随“面包屑/焦点”独立保存背景图与节点坐标
  - 主地图（未聚焦）导出时需指定一个地点 ID
  - 聚焦到某地点后，该地点的视觉子地图按地点 ID 导出为 `maps/layout/<fileId>.toml`
  - “导出全部 Layout”会一次导出所有已配置背景图的视觉地图
- **项目文件**：`.mapedit`（JSON，v3，保存画布 viewport、背景图与全部视觉地图上下文）

编辑器在导入与导出前复用引擎正式的 `compileMap`、导航条件校验器与 `validateMapPremises` 校验 schema、引用、条件字段及前提引用；未知条件字段与未注册前提都会作为带文件、路径与修复建议的错误报告（包括不经过的边）。

## 已知范围

- 子地图使用“单画布 + 面包屑聚焦”模式，不做多画布。
- 路径编辑当前以侧栏数值控制点为主，画布可视化路径编辑尚未实现。
