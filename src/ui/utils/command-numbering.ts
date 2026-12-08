// 指令编号分配（单一来源）——CommandBar 显示与数字键输入共用同一份映射。
//
// 规则：
// - 同一指令（按 id）只占一个编号：收藏夹是 Act 列表的重复展示，显示同一个编号而不是另起一套。
// - 分配顺序 = 显示顺序：收藏夹 → Act → Ex，保证玩家从上往下读到的编号是递增的。
// - Ex_COM 从 200 起，跳过已被占用的编号（Act 指令极多时也不会撞号）。

export function assignCommandNumbers(
  favoriteIds: readonly string[],
  actIds: readonly string[],
  exIds: readonly string[],
): Map<string, number> {
  const numbers = new Map<string, number>()
  const used = new Set<number>()
  let next = 1
  const take = (): number => {
    while (used.has(next)) next++
    used.add(next)
    return next
  }

  for (const id of [...favoriteIds, ...actIds]) {
    if (!numbers.has(id)) numbers.set(id, take())
  }

  let nextEx = 200
  for (const id of exIds) {
    if (numbers.has(id)) continue
    while (used.has(nextEx)) nextEx++
    used.add(nextEx)
    numbers.set(id, nextEx++)
  }

  return numbers
}
