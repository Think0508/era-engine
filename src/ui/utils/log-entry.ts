// 日志 entry 的纯函数判定——三个渲染外壳与组合式函数共用，禁止各写一份。
import type { LogEntry } from '../stores/game-store'

export function isChoiceEntry(entry: LogEntry): boolean {
  return entry.type === 'choice' || entry.type === 'dialogue_choice'
}

export function getChoices(entry: LogEntry): { text: string; next?: string }[] {
  return entry.payload?.choices ?? []
}

// 注释：待选 = 可交互且尚未消费。键盘目标与选项交互都只认这一种。
export function isPendingChoice(entry: LogEntry): boolean {
  return isChoiceEntry(entry) && entry.interactive === true && entry.consumed !== true
}
