# H 妊娠系统（h-pregnancy）

## 做什么

受孕判定（只取子宫 W(7) 的精液）、排卵周期（7 日循环，第 5 日排卵）、孕期推进（阶段/泌乳/分娩/育儿）与涨奶、乳汁管理。

## 数据格式

- 角色运行时字段 `pregnancy`：

  ```toml
  [pregnancy]
  stage = 0              # 孕期阶段
  daysPregnant = 0       # 已怀孕天数（-1 = 未怀孕时 getDays 的返回）
  milk = 0               # 当前乳汁
  milk_max = 0           # 乳汁上限
  lactation = false      # 是否泌乳期
  laborStarted = false   # 是否进入分娩
  hasGivenBirth = false  # 是否已分娩
  childcareDaysLeft = 0  # 育儿剩余天数
  childcareComplete = false
  complete = false
  ```

- `base.排卵周期`：0–6，每日 +1 取模 7（第 5 日为排卵日）。
- 「是否怀孕」= `pregnancy.daysPregnant` 为数字且 ≥ 0 且 `complete` 为假。

## Mod 作者使用

- 用 `pregnancy_check` effect 触发受孕判定（受孕率由子宫精液量与精液等级算出）。
- 避孕药槽位在判定时检查：事前与事后语义见 `docs/item-system.md`。
- 口上可用 `getPeriod` / `getDays` 查询周期与孕期。

## API（见 `docs/plugin-author-guide.md`）

```
ctx.api.call('h-pregnancy', 'isPregnant', charId) → boolean
ctx.api.call('h-pregnancy', 'getDays', charId)    → number（未怀孕 -1）
ctx.api.call('h-pregnancy', 'getPeriod', charId)  → number（排卵周期 0-6）
ctx.api.call('h-pregnancy', 'getMilk', charId)    → number（当前乳汁）
```

## Override 规则

数值配置走 h-config（可 patch/override）。前提 handler 可被 mod 专属插件同名覆盖（`docs/mod-override.md` §运行时 override）。
