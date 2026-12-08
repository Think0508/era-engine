// type → 展示样式的唯一映射（原 NarrativeLog / FullscreenOutput / FullscreenHistory 各一份）。
// class 对应的颜色规则只存在于 LogEntryBody.vue 的 scoped style。
const LOG_TYPE_CLASSES: Record<string, string> = {
  system: 'log-type-system',
  combat: 'log-type-combat',
  dialogue: 'log-type-dialogue',
  movement: 'log-type-movement',
  item: 'log-type-item',
  quest: 'log-type-quest',
  skill: 'log-type-skill',
}

export function logTypeClass(type: string): string {
  return LOG_TYPE_CLASSES[type] ?? ''
}
