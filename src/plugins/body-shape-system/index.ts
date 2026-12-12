// 注释：body-shape-system 插件——身体特征数值库。
//   - 胸/臀/身高：canonical 数值 + 区间判定（无档位/天赋；身高档纯派生标签）。
//   - 阴茎：authored 初始量「定型基准长度/围度(S=83) + 膨胀系数 + 最大硬度 + 持久度/恢复力」+ 角色级「相对硬度 S」；
//     当前值 = 成年潜在值 × 年龄因子（base.年龄；1–11 慢 / 11–16 快 / 16+=1），
//     派生疲软(S=0)/正常最大(S=91)/超常最大(S=100)/当前尺寸/当前硬度；档位以**当前**正常最大长度为基座，
//     jj_0~3 前提由本插件注册（读 getSizeRank，无 base.阴茎大小 镜像）。
//   - 通信：ctx.api.register('body-shape', ...)；尺寸写发 character:changed，S 写发
//     body-shape:relative_hardness_changed；条件走代理域 body_shape.*（读时 reconcile）。
//   - 2026-10：body_shape 从 L3 降为 L1（authored 初值可写）；派生字段仍由本系统独占。

import type { PluginContext, GameContext } from '../../core/types'
import { entitySystem } from '../../core/entity-system'
import { conditionEngine, registerProxyDomain } from '../../core/condition-engine'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { loadBodyShape } from './load'
import { tierRank } from './tiers'
import * as penis from './penis'
import * as vagina from './vagina'
import * as height from './height'
import * as weight from './weight'
import * as bodyFat from './body-fat'
import * as shoulder from './shoulder'
import * as circumference from './circumference'
import * as leg from './leg'
import * as shape from './shape'
import { buildDims, diagnoseImpl, getHeight, getPenis, heightFor, resetDims } from './runtime'
import { resolvePath } from './resolve-path'
import { bodyShapeQuery, getSnapshot } from './query'

// ============ 条件引擎代理域（counter-system 先例）============
// 条件写法：body_shape.selected.胸围 / body_shape.{charId}.身高 /
//           body_shape.{charId}.相对硬度 / body_shape.{charId}.阴茎.当前长度|当前直径|当前硬度 /
//           body_shape.{charId}.阴道.当前深度|当前内段腔径|状态|兴奋
// 读时先 reconcile（懒物化正确——未消费的 [巨乳] 女孩也能 query 到 90）
export function onLoad(_ctx: PluginContext): void {
  // 数据 schema/loader 归本插件；core 只负责在 onLoad 之后、onEnable 之前运行它。
  registerDefinitionLoader({
    type: 'body_shape',
    owner: 'body-shape-system',
    load: (raw, mod, modName) => loadBodyShape(raw, mod, modName),
  })
}

export function onEnable(ctx: PluginContext): void {
  buildDims()

  // 注释：mod 切换/热更新后重建档位表（对齐 gain-rule-system 重载惯例），并重扫镜像
  ctx.events.on('game:mod_loaded', () => {
    resetDims()
    buildDims()
    penis.clearPenisWarnings()
    vagina.clearVaginaWarnings()
    height.clearHeightWarnings()
    weight.clearWeightWarnings()
    bodyFat.clearBodyFatWarnings()
    shoulder.clearShoulderWarnings()
    circumference.clearCircumferenceWarnings()
    leg.clearLegWarnings()
    shape.clearShapeWarnings()
  })

  // 注释：条件代理域 body_shape.* —— 与 counter-system 同型（root 段转发）
  registerProxyDomain('body_shape', 'body-shape', 'resolvePath')

  // 注释：身高档前提 hgt_0..N-1（复刻 jj_0~3 的形态）——查 actor（sourceId）的当前身高档 rank。
  {
    const count = Math.max(1, getHeight()?.names.length ?? 0)
    for (let i = 0; i < count; i++) {
      const idx = i
      conditionEngine.registerPremise(`hgt_${idx}`, (pctx: GameContext) => {
        const actorId = pctx.sourceId ?? pctx.player?.id ?? null
        const actor = actorId ? entitySystem.get('character', actorId) as any : null
        if (!actor) return false
        const r = heightFor(actor)
        if (!r || !height.isApplicable(actor, r)) return false
        const m = height.getMetrics(actor, r)
        if (!m || !m.身高档) return false
        return tierRank(r, m.当前身高) === idx
      })
    }
  }

  // 注释：阴茎档位前提 jj_0~3（复刻 hgt_ 的形态）——查 actor（sourceId）的当前正常最大长度档 rank。
  // 唯一数据源 = body_shape canonical 初始量；不再写/读 base.阴茎大小 镜像。
  {
    const count = Math.max(1, getPenis()?.tier.names.length ?? 0)
    for (let i = 0; i < count; i++) {
      const idx = i
      conditionEngine.registerPremise(`jj_${idx}`, (pctx: GameContext) => {
        const actorId = pctx.sourceId ?? pctx.player?.id ?? null
        const actor = actorId ? entitySystem.get('character', actorId) as any : null
        if (!actor) return false
        const r = getPenis()
        if (!r || !penis.isApplicable(actor, r)) return false
        return penis.getSizeRank(actor, r) === idx
      })
    }
  }

  ctx.api.register('body-shape', {
    getSnapshot,
    resolvePath,
    // 纯查询、零写入，可传假想 S（相对硬度）——h-arousal 用外部 E 取当前尺寸/硬度
    resolvePenis: bodyShapeQuery.resolvePenis,
    diagnose: diagnoseImpl,
  })
}






