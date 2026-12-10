// 当前已加载模组的只读访问点。
// 目的：只需要「读当前 mod」的模块依赖这个叶子，而不是依赖 mod-loader
// （mod-loader 是加载编排门面；反向依赖它会形成 core 内部环）。
import type { LoadedMod } from './mod-types'

let currentMod: LoadedMod | null = null

export function setCurrentMod(mod: LoadedMod | null): void {
  currentMod = mod
}

export function getCurrentMod(): LoadedMod | null {
  return currentMod
}
