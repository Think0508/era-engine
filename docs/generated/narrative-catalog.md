# 叙事需求目录（生成物，勿手改）

> 由 `npm run catalog:narrative` 生成。事件 29 个（131 个未声明·待补）。

## ⚠ 待补汇总（0 块事件）

- **dialogue-system**（location）：`location:enter`
- **h-npc-ai**（h）：`h:unconscious_cum_on_body`
- **未声明**（h）：`h:anal_beads`、`h:anal_beads_off`、`h:anal_caress`、`h:back_anal_sex`、`h:back_cervix_sex`、`h:back_hug_anal_sex`、`h:back_hug_cervix_sex`、`h:back_hug_sex`、`h:back_hug_womb_sex`、`h:back_lay_anal_sex`、`h:back_lay_cervix_sex`、`h:back_lay_sex`、`h:back_lay_womb_sex`、`h:back_riding_anal_sex`、`h:back_riding_cervix_sex`、`h:back_riding_sex`、`h:back_riding_womb_sex`、`h:back_seat_anal_sex`、`h:back_seat_cervix_sex`、`h:back_seat_sex`、`h:back_seat_womb_sex`、`h:back_sex`、`h:back_stand_anal_sex`、`h:back_stand_cervix_sex`、`h:back_stand_sex`、`h:back_stand_womb_sex`、`h:back_womb_sex`、`h:birth_control_pills_after`、`h:birth_control_pills_before`、`h:blowjob`、`h:body_lubricant`、`h:bondage`、`h:breast_caress`、`h:breast_sucking`、`h:clean_blowjob`、`h:clit_caress`、`h:clit_clamp_off`、`h:clit_clamp_on`、`h:clit_love_egg`、`h:clomid`、`h:cunnilingus`、`h:deep_throat`、`h:electric_message_stick`、`h:exhibitionism_sex_end`、`h:external_womb_massage`、`h:face_hug_anal_sex`、`h:face_hug_cervix_sex`、`h:face_hug_sex`、`h:face_hug_womb_sex`、`h:face_lay_anal_sex`、`h:face_lay_cervix_sex`、`h:face_lay_sex`、`h:face_lay_womb_sex`、`h:face_rub`、`h:face_seat_anal_sex`、`h:face_seat_cervix_sex`、`h:face_seat_sex`、`h:face_seat_womb_sex`、`h:face_stand_anal_sex`、`h:face_stand_cervix_sex`、`h:face_stand_sex`、`h:face_stand_womb_sex`、`h:finger_insertion`、`h:focus_blowjob`、`h:footjob`、`h:gag_off`、`h:gag_on`、`h:h_end`、`h:hand_blowjob`、`h:handjob`、`h:hidden_sex_end`、`h:kiss_h`、`h:legjob`、`h:lick_anal`、`h:make_lick_anal`、`h:make_masturebate`、`h:making_out`、`h:nipple_clamp_off`、`h:nipple_clamp_on`、`h:nipples_love_egg`、`h:normal_anal_sex`、`h:normal_cervix_sex`、`h:normal_sex`、`h:normal_womb_sex`、`h:open_anus`、`h:open_labia`、`h:orgasm_edge_off`、`h:orgasm_edge_on`、`h:paizuri`、`h:philter`、`h:pull_out_penis`、`h:put_condom`、`h:remote_toy_level_up_in_h`、`h:remote_toy_off_in_h`、`h:remote_toy_on_in_h`、`h:riding_anal_sex`、`h:riding_cervix_sex`、`h:riding_sex`、`h:riding_womb_sex`、`h:rub_buttock`、`h:sixty_nine`、`h:sleep_obscenity`、`h:sleeping_pills`、`h:stimulate_g_point`、`h:stimulate_sigmoid_colon`、`h:stimulate_vagina`、`h:stop_endure`、`h:stop_sleep_obscenity`、`h:take_condom_out`、`h:time_stop_h`、`h:tits_blowjob`、`h:twiddle_nipples`、`h:unconscious_h`、`h:unconscious_h_end`、`h:undress`、`h:vibrator_insertion`、`h:vibrator_insertion_anal`、`h:vibrator_insertion_anal_off`、`h:vibrator_insertion_off`、`h:wait_5_min_in_h`、`h:womb_os_caress`
- **未声明**（instruction）：`instruction:ask_exhibitionism_sex`、`instruction:ask_target_sleep`、`instruction:embrace`、`instruction:hand_in_hand`、`instruction:kiss`、`instruction:lap_pillow`、`instruction:raise_skirt`、`instruction:touch_anus`、`instruction:touch_clitoris`、`instruction:touch_vagina`

## character:follow_tired ✓

- owner: follow-system
- 说明: 跟随者疲劳自动解除同行
- 输出去向: narrative_log
- 触发来源: follow-system/index.ts#fatigue
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/follow_tired.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}跟不上你了，先歇一会儿。」 × 1

## character:greet ✓

- owner: dialogue-system
- 说明: 进入地点时对在场角色的问候（无意识/文本版本 0 的角色跳过）
- 输出去向: narrative_log
- 触发来源: dialogue-system/index.ts#location:enter
- 上下文角色: target
- 文本组: 2；块: 2（默认 0 / 通用 2 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/greet.toml
- 覆盖状态: 单层（无覆盖）
- 条件维度: target.好感度(2)
  - 「你是何人？」 × 1
  - 「哦，是你啊。」 × 1

## h:unconscious_cum_on_body ⚠ 待补

- owner: h-npc-ai
- 说明: 无意识 H 醒来时发现身上的精液（按部位与精液量分级）
- 输出去向: narrative_log
- 触发来源: h-npc-ai/sleep-h.ts#emitUnconsciousSemenText
- 上下文角色: target
- 参数: part, level
- 文本组: 0；块: 0（默认 0 / 通用 0 / 角色 0）
- 覆盖状态: 单层（无覆盖）

## instruction:apologize ✓

- owner: test-mod
- 说明: 道歉成功
- 输出去向: narrative_log
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/apologize.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}接受了你的道歉。」 × 1

## instruction:apologize_failed ✓

- owner: test-mod
- 说明: 道歉失败
- 输出去向: narrative_log
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/apologize.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}的怒气仍未消。」 × 1

## instruction:carry_target ✓

- owner: test-mod
- 说明: 搬运时停目标
- 输出去向: narrative_log
- 触发来源:
  - instruction:carry_target「搬运对方」(src/plugins/h-time-stop/data/default/instructions/time_stop.toml)
    - premises: INTERMEDIATE_TIME_STOP, NOT_H, TIME_STOP_ON, NOT_CARRY_ANYBODY_IN_TIME_STOP, PL_NOT_BAGGING_CHARA, HAVE_TARGET, TIRED_LE_84
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/time_stop.toml
- 覆盖状态: 单层（无覆盖）
  - 「你将{target.name}扛了起来。」 × 1

## instruction:chat ✓

- owner: test-mod
- 说明: 聊天成功
- 输出去向: narrative_log
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/chat.toml
- 覆盖状态: 单层（无覆盖）
  - 「你和{target.name}聊了起来。」 × 1

## instruction:chat_failed ✓

- owner: test-mod
- 说明: 聊天失败
- 输出去向: narrative_log
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/chat.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}似乎不太想理你。」 × 1

## instruction:end_follow ✓

- owner: test-mod
- 说明: 结束同行
- 输出去向: narrative_log
- 触发来源:
  - instruction:end_follow「结束同行」(src/plugins/native-instructions/data/default/instructions/daily.toml)
    - premises: HAVE_TARGET, NO_TARGET_OR_TARGET_CAN_COOPERATE, TARGET_IS_FOLLOW, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_84, HP_G_1, DRUNK_LEVEL_NOT_3
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/follow.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}离开了你的队伍。」 × 1

## instruction:follow ✓

- owner: test-mod
- 说明: 邀请同行
- 输出去向: narrative_log
- 触发来源:
  - instruction:follow「邀请同行」(src/plugins/native-instructions/data/default/instructions/daily.toml)
    - premises: HAVE_TARGET, NO_TARGET_OR_TARGET_CAN_COOPERATE, TARGET_NOT_FOLLOW, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_84, HP_G_1, DRUNK_LEVEL_NOT_3
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/follow.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}加入了你的队伍。」 × 1

## instruction:listen_complaint ✓

- owner: test-mod
- 说明: 听牢骚
- 输出去向: narrative_log
- 触发来源:
  - instruction:listen_complaint「听牢骚」(src/plugins/native-instructions/data/default/instructions/daily.toml)
    - premises: HAVE_TARGET, TARGET_ABD_OR_ANGRY_MOOD, TARGET_NOT_ANGRY_WITH_PLAYER, NO_TARGET_OR_TARGET_CAN_COOPERATE, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_84, HP_G_1, DRUNK_LEVEL_NOT_3
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/listen_complaint.toml
- 覆盖状态: 单层（无覆盖）
  - 「{target.name}向你倾诉了一番。」 × 1

## instruction:rest ✓

- owner: test-mod
- 说明: 休息
- 输出去向: narrative_log
- 触发来源:
  - instruction:rest「休息」(src/plugins/native-instructions/data/default/instructions/daily.toml)
    - premises: NO_TARGET_OR_TARGET_CAN_COOPERATE_OR_IMPRISONMENT_1, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_84, HP_G_1, DRUNK_LEVEL_NOT_3
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/rest.toml
- 覆盖状态: 单层（无覆盖）
  - 「你坐下来调息。」 × 1

## instruction:sleep ✓

- owner: test-mod
- 说明: 睡觉
- 输出去向: narrative_log
- 触发来源:
  - instruction:sleep「睡觉」(src/plugins/sleep-system/data/default/instructions/daily.toml)
    - premises: IN_DORMITORY_OR_HOTEL, NOT_H, TIME_STOP_OFF, TIRED_GE_75_OR_SLEEP_TIME_OR_HP_1
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/sleep.toml
- 覆盖状态: 单层（无覆盖）
  - 「你躺下睡着了。」 × 1

## instruction:stop_carry_target ✓

- owner: test-mod
- 说明: 放下搬运目标
- 输出去向: narrative_log
- 触发来源:
  - instruction:stop_carry_target「停止搬运对方」(src/plugins/h-time-stop/data/default/instructions/time_stop.toml)
    - premises: INTERMEDIATE_TIME_STOP, NOT_H, TIME_STOP_ON, TARGET_IS_CARRIED_IN_TIME_STOP, TIRED_LE_84
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/time_stop.toml
- 覆盖状态: 单层（无覆盖）
  - 「你将{target.name}轻轻放下。」 × 1

## instruction:stroke ✓

- owner: test-mod
- 说明: 身体接触
- 输出去向: narrative_log
- 触发来源:
  - instruction:stroke「身体接触」(src/plugins/native-instructions/data/default/instructions/daily.toml)
    - premises: HAVE_TARGET, T_NORMAL_56_OR_UNCONSCIOUS_FLAG, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_74, HP_G_1, DRUNK_LEVEL_NOT_3
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/stroke.toml
- 覆盖状态: 单层（无覆盖）
  - 「你轻轻抚过{target.name}的手臂。」 × 1

## instruction:take_shower ✓

- owner: test-mod
- 说明: 淋浴
- 输出去向: narrative_log
- 触发来源:
  - instruction:take_shower「淋浴」(src/plugins/native-instructions/data/default/instructions/daily.toml)
    - premises: NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_84, HP_G_1, DRUNK_LEVEL_NOT_3
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/take_shower.toml
- 覆盖状态: 单层（无覆盖）
  - 「你打开淋浴头，热水冲刷在身上。」 × 1

## instruction:time_stop_off ✓

- owner: test-mod
- 说明: 解除时停
- 输出去向: narrative_log
- 触发来源:
  - instruction:time_stop_off「时间重新流动」(src/plugins/h-time-stop/data/default/instructions/time_stop.toml)
    - premises: PRIMARY_TIME_STOP, NOT_H, TIME_STOP_ON, TIRED_LE_84
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/time_stop.toml
- 覆盖状态: 单层（无覆盖）
  - 「时间重新流动，世界恢复了喧闹。」 × 1

## instruction:time_stop_off_in_h ✓

- owner: test-mod
- 说明: H 中解除时停
- 输出去向: narrative_log
- 触发来源:
  - instruction:time_stop_off_in_h「在H中取消时停」(src/plugins/h-time-stop/data/default/instructions/time_stop.toml)
    - premises: PRIMARY_TIME_STOP, IS_H, TIME_STOP_ON, TIRED_LE_84
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/time_stop.toml
- 覆盖状态: 单层（无覆盖）
  - 「时间恢复流动。」 × 1

## instruction:time_stop_on ✓

- owner: test-mod
- 说明: 发动时停
- 输出去向: narrative_log
- 触发来源:
  - instruction:time_stop_on「时间停止流动」(src/plugins/h-time-stop/data/default/instructions/time_stop.toml)
    - premises: PRIMARY_TIME_STOP, TIME_STOP_OFF, SANITY_POINT_G_0, TIRED_LE_84
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/time_stop.toml
- 覆盖状态: 单层（无覆盖）
  - 「你握紧了时间，世界凝固在眼前。」 × 1

## instruction:touch_breast ✓

- owner: test-mod
- 说明: 摸胸
- 输出去向: narrative_log
- 触发来源:
  - instruction:touch_breast「摸胸」(src/plugins/native-instructions/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, T_NORMAL_56_OR_UNCONSCIOUS_FLAG, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_74, HP_G_1, DRUNK_LEVEL_NOT_3
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/touch.toml
- 覆盖状态: 单层（无覆盖）
  - 「你揉了揉{target.name}的胸口。」 × 1

## instruction:touch_buttocks ✓

- owner: test-mod
- 说明: 摸臀
- 输出去向: narrative_log
- 触发来源:
  - instruction:touch_buttocks「摸屁股」(src/plugins/native-instructions/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, T_NORMAL_56_OR_UNCONSCIOUS_FLAG, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_74, HP_G_1, DRUNK_LEVEL_NOT_3
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/touch.toml
- 覆盖状态: 单层（无覆盖）
  - 「你拍了拍{target.name}的屁股。」 × 1

## instruction:touch_head ✓

- owner: test-mod
- 说明: 摸头
- 输出去向: narrative_log
- 触发来源:
  - instruction:touch_head「摸头」(src/plugins/native-instructions/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, T_NORMAL_56_OR_UNCONSCIOUS_FLAG, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_74, HP_G_1, DRUNK_LEVEL_NOT_3
- 上下文角色: target
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/touch.toml
- 覆盖状态: 单层（无覆盖）
  - 「你摸了摸{target.name}的头。」 × 1

## interaction:reaction ✓

- owner: interaction-system
- 说明: 后台交互反应在玩家面前显现
- 输出去向: narrative_log
- 触发来源: interaction-system/index.ts#emitReactionNarrative
- 上下文角色: actor, target
- 参数: actionId, actionLabel, sourceEventId, outcomeEventId
- 文本组: 32；块: 32（默认 32 / 通用 0 / 角色 0）
- 块文件: default: src/plugins/evidence-system/data/default/narrative/blocks/evidence-reactions.toml, src/plugins/h-exposure/data/default/narrative/blocks/exposure-reactions.toml, src/plugins/interaction-system/data/default/narrative/blocks/interaction-reaction.toml, src/plugins/ntr-system/data/default/narrative/blocks/ntr-reactions.toml
- 覆盖状态: 单层（无覆盖）
- 条件维度: params.actionId(32)
  - 「原来是这样……我信你。」 × 1
  - 「……你说的，怎么听着不太对劲。」 × 1
  - 「我得去查证一下。」 × 1
  - 「……你手里有那个，我还能说什么。」 × 1
  - 「就算你有证据，我也不会受你摆布。」 × 1
  - …其余 27 组见 JSON

## location:enter ⚠ 待补

- owner: dialogue-system
- 说明: 进入地点后的场景旁白
- 输出去向: narrative_log
- 触发来源: dialogue-system/index.ts#location:enter
- 上下文角色: location
- 参数: locationId
- 文本组: 0；块: 0（默认 0 / 通用 0 / 角色 0）
- 覆盖状态: 单层（无覆盖）

## ntr:disclose ✓

- owner: ntr-system
- 说明: 玩家向目标摊牌挑明已知的卷入事件
- 输出去向: narrative_log
- 触发来源:
  - instruction:ntr_disclose「摊牌挑明」(src/plugins/ntr-system/data/default/instructions/ntr-actions.toml)
    - premises: HAVE_TARGET, NOT_H
- 上下文角色: actor, target
- 文本组: 1；块: 1（默认 1 / 通用 0 / 角色 0）
- 块文件: default: src/plugins/ntr-system/data/default/narrative/blocks/ntr-reactions.toml
- 覆盖状态: 单层（无覆盖）
  - 「（把话挑明）……这件事，我已经知道了。」 × 1

## ntr:evidence ✓

- owner: ntr-system
- 说明: 玩家收集目标相关卷入事件的证据
- 输出去向: narrative_log
- 触发来源:
  - instruction:ntr_collect_evidence「收集证据」(src/plugins/ntr-system/data/default/instructions/ntr-actions.toml)
    - premises: HAVE_TARGET, NOT_H
- 上下文角色: actor, target
- 文本组: 1；块: 1（默认 1 / 通用 0 / 角色 0）
- 块文件: default: src/plugins/ntr-system/data/default/narrative/blocks/ntr-reactions.toml
- 覆盖状态: 单层（无覆盖）
  - 「（把能作为凭据的东西收好。）」 × 1

## ntr:flirt ✓

- owner: ntr-system
- 说明: 玩家对目标挑逗试探
- 输出去向: narrative_log
- 触发来源:
  - instruction:ntr_flirt「挑逗试探」(src/plugins/ntr-system/data/default/instructions/ntr-actions.toml)
    - premises: HAVE_TARGET, NOT_H
- 上下文角色: actor, target
- 文本组: 1；块: 1（默认 1 / 通用 0 / 角色 0）
- 块文件: default: src/plugins/ntr-system/data/default/narrative/blocks/ntr-reactions.toml
- 覆盖状态: 单层（无覆盖）
  - 「（试探性地靠近，语气里带着一点若有若无的意味）……」 × 1

## ntr:investigate ✓

- owner: ntr-system
- 说明: 玩家暗中调查目标（观察力 vs 难度）
- 输出去向: narrative_log
- 触发来源:
  - instruction:ntr_investigate「暗中调查」(src/plugins/ntr-system/data/default/instructions/ntr-actions.toml)
    - premises: HAVE_TARGET, NOT_H
- 上下文角色: actor, target
- 文本组: 1；块: 1（默认 1 / 通用 0 / 角色 0）
- 块文件: default: src/plugins/ntr-system/data/default/narrative/blocks/ntr-reactions.toml
- 覆盖状态: 单层（无覆盖）
  - 「（不动声色地留意着一些细节……）」 × 1

## ntr:threaten ✓

- owner: ntr-system
- 说明: 玩家以把柄/威胁要挟目标
- 输出去向: narrative_log
- 触发来源:
  - instruction:ntr_threaten「威胁要挟」(src/plugins/ntr-system/data/default/instructions/ntr-actions.toml)
    - premises: HAVE_TARGET, NOT_H
- 上下文角色: actor, target
- 文本组: 1；块: 1（默认 1 / 通用 0 / 角色 0）
- 块文件: default: src/plugins/ntr-system/data/default/narrative/blocks/ntr-reactions.toml
- 覆盖状态: 单层（无覆盖）
  - 「（压低声音）……你应该不想让这件事被更多人知道吧？」 × 1

## h:anal_beads ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:anal_beads「塞入肛门拉珠」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_ANAL_BEADS, TARGET_ANUS_EMPTY, PENIS_NOT_IN_TARGET_ANAL

## h:anal_beads_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:anal_beads_off「拔出肛门拉珠」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_ANAL_BEADS, TARGET_NOW_ANAL_BEADS

## h:anal_caress ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:anal_caress「手指插入(A)」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:back_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_anal_sex「后背位肛交」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_BACK, PENIS_IN_TARGET_ANAL, TARGET_ANUS_EMPTY

## h:back_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_cervix_sex「后背位子宫口姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_BACK, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_WOMB_DILATE_GE_3, WAIST_TECHNIQUE_GE_5, TARGET_NOT_VIBRATOR_INSERTION

## h:back_hug_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_hug_anal_sex「背面抱位肛交」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, TARGET_ANUS_EMPTY, POSITION_BACK_HUG

## h:back_hug_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_hug_cervix_sex「背面抱位子宫口姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_BACK_HUG, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_WOMB_DILATE_GE_3, WAIST_TECHNIQUE_GE_5, TARGET_NOT_VIBRATOR_INSERTION

## h:back_hug_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_hug_sex「背面抱位」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_BACK_HUG, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION

## h:back_hug_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_hug_womb_sex「背面抱位子宫姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_BACK_HUG, PENIS_IN_TARGET_WOMB, TARGET_WOMB_DILATE_GE_5, WAIST_TECHNIQUE_GE_7, TARGET_NOT_VIBRATOR_INSERTION

## h:back_lay_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_lay_anal_sex「背面卧位肛交」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_BACK_LIE, TARGET_ANUS_EMPTY

## h:back_lay_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_lay_cervix_sex「背面卧位子宫口姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_BACK_LIE, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_WOMB_DILATE_GE_3, WAIST_TECHNIQUE_GE_5, TARGET_NOT_VIBRATOR_INSERTION

## h:back_lay_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_lay_sex「背面卧位」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_BACK_LIE, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION

## h:back_lay_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_lay_womb_sex「背面卧位子宫姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_BACK_LIE, PENIS_IN_TARGET_WOMB, TARGET_WOMB_DILATE_GE_5, WAIST_TECHNIQUE_GE_7, TARGET_NOT_VIBRATOR_INSERTION

## h:back_riding_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_riding_anal_sex「背面骑乘位肛交」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_BACK_RIDE, PENIS_IN_TARGET_ANAL, TARGET_ANUS_EMPTY

## h:back_riding_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_riding_cervix_sex「背面骑乘位子宫口姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_BACK_RIDE, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_WOMB_DILATE_GE_3, WAIST_TECHNIQUE_GE_5, TARGET_NOT_VIBRATOR_INSERTION

## h:back_riding_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_riding_sex「背面骑乘位」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_BACK_RIDE, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION

## h:back_riding_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_riding_womb_sex「背面骑乘位子宫姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_BACK_RIDE, PENIS_IN_TARGET_WOMB, TARGET_WOMB_DILATE_GE_5, WAIST_TECHNIQUE_GE_7, TARGET_NOT_VIBRATOR_INSERTION

## h:back_seat_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_seat_anal_sex「背面座位肛交」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_BACK_SEAT, PENIS_IN_TARGET_ANAL, TARGET_ANUS_EMPTY

## h:back_seat_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_seat_cervix_sex「背面座位子宫口姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_BACK_SEAT, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_WOMB_DILATE_GE_3, WAIST_TECHNIQUE_GE_5, TARGET_NOT_VIBRATOR_INSERTION

## h:back_seat_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_seat_sex「背面座位」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_BACK_SEAT, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION

## h:back_seat_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_seat_womb_sex「背面座位子宫姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_BACK_SEAT, PENIS_IN_TARGET_WOMB, TARGET_WOMB_DILATE_GE_5, WAIST_TECHNIQUE_GE_7, TARGET_NOT_VIBRATOR_INSERTION

## h:back_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_sex「背后位」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_BACK, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION

## h:back_stand_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_stand_anal_sex「背面立位肛交」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_BACK_STAND, PENIS_IN_TARGET_ANAL, TARGET_ANUS_EMPTY

## h:back_stand_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_stand_cervix_sex「背面立位子宫口姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_BACK_STAND, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_WOMB_DILATE_GE_3, WAIST_TECHNIQUE_GE_5, TARGET_NOT_VIBRATOR_INSERTION

## h:back_stand_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_stand_sex「背面立位」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_BACK_STAND, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION

## h:back_stand_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_stand_womb_sex「背面立位子宫姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_BACK_STAND, PENIS_IN_TARGET_WOMB, TARGET_WOMB_DILATE_GE_5, WAIST_TECHNIQUE_GE_7, TARGET_NOT_VIBRATOR_INSERTION

## h:back_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:back_womb_sex「后背位子宫姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_BACK, PENIS_IN_TARGET_WOMB, TARGET_WOMB_DILATE_GE_5, WAIST_TECHNIQUE_GE_7, TARGET_NOT_VIBRATOR_INSERTION

## h:birth_control_pills_after ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:birth_control_pills_after「事后避孕药」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_BIRTH_CONTROL_PILLS_AFTER

## h:birth_control_pills_before ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:birth_control_pills_before「事前避孕药」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_BIRTH_CONTROL_PILLS_BEFORE

## h:blowjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:blowjob「口交」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_GAG, TARGET_IS_H

## h:body_lubricant ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:body_lubricant「润滑液」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_BODY_LUBRICANT

## h:bondage ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:bondage「绳艺」(src/plugins/native-instructions/data/default/instructions/sex-sm.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_BONDAGE

## h:breast_caress ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:breast_caress「胸爱抚」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:breast_sucking ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:breast_sucking「舔吸乳头」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:clean_blowjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:clean_blowjob「清洁口交」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_GAG, TARGET_IS_H, PL_PENIS_SEMEN_DIRTY, NOW_NOT_CONDOM

## h:clit_caress ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:clit_caress「阴蒂爱抚」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:clit_clamp_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:clit_clamp_off「取下阴蒂夹」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_CLIT_CLAMP, TARGET_NOW_CLIT_CLAMP

## h:clit_clamp_on ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:clit_clamp_on「戴上阴蒂夹」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_CLIT_CLAMP, TARGET_NOT_CLIT_CLAMP

## h:clit_love_egg ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:clit_love_egg「阴蒂跳蛋」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_LOVE_EGG

## h:clomid ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:clomid「排卵促进药」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_CLOMID

## h:cunnilingus ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:cunnilingus「舔阴」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:deep_throat ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:deep_throat「深喉插入」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_GAG, TARGET_IS_H, PENIS_IN_TARGET_MOUTH_OR_DEEP_THROAT, TARGET_TECHNIQUE_GE_5_OR_UNCONSCIOUS

## h:electric_message_stick ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:electric_message_stick「电动按摩棒」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_ELECTRIC_MESSAGE_STICK

## h:exhibitionism_sex_end ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:exhibitionism_sex_end「结束露出」(src/plugins/h-exposure/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, TARGET_IS_H, T_NPC_NOT_ACTIVE_H, TARGET_NOT_IN_HIDDEN_SEX_MODE, TARGET_EXHIBITIONISM_SEX_MODE_GE_1, GROUP_SEX_MODE_OFF, IS_H

## h:external_womb_massage ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:external_womb_massage「体外子宫按摩」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:face_hug_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_hug_anal_sex「对面抱位肛交」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, TARGET_ANUS_EMPTY, PENIS_IN_TARGET_ANAL, POSITION_FACE_HUG

## h:face_hug_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_hug_cervix_sex「对面抱位子宫口姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_FACE_HUG, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_WOMB_DILATE_GE_3, WAIST_TECHNIQUE_GE_5, TARGET_NOT_VIBRATOR_INSERTION

## h:face_hug_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_hug_sex「对面抱位」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_FACE_HUG, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION

## h:face_hug_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_hug_womb_sex「对面抱位子宫姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_FACE_HUG, PENIS_IN_TARGET_WOMB, TARGET_WOMB_DILATE_GE_5, WAIST_TECHNIQUE_GE_7, TARGET_NOT_VIBRATOR_INSERTION

## h:face_lay_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_lay_anal_sex「对面卧位肛交」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_FACE_LIE, TARGET_ANUS_EMPTY

## h:face_lay_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_lay_cervix_sex「对面卧位子宫口姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_FACE_LIE, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_WOMB_DILATE_GE_3, WAIST_TECHNIQUE_GE_5, TARGET_NOT_VIBRATOR_INSERTION

## h:face_lay_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_lay_sex「对面卧位」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_FACE_LIE, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION

## h:face_lay_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_lay_womb_sex「对面卧位子宫姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_FACE_LIE, PENIS_IN_TARGET_WOMB, TARGET_WOMB_DILATE_GE_5, WAIST_TECHNIQUE_GE_7, TARGET_NOT_VIBRATOR_INSERTION

## h:face_rub ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_rub「阴茎蹭脸」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:face_seat_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_seat_anal_sex「对面座位肛交」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, TARGET_ANUS_EMPTY, POSITION_FACE_SEAT, PENIS_IN_TARGET_ANAL, LOCATION_FURNITURE_GE_1

## h:face_seat_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_seat_cervix_sex「对面座位子宫口姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_FACE_SEAT, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_WOMB_DILATE_GE_3, WAIST_TECHNIQUE_GE_5, TARGET_NOT_VIBRATOR_INSERTION

## h:face_seat_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_seat_sex「对面座位」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_FACE_SEAT, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION

## h:face_seat_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_seat_womb_sex「对面座位子宫姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_FACE_SEAT, PENIS_IN_TARGET_WOMB, TARGET_WOMB_DILATE_GE_5, WAIST_TECHNIQUE_GE_7, TARGET_NOT_VIBRATOR_INSERTION

## h:face_stand_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_stand_anal_sex「对面立位肛交」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_FACE_STAND, PENIS_IN_TARGET_ANAL, TARGET_ANUS_EMPTY

## h:face_stand_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_stand_cervix_sex「对面立位子宫口姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_FACE_STAND, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_WOMB_DILATE_GE_3, WAIST_TECHNIQUE_GE_5, TARGET_NOT_VIBRATOR_INSERTION

## h:face_stand_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_stand_sex「对面立位」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_FACE_STAND, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION

## h:face_stand_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:face_stand_womb_sex「对面立位子宫姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, POSITION_FACE_STAND, PENIS_IN_TARGET_WOMB, TARGET_WOMB_DILATE_GE_5, WAIST_TECHNIQUE_GE_7, TARGET_NOT_VIBRATOR_INSERTION

## h:finger_insertion ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:finger_insertion「手指插入(V)」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:focus_blowjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:focus_blowjob「真空口交」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_GAG, TARGET_IS_H, PENIS_IN_TARGET_MOUTH_OR_DEEP_THROAT, TARGET_TECHNIQUE_GE_5

## h:footjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:footjob「足交」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, TARGET_TECHNIQUE_GE_3

## h:gag_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:gag_off「摘下口球」(src/plugins/native-instructions/data/default/instructions/sex-sm.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, IN_HUMILIATION_ROOM_OR_DR_ROOM, TARGET_NOW_GAG, HAVE_GAG

## h:gag_on ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:gag_on「戴上口球」(src/plugins/native-instructions/data/default/instructions/sex-sm.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, IN_HUMILIATION_ROOM_OR_DR_ROOM, TARGET_NOT_GAG, HAVE_GAG, PENIS_NOT_IN_TARGET_MOUTH

## h:h_end ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:h_end「结束H」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_PLAYER_DAUGHTER, T_IMPRISONMENT_0, T_UNCONSCIOUS_FLAG_0, TARGET_NOT_IN_HIDDEN_SEX_MODE, TARGET_NOT_IN_EXHIBITIONISM_SEX_MODE, GROUP_SEX_MODE_OFF, IS_H

## h:hand_blowjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:hand_blowjob「手交口交」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_GAG, TARGET_IS_H, PENIS_IN_TARGET_MOUTH_OR_HAND, TARGET_NOT_BONDAGE, TARGET_TECHNIQUE_GE_3

## h:handjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:handjob「手交」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, TARGET_IS_H

## h:hidden_sex_end ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:hidden_sex_end「结束隐奸」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_HIDDEN_SEX_MODE_GE_1, TARGET_NOT_IN_EXHIBITIONISM_SEX_MODE, GROUP_SEX_MODE_OFF, IS_H

## h:kiss_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:kiss_h「接吻」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_GAG, PENIS_NOT_IN_T_MOUSE, TARGET_IS_H

## h:legjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:legjob「腿交」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:lick_anal ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:lick_anal「舔肛」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:make_lick_anal ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:make_lick_anal「命令对方舔自己肛门」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, TARGET_NOT_GAG, T_NORMAL_5_6_OR_UNCONSCIOUS_FLAG_4_7, TARGET_IS_H

## h:make_masturebate ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:make_masturebate「命令对方自慰」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, T_NORMAL_5_6_OR_UNCONSCIOUS_FLAG_4_7, TARGET_IS_H

## h:making_out ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:making_out「身体爱抚」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:nipple_clamp_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:nipple_clamp_off「取下乳头夹」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_NIPPLE_CLAMP, TARGET_NOW_NIPPLE_CLAMP

## h:nipple_clamp_on ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:nipple_clamp_on「戴上乳头夹」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_NIPPLE_CLAMP, TARGET_NOT_MILKING_MACHINE, TARGET_NOT_NIPPLE_CLAMP

## h:nipples_love_egg ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:nipples_love_egg「乳头跳蛋」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_LOVE_EGG

## h:normal_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:normal_anal_sex「正常位肛交」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_NORMAL, PENIS_IN_TARGET_ANAL, TARGET_ANUS_EMPTY

## h:normal_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:normal_cervix_sex「正常位子宫口姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_NORMAL, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_WOMB_DILATE_GE_3, WAIST_TECHNIQUE_GE_5, TARGET_NOT_VIBRATOR_INSERTION

## h:normal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:normal_sex「正常位」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_NORMAL, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION

## h:normal_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:normal_womb_sex「正常位子宫姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, LOCATION_FURNITURE_GE_1, POSITION_NORMAL, PENIS_IN_TARGET_WOMB, TARGET_WOMB_DILATE_GE_5, WAIST_TECHNIQUE_GE_7, TARGET_NOT_VIBRATOR_INSERTION

## h:open_anus ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:open_anus「掰开肛门观察」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:open_labia ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:open_labia「掰开阴唇观察」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:orgasm_edge_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:orgasm_edge_off「绝顶解放」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, TIME_STOP_OFF, TARGET_ORGASM_EDGE

## h:orgasm_edge_on ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:orgasm_edge_on「绝顶寸止」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, TIME_STOP_OFF, TARGET_NOT_ORGASM_EDGE

## h:paizuri ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:paizuri「乳交」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, TARGET_IS_H

## h:philter ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:philter「媚药」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_PHILTER

## h:pull_out_penis ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:pull_out_penis「拔出阴茎」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, DR_HAVE_SEX_POSITION_OR_PENIS_IN_T_ANYPART

## h:put_condom ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:put_condom「戴上避孕套」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: TARGET_IS_H, T_NPC_NOT_ACTIVE_H, NOW_NOT_CONDOM, HAVE_CONDOM

## h:remote_toy_level_up_in_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:remote_toy_level_up_in_h「调高玩具档位」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, TARGET_IS_H, TARGET_HAVE_SEX_TOY, TARGET_NOW_SEX_TOY_ON, TARGET_NOW_SEX_TOY_NOT_STRONG

## h:remote_toy_off_in_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:remote_toy_off_in_h「遥控关闭玩具」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, TARGET_IS_H, TARGET_HAVE_SEX_TOY, TARGET_NOW_SEX_TOY_ON

## h:remote_toy_on_in_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:remote_toy_on_in_h「遥控启动玩具」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, TARGET_IS_H, TARGET_HAVE_SEX_TOY, TARGET_NOW_SEX_TOY_OFF

## h:riding_anal_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:riding_anal_sex「对面骑乘位肛交」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_FACE_RIDE, PENIS_IN_TARGET_ANAL, TARGET_ANUS_EMPTY

## h:riding_cervix_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:riding_cervix_sex「对面骑乘位子宫口姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-cervix.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_FACE_RIDE, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_WOMB_DILATE_GE_3, WAIST_TECHNIQUE_GE_5, TARGET_NOT_VIBRATOR_INSERTION

## h:riding_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:riding_sex「对面骑乘位」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_FACE_RIDE, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION

## h:riding_womb_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:riding_womb_sex「对面骑乘位子宫姦」(src/plugins/native-instructions/data/default/instructions/sex-insert-womb.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, TARGET_IS_H, LOCATION_FURNITURE_3, POSITION_FACE_RIDE, PENIS_IN_TARGET_WOMB, TARGET_WOMB_DILATE_GE_5, WAIST_TECHNIQUE_GE_7, TARGET_NOT_VIBRATOR_INSERTION

## h:rub_buttock ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:rub_buttock「素股」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_BONDAGE, TARGET_IS_H

## h:sixty_nine ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:sixty_nine「六九式」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_GAG, TARGET_IS_H, LOCATION_FURNITURE_3, PENIS_IN_TARGET_MOUTH_OR_DEEP_THROAT, TECHNIQUE_GE_3, TARGET_NOT_BONDAGE, TARGET_TECHNIQUE_GE_3

## h:sleep_obscenity ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:sleep_obscenity「睡眠猥亵」(src/plugins/sleep-system/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, T_ACTION_SLEEP, T_UNCONSCIOUS_FLAG_0, TIRED_LE_74

## h:sleeping_pills ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:sleeping_pills「安眠药」(src/plugins/sleep-system/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_SLEEPING_PILLS

## h:stimulate_g_point ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:stimulate_g_point「刺激G点」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION, WAIST_TECHNIQUE_GE_3

## h:stimulate_sigmoid_colon ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:stimulate_sigmoid_colon「玩弄s状结肠」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, TARGET_ANUS_EMPTY, PENIS_IN_TARGET_ANAL, TECHNIQUE_GE_3

## h:stimulate_vagina ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:stimulate_vagina「隔着刺激阴道」(src/plugins/native-instructions/data/default/instructions/sex-insert-a.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, TARGET_ANUS_EMPTY, PENIS_IN_TARGET_ANAL, TECHNIQUE_GE_3

## h:stop_endure ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:stop_endure「停止忍耐」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, PL_ENDURE_ORGASM_COUNT_GE_1

## h:stop_sleep_obscenity ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:stop_sleep_obscenity「停止睡眠猥亵」(src/plugins/sleep-system/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, NOT_H, T_ACTION_SLEEP, T_UNCONSCIOUS_FLAG_1, TIRED_LE_74

## h:take_condom_out ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:take_condom_out「摘掉避孕套」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: TARGET_IS_H, T_NPC_NOT_ACTIVE_H, NOW_CONDOM

## h:time_stop_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:time_stop_h「时停奸」(src/plugins/h-time-stop/data/default/instructions/time_stop.toml)
    - premises: HAVE_TARGET, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, T_UNCONSCIOUS_FLAG_3, TIRED_LE_74

## h:tits_blowjob ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:tits_blowjob「乳交口交」(src/plugins/native-instructions/data/default/instructions/sex-wait-upon.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_NOT_GAG, TARGET_IS_H, PENIS_IN_TARGET_MOUTH_OR_BREAST, TARGET_NOT_BONDAGE, TARGET_TECHNIQUE_GE_3

## h:twiddle_nipples ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:twiddle_nipples「玩弄乳头」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:unconscious_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:unconscious_h「无意识奸」(src/plugins/sleep-system/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, T_UNCONSCIOUS_FLAG, TIRED_LE_74

## h:unconscious_h_end ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:unconscious_h_end「结束无意识奸」(src/plugins/sleep-system/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_UNCONSCIOUS_FLAG_1, TIRED_LE_74

## h:undress ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:undress「脱衣服」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H

## h:vibrator_insertion ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:vibrator_insertion「插入震动棒」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_VIBRATOR, TARGET_NOT_VIBRATOR_INSERTION, PENIS_NOT_IN_TARGET_VAGINA_OR_WOMB

## h:vibrator_insertion_anal ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:vibrator_insertion_anal「肛门插入震动棒」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_VIBRATOR, TARGET_ANUS_EMPTY, PENIS_NOT_IN_TARGET_ANAL

## h:vibrator_insertion_anal_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:vibrator_insertion_anal_off「拔出肛门震动棒」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_VIBRATOR, TARGET_NOW_VIBRATOR_INSERTION_ANAL

## h:vibrator_insertion_off ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:vibrator_insertion_off「拔出震动棒」(src/plugins/native-instructions/data/default/instructions/sex-item.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, HAVE_VIBRATOR, TARGET_NOW_VIBRATOR_INSERTION

## h:wait_5_min_in_h ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:wait_5_min_in_h「等待五分钟」(src/plugins/native-instructions/data/default/instructions/sex.toml)
    - premises: IS_H

## h:womb_os_caress ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:womb_os_caress「玩弄子宫口」(src/plugins/native-instructions/data/default/instructions/sex-insert-v.toml)
    - premises: HAVE_TARGET, T_NPC_NOT_ACTIVE_H, TARGET_IS_H, PENIS_IN_TARGET_VAGINA_OR_WOMB, TARGET_NOT_VIBRATOR_INSERTION, WAIST_TECHNIQUE_GE_4

## instruction:ask_exhibitionism_sex ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:ask_exhibitionism_sex「邀请露出」(src/plugins/h-exposure/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, EXHIBITIONISM_SEX_MODE_0, NO_TARGET_OR_TARGET_CAN_COOPERATE, TIRED_LE_84, HP_G_1, DRUNK_LEVEL_NOT_3

## instruction:ask_target_sleep ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:ask_target_sleep「让对方去睡觉」(src/plugins/sleep-system/data/default/instructions/daily.toml)
    - premises: HAVE_TARGET, NOT_H, TARGET_TIRED_GE_75, T_NORMAL_1, T_NORMAL_2, T_NORMAL_6

## instruction:embrace ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:embrace「拥抱」(src/plugins/native-instructions/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, T_NORMAL_56_OR_UNCONSCIOUS_FLAG, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_74, HP_G_1, DRUNK_LEVEL_NOT_3

## instruction:hand_in_hand ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:hand_in_hand「牵手」(src/plugins/native-instructions/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, T_NORMAL_56_OR_UNCONSCIOUS_FLAG, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_74, HP_G_1, DRUNK_LEVEL_NOT_3

## instruction:kiss ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:kiss「亲吻」(src/plugins/native-instructions/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, T_NORMAL_56_OR_UNCONSCIOUS_FLAG, PENIS_NOT_IN_T_MOUSE, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_74, HP_G_1, DRUNK_LEVEL_NOT_3

## instruction:lap_pillow ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:lap_pillow「膝枕」(src/plugins/native-instructions/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, T_NORMAL_56_OR_UNCONSCIOUS_FLAG, PLACE_FURNITURE_GE_1, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_74, HP_G_1, DRUNK_LEVEL_NOT_3

## instruction:raise_skirt ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:raise_skirt「掀起裙子」(src/plugins/native-instructions/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, T_NORMAL_56_OR_UNCONSCIOUS_FLAG, TARGET_WEAR_SKIRT, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_84, HP_G_1, DRUNK_LEVEL_NOT_3

## instruction:touch_anus ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:touch_anus「手指插入（A）」(src/plugins/native-instructions/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, T_NORMAL_56_OR_UNCONSCIOUS_FLAG, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_74, HP_G_1, DRUNK_LEVEL_NOT_3

## instruction:touch_clitoris ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:touch_clitoris「阴蒂爱抚」(src/plugins/native-instructions/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, T_NORMAL_56_OR_UNCONSCIOUS_FLAG, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_74, HP_G_1, DRUNK_LEVEL_NOT_3

## instruction:touch_vagina ⚠ 未声明（被 1 处引用）

- 状态: 未声明（待补）
- 触发来源:
  - instruction:touch_vagina「手指插入（V）」(src/plugins/native-instructions/data/default/instructions/obscenity.toml)
    - premises: HAVE_TARGET, T_NORMAL_56_OR_UNCONSCIOUS_FLAG, NOT_H, NOT_SHOW_NON_H_IN_HIDDEN_SEX, TIRED_LE_74, HP_G_1, DRUNK_LEVEL_NOT_3
