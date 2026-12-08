# 战斗效果实例模型拆分 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `BattleEffectInst` 拆成 `ZoneEffect`（驻留状态）与 `SkillEffectEntry`（相位词条），用单一 `instantiate(entry, overrides)` 完成 spec → 实例的字段拷贝，并合并 `runPhase`/`runPhaseWithOverlay` 与玩家/NPC 行动路径。

**Architecture:** 运行时实例类型与工厂集中到新文件 `src/plugins/combat-base/effect-instance.ts`；`effect-entry.ts` 保持静态定义解析。`ZoneEffect` 只带生命周期字段，`SkillEffectEntry` 只带一次性执行字段，二者共享 `EffectParams`。`getCombatState()` 的输出字段名保持不变，由 `toSnapshot(zone)` 集中投影。

**Tech Stack:** Vue 3 + TypeScript + Vite + Vitest；TOML 数据不变。

## Global Constraints

- 行为逐位不变：现有战斗测试（含数值断言）全部通过；唯一允许的行为差异是 `runPhase` 合并后 overlay 路径统一补 `recalcStats`（已在 spec 中由用户确认）。
- 不重写战斗公式、不改数值平衡、不改 `battle-effects.toml` 数据格式。
- `origin`（skill/passive/talent/system）语义保留，不解析 id 字符串。
- `getCombatState()` 对外形状保持不变（UI 消费）。
- 不跨插件移动共享代码；`combat-wuxia` 直接 import `combat-base` 的边界问题属于工作流 G/E，本计划不处理。
- 每个任务结束必须 `npx vitest run src/plugins/combat-base src/plugins/combat-wuxia` + `npm run typecheck` 通过，再提交。
- 基线（2026-12-09）：combat-base + combat-wuxia 共 6 文件 / 182 用例通过。

## File Structure

| 文件 | 职责 |
|---|---|
| `src/plugins/combat-base/effect-entry.ts` | 静态定义解析（`ResolvedEffect` / `resolveEffectRef` / 参数词汇），**不改职责** |
| `src/plugins/combat-base/effect-instance.ts`（新建） | 运行时实例类型（`EffectParams` / `ZoneEffect` / `SkillEffectEntry`）、`instantiate*` 工厂、`makeZoneEffect`（原始 API 构造）、`toSnapshot`、战斗相位/统计键词汇 |
| `src/plugins/combat-base/effect-instance.test.ts`（新建） | 工厂全字段覆盖 + 快照形状锁定 |
| `src/plugins/combat-base/index.ts` | 战斗管线；删除 `BattleEffectInst` 与四处手工映射，合并重复实现 |
| `docs/combat-system.md` | 同步实例模型说明与权威文件指向 |
| `docs/plugin-author-guide.md` | combat API 段补一行实例类型说明 |

---

### Task 1: 运行时实例类型与工厂

**Files:**
- Create: `src/plugins/combat-base/effect-instance.ts`
- Test: `src/plugins/combat-base/effect-instance.test.ts`
- Modify: `src/plugins/combat-base/index.ts:47-68`（把 `BattleTrigger` / `BATTLE_TRIGGERS` / `CombatStatKey` 移到新文件）

**Interfaces:**
- Consumes: `effect-entry.ts` 的 `ResolvedEffect`、`EffectOrigin`、`EffectValue`、`normalizeValue`、`normalizeDuration`、`displayNameOf`。
- Produces:
  - `EffectParams`、`ZoneEffect`、`SkillEffectEntry`、`PhaseEffect`
  - `instantiate(entry, overrides?)`、`instantiateZone(entry, overrides?)`、`instantiateSkill(entry, overrides?)`
  - `makeZoneEffect(raw)`、`toSnapshot(zone)`
  - `BattleTrigger`、`BATTLE_TRIGGERS`、`CombatStatKey`

- [ ] **Step 1: 写失败的测试**

`src/plugins/combat-base/effect-instance.test.ts`：

```ts
// 单元测试：运行时实例工厂（ZoneEffect / SkillEffectEntry）与快照投影
import { describe, it, expect } from 'vitest'
import {
  instantiate, instantiateSkill, instantiateZone, makeZoneEffect, toSnapshot,
} from './effect-instance'
import type { ResolvedEffect } from './effect-entry'

function makeEntry(overrides: Partial<ResolvedEffect> = {}): ResolvedEffect {
  return {
    id: '流血',
    name: '流血',
    delivery: 'zone',
    target: 'enemy',
    chance: 0.6,
    at: 'on_hit',
    action: 'mount_effect',
    apply: 'mount',
    applyArgs: { element: '火毒' },
    paramLabels: { value: '数值' },
    spec: {
      trigger: 'turn_start',
      action: 'periodic_damage',
      duration: { turns: 3 },
      category: 'debuff',
      merge: 'stack',
      maxStack: 4,
      stacks: 2,
      value: { flat: 2, percent: 0.05 },
      growth: 0.5,
      priority: 3,
      condition: 'target_has_debuff',
      whenSkill: '火毒掌',
      minLevel: 2,
      stat: 'damage_in',
      channel: '最终伤害',
      attr: '气血',
      skill: '反击',
      levelNames: ['轻', '重'],
      uses: 2,
      maxPerAction: 3,
    },
    ...overrides,
  }
}

describe('instantiate', () => {
  it('zone：执行字段与驻留字段全部贯通（漏拷任一字段即红）', () => {
    const z = instantiateZone(makeEntry(), { sourceId: 'src', origin: 'passive', originId: '内功' })
    expect(z).toEqual({
      kind: 'zone',
      id: '流血',
      name: '流血',
      trigger: 'turn_start',
      action: 'periodic_damage',
      target: 'enemy',
      value: { flat: 2, percent: 0.05 },
      growth: 0.5,
      stack: 2,
      maxStack: 4,
      priority: 3,
      category: 'debuff',
      condition: 'target_has_debuff',
      stat: 'damage_in',
      channel: '最终伤害',
      attr: '气血',
      whenSkill: '火毒掌',
      skill: '反击',
      levelNames: ['轻', '重'],
      maxPerAction: 3,
      origin: 'passive',
      originId: '内功',
      sourceId: 'src',
      duration: { turns: 3 },
      remainingTurns: 3,
      usesLeft: 2,
      displayName: '流血 x2',
    })
  })

  it('skill：不携带驻留字段，带 chance/resolved', () => {
    const entry = makeEntry()
    const s = instantiateSkill(entry, {
      id: '火毒掌#流血',
      chance: 0.3,
      trigger: 'on_hit',
      resolved: entry,
      origin: 'skill',
      originId: '火毒掌',
      sourceId: 'p1',
    })
    expect(s.kind).toBe('skill')
    expect(s.id).toBe('火毒掌#流血')
    expect(s.trigger).toBe('on_hit')
    expect(s.chance).toBe(0.3)
    expect(s.resolved).toBe(entry)
    expect(s.stack).toBe(2)
    expect(s.value).toEqual({ flat: 2, percent: 0.05 })
    expect('remainingTurns' in s).toBe(false)
    expect('duration' in s).toBe(false)
    expect('usesLeft' in s).toBe(false)
    expect('displayName' in s).toBe(false)
  })

  it('instantiate 按 delivery 分派，kind 可强制覆盖（zone 条目作为技能词条执行）', () => {
    expect(instantiate(makeEntry()).kind).toBe('zone')
    expect(instantiate(makeEntry(), { kind: 'skill' }).kind).toBe('skill')
    expect(instantiate(makeEntry({ delivery: 'instant' })).kind).toBe('skill')
  })
})

describe('makeZoneEffect', () => {
  it('原始 API 输入补齐驻留默认值（duration=battle / stack=1 / maxStack=99 / origin=system）', () => {
    const z = makeZoneEffect({ id: 'x', action: 'modify_stat', stat: 'crit_rate' })
    expect(z.kind).toBe('zone')
    expect(z.duration).toBe('battle')
    expect(z.remainingTurns).toBe(0)
    expect(z.stack).toBe(1)
    expect(z.maxStack).toBe(99)
    expect(z.usesLeft).toBeNull()
    expect(z.origin).toBe('system')
    expect(z.displayName).toBe('x')
  })
})

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/plugins/combat-base/effect-instance.test.ts`
Expected: FAIL，报错 `Failed to resolve import "./effect-instance"`。

- [ ] **Step 3: 创建 `effect-instance.ts`**

```ts
// 战斗效果的运行时实例：驻留态（ZoneEffect）与词条态（SkillEffectEntry）分开。
// 静态定义解析在 effect-entry.ts；本文件是 spec → 实例的唯一字段拷贝点。
//
// 判据（见 docs/combat-system.md）：
//   · zone    = 真正挂在人身上、进效果区的战斗状态（有生命周期/层数/来源）
//   · instant = 技能词条，每个相位现造现弃（一次性执行参数）

import {
  displayNameOf,
  normalizeDuration,
  normalizeValue,
  type EffectOrigin,
  type EffectValue,
  type ResolvedEffect,
} from './effect-entry'

// ── 战斗相位与统计键词汇（运行时契约；静态条目解析只当字符串）──────────
export type BattleTrigger =
  | 'on_use' | 'turn_start' | 'action_pre' | 'attack_pre' | 'attack_launch'
  | 'hit_roll' | 'attack_miss' | 'on_hit' | 'damage_base' | 'damage_crit'
  | 'damage_output' | 'damage_on_target' | 'damage_mitigate' | 'damage_taken'
  | 'attack_end' | 'action_end' | 'turn_end' | 'death'

export const BATTLE_TRIGGERS: BattleTrigger[] = [
  'on_use', 'turn_start', 'action_pre', 'attack_pre', 'attack_launch', 'hit_roll',
  'attack_miss', 'on_hit', 'damage_base', 'damage_crit', 'damage_output',
  'damage_on_target', 'damage_mitigate', 'damage_taken', 'attack_end',
  'action_end', 'turn_end', 'death',
]

export type CombatStatKey =
  | 'hit_bonus' | 'dodge_bonus' | 'crit_rate' | 'crit_mul'
  | 'damage_out' | 'damage_in' | 'defense_mult'

export type EffectDuration = 'battle' | 'permanent' | { turns: number }

// ── 两类实例共有的执行参数 ──────────────────────────────────────────────
export interface EffectParams {
  id: string
  name?: string
  /** 本条条目自己发生的相位：zone = settle；skill = 发生相位 */
  trigger?: BattleTrigger
  action: string
  /** 作用对象（zone = 挂给谁；skill = 作用谁） */
  target: 'self' | 'enemy'
  value: EffectValue
  growth: number
  /** 当前层数（zone = 驻留层数；skill = 本词条声明层数） */
  stack: number
  maxStack: number
  priority: number
  category: 'buff' | 'debuff' | 'neutral'
  condition?: string
  stat?: CombatStatKey
  channel?: string
  attr?: string
  whenSkill?: string
  skill?: string
  levelNames?: string[]
  maxPerAction?: number
  origin: EffectOrigin
  originId?: string
  sourceId: string
}

/** 驻留态：效果区里的战斗状态（生命周期/层数/来源） */
export interface ZoneEffect extends EffectParams {
  kind: 'zone'
  duration: EffectDuration
  remainingTurns: number
  usesLeft: number | null
  displayName: string
}

/** 词条态：相位里现造现弃的一次性执行参数 */
export interface SkillEffectEntry extends EffectParams {
  kind: 'skill'
  chance: number
  resolved: ResolvedEffect
}

export type PhaseEffect = ZoneEffect | SkillEffectEntry

// ── 工厂 ────────────────────────────────────────────────────────────────

export interface InstantiateOverrides {
  kind?: 'zone' | 'skill'
  id?: string
  trigger?: BattleTrigger
  chance?: number
  value?: EffectValue
  duration?: EffectDuration
  remainingTurns?: number
  stack?: number
  origin?: EffectOrigin
  originId?: string
  sourceId?: string
  resolved?: ResolvedEffect
}

/** spec → 两类实例共有的执行参数（唯一字段拷贝点） */
function baseParams(entry: ResolvedEffect, o: InstantiateOverrides): EffectParams {
  const s = entry.spec
  return {
    id: o.id ?? entry.id,
    name: entry.name,
    trigger: (o.trigger ?? s.trigger) as BattleTrigger | undefined,
    action: s.action,
    target: entry.target,
    value: o.value ?? s.value,
    growth: s.growth,
    stack: o.stack ?? s.stacks,
    maxStack: s.maxStack,
    priority: s.priority,
    category: s.category,
    condition: s.condition,
    stat: s.stat as CombatStatKey | undefined,
    channel: s.channel,
    attr: s.attr,
    whenSkill: s.whenSkill,
    skill: s.skill,
    levelNames: s.levelNames,
    maxPerAction: s.maxPerAction,
    origin: o.origin ?? 'system',
    originId: o.originId,
    sourceId: o.sourceId ?? '',
  }
}

function zoneFrom(params: EffectParams, entry: ResolvedEffect, o: InstantiateOverrides): ZoneEffect {
  const duration = o.duration ?? entry.spec.duration
  return {
    ...params,
    kind: 'zone',
    duration,
    remainingTurns: o.remainingTurns ?? (typeof duration === 'object' ? duration.turns : 0),
    usesLeft: typeof entry.spec.uses === 'number' ? entry.spec.uses : null,
    displayName: displayNameOf(params.name ?? params.id, params.levelNames, params.stack),
  }
}

function skillFrom(params: EffectParams, entry: ResolvedEffect, o: InstantiateOverrides): SkillEffectEntry {
  return {
    ...params,
    kind: 'skill',
    chance: o.chance ?? entry.chance,
    resolved: o.resolved ?? entry,
  }
}

/** 单一工厂：按 overrides.kind（缺省看库条目 delivery）产出对应实例 */
export function instantiate(entry: ResolvedEffect, overrides: InstantiateOverrides = {}): PhaseEffect {
  const kind = overrides.kind ?? (entry.delivery === 'zone' ? 'zone' : 'skill')
  const params = baseParams(entry, overrides)
  return kind === 'zone' ? zoneFrom(params, entry, overrides) : skillFrom(params, entry, overrides)
}

export function instantiateZone(entry: ResolvedEffect, overrides: InstantiateOverrides = {}): ZoneEffect {
  return zoneFrom(baseParams(entry, overrides), entry, overrides)
}

export function instantiateSkill(entry: ResolvedEffect, overrides: InstantiateOverrides = {}): SkillEffectEntry {
  return skillFrom(baseParams(entry, overrides), entry, overrides)
}

/**
 * 原始字段 → ZoneEffect（`combat.addZoneEffect` 的公共 API 入口）。
 * 只做归一化与默认值，不做库条目解析；spec 路径一律走 instantiate。
 */
export function makeZoneEffect(raw: any): ZoneEffect {
  const duration = normalizeDuration(raw.duration ?? 'battle', 'zone')
  const stack = typeof raw.stack === 'number' && Number.isFinite(raw.stack)
    ? raw.stack
    : (typeof raw.stacks === 'number' ? raw.stacks : 1)
  const effect: ZoneEffect = {
    kind: 'zone',
    id: raw.id,
    name: raw.name,
    trigger: raw.trigger as BattleTrigger | undefined,
    action: raw.action,
    target: raw.target ?? 'self',
    value: normalizeValue(raw.value),
    growth: typeof raw.growth === 'number' && Number.isFinite(raw.growth) ? raw.growth : 0,
    stack,
    maxStack: typeof raw.maxStack === 'number' && Number.isFinite(raw.maxStack)
      ? raw.maxStack
      : (typeof raw.max_stack === 'number' && Number.isFinite(raw.max_stack) ? raw.max_stack : 99),
    priority: typeof raw.priority === 'number' ? raw.priority : 0,
    category: raw.category ?? 'neutral',
    condition: raw.condition,
    stat: raw.stat as CombatStatKey | undefined,
    channel: raw.channel,
    attr: typeof raw.attr === 'string' && raw.attr.length > 0 ? raw.attr : undefined,
    whenSkill: raw.when_skill,
    skill: raw.skill,
    levelNames: raw.levelNames,
    maxPerAction: typeof raw.maxPerAction === 'number' ? raw.maxPerAction : 1,
    origin: (raw.origin ?? 'system') as EffectOrigin,
    originId: raw.originId,
    sourceId: raw.sourceId ?? '',
    duration,
    remainingTurns: typeof raw.remainingTurns === 'number'
      ? raw.remainingTurns
      : (typeof duration === 'object' ? duration.turns : 0),
    usesLeft: typeof raw.uses === 'number' ? raw.uses : null,
    displayName: '',
  }
  effect.displayName = displayNameOf(effect.name ?? effect.id, effect.levelNames, effect.stack)
  return effect
}

// ── 对外快照投影（getCombatState 的 effects[] 形状保持不变）──────────────

export interface CombatEffectSnapshot {
  id: string
  name: string
  stack: number
  remainingTurns: number
  category: ZoneEffect['category']
  trigger?: BattleTrigger
  action: string
  stat?: CombatStatKey
  channel?: string
  attr?: string
  value: EffectValue
  growth: number
  usesLeft: number | null
  origin: EffectOrigin
  originId?: string
}

export function toSnapshot(zone: ZoneEffect): CombatEffectSnapshot {
  return {
    id: zone.id,
    name: zone.displayName ?? zone.name ?? zone.id,
    stack: zone.stack,
    remainingTurns: zone.remainingTurns,
    category: zone.category,
    trigger: zone.trigger,
    action: zone.action,
    stat: zone.stat,
    channel: zone.channel,
    attr: zone.attr,
    value: { ...zone.value },
    growth: zone.growth,
    usesLeft: zone.usesLeft,
    origin: zone.origin,
    originId: zone.originId,
  }
}
```

- [ ] **Step 4: 把词汇从 `index.ts` 移到新文件**

删除 `src/plugins/combat-base/index.ts:49-68` 的 `BattleTrigger`、`BATTLE_TRIGGERS`、`CombatStatKey` 定义，改为：

```ts
import type { BattleTrigger, CombatStatKey } from './effect-instance'
```

（`CombatStats` 接口与 `accumulateStat` 继续使用导入的 `CombatStatKey`。）

- [ ] **Step 5: 运行测试与类型检查**

Run: `npx vitest run src/plugins/combat-base/effect-instance.test.ts src/plugins/combat-base`
Expected: 新测试全过，现有 combat-base 测试全过。
Run: `npm run typecheck`
Expected: 通过。

- [ ] **Step 6: 提交**

```bash
git add src/plugins/combat-base/effect-instance.ts src/plugins/combat-base/effect-instance.test.ts src/plugins/combat-base/index.ts
git commit -m "refactor(combat): add runtime effect instances and instantiate factory"
```

---

### Task 2: 合并 `runPhase` / `runPhaseWithOverlay`

**Files:**
- Modify: `src/plugins/combat-base/index.ts:1570,1652,1839-1843,2031-2130`
- Test: `src/plugins/combat-base/combat-base.test.ts`

**Interfaces:**
- Consumes: Task 1 的词汇类型。
- Produces: `runPhase(combat, phase, owner, ctx, overlay?)`；`runPhaseStats` 仍返回本次 overlay。

- [ ] **Step 1: 写失败/回归测试**

在 `combat-base.test.ts` 效果区 describe 内加（沿用文件已有的 `startBattle` / `addEffect` / `playerAct` 辅助）：

```ts
it('uses 到期：带 overlay 的相位执行后条目从效果区移除', async () => {
  await startBattle(() => 0.9)
  await addEffect('player', {
    id: '一次性增益', trigger: 'damage_base', action: 'modify_stat',
    stat: 'damage_out', value: { percent: 0.1 }, uses: 1,
  })
  await playerAct(null)
  const list = (apiSystem.callSync('combat', 'getCombatState').combatants.player.effects as any[])
    .filter(e => e.id === '一次性增益')
  expect(list.length).toBe(0)
})
```

- [ ] **Step 2: 运行测试确认基线（当前应通过，但锁住合并后的行为）**

Run: `npx vitest run src/plugins/combat-base/combat-base.test.ts -t "uses 到期"`
Expected: PASS（现有两条实现都能移除条目；本测试防止合并时回退）。

- [ ] **Step 3: 合并实现**

把 `runPhase`（`:2032-2078`）与 `runPhaseWithOverlay`（`:2087-2130`）替换为单个：

```ts
// 相位（收集效果 + 概率/条件/次数 + 动作分发）
// overlay 存在时：本相位的统计/通道修正写进该叠加包（attack_pre 等）；
// 不存在时：动作照常执行，actCtx.overlay = null（回合级相位）。
async function runPhase(
  combat: CombatScene, phase: BattleTrigger, owner: Combatant, ctx: PhaseCtx, overlay?: StatOverlay,
): Promise<void> {
  if (!currentCombat || combat !== currentCombat) return
  const candidates = collectPhaseEffects(owner, phase, ctx)
  for (const inst of candidates) {
    if (!currentCombat || combat !== currentCombat) break
    if (inst.usesLeft !== null && inst.usesLeft <= 0) continue
    if (inst.chance < 1 && combat.rng() >= inst.chance) continue
    if (inst.condition && !evalBattleCondition(inst.condition, ctx, owner)) continue
    const actCtx: any = {
      combat, job: ctx.job, self: owner,
      target: ctx.job ? combat.combatants.get(ctx.job.target) ?? owner : ctx.defender,
      effect: inst,
      pendingDamage: ctx.pendingDamage,
      overlay: overlay ?? null,
      canceledRef: ctx.canceledRef,
      blockedRef: ctx.blockedRef,
      // 通道包：插件自定义动作（如毒 DoT 的「毒伤害」减免）需要读修正
      channels: {
        self: channelBagOf(owner, ...(overlay ? [overlay] : [])),
        target: channelBagOf(ctx.job ? combat.combatants.get(ctx.job.target) : ctx.defender),
      },
      skillLevel: ctx.skillLevel,
    }
    try {
      const handler = battleActions.get(inst.action)
      if (!handler) {
        errorReporter.reportDedup(`battle-action:${inst.action}`, {
          source: 'combat-base', severity: 'warning',
          message: `战斗动作 '${inst.action}' 未注册，跳过`,
        })
        continue
      }
      await handler(actCtx)
    } catch (err) {
      errorReporter.report({
        source: 'combat-base', severity: 'error',
        message: `战斗效果 '${inst.id}' (${inst.action}) 执行抛错：${err instanceof Error ? err.message : String(err)}`,
      })
    }
    if (ctx.canceledRef?.canceled) break
    if (inst.usesLeft !== null && inst.usesLeft > 0) {
      inst.usesLeft--
      if (inst.usesLeft <= 0) {
        const idx = owner.zone.indexOf(inst)
        if (idx >= 0) owner.zone.splice(idx, 1)
        recalcStats(owner)
      }
    }
  }
}
```

`runPhaseStats` 改为：

```ts
async function runPhaseStats(combat: CombatScene, phase: BattleTrigger, owner: Combatant, ctx: PhaseCtx): Promise<StatOverlay> {
  const overlay = zeroOverlay()
  await runPhase(combat, phase, owner, ctx, overlay)
  return overlay
}
```

并把所有 `runPhaseWithOverlay(...)` 调用点（`:1570`、`:1652`、`:1839`、`:1840`）改成 `runPhase(..., 最后一个 overlay 参数)`，删除 `runPhaseWithOverlay`。

- [ ] **Step 4: 运行测试**

Run: `npx vitest run src/plugins/combat-base src/plugins/combat-wuxia`
Expected: 全部通过（182+ 用例）。
Run: `npm run typecheck`
Expected: 通过。

- [ ] **Step 5: 提交**

```bash
git add src/plugins/combat-base/index.ts src/plugins/combat-base/combat-base.test.ts
git commit -m "refactor(combat): merge runPhase and runPhaseWithOverlay"
```

---

### Task 3: 合并玩家/NPC 行动路径

**Files:**
- Modify: `src/plugins/combat-base/index.ts:1481-1483,1520-1709`
- Test: `src/plugins/combat-base/combat-base.test.ts`

**Interfaces:**
- Consumes: `runPhase`（Task 2）。
- Produces:
  - `ActionChoice = { type:'flee' } | { type:'attack'; targetId } | { type:'skill'; skillId: string|null; targetId }`
  - `ActionOutcome = 'acted' | 'blocked' | 'retry' | 'fled'`
  - `performAction(actorId, choice, opts?)`
  - `executePlayerAction` / `npcAutoAction` 退化为薄包装。

- [ ] **Step 1: 写回归测试**

在 `combat-base.test.ts` 的回合/行动 describe 内加：

```ts
it('玩家与 NPC 走同一行动主体：两者都发 combat:turn', async () => {
  await startBattle(() => 0.9)
  const turns: any[] = []
  const h = (p: any) => { turns.push(p) }
  eventBus.on('combat:turn', h)
  await playerAct(null)
  eventBus.off('combat:turn', h)
  expect(turns.some(t => t.actor === 'player')).toBe(true)
  expect(turns.some(t => t.actor === 'enemy')).toBe(true)
})
```

- [ ] **Step 2: 运行确认基线**

Run: `npx vitest run src/plugins/combat-base/combat-base.test.ts -t "同一行动主体"`
Expected: PASS（现有实现已发事件；本测试锁定合并后不变）。

- [ ] **Step 3: 实现 `performAction` 并改写两个包装**

用下面的代码替换 `executePlayerAction`（`:1523-1623`）与 `npcAutoAction`（`:1626-1689`）：

```ts
type ActionChoice =
  | { type: 'flee' }
  | { type: 'attack'; targetId: string }
  | { type: 'skill'; skillId: string | null; targetId: string }

type ActionOutcome = 'acted' | 'blocked' | 'retry' | 'fled'

interface PerformOptions {
  /** 玩家路径把选择的目标写回 combat.target（NPC 随机目标不写） */
  setTarget?: boolean
  /** NPC 路径在默认攻击时补一条日志（玩家路径不补） */
  announceDefaultAttack?: boolean
  /** combat:turn 的 action 归类沿用各自旧口径 */
  npcEventStyle?: boolean
}

// 行动主体：玩家与 NPC 共用（action_pre → 扣费 → on_use → 攻击 → 事件 → 胜负）
// 返回结果由调用方决定是否 advanceTurn（玩家命令与 nextTurn 的推进时机不同）。
async function performAction(
  actorId: string, choice: ActionChoice, opts: PerformOptions = {},
): Promise<ActionOutcome> {
  if (!currentCombat) return 'retry'
  const combat = currentCombat
  const actor = combat.combatants.get(actorId)
  if (!actor || actor.dead) return 'retry'

  if (choice.type === 'flee') {
    await endCombat('', 'fled')
    return 'fled'
  }

  const targetId = choice.targetId
  if (!targetId || !combat.combatants.has(targetId)) {
    narrativeLog.write('没有攻击目标。', 'combat', 'combat-base')
    return 'retry'
  }
  if (opts.setTarget) combat.target = targetId

  const skillId = choice.type === 'skill' ? choice.skillId : null
  const skillDef = skillId ? modLoader.getMod()?.abilities?.[skillId] : null
  if (skillId && !skillDef) {
    errorReporter.reportDedup(`combat-skill:${skillId}`, {
      source: 'combat-base', severity: 'warning',
      message: `技能 '${skillId}' 不存在，行动被拒绝`,
    })
    return 'retry'
  }
  const cost = resolveSkillCost(actorId, skillId, skillDef)
  if (actor.mp < cost) {
    narrativeLog.write(
      `${getCharName(actorId)} 内力不足，无法使用 ${skillDef?.name ?? skillId}（需 ${cost}）`,
      'combat', 'combat-base',
    )
    return 'retry'
  }

  const skillLevel = getSkillLevel(actorId, skillId ?? '')
  const formulaStart = formulaLog.length

  // action_pre：禁技/技能加成（在扣消耗之前；被禁 = 该次行动作废）
  const blockedRef = { blocked: false }
  combat.actionOverlay = zeroOverlay()
  combat.actionOverlayOwner = actorId
  combat.extraAttacksLeft = 1
  await runPhase(combat, 'action_pre', actor, makePhaseCtx(combat, null, actor, combat.combatants.get(targetId) ?? actor, {
    skillDef, skillLevel, blockedRef,
  }), combat.actionOverlay)
  if (!currentCombat) return 'retry'
  if (blockedRef.blocked) return 'blocked'

  if (cost > 0) actor.mp -= cost
  if (skillDef) {
    narrativeLog.write(`${getCharName(actorId)} 使用 ${skillDef.name ?? skillId}！`, 'combat', 'combat-base')
  } else if (opts.announceDefaultAttack) {
    narrativeLog.write(`${getCharName(actorId)} 攻击了 ${getCharName(targetId)}！`, 'combat', 'combat-base')
  }

  const result: any = { damage: 0, hits: 0, crits: 0 }
  // on_use 效果（蓄势类：蛤蟆功）
  await runPhase(combat, 'on_use', actor, makePhaseCtx(combat, null, actor, actor, { skillDef, skillLevel }))
  if (!currentCombat) return 'retry'
  combat.depthBudget = MAX_JOB_DEPTH

  // 有 power（或子插件判定为攻击技）= 攻击技；否则 = 增益/架势技（本回合不攻击）
  const isAttack = (await callHookAsync('is_attack_skill', { skill: skillDef }))
    ?? (typeof skillDef?.power === 'number')
  if (skillDef && isAttack) {
    const totals = await battleRunAction(actorId, skillId, targetId, skillLevel)
    result.damage = totals.damage
    result.hits = totals.hits
    result.crits = totals.crits
  } else if (!skillDef) {
    const totals = await battleRunAction(actorId, null, targetId, skillLevel)
    result.damage = totals.damage
    result.hits = totals.hits
    result.crits = totals.crits
  }
  result.formulas = formulaLog.slice(formulaStart)

  // 「这一次真的用了这招」的唯一判定点：内力已扣、on_use 已跑完、行动未作废；命中与否都发
  if (skillId) await emitSkillUsed(actorId, skillId, targetId, result, skillLevel)

  const actionKind = opts.npcEventStyle
    ? (skillDef ? 'skill' : 'attack')
    : (skillId ? (skillDef?.power !== undefined ? 'skill' : 'skill_buff') : 'attack')
  await eventBus.emit('combat:turn', { actor: actorId, action: actionKind, skillId, target: targetId, result })
  await checkBattleEnd()
  return 'acted'
}

// 玩家侧行动（指令/API 入口）：回合校验 + 目标缺省 + 推进时机
async function executePlayerAction(
  actorId: string, options: { type: string; skillId?: string | null; targetId?: string },
): Promise<void> {
  if (!currentCombat) return
  const combat = currentCombat
  const actor = combat.combatants.get(actorId)
  if (!actor || actor.dead) return
  // 必须是当前行动者（玩家或玩家控制的队友）
  if (combat.order[combat.orderIndex] !== actorId) {
    narrativeLog.write(`还没轮到 ${getCharName(actorId)}。`, 'combat', 'combat-base')
    return
  }
  if (options.type === 'flee') {
    await performAction(actorId, { type: 'flee' })
    return
  }
  const targetId = options.targetId ?? combat.target ?? combat.enemies[0] ?? null
  if (!targetId || !combat.combatants.has(targetId)) {
    narrativeLog.write('没有攻击目标。', 'combat', 'combat-base')
    return
  }
  const choice: ActionChoice = options.type === 'skill' || options.skillId
    ? { type: 'skill', skillId: options.skillId ?? null, targetId }
    : { type: 'attack', targetId }
  const outcome = await performAction(actorId, choice, { setTarget: true })
  if (outcome === 'acted' || outcome === 'blocked') await advanceTurn()
}

// NPC 自动行动——MVP 随机选可用主动技能（或默认攻击）打随机敌方
async function npcAutoAction(actorId: string): Promise<void> {
  if (!currentCombat) return
  const combat = currentCombat
  const actor = combat.combatants.get(actorId)
  if (!actor || actor.dead) return
  const aliveTargets = combat.allies.filter(id => {
    const c = combat.combatants.get(id)
    return c && c.hp > 0
  })
  if (aliveTargets.length === 0) return
  const targetId = aliveTargets[Math.floor(combat.rng() * aliveTargets.length)]

  const usable = getUsableSkills(actorId, actor.mp)
  const pick = usable.length > 0 ? usable[Math.floor(combat.rng() * usable.length)] : null
  const skillId = pick?.id ?? null
  await performAction(
    actorId,
    skillId ? { type: 'skill', skillId, targetId } : { type: 'attack', targetId },
    { announceDefaultAttack: true, npcEventStyle: true },
  )
}
```

- [ ] **Step 4: 运行测试**

Run: `npx vitest run src/plugins/combat-base src/plugins/combat-wuxia`
Expected: 全部通过。
Run: `npm run typecheck`
Expected: 通过。

- [ ] **Step 5: 提交**

```bash
git add src/plugins/combat-base/index.ts src/plugins/combat-base/combat-base.test.ts
git commit -m "refactor(combat): unify player and NPC action paths into performAction"
```

---

### Task 4: 效果区迁移到 `ZoneEffect` / `SkillEffectEntry`

**Files:**
- Modify: `src/plugins/combat-base/index.ts`（类型、效果区、挂载、快照、相位收集、handler）
- Test: `src/plugins/combat-base/combat-base.test.ts`（快照形状锁定）

**Interfaces:**
- Consumes: Task 1 的 `instantiate*` / `makeZoneEffect` / `toSnapshot` / 类型；Task 2、3 合并后的单一实现。
- Produces: `Combatant.zone: ZoneEffect[]`；`getCombatState().combatants[id].effects` 字段名与现在完全一致。

- [ ] **Step 1: 加强制失败的形状锁定测试**

在 `combat-base.test.ts` 里加：

```ts
it('getCombatState 的效果区快照字段名稳定（UI 契约）', async () => {
  await startBattle(() => 0.9)
  addEffect('player', { id: '形状探针', action: 'modify_stat', stat: 'damage_out', value: { percent: 0.1 } })
  const inst = (apiSystem.callSync('combat', 'getCombatState').combatants.player.effects as any[])
    .find(e => e.id === '形状探针')
  expect(Object.keys(inst).sort()).toEqual([
    'action', 'attr', 'category', 'channel', 'growth', 'id', 'name',
    'origin', 'originId', 'remainingTurns', 'stack', 'stat', 'trigger',
    'usesLeft', 'value',
  ].sort())
})
```

- [ ] **Step 2: 运行确认基线**

Run: `npx vitest run src/plugins/combat-base/combat-base.test.ts -t "快照字段名稳定"`
Expected: PASS（当前快照已含这些键；不存在的可选键会是 undefined 但 `Object.keys` 仍包含，因为对象字面量显式写了）。

- [ ] **Step 3: 改类型与 import**

- `index.ts` 顶部从 `./effect-instance` 导入：

```ts
import {
  instantiateSkill,
  instantiateZone,
  makeZoneEffect,
  toSnapshot,
  type BattleTrigger,
  type CombatStatKey,
  type EffectParams,
  type PhaseEffect,
  type SkillEffectEntry,
  type ZoneEffect,
} from './effect-instance'
```

- 删除 `BattleEffectInst`（`:80-121`）。
- `Combatant.zone: ZoneEffect[]`。
- 所有 `as BattleEffectInst` 改为 `as EffectParams`；`mount_effect` handler 改为 `as SkillEffectEntry`（它读 `resolved`）。
- `effValue` / `effAmount` 参数改为 `EffectParams`。
- `mountInstance` 返回 `Promise<ZoneEffect | null>`，`const duration: ZoneEffect['duration']`。
- `reportMount(owner, inst: ZoneEffect)`。

- [ ] **Step 4: 用 `instantiateZone` 接管挂载与常驻编译**

`mountInstance` 新建分支（原 `:1339-1365`）整段替换为：

```ts
const inst = instantiateZone(entry, {
  value,
  duration,
  origin,
  originId,
  sourceId: opts.sourceId,
})
owner.zone.push(inst)
recalcStats(owner)
reportMount(owner, inst)
return inst
```

`addResolvedEffect`（原 `:810-841`）替换为：

```ts
addResolvedEffect: (entityId: string, entry: ResolvedEffect, opts?: any): void => {
  const c = currentCombat?.combatants.get(entityId)
  if (!c || !entry) return
  c.zone.push(instantiateZone(entry, {
    id: opts?.id ?? entry.id,
    duration: opts?.duration ?? 'battle',
    origin: (opts?.origin ?? 'system') as EffectOrigin,
    originId: opts?.originId,
    sourceId: entityId,
  }))
  recalcStats(c)
},
```

`addZoneEffect`（原 `:779-784`）替换为：

```ts
addZoneEffect: (entityId: string, partial: any): void => {
  const c = currentCombat?.combatants.get(entityId)
  if (!c) return
  c.zone.push(makeZoneEffect({ ...partial, sourceId: partial.sourceId ?? entityId }))
  recalcStats(c)
},
```

删除本地 `makeInst`（`:1233-1268`）与 `normDuration`（`:1270-1275`）。

- [ ] **Step 5: `collectPhaseEffects` 用 `instantiateSkill`**

- 返回类型改 `PhaseEffect[]`；`const list: ZoneEffect[] = owner.zone.filter(...)`。
- `when_skill` 全部改 `whenSkill`。
- 技能词条那段（原 `:2160-2187`）替换为：

```ts
filtered.push(instantiateSkill(e, {
  id: `${skillId}#${e.id}`,
  trigger: phase,
  chance: e.chance,
  resolved: e,
  origin: 'skill',
  originId: skillId,
  sourceId: owner.entityId,
}))
```

- [ ] **Step 6: 相位循环适配联合类型**

在 `runPhase` 内：

```ts
for (const effect of candidates) {
  ...
  const usesLeft = effect.kind === 'zone'
    ? effect.usesLeft
    : (typeof effect.resolved.spec.uses === 'number' ? effect.resolved.spec.uses : null)
  if (usesLeft !== null && usesLeft <= 0) continue
  const chance = effect.kind === 'skill' ? effect.chance : 1
  if (chance < 1 && combat.rng() >= chance) continue
  if (effect.condition && !evalBattleCondition(effect.condition, ctx, owner)) continue
  // actCtx.effect = effect
  ...
  if (effect.kind === 'zone' && effect.usesLeft !== null && effect.usesLeft > 0) {
    effect.usesLeft--
    if (effect.usesLeft <= 0) {
      const idx = owner.zone.indexOf(effect)
      if (idx >= 0) owner.zone.splice(idx, 1)
      recalcStats(owner)
    }
  }
}
```

- [ ] **Step 7: 快照改用 `toSnapshot`**

`getCombatState` 内 `effects: c.zone.map(z => ({ ... }))`（原 `:748-764`）替换为：

```ts
effects: c.zone.map(toSnapshot),
```

- [ ] **Step 8: 运行测试与类型检查**

Run: `npx vitest run src/plugins/combat-base src/plugins/combat-wuxia`
Expected: 全部通过（快照形状未变，数值断言未变）。
Run: `npm run typecheck`
Expected: 通过。

- [ ] **Step 9: 验证行数指标**

Run: `(Get-Content src/plugins/combat-base/index.ts | Measure-Object -Line).Lines`
Expected: ≤ 1967（原 2267 − 300）。

- [ ] **Step 10: 提交**

```bash
git add src/plugins/combat-base/index.ts src/plugins/combat-base/combat-base.test.ts
git commit -m "refactor(combat): split zone effects from skill effect entries"
```

---

### Task 5: 文档同步与全量验证

**Files:**
- Modify: `docs/combat-system.md:12-13,28-38`
- Modify: `docs/plugin-author-guide.md:405-445`
- Modify: `docs/superpowers/specs/2026-12-08-remaining-structural-work.md`（状态表 A → 已完成）

- [ ] **Step 1: 更新 `docs/combat-system.md`**

- 头部权威文件行补：运行时实例类型与工厂 = `src/plugins/combat-base/effect-instance.ts`。
- 「先分清两个东西」表后加一段：

```md
运行时对应两个类型（`effect-instance.ts`）：**战斗状态** = `ZoneEffect`（带
`duration/remainingTurns/stack/usesLeft/displayName/origin`），**技能词条** = `SkillEffectEntry`
（带 `chance/resolved`，现造现弃）。二者共享 `EffectParams`，由 `instantiate(entry, overrides)`
从库条目 + 引用参数生成，禁止再手写字段映射。`getCombatState().effects[]` 仍是 `ZoneEffect`
的快照投影（字段名不变）。
```

- [ ] **Step 2: 更新 `docs/plugin-author-guide.md`**

combat API 段（`addZoneEffect` 行后）加：

```md
// 运行时实例：src/plugins/combat-base/effect-instance.ts
//   ZoneEffect（效果区状态） / SkillEffectEntry（相位词条）
//   getCombatState().effects[] = toSnapshot(ZoneEffect)，字段名保持稳定
```

- [ ] **Step 3: 全量验证**

Run: `npm run typecheck`
Expected: 通过。
Run: `npm test`
Expected: 全量通过（基线 155 文件 / 2024 用例 + 本计划新增用例）。
Run: `npm run build`
Expected: 通过（不新增 `INEFFECTIVE_DYNAMIC_IMPORT`）。

- [ ] **Step 4: 更新 spec 状态并提交**

把 `docs/superpowers/specs/2026-12-08-remaining-structural-work.md` 状态表中 A 改为「已完成（2026-12-09）」。

```bash
git add docs/combat-system.md docs/plugin-author-guide.md docs/superpowers/specs/2026-12-08-remaining-structural-work.md
git commit -m "docs(combat): document effect instance model"
```

---

## 验收对照

| Spec 验收标准 | 覆盖任务 |
|---|---|
| 类型上不再有同时含驻留态/词条态字段的实例类型 | Task 4 |
| `combat-base/index.ts` 至少减少 300 行 | Task 4 Step 9 |
| 新增 `instantiate` 单元测试（全字段） | Task 1 |
| `runPhase` / `runPhaseWithOverlay` 合并 | Task 2 |
| 玩家/NPC 行动路径合并 | Task 3 |
| `docs/combat-system.md` + `docs/plugin-author-guide.md` 同步 | Task 5 |
| 行为逐位不变（现有战斗测试全绿） | 每个任务的测试步骤 + Task 5 |

## 非目标提醒

- 不处理 `combat-wuxia` → `combat-base` 的直接 import（工作流 G 下沉 mod 层时消除）。
- 不改战斗公式、数值平衡、`battle-effects.toml` 数据格式。
- 不把 `BattleTrigger`/`CombatStatKey` 之外的战斗词汇搬进新文件。
