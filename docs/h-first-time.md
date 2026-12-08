# H 初次系统（h-first-time）

## 做什么

记录关键事件的「第一次」：6 种处女（V/A/U/W/M/其他）+ 初吻。破处时同步移除对应处女天赋，并结算首次剧痛、处女血与性无知移除。

## 数据格式

角色实体上的两张表（随存档保存）：

```toml
# first_times：布尔表，true = 已破
first_times = { virgin_V = true, virgin_KISS = true }

# first_records：详情表，与 first_times 同 key
[first_records.virgin_V]
time = "1-3-8 14:05"   # 游戏内时间
place = "华山_卧室"    # 地点 ID
position = "正常位"     # 体位
```

key 集合固定为 `virgin_V` / `virgin_A` / `virgin_U` / `virgin_W` / `virgin_M` / `virgin_OTHER` / `virgin_KISS`。

## Mod 作者使用

- 条件路径：`character.{id}.first_times.{key}`（boolean）
- 口上/指令用 `isVirgin(charId, key?)` 判断；`setFirstTime` 由 `first_time_check` effect 调用，mod 也可手动调用。
- 破处时对应处女天赋（如 `阴道处女`）被移除，口上条件可依赖这一点。

## API（见 `docs/plugin-author-guide.md`）

```
ctx.api.call('h-first-time', 'isVirgin', charId, key?)    → boolean
ctx.api.call('h-first-time', 'getRecord', charId, key)    → { time, place, position } | null
ctx.api.call('h-first-time', 'setFirstTime', charId, key) → void
```

## Override 规则

无数据文件。前提 handler 可被 mod 专属插件同名覆盖（`docs/mod-override.md` §运行时 override）。
