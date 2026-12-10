// 最小 semver 范围求值（无第三方依赖）。
// 支持：精确 x.y.z、^、~、>=、>、<=、<、*、||。忽略 prerelease/build 后缀。
// 用途：plugin.toml / mod meta.toml 的依赖版本校验（plugin-manager、boot）。

export interface ParsedVersion {
  major: number
  minor: number
  patch: number
}

export function parseVersion(version: string): ParsedVersion {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version.trim())
  if (!m) throw new Error(`无效版本号 '${version}'（期望 x.y.z）`)
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) }
}

function compare(a: ParsedVersion, b: ParsedVersion): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch
}

/** version 是否满足 range。range 非法时抛错（不静默通过）。 */
export function satisfies(version: string, range: string): boolean {
  const v = parseVersion(version)
  const alternatives = range.split('||').map((s) => s.trim()).filter(Boolean)
  if (alternatives.length === 0) return true
  return alternatives.some((alt) => satisfiesOne(v, alt))
}

function satisfiesOne(v: ParsedVersion, range: string): boolean {
  if (range === '*' || range === '') return true
  const m = /^(\^|~|>=|<=|>|<|=)?\s*v?(\d+)\.(\d+)\.(\d+)$/.exec(range)
  if (!m) throw new Error(`无效版本范围 '${range}'（支持 ^ ~ >= > <= < = 与 x.y.z）`)
  const op = m[1] ?? '='
  const target: ParsedVersion = { major: Number(m[2]), minor: Number(m[3]), patch: Number(m[4]) }
  const c = compare(v, target)
  switch (op) {
    case '=': return c === 0
    case '>=': return c >= 0
    case '>': return c > 0
    case '<=': return c <= 0
    case '<': return c < 0
    case '~': {
      const upper: ParsedVersion = { major: target.major, minor: target.minor + 1, patch: 0 }
      return c >= 0 && compare(v, upper) < 0
    }
    case '^': {
      const upper: ParsedVersion =
        target.major > 0
          ? { major: target.major + 1, minor: 0, patch: 0 }
          : target.minor > 0
            ? { major: 0, minor: target.minor + 1, patch: 0 }
            : { major: 0, minor: 0, patch: target.patch + 1 }
      return c >= 0 && compare(v, upper) < 0
    }
    default: return false
  }
}
