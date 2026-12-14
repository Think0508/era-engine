# 命题与知情系统（proposition-system）

> 最后核对：2026-12-15 · `src/plugins/proposition-system/`
> API 速查见 `docs/plugin-author-guide.md` 的 `proposition` 命名空间。

## 是什么

`proposition-system` 是通用命题与知情者状态记录器：命题是可引用的陈述，每个角色（按角色 ID）对某命题有一个 `KnowerState`。它是无依赖的纯服务插件，供 `ntr-system` 与后续事件/评价系统消费。

**不存什么**：不写角色实体、角色关系表或 `stake`，不存 NTR 线、角色位、进度、协议或标签。命题的「公开程度」由调用方遍历 `knowers` 自行派生，没有内置 `public` 标记或公开度计算 API。

## 数据模型

类型定义在 `src/plugins/proposition-system/types.ts`：

```typescript
type AwarenessLevel = 'unknown' | 'suspect' | 'believe' | 'certain'
type KnowledgeBasis = 'witness' | 'evidence' | 'told' | 'inference'
type Acknowledgment = 'accept' | 'deny' | 'unresolved'

interface KnowerState {
  level: AwarenessLevel
  basis?: KnowledgeBasis
  acknowledgment?: Acknowledgment
}

interface Proposition {
  id: string
  content: string
  knowers: Record<string, KnowerState>   // key = 角色 ID
}

interface PropositionInput {
  id: string
  content: string
  knowers?: Record<string, KnowerState>
}
```

- `knowers` 的键是调用方给出的角色 ID 字符串（不校验是否存在于实体池）。
- `level` 必填；`basis` / `acknowledgment` 可省略；其余字段不进存储（规范化时丢弃）。
- 空 `knowers` / 省略 `knowers` 等价于「无人知情」；显式存 `level: 'unknown'` 会保留为一条知情记录。

## API 契约

```typescript
ctx.api.call('proposition', 'upsert', input)                  // → Proposition（深拷贝）
ctx.api.call('proposition', 'get', id)                        // → Proposition | null（深拷贝）
ctx.api.call('proposition', 'setKnower', id, charId, state)   // → boolean
ctx.api.call('proposition', 'getKnower', id, charId)          // → KnowerState | null（副本）
ctx.api.call('proposition', 'remove', id)                     // → boolean
ctx.api.call('proposition', 'list')                           // → Proposition[]（深拷贝）
```

- `upsert(input)`：校验并**整体替换**同 `id` 的命题（旧 `knowers` 不合并）。`id` 去首尾空白后作为键，必须非空；`content` 必须是字符串（允许空串）。返回深拷贝。
- `get(id)`：找到返回深拷贝，否则 `null`。
- `setKnower(id, charId, state)`：命题不存在返回 `false`（不校验 `state`）；存在则校验/规范化 `state` 并写入，返回 `true`。`charId` 原样作键，不 trim、不校验存在性。
- `getKnower(id, charId)`：返回该角色状态的浅副本；无命题或无该角色条目返回 `null`。
- `remove(id)`：删除整个命题，返回是否删到（`true`/`false`）。
- `list()`：返回全部命题的深拷贝（`Map` 插入顺序）。
- 所有 API 不发出事件；当前也没有事件监听或条件字段注册。

### 校验与规范化

| 输入 | 规则 | 失败信息（示例） |
|------|------|------------------|
| `input` / `id` | `id` 为字符串且 `trim()` 后非空 | `proposition: 缺少非空 id` |
| `content` | 字符串 | `proposition: '<id>' 缺少 content` |
| `knowers[charId]` | 非空对象 | `proposition: '<charId>' 的知情状态必须是对象` |
| `level` | `unknown` / `suspect` / `believe` / `certain` | `proposition: '<charId>' 的知情程度 '…' 非法` |
| `basis` | 省略，或 `witness` / `evidence` / `told` / `inference` | `proposition: '<charId>' 的依据 '…' 非法` |
| `acknowledgment` | 省略，或 `accept` / `deny` / `unresolved` | `proposition: '<charId>' 的承认状态 '…' 非法` |

规范化后的 `KnowerState` 只保留 `level`、`basis?`、`acknowledgment?`，多余键丢弃。校验失败一律抛 `Error`（不静默失败）。

## 存档（gameState provider）

`onEnable` 通过 `registerGameStateProvider` 注册：

- **provider id**：`proposition-system`
- **存档位置**：`SaveData.gameState['proposition-system']`
- **serialize 返回**：`{ propositions: Proposition[] }`（`serializePropositions()` 返回 `list()` 的深拷贝）
- **restore 数据**：同形 `{ propositions: Proposition[] }`

`restore` 行为：

| 输入 | 行为 |
|------|------|
| `null` / 非对象 / 缺少 `propositions` 字段 | 清空全部命题（视为空状态），不抛错 |
| `propositions` 不是数组 | 抛 `proposition: restore 数据必须是数组`；已有命题保持不变 |
| 合法数组 | 逐条按 `upsert` 同规则规范化；同 `id` 后写覆盖先写；全部通过后**整体替换**当前集合 |
| 数组中有非法条目 | 抛错；旧命题保持不变（先构建新 Map，成功后才换入） |

`propositions: []` 会清空。core 的 `restoreFromSave` 按 provider id 分发并把 restore 异常隔离为 warning（继续读档）；`serialize` 异常同样由 core 隔离为 warning 并写入 `{}`。payload 没有版本号或迁移步骤。

## 与谁交互

- `proposition-system` 不依赖其他插件（`plugin.toml` 无 `dependencies`）。
- `ntr-system` 通过 `proposition.getKnower(propositionId, stakeholderId)` 读取知情程度；缺省 `propositionId` 时按 `unknown` 处理（见 `docs/ntr-system.md`）。
- 不读写 `character` 实体和 `relations`；不调用 `stake`。

## 当前限制（Phase 1）

- 状态是模块级内存 `Map`，只通过 gameState provider 随存档持久化；无独立数据库存储。
- 不发出事件，也没有条件字段/前提集成。
- 不校验 `charId` 是否存在于角色实体池；不校验 `content` 语义，空字符串合法。
- 没有「删除单个知情者」API（只能覆盖为 `{ level: 'unknown' }`，或删除整个命题）。
- 没有按角色反查命题、按知情程度过滤、自动知识传播/衰减/升级等查询或规则。
- `knowers` 容器本身未做强类型校验（逐条目校验；无法枚举的容器按空表处理）。
- 无 schema 版本号与迁移；无 NTR 专用字段。

## 测试

`src/plugins/proposition-system/proposition-system.test.ts`：深拷贝隔离、增改/缺命题返回 `false`、枚举校验、serialize/restore 往返、`list`/`remove`、id 去空白与规范字段裁剪、API/provider 注册、restore 缺数据清空与非数组抛错。

```bash
npx vitest run src/plugins/proposition-system/proposition-system.test.ts
```
