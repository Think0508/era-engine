# 文档清理与 AGENTS.md 精简重构

- 日期：2026-12-17
- 状态：待审阅

## 背景与目标

`docs/` 下已有 171 个 Markdown 文件，`AGENTS.md`（22 KB）混合了项目定位、架构铁律、目录结构、加载顺序、事件契约、文档索引与各类操作规范。目标是：

1. 清理过期/多余的文档，使其不干扰开发；
2. 把 `AGENTS.md` 重写为简洁、分层、适合 AI 快速把握的文档。

## 范围

- `docs/**/*.md`
- 项目根目录文档：`AGENTS.md`、`README.md`、`CONTEXT.md`、`开发检查清单.md`、`对UI的要求.md`
- 不涉及：代码、`前期与ai对话的参考文档/`、git 历史

## 一、文档审计与归档

### 审计信息

对每个文件记录：体积、最后修改时间、被谁引用（全仓 grep 文件名）、是否有对应的现行代码/插件、是否已被更权威的文档取代。

### 判定标准

任一命中即为归档候选：

1. 内容与当前代码不符
2. 已被更新文档取代
3. 一次性历史产物（已执行完的 plan/spec、历史裁定记录等）
4. 无人引用

### 流程

1. 输出审计结果表，每项标 `保留 / 归档 / 合并后再归档 / 待裁定` 并附一句理由；整表一次批准（用户已确认此方式）。
2. 用 `git mv` 移入 `docs/archive/`，保持来源结构（如 plan 移入 `docs/archive/superpowers-plans/`）。
3. 更新 `docs/archive/README.md`：每个归档文件一行「文件 | 归档原因」。
4. 从 `docs/README.md` 索引中移除已归档条目并修正链接。

### 初始候选（审计时逐项验证，不是最终名单）

- `docs/superpowers/plans/`、`docs/superpowers/specs/` 中已完成且不再被 ADR/代码引用者
- `docs/persona-attributes.md`（自述为历史裁定记录）
- `docs/instruction-replication/` 中重复的工作副本
- `docs/generated/` 为生成物：保留，并在 `docs/README.md` 索引中标注「生成，勿手改」，不参与归档

## 二、AGENTS.md 重构

### 最终结构（两层 + 反例区）

1. **开头**：一句话定位 + 文档地图（`docs/README.md` 唯一索引、`docs/master-todo.md`、`CONTEXT.md`）。
2. **「适度遵循的默认约定」**（默认如此，有理由可偏离）：
   - 三层单向依赖：core ← plugins ← mods
   - 数据格式只支持 TOML
   - 插件间只走公共 API 或事件总线，禁止共享可变状态/跨插件 store
   - 属性名禁止硬编码（走 bindings 或 `ATTR` 常量）
   - 禁止静默失败（文件+行号+原因+建议）
   - 改代码必须同步文档（一个主题一份权威文档）
   - 命名：代码标识符英文/拼音，内容文本可中文，素材文件名英文
   - 事件命名 `领域:动作`
   - 安全：API key 只走环境变量/设置面板，沙箱不越权
   - 提交前运行项目自检（typecheck / test / validate / check:boundaries，命令与适用场景见 developer-handbook）
3. **「参考」**（可查阅也可无视）：引擎/模组目录结构、启动与加载顺序、跨系统事件表、机制文档索引、agent skills 配置。
4. **「注意事项 / 反例」**：只保留「类 era 不复刻 era，不为 erArk 兼容保留兼容层」。写得越细越限制 AI，不展开。

### 不保留的内容

- 不设「必须遵循」层（内容为空则该层整体取消）
- 技术栈固定规则
- 样式铁律（CSS 主题变量、定制界面等）
- Windows 写文件约定

### 内容迁移原则

AGENTS.md 中删减的具体内容（目录树、加载顺序、ATTR 例外澄清、19 项个体值说明、事件表等），动刀前先核对它已存在于对应权威文档；不存在则先补入再删除，保证不丢信息。

## 三、根目录文档

| 文件 | 处置 |
|------|------|
| `README.md` | 保留；更新对 AGENTS.md 的描述 |
| `CONTEXT.md` | 保留（领域术语表） |
| `对UI的要求.md` | 移至 `docs/reference/ui-requirements.md`，更新索引 |
| `开发检查清单.md` | 独特内容并入 `docs/developer-handbook.md`（与新 AGENTS.md 重叠的部分不再重复），然后归档 |

完成后根目录只剩 `AGENTS.md`、`README.md`、`CONTEXT.md` 三个入口文档。

## 四、验证

1. 所有移动均为 `git mv`，`git status` 显示 rename，无内容丢失
2. `docs/archive/README.md` 覆盖每个归档文件 + 原因
3. `docs/README.md`、`AGENTS.md`、`docs/developer-handbook.md`、`README.md` 无指向已归档文件的死链
4. 新 AGENTS.md 每个指针可解析；被删除内容在目标文档中确认存在
5. 根目录只剩三个入口文档

代码零改动，不跑测试，只做链接与引用检查。

## 五、提交

分 2 个 commit：

1. 文档归档 + 索引更新
2. AGENTS.md 重写 + 根目录文档调整

## 不做的事

- 不改代码
- 不清理 `前期与ai对话的参考文档/`
- 不改写各系统的权威手册内容（除非接收从 AGENTS.md/开发检查清单迁入的内容）
