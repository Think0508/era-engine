# 剩余结构重构工作规格（2026-12-08）

> 用途：架构评估后的剩余工作流清单。每个工作流可以独立开一个会话执行——
> 新会话没有本次对话的上下文，所以每个工作流都写清了**现状证据、目标、非目标、
> 设计约束、验收标准、必须先回答的开放问题**。
>
> 交接方式：一个工作流一个会话。会话开始先读本文件 + 对应 `docs/<system>.md`，
> 用 `writing-plans` 产出该工作流的实施计划（`docs/superpowers/plans/YYYY-MM-DD-<name>.md`），
> 再执行。完成一个工作流后在「状态」里更新。

## 状态

| 工作流 | 状态 | 依赖 |
|--------|------|------|
| A 战斗效果实例模型 | 已完成（2026-12-09） | 无 |
| B 日志渲染统一 | 已完成（2026-12-08） | 无 |
| C 插槽系统决策 | 已完成（2026-12-09，选择删除） | 无 |
| D parseModData 拆分 + 数据边界校验 | 已完成（2026-12-09） | 无 |
| E 工程基线（lint/边界检查/CI/测试基座） | 已完成（2026-12-08） | 无 |
| F body-shape 随机测试稳定化 | 已完成（2026-12-09） | 无 |
| G 战斗规则集下沉 mod 层 | 已完成（2026-12-09） | 无 |

> E 完成说明：`npm run build` 剩余 3 条 `INEFFECTIVE_DYNAMIC_IMPORT` 均为 TOML 数据加载所有权重叠（bondage 插件/mod、h-hypnosis roleplay），已转交工作流 D。

已完成（不要再做）：H 契约收口（`h_state` 生命周期 API + 契约测试、前提唯一 owner +
`premise-dup` 诊断 + 前提纯函数契约测试）；第一批低风险修复（talk-common mod 覆盖索引、
H 静默 bug、`bondage_type` 漂移、`usedParams`、指令编号、事件总线 `*`、死接口、UI 偏好持久化、
日志选项推进对话等）。

当前基线（2026-12-08）：`npm run typecheck` 通过；全量测试 155 文件 / 2024 用例通过（5 skipped）；
`npm run build` 通过。

---

## 通用约束（每个工作流都适用）

- 遵守 `AGENTS.md` 的三层铁律：core 不依赖 plugins/mods；插件只 import 已声明依赖
  （`plugin.toml` 的 `dependencies`/`extends`，未声明由 `check:boundaries` 拦截）；
  属性名不硬编码；错误必须 `errorReporter.report(...)`；每改一个系统同步更新对应唯一权威文档。
- 工作区里有大量**未提交的既有改动**（尤其是 body-shape-system、talk-common 数据、docs）。
  不要回滚、重写或"顺手整理"不属于本工作流的改动；`git status` 先看清再动手。
- 测试分层：改动先跑相关单测，再跑 `npm test`（约 105s）。commit 前 `typecheck + test` 全绿。
- 不新增兼容层；必须兼容时登记到 `docs/compatibility-cleanup.md`。
- `mods/test-mod` 是 fixture，不含真实数据：需要时直接改它，不要为它保留兼容代码。

---

## A. 战斗效果实例模型拆分

### 现状证据
- `combat-base/index.ts:80-121` 的 `BattleEffectInst` 同时表示**驻留状态**（`zone` 里的东西：
  `remainingTurns/stack/maxStack/origin`）和**一次性技能词条**（`collectPhaseEffects`
  现造现弃，`index.ts:2160-2187`）。
- 同一组字段在 5 处手工搬运：`addResolvedEffect`（`:810-841`）、`mountInstance`（`:1339-1369`）、
  `collectPhaseEffects`（`:2160-2187`）、快照（`:748-764`）、以及并行的 `EffectInstanceSpec`
  （`effect-entry.ts:53-79`）。已有测试标题记录过漏拷字段的真实事故
  （`combat-base.test.ts:833`「库条目 attr 贯通…漏拷 def.attr 即红」）。
- `runPhase`（`:2032-2078`）与 `runPhaseWithOverlay`（`:2087-2130`）几乎逐行相同且已漂移
  （后者缺 `recalcStats`）。
- `executePlayerAction`（`:1564-1619`）与 `npcAutoAction`（`:1647-1687`）重复整段行动流程。
- 文档：`docs/combat-system.md`。

### 目标
1. 拆成 `ZoneEffect`（驻留状态：生命周期/层数/来源）与 `SkillEffectEntry`（相位词条：
   一次性执行参数）。
2. 用单一工厂 `instantiate(entry, overrides)` 完成 spec → 实例的字段拷贝，删除 5 处手工映射。
3. 合并 `runPhase` / `runPhaseWithOverlay` 为单实现（`overlay?` 参数）。
4. 合并玩家/NPC 行动路径为 `performAction(actorId, choice)`。

### 非目标
- 不重写战斗公式、不改数值平衡、不改 `battle-effects.toml` 数据格式。
- 不跨插件移动共享代码（那是工作流 E 的边界问题）。

### 设计约束
- 行为必须逐位不变：现有战斗测试（含数值断言）全部通过，不允许"顺手修正"数值。
- `origin`（skill/passive/talent/system）语义必须保留且不解析 id 字符串。
- 拆型后 `getCombatState()` 的对外形状保持不变（UI 消费）。

### 验收标准
- 类型上不再存在一个同时含"驻留态"和"词条态"字段的实例类型。
- `combat-base/index.ts` 至少减少 300 行重复/映射代码。
- 新增针对 `instantiate` 的单元测试（所有可覆盖字段逐一断言）。
- `docs/combat-system.md` 与 `docs/plugin-author-guide.md` 的 combat 段同步更新。

### 设计决议（2026-12-08 已确认）
- **文件位置**：新建 `combat-base/effect-instance.ts` 放运行时实例类型与工厂；`effect-entry.ts` 只保留静态定义解析（`ResolvedEffect`/`resolveEffectRef`）。
- **类型**：`EffectParams`（两类共有执行参数）+ `ZoneEffect extends EffectParams`（`kind:'zone'`，带 `duration/remainingTurns/usesLeft/displayName`）+ `SkillEffectEntry extends EffectParams`（`kind:'skill'`，带 `chance/resolved`）。不存在同时含驻留态与词条态字段的类型；`BattleEffectInst` 删除。
- **工厂**：`instantiate(entry, overrides)` 单一字段拷贝入口，`instantiateZone`/`instantiateSkill` 为 typed 薄包装；替换 `addResolvedEffect`/`mountInstance`/`collectPhaseEffects`/`makeInst` 的手工映射。
- **快照**：`getCombatState().effects[]` 字段名保持不变，集中到 `toSnapshot(zone)` 并用测试锁定形状。
- **单实现**：`runPhase(..., overlay?)` 吸收 `runPhaseWithOverlay`；`performAction(actorId, choice)` 吸收玩家/NPC 行动主体。合并时统一补上 overlay 路径缺失的 `recalcStats`（唯一的行为差异，配回归测试）。
- **测试**：`instantiate` 全字段覆盖、快照形状锁定、overlay 路径 `uses` 到期回归。

---

## B. 日志渲染统一

### 现状证据
- `NarrativeLog.vue`、`FullscreenOutput.vue`、`FullscreenHistory.vue` 各自实现文本/typewriter/
  选项列表/键盘导航；type→颜色 CSS 出现三份（`NarrativeLog.vue:213-219`、
  `FullscreenOutput.vue:290-295`、`FullscreenHistory.vue:65-70`）。
- 已分叉的行为：NarrativeLog 的选项只标 consumed（`:68-72`，本轮已改为发 `dialogue:select`）；
  map 条目只有 NarrativeLog 渲染；FullscreenOutput 有 pause/click 推进状态机而 NarrativeLog 没有。
- `docs/developer-handbook.md:109` 自己写着"任何新字段必须同步更新两个组件"的铁律。

### 目标
1. 抽出 `<LogEntryBody>`：单条 entry 的展示（普通文本 / typewriter / choice / map）。
2. 抽出组合式函数：`useLogCursor`（推进/暂停/点击）、`useChoiceFocus`（每条目焦点）。
3. 三个父组件退化为外壳：NarrativeLog = 滚动列表；FullscreenOutput = 游标推进 + 完成回调；
   FullscreenHistory = 只读列表。
4. 统一 type→样式映射（一份）。

### 非目标
- 不改 Entry 数据模型与日志写入方。
- 不改 output 模式的交互节奏（auto/click/pause 语义保持）。

### 设计约束
- 不引入 `@vue/test-utils` 之外的新依赖；优先把逻辑放进可单测的纯函数/组合式函数。
- 每个外壳的差异必须由 props/事件表达，不允许 `v-if="isFullscreen"` 式内部分支。
- 交互事件统一：`choice(index)`、`move(targetId)`、`cancel`、`consume`、`typewriter-complete`。

### 验收标准
- 三个组件都不再直接 import `FormattedText`/`TypewriterText`/`MapView`（由 LogEntryBody 负责）。
- 不存在第二份 type→颜色映射。
- NarrativeLog 与 FullscreenOutput 的 choice/键盘行为由同一组合式函数驱动。
- 新增组合式函数单测（happy-dom 即可，不需要组件挂载）。

### 必须先回答的开放问题
- consumed 的 choice 在 NarrativeLog 里继续隐藏、在 FullscreenOutput 里显示已选项，是否统一？
  统一成哪一种？（默认建议：都显示已选项，历史可读。）

---

## C. 插槽系统：做实或删除（需用户裁决）

### 现状证据
- `main.ts:112-113` provide `SlotRegistry`；`src/ui` 中没有任何组件调用 `getItems`
  （只有 `slot-registry.test.ts`）。
- 插件已注册 `character-tag` 插槽（`h-hidden/scene.ts:380`、`h-hypnosis/index.ts:458`、
  `h-exposure/scene.ts:261`、`h-group-sex/index.ts:438`）但永远不会被渲染。
- `SystemPanel.vue:6` 声称内容通过 slot 注册，实际是硬编码 `v-if` 链（`:76-98`）。
- registry 是普通 `Map`（非响应式）；`plugin-manager.ts:334-341` 没有注销能力，
  而 `developer-handbook.md:287` 承诺 onDisable 自动移除。

### 两个选项（必须先问用户）
1. **做实**：响应式 registry（版本计数或 `reactive`）+ `useSlotItems(name)` + `<SlotHost name>` +
   owner 追踪/自动注销；迁移 SystemPanel / DailyMenu / CharacterBar 的 TODO。
2. **删除**：移除 SlotRegistry、`ctx.ui.registerSlot`、所有插槽注册调用与文档承诺，
   把扩展需求交给 CommandRegistry / 明确的组件扩展。

### 验收标准
- 选 1：至少一个真实消费方（插件注册的 `character-tag` 能在 UI 渲染出来），并有响应式/注销测试。
- 选 2：`grep registerSlot` 为零，文档同步删除。

---

## D. parseModData 拆分 + 数据边界校验

### 现状证据
- `core/mod-parse.ts:211-2736`：单个 `parseModData` 约 2500 行，混杂解析、校验、规范化、
  契约最终化；`mod-types.ts` 1351 行；`mod-validate.ts` 1003 行。
- TOML 在边界处 `as any`，`LoadedMod` 字段大量可选；非测试源码 2709 处 `any`。
- ADR-0013 自己承认"mod-loader 的 schema 债（2500 行 god file）"。
- `docs/mod-file-guide.md`、`docs/character-schema.md` 是字段的唯一权威文档。

### 目标
1. 把 `parseModData` 按数据类型拆成独立 loader：每个 loader 拥有 `(rawTomlMap, mod) => void`
   的小接口（attributes / characters / items / abilities / quests / instructions / talk /
   relations / events / maps …）。
2. 在入口对 TOML 做 schema 校验（手写 validator 或引入 zod/valibot 之一），校验失败报
   `文件 + 行号 + 原因 + 建议`，而不是靠后续代码 `as any`。
3. 收敛 `LoadedMod` 中真正可选的字段（区分"可能缺失"与"永远给默认值"）。

### 非目标
- 不改任何 TOML 文件格式（除非某字段本来就是死的，且有 ADR）。
- 不把加载改成异步/流式（启动性能问题另立）。

### 设计约束
- 行为必须不变：`npm run validate` 对现有两个 mod 的 warning/error 集合不变（新增 schema 错误除外，
  若有说明数据确实不合法）。
- 拆分后的模块依赖方向保持无环，`mod-loader.ts` 作为入口壳继续 `export *` 透传。
- 每个 loader 可独立测试：给一段最小 TOML，断言产出的实体/定义。

### 验收标准
- `parseModData` 本体 ≤ 300 行（只做编排）。
- 每个 loader 有独立测试文件或独立 describe。
- 至少 attributes / characters / items / instructions 四类走 schema 校验。

### 必须先回答的开放问题
- 引入 zod/valibot 还是手写 validator（项目目前零 schema 依赖）？
- 校验失败是 error 中止，还是 warning 跳过该条目（现有文化是尽量不阻止加载）？

---

## E. 工程基线：lint / 边界检查 / CI / 测试基座

### 现状证据
- `package.json` 无 eslint/prettier；仓库无 `.github/`；`tsconfig.app.json` 只开了
  `noUnusedLocals/noUnusedParameters/erasableSyntaxOnly/noFallthroughCasesInSwitch`。
- 边界违规已经发生：`combat-wuxia/index.ts:40` 直接 import `../combat-base/effect-entry`，
  而 `docs/plugin-author-guide.md:831` 与 `开发检查清单.md` 明令禁止。
- 插件发现逻辑重复：`main.ts:181-182`、`plugin-manager.ts:22-23,35-36`、各测试的 `bootPlugins`。
- 测试启动代码在 21 个文件里各写一份；`src/utils/test-helpers.ts` 已有 `bootTestPlugins()` 可推广。
- 构建警告：每个 `plugin.toml` 同时被 eager 与动态 glob 引入 → `INEFFECTIVE_DYNAMIC_IMPORT`。

### 目标
1. 引入 ESLint（flat config，vue + typescript 插件）+ Prettier，只对新增/修改文件强制。
2. `scripts/check-boundaries.cjs`：core 不得 import plugins/ui/mods；plugins 不得 import mods；
   plugins 之间只能 import `plugin.toml` 中声明过的依赖，未声明或成环即失败。
3. GitHub Actions CI：`typecheck + test:unit + test:integration`（或全量）+ `check:catalog` +
   `validate`。
4. 统一插件发现：一个 `discoverEnginePlugins()`（或等价）被 main 与测试复用，消除
   `INEFFECTIVE_DYNAMIC_IMPORT`。
5. 推广 `bootTestPlugins()`，删除各测试的 boot 副本。

### 验收标准
- `npm run lint` 在现有代码上可运行（允许阶段性 warning 预算，但不得跳过错误）。
- `npm run check:boundaries` 通过；故意新增一条未声明的跨插件 import 会让它失败。
- CI 在 PR 上运行且当前主分支为绿。
- `npm run build` 不再出现 `INEFFECTIVE_DYNAMIC_IMPORT`。

### 开放问题
- 是否愿意接受一次性大规模格式化（会污染 git blame）？默认建议：只格式化改动文件。

---

## F. body-shape 随机测试稳定化

### 现状证据
- `src/plugins/body-shape-system/acg.test.ts` 与 `body-fat.test.ts` 使用未播种随机数做统计断言；
  多次运行会在不同断言处失败（`acg.test.ts:286`、`:303`、`:358`，`body-fat.test.ts:165`）。
- `acg.test.ts` 目前是**未跟踪**文件（属于用户未提交的工作）。
- 生成函数都接受 `rng` 参数（`acg.ts:73`），已有 `lcg(seed)` 测试惯例（`body-fat.test.ts:48`）。

### 目标
- 所有统计断言改用固定 seed 的 `lcg`，且每组用同一条随机流。
- 固定 seed 后若断言仍失败，说明断言与当前模型脱节：按 ADR-0029/0030 的设计意图校准阈值或
  改成均值比较（同一文件已有均值断言先例），**不得**直接删断言。

### 验收标准
- 连续运行该测试文件 10 次全部通过。
- 每条断言都有注释说明它验证的模型性质。

---

## G. 战斗规则集下沉 mod 层

### 决议（2026-12-08）
战斗规则集（武侠公式/六维属性/毒与元素/七系/被动天赋编译）最终从 `src/plugins/combat-wuxia` 下沉到 mod 层：
- 引擎只保留一套通用战斗管线 `src/plugins/combat-base`（相位、效果区、钩子/动作/施加器/通道注册表）。
- 武侠规则集作为 `mods/武侠/plugins/combat-wuxia`（或等价 mod 插件）存在；其它题材 mod 自带自己的规则集（如 combat-magic），引擎不需要为每类题材加一份战斗插件。
- 前置条件：`mods/武侠` 目前没有 `meta.toml`/`bindings.toml`，还不是可加载 mod；需要先让它成为真正的 mod。
- `combat-wuxia/index.ts` 对 `../combat-base/effect-entry` 的 import 属于已声明依赖（`plugin.toml` 声明了 combat-base），不再是违规；下沉到 mod 层后自然消失。

### 非目标
- 不在本工作流内改战斗公式或数据格式。

### 开放问题
- `test-mod` 与现有战斗测试如何加载武侠规则集（测试夹具指向 mod 插件，还是武侠 mod 也进入测试启动列表）？

### 验收标准
- `src/plugins/` 下只有 combat-base 一个战斗插件；`grep combat-wuxia src/plugins` 为零。
- 武侠 mod 可加载并跑通战斗测试；其它 mod 不启用武侠规则集时不加载它。

## 推荐顺序

1. **E**（先有边界和 CI，后续重构才有安全网；但 lint 格式化可以最后做）
2. **B**（独立、收益大、风险中等）
3. **A**（战斗核心，需要最多审查）
4. **D**（最大件，放在测试基座与边界检查之后）
5. **C**（等用户裁决，随时可做）
6. **F**（小修，可随手）
7. **G**（战斗规则集下沉；等武侠 mod 可加载后做，与 A 的战斗内部重构解耦）
