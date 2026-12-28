# era-engine

一个文字 MUD 游戏引擎：Vue 3 + TypeScript + Vite，数据用 TOML，存档用 Dexie/IndexedDB。

设计原则是**三层彻底分离**：

```
src/core/      纯通用机制（条件、事件、实体、存档、插件生命周期）——不认具体玩法
src/plugins/   通用玩法插件（战斗、对话、H、地图、任务……）——模组按需启用
mods/[模组]/   内容与世界观（角色、口上、地图、指令数据）——一次只启用一个
```

插件之间优先通过公共 API（`ctx.api.call`）或事件总线通信，直接 import 仅限 `plugin.toml` 中声明过的依赖；属性名通过 `bindings.toml` 映射，不硬编码。

## 快速开始

```bash
npm install
npm run dev        # 开发服务器
npm run typecheck  # 类型检查
npm test           # 全量测试
npm run validate   # 独立校验模组数据
npm run map:studio # 本地地图工作台（Map Studio）
```

测试分层：`npm run test:unit`（日常内循环）、`npm run test:integration`（真实装载模组数据）、`npm run test:tiers`（查看清单）。

地图工作台说明见 [`tools/map-studio/README.md`](tools/map-studio/README.md)（`npm run map:studio` 启动，令牌不进入 URL；路由与生成物工具见 `docs/map-system.md`）。

## 文档入口

- `docs/README.md`：全部文档的索引（一个主题一份权威文档）
- `AGENTS.md`：开发约定（默认约定 / 参考 / 反例）
- `docs/developer-handbook.md`：交接手册
- `docs/master-todo.md`：当前待办
