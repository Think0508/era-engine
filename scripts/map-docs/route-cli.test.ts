import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { conditionEngine } from '../../src/core/condition-engine'
import { runMapRouteCli } from './route-cli'

const tempDirs: string[] = []
function makeTempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'map-route-中文-'))
  tempDirs.push(root)
  return root
}
function write(root: string, rel: string, content: string): void {
  const full = path.join(root, ...rel.split('/'))
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content, 'utf8')
}
function makeRoot(): string {
  const root = makeTempRoot()
  write(root, 'mods/武侠测试/maps/places/base.toml', '[[places]]\nid = "a"\nname = "广场"\ntype = "town"\nparent = "town"\n\n[[places]]\nid = "b"\nname = "塔"\ntype = "tower"\nparent = "town"\n')
  write(root, 'mods/武侠测试/maps/regions/base.toml', '[[regions]]\nid = "town"\nname = "城镇"\ndefault_entry = "a"\n')
  write(root, 'mods/武侠测试/maps/edges/base.toml', '[[edges]]\nid = "a-b"\nfrom = "a"\nto = "b"\ntime_cost = 7\ncondition = "traveler.talents.fly >= 1"\nblocked_message = "需要轻功"\n')
  return root
}
function run(root: string, argv: string[]): { code: number; out: string; err: string } {
  const out: string[] = []
  const err: string[] = []
  const code = runMapRouteCli(argv, {
    rootDir: root,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

afterEach(() => {
  conditionEngine.clear()
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('runMapRouteCli', () => {
  it('成功输出路线并退出 0；条件不满足输出诊断/完整条件并退出 1', () => {
    const root = makeRoot()
    const out: string[] = []
    const err: string[] = []
    const okCode = runMapRouteCli(['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--traveler={"talents":{"fly":1}}'], {
      rootDir: root, stdout: (line) => out.push(line), stderr: (line) => err.push(line),
    })
    expect(okCode).toBe(0)
    expect(err).toEqual([])
    expect(out.join('\n')).toContain('结果：可达；目的地 塔（b）；总耗时 7 分钟')
    expect(out.join('\n')).toContain('[a-b] 广场 (a) → 塔 (b) · 7 分钟')
    expect(out.join('\n')).toContain('角色：player；时刻：480 分钟')

    const failOut: string[] = []
    const failCode = runMapRouteCli(['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--traveler', '{"talents":{"fly":0}}'], {
      rootDir: root, stdout: (line) => failOut.push(line), stderr: () => {},
    })
    expect(failCode).toBe(1)
    expect(failOut.join('\n')).toContain('结果：不可达（no_route）')
    expect(failOut.join('\n')).toContain('traveler.talents.fly >= 1')
    expect(failOut.join('\n')).toContain('需要轻功')
  })

  it('参数缺失或 JSON 非法返回 2；未知模组返回 1 并报告', () => {
    const root = makeRoot()
    const err: string[] = []
    expect(runMapRouteCli(['--from', 'a'], { rootDir: root, stdout: () => {}, stderr: (line) => err.push(line) })).toBe(2)
    expect(runMapRouteCli(['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--traveler', '{bad'], { rootDir: root, stdout: () => {}, stderr: (line) => err.push(line) })).toBe(2)
    expect(runMapRouteCli(['--mod', '不存在', '--from', 'a', '--to', 'b'], { rootDir: root, stdout: () => {}, stderr: (line) => err.push(line) })).toBe(1)
    expect(err.join('\n')).toContain('不存在')
  })

  it('区域目标解析到默认入口，精确应用 actor/at/player，并输出零耗时确定性结果', () => {
    const root = makeRoot()
    write(root, 'mods/武侠测试/maps/regions/base.toml', '[[regions]]\nid = "town"\nname = "城镇"\ndefault_entry = "b"\n')
    write(root, 'mods/武侠测试/maps/edges/base.toml', [
      '[[edges]]',
      'id = "a-b"',
      'from = "a"',
      'to = "b"',
      'time_cost = 0',
      'condition = "traveler.id == \\"hero\\" && player.talents.fly == 1 && game.time.hour == 21"',
      'blocked_message = "时辰或身份不符"',
    ].join('\n'))
    const argv = [
      '--mod=武侠测试', '--from=a', '--to=town', '--actor=hero', '--at=1260',
      '--player={"talents":{"fly":1}}',
    ]
    const first = run(root, argv)
    expect(first.code).toBe(0)
    expect(first.err).toBe('')
    expect(first.out).toContain('路线：广场 (a) → 城镇 (town)')
    expect(first.out).toContain('角色：hero；时刻：1260 分钟')
    expect(first.out).toContain('结果：可达；目的地 塔（b）；总耗时 0 分钟')
    expect(first.out).toContain('[a-b] 广场 (a) → 塔 (b) · 0 分钟')
    expect(first.out).toContain('条件：traveler.id == "hero" && player.talents.fly == 1 && game.time.hour == 21')
    expect(first.out).toContain('阻挡提示：时辰或身份不符')

    const second = run(root, argv)
    expect(second.code).toBe(0)
    expect(second.out).toBe(first.out)
  })

  it('目标地点 access_condition 不满足时输出完整条件与阻挡提示并退出 1', () => {
    const root = makeRoot()
    write(root, 'mods/武侠测试/maps/places/base.toml', [
      '[[places]]', 'id = "a"', 'name = "广场"', 'type = "town"', 'parent = "town"', '',
      '[[places]]', 'id = "b"', 'name = "密室"', 'type = "room"', 'parent = "town"',
      'access_condition = "traveler.talents.key >= 1"',
    ].join('\n'))
    write(root, 'mods/武侠测试/maps/edges/base.toml', [
      '[[edges]]', 'id = "a-b"', 'from = "a"', 'to = "b"', 'time_cost = 6',
      'blocked_message = "需要钥匙"',
    ].join('\n'))
    const denied = run(root, ['--mod', '武侠测试', '--from', 'a', '--to', 'b'])
    expect(denied.code).toBe(1)
    expect(denied.err).toBe('')
    expect(denied.out).toContain('结果：不可达（no_route）')
    expect(denied.out).toContain('边 a-b → 密室 (b) · 条件：traveler.talents.key >= 1 · 提示：需要钥匙')

    const allowed = run(root, [
      '--mod', '武侠测试', '--from', 'a', '--to', 'b', '--traveler={"talents":{"key":1}}',
    ])
    expect(allowed.code).toBe(0)
    expect(allowed.out).toContain('结果：可达；目的地 密室（b）；总耗时 6 分钟')
  })

  it('平行边选择更快可达边；全部受阻时按 edgeId 列出完整障碍条件与提示', () => {
    const root = makeRoot()
    write(root, 'mods/武侠测试/maps/edges/base.toml', [
      '[[edges]]', 'id = "a-fast"', 'from = "a"', 'to = "b"', 'time_cost = 3',
      'condition = "traveler.talents.fly >= 1"', 'blocked_message = "需要轻功"', '',
      '[[edges]]', 'id = "a-slow"', 'from = "a"', 'to = "b"', 'time_cost = 15',
      'condition = "traveler.talents.fly >= 2"', 'blocked_message = "仍需轻功"',
    ].join('\n'))
    const fast = run(root, [
      '--mod', '武侠测试', '--from', 'a', '--to', 'b', '--traveler={"talents":{"fly":2}}',
    ])
    expect(fast.code).toBe(0)
    expect(fast.out).toContain('[a-fast] 广场 (a) → 塔 (b) · 3 分钟')
    expect(fast.out).not.toContain('[a-slow]')
    expect(fast.out).toContain('总耗时 3 分钟')

    const blocked = run(root, [
      '--mod', '武侠测试', '--from', 'a', '--to', 'b', '--traveler', '{"talents":{"fly":0}}',
    ])
    expect(blocked.code).toBe(1)
    expect(blocked.out).toContain('结果：不可达（no_route）')
    expect(blocked.out).toContain('traveler.talents.fly >= 1')
    expect(blocked.out).toContain('traveler.talents.fly >= 2')
    expect(blocked.out).toContain('提示：需要轻功')
    expect(blocked.out).toContain('提示：仍需轻功')
    expect(blocked.out.indexOf('边 a-fast')).toBeGreaterThanOrEqual(0)
    expect(blocked.out.indexOf('边 a-slow')).toBeGreaterThan(blocked.out.indexOf('边 a-fast'))
  })

  it('非法参数（缺失/未知选项、非法 --at、非法 JSON）返回 2 且不输出路线', () => {
    const root = makeRoot()
    const cases: Array<{ argv: string[]; contains: string }> = [
      { argv: ['--mod', '武侠测试', '--from', 'a'], contains: '--to' },
      { argv: ['--mod', '武侠测试', '--from', '--to', 'b'], contains: '--from' },
      { argv: ['--mod', '武侠测试', '--from', 'a', '--to'], contains: '--to' },
      { argv: ['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--at', '-1'], contains: '--at' },
      { argv: ['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--at=1.5'], contains: '--at' },
      { argv: ['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--at', 'abc'], contains: '--at' },
      { argv: ['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--at'], contains: '--at' },
      { argv: ['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--traveler', '{bad'], contains: '--traveler' },
      { argv: ['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--traveler', '123'], contains: '--traveler' },
      { argv: ['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--player', '[]'], contains: '--player' },
      { argv: ['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--unknown'], contains: '--unknown' },
      { argv: ['--mod', '武侠测试', '--from', 'a', '--to', 'b', 'extra'], contains: 'extra' },
      { argv: ['--mod=', '--from', 'a', '--to', 'b'], contains: '--mod' },
    ]
    for (const { argv, contains } of cases) {
      const result = run(root, argv)
      expect(result.code, argv.join(' ')).toBe(2)
      expect(result.out, argv.join(' ')).toBe('')
      expect(result.err, argv.join(' ')).toContain(contains)
    }
  })

  it('未知模组、无地图数据与编译 error 返回 1 并报告定位/修复信息', () => {
    const root = makeRoot()
    const unknown = run(root, ['--mod', '不存在', '--from', 'a', '--to', 'b'])
    expect(unknown.code).toBe(1)
    expect(unknown.out).toBe('')
    expect(unknown.err).toContain('不存在')

    const emptyRoot = makeTempRoot()
    const noMaps = run(emptyRoot, ['--from', 'a', '--to', 'b'])
    expect(noMaps.code).toBe(1)
    expect(noMaps.out).toBe('')
    expect(noMaps.err).toContain('找不到')
    const noMapsWithMod = run(emptyRoot, ['--mod', '缺图', '--from', 'a', '--to', 'b'])
    expect(noMapsWithMod.code).toBe(1)
    expect(noMapsWithMod.err).toContain('缺图')

    write(root, 'mods/武侠测试/maps/places/base.toml', [
      '[[places]]', 'id = "a"', 'name = "广场"', 'type = "town"', 'parent = "ghost"', '',
      '[[places]]', 'id = "b"', 'name = "塔"', 'type = "tower"',
    ].join('\n'))
    const compileError = run(root, ['--mod', '武侠测试', '--from', 'a', '--to', 'b'])
    expect(compileError.code).toBe(1)
    expect(compileError.out).toBe('')
    expect(compileError.err).toContain('/mods/武侠测试/maps/places/base.toml')
    expect(compileError.err).toContain('parent')
    expect(compileError.err).toContain('修复：')
  })

  it('未注册前提即使位于路线不经过的边也在路线计算前被拒绝；注册后可通过', () => {
    const root = makeRoot()
    write(root, 'mods/武侠测试/maps/places/side.toml', '[[places]]\nid = "c"\nname = "支路"\ntype = "room"\nparent = "town"\n')
    write(root, 'mods/武侠测试/maps/edges/premise.toml', [
      '[[edges]]',
      'id = "a-c"',
      'from = "a"',
      'to = "c"',
      'time_cost = 2',
      'condition = "premise(ROUTE_MISSING_PREMISE)"',
    ].join('\n'))
    const argv = ['--mod', '武侠测试', '--from', 'a', '--to', 'b', '--traveler={"talents":{"fly":1}}']
    const rejected = run(root, argv)
    expect(rejected.code).toBe(1)
    expect(rejected.out).toBe('')
    expect(rejected.err).toContain('/mods/武侠测试/maps/edges/premise.toml')
    expect(rejected.err).toContain('edges.a-c.condition')
    expect(rejected.err).toContain('ROUTE_MISSING_PREMISE')
    expect(rejected.err).toContain('修复：')

    conditionEngine.registerPremise('ROUTE_MISSING_PREMISE', () => true)
    const accepted = run(root, argv)
    expect(accepted.code).toBe(0)
    expect(accepted.err).toBe('')
    expect(accepted.out).toContain('结果：可达；目的地 塔（b）；总耗时 7 分钟')
  })
})
