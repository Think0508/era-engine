# 地图地点层级（生成物，勿手改）

> 自动生成：`npm run gen:map-docs`（`scripts/gen-map-docs.mjs`）；**勿手改**。校验：`npm run check:map-docs`。

## test-mod

- [区域] 城镇 `town_area` · 默认入口=`town_square`
  - [地点] 城镇广场 `town_square` · type=town · tags=public
    - [地点] 关押区走廊 `detention_corridor` · type=corridor · tags=detention
      - [地点] 调教室 `humiliation_room` · type=room · tags=humiliation_room,detention
      - [地点] 牢1 `prison_cell_1` · type=prison · tags=prison,detention
      - [地点] 牢2 `prison_cell_2` · type=prison · tags=prison,detention
    - [地点] 酒馆 `tavern` · type=building · tags=has_drink,rest,has_bedroom,has_indoor
