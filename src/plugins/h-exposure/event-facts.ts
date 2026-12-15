// h-exposure 事件事实接入（event-fact-system 软依赖）
// 职责：把暴露模式设置（exposure_set_level）与暴露被发现（exposure_discovered）
// 记录为 EventFact v2（actors/intent/perception/payload），并经 interaction.ingest 可选入队。
// 软依赖守卫：event-fact API 缺失时静默跳过；记录失败上报 warning，不影响露出主流程。

import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'
import { gameContext, gameTimeToTotalMinutes } from '../../core/game-context'

const SOURCE = 'h-exposure'

interface ExposureActor {
  characterId: string
  role: string
  intent?: 'intentional' | 'accidental'
}

function hasEventFactApi(): boolean {
  return apiSystem.has('event-fact', 'record') && apiSystem.has('event-fact', 'nextId')
}

function reportEventFactFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  errorReporter.report({
    source: SOURCE,
    severity: 'warning',
    message: `记录事件事实失败：${message}`,
    suggestion: '检查 event-fact-system 是否正常启用及事件数据是否合法；失败不影响露出主流程',
  })
}

// 注释：partner 目标来源与 h-exposure 场景判定一致（H 中 h_state 优先，邀请瞬间回退 sp_flag）
function resolvePartnerId(ch: any): string | null {
  const candidate = ch?.h_state?.target_character_id ?? ch?.sp_flag?.target_character_id
  if (typeof candidate !== 'string' || candidate === '' || candidate === ch?.id) return null
  return candidate
}

// 注释：同地点其他角色（排除 self 与 partner），去重保序
function collectWitnessIds(ch: any, partnerId: string | null): string[] {
  if (!ch?.current_location) return []
  const witnessIds: string[] = []
  for (const other of entitySystem.getAll('character') as any[]) {
    if (other?.current_location !== ch.current_location) continue
    if (typeof other.id !== 'string' || other.id === '') continue
    if (other.id === ch.id || other.id === partnerId) continue
    if (!witnessIds.includes(other.id)) witnessIds.push(other.id)
  }
  return witnessIds
}

function buildActors(
  ch: any,
  partnerId: string | null,
  witnessIds: string[],
  intent: 'intentional' | 'accidental',
): ExposureActor[] {
  const actors: ExposureActor[] = [{ characterId: ch.id, role: 'subject', intent }]
  if (partnerId) actors.push({ characterId: partnerId, role: 'partner' })
  for (const witnessId of witnessIds) {
    actors.push({ characterId: witnessId, role: 'witness' })
  }
  return actors
}

function ingestIfAvailable(eventId: string): void {
  if (!apiSystem.has('interaction', 'ingest')) return
  try {
    apiSystem.callSync('interaction', 'ingest', { eventId })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    errorReporter.report({
      source: SOURCE,
      severity: 'warning',
      message: `事件事实入队交互失败：${message}`,
      suggestion: '检查 interaction-system / observation-system 是否正常启用；失败不影响露出主流程',
    })
  }
}

// 注释：exposure_set_level 暴露模式设置（level >= 1）
export function recordExposureSetLevelEvent(charId: string, level: number): void {
  if (level < 1 || !hasEventFactApi()) return
  try {
    const ch = entitySystem.get('character', charId) as any
    if (!ch) return
    const partnerId = resolvePartnerId(ch)
    const witnessIds = collectWitnessIds(ch, partnerId)
    const facets = ['exposure', 'sexual']
    if (level >= 3) facets.push('public_exposure')
    const visibility = level >= 3 && witnessIds.length > 0
      ? { type: 'witnessed' as const, witnessIds: [...witnessIds] }
      : { type: 'private' as const }
    const id = apiSystem.callSync('event-fact', 'nextId', 'exposure') as string
    apiSystem.callSync('event-fact', 'record', {
      id,
      kind: 'exposure',
      summary: `${ch.name ?? charId} 进入露出模式 ${level}`,
      actors: buildActors(ch, partnerId, witnessIds, 'intentional'),
      perception: { visibility, difficulty: 50 },
      facets,
      intensity: Math.min(100, level * 20),
      taboo: Math.min(100, level * 15),
      payload: { exposure: { level } },
      occurredAt: gameTimeToTotalMinutes(gameContext.getContext().time),
    })
    ingestIfAvailable(id)
  } catch (error) {
    reportEventFactFailure(error)
  }
}

// 注释：exposure_discovered 露出被发现（level 取角色当前露出模式）
export function recordExposureDiscoveredEvent(charId: string): void {
  if (!hasEventFactApi()) return
  try {
    const ch = entitySystem.get('character', charId) as any
    if (!ch) return
    const level = ch?.sp_flag?.exhibitionism_sex_mode ?? 0
    const partnerId = resolvePartnerId(ch)
    const witnessIds = collectWitnessIds(ch, partnerId)
    const facets = ['exposure', 'sexual', 'discovered']
    if (level >= 3) facets.push('public_exposure')
    const visibility = witnessIds.length > 0
      ? { type: 'witnessed' as const, witnessIds: [...witnessIds] }
      : { type: 'private' as const }
    const id = apiSystem.callSync('event-fact', 'nextId', 'discovery') as string
    apiSystem.callSync('event-fact', 'record', {
      id,
      kind: 'discovery',
      summary: `${ch.name ?? charId} 的露出被发现`,
      actors: buildActors(ch, partnerId, witnessIds, 'accidental'),
      perception: { visibility, difficulty: 50 },
      facets,
      intensity: 50,
      taboo: 50,
      payload: { discovery: { level } },
      occurredAt: gameTimeToTotalMinutes(gameContext.getContext().time),
    })
    ingestIfAvailable(id)
  } catch (error) {
    reportEventFactFailure(error)
  }
}
