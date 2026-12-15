// 关系系统入口：定义加载、公开 API、条件代理域、评价上下文、效果与存档。
import type { PluginContext } from '../../core/types'
import { registerContextProvider, type ContextProviderRequest } from '../../core/context-registry'
import { registerDefinitionLoader, getDefinition } from '../../core/definition-registry'
import { registerResettable } from '../../core/runtime-registry'
import { registerGameStateProvider } from '../../core/save-system'
import { registerProxyDomain } from '../../core/condition-engine'
import { conditionRegistry } from '../../core/condition-registry'
import { effectTypeRegistry } from '../../core/effect-type-registry'
import { errorReporter } from '../../core/error-reporter'
import {
  getRelationshipDefinitions,
  loadRelationshipData,
} from './load'
import {
  addRole,
  adjustValue,
  clearConsent,
  clearRelationshipStore,
  createAgreement,
  endAgreement,
  endRole,
  getAgreement,
  getConsent,
  getPair,
  getPairFact,
  getRoles,
  getStance,
  getValue,
  hasActiveAgreementBetween,
  hasRole,
  listAgreements,
  listTargets,
  recordPairFact,
  resetToInitial,
  restoreRelationshipStore,
  serializeRelationshipStore,
  setConsent,
  setPairFact,
  setValue,
} from './store'
import type {
  AdjustOptions,
  AgreementFilter,
  ConsentPolicy,
  EndOptions,
  RelationshipData,
  WriteOptions,
} from './types'

function contextFieldMeta(field: string) {
  const defs = getRelationshipDefinitions()
  if (defs.axes[field]) {
    const def = defs.axes[field]
    return {
      label: def.name,
      description: def.description ?? '关系轴',
      ...(def.kind === 'gauge' ? { min: def.min, max: def.max } : {}),
    }
  }
  if (field.startsWith('role.')) {
    const id = field.slice('role.'.length)
    const def = defs.roles[id]
    return def ? { label: def.name, description: def.description ?? '显式关系角色', min: 0, max: 1 } : null
  }
  if (field.startsWith('consent.')) {
    const id = field.slice('consent.'.length)
    const def = defs.acts[id]
    return def ? { label: def.name, description: def.description ?? '明示持续合意（1=允许/-1=拒绝/0=未表态）', min: -1, max: 1 } : null
  }
  if (field.startsWith('agreement.')) {
    const id = field.slice('agreement.'.length)
    const def = defs.agreementTypes[id]
    return def ? { label: def.name, description: def.description ?? '双方有效约定', min: 0, max: 1 } : null
  }
  return null
}

function isValidContextField(field: string): boolean {
  const defs = getRelationshipDefinitions()
  if (defs.axes[field]) return true
  if (field.startsWith('role.')) return Boolean(defs.roles[field.slice('role.'.length)])
  if (field.startsWith('consent.')) return Boolean(defs.acts[field.slice('consent.'.length)])
  if (field.startsWith('agreement.')) return Boolean(defs.agreementTypes[field.slice('agreement.'.length)])
  return false
}

function resolveContextField(request: ContextProviderRequest, field: string): number | null {
  if (!request.otherId) return null
  const defs = getRelationshipDefinitions()
  const actor = request.subjectId
  const target = request.otherId
  if (defs.axes[field]) return getValue(actor, target, field)
  if (field.startsWith('role.')) {
    const id = field.slice('role.'.length)
    return defs.roles[id] ? (hasRole(actor, target, id) ? 1 : 0) : null
  }
  if (field.startsWith('consent.')) {
    const id = field.slice('consent.'.length)
    if (!defs.acts[id]) return null
    const consent = getConsent(actor, target, id)
    if (!consent) return 0
    return consent.policy === 'allow' ? 1 : -1
  }
  if (field.startsWith('agreement.')) {
    const id = field.slice('agreement.'.length)
    return defs.agreementTypes[id] ? (hasActiveAgreementBetween(actor, target, id) ? 1 : 0) : null
  }
  return null
}

function fullContextValues(actorId: string, targetId: string): Record<string, number> {
  const defs = getRelationshipDefinitions()
  const values: Record<string, number> = {}
  for (const axis of Object.keys(defs.axes)) values[axis] = getValue(actorId, targetId, axis)
  for (const role of Object.keys(defs.roles)) values[`role.${role}`] = hasRole(actorId, targetId, role) ? 1 : 0
  for (const act of Object.keys(defs.acts)) {
    const consent = getConsent(actorId, targetId, act)
    values[`consent.${act}`] = !consent ? 0 : consent.policy === 'allow' ? 1 : -1
  }
  for (const type of Object.keys(defs.agreementTypes)) {
    values[`agreement.${type}`] = hasActiveAgreementBetween(actorId, targetId, type) ? 1 : 0
  }
  return values
}

function registerConditionFields(): void {
  const defs = getRelationshipDefinitions()
  const fields: Record<string, { type: string; description: string }> = {}
  for (const [axis, def] of Object.entries(defs.axes)) {
    fields[`relationship.{actor}.{target}.${axis}`] = {
      type: 'number',
      description: `A 对 B 的${def.name}（关系轴 ${axis}）`,
    }
  }
  for (const [role, def] of Object.entries(defs.roles)) {
    fields[`relationship.{actor}.{target}.role.${role}`] = {
      type: 'boolean',
      description: `A 是否认定 B 是自己的${def.name}（显式角色 ${role}）`,
    }
  }
  for (const [act, def] of Object.entries(defs.acts)) {
    fields[`relationship.{actor}.{target}.consent.${act}`] = {
      type: 'number',
      description: `A 对 B 的${def.name}明示持续合意（1=允许/-1=拒绝/0=未表态）`,
    }
  }
  for (const [type, def] of Object.entries(defs.agreementTypes)) {
    fields[`relationship.{actor}.{target}.agreement.${type}`] = {
      type: 'boolean',
      description: `A 与 B 之间是否存在有效的${def.name}`,
    }
  }
  conditionRegistry.registerFromPlugin('relationship-system', fields)
}

/** 条件引擎代理域 resolver：relationship.<actor>.<target>.<axis|role.X|consent.X|agreement.X> */
function resolvePath(parts: string[]): unknown {
  if (!Array.isArray(parts) || parts.length < 3) return undefined
  const [actor, target, kind, ...rest] = parts
  const defs = getRelationshipDefinitions()
  if (rest.length === 0 && defs.axes[kind]) return getValue(actor, target, kind)
  if (rest.length === 1 && kind === 'role' && defs.roles[rest[0]]) {
    return hasRole(actor, target, rest[0])
  }
  if (rest.length === 1 && kind === 'consent' && defs.acts[rest[0]]) {
    const consent = getConsent(actor, target, rest[0])
    return !consent ? 0 : consent.policy === 'allow' ? 1 : -1
  }
  if (rest.length === 1 && kind === 'agreement' && defs.agreementTypes[rest[0]]) {
    return hasActiveAgreementBetween(actor, target, rest[0])
  }
  return undefined
}

function normalizedActors(execCtx: any, params: any, effectName: string): string | null {
  const actorId = params?.actor ?? execCtx?.sourceId
  if (typeof actorId !== 'string' || actorId.trim() === '') {
    errorReporter.report({
      source: 'relationship-system',
      severity: 'warning',
      message: `${effectName} 缺少 actor：执行上下文无 sourceId 且 params.actor 未提供`,
      suggestion: '通过有 sourceId 的指令执行，或在效果参数中显式写 actor',
    })
    return null
  }
  return actorId.trim()
}

function effectTargets(execCtx: any, effectName: string): string[] {
  const ids = (execCtx?._targetIds as string[] | undefined) ?? []
  if (ids.length === 0) {
    errorReporter.report({
      source: 'relationship-system',
      severity: 'warning',
      message: `${effectName} 没有目标角色`,
      suggestion: '效果需指定 target（如 selected 或角色 ID）',
    })
  }
  return ids
}

function reportEffectFailure(effectName: string, err: unknown): void {
  errorReporter.report({
    source: 'relationship-system',
    severity: 'warning',
    message: `${effectName} 执行失败：${err instanceof Error ? err.message : String(err)}`,
  })
}

function registerEffects(): void {
  effectTypeRegistry.register('relationship_set_value', (params: any, execCtx: any) => {
    const actor = normalizedActors(execCtx, params, 'relationship_set_value')
    if (!actor) return false
    const targets = effectTargets(execCtx, 'relationship_set_value')
    let applied = 0
    for (const target of targets) {
      try {
        setValue(actor, target, params?.axis, params?.value, { origin: params?.origin ?? 'effect' })
        applied++
      } catch (err) {
        reportEffectFailure('relationship_set_value', err)
      }
    }
    return applied > 0
  })

  effectTypeRegistry.register('relationship_adjust_value', (params: any, execCtx: any) => {
    const actor = normalizedActors(execCtx, params, 'relationship_adjust_value')
    if (!actor) return false
    const targets = effectTargets(execCtx, 'relationship_adjust_value')
    let applied = 0
    for (const target of targets) {
      try {
        adjustValue(actor, target, params?.axis, params?.delta ?? 0, { origin: params?.origin ?? 'effect' })
        applied++
      } catch (err) {
        reportEffectFailure('relationship_adjust_value', err)
      }
    }
    return applied > 0
  })

  effectTypeRegistry.register('relationship_add_role', (params: any, execCtx: any) => {
    const actor = normalizedActors(execCtx, params, 'relationship_add_role')
    if (!actor) return false
    const targets = effectTargets(execCtx, 'relationship_add_role')
    let applied = 0
    for (const target of targets) {
      try {
        addRole(actor, target, params?.role, { since: params?.since, origin: params?.origin ?? 'effect' })
        applied++
      } catch (err) {
        reportEffectFailure('relationship_add_role', err)
      }
    }
    return applied > 0
  })

  effectTypeRegistry.register('relationship_end_role', (params: any, execCtx: any) => {
    const actor = normalizedActors(execCtx, params, 'relationship_end_role')
    if (!actor) return false
    const targets = effectTargets(execCtx, 'relationship_end_role')
    let applied = 0
    for (const target of targets) {
      try {
        const ended = endRole(actor, target, params?.role, {
          at: params?.at,
          reason: params?.reason,
          origin: params?.origin ?? 'effect',
        })
        if (ended) applied++
      } catch (err) {
        reportEffectFailure('relationship_end_role', err)
      }
    }
    return applied > 0
  })

  effectTypeRegistry.register('relationship_set_consent', (params: any, execCtx: any) => {
    const actor = normalizedActors(execCtx, params, 'relationship_set_consent')
    if (!actor) return false
    const targets = effectTargets(execCtx, 'relationship_set_consent')
    let applied = 0
    for (const target of targets) {
      try {
        if (params?.policy === null || params?.policy === undefined) {
          if (clearConsent(actor, target, params?.act)) applied++
        } else {
          setConsent(actor, target, params?.act, params.policy as ConsentPolicy, {
            since: params?.since,
            origin: params?.origin ?? 'effect',
          })
          applied++
        }
      } catch (err) {
        reportEffectFailure('relationship_set_consent', err)
      }
    }
    return applied > 0
  })

  effectTypeRegistry.register('relationship_record_pair_fact', (params: any, execCtx: any) => {
    const actor = normalizedActors(execCtx, params, 'relationship_record_pair_fact')
    if (!actor) return false
    const targets = effectTargets(execCtx, 'relationship_record_pair_fact')
    let applied = 0
    for (const target of targets) {
      try {
        recordPairFact(actor, target, params?.metric, params?.delta ?? 1, { origin: params?.origin ?? 'effect' })
        applied++
      } catch (err) {
        reportEffectFailure('relationship_record_pair_fact', err)
      }
    }
    return applied > 0
  })

  effectTypeRegistry.register('relationship_create_agreement', (params: any, execCtx: any) => {
    const actor = normalizedActors(execCtx, params, 'relationship_create_agreement')
    if (!actor) return false
    const targets = effectTargets(execCtx, 'relationship_create_agreement')
    const parties = Array.isArray(params?.parties)
      ? params.parties
      : targets.length > 0
        ? [actor, targets[0]]
        : []
    try {
      createAgreement({
        id: params?.id,
        type: params?.type,
        parties,
        terms: params?.terms,
        since: params?.since,
        origin: params?.origin ?? 'effect',
      })
      return true
    } catch (err) {
      reportEffectFailure('relationship_create_agreement', err)
      return false
    }
  })

  effectTypeRegistry.register('relationship_end_agreement', (params: any) => {
    try {
      return endAgreement(params?.id, {
        at: params?.at,
        reason: params?.reason,
        origin: params?.origin ?? 'effect',
      }) !== null
    } catch (err) {
      reportEffectFailure('relationship_end_agreement', err)
      return false
    }
  })
}

export function onLoad(_ctx: PluginContext): void {
  registerDefinitionLoader({
    type: 'relationship',
    owner: 'relationship-system',
    load: (raw, mod, modName) => loadRelationshipData(raw, mod, modName),
  })
  registerResettable({
    id: 'plugin:relationship-system',
    scopes: ['test', 'mod-switch'],
    reset: clearRelationshipStore,
  })
  registerEffects()
}

export function onEnable(ctx: PluginContext): void {
  const data = getDefinition<RelationshipData>('relationship')
  if (data) resetToInitial()

  ctx.api.register('relationship', {
    get: getStance,
    getValue,
    setValue: (actorId: string, targetId: string, axis: string, value: number, options?: WriteOptions) =>
      setValue(actorId, targetId, axis, value, options),
    adjustValue: (actorId: string, targetId: string, axis: string, delta: number, options?: AdjustOptions) =>
      adjustValue(actorId, targetId, axis, delta, options),
    getRoles,
    hasRole,
    listTargets,
    addRole: (actorId: string, targetId: string, role: string, options?: WriteOptions) =>
      addRole(actorId, targetId, role, options),
    endRole: (actorId: string, targetId: string, role: string, options?: EndOptions) =>
      endRole(actorId, targetId, role, options),
    getConsent,
    setConsent: (actorId: string, targetId: string, act: string, policy: ConsentPolicy, options?: WriteOptions) =>
      setConsent(actorId, targetId, act, policy, options),
    clearConsent,
    getPair,
    getPairFact,
    recordPairFact: (actorId: string, targetId: string, metric: string, delta: number, options?: { origin?: string }) =>
      recordPairFact(actorId, targetId, metric, delta, options),
    setPairFact: (actorId: string, targetId: string, metric: string, value: number, options?: { origin?: string }) =>
      setPairFact(actorId, targetId, metric, value, options),
    createAgreement,
    endAgreement,
    getAgreement,
    listAgreements: (filter?: AgreementFilter) => listAgreements(filter),
    getDefinitions: () => JSON.parse(JSON.stringify(getRelationshipDefinitions())),
    resolvePath,
    resetToInitial: () => {
      resetToInitial()
    },
  })

  registerContextProvider(
    'relation',
    request => {
      if (!request.otherId) return null
      return fullContextValues(request.subjectId, request.otherId)
    },
    {
      fields: () => {
        const defs = getRelationshipDefinitions()
        const fields: Record<string, { label?: string; description?: string; min?: number; max?: number }> = {}
        for (const axis of Object.keys(defs.axes)) {
          const meta = contextFieldMeta(axis)
          if (meta) fields[axis] = meta
        }
        for (const role of Object.keys(defs.roles)) {
          const meta = contextFieldMeta(`role.${role}`)
          if (meta) fields[`role.${role}`] = meta
        }
        for (const act of Object.keys(defs.acts)) {
          const meta = contextFieldMeta(`consent.${act}`)
          if (meta) fields[`consent.${act}`] = meta
        }
        for (const type of Object.keys(defs.agreementTypes)) {
          const meta = contextFieldMeta(`agreement.${type}`)
          if (meta) fields[`agreement.${type}`] = meta
        }
        return fields
      },
      validateField: isValidContextField,
      describeField: contextFieldMeta,
      resolveField: (request, field) => resolveContextField(request, field),
    },
  )

  registerProxyDomain('relationship', 'relationship', 'resolvePath')
  registerConditionFields()

  registerGameStateProvider({
    id: 'relationship-system',
    serialize: () => serializeRelationshipStore() as unknown as Record<string, any>,
    restore: (data: unknown) => {
      if (data === undefined || data === null) {
        clearRelationshipStore()
        return
      }
      restoreRelationshipStore(data)
    },
  })
}
