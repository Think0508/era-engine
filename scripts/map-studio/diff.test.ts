// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { countChangedLines, diffLines, formatUnifiedDiff } from './diff'

describe('diffLines', () => {
  it('is stable and reports line numbers for edits', () => {
    const diff = diffLines('a\nb\nc\n', 'a\nB\nc\n')
    expect(diff).toEqual([
      { kind: 'context', text: 'a', oldLine: 1, newLine: 1 },
      { kind: 'removed', text: 'b', oldLine: 2, newLine: null },
      { kind: 'added', text: 'B', oldLine: null, newLine: 2 },
      { kind: 'context', text: 'c', oldLine: 3, newLine: 3 },
    ])
    expect(diffLines('a\nb\nc\n', 'a\nB\nc\n')).toEqual(diff)
  })

  it('handles added and deleted files', () => {
    expect(formatUnifiedDiff('mods/demo/maps/places/a.toml', null, 'x\ny\n')).toContain('--- /dev/null')
    expect(formatUnifiedDiff('mods/demo/maps/places/a.toml', 'x\n', null)).toContain('+++ /dev/null')
    expect(diffLines(null, 'x\ny\n')).toEqual([
      { kind: 'added', text: 'x', oldLine: null, newLine: 1 },
      { kind: 'added', text: 'y', oldLine: null, newLine: 2 },
    ])
    expect(diffLines('x\ny\n', null)).toEqual([
      { kind: 'removed', text: 'x', oldLine: 1, newLine: null },
      { kind: 'removed', text: 'y', oldLine: 2, newLine: null },
    ])
    expect(diffLines(null, null)).toEqual([])
  })

  it('emits hunk headers and no-newline markers', () => {
    const text = formatUnifiedDiff('mods/demo/maps/places/a.toml', 'a\nb', 'a\nc')
    expect(text).toContain('@@ -1,2 +1,2 @@')
    expect(text).toContain('-b')
    expect(text).toContain('+c')
    expect(text).toContain('\\ No newline at end of file')
  })

  it('keeps line-ending style in the token so CRLF to LF normalization is visible', () => {
    expect(diffLines('a\r\nb\r\n', 'a\nb\n')).toEqual([
      { kind: 'removed', text: 'a', oldLine: 1, newLine: null },
      { kind: 'removed', text: 'b', oldLine: 2, newLine: null },
      { kind: 'added', text: 'a', oldLine: null, newLine: 1 },
      { kind: 'added', text: 'b', oldLine: null, newLine: 2 },
    ])
    expect(diffLines('a\r\nb\r\n', 'a\r\nb\r\n')).toEqual([
      { kind: 'context', text: 'a', oldLine: 1, newLine: 1 },
      { kind: 'context', text: 'b', oldLine: 2, newLine: 2 },
    ])
    const diff = diffLines('a\r\nb\r\n', 'a\r\nc\r\n')
    expect(diff).toEqual([
      { kind: 'context', text: 'a', oldLine: 1, newLine: 1 },
      { kind: 'removed', text: 'b', oldLine: 2, newLine: null },
      { kind: 'added', text: 'c', oldLine: null, newLine: 2 },
    ])
    expect(diff.every((line) => !line.text.includes('\r'))).toBe(true)
    const formatted = formatUnifiedDiff('file.toml', 'a\r\nb\r\n', 'a\nb\n')
    expect(formatted).toContain('-a\n-b\n+a\n+b\n')
  })

  it('treats trailing-newline differences as real line changes', () => {
    const removedFirst = [
      { kind: 'removed' as const, text: 'a', oldLine: 1, newLine: null },
      { kind: 'added' as const, text: 'a', oldLine: null, newLine: 1 },
    ]
    expect(diffLines('a\n', 'a')).toEqual(removedFirst)
    expect(diffLines('a', 'a\n')).toEqual(removedFirst)
  })

  it('prefers removals before additions on ties', () => {
    expect(diffLines('old\n', 'new\n')).toEqual([
      { kind: 'removed', text: 'old', oldLine: 1, newLine: null },
      { kind: 'added', text: 'new', oldLine: null, newLine: 1 },
    ])
  })

  it('handles empty and trailing-newline-only inputs', () => {
    expect(diffLines('', '')).toEqual([])
    expect(diffLines('', '\n')).toEqual([
      { kind: 'added', text: '', oldLine: null, newLine: 1 },
    ])
    expect(diffLines('a\n\n', 'a\n')).toEqual([
      { kind: 'context', text: 'a', oldLine: 1, newLine: 1 },
      { kind: 'removed', text: '', oldLine: 2, newLine: null },
    ])
  })
})

describe('countChangedLines', () => {
  it('counts added and removed lines only', () => {
    const diff = diffLines('a\nb\nc\n', 'a\nB\nc\nd\n')
    expect(countChangedLines(diff)).toEqual({ added: 2, removed: 1 })
    expect(countChangedLines([])).toEqual({ added: 0, removed: 0 })
  })
})

describe('formatUnifiedDiff', () => {
  it('returns an empty string when both sides are null', () => {
    expect(formatUnifiedDiff('mods/demo/maps/places/a.toml', null, null)).toBe('')
  })

  it('returns an empty string when there are no line changes', () => {
    expect(formatUnifiedDiff('mods/demo/maps/places/a.toml', 'a\nb\n', 'a\nb\n')).toBe('')
  })

  it('never returns an empty diff when old and new text differ', () => {
    expect(formatUnifiedDiff('file.toml', 'a\n', 'a')).not.toBe('')
    expect(formatUnifiedDiff('file.toml', 'a\r\n', 'a\n')).not.toBe('')
    expect(formatUnifiedDiff('file.toml', '', '\n')).not.toBe('')
    expect(formatUnifiedDiff('file.toml', null, '')).not.toBe('')
    expect(formatUnifiedDiff('file.toml', '', null)).not.toBe('')
  })

  it('documents deterministic headers-only output for empty added/deleted files', () => {
    expect(formatUnifiedDiff('file.toml', null, '')).toBe('--- /dev/null\n+++ b/file.toml\n')
    expect(formatUnifiedDiff('file.toml', '', null)).toBe('--- a/file.toml\n+++ /dev/null\n')
  })

  it('formats headers for modified, added and deleted files', () => {
    const modified = formatUnifiedDiff('mods/demo/maps/places/a.toml', 'a\n', 'b\n')
    expect(modified).toMatch(/^--- a\/mods\/demo\/maps\/places\/a\.toml\n\+\+\+ b\/mods\/demo\/maps\/places\/a\.toml\n/)
    expect(modified).toContain('@@ -1,1 +1,1 @@\n-a\n+b\n')

    const added = formatUnifiedDiff('mods/demo/maps/places/a.toml', null, 'x\ny\n')
    expect(added).toMatch(
      /^--- \/dev\/null\n\+\+\+ b\/mods\/demo\/maps\/places\/a\.toml\n@@ -0,0 \+1,2 @@\n\+x\n\+y\n$/,
    )

    const deleted = formatUnifiedDiff('mods/demo/maps/places/a.toml', 'x\ny\n', null)
    expect(deleted).toMatch(
      /^--- a\/mods\/demo\/maps\/places\/a\.toml\n\+\+\+ \/dev\/null\n@@ -1,2 \+0,0 @@\n-x\n-y\n$/,
    )
  })

  it('includes three lines of context and keeps hunks separate when the gap is large', () => {
    const oldLines = Array.from({ length: 30 }, (_, index) => `line${index + 1}`)
    const newLines = [...oldLines]
    newLines[2] = 'changed-a'
    newLines[24] = 'changed-b'
    const diff = formatUnifiedDiff('file.toml', oldLines.join('\n') + '\n', newLines.join('\n') + '\n')

    expect(diff).toContain('@@ -1,6 +1,6 @@')
    expect(diff).toContain('@@ -22,7 +22,7 @@')
    expect(diff).not.toContain('line10')
    expect(diff.split('@@').length - 1).toBe(4)
    expect(diff).toContain(' line1\n line2\n-line3\n+changed-a\n line4\n line5\n line6\n')
  })

  it('merges hunks when the gap is at most six context lines', () => {
    const oldLines = Array.from({ length: 12 }, (_, index) => `line${index + 1}`)
    const newLines = [...oldLines]
    newLines[1] = 'changed-a'
    newLines[8] = 'changed-b'
    // Changes at indices 1 and 8 leave six unchanged lines (indices 2..7) between them.
    const diff = formatUnifiedDiff('file.toml', oldLines.join('\n') + '\n', newLines.join('\n') + '\n')
    expect(diff.split('@@').length - 1).toBe(2)
    expect(diff).toContain('@@ -1,12 +1,12 @@')
  })

  it('places no-newline markers after the affected side line', () => {
    const both = formatUnifiedDiff('file.toml', 'a\nb', 'a\nc')
    expect(both).toBe(
      '--- a/file.toml\n' +
        '+++ b/file.toml\n' +
        '@@ -1,2 +1,2 @@\n' +
        ' a\n' +
        '-b\n' +
        '\\ No newline at end of file\n' +
        '+c\n' +
        '\\ No newline at end of file\n',
    )

    const added = formatUnifiedDiff('file.toml', null, 'x\n\ny')
    expect(added.endsWith('+y\n\\ No newline at end of file\n')).toBe(true)
    expect(added.match(/\\ No newline at end of file/g)).toHaveLength(1)

    const deleted = formatUnifiedDiff('file.toml', 'x\n\ny', null)
    expect(deleted.endsWith('-y\n\\ No newline at end of file\n')).toBe(true)
    expect(deleted.match(/\\ No newline at end of file/g)).toHaveLength(1)
  })

  it('represents trailing-newline changes as remove/add pairs instead of tagging context', () => {
    const oldNoNewline = formatUnifiedDiff('file.toml', 'a\nb', 'a\nb\n')
    expect(oldNoNewline).toBe(
      '--- a/file.toml\n' +
        '+++ b/file.toml\n' +
        '@@ -1,2 +1,2 @@\n' +
        ' a\n' +
        '-b\n' +
        '\\ No newline at end of file\n' +
        '+b\n',
    )
    expect(oldNoNewline).not.toContain(' a\n\\ No newline')

    const newNoNewline = formatUnifiedDiff('file.toml', 'a\nb\n', 'a\nb')
    expect(newNoNewline).toBe(
      '--- a/file.toml\n' +
        '+++ b/file.toml\n' +
        '@@ -1,2 +1,2 @@\n' +
        ' a\n' +
        '-b\n' +
        '+b\n' +
        '\\ No newline at end of file\n',
    )
    expect(newNoNewline).not.toContain(' a\n\\ No newline')

    const appendedLine = formatUnifiedDiff('file.toml', 'a\nb', 'a\nb\nc\n')
    expect(appendedLine).toBe(
      '--- a/file.toml\n' +
        '+++ b/file.toml\n' +
        '@@ -1,2 +1,3 @@\n' +
        ' a\n' +
        '-b\n' +
        '\\ No newline at end of file\n' +
        '+b\n' +
        '+c\n',
    )
  })

  it('uses deterministic bounded fallback for large wholly different inputs', () => {
    const oldLines = Array.from({ length: 2500 }, (_, index) => `old-${index}`)
    const newLines = Array.from({ length: 2500 }, (_, index) => `new-${index}`)
    const diff = diffLines(oldLines.join('\n'), newLines.join('\n'))
    expect(diff).toHaveLength(5000)
    expect(countChangedLines(diff)).toEqual({ added: 2500, removed: 2500 })
    expect(diff[0]).toEqual({ kind: 'removed', text: 'old-0', oldLine: 1, newLine: null })
    expect(diff[2499]).toEqual({ kind: 'removed', text: 'old-2499', oldLine: 2500, newLine: null })
    expect(diff[2500]).toEqual({ kind: 'added', text: 'new-0', oldLine: null, newLine: 1 })
    expect(diff[4999]).toEqual({ kind: 'added', text: 'new-2499', oldLine: null, newLine: 2500 })
    expect(diff.slice(0, 2500).every((line) => line.kind === 'removed')).toBe(true)
    expect(diff.slice(2500).every((line) => line.kind === 'added')).toBe(true)
    expect(diffLines(oldLines.join('\n'), newLines.join('\n'))).toEqual(diff)
  })

  it('keeps readable context near the DP cell boundary', () => {
    const count = 2000
    const oldLines = Array.from({ length: count }, (_, index) => `line-${index}`)
    const newLines = [...oldLines]
    newLines[0] = 'changed-0'
    newLines[1000] = 'changed-1000'
    newLines[1999] = 'changed-1999'
    // First and last lines differ, so prefix/suffix trimming leaves a 2000x2000
    // middle: exactly 4,000,000 cells, still on the LCS DP path (not fallback).
    const diff = diffLines(oldLines.join('\n') + '\n', newLines.join('\n') + '\n')
    expect(diff).toHaveLength(2003)
    expect(countChangedLines(diff)).toEqual({ added: 3, removed: 3 })
    expect(diff.filter((line) => line.kind === 'context')).toHaveLength(1997)
    expect(diff[0]).toEqual({ kind: 'removed', text: 'line-0', oldLine: 1, newLine: null })
    expect(diff[1]).toEqual({ kind: 'added', text: 'changed-0', oldLine: null, newLine: 1 })
    expect(diff).toContainEqual({ kind: 'context', text: 'line-500', oldLine: 501, newLine: 501 })
    expect(diff).toContainEqual({ kind: 'context', text: 'line-1500', oldLine: 1501, newLine: 1501 })
    expect(diff).toContainEqual({ kind: 'removed', text: 'line-1000', oldLine: 1001, newLine: null })
    expect(diff).toContainEqual({ kind: 'added', text: 'changed-1000', oldLine: null, newLine: 1001 })
  })
})
