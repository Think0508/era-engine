---
name: auditing-system-ownership
description: Use when a game codebase's systems feel tangled, when data ownership is unclear, when the engine core knows too much about specific gameplay systems, or when a loading/settling pipeline is hard to change, test, or reason about.
---

# 审计系统所有权（Auditing System Ownership）

> 目标：把「架构不舒服」变成可执行的诊断、判断与切片；而不是又来一轮泛泛的“重构建议”。

## 核心原则

1. **先所有权，后文件拆分。** 一个 1400 行的文件拆成 15 个文件，如果 schema/loader 仍归错层，问题只是变好看了。
2. **先证据，后判断。** 每个结论要有 `文件:行号`、依赖图、writer 统计或测试结果；没有证据的“感觉”只能进待查清单。
3. **检查必须能改变行为。** 注释、常驻 warning、无人看的清单不产生行为；能失败的脚本或契约测试才算机械化。
4. **现代游戏的做法是参考倾向，不是教条。** 学它们的分离方式，不照搬它们的复杂度。

## 工作流

### 1. 取证（先不动代码）

| 维度 | 怎么取 |
|------|--------|
| 体量 | 每个目录/文件的 LOC，找 1000+ 行的单体 |
| 依赖 | 抽 import 图：强连通分量（环）、入度/出度 hub、类型边 vs 运行时边 |
| 状态 | 每种共享状态（存档、H 状态、UI 镜像）的**所有 writer** |
| 声明 vs 实现 | `plugin.toml` 的依赖/能力 与 代码实际调用对比 |
| 文档 vs 代码 | 初始化顺序、插件数、已删除机制 |
| 死注册 | effect / premise / event / provides 注册后无人引用 |
| 仓库卫生 | 被跟踪的蓝本/产物/日志、`active_mod` 指向 |

### 2. 分类

把发现装进四类，不要混在一起：

- **所有权（ownership）**：同一数据多个 writer；schema/loader 在错的层；定义与实例混在一起。
- **管线（pipeline）**：启动/结算顺序靠隐式约定；同一步骤在两处实现；声明了但没接线的阶段。
- **可见性（visibility）**：依赖没有声明；调用绕过 API；边界脚本有盲区。
- **卫生（hygiene）**：死代码、重复文档、旧阶段词汇、未跟踪产物。

### 3. 判断：修、保留、还是只记录

用下面的「过度防御测试」。不是每个发现都值得修。

### 4. 切片修复

- 一次只迁一个**类型/系统**，选边界清楚、已有测试的。
- 先加通用接缝，再把 schema + loader + validator 搬到 owner。
- 行为不变；测试改为走真实管线。
- 每片结束后跑 typecheck、边界脚本、全量测试。

### 5. 机械化

修完的属性要变成可失败的检查：环检测、未声明 import、契约测试、字段 owner 扫描。**不要**用永久 warning 代替检查。

---

## 所有权模型（现代游戏收敛出来的形状）

| 层 | 是什么 | 归谁 | 例子 |
|----|--------|------|------|
| **Definition / Prototype** | 不可变内容定义，按命名空间 ID 寻址 | 懂这个类型语义的系统 | Factorio prototype、Minecraft registry entry、RimWorld `ThingDef`、Godot `Resource` |
| **Instance** | 运行时对象，引用定义 + 可变状态 | 玩法系统 | Factorio 地图实体、RimWorld `Thing`/`Pawn`、Godot `Node` |
| **Save** | 只存实例状态 + 内容版本 + 已应用迁移 | 存档系统 | Factorio `storage` + migrations、Minecraft 世界档 |
| **Override** | 显式层叠（基础 → 插件 → mod → 存档），记录来源 | 加载管线 | Factorio `data`/`data-updates`/`data-final-fixes`、数据包 |
| **Derived** | 读时计算，不落盘 | 属性/数值管线 | ECS 派生值、属性有效值 |

四条硬规则：

1. **每种定义类型只有一个 owner。**
2. **owner 提供 schema / loader / validator**；core 只提供注册表、层叠、加载阶段和错误上报。
3. **存档不存定义**，只存实例状态与版本/迁移信息。
4. **覆盖是显式的**，并且能回答“谁改了这条”。

### 管线阶段

```
读取内容 → onLoad（声明/��册） → 定义加载 → onEnable（激活） → 运行时结算
```

如果内容先于系统加载（很多引擎如此），诚实的解法是**两阶段**：系统先注册 loader，再由启动器在 onLoad 之后、onEnable 之前运行；或者重新排序启动流程。不要靠注释解释顺序。

---

## 红旗信号

- 一个文件定义 N 个互不相关系统的 schema。
- `LoadedX` 聚合根有几十个字段。
- 一个状态对象有十几个 writer。
- 文档宣称的管线在代码里没有调用方（semver 校验、条件手册、绑定校验）。
- 常驻 warning 数量大到成为背景噪音。
- 大量已注册但无人引用的 effect / premise / event / provides。
- “兼容字段先留着”的迁移期字段没有删除条件。
- 门面模块 `export *` 出多个子系统。

## 过度防御测试

加任何守卫前问：

1. **它防的是什么静默失败？** 说不出来就不加。
2. **有没有更简单的形式？** 类型化函数 > 字符串 API；一次真检查 > 五条 warning。
3. **它可行动吗？** 看到告警的人能改什么？不能就不该常驻。
4. **它是不是为了让架构图好看而加的 manifest 条目/间接层？** 是就别加。

典型被拒绝的方案：

- 为 64 处软服务调用补 `optional_dependencies`（软依赖本来就允许缺失，补清单是纸面工作）。
- 把所有 UI→core import 都当违规（大部分是只读展示；应约束的是写操作）。
- 用正则扫描别名写入当主要保证（可以作为 ratchet，但主保证应是访问器/类型）。

## 切片示例

body-shape 从 core 迁出：

1. core 加 `definition-registry`：`registerDefinitionLoader({type, owner, load})` + `getDefinition<T>(type)`。
2. 插件 `onLoad` 注册，boot 在两阶段之间运行。
3. 1448 行 loader 与 500 行 schema 移到插件；`LoadedMod` 删除对应字段。
4. 测试改为走真实管线；全量测试绿。

## 验证清单

- `typecheck` 通过。
- 边界脚本通过（core 内部环 = 0，插件依赖合并图 = 0 环）。
- 全量测试通过。
- `grep` 旧 owner/旧字段：owner 之外应为 0。
- 文档里的路径/顺序/数量已同步。

## 常见错误

- 拆文件但不改所有权。
- 用 warning 当强制。
- 为软依赖加硬声明。
- 能用类型化函数却用运行时字符串 API。
- 迁了数据但没迁文档。
- 留一份 baseline 却没有清理计划。
- 把“现代游戏都这么做”当成不需要验证的理由。
