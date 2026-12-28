import type { DiagnosticCategory } from '../../shared/contracts'

export type ConditionTemplate = {
  id: string
  label: string
  expression: string
  hint: string
}

export const CONDITION_TEMPLATES: readonly ConditionTemplate[] = [
  {
    id: 'faction',
    label: '势力成员',
    expression: 'traveler.factions.gumu != false',
    hint: '势力 rank 必须是非空字符串；缺失或 false 表示无势力',
  },
  {
    id: 'time',
    label: '夜间时段',
    expression: 'game.time.hour >= 20',
    hint: '当前游戏小时数大于等于 20（晚上 8 点以后）',
  },
  {
    id: 'player',
    label: '玩家天赋',
    expression: 'player.talents.fly == 1',
    hint: '玩家拥有飞行天赋（fly 等于 1）',
  },
  {
    id: 'origin_tag',
    label: '起点标签',
    expression: 'origin.tags.public == true',
    hint: '出发地点带有 public 标签',
  },
  {
    id: 'destination_tag',
    label: '终点标签',
    expression: 'destination.tags.public == true',
    hint: '目标地点带有 public 标签',
  },
  {
    id: 'id',
    label: '指定旅行者',
    expression: 'traveler.id == "player"',
    hint: '仅旅行者 ID 为 player 时满足条件',
  },
  {
    id: 'access',
    label: '钥匙权限',
    expression: 'traveler.talents.key >= 1',
    hint: '旅行者拥有至少 1 级钥匙或通行权',
  },
]

export const TIME_PRESETS: readonly { label: string; value: number | null }[] = [
  { label: '默认耗时', value: null },
  { label: '5 分钟', value: 5 },
  { label: '15 分钟', value: 15 },
  { label: '30 分钟', value: 30 },
  { label: '120 分钟', value: 120 },
]

export function formatTimeCost(value: number | null, defaultCost?: number): string {
  if (value === null) {
    return defaultCost === undefined ? '默认耗时' : `默认耗时 (${defaultCost} 分钟)`
  }
  return `${value} 分钟`
}

export function formatFileStatus(
  status: 'clean' | 'modified' | 'added' | 'deleted' | 'locked',
): string {
  switch (status) {
    case 'clean':
      return '未修改'
    case 'modified':
      return '已修改'
    case 'added':
      return '新增'
    case 'deleted':
      return '已删除'
    case 'locked':
      return '已锁定'
  }
}

export function formatImpactAction(
  action: 'update' | 'delete' | 'reparent' | 'cascade-delete',
): string {
  switch (action) {
    case 'update':
      return '更新'
    case 'delete':
      return '删除'
    case 'reparent':
      return '更换父级'
    case 'cascade-delete':
      return '级联删除'
  }
}

export function formatRouteReason(
  reason: 'invalid_origin' | 'invalid_target' | 'no_route' | undefined,
): string {
  switch (reason) {
    case 'invalid_origin':
      return '起点无效'
    case 'invalid_target':
      return '目标无效'
    case 'no_route':
      return '无可用路线'
    case undefined:
      return '未知原因'
  }
}

export function formatDiagnosticCategory(category: DiagnosticCategory): string {
  switch (category) {
    case 'compile':
      return '编译'
    case 'condition_field':
      return '条件字段'
    case 'condition_premise':
      return '条件前提'
    case 'place_reference':
      return '地点引用'
    case 'layout':
      return '布局'
    case 'isolated':
      return '孤立节点'
    case 'meta':
      return '元数据'
  }
}

export function formatEdgeLabel(edgeId: string): string {
  return edgeId
}

export function conditionTemplateById(id: string): ConditionTemplate | undefined {
  return CONDITION_TEMPLATES.find((template) => template.id === id)
}
