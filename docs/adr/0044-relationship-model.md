# ADR-0044：关系系统 v1 —— stance / pair / agreement 三层记录与作者层编译

2026-12-16 决策。原有关系 v2 把「数值（好感/情欲）」和「三档关系类型（夫妻/恋人/情人/炮友）」混在角色实体 `relations[target][type]` 的同一个 map 中，无法容纳共享事实、约定、明示持续合意，也无法表达双端不一致之外的结构；同时它与既有命题/事件/评价/交互框架的职责边界不清。真实模组尚无关系数据，适合干净替换。

## 决策

1. **新建独立插件 `relationship-system`（v1.0.0）统一拥有关系记录**，移除 character-system 中的关系 v2 定义 loader、API、上下文 provider 与默认 `relations.toml`；角色实体不再有 `relations` 字段。
2. **只保存三类源数据，不保存派生视图**：
   - `stance`（有向 A→B）：关系轴（默认 `affection` / `desire` / `grudge` gauge 0-100；`favor` 有符号 ledger，正=我欠对方、负=对方欠我）；显式角色（A 认定 B 是自己的某角色，带 since/origin/endedAt，结束保留历史；同一对同角色最多一条 active）；明示持续合意（按 act 记 `allow|deny`，缺省=未表态，可撤回，不存条件表达式）。
   - `pair`（无序共享一份）：成对对称统计指标（默认 met/talk/fight/sex），只记总量，不重复身体状态/经验。
   - `agreement`（共享约定）：`type/parties/terms/status/since/origin/endedAt?`；约定是各方共同记录，单方面认为约好不是 agreement；违约不存储，由领域规则结合事件推导。
   - **不存**：自动派生标签（单恋/互有好感/好友/仇人/情敌/前任等）、NTR 状态与完整视图、知情/公开度、stake、表白/拒绝等历史标志、`flags`/`tags` 条件表达式、槽位/互斥组。表白/拒绝/目击等属于事件事实或命题。
3. **合意边界**：关系层只保存明示长期立场；某一次行为是否同意仍由权威判定（`judge_check` / 交互评价）结合情境、能力、压力与事件判断。`consent` 记录是输入/边界，不是自动放行或自动定罪开关。
4. **情爱族迁移**：`夫妻/恋人/情人/炮友` 迁为英文 ID 的显式角色（`spouse/lover/paramour/fwb`，显示名/称呼由定义提供）；单恋、暗恋、互有好感等由数值+角色+事件按查询方派生，不落库。
5. **作者层与运行层分离**：初始关系放在 `mods/<mod>/relationships/`（`stances/<charId>.toml` 角色中心有向声明 + `shared.toml` 共享指标/约定/`mutual` 辅助声明）。预设 `presets` 与 `mutual` 只在加载时展开为轴/角色记录，不进入运行时；同一 loader 完成校验与归一化，启动/新游戏重放。
6. **集成方式**：
   - 条件引擎：关系插件在 onEnable 通过 `registerProxyDomain('relationship', ...)` 注册动态路径（`relationship.<actor>.<target>.<axis|role.X|consent.X|agreement.X>`），core 不再硬编码关系路径与 `any(...)` 聚合；
   - 上下文：关系插件注册 `relation` provider（`affection`、`role.<id>`、`consent.<act>`、`agreement.<type>`），供 evaluation/interaction 使用；
   - 效果：effect-system 移除 `modify_relation`/`remove_relation`；关系插件注册 `relationship_set_value` / `relationship_adjust_value` / `relationship_add_role` / `relationship_end_role` / `relationship_set_consent` / `relationship_record_pair_fact` / `relationship_create_agreement` / `relationship_end_agreement`；
   - `stake-system` 依赖 `relationship-system`，读取四轴与 active 显式角色；`ntr-system` 跟随更新；`counter-system` 的关系视图改读 `relationship.listTargets`；
   - 存档独立 provider `relationship-system`；初始数据在新游戏/重置世界时通过 `resetToInitial` 重放。
7. **本轮范围**：关系内核。血缘是客观事实，未来由独立 `kinship-system` 维护并投影称谓，不进 stance；完整 NTR 视图枚举留待约定/合意/响应稳定后在领域层实现。

## 后果

- 角色卡成为纯人设：不再写 `relations`；初始关系作为模组/场景数据独立维护，可按剧本重置。
- 条件路径变更：旧 `character.{A}.relations.{B}.{type}` 与 `any(...)` 聚合移除，改用 `relationship.<actor>.<target>.*`；旧测试与文档同步迁移。
- 关系数据可被条件、交互上下文、效果直接消费；stake/NTR 只读派生，不写回关系记录。
- 完整语义与 API 见 `docs/relationship-system.md`；作者写法与 AI 提示词见 `docs/relationship-authoring.md`。
