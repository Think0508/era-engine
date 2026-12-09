#!/usr/bin/env node
/**
 * check-boundaries.cjs —— 三层边界静态检查（工作流 E，2026-12-08）
 *
 * 规则（AGENTS.md「架构合规铁律」「依赖与通信规则」）：
 *   1. src/core 不得 import src/plugins、src/ui、mods
 *   2. src/plugins/<A> 只能 import src/plugins/<B>（B ≠ A）当 A 在 plugin.toml
 *      的 [meta] dependencies / extends 中声明了 B
 *   3. src/plugins 不得 import mods
 *   4. 插件依赖不得成环
 *
 * 测试文件（*.test.ts）不在检查范围：集成测试必须能同时接线多个插件。
 * 用法：node scripts/check-boundaries.cjs
 */
const fs = require('node:fs')
const path = require('node:path')
const TOML = require('@iarna/toml')

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')
const EXTENSIONS = ['.ts', '.tsx', '.vue']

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

const dependencyCache = new Map()

/** 插件 plugin.toml 中声明的依赖： [meta] extends + dependencies */
function declaredDependencies(pluginName) {
  if (dependencyCache.has(pluginName)) return dependencyCache.get(pluginName)
  const manifest = path.join(SRC, 'plugins', pluginName, 'plugin.toml')
  const deps = new Set()
  if (fs.existsSync(manifest)) {
    const meta = TOML.parse(fs.readFileSync(manifest, 'utf8')).meta || {}
    if (typeof meta.extends === 'string') deps.add(meta.extends)
    for (const dep of meta.dependencies || []) {
      if (dep && typeof dep.plugin === 'string') deps.add(dep.plugin)
    }
  }
  dependencyCache.set(pluginName, deps)
  return deps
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
      if (!declaredDependencies(owner.name).has(targetOwner.name)) {
        violations.push({
          at,
          rule: `插件 ${owner.name} import 了未声明的插件 ${targetOwner.name}`,
          target: targetRel,
          suggestion: `在 src/plugins/${owner.name}/plugin.toml 的 [meta] dependencies 中声明，或改走 ctx.api.call()/事件总线`,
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

/** 插件依赖成环检查（沿 [meta] extends + dependencies 走图） */
function checkDependencyCycles(violations) {
  const pluginsDir = path.join(SRC, 'plugins')
  if (!fs.existsSync(pluginsDir)) return
  const names = fs
    .readdirSync(pluginsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(pluginsDir, e.name, 'plugin.toml')))
    .map((e) => e.name)
  const visited = new Set()
  const stack = []
  const visit = (name) => {
    if (visited.has(name)) return
    const at = stack.indexOf(name)
    if (at !== -1) {
      violations.push({
        at: `src/plugins/${name}/plugin.toml`,
        rule: '插件依赖存在环',
        target: [...stack.slice(at), name].join(' -> '),
        suggestion: '断开环：共用部分下沉 core，或改为运行时 API/事件通信',
      })
      return
    }
    stack.push(name)
    for (const dep of declaredDependencies(name)) {
      if (fs.existsSync(path.join(pluginsDir, dep, 'plugin.toml'))) visit(dep)
    }
    stack.pop()
    visited.add(name)
  }
  for (const name of names) visit(name)
}

const violations = []
checkDependencyCycles(violations)
for (const file of walk(SRC)) checkFile(file, violations)

if (violations.length === 0) {
  console.log('[check-boundaries] 通过')
  process.exit(0)
}
console.error(`[check-boundaries] 发现 ${violations.length} 处边界违规：`)
for (const v of violations) {
  console.error(`  ${v.at}\n    规则：${v.rule}\n    目标：${v.target}\n    建议：${v.suggestion}`)
}
process.exit(1)
