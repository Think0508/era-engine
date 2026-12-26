# 地图路线诊断（开发者视图）（生成物，勿手改）

> 自动生成：`npm run gen:map-docs`（`scripts/gen-map-docs.mjs`）；**勿手改**。校验：`npm run check:map-docs`。

> 本文件包含完整条件表达式，仅供开发者调试；玩家 UI 只显示 `blocked_message` 或通用提示。

## test-mod

### 校验诊断

- 无 error / warning。

### 边与条件

| 边 ID | 起点 | 终点 | 耗时 | 条件 | 阻挡提示 |
|---|---|---|---:|---|---|
| `detention_humiliation_room:forward` | 关押区走廊（`detention_corridor`） | 调教室（`humiliation_room`） | 5 | — | — |
| `detention_humiliation_room:reverse` | 调教室（`humiliation_room`） | 关押区走廊（`detention_corridor`） | 5 | — | — |
| `detention_prison_cell_1:forward` | 关押区走廊（`detention_corridor`） | 牢1（`prison_cell_1`） | 5 | — | — |
| `detention_prison_cell_1:reverse` | 牢1（`prison_cell_1`） | 关押区走廊（`detention_corridor`） | 5 | — | — |
| `detention_prison_cell_2:forward` | 关押区走廊（`detention_corridor`） | 牢2（`prison_cell_2`） | 5 | — | — |
| `detention_prison_cell_2:reverse` | 牢2（`prison_cell_2`） | 关押区走廊（`detention_corridor`） | 5 | — | — |
| `town_square_detention:forward` | 城镇广场（`town_square`） | 关押区走廊（`detention_corridor`） | 30 | — | — |
| `town_square_detention:reverse` | 关押区走廊（`detention_corridor`） | 城镇广场（`town_square`） | 30 | — | — |
| `town_square_tavern:forward` | 城镇广场（`town_square`） | 酒馆（`tavern`） | 5 | — | — |
| `town_square_tavern:reverse` | 酒馆（`tavern`） | 城镇广场（`town_square`） | 5 | — | — |
