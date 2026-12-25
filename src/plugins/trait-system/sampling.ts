// 个体值相关采样（owner: trait-system）：高斯 copula。
// 潜在变量 z ~ N(0, R)，原始值 = mean + std × z，再按角色 min/max 截断。
import type { TraitDefinitions } from './types'

/** 下三角 Cholesky 分解；矩阵须对称正定（数值上接近奇异时给极小抖动）。 */
export function cholesky(matrix: number[][]): number[][] {
  const n = matrix.length
  const L: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0))
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let sum = matrix[i][j]
      for (let k = 0; k < j; k += 1) sum -= L[i][k] * L[j][k]
      if (i === j) {
        L[i][i] = Math.sqrt(Math.max(sum, 1e-12))
      } else {
        L[i][j] = sum / L[j][j]
      }
    }
  }
  return L
}

/** 标准正态对（Box-Muller），每次消耗两个随机数。 */
function standardNormals(n: number, rng: () => number): number[] {
  const out: number[] = []
  while (out.length < n) {
    const u1 = Math.max(rng(), Number.EPSILON)
    const u2 = rng()
    const radius = Math.sqrt(-2 * Math.log(u1))
    out.push(radius * Math.cos(2 * Math.PI * u2))
    if (out.length < n) out.push(radius * Math.sin(2 * Math.PI * u2))
  }
  return out
}

/** 按相关结构采样全部个体值（未出现在 copula 里的角色取 min/max 中点）。 */
export function sampleTraits(
  definitions: TraitDefinitions,
  rng: () => number = Math.random,
): Record<string, number> {
  const out: Record<string, number> = {}
  const sampling = definitions.sampling
  if (!sampling) {
    for (const [role, def] of Object.entries(definitions.roles)) out[role] = (def.min + def.max) / 2
    return out
  }
  const L = cholesky(sampling.correlation)
  const z = standardNormals(sampling.order.length, rng)
  for (let i = 0; i < sampling.order.length; i += 1) {
    let value = 0
    for (let k = 0; k <= i; k += 1) value += L[i][k] * z[k]
    const role = sampling.order[i]
    const marginal = sampling.traits[role]
    const def = definitions.roles[role]
    const raw = marginal.mean + marginal.std * value
    out[role] = def ? Math.min(def.max, Math.max(def.min, raw)) : raw
  }
  for (const [role, def] of Object.entries(definitions.roles)) {
    if (!(role in out)) out[role] = (def.min + def.max) / 2
  }
  return out
}
