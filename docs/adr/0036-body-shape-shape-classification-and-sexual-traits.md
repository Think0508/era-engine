# ADR-0036：形状分类与性功能特征（胸型/八字奶/阴唇形状、阴茎持久度/恢复力）

2026-12 决策。参考 `身材字段（写实）.md` / `身材字段（ACG）.md` 新增四项参数：
女性 `胸型`、`八字奶`、`阴唇形状`，男性 `持久度`、`恢复力`。
两份参考文档在这几项上内容完全相同，且它们都不随年龄成长。

## 背景

- 现有 body-shape-system 按 feature 存「定型基准 + 年龄因子」；形状分类不是数值尺寸，
  没有成长曲线，也不应被年龄因子缩放。
- 写实与 ACG 模式的差异只在生成/成长算法参数；这几项两模式相同，若复制到
  `[body_shape.acg.*]`，mod 作者要改两处，且两份数据可能漂移。
- 胸型的显示名随大小变化（大的水滴=吊钟、小的圆润=荷包蛋），但本质只有三型；
  若直接存显示名，内容判定会随罩杯大小变化而不稳定。

## 决策

### 1. 女性形状分类统一存 `body_shape.形状`

```ts
body_shape.形状 = {
  胸型: '水滴型' | '圆润型' | '竹笋型',
  八字奶: boolean,
  阴唇形状: '蝴蝶型' | '馒头型' | '一线天' | '鲍鱼型' | '水滴型' | '柳叶型' | '船型',
}
```

- 胸型存**基础三型**；显示名由内容按当前罩杯差映射，不另存。
- 八字奶是独立布尔值：任一基础胸型都可能外扩。
- 配置只有一份 `[body_shape.shape]`（fallback + generation 权重），写实/ACG 共用同一 runtime；
  不放进 `[body_shape.acg.*]`，也不按 mode 分派。
- 没有 `growth` 段，不进入任何 feature 的 `growth.factors`；0 岁与 18 岁读同一 authored 值。

### 2. 男性持久度/恢复力存 `body_shape.阴茎`

- `持久度`、`恢复力` 都是 0–100 软区间，默认/兜底 50；与五个初始量并列。
- 生成数据 `[body_shape.penis.generation.traits]`：`N(50,15²)` 截断 `[0,100]`。
- 不进入 `[body_shape.penis.growth.factors]`；年龄因子只作用于长度/围度，不作用于这两项。
- 语义由消费方（h-arousal）解释：持久度修正有效射精欲上限，恢复力决定不应期长度；
  body-shape 只拥有数值。

### 3. 随机生成的接入点

- `samplePenis` 同时抽持久度/恢复力；`applyGeneratedPenis` 写入。
- `applyGeneratedCircumference` 同时生成胸型/八字奶；`applyGeneratedVagina` 同时生成阴唇形状；
  `generateAcgInitials` 一次生成三项。
- 形状支持局部生成（`only`），只写指定键，不覆盖其他已定值。
- 缺失/非法 authored 值一律回退 TOML fallback 并懒物化，不静默保留坏值。

## 被否方案

| 方案 | 否决理由 |
|------|----------|
| 存胸型显示名（水滴/吊钟/荷包蛋/…） | 显示名随大小变化；内容判定不稳定，且同一基础型被拆成多个值 |
| 写实/ACG 各存一份形状数据 | 参考文档明确两模式相同；复制会漂移，mod 要改两处 |
| 给形状或持久度/恢复力加 growth 通道 | 用户明确不需要成长；它们从出生/生成起不变 |
| 把形状放进 `阴茎`/`阴道` 子块 | 胸型属于胸部、阴唇属于阴道，但两者共享「生成即定、无成长、两模式相同」的同一配置；分开放会重复数据与校验 |
| 持久度/恢复力放 base 属性 | 它们是身体固有特征，与最大硬度/膨胀系数同属阴茎；放 base 会绕开 body-shape 的 fallback/生成/条件体系 |

## 后果

- `body_shape.形状`、`body_shape.阴茎.持久度/恢复力` 成为 canonical authored 字段（L1，作者可写）。
- 新增条件：`body_shape.{id}.形状.{胸型|八字奶|阴唇形状}`、`body_shape.{id}.阴茎.{持久度|恢复力}`。
- 新增 API：`getShapeMetrics`、`setShapeBase`、`generateShape`、`applyGeneratedShape`；
  阴茎两量复用既有 `getPenisMetrics` / `setPenisBase` / `generatePenis` / `applyGeneratedPenis`。
- `getSnapshot` 新增 `shape`；`getBodyAtAge` 新增 `形状`（任意年龄同值）。
- 形状权重是占位值（无人群统计），mod 可覆盖；不影响既有数值模型与成长曲线。

Status: accepted
