import { describe, it, expect } from 'vitest'
import { isChoiceEntry, getChoices, isPendingChoice } from './log-entry'
import type { LogEntry } from '../stores/game-store'

function entry(overrides: Partial<LogEntry> = {}): LogEntry {
  return { id: 'e1', text: 't', type: 'system', ...overrides }
}

describe('isChoiceEntry', () => {
  it('choice 与 dialogue_choice 为 true，其他类型 false', () => {
    expect(isChoiceEntry(entry({ type: 'choice' }))).toBe(true)
    expect(isChoiceEntry(entry({ type: 'dialogue_choice' }))).toBe(true)
    expect(isChoiceEntry(entry({ type: 'system' }))).toBe(false)
  })
})

describe('getChoices', () => {
  it('返回 payload.choices；无 payload 时返回空数组', () => {
    const choices = [{ text: 'A' }, { text: 'B', next: 'n1' }]
    expect(getChoices(entry({ type: 'choice', payload: { choices } }))).toEqual(choices)
    expect(getChoices(entry({ type: 'choice' }))).toEqual([])
  })
})

describe('isPendingChoice', () => {
  it('只有 interactive 且未 consumed 的 choice 才算待选', () => {
    expect(isPendingChoice(entry({ type: 'choice', interactive: true }))).toBe(true)
    expect(isPendingChoice(entry({ type: 'choice', interactive: true, consumed: true }))).toBe(false)
    expect(isPendingChoice(entry({ type: 'choice' }))).toBe(false)
    expect(isPendingChoice(entry({ type: 'system', interactive: true }))).toBe(false)
  })
})
