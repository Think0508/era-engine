# 叙事需求目录（生成物，勿手改）

> 由 `npm run catalog:narrative` 生成。事件 22 个（131 个未声明·待补）。

## character:follow_tired ✓

- owner: test-mod
- 说明: 跟随者体力不支自动解除跟随
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/follow_tired.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}跟不上你了，先歇一会儿。」 × 1

## character:greet ✓

- owner: test-mod
- 说明: 角色打招呼
- 上下文角色: target
- 文本组: 2；块: 2（默认 0 / 通用 2 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/greet.toml
- 覆盖状态: 单层（无覆盖）
- 条件维度: target.好感度(2)
  - 「你是何人？」 × 1
  - 「哦，是你啊。」 × 1

## h:unconscious_cum_on_body ✓

- owner: test-mod
- 说明: 无意识醒来发现身体上有精液
- 上下文角色: target
- 参数: part, level
- 文本组: 4；块: 4（默认 0 / 通用 4 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/unconscious_semen.toml
- 覆盖状态: 单层（无覆盖）
- 条件维度: params.part(3), params.level(2)
  - 「{target.name}醒来时感到身体有些异样。」 × 1
  - 「{target.name}感到身上某处黏腻。」 × 1
  - 「{target.name}感到下体有一丝微妙的湿润。」 × 1
  - 「{target.name}感到下体一阵强烈的压力，仿佛失控的消防栓。」 × 1

## instruction:apologize ✓

- owner: test-mod
- 说明: 道歉成功
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/apologize.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}接受了你的道歉。」 × 1

## instruction:apologize_failed ✓

- owner: test-mod
- 说明: 道歉失败
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/apologize.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}的怒气仍未消。」 × 1

## instruction:carry_target ✓

- owner: test-mod
- 说明: 搬运时停目标
- 触发来源: instruction:carry_target (src/plugins/h-time-stop/data/default/instructions/time_stop.toml)
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/time_stop.toml
- 覆盖状态: 单层（无覆盖）
  - 「你将{target.name}扛了起来。」 × 1

## instruction:chat ✓

- owner: test-mod
- 说明: 聊天成功
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/chat.toml
- 覆盖状态: 单层（无覆盖）
  - 「你和{target.name}聊了起来。」 × 1

## instruction:chat_failed ✓

- owner: test-mod
- 说明: 聊天失败
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/chat.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}似乎不太想理你。」 × 1

## instruction:end_follow ✓

- owner: test-mod
- 说明: 结束同行
- 触发来源: instruction:end_follow (src/plugins/native-instructions/data/default/instructions/daily.toml)
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/follow.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}离开了你的队伍。」 × 1

## instruction:follow ✓

- owner: test-mod
- 说明: 邀请同行
- 触发来源: instruction:follow (src/plugins/native-instructions/data/default/instructions/daily.toml)
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/follow.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}加入了你的队伍。」 × 1

## instruction:listen_complaint ✓

- owner: test-mod
- 说明: 听牢骚
- 触发来源: instruction:listen_complaint (src/plugins/native-instructions/data/default/instructions/daily.toml)
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/listen_complaint.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}向你倾诉了一番。」 × 1

## instruction:rest ✓

- owner: test-mod
- 说明: 休息
- 触发来源: instruction:rest (src/plugins/native-instructions/data/default/instructions/daily.toml)
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/rest.toml
- 覆盖状态: 单层（无覆盖）
  - 「你坐下来调息。」 × 1

## instruction:sleep ✓

- owner: test-mod
- 说明: 睡觉
- 触发来源: instruction:sleep (src/plugins/sleep-system/data/default/instructions/daily.toml)
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/sleep.toml
- 覆盖状态: 单层（无覆盖）
  - 「你躺下睡着了。」 × 1

## instruction:stop_carry_target ✓

- owner: test-mod
- 说明: 放下搬运目标
- 触发来源: instruction:stop_carry_target (src/plugins/h-time-stop/data/default/instructions/time_stop.toml)
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/time_stop.toml
- 覆盖状态: 单层（无覆盖）
  - 「你将{target.name}轻轻放下。」 × 1

## instruction:stroke ✓

- owner: test-mod
- 说明: 身体接触
- 触发来源: instruction:stroke (src/plugins/native-instructions/data/default/instructions/daily.toml)
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/stroke.toml
- 覆盖状态: 单层（无覆盖）
  - 「你轻轻抚过{target.name}的手臂。」 × 1

## instruction:take_shower ✓

- owner: test-mod
- 说明: 淋浴
- 触发来源: instruction:take_shower (src/plugins/native-instructions/data/default/instructions/daily.toml)
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/take_shower.toml
- 覆盖状态: 单层（无覆盖）
  - 「你打开淋浴头，热水冲刷在身上。」 × 1

## instruction:time_stop_off ✓

- owner: test-mod
- 说明: 解除时停
- 触发来源: instruction:time_stop_off (src/plugins/h-time-stop/data/default/instructions/time_stop.toml)
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/time_stop.toml
- 覆盖状态: 单层（无覆盖）
  - 「时间重新流动，世界恢复了喧闹。」 × 1

## instruction:time_stop_off_in_h ✓

- owner: test-mod
- 说明: H 中解除时停
- 触发来源: instruction:time_stop_off_in_h (src/plugins/h-time-stop/data/default/instructions/time_stop.toml)
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/time_stop.toml
- 覆盖状态: 单层（无覆盖）
  - 「时间恢复流动。」 × 1

## instruction:time_stop_on ✓

- owner: test-mod
- 说明: 发动时停
- 触发来源: instruction:time_stop_on (src/plugins/h-time-stop/data/default/instructions/time_stop.toml)
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/time_stop.toml
- 覆盖状态: 单层（无覆盖）
  - 「你握紧了时间，世界凝固在眼前。」 × 1

## instruction:touch_breast ✓

- owner: test-mod
- 说明: 摸胸
- 触发来源: instruction:touch_breast (src/plugins/native-instructions/data/default/instructions/obscenity.toml)
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/touch.toml
- 覆盖状态: 单层（无覆盖）
  - 「你揉了揉{target.name}的胸口。」 × 1

## instruction:touch_buttocks ✓

- owner: test-mod
- 说明: 摸臀
- 触发来源: instruction:touch_buttocks (src/plugins/native-instructions/data/default/instructions/obscenity.toml)
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/touch.toml
- 覆盖状态: 单层（无覆盖）
  - 「你拍了拍{target.name}的屁股。」 × 1

## instruction:touch_head ✓

- owner: test-mod
- 说明: 摸头
- 触发来源: instruction:touch_head (src/plugins/native-instructions/data/default/instructions/obscenity.toml)
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/touch.toml
- 覆盖状态: 单层（无覆盖）
  - 「你摸了摸{target.name}的头。」 × 1

## h:anal_beads ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:anal_beads (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:anal_beads_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:anal_beads_off (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:anal_caress ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:anal_caress (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:back_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_anal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:back_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_cervix_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)

## h:back_hug_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_hug_anal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:back_hug_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_hug_cervix_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)

## h:back_hug_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_hug_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:back_hug_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_hug_womb_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)

## h:back_lay_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_lay_anal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:back_lay_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_lay_cervix_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)

## h:back_lay_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_lay_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:back_lay_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_lay_womb_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)

## h:back_riding_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_riding_anal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:back_riding_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_riding_cervix_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)

## h:back_riding_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_riding_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:back_riding_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_riding_womb_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)

## h:back_seat_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_seat_anal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:back_seat_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_seat_cervix_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)

## h:back_seat_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_seat_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:back_seat_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_seat_womb_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)

## h:back_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:back_stand_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_stand_anal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:back_stand_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_stand_cervix_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)

## h:back_stand_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_stand_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:back_stand_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_stand_womb_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)

## h:back_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:back_womb_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)

## h:birth_control_pills_after ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:birth_control_pills_after (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:birth_control_pills_before ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:birth_control_pills_before (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:blowjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:blowjob (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:body_lubricant ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:body_lubricant (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:bondage ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:bondage (src/plugins/native-instructions/data/default/instructions/sex-sm.toml)

## h:breast_caress ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:breast_caress (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:breast_sucking ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:breast_sucking (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:clean_blowjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:clean_blowjob (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:clit_caress ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:clit_caress (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:clit_clamp_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:clit_clamp_off (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:clit_clamp_on ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:clit_clamp_on (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:clit_love_egg ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:clit_love_egg (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:clomid ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:clomid (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:cunnilingus ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:cunnilingus (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:deep_throat ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:deep_throat (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:electric_message_stick ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:electric_message_stick (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:exhibitionism_sex_end ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:exhibitionism_sex_end (src/plugins/h-exposure/data/default/instructions/sex.toml)

## h:external_womb_massage ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:external_womb_massage (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:face_hug_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_hug_anal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:face_hug_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_hug_cervix_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)

## h:face_hug_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_hug_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:face_hug_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_hug_womb_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)

## h:face_lay_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_lay_anal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:face_lay_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_lay_cervix_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)

## h:face_lay_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_lay_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:face_lay_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_lay_womb_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)

## h:face_rub ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_rub (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:face_seat_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_seat_anal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:face_seat_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_seat_cervix_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)

## h:face_seat_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_seat_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:face_seat_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_seat_womb_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)

## h:face_stand_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_stand_anal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:face_stand_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_stand_cervix_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)

## h:face_stand_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_stand_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:face_stand_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:face_stand_womb_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)

## h:finger_insertion ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:finger_insertion (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:focus_blowjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:focus_blowjob (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:footjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:footjob (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:gag_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:gag_off (src/plugins/native-instructions/data/default/instructions/sex-sm.toml)

## h:gag_on ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:gag_on (src/plugins/native-instructions/data/default/instructions/sex-sm.toml)

## h:h_end ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:h_end (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:hand_blowjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:hand_blowjob (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:handjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:handjob (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:hidden_sex_end ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:hidden_sex_end (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:kiss_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:kiss_h (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:legjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:legjob (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:lick_anal ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:lick_anal (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:make_lick_anal ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:make_lick_anal (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:make_masturebate ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:make_masturebate (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:making_out ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:making_out (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:nipple_clamp_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:nipple_clamp_off (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:nipple_clamp_on ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:nipple_clamp_on (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:nipples_love_egg ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:nipples_love_egg (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:normal_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:normal_anal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:normal_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:normal_cervix_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)

## h:normal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:normal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:normal_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:normal_womb_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)

## h:open_anus ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:open_anus (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:open_labia ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:open_labia (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:orgasm_edge_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:orgasm_edge_off (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:orgasm_edge_on ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:orgasm_edge_on (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:paizuri ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:paizuri (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:philter ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:philter (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:pull_out_penis ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:pull_out_penis (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:put_condom ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:put_condom (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:remote_toy_level_up_in_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:remote_toy_level_up_in_h (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:remote_toy_off_in_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:remote_toy_off_in_h (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:remote_toy_on_in_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:remote_toy_on_in_h (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:riding_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:riding_anal_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:riding_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:riding_cervix_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)

## h:riding_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:riding_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:riding_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:riding_womb_sex (src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)

## h:rub_buttock ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:rub_buttock (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:sixty_nine ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:sixty_nine (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:sleep_obscenity ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:sleep_obscenity (src/plugins/sleep-system/data/default/instructions/obscenity.toml)

## h:sleeping_pills ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:sleeping_pills (src/plugins/sleep-system/data/default/instructions/sex.toml)

## h:stimulate_g_point ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:stimulate_g_point (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## h:stimulate_sigmoid_colon ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:stimulate_sigmoid_colon (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:stimulate_vagina ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:stimulate_vagina (src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)

## h:stop_endure ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:stop_endure (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:stop_sleep_obscenity ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:stop_sleep_obscenity (src/plugins/sleep-system/data/default/instructions/obscenity.toml)

## h:take_condom_out ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:take_condom_out (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:time_stop_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:time_stop_h (src/plugins/h-time-stop/data/default/instructions/time_stop.toml)

## h:tits_blowjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:tits_blowjob (src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)

## h:twiddle_nipples ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:twiddle_nipples (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:unconscious_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:unconscious_h (src/plugins/sleep-system/data/default/instructions/obscenity.toml)

## h:unconscious_h_end ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:unconscious_h_end (src/plugins/sleep-system/data/default/instructions/sex.toml)

## h:undress ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:undress (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:vibrator_insertion ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:vibrator_insertion (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:vibrator_insertion_anal ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:vibrator_insertion_anal (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:vibrator_insertion_anal_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:vibrator_insertion_anal_off (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:vibrator_insertion_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:vibrator_insertion_off (src/plugins/native-instructions/data/default/instructions/sex-item.toml)

## h:wait_5_min_in_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:wait_5_min_in_h (src/plugins/native-instructions/data/default/instructions/sex.toml)

## h:womb_os_caress ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:womb_os_caress (src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)

## instruction:ask_exhibitionism_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:ask_exhibitionism_sex (src/plugins/h-exposure/data/default/instructions/obscenity.toml)

## instruction:ask_target_sleep ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:ask_target_sleep (src/plugins/sleep-system/data/default/instructions/daily.toml)

## instruction:embrace ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:embrace (src/plugins/native-instructions/data/default/instructions/obscenity.toml)

## instruction:hand_in_hand ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:hand_in_hand (src/plugins/native-instructions/data/default/instructions/obscenity.toml)

## instruction:kiss ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:kiss (src/plugins/native-instructions/data/default/instructions/obscenity.toml)

## instruction:lap_pillow ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:lap_pillow (src/plugins/native-instructions/data/default/instructions/obscenity.toml)

## instruction:raise_skirt ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:raise_skirt (src/plugins/native-instructions/data/default/instructions/obscenity.toml)

## instruction:touch_anus ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:touch_anus (src/plugins/native-instructions/data/default/instructions/obscenity.toml)

## instruction:touch_clitoris ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:touch_clitoris (src/plugins/native-instructions/data/default/instructions/obscenity.toml)

## instruction:touch_vagina ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源: instruction:touch_vagina (src/plugins/native-instructions/data/default/instructions/obscenity.toml)
