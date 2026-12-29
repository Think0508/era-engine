# AGENTS.md

现代文字 MUD 游戏引擎：引擎 / 插件 / 模组三层分离。

文档地图：`docs/README.md`（唯一索引）｜`docs/master-todo.md`（待办）｜`CONTEXT.md`（领域术语）

可以派发子代理协作。

## 铁律

结构及代码设计清晰、干净、合理、统一，符合现代游戏项目开发的规范。设计及算法成熟、专业。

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
- 跨系统标准事件表：`docs/plugin-author-guide.md`
- 机制文档索引：`docs/README.md`（本文件不重复）
- Agent skills 配置：`docs/agents/`

## 注意事项 / 反例

- 游戏灵感来自类 era，不复刻 era；不为 erArk 兼容保留兼容层。
