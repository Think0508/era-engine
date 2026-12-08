#!/usr/bin/env node
/**
 * check-boundaries.cjs —— 三层边界静态检查（工作流 E，2026-12-08）
 *
 * 规则（AGENTS.md「最高架构铁律」）：
 *   1. src/core 不得 import src/plugins、src/ui、mods
 *   2. src/plugins/<A> 不得 import src/plugins/<B>（例外见 EXCEPTIONS）
 *   3. src/plugins 不得 import mods
 *
 * 测试文件（*.test.ts）不在检查范围：集成测试必须能同时接线多个插件。
 * 用法：node scripts/check-boundaries.cjs
 */
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')
const EXTENSIONS = ['.ts', '.tsx', '.vue']

/** 已登记的跨插件 import 例外（必须写明理由；解决后删除条目） */
const EXCEPTIONS = [
  {
    from: 'src/plugins/combat-wuxia/index.ts',
    to: 'src/plugins/combat-base/effect-entry.ts',
    reason: '战斗效果词条契约（ResolvedEffect/取值工具）由 combat-base 提供；工作流 A 拆分实例模型时复查',
  },
]

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (
      EXTENSIONS.includes(path.extname(entry.name)) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.d.ts')
    ) {
      out.push(full)
    }
  }
  return out
}

function toPosix(p) {
  return p.split(path.sep).join('/')
}

function relPosix(p) {
  return toPosix(path.relative(ROOT, p))
}

/** 解析 import 说明符到仓库内文件；裸包名/外部资源返回 null */
function resolveImport(fromFile, spec) {
  let base
  if (spec.startsWith('@/')) base = path.join(SRC, spec.slice(2))
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(fromFile), spec)
  else return null
  const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => path.join(base, 'index' + e))]
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c
  }
  return base
}

function ownerOf(rel) {
  if (rel.startsWith('src/core/')) return { kind: 'core' }
  if (rel.startsWith('src/plugins/')) return { kind: 'plugin', name: rel.split('/')[2] }
  if (rel.startsWith('src/ui/')) return { kind: 'ui' }
  if (rel.startsWith('src/utils/')) return { kind: 'utils' }
  return { kind: 'other' }
}

function checkFile(file, violations) {
  const rel = relPosix(file)
  const owner = ownerOf(rel)
  if (owner.kind !== 'core' && owner.kind !== 'plugin') return
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  lines.forEach((line, i) => {
    // 注释行不参与（避免把「禁止 import ...」之类的说明当成真实 import）
    if (/^\s*(\/\/|\*)/.test(line)) return
    const m = line.match(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/)
    if (!m) return
    const target = resolveImport(file, m[1])
    if (!target) return
    const targetRel = relPosix(target)
    const targetOwner = ownerOf(targetRel)
    const at = `${rel}:${i + 1}`
    if (owner.kind === 'core' && ['plugin', 'ui'].includes(targetOwner.kind)) {
      violations.push({
        at,
        rule: `core 不得 import ${targetOwner.kind} 层`,
        target: targetRel,
        suggestion: '把通用机制下沉 core，或由插件通过 API/事件反向调用',
      })
    }
    if (owner.kind === 'core' && targetRel.startsWith('mods/')) {
      violations.push({
        at,
        rule: 'core 不得 import mod',
        target: targetRel,
        suggestion: '模组内容只能由加载器读入，不能编译进 core',
      })
    }
    if (owner.kind === 'plugin' && targetOwner.kind === 'plugin' && targetOwner.name !== owner.name) {
      const allowed = EXCEPTIONS.some((e) => e.from === rel && targetRel === e.to)
      if (!allowed) {
        violations.push({
          at,
          rule: `插件 ${owner.name} 不得 import 插件 ${targetOwner.name}`,
          target: targetRel,
          suggestion: '走 ctx.api.call() 或事件总线；确属共享契约则登记例外并写明理由',
        })
      }
    }
    if (owner.kind === 'plugin' && targetRel.startsWith('mods/')) {
      violations.push({
        at,
        rule: '插件不得 import mod',
        target: targetRel,
        suggestion: '插件只消费通过模组加载器传入的数据',
      })
    }
  })
}

const violations = []
for (const file of walk(SRC)) checkFile(file, violations)

if (violations.length === 0) {
  console.log(`[check-boundaries] 通过（${EXCEPTIONS.length} 条已登记例外）`)
  process.exit(0)
}
console.error(`[check-boundaries] 发现 ${violations.length} 处边界违规：`)
for (const v of violations) {
  console.error(`  ${v.at}\n    规则：${v.rule}\n    目标：${v.target}\n    建议：${v.suggestion}`)
}
process.exit(1)
