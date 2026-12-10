import { entitySystem } from '../../core/entity-system'
import { gameContext } from '../../core/game-context'
import type { GameContext } from '../../core/types'

export interface NarrativeEmitInput {
  actor?: string
  source?: string
  target?: string
  speaker?: string
  params?: Record<string, unknown>
}

export type NarrativeContext = GameContext & {
  actor?: any
  source?: any
  target?: any
  speaker?: any
  params: Record<string, unknown>
}

export function buildNarrativeContext(
  input: NarrativeEmitInput = {},
  gc: GameContext = gameContext.getContext(),
  getCharacter: (id?: string) => any = id => (id ? entitySystem.get('character', id) : undefined),
): NarrativeContext {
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
