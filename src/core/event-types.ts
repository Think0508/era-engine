// 事件 payload 的类型契约（2026-12-10）。
// 标准事件见 AGENTS.md「跨系统契约」；插件事件可用 declaration merging 扩展：
//   declare module '../core/event-types' { interface GameEventMap { 'my:event': { ... } } }
// 未登记的事件名保持宽松（payload = any），因此扩展是增量、非破坏的。
export interface GameEventMap {
  // ── character ──
  'character:changed': { id: string }
  'character:ability_up': { character: string; ability: string; newLevel: number }
  'character:registered': { characters: any[] }
  'character:online': { id: string }
  'character:offline': { id: string; reason?: string }

  // ── item ──
  'item:added': { character: string; itemId: string; count: number }
  'item:removed': { character: string; itemId: string; count: number }
  'item:used': { character: string; itemId: string; targetId?: string }

  // ── location ──
  'location:enter': { to: string; from: string }
  'location:leave': { from: string }

  // ── map ──
  'map:departed': {
    actorId: string; from: string | null; to: string
    method: 'travel' | 'teleport' | 'cancel'; reason: string
    route?: string[]; occurredAt: number
  }
  'map:arrived': {
    actorId: string; from: string | null; to: string
    method: 'travel' | 'teleport' | 'cancel'; reason: string
    route?: string[]; occurredAt: number
  }

  // ── dialogue ──
  'dialogue:start': { ref: any; conversationId: string }
  'dialogue:line': { speaker: string | null; text: string; style?: any }
  'dialogue:end': { character: string | null; conversationId: string }

  // ── combat ──
  'combat:request': { enemies?: (string | null)[] }
  'combat:start': { participants: string[] }
  'combat:turn': { actor: string; action: string; skillId: string | null; target: string; result: any }
  'combat:skill_used': { actor: string; skillId: string; level: number; target: string | null; result: any }
  'combat:end': { winner: string; outcome: string; participants: string[]; enemies: string[] }

  // ── game lifecycle ──
  'game:mod_loaded': { mod: string }
  'game:plugins_loaded': Record<string, never>
  'game:mode_changed': { mode: string; action: 'enter' | 'exit' }
  'game:execution_start': { commandId: string }
  'game:execution_end': { commandId: string; timeCost: number }
  'game:hour_changed': { hour: number; minute: number }
  'game:new_day': { day: number; reason: string }
  'game:night_start': { hour: number }
  'game:time_advanced': { minutes: number }
  'game:load': Record<string, never>

  // ── relation / quest ──
  'relation:removed': { character: string; target: string; type: string; panel: any; address: any }
  'scene:started': { sceneId: string }
  'scene:updated': { sceneId: string; step?: string }
  'scene:completed': { sceneId: string }

  // ── follow ──
  'follow:started': { character: string; mode: number }
  'follow:ended': { character: string; reason: string }
}
