# H 隐奸系统（h-hidden）

> 最后核对：2026-12-15 · `src/plugins/h-hidden/`
> API 速查见 `docs/plugin-author-guide.md` 的 `h-hidden` 命名空间。

## 是什么

隐奸 H = 在同地点旁人不知情的情况下进行 H。`h-hidden` 管理 4 级隐奸模式、发现度积累/衰减/被发现判定、持续羞耻/心理快感、绝顶暴露、隐奸经验、NPC 隐匿过滤与成就，复刻 erArk `hidden_sex_panel`。依赖 `h-core`；字段写入遵循 h-core 的 `h_state` 契约。

## 模式（`sp_flag.hidden_sex_mode`，0-4）

| 值 | 名称 | `isHidden`（对 NPC AI 不可见）|
|----|------|------|
| 0 | 无 | 否 |
| 1 | 双不隐 | 否 |
| 2 | 女隐 | 非玩家角色 → 是 |
| 3 | 男隐 | 玩家 → 是 |
| 4 | 双隐 | 是 |

- 效果：`hidden_sex_set_mode`（mode 2-4 需场景仅 2 人或其余全无意识/睡眠；设置后取消跟随、写 `abnormal_flags`、初始化发现度与成就记录 rec[1]/rec[2]）、`hidden_sex_clear`（self/target/both 清 0）、`hidden_sex_orgasm_exposure`（按 duration/intensity 加发现度并判定）。
- `h:end` 清除全员 `hidden_sex_mode`；`game:execution_end`（`h_scene` 模式）对隐奸中角色结算发现度、持续快感与经验。

## 发现度（`h_state.hidden_sex_discovery_dregree`，0-100）

- 行动增加：`floor(duration × intensity × mode_adjust / ability_adjust[隐蔽] × max(场景人数-2, 1))`；`mode_adjust`：mode1=2、mode4=0.5、其余=1；`intensity`：道具 4 / 插入 3 / 侍奉 2 / 其他 1；`ability_adjust` 为 0-10 级表 `[1.0, 1.1, 1.25, 1.4, 1.6, 1.8, 2.1, 2.4, 2.8, 3.2, 4.0]`。
- 等待/休息减少：`trunc(duration × (-2 / mode_adjust) × ability_adjust[隐蔽])`。
- 4 级档位：cid 0 完全隐蔽 ≤30；1 隐蔽 ≤60；2 引人注意 ≤80；3 随时暴露 ≤95（>95 仍为 cid 3）。
- 被发现判定：cid < 2 不可能；否则 `discoverRate = (发现度 - 60) × 3`，`roll = floor(random() × 101)`，`discoverRate >= roll` 即被发现。
- 被发现（`settleDiscovered`）：自身模式清零、将 `sp_flag.target_character_id` 设为同地点首个隐奸角色（若有）、写 `achievement.hidden_sex_record[5] = 1`、写日志并记录事件事实（见下）；被发现面板 UI 为 TODO。

## 持续快感 / 绝顶 / 经验 / 成就

- 持续快感：`game:execution_end`（`h_scene`、mode≥1、同地点人数>2 且有清醒未睡他人）经 h-core `settleState` 增加羞耻与心理快感：`time×5`，`extraAdjust = (4 - mode) + (场景人数 - 2) × 0.1`（`tenthsAdd: false`）。
- 经验：玩家及其 `sp_flag.target_character_id` 在非等待且带 `猥亵`/`性爱` 标签的行为后 `experience['35'] + 1`。
- 绝顶暴露：`h:orgasm`（绝顶者处于隐奸模式时）对玩家按绝顶等级加发现度（duration/intensity：0→5/2、1→6/3、2→7/4、3+→10/5）并判定，同时 `hidden_sex_record[4] + 1`；`h:shoot`（射精者处于隐奸模式时）计 `hidden_sex_record[3] + 1`（记录均挂玩家）。
- 成就（`checkAchievements`）：911 射精≥1；912 射精≥3 且绝顶≥3；913 mode1 + 未被发现（rec[5]≠1）+ 射精≥3 + 绝顶≥3 + 同地点无意识/睡眠角色≥10。
- NPC 隐匿：`isHidden(charId)` 供 NPC AI 跳过不可见角色。

## 事件事实接入（可选）

`settleDiscovered(charId)` 末尾调用 `recordHiddenDiscoveryEvent(charId)`，把被发现写入 `event-fact-system`（EventFact v2，不新增硬依赖），并在 interaction API 可用时软调用 `interaction.ingest` 入队：

- 事件：`kind:'discovery'`，id 前缀 `discovery`，`summary:'<name ?? id> 的隐奸被发现'`，`facets: ['discovered','sexual','hidden']`，`intensity:50`，`taboo:50`，`payload: { discovery: { kind: 'hidden' } }`，`occurredAt` 当前游戏总分钟。
- actors：`{ characterId: 本人, role:'subject', intent:'accidental' }`、partner（`sp_flag.target_character_id`，非空且非本人）`role:'partner'`、witness（同地点除本人/partner 外角色，去重）`role:'witness'`。
- perception：`{ visibility, difficulty: 50 }`；有 witness → witnessed(witnessIds)，否则 private。
- 软依赖守卫：`apiSystem.has('event-fact','record') && apiSystem.has('event-fact','nextId')` 不满足时静默跳过；记录失败上报 `source:'h-hidden'` / `severity:'warning'` / `message:'记录事件事实失败：...'`；ingest 失败上报 `事件事实入队交互失败：...`；不抛出、不阻断发现流程；仅写 event-fact/命题/待办，不改角色实体字段。

## 与 h-exposure 的关系

独立共存（`hidden_sex_mode` 与 `exhibitionism_sex_mode` 互不干扰）；场景计数、成就记录挂玩家等结构对称，差异见 `docs/h-exposure.md`。完整 API（7 个方法）见 `docs/plugin-author-guide.md`。
