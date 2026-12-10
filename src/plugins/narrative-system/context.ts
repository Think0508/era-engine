import { entitySystem } from '../../core/entity-system'
import { gameContext } from '../../core/game-context'

export interface NarrativeEmitInput {
  actor?: string
  source?: string
  target?: string
  speaker?: string
  params?: Record<string, unknown>
}

export type NarrativeContext = ReturnType<typeof buildNarrativeContext>

export function buildNarrativeContext(
  input: NarrativeEmitInput = {},
  gc: any = gameContext.getContext(),
  getCharacter: (id?: string) => any = id => (id ? entitySystem.get('character', id) : undefined),
) {
  const targetId = input.target ?? gc.selectedCharacterId ?? undefined
  return {
    ...gc,
    actor: getCharacter(input.actor),
    source: getCharacter(input.source),
    target: getCharacter(targetId),
    speaker: getCharacter(input.speaker),
    params: input.params ?? {},
    selectedCharacterId: targetId,
  }
}
