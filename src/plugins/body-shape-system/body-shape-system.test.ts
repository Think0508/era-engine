// 注释：body-shape-system 单元测试——canonical 胸/臀（围度数值）+ 身高/阴茎/阴道/围度/腿长/四量
// 覆盖（2026-10 阴茎状态模型改版 + 2026-11 ACG canonical 收口 + 2026-11 旧胸/臀档位/天赋删除）：
//   胸/臀：旧 body_shape.胸围/臀围 静态数值链、旧档位/天赋均已删除；
//          canonical = 围度.胸围/臀围 当前值；“大/小”由内容直接用数值区间判断。
//   性别闸：男/未写性别 → 一律跳过（返回 null，零写入）
//   双向 set：setBust/setHip → 写围度当前值 + 发 character:changed
//   阴茎：初始量（定型基准长度/围度 + 系数 + 最大硬度 + 持久度/恢复力）；当前 = 潜在 × 年龄因子；S 派生当前长度/直径/硬度；档位=当前正常最大

import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { entitySystem } from '../../core/entity-system'
import { eventBus } from '../../core/event-bus'
import { commandRegistry } from '../../core/command-registry'
import { apiSystem } from '../../core/api'
import { modLoader } from '../../core/mod-loader'
import { conditionEngine } from '../../core/condition-engine'
import { onLoad as bsOnLoad, onEnable as bsOnEnable } from './index'
import { bodyShapeQuery, getSnapshot } from './query'

const stubCtx: any = { api: apiSystem, events: eventBus, commands: commandRegistry }

let booted = false
async function ensureBoot(): Promise<void> {
  if (booted) return
  booted = true
  await modLoader.loadMod('test-mod')
  bsOnLoad(stubCtx)
  modLoader.applyDefinitionLoaders()
  bsOnEnable(stubCtx)
}

function makeChar(id: string, over: any = {}): void {
  entitySystem.register('character', id, {
    id,
    name: id,
    base: { 性别: 2 },
    talents: {},
    ...over,
  })
}


describe('body-shape-system 身材系统', () => {
  beforeAll(async () => {
    await ensureBoot()
  })

  beforeEach(() => {
    entitySystem.clear()
  })

    // ── 胸/臀：canonical = 围度.胸围/臀围 当前值；无档位/天赋 ──
  it('胸/臀：无围度 → canonical fallback 84/89；旧 body_shape.胸围/臀围 不存在', async () => {
    makeChar('a1')
    const ch = entitySystem.get('character', 'a1') as any
    expect(await bodyShapeQuery.getBust('a1')).toBe(84)
    expect(await bodyShapeQuery.getHip('a1')).toBe(89)
    expect(ch.body_shape?.['胸围']).toBeUndefined()
    expect(ch.body_shape?.['臀围']).toBeUndefined()
    expect(ch.body_shape['围度']['定型基准']['下胸围']).toBe(73.5)
    expect(ch.body_shape['围度']['定型基准']['罩杯差']).toBe(10.5)
  })

  it('getSnapshot 投影：只算请求字段（其余 null），请求字段与全量一致', () => {
    makeChar('snap1')
    const full = getSnapshot('snap1')
    const only = getSnapshot('snap1', { only: ['penisSizeRank'] })
    expect(only?.penisSizeRank).toBe(full?.penisSizeRank)
    expect(only?.height).toBeNull()
    expect(only?.circumference).toBeNull()
    expect(only?.bust).toBeNull()
  })

  it('胸/臀：自定义围度 → canonical 数值（不再有天赋标签）', async () => {
    makeChar('a2', {
      body_shape: {
        围度: { 定型基准: { 下胸围: 73.5, 罩杯差: 21.5, 腰围: 58, 臀围: 92, 大腿围: 48, 臀凸比: 2 } },
      },
    })
    expect(await bodyShapeQuery.getBust('a2')).toBe(95)
    expect(await bodyShapeQuery.getHip('a2')).toBe(92)
    const ch = entitySystem.get('character', 'a2') as any
    expect(ch.body_shape?.['胸围']).toBeUndefined()
  })

  it('胸/臀性别闸：男/未写性别 → null 零写入', async () => {
    makeChar('m1', { base: { 性别: 1 } })
    expect(await bodyShapeQuery.getBust('m1')).toBeNull()
    expect(await bodyShapeQuery.getHip('m1')).toBeNull()
    expect(await bodyShapeQuery.setBust('m1', 120)).toBeNull()
    makeChar('g1', { base: {} })
    expect(await bodyShapeQuery.getHip('g1')).toBeNull()
    const m = entitySystem.get('character', 'm1') as any
    expect(m.body_shape?.['围度']).toBeUndefined()
  })

  it('setBust：写 canonical 当前值（85/120/74）并发 character:changed；无天赋', async () => {
    makeChar('d1')
    let fired = 0
    const handler = () => { fired++ }
    eventBus.on('character:changed', handler)
    try {
      expect(await bodyShapeQuery.setBust('d1', 85)).toBe(85)
      expect(await bodyShapeQuery.getBust('d1')).toBe(85)
      expect(await bodyShapeQuery.setBust('d1', 120)).toBe(120)
      expect(await bodyShapeQuery.getBust('d1')).toBe(120)
      expect(await bodyShapeQuery.setBust('d1', 74)).toBe(74)
      expect(await bodyShapeQuery.getBust('d1')).toBe(74)
      expect(fired).toBe(3)
    } finally {
      eventBus.off('character:changed', handler)
    }
  })

  it('setHip：写 canonical 当前值（95/75）；无天赋', async () => {
    makeChar('i1')
    expect(await bodyShapeQuery.setHip('i1', 95)).toBe(95)
    expect(await bodyShapeQuery.getHip('i1')).toBe(95)
    expect(await bodyShapeQuery.setHip('i1', 75)).toBe(75)
    expect(await bodyShapeQuery.getHip('i1')).toBe(75)
  })
// ── 身高维度（定型基准 + 当前/阶段；档位纯派生标签，不写天赋）──
  it('身高：懒物化默认定型基准 158.5 + 当前 158.5 + 小车档，且不写任何天赋', async () => {
    makeChar('h1')
    let ch = entitySystem.get('character', 'h1') as any
    expect(ch.body_shape?.['定型基准身高']).toBeUndefined()
    expect(await bodyShapeQuery.getHeight('h1')).toBe(158.5)
    ch = entitySystem.get('character', 'h1') as any
    expect(ch.body_shape['定型基准身高']).toBe(158.5)
    expect(ch.body_shape?.['身高']).toBeUndefined()   // 当前身高是派生值，不存储
    expect(await bodyShapeQuery.getHeightTier('h1')).toBe('小车')
    // 身高不落天赋：小车/标准/大车（身高档标签）不得出现在 talents
  })

  it('身高边界：159→小车 / 160→标准 / 174→标准 / 175→大车 / 999→大车', async () => {
    makeChar('h2')
    for (const [cm, tier] of [[159, '小车'], [160, '标准'], [174, '标准'], [175, '大车'], [999, '大车']] as const) {
      await bodyShapeQuery.setHeight('h2', cm)
      expect(await bodyShapeQuery.getHeightTier('h2')).toBe(tier)
    }
  })

  it('身高性别分派：男性 → 男性 runtime 169.5（懒物化）', async () => {
    makeChar('h3', { base: { 性别: 1 } })
    expect(await bodyShapeQuery.getHeight('h3')).toBe(169.5)
    expect((entitySystem.get('character', 'h3') as any).body_shape?.['定型基准身高']).toBe(169.5)
  })

  it('身高 set 发 character:changed', async () => {
    makeChar('h4')
    let fired = 0
    const handler = () => { fired++ }
    eventBus.on('character:changed', handler)
    try {
      await bodyShapeQuery.setHeight('h4', 170)
      expect(fired).toBe(1)
    } finally {
      eventBus.off('character:changed', handler)
    }
  })

  it('身高：锚点 14 在 14 岁精确；16 岁相对成长与参考角色一致', async () => {
    makeChar('h_ref14', { base: { 性别: 2, 年龄: 14 }, body_shape: { 定型基准身高: 155 } })
    makeChar('h_ref16', { base: { 性别: 2, 年龄: 16 }, body_shape: { 定型基准身高: 155 } })
    makeChar('h_anchor', { base: { 性别: 2, 年龄: 16 }, body_shape: { 定型年龄: 14, 定型基准身高: 155 } })
    makeChar('h_exact', { base: { 性别: 2, 年龄: 14 }, body_shape: { 定型年龄: 14, 定型基准身高: 155 } })

    const ref14 = await bodyShapeQuery.getHeightMetrics('h_ref14')
    const ref16 = await bodyShapeQuery.getHeightMetrics('h_ref16')
    const anchored = await bodyShapeQuery.getHeightMetrics('h_anchor')

    expect((await bodyShapeQuery.getHeightMetrics('h_exact')).当前身高).toBeCloseTo(155, 6)
    expect(anchored.成长因子).toBeCloseTo(ref16.成长因子 / ref14.成长因子, 6)
    expect(anchored.当前身高).toBeCloseTo(155 * ref16.当前身高 / ref14.当前身高, 6)
  })

  it('定型锚点：体重/体脂/肩宽/腿长在锚点年龄精确', async () => {
    makeChar('w_a', { base: { 性别: 2, 年龄: 14 }, body_shape: { 定型年龄: 14, 定型基准体重: 45 } })
    makeChar('bf_a', { base: { 性别: 2, 年龄: 14 }, body_shape: { 定型年龄: 14, 定型基准体脂率: 22 } })
    makeChar('s_a', { base: { 性别: 2, 年龄: 14 }, body_shape: { 定型年龄: 14, 定型基准肩宽: 35 } })
    makeChar('l_a', { base: { 性别: 2, 年龄: 14 }, body_shape: { 定型年龄: 14, 定型基准腿长: 70 } })

    expect((await bodyShapeQuery.getWeightMetrics('w_a')).当前体重).toBeCloseTo(45, 6)
    expect((await bodyShapeQuery.getBodyFatMetrics('bf_a')).当前体脂率).toBeCloseTo(22, 6)
    expect((await bodyShapeQuery.getShoulderMetrics('s_a')).当前肩宽).toBeCloseTo(35, 6)
    expect((await bodyShapeQuery.getLegLengthMetrics('l_a')).当前腿长).toBeCloseTo(70, 6)
  })

  it('阴茎：锚点 11 时当前 = 快照，jj 档位与成人同源', async () => {
    const authored = { 定型基准长度: 15, 定型基准围度: 11, 长度膨胀系数: 1.6, 围度膨胀系数: 1.3, 最大硬度: 900 }
    makeChar('p_a', { base: { 性别: 1, 年龄: 11 }, body_shape: { 定型年龄: 11, 阴茎: authored } })
    makeChar('p_ref', { base: { 性别: 1, 年龄: 18 }, body_shape: { 阴茎: authored } })

    const m = await bodyShapeQuery.getPenisMetrics('p_a')
    expect(m.常态勃起长度).toBeCloseTo(15, 6)
    expect(m.成长因子长度).toBe(1)
    expect(await bodyShapeQuery.getPenisSizeRank('p_a')).toBe(await bodyShapeQuery.getPenisSizeRank('p_ref'))
  })

  it('jj 档位与 metrics 一致：定格角色等于成人参考', async () => {
    const authored = { 定型基准长度: 15, 定型基准围度: 11, 长度膨胀系数: 1.6, 围度膨胀系数: 1.3, 最大硬度: 900 }
    makeChar('p_frozen', { base: { 性别: 1, 年龄: 16 }, body_shape: { 定型年龄: 14, 成长模式: '定格', 阴茎: authored } })
    makeChar('p_adult', { base: { 性别: 1, 年龄: 18 }, body_shape: { 阴茎: authored } })
    expect(await bodyShapeQuery.getPenisSizeRank('p_frozen')).toBe(await bodyShapeQuery.getPenisSizeRank('p_adult'))
  })

  it('阴道：锚点 10 时静息 = 快照', async () => {
    makeChar('v_a', {
      base: { 性别: 2, 年龄: 10 },
      body_shape: { 定型年龄: 10, 阴道: { 定型基准静息深度: 6, 定型基准静息腔径: 2.5 } },
    })
    const m = await bodyShapeQuery.getVaginaMetrics('v_a')
    expect(m.当前静息深度).toBeCloseTo(6, 6)
    expect(m.当前静息腔径).toBeCloseTo(2.5, 6)
  })

  // ── hgt_N 前提（复刻 jj_0~3：查 actor=sourceId 的身高档 rank）──
  it('hgt_N 前提：0=小车 / 1=标准 / 2=大车', async () => {
    makeChar('ha', { body_shape: { 定型基准身高: 150 } })   // 小车
    makeChar('hb', { body_shape: { 定型基准身高: 168 } })   // 标准
    makeChar('hc', { body_shape: { 定型基准身高: 190 } })   // 大车
    const mkCtx = (id: string) => ({ player: null, location: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 }, selectedCharacterId: id, sourceId: id } as any)
    for (let n = 0; n <= 2; n++) {
      expect(conditionEngine.getPremiseValue(`hgt_${n}`, mkCtx('ha'))).toBe(n === 0)
      expect(conditionEngine.getPremiseValue(`hgt_${n}`, mkCtx('hb'))).toBe(n === 1)
      expect(conditionEngine.getPremiseValue(`hgt_${n}`, mkCtx('hc'))).toBe(n === 2)
    }
  })

  // ── 条件代理域 body_shape.*（canonical 胸/臀；读时物化围度 fallback）──
  it('代理域：body_shape.selected.胸围/臀围 读 canonical（无围度 → 84/89）', async () => {
    makeChar('pa')
    const ctx = { player: null, location: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 }, selectedCharacterId: 'pa', getEntity: () => null } as any
    expect(conditionEngine.evaluate('body_shape.selected.胸围 >= 80', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.臀围 >= 80', ctx)).toBe(true)
    const ch = entitySystem.get('character', 'pa') as any
    expect(ch.body_shape?.['胸围']).toBeUndefined()
    expect(ch.body_shape['围度']['定型基准']['下胸围']).toBe(73.5)
  })

  it('代理域：body_shape.{id}.臀围 / .身高 也读 canonical', async () => {
    makeChar('pb')
    const ctx = { player: null, location: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 }, getEntity: () => null } as any
    expect(conditionEngine.evaluate('body_shape.pb.臀围 >= 80', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.pb.身高 < 200', ctx)).toBe(true)   // 默认158.5
  })

  it('代理域：性别闸一致（男 → undefined → 条件假）', async () => {
    makeChar('pc', { base: { 性别: 1 }, talents: { 巨乳: 1 } })
    const ctx = { player: null, location: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 }, selectedCharacterId: 'pc', getEntity: () => null } as any
    expect(conditionEngine.evaluate('body_shape.selected.胸围 >= 90', ctx)).toBe(false)
  })

  // ── 阴茎（初始量 + 年龄因子；当前 = 潜在 × 因子；S 派生）──
  it('阴茎：性别闸（女）→ null 且零写入', async () => {
    makeChar('jf')   // 女
    expect(await bodyShapeQuery.getPenisMetrics('jf')).toBeNull()
    expect(await bodyShapeQuery.resolvePenis('jf')).toBeNull()
    expect((entitySystem.get('character', 'jf') as any).body_shape?.['阴茎']).toBeUndefined()
  })

  it('阴茎：男懒物化 → fallback 初始量 + 正常最大档 + rank API（无随机、无镜像）', async () => {
    makeChar('jm', { base: { 性别: 1 } })
    const m = await bodyShapeQuery.getPenisMetrics('jm')
    expect(m.定型基准长度).toBe(11)
    expect(m.定型基准围度).toBe(11)
    expect(m.定型基准直径).toBeCloseTo(11 / Math.PI, 6)
    expect(m.常态勃起长度).toBe(11)
    expect(m.常态勃起围度).toBe(11)
    expect(m.常态勃起直径).toBeCloseTo(11 / Math.PI, 6)
    expect(m.年龄).toBeNull()
    expect(m.阶段).toBe('成人')
    expect(m.是否成年).toBe(true)
    expect(m.成长因子长度).toBe(1)
    expect(m.成长因子围度).toBe(1)
    expect(m.疲软长度).toBeCloseTo(11 / 1.48205, 4)
    expect(m.正常最大长度).toBeCloseTo(11 * 1.5 / 1.48205, 4)
    expect(m.档名).toBe('普通')
    expect(m.基准档名).toBe('普通')
    const ch = entitySystem.get('character', 'jm') as any
    expect(await bodyShapeQuery.getPenisSizeRank('jm')).toBe(1)
    expect(Object.prototype.hasOwnProperty.call(ch.base, '阴茎大小')).toBe(false)   // 镜像已删除
    expect(ch.talents?.['普通']).toBeUndefined()   // 纯派生标签
    // 重复读稳定（不是随机掷档）
    const m2 = await bodyShapeQuery.getPenisMetrics('jm')
    expect(m2.正常最大长度).toBe(m.正常最大长度)
  })

  it('阴茎：setPenisBase 作者初始量被采用（直径入参 ×π 存围度）+ rank + 事件', async () => {
    makeChar('jb', { base: { 性别: 1 } })
    let fired = 0
    const handler = () => { fired++ }
    eventBus.on('character:changed', handler)
    let m: any
    try {
      m = await bodyShapeQuery.setPenisBase('jb', {
        定型基准长度: 15, 定型基准直径: 3.5,
        长度膨胀系数: 1.64, 围度膨胀系数: 1.35, 最大硬度: 900,
      })
    } finally {
      eventBus.off('character:changed', handler)
    }
    expect(m.定型基准长度).toBe(15)
    expect(m.定型基准直径).toBeCloseTo(3.5, 6)
    expect(m.年龄).toBeNull()
    expect(m.常态勃起长度).toBe(15)
    expect(m.常态勃起围度).toBeCloseTo(3.5 * Math.PI, 6)
    expect(m.常态勃起直径).toBeCloseTo(3.5, 6)
    expect(m.正常最大长度).toBeCloseTo(15.214, 2)
    expect(m.正常最大直径).toBeCloseTo(3.570, 2)
    expect(m.档名).toBe('粗大')
    expect(m.基准档名).toBe('粗大')
    expect(m.当前硬度).toBe(0)   // S 缺省 0
    expect(fired).toBe(1)
    expect(await bodyShapeQuery.getPenisSizeRank('jb')).toBe(2)
    expect(Object.prototype.hasOwnProperty.call((entitySystem.get('character', 'jb') as any).base, '阴茎大小')).toBe(false)
  })

  it('阴茎：setRelativeHardness 改当前长度/直径/硬度、档不变、发专用事件（不发 character:changed）', async () => {
    makeChar('je', { base: { 性别: 1 } })
    await bodyShapeQuery.setPenisBase('je', {
      定型基准长度: 15, 定型基准直径: 3.5,
      长度膨胀系数: 1.64, 围度膨胀系数: 1.35, 最大硬度: 900,
    })
    let stateEvt: any = null
    let cc = 0
    const h1 = (p: any) => { stateEvt = p }
    const h2 = () => { cc++ }
    eventBus.on('body-shape:relative_hardness_changed', h1)
    eventBus.on('character:changed', h2)
    let s: any
    try {
      s = await bodyShapeQuery.setRelativeHardness('je', 83)
    } finally {
      eventBus.off('body-shape:relative_hardness_changed', h1)
      eventBus.off('character:changed', h2)
    }
    expect(s).toBe(83)
    expect(cc).toBe(0)                    // S 变化不发 character:changed
    const m = await bodyShapeQuery.getPenisMetrics('je')
    expect(m.相对硬度).toBe(83)
    expect(m.当前长度).toBeCloseTo(15, 6)
    expect(m.当前直径).toBeCloseTo(3.5, 6)
    expect(m.当前硬度).toBeCloseTo(900 * 0.83, 6)
    expect(m.档名).toBe('粗大')           // 档不随 S 变
    expect(stateEvt.id).toBe('je')
    expect(stateEvt.当前长度).toBeCloseTo(15, 6)
  })

  it('阴茎：S=91/100 派生（正常最大 ×1.2 / 围度 ×1.1；硬度线性）', async () => {
    makeChar('js', { base: { 性别: 1 } })
    await bodyShapeQuery.setPenisBase('js', {
      定型基准长度: 15, 定型基准直径: 3.5,
      长度膨胀系数: 1.64, 围度膨胀系数: 1.35, 最大硬度: 900,
    })
    await bodyShapeQuery.setRelativeHardness('js', 91)
    const m91 = await bodyShapeQuery.getPenisMetrics('js')
    expect(m91.当前长度).toBeCloseTo(15.214, 2)
    expect(m91.当前硬度).toBeCloseTo(900 * 0.91, 6)
    await bodyShapeQuery.setRelativeHardness('js', 100)
    const m100 = await bodyShapeQuery.getPenisMetrics('js')
    expect(m100.当前长度).toBeCloseTo(15.214 * 1.2, 2)
    expect(m100.当前直径).toBeCloseTo(3.570 * 1.1, 2)
    expect(m100.当前硬度).toBeCloseTo(900, 6)
  })

  it('持久度/恢复力：authored 生效、缺省 fallback 50、越界回退', async () => {
    makeChar('pt1', { base: { 性别: 1 }, body_shape: { 阴茎: { 持久度: 70, 恢复力: 30 } } })
    const m = await bodyShapeQuery.getPenisMetrics('pt1')
    expect(m?.持久度).toBe(70)
    expect(m?.恢复力).toBe(30)

    makeChar('pt2', { base: { 性别: 1 }, body_shape: { 阴茎: {} } })
    const f = await bodyShapeQuery.getPenisMetrics('pt2')
    expect(f?.持久度).toBe(50)
    expect(f?.恢复力).toBe(50)

    makeChar('pt3', { base: { 性别: 1 }, body_shape: { 阴茎: { 持久度: 150, 恢复力: -1 } } })
    const bad = await bodyShapeQuery.getPenisMetrics('pt3')
    expect(bad?.持久度).toBe(50)
    expect(bad?.恢复力).toBe(50)
  })

  it('持久度/恢复力：不随年龄成长（儿童与成人同值）', async () => {
    makeChar('pga', { base: { 性别: 1, 年龄: 6 }, body_shape: { 阴茎: { 持久度: 70, 恢复力: 30 } } })
    makeChar('pgb', { base: { 性别: 1, 年龄: 18 }, body_shape: { 阴茎: { 持久度: 70, 恢复力: 30 } } })
    const a = await bodyShapeQuery.getPenisMetrics('pga')
    const b = await bodyShapeQuery.getPenisMetrics('pgb')
    expect(a?.持久度).toBe(70)
    expect(a?.持久度).toBe(b?.持久度)
    expect(a?.恢复力).toBe(b?.恢复力)
  })

  it('持久度/恢复力：条件路径可读（男真/女假），fallback 50', async () => {
    makeChar('ptc', { base: { 性别: 1 }, body_shape: { 阴茎: { 持久度: 70, 恢复力: 30 } } })
    const ctx = { player: null, location: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 }, selectedCharacterId: 'ptc', getEntity: () => null } as any
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.持久度 == 70', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.恢复力 == 30', ctx)).toBe(true)

    makeChar('ptd', { base: { 性别: 1 } })
    const ctx2 = { ...ctx, selectedCharacterId: 'ptd' }
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.持久度 == 50', ctx2)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.恢复力 == 50', ctx2)).toBe(true)

    makeChar('pte')   // 女
    const ctx3 = { ...ctx, selectedCharacterId: 'pte' }
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.持久度 > 0', ctx3)).toBe(false)
  })

  it('相对硬度是唯一字段：旧 性兴奋度 不再存在于 metrics', async () => {
    makeChar('jr', { base: { 性别: 1, 年龄: 18 }, body_shape: { 阴茎: { 定型基准长度: 15, 定型基准围度: 11, 长度膨胀系数: 1.6, 围度膨胀系数: 1.3, 最大硬度: 900 } } })
    const m = await bodyShapeQuery.getPenisMetrics('jr')
    expect(m?.相对硬度).toBe(0)
    expect((m as any)?.性兴奋度).toBeUndefined()
  })

  it('阴茎：代理域 13 条路径（男真/女假）', async () => {
    makeChar('jp', { base: { 性别: 1 } })
    await bodyShapeQuery.setPenisBase('jp', {
      定型基准长度: 15, 定型基准直径: 3.5,
      长度膨胀系数: 1.64, 围度膨胀系数: 1.35, 最大硬度: 900,
    })
    await bodyShapeQuery.setRelativeHardness('jp', 83)
    const ctx = { player: null, location: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 }, selectedCharacterId: 'jp', getEntity: () => null } as any
    expect(conditionEngine.evaluate('body_shape.selected.相对硬度 >= 83', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.常态勃起长度 >= 15', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.常态勃起直径 >= 3.4', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.定型基准长度 >= 15', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.定型基准直径 >= 3.4', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.疲软长度 < 10', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.疲软直径 < 3', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.正常最大长度 >= 15', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.正常最大直径 >= 3.5', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.当前长度 >= 15', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.当前直径 >= 3.4', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.当前硬度 >= 700', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.长度膨胀系数 >= 1.64', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.围度膨胀系数 >= 1.35', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.最大硬度 >= 900', ctx)).toBe(true)
    makeChar('jq')   // 女
    const ctx2 = { ...ctx, selectedCharacterId: 'jq' }
    expect(conditionEngine.evaluate('body_shape.selected.阴茎.当前长度 > 0', ctx2)).toBe(false)
  })

  it('阴茎：adjust penis_length / penis_diameter（内容面单位）', async () => {
    makeChar('ja', { base: { 性别: 1 } })
    await bodyShapeQuery.setPenisBase('ja', {
      定型基准长度: 11, 定型基准直径: 3.5,
      长度膨胀系数: 1.5, 围度膨胀系数: 1.35, 最大硬度: 795,
    })
    let adj: any = null
    const h = (p: any) => { adj = p }
    eventBus.on('body-shape:adjusted', h)
    try {
      expect(await bodyShapeQuery.adjust('ja', 'penis_length', 2)).toBe(13)
      expect(await bodyShapeQuery.adjust('ja', 'penis_diameter', 0.1)).toBeCloseTo(3.6, 6)
    } finally {
      eventBus.off('body-shape:adjusted', h)
    }
    const m = await bodyShapeQuery.getPenisMetrics('ja')
    expect(m.定型基准长度).toBe(13)
    expect(m.常态勃起长度).toBe(13)
    expect(m.常态勃起直径).toBeCloseTo(3.6, 6)
    expect(adj.dim).toBe('penis_diameter')
    expect(adj.delta).toBeCloseTo(0.1, 6)
    expect(adj.年龄).toBeNull()
    expect(adj.成长因子长度).toBe(1)
  })

  it('阴茎：非法 S 拒绝 / 越界钳制', async () => {
    makeChar('jx', { base: { 性别: 1 } })
    expect(await bodyShapeQuery.setRelativeHardness('jx', NaN)).toBeNull()
    expect(await bodyShapeQuery.setRelativeHardness('jx', 150)).toBe(100)
    expect(await bodyShapeQuery.setRelativeHardness('jx', -5)).toBe(0)
  })

  it('阴茎：持久度/恢复力 authored 生效、缺省 50、越界回退、任意年龄不变', async () => {
    makeChar('pt1', { base: { 性别: 1 }, body_shape: { 阴茎: { 持久度: 70, 恢复力: 30 } } })
    let m = await bodyShapeQuery.getPenisMetrics('pt1')
    expect(m.持久度).toBe(70)
    expect(m.恢复力).toBe(30)
    // 无 growth 通道：改年龄不改变这两个量
    ;(entitySystem.get('character', 'pt1') as any).base['年龄'] = 3
    m = await bodyShapeQuery.getPenisMetrics('pt1')
    expect(m.持久度).toBe(70)
    expect(m.恢复力).toBe(30)
    const ctx = { player: null, location: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 }, getEntity: () => null } as any
    expect(conditionEngine.evaluate('body_shape.pt1.阴茎.持久度 == 70', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.pt1.阴茎.恢复力 == 30', ctx)).toBe(true)

    makeChar('pt2', { base: { 性别: 1 }, body_shape: { 阴茎: {} } })
    const f = await bodyShapeQuery.getPenisMetrics('pt2')
    expect(f.持久度).toBe(50)
    expect(f.恢复力).toBe(50)

    makeChar('pt3', { base: { 性别: 1 }, body_shape: { 阴茎: { 持久度: 150, 恢复力: -1 } } })
    const bad = await bodyShapeQuery.getPenisMetrics('pt3')
    expect(bad.持久度).toBe(50)
    expect(bad.恢复力).toBe(50)

    const set = await bodyShapeQuery.setPenisBase('pt2', { 持久度: 88, 恢复力: 12 })
    expect(set.持久度).toBe(88)
    expect(set.恢复力).toBe(12)
  })

  it('阴茎：儿童 age=11 → 当前 = 定型基准 × 因子；当前档/潜在档分离；改年龄/改潜在跟随', async () => {
    makeChar('jc', { base: { 性别: 1, 年龄: 11 } })
    await bodyShapeQuery.setPenisBase('jc', {
      定型基准长度: 15, 定型基准直径: 3.5,
      长度膨胀系数: 1.64, 围度膨胀系数: 1.35, 最大硬度: 900,
    })
    let m = await bodyShapeQuery.getPenisMetrics('jc')
    expect(m.定型基准长度).toBe(15)
    expect(m.年龄).toBe(11)
    expect(m.阶段).toBe('儿童')
    expect(m.是否成年).toBe(false)
    expect(m.成长因子长度).toBeCloseTo(0.585, 3)
    expect(m.成长因子围度).toBeCloseTo(0.553, 3)
    expect(m.常态勃起长度).toBeCloseTo(15 * 0.585, 3)
    expect(m.常态勃起直径).toBeCloseTo(3.5 * 0.553, 2)
    expect(m.疲软长度).toBeCloseTo(9.276 * 0.585, 2)
    expect(m.档名).toBe('普通')       // 当前正常最大 ≈8.90
    expect(m.基准档名).toBe('粗大')    // 定型基准正常最大 15.21
    const ch = entitySystem.get('character', 'jc') as any
    expect(await bodyShapeQuery.getPenisSizeRank('jc')).toBe(1)
    // 硬度不随年龄缩放
    await bodyShapeQuery.setRelativeHardness('jc', 83)
    m = await bodyShapeQuery.getPenisMetrics('jc')
    expect(m.当前硬度).toBeCloseTo(900 * 0.83, 6)
    // 改年龄 → 当前尺寸/当前档/rank 实时跟随；潜在值不变
    ch.base['年龄'] = 13
    m = await bodyShapeQuery.getPenisMetrics('jc')
    expect(m.定型基准长度).toBe(15)
    expect(m.成长因子长度).toBeCloseTo(0.826, 3)
    expect(m.常态勃起长度).toBeCloseTo(15 * 0.826, 3)
    expect(m.档名).toBe('粗大')       // 12.57
    expect(await bodyShapeQuery.getPenisSizeRank('jc')).toBe(2)
    // 改潜在值 → 当前立刻跟随
    await bodyShapeQuery.setPenisBase('jc', { 定型基准长度: 18 })
    m = await bodyShapeQuery.getPenisMetrics('jc')
    expect(m.定型基准长度).toBe(18)
    expect(m.常态勃起长度).toBeCloseTo(18 * 0.826, 3)
  })

  it('阴茎：setPenisFlaccid 孩子初始疲软 → 反算定型基准（当前疲软=输入）', async () => {
    makeChar('jfd', { base: { 性别: 1, 年龄: 11 } })
    const m = await bodyShapeQuery.setPenisFlaccid('jfd', { 疲软长度: 5.0, 疲软围度: 4.8 })
    expect(m.疲软长度).toBeCloseTo(5.0, 3)
    expect(m.疲软围度).toBeCloseTo(4.8, 3)
    expect(m.常态勃起长度).toBeCloseTo(m.定型基准长度 * 0.585, 3)
    expect(m.定型基准长度).toBeCloseTo(5.0 * 1.48205 / 0.585, 2)
    expect(m.定型基准围度).toBeCloseTo(4.8 * 1.32359 / 0.553, 2)
  })

  it('阴茎：generatePenis / applyGeneratedPenis 写入初始量', async () => {
    makeChar('jg', { base: { 性别: 1, 年龄: 11 } })
    const g = await bodyShapeQuery.generatePenis({ age: 11 })
    expect(g.定型基准长度).toBeGreaterThanOrEqual(1)
    expect(g.定型基准长度).toBeLessThanOrEqual(22)
    expect(g.定型基准围度).toBeGreaterThanOrEqual(3)
    expect(g.定型基准围度).toBeLessThanOrEqual(17)
    expect(g.持久度).toBeGreaterThanOrEqual(0)
    expect(g.持久度).toBeLessThanOrEqual(100)
    expect(g.恢复力).toBeGreaterThanOrEqual(0)
    expect(g.恢复力).toBeLessThanOrEqual(100)
    expect(g.成长因子长度).toBeCloseTo(0.585, 3)
    expect(g.阶段).toBe('儿童')
    expect(g.是否成年).toBe(false)
    expect(g.常态勃起长度).toBeCloseTo(g.定型基准长度 * 0.585, 3)
    const m = await bodyShapeQuery.applyGeneratedPenis('jg', { age: 11 })
    expect(m.定型基准长度).toBeGreaterThanOrEqual(1)
    expect(m.定型基准长度).toBeLessThanOrEqual(22)
    expect(m.常态勃起长度).toBeCloseTo(m.定型基准长度 * 0.585, 3)
    expect(m.长度膨胀系数).toBeGreaterThanOrEqual(1.02)
    expect(m.长度膨胀系数).toBeLessThanOrEqual(2.8)
    expect(m.最大硬度).toBeGreaterThanOrEqual(100)
    expect(m.最大硬度).toBeLessThanOrEqual(2000)
    // 生成的两量确实落库（不只是 metrics 默认值）
    const stored = (entitySystem.get('character', 'jg') as any).body_shape.阴茎
    expect(stored.持久度).toBe(m.持久度)
    expect(stored.恢复力).toBe(m.恢复力)
  })

  // ── 长大/缩小原语 adjust（canonical 胸/臀）──
  it('adjust：85→92 / 92→88 数值跟随（无天赋）', async () => {
    makeChar('k1')
    await bodyShapeQuery.setBust('k1', 85)
    expect(await bodyShapeQuery.adjust('k1', 'bust', 7)).toBe(92)
    expect(await bodyShapeQuery.getBust('k1')).toBe(92)
    expect(await bodyShapeQuery.adjust('k1', 'bust', -4)).toBe(88)
    expect(await bodyShapeQuery.getBust('k1')).toBe(88)
  })

  it('adjust：低于下胸围 → 胸围停在下胸围（罩杯差 0；继续缩 no-op 不发事件）', async () => {
    makeChar('k2')
    await bodyShapeQuery.setBust('k2', 85)
    expect(await bodyShapeQuery.adjust('k2', 'bust', -30)).toBeCloseTo(73.5, 6)
    const ch = entitySystem.get('character', 'k2') as any
    expect(ch.body_shape['围度']['定型基准']['罩杯差']).toBe(0)
    let fired = 0
    const handler = () => { fired++ }
    eventBus.on('body-shape:adjusted', handler)
    try {
      expect(await bodyShapeQuery.adjust('k2', 'bust', -3)).toBeCloseTo(73.5, 6)
      expect(fired).toBe(0)
    } finally {
      eventBus.off('body-shape:adjusted', handler)
    }
  })

  it('adjust：性别闸（男 adjust bust → null 零写入）+ 非法 dim → null', async () => {
    makeChar('k3', { base: { 性别: 1 } })
    expect(await bodyShapeQuery.adjust('k3', 'bust', 10)).toBeNull()
    expect((entitySystem.get('character', 'k3') as any).body_shape?.['围度']).toBeUndefined()
    makeChar('k4')
    expect(await bodyShapeQuery.adjust('k4', 'waist', 10)).toBeNull()
  })

  it('adjust：旧键 penis 已移除 → null（改用 penis_length/penis_diameter）', async () => {
    makeChar('k5', { base: { 性别: 1 } })
    expect(await bodyShapeQuery.adjust('k5', 'penis', 2)).toBeNull()
  })

  it('adjust：body-shape:adjusted 载荷正确（旧/新/增量），character:changed 照发', async () => {
    makeChar('k6')
    await bodyShapeQuery.setBust('k6', 88)
    let adj: any = null
    const h1 = (p: any) => { adj = p }
    let cc = 0
    const h2 = () => { cc++ }
    eventBus.on('body-shape:adjusted', h1)
    eventBus.on('character:changed', h2)
    try {
      expect(await bodyShapeQuery.adjust('k6', 'bust', 5)).toBe(93)
    } finally {
      eventBus.off('body-shape:adjusted', h1)
      eventBus.off('character:changed', h2)
    }
    expect(adj).toMatchObject({ id: 'k6', dim: 'bust', delta: 5, old: 88, value: 93 })
    expect(adj.tier).toBeUndefined()
    expect(cc).toBe(1)
  })

  it('adjust：未消费角色先懒物化围度再改（fallback 84 +1 → 85）', async () => {
    makeChar('k7')
    expect(await bodyShapeQuery.adjust('k7', 'bust', 1)).toBe(85)
    const ch = entitySystem.get('character', 'k7') as any
    expect(ch.body_shape?.['胸围']).toBeUndefined()
  })

  describe('getBodyAtAge：任意年龄只读快照', () => {
    it('女 · ACG：8/16 岁完整字段，且不改原实体', async () => {
      makeChar('ageF', { base: { 性别: 2, 年龄: 18 } })
      await bodyShapeQuery.generateAcgInitials('ageF')
      const ch = entitySystem.get('character', 'ageF') as any
      const before = JSON.stringify(ch)

      const at8 = await bodyShapeQuery.getBodyAtAge('ageF', 8)
      const at16 = await bodyShapeQuery.getBodyAtAge('ageF', 16)

      expect(at8.年龄).toBe(8)
      expect(at8.模式).toBe('ACG')
      expect(at8.身高.当前身高).toBeLessThan(at16.身高.当前身高)
      expect(at16.身高.当前身高).toBeCloseTo(at16.身高.定型基准身高, 6)
      expect(at8.围度.胸围.当前).toBeCloseTo(at8.围度.下胸围.当前 + at8.围度.罩杯差.当前, 6)
      expect(at8.阴道.当前静息深度).toBeLessThan(at16.阴道.当前静息深度)
      expect(at8.阴茎).toBeNull()
      expect(ch.base.年龄).toBe(18)
      expect(JSON.stringify(ch)).toBe(before)
    })

    it('男：10/18 岁，阴茎与身高成长；无女性围度/阴道；不改原实体', async () => {
      makeChar('ageM', { base: { 性别: 1, 年龄: 18 } })
      await bodyShapeQuery.generateMaleInitials('ageM', { age: 18 })
      await bodyShapeQuery.applyGeneratedPenis('ageM', { age: 18 })
      const ch = entitySystem.get('character', 'ageM') as any
      const before = JSON.stringify(ch)

      const at10 = await bodyShapeQuery.getBodyAtAge('ageM', 10)
      const at18 = await bodyShapeQuery.getBodyAtAge('ageM', 18)

      expect(at10.身高.当前身高).toBeLessThan(at18.身高.当前身高)
      expect(at10.阴茎.当前长度).toBeLessThan(at18.阴茎.当前长度)
      expect(at10.围度).toBeNull()
      expect(at10.阴道).toBeNull()
      expect(ch.base.年龄).toBe(18)
      expect(JSON.stringify(ch)).toBe(before)
    })

    it('非法年龄 → null', async () => {
      makeChar('ageX')
      expect(await bodyShapeQuery.getBodyAtAge('ageX', -1)).toBeNull()
      expect(await bodyShapeQuery.getBodyAtAge('ageX', Number.NaN)).toBeNull()
      expect(await bodyShapeQuery.getBodyAtAge('missing', 10)).toBeNull()
    })
  })

  it('定型年龄/成长模式：默认、写入、非法值拒绝', () => {
    makeChar('anchor1', { base: { 性别: 2, 年龄: 14 } })
    expect(bodyShapeQuery.getAnchorAge('anchor1')).toBe(18)
    expect(bodyShapeQuery.getGrowthMode('anchor1')).toBe('跟随')

    expect(bodyShapeQuery.setAnchorAge('anchor1', 14)).toBe(14)
    expect(bodyShapeQuery.getAnchorAge('anchor1')).toBe(14)
    expect(bodyShapeQuery.setGrowthMode('anchor1', '封顶')).toBe('封顶')
    expect(bodyShapeQuery.getGrowthMode('anchor1')).toBe('封顶')

    expect(bodyShapeQuery.setAnchorAge('anchor1', -1)).toBeNull()
    expect(bodyShapeQuery.setGrowthMode('anchor1', '乱写' as any)).toBeNull()
    expect(bodyShapeQuery.getAnchorAge('missing')).toBeNull()
  })

  it('定格模式下 setCurrent 拒绝并保持原值', async () => {
    makeChar('frz', { base: { 性别: 2, 年龄: 16 }, body_shape: { 定型年龄: 14, 成长模式: '定格', 定型基准身高: 150 } })
    expect(await bodyShapeQuery.setHeightCurrent('frz', { 当前身高: 160 })).toBeNull()
    expect((entitySystem.get('character', 'frz') as any).body_shape.定型基准身高).toBe(150)
  })

  it('跟随模式下 setCurrent 仍精确', async () => {
    makeChar('fll', { base: { 性别: 2, 年龄: 14 }, body_shape: { 定型年龄: 14, 定型基准身高: 150 } })
    expect(await bodyShapeQuery.setHeightCurrent('fll', { 当前身高: 150 })).toBeTruthy()
  })

  it('成年投影：14 岁锚点投影 = 把年龄改成成熟年龄后的当前值', async () => {
    // 当前年龄 13 < 锚点 14：身高因子表在 14 岁恰好是 1.0006（略大于 1），
    // 若角色正处锚点年龄，「投影 > 当前」不成立；用未到锚点的 13 岁验证长高方向。
    makeChar('ap1', {
      base: { 性别: 2, 年龄: 13 },
      body_shape: {
        定型年龄: 14,
        定型基准身高: 155,
        围度: { 定型基准: { 下胸围: 65, 罩杯差: 15, 腰围: 55, 臀围: 80, 大腿围: 44, 臀凸比: 2 } },
      },
    })
    const before = await bodyShapeQuery.getHeightMetrics('ap1')
    const proj = bodyShapeQuery.getAdultProjection('ap1')
    ;(entitySystem.get('character', 'ap1') as any).base['年龄'] = 18
    const at18 = await bodyShapeQuery.getHeightMetrics('ap1')

    expect(proj.height.value).toBeCloseTo(at18.当前身高, 6)
    expect(proj.height.value).toBeGreaterThan(before.当前身高)
    expect(proj.cup.value).toBeGreaterThan(15)
  })

  it('成年投影条件：body_shape.{id}.成年投影.height 可读', async () => {
    makeChar('ap2', { base: { 性别: 2, 年龄: 14 }, body_shape: { 定型年龄: 14, 定型基准身高: 155 } })
    const ctx = { player: null, location: null, time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 }, getEntity: () => null } as any
    expect(conditionEngine.evaluate('body_shape.ap2.成年投影.height > 0', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.ap2.成年投影.height.受限 == false', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.ap2.成年投影.height.上限 > 0', ctx)).toBe(true)
    // 可信上限覆盖 → 只标记受限，不改投影值。
    ;(entitySystem.get('character', 'ap2') as any).body_shape['成年上限'] = { height: 1 }
    expect(conditionEngine.evaluate('body_shape.ap2.成年投影.height.受限 == true', ctx)).toBe(true)
    expect(conditionEngine.evaluate('body_shape.ap2.成年投影.height > 0', ctx)).toBe(true)
  })

  it('diagnose：返回数组且不改动身材数值', async () => {
    makeChar('dg1', {
      base: { 性别: 2, 年龄: 14 },
      body_shape: { 定型年龄: 14, 定型基准身高: 135, 围度: { 定型基准: { 下胸围: 66, 罩杯差: 36 } } },
    })
    const before = await bodyShapeQuery.getBust('dg1')
    const ds = bodyShapeQuery.diagnose('dg1')
    expect(Array.isArray(ds)).toBe(true)
    expect(await bodyShapeQuery.getBust('dg1')).toBe(before)
  })
})

