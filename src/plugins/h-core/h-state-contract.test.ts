// 契约测试：h_state 的所有权与字段声明（H 核心契约，2026-12-08）
//
// 规则（docs/h-core.md / h-core/index.ts 的 h_state API 注释）：
//   1. 生命周期（创建 / 整体替换 / 清除）只归 h-core：
//      其他插件禁止 `ch.h_state = ...`、`= {}`、`= undefined`、`delete`；
//      用 h-core API：getHState / ensureHState / patchHState / clearHState。
//   2. 字段写入也只归 h-core API（patchHState / ensureHState）：
//      其他插件禁止 `ch.h_state.field = ...`；字段必须先声明在 H_STATE（h-core/types.ts）。
//      已知盲区：`const hs = ch.h_state; hs.field = ...` 这类别名写法无法被本扫描识别。
//
// 实现：源码扫描（测试专属，不进生产）。H_STATE 字段直接从接口源码提取，
// 避免再维护一份运行时字段表。

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = process.cwd()
const PLUGIN_DIR = join(ROOT, 'src', 'plugins')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) walk(abs, out)
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.push(abs)
  }
  return out
}

function declaredHStateFields(): Set<string> {
  const src = readFileSync(join(PLUGIN_DIR, 'h-core', 'types.ts'), 'utf8')
  const body = src.match(/export interface H_STATE \{([\s\S]*?)\n\}/)?.[1] ?? ''
  const fields = new Set<string>()
  for (const line of body.split('\n')) {
    const m = line.match(/^\s*(\w+)\??:/)
    if (m) fields.add(m[1])
  }
  return fields
}

function isCommentLine(line: string): boolean {
  const t = line.trim()
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')
}

const WHOLE_ASSIGN = /\.h_state\s*=(?!=)/
const DELETE = /delete\s+[^\n]*\.h_state/
const FIELD_WRITE = /\.h_state\??\.(\w+)(?:\[[^\]]*\]|\.[\w]+)*\s*(?:\+?=|-=|\*=|\/=|\+\+|--)(?!=)/g
const ALIAS_DECL = /(?:const|let)\s+(\w+)\s*=\s*[^\n]*h_state/

describe('h_state 契约', () => {
  it('h-core 之外无整体赋值/删除/字段写入；字段写入只走 h-core API', () => {
    const declared = declaredHStateFields()
    expect(declared.size).toBeGreaterThan(10)

    const wholeAssignments: string[] = []
    const fieldWrites: string[] = []
    const files = walk(PLUGIN_DIR).filter(f => !f.startsWith(join(PLUGIN_DIR, 'h-core')))

    for (const file of files) {
      const rel = relative(ROOT, file).replace(/\\/g, '/')
      const lines = readFileSync(file, 'utf8').split('\n')
      const aliases = new Set<string>()
      for (const line of lines) {
        const m = line.match(ALIAS_DECL)
        if (m) aliases.add(m[1])
      }
      lines.forEach((line, i) => {
        if (isCommentLine(line)) return
        const where = `${rel}:${i + 1}`
        if (WHOLE_ASSIGN.test(line) || DELETE.test(line)) {
          wholeAssignments.push(`${where}: ${line.trim()}`)
        }
        FIELD_WRITE.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = FIELD_WRITE.exec(line)) !== null) {
          fieldWrites.push(`${where}: h_state.${m[1]}（${line.trim()}）`)
        }
        for (const alias of aliases) {
          const aliasWrite = new RegExp(`\\b${alias}\\??\\.\\w+(?:\\[[^\\]]*\\]|\\.[\\w]+)*\\s*(?:\\+?=|-=|\\*=|\\/=|\\+\\+|--)(?!=)`)
          if (aliasWrite.test(line)) fieldWrites.push(`${where}: ${alias}.*（${line.trim()}）`)
        }
      })
    }

    expect(wholeAssignments, 'h_state 生命周期只归 h-core，请改用 ensureHState/patchHState/clearHState').toEqual([])
    expect(fieldWrites, 'h_state 字段写入只归 h-core API，请改用 patchHState/ensureHState').toEqual([])
  })
})
