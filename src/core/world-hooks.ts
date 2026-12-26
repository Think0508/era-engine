// 世界重置 hook 注册表（owner: core）。
// modLoader.resetWorld() 在重建角色后按注册顺序调用；插件用于重建非角色投影（如地图地点实体）。
const worldResetHooks = new Set<() => void>()

export function registerWorldResetHook(hook: () => void): void {
  worldResetHooks.add(hook)
}

export function runWorldResetHooks(): void {
  for (const hook of worldResetHooks) hook()
}

export function clearWorldResetHooks(): void {
  worldResetHooks.clear()
}
