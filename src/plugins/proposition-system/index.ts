import type { PluginContext } from '../../core/types'
import { registerGameStateProvider } from '../../core/save-system'
import { clearPropositions, getKnower, getProposition, listPropositions, removeProposition, restorePropositions, serializePropositions, setKnower, upsertProposition } from './store'
import type { KnowerState, PropositionInput } from './types'

export function onEnable(ctx: PluginContext): void {
  ctx.api.register('proposition', {
    upsert: (input: PropositionInput) => upsertProposition(input),
    get: (id: string) => getProposition(id),
    setKnower: (id: string, charId: string, state: KnowerState) => setKnower(id, charId, state),
    getKnower: (id: string, charId: string) => getKnower(id, charId),
    remove: (id: string) => removeProposition(id),
    list: () => listPropositions(),
  })

  registerGameStateProvider({
    id: 'proposition-system',
    serialize: () => ({ propositions: serializePropositions() }),
    restore: (data: unknown) => {
      const payload = data !== null && typeof data === 'object'
        ? data as Record<string, unknown>
        : null
      if (!payload || payload.propositions === undefined) {
        clearPropositions()
        return
      }
      restorePropositions(payload.propositions)
    },
  })
}
