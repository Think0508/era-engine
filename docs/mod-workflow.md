# Mod 开发工作流

> 从零做一个 ERA 模组的完整路径。以"500 个角色先用通用口上，
> 逐渐升级十几个名角到专属剧情"的常见场景为例。
>
> **新手先看**：`docs/mod-file-guide.md`（逐文件字段字典：能写什么/形式/区间/默认）
> + `docs/mod-author-guide.md`（概念与写法）。

---

## 第 0 步：建立骨架

创建 `mods/你的mod名/` 目录，写 `meta.toml`、`bindings.toml`、`theme.toml`。

**插件提供全套默认属性/能力/装备/状态/关系**（h-core 的 `data/default/`），
所以你不需要从头写 `attributes.toml`。只在想修改默认值时写对应文件。

```
你的 mod 目录初始只需：
  meta.toml          ← 模组元信息（必需）
  bindings.toml      ← 属性绑定（需要时才写）
  theme.toml         ← 颜色字体（必需）

插件已提供（你不写就自动用这些默认值）：
  attributes.toml    ← 体力/好感度/每日重置参数
  abilities.toml     ← 感觉/ABL/刻印/性技术
  equipment.toml     ← 9 个基础装备槽
  status-effects.toml ← 中毒/醉意等通用状态
  relations.toml     ← 好感度关系类型
```

完成 0 步意味着游戏能启动、能看到玩家角色。

参考：`docs/mod-author-guide.md`、`docs/mod-file-guide.md`（逐文件字段字典）、`mods/test-mod/`（测试数据）

---

## 第 0.5 步（可选）：在打包后的游戏里测试外部 mod

- **开发时**：直接改仓库里的 `mods/`，Vite 会热更新，不需要本节。
- **打包后的 Tauri 游戏**：外部 mod 从应用数据目录下的 `mods/` 读取
  （Windows 例：`%APPDATA%\com.eraengine.app\mods\`），目录结构与仓库里的 `mods/你的mod名/` 相同。
  启动时控制台会打印实际路径（ADR-0032）。
- 改完文件**重新打开游戏**生效（不做运行中热重载）。
- 本阶段只加载 **TOML**：图片/视频、`scripts/*.js`、`plugins/*` 仍来自构建期；
  外部 mod 不能带脚本。
- 面向“补充/覆盖已打包的 mod 内容”；新增一整个 mod 暂不支持（模组选择界面仍读打包清单）。

---

## 第 1 步：写武侠通用叙事文本（覆盖所有角色）

叙事文本 = **事件**（什么时候要文字）+ **块**（这一次输出什么）。mod 通用层：

```toml
# definitions/narrative/narrative-events.toml
# 事件：声明你的 mod 需要哪些触发点（id 全局唯一）
[[events]]
id = "mod:武侠:greet"
owner = "武侠"
description = "武侠 mod 的打招呼"
roles = ["target"]
```

```toml
# definitions/narrative/blocks/greet.toml
[[blocks]]
event = "mod:武侠:greet"
lines = [
  { speaker = "narrator", text = "你走进{location.name}。" },
  { speaker = "target", text = "{target.name}对你拱手致意。" },
]
```

> 事件必须先有声明（`narrative-events.toml`）：要么用某个插件/mod 已声明的事件，要么在自己的 mod 里声明。当前插件默认层只声明了 `h:unconscious_cum_on_body`；`instruction:rest` / `character:greet` 等目前只在 test-mod fixture 中声明。未声明事件的块会在加载期报错。

短语变量（可复用的文本片断）：

```toml
# definitions/narrative/phrases/body.toml
variable = "breast_s"

[[entries]]
value = "丰满的胸部"
```

然后在行文本里写 `{breast_s}`。

完整格式（事件/块/行/层/变量/样式）见 `docs/narrative-system.md`。

---

## 第 2 步：挑选角色，做专属叙事

选定一个角色（比如令狐冲），在 `characters/` 下建文件夹：

```
characters/
├── named/
│   └── 令狐冲/
│       ├── base.toml                ← 角色数据（可选，用于覆盖 roster 默认）
│       └── narrative/
│           └── blocks/greet.toml    ← 专属叙事（角色层权重 ×10）
├── roster.toml                     ← 500 人的大清单
└── npc.toml
```

**专属叙事块**：

```toml
# characters/named/令狐冲/narrative/blocks/greet.toml
[[blocks]]
event = "character:greet"
when = "player.好感度 >= 60"
lines = [{ speaker = "target", text = "师弟来得正好，陪我喝一杯！" }]

[[blocks]]
event = "character:greet"
lines = [{ speaker = "target", text = "你是何人？怎敢擅闯华山禁地？" }]
```

**引擎匹配规则**：
1. 所有层的块进入同一候选池；角色专属层有效权重 ×10
2. `when` 筛选 → `priority` 最高非空组 → `weight` 加权随机
3. 同一事件可以有多个块（旁白/角色/专属），`speaker` 决定谁在说

第 2 步做完：令狐冲有自己的台词，其他 499 人继续用通用块与短语库。

---

## 第 3 步：加交互式对话

在 `characters/named/令狐冲/conversations/` 下建对话树文件：

```toml
# characters/named/令狐冲/conversations/talk_about_sword.toml
id = "talk_about_sword"
condition = "quest.独孤九剑.status == 'active'"

[[nodes]]
id = "start"
lines = ["令狐冲道：师弟，你来了。"]
choices = [
  { text = "询问独孤九剑", next = "ask_sword" },
  { text = "闲聊", next = "chitchat" },
  { text = "告别", next = "farewell" }
]

[[nodes]]
id = "ask_sword"
lines = ["令狐冲低声道：独孤九剑讲究无招胜有招..."]
effects = [{type = "set_field", params = {path = "abilities.独孤九剑", value = 1}}]
next = "start"

[[nodes]]
id = "farewell"
lines = ["令狐冲挥手道别。"]
effects = [{type = "exit_mode", params = {}}]
```

触发方式：玩家点"交谈"指令 → dialogue-system 自动选 condition 满足的对话。
参考：`docs/dialogue-format.md`

---

## 第 4 步：加任务链

`quests/main/find_master.toml`

任务可以引用对话中的节点，也可以触发战斗、收集物品等。
参考：`docs/mod-author-guide.md`

---

## 第 5 步：从通用升级到专属（渐进路径）

随着开发，更多角色从"500 人通用"升级为"专属剧情"。流程如下：

```
1. 确认角色在 roster.toml 中已有条目
2. 创建 characters/named/{角色ID}/ 目录
3. 可选：加 base.toml（roster 的条目已经够用就不需要）
4. 加 narrative/ ← 专属叙事（角色层权重 ×10）
5. 加 conversations/ ← 交互式对话
6. 加 quests/ ← 专属任务
```

**base.toml 什么时候需要**？

| 场景 | 需要 base.toml？ |
|------|-----------------|
| 只是给 roster 角色加专属口上 | ❌ 不需要，roster 条目已经定义了属性 |
| 顺便想改角色的某些属性 | ✅ 需要，base.toml 的值覆盖 roster |
| 想给角色加专属天赋/能力 | ✅ 需要 |

**base.toml 示例**：

```toml
# characters/named/令狐冲/base.toml
id = "令狐冲"
name = "令狐冲"
template = "huashan_disciple"

[base]
"好感度" = 80
"酒气" = 999

[talents]
"剑骨" = 1

[abilities]
"独孤九剑" = 1
```

**重复注册规则**：如果 `roster.toml` 和 `named/{id}/base.toml` 有**同名 ID**，
named 版本覆盖 roster 版本。删除 named 文件夹后 roster 条目自动生效。

---

## 总结：文件结构全貌

```
mods/武侠/
├── definitions/
│   └── narrative/
│       ├── narrative-events.toml    ← 事件声明（全 mod 通用）
│       ├── blocks/                  ← 叙事块（文本内容）
│       ├── phrases/                 ← 短语变量（可复用片断）
│       └── styles.toml              ← 命名样式
├── characters/
│   ├── roster.toml                  ← 500 人角色数据
│   ├── named/
│   │   ├── 令狐冲/
│   │   │   ├── base.toml           ← 专属数据（可选）
│   │   │   ├── narrative/          ← 专属叙事（×10）
│   │   │   └── conversations/       ← 交互式对话
│   │   ├── 岳灵珊/
│   │   │   ├── base.toml
│   │   │   └── narrative/
│   │   └── ...
│   └── npc.toml                     ← 路人生成规则
├── quests/
│   ├── main/
│   │   └── find_master.toml
│   └── side/
│       └── ...
└── ...
```

随着开发，`named/` 下的角色逐渐增多，通用层块的覆盖范围逐渐缩小。
这就是 ERA 模组的典型开发节奏。
