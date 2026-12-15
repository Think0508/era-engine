// 关系系统（relationship-system）数据模型。
// 所有权边界：stance（有向私人立场）/ pair（无序共享事实）/ agreement（共享约定）。
// 派生标签、NTR 视图、stake、知情、历史事件都不属于本插件的数据。

export type AxisKind = 'gauge' | 'ledger'

export interface AxisDef {
  name: string
  kind: AxisKind
  min?: number
  max?: number
  default: number
  description?: string
}

export interface RoleAddress {
  male?: string
  female?: string
}

export interface RoleDef {
  name: string
  category?: string
  address?: string | RoleAddress
  description?: string
}

export type MetricKind = 'count' | 'amount'

export interface MetricDef {
  name: string
  kind: MetricKind
  description?: string
}

export interface ActDef {
  name: string
  description?: string
}

export interface AgreementTypeDef {
  name: string
  description?: string
}

/** 作者预设：仅用于初始关系数据展开，不进入运行时记录。 */
export interface RelationshipPresetDef {
  axes?: Record<string, number>
  roles?: string[]
  description?: string
}

export interface RelationshipDefinitions {
  axes: Record<string, AxisDef>
  roles: Record<string, RoleDef>
  metrics: Record<string, MetricDef>
  acts: Record<string, ActDef>
  agreementTypes: Record<string, AgreementTypeDef>
  presets: Record<string, RelationshipPresetDef>
}

export type ConsentPolicy = 'allow' | 'deny'

export interface RoleGrant {
  role: string
  since: number
  origin: string
  endedAt?: number
  endReason?: string
}

export interface ConsentRecord {
  act: string
  policy: ConsentPolicy
  since: number
  origin: string
}

export interface StanceSnapshot {
  actorId: string
  targetId: string
  values: Record<string, number>
  roles: RoleGrant[]
  consents: ConsentRecord[]
}

export interface PairSnapshot {
  parties: [string, string]
  metrics: Record<string, number>
}

export type AgreementStatus = 'active' | 'ended'

export interface Agreement {
  id: string
  type: string
  parties: string[]
  terms: Record<string, unknown>
  status: AgreementStatus
  since: number
  origin: string
  endedAt?: number
  endReason?: string
}

export interface AgreementCreateInput {
  id?: string
  type: string
  parties: string[]
  terms?: Record<string, unknown>
  since?: number
  origin?: string
}

export interface AgreementFilter {
  party?: string
  otherParty?: string
  type?: string
  status?: AgreementStatus
}

export interface WriteOptions {
  since?: number
  origin?: string
}

export interface AdjustOptions {
  origin?: string
}

export interface EndOptions {
  at?: number
  reason?: string
  origin?: string
}

/** 作者层编译后的初始数据（与运行时记录同形，仅角色用 ID 简写）。 */
export interface SeedStance {
  actorId: string
  targetId: string
  values: Record<string, number>
  roles: string[]
  consents: Record<string, ConsentPolicy>
}

export interface SeedPair {
  parties: [string, string]
  metrics: Record<string, number>
}

export interface SeedAgreement {
  id?: string
  type: string
  parties: string[]
  terms: Record<string, unknown>
  since?: number
  origin?: string
}

export interface RelationshipSeed {
  stances: SeedStance[]
  pairs: SeedPair[]
  agreements: SeedAgreement[]
}

export interface RelationshipData {
  definitions: RelationshipDefinitions
  seed: RelationshipSeed
}
