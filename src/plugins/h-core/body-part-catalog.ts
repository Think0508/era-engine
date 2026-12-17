// 部位目录（单一来源）——owner: h-core
// 数据：data/default/body-parts.toml（mod 可在 definitions/body-parts.toml 按 key 覆盖/新增）。
// 一个部位条目承载所有 facet：surface_id（body_semen）、feel_id（快感/绝顶）、
// insert（插入键 → insert_position）、容量/淋浴保留/吸收。
// 这里的 facet 编号互不混用：例如 surface_id 10 = 尿道，而 insert_position 10 = 腿。
import { getDefinition } from '../../core/definition-registry'
import { errorReporter } from '../../core/error-reporter'
import { createLoadMerged } from '../../core/mod-parse/shared'
import type { RawTomlMap } from '../../core/mod-types'

export interface BodyPartDef {
  /** 稳定语义键（英文） */
  key: string
  /** 规范中文显示名（唯一，不参与存储） */
  name: string
  /** 身体表面编号 = body_semen 的键 */
  surfaceId?: number
  /** 快感/绝顶部位编号 */
  feelId?: number
  /** 快感属性名（attributes.toml 的 parameter） */
  feelAttr?: string
  /** 感度能力名 */
  sensitivity?: string
  /** 二段行为前缀 */
  prefix?: string
  /** 绝顶经验 id */
  expId?: number
  /** 插入键 → h_state.insert_position */
  insert: Record<string, number>
  /** 精液最大容量 ml（默认 100） */
  maxVolume: number
  /** 淋浴保留比例 0-1（默认 0 = 全清） */
  showerKeepRate: number
  /** 是否吸收精液 */
  absorb: boolean
}

export interface BodyPartCatalog {
  parts: BodyPartDef[]
  byKey: Map<string, BodyPartDef>
  byName: Map<string, BodyPartDef>
  bySurfaceId: Map<number, BodyPartDef>
  byFeelId: Map<number, BodyPartDef>
  byInsertKey: Map<string, { part: BodyPartDef; position: number }>
  byInsertPosition: Map<number, BodyPartDef>
}

const DEFAULT_MAX_VOLUME = 100

const EMPTY_CATALOG: BodyPartCatalog = {
  parts: [],
  byKey: new Map(),
  byName: new Map(),
  bySurfaceId: new Map(),
  byFeelId: new Map(),
  byInsertKey: new Map(),
  byInsertPosition: new Map(),
}

interface RawBodyPart {
  name?: unknown
  surface_id?: unknown
  feel_id?: unknown
  feel_attr?: unknown
  sensitivity?: unknown
  prefix?: unknown
  exp_id?: unknown
  insert?: unknown
  max_volume?: unknown
  shower_keep_rate?: unknown
  absorb?: unknown
}

function report(file: string, message: string, suggestion: string): void {
  errorReporter.report({ source: 'h-core', severity: 'error', file, message, suggestion })
}

function readNonNegativeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}

function readInsert(key: string, value: unknown, file: string): Record<string, number> {
  if (value === undefined) return {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    report(file, `部位 '${key}' 的 insert 必须是表（insert = { vagina = 0 }）`, '插入键 → 插入位编号')
    return {}
  }
  const out: Record<string, number> = {}
  for (const [insertKey, position] of Object.entries(value)) {
    const pos = readNonNegativeInt(position)
    if (pos === undefined) {
      report(file, `部位 '${key}' 的 insert.${insertKey} 必须是非负整数（实际 ${String(position)}）`, '插入位编号与 h_state.insert_position 一致')
      continue
    }
    out[insertKey] = pos
  }
  return out
}

export function loadBodyParts(rawTomlMap: RawTomlMap, modName: string): BodyPartCatalog {
  const file = 'body-parts.toml'
  // createLoadMerged(skipDeepMerge=false) 返回的是 key（parts）下的合并结果本身
  const merged = createLoadMerged(rawTomlMap, modName)<Record<string, RawBodyPart>>(file, 'parts') ?? {}
  const catalog: BodyPartCatalog = {
    parts: [],
    byKey: new Map(),
    byName: new Map(),
    bySurfaceId: new Map(),
    byFeelId: new Map(),
    byInsertKey: new Map(),
    byInsertPosition: new Map(),
  }

  for (const [key, raw] of Object.entries(merged)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      report(file, `部位 '${key}' 的定义必须是表`, `用 [parts.${key}] 写部位字段`)
      continue
    }
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (!name) {
      report(file, `部位 '${key}' 缺少 name`, '每个部位必须有唯一的中文显示名')
      continue
    }

    const surfaceId = raw.surface_id === undefined ? undefined : readNonNegativeInt(raw.surface_id)
    if (raw.surface_id !== undefined && surfaceId === undefined) {
      report(file, `部位 '${key}' 的 surface_id 必须是非负整数`, '身体表面编号 = body_semen 的键')
      continue
    }
    const feelId = raw.feel_id === undefined ? undefined : readNonNegativeInt(raw.feel_id)
    if (raw.feel_id !== undefined && feelId === undefined) {
      report(file, `部位 '${key}' 的 feel_id 必须是非负整数`, '快感/绝顶部位编号')
      continue
    }
    const expId = raw.exp_id === undefined ? undefined : readNonNegativeInt(raw.exp_id)
    if (raw.exp_id !== undefined && expId === undefined) {
      report(file, `部位 '${key}' 的 exp_id 必须是非负整数`, '绝顶经验 id')
      continue
    }
    const insert = readInsert(key, raw.insert, file)

    if (surfaceId === undefined && feelId === undefined && Object.keys(insert).length === 0) {
      report(file, `部位 '${key}' 没有任何 facet（surface_id / feel_id / insert）`, '至少声明一个编号，否则该条目无意义')
      continue
    }
    if (feelId !== undefined) {
      for (const field of ['feel_attr', 'sensitivity', 'prefix'] as const) {
        if (typeof raw[field] !== 'string' || !raw[field]) {
          report(file, `部位 '${key}' 有 feel_id 但缺少 ${field}`, '快感部位需要属性名/感度名/二段前缀')
        }
      }
    }

    const maxVolume = raw.max_volume === undefined ? DEFAULT_MAX_VOLUME : raw.max_volume
    if (typeof maxVolume !== 'number' || !Number.isFinite(maxVolume) || maxVolume <= 0) {
      report(file, `部位 '${key}' 的 max_volume 必须是正数`, '精液容量（ml），默认 100')
      continue
    }
    const showerKeepRate = raw.shower_keep_rate === undefined ? 0 : raw.shower_keep_rate
    if (typeof showerKeepRate !== 'number' || showerKeepRate < 0 || showerKeepRate > 1) {
      report(file, `部位 '${key}' 的 shower_keep_rate 必须是 0-1 的数`, '淋浴后保留比例；默认 0 = 全清')
      continue
    }
    const absorb = raw.absorb === undefined ? false : raw.absorb
    if (typeof absorb !== 'boolean') {
      report(file, `部位 '${key}' 的 absorb 必须是布尔值`, '是否吸收精液')
      continue
    }

    const def: BodyPartDef = {
      key,
      name,
      surfaceId,
      feelId,
      feelAttr: typeof raw.feel_attr === 'string' ? raw.feel_attr : undefined,
      sensitivity: typeof raw.sensitivity === 'string' ? raw.sensitivity : undefined,
      prefix: typeof raw.prefix === 'string' ? raw.prefix : undefined,
      expId,
      insert,
      maxVolume,
      showerKeepRate,
      absorb,
    }

    // 唯一性：任一 facet 冲突 → 整个条目拒绝，避免半注册状态
    const surfaceOwner = surfaceId !== undefined ? catalog.bySurfaceId.get(surfaceId) : undefined
    const feelOwner = feelId !== undefined ? catalog.byFeelId.get(feelId) : undefined
    const nameOwner = catalog.byName.get(name)
    const insertKeyOwner = Object.keys(insert).find(k => catalog.byInsertKey.has(k))
    const insertPosOwner = Object.values(insert).find(p => catalog.byInsertPosition.has(p))
    if (surfaceOwner || feelOwner || nameOwner || insertKeyOwner !== undefined || insertPosOwner !== undefined) {
      const conflict = surfaceOwner
        ? `surface_id ${surfaceId}（与 '${surfaceOwner.key}' 重复）`
        : feelOwner
          ? `feel_id ${feelId}（与 '${feelOwner.key}' 重复）`
          : nameOwner
            ? `name '${name}'（与 '${nameOwner.key}' 重复）`
            : insertKeyOwner !== undefined
              ? `插入键 '${insertKeyOwner}' 已被占用`
              : `插入位 ${insertPosOwner} 已被占用`
      report(file, `部位 '${key}' 的 ${conflict}`, '每个 facet 编号/名称必须全局唯一；检查 mod 是否覆盖出冲突')
      continue
    }

    catalog.parts.push(def)
    catalog.byKey.set(key, def)
    catalog.byName.set(name, def)
    if (surfaceId !== undefined) catalog.bySurfaceId.set(surfaceId, def)
    if (feelId !== undefined) catalog.byFeelId.set(feelId, def)
    for (const [insertKey, position] of Object.entries(insert)) {
      catalog.byInsertKey.set(insertKey, { part: def, position })
      catalog.byInsertPosition.set(position, def)
    }
  }

  return catalog
}

/** 当前 mod 的部位目录（只读；缺失时返回空目录）。 */
export function getBodyPartCatalog(): BodyPartCatalog {
  return getDefinition<BodyPartCatalog>('body_part') ?? EMPTY_CATALOG
}

export function getBodyPartByKey(key: string): BodyPartDef | undefined {
  return getBodyPartCatalog().byKey.get(key)
}

export function getBodyPartBySurfaceId(id: number): BodyPartDef | undefined {
  return getBodyPartCatalog().bySurfaceId.get(id)
}

export function getBodyPartByFeelId(id: number): BodyPartDef | undefined {
  return getBodyPartCatalog().byFeelId.get(id)
}

export function getBodyPartByInsertKey(key: string): { part: BodyPartDef; position: number } | undefined {
  return getBodyPartCatalog().byInsertKey.get(key)
}

export function getBodyPartByInsertPosition(position: number): BodyPartDef | undefined {
  return getBodyPartCatalog().byInsertPosition.get(position)
}

/** 所有带快感编号的部位（按 feel_id 升序，保证结算顺序稳定）。 */
export function getFeelParts(): BodyPartDef[] {
  return getBodyPartCatalog().parts
    .filter(p => p.feelId !== undefined)
    .sort((a, b) => (a.feelId as number) - (b.feelId as number))
}

/** 插入位 → 身体表面编号（无映射时回退 6 = 阴道，保持旧行为）。 */
export function insertPositionToBodyCid(position: number): number {
  return getBodyPartByInsertPosition(position)?.surfaceId ?? 6
}

export function getBodyPartMaxVolume(surfaceId: number): number {
  return getBodyPartBySurfaceId(surfaceId)?.maxVolume ?? DEFAULT_MAX_VOLUME
}

export function getBodyPartShowerKeepRate(surfaceId: number): number {
  return getBodyPartBySurfaceId(surfaceId)?.showerKeepRate ?? 0
}

export function getAbsorbingBodyPartIds(): number[] {
  return getBodyPartCatalog().parts
    .filter(p => p.absorb && p.surfaceId !== undefined)
    .map(p => p.surfaceId as number)
    .sort((a, b) => a - b)
}

/** 按数字 surface_id、稳定 key、规范中文名或插入键解析部位（无别名表）。 */
export function resolveBodyPart(input: string | number | undefined | null): BodyPartDef | undefined {
  if (input === undefined || input === null) return undefined
  const catalog = getBodyPartCatalog()
  if (typeof input === 'number') return catalog.bySurfaceId.get(input)
  if (/^\d+$/.test(input)) return catalog.bySurfaceId.get(Number(input))
  return catalog.byKey.get(input) ?? catalog.byInsertKey.get(input)?.part ?? catalog.byName.get(input)
}
