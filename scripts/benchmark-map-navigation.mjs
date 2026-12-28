// 可复现的导航规划基准（owner: map-system）。
// 用法：node scripts/benchmark-map-navigation.mjs [--json <path>] [--skip-synthetic] [--skip-real]
// 仅测量性能并输出指标，不包含易抖动的断言。合成地图与查询完全由固定种子确定性生成。
import fs from 'node:fs'
import { performance } from 'node:perf_hooks'
import { createServer } from 'vite'

const args = process.argv.slice(2)
const jsonIndex = args.indexOf('--json')
const jsonPath = jsonIndex >= 0 ? args[jsonIndex + 1] : null
const skipSynthetic = args.includes('--skip-synthetic')
const skipReal = args.includes('--skip-real')

function createLcg(seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state
  }
}

function shuffle(items, rand) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rand() % (i + 1)
    const tmp = items[i]
    items[i] = items[j]
    items[j] = tmp
  }
  return items
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length))
  return sorted[Math.min(sorted.length - 1, rank - 1)]
}

function summarize(times) {
  const sorted = [...times].sort((a, b) => a - b)
  let sum = 0
  for (const time of times) sum += time
  return {
    count: times.length,
    mean: sum / (times.length || 1),
    p50: percentile(sorted, 50),
    p90: percentile(sorted, 90),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    min: sorted[0] ?? 0,
    max: sorted[sorted.length - 1] ?? 0,
    wall: sum,
  }
}

function round(value, digits = 3) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function roundedSummary(summary) {
  return Object.fromEntries(
    Object.entries(summary).map(([key, value]) => [key, key === 'count' ? value : round(value)]),
  )
}

function createBaseContext(player) {
  return {
    player,
    location: null,
    time: { minute: 0, hour: 8, day: 1, month: 1, year: 1 },
    getEntity: (type, id) => (type === 'character' && id === player.id ? player : null),
  }
}

function createRuntime(conditionEngine, actors) {
  const player = { id: 'player', talents: {}, base: {}, factions: {}, abilities: {} }
  const base = createBaseContext(player)
  return {
    getTraveler: (actorId) => actors.get(actorId) ?? null,
    getBaseContext: () => base,
    evaluateCondition: (expression, context) => conditionEngine.evaluate(expression, context),
  }
}

function formatMetrics(label, summary) {
  return `${label}: n=${summary.count} mean=${round(summary.mean)} p50=${round(summary.p50)} p90=${round(summary.p90)} p95=${round(summary.p95)} p99=${round(summary.p99)} min=${round(summary.min)} max=${round(summary.max)} wall=${round(summary.wall, 1)}ms`
}

function buildSynthetic(mods) {
  const { compileMap, validateNavigationCondition, conditionEngine } = mods
  const files = {}
  const gatedPlaces = new Map()
  const placeCount = 2000
  for (let i = 0; i < placeCount; i++) {
    const id = `p${String(i).padStart(4, '0')}`
    const region = `reg_${String(i % 10).padStart(2, '0')}`
    let extra = ''
    if (i >= 1800 && i <= 1844) {
      const offset = i - 1800
      if (offset < 20) {
        gatedPlaces.set(id, { type: 'guild', condition: 'traveler.factions.guild != false' })
      } else if (offset < 30) {
        gatedPlaces.set(id, { type: 'mount', condition: 'traveler.talents.mount == 1' })
      } else if (offset < 40) {
        gatedPlaces.set(id, { type: 'stealth', condition: 'traveler.talents.stealth >= 1' })
      } else {
        gatedPlaces.set(id, { type: 'actor', condition: 'traveler.id == "actor_0042"' })
      }
      extra = `access_condition = '${gatedPlaces.get(id).condition}'\n`
    }
    files[`/mods/synth/maps/places/${id}.toml`] =
      `[[places]]\nid = "${id}"\nname = "${id}"\ntype = "room"\ntags = []\nparent = "${region}"\n${extra}`
  }
  for (let r = 0; r < 10; r++) {
    const rid = `reg_${String(r).padStart(2, '0')}`
    files[`/mods/synth/maps/regions/${rid}.toml`] =
      `[[regions]]\nid = "${rid}"\nname = "${rid}"\ndefault_entry = "p${String(r).padStart(4, '0')}"\n`
  }

  const rand = createLcg(0x51a7e001)
  const edgeLines = []
  let edgeIndex = 0
  const addEdge = (from, to, timeCost, condition, blockedMessage) => {
    if (edgeIndex > 0) edgeLines.push('')
    edgeLines.push(
      '[[edges]]',
      `id = "e${String(edgeIndex).padStart(5, '0')}"`,
      `from = "${from}"`,
      `to = "${to}"`,
      `time_cost = ${timeCost}`,
    )
    if (condition !== undefined) edgeLines.push(`condition = '${condition}'`)
    if (blockedMessage !== undefined) edgeLines.push(`blocked_message = "${blockedMessage}"`)
    edgeIndex++
  }
  const randomCost = () => (rand() % 100 < 8 ? 0 : rand() % 241)
  const pid = (i) => `p${String(i).padStart(4, '0')}`

  for (let i = 0; i < 1800; i++) {
    addEdge(pid(i), pid((i + 1) % 1800), 10)
    addEdge(pid((i + 1) % 1800), pid(i), 10)
  }
  for (let i = 0; i < 100; i++) {
    const a = 1800 + i
    const b = 1800 + ((i + 1) % 100)
    addEdge(pid(a), pid(b), 10)
    addEdge(pid(b), pid(a), 10)
  }
  for (let i = 0; i < 100; i++) {
    const a = 1900 + i
    const b = 1900 + ((i + 1) % 100)
    addEdge(pid(a), pid(b), randomCost())
    addEdge(pid(b), pid(a), randomCost())
  }
  for (let i = 0; i < 100; i++) {
    const from = 1900 + (rand() % 100)
    let to = 1900 + (rand() % 100)
    if (to === from) to = 1900 + ((from - 1900 + 1) % 100)
    addEdge(pid(from), pid(to), randomCost())
  }
  for (let i = 1800; i <= 1844; i++) {
    const from = (i - 1800) % 1800
    addEdge(pid(from), pid(i), randomCost())
  }
  for (let i = 0; i < 4; i++) {
    addEdge(pid(i * 11), pid(1850 + i * 10), randomCost())
  }
  const conditionTemplates = [
    'traveler.talents.mount == 1',
    'traveler.talents.stealth >= 1',
    'traveler.talents.mount == 1 && traveler.talents.stealth >= 1',
    'traveler.id == "actor_0042"',
  ]
  for (let i = 0; i < 5851; i++) {
    const from = rand() % 1800
    let to = rand() % 1800
    if (to === from) to = (to + 1) % 1800
    let condition
    if (i < 95) condition = conditionTemplates[0]
    else if (i < 185) condition = conditionTemplates[1]
    else if (i < 230) condition = conditionTemplates[2]
    else if (i < 235) condition = conditionTemplates[3]
    addEdge(pid(from), pid(to), randomCost(), condition, condition ? '道路受阻' : undefined)
  }
  files['/mods/synth/maps/edges/network.toml'] = edgeLines.join('\n')

  const compiled = compileMap(files, 'synth', {
    defaultEdgeTimeCost: 10,
    validateCondition: (expression) => {
      const check = validateNavigationCondition(expression)
      return { ok: check.ok, message: check.error, suggestion: '使用 traveler/origin/destination/game.time/player 条件字段' }
    },
  })
  if (compiled.diagnostics.length > 0) {
    throw new Error(`synthetic map compile diagnostics: ${JSON.stringify(compiled.diagnostics.slice(0, 3))}`)
  }

  const actorRand = createLcg(0xac702000)
  const actorIds = Array.from({ length: 1000 }, (_, i) => `actor_${String(i).padStart(4, '0')}`)
  const shuffledGuild = shuffle([...actorIds], actorRand)
  const shuffledMount = shuffle([...actorIds], actorRand)
  const shuffledStealth = shuffle([...actorIds], actorRand)
  const guildSet = new Set(shuffledGuild.slice(0, 151))
  const mountSet = new Set(shuffledMount.slice(0, 395))
  const stealthSet = new Set(shuffledStealth.slice(0, 319))
  const actors = new Map()
  const pools = { guild: [], mount: [], stealth: [], actor: ['actor_0042'] }
  for (const id of actorIds) {
    const talents = {}
    const factions = {}
    if (mountSet.has(id)) {
      talents.mount = 1
      pools.mount.push(id)
    }
    if (stealthSet.has(id)) {
      talents.stealth = 1 + (Number(id.slice(-2)) % 2)
      pools.stealth.push(id)
    }
    if (guildSet.has(id)) {
      factions.guild = '弟子'
      pools.guild.push(id)
    }
    actors.set(id, { id, talents, factions, base: {}, abilities: {} })
  }

  const randQ = createLcg(0x0d1e2f3a)
  const actor = () => actorIds[randQ() % actorIds.length]
  const ungatedMain = () => pid(randQ() % 1845)
  const anyMain = () => pid(randQ() % 1800)
  const queries = []
  for (let i = 0; i < 2000; i++) {
    const base = randQ() % 1800
    let offset = 1 + (randQ() % 5)
    if (randQ() % 2 === 0) offset = -offset
    queries.push({
      category: 'near',
      query: { actorId: actor(), from: pid(base), target: pid((base + offset + 1800) % 1800), atMinutes: 480 + (i % 720) },
    })
  }
  for (let i = 0; i < 3000; i++) {
    const from = randQ() % 1800
    let to = randQ() % 1800
    if (to === from) to = (to + 1) % 1800
    queries.push({
      category: 'far',
      query: { actorId: actor(), from: pid(from), target: pid(to), atMinutes: 480 + (i % 720) },
    })
  }
  for (let i = 0; i < 1500; i++) {
    const from = i < 750 ? randQ() % 1800 : 1900 + (randQ() % 100)
    const target = i < 750 ? 1900 + (randQ() % 100) : randQ() % 1800
    queries.push({
      category: 'unreachable',
      query: { actorId: actor(), from: pid(from), target: pid(target), atMinutes: 480 + (i % 720) },
    })
  }
  const gatedIds = [...gatedPlaces.keys()]
  for (let i = 0; i < 2000; i++) {
    const gateId = gatedIds[randQ() % gatedIds.length]
    const gate = gatedPlaces.get(gateId)
    let actorId
    if (i < 1000) {
      actorId = actor()
    } else {
      const pool = pools[gate.type]
      actorId = pool[randQ() % pool.length]
    }
    queries.push({
      category: 'permissioned',
      query: { actorId, from: ungatedMain(), target: gateId, atMinutes: 480 + (i % 720) },
    })
  }
  for (let i = 0; i < 1500; i++) {
    const rid = `reg_${String(randQ() % 10).padStart(2, '0')}`
    queries.push({
      category: 'region_target',
      query: { actorId: actor(), from: anyMain(), target: rid, atMinutes: 480 + (i % 720) },
    })
  }
  shuffle(queries, randQ)

  const burstRand = createLcg(0xb0570001)
  const burstQueries = []
  for (let i = 0; i < 1000; i++) {
    const category = ['near', 'far', 'unreachable', 'permissioned', 'region_target'][i % 5]
    if (category === 'near') {
      const base = burstRand() % 1800
      const offset = (1 + (burstRand() % 5)) * (burstRand() % 2 === 0 ? 1 : -1)
      burstQueries.push({ actorId: actorIds[i], from: pid(base), target: pid((base + offset + 1800) % 1800), atMinutes: 480 + i })
    } else if (category === 'far') {
      const from = burstRand() % 1800
      let to = burstRand() % 1800
      if (to === from) to = (to + 1) % 1800
      burstQueries.push({ actorId: actorIds[i], from: pid(from), target: pid(to), atMinutes: 480 + i })
    } else if (category === 'unreachable') {
      const from = burstRand() % 1800
      burstQueries.push({ actorId: actorIds[i], from: pid(from), target: pid(1900 + (burstRand() % 100)), atMinutes: 480 + i })
    } else if (category === 'permissioned') {
      const gateId = gatedIds[burstRand() % gatedIds.length]
      const gate = gatedPlaces.get(gateId)
      const pool = pools[gate.type]
      const actorId = burstRand() % 2 === 0 && pool.length > 0 ? pool[burstRand() % pool.length] : actorIds[i]
      burstQueries.push({ actorId, from: ungatedMain(), target: gateId, atMinutes: 480 + i })
    } else {
      burstQueries.push({
        actorId: actorIds[i],
        from: anyMain(),
        target: `reg_${String(burstRand() % 10).padStart(2, '0')}`,
        atMinutes: 480 + i,
      })
    }
  }

  return {
    label: 'synthetic',
    map: compiled.map,
    actors,
    queries: queries.map((item) => item.query),
    categories: queries.map((item) => item.category),
    burstQueries,
    conditionEngine,
    expected: { places: 2000, edges: 10000, regions: 10, actors: 1000 },
  }
}

function buildRealWuxia(mods, collectModMaps) {
  const { conditionEngine } = mods
  const loaded = collectModMaps(process.cwd())
  const chosen = loaded.find((item) => item.result.map.catalog.placeMap.size === 337) ?? null
  if (!chosen) throw new Error('未找到 337 个地点的真实武侠地图')
  const map = chosen.result.map
  const rand = createLcg(0x77a5a001)
  const allPlaces = [...map.catalog.placeMap.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const nonGated = allPlaces.filter((place) => place.accessCondition === undefined)
  const homes = nonGated.filter((place) => place.type === 'residence')
  const cities = nonGated.filter((place) => place.type === 'city')
  const homeIds = new Set(homes.map((place) => place.id))
  const cityIds = new Set(cities.map((place) => place.id))
  const gateIds = new Set(['gumu_gate', 'gumu_coffin_chamber', 'meizhuang_dungeon', 'piaomiao_lingjiu_cliff'])
  const internal = nonGated.filter(
    (place) => !homeIds.has(place.id) && !cityIds.has(place.id) && !gateIds.has(place.id),
  )
  const regionIds = []
  for (const region of map.catalog.nodeMap.values()) {
    if (region.kind !== 'region') continue
    const entry = map.catalog.resolvePlace(region.id)
    if (entry) regionIds.push(region.id)
  }
  regionIds.sort()

  const otherFactions = [
    'emei', 'heimuya', 'huashan', 'shaolin', 'gaibang', 'wudang', 'quanzhen', 'kunlun',
    'xingxiu', 'xueshan', 'duan', 'murong', 'xiaoyao', 'tianshan', 'taohua', 'gumu_other',
    'meizhuang_other', 'lingjiu_other', 'songshan', 'hengshan', 'huashan_other', 'qingcheng',
    'tangmen', 'wudu', 'jueqing', 'dali',
  ]
  const actors = new Map()
  const npcs = []
  for (let i = 0; i < 1000; i++) {
    const id = `npc_${String(i).padStart(4, '0')}`
    const factions = {}
    if (i >= 600 && i < 700) factions.gumu = '弟子'
    else if (i >= 700 && i < 800) factions.meizhuang = '弟子'
    else if (i >= 800 && i < 900) factions.lingjiu = '弟子'
    else if (i >= 900) factions[otherFactions[(i - 900) % otherFactions.length]] = '弟子'
    const npc = { id, factions, talents: {}, base: {}, abilities: {} }
    actors.set(id, npc)
    npcs.push(npc)
  }

  const pickFrom = (list) => list[rand() % list.length].id
  const pickStart = (npc) => {
    const roll = rand() % 100
    if (roll < 60) return pickFrom(homes)
    if (roll < 80) return pickFrom(cities)
    return pickFrom(nonGated)
  }
  const queries = []
  const categories = []
  const goals = [
    ...Array.from({ length: 300 }, () => 'region_target'),
    ...Array.from({ length: 250 }, () => 'home'),
    ...Array.from({ length: 250 }, () => 'internal_location'),
    ...Array.from({ length: 200 }, () => 'major_city'),
  ]
  shuffle(goals, rand)
  for (let i = 0; i < 1000; i++) {
    const npc = npcs[i]
    const category = goals[i]
    let from = pickStart(npc)
    let target
    for (let attempt = 0; attempt < 8; attempt++) {
      if (category === 'region_target') target = regionIds[rand() % regionIds.length]
      else if (category === 'home') target = pickFrom(homes)
      else if (category === 'internal_location') target = pickFrom(internal)
      else target = pickFrom(cities)
      const resolved = map.catalog.resolvePlace(target)
      if (!resolved || resolved.id !== from) break
    }
    if (!target) {
      target = category === 'home' ? pickFrom(homes) : category === 'major_city' ? pickFrom(cities) : pickFrom(internal)
    }
    queries.push({ actorId: npc.id, from, target, atMinutes: 300 + ((i * 137) % 1080) })
    categories.push(category)
  }

  return {
    label: 'real-wuxia',
    map,
    actors,
    queries,
    categories,
    burstQueries: null,
    conditionEngine,
    expected: {
      places: allPlaces.length,
      edges: map.graph.edges().length,
      regions: regionIds.length,
      actors: actors.size,
      homes: homes.length,
      cities: cities.length,
      internal: internal.length,
    },
  }
}

function runPart(part, planRoute, runtime) {
  const warmup = Math.min(5, part.queries.length)
  for (let i = 0; i < warmup; i++) planRoute(part.map, part.queries[i], runtime)

  const times = []
  const byCategory = new Map()
  const failures = new Map()
  const startWall = performance.now()
  for (let i = 0; i < part.queries.length; i++) {
    const begin = performance.now()
    const plan = planRoute(part.map, part.queries[i], runtime)
    const elapsed = performance.now() - begin
    times.push(elapsed)
    const category = part.categories ? part.categories[i] : part.label
    let bucket = byCategory.get(category)
    if (!bucket) {
      bucket = { times: [], ok: 0, failed: 0 }
      byCategory.set(category, bucket)
    }
    bucket.times.push(elapsed)
    if (plan.ok) bucket.ok++
    else {
      bucket.failed++
      failures.set(plan.reason, (failures.get(plan.reason) ?? 0) + 1)
    }
  }
  const wall = performance.now() - startWall
  const result = {
    label: part.label,
    expected: part.expected,
    wall: round(wall, 2),
    overall: roundedSummary(summarize(times)),
    categories: Object.fromEntries(
      [...byCategory.entries()].map(([name, bucket]) => [
        name,
        { ...roundedSummary(summarize(bucket.times)), ok: bucket.ok, failed: bucket.failed },
      ]),
    ),
    failures: Object.fromEntries(failures),
  }

  if (part.burstQueries) {
    for (let i = 0; i < 5; i++) planRoute(part.map, part.burstQueries[i], runtime)
    const burstTimes = []
    const burstWall = performance.now()
    for (const query of part.burstQueries) {
      const begin = performance.now()
      planRoute(part.map, query, runtime)
      burstTimes.push(performance.now() - begin)
    }
    result.burst = {
      wall: round(performance.now() - burstWall, 1),
      ...roundedSummary(summarize(burstTimes)),
    }
  }
  return result
}

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
})
try {
  const navigation = await server.ssrLoadModule('/src/plugins/map-system/navigation.ts')
  const compile = await server.ssrLoadModule('/src/plugins/map-system/compile.ts')
  const conditions = await server.ssrLoadModule('/src/plugins/map-system/conditions.ts')
  const conditionEngineModule = await server.ssrLoadModule('/src/core/condition-engine.ts')
  const mods = {
    compileMap: compile.compileMap,
    validateNavigationCondition: conditions.validateNavigationCondition,
    conditionEngine: conditionEngineModule.conditionEngine,
  }
  const outputs = []
  if (!skipSynthetic) {
    const part = buildSynthetic(mods)
    const runtime = createRuntime(part.conditionEngine, part.actors)
    outputs.push(runPart(part, navigation.planRoute, runtime))
  }
  if (!skipReal) {
    const loadMaps = await server.ssrLoadModule('/scripts/map-docs/load-maps.ts')
    const part = buildRealWuxia(mods, loadMaps.collectModMaps)
    const runtime = createRuntime(part.conditionEngine, part.actors)
    outputs.push(runPart(part, navigation.planRoute, runtime))
  }

  for (const output of outputs) {
    console.log(`\n[${output.label}] places=${output.expected.places} edges=${output.expected.edges} queries=${output.overall.count}`)
    if (output.label === 'real-wuxia') {
      console.log(`  pools: ${JSON.stringify(output.expected)}`)
    }
    console.log(`  ${formatMetrics('overall', output.overall)}`)
    console.log(`  wall=${output.wall}ms failures=${JSON.stringify(output.failures)}`)
    for (const [name, summary] of Object.entries(output.categories)) {
      console.log(
        `  ${formatMetrics(name, { ...summary, wall: summary.mean * summary.count })} ok=${summary.ok} failed=${summary.failed}`,
      )
    }
    if (output.burst) console.log(`  ${formatMetrics('burst', output.burst)} wall=${output.burst.wall}ms`)
  }
  if (jsonPath) {
    fs.writeFileSync(jsonPath, JSON.stringify(outputs, null, 2))
    console.log(`\nJSON written to ${jsonPath}`)
  }
} finally {
  await server.close()
}
