# Phase 2C 实施计划：通用个体值底层化（19 项全 mod 通用个体值）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> 本轮规则：不创建 git commit；每个任务以测试与检查验收收尾。

**Goal:** 把外部设计文档 `个体值字段：通用.md`（15 项）与 `个体值字段：H.md`（4 项）里的 19 个个体值字段落为**引擎层通用底层属性**（所有 mod 默认继承，不是武侠 mod 专属），并让 `trait-system` 的语义角色默认直连这些固定属性（mod 绑定变为可选重命名覆盖）。

**Architecture:** `trait-system` 拥有（1）`data/default/attributes.toml`：19 项通用个体值属性定义（category=social、default=50、display_group=个体值）；（2）`data/default/trait.toml`：语义角色 `attr` 字段指定 canonical 属性名。`trait.get` 优先用模拟 `bindings.trait-system` 显式绑定（若存在），否则回退读取角色实体上的 canonical 属性有效值（属性不存在仍返回 `null`，不伪造）。`h-core` 默认层不再单独定义「坚定度/道德感/贞操观」，避免重复定义。

**Tech Stack:** TypeScript、Vitest、@iarna/toml、`bindingResolver`、`entity-utils`、`definition-registry`、`bootTestPlugins`。

## Global Constraints

- 三层单向依赖：core ← plugins ← mods；插件只 import core 与 `plugin.toml` 声明的插件。
- 插件代码禁止出现中文属性名字符串；canonical 属性名只存 `trait.toml` 数据（`attr = "..."`），插件代码只读 role/attr 字段。
- 个体值属性属于引擎通用底层设计（类似 `ATTR`/`ATTR_CAPS` 的通用基线），不是 mod 专属设定；所有 mod 默认继承，不再要求每个 mod 写 `[bindings.trait-system]` 映射这 19 项。
- 软约束区间不强行钳制存储；`trait.get` 按角色 `min..max` 钳制读取结果；属性缺失/未定义角色属性仍返回 `null`，不伪造 0/50。
- 属性、角色卡不写 NTR 线/stake/进度/知情/协议；不引入 NTR 专属字段。
- 错误明确抛错；配置校验带 `trait.toml: ...` / `trait: ...` 前缀；Deep copy/只读语义保持。
- Windows：写文件用 write/edit 工具；测试命令 `npx vitest run <files>`；全量检查 `npm test`、`npm run typecheck`、`npm run check:api`、`npm run check:boundaries`、`npm run check:catalog`。
- 本轮不创建 git commit。

## File Structure

**代码/数据**
- Create `src/plugins/trait-system/data/default/attributes.toml` — 19 项个体值属性定义。
- Modify `src/plugins/h-core/data/default/attributes.toml` — 移除 3 项人设属性（改注释指向 trait-system）。
- Modify `src/plugins/trait-system/data/default/trait.toml` — 20 个角色（19 个体值 + `same_sex_orientation`）补 `attr`；补 9 个缺失角色。
- Modify `src/plugins/trait-system/{types.ts,load.ts,index.ts,trait-system.test.ts}`。
- Modify `src/core/binding-resolver.ts`（新增 `hasForPlugin(pluginId, pluginKey): boolean`）+ `src/core/binding-resolver.test.ts`（或相应测试）。
- Create `src/plugins/trait-system/individual-values.test.ts` — 真实 boot 集成验证。
- `docs/native-entries-catalog.md` — 重新生成（`npm run gen:catalog`）。

**文档**
- Modify `AGENTS.md`（最高架构铁律后的澄清 + 机制文档索引）。
- Create `docs/adr/0037-universal-individual-values.md`；Modify `docs/adr/README.md`。
- Create `docs/individual-value-system.md`。
- Modify `docs/README.md`、`docs/ownership.md`、`docs/trait-system.md`、`docs/attributes-system.md`、`docs/bindings.md`、`docs/persona-attributes.md`、`docs/mod-author-guide.md`、`docs/mod-file-guide.md`、`docs/character-schema.md`、`docs/plugin-author-guide.md`。

---

### Task 1: 通用个体值底层属性 + trait 语义角色直连

**Files:**
- Create `src/plugins/trait-system/data/default/attributes.toml`
- Modify `src/plugins/h-core/data/default/attributes.toml`
- Modify `src/plugins/trait-system/data/default/trait.toml`
- Modify `src/plugins/trait-system/types.ts`
- Modify `src/plugins/trait-system/load.ts`
- Modify `src/plugins/trait-system/index.ts`
- Modify `src/core/binding-resolver.ts`
- Modify/Create tests: `src/plugins/trait-system/trait-system.test.ts`、`src/plugins/trait-system/individual-values.test.ts`、`src/core/binding-resolver.test.ts`

**Attributes (`trait-system/data/default/attributes.toml`, all `type="number"`, `default=50`, `category="social"`, `display=true`, `display_group="个体值"`):**
- 通用 15（软区间 0..100，作者约定）：`家境`、`智力`、`魅力`、`审美`、`好奇心`、`玩乐心`、`倒错度`、`自毁倾向`、`自尊心`、`变通程度`、`自制力`、`勇气`、`正义心`、`好动程度`、`观察力`
- H 4（软区间 -100..100，负值 = 性质反转）：`坚定度`、`道德感`、`贞操观`、`羞耻心`
- 风险：`羞耻心`（个体值）与既有 `羞耻`（parameter 行动参数）是两个不同属性，不能合并。

**Trait roles (`trait.toml`, 19 个体值角色 + `same_sex_orientation`)** — 每个角色 `{ min, max, attr }`：

| role id | attr | min..max |
|---|---|---|
| `family_background` | 家境 | 0..100 |
| `intelligence` | 智力 | 0..100 |
| `charm` | 魅力 | 0..100 |
| `aesthetics` | 审美 | 0..100 |
| `curiosity` | 好奇心 | 0..100 |
| `playfulness` | 玩乐心 | 0..100 |
| `perversion` | 倒错度 | 0..100 |
| `self_destruction` | 自毁倾向 | 0..100 |
| `self_esteem` | 自尊心 | 0..100 |
| `flexibility` | 变通程度 | 0..100 |
| `self_control` | 自制力 | 0..100 |
| `courage` | 勇气 | 0..100 |
| `justice` | 正义心 | 0..100 |
| `activity` | 好动程度 | 0..100 |
| `observation` | 观察力 | 0..100 |
| `resolve` | 坚定度 | -100..100 |
| `morality` | 道德感 | -100..100 |
| `chastity` | 贞操观 | -100..100 |
| `shame` | 羞耻心 | -100..100 |
| `same_sex_orientation` | 同性倾向（无默认属性定义；mod 可定义或绑定） | 0..100 |

**Code changes:**
- `types.ts`: `TraitRoleDef = { min: number; max: number; attr?: string }`.
- `load.ts`: validate `attr` optional: if present must be string with trim non-empty; reject unknown role keys (allow only min/max/attr) with `trait.toml: roles."<role>" ...`; trim `attr`; keep min/max validation.
- `binding-resolver.ts`: add `hasForPlugin(pluginId: string, pluginKey: string): boolean` (whether plugin has a binding key; doesn't resolve entity/value). Add core test.
- `trait-system/index.ts` `readTrait(charId, role)`:
  - role def required else `trait: 未定义语义角色 '<role>'`.
  - if `bindingResolver.hasForPlugin('trait-system', role)` → use `bindingResolver.getForPlugin('trait-system', charId, role)`; null/undefined → return `null` (do **not** fallback to canonical if a binding key exists but its attr is missing).
  - else if `def.attr` → `entitySystem.get('character', charId)`; entity missing or `!hasEntityAttr(entity, def.attr)` → `null`; else read `getEntityAttr(entity, def.attr)` (effective value).
  - else → `null`.
  - non-number/non-finite → throw message containing `不是有限数字` (keep existing prefix style); clamp to `def.min..max`.
- `h-core/data/default/attributes.toml`: remove the 3 人设属性 definitions (`坚定度/道德感/贞操观`) and replace block with comment pointing to `trait-system/data/default/attributes.toml`; no duplicate attribute ids across default files.

**Tests:**
- Existing `trait-system.test.ts`: keep binding cases passing; add canonical fallback (no binding, character base `观察力=80` → `trait.get('a','observation') === 80`; missing canonical attr → null; negative clamp; bound attr missing returns null even when canonical exists; binding override wins over canonical); loader attr validation/unknown key tests; default roles include all 20 with expected attr/ranges.
- New `individual-values.test.ts` using real `bootTestPlugins('test-mod')` (test-mod does NOT bind trait-system):
  - `modLoader.getMod()?.attributes` contains all 19 names with category `social`, default 50, display_group `个体值`.
  - player.social has all 19 defaults 50; condition path `character.player.观察力 == 50` evaluates true.
  - `apiSystem.call('trait','get','player','observation') === 50` (without `[bindings.trait-system]`); `trait.getAll('player')` returns non-null 50 for all 19 universal roles and null for `same_sex_orientation` (no default attr).
  - register a character with base overrides (e.g., `观察力: 80`, `羞耻心: -30`, `倒错度: 200` clamp 100) → trait.get returns clamped/overridden values; missing attribute returns null.
  - clean up any entity/condition state as needed per existing boot test patterns.
- `binding-resolver.test.ts`: `hasForPlugin` true/false, unaffected by entity existence.

**Commands:** `npx vitest run src/plugins/trait-system/trait-system.test.ts src/plugins/trait-system/individual-values.test.ts src/core/binding-resolver.test.ts`, `npm run check:api`, `npm run check:boundaries`, `npm run typecheck`.

- [ ] **Step 1:** Write failing tests (RED) for loader/role/canonical fallback/hasForPlugin/integration.
- [ ] **Step 2:** Implement data + code.
- [ ] **Step 3:** Run targeted tests + checks (GREEN); also run `npx vitest run src/plugins/h-core/persona-attributes.test.ts` to ensure moved attributes still work.

---

### Task 2: 架构文档更新（决策 + 权威手册 + 旧文档对齐）

**Files:**
- Modify `AGENTS.md`：在最高架构铁律后的「澄清」补充：`个体值字段：通用/H` 的 19 项是全 mod 通用底层个体值，定义在 `trait-system/data/default/attributes.toml`、语义角色/范围/`attr` 在 `trait-system/data/default/trait.toml`；mod 默认继承，`bindings.trait-system` 仅作可选重命名覆盖；引用 ADR-0037。机制文档索引增加个体值条目。
- Create `docs/adr/0037-universal-individual-values.md`：背景、决定（19 项属性归属 trait-system；default 50/category social/display_group 个体值；soft ranges；trait `attr` canonical fallback + binding override；`h-core` 不再定义 3 项）、被否方案（放武侠 mod / 每 mod 手写 bindings / 把 19 项塞进 core ATTR 逐项硬编码 / 让 trait 必须绑定）、后果。Modify `docs/adr/README.md` 登记 0037 accepted。
- Create `docs/individual-value-system.md`：权威手册（最后核对、是什么、19 项表：属性名/角色 id/范围/默认/语义简述、数据/作者写法 `base = { ... }`、读取 API `trait.get`、只读/缺失 null、负值语义、与属性系统/关系/评价/回应/stake 交互、ADR 链接）。
- Modify `docs/README.md`：角色/关系区新增个体值手册索引，trait-system 条目描述更新为“个体值与特质语义角色”。
- Modify `docs/ownership.md`：plugins 所有权/§3 说明补 trait-system 拥有 19 项个体值默认属性与语义角色（`trait.toml` 的 `attr` 是 canonical 映射）；mod 不重定义个体值。
- Modify `docs/trait-system.md`：重写为全量角色表（20 个：19 个体值 + 性取向）、role `attr` canonical 字段、绑定可选覆盖与优先级、默认属性由 trait-system 提供、缺失/钳制/错误语义、Phase 2C 范围说明与测试命令；删除“必须 mod 绑定/未绑定即 null”作为所有角色的唯一规则（保留无 canonical/绑定且无属性时 null）。
- Modify `docs/attributes-system.md`：默认层属性来源补充 trait-system 19 项个体值；绑定系统表中 trait-system 行改为“19 项个体值默认直连，无需 bindings；仅重命名/无 canonical 角色用 bindings”；相关章节交叉链接。
- Modify `docs/bindings.md`：场景 3 改为“trait-system 仅重命名/扩展角色需要 bindings；19 项通用个体值默认直连 canonical 属性”。
- Modify `docs/persona-attributes.md`：顶部注明本文件记录 3 项历史裁定；现已纳入 `docs/individual-value-system.md` 的 19 项通用个体值，属性定义由 h-core 移至 trait-system（display 分组改为「个体值」），h-core 不再重复定义。
- 校验：文档准确对应代码（可核对 Task 1 实现）；运行 `npx vitest run`（相关 trait/persona tests）确认无文档断言类测试失败。

- [ ] **Step 1:** 写/改文档。
- [ ] **Step 2:** 核对关键陈述（属性来源/角色表/绑定语义/缺失语义/旧文档指向）。

---

### Task 3: Mod/插件指南更新 + Catalog 再生 + 全量验证

**Files:**
- Modify `docs/mod-author-guide.md`：将「人设属性（坚定度/道德感/贞操观）」扩展为「个体值属性（19 项，引擎通用）」：列出分类/默认 50/软区间、`base = {...}` 写法、条件路径、负值规则；说明由 trait-system 默认层提供、无需 mod 绑定。
- Modify `docs/mod-file-guide.md`：§7.2 `trait.toml` 增加 `attr` 字段说明、20 个默认角色 id 列表；`bindings.trait-system` 改为可选覆盖。
- Modify `docs/character-schema.md`：§2.5 其他 category 补充 19 项个体值（social/default 50/display_group 个体值）说明或一行引用；默认层来源更新。
- Modify `docs/plugin-author-guide.md`：trait 段更新语义（canonical `attr` fallback、binding override、缺失 null、范围钳制、角色 id 参考手册）。
- Modify `docs/native-entries-catalog.md`：运行 `npm run gen:catalog` 重新生成（3 项人设迁移后属性总数/来源更新）。
- 全量验证：
  - `npm run check:catalog`（确认无重复 ID/悬空引用）
  - `npx vitest run src/plugins/trait-system/trait-system.test.ts src/plugins/trait-system/individual-values.test.ts src/core/binding-resolver.test.ts src/plugins/h-core/persona-attributes.test.ts`
  - `npm run check:api`、`npm run check:boundaries`、`npm run typecheck`、`npm test`
  - 自查 `src/plugins` 非数据代码中无新增中文属性名（`rg -n "观察力|倒错度|羞耻心|..." src/plugins/trait-system --glob '*.ts'` 仅测试夹具/注释允许；实现代码不得有）。
- [ ] **Step 1:** 更新指南与 catalog。
- [ ] **Step 2:** 跑全量验证，修复回归。
- [ ] **Step 3:** 汇报验证结果（失败如实报告）。
