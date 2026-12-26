# 地图区域 Mermaid（生成物，勿手改）

> 自动生成：`npm run gen:map-docs`（`scripts/gen-map-docs.mjs`）；**勿手改**。校验：`npm run check:map-docs`。

## test-mod

### 城镇（`town_area`）

默认入口：`town_square`

```mermaid
flowchart TD
  p0["关押区走廊（detention_corridor）"]
  p1["调教室（humiliation_room）"]
  p2["牢1（prison_cell_1）"]
  p3["牢2（prison_cell_2）"]
  p4["酒馆（tavern）"]
  p5["城镇广场（town_square） · 默认入口"]
  p0 -->|"5 分钟 · detention_humiliation_room:forward"| p1
  p1 -->|"5 分钟 · detention_humiliation_room:reverse"| p0
  p0 -->|"5 分钟 · detention_prison_cell_1:forward"| p2
  p2 -->|"5 分钟 · detention_prison_cell_1:reverse"| p0
  p0 -->|"5 分钟 · detention_prison_cell_2:forward"| p3
  p3 -->|"5 分钟 · detention_prison_cell_2:reverse"| p0
  p5 -->|"30 分钟 · town_square_detention:forward"| p0
  p0 -->|"30 分钟 · town_square_detention:reverse"| p5
  p5 -->|"5 分钟 · town_square_tavern:forward"| p4
  p4 -->|"5 分钟 · town_square_tavern:reverse"| p5
```
