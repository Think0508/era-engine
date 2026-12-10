#!/usr/bin/env node
/**
 * check-api-contract.cjs —— 插件 API 字符串契约静态检查（2026-12-10）
 *
 * 背景：插件间调用是 `apiSystem.call('namespace', 'method', ...)` 的字符串契约，
 * 方法名/命名空间拼错只会在运行时炸。本脚本用 TypeScript AST 收集：
 *   - 注册点：`...api.register('ns', { method: ... })`、`apiSystem.register(...)`、`this.register(...)`（api.ts）
 *   - 调用点：`...call('ns', 'method', ...)` / `...callSync(...)`
 * 然后断言每个调用的方法都能在注册点找到。
 *
 * 局限（诚实声明）：动态注册（展开对象、变量传入）与动态命名空间无法静态解析，会被标记为
 * “未解析”；脚本只对可解析的调用报错，不猜。
 *
 * 用法：node scripts/check-api-contract.cjs   （CI 与 check:boundaries 并列执行）
 */
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')
const SCAN_DIRS = ['src', 'mods']
const EXTENSIONS = ['.ts', '.tsx']

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (EXTENSIONS.includes(path.extname(entry.name))) out.push(full)
  }
  return out
}

function rel(p) {
  return path.relative(ROOT, p).split(path.sep).join('/')
}

function posOf(sf, node) {
  const p = sf.getLineAndCharacterOfPosition(node.getStart())
  return `${rel(sf.fileName)}:${p.line + 1}`
}

/** 同行或上一行带 `api-contract-ignore` 的调用是有意的负向测试，跳过。 */
function isIgnored(sf, node) {
  const line = sf.getLineAndCharacterOfPosition(node.getStart()).line
  const lines = sf.text.split(/\r?\n/)
  return [lines[line - 1], lines[line]].some(l => l && l.includes('api-contract-ignore'))
}

/** 调用的接收者是否像 API 系统：ctx.api / apiSystem / api / this（仅 api.ts） */
function isApiReceiver(sf, callee) {
  if (!ts.isPropertyAccessExpression(callee)) return false
  const objText = callee.expression.getText(sf)
  if (/(^|\.)apiSystem$/.test(objText)) return true
  if (/(^|\.)api$/.test(objText)) return true
  if (objText === 'this' && rel(sf.fileName) === 'src/core/api.ts') return true
  return false
}

function propName(prop) {
  if (ts.isIdentifier(prop) || ts.isStringLiteral(prop) || ts.isNumericLiteral(prop)) return prop.text
  return null
}

function main() {
  const files = SCAN_DIRS.flatMap(d => walk(path.join(ROOT, d)))
  /** @type {Map<string, Set<string>>} namespace → methods */
  const registered = new Map()
  /** @type {Set<string>} 注册对象含展开/动态键的 namespace（不做未知检查） */
  const openNamespaces = new Set()
  /** @type {{at:string, ns:string, method:string}[]} */
  const calls = []

  const addRegistered = (ns, method) => {
    if (!registered.has(ns)) registered.set(ns, new Set())
    registered.get(ns).add(method)
  }

  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8')
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const visit = node => {
      if (ts.isCallExpression(node) && isApiReceiver(sf, node.expression)) {
        const name = node.expression.name.text
        const [arg0, arg1] = node.arguments
        const ns = arg0 && ts.isStringLiteral(arg0) ? arg0.text : null
        if (ns && (name === 'call' || name === 'callSync')) {
          if (arg1 && ts.isStringLiteral(arg1) && !isIgnored(sf, node)) {
            calls.push({ at: posOf(sf, node), ns, method: arg1.text })
          }
        } else if (ns && name === 'register' && arg1) {
          if (ts.isObjectLiteralExpression(arg1)) {
            for (const prop of arg1.properties) {
              if (ts.isSpreadAssignment(prop)) {
                openNamespaces.add(ns)
                continue
              }
              const key = prop.name && propName(prop.name)
              if (key) addRegistered(ns, key)
              else openNamespaces.add(ns)
            }
          } else {
            openNamespaces.add(ns)
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }

  const unknown = []
  const unregisteredNamespaces = []
  for (const call of calls) {
    const methods = registered.get(call.ns)
    if (!methods) {
      unregisteredNamespaces.push(call)
      continue
    }
    if (openNamespaces.has(call.ns)) continue
    if (!methods.has(call.method)) unknown.push(call)
  }

  if (unknown.length === 0 && unregisteredNamespaces.length === 0) {
    console.log(`[check-api-contract] 通过（${calls.length} 个静态可解析调用，${registered.size} 个 namespace）`)
    if (openNamespaces.size > 0) {
      console.log(`[check-api-contract] 提示：${[...openNamespaces].sort().join(', ')} 含动态注册，已跳过未知方法检查`)
    }
    process.exit(0)
  }

  console.error('[check-api-contract] 发现 API 契约问题：')
  for (const c of unknown) {
    console.error(`  ${c.at}  调用了未注册的 API '${c.ns}.${c.method}'`)
    console.error(`    建议：检查拼写，或确认提供该 API 的插件已启用并在 onEnable 注册`)
  }
  for (const c of unregisteredNamespaces) {
    console.error(`  ${c.at}  调用了从未注册的 namespace '${c.ns}'（'${c.ns}.${c.method}'）`)
    console.error(`    建议：检查 namespace 拼写，或确认对应插件已启用`)
  }
  process.exit(1)
}

main()
