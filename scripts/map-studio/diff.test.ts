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

  it('normalizes CRLF for diff only', () => {
    expect(diffLines('a\r\nb\r\n', 'a\nb\n')).toEqual([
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

  it('does not blow up on large wholly different inputs', () => {
    const oldLines = Array.from({ length: 2500 }, (_, index) => `old-${index}`)
    const newLines = Array.from({ length: 2500 }, (_, index) => `new-${index}`)
    const start = performance.now()
    const diff = diffLines(oldLines.join('\n'), newLines.join('\n'))
    const elapsed = performance.now() - start
    expect(countChangedLines(diff)).toEqual({ added: 2500, removed: 2500 })
    expect(elapsed).toBeLessThan(2000)
  })
})
