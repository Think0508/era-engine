// Server-side pure utility: deterministic line-level diff.
//
// Behavior notes:
// - Each line token retains its exact terminator style (`\r\n`, `\n`, or none)
//   for equality. CRLF->LF normalization and trailing-newline changes therefore
//   surface as remove/add line pairs instead of silent context, while rendered
//   `DiffLine.text` never includes line terminators or `\r`.
// - A trailing newline mismatch at the end of a file yields a remove/add pair so
//   `\ No newline at end of file` is only ever attached to the affected side's
//   emitted line (never to a context line representing one newline/no-newline
//   pair).
// - Empty added/deleted files deterministically emit headers only, with no hunk.
// - Prefix/suffix trimming plus an LCS DP bounded to MAX_LCS_CELLS; larger
//   middles fall back to a deterministic whole-block replacement.

export interface DiffLine {
  kind: 'context' | 'added' | 'removed'
  text: string
  oldLine: number | null
  newLine: number | null
}

type LineEnding = '\n' | '\r\n' | ''

interface LineToken {
  text: string
  ending: LineEnding
}

interface SplitSide {
  lines: LineToken[]
  hasTrailingNewline: boolean
}

interface HunkRange {
  start: number
  end: number
}

const CONTEXT_LINES = 3
const MAX_LCS_CELLS = 4_000_000
const NO_NEWLINE_MARKER = '\\ No newline at end of file'

function splitLines(text: string | null): SplitSide {
  if (text === null) return { lines: [], hasTrailingNewline: true }
  if (text.length === 0) return { lines: [], hasTrailingNewline: true }
  const lines: LineToken[] = []
  let index = 0
  while (index < text.length) {
    const newlineIndex = text.indexOf('\n', index)
    if (newlineIndex === -1) {
      lines.push({ text: text.slice(index), ending: '' })
      break
    }
    const beforeNewline = text.slice(index, newlineIndex)
    const hasCarriageReturn = beforeNewline.endsWith('\r')
    lines.push({
      text: hasCarriageReturn ? beforeNewline.slice(0, -1) : beforeNewline,
      ending: hasCarriageReturn ? '\r\n' : '\n',
    })
    index = newlineIndex + 1
  }
  return { lines, hasTrailingNewline: text.endsWith('\n') }
}

function sameToken(a: LineToken, b: LineToken): boolean {
  return a.text === b.text && a.ending === b.ending
}

function pushContext(output: DiffLine[], text: string, oldLine: number, newLine: number): void {
  output.push({ kind: 'context', text, oldLine, newLine })
}

function diffMiddle(
  oldLines: readonly LineToken[],
  newLines: readonly LineToken[],
  oldStart: number,
  newStart: number,
  oldCount: number,
  newCount: number,
  output: DiffLine[],
): void {
  if (oldCount === 0) {
    for (let j = 0; j < newCount; j += 1) {
      output.push({
        kind: 'added',
        text: newLines[newStart + j].text,
        oldLine: null,
        newLine: newStart + j + 1,
      })
    }
    return
  }
  if (newCount === 0) {
    for (let i = 0; i < oldCount; i += 1) {
      output.push({
        kind: 'removed',
        text: oldLines[oldStart + i].text,
        oldLine: oldStart + i + 1,
        newLine: null,
      })
    }
    return
  }

  if (oldCount * newCount > MAX_LCS_CELLS) {
    // Bounded fallback: emit a deterministic whole-block replacement instead of
    // allocating an unbounded quadratic matrix for pathological inputs.
    for (let i = 0; i < oldCount; i += 1) {
      output.push({
        kind: 'removed',
        text: oldLines[oldStart + i].text,
        oldLine: oldStart + i + 1,
        newLine: null,
      })
    }
    for (let j = 0; j < newCount; j += 1) {
      output.push({
        kind: 'added',
        text: newLines[newStart + j].text,
        oldLine: null,
        newLine: newStart + j + 1,
      })
    }
    return
  }

  const rows: Uint32Array[] = new Array(oldCount + 1)
  for (let i = 0; i <= oldCount; i += 1) rows[i] = new Uint32Array(newCount + 1)

  for (let i = oldCount - 1; i >= 0; i -= 1) {
    const row = rows[i]
    const nextRow = rows[i + 1]
    const oldToken = oldLines[oldStart + i]
    for (let j = newCount - 1; j >= 0; j -= 1) {
      if (sameToken(oldToken, newLines[newStart + j])) {
        row[j] = nextRow[j + 1] + 1
      } else {
        row[j] = nextRow[j] >= row[j + 1] ? nextRow[j] : row[j + 1]
      }
    }
  }

  let i = 0
  let j = 0
  while (i < oldCount || j < newCount) {
    if (i < oldCount && j < newCount && sameToken(oldLines[oldStart + i], newLines[newStart + j])) {
      pushContext(output, oldLines[oldStart + i].text, oldStart + i + 1, newStart + j + 1)
      i += 1
      j += 1
      continue
    }
    // Deterministic tie-break: prefer consuming the old side (removal) first so
    // the old side is exhausted sooner and replacement blocks are stable.
    if (j >= newCount || (i < oldCount && rows[i + 1][j] >= rows[i][j + 1])) {
      output.push({
        kind: 'removed',
        text: oldLines[oldStart + i].text,
        oldLine: oldStart + i + 1,
        newLine: null,
      })
      i += 1
    } else {
      output.push({
        kind: 'added',
        text: newLines[newStart + j].text,
        oldLine: null,
        newLine: newStart + j + 1,
      })
      j += 1
    }
  }
}

export function diffLines(oldText: string | null, newText: string | null): DiffLine[] {
  if (oldText === null && newText === null) return []

  const oldSide = splitLines(oldText)
  const newSide = splitLines(newText)
  const oldLines = oldSide.lines
  const newLines = newSide.lines

  let prefix = 0
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    sameToken(oldLines[prefix], newLines[prefix])
  ) {
    prefix += 1
  }

  let suffix = 0
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    sameToken(oldLines[oldLines.length - 1 - suffix], newLines[newLines.length - 1 - suffix])
  ) {
    suffix += 1
  }

  const output: DiffLine[] = []
  for (let i = 0; i < prefix; i += 1) {
    pushContext(output, oldLines[i].text, i + 1, i + 1)
  }

  const oldMiddleStart = prefix
  const newMiddleStart = prefix
  const oldMiddleCount = oldLines.length - prefix - suffix
  const newMiddleCount = newLines.length - prefix - suffix
  diffMiddle(oldLines, newLines, oldMiddleStart, newMiddleStart, oldMiddleCount, newMiddleCount, output)

  const oldSuffixStart = oldLines.length - suffix
  const newSuffixStart = newLines.length - suffix
  for (let k = 0; k < suffix; k += 1) {
    pushContext(
      output,
      oldLines[oldSuffixStart + k].text,
      oldSuffixStart + k + 1,
      newSuffixStart + k + 1,
    )
  }

  return output
}

export function countChangedLines(diff: readonly DiffLine[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const line of diff) {
    if (line.kind === 'added') added += 1
    else if (line.kind === 'removed') removed += 1
  }
  return { added, removed }
}

function buildHunks(diff: readonly DiffLine[]): HunkRange[] {
  const changedIndices: number[] = []
  for (let index = 0; index < diff.length; index += 1) {
    if (diff[index].kind !== 'context') changedIndices.push(index)
  }
  if (changedIndices.length === 0) return []

  const hunks: HunkRange[] = []
  let groupStart = changedIndices[0]
  let groupEnd = changedIndices[0]
  const flush = (): void => {
    hunks.push({
      start: Math.max(0, groupStart - CONTEXT_LINES),
      end: Math.min(diff.length - 1, groupEnd + CONTEXT_LINES),
    })
  }
  for (let i = 1; i < changedIndices.length; i += 1) {
    const next = changedIndices[i]
    const gap = next - groupEnd - 1
    if (gap <= CONTEXT_LINES * 2) {
      groupEnd = next
    } else {
      flush()
      groupStart = next
      groupEnd = next
    }
  }
  flush()
  return hunks
}

function hunkStart(lines: readonly DiffLine[], side: 'old' | 'new', count: number): number {
  if (count === 0) return 0
  for (const line of lines) {
    const lineNumber = side === 'old' ? line.oldLine : line.newLine
    if (lineNumber !== null) return lineNumber
  }
  return 0
}

export function formatUnifiedDiff(file: string, oldText: string | null, newText: string | null): string {
  if (oldText === null && newText === null) return ''
  if (oldText !== null && newText !== null && oldText === newText) return ''

  const diff = diffLines(oldText, newText)
  const isAdded = oldText === null
  const isDeleted = newText === null

  const oldSide = splitLines(oldText)
  const newSide = splitLines(newText)
  const output: string[] = [
    isAdded ? '--- /dev/null' : `--- a/${file}`,
    isDeleted ? '+++ /dev/null' : `+++ b/${file}`,
  ]

  for (const hunk of buildHunks(diff)) {
    const lines = diff.slice(hunk.start, hunk.end + 1)
    let oldCount = 0
    let newCount = 0
    for (const line of lines) {
      if (line.kind !== 'added') oldCount += 1
      if (line.kind !== 'removed') newCount += 1
    }
    const oldStart = hunkStart(lines, 'old', oldCount)
    const newStart = hunkStart(lines, 'new', newCount)
    output.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`)

    for (const line of lines) {
      const prefix = line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '
      output.push(`${prefix}${line.text}`)
      const oldMissingNewline =
        oldSide.lines.length > 0 &&
        !oldSide.hasTrailingNewline &&
        line.oldLine === oldSide.lines.length
      const newMissingNewline =
        newSide.lines.length > 0 &&
        !newSide.hasTrailingNewline &&
        line.newLine === newSide.lines.length
      if (oldMissingNewline || newMissingNewline) output.push(NO_NEWLINE_MARKER)
    }
  }

  return output.join('\n') + '\n'
}
