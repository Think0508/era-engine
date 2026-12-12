// 条件引擎代理域 body_shape.* 的路径解析（2026-12-10 从 index.ts 拆出）。
// 条件写法：body_shape.selected.胸围 / body_shape.{charId}.身高 /
//           body_shape.{charId}.相对硬度 / body_shape.{charId}.阴茎.当前长度|当前直径|当前硬度 /
//           body_shape.{charId}.阴道.当前深度|当前内段腔径|状态|兴奋
// 读时先 reconcile（懒物化正确——未消费的 [巨乳] 女孩也能 query 到 90）。
import { entitySystem } from '../../core/entity-system'
import * as penis from './penis'
import * as vagina from './vagina'
import * as height from './height'
import * as weight from './weight'
import * as bodyFat from './body-fat'
import * as shoulder from './shoulder'
import * as circumference from './circumference'
import * as leg from './leg'
import * as shape from './shape'
import {
  BUST, HEIGHT, HIP,
  getPenis, getVagina, getHeight, getCircumference, getLeg,
  heightFor, weightFor, bodyFatFor, shoulderFor, shapeFor,
  modeOf, readAcgTiming, getBustValue, getHipValue,
  getAnchorAgeValue, getGrowthModeValue, getAdultProjection,
} from './runtime'

export function resolvePath(segments: string[], ctx: any): any {
  const charKey = segments?.[0]
  if (!charKey) return undefined
  const charId = charKey === 'selected' ? (ctx?.selectedCharacterId ?? null) : charKey
  if (!charId) return undefined
  const field = segments?.[1]
  const r = getPenis()

  if (field === '相对硬度') {
    if (!r) return undefined
    const char = entitySystem.get('character', charId) as any
    if (!char) return undefined
    return penis.readRelativeHardness(char, r)
  }
  if (field === '阴茎') {
    if (!r) return undefined
    const char = entitySystem.get('character', charId) as any
    if (!char) return undefined
    const sub = segments?.[2]
    if (!sub) return undefined
    const m = penis.getMetrics(char, r)
    if (!m) return undefined
    return Object.prototype.hasOwnProperty.call(m, sub) ? (m as any)[sub] : undefined
  }
  if (field === '阴道') {
    const rv = getVagina()
    if (!rv) return undefined
    const char = entitySystem.get('character', charId) as any
    if (!char) return undefined
    const sub = segments?.[2]
    if (!sub) return undefined
    const m = vagina.getMetrics(char, rv)
    if (!m) return undefined
    return Object.prototype.hasOwnProperty.call(m, sub) ? (m as any)[sub] : undefined
  }
  // 女性形状分类（胸型/八字奶/阴唇形状）——无成长，任意年龄等于 authored 值；写实/ACG 共用。
  if (field === '形状') {
    const char = entitySystem.get('character', charId) as any
    const rsh = shapeFor(char)
    if (!rsh || !char) return undefined
    const sub = segments?.[2]
    if (!sub) return undefined
    const m = shape.getMetrics(char, rsh)
    if (!m) return undefined
    return Object.prototype.hasOwnProperty.call(m, sub) ? (m as any)[sub] : undefined
  }
  if (field === HEIGHT) {
    const char = entitySystem.get('character', charId) as any
    const rh = heightFor(char)
    if (!rh || !char) return undefined
    return height.getMetrics(char, rh)?.当前身高
  }
  if (field === '定型基准身高') {
    const char = entitySystem.get('character', charId) as any
    const rh = heightFor(char)
    if (!rh || !char) return undefined
    return height.getMetrics(char, rh)?.定型基准身高
  }
  if (field === '基准身高档') {
    const char = entitySystem.get('character', charId) as any
    const rh = heightFor(char)
    if (!rh || !char) return undefined
    return height.getMetrics(char, rh)?.基准身高档
  }
  if (field === '身高阶段') {
    const char = entitySystem.get('character', charId) as any
    const rh = heightFor(char)
    if (!rh || !char) return undefined
    return height.getMetrics(char, rh)?.阶段
  }
  if (field === '身高是否成年') {
    const char = entitySystem.get('character', charId) as any
    const rh = heightFor(char)
    if (!rh || !char) return undefined
    return height.getMetrics(char, rh)?.是否成年
  }
  if (field === '体重') {
    const char = entitySystem.get('character', charId) as any
    const rw = weightFor(char)
    if (!rw || !char) return undefined
    return weight.getMetrics(char, rw)?.当前体重
  }
  if (field === '定型基准体重') {
    const char = entitySystem.get('character', charId) as any
    const rw = weightFor(char)
    if (!rw || !char) return undefined
    return weight.getMetrics(char, rw)?.定型基准体重
  }
  if (field === '体重阶段') {
    const char = entitySystem.get('character', charId) as any
    const rw = weightFor(char)
    if (!rw || !char) return undefined
    return weight.getMetrics(char, rw)?.阶段
  }
  if (field === '体重是否成年') {
    const char = entitySystem.get('character', charId) as any
    const rw = weightFor(char)
    if (!rw || !char) return undefined
    return weight.getMetrics(char, rw)?.是否成年
  }
  if (field === '体脂率') {
    const char = entitySystem.get('character', charId) as any
    const rb = bodyFatFor(char)
    if (!rb || !char) return undefined
    return bodyFat.getMetrics(char, rb)?.当前体脂率
  }
  if (field === '定型基准体脂率') {
    const char = entitySystem.get('character', charId) as any
    const rb = bodyFatFor(char)
    if (!rb || !char) return undefined
    return bodyFat.getMetrics(char, rb)?.定型基准体脂率
  }
  if (field === '体脂率阶段') {
    const char = entitySystem.get('character', charId) as any
    const rb = bodyFatFor(char)
    if (!rb || !char) return undefined
    return bodyFat.getMetrics(char, rb)?.阶段
  }
  if (field === '体脂率是否成年') {
    const char = entitySystem.get('character', charId) as any
    const rb = bodyFatFor(char)
    if (!rb || !char) return undefined
    return bodyFat.getMetrics(char, rb)?.是否成年
  }
  if (field === '肩宽') {
    const char = entitySystem.get('character', charId) as any
    const rs = shoulderFor(char)
    if (!rs || !char) return undefined
    return shoulder.getMetrics(char, rs, heightFor(char))?.当前肩宽
  }
  if (field === '定型基准肩宽') {
    const char = entitySystem.get('character', charId) as any
    const rs = shoulderFor(char)
    if (!rs || !char) return undefined
    return shoulder.getMetrics(char, rs, heightFor(char))?.定型基准肩宽
  }
  if (field === '肩宽阶段') {
    const char = entitySystem.get('character', charId) as any
    const rs = shoulderFor(char)
    if (!rs || !char) return undefined
    return shoulder.getMetrics(char, rs, heightFor(char))?.阶段
  }
  if (field === '肩宽是否成年') {
    const char = entitySystem.get('character', charId) as any
    const rs = shoulderFor(char)
    if (!rs || !char) return undefined
    return shoulder.getMetrics(char, rs, heightFor(char))?.是否成年
  }
  if (field === '肩宽比') {
    const char = entitySystem.get('character', charId) as any
    const rs = shoulderFor(char)
    if (!rs || !char) return undefined
    return shoulder.getMetrics(char, rs, heightFor(char))?.肩宽比
  }
  if (field === '基准肩宽比') {
    const char = entitySystem.get('character', charId) as any
    const rs = shoulderFor(char)
    if (!rs || !char) return undefined
    return shoulder.getMetrics(char, rs, heightFor(char))?.基准肩宽比
  }
  // 独立围度算法库：body_shape.围度.{下胸围|罩杯差|胸围|腰围|臀围|大腿围|臀凸比}[.基准|阶段|是否成年|因子]
  if (field === '围度') {
    const rc = getCircumference()
    const char = entitySystem.get('character', charId) as any
    if (!rc || !char) return undefined
    const sub = segments?.[2]
    if (!sub || (sub !== '胸围' && !(circumference.CIR_FIELDS as readonly string[]).includes(sub))) return undefined
    const f = sub as circumference.CircumferenceCurrentField
    const m = circumference.getMetrics(char, rc)
    if (!m) return undefined
    const extra = segments?.[3]
    if (f === '臀凸比') {
      if (!extra) return m.臀凸比
      if (extra === '基准' || extra === '当前') return m.臀凸比
      if (extra === '阶段') return '成人'
      if (extra === '是否成年') return true
      if (extra === '因子') return 1
      return undefined
    }
    const part = (m as any)[f] as circumference.CircumferencePart
    if (!extra) return part.当前
    switch (extra) {
      case '基准': return part.基准
      case '当前': return part.当前
      case '阶段': return part.阶段
      case '是否成年': return part.是否成年
      case '因子': return part.成长因子
      case '年龄': return part.年龄
      default: return undefined
    }
  }
  if (field === '腿长') {
    const rl = getLeg()
    const char = entitySystem.get('character', charId) as any
    if (!rl || !char) return undefined
    return leg.getLegLength(char, rl, getHeight())
  }
  if (field === '定型基准腿长') {
    const rl = getLeg()
    const char = entitySystem.get('character', charId) as any
    if (!rl || !char) return undefined
    return leg.getLegLengthBase(char, rl, getHeight())
  }
  if (field === '腿长阶段') {
    const rl = getLeg()
    const char = entitySystem.get('character', charId) as any
    if (!rl || !char) return undefined
    return leg.getLegLengthStage(char, rl, getHeight())
  }
  if (field === '腿长是否成年') {
    const rl = getLeg()
    const char = entitySystem.get('character', charId) as any
    if (!rl || !char) return undefined
    return leg.getLegLengthAdult(char, rl, getHeight())
  }
  if (field === '腿长比') {
    const rl = getLeg()
    const char = entitySystem.get('character', charId) as any
    if (!rl || !char) return undefined
    return leg.getLegLengthRatio(char, rl, getHeight())
  }
  if (field === '基准腿长比') {
    const rl = getLeg()
    const char = entitySystem.get('character', charId) as any
    if (!rl || !char) return undefined
    return leg.getLegLengthBaseRatio(char, rl, getHeight())
  }
  // ACG 算法条件：模式 + 两偏移；身体判定直接用 canonical 数值区间（胸围/罩杯差/身高/臀围），不设档位。
  if (field === '体态模式' || field === '发育偏移' || field === '胸臀偏移') {
    const char = entitySystem.get('character', charId) as any
    if (!char) return undefined
    if (field === '体态模式') return modeOf(char)
    const timing = readAcgTiming(char)
    return field === '发育偏移' ? timing.发育偏移 : timing.胸臀偏移
  }
  if (field === '定型年龄' || field === '成长模式') {
    const char = entitySystem.get('character', charId) as any
    if (!char) return undefined
    return field === '定型年龄' ? getAnchorAgeValue(charId) : getGrowthModeValue(charId)
  }
  if (field === '成年投影') {
    const channel = segments?.[2]
    if (!channel) return undefined
    const entry = getAdultProjection(charId)?.[channel]
    if (!entry) return undefined
    const extra = segments?.[3]
    if (extra === '上限') return entry.ceiling
    if (extra === '受限') return entry.clamped
    return entry.value
  }
  if (field === BUST) return getBustValue(charId) ?? undefined
  if (field === HIP) return getHipValue(charId) ?? undefined
  return undefined
}
