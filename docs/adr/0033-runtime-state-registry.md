# 全局可变状态的登记表与二次启动指纹（ADR 0033）

2026-12-10 决策。为 core 的可变模块状态建立 owner 登记与分域 reset，并用“同进程二次启动”测试守住。

## 背景

core 大量使用单例与模块级可变状态（实体池、指令表、API 表、事件总线、条件/定义注册表、存档段提供者、战斗运行时、属性缓存…）。这本身对游戏引擎是合理的；问题是：

- `bootEngine` 只清其中 4 项；
- 多个注册表各有 `clear()`，但没有统一清单，测试隔离靠记忆；
- 已发生过真实泄漏（`spawn-system` 的 `processedIds` 跨 `loadMod` 残留）；
- `vitest` 因此只能串行跑（`fileParallelism: false`）。

## 决策

### D1 登记表，而不是 resetAll

`src/core/runtime-registry.ts`：

```ts
registerResettable({ id, scopes, reset })
resetRuntime('boot' | 'test' | 'mod-switch')
listResettables()
```

- 按 owner id 幂等登记，按**域**执行，不提供一个万能 `resetAll()`。
- `boot` 域保持 `bootEngine` 原有 4 项的语义不变（只是改由登记表执行）。
- `test` 域用于测试隔离；`mod-switch` 预留。
- 单项失败不阻断其他项，最后汇总抛出（带 owner id）。

### D2 core 的登记集中在 `core-resettables.ts`

每个 owner 声明自己的 reset 与适用域。新增全局状态时必须在此登记（或明确说明为何不需要）。

### D3 插件 reset 钩子

插件在 `onLoad` 用同一个登记表登记自己的模块级 once 标志：

```ts
registerResettable({ id: 'plugin:h-core', scopes: ['test'], reset: () => { listenerFlags = false } })
```

`onLoad` 无守卫、每次启动都跑，因此 reset 登记本身不会丢。事件总线/API 表清空后，插件可重新注册。

### D4 验收测试 = 同进程二次启动指纹

`runtime-registry.test.ts`：登记 core → boot → 指纹 → `resetRuntime('test')` → 再 boot → 指纹必须一致。
指纹包含实体 id、指令 id、**全部 API namespace**、**事件监听摘要**、定义 key。

这是“可完全重启”的机械判据：新增插件状态若没登记 reset，指纹会立刻不同。

## 影响

- 新增全局状态有了明确落点；测试可以按域隔离，而不是手动清。
- `bootEngine` 的启动语义不变（boot 域 = 原 4 项）。
- 插件 once 标志通过 `plugin:*` 登记项纳入 reset；同进程二次启动的 API/监听指纹已一致。
- 不做全量 DI 重构：单例保留，目标只是“可登记、可分域、可验证”。
