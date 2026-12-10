# body-shape 随机测试稳定化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 `body-shape-system` 的统计/边界断言在固定随机流下可复现，连续运行不再偶发失败，同时保留每条断言验证的模型性质。

**Architecture:** 测试侧改动，不碰生产代码。统计断言统一走 `lcg(seed)` 固定随机流（一个测试组一条流），通过生成函数的 `rng` 选项注入；受随机生成影响的边界/回读断言改成确定性前置数据或对齐文档边界。若固定种子后断言仍失败，优先增大样本量或按 ADR-0029/0030 校准阈值，不删除断言。

**Tech Stack:** Vitest 4、TypeScript。

## Global Constraints

- 不改生产代码与 TOML 数据；只改测试。
- 不删除任何断言；每条断言附注释说明它验证的模型性质。
- 验收：`acg.test.ts` 连续 10 次通过（实际跑 20 次）；`body-fat.test.ts` 连续 10 次通过。
- 不触碰工作区里其它未提交改动。

---

### Task 1: acg.test.ts 接入固定随机流

**Files:**
- Modify: `src/plugins/body-shape-system/acg.test.ts`

**Interfaces:**
- Consumes: `generateAcgInitials(def, options)` 的 `options.rng?: Rng`（`src/plugins/body-shape-system/acg.ts:69-74`）。
- Produces: 测试内 `lcg(seed: number): () => number` 辅助函数。

- [x] **Step 1: 加 lcg 辅助函数**

在 `names()` 之后新增：

```ts
// 注释：固定种子的线性同余随机流——统计断言必须可复现；同一条流贯穿一个测试组。
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}
```

- [x] **Step 2: 五个统计测试各用一条固定流**

| 测试 | 种子 | 注入点 |
|------|------|--------|
| 连续基线 5000 | `lcg(12345)` | `generateAcgInitials(def(), { rng })` |
| 9 类权重 | `lcg(23456)` | `generateAcgInitials(d, { rng })` |
| 8 类强制 | `lcg(34567)` | `forced()` 内 `{ 人设: name, rng }`，样本量 400 → 2000 |
| 30% 修饰独立可叠加 | `lcg(45678)` | `generateAcgInitials(d, { 人设: '标准均衡', rng })` |
| extraBias / archetypeWeights | `lcg(56789)` | 两处 `generateAcgInitials(..., { rng })` |

- [x] **Step 3: 每条断言补模型性质注释**

均值锚点按 ADR-0029 §3 实测值（身高 156.5 / 体重 43 / 体脂 20.2 / 下胸 70.2 / 罩杯 11.6 / 胸围 81.9 / 腰 56.9 / 臀 82.6 / 大腿 46.3 / 臀凸 2.13）；尾部与分类完备性、人设权重按 ADR-0030 §2–3。

- [x] **Step 4: 运行验证**

Run: `npx vitest run src/plugins/body-shape-system/acg.test.ts`
Expected: PASS（18 个用例）。

### Task 2: 反查 canonical 别名的随机依赖

**Files:**
- Modify: `src/plugins/body-shape-system/acg.test.ts`（`canonical 别名：setBust/setHip …`）

- [x] **Step 1: 复现失败**

症状：随机生成的下胸围可能大于 82，`setBust(82)` 只能把罩杯差压到 0，`getBust()` 回读为下胸围（如 88），断言 `toBeCloseTo(82, 6)` 偶发失败。

- [x] **Step 2: 用确定性前置数据替代随机生成**

```ts
makeChar('acg6', { base: { 性别: 2, 年龄: 16 } })
// 固定下胸围/罩杯差：若随机下胸围 > 目标胸围，setBust 只能把罩杯差压到 0，回读不等于目标值。
await call('body-shape', 'setCircumferenceBase', 'acg6', { 下胸围: 70, 罩杯差: 8, 腰围: 56, 臀围: 84 })
await call('body-shape', 'setBust', 'acg6', 82)
```

- [x] **Step 3: 运行验证**

Run: `npx vitest run src/plugins/body-shape-system/acg.test.ts`
Expected: PASS。

### Task 3: body-fat 边界断言对齐文档

**Files:**
- Modify: `src/plugins/body-shape-system/body-fat.test.ts`

- [x] **Step 1: 修正 generateBodyFat 上界**

生成范围是 `[10,45]`（主体 `[17,35]`、低尾 `[10,17]`、高尾 `[35,45]`，见 `docs/body-shape-system.md`「女性体脂率模型」）；原断言 `<= 43` 会偶发失败：

```ts
// 模型性质：成年基准的生成范围是 [10,45]（主体 [17,35]、低尾 [10,17]、高尾 [35,45]）。
expect(g.成年基准体脂率).toBeGreaterThanOrEqual(10)
expect(g.成年基准体脂率).toBeLessThanOrEqual(45)
```

- [x] **Step 2: 运行验证**

Run: `npx vitest run src/plugins/body-shape-system/body-fat.test.ts`
Expected: PASS。

### Task 4: 稳定性验收

- [x] **Step 1: acg 连续 20 次**

Run: `1..20 | % { npx vitest run src/plugins/body-shape-system/acg.test.ts }`（PowerShell）
Expected: 20/20 PASS。

- [x] **Step 2: body-fat 连续 10 次**

Run: `1..10 | % { npx vitest run src/plugins/body-shape-system/body-fat.test.ts }`
Expected: 10/10 PASS。

- [x] **Step 3: 类型检查**

Run: `npm run typecheck`
Expected: 通过。
