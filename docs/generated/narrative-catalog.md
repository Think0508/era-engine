# 叙事需求目录（生成物，勿手改）

> 由 `npm run catalog:narrative` 生成。事件 5 个。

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

## instruction:rest ✓

- owner: test-mod
- 说明: 休息
- 触发来源: instruction:rest (src/plugins/native-instructions/data/default/instructions/daily.toml)
- 文本组: 1；块: 1（默认 0 / 通用 1 / 角色 0）
- 块文件: mod: mods/test-mod/definitions/narrative/blocks/rest.toml
- 覆盖状态: 单层（无覆盖）
  - 「你坐下来调息。」 × 1
