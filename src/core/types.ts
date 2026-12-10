import type { CommandDef } from './command-registry'

export interface GameTimeData {
  minute: number
  hour: number
  day: number
  month: number
  year: number
}

export interface Edge {
  from: string
  to: string
  time_cost: number
  condition?: string
}

export interface MapLayoutClickZone {
  x: number
  y: number
  w: number
  h: number
}

export interface MapLayoutNode {
  id: string
  x: number
  y: number
  w: number
  h: number
  clickZones: MapLayoutClickZone[]
  zoom: [number, number]
}

export interface MapLayoutEdge {
  from: string
  to: string
  path: { x: number; y: number }[]
  zoom: [number, number]
}

export interface MapLayout {
  version: number
  background?: string
  nodes: MapLayoutNode[]
  edges: MapLayoutEdge[]
  subMaps: Record<string, string>
  zoomLevels: number
}

export interface LocationData {
  id: string
  name: string
  parent: string | null
  type: string
  tags: string[]
}

// 注释：存档迁移 step（2026-08-12 audit-f）——与 mods/[mod]/migrations/*.toml 的
// [[migrations]] 条目对应；放 types 避免 mod-loader ↔ save-system 循环依赖
export interface MigrationStep {
  rename?: { old: string; new: string }
  default?: { field: string; value: any }
  transform?: { field: string; script: string }
}

export type EntityData = Record<string, any>

/**
 * 角色实体的标准形状（运行时）。
 * 已知字段给出类型，插件/模组扩展字段走索引签名（不强行封闭）。
 * 用 `entitySystem.get<CharacterEntity>('character', id)` 取用。
 */
export interface CharacterEntity {
  id: string
  name?: string
  template?: string
  base?: Record<string, number>
  params?: Record<string, number>
  abilities?: Record<string, { level: number; xp?: number }>
  talents?: Record<string, number>
  experience?: Record<string, number>
  juel?: Record<string, number>
  relations?: Record<string, Record<string, number>>
  inventory?: { itemId: string; count: number }[]
  equipment?: Record<string, string>
  first_times?: Record<string, any>
  status_effects?: any[]
  sp_flag?: Record<string, any>
  action_info?: Record<string, any>
  h_state?: Record<string, any>
  body_shape?: Record<string, any>
  [key: string]: any
}

export interface GameContext {
  player: CharacterEntity | null
  location: LocationData | null
  time: GameTimeData
  // 注释：当前模式（模式栈栈顶，game.mode 条件路径取值源）——B1 修复：
  // combat.in_progress 无取值源 → 战斗指令条件改用 game.mode == 'combat'
  mode?: string
  getEntity: (type: string, id: string) => EntityData | null
  selectedCharacterId?: string
  // 注释：前提求值上下文——触发者/被判定者（如 NPC AI 中被决策的角色），
  // 由调用方注入（gameContext.getContext() 不填，默认 undefined）
  sourceId?: string | null
  // 注释：实体字段别名（插件注册，如 status → status_effects）——core 不认知具体别名
  fieldAliases?: Record<string, string>
  // 注释：关系组（关系系统 v2）——组名 → 展开后的类型名列表（mod 加载后注入）
  relationGroups?: Record<string, string[]>
  // 注释：事件 payload 快照（event 根域条件路径取值源）——gain-rule-system 事件触发规则注入
  eventPayload?: any
}

export interface PluginContext {
  api: {
    register: (namespace: string, methods: Record<string, Function>) => void
    call: (namespace: string, method: string, ...args: any[]) => Promise<any>
    /** 类型门面：T 由 namespace owner 以纯类型导出；类型 import 不构成运行时依赖。 */
    bind: <T extends object>(namespace: string) => T
    /** 同 bind，但走 callSync（仅同步实现的方法）。 */
    bindSync: <T extends object>(namespace: string) => T
  }
  // 注释：指令注册——插件通过此方法动态注册指令（不通过 plugin.toml）
  commands: {
    register: (cmd: CommandDef) => void
    unregister: (id: string) => void
  }
  parent: {
    api: Record<string, any>
  } | null
  events: {
    on: (event: string, handler: Function, priority?: number) => void
    off: (event: string, handler: Function) => void
    emit: (event: string, payload: any) => Promise<void>
  }
}
