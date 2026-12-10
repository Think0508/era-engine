import type { PluginContext } from '../../core/types'
import { registerDefinitionLoader } from '../../core/definition-registry'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { loadNarrativeCatalog } from './load'
import { loadStyles } from './styles'
import { emitNarrative, explainNarrative, listNarrativeEvents, registerEventFilter, resetNarrativeRuntime } from './runtime'
import { buildNarrativeContext } from './context'
import { interpolate } from './interpolate'
import { getNarrativeCatalog } from './runtime'
import { validateNarrativeData } from './validate'
import { registerResettable } from '../../core/runtime-registry'

let lintListenerRegistered = false

export function onLoad(_ctx: PluginContext): void {
  registerResettable({
    id: 'plugin:narrative-system',
    scopes: ['test'],
    reset: () => { lintListenerRegistered = false; resetNarrativeRuntime() },
  })
  registerDefinitionLoader({ type: 'style', owner: 'narrative-system', load: (raw, _mod, modName) => loadStyles(raw, modName) })
  registerDefinitionLoader({ type: 'narrative_catalog', owner: 'narrative-system', load: (raw, mod, modName) => loadNarrativeCatalog(raw, mod, modName) })
  effectTypeRegistry.register('narrative_emit', async (params: any, execCtx: any) => {
    const eventId = params.event as string
    if (!eventId) return true
    const targetIds = (execCtx._targetIds as string[]) ?? []
    await emitNarrative(eventId, { actor: execCtx.sourceId ?? undefined, target: targetIds[0], params: params.params ?? {} })
    return true
  })
}

export function onEnable(ctx: PluginContext): void {
  if (!lintListenerRegistered) {
    lintListenerRegistered = true
    ctx.events.on('game:plugins_loaded', () => validateNarrativeData())
  }
  ctx.api.register('narrative', {
    emit: async (eventId: string, input?: any) => emitNarrative(eventId, input ?? {}),
    explain: async (eventId: string, input?: any) => explainNarrative(eventId, input ?? {}),
    interpolate: async (text: string, input?: any) => {
      const catalog = getNarrativeCatalog()
      return catalog ? interpolate(text, buildNarrativeContext(input ?? {}), catalog) : text
    },
    listEvents: async () => listNarrativeEvents(),
    registerEventFilter: async (eventId: string, filter: (ctx: any) => boolean) => registerEventFilter(eventId, filter),
  })
}
