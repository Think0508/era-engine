// 数值/区间谓词（叶子模块）：合并助手与校验器共用，避免 merge ↔ validate 互相依赖。

export const isNum = (v: any): boolean => typeof v === 'number' && Number.isFinite(v)

export const isPair = (v: any): boolean =>
  Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]) && v[0] < v[1]
