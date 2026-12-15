import type { PluginContext } from '../../core/types'
import { registerResettable } from '../../core/runtime-registry'
import { registerGameStateProvider } from '../../core/save-system'
import {
  canObserveEventFact,
  clearEventFacts,
  getEventFact,
  listEventFacts,
  nextEventFactId,
  recordEventFact,
  removeEventFact,
  restoreEventFacts,
  serializeEventFacts,
} from './store'
import type { EventFactFilter, EventFactInput } from './types'

export function onLoad(_ctx: PluginContext): void {
  registerResettable({
    id: 'plugin:event-fact-system',
    scopes: ['test'],
    reset: () => clearEventFacts(),
  })
}

export function onEnable(ctx: PluginContext): void {
  ctx.api.register('event-fact', {
    record: (input: EventFactInput) => recordEventFact(input),
    get: (id: string) => getEventFact(id),
    list: (filter?: EventFactFilter) => listEventFacts(filter),
    remove: (id: string) => removeEventFact(id),
    canObserve: (id: string, charId: string) => canObserveEventFact(id, charId),
    nextId: (prefix: string) => nextEventFactId(prefix),
  })

  registerGameStateProvider({
    id: 'event-fact-system',
    serialize: () => ({ events: serializeEventFacts() }),
    restore: (data: unknown) => {
      const payload = data !== null && typeof data === 'object'
        ? data as Record<string, unknown>
        : null
      if (!payload || payload.events === undefined) {
        clearEventFacts()
        return
      }
      restoreEventFacts(payload.events)
    },
  })
}
