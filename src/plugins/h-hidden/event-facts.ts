// h-hidden 事件事实接入（event-fact-system 软依赖）
// 职责：把隐奸被发现（settleDiscovered）记录为通用事件事实 discovery，
// 供 observation/evaluation/response 等下游消费。
// 软依赖守卫：event-fact API 缺失时静默跳过；记录失败上报 warning，不影响隐奸主流程。

import { apiSystem } from '../../core/api'
import { entitySystem } from '../../core/entity-system'
import { errorReporter } from '../../core/error-reporter'

const SOURCE = 'h-hidden'

function hasEventFactApi(): boolean {
  return apiSystem.has('event-fact', 'record') && apiSystem.has('event-fact', 'nextId')
}

function reportEventFactFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  errorReporter.report({
    source: SOURCE,
    severity: 'warning',
    message: `记录事件事实失败：${message}`,
    suggestion: '检查 event-fact-system 是否正常启用及事件数据是否合法；失败不影响隐奸主流程',
  })
}

function resolvePartnerId(ch: any): string | null {
  const candidate = ch?.sp_flag?.target_character_id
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

// 注释：settleDiscovered 末尾调用——记录 discovery 事件
export function recordHiddenDiscoveryEvent(charId: string): void {
  if (!hasEventFactApi()) return
  try {
    const ch = entitySystem.get('character', charId) as any
    if (!ch) return
    const partnerId = resolvePartnerId(ch)
    const witnessIds = collectWitnessIds(ch, partnerId)
    const participants: { characterId: string; role: string }[] = [
      { characterId: ch.id, role: 'subject' },
    ]
    if (partnerId) participants.push({ characterId: partnerId, role: 'partner' })
    for (const witnessId of witnessIds) {
      participants.push({ characterId: witnessId, role: 'witness' })
    }
    const visibility = witnessIds.length > 0
      ? { type: 'witnessed', witnessIds: [...witnessIds] }
      : { type: 'private' }
    const id = apiSystem.callSync('event-fact', 'nextId', 'discovery') as string
    apiSystem.callSync('event-fact', 'record', {
      id,
      kind: 'discovery',
      summary: `${ch.name ?? charId} 的隐奸被发现`,
      participants,
      visibility,
      intent: 'accidental',
      facets: ['discovered', 'sexual', 'hidden'],
      intensity: 50,
      taboo: 50,
    })
  } catch (error) {
    reportEventFactFailure(error)
  }
}
