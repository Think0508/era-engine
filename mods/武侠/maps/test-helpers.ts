import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { RawTomlMap } from '../../../src/core/mod-types'
import type { GameContext } from '../../../src/core/types'
import { conditionEngine } from '../../../src/core/condition-engine'
import { compileMap } from '../../../src/plugins/map-system/compile'
import { validateNavigationCondition } from '../../../src/plugins/map-system/conditions'
import { planRoute, type NavigationRuntime, type RoutePlan } from '../../../src/plugins/map-system/navigation'
import type { CompiledMap } from '../../../src/plugins/map-system/model'

const MAP_ROOT = __dirname
const CATEGORIES = ['places', 'regions', 'edges', 'layout'] as const

function walkToml(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walkToml(full))
    else if (name.endsWith('.toml')) out.push(full)
  }
  return out
}

export function loadWuxiaMapToml(): RawTomlMap {
  const raw: RawTomlMap = {}
  for (const category of CATEGORIES) {
    const dir = join(MAP_ROOT, category)
    for (const file of walkToml(dir)) {
      const rel = relative(dir, file).replaceAll('\\', '/')
      raw[`/mods/武侠/maps/${category}/${rel}`] = readFileSync(file, 'utf-8')
    }
  }
  return raw
}

export function compileWuxiaMap(raw: RawTomlMap = loadWuxiaMapToml()) {
  return compileMap(raw, '武侠', {
    defaultEdgeTimeCost: 10,
    validateCondition: (expression) => {
      const check = validateNavigationCondition(expression)
      if (check.ok) return { ok: true }
      const unknown = check.unknown.length > 0 ? `未知字段：${check.unknown.join(', ')}` : ''
      const syntax = check.error ? `语法错误：${check.error}` : ''
      return {
        ok: false,
        message: `导航条件不合法 '${expression}'（${[unknown, syntax].filter(Boolean).join('；') || '未通过校验'}）`,
        suggestion: '只使用 traveler.<字段>、origin/destination.{id,name,type,parent,tags.<tag>}、game.time.{minute,hour,day,month,year} 或 player.<字段>',
      }
    },
  })
}

export type TestTraveler = {
  id: string
  talents?: Record<string, number>
  factions?: Record<string, string | false>
}

// 非成员在已知势力槽位显式为 false：条件 `traveler.factions.<slug> != false` 不接受缺失路径，
// 只接受任一有效 rank 字符串（如“弟子”/“leader”），不虚构 member 等级。
const NO_FACTIONS = { gumu: false, lingjiu: false, meizhuang: false } as const

export const TRAVELERS = {
  ordinary: { id: 'ordinary_guest', talents: {}, factions: { ...NO_FACTIONS } },
  linghuchong: { id: 'linghuchong', talents: {}, factions: { ...NO_FACTIONS } },
  fengqingyang: { id: 'fengqingyang', talents: {}, factions: { ...NO_FACTIONS } },
  wang_yuyan: { id: 'wang_yuyan', talents: {}, factions: { ...NO_FACTIONS } },
  li_canghai: { id: 'li_canghai', talents: {}, factions: { ...NO_FACTIONS } },
  li_qiushui: { id: 'li_qiushui', talents: {}, factions: { ...NO_FACTIONS } },
  ding_chunqiu: { id: 'ding_chunqiu', talents: {}, factions: { ...NO_FACTIONS } },
  li_qingluo: { id: 'li_qingluo', talents: {}, factions: { ...NO_FACTIONS } },
  wu_yazi: { id: 'wu_yazi', talents: {}, factions: { ...NO_FACTIONS } },
  su_xinghe: { id: 'su_xinghe', talents: {}, factions: { ...NO_FACTIONS } },
  gumu_member: { id: 'gumu_member', talents: {}, factions: { ...NO_FACTIONS, gumu: '弟子' } },
  lingjiu_member: { id: 'lingjiu_member', talents: {}, factions: { ...NO_FACTIONS, lingjiu: '弟子' } },
  meizhuang_member: { id: 'meizhuang_member', talents: {}, factions: { ...NO_FACTIONS, meizhuang: '庄客' } },
} satisfies Record<string, TestTraveler>

export function routeLeg(from: string, to: string, timeCost: number, curated = false) {
  const forward = from < to
  const prefix = curated ? 'curated' : 'edge'
  const base = forward ? `${prefix}_${from}_${to}` : `${prefix}_${to}_${from}`
  return { edgeId: `${base}:${forward ? 'forward' : 'reverse'}`, from, to, timeCost }
}

export function curatedEdgeBases(map: CompiledMap): string[] {
  const bases = new Set<string>()
  for (const edge of map.graph.edges()) {
    if (edge.id.startsWith('curated_')) bases.add(edge.id.replace(/:(forward|reverse)$/, ''))
  }
  return [...bases].sort()
}

export function planFor(
  map: CompiledMap,
  traveler: TestTraveler,
  from: string,
  target: string,
  atMinutes = 480,
): RoutePlan {
  const base = {
    player: { id: 'player', base: {}, talents: {} },
    location: null,
    time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
    scopes: {},
    getEntity: (type: string, id: string) =>
      type === 'character' && id === traveler.id ? traveler : null,
  } as unknown as GameContext
  const runtime: NavigationRuntime = {
    getTraveler: (actorId: string) =>
      actorId === traveler.id ? (traveler as unknown as { id: string } & Record<string, unknown>) : null,
    getBaseContext: () => base,
    evaluateCondition: (expression: string, context: GameContext) => conditionEngine.evaluate(expression, context),
  }
  return planRoute(map, { actorId: traveler.id, from, target, atMinutes }, runtime)
}
