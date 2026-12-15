import type { PluginContext } from '../../core/types'
import { registerGameStateProvider } from '../../core/save-system'
import {
  clearPropositions,
  getAcknowledgment,
  getKnower,
  getProposition,
  listByCharacter,
  listPropositions,
  removeProposition,
  restorePropositions,
  reviseKnower,
  reviseProposition,
  serializePropositions,
  setAcknowledgment,
  setKnower,
  upsertProposition,
} from './store'
import type {
  Acknowledgment,
  AwarenessLevel,
  CharacterBelief,
  KnowledgeBasis,
  KnowerRevision,
  KnowerState,
  PropositionFilter,
  PropositionInput,
  PropositionRevision,
} from './types'

export function onLoad(ctx: PluginContext): void {
  // 命题系统本身不依赖其他插件；保留 onLoad 导出供统一生命周期调用
  void ctx
}

export function onEnable(ctx: PluginContext): void {
  ctx.api.register('proposition', {
    upsert: (input: PropositionInput) => upsertProposition(input),
    get: (id: string) => getProposition(id),
    setKnower: (id: string, charId: string, state: KnowerState) => setKnower(id, charId, state),
    getKnower: (id: string, charId: string) => getKnower(id, charId),
    reviseKnower: (id: string, charId: string, revision: KnowerRevision) =>
      reviseKnower(id, charId, revision),
    revise: (id: string, revision: PropositionRevision) => reviseProposition(id, revision),
    setAcknowledgment: (id: string, charId: string, ack: Acknowledgment) =>
      setAcknowledgment(id, charId, ack),
    getAcknowledgment: (id: string, charId: string) => getAcknowledgment(id, charId),
    remove: (id: string) => removeProposition(id),
    list: (filter?: PropositionFilter) => listPropositions(filter),
    listByCharacter: (
      charId: string,
      options?: { minLevel?: AwarenessLevel; basis?: KnowledgeBasis },
    ): CharacterBelief[] => listByCharacter(charId, options),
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
