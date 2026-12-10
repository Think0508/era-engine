// status-effects 定义加载与校验（owner: status-system）。
// 2026-12-10 从 src/core/mod-loader.test.ts 迁出：定义 schema/loader/validator 已归本插件，
// 测试也必须走真实管线（parseModData → runDefinitionLoaders → runPostDefinitionValidators）。
import { beforeEach, describe, expect, it } from 'vitest'
import { parseModData } from '../../core/mod-parse'
import { errorReporter } from '../../core/error-reporter'
import { runDefinitionLoaders, runPostDefinitionValidators } from '../../core/definition-registry'
import type { LoadedMod } from '../../core/mod-types'
import { onLoad } from './index'
import { getStatusEffects } from './load'
import type { StatusEffectDef } from './types'

const rawTomlMap = import.meta.glob('/mods/test-mod/**/*.toml', {
  import: 'default',
  eager: true,
}) as Record<string, string>

let ownersLoaded = false
function ensureOwnersLoaded(): void {
  if (ownersLoaded) return
  ownersLoaded = true
  onLoad({} as any)
}

/** 用 test-mod 的真实数据 + 覆盖某个文件 → 走完整定义管线并返回 mod。 */
function load(overrides: Record<string, string> = {}): LoadedMod {
  ensureOwnersLoaded()
  const map = { ...rawTomlMap, ...overrides }
  errorReporter.clear()
  const mod = parseModData('test-mod', map)
  runDefinitionLoaders(map, mod, 'test-mod')
  runPostDefinitionValidators(mod, 'test-mod')
  return mod
}

// 注释：测试 TOML 不用 `[status-effects."中文名"]` 表头——属性扫描器会把它当属性索引
// （见 scripts/scan-attr-refs.cjs），改用等价的 inline table 写法。
function statusToml(defs: { id: string; fields: string[] }[]): string {
  return `status-effects = { ${defs.map(d => `"${d.id}" = { ${d.fields.join(', ')} }`).join(', ')} }`
}

/** 按变量 id 取定义（字面量索引会被属性扫描器误判）。 */
function statusDef(id: string): StatusEffectDef | undefined {
  return getStatusEffects()[id]
}

const errors = (): ReturnType<typeof errorReporter.getErrors> =>
  errorReporter.getErrors().filter(e => e.severity === 'error')

beforeEach(() => errorReporter.clear())

describe('status-effects 定义加载与校验', () => {
  // ── 状态定义侧（计划三）：attribute_mods / stack_mods / stack_decay ──────────────
  it('状态定义的 attribute_mods/stack_mods 加载期校验：per_level 报错、未知状态报错', () => {
    load({
      '/mods/test-mod/definitions/status-effects.toml': statusToml([{
        id: '坏状态',
        fields: [
          'name = "坏状态"',
          'description = "x"',
          'category = "debuff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'attribute_mods = [ { attr = "修正测试值", flat = 1, per_level = 2 } ]',
          'stack_mods = [ { status = "不存在的状态", value = -1 } ]',
        ],
      }]),
    })
    expect(errors().some(e => e.message.includes('per_level'))).toBe(true)
    expect(errors().some(e => e.message.includes('不存在的状态'))).toBe(true)
  })

  it('stack_mods.value / stack_decay 非法值 → error；真实夹具零误报（正对照）', () => {
    load({
      '/mods/test-mod/definitions/status-effects.toml': statusToml([{
        id: '坏层数状态',
        fields: [
          'name = "坏层数状态"',
          'description = "x"',
          'category = "debuff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          // 自引用（已定义）→ 只测 value 这一条分支；0 层 = 没写
          'stack_mods = [ { status = "坏层数状态", value = 0 } ]',
          // every = 0 → 永不衰减（等于没写）；amount = -1 → 反向增长
          'stack_decay = { every = 0, amount = -1 }',
        ],
      }]),
    })
    expect(errors().some(e => e.message.includes('坏层数状态') && e.message.includes('非零整数'))).toBe(true)
    expect(errors().some(e => e.message.includes('stack_decay.every'))).toBe(true)
    expect(errors().some(e => e.message.includes('stack_decay.amount'))).toBe(true)

    // 正对照：真实夹具（修正测试护体 → 修正测试层数 的 stack_mods、修正测试层数 的 stack_decay）
    // 是合法声明，加载期不得报任何 error —— 拦住"校验写得太严把所有夹具都判死"这类过报
    load()
    expect(errors().filter(e => e.message.includes('修正测试'))).toEqual([])
  })

  // 2026-09-23 审计 Fix 3：同一声明里同一 attr 出现两条 → registerRuntimeMod 按 (id, attr) 顶替，
  // **只有最后一条生效**（探针：flat 25 + percent 0.5 → 有效值 150，而非装备那样的累加 187.5），
  // 且存活条目还带着被丢弃那条的 strength。一个概念两种结局 → 加载期 error。
  it('状态 attribute_mods 重复属性 → error（静默只留最后一条）', () => {
    load({
      '/mods/test-mod/definitions/status-effects.toml': statusToml([{
        id: '重复修正状态',
        fields: [
          'name = "重复修正状态"',
          'description = "x"',
          'category = "buff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'attribute_mods = [ { attr = "修正测试值", flat = 25 }, { attr = "修正测试值", percent = 0.5 } ]',
        ],
      }]),
    })
    const dup = errors().find(e => e.message.includes('重复修正状态') && e.message.includes('顶替'))
    expect(dup).toBeDefined()
    expect(dup!.message).toContain('修正测试值')
    expect(dup!.suggestion).toContain('flat')          // 建议必须给出口（合并成一条 / 拆两个属性）
    expect(dup!.suggestion).toContain('累加')           // 点明与装备定义的语义差异

    // 正对照①：同一状态里**不同**属性的两条 → 合法，零 error
    load({
      '/mods/test-mod/definitions/status-effects.toml': statusToml([{
        id: '双属性状态',
        fields: [
          'name = "双属性状态"',
          'description = "x"',
          'category = "buff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'attribute_mods = [ { attr = "修正测试值", flat = 25 }, { attr = "attack", flat = 3 } ]',
        ],
      }]),
    })
    expect(errors()).toEqual([])

    // 正对照②：现役夹具（每种状态最多一条/属性）整体零 error
    load()
    expect(errors()).toEqual([])
  })

  // 2026-09-23 审计 Fix 4：规格要求「状态 duration 必须是有限数字（-1 = 永久）」。
  // 判据 = Number.isFinite(duration) && (duration === -1 || duration > 0)：
  // 缺省 → expiresAt = now + undefined = NaN（状态永不到期 + 视图 NaN）；字符串 "360" →
  // 字符串拼接 → 同样永不到期；0/负数（-1 之外）→ 施加即过期。
  it('状态 duration 缺省 / 字符串 / 0 / 非 -1 负数 → error；正数与 -1 零误报', () => {
    const bad = (name: string, line: string | null): void => {
      const fields = [
        `name = "${name}"`,
        'description = "x"',
        'category = "buff"',
        'tick_interval = 0',
        'stackable = false',
        'max_stack = 1',
      ]
      if (line !== null) fields.splice(3, 0, line)   // duration 写在 category 之后（位置不影响校验）
      load({ '/mods/test-mod/definitions/status-effects.toml': statusToml([{ id: name, fields }]) })
    }
    for (const [name, line] of [
      ['缺时长状态', null],
      ['字符串时长状态', 'duration = "360"'],
      ['零时长状态', 'duration = 0'],
      ['负时长状态', 'duration = -5'],
      ['NaN时长状态', 'duration = nan'],
    ] as [string, string | null][]) {
      bad(name, line)
      expect(errors().some(e => e.message.includes(name) && e.message.includes('duration'))).toBe(true)
    }

    // 正对照：正数（真实夹具 120/180/300/360/600）+ 永久 -1 都合法
    load({
      '/mods/test-mod/definitions/status-effects.toml': statusToml([{
        id: '合法永久状态',
        fields: [
          'name = "合法永久状态"',
          'description = "x"',
          'category = "buff"',
          'duration = -1',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
        ],
      }]),
    })
    expect(errors()).toEqual([])
    load()
    expect(errors()).toEqual([])
  })

  // 计划三加固（2026-09-22）：状态钩子改属性 = 写基础值 → 临时加成永久沉淀（探针实证：
  // buff 期间一次 ×2 成长把 +10 烘死，raw 30→40）。on_apply/on_remove 判 error；
  // tick_effects 是**逐次增量**（伤害/回复的本义）→ 刻意放行，见 validateStatusEffects 注释。
  it('on_apply_effects / on_remove_effects 用 modify_attribute 改属性 → error（临时加成永久沉淀）', () => {
    load({
      '/mods/test-mod/definitions/status-effects.toml': statusToml([{
        id: '坏施加状态',
        fields: [
          'name = "坏施加状态"',
          'description = "x"',
          'category = "buff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'on_apply_effects = [ { type = "modify_attribute", params = { attr = "修正测试值", value = 10, target = "self" } } ]',
          'on_remove_effects = [ { type = "modify_attribute", params = { attr = "修正测试值", value = -10, target = "self" } } ]',
        ],
      }]),
    })
    const errs = errors().filter(e => e.source === 'status-system')
    // 两个钩子各自点名（消息含状态名 + 钩子名 + 后果）
    expect(errs.some(e => e.message.includes('坏施加状态') && e.message.includes('on_apply_effects') && e.message.includes('永久污染基础值'))).toBe(true)
    expect(errs.some(e => e.message.includes('坏施加状态') && e.message.includes('on_remove_effects') && e.message.includes('永久污染基础值'))).toBe(true)
    // 建议必须指路：attribute_mods（临时修正）
    expect(errs.some(e => e.message.includes('坏施加状态') && e.suggestion?.includes('attribute_mods'))).toBe(true)
  })

  it('含 permanent = true → 放行（作者显式声明"一次性永久改变"）；permanent = false 仍报', () => {
    load({
      '/mods/test-mod/definitions/status-effects.toml': statusToml([
        {
          id: '合法永久状态',
          fields: [
            'name = "合法永久状态"',
            'description = "x"',
            'category = "debuff"',
            'duration = 60',
            'tick_interval = 0',
            'stackable = false',
            'max_stack = 1',
            // 施加瞬间造成 50 点伤害：有意的一次性永久改变，不是"生效期间的临时加成"
            'on_apply_effects = [ { type = "modify_attribute", params = { attr = "hp", value = -50, permanent = true } } ]',
          ],
        },
        {
          id: '坏非永久状态',
          fields: [
            'name = "坏非永久状态"',
            'description = "x"',
            'category = "buff"',
            'duration = 60',
            'tick_interval = 0',
            'stackable = false',
            'max_stack = 1',
            // permanent = false（或漏写）= 没声明意图 → 默认安全，仍判 error
            'on_apply_effects = [ { type = "modify_attribute", params = { attr = "hp", value = 10, permanent = false } } ]',
          ],
        },
      ]),
    })
    const errs = errors().filter(e => e.source === 'status-system')
    // ① 显式永久意图 → 零 error，且数据真的加载进来了（params 未被吞）
    expect(errs.filter(e => e.message.includes('合法永久状态'))).toEqual([])
    expect(statusDef('合法永久状态')?.on_apply_effects?.[0]?.params?.permanent).toBe(true)
    // ② permanent = false 不等于声明了永久意图 → 仍报，且建议里给出 permanent = true 这条出口
    const bad = errs.filter(e => e.message.includes('坏非永久状态'))
    expect(bad.some(e => e.message.includes('on_apply_effects') && e.message.includes('永久污染基础值'))).toBe(true)
    expect(bad.some(e => e.suggestion?.includes('permanent = true'))).toBe(true)
    expect(bad.some(e => e.suggestion?.includes('attribute_mods'))).toBe(true)
  })

  it('tick_effects 用 modify_attribute **不报**（逐次增量 = 伤害/回复，非临时修正沉淀）', () => {
    load({
      '/mods/test-mod/definitions/status-effects.toml': statusToml([{
        id: '坏tick状态',
        fields: [
          'name = "坏tick状态"',
          'description = "x"',
          'category = "debuff"',
          'duration = 60',
          'tick_interval = 60',
          'stackable = false',
          'max_stack = 1',
          'tick_effects = [ { type = "modify_attribute", params = { attr = "hp", value = -5, target = "self" } } ]',
        ],
      }]),
    })
    expect(errorReporter.getErrors().filter(e => e.message.includes('modify_attribute'))).toEqual([])
    // 现役内容同形（h-core 默认 中毒 / test-mod 中毒 都是 tick_effects + modify_attribute）：
    // 真实夹具整体加载也不得因本规则报一条
    load()
    expect(errorReporter.getErrors().filter(e => e.message.includes('modify_attribute'))).toEqual([])
  })

  it('正对照：只用 attribute_mods 的合法状态 + 现役三个修正测试夹具 → 零 error', () => {
    load({
      '/mods/test-mod/definitions/status-effects.toml': statusToml([{
        id: '合法修正状态',
        fields: [
          'name = "合法修正状态"',
          'description = "x"',
          'category = "buff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'attribute_mods = [ { attr = "修正测试值", flat = 25 } ]',
        ],
      }]),
    })
    expect(errors()).toEqual([])

    // 现役夹具（修正测试状态/护体/层数 = attribute_mods + stack_mods + stack_decay）整体加载零 error
    load()
    expect(errors().filter(e => e.message.includes('修正测试'))).toEqual([])
  })

  // ── 2026-09-22 终审 Fix 2：叠加声明自洽性（stackable = true 与 max_stack <= 1 自相矛盾）──
  it('stackable = true 但 max_stack <= 1 → error（自相矛盾声明；可叠的正对照零 error）', () => {
    load({
      '/mods/test-mod/definitions/status-effects.toml': statusToml([
        {
          id: '坏叠加状态',
          fields: [
            'name = "坏叠加状态"',
            'description = "x"',
            'category = "buff"',
            'duration = 60',
            'tick_interval = 0',
            'stackable = true',
            'max_stack = 1',
          ],
        },
        {
          id: '好叠加状态',
          fields: [
            'name = "好叠加状态"',
            'description = "x"',
            'category = "buff"',
            'duration = 60',
            'tick_interval = 0',
            'stackable = true',
            'max_stack = 3',
          ],
        },
      ]),
    })
    const errs = errors().filter(e => e.source === 'status-system')
    const bad = errs.filter(e => e.message.includes('坏叠加状态'))
    expect(bad.some(e => e.message.includes('max_stack') && e.message.includes('自相矛盾'))).toBe(true)
    expect(bad.some(e => e.suggestion?.includes('max_stack = 3') && e.suggestion?.includes('打到 N'))).toBe(true)
    // 正对照：stackable = true + max_stack = 3（真可叠）不得报错，且两条数据都真的加载进来
    expect(errs.filter(e => e.message.includes('好叠加状态'))).toEqual([])
    expect(statusDef('好叠加状态')?.max_stack).toBe(3)
    // 现役夹具（醉意 = stackable true + max_stack 3）整体加载零 error —— 不误伤真可叠的状态
    load()
    expect(errors()).toEqual([])
  })

  // ── 2026-09-22 终审 Fix 1：D5 拒绝路径静默吞掉 on_apply_effects（加载期 warning 点名陷阱）──
  // 裁定：**不**让拒绝路径跑副作用（D5「什么都不发生」是字面语义），改为把这个陷阱显式化。
  it('有层数概念 + on_apply_effects → warning（含 stack_decay 形态）；无层数概念 → 不报', () => {
    load({
      '/mods/test-mod/definitions/status-effects.toml': statusToml([
        // ① 可叠（isStackable：stackable = true + max_stack > 1）
        {
          id: '层数钩子状态',
          fields: [
            'name = "层数钩子状态"',
            'description = "x"',
            'category = "debuff"',
            'duration = 60',
            'tick_interval = 0',
            'stackable = true',
            'max_stack = 3',
            'on_apply_effects = [ { type = "modify_attribute", params = { attr = "hp", value = -5, permanent = true } } ]',
          ],
        },
        // ② 会衰减（stack_decay）——层数概念的另一条理由
        {
          id: '衰减钩子状态',
          fields: [
            'name = "衰减钩子状态"',
            'description = "x"',
            'category = "debuff"',
            'duration = 600',
            'tick_interval = 0',
            'stackable = false',
            'max_stack = 1',
            'stack_decay = { every = 60, amount = 1 }',
            'on_apply_effects = [ { type = "modify_attribute", params = { attr = "hp", value = -5, permanent = true } } ]',
          ],
        },
        // ③ 无层数概念（不可叠、不衰减）→ 走不到"打不动"分支，不报
        {
          id: '无层数钩子状态',
          fields: [
            'name = "无层数钩子状态"',
            'description = "x"',
            'category = "debuff"',
            'duration = 60',
            'tick_interval = 0',
            'stackable = false',
            'max_stack = 1',
            'on_apply_effects = [ { type = "modify_attribute", params = { attr = "hp", value = -5, permanent = true } } ]',
          ],
        },
      ]),
    })
    const warns = errorReporter.getErrors().filter(e => e.severity === 'warning' && e.message.includes('on_apply_effects'))
    expect(warns).toHaveLength(2)                                  // 恰好两条（③ 不报）
    expect(warns.some(e => e.message.includes('层数钩子状态') && e.message.includes('被拒'))).toBe(true)
    expect(warns.some(e => e.message.includes('衰减钩子状态'))).toBe(true)
    expect(warns.every(e => !e.message.includes('无层数钩子状态'))).toBe(true)
    // 建议必须指路：tick_effects（周期性）或 stack_add（加法恒生效）
    expect(warns.every(e => e.suggestion?.includes('tick_effects') && e.suggestion?.includes('stack_add'))).toBe(true)
    // 三个状态的数据都真的加载进来（warning 不拦加载）
    expect(Object.keys(getStatusEffects())).toEqual(expect.arrayContaining(['层数钩子状态', '衰减钩子状态', '无层数钩子状态']))
    // 现役内容（h-core/test-mod 的状态都没有 on_apply_effects）整体加载零 warning
    load()
    expect(errorReporter.getErrors().filter(e => e.severity === 'warning' && e.message.includes('on_apply_effects'))).toEqual([])
  })

  // 2026-09-22 终审 M-3：`params.permanent === true` 的放行分支此前只被真实数据间接走到
  it('params.permanent = true 的状态钩子 → 零 error（作者显式声明"一次性永久改变"）', () => {
    load({
      '/mods/test-mod/definitions/status-effects.toml': statusToml([{
        id: '永久钩子状态',
        fields: [
          'name = "永久钩子状态"',
          'description = "x"',
          'category = "debuff"',
          'duration = 60',
          'tick_interval = 0',
          'stackable = false',
          'max_stack = 1',
          'on_apply_effects = [ { type = "modify_attribute", params = { attr = "hp", value = -50, permanent = true } } ]',
        ],
      }]),
    })
    expect(errors()).toEqual([])
  })

  // 角色 status_effects 引用校验（原 core validateCharacterContract 的一部分）
  it('角色引用了未定义的状态 → warning', () => {
    load({
      '/mods/test-mod/characters/roster.toml': [
        rawTomlMap['/mods/test-mod/characters/roster.toml'],
        '[[roster]]',
        'id = "bad_status_char"',
        'name = "坏状态角色"',
        'base = { hp = 10 }',
        'status_effects = [{ id = "不存在的状态", remaining_duration = 60 }]',
      ].join('\n'),
    })
    const warns = errorReporter.getErrors().filter(e => e.severity === 'warning')
    expect(warns.some(e => e.message.includes('未定义的状态效果') && e.message.includes('不存在的状态'))).toBe(true)
  })
})
