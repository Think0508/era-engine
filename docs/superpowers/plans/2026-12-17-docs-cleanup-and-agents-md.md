# 文档清理与 AGENTS.md 精简重构 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 归档过期文档，并把 AGENTS.md 重写为「适度遵循 + 参考 + 反例」的简洁版本。

**Architecture:** 先做只读审计，整表批准后 `git mv` 归档并更新索引；随后重写 AGENTS.md（删减前先核对内容已存在于目标文档）；最后处理根目录文档，分两次提交。

**Tech Stack:** Markdown、git、pwsh。无代码改动。

**Spec:** `docs/superpowers/specs/2026-12-17-docs-cleanup-and-agents-md-design.md`

## Global Constraints

- 代码零改动；不跑测试，只做链接与引用检查
- 只归档、不删除；所有移动用 `git mv`
- 归档目标 `docs/archive/`，保持来源结构（plan 进 `docs/archive/superpowers-plans/`）
- AGENTS.md 不写技术栈、样式、Windows 写文件约定；不设「必须遵循」层；反例区最多一两句
- 根目录最终只剩 `AGENTS.md`、`README.md`、`CONTEXT.md`

---

### Task 1: 全量引用审计（只读）

**Files:** 不修改任何文件。

**Interfaces:**
- Produces: 审计表（每文件一行：路径 | 体积/时间 | 引用方 | 判定 | 理由），Task 2 只处理其中判定为「归档 / 合并后再归档」的项。

- [ ] **Step 1: 列出全部文档（docs + 根目录 md）**

Run: `Get-ChildItem docs -Recurse -File -Filter *.md | Select FullName, Length, LastWriteTime | Sort LastWriteTime`
Run: `Get-ChildItem -File *.md | Select Name, Length`

- [ ] **Step 2: 逐文件查引用**

用 grep 工具全仓搜索每个文件名（不含扩展名亦可，如 `persona-attributes`），记录引用方（README 索引、ADR、代码注释、其他手册）。

- [ ] **Step 3: 按四项标准判定**

① 内容与当前代码不符 ② 已被更新文档取代 ③ 一次性历史产物 ④ 无人引用。
`docs/generated/` 一律标「保留，勿手改，不参与归档」。

- [ ] **Step 4: 输出审计表并请求批准**

Expected: 用户整表批准或给出修改意见。未获批准不得进入 Task 2。

---

### Task 2: 归档并更新索引

**Files:**
- Move: 审计表中批准的每个文件 → `docs/archive/`（保持来源结构）
- Modify: `docs/archive/README.md`
- Modify: `docs/README.md`

- [ ] **Step 1: 逐个移动**

对每一项执行 `git mv <源路径> <目标路径>`，例如：
`git mv docs/superpowers/plans/2026-12-11-narrative-text-system.md docs/archive/superpowers-plans/2026-12-11-narrative-text-system.md`

- [ ] **Step 2: 更新 `docs/archive/README.md`**

在表格末尾为每个归档文件追加一行：`| 文件名 | 归档原因（一句） |`。

- [ ] **Step 3: 更新 `docs/README.md`**

删除对应索引行；全文搜索被归档文件名，修正或移除失效链接；给 `docs/generated/` 条目加「生成，勿手改」。

- [ ] **Step 4: 验证**

Run: `git status --short`
Expected: 所有被移动文件显示为 `R`（rename），无 `D` + `??` 组合。

用 grep 工具全仓搜索每个归档文件名，Expected: 仅在 `docs/archive/` 内部与 git 历史说明中出现。

- [ ] **Step 5: Commit 1**

```bash
git add -A docs
git commit -m "docs: archive stale documents and refresh index"
```

（本 commit 同时包含本 spec 与 plan 两个新文件。）

---

### Task 3: 重写 AGENTS.md

**Files:**
- Modify: `AGENTS.md`（整体替换）
- Modify: 内容迁入的目标文档（仅在核对发现缺失时）

- [ ] **Step 1: 核对迁移目标**

逐项确认将被删减的内容已存在于目标文档：

| 原 AGENTS.md 内容 | 目标文档 |
|---|---|
| 三层架构图、ATTR 例外澄清 | `docs/ownership.md`、`docs/attributes-system.md` |
| 19 项个体值说明 | `docs/individual-value-system.md`（ADR-0037） |
| 技术栈表 | `README.md`、`docs/developer-handbook.md` |
| 引擎源码目录树 | `docs/developer-handbook.md`（无则补） |
| 模组目录结构 | `docs/mod-author-guide.md`、`docs/mod-file-guide.md` |
| 初始化与加载顺序 | `docs/developer-handbook.md`（启动流程） |
| 跨系统契约事件表 | `docs/developer-handbook.md`（事件总线） |
| 机制文档索引 | `docs/README.md` |
| 命名与文件规范 | `docs/developer-handbook.md`（无则补） |
| 错误处理铁律 | `docs/developer-handbook.md`、`docs/plugin-author-guide.md` |
| API 文档 / 使用手册铁律 | `docs/developer-handbook.md`（文档规范） |
| 样式铁律 | `docs/developer-handbook.md`（无则补） |
| 安全约定 | `docs/developer-handbook.md`（无则补） |
| Agent skills | `docs/agents/` |

发现缺失：先把内容补进目标文档，再动 AGENTS.md。

- [ ] **Step 2: 写入新 AGENTS.md**

```markdown
# AGENTS.md

现代文字 MUD 游戏引擎：引擎 / 插件 / 模组三层彻底分离。

文档地图：`docs/README.md`（唯一索引）｜`docs/master-todo.md`（待办）｜`CONTEXT.md`（领域术语）

## 适度遵循的默认约定

默认如此，有理由可以偏离。

- 三层单向依赖：core ← plugins ← mods；core 不认世界观与内容。
- 数据格式只支持 TOML。
- 插件间只走公共 API（`ctx.api`）或事件总线；禁止共享可变状态与跨插件 Pinia store。
- 属性名不硬编码：走 `bindings.get/set` 或 `entity-utils.ts` 的 `ATTR` 常量。
- 不静默失败：错误报出文件、行号、原因与修复建议。
- 改代码同步文档：一个主题一份权威文档，索引在 `docs/README.md`。
- 命名：代码标识符英文/拼音；内容文本可中文；素材文件名英文。
- 事件命名 `领域:动作`；插件自定义事件加插件前缀。
- 安全：API key 只走环境变量或设置面板；沙箱脚本不访问 DOM 与文件系统。
- 提交前跑项目自检（typecheck / test / validate / check:boundaries，命令见 `docs/developer-handbook.md`）。

## 参考

按需查阅，也可以无视：

- 引擎与模组目录结构：以实际目录为准（`docs/developer-handbook.md`、`docs/mod-author-guide.md`）
- 启动与加载顺序：唯一实现 `src/core/boot.ts`（详见 `docs/developer-handbook.md`）
- 跨系统标准事件表：`docs/developer-handbook.md`
- 机制文档索引：`docs/README.md`（本文件不重复）
- Agent skills 配置：`docs/agents/`

## 注意事项 / 反例

- 类 era，不复刻 era；不为 erArk 兼容保留兼容层。
```

- [ ] **Step 3: 验证指针**

对 AGENTS.md 中每个反引号路径执行存在性检查：
`Select-String -Path AGENTS.md -Pattern '`([^`]+\.(md|ts|toml))`' -AllMatches`
Expected: 所有路径均存在。

- [ ] **Step 4: 验证信息未丢失**

对 Task 1 表中的每一项，用 grep 工具在目标文档中确认关键词存在（如 `ATTR_CAPS`、`advanceTime`、`combat:start`）。

---

### Task 4: 根目录文档合并与归档

**Files:**
- Modify: `docs/developer-handbook.md`（接收开发检查清单的独特内容）
- Move: `开发检查清单.md` → `docs/archive/开发检查清单.md`
- Move: `对UI的要求.md` → `docs/reference/ui-requirements.md`
- Modify: `docs/README.md`（索引更新）
- Modify: `README.md`（AGENTS.md 描述）

- [ ] **Step 1: 合并独特内容**

把 `开发检查清单.md` 中不在 developer-handbook / 新 AGENTS.md 的内容并入 developer-handbook 的对应小节：自审命令、已知陷阱表、一致性验证项。逐条 grep 确认不重复后再写。

- [ ] **Step 2: 移动文件**

```bash
git mv 开发检查清单.md docs/archive/开发检查清单.md
git mv 对UI的要求.md docs/reference/ui-requirements.md
```

- [ ] **Step 3: 更新索引与引用**

- `docs/README.md`：根目录文档表移除开发检查清单行；`docs/reference/` 说明中登记 ui-requirements.md。
- `docs/archive/README.md`：追加开发检查清单的归档原因（「内容已并入 developer-handbook」）。
- `README.md`：`AGENTS.md` 一行改为「开发约定（分层：默认约定/参考/反例）」。
- 全仓 grep `开发检查清单`，修正指向旧路径的引用（如 developer-handbook:128）。

- [ ] **Step 4: Commit 2**

```bash
git add AGENTS.md README.md CONTEXT.md docs/developer-handbook.md docs/README.md docs/archive docs/reference
git commit -m "docs: rewrite AGENTS.md and consolidate root documents"
```

---

### Task 5: 最终验收

- [ ] **Step 1: 死链检查**

用 grep 工具对每个归档文件名全仓搜索，Expected: 仅出现在 `docs/archive/` 内。

- [ ] **Step 2: 根目录检查**

Run: `Get-ChildItem -File *.md`
Expected: 仅 `AGENTS.md`、`README.md`、`CONTEXT.md`。

- [ ] **Step 3: 提交记录检查**

Run: `git log --oneline -3` 与 `git show --stat HEAD`
Expected: 两次提交，全部为 rename / 文档修改，无代码文件。
