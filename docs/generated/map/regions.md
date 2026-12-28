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

## 武侠

### 峨嵋派（`emei_region`）

默认入口：`emei_gate`

```mermaid
flowchart TD
  p0["成都（chengdu） · 区域外"]
  p1["禅房（emei_chanfang）"]
  p2["厨房（emei_chufang）"]
  p3["山门（emei_gate） · 默认入口"]
  p4["金顶（emei_jinding）"]
  p5["金顶大殿（emei_jindingdadian）"]
  p6["清音阁（emei_qingyinge）"]
  p7["寝居（emei_qinju）"]
  p8["洗象池（emei_xixiangchi）"]
  p9["玉女池（emei_yunuchi）"]
  p3 -->|"120 分钟 · edge_chengdu_emei_gate:reverse"| p0
  p1 -->|"15 分钟 · edge_emei_chanfang_emei_jindingdadian:forward"| p5
  p5 -->|"15 分钟 · edge_emei_chanfang_emei_jindingdadian:reverse"| p1
  p2 -->|"15 分钟 · edge_emei_chufang_emei_jinding:forward"| p4
  p4 -->|"15 分钟 · edge_emei_chufang_emei_jinding:reverse"| p2
  p2 -->|"15 分钟 · edge_emei_chufang_emei_qinju:forward"| p7
  p7 -->|"15 分钟 · edge_emei_chufang_emei_qinju:reverse"| p2
  p3 -->|"15 分钟 · edge_emei_gate_emei_qingyinge:forward"| p6
  p6 -->|"15 分钟 · edge_emei_gate_emei_qingyinge:reverse"| p3
  p4 -->|"15 分钟 · edge_emei_jinding_emei_jindingdadian:forward"| p5
  p5 -->|"15 分钟 · edge_emei_jinding_emei_jindingdadian:reverse"| p4
  p4 -->|"15 分钟 · edge_emei_jinding_emei_qingyinge:forward"| p6
  p6 -->|"15 分钟 · edge_emei_jinding_emei_qingyinge:reverse"| p4
  p5 -->|"15 分钟 · edge_emei_jindingdadian_emei_qinju:forward"| p7
  p7 -->|"15 分钟 · edge_emei_jindingdadian_emei_qinju:reverse"| p5
  p5 -->|"15 分钟 · edge_emei_jindingdadian_emei_xixiangchi:forward"| p8
  p8 -->|"15 分钟 · edge_emei_jindingdadian_emei_xixiangchi:reverse"| p5
  p5 -->|"15 分钟 · edge_emei_jindingdadian_emei_yunuchi:forward"| p9
  p9 -->|"15 分钟 · edge_emei_jindingdadian_emei_yunuchi:reverse"| p5
  p6 -->|"15 分钟 · edge_emei_qingyinge_emei_xixiangchi:forward"| p8
  p8 -->|"15 分钟 · edge_emei_qingyinge_emei_xixiangchi:reverse"| p6
  p7 -->|"15 分钟 · edge_emei_qinju_emei_xixiangchi:forward"| p8
  p8 -->|"15 分钟 · edge_emei_qinju_emei_xixiangchi:reverse"| p7
  p7 -->|"15 分钟 · edge_emei_qinju_emei_yunuchi:forward"| p9
  p9 -->|"15 分钟 · edge_emei_qinju_emei_yunuchi:reverse"| p7
```

### 古墓派（`gumu_region`）

默认入口：`gumu_gate`

```mermaid
flowchart TD
  p0["空棺石室（gumu_coffin_chamber）"]
  p1["寒玉床石室（gumu_cold_jade_chamber）"]
  p2["入口墓道（gumu_entrance_tunnel）"]
  p3["花丛（gumu_flower_bushes）"]
  p4["墓门（gumu_gate） · 默认入口"]
  p5["厨房（gumu_kitchen）"]
  p6["起居室（gumu_living_room）"]
  p7["储藏室（gumu_storage_room）"]
  p8["练功石室（gumu_training_chamber）"]
  p9["终南后山（quanzhen_back_mountain） · 区域外"]
  p10["后山小溪（quanzhen_back_stream） · 区域外"]
  p11["终南山（zhongnan_mountain） · 区域外"]
  p0 -->|"15 分钟 · edge_gumu_coffin_chamber_gumu_cold_jade_chamber:forward"| p1
  p1 -->|"15 分钟 · edge_gumu_coffin_chamber_gumu_cold_jade_chamber:reverse"| p0
  p0 -->|"15 分钟 · edge_gumu_coffin_chamber_quanzhen_back_stream:forward"| p10
  p1 -->|"15 分钟 · edge_gumu_cold_jade_chamber_gumu_living_room:forward"| p6
  p6 -->|"15 分钟 · edge_gumu_cold_jade_chamber_gumu_living_room:reverse"| p1
  p2 -->|"15 分钟 · edge_gumu_entrance_tunnel_gumu_gate:forward"| p4
  p4 -->|"15 分钟 · edge_gumu_entrance_tunnel_gumu_gate:reverse"| p2
  p2 -->|"15 分钟 · edge_gumu_entrance_tunnel_gumu_living_room:forward"| p6
  p6 -->|"15 分钟 · edge_gumu_entrance_tunnel_gumu_living_room:reverse"| p2
  p3 -->|"15 分钟 · edge_gumu_flower_bushes_gumu_gate:forward"| p4
  p4 -->|"15 分钟 · edge_gumu_flower_bushes_gumu_gate:reverse"| p3
  p4 -->|"15 分钟 · edge_gumu_gate_quanzhen_back_mountain:forward"| p9
  p4 -->|"120 分钟 · edge_gumu_gate_zhongnan_mountain:forward"| p11
  p5 -->|"15 分钟 · edge_gumu_kitchen_gumu_living_room:forward"| p6
  p6 -->|"15 分钟 · edge_gumu_kitchen_gumu_living_room:reverse"| p5
  p6 -->|"15 分钟 · edge_gumu_living_room_gumu_storage_room:forward"| p7
  p7 -->|"15 分钟 · edge_gumu_living_room_gumu_storage_room:reverse"| p6
  p6 -->|"15 分钟 · edge_gumu_living_room_gumu_training_chamber:forward"| p8
  p8 -->|"15 分钟 · edge_gumu_living_room_gumu_training_chamber:reverse"| p6
```

### 黑木崖（`heimuya_region`）

默认入口：`heimuya_gorilla_beach`

```mermaid
flowchart TD
  p0["白虎堂（heimuya_baihutang）"]
  p1["长廊（heimuya_changlang）"]
  p2["成德殿（heimuya_chengdedian）"]
  p3["东侧殿（heimuya_dongcedian）"]
  p4["风雷堂（heimuya_fengleitang）"]
  p5["猩猩滩（heimuya_gorilla_beach） · 默认入口"]
  p6["黑木崖顶（heimuya_heimuyading）"]
  p7["后厅（heimuya_houting）"]
  p8["前殿（heimuya_qiandian）"]
  p9["青龙堂（heimuya_qinglongtang）"]
  p10["日月坪（heimuya_riyueping）"]
  p11["石阶山道（heimuya_shijieshandao）"]
  p12["天风堂（heimuya_tianfengtang）"]
  p13["小花园（heimuya_xiaohuayuan）"]
  p14["西侧殿（heimuya_xicedian）"]
  p15["朱雀堂（heimuya_zhuquetang）"]
  p16["雁门关（yanmenguan） · 区域外"]
  p0 -->|"15 分钟 · edge_heimuya_baihutang_heimuya_xicedian:forward"| p14
  p14 -->|"15 分钟 · edge_heimuya_baihutang_heimuya_xicedian:reverse"| p0
  p1 -->|"15 分钟 · edge_heimuya_changlang_heimuya_houting:forward"| p7
  p7 -->|"15 分钟 · edge_heimuya_changlang_heimuya_houting:reverse"| p1
  p1 -->|"15 分钟 · edge_heimuya_changlang_heimuya_xiaohuayuan:forward"| p13
  p13 -->|"15 分钟 · edge_heimuya_changlang_heimuya_xiaohuayuan:reverse"| p1
  p2 -->|"15 分钟 · edge_heimuya_chengdedian_heimuya_houting:forward"| p7
  p7 -->|"15 分钟 · edge_heimuya_chengdedian_heimuya_houting:reverse"| p2
  p2 -->|"15 分钟 · edge_heimuya_chengdedian_heimuya_tianfengtang:forward"| p12
  p12 -->|"15 分钟 · edge_heimuya_chengdedian_heimuya_tianfengtang:reverse"| p2
  p3 -->|"15 分钟 · edge_heimuya_dongcedian_heimuya_fengleitang:forward"| p4
  p4 -->|"15 分钟 · edge_heimuya_dongcedian_heimuya_fengleitang:reverse"| p3
  p3 -->|"15 分钟 · edge_heimuya_dongcedian_heimuya_qiandian:forward"| p8
  p8 -->|"15 分钟 · edge_heimuya_dongcedian_heimuya_qiandian:reverse"| p3
  p3 -->|"15 分钟 · edge_heimuya_dongcedian_heimuya_qinglongtang:forward"| p9
  p9 -->|"15 分钟 · edge_heimuya_dongcedian_heimuya_qinglongtang:reverse"| p3
  p3 -->|"15 分钟 · edge_heimuya_dongcedian_heimuya_tianfengtang:forward"| p12
  p12 -->|"15 分钟 · edge_heimuya_dongcedian_heimuya_tianfengtang:reverse"| p3
  p5 -->|"15 分钟 · edge_heimuya_gorilla_beach_heimuya_shijieshandao:forward"| p11
  p11 -->|"15 分钟 · edge_heimuya_gorilla_beach_heimuya_shijieshandao:reverse"| p5
  p5 -->|"120 分钟 · edge_heimuya_gorilla_beach_yanmenguan:forward"| p16
  p6 -->|"15 分钟 · edge_heimuya_heimuyading_heimuya_riyueping:forward"| p10
  p10 -->|"15 分钟 · edge_heimuya_heimuyading_heimuya_riyueping:reverse"| p6
  p6 -->|"15 分钟 · edge_heimuya_heimuyading_heimuya_shijieshandao:forward"| p11
  p11 -->|"15 分钟 · edge_heimuya_heimuyading_heimuya_shijieshandao:reverse"| p6
  p8 -->|"15 分钟 · edge_heimuya_qiandian_heimuya_riyueping:forward"| p10
  p10 -->|"15 分钟 · edge_heimuya_qiandian_heimuya_riyueping:reverse"| p8
  p8 -->|"15 分钟 · edge_heimuya_qiandian_heimuya_xicedian:forward"| p14
  p14 -->|"15 分钟 · edge_heimuya_qiandian_heimuya_xicedian:reverse"| p8
  p12 -->|"15 分钟 · edge_heimuya_tianfengtang_heimuya_xicedian:forward"| p14
  p14 -->|"15 分钟 · edge_heimuya_tianfengtang_heimuya_xicedian:reverse"| p12
  p14 -->|"15 分钟 · edge_heimuya_xicedian_heimuya_zhuquetang:forward"| p15
  p15 -->|"15 分钟 · edge_heimuya_xicedian_heimuya_zhuquetang:reverse"| p14
```

### 恒山派（`hengshan_north_region`）

默认入口：`hengshan_north_jinlong_gorge`

```mermaid
flowchart TD
  p0["白云庵（hengshan_north_baiyunan）"]
  p1["见性峰（hengshan_north_jianxingfeng）"]
  p2["金龙峡（hengshan_north_jinlong_gorge） · 默认入口"]
  p3["通元谷（hengshan_north_tongyuangu）"]
  p4["通元谷别院（hengshan_north_tongyuangubieyuan）"]
  p5["瓦屋（hengshan_north_wawu）"]
  p6["无色庵（hengshan_north_wusean）"]
  p7["悬空寺（hengshan_north_xuankongsi）"]
  p8["雁门关（yanmenguan） · 区域外"]
  p0 -->|"15 分钟 · edge_hengshan_north_baiyunan_hengshan_north_jianxingfeng:forward"| p1
  p1 -->|"15 分钟 · edge_hengshan_north_baiyunan_hengshan_north_jianxingfeng:reverse"| p0
  p0 -->|"15 分钟 · edge_hengshan_north_baiyunan_hengshan_north_tongyuangu:forward"| p3
  p3 -->|"15 分钟 · edge_hengshan_north_baiyunan_hengshan_north_tongyuangu:reverse"| p0
  p1 -->|"15 分钟 · edge_hengshan_north_jianxingfeng_hengshan_north_wawu:forward"| p5
  p5 -->|"15 分钟 · edge_hengshan_north_jianxingfeng_hengshan_north_wawu:reverse"| p1
  p1 -->|"15 分钟 · edge_hengshan_north_jianxingfeng_hengshan_north_wusean:forward"| p6
  p6 -->|"15 分钟 · edge_hengshan_north_jianxingfeng_hengshan_north_wusean:reverse"| p1
  p2 -->|"15 分钟 · edge_hengshan_north_jinlong_gorge_hengshan_north_xuankongsi:forward"| p7
  p7 -->|"15 分钟 · edge_hengshan_north_jinlong_gorge_hengshan_north_xuankongsi:reverse"| p2
  p2 -->|"120 分钟 · edge_hengshan_north_jinlong_gorge_yanmenguan:forward"| p8
  p3 -->|"15 分钟 · edge_hengshan_north_tongyuangu_hengshan_north_tongyuangubieyuan:forward"| p4
  p4 -->|"15 分钟 · edge_hengshan_north_tongyuangu_hengshan_north_tongyuangubieyuan:reverse"| p3
  p3 -->|"15 分钟 · edge_hengshan_north_tongyuangu_hengshan_north_xuankongsi:forward"| p7
  p7 -->|"15 分钟 · edge_hengshan_north_tongyuangu_hengshan_north_xuankongsi:reverse"| p3
  p5 -->|"15 分钟 · edge_hengshan_north_wawu_hengshan_north_wusean:forward"| p6
  p6 -->|"15 分钟 · edge_hengshan_north_wawu_hengshan_north_wusean:reverse"| p5
```

### 衡山派（`hengshan_south_region`）

默认入口：`hengshan_south_gate`

```mermaid
flowchart TD
  p0["山门（hengshan_south_gate） · 默认入口"]
  p1["回雁峰（hengshan_south_huiyanfeng）"]
  p2["祝融峰（hengshan_south_zhurongfeng）"]
  p3["衡阳（hengyang） · 区域外"]
  p0 -->|"15 分钟 · edge_hengshan_south_gate_hengshan_south_zhurongfeng:forward"| p2
  p2 -->|"15 分钟 · edge_hengshan_south_gate_hengshan_south_zhurongfeng:reverse"| p0
  p0 -->|"120 分钟 · edge_hengshan_south_gate_hengyang:forward"| p3
  p1 -->|"15 分钟 · edge_hengshan_south_huiyanfeng_hengshan_south_zhurongfeng:forward"| p2
  p2 -->|"15 分钟 · edge_hengshan_south_huiyanfeng_hengshan_south_zhurongfeng:reverse"| p1
```

### 华山派（`huashan_region`）

默认入口：`huashan_trail`

```mermaid
flowchart TD
  p0["长安（changan） · 区域外"]
  p1["朝阳峰（huashan_chaoyang_peak）"]
  p2["厨房（huashan_chufang）"]
  p3["弟子寝房（huashan_dizi_dorm）"]
  p4["玉女峰（huashan_jade_maiden_peak）"]
  p5["金蛇秘洞（huashan_jinshe_cave）"]
  p6["华山绝壁（huashan_juebi）"]
  p7["莲花峰（huashan_lianhua_peak）"]
  p8["落雁峰（huashan_luoyan_peak）"]
  p9["瀑布（huashan_pubu）"]
  p10["思过崖（huashan_sword_cliff）"]
  p11["思过崖石洞（huashan_sword_cliff_cave）"]
  p12["华山山道（huashan_trail） · 默认入口"]
  p13["练武场（huashan_training_ground）"]
  p14["岳不群居（huashan_yuebuqun_residence）"]
  p15["云台峰（huashan_yuntai_peak）"]
  p16["正气轩（huashan_zhengqixuan）"]
  p17["华山之巅（huashan_zhidian）"]
  p18["洛阳（luoyang） · 区域外"]
  p3 -->|"15 分钟 · curated_huashan_dizi_dorm_huashan_training_ground:forward"| p13
  p13 -->|"15 分钟 · curated_huashan_dizi_dorm_huashan_training_ground:reverse"| p3
  p12 -->|"120 分钟 · edge_changan_huashan_trail:reverse"| p0
  p1 -->|"15 分钟 · edge_huashan_chaoyang_peak_huashan_chufang:forward"| p2
  p2 -->|"15 分钟 · edge_huashan_chaoyang_peak_huashan_chufang:reverse"| p1
  p1 -->|"15 分钟 · edge_huashan_chaoyang_peak_huashan_jade_maiden_peak:forward"| p4
  p4 -->|"15 分钟 · edge_huashan_chaoyang_peak_huashan_jade_maiden_peak:reverse"| p1
  p1 -->|"15 分钟 · edge_huashan_chaoyang_peak_huashan_training_ground:forward"| p13
  p13 -->|"15 分钟 · edge_huashan_chaoyang_peak_huashan_training_ground:reverse"| p1
  p1 -->|"15 分钟 · edge_huashan_chaoyang_peak_huashan_yuebuqun_residence:forward"| p14
  p14 -->|"15 分钟 · edge_huashan_chaoyang_peak_huashan_yuebuqun_residence:reverse"| p1
  p1 -->|"15 分钟 · edge_huashan_chaoyang_peak_huashan_zhengqixuan:forward"| p16
  p16 -->|"15 分钟 · edge_huashan_chaoyang_peak_huashan_zhengqixuan:reverse"| p1
  p4 -->|"15 分钟 · edge_huashan_jade_maiden_peak_huashan_luoyan_peak:forward"| p8
  p8 -->|"15 分钟 · edge_huashan_jade_maiden_peak_huashan_luoyan_peak:reverse"| p4
  p4 -->|"15 分钟 · edge_huashan_jade_maiden_peak_huashan_pubu:forward"| p9
  p9 -->|"15 分钟 · edge_huashan_jade_maiden_peak_huashan_pubu:reverse"| p4
  p4 -->|"15 分钟 · edge_huashan_jade_maiden_peak_huashan_training_ground:forward"| p13
  p13 -->|"15 分钟 · edge_huashan_jade_maiden_peak_huashan_training_ground:reverse"| p4
  p4 -->|"15 分钟 · edge_huashan_jade_maiden_peak_huashan_yuntai_peak:forward"| p15
  p15 -->|"15 分钟 · edge_huashan_jade_maiden_peak_huashan_yuntai_peak:reverse"| p4
  p5 -->|"15 分钟 · edge_huashan_jinshe_cave_huashan_juebi:forward"| p6
  p6 -->|"15 分钟 · edge_huashan_jinshe_cave_huashan_juebi:reverse"| p5
  p6 -->|"15 分钟 · edge_huashan_juebi_huashan_yuntai_peak:forward"| p15
  p15 -->|"15 分钟 · edge_huashan_juebi_huashan_yuntai_peak:reverse"| p6
  p6 -->|"15 分钟 · edge_huashan_juebi_huashan_zhidian:forward"| p17
  p17 -->|"15 分钟 · edge_huashan_juebi_huashan_zhidian:reverse"| p6
  p7 -->|"15 分钟 · edge_huashan_lianhua_peak_huashan_trail:forward"| p12
  p12 -->|"15 分钟 · edge_huashan_lianhua_peak_huashan_trail:reverse"| p7
  p8 -->|"15 分钟 · edge_huashan_luoyan_peak_huashan_sword_cliff:forward"| p10
  p10 -->|"15 分钟 · edge_huashan_luoyan_peak_huashan_sword_cliff:reverse"| p8
  p10 -->|"15 分钟 · edge_huashan_sword_cliff_huashan_sword_cliff_cave:forward"| p11
  p11 -->|"15 分钟 · edge_huashan_sword_cliff_huashan_sword_cliff_cave:reverse"| p10
  p12 -->|"15 分钟 · edge_huashan_trail_huashan_training_ground:forward"| p13
  p13 -->|"15 分钟 · edge_huashan_trail_huashan_training_ground:reverse"| p12
  p12 -->|"15 分钟 · edge_huashan_trail_huashan_yuntai_peak:forward"| p15
  p15 -->|"15 分钟 · edge_huashan_trail_huashan_yuntai_peak:reverse"| p12
  p12 -->|"120 分钟 · edge_huashan_trail_luoyang:forward"| p18
  p14 -->|"15 分钟 · edge_huashan_yuebuqun_residence_huashan_zhengqixuan:forward"| p16
  p16 -->|"15 分钟 · edge_huashan_yuebuqun_residence_huashan_zhengqixuan:reverse"| p14
```

### 绝情谷（`jueqing_region`）

默认入口：`jueqing_valley_mouth`

```mermaid
flowchart TD
  p0["成都（chengdu） · 区域外"]
  p1["丹房（jueqing_danfang）"]
  p2["地底石窟（jueqing_didishiku）"]
  p3["弟子睡房（jueqing_dizishuifang）"]
  p4["断肠崖（jueqing_duanchangya）"]
  p5["鳄鱼潭（jueqing_eyutan）"]
  p6["闺房（jueqing_guifang）"]
  p7["寒潭（jueqing_hantan）"]
  p8["剑房（jueqing_jianfang）"]
  p9["经房（jueqing_jingfang）"]
  p10["绝情谷底（jueqing_jueqinggudi）"]
  p11["厉鬼峰（jueqing_liguifeng）"]
  p12["情花坳（jueqing_qinghuaao）"]
  p13["书房（jueqing_shufang）"]
  p14["水仙山庄大厅（jueqing_shuixianshanzhuangdating）"]
  p15["谷口（jueqing_valley_mouth） · 默认入口"]
  p16["卧房（jueqing_wofang）"]
  p17["芝房（jueqing_zhifang）"]
  p15 -->|"120 分钟 · edge_chengdu_jueqing_valley_mouth:reverse"| p0
  p1 -->|"15 分钟 · edge_jueqing_danfang_jueqing_shuixianshanzhuangdating:forward"| p14
  p14 -->|"15 分钟 · edge_jueqing_danfang_jueqing_shuixianshanzhuangdating:reverse"| p1
  p2 -->|"15 分钟 · edge_jueqing_didishiku_jueqing_liguifeng:forward"| p11
  p11 -->|"15 分钟 · edge_jueqing_didishiku_jueqing_liguifeng:reverse"| p2
  p3 -->|"15 分钟 · edge_jueqing_dizishuifang_jueqing_shuixianshanzhuangdating:forward"| p14
  p14 -->|"15 分钟 · edge_jueqing_dizishuifang_jueqing_shuixianshanzhuangdating:reverse"| p3
  p4 -->|"15 分钟 · edge_jueqing_duanchangya_jueqing_hantan:forward"| p7
  p7 -->|"15 分钟 · edge_jueqing_duanchangya_jueqing_hantan:reverse"| p4
  p4 -->|"15 分钟 · edge_jueqing_duanchangya_jueqing_qinghuaao:forward"| p12
  p12 -->|"15 分钟 · edge_jueqing_duanchangya_jueqing_qinghuaao:reverse"| p4
  p4 -->|"15 分钟 · edge_jueqing_duanchangya_jueqing_zhifang:forward"| p17
  p17 -->|"15 分钟 · edge_jueqing_duanchangya_jueqing_zhifang:reverse"| p4
  p5 -->|"15 分钟 · edge_jueqing_eyutan_jueqing_liguifeng:forward"| p11
  p11 -->|"15 分钟 · edge_jueqing_eyutan_jueqing_liguifeng:reverse"| p5
  p6 -->|"15 分钟 · edge_jueqing_guifang_jueqing_shuixianshanzhuangdating:forward"| p14
  p14 -->|"15 分钟 · edge_jueqing_guifang_jueqing_shuixianshanzhuangdating:reverse"| p6
  p7 -->|"15 分钟 · edge_jueqing_hantan_jueqing_jueqinggudi:forward"| p10
  p10 -->|"15 分钟 · edge_jueqing_hantan_jueqing_jueqinggudi:reverse"| p7
  p8 -->|"15 分钟 · edge_jueqing_jianfang_jueqing_shuixianshanzhuangdating:forward"| p14
  p14 -->|"15 分钟 · edge_jueqing_jianfang_jueqing_shuixianshanzhuangdating:reverse"| p8
  p9 -->|"15 分钟 · edge_jueqing_jingfang_jueqing_shuixianshanzhuangdating:forward"| p14
  p14 -->|"15 分钟 · edge_jueqing_jingfang_jueqing_shuixianshanzhuangdating:reverse"| p9
  p11 -->|"15 分钟 · edge_jueqing_liguifeng_jueqing_qinghuaao:forward"| p12
  p12 -->|"15 分钟 · edge_jueqing_liguifeng_jueqing_qinghuaao:reverse"| p11
  p12 -->|"15 分钟 · edge_jueqing_qinghuaao_jueqing_valley_mouth:forward"| p15
  p15 -->|"15 分钟 · edge_jueqing_qinghuaao_jueqing_valley_mouth:reverse"| p12
  p13 -->|"15 分钟 · edge_jueqing_shufang_jueqing_shuixianshanzhuangdating:forward"| p14
  p14 -->|"15 分钟 · edge_jueqing_shufang_jueqing_shuixianshanzhuangdating:reverse"| p13
  p14 -->|"15 分钟 · edge_jueqing_shuixianshanzhuangdating_jueqing_valley_mouth:forward"| p15
  p15 -->|"15 分钟 · edge_jueqing_shuixianshanzhuangdating_jueqing_valley_mouth:reverse"| p14
  p14 -->|"15 分钟 · edge_jueqing_shuixianshanzhuangdating_jueqing_wofang:forward"| p16
  p16 -->|"15 分钟 · edge_jueqing_shuixianshanzhuangdating_jueqing_wofang:reverse"| p14
  p14 -->|"15 分钟 · edge_jueqing_shuixianshanzhuangdating_jueqing_zhifang:forward"| p17
  p17 -->|"15 分钟 · edge_jueqing_shuixianshanzhuangdating_jueqing_zhifang:reverse"| p14
```

### 崆峒派（`kongtong_region`）

默认入口：`kongtong_tianti`

```mermaid
flowchart TD
  p0["长安（changan） · 区域外"]
  p1["雷声峰（kongtong_leishengfeng）"]
  p2["天梯石阶（kongtong_tianti） · 默认入口"]
  p3["药王洞（kongtong_yaowangdong）"]
  p2 -->|"120 分钟 · edge_changan_kongtong_tianti:reverse"| p0
  p1 -->|"15 分钟 · edge_kongtong_leishengfeng_kongtong_tianti:forward"| p2
  p2 -->|"15 分钟 · edge_kongtong_leishengfeng_kongtong_tianti:reverse"| p1
  p1 -->|"15 分钟 · edge_kongtong_leishengfeng_kongtong_yaowangdong:forward"| p3
  p3 -->|"15 分钟 · edge_kongtong_leishengfeng_kongtong_yaowangdong:reverse"| p1
```

### 昆仑派（`kunlun_pai_region`）

默认入口：`kunlun_pai_sansheng_ao`

```mermaid
flowchart TD
  p0["昆仑山（kunlun_mountain） · 区域外"]
  p1["居室（kunlun_pai_jushi）"]
  p2["三圣坳（kunlun_pai_sansheng_ao） · 默认入口"]
  p3["三圣堂（kunlun_pai_sanshengtang）"]
  p2 -->|"120 分钟 · edge_kunlun_mountain_kunlun_pai_sansheng_ao:reverse"| p0
  p1 -->|"15 分钟 · edge_kunlun_pai_jushi_kunlun_pai_sanshengtang:forward"| p3
  p3 -->|"15 分钟 · edge_kunlun_pai_jushi_kunlun_pai_sanshengtang:reverse"| p1
  p2 -->|"15 分钟 · edge_kunlun_pai_sansheng_ao_kunlun_pai_sanshengtang:forward"| p3
  p3 -->|"15 分钟 · edge_kunlun_pai_sansheng_ao_kunlun_pai_sanshengtang:reverse"| p2
```

### 曼陀山庄（`mantuo_region`）

默认入口：`mantuo_camellia_garden`

```mermaid
flowchart TD
  p0["后花园（mantuo_back_garden）"]
  p1["浴池（mantuo_bathhouse）"]
  p2["山茶花圃（mantuo_camellia_garden） · 默认入口"]
  p3["厨房（mantuo_chufang）"]
  p4["东厢（mantuo_dongxiang）"]
  p5["闺房（mantuo_guifang）"]
  p6["琅嬛玉洞（mantuo_langhuan_cave）"]
  p7["正房（mantuo_main_room）"]
  p8["厅堂（mantuo_tingtang）"]
  p9["西厢（mantuo_xixiang）"]
  p10["云锦楼（mantuo_yunjinlou）"]
  p11["太湖（taihu_lake） · 区域外"]
  p12["燕子坞（yanziwu） · 区域外"]
  p1 -->|"5 分钟 · curated_mantuo_bathhouse_mantuo_main_room:forward"| p7
  p7 -->|"5 分钟 · curated_mantuo_bathhouse_mantuo_main_room:reverse"| p1
  p0 -->|"15 分钟 · edge_mantuo_back_garden_mantuo_langhuan_cave:forward"| p6
  p6 -->|"15 分钟 · edge_mantuo_back_garden_mantuo_langhuan_cave:reverse"| p0
  p0 -->|"15 分钟 · edge_mantuo_back_garden_mantuo_main_room:forward"| p7
  p7 -->|"15 分钟 · edge_mantuo_back_garden_mantuo_main_room:reverse"| p0
  p2 -->|"15 分钟 · edge_mantuo_camellia_garden_mantuo_yunjinlou:forward"| p10
  p10 -->|"15 分钟 · edge_mantuo_camellia_garden_mantuo_yunjinlou:reverse"| p2
  p2 -->|"120 分钟 · edge_mantuo_camellia_garden_taihu_lake:forward"| p11
  p2 -->|"120 分钟 · edge_mantuo_camellia_garden_yanziwu:forward"| p12
  p3 -->|"15 分钟 · edge_mantuo_chufang_mantuo_dongxiang:forward"| p4
  p4 -->|"15 分钟 · edge_mantuo_chufang_mantuo_dongxiang:reverse"| p3
  p4 -->|"15 分钟 · edge_mantuo_dongxiang_mantuo_main_room:forward"| p7
  p7 -->|"15 分钟 · edge_mantuo_dongxiang_mantuo_main_room:reverse"| p4
  p4 -->|"15 分钟 · edge_mantuo_dongxiang_mantuo_tingtang:forward"| p8
  p8 -->|"15 分钟 · edge_mantuo_dongxiang_mantuo_tingtang:reverse"| p4
  p4 -->|"15 分钟 · edge_mantuo_dongxiang_mantuo_xixiang:forward"| p9
  p9 -->|"15 分钟 · edge_mantuo_dongxiang_mantuo_xixiang:reverse"| p4
  p5 -->|"15 分钟 · edge_mantuo_guifang_mantuo_xixiang:forward"| p9
  p9 -->|"15 分钟 · edge_mantuo_guifang_mantuo_xixiang:reverse"| p5
  p7 -->|"15 分钟 · edge_mantuo_main_room_mantuo_xixiang:forward"| p9
  p9 -->|"15 分钟 · edge_mantuo_main_room_mantuo_xixiang:reverse"| p7
  p8 -->|"15 分钟 · edge_mantuo_tingtang_mantuo_xixiang:forward"| p9
  p9 -->|"15 分钟 · edge_mantuo_tingtang_mantuo_xixiang:reverse"| p8
  p8 -->|"15 分钟 · edge_mantuo_tingtang_mantuo_yunjinlou:forward"| p10
  p10 -->|"15 分钟 · edge_mantuo_tingtang_mantuo_yunjinlou:reverse"| p8
```

### 梅庄（`meizhuang_region`）

默认入口：`meizhuang_front_gate`

```mermaid
flowchart TD
  p0["地牢（meizhuang_dungeon）"]
  p1["正门（meizhuang_front_gate） · 默认入口"]
  p2["画室（meizhuang_huashi）"]
  p3["内室（meizhuang_inner_room）"]
  p4["门卫房（meizhuang_menweifang）"]
  p5["琴室（meizhuang_qinshi）"]
  p6["棋室（meizhuang_qishi）"]
  p7["书室（meizhuang_shushi）"]
  p8["厢房（meizhuang_xiangfang）"]
  p9["小院（meizhuang_xiaoyuan）"]
  p10["西湖（xihu_lake） · 区域外"]
  p0 -->|"15 分钟 · edge_meizhuang_dungeon_meizhuang_inner_room:forward"| p3
  p3 -->|"15 分钟 · edge_meizhuang_dungeon_meizhuang_inner_room:reverse"| p0
  p1 -->|"15 分钟 · edge_meizhuang_front_gate_meizhuang_xiaoyuan:forward"| p9
  p9 -->|"15 分钟 · edge_meizhuang_front_gate_meizhuang_xiaoyuan:reverse"| p1
  p1 -->|"120 分钟 · edge_meizhuang_front_gate_xihu_lake:forward"| p10
  p2 -->|"15 分钟 · edge_meizhuang_huashi_meizhuang_xiaoyuan:forward"| p9
  p9 -->|"15 分钟 · edge_meizhuang_huashi_meizhuang_xiaoyuan:reverse"| p2
  p3 -->|"15 分钟 · edge_meizhuang_inner_room_meizhuang_xiangfang:forward"| p8
  p8 -->|"15 分钟 · edge_meizhuang_inner_room_meizhuang_xiangfang:reverse"| p3
  p4 -->|"15 分钟 · edge_meizhuang_menweifang_meizhuang_xiangfang:forward"| p8
  p8 -->|"15 分钟 · edge_meizhuang_menweifang_meizhuang_xiangfang:reverse"| p4
  p5 -->|"15 分钟 · edge_meizhuang_qinshi_meizhuang_xiaoyuan:forward"| p9
  p9 -->|"15 分钟 · edge_meizhuang_qinshi_meizhuang_xiaoyuan:reverse"| p5
  p6 -->|"15 分钟 · edge_meizhuang_qishi_meizhuang_xiaoyuan:forward"| p9
  p9 -->|"15 分钟 · edge_meizhuang_qishi_meizhuang_xiaoyuan:reverse"| p6
  p7 -->|"15 分钟 · edge_meizhuang_shushi_meizhuang_xiaoyuan:forward"| p9
  p9 -->|"15 分钟 · edge_meizhuang_shushi_meizhuang_xiaoyuan:reverse"| p7
  p8 -->|"15 分钟 · edge_meizhuang_xiangfang_meizhuang_xiaoyuan:forward"| p9
  p9 -->|"15 分钟 · edge_meizhuang_xiangfang_meizhuang_xiaoyuan:reverse"| p8
```

### 蒙古（`menggu_region`）

默认入口：`menggu_desert`

```mermaid
flowchart TD
  p0["灵州（lingzhou） · 区域外"]
  p1["罗刹（luocha） · 区域外"]
  p2["悬崖（menggu_cliff）"]
  p3["大漠（menggu_desert） · 默认入口"]
  p4["民居（menggu_dwellings）"]
  p5["蒙古大帐（menggu_khan_tent）"]
  p6["贵族蒙古包（menggu_noble_yurt）"]
  p7["雁门古道（yanmen_road） · 区域外"]
  p8["张家口（zhangjiakou） · 区域外"]
  p2 -->|"5 分钟 · curated_menggu_cliff_menggu_desert:forward"| p3
  p3 -->|"5 分钟 · curated_menggu_cliff_menggu_desert:reverse"| p2
  p3 -->|"15 分钟 · curated_menggu_desert_menggu_dwellings:forward"| p4
  p4 -->|"15 分钟 · curated_menggu_desert_menggu_dwellings:reverse"| p3
  p4 -->|"15 分钟 · curated_menggu_dwellings_menggu_noble_yurt:forward"| p6
  p6 -->|"15 分钟 · curated_menggu_dwellings_menggu_noble_yurt:reverse"| p4
  p5 -->|"15 分钟 · curated_menggu_khan_tent_menggu_noble_yurt:forward"| p6
  p6 -->|"15 分钟 · curated_menggu_khan_tent_menggu_noble_yurt:reverse"| p5
  p3 -->|"120 分钟 · edge_lingzhou_menggu_desert:reverse"| p0
  p3 -->|"120 分钟 · edge_luocha_menggu_desert:reverse"| p1
  p3 -->|"30 分钟 · edge_menggu_desert_yanmen_road:forward"| p7
  p3 -->|"120 分钟 · edge_menggu_desert_zhangjiakou:forward"| p8
```

### 密宗（`mizong_region`）

默认入口：`mizong_gate`

```mermaid
flowchart TD
  p0["大殿（mizong_dadian）"]
  p1["山门（mizong_gate） · 默认入口"]
  p2["供灯油处（mizong_gongdengyou）"]
  p3["静室（mizong_jingshi）"]
  p4["僧舍（mizong_sengshe）"]
  p5["西藏（xizang） · 区域外"]
  p2 -->|"15 分钟 · curated_mizong_gongdengyou_mizong_jingshi:forward"| p3
  p3 -->|"15 分钟 · curated_mizong_gongdengyou_mizong_jingshi:reverse"| p2
  p2 -->|"15 分钟 · curated_mizong_gongdengyou_mizong_sengshe:forward"| p4
  p4 -->|"15 分钟 · curated_mizong_gongdengyou_mizong_sengshe:reverse"| p2
  p0 -->|"15 分钟 · edge_mizong_dadian_mizong_gate:forward"| p1
  p1 -->|"15 分钟 · edge_mizong_dadian_mizong_gate:reverse"| p0
  p0 -->|"15 分钟 · edge_mizong_dadian_mizong_gongdengyou:forward"| p2
  p2 -->|"15 分钟 · edge_mizong_dadian_mizong_gongdengyou:reverse"| p0
  p1 -->|"120 分钟 · edge_mizong_gate_xizang:forward"| p5
```

### 天山缥缈峰（`piaomiao_region`）

默认入口：`piaomiao_foot`

```mermaid
flowchart TD
  p0["缥缈峰后山（piaomiao_back_mountain）"]
  p1["成天部（piaomiao_chengtianbu）"]
  p2["赤天部（piaomiao_chitianbu）"]
  p3["断崖（piaomiao_cliff）"]
  p4["缥缈峰下（piaomiao_foot） · 默认入口"]
  p5["昊天部（piaomiao_haotianbu）"]
  p6["后殿（piaomiao_houdian）"]
  p7["钧天部（piaomiao_juntianbu）"]
  p8["练武场（piaomiao_lianwuchang）"]
  p9["灵鹫宫石壁（piaomiao_lingjiu_cliff）"]
  p10["灵鹫宫大殿（piaomiao_lingjiugongdadian）"]
  p11["灵鹫宫前殿（piaomiao_lingjiugongqiandian）"]
  p12["鸾天部（piaomiao_luantianbu）"]
  p13["铁索孤桥（piaomiao_tiesuoguqiao）"]
  p14["玄天部（piaomiao_xuantianbu）"]
  p15["阳天部（piaomiao_yangtianbu）"]
  p16["幽天部（piaomiao_youtianbu）"]
  p17["朱天部（piaomiao_zhutianbu）"]
  p18["天山（tianshan） · 区域外"]
  p3 -->|"15 分钟 · curated_piaomiao_cliff_piaomiao_tiesuoguqiao:forward"| p13
  p13 -->|"15 分钟 · curated_piaomiao_cliff_piaomiao_tiesuoguqiao:reverse"| p3
  p0 -->|"15 分钟 · edge_piaomiao_back_mountain_piaomiao_chitianbu:forward"| p2
  p2 -->|"15 分钟 · edge_piaomiao_back_mountain_piaomiao_chitianbu:reverse"| p0
  p0 -->|"15 分钟 · edge_piaomiao_back_mountain_piaomiao_houdian:forward"| p6
  p6 -->|"15 分钟 · edge_piaomiao_back_mountain_piaomiao_houdian:reverse"| p0
  p0 -->|"15 分钟 · edge_piaomiao_back_mountain_piaomiao_lingjiu_cliff:forward"| p9
  p9 -->|"15 分钟 · edge_piaomiao_back_mountain_piaomiao_lingjiu_cliff:reverse"| p0
  p0 -->|"15 分钟 · edge_piaomiao_back_mountain_piaomiao_luantianbu:forward"| p12
  p12 -->|"15 分钟 · edge_piaomiao_back_mountain_piaomiao_luantianbu:reverse"| p0
  p0 -->|"15 分钟 · edge_piaomiao_back_mountain_piaomiao_zhutianbu:forward"| p17
  p17 -->|"15 分钟 · edge_piaomiao_back_mountain_piaomiao_zhutianbu:reverse"| p0
  p1 -->|"15 分钟 · edge_piaomiao_chengtianbu_piaomiao_houdian:forward"| p6
  p6 -->|"15 分钟 · edge_piaomiao_chengtianbu_piaomiao_houdian:reverse"| p1
  p1 -->|"15 分钟 · edge_piaomiao_chengtianbu_piaomiao_lingjiugongdadian:forward"| p10
  p10 -->|"15 分钟 · edge_piaomiao_chengtianbu_piaomiao_lingjiugongdadian:reverse"| p1
  p2 -->|"15 分钟 · edge_piaomiao_chitianbu_piaomiao_houdian:forward"| p6
  p6 -->|"15 分钟 · edge_piaomiao_chitianbu_piaomiao_houdian:reverse"| p2
  p4 -->|"15 分钟 · edge_piaomiao_foot_piaomiao_tiesuoguqiao:forward"| p13
  p13 -->|"15 分钟 · edge_piaomiao_foot_piaomiao_tiesuoguqiao:reverse"| p4
  p4 -->|"120 分钟 · edge_piaomiao_foot_tianshan:forward"| p18
  p5 -->|"15 分钟 · edge_piaomiao_haotianbu_piaomiao_lingjiugongdadian:forward"| p10
  p10 -->|"15 分钟 · edge_piaomiao_haotianbu_piaomiao_lingjiugongdadian:reverse"| p5
  p5 -->|"15 分钟 · edge_piaomiao_haotianbu_piaomiao_lingjiugongqiandian:forward"| p11
  p11 -->|"15 分钟 · edge_piaomiao_haotianbu_piaomiao_lingjiugongqiandian:reverse"| p5
  p6 -->|"15 分钟 · edge_piaomiao_houdian_piaomiao_luantianbu:forward"| p12
  p12 -->|"15 分钟 · edge_piaomiao_houdian_piaomiao_luantianbu:reverse"| p6
  p6 -->|"15 分钟 · edge_piaomiao_houdian_piaomiao_xuantianbu:forward"| p14
  p14 -->|"15 分钟 · edge_piaomiao_houdian_piaomiao_xuantianbu:reverse"| p6
  p6 -->|"15 分钟 · edge_piaomiao_houdian_piaomiao_youtianbu:forward"| p16
  p16 -->|"15 分钟 · edge_piaomiao_houdian_piaomiao_youtianbu:reverse"| p6
  p6 -->|"15 分钟 · edge_piaomiao_houdian_piaomiao_zhutianbu:forward"| p17
  p17 -->|"15 分钟 · edge_piaomiao_houdian_piaomiao_zhutianbu:reverse"| p6
  p7 -->|"15 分钟 · edge_piaomiao_juntianbu_piaomiao_lingjiugongdadian:forward"| p10
  p10 -->|"15 分钟 · edge_piaomiao_juntianbu_piaomiao_lingjiugongdadian:reverse"| p7
  p7 -->|"15 分钟 · edge_piaomiao_juntianbu_piaomiao_lingjiugongqiandian:forward"| p11
  p11 -->|"15 分钟 · edge_piaomiao_juntianbu_piaomiao_lingjiugongqiandian:reverse"| p7
  p8 -->|"15 分钟 · edge_piaomiao_lianwuchang_piaomiao_lingjiugongqiandian:forward"| p11
  p11 -->|"15 分钟 · edge_piaomiao_lianwuchang_piaomiao_lingjiugongqiandian:reverse"| p8
  p8 -->|"15 分钟 · edge_piaomiao_lianwuchang_piaomiao_tiesuoguqiao:forward"| p13
  p13 -->|"15 分钟 · edge_piaomiao_lianwuchang_piaomiao_tiesuoguqiao:reverse"| p8
  p10 -->|"15 分钟 · edge_piaomiao_lingjiugongdadian_piaomiao_xuantianbu:forward"| p14
  p14 -->|"15 分钟 · edge_piaomiao_lingjiugongdadian_piaomiao_xuantianbu:reverse"| p10
  p10 -->|"15 分钟 · edge_piaomiao_lingjiugongdadian_piaomiao_yangtianbu:forward"| p15
  p15 -->|"15 分钟 · edge_piaomiao_lingjiugongdadian_piaomiao_yangtianbu:reverse"| p10
  p10 -->|"15 分钟 · edge_piaomiao_lingjiugongdadian_piaomiao_youtianbu:forward"| p16
  p16 -->|"15 分钟 · edge_piaomiao_lingjiugongdadian_piaomiao_youtianbu:reverse"| p10
  p11 -->|"15 分钟 · edge_piaomiao_lingjiugongqiandian_piaomiao_yangtianbu:forward"| p15
  p15 -->|"15 分钟 · edge_piaomiao_lingjiugongqiandian_piaomiao_yangtianbu:reverse"| p11
```

### 青城派（`qingcheng_region`）

默认入口：`qingcheng_gate`

```mermaid
flowchart TD
  p0["成都（chengdu） · 区域外"]
  p1["山门（qingcheng_gate） · 默认入口"]
  p2["老君阁（qingcheng_laojunge）"]
  p3["松风观（qingcheng_songfengguan）"]
  p4["天师洞（qingcheng_tianshidong）"]
  p1 -->|"120 分钟 · edge_chengdu_qingcheng_gate:reverse"| p0
  p1 -->|"15 分钟 · edge_qingcheng_gate_qingcheng_songfengguan:forward"| p3
  p3 -->|"15 分钟 · edge_qingcheng_gate_qingcheng_songfengguan:reverse"| p1
  p2 -->|"15 分钟 · edge_qingcheng_laojunge_qingcheng_songfengguan:forward"| p3
  p3 -->|"15 分钟 · edge_qingcheng_laojunge_qingcheng_songfengguan:reverse"| p2
  p2 -->|"15 分钟 · edge_qingcheng_laojunge_qingcheng_tianshidong:forward"| p4
  p4 -->|"15 分钟 · edge_qingcheng_laojunge_qingcheng_tianshidong:reverse"| p2
```

### 全真教（`quanzhen_region`）

默认入口：`quanzhen_chongyang_gate`

```mermaid
flowchart TD
  p0["空棺石室（gumu_coffin_chamber） · 区域外"]
  p1["墓门（gumu_gate） · 区域外"]
  p2["终南后山（quanzhen_back_mountain）"]
  p3["后山小溪（quanzhen_back_stream）"]
  p4["重阳宫山门（quanzhen_chongyang_gate） · 默认入口"]
  p5["重阳宝殿（quanzhen_chongyangbaodian）"]
  p6["厨寮（quanzhen_chuliao）"]
  p7["方丈寮（quanzhen_fangzhangliao）"]
  p8["后殿（quanzhen_houdian）"]
  p9["戒台（quanzhen_jietai）"]
  p10["静室（quanzhen_jingshi）"]
  p11["寮房（quanzhen_liaofang）"]
  p12["全真碑林（quanzhen_quanzhenbeilin）"]
  p13["三清殿（quanzhen_sanqingdian）"]
  p14["十方堂（quanzhen_shifangtang）"]
  p15["药圃（quanzhen_yaopu）"]
  p16["钟鼓楼（quanzhen_zhonggulou）"]
  p17["终南山（zhongnan_mountain） · 区域外"]
  p3 -->|"15 分钟 · edge_gumu_coffin_chamber_quanzhen_back_stream:reverse"| p0
  p2 -->|"15 分钟 · edge_gumu_gate_quanzhen_back_mountain:reverse"| p1
  p2 -->|"15 分钟 · edge_quanzhen_back_mountain_quanzhen_back_stream:forward"| p3
  p3 -->|"15 分钟 · edge_quanzhen_back_mountain_quanzhen_back_stream:reverse"| p2
  p2 -->|"15 分钟 · edge_quanzhen_back_mountain_quanzhen_yaopu:forward"| p15
  p15 -->|"15 分钟 · edge_quanzhen_back_mountain_quanzhen_yaopu:reverse"| p2
  p4 -->|"15 分钟 · edge_quanzhen_chongyang_gate_quanzhen_sanqingdian:forward"| p13
  p13 -->|"15 分钟 · edge_quanzhen_chongyang_gate_quanzhen_sanqingdian:reverse"| p4
  p4 -->|"120 分钟 · edge_quanzhen_chongyang_gate_zhongnan_mountain:forward"| p17
  p5 -->|"15 分钟 · edge_quanzhen_chongyangbaodian_quanzhen_chuliao:forward"| p6
  p6 -->|"15 分钟 · edge_quanzhen_chongyangbaodian_quanzhen_chuliao:reverse"| p5
  p5 -->|"15 分钟 · edge_quanzhen_chongyangbaodian_quanzhen_fangzhangliao:forward"| p7
  p7 -->|"15 分钟 · edge_quanzhen_chongyangbaodian_quanzhen_fangzhangliao:reverse"| p5
  p5 -->|"15 分钟 · edge_quanzhen_chongyangbaodian_quanzhen_liaofang:forward"| p11
  p11 -->|"15 分钟 · edge_quanzhen_chongyangbaodian_quanzhen_liaofang:reverse"| p5
  p5 -->|"15 分钟 · edge_quanzhen_chongyangbaodian_quanzhen_sanqingdian:forward"| p13
  p13 -->|"15 分钟 · edge_quanzhen_chongyangbaodian_quanzhen_sanqingdian:reverse"| p5
  p5 -->|"15 分钟 · edge_quanzhen_chongyangbaodian_quanzhen_shifangtang:forward"| p14
  p14 -->|"15 分钟 · edge_quanzhen_chongyangbaodian_quanzhen_shifangtang:reverse"| p5
  p7 -->|"15 分钟 · edge_quanzhen_fangzhangliao_quanzhen_jingshi:forward"| p10
  p10 -->|"15 分钟 · edge_quanzhen_fangzhangliao_quanzhen_jingshi:reverse"| p7
  p8 -->|"15 分钟 · edge_quanzhen_houdian_quanzhen_jingshi:forward"| p10
  p10 -->|"15 分钟 · edge_quanzhen_houdian_quanzhen_jingshi:reverse"| p8
  p8 -->|"15 分钟 · edge_quanzhen_houdian_quanzhen_quanzhenbeilin:forward"| p12
  p12 -->|"15 分钟 · edge_quanzhen_houdian_quanzhen_quanzhenbeilin:reverse"| p8
  p8 -->|"15 分钟 · edge_quanzhen_houdian_quanzhen_yaopu:forward"| p15
  p15 -->|"15 分钟 · edge_quanzhen_houdian_quanzhen_yaopu:reverse"| p8
  p9 -->|"15 分钟 · edge_quanzhen_jietai_quanzhen_jingshi:forward"| p10
  p10 -->|"15 分钟 · edge_quanzhen_jietai_quanzhen_jingshi:reverse"| p9
  p10 -->|"15 分钟 · edge_quanzhen_jingshi_quanzhen_liaofang:forward"| p11
  p11 -->|"15 分钟 · edge_quanzhen_jingshi_quanzhen_liaofang:reverse"| p10
  p12 -->|"15 分钟 · edge_quanzhen_quanzhenbeilin_quanzhen_zhonggulou:forward"| p16
  p16 -->|"15 分钟 · edge_quanzhen_quanzhenbeilin_quanzhen_zhonggulou:reverse"| p12
```

### 少林寺（`shaolin_region`）

默认入口：`shaolin_shaoshi_trail`

```mermaid
flowchart TD
  p0["般若堂（shaolin_banruotang）"]
  p1["菜园（shaolin_caiyuan）"]
  p2["藏经阁（shaolin_cangjingge）"]
  p3["禅堂（shaolin_chantang）"]
  p4["达摩院（shaolin_damoyuan）"]
  p5["大雄宝殿（shaolin_daxiongbaodian）"]
  p6["方丈寮（shaolin_fangzhangliao）"]
  p7["后山达摩洞（shaolin_houshandamodong）"]
  p8["后山木人巷（shaolin_houshanmurenxiang）"]
  p9["戒律院（shaolin_jieluyuan）"]
  p10["罗汉堂（shaolin_luohantang）"]
  p11["菩提院（shaolin_putiyuan）"]
  p12["僧寮（shaolin_sengliao）"]
  p13["少室山道（shaolin_shaoshi_trail） · 默认入口"]
  p14["塔林（shaolin_talin）"]
  p15["天王殿（shaolin_tianwangdian）"]
  p16["香积厨（shaolin_xiangjichu）"]
  p17["药王院（shaolin_yaowangyuan）"]
  p18["证道院（shaolin_zhengdaoyuan）"]
  p19["知客院（shaolin_zhikeyuan）"]
  p20["钟鼓楼（shaolin_zhonggulou）"]
  p21["嵩山（songshan_mountain） · 区域外"]
  p0 -->|"15 分钟 · edge_shaolin_banruotang_shaolin_chantang:forward"| p3
  p3 -->|"15 分钟 · edge_shaolin_banruotang_shaolin_chantang:reverse"| p0
  p0 -->|"15 分钟 · edge_shaolin_banruotang_shaolin_damoyuan:forward"| p4
  p4 -->|"15 分钟 · edge_shaolin_banruotang_shaolin_damoyuan:reverse"| p0
  p0 -->|"15 分钟 · edge_shaolin_banruotang_shaolin_luohantang:forward"| p10
  p10 -->|"15 分钟 · edge_shaolin_banruotang_shaolin_luohantang:reverse"| p0
  p0 -->|"15 分钟 · edge_shaolin_banruotang_shaolin_putiyuan:forward"| p11
  p11 -->|"15 分钟 · edge_shaolin_banruotang_shaolin_putiyuan:reverse"| p0
  p0 -->|"15 分钟 · edge_shaolin_banruotang_shaolin_zhengdaoyuan:forward"| p18
  p18 -->|"15 分钟 · edge_shaolin_banruotang_shaolin_zhengdaoyuan:reverse"| p0
  p1 -->|"15 分钟 · edge_shaolin_caiyuan_shaolin_sengliao:forward"| p12
  p12 -->|"15 分钟 · edge_shaolin_caiyuan_shaolin_sengliao:reverse"| p1
  p1 -->|"15 分钟 · edge_shaolin_caiyuan_shaolin_xiangjichu:forward"| p16
  p16 -->|"15 分钟 · edge_shaolin_caiyuan_shaolin_xiangjichu:reverse"| p1
  p2 -->|"15 分钟 · edge_shaolin_cangjingge_shaolin_houshandamodong:forward"| p7
  p7 -->|"15 分钟 · edge_shaolin_cangjingge_shaolin_houshandamodong:reverse"| p2
  p2 -->|"15 分钟 · edge_shaolin_cangjingge_shaolin_houshanmurenxiang:forward"| p8
  p8 -->|"15 分钟 · edge_shaolin_cangjingge_shaolin_houshanmurenxiang:reverse"| p2
  p2 -->|"15 分钟 · edge_shaolin_cangjingge_shaolin_zhonggulou:forward"| p20
  p20 -->|"15 分钟 · edge_shaolin_cangjingge_shaolin_zhonggulou:reverse"| p2
  p3 -->|"15 分钟 · edge_shaolin_chantang_shaolin_daxiongbaodian:forward"| p5
  p5 -->|"15 分钟 · edge_shaolin_chantang_shaolin_daxiongbaodian:reverse"| p3
  p3 -->|"15 分钟 · edge_shaolin_chantang_shaolin_luohantang:forward"| p10
  p10 -->|"15 分钟 · edge_shaolin_chantang_shaolin_luohantang:reverse"| p3
  p3 -->|"15 分钟 · edge_shaolin_chantang_shaolin_xiangjichu:forward"| p16
  p16 -->|"15 分钟 · edge_shaolin_chantang_shaolin_xiangjichu:reverse"| p3
  p4 -->|"15 分钟 · edge_shaolin_damoyuan_shaolin_jieluyuan:forward"| p9
  p9 -->|"15 分钟 · edge_shaolin_damoyuan_shaolin_jieluyuan:reverse"| p4
  p4 -->|"15 分钟 · edge_shaolin_damoyuan_shaolin_luohantang:forward"| p10
  p10 -->|"15 分钟 · edge_shaolin_damoyuan_shaolin_luohantang:reverse"| p4
  p4 -->|"15 分钟 · edge_shaolin_damoyuan_shaolin_putiyuan:forward"| p11
  p11 -->|"15 分钟 · edge_shaolin_damoyuan_shaolin_putiyuan:reverse"| p4
  p4 -->|"15 分钟 · edge_shaolin_damoyuan_shaolin_yaowangyuan:forward"| p17
  p17 -->|"15 分钟 · edge_shaolin_damoyuan_shaolin_yaowangyuan:reverse"| p4
  p4 -->|"15 分钟 · edge_shaolin_damoyuan_shaolin_zhengdaoyuan:forward"| p18
  p18 -->|"15 分钟 · edge_shaolin_damoyuan_shaolin_zhengdaoyuan:reverse"| p4
  p5 -->|"15 分钟 · edge_shaolin_daxiongbaodian_shaolin_tianwangdian:forward"| p15
  p15 -->|"15 分钟 · edge_shaolin_daxiongbaodian_shaolin_tianwangdian:reverse"| p5
  p6 -->|"15 分钟 · edge_shaolin_fangzhangliao_shaolin_jieluyuan:forward"| p9
  p9 -->|"15 分钟 · edge_shaolin_fangzhangliao_shaolin_jieluyuan:reverse"| p6
  p6 -->|"15 分钟 · edge_shaolin_fangzhangliao_shaolin_sengliao:forward"| p12
  p12 -->|"15 分钟 · edge_shaolin_fangzhangliao_shaolin_sengliao:reverse"| p6
  p6 -->|"15 分钟 · edge_shaolin_fangzhangliao_shaolin_yaowangyuan:forward"| p17
  p17 -->|"15 分钟 · edge_shaolin_fangzhangliao_shaolin_yaowangyuan:reverse"| p6
  p9 -->|"15 分钟 · edge_shaolin_jieluyuan_shaolin_putiyuan:forward"| p11
  p11 -->|"15 分钟 · edge_shaolin_jieluyuan_shaolin_putiyuan:reverse"| p9
  p9 -->|"15 分钟 · edge_shaolin_jieluyuan_shaolin_sengliao:forward"| p12
  p12 -->|"15 分钟 · edge_shaolin_jieluyuan_shaolin_sengliao:reverse"| p9
  p9 -->|"15 分钟 · edge_shaolin_jieluyuan_shaolin_yaowangyuan:forward"| p17
  p17 -->|"15 分钟 · edge_shaolin_jieluyuan_shaolin_yaowangyuan:reverse"| p9
  p9 -->|"15 分钟 · edge_shaolin_jieluyuan_shaolin_zhengdaoyuan:forward"| p18
  p18 -->|"15 分钟 · edge_shaolin_jieluyuan_shaolin_zhengdaoyuan:reverse"| p9
  p10 -->|"15 分钟 · edge_shaolin_luohantang_shaolin_putiyuan:forward"| p11
  p11 -->|"15 分钟 · edge_shaolin_luohantang_shaolin_putiyuan:reverse"| p10
  p10 -->|"15 分钟 · edge_shaolin_luohantang_shaolin_zhengdaoyuan:forward"| p18
  p18 -->|"15 分钟 · edge_shaolin_luohantang_shaolin_zhengdaoyuan:reverse"| p10
  p11 -->|"15 分钟 · edge_shaolin_putiyuan_shaolin_yaowangyuan:forward"| p17
  p17 -->|"15 分钟 · edge_shaolin_putiyuan_shaolin_yaowangyuan:reverse"| p11
  p11 -->|"15 分钟 · edge_shaolin_putiyuan_shaolin_zhengdaoyuan:forward"| p18
  p18 -->|"15 分钟 · edge_shaolin_putiyuan_shaolin_zhengdaoyuan:reverse"| p11
  p12 -->|"15 分钟 · edge_shaolin_sengliao_shaolin_yaowangyuan:forward"| p17
  p17 -->|"15 分钟 · edge_shaolin_sengliao_shaolin_yaowangyuan:reverse"| p12
  p12 -->|"15 分钟 · edge_shaolin_sengliao_shaolin_zhonggulou:forward"| p20
  p20 -->|"15 分钟 · edge_shaolin_sengliao_shaolin_zhonggulou:reverse"| p12
  p13 -->|"15 分钟 · edge_shaolin_shaoshi_trail_shaolin_zhikeyuan:forward"| p19
  p19 -->|"15 分钟 · edge_shaolin_shaoshi_trail_shaolin_zhikeyuan:reverse"| p13
  p13 -->|"120 分钟 · edge_shaolin_shaoshi_trail_songshan_mountain:forward"| p21
  p14 -->|"15 分钟 · edge_shaolin_talin_shaolin_zhonggulou:forward"| p20
  p20 -->|"15 分钟 · edge_shaolin_talin_shaolin_zhonggulou:reverse"| p14
  p15 -->|"15 分钟 · edge_shaolin_tianwangdian_shaolin_zhikeyuan:forward"| p19
  p19 -->|"15 分钟 · edge_shaolin_tianwangdian_shaolin_zhikeyuan:reverse"| p15
  p17 -->|"15 分钟 · edge_shaolin_yaowangyuan_shaolin_zhengdaoyuan:forward"| p18
  p18 -->|"15 分钟 · edge_shaolin_yaowangyuan_shaolin_zhengdaoyuan:reverse"| p17
```

### 嵩山派（`songshan_pai_region`）

默认入口：`songshan_pai_chaotian_gate`

```mermaid
flowchart TD
  p0["嵩山（songshan_mountain） · 区域外"]
  p1["朝天门（songshan_pai_chaotian_gate） · 默认入口"]
  p2["大铁梁峡（songshan_pai_datieliangxia）"]
  p3["弟子居（songshan_pai_diziju）"]
  p4["封禅台（songshan_pai_fengchantai）"]
  p5["峻极禅院（songshan_pai_junjichanyuan）"]
  p6["青冈峰（songshan_pai_qinggangfeng）"]
  p7["青冈坪（songshan_pai_qinggangping）"]
  p8["双瀑（songshan_pai_shuangpu）"]
  p9["小铁梁峡（songshan_pai_xiaotieliangxia）"]
  p10["左冷禅居（songshan_pai_zuo_residence）"]
  p1 -->|"120 分钟 · edge_songshan_mountain_songshan_pai_chaotian_gate:reverse"| p0
  p10 -->|"15 分钟 · edge_songshan_mountain_songshan_pai_zuo_residence:reverse"| p0
  p1 -->|"15 分钟 · edge_songshan_pai_chaotian_gate_songshan_pai_qinggangfeng:forward"| p6
  p6 -->|"15 分钟 · edge_songshan_pai_chaotian_gate_songshan_pai_qinggangfeng:reverse"| p1
  p2 -->|"15 分钟 · edge_songshan_pai_datieliangxia_songshan_pai_qinggangping:forward"| p7
  p7 -->|"15 分钟 · edge_songshan_pai_datieliangxia_songshan_pai_qinggangping:reverse"| p2
  p2 -->|"15 分钟 · edge_songshan_pai_datieliangxia_songshan_pai_shuangpu:forward"| p8
  p8 -->|"15 分钟 · edge_songshan_pai_datieliangxia_songshan_pai_shuangpu:reverse"| p2
  p3 -->|"15 分钟 · edge_songshan_pai_diziju_songshan_pai_qinggangping:forward"| p7
  p7 -->|"15 分钟 · edge_songshan_pai_diziju_songshan_pai_qinggangping:reverse"| p3
  p4 -->|"15 分钟 · edge_songshan_pai_fengchantai_songshan_pai_junjichanyuan:forward"| p5
  p5 -->|"15 分钟 · edge_songshan_pai_fengchantai_songshan_pai_junjichanyuan:reverse"| p4
  p4 -->|"15 分钟 · edge_songshan_pai_fengchantai_songshan_pai_shuangpu:forward"| p8
  p8 -->|"15 分钟 · edge_songshan_pai_fengchantai_songshan_pai_shuangpu:reverse"| p4
  p5 -->|"15 分钟 · edge_songshan_pai_junjichanyuan_songshan_pai_zuo_residence:forward"| p10
  p10 -->|"15 分钟 · edge_songshan_pai_junjichanyuan_songshan_pai_zuo_residence:reverse"| p5
  p6 -->|"15 分钟 · edge_songshan_pai_qinggangfeng_songshan_pai_qinggangping:forward"| p7
  p7 -->|"15 分钟 · edge_songshan_pai_qinggangfeng_songshan_pai_qinggangping:reverse"| p6
  p7 -->|"15 分钟 · edge_songshan_pai_qinggangping_songshan_pai_xiaotieliangxia:forward"| p9
  p9 -->|"15 分钟 · edge_songshan_pai_qinggangping_songshan_pai_xiaotieliangxia:reverse"| p7
  p8 -->|"15 分钟 · edge_songshan_pai_shuangpu_songshan_pai_xiaotieliangxia:forward"| p9
  p9 -->|"15 分钟 · edge_songshan_pai_shuangpu_songshan_pai_xiaotieliangxia:reverse"| p8
```

### 泰山派（`taishan_region`）

默认入口：`taishan_gate`

```mermaid
flowchart TD
  p0["山东（shandong） · 区域外"]
  p1["碧霞祠（taishan_bixiaci）"]
  p2["弟子居（taishan_diziju）"]
  p3["斗母宫（taishan_doumugong）"]
  p4["山门（taishan_gate） · 默认入口"]
  p5["经石峪（taishan_jingshiyu）"]
  p6["快活三（taishan_kuaihuosan）"]
  p7["十八盘（taishan_shibapan）"]
  p8["水帘洞（taishan_shuiliandong）"]
  p9["玉皇顶（taishan_yuhuangding）"]
  p4 -->|"120 分钟 · edge_shandong_taishan_gate:reverse"| p0
  p1 -->|"15 分钟 · edge_taishan_bixiaci_taishan_yuhuangding:forward"| p9
  p9 -->|"15 分钟 · edge_taishan_bixiaci_taishan_yuhuangding:reverse"| p1
  p2 -->|"15 分钟 · edge_taishan_diziju_taishan_kuaihuosan:forward"| p6
  p6 -->|"15 分钟 · edge_taishan_diziju_taishan_kuaihuosan:reverse"| p2
  p2 -->|"15 分钟 · edge_taishan_diziju_taishan_yuhuangding:forward"| p9
  p9 -->|"15 分钟 · edge_taishan_diziju_taishan_yuhuangding:reverse"| p2
  p3 -->|"15 分钟 · edge_taishan_doumugong_taishan_jingshiyu:forward"| p5
  p5 -->|"15 分钟 · edge_taishan_doumugong_taishan_jingshiyu:reverse"| p3
  p3 -->|"15 分钟 · edge_taishan_doumugong_taishan_shibapan:forward"| p7
  p7 -->|"15 分钟 · edge_taishan_doumugong_taishan_shibapan:reverse"| p3
  p4 -->|"15 分钟 · edge_taishan_gate_taishan_jingshiyu:forward"| p5
  p5 -->|"15 分钟 · edge_taishan_gate_taishan_jingshiyu:reverse"| p4
  p6 -->|"15 分钟 · edge_taishan_kuaihuosan_taishan_shuiliandong:forward"| p8
  p8 -->|"15 分钟 · edge_taishan_kuaihuosan_taishan_shuiliandong:reverse"| p6
  p7 -->|"15 分钟 · edge_taishan_shibapan_taishan_shuiliandong:forward"| p8
  p8 -->|"15 分钟 · edge_taishan_shibapan_taishan_shuiliandong:reverse"| p7
```

### 桃花岛（`taohua_region`）

默认入口：`taohua_island_beach`

```mermaid
flowchart TD
  p0["杭州（hangzhou） · 区域外"]
  p1["海滩（taohua_island_beach） · 默认入口"]
  p2["积翠亭（taohua_jicuiting）"]
  p3["埋香冢（taohua_maixiangzhong）"]
  p4["山洞（taohua_shandong）"]
  p5["弹指峰（taohua_tanzhifeng）"]
  p6["桃林（taohua_taolin）"]
  p1 -->|"120 分钟 · edge_hangzhou_taohua_island_beach:reverse"| p0
  p1 -->|"15 分钟 · edge_taohua_island_beach_taohua_taolin:forward"| p6
  p6 -->|"15 分钟 · edge_taohua_island_beach_taohua_taolin:reverse"| p1
  p2 -->|"15 分钟 · edge_taohua_jicuiting_taohua_maixiangzhong:forward"| p3
  p3 -->|"15 分钟 · edge_taohua_jicuiting_taohua_maixiangzhong:reverse"| p2
  p2 -->|"15 分钟 · edge_taohua_jicuiting_taohua_tanzhifeng:forward"| p5
  p5 -->|"15 分钟 · edge_taohua_jicuiting_taohua_tanzhifeng:reverse"| p2
  p2 -->|"15 分钟 · edge_taohua_jicuiting_taohua_taolin:forward"| p6
  p6 -->|"15 分钟 · edge_taohua_jicuiting_taohua_taolin:reverse"| p2
  p3 -->|"15 分钟 · edge_taohua_maixiangzhong_taohua_tanzhifeng:forward"| p5
  p5 -->|"15 分钟 · edge_taohua_maixiangzhong_taohua_tanzhifeng:reverse"| p3
  p4 -->|"15 分钟 · edge_taohua_shandong_taohua_taolin:forward"| p6
  p6 -->|"15 分钟 · edge_taohua_shandong_taohua_taolin:reverse"| p4
```

### 铁掌帮（`tiezhang_region`）

默认入口：`tiezhang_peak`

```mermaid
flowchart TD
  p0["衡阳（hengyang） · 区域外"]
  p1["山洞（tiezhang_cave）"]
  p2["铁掌帮大堂（tiezhang_hall）"]
  p3["铁掌峰（tiezhang_peak） · 默认入口"]
  p4["囚牢（tiezhang_prison）"]
  p5["居所（tiezhang_residence）"]
  p1 -->|"15 分钟 · curated_tiezhang_cave_tiezhang_peak:forward"| p3
  p3 -->|"15 分钟 · curated_tiezhang_cave_tiezhang_peak:reverse"| p1
  p2 -->|"15 分钟 · curated_tiezhang_hall_tiezhang_peak:forward"| p3
  p3 -->|"15 分钟 · curated_tiezhang_hall_tiezhang_peak:reverse"| p2
  p2 -->|"15 分钟 · curated_tiezhang_hall_tiezhang_prison:forward"| p4
  p4 -->|"15 分钟 · curated_tiezhang_hall_tiezhang_prison:reverse"| p2
  p2 -->|"15 分钟 · curated_tiezhang_hall_tiezhang_residence:forward"| p5
  p5 -->|"15 分钟 · curated_tiezhang_hall_tiezhang_residence:reverse"| p2
  p3 -->|"120 分钟 · edge_hengyang_tiezhang_peak:reverse"| p0
```

### 武当派（`wudang_region`）

默认入口：`wudang_jiejian_pool`

```mermaid
flowchart TD
  p0["厨房（wudang_chufang）"]
  p1["后山小院（wudang_houshanxiaoyuan）"]
  p2["解剑池（wudang_jiejian_pool） · 默认入口"]
  p3["客寮（wudang_keliao）"]
  p4["内寮（wudang_neiliao）"]
  p5["武当后山（wudang_wudanghoushan）"]
  p6["真武庙（wudang_zhenwumiao）"]
  p7["紫霄宫（wudang_zixiaogong）"]
  p8["襄阳（xiangyang） · 区域外"]
  p0 -->|"15 分钟 · edge_wudang_chufang_wudang_zixiaogong:forward"| p7
  p7 -->|"15 分钟 · edge_wudang_chufang_wudang_zixiaogong:reverse"| p0
  p1 -->|"15 分钟 · edge_wudang_houshanxiaoyuan_wudang_wudanghoushan:forward"| p5
  p5 -->|"15 分钟 · edge_wudang_houshanxiaoyuan_wudang_wudanghoushan:reverse"| p1
  p2 -->|"15 分钟 · edge_wudang_jiejian_pool_wudang_zhenwumiao:forward"| p6
  p6 -->|"15 分钟 · edge_wudang_jiejian_pool_wudang_zhenwumiao:reverse"| p2
  p2 -->|"120 分钟 · edge_wudang_jiejian_pool_xiangyang:forward"| p8
  p3 -->|"15 分钟 · edge_wudang_keliao_wudang_zixiaogong:forward"| p7
  p7 -->|"15 分钟 · edge_wudang_keliao_wudang_zixiaogong:reverse"| p3
  p4 -->|"15 分钟 · edge_wudang_neiliao_wudang_wudanghoushan:forward"| p5
  p5 -->|"15 分钟 · edge_wudang_neiliao_wudang_wudanghoushan:reverse"| p4
  p4 -->|"15 分钟 · edge_wudang_neiliao_wudang_zixiaogong:forward"| p7
  p7 -->|"15 分钟 · edge_wudang_neiliao_wudang_zixiaogong:reverse"| p4
  p6 -->|"15 分钟 · edge_wudang_zhenwumiao_wudang_zixiaogong:forward"| p7
  p7 -->|"15 分钟 · edge_wudang_zhenwumiao_wudang_zixiaogong:reverse"| p6
```

### 五毒教（`wudu_region`）

默认入口：`wudu_ridge`

```mermaid
flowchart TD
  p0["衡阳（hengyang） · 区域外"]
  p1["毒龙洞（wudu_dulongdong）"]
  p2["炼药房（wudu_lianyaofang）"]
  p3["灵蛇毒窟（wudu_lingsheduku）"]
  p4["五毒岭（wudu_ridge） · 默认入口"]
  p5["议事厅（wudu_yishiting）"]
  p4 -->|"120 分钟 · edge_hengyang_wudu_ridge:reverse"| p0
  p1 -->|"15 分钟 · edge_wudu_dulongdong_wudu_lingsheduku:forward"| p3
  p3 -->|"15 分钟 · edge_wudu_dulongdong_wudu_lingsheduku:reverse"| p1
  p2 -->|"15 分钟 · edge_wudu_lianyaofang_wudu_lingsheduku:forward"| p3
  p3 -->|"15 分钟 · edge_wudu_lianyaofang_wudu_lingsheduku:reverse"| p2
  p2 -->|"15 分钟 · edge_wudu_lianyaofang_wudu_ridge:forward"| p4
  p4 -->|"15 分钟 · edge_wudu_lianyaofang_wudu_ridge:reverse"| p2
  p2 -->|"15 分钟 · edge_wudu_lianyaofang_wudu_yishiting:forward"| p5
  p5 -->|"15 分钟 · edge_wudu_lianyaofang_wudu_yishiting:reverse"| p2
  p3 -->|"15 分钟 · edge_wudu_lingsheduku_wudu_yishiting:forward"| p5
  p5 -->|"15 分钟 · edge_wudu_lingsheduku_wudu_yishiting:reverse"| p3
  p4 -->|"15 分钟 · edge_wudu_ridge_wudu_yishiting:forward"| p5
  p5 -->|"15 分钟 · edge_wudu_ridge_wudu_yishiting:reverse"| p4
```

### 侠客岛（`xiake_region`）

默认入口：`xiake_beach`

```mermaid
flowchart TD
  p0["福州（fuzhou） · 区域外"]
  p1["海滩（xiake_beach） · 默认入口"]
  p2["闭关室（xiake_biguanshi）"]
  p3["岛主居室（xiake_daozhujushi）"]
  p4["二十四间石室（xiake_ershisijianshishi）"]
  p5["饭厅（xiake_fanting）"]
  p6["山路（xiake_shanlu）"]
  p7["厢房（xiake_xiangfang）"]
  p8["宴客厅（xiake_yanketing）"]
  p9["迎宾馆（xiake_yingbinguan）"]
  p1 -->|"120 分钟 · edge_fuzhou_xiake_beach:reverse"| p0
  p1 -->|"15 分钟 · edge_xiake_beach_xiake_shanlu:forward"| p6
  p6 -->|"15 分钟 · edge_xiake_beach_xiake_shanlu:reverse"| p1
  p2 -->|"15 分钟 · edge_xiake_biguanshi_xiake_xiangfang:forward"| p7
  p7 -->|"15 分钟 · edge_xiake_biguanshi_xiake_xiangfang:reverse"| p2
  p3 -->|"15 分钟 · edge_xiake_daozhujushi_xiake_xiangfang:forward"| p7
  p7 -->|"15 分钟 · edge_xiake_daozhujushi_xiake_xiangfang:reverse"| p3
  p4 -->|"15 分钟 · edge_xiake_ershisijianshishi_xiake_xiangfang:forward"| p7
  p7 -->|"15 分钟 · edge_xiake_ershisijianshishi_xiake_xiangfang:reverse"| p4
  p5 -->|"15 分钟 · edge_xiake_fanting_xiake_xiangfang:forward"| p7
  p7 -->|"15 分钟 · edge_xiake_fanting_xiake_xiangfang:reverse"| p5
  p6 -->|"15 分钟 · edge_xiake_shanlu_xiake_yingbinguan:forward"| p9
  p9 -->|"15 分钟 · edge_xiake_shanlu_xiake_yingbinguan:reverse"| p6
  p7 -->|"15 分钟 · edge_xiake_xiangfang_xiake_yanketing:forward"| p8
  p8 -->|"15 分钟 · edge_xiake_xiangfang_xiake_yanketing:reverse"| p7
  p8 -->|"15 分钟 · edge_xiake_yanketing_xiake_yingbinguan:forward"| p9
  p9 -->|"15 分钟 · edge_xiake_yanketing_xiake_yingbinguan:reverse"| p8
```

### 星宿海（`xingxiu_region`）

默认入口：`xingxiu_peak`

```mermaid
flowchart TD
  p0["青海（qinghai） · 区域外"]
  p1["星宿海畔（xingxiu_peak） · 默认入口"]
  p2["深处的山洞（xingxiu_shenchudeshandong）"]
  p3["深谷（xingxiu_shengu）"]
  p4["星宿海湿地（xingxiu_shidi）"]
  p1 -->|"120 分钟 · edge_qinghai_xingxiu_peak:reverse"| p0
  p1 -->|"15 分钟 · edge_xingxiu_peak_xingxiu_shengu:forward"| p3
  p3 -->|"15 分钟 · edge_xingxiu_peak_xingxiu_shengu:reverse"| p1
  p1 -->|"15 分钟 · edge_xingxiu_peak_xingxiu_shidi:forward"| p4
  p4 -->|"15 分钟 · edge_xingxiu_peak_xingxiu_shidi:reverse"| p1
  p2 -->|"15 分钟 · edge_xingxiu_shenchudeshandong_xingxiu_shengu:forward"| p3
  p3 -->|"15 分钟 · edge_xingxiu_shenchudeshandong_xingxiu_shengu:reverse"| p2
```

### 雪山派（`xueshan_region`）

默认入口：`xueshan_plaza`

```mermaid
flowchart TD
  p0["大雪山（daxueshan） · 区域外"]
  p1["白阿绣居（xueshan_baiaxiuju）"]
  p2["白自在居（xueshan_baizizaiju）"]
  p3["弟子居（xueshan_diziju）"]
  p4["广场（xueshan_plaza） · 默认入口"]
  p5["十二连环峰（xueshan_shierlianhuanfeng）"]
  p6["石室（xueshan_shishi）"]
  p7["松林（xueshan_songlin）"]
  p8["演武场（xueshan_yanwuchang）"]
  p4 -->|"120 分钟 · edge_daxueshan_xueshan_plaza:reverse"| p0
  p1 -->|"15 分钟 · edge_xueshan_baiaxiuju_xueshan_yanwuchang:forward"| p8
  p8 -->|"15 分钟 · edge_xueshan_baiaxiuju_xueshan_yanwuchang:reverse"| p1
  p2 -->|"15 分钟 · edge_xueshan_baizizaiju_xueshan_yanwuchang:forward"| p8
  p8 -->|"15 分钟 · edge_xueshan_baizizaiju_xueshan_yanwuchang:reverse"| p2
  p3 -->|"15 分钟 · edge_xueshan_diziju_xueshan_yanwuchang:forward"| p8
  p8 -->|"15 分钟 · edge_xueshan_diziju_xueshan_yanwuchang:reverse"| p3
  p4 -->|"15 分钟 · edge_xueshan_plaza_xueshan_shierlianhuanfeng:forward"| p5
  p5 -->|"15 分钟 · edge_xueshan_plaza_xueshan_shierlianhuanfeng:reverse"| p4
  p4 -->|"15 分钟 · edge_xueshan_plaza_xueshan_songlin:forward"| p7
  p7 -->|"15 分钟 · edge_xueshan_plaza_xueshan_songlin:reverse"| p4
  p4 -->|"15 分钟 · edge_xueshan_plaza_xueshan_yanwuchang:forward"| p8
  p8 -->|"15 分钟 · edge_xueshan_plaza_xueshan_yanwuchang:reverse"| p4
  p6 -->|"15 分钟 · edge_xueshan_shishi_xueshan_yanwuchang:forward"| p8
  p8 -->|"15 分钟 · edge_xueshan_shishi_xueshan_yanwuchang:reverse"| p6
```

### 药王庄（`yaowang_region`）

默认入口：`yaowang_garden`

```mermaid
flowchart TD
  p0["成都（chengdu） · 区域外"]
  p1["衡阳（hengyang） · 区域外"]
  p2["程灵素居（yaowang_chenglingsuju）"]
  p3["花圃（yaowang_garden） · 默认入口"]
  p4["铁铸大屋（yaowang_tiezhudawu）"]
  p5["药田（yaowang_yaotian）"]
  p3 -->|"120 分钟 · edge_chengdu_yaowang_garden:reverse"| p0
  p3 -->|"120 分钟 · edge_hengyang_yaowang_garden:reverse"| p1
  p2 -->|"15 分钟 · edge_yaowang_chenglingsuju_yaowang_garden:forward"| p3
  p3 -->|"15 分钟 · edge_yaowang_chenglingsuju_yaowang_garden:reverse"| p2
  p2 -->|"15 分钟 · edge_yaowang_chenglingsuju_yaowang_yaotian:forward"| p5
  p5 -->|"15 分钟 · edge_yaowang_chenglingsuju_yaowang_yaotian:reverse"| p2
  p4 -->|"15 分钟 · edge_yaowang_tiezhudawu_yaowang_yaotian:forward"| p5
  p5 -->|"15 分钟 · edge_yaowang_tiezhudawu_yaowang_yaotian:reverse"| p4
```
