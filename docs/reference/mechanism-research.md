# 通用机制调研：知识/可见性/自动反应/响应/协议（参考）

> 用途：为 era-engine 的通用自动机制与分层设计提供参考（不针对某一性癖；NTR/暴露/群交/秘密/绯闻共用）。
> 2026-12-16 通过 WebSearch 汇总机制层研究；结构化要点 + 来源见文末。设计决策见 `docs/adr/0047-situation-awareness.md`。

## 一、机制目录（按问题域）

### A. 信息与知识传播

- **逐角色信念库，不是全局真相库**：知识以 `(agent, subject, facet, value, level, basis, source, evidenceRefs, confidence, time)` 表达；事实/真值独立于信念；可衰减、误记、被证词改写（Talk of the Town、Dwarf Fortress、CK3 secrets/hooks）。
- **证据/来源链**：证据记录类型、来源、地点、时间、强度、说话者可信度/亲密度；支持支持/反驳与派生 leverage（已有 evidence-system 方向一致）。
- **部分观察与误认**：facet 级可见性（只看到“和某人在一起”但没看清是谁/只听到声音/误判意图）；候选持有人/错误信念；当前引擎为事件级知情，facet 级是后续升级方向。
- **证词/流言传播**：信息沿社交网络逐人传播，受亲密度/可信度/来源强度影响；复述可强化说话者信念；`share_information` 只是最小实现，缺少证词元数据/衰减/失真。
- **二阶知情/共同知识**：显式两层元信念（“A 知道 B 知道 P”）已覆盖多数保密/欺骗/试探；不建议运行时完整 DEL/高阶递归；公开事件可派生共同知识。
- **秘密/公开度/声誉**：秘密 = 知情分布 + 证据 + 规范 + 受众的函数；公开度/丑闻压力/leverage 只读派生；声誉按信任网络局部传播（非全图同步变量）。
- **玩家知识 vs 角色知识**：叙事/UI 必须分开“玩家知道”与“角色知道”，支撑戏剧反讽、悬疑与提示控制。

### B. 可见性与发现

- 可见性是**客观可观察性 + 逐观察者注意**的函数（距离/视线/遮挡/光线/声音/人群/注意）；不只是“在/不在”“看见/没看见”。
- 发现应按观察者**渐进积累**（awareness/suspicion 0..100 + 阈值滞后 + 衰减），支持部分观察、中途入场片段、认错人；不是单个全局 `discovered` 布尔或一次 roll。
- **线索/破绽**：可观察状态断言（神态、语气、衣物、痕迹、缺席）被观察力察觉；Goffman 的“给出的表达 / 泄漏的表达”适合区分台词/证词与神态/痕迹。
- **见证→报告→权威链**：目击者携带证词去报告/传播，可延迟/拦截/误报（Skyrim/RDR2/DF/Bloodlines 2 等）。
- **公开度/丑闻压力**：由知情者权重、证据强度、传播范围、规范推导，不落库。

### C. 自动反应与摊牌

- 发现只写信念并进入 **pending reaction 待办**；由评价/应对倾向自动选行动（对质、隐瞒、观察、试探、求助、报告、离开、修复、报复、沉默），玩家不需要先点“摊牌”。
- **摊牌/对质是行动事件**，不是发现机制；行动只产生新事实/线索/待办，不直接写目标内心。
- 升级/降温与滞后：反复事件累积成发作/离开，安抚/修复/时间可降温；避免单次判定。
- 结果事实按可见性再进入感知/信念/评价，形成连锁；因果深度/冷却/去重防循环（已有 interaction 方向一致）。

### D. 情绪、唤起与癖好响应

- 同一事件对不同角色产生不同 **appraisal 向量**（威胁/损失、规范冲突、唤起、面子、机会、依恋、能动性、自毁/贬低…）；OCC/Scherer/GAMYGDALA/FAtiMA 等可参考。
- **兴奋-抑制双控**（excitation vs inhibition internal/external）；**想要 ≠ 喜欢**（wanting/liking/satiation）；**嫉妒与 compersion 独立可并存**；羞耻/疼痛/安心/安全/信任分开。
- 偏好是多活动偏好 + 文化/人际/内心脚本 + 经验/阈值，不是标签；同意是独立变量，不由唤起或关系自动推出。
- 安全/修复/事后关怀（aftercare）是状态修复，不是结束清零。

### E. 协议与长期玩法

- 长期玩法 = 可撤回/可重谈协议（agreement + terms/consent）+ 事件/历史/经验 + 响应变化 + 只读派生视图；**不做阶段/进度条**。
- FRIES（自由、可撤回、知情、热情、具体）与 CNM 研究支持明确、可重谈协议、披露、嫉妒沟通；违约拆成结构违反、自愿性、主观感受三件事。
- **报告剧/披露** = 协议化的 testimony 事件（谁、何时、向谁、细节、真实性/框架），不是过场。
- 开发/调教 = 反复事件导致的偏好/阈值/经验/信任变化，可逆、可停滞，带 aftercare；压力时钟是障碍不是关系阶段。
- 内容选择用 storylet/quality 前置条件，允许任意状态组合触发场景。

## 二、通用层 vs 领域层

- **通用层**：事件事实 + 客观可见性；逐角色信念/证据；观察/注意/发现积累；证词/流言/记忆；元知识 helper；评价引擎；行动空间/待办/回环；通用 agreement/consent 记录；storylet/quality；知识检查/解释 trace。
- **领域层**（NTR/亲密情境/暴露/隐奸/群交/调教等）：什么算“亲密/性/出轨/暴露”；规范严重度；agreement terms 解释；评价维度/权重；响应 schema（如双控/嫉妒/compersion）；行动包；视图；偏好/脚本/阈值；报告剧协议；aftercare/安全规则。
- **模组/内容层**：角色、文化/门派规范、具体秘密/绯闻、场景/对话/阈值。
- **core**：事件总线、存档、模板、API、context registry —— 无玩法名词。

## 三、常见反模式

| 反模式 | 替代 |
|---|---|
| 阶段即指令 / 进度条 | 历史/经验/协议/响应 + storylet；摊牌是行动事件 |
| 隐藏 = 布尔 | 逐角色信念 + 证据 + 派生 publicness |
| 发现 = 单次判定 | 逐观察者 awareness 累积 + 阈值滞后 + 衰减 |
| 知识 = 全局变量 | 每角色信念库 + 社会网络传播 |
| 忽略二阶/误认 | 有界两层元信念 + 候选持有人/意图归因 |
| 知道但无自动反应 | pending reaction + 评价/应对倾向 + 行动评分 |
| 玩家知 = 角色知 | 焦点视角裁剪 + 知识差条件 |
| 单轴情绪/唤起 = 同意 | 多维评价；双控；多轴并存；同意独立 |
| 同意 = 一次性开关 | 协议 + 持续合意 + 事件级同意；可撤回/重谈 |
| 线性开发/调教 | 反复事件 + 偏好/阈值/经验 + aftercare；可停滞/回退 |
| 全局即时声誉 | 分布式声誉 + 信任权重 + 范围/衰减 |

## 四、对 era-engine 的启示（当前落地/后续）

- 已保留且方向正确：事实/可见性与实际知情分离；行动不直接写目标知识/关系/服从；`KnowerState` level/basis/source/evidenceRefs；逐角色视角裁剪；只读视图；无 NTR 阶段；agreement/consent 分离。
- 当前落地（ADR-0047）：通用原语（EventFact locationId、proposition meta helper、interaction outcome.reveals）+ 通用编排层 `situation-awareness`（活动源、进入地点观察、知识显示泄漏）+ H 领域源 `h-scene-source`；NTR 收缩为消费方。
- 后续高阶项（未做）：facet 级知识/部分观察/误认；逐观察者 awareness 累积与衰减（取代单次判定/发现度）；证词/流言（可信度/亲密度/衰减/失真）；自动 response 推导；评价/响应多轴（双控/嫉妒-compersion/wanting-liking/aftercare）；协议条款扩展；玩家/角色知识差查询（叙事/UI）；性能 LOD 与知识检查器。

## 五、来源（节选）

**研究/论文**
- Ryan & Mateas (2017), “Simulating Character Knowledge Phenomena in Talk of the Town”, Game AI Pro 3 — https://www.gameaipro.com/GameAIPro3/GameAIPro3_Chapter37_Simulating_Character_Knowledge_Phenomena_in_Talk_of_the_Town.pdf
- Ryan, Summerville, Mateas & Wardrip-Fruin (2015), “Toward Characters Who Observe, Tell, Misremember, and Lie”, AIIDE — https://ojs.aaai.org/index.php/AIIDE/article/download/12825/12672
- McCoy et al. (2013), “Prom Week: Designing past the game/story dilemma”, FDG — http://www.fdg2013.org/program/papers/paper13_mccoy_etal.pdf
- Internet Encyclopedia of Philosophy, “Dynamic Epistemic Logic” — https://iep.utm.edu/dynamic-epistemic-logic/
- Wellnitz & Martens (2020), “Towards Managing Epistemic Complexity in Narrative Games” — https://ceur-ws.org/Vol-2862/paper17.pdf
- Papangelis et al., “Dynamic Epistemic Logic in Game Design”, AIIDE 2017 — https://ojs.aaai.org/index.php/AIIDE/article/view/12965
- Sellers (2008), “Otello: A Next-Generation Reputation System…” — https://ojs.aaai.org/index.php/AIIDE/article/view/18688
- de Weerd, Verbrugge & Verheij (2013), “How much does it help to know what she knows you know?”, Artificial Intelligence — https://doi.org/10.1016/j.artint.2013.05.004
- Popescu et al. (2014), “GAMYGDALA: An Emotion Engine for Games”, IEEE T-AFFC — https://doi.org/10.1109/T-AFFC.2013.24
- Gebhard (2005), “ALMA: A Layered Model of Affect”, AAMAS — https://doi.org/10.1145/1082473.1082478
- Scherer (2009), “The dynamic architecture of emotion…”, Cognition & Emotion — https://doi.org/10.1080/02699930902928969
- Kinsey Institute, “The Dual Control Model” — https://kinseyinstitute.org/research/dual-control-model.html
- Berridge & Robinson (2016), “Liking, wanting, and the incentive-sensitization theory of addiction” — https://pmc.ncbi.nlm.nih.gov/articles/PMC5171207/
- Flicker, Vaughan & Meyers (2021), “Feeling Good About Your Partners’ Relationships: Compersion in CNM Relationships” — https://doi.org/10.1007/s10508-021-01985-y
- Balzarini et al. (2021), “Compersion: When Jealousy-Inducing Situations Don’t (Just) Induce Jealousy” — https://doi.org/10.1007/s10508-020-01853-1
- Lehmiller (2020), “Fantasies about Consensual Nonmonogamy…” — https://doi.org/10.1007/s10508-020-01788-7
- Parchev (2025), “BDSM and the Complexity of Consent”, Sexes — https://doi.org/10.3390/sexes6010004
- Goffman (1959), The Presentation of Self in Everyday Life（前台/后台；给出的表达/泄漏的表达）

**游戏设计/行业**
- Crusader Kings III Wiki, “Hooks / Schemes / Secrets” — https://ck3.paradoxwikis.com/Hooks
- Bloodlines 2 Dev Diary #26 — https://www.paradoxinteractive.com/games/vampire-the-masquerade-bloodlines-2/news/dev-diary-the-masquerade-of-seattle
- Game Developer, “Bringing Balance to Stealth AI in Splinter Cell: Blacklist” — https://www.gamedeveloper.com/design/bringing-balance-to-stealth-ai-in-splinter-cell-blacklist
- Blades in the Dark, “Progress Clocks” — https://bladesinthedark.com/progress-clocks
- Emily Short, “Beyond Branching…” — https://emshort.blog/2016/04/12/beyond-branching-quality-based-and-salience-based-narrative-structures/
- Emily Short, “Storylets: You Want Them” — https://emshort.blog/2019/11/29/storylets-you-want-them/
- Dwarf Fortress Wiki, “Justice / Rumor” — https://dwarffortresswiki.org/Justice
- RimWorld Wiki, “Social” — https://rimworldwiki.com/wiki/Social
- Planned Parenthood, “Sexual Consent”（FRIES 框架） — https://www.plannedparenthood.org/learn/relationships/sexual-consent
