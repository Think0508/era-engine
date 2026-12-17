export type EventVisibility =
  | { type: 'private' }
  | { type: 'witnessed'; witnessIds: string[] }
  | { type: 'public' }
  | { type: 'secret' }

export type EventIntent = 'intentional' | 'accidental' | 'induced' | 'coerced' | 'unconscious'

export interface EventActor {
  characterId: string
  role: string
  /** 行动者意图；属于具体行动者，不再放在事件顶层 */
  intent?: EventIntent
}

/** 具体角色的阻止机会/代价（原 EventAgency，按角色 ID 归属到情境约束） */
export interface EventConstraints {
  couldPrevent?: boolean
  couldLeave?: boolean
  attemptedPrevent?: boolean
  knewCouldPrevent?: boolean
  coerced?: boolean
  concealed?: boolean
  restricted?: boolean
  preventionCost?: number
}

/** 事件的可感知配置：潜在可观察范围 + 感知难度（0..100） */
export interface EventPerception {
  visibility: EventVisibility
  difficulty: number
}

/** 因果链：由哪个事件在何时何地派生，用于行动回环防护与追溯 */
export interface EventCausality {
  rootEventId: string
  parentEventId: string
  /** 根事件 depth=0；直接派生 depth=1；以此类推 */
  depth: number
  /** 从根到父事件（不含当前事件）的事件 id 链，末项 = parentEventId */
  chain: string[]
}

export interface EventFactInput {
  id: string
  kind: string
  summary: string
  actors: EventActor[]
  perception: EventPerception
  constraints?: Record<string, EventConstraints>
  facets?: string[]
  intensity?: number
  taboo?: number
  payload?: Record<string, unknown>
  results?: Record<string, unknown>
  relatedEventIds?: string[]
  causality?: EventCausality
  /** 事件发生地点 ID（通用位置字段；用于同地点观察/活动查询） */
  locationId?: string
  /** 事件发生的游戏时间（总分钟）；由写入方提供，用于冷却等时间判定 */
  occurredAt?: number
}

export interface EventFact {
  id: string
  kind: string
  summary: string
  actors: EventActor[]
  perception: EventPerception
  constraints: Record<string, EventConstraints>
  facets: string[]
  intensity: number
  taboo: number
  payload?: Record<string, unknown>
  results?: Record<string, unknown>
  relatedEventIds: string[]
  causality?: EventCausality
  locationId?: string
  occurredAt?: number
}

export interface EventFactFilter {
  actorId?: string
  role?: string
  kind?: string
  facet?: string
  relatedEventId?: string
  locationId?: string
}
