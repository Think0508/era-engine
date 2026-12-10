// 运行时可变状态登记表（2026-12-10，ADR-0033）。
// 目的：让“有哪些全局状态、谁能重置、在哪个场景可重置”变成可查询的清单，
// 而不是散落在各模块的 clear()/__reset* 里靠记忆维护。
//
// 分域而不是一个 resetAll：
//   boot       = 启动前可安全清（当前 = bootEngine 原有的 4 项）
//   test       = 测试隔离可清（含 API/事件/定义等；插件 once 标志另属第 3 阶段）
//   mod-switch = 切换模组时需要的子集（预留，暂未接线）

export type RuntimeScope = 'boot' | 'test' | 'mod-switch'

export interface Resettable {
  /** 唯一 owner id（如 'entity-system'） */
  id: string
  /** 该 reset 在哪些域可用 */
  scopes: RuntimeScope[]
  reset: () => void
}

const resettables = new Map<string, Resettable>()

/** 登记（幂等：同 id 覆盖）。 */
export function registerResettable(entry: Resettable): void {
  resettables.set(entry.id, entry)
}

export function unregisterResettable(id: string): void {
  resettables.delete(id)
}

/** 测试用：清空登记表（生产不需要）。 */
export function __clearResettables(): void {
  resettables.clear()
}

/** 清单（诊断/测试用，按 id 排序）。 */
export function listResettables(): { id: string; scopes: RuntimeScope[] }[] {
  return [...resettables.values()]
    .map(e => ({ id: e.id, scopes: [...e.scopes] }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * 执行某域的全部 reset。单个失败不阻断其他项，最后汇总抛出
 * （带 owner id，便于定位是谁的状态没清干净）。
 */
export function resetRuntime(scope: RuntimeScope): void {
  const failures: string[] = []
  for (const entry of resettables.values()) {
    if (!entry.scopes.includes(scope)) continue
    try {
      entry.reset()
    } catch (err) {
      failures.push(`${entry.id}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (failures.length > 0) {
    throw new Error(`resetRuntime('${scope}') 有 ${failures.length} 项失败：\n  ${failures.join('\n  ')}`)
  }
}
