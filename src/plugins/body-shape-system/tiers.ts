// 注释：档位表通用工具（身高/阴茎共用；胸/臀已无档位）——纯函数、无实体依赖。
// 语义：min 闭 / max 开；低于首档收边为首档、高于末档收边为末档。

export interface TierTable {
  names: string[]                       // 档名，按 min 升序
  tierBy: Map<string, { min: number; max: number }>
  defaultTier: string
}

export function tierOf(t: TierTable, value: number): string | null {
  if (!t.names.length || typeof value !== 'number' || !Number.isFinite(value)) return null
  const first = t.tierBy.get(t.names[0])!
  if (value < first.min) return t.names[0]
  for (const name of t.names) {
    const d = t.tierBy.get(name)!
    if (value >= d.min && value < d.max) return name
  }
  return t.names[t.names.length - 1]
}

export function tierRank(t: TierTable, valueOrName: number | string): number {
  const name = typeof valueOrName === 'string' ? valueOrName : tierOf(t, valueOrName)
  return name ? t.names.indexOf(name) : -1
}
