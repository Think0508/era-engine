# H 刻印系统（h-mark）

## 做什么

管理 7 种刻印：快乐 / 屈服 / 苦痛 / 时姦 / 恐怖 / 反发 / 无觉（对应能力 13–19）。刻印等级影响实行判定、好感结算与状态变化；升级时同步抬高对应能力的最低值。

## 数据格式

**没有独立的刻印数据文件**（无 `marks.toml`）：刻印就是角色 `abilities` 上的等级，按能力名存储（如 `快乐刻印`）。

- 升级阈值：插件内置表 `MARK_UP_CONDITIONS`（快乐/无觉按单次或累计，其余按累计值）
- 升级副作用：`MARK_SIDE_EFFECTS`（如快乐刻印升级抬高欲望最低值）
- 两个表都在 `src/plugins/h-mark/index.ts`，改数值改那里。

## Mod 作者使用

- 条件路径：`character.{id}.abilities.{刻印能力名}`
- `getLevel` 查询；`checkOne` / `checkAll` 触发升级检查；`setLevel` 供监禁等系统强制设定（只升不降）。
- `getMarkAdjust` 返回刻印带来的修正系数，结算公式里可读。

## API（见 `docs/plugin-author-guide.md`）

```
ctx.api.call('h-mark', 'getLevel', charId, markId)       → number
ctx.api.call('h-mark', 'setLevel', charId, markId, level) → void（不降级）
ctx.api.call('h-mark', 'checkOne', charId, markId)       → void（检查并尝试升级）
ctx.api.call('h-mark', 'checkAll', charId)               → void（遍历全部刻印）
ctx.api.call('h-mark', 'getMarkAdjust', charId, markId)  → number
```

## Override 规则

刻印对应能力的定义遵循三层 override（`docs/mod-override.md`）。前提 handler 可被 mod 专属插件同名覆盖。
