// 计数器系统（counter-system）——统一计数器插件
// 2026-08-17 grill 定稿（ADR-0016）：
//   - 混合边界：存量机制（experience/body_semen/first_records/h_state/各 H 内 record）
//     保持散装不动；纯统计/记录进本系统。存量通过"视图"（只读映射）统一暴露，不双写。
//   - 三种类型：number（数值）/ list（去重名单+初始数字）/ group_table（嵌套分组表：
//     dim1 → dim2 → 字段；存储不限深度，维度由声明 dims 定义）
//   - 事件驱动为主：监听标准事件（h:shoot/h:start/relation:*），旧指令零改动；
//     复杂判定（性别过滤/谁发起）走内置监听器，声明 DSL 只做简单映射（防膨胀，见 ADR）
//   - 声明式：definitions/counters.toml（插件默认层 + mod override，mod-parse 合并）
//   - 惰性创建：角色实体 counters 字段首次计数/调用时才创建（500 NPC 零预置开销）
//   - 初始值：创建时快照自角色可选字段（__meta 保留键），读数两个：
//     总数（含初始）/ 真实值（减初始，具名初始去重）
//   - 半成品：字段声明 pending=true（依赖未实现事件）→ 加载 warning + 条件不注册 + 监听跳过
//   - 条件接入：core condition-engine 代理域 'counters'（registerProxyDomain）——
//     counters.{charId}.{counterOrView}.{dims...} / ...real.{dims...}（真实值）



// ============ 定义 schema（owner: counter-system；2026-12-10 从 core/mod-types.ts 迁出）============
// 注释：计数器定义（counter-system 消费）——声明式计数器，三种类型：
// number（数值）/ list（去重名单+初始数字）/ group_table（嵌套分组表：dim1 → dim2 → 字段）
export interface CounterDimDef {
  id: string                // 维度 id（如 part / character）
  from: string              // 事件 payload 字段路径（如 payload.position）
}

export interface CounterFieldDef {
  id: string                // 字段 id（如 semen）
  label: string
  unit?: string
  event: string             // 驱动事件名（如 h:shoot）
  add: string | number      // 增量：数字常量 或 payload 字段路径（如 payload.amount）
  pending?: boolean         // 半成品：依赖未实现事件 → 加载 warning + 条件路径不注册 + 监听跳过
}

export interface CounterDef {
  id: string
  label: string
  scope: 'player' | 'character' | 'global'
  type: 'number' | 'list' | 'group_table'
  unit?: string
  // number/list 通用：
  event?: string            // 驱动事件名
  add?: string | number     // number：增量；list：加入名单的 payload 字段路径
  target_from?: string      // 计数目标角色：payload 字段路径（默认 payload.target）
  filter_gender?: 'male' | 'female'  // list 专用：加入名单前查目标角色 base.性别（1=男 2=女）
  // 初始值（创建时快照自角色实体字段；快照后与角色字段脱钩）：
  initial_from?: string     // 数字初始：实体字段路径（如 base.初始H过男人数）
  initial_named_from?: string // 具名初始：实体字段路径（数组，如 base.初始H过男人）
  initial_fields?: Record<string, string> // 分组表字段初始：field → 实体字段路径
  // group_table 专用：
  dims?: CounterDimDef[]
  fields?: CounterFieldDef[]
}

// 注释：计数器视图定义（counter-system 消费）——只读：映射实体字段 / 聚合分组表 / 查询关系
export interface CounterViewDef {
  id: string
  label: string
  unit?: string
  source?: { path: string; initial_from?: string }  // 只读映射（相对角色实体；可减初始）
  map?: { path: string; table: Record<string, string> } // 枚举映射：维度值 → 实体字段段
                                         // （如 orgasm_count：部位 cid → experience 绝顶 id）
  aggregate?: {           // 派生聚合：分组表/名单 求和或计数
    counter: string       // 目标计数器 id
    field?: string        // sum 的字段；缺省 = 条目计数（count）
    keep_dims?: string[]  // 元数据：保留维度语义说明（UI 渲染/文档用）。
                          // 当前求值按声明 dims 顺序 + 条件路径 rest（如下钻部位）确定维度，未消费此字段
    op: 'sum' | 'count'
  }
  relation?: { role: string }  // 关系视图：actor 持有该显式角色的目标数量（读 relationship 系统）
}


// ============ 存储形状 ============
// 挂角色实体 .counters 字段（惰性）：
//   number:        { [counterId]: number }
//   list:          { [counterId]: { initial: number, list: string[] } }
//   group_table:   { [counterId]: {
//                     __meta?: { [dim1]: { count?, named?, field_init? } },  // 初始值快照（保留键）
//                     [dim1]: { [dim2]: { [field]: number } }
//                   } }
// 条件路径（代理域 counters.{charId}.{key}）：
//   number:        counters.李秋水.xxx > 5
//   list:          counters.李秋水.h_partners.count / .list / .real
//   group_table:   counters.李秋水.male_stats.6.玩家id.semen
//   count():       count(counters.李秋水.male_stats.6) > 3  （数 dim2 条目，不含 __meta）
//   view:          counters.李秋水.semen_total.6 / counters.李秋水.semen_total.real.6
// 实体直读（condition-engine 原生导航，不经代理）同样可用：
//   character.{id}.counters.male_stats.6.玩家id.semen / selected.counters.xxx

/** 保留键：分组表根部的初始值快照（部位 dim1 → meta）。角色 id / 部位 id 永不用此名（约定） */
export const META_KEY = '__meta'
/** 真实值（减初始）路径段：counters.{charId}.{key}.real.{dims...} */
export const REAL_SEG = 'real'

// ============ 事件绑定（编译结果）============
export type BindingKind = 'number' | 'list' | 'group_field'

export interface CompiledBinding {
  counterId: string
  kind: BindingKind
  field?: CounterFieldRef      // group_field 用
}

export interface CounterFieldRef {
  id: string
  add: string | number
}

/** 插件内部定义——defs/views 注册表（mod 重载时替换） */
export interface CounterRegistry {
  defs: Record<string, CounterDef>
  views: Record<string, CounterViewDef>
  /** 事件名 → 绑定列表（编译结果，events.ts 消费） */
  bindingsByEvent: Map<string, CompiledBinding[]>
}